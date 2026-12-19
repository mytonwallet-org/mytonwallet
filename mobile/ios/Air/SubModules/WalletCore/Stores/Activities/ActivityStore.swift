
import GRDB
import Foundation
import WalletContext
import OrderedCollections
import WalletCoreTypes

private let log = Log("ActivityStore")
private let TX_AGE_TO_PLAY_SOUND = 60.0 // 1 min
private let CEX_SWAP_REFRESH_INTERVAL = 3.0
private let CEX_SWAP_REFRESH_INTERVAL_NOT_FOCUSED = 15.0
private let CEX_SWAP_REFRESH_CONTEXT_LIMIT = 250
/// How many activities one `refreshHeldActivities` request may name: the backend reads no more
private let MAX_HELD_ACTIVITIES = 100

public let ActivityStore = _ActivityStore.shared

public actor _ActivityStore: WalletCoreData.EventsObserver {

    static func pendingActivityIdsToReplaceForNewActivities(
        currentPendingActivityIds: [String: [String]]?,
        chain: ApiChain?,
        pendingActivities: [ApiActivity]?
    ) -> [String] {
        guard let chain, pendingActivities != nil else { return [] }
        return currentPendingActivityIds?[chain.rawValue] ?? []
    }

    struct InitialMainHistoryProgress: Equatable, Sendable {
        private(set) var hasMoreByChain: [ApiChain: Bool] = [:]

        mutating func record(chain: ApiChain?, hasMore: Bool?) {
            guard let chain, let hasMore else { return }
            hasMoreByChain[chain] = hasMore
        }

        func isEndReached(supportedChains: Set<ApiChain>) -> Bool {
            !supportedChains.isEmpty && supportedChains.allSatisfy { hasMoreByChain[$0] == false }
        }

        func reconciledEndState(current: Bool?, supportedChains: Set<ApiChain>) -> Bool? {
            guard !supportedChains.isEmpty else { return current }
            if supportedChains.contains(where: { hasMoreByChain[$0] == true }) {
                return nil
            }
            return isEndReached(supportedChains: supportedChains) ? true : current
        }
    }
    
    public static let shared = _ActivityStore()
    
    // MARK: Data
    
    struct AccountState: Equatable, Hashable, Codable, FetchableRecord, PersistableRecord {
        var accountId: String
        var byId: [String: ApiActivity]?
        /**
         * The array values are sorted by the activity type (newest to oldest).
         * Undefined means that the activities haven't been loaded, [] means that there are no activities.
         */
        var idsMain: [String]?
        /** The record values follow the same rules as `idsMain` */
        var idsByTokenId: [String: [String]]?
        var newestActivitiesByTokenId: [String: ApiActivity]?
        var isMainHistoryEndReached: Bool?
        var isHistoryEndReachedByTokenId: [String: Bool]?
        var localActivityIds: [String]?
        /** By chain. Doesn't include the local activities */
        var pendingActivityIds: [String: [String]]?
        /**
         * May be false when the actual activities are actually loaded (when the app has been loaded from the cache).
         * The initial activities should be considered loaded if `idsMain` is not undefined.
         */
        var isInitialLoadedByChain: [String: Bool]?

        static let databaseTableName: String = "account_activities"

        mutating func updatePendingActivityIds(_ activities: [ApiActivity], chain: ApiChain) {
            let updatedIds = Set(activities.map(\.id))
            var chainIds = pendingActivityIds?[chain.rawValue] ?? []
            chainIds.removeAll { updatedIds.contains($0) }
            chainIds.append(contentsOf: activities.filter {
                getIsActivityPending($0) && !getIsIdLocal($0.id) && getIsActivityIndexed($0)
            }.map(\.id))
            var pendingIds = pendingActivityIds ?? [:]
            pendingIds[chain.rawValue] = unique(chainIds)
            pendingActivityIds = pendingIds
        }

        func persistenceSnapshot() -> Self {
            var snapshot = self
            let persistentById = byId?.filter { id, activity in
                !getIsIdLocal(id) && !getIsActivityPending(activity)
            }
            let persistentIds = Set(persistentById?.keys.map { $0 } ?? [])
            let persistentIdsByTokenId = idsByTokenId?.mapValues { ids in
                unique(ids.filter { persistentIds.contains($0) })
            }

            snapshot.byId = persistentById
            snapshot.idsMain = idsMain.map { unique($0.filter { persistentIds.contains($0) }) }
            snapshot.idsByTokenId = persistentIdsByTokenId
            if let persistentById, let persistentIdsByTokenId {
                snapshot.newestActivitiesByTokenId = _getNewestActivitiesByTokenId(
                    byId: persistentById,
                    idsByTokenId: persistentIdsByTokenId,
                    newestActivitiesByTokenId: nil,
                    tokenIds: persistentIdsByTokenId.keys
                )
            } else {
                snapshot.newestActivitiesByTokenId = nil
            }
            snapshot.localActivityIds = nil
            snapshot.pendingActivityIds = nil
            // One empty page sets a token's verdict and nothing withdraws it, so it lives for one run of the
            // app: a relaunch asks the network again instead of showing an empty history forever.
            snapshot.isHistoryEndReachedByTokenId = nil
            return snapshot
        }
    }
    
    private var byAccountId: [String: AccountState] = [:]
    private var initialMainHistoryProgressByAccountId: [String: InitialMainHistoryProgress] = [:]
    nonisolated private let pendingCardMints: PendingCardMints
    
    private func withAccountState(_ accountId: String, updates: (inout AccountState) -> Void) {
        guard !removedAccountIds.contains(accountId) else {
            log.info("ignoring update for removed account accountId=\(accountId, .public)")
            return
        }
        defer { save(accountId: accountId) }
        updates(&byAccountId[accountId, default: .init(accountId: accountId)])
    }
    
    func getAccountState(_ accountId: String) -> AccountState {
        byAccountId[accountId, default: .init(accountId: accountId)]
    }
    
    private var poisoningCacheById: [String: PoisoningCache] = [:]
    
    func getPoisoningCache(_ accountId: String) -> PoisoningCache {
        poisoningCacheById[accountId, default: PoisoningCache()]
    }
    
    private var _db: (any DatabaseWriter)?
    private var db: any DatabaseWriter {
        get throws {
            try _db.orThrow("database not ready")
        }
    }
    
    private var accountsObserver: Task<Void, Never>?
    private var observedAccountIds: Set<String> = []
    private var removedAccountIds: Set<String> = []
    private var pendingCexSwapRefreshTask: Task<Void, Never>?
    private var isAppFocused: Bool = true
    /// What the lists were last told about Futures, to tell them again when it changes
    private var isFuturesDisabled = false
    /// Whether the account data came through the backend transport when the config last said
    private var isTransportEnabled = true
    private var queuedEvents: [WalletCoreData.Event] = []
    private var isProcessingEvents = false
    
    private var notifiedIds: Set<String> = []
    private let fetchPastActivities: @Sendable (String, Int, String?, Int64?) async throws -> ApiActivitySliceResult
    private let requestHeldActivitiesRefresh: @Sendable (String, [ApiActivity]) -> Void
    private let getIsTransportEnabled: @Sendable () -> Bool
    
    private var lastApplicationWillEnterForeground: Date
    private var timeSinceLastApplicationWillEnterForeground: Double { Date.now.timeIntervalSince(lastApplicationWillEnterForeground)}
    
    // MARK: - Event handling
    
    init(
        fetchPastActivities: @escaping @Sendable (String, Int, String?, Int64?) async throws -> ApiActivitySliceResult = {
            try await Api.fetchPastActivities(accountId: $0, limit: $1, tokenId: $2, toTimestamp: $3)
        },
        requestHeldActivitiesRefresh: @escaping @Sendable (String, [ApiActivity]) -> Void = {
            _ActivityStore.refreshHeldActivitiesOnSdk(accountId: $0, activities: $1)
        },
        isTransportEnabled: @escaping @Sendable () -> Bool = { ConfigStore.shared.isTransportEnabled },
        pendingCardMints: PendingCardMints = PendingCardMints()
    ) {
        self.fetchPastActivities = fetchPastActivities
        self.pendingCardMints = pendingCardMints
        self.requestHeldActivitiesRefresh = requestHeldActivitiesRefresh
        self.getIsTransportEnabled = isTransportEnabled
        // event observer will be added after cache is loaded
        lastApplicationWillEnterForeground = .now
    }
    
    nonisolated public func walletCore(event: WalletCoreData.Event) {
        Task {
            await enqueueEvent(event)
        }
    }

    private func enqueueEvent(_ event: WalletCoreData.Event) async {
        queuedEvents.append(event)
        guard !isProcessingEvents else { return }

        isProcessingEvents = true
        while !queuedEvents.isEmpty {
            let event = queuedEvents.removeFirst()
            await handleEvent(event)
        }
        isProcessingEvents = false
    }
    
    private func handleEvent(_ event: WalletCoreData.Event) async {
        switch event {
        case .initialActivities(let update):
            guard shouldHandleActivities(accountId: update.accountId) else { return }
            handleInitialActivities(update: update)
        case .initialAccountActivities(let update):
            guard shouldHandleActivities(accountId: update.accountId) else { return }
            await handleInitialAccountActivities(update: update)
        case .newActivities(let update):
            guard shouldHandleActivities(accountId: update.accountId) else { return }
            await handleNewActivities(update: update)
        case .newLocalActivity(let update):
            guard shouldHandleActivities(accountId: update.accountId) else { return }
            await handleNewLocalActivities(update: update)
        case .accountChanged(let accountId, _):
            if reconcileInitialMainHistoryEndState(accountId: accountId) {
                WalletCoreData.notify(event: .activitiesChanged(accountId: accountId, updatedIds: [], replacedIds: [:]))
            }
            await refreshPendingCexSwapsForCurrentAccount()
            updatePendingCexSwapRefreshTask()
        case .applicationWillEnterForeground:
            lastApplicationWillEnterForeground = .now
            isAppFocused = true
            await refreshPendingCexSwapsForCurrentAccount()
            updatePendingCexSwapRefreshTask()
        case .applicationDidEnterBackground:
            isAppFocused = false
        case .configChanged:
            handleConfigChanged()
        default:
            break
        }
    }

    /// The config says whether the swaps are polled here, and which of a perps operation's two forms the lists show
    private func handleConfigChanged() {
        updatePendingCexSwapRefreshTask()

        let isTransportEnabled = getIsTransportEnabled()
        if self.isTransportEnabled && !isTransportEnabled {
            removeFuturesActivities()
        }
        self.isTransportEnabled = isTransportEnabled

        let isFuturesDisabled = getIsFuturesDisabled()
        guard isFuturesDisabled != self.isFuturesDisabled else { return }
        self.isFuturesDisabled = isFuturesDisabled
        for accountId in byAccountId.keys {
            WalletCoreData.notify(event: .activitiesChanged(accountId: accountId, updatedIds: [], replacedIds: [:]))
        }
    }

    /**
     Only the transport keeps a perps row up to date: the backend pushes its own rows, and the row that replaces a
     local one. So the perps rows go when it is switched off, and the transfers they hid are listed again as the
     history without the transport shows them. The swap rows of the backend stay: the history reads the same rows
     without the transport and refreshes them itself.
     */
    func removeFuturesActivities() {
        for accountId in Array(byAccountId.keys) {
            removeFuturesActivities(accountId: accountId)
        }
    }

    private func removeFuturesActivities(accountId: String) {
        let activities = Array((getAccountState(accountId).byId ?? [:]).values)
        let rows = activities.compactMap { activity -> ApiFuturesActivity? in
            guard case .perps(let perps) = activity else { return nil }
            return perps
        }
        guard !rows.isEmpty else { return }
        log.info("removeFuturesActivities \(accountId, .public) count=\(rows.count)")
        let updatedIds = applyActivitiesPatch(
            accountId: accountId,
            patch: ApiActivitiesPatch(
                accountId: accountId,
                upsert: releaseFuturesLegs(activities, rows: rows),
                removeIds: rows.map(\.id)
            ),
            visibleChain: nil
        )
        WalletCoreData.notify(event: .activitiesChanged(accountId: accountId, updatedIds: updatedIds, replacedIds: [:]))
    }

    /// An update the SDK sent before it switched off can bring a Futures row after the rows went, and it goes as they did
    private func removeFuturesActivitiesIfTransportOff(accountId: String, incoming: [ApiActivity]) {
        guard !getIsTransportEnabled(), incoming.contains(where: { $0.kind == .perps }) else { return }
        removeFuturesActivities(accountId: accountId)
    }

    private func shouldHandleActivities(accountId: String) -> Bool {
        guard !removedAccountIds.contains(accountId) else {
            log.info("ignoring activities for removed account accountId=\(accountId, .public)")
            return false
        }
        return true
    }
    
    private func handleInitialActivities(update: ApiUpdate.InitialActivities) {
        log.info("handleInitialActivities \(update.accountId, .public) mainIds=\(update.mainActivities.count)")
        let previousState = getAccountState(update.accountId)
        addInitialActivities(accountId: update.accountId, mainActivities: update.mainActivities, byTokenId: update.byTokenId)
        let allActivities = update.mainActivities + update.byTokenId.values.flatMap { $0 }
        updatePoisoningCache(accountId: update.accountId, activities: allActivities)
        if let chain = update.chain {
            setIsInitialActivitiesLoadedTrue(accountId: update.accountId, chain: chain);
        }
        var progress = initialMainHistoryProgressByAccountId[update.accountId, default: .init()]
        progress.record(chain: update.chain, hasMore: update.mainHistoryHasMore)
        initialMainHistoryProgressByAccountId[update.accountId] = progress
        _ = reconcileInitialMainHistoryEndState(accountId: update.accountId)
        applyMintedCardsFromStoredActivities(accountId: update.accountId)
        if getAccountState(update.accountId) != previousState {
            WalletCoreData.notify(event: .activitiesChanged(
                accountId: update.accountId,
                updatedIds: unique(allActivities.map(\.id)),
                replacedIds: [:]
            ))
        }
        updatePendingCexSwapRefreshTask()
        log.info("handleInitialActivities \(update.accountId, .public) [done] mainIds=\(update.mainActivities.count)")
    }

    /// Handles the snapshot of a backend-transport subscription. The backend pushes nothing the snapshot carries, so
    /// only the snapshot can replace what the wallet created locally or saw pending before it.
    func handleInitialAccountActivities(update: ApiUpdate.InitialAccountActivities) async {
        let accountId = update.accountId
        let activities = update.activities
        let snapshotIds = Set(activities.map(\.id))
        log.info("handleInitialAccountActivities \(accountId, .public) inUpdate=\(activities.count) hasMore=\(update.hasMore)")

        updatePoisoningCache(accountId: accountId, activities: activities)

        // A row the snapshot carries under the same id is updated in place
        let previousActivities = ((selectLocalActivitiesSlow(accountId: accountId) ?? [])
            + selectPendingActivitiesSlow(accountId: accountId))
            .filter { !snapshotIds.contains($0.id) }
        var reconciliation: ApiReconcileActivityUpdateResult?
        if !previousActivities.isEmpty {
            reconciliation = await reconcileActivityUpdateOnSdk(
                accountId: accountId,
                previousActivities: previousActivities,
                confirmedActivities: activities,
                pendingActivities: nil
            )
        }
        guard shouldHandleActivities(accountId: accountId) else { return }

        // Reconciliation identity is SDK-owned. If the bridge is unavailable, the raw page is stored without
        // inferring replacements or visibility in native code.
        let previousState = getAccountState(accountId)
        let page = reconciliation?.confirmedActivities ?? activities
        addInitialAccountActivities(
            accountId: accountId,
            mainActivities: page,
            hasMore: update.hasMore,
            pageChains: update.chains
        )
        var replacedIds: [String: String] = [:]
        if var patch = reconciliation?.patch {
            replacedIds = patch.replacedIds ?? [:]
            // The page is stored above as history rather than as new activities, which would add it to token
            // histories that are not loaded that far. The rest of the patch concerns the rows held before the snapshot.
            patch.upsert = patch.upsert.filter { !snapshotIds.contains($0.id) }
            applyActivitiesPatch(accountId: accountId, patch: patch, visibleChain: nil)
        }

        // A snapshot carries one page, and a push comes for a change the backend sees while subscribed. A pending row
        // older than the page that settled meanwhile gets neither, so the backend is told which ones are still held.
        // More of them than it reads in one request is a cache gone stale, which reading the history again settles.
        let heldById = getAccountState(accountId).byId ?? [:]
        let heldIds = getHeldBackendActivityIds(byId: heldById, snapshotIds: snapshotIds)
        if heldIds.count > MAX_HELD_ACTIVITIES {
            dropActivitiesBeyondPage(accountId: accountId, pageIds: snapshotIds, pageChains: update.chains)
        } else if !heldIds.isEmpty {
            // The SDK takes the rows, not their ids: it ends a held exchange the backend has deleted as expired
            requestHeldActivitiesRefresh(accountId, heldIds.compactMap { heldById[$0] })
        }

        // The snapshot carries what came while the subscription was away, which the backend does not push
        let newActivities = Self.selectSnapshotNewActivities(page: page, held: previousState, pageChains: update.chains)
        applyNftsFromActivities(accountId: accountId, activities: newActivities, heldById: previousState.byId ?? [:])
        // The stored history too: a card minted while the app was closed may have come before this launch's snapshot
        applyMintedCardsFromStoredActivities(accountId: accountId)
        let isFuturesDisabled = getIsFuturesDisabled()
        notifyAboutNewActivities(accountId: accountId, newActivities: newActivities.filter {
            !getIsActivityHiddenFromList($0, isFuturesDisabled: isFuturesDisabled)
        })
        if !newActivities.isEmpty {
            WalletCoreData.notify(event: .newSnapshotActivities(accountId: accountId, activities: newActivities))
        }
        removeFuturesActivitiesIfTransportOff(accountId: accountId, incoming: page + (reconciliation?.patch.upsert ?? []))

        let state = getAccountState(accountId)
        if state != previousState {
            let previousById = previousState.byId ?? [:]
            let byId = state.byId ?? [:]
            let changedIds = Set(previousById.keys).union(byId.keys).filter { previousById[$0] != byId[$0] }
            WalletCoreData.notify(event: .activitiesChanged(
                accountId: accountId,
                updatedIds: Array(changedIds),
                replacedIds: replacedIds
            ))
        }
        updatePendingCexSwapRefreshTask()
        log.info("handleInitialAccountActivities \(accountId, .public) [done] mainIds=\(getAccountState(accountId).idsMain?.count ?? -1) held=\(heldIds.count)")
    }

    private func reconcileInitialMainHistoryEndState(accountId: String) -> Bool {
        guard let account = AccountStore.accountsById[accountId],
              let progress = initialMainHistoryProgressByAccountId[accountId] else {
            return false
        }
        let current = getAccountState(accountId).isMainHistoryEndReached
        let reconciled = progress.reconciledEndState(
            current: current,
            supportedChains: account.supportedChains
        )
        guard reconciled != current else { return false }
        withAccountState(accountId) {
            $0.isMainHistoryEndReached = reconciled
        }
        return true
    }
    
    private func handleNewActivities(update: ApiUpdate.NewActivities) async {
        log.info("handleNewActivities \(update.accountId, .public) sinceForeground=\(timeSinceLastApplicationWillEnterForeground) mainIds=\(getAccountState(update.accountId).idsMain?.count ?? -1) inUpdate=\(update.activities.count)")
        
        let accountId = update.accountId
        let pendingActivities = update.pendingActivities
        let heldById = getAccountState(accountId).byId ?? [:]
        
        var prevActivities = selectLocalActivitiesSlow(accountId: accountId) ?? []
        if let chain = update.chain {
            prevActivities += selectPendingActivitiesSlow(accountId: accountId, chain: chain) ?? []
        }
        
        let reconciliation = await reconcileActivityUpdateOnSdk(
            accountId: accountId,
            previousActivities: prevActivities,
            confirmedActivities: update.activities,
            pendingActivities: pendingActivities,
            contextActivities: selectCexSwapRefreshContextActivities(
                accountId: accountId,
                pendingCexSwaps: pendingCexSwapActivities(accountId: accountId),
                priorityActivities: update.activities
            ),
            chain: update.chain
        )
        guard shouldHandleActivities(accountId: accountId) else { return }

        // Reconciliation identity is SDK-owned. If the bridge is unavailable, apply the raw update without inferring
        // replacements or hiding/removing activities in native code.
        let replacedIds = reconciliation?.patch.replacedIds ?? [:]
        let adjustedPendingActivities = reconciliation?.pendingActivities ?? pendingActivities
        let newConfirmedActivities = reconciliation?.confirmedActivities ?? update.activities

        var updatedIds: [String]
        if let patch = reconciliation?.patch {
            updatedIds = []
            let oldPendingIds = Self.pendingActivityIdsToReplaceForNewActivities(
                currentPendingActivityIds: getAccountState(accountId).pendingActivityIds,
                chain: update.chain,
                pendingActivities: pendingActivities
            )
            if !oldPendingIds.isEmpty {
                removeActivities(accountId: accountId, deleteIds: oldPendingIds)
                updatedIds.append(contentsOf: oldPendingIds)
            }
            updatedIds.append(contentsOf: applyActivitiesPatch(
                accountId: accountId,
                patch: patch,
                visibleChain: update.chain
            ))
        } else {
            if let chain = update.chain, pendingActivities != nil, let adjustedPendingActivities {
                let oldPendingIds = Self.pendingActivityIdsToReplaceForNewActivities(
                    currentPendingActivityIds: getAccountState(accountId).pendingActivityIds,
                    chain: chain,
                    pendingActivities: pendingActivities
                )
                if !oldPendingIds.isEmpty {
                    removeActivities(accountId: accountId, deleteIds: oldPendingIds)
                }
                addNewActivities(accountId: accountId, newActivities: adjustedPendingActivities, chain: chain)
            }
            addNewActivities(accountId: accountId, newActivities: newConfirmedActivities, chain: update.chain)
            updatedIds = unique((adjustedPendingActivities ?? []).map(\.id) + newConfirmedActivities.map(\.id))
        }

        let upserts = reconciliation?.patch.upsert ?? ((adjustedPendingActivities ?? []) + newConfirmedActivities)
        let visibleUpserts = upserts.filter {
            $0.shouldHide != true
        }
        updatePoisoningCache(accountId: accountId, activities: visibleUpserts)
        applyNftsFromActivities(accountId: accountId, activities: update.activities, heldById: heldById)
        applyMintedCards(accountId: accountId, activities: visibleUpserts)
        removeFuturesActivitiesIfTransportOff(
            accountId: accountId,
            incoming: update.activities + (pendingActivities ?? []) + upserts
        )
        
        if let chain = update.chain {
            setIsInitialActivitiesLoadedTrue(accountId: accountId, chain: chain);
        }
        let isFuturesDisabled = getIsFuturesDisabled()
        notifyAboutNewActivities(accountId: accountId, newActivities: upserts.filter {
            !getIsActivityHiddenFromList($0, isFuturesDisabled: isFuturesDisabled)
        })
        WalletCoreData.notify(event: .activitiesChanged(accountId: accountId, updatedIds: unique(updatedIds), replacedIds: replacedIds))
        updatePendingCexSwapRefreshTask()
        log.info("handleNewActivities \(accountId, .public) [done] mainIds=\(getAccountState(accountId).idsMain?.count ?? -1) inUpdate=\(update.activities.count)")
    }
    
    private func handleNewLocalActivities(update: ApiUpdate.NewLocalActivities) async {
        log.info("newLocalActivity \(update.accountId, .public)")
        let maxDepth = update.activities.count + 20
        let chainActivities = selectRecentNonLocalActivitiesSlow(accountId: update.accountId, count: maxDepth) ?? []
        // The local row of a perps operation stands for the transfer the wallet has just sent, which is a local
        // row as well: the reconciler has to see it to hide it under the operation, and to give it back. It also has
        // to see the backend row of the operation, however far down the history that row is, to drop a local row the
        // SDK reports after it.
        let hasFuturesRow = update.activities.contains { $0.kind == .perps }
        let contextActivities: [ApiActivity]? = hasFuturesRow
            ? getFuturesReconciliationActivities(getAccountState(update.accountId).byId ?? [:])
                + (selectLocalActivitiesSlow(accountId: update.accountId) ?? [])
                + update.activities
            : nil
        let reconciliation = await reconcileActivityUpdateOnSdk(
            accountId: update.accountId,
            previousActivities: update.activities,
            confirmedActivities: chainActivities,
            pendingActivities: nil,
            contextActivities: contextActivities
        )
        guard shouldHandleActivities(accountId: update.accountId) else { return }
        // Fail closed when SDK reconciliation is unavailable: keep local and chain rows separate until a later patch.
        let replacedIds = reconciliation?.patch.replacedIds ?? [:]
        var updatedIds = update.activities.map(\.id)
        addNewActivities(accountId: update.accountId, newActivities: update.activities, chain: nil)
        if let patch = reconciliation?.patch {
            updatedIds.append(contentsOf: applyActivitiesPatch(
                accountId: update.accountId,
                patch: patch,
                visibleChain: nil
            ))
        }
        removeFuturesActivitiesIfTransportOff(
            accountId: update.accountId,
            incoming: update.activities + (reconciliation?.patch.upsert ?? [])
        )
        WalletCoreData.notify(event: .activitiesChanged(
            accountId: update.accountId,
            updatedIds: unique(updatedIds),
            replacedIds: replacedIds
        ))
    }

    /// Not awaited: the backend answers with `newActivities` updates, which are handled in their turn
    static func refreshHeldActivitiesOnSdk(accountId: String, activities: [ApiActivity]) {
        Task {
            do {
                try await Api.refreshHeldActivities(accountId: accountId, activities: activities)
            } catch {
                log.error("refreshHeldActivities failed accountId=\(accountId, .public) error=\(error, .public)")
            }
        }
    }

    private func reconcileActivityUpdateOnSdk(
        accountId: String,
        previousActivities: [ApiActivity],
        confirmedActivities: [ApiActivity],
        pendingActivities: [ApiActivity]?,
        contextActivities: [ApiActivity]? = nil,
        chain: ApiChain? = nil
    ) async -> ApiReconcileActivityUpdateResult? {
        do {
            return try await Api.reconcileActivityUpdate(
                accountId: accountId,
                previousActivities: previousActivities,
                confirmedActivities: confirmedActivities,
                pendingActivities: pendingActivities,
                contextActivities: contextActivities,
                chain: chain
            )
        } catch {
            log.error("reconcileActivityUpdate failed accountId=\(accountId, .public) error=\(error, .public)")
            return nil
        }
    }

    // MARK: - Fetch methods
    
    func fetchAllActivities(accountId: String, limit: Int, shouldLoadWithBudget: Bool) async throws {
        
        var toTimestamp = selectLastMainTxTimestamp(accountId: accountId)
        var fetchedActivities: [ApiActivity] = []
        
        var hasMore = true
        while hasMore {
            let result = try await Api.fetchPastActivities(accountId: accountId, limit: limit, tokenId: nil, toTimestamp: toTimestamp)
            guard shouldHandleActivities(accountId: accountId) else { return }
            let activities = result.activities
            let apiHasMore = result.hasMore
            if activities.isEmpty {
                updateActivitiesIsHistoryEndReached(accountId: accountId, tokenId: nil, isReached: true)
                break
            }
            let poisoningCache = getPoisoningCache(accountId)
            updatePoisoningCache(accountId: accountId, activities: activities)
            let hideTinyTransfers = AppStorageHelper.hideTinyTransfers
            let isFuturesDisabled = getIsFuturesDisabled()
            let filteredResult = activities.filter {
                if getIsActivityHiddenFromList($0, isFuturesDisabled: isFuturesDisabled) { return false }
                guard case .transaction(let transaction) = $0 else { return true }
                if shouldHideBecauseOfNft(accountId: accountId, transaction: transaction) {
                    return false
                }
                if hideTinyTransfers && $0.isTinyOrScamTransaction {
                    return false
                }
                return !poisoningCache.isTransactionWithPoisoning(transaction: transaction)
            }
            fetchedActivities.append(contentsOf: activities)
            hasMore = apiHasMore
                && (
                    filteredResult.count < limit
                    && fetchedActivities.count < limit
                )
            toTimestamp = activities.last!.timestamp
        }
        
        fetchedActivities.sort(by: <)
        
        let accountState = getAccountState(accountId)
        var byId = accountState.byId ?? [:]
        var newIds: [String] = []
        for activity in fetchedActivities {
            if upsertActivity(activity, in: &byId) {
                newIds.append(activity.id)
            }

        }
        
        var idsMain = Array(OrderedSet(
            (accountState.idsMain ?? []) + newIds
        ))
        idsMain.sort {
            compareActivityIds($0, $1, byId: byId)
        }
        
        withAccountState(accountId) {
            $0.byId = byId
            $0.idsMain = idsMain
        }
        
        log.info("[inf] got new ids: \(newIds.count)")
        updatePendingCexSwapRefreshTask()
        
        if shouldLoadWithBudget {
            await Task.yield()
            try await fetchAllActivities(accountId: accountId, limit: limit, shouldLoadWithBudget: false)
        }
    }
    
    func fetchTokenActivities(accountId: String, limit: Int, token: ApiToken, shouldLoadWithBudget: Bool) async throws {
        var accountState = getAccountState(accountId)
        var byId = accountState.byId ?? [:]
        
        var fetchedActivities: [ApiActivity] = []
        var tokenIds = accountState.idsByTokenId?[token.tokenId] ?? []
        var toTimestamp = tokenIds
            .last(where: { getIsIdSuitableForFetchingTimestamp(activity: byId[$0]) })
            .flatMap { id in byId[id]?.timestamp }
        
        var hasMore = true
        while hasMore {
            let result = try await fetchPastActivities(accountId, limit, token.tokenId, toTimestamp)
            guard shouldHandleActivities(accountId: accountId) else { return }
            let activities = result.activities
            let apiHasMore = result.hasMore
            if activities.isEmpty {
                updateActivitiesIsHistoryEndReached(accountId: accountId, tokenId: token.tokenId, isReached: true)
                break
            }
            if !apiHasMore {
                updateActivitiesIsHistoryEndReached(accountId: accountId, tokenId: token.tokenId, isReached: true)
            }
            let poisoningCache = getPoisoningCache(accountId)
            updatePoisoningCache(accountId: accountId, activities: activities)
            let hideTinyTransfers = AppStorageHelper.hideTinyTransfers
            let isFuturesDisabled = getIsFuturesDisabled()
            let filteredResult = activities.filter {
                if getIsActivityHiddenFromList($0, isFuturesDisabled: isFuturesDisabled) { return false }
                guard case .transaction(let transaction) = $0 else { return true }
                if shouldHideBecauseOfNft(accountId: accountId, transaction: transaction) {
                    return false
                }
                if hideTinyTransfers && $0.isTinyOrScamTransaction {
                    return false
                }
                return !poisoningCache.isTransactionWithPoisoning(transaction: transaction)
            }
            fetchedActivities.append(contentsOf: activities)
            hasMore = apiHasMore
                && (
                    filteredResult.count < limit
                    && fetchedActivities.count < limit
                )
            toTimestamp = activities.last!.timestamp
        }
        
        fetchedActivities.sort(by: <)
        
        accountState = getAccountState(accountId)
        byId = accountState.byId ?? [:]
        var newIds: [String] = []
        for activity in fetchedActivities {
            if upsertActivity(activity, in: &byId) {
                newIds.append(activity.id)
            }

        }
        
        tokenIds = mergeSortedActivityIds(newIds, accountState.idsByTokenId?[token.tokenId] ?? [], byId: byId)
        var idsByTokenId = accountState.idsByTokenId ?? [:]
        idsByTokenId[token.tokenId] = tokenIds
        
        withAccountState(accountId) {
            $0.byId = byId
            $0.idsByTokenId = idsByTokenId
        }
        
        log.info("[inf] got new ids \(token.tokenId): \(newIds.count)")
        updatePendingCexSwapRefreshTask()
        
        if shouldLoadWithBudget,
           getAccountState(accountId).isHistoryEndReachedByTokenId?[token.tokenId] != true {
            await Task.yield()
            try await fetchTokenActivities(accountId: accountId, limit: limit, token: token, shouldLoadWithBudget: false)
        }
    }
    
    // MARK: - Poisoning cache
    
    func updatePoisoningCache(accountId: String, activities: some Collection<ApiActivity>) {
        guard !removedAccountIds.contains(accountId) else { return }
        var cache = self.poisoningCacheById[accountId, default: PoisoningCache()]
        cache.update(activities: activities)
        self.poisoningCacheById[accountId] = cache
    }

    public func isTransactionWithPoisoning(accountId: String, transaction: ApiTransactionActivity) -> Bool {
        let cache = poisoningCacheById[accountId, default: PoisoningCache()]
        return cache.isTransactionWithPoisoning(transaction: transaction)
    }
    
    // MARK: - Activity details
    
    public func getActivity(accountId: String, activityId: String) -> ApiActivity? {
        getAccountState(accountId).byId?[activityId]
    }

    private func shouldSkipCallContractReplacement(existingActivity: ApiActivity?, newActivity: ApiActivity) -> Bool {
        guard newActivity.type == .callContract else {
            return false
        }
        // The record of reserve keys is a contract call the user made on purpose, so history keeps it
        if case .transaction(let transaction) = newActivity, transaction.reserveKeyRegistration != nil {
            return false
        }
        guard let existingActivity else {
            return true
        }
        return existingActivity.type != .callContract
    }

    private func upsertActivity(_ activity: ApiActivity, in byId: inout [String: ApiActivity]) -> Bool {
        let existingActivity = byId[activity.id]
        if shouldSkipCallContractReplacement(existingActivity: existingActivity, newActivity: activity) {
            return false
        }
        byId[activity.id] = preserveActivityStatusProgress(existingActivity: existingActivity, incomingActivity: activity)
        return true
    }
    
    public func fetchActivityDetails(accountId: String, activity: ApiActivity) async throws -> ApiActivity {
        let fetchedActivity = try await Api.fetchActivityDetails(accountId: accountId, activity: activity)
        var didUpdate = false
        var resultActivity = fetchedActivity
        withAccountState(accountId) {
            var byId = $0.byId ?? [:]
            let existingActivity = byId[fetchedActivity.id]
            if shouldSkipCallContractReplacement(existingActivity: existingActivity, newActivity: fetchedActivity) {
                resultActivity = existingActivity ?? activity
                return
            }
            _ = upsertActivity(fetchedActivity, in: &byId)
            $0.byId = byId
            didUpdate = true
        }
        if didUpdate {
            WalletCoreData.notify(event: .activitiesChanged(accountId: accountId, updatedIds: [fetchedActivity.id], replacedIds: [:]))
        }
        return resultActivity
    }
    
    // MARK: - Persistence
    
    func use(db: any DatabaseWriter) {
        self._db = db
        do {
            let (fetchedAccountStates, accountIds) = try db.read { db in
                let accountStates = try AccountState.fetchAll(db)
                let accountIds = try String.fetchAll(db, sql: "SELECT id FROM accounts")
                return (accountStates, accountIds)
            }
            observedAccountIds = Set(accountIds)
            // A verdict an earlier version stored is dropped before the comparison, so it cannot force a rewrite
            // of every account at launch; the next ordinary save removes it from disk.
            let storedAccountStates = fetchedAccountStates.map { state in
                var state = state
                state.isHistoryEndReachedByTokenId = nil
                return state
            }
            let accountStates = storedAccountStates.map { $0.persistenceSnapshot() }
            if accountStates != storedAccountStates {
                try db.write { db in
                    for accountState in accountStates {
                        try accountState.upsert(db)
                    }
                }
            }
            updateFromDb(accountStates: accountStates)

            let observation = ValueObservation.tracking { db in
                try String.fetchAll(db, sql: "SELECT id FROM accounts")
            }
            accountsObserver = Task { [weak self] in
                do {
                    for try await accountIds in observation.values(in: db) {
                        await self?.updateFromDb(accountIds: accountIds)
                    }
                } catch {
                    log.error("accountsObserver: \(error, .public)")
                }
            }
        } catch {
            log.error("accountStates intial load: \(error, .public)")
        }
        isFuturesDisabled = getIsFuturesDisabled()
        isTransportEnabled = getIsTransportEnabled()
        WalletCoreData.add(eventObserver: self)
        updatePendingCexSwapRefreshTask()
    }
    
    private func updateFromDb(accountStates: [AccountState]) {
        log.info("updateFromDb accounts=\(accountStates.count)")
        let newByAccountId = accountStates.dictionaryByKey(\.accountId)
        let oldByAccountId = self.byAccountId
        self.byAccountId = newByAccountId
        for (accountId, newAccountState) in newByAccountId {
            if oldByAccountId[accountId] != newAccountState {
                if let activities = newAccountState.byId?.values {
                    updatePoisoningCache(accountId: accountId, activities: activities)
                }
                WalletCoreData.notify(event: .activitiesChanged(accountId: accountId, updatedIds: [], replacedIds: [:]))
            }
        }
    }

    private func updateFromDb(accountIds: [String]) {
        let accountIds = Set(accountIds)
        let deletedAccountIds = observedAccountIds.subtracting(accountIds)
        let addedAccountIds = accountIds.subtracting(observedAccountIds)
        observedAccountIds = accountIds
        removedAccountIds.formUnion(deletedAccountIds)
        removedAccountIds.subtract(addedAccountIds)

        for accountId in deletedAccountIds {
            byAccountId[accountId] = nil
            pendingCardMints.remove(accountId: accountId)
            initialMainHistoryProgressByAccountId[accountId] = nil
            poisoningCacheById[accountId] = nil
            WalletCoreData.notify(event: .activitiesChanged(accountId: accountId, updatedIds: [], replacedIds: [:]))
        }
        if !deletedAccountIds.isEmpty {
            updatePendingCexSwapRefreshTask()
        }
    }

    func getNewestActivityTimestamps(accountId: String) -> [String: Int64]? {
        getAccountState(accountId).newestActivitiesByTokenId?.mapValues(\.timestamp)
    }
    
    private func save(accountId: String) {
        do {
            let accountState = getAccountState(accountId).persistenceSnapshot()
            try db.write { db in
                try accountState.upsert(db)
            }
        } catch {
            log.error("save error: \(error, .public)")
        }
    }
    
    func clean() {
        pendingCardMints.removeAll()
        pendingCexSwapRefreshTask?.cancel()
        pendingCexSwapRefreshTask = nil
        byAccountId = [:]
        initialMainHistoryProgressByAccountId = [:]
        poisoningCacheById = [:]
        do {
            _ = try db.write { db in
                try AccountState.deleteAll(db)
            }
        } catch {
            log.error("clean failed: \(error)")
        }
    }
    
    /// Clears downloaded history while keeping the store connected to the account database.
    public func clearCache() throws {
        _ = try db.write { db in
            try AccountState.deleteAll(db)
        }
        let accountIds = Array(byAccountId.keys)
        pendingCexSwapRefreshTask?.cancel()
        pendingCexSwapRefreshTask = nil
        byAccountId = [:]
        initialMainHistoryProgressByAccountId = [:]
        poisoningCacheById = [:]
        for accountId in accountIds {
            WalletCoreData.notify(event: .activitiesChanged(accountId: accountId, updatedIds: [], replacedIds: [:]))
        }
    }
    
    // MARK: - Impl
    
    /**
     Used for the initial activities insertion into `global`.
     Token activity IDs are merged because different chains can report the same cross-chain swap token.
     */
    func addInitialActivities(accountId: String, mainActivities: [ApiActivity], byTokenId: [String: [ApiActivity]]) {
        
        let currentState = getAccountState(accountId)
        
        var byId = currentState.byId ?? [:]
        let allActivities = mainActivities + byTokenId.values.flatMap { $0 }
        for activity in allActivities {
            _ = upsertActivity(activity, in: &byId)
        }
        
        // Activities from different blockchains arrive separately, which causes the order to be disrupted
        let idsMain = mergeActivityIdsToMaxTime(
            mainActivities.compactMap { byId[$0.id] == nil ? nil : $0.id },
            currentState.idsMain ?? [],
            byId: byId
        )
        
        var idsByTokenId = currentState.idsByTokenId ?? [:]
        let newIdsByTokenId = byTokenId.mapValues { activities in
            activities.compactMap { byId[$0.id] == nil ? nil : $0.id }
        }
        for (tokenId, ids) in newIdsByTokenId {
            idsByTokenId[tokenId] = mergeSortedActivityIds(ids, idsByTokenId[tokenId] ?? [], byId: byId)
        }
        
        let newestActivitiesByTokenId = _getNewestActivitiesByTokenId(byId: byId, idsByTokenId: idsByTokenId, newestActivitiesByTokenId: currentState.newestActivitiesByTokenId, tokenIds: newIdsByTokenId.keys)
        
        withAccountState(accountId) {
            $0.byId = byId
            $0.idsMain = idsMain
            $0.idsByTokenId = idsByTokenId
            $0.newestActivitiesByTokenId = newestActivitiesByTokenId
        }
    }
    
    /**
     Stores the page of an `initialAccountActivities` update: one main-history page the backend merged for all the
     wallets of the account.

     The page is also the pending list of every chain. The backend pushes nothing the snapshot carries, and the next
     pending list of a chain only when it differs from the snapshot's. So a pending activity the snapshot lacks was
     finalized under another id or dropped while the subscription was away, and no later update removes it.

     The page holds every activity newer than its oldest one. The history held before it stays when the page reaches
     it, which an activity they share shows, and ends where it did. Otherwise what happened between the two is in
     neither, and the history would be paged on from below that gap, so it is forgotten and read again. A page that is
     the whole history leaves no gap, whatever it lacks.

     The page is added to the token histories that are loaded: the activities that came while the subscription was
     away are in none of them, and nothing else adds an activity above the ones a history holds.

     With `pageChains` the page is that of those chains alone, and the wallet reads the history of the others itself
     (`addInitialActivities`). All of the above then concerns these chains only. A page that reaches the history held
     comes so on each retry of a chain the snapshot failed for, whose rows stay. Otherwise the page is the first one of
     its chains, as a chain reports it: a page with more beyond it bounds the history at its end until the pages that
     follow reach as far, and the history ends once every chain has reported its end.
     */
    func addInitialAccountActivities(
        accountId: String,
        mainActivities: [ApiActivity],
        hasMore: Bool,
        pageChains: [ApiChain]? = nil
    ) {
        let initialIdSet = Set(mainActivities.map(\.id))

        let previous = getAccountState(accountId)
        let previousPendingIds = (previous.pendingActivityIds ?? [:]).values.flatMap { $0 }.filter { id in
            guard let pageChains else { return true }
            return previous.byId?[id].map { isActivity($0, ofChains: pageChains) } ?? false
        }
        removeActivities(accountId: accountId, deleteIds: previousPendingIds.filter { !initialIdSet.contains($0) })

        let held = getAccountState(accountId)
        let doesPageReachHistory = (held.idsMain ?? []).contains { id in
            initialIdSet.contains(id) && getIsIdSuitableForFetchingTimestamp(activity: held.byId?[id])
        }
        let isHistoryDropped = hasMore && !doesPageReachHistory
        if isHistoryDropped {
            dropActivitiesBeyondPage(accountId: accountId, pageIds: initialIdSet, pageChains: pageChains)
        }

        let currentState = getAccountState(accountId)
        var byId = currentState.byId ?? [:]
        for activity in mainActivities {
            _ = upsertActivity(activity, in: &byId)
        }
        let pageActivities = mainActivities.filter { byId[$0.id] != nil }
        let pageIds = pageActivities.map(\.id)

        let nonInitialIdsMain = (currentState.idsMain ?? []).filter { !initialIdSet.contains($0) }
        let idsMain = pageChains != nil && isHistoryDropped
            ? mergeActivityIdsToMaxTime(pageIds, nonInitialIdsMain, byId: byId)
            : mergeSortedActivityIds(pageIds, nonInitialIdsMain, byId: byId)

        var idsByTokenId = currentState.idsByTokenId ?? [:]
        let pageIdsByTokenId = buildActivityIdsByTokenId(pageActivities).filter { idsByTokenId[$0.key] != nil }
        for (tokenId, ids) in pageIdsByTokenId {
            idsByTokenId[tokenId] = mergeSortedActivityIds(ids, idsByTokenId[tokenId] ?? [], byId: byId)
        }
        let newestActivitiesByTokenId = _getNewestActivitiesByTokenId(
            byId: byId,
            idsByTokenId: idsByTokenId,
            newestActivitiesByTokenId: currentState.newestActivitiesByTokenId,
            tokenIds: pageIdsByTokenId.keys
        )

        // The stored rows tell: a row held as settled stays so when a lagging page calls it pending
        let pagePendingActivityIds = groupPendingActivityIdsByChain(pageIds.compactMap { byId[$0] })

        if let pageChains {
            // The held pending rows that touch none of the chains stay, beside the rows of the page listed under the
            // same chain
            var pendingActivityIds = (currentState.pendingActivityIds ?? [:]).mapValues { ids in
                ids.filter { id in
                    !initialIdSet.contains(id) && byId[id].map { !isActivity($0, ofChains: pageChains) } ?? false
                }
            }
            for (chain, ids) in pagePendingActivityIds {
                pendingActivityIds[chain, default: []].append(contentsOf: ids)
            }
            let nextPendingActivityIds = pendingActivityIds.filter { entry in !entry.value.isEmpty }
            withAccountState(accountId) {
                $0.byId = byId
                $0.idsMain = idsMain
                $0.idsByTokenId = idsByTokenId
                $0.newestActivitiesByTokenId = newestActivitiesByTokenId
                $0.pendingActivityIds = nextPendingActivityIds
            }
            for chain in pageChains {
                setIsInitialActivitiesLoadedTrue(accountId: accountId, chain: chain)
            }
            // A page with more beyond it that reaches the history held says nothing of where that history ends
            guard !hasMore || isHistoryDropped else { return }
            var progress = initialMainHistoryProgressByAccountId[accountId, default: .init()]
            for chain in pageChains {
                progress.record(chain: chain, hasMore: hasMore)
            }
            initialMainHistoryProgressByAccountId[accountId] = progress
            _ = reconcileInitialMainHistoryEndState(accountId: accountId)
            return
        }

        let chains = AccountStore.accountsById[accountId]?.supportedChains ?? []
        let isInitialLoadedByChain = Dictionary(uniqueKeysWithValues: chains.map { ($0.rawValue, true) })

        withAccountState(accountId) {
            $0.byId = byId
            $0.idsMain = idsMain
            $0.idsByTokenId = idsByTokenId
            $0.newestActivitiesByTokenId = newestActivitiesByTokenId
            $0.pendingActivityIds = pagePendingActivityIds
            // The history a page reaches ends where it did; one it does not reach is forgotten with its end
            $0.isMainHistoryEndReached = hasMore ? currentState.isMainHistoryEndReached : true
            $0.isInitialLoadedByChain = isInitialLoadedByChain
        }
        // The progress the chains reported one by one says nothing about a page of all of them
        initialMainHistoryProgressByAccountId[accountId] = nil
    }

    /**
     The rows of a snapshot page that get what new activities get: the incoming sound, the NFTs they move, a bought NFT
     shown. A snapshot comes on every connect and carries what came while the subscription was away, which the backend
     does not push. So the rows the account has not held as settled are new activities, as they would have come without
     the transport, once the account has loaded the history of the page's chains before (`held`): a first load is no
     news, as a chain's first page is not.
     */
    static func selectSnapshotNewActivities(page: [ApiActivity], held: AccountState, pageChains: [ApiChain]?) -> [ApiActivity] {
        let isInitialLoadedByChain = held.isInitialLoadedByChain ?? [:]
        let hadHistory = pageChains.map { chains in
            chains.contains { isInitialLoadedByChain[$0.rawValue] == true }
        } ?? isInitialLoadedByChain.values.contains(true)
        guard hadHistory else { return [] }
        let heldById = held.byId ?? [:]
        return page.filter { activity in heldById[activity.id].map { getIsActivityPending($0) } ?? true }
    }

    /// Whether the activity touches one of the chains, a swap by either side
    private func isActivity(_ activity: ApiActivity, ofChains chains: [ApiChain]) -> Bool {
        activity.chains.contains { chains.contains($0) }
    }

    /// The pending activities among the given ones, by the chain whose pending list they belong to
    private func groupPendingActivityIdsByChain(_ activities: [ApiActivity]) -> [String: [String]] {
        var idsByChain: [String: [String]] = [:]
        for activity in activities {
            guard getIsActivityIndexed(activity), !getIsIdLocal(activity.id), getIsActivityPending(activity),
                  let chain = getChainByTokenId(activity.tokenId) else { continue }
            idsByChain[chain.rawValue, default: []].append(activity.id)
        }
        return idsByChain
    }

    /**
     Leaves the account only the activities of a snapshot page and its local ones, listed or hidden: the history beyond
     the page is read again from the backend as the user scrolls, main and token lists alike. With `pageChains` only
     the activities of those chains are left so.
     */
    private func dropActivitiesBeyondPage(accountId: String, pageIds: Set<String>, pageChains: [ApiChain]? = nil) {
        let byId = getAccountState(accountId).byId ?? [:]
        removeActivities(
            accountId: accountId,
            deleteIds: byId.values
                .filter { activity in
                    guard !pageIds.contains(activity.id), !getIsIdLocal(activity.id) else { return false }
                    guard let pageChains else { return true }
                    return isActivity(activity, ofChains: pageChains)
                }
                .map(\.id)
        )
        withAccountState(accountId) { state in
            // A token history that is left empty is not loaded: it is read from its start
            state.idsByTokenId = state.idsByTokenId?.filter { !$0.value.isEmpty }
            state.isHistoryEndReachedByTokenId = nil
            state.isMainHistoryEndReached = nil
        }
    }

    /**
     Adds newly created activities to the main history and to the histories of their tokens, and updates the ones the
     account already lists where they are.
     */
    /// `chain` is necessary when adding pending activities
    private func addNewActivities(accountId: String, newActivities: [ApiActivity], chain: ApiChain?) {
        if newActivities.isEmpty {
            return
        }
        
        let currentState = getAccountState(accountId)
        
        var byId = currentState.byId ?? [:]
        var storedNewActivities: [ApiActivity] = []
        for activity in newActivities {
            if let existingActivity = byId[activity.id],
               isNonPendingActivity(existingActivity),
               getIsActivityPending(activity) {
                log.error("activity status regression id=\(activity.id, .public) oldStatus=\(activityStatusString(existingActivity), .public) newStatus=\(activityStatusString(activity), .public) oldHash=\(activityHash(existingActivity), .public) newHash=\(activityHash(activity), .public)")
            }
            if upsertActivity(activity, in: &byId) {
                storedNewActivities.append(activity)
            }

        }
        
        withAccountState(accountId) { state in
            state.byId = byId
            indexStoredActivities(storedNewActivities, chain: chain, in: &state)
        }
    }

    /**
     Updates presentation indexes for activities that are already stored exactly in byId.

     A listed activity enters no history it is not in. It is reported again when it changes (a swap the backend settled,
     however old), and a history that is not loaded as far as that activity would hold it below a gap, or alone, and
     then be paged from it past everything that came after.
     */
    private func indexStoredActivities(_ activities: [ApiActivity], chain: ApiChain?, in state: inout AccountState) {
        if activities.isEmpty {
            return
        }

        let byId = state.byId ?? [:]
        let heldIdsMain = state.idsMain
        let heldIdsByTokenId = state.idsByTokenId ?? [:]
        let mainIdSet = Set(heldIdsMain ?? [])
        let newIdsByTokenId = buildActivityIdsByTokenId(activities)
        let isInTokenHistory: (String, String) -> Bool = { id, tokenId in
            heldIdsByTokenId[tokenId]?.contains(id) == true
        }
        let listedIds = Set(activities.filter { activity in
            mainIdSet.contains(activity.id)
                || getActivityTokenIds(activity).contains { isInTokenHistory(activity.id, $0) }
        }.map(\.id))

        // Activities from different blockchains arrive separately, which causes the order to be disrupted. A listed
        // activity is merged into the histories it is in as well: its place there may have changed with it.
        let mainIds = activities.map(\.id).filter { !listedIds.contains($0) || mainIdSet.contains($0) }
        let idsMain = mainIds.isEmpty ? heldIdsMain : mergeSortedActivityIds(mainIds, heldIdsMain ?? [], byId: byId)

        var idsByTokenId = heldIdsByTokenId
        for (tokenId, ids) in newIdsByTokenId {
            let enteredIds = ids.filter { !listedIds.contains($0) || isInTokenHistory($0, tokenId) }
            if !enteredIds.isEmpty {
                idsByTokenId[tokenId] = mergeSortedActivityIds(enteredIds, heldIdsByTokenId[tokenId] ?? [], byId: byId)
            }
        }

        let newestActivitiesByTokenId = _getNewestActivitiesByTokenId(
            byId: byId,
            idsByTokenId: idsByTokenId,
            newestActivitiesByTokenId: state.newestActivitiesByTokenId,
            tokenIds: newIdsByTokenId.keys
        )

        let oldLocalIds = state.localActivityIds ?? []
        let newLocalIds = activities.filter { getIsIdLocal($0.id) }.map(\.id)
        let localActivityIds = Array(Set(oldLocalIds + newLocalIds))

        state.idsMain = idsMain
        state.idsByTokenId = idsByTokenId
        state.newestActivitiesByTokenId = newestActivitiesByTokenId
        state.localActivityIds = localActivityIds
        if let chain {
            state.updatePendingActivityIds(activities, chain: chain)
        }
    }
    
    private func setIsInitialActivitiesLoadedTrue(accountId: String, chain: ApiChain) {
        withAccountState(accountId) {
            var isInitialLoadedByChain = $0.isInitialLoadedByChain ?? [:]
            isInitialLoadedByChain[chain.rawValue] = true
            $0.isInitialLoadedByChain = isInitialLoadedByChain
        }
    }
    
    private func selectLocalActivitiesSlow(accountId: String) -> [ApiActivity]? {
        if let state = byAccountId[accountId], let localIds = state.localActivityIds, let byId = state.byId {
            return localIds.compactMap { byId[$0] }
        }
        return nil
    }
    
    private func selectPendingActivitiesSlow(accountId: String, chain: ApiChain) -> [ApiActivity]? {
        if let state = byAccountId[accountId], let pendingIds = state.pendingActivityIds?[chain.rawValue], let byId = state.byId {
            return pendingIds.compactMap { byId[$0] }
        }
        return nil
    }
    
    /// The pending activities of every chain
    private func selectPendingActivitiesSlow(accountId: String) -> [ApiActivity] {
        guard let state = byAccountId[accountId], let pendingActivityIds = state.pendingActivityIds, let byId = state.byId else {
            return []
        }
        return unique(pendingActivityIds.values.flatMap { $0 }).compactMap { byId[$0] }
    }
    
    private func selectRecentNonLocalActivitiesSlow(accountId: String, count: Int) -> [ApiActivity]? {
        guard let state = byAccountId[accountId], let mainIds = state.idsMain, let byId = state.byId else {
            return nil
        }
        var result: [ApiActivity] = []
        for id in mainIds {
            if result.count >= count {
                break
            }
            if getIsIdLocal(id) {
                continue
            }
            if let activity = byId[id] {
                result.append(activity)
            }
        }
        return result
    }

    private func updatePendingCexSwapRefreshTask() {
        guard shouldPollCurrentAccountSwaps() else {
            pendingCexSwapRefreshTask?.cancel()
            pendingCexSwapRefreshTask = nil
            return
        }

        guard pendingCexSwapRefreshTask == nil else {
            return
        }

        pendingCexSwapRefreshTask = Task { [weak self] in
            await self?.pendingCexSwapRefreshLoop()
        }
    }

    private func pendingCexSwapRefreshLoop() async {
        defer {
            pendingCexSwapRefreshTask = nil
            updatePendingCexSwapRefreshTask()
        }

        while !Task.isCancelled {
            await refreshPendingCexSwapsForCurrentAccount()

            guard shouldPollCurrentAccountSwaps() else {
                return
            }

            let interval = isAppFocused ? CEX_SWAP_REFRESH_INTERVAL : CEX_SWAP_REFRESH_INTERVAL_NOT_FOCUSED
            do {
                try await Task.sleep(for: .seconds(interval))
            } catch {
                return
            }
        }
    }

    private func refreshPendingCexSwapsForCurrentAccount() async {
        guard let accountId = AccountStore.accountId else {
            return
        }
        await refreshPendingCexSwaps(accountId: accountId)
    }

    private func refreshPendingCexSwaps(accountId: String) async {
        // The backend transport follows the swaps itself and pushes every change of their rows
        guard !ConfigStore.shared.isTransportEnabled else {
            return
        }
        let pendingCexSwaps = pendingCexSwapActivities(accountId: accountId)
        let items = pendingCexSwapIds(accountId: accountId).map { ApiFetchSwapItem(id: $0, chain: .ton) }
        guard !items.isEmpty else {
            return
        }

        do {
            let existingActivities = selectCexSwapRefreshContextActivities(
                accountId: accountId,
                pendingCexSwaps: pendingCexSwaps
            )
            let result = try await Api.fetchSwaps(accountId: accountId, items: items, existingActivities: existingActivities)
            let updatedIds = unique(applyFetchedCexSwaps(accountId: accountId, result: result))
            if !updatedIds.isEmpty {
                WalletCoreData.notify(event: .activitiesChanged(accountId: accountId, updatedIds: updatedIds, replacedIds: [:]))
            }
        } catch {
            log.error("refreshPendingCexSwaps: \(error, .public)")
        }
    }

    private func selectCexSwapRefreshContextActivities(
        accountId: String,
        pendingCexSwaps: [ApiActivity],
        priorityActivities: [ApiActivity] = []
    ) -> [ApiActivity] {
        let state = getAccountState(accountId)
        var byId = state.byId ?? [:]

        var ids = OrderedSet<String>()
        func append(_ activity: ApiActivity?) {
            guard let activity, ids.count < CEX_SWAP_REFRESH_CONTEXT_LIMIT else {
                return
            }
            byId[activity.id] = activity
            ids.append(activity.id)
        }
        func appendId(_ id: String) {
            append(byId[id])
        }

        // Keep active CEX/local/pending state ahead of an incoming bulk slice; it drives the SDK's forced refresh and
        // identity-only projection. CEX-owned source rows are selected from byId rather than presentation indexes so a
        // hidden source can be unhidden by a later SDK patch. Main/token-history rows provide older context afterwards.
        for activity in pendingCexSwaps {
            append(activity)
        }
        // The swap of a Futures deposit says nothing without the transfer it is matched to
        for activity in byId.values where activity.extra?.perpsDeposit?.isPending == true {
            append(activity)
        }
        for activity in byId.values where activity.extra?.reconciliation?.reason == "cex-swap" {
            append(activity)
        }
        for activity in getFuturesReconciliationActivities(byId) {
            append(activity)
        }
        for id in state.localActivityIds ?? [] {
            appendId(id)
        }
        if let pendingActivityIds = state.pendingActivityIds {
            for pendingIds in pendingActivityIds.values {
                for id in pendingIds {
                    appendId(id)
                }
            }
        }
        // The SDK receives the incoming rows on their own. Here it needs the version the store holds under the same
        // id: that one knows the chain legs a settled swap summary hides, and the incoming copy may not.
        for activity in priorityActivities {
            append(byId[activity.id] ?? activity)
        }
        for id in state.idsMain ?? [] {
            appendId(id)
        }
        if let idsByTokenId = state.idsByTokenId {
            for tokenIds in idsByTokenId.values {
                for id in tokenIds {
                    appendId(id)
                }
            }
        }

        return ids.compactMap { byId[$0] }
    }

    /// Whether the current account holds pending swaps that nothing but this store follows
    private func shouldPollCurrentAccountSwaps() -> Bool {
        guard !ConfigStore.shared.isTransportEnabled, let accountId = AccountStore.accountId else {
            return false
        }
        return !pendingCexSwapIds(accountId: accountId).isEmpty
    }

    private func pendingCexSwapIds(accountId: String) -> [String] {
        getPolledBackendSwapIds((getAccountState(accountId).byId ?? [:]).values)
    }

    private func pendingCexSwapActivities(accountId: String) -> [ApiActivity] {
        let byId = getAccountState(accountId).byId ?? [:]
        return byId.values.filter(getShouldPollSwap)
    }

    func applyFetchedCexSwaps(accountId: String, result: ApiFetchSwapsResult) -> [String] {
        guard var patch = result.patch else {
            log.error("fetchSwaps returned no SDK reconciliation patch")
            return []
        }

        // Other updates can settle swaps while the polling request is in flight
        let byId = getAccountState(accountId).byId ?? [:]
        patch.upsert = patch.upsert.map { activity in
            guard case .swap(let swap) = activity,
                  swap.cex != nil || getIsBackendSwapId(swap.id) else {
                return activity
            }
            return preserveActivityStatusProgress(existingActivity: byId[activity.id], incomingActivity: activity)
        }

        return applyActivitiesPatch(accountId: accountId, patch: patch, visibleChain: nil)
    }

    @discardableResult
    func applyActivitiesPatch(accountId: String, patch: ApiActivitiesPatch, visibleChain: ApiChain?) -> [String] {
        var updatedIds: [String] = []
        let hiddenUpsertIds = patch.upsert.filter { !getIsActivityIndexed($0) }.map(\.id)

        if !hiddenUpsertIds.isEmpty {
            updatedIds.append(contentsOf: removeActivityIdsFromIndexes(
                accountId: accountId,
                activityIds: hiddenUpsertIds
            ))
        }

        if !patch.removeIds.isEmpty {
            removeActivities(accountId: accountId, deleteIds: patch.removeIds)
            updatedIds.append(contentsOf: patch.removeIds)
        }

        let visibleUpserts = patch.upsert.filter(getIsActivityIndexed)
        if !patch.upsert.isEmpty {
            withAccountState(accountId) { state in
                var byId = state.byId ?? [:]
                for activity in patch.upsert {
                    // SDK patch upserts are authoritative. Status progression, reconciliation metadata merging and
                    // callContract decisions have already happened before the patch was emitted.
                    if byId[activity.id] != activity {
                        updatedIds.append(activity.id)
                    }
                    byId[activity.id] = activity
                }
                state.byId = byId
                indexStoredActivities(visibleUpserts, chain: visibleChain, in: &state)
            }
        }

        if !visibleUpserts.isEmpty {
            updatedIds.append(contentsOf: visibleUpserts.map(\.id))
        }

        return unique(updatedIds)
    }

    /**
     * Removes activities from presentation, local and pending indexes without deleting their stored `byId` rows.
     * Hidden SDK upserts are restored verbatim in `byId` by `applyActivitiesPatch`.
     */
    @discardableResult
    private func removeActivityIdsFromIndexes(accountId: String, activityIds: [String]) -> [String] {
        let currentState = getAccountState(accountId)
        let activityIds = Set(activityIds)
        guard !activityIds.isEmpty else { return [] }

        var indexedIds = Set(currentState.idsMain ?? [])
        for ids in (currentState.idsByTokenId ?? [:]).values {
            indexedIds.formUnion(ids)
        }
        indexedIds.formUnion(currentState.localActivityIds ?? [])
        for ids in (currentState.pendingActivityIds ?? [:]).values {
            indexedIds.formUnion(ids)
        }
        let removedIndexedIds = activityIds.filter { indexedIds.contains($0) }

        // Every token history is filtered: the stored row need not name the tokens whose histories hold it any more,
        // as a perps row that has lost its wallet leg does not
        var idsByTokenId = currentState.idsByTokenId ?? [:]
        var affectedTokenIds = Set<String>()
        for (tokenId, ids) in idsByTokenId where ids.contains(where: activityIds.contains) {
            idsByTokenId[tokenId] = ids.filter { !activityIds.contains($0) }
            affectedTokenIds.insert(tokenId)
        }

        let newestActivitiesByTokenId = _getNewestActivitiesByTokenId(
            byId: currentState.byId ?? [:],
            idsByTokenId: idsByTokenId,
            newestActivitiesByTokenId: currentState.newestActivitiesByTokenId,
            tokenIds: affectedTokenIds
        )

        withAccountState(accountId) {
            $0.idsMain = currentState.idsMain?.filter { !activityIds.contains($0) }
            $0.idsByTokenId = idsByTokenId
            $0.newestActivitiesByTokenId = newestActivitiesByTokenId
            $0.localActivityIds = currentState.localActivityIds?.filter { !activityIds.contains($0) }
            $0.pendingActivityIds = currentState.pendingActivityIds?.mapValues { ids in
                ids.filter { !activityIds.contains($0) }
            }
        }

        return Array(removedIndexedIds)
    }

    private func removeActivities(accountId: String, deleteIds: [String]) {
        let currentState = getAccountState(accountId)
        let deleteIds = Set(deleteIds)
        guard !deleteIds.isEmpty else { return }

        removeActivityIdsFromIndexes(accountId: accountId, activityIds: Array(deleteIds))
        let byId = currentState.byId?.filter { id, _ in !deleteIds.contains(id) }

        withAccountState(accountId) {
            $0.byId = byId
        }
    }

    private func isNonPendingActivity(_ activity: ApiActivity) -> Bool {
        return !activity.isLocal && !getIsActivityPending(activity)
    }

    private func activityHash(_ activity: ApiActivity) -> String {
        return activity.externalMsgHashNorm ?? activity.parsedTxId.hash
    }

    private func activityStatusString(_ activity: ApiActivity) -> String {
        switch activity {
        case .transaction(let transaction):
            return transaction.status.rawValue
        case .swap(let swap):
            return swap.status.rawValue
        case .perps(let perps):
            return perps.status
        }
    }

    private func selectLastMainTxTimestamp(accountId: String) -> Int64? {
        let activities = getAccountState(accountId)
        let txId = activities.idsMain?.last { id in
            getIsIdSuitableForFetchingTimestamp(activity: activities.byId?[id])
        }
        if let txId {
            return activities.byId?[txId]?.timestamp
        }
        return nil
    }
    
    func updateActivitiesIsHistoryEndReached(accountId: String, tokenId: String?, isReached: Bool) {
        guard let tokenId else {
            withAccountState(accountId) { $0.isMainHistoryEndReached = isReached }
            return
        }
        // The token verdict is never stored, so saving here would only rewrite the account's history unchanged.
        guard !removedAccountIds.contains(accountId) else { return }
        var isHistoryEndReachedByTokenId = getAccountState(accountId).isHistoryEndReachedByTokenId ?? [:]
        isHistoryEndReachedByTokenId[tokenId] = isReached
        byAccountId[accountId, default: .init(accountId: accountId)].isHistoryEndReachedByTokenId = isHistoryEndReachedByTokenId
    }
    
    /// The transport sends the activities of the accounts that are not open too, which the user does not see come
    private func notifyAboutNewActivities(accountId: String, newActivities: [ApiActivity]) {
        guard accountId == AccountStore.accountId else { return }
        var shouldPlayChime = false
        for activity in newActivities {
            if !activity.isConfirmedOrCompleted {
                continue
            }
            switch activity {
            case .transaction(let tx):
                if tx.type != .approval,
                   tx.isIncoming,
                   Date.now.timeIntervalSince(activity.timestampDate) < TX_AGE_TO_PLAY_SOUND,
                   !(AppStorageHelper.hideTinyTransfers && activity.isTinyOrScamTransaction),
                   !shouldHideBecauseOfNft(accountId: accountId, transaction: tx),
                   !getPoisoningCache(accountId).isTransactionWithPoisoning(transaction: tx),
                   AppStorageHelper.sounds,
                   !notifiedIds.contains(activity.id)
                {
                    log.info("notifying about tx: \(activity.id, .public)")
                    shouldPlayChime = true
                    break
                }
            case .swap, .perps:
                break
            }
            notifiedIds.insert(activity.id)
        }
        if shouldPlayChime {
            Task {
                let isAppUnlocked = await WalletContextManager.delegate?.isAppUnlocked == true
                if isAppUnlocked {
                    await AudioHelpers.play(sound: .incomingTransaction)
                }
            }
        }
    }

    private func shouldHideBecauseOfNft(accountId: String, activity: ApiActivity) -> Bool {
        guard case .transaction(let transaction) = activity else {
            return false
        }
        return shouldHideBecauseOfNft(accountId: accountId, transaction: transaction)
    }

    private func shouldHideBecauseOfNft(accountId: String, transaction: ApiTransactionActivity) -> Bool {
        NftStore.shouldHideTransaction(accountId: accountId, transaction: transaction)
    }

    nonisolated public func isCardMinting(accountId: String) -> Bool {
        pendingCardMints.isMinting(accountId: accountId)
    }

    /// Taken right before a mint is sent and passed to `markCardMintSubmitted`: the cards and refunds known then are
    /// earlier mints'
    public func cardMintPriorOutcomeIds(accountId: String) -> Set<String> {
        PendingCardMints.outcomeIds(in: (getAccountState(accountId).byId ?? [:]).values)
    }

    public func markCardMintSubmitted(accountId: String, since date: Date, priorOutcomeIds: Set<String>) {
        guard shouldHandleActivities(accountId: accountId) else { return }
        pendingCardMints.recordSubmission(accountId: accountId, since: date, priorOutcomeIds: priorOutcomeIds)
        // A confirmed delivery can reach the store before the submission callback.
        applyMintedCardsFromStoredActivities(accountId: accountId)
    }

    /// Run by `WalletCoreData.restoreNfts` at launch
    public func applyMintedCardsFromRestoredActivities() {
        for accountId in byAccountId.keys {
            applyMintedCardsFromStoredActivities(accountId: accountId)
        }
    }

    private func applyMintedCardsFromStoredActivities(accountId: String) {
        applyMintedCards(accountId: accountId, activities: (getAccountState(accountId).byId ?? [:]).values)
    }

    private func applyMintedCards(accountId: String, activities: some Collection<ApiActivity>) {
        guard case .minted(let nft) = pendingCardMints.consume(accountId: accountId, activities: activities) else { return }
        NftStore.applyMintedMwCard(accountId: accountId, nft: nft)
    }

    /// The stream repeats confirmed activities, after an account switch for one. They have moved their NFTs already.
    private func applyNftsFromActivities(accountId: String, activities: [ApiActivity], heldById: [String: ApiActivity]) {
        let newActivities = activities.filter { activity in
            guard activity.transaction?.nft != nil else { return false }
            guard let heldActivity = heldById[activity.id] else { return true }
            return getIsActivityPending(heldActivity)
        }
        guard !newActivities.isEmpty else { return }
        NftStore.applyNftsFromActivities(accountId: accountId, activities: newActivities)
    }
}
