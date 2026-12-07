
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
                getIsActivityPending($0) && !getIsIdLocal($0.id) && $0.shouldHide != true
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
            return snapshot
        }
    }
    
    private var byAccountId: [String: AccountState] = [:]
    private var initialMainHistoryProgressByAccountId: [String: InitialMainHistoryProgress] = [:]
    nonisolated private let pendingCardMints = PendingCardMints()
    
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
    private var queuedEvents: [WalletCoreData.Event] = []
    private var isProcessingEvents = false
    
    private var notifiedIds: Set<String> = []
    private let fetchPastActivities: @Sendable (String, Int, String?, Int64?) async throws -> ApiActivitySliceResult
    
    private var lastApplicationWillEnterForeground: Date
    private var timeSinceLastApplicationWillEnterForeground: Double { Date.now.timeIntervalSince(lastApplicationWillEnterForeground)}
    
    // MARK: - Event handling
    
    init(fetchPastActivities: @escaping @Sendable (String, Int, String?, Int64?) async throws -> ApiActivitySliceResult = {
        try await Api.fetchPastActivities(accountId: $0, limit: $1, tokenId: $2, toTimestamp: $3)
    }) {
        self.fetchPastActivities = fetchPastActivities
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
        default:
            break
        }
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
            )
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

        let visibleUpserts = (reconciliation?.patch.upsert ?? ((adjustedPendingActivities ?? []) + newConfirmedActivities)).filter {
            $0.shouldHide != true
        }
        updatePoisoningCache(accountId: accountId, activities: visibleUpserts)
        applyNftsFromActivities(accountId: accountId, activities: visibleUpserts)
        applyMintedCards(accountId: accountId, activities: visibleUpserts)
        
        if let chain = update.chain {
            setIsInitialActivitiesLoadedTrue(accountId: accountId, chain: chain);
        }
        notifyAboutNewActivities(accountId: accountId, newActivities: visibleUpserts)
        WalletCoreData.notify(event: .activitiesChanged(accountId: accountId, updatedIds: unique(updatedIds), replacedIds: replacedIds))
        updatePendingCexSwapRefreshTask()
        log.info("handleNewActivities \(accountId, .public) [done] mainIds=\(getAccountState(accountId).idsMain?.count ?? -1) inUpdate=\(update.activities.count)")
    }
    
    private func handleNewLocalActivities(update: ApiUpdate.NewLocalActivities) async {
        log.info("newLocalActivity \(update.accountId, .public)")
        let maxDepth = update.activities.count + 20
        let chainActivities = selectRecentNonLocalActivitiesSlow(accountId: update.accountId, count: maxDepth) ?? []
        let reconciliation = await reconcileActivityUpdateOnSdk(
            accountId: update.accountId,
            previousActivities: update.activities,
            confirmedActivities: chainActivities,
            pendingActivities: nil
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
        WalletCoreData.notify(event: .activitiesChanged(
            accountId: update.accountId,
            updatedIds: unique(updatedIds),
            replacedIds: replacedIds
        ))
    }

    private func reconcileActivityUpdateOnSdk(
        accountId: String,
        previousActivities: [ApiActivity],
        confirmedActivities: [ApiActivity],
        pendingActivities: [ApiActivity]?,
        contextActivities: [ApiActivity]? = nil
    ) async -> ApiReconcileActivityUpdateResult? {
        do {
            return try await Api.reconcileActivityUpdate(
                accountId: accountId,
                previousActivities: previousActivities,
                confirmedActivities: confirmedActivities,
                pendingActivities: pendingActivities,
                contextActivities: contextActivities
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
            let filteredResult = activities.filter {
                if $0.shouldHide == true { return false }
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
            let filteredResult = activities.filter {
                if $0.shouldHide == true { return false }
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
            let (storedAccountStates, accountIds) = try db.read { db in
                let accountStates = try AccountState.fetchAll(db)
                let accountIds = try String.fetchAll(db, sql: "SELECT id FROM accounts")
                return (accountStates, accountIds)
            }
            observedAccountIds = Set(accountIds)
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
     * Should be used to add only newly created activities. Otherwise, there can occur gaps in the history, because the
     * given activities are added to all the matching token histories.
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

    /** Updates presentation indexes for activities that are already stored exactly in byId. */
    private func indexStoredActivities(_ activities: [ApiActivity], chain: ApiChain?, in state: inout AccountState) {
        if activities.isEmpty {
            return
        }

        let byId = state.byId ?? [:]
        let newIds = activities.map(\.id)

        // Activities from different blockchains arrive separately, which causes the order to be disrupted
        let idsMain = mergeSortedActivityIds(newIds, state.idsMain ?? [], byId: byId)

        var idsByTokenId = state.idsByTokenId ?? [:]
        let newIdsByTokenId = buildActivityIdsByTokenId(activities)
        for (tokenId, newIds) in newIdsByTokenId {
            idsByTokenId[tokenId] = mergeSortedActivityIds(newIds, state.idsByTokenId?[tokenId] ?? [], byId: byId)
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
        guard hasCurrentAccountPendingCexSwaps() else {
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

            guard hasCurrentAccountPendingCexSwaps() else {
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

    private func hasCurrentAccountPendingCexSwaps() -> Bool {
        guard let accountId = AccountStore.accountId else {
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
        let hiddenUpsertIds = patch.upsert.filter { $0.shouldHide == true }.map(\.id)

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

        let visibleUpserts = patch.upsert.filter { $0.shouldHide != true }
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
        let affectedTokenIds = getActivityListTokenIds(
            activityIds: activityIds,
            byId: currentState.byId ?? [:]
        )

        var idsByTokenId = currentState.idsByTokenId ?? [:]
        for tokenId in affectedTokenIds {
            if let idsForTokenId = idsByTokenId[tokenId] {
                idsByTokenId[tokenId] = idsForTokenId.filter { !activityIds.contains($0) }
            }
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
    
    private func updateActivitiesIsHistoryEndReached(accountId: String, tokenId: String?, isReached: Bool) {
        withAccountState(accountId) {
            if let tokenId {
                var isHistoryEndReachedByTokenId = $0.isHistoryEndReachedByTokenId ?? [:]
                isHistoryEndReachedByTokenId[tokenId] = isReached
                $0.isHistoryEndReachedByTokenId = isHistoryEndReachedByTokenId
            } else {
                $0.isMainHistoryEndReached = isReached
            }
        }
    }
    
    private func notifyAboutNewActivities(accountId: String, newActivities: [ApiActivity]) {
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
            case .swap:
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

    public func markCardMintSubmitted(accountId: String, since date: Date) {
        guard shouldHandleActivities(accountId: accountId) else { return }
        pendingCardMints.recordSubmission(accountId: accountId, since: date)
        // A confirmed delivery can reach the store before the submission callback.
        applyMintedCards(accountId: accountId, activities: (getAccountState(accountId).byId ?? [:]).values)
    }

    private func applyMintedCards(accountId: String, activities: some Collection<ApiActivity>) {
        guard case .minted(let nft) = pendingCardMints.consume(accountId: accountId, activities: activities) else { return }
        NftStore.applyMintedMwCard(accountId: accountId, nft: nft)
    }

    private func applyNftsFromActivities(accountId: String, activities: some Collection<ApiActivity>) {
        for activity in activities {
            guard activity.isConfirmedOrCompleted,
                  !activity.isLocal,
                  case .transaction(let transaction) = activity,
                  let nft = transaction.nft
            else {
                continue
            }
            let isNftIncoming = if transaction.type == .nftTrade {
                !transaction.isIncoming
            } else {
                transaction.isIncoming
            }
            guard isNftIncoming else {
                continue
            }
            NftStore.applyIncomingMwCard(accountId: accountId, nft: nft)
            // Buying an NFT is an explicit intent to own it, so it stays visible even if its collection
            // is untrusted
            if transaction.type == .nftTrade {
                NftStore.applyPurchasedNft(accountId: accountId, nft: nft)
            }
        }
    }
}
