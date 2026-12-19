import Foundation
import GRDB
import Testing
import WalletContext
@testable import WalletCore

@Suite("Activity Store Account Snapshot")
struct ActivityStoreAccountSnapshotTests {
    private let accountId = "0-mainnet"
    /// The card mints of this test, kept apart from the app's and from other tests'
    private let cardMintStorage = TemporaryUserDefaults()

    @Test("A pending activity the snapshot lacks is dropped, and the page becomes the pending list")
    func pendingActivitiesTheSnapshotLacksAreDropped() async throws {
        let store = try await makeStore(.init(accountId: accountId))
        let dropped = try transfer("dropped", timestamp: 1_000, status: "pending")
        let kept = try transfer("kept", timestamp: 2_000, status: "pending")
        let confirmed = try transfer("confirmed", timestamp: 3_000)
        await store.applyActivitiesPatch(
            accountId: accountId,
            patch: ApiActivitiesPatch(accountId: accountId, upsert: [kept, dropped], removeIds: []),
            visibleChain: .ton
        )
        let seeded = await store.getAccountState(accountId)
        #expect(seeded.pendingActivityIds == ["ton": ["kept", "dropped"]])

        await store.addInitialAccountActivities(accountId: accountId, mainActivities: [confirmed, kept], hasMore: false)

        let result = await store.getAccountState(accountId)
        #expect(Set((result.byId ?? [:]).keys) == ["confirmed", "kept"])
        #expect(result.idsMain == ["confirmed", "kept"])
        #expect(result.pendingActivityIds == ["ton": ["kept"]])
        #expect(result.isMainHistoryEndReached == true)
    }

    @Test("A settled activity a lagging page calls pending stays settled and survives the next page")
    func settledActivityALaggingPageCallsPendingIsKept() async throws {
        let store = try await makeStore(makeState(history: [
            try transfer("settled", timestamp: 1_000),
            try transfer("old-1", timestamp: 900),
        ]))
        let laggingPage = try [transfer("settled", timestamp: 1_000, status: "pending"), transfer("old-1", timestamp: 900)]

        await store.addInitialAccountActivities(accountId: accountId, mainActivities: laggingPage, hasMore: true)

        let afterLaggingPage = await store.getAccountState(accountId)
        #expect(afterLaggingPage.pendingActivityIds == [:])
        #expect(afterLaggingPage.byId?["settled"]?.isConfirmedOrCompleted == true)

        let nextPage = try [transfer("new-1", timestamp: 2_000), transfer("old-1", timestamp: 900)]
        await store.addInitialAccountActivities(accountId: accountId, mainActivities: nextPage, hasMore: false)

        let result = await store.getAccountState(accountId)
        #expect(result.idsMain == ["new-1", "settled", "old-1"])
    }

    @Test("A page that does not reach the held history replaces it")
    func historyBeyondAPageThatDoesNotReachItIsDropped() async throws {
        let store = try await makeStore(try makeHeldHistory())
        await store.updateActivitiesIsHistoryEndReached(accountId: accountId, tokenId: "ton:native", isReached: true)
        let page = try [transfer("new-2", timestamp: 3_000), transfer("new-1", timestamp: 2_000)]

        await store.addInitialAccountActivities(accountId: accountId, mainActivities: page, hasMore: true)

        let result = await store.getAccountState(accountId)
        #expect(Set((result.byId ?? [:]).keys) == ["new-2", "new-1"])
        #expect(result.idsMain == ["new-2", "new-1"])
        #expect(result.idsByTokenId == [:])
        #expect(result.isHistoryEndReachedByTokenId == nil)
        #expect(result.isMainHistoryEndReached == nil)
    }

    @Test("A dropped perps row that has lost its wallet leg leaves the token history that held it")
    func droppedFuturesRowWithoutAWalletLegLeavesItsTokenHistory() async throws {
        let withdrawal = try perps(
            "journal-1::backend-perps",
            timestamp: 1_000,
            status: "completed",
            direction: "withdraw",
            stage: "executed"
        )
        var held = makeState(history: [withdrawal])
        held.idsByTokenId = ["arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831": ["journal-1::backend-perps"]]
        let store = try await makeStore(held)
        let page = try [transfer("new-1", timestamp: 2_000)]

        await store.addInitialAccountActivities(accountId: accountId, mainActivities: page, hasMore: true)

        let result = await store.getAccountState(accountId)
        #expect(Set((result.byId ?? [:]).keys) == ["new-1"])
        #expect(result.idsByTokenId == [:])
    }

    @Test("A page that shares a settled activity with the held history is added above it")
    func historyAPageReachesIsKept() async throws {
        let store = try await makeStore(try makeHeldHistory())
        // The end of a token history is known for one run of the app only, so the store learns it in this run
        await store.updateActivitiesIsHistoryEndReached(accountId: accountId, tokenId: "ton:native", isReached: true)
        let page = try [transfer("new-1", timestamp: 2_000), transfer("old-2", timestamp: 1_000)]

        await store.addInitialAccountActivities(accountId: accountId, mainActivities: page, hasMore: true)

        let result = await store.getAccountState(accountId)
        #expect(result.idsMain == ["new-1", "old-2", "old-1"])
        #expect(result.idsByTokenId == ["ton:native": ["new-1", "old-2", "old-1"]])
        #expect(result.isHistoryEndReachedByTokenId == ["ton:native": true])
        #expect(result.isMainHistoryEndReached == nil)
    }

    @Test("A page that reaches the held history leaves where the history ends as it was")
    func endOfAHistoryAPageReachesIsKept() async throws {
        var held = try makeHeldHistory()
        held.isMainHistoryEndReached = true
        let store = try await makeStore(held)
        let page = try [transfer("new-1", timestamp: 2_000), transfer("old-2", timestamp: 1_000)]

        await store.addInitialAccountActivities(accountId: accountId, mainActivities: page, hasMore: true)

        let result = await store.getAccountState(accountId)
        #expect(result.idsMain == ["new-1", "old-2", "old-1"])
        #expect(result.isMainHistoryEndReached == true)
    }

    @Test("A page of some chains that reaches the held history keeps it while another chain fails")
    func historyAPageOfSomeChainsReachesIsKept() async throws {
        // Solana failed in the snapshot, whose page is that of TON: the rows of both held below the page stay
        var held = makeState(history: [
            try transfer("ton-2", timestamp: 2_000),
            try transfer("sol-1", timestamp: 1_500, tokenId: "solana:native"),
            try transfer("ton-1", timestamp: 1_000),
            try transfer("sol-0", timestamp: 500, tokenId: "solana:native"),
        ])
        held.isMainHistoryEndReached = true
        let store = try await makeStore(held)
        let page = try [transfer("ton-3", timestamp: 3_000), transfer("ton-2", timestamp: 2_000)]

        await store.addInitialAccountActivities(accountId: accountId, mainActivities: page, hasMore: true, pageChains: [.ton])

        let result = await store.getAccountState(accountId)
        #expect(result.idsMain == ["ton-3", "ton-2", "sol-1", "ton-1", "sol-0"])
        #expect(result.isMainHistoryEndReached == true)
    }

    @Test("The rows a snapshot brings to a history loaded before get what new activities get, and a first load none")
    func rowsNewToALoadedHistoryAreNewActivities() throws {
        let page = try [
            transfer("new", timestamp: 3_000),
            transfer("settled-meanwhile", timestamp: 2_000),
            transfer("held", timestamp: 1_000),
        ]
        var held = makeState(history: [
            try transfer("settled-meanwhile", timestamp: 2_000, status: "pending"),
            try transfer("held", timestamp: 1_000),
        ])

        #expect(_ActivityStore.selectSnapshotNewActivities(page: page, held: held, pageChains: nil).isEmpty)

        held.isInitialLoadedByChain = ["ton": true]
        let newIds = _ActivityStore.selectSnapshotNewActivities(page: page, held: held, pageChains: nil).map(\.id)
        #expect(newIds == ["new", "settled-meanwhile"])
        // The page of a chain loaded for the first time is no news
        #expect(_ActivityStore.selectSnapshotNewActivities(page: page, held: held, pageChains: [.tron]).isEmpty)
    }

    @Test("The rows a snapshot brings to a history loaded before reach those who follow new activities")
    @MainActor
    func rowsNewToALoadedHistoryReachTheObservers() async throws {
        var held = try makeHeldHistory()
        held.isInitialLoadedByChain = ["ton": true]
        let store = try await makeStore(held)
        let observer = SnapshotActivitiesObserver()
        WalletCoreData.addImmediately(eventObserver: observer)
        defer { WalletCoreData.remove(observer: observer) }
        let page = try [transfer("came-while-away", timestamp: 2_000), transfer("old-2", timestamp: 1_000)]

        await store.handleInitialAccountActivities(update: .init(accountId: accountId, activities: page, hasMore: true))
        // The store delivers events on the main queue
        await withCheckedContinuation { continuation in DispatchQueue.main.async { continuation.resume() } }

        let announced = observer.activitiesByAccountId[accountId]?.map(\.id) ?? []
        #expect(announced.contains("came-while-away"))
        #expect(!announced.contains("old-2"))
    }

    @Test("A card mint whose result the snapshot brings resolves")
    func cardMintResolvesWithTheSnapshot() async throws {
        let store = try await makeStore(try makeHeldHistory())
        await store.markCardMintSubmitted(accountId: accountId, since: Date(timeIntervalSince1970: 3), priorOutcomeIds: [])
        #expect(store.isCardMinting(accountId: accountId))
        let refund = try decode("""
        {"kind":"transaction","id":"refund","timestamp":4000,
         "amount":"1000000000","fromAddress":"\(MINT_CARD_ADDRESS)","toAddress":"test","fee":"0",
         "tokenId":"ton:native","isIncoming":true,"status":"completed","comment":"\(MINT_CARD_REFUND_COMMENT)"}
        """)
        let page = try [refund, transfer("old-2", timestamp: 1_000)]

        await store.handleInitialAccountActivities(update: .init(accountId: accountId, activities: page, hasMore: true))

        #expect(!store.isCardMinting(accountId: accountId))
    }

    @Test("A card mint resolves with a refund that came while the payment was sent, stamped before it")
    func cardMintResolvesWithAResultThatCameWhileSending() async throws {
        let earlierRefund = try decode("""
        {"kind":"transaction","id":"earlier-refund","timestamp":1500,
         "amount":"1000000000","fromAddress":"\(MINT_CARD_ADDRESS)","toAddress":"test","fee":"0",
         "tokenId":"ton:native","isIncoming":true,"status":"completed","comment":"\(MINT_CARD_REFUND_COMMENT)"}
        """)
        let store = try await makeStore(makeState(history: [earlierRefund, transfer("old-2", timestamp: 1_000)]))
        let priorOutcomeIds = await store.cardMintPriorOutcomeIds(accountId: accountId)
        #expect(priorOutcomeIds == ["earlier-refund"])
        // A device clock running ahead stamps the payment at 3 s, after the chain's stamp on the refund
        let refund = try decode("""
        {"kind":"transaction","id":"refund","timestamp":2500,
         "amount":"1000000000","fromAddress":"\(MINT_CARD_ADDRESS)","toAddress":"test","fee":"0",
         "tokenId":"ton:native","isIncoming":true,"status":"completed","comment":"\(MINT_CARD_REFUND_COMMENT)"}
        """)
        let page = try [refund, earlierRefund, transfer("old-2", timestamp: 1_000)]
        await store.handleInitialAccountActivities(update: .init(accountId: accountId, activities: page, hasMore: true))

        await store.markCardMintSubmitted(accountId: accountId, since: Date(timeIntervalSince1970: 3), priorOutcomeIds: priorOutcomeIds)

        #expect(!store.isCardMinting(accountId: accountId))
    }

    @Test("A card mint resumed after a relaunch resolves with a result stored before the snapshot")
    func resumedCardMintResolvesWithStoredResult() async throws {
        let defaults = cardMintStorage.defaults
        PendingCardMints(defaults: defaults).recordSubmission(accountId: accountId, since: Date(timeIntervalSince1970: 3))
        let refund: ApiActivity = try decode("""
        {"kind":"transaction","id":"refund","timestamp":4000,
         "amount":"1000000000","fromAddress":"\(MINT_CARD_ADDRESS)","toAddress":"test","fee":"0",
         "tokenId":"ton:native","isIncoming":true,"status":"completed","comment":"\(MINT_CARD_REFUND_COMMENT)"}
        """)
        let store = try await makeStore(
            makeState(history: [refund, transfer("old-2", timestamp: 1_000)]),
            pendingCardMints: PendingCardMints(defaults: defaults, now: { Date(timeIntervalSince1970: 60) })
        )
        #expect(store.isCardMinting(accountId: accountId))

        // The snapshot reaches the stored history without carrying the refund again
        let page = try [transfer("old-2", timestamp: 1_000)]
        await store.handleInitialAccountActivities(update: .init(accountId: accountId, activities: page, hasMore: true))

        #expect(!store.isCardMinting(accountId: accountId))
        #expect(!PendingCardMints(defaults: defaults, now: { Date(timeIntervalSince1970: 60) }).isMinting(accountId: accountId))
    }

    @Test("A card mint resumed offline resolves with a refund the restored history holds")
    func resumedCardMintResolvesOfflineWithRestoredResult() async throws {
        let defaults = cardMintStorage.defaults
        let earlierRefund = try refund(id: "earlier-refund", timestamp: 2_000)
        // Recorded with the history of the time, which already held a refund of an earlier mint
        PendingCardMints(defaults: defaults, now: { Date(timeIntervalSince1970: 3) })
            .recordSubmission(accountId: accountId, since: Date(timeIntervalSince1970: 3), priorOutcomeIds: PendingCardMints.outcomeIds(in: [earlierRefund]))
        let relaunched = { PendingCardMints(defaults: defaults, now: { Date(timeIntervalSince1970: 60) }) }

        let withEarlierOnly = try await makeStore(makeState(history: [earlierRefund]), pendingCardMints: relaunched())
        try await restoreAtLaunch(withEarlierOnly)
        #expect(withEarlierOnly.isCardMinting(accountId: accountId))

        let store = try await makeStore(
            makeState(history: [refund(id: "refund", timestamp: 4_000), earlierRefund]),
            pendingCardMints: relaunched()
        )
        try await restoreAtLaunch(store)
        #expect(!store.isCardMinting(accountId: accountId))
        #expect(!relaunched().isMinting(accountId: accountId))
    }

    /// The launch step that restores the NFTs after the activities, with NFTs of its own
    @MainActor
    private func restoreAtLaunch(_ store: _ActivityStore) async throws {
        let cacheDirectory = FileManager.default.temporaryDirectory.appending(component: UUID().uuidString, directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: cacheDirectory) }
        let nftStore = _NftStore(cacheUrl: cacheDirectory.appending(component: "nfts.json"))
        defer { WalletCoreData.remove(observer: nftStore) }
        let db = try DatabaseQueue()
        try makeMigrator().migrate(db)
        await WalletCoreData.restoreNfts(db: db, accountIds: [accountId], nftStore: nftStore, activityStore: store)
    }

    private func refund(id: String, timestamp: Int64) throws -> ApiActivity {
        try decode("""
        {"kind":"transaction","id":"\(id)","timestamp":\(timestamp),
         "amount":"1000000000","fromAddress":"\(MINT_CARD_ADDRESS)","toAddress":"test","fee":"0",
         "tokenId":"ton:native","isIncoming":true,"status":"completed","comment":"\(MINT_CARD_REFUND_COMMENT)"}
        """)
    }

    @Test("A Futures row a snapshot brings once the transport is off goes, and the transfer it hid is listed")
    func futuresRowsComingAfterTheSwitchOffGo() async throws {
        let store = try await makeStore(try makeHeldHistory(), isTransportEnabled: false)
        let page = try [
            perps("journal-1::backend-perps", timestamp: 2_000, status: "pendingTrusted"),
            hiddenLeg("0xleg", timestamp: 1_990, operationId: "perps:journal-1"),
            transfer("old-2", timestamp: 1_000),
        ]

        await store.handleInitialAccountActivities(update: .init(accountId: accountId, activities: page, hasMore: true))

        let result = await store.getAccountState(accountId)
        #expect(result.byId?["journal-1::backend-perps"] == nil)
        #expect(result.byId?["0xleg"]?.transaction?.shouldHide == nil)
        #expect(result.idsMain == ["0xleg", "old-2", "old-1"])
    }

    @Test("The pending rows of the backend held beyond the page are named to it")
    func heldPendingBackendRowsAreNamed() async throws {
        let requests = HeldRefreshRequests()
        let history = try [
            transfer("old-1", timestamp: 1_000),
            swap("swap-1::backend-swap", timestamp: 500, status: "pending"),
            perps("journal-1::backend-perps", timestamp: 400, status: "pendingTrusted"),
            swap("swap-2::backend-swap", timestamp: 300, status: "completed"),
        ]
        let store = try await makeStore(makeState(history: history), requests: requests)
        let page = try [transfer("new-1", timestamp: 2_000), transfer("old-1", timestamp: 1_000)]

        await store.handleInitialAccountActivities(update: .init(accountId: accountId, activities: page, hasMore: true))

        #expect(requests.all == [
            HeldRefreshRequests.Request(
                accountId: "0-mainnet",
                activityIds: ["journal-1::backend-perps", "swap-1::backend-swap"]
            ),
        ])
        let result = await store.getAccountState(accountId)
        #expect(result.idsMain == [
            "new-1", "old-1", "swap-1::backend-swap", "journal-1::backend-perps", "swap-2::backend-swap",
        ])
    }

    @Test("The local swap and perps rows held beyond the page are named too, as only their backend rows replace them")
    func heldLocalSwapAndPerpsRowsAreNamed() async throws {
        let requests = HeldRefreshRequests()
        let localRows = try [
            swap("swap-3::local", timestamp: 1_500, status: "pending"),
            perps("journal-2::local", timestamp: 1_400, status: "pending", direction: "withdraw"),
            transfer("sent::local", timestamp: 1_300, status: "pending"),
        ]
        var held = try makeState(history: [transfer("old-1", timestamp: 1_000)])
        for row in localRows {
            held.byId?[row.id] = row
        }
        held.localActivityIds = localRows.map(\.id)
        let store = try await makeStore(held, requests: requests)
        let page = try [transfer("new-1", timestamp: 2_000), transfer("old-1", timestamp: 1_000)]

        await store.handleInitialAccountActivities(update: .init(accountId: accountId, activities: page, hasMore: true))

        #expect(requests.all == [
            HeldRefreshRequests.Request(accountId: "0-mainnet", activityIds: ["journal-2::local", "swap-3::local"]),
        ])
    }

    @Test("More held pending rows than one request names leave only the page")
    func tooManyHeldRowsDropTheHistoryBeyondThePage() async throws {
        let requests = HeldRefreshRequests()
        let heldSwaps = try (1...101).map { index in
            try swap("swap-\(index)::backend-swap", timestamp: Int64(index), status: "pending")
        }
        let history = try [transfer("old-1", timestamp: 1_000)] + heldSwaps.reversed()
        let store = try await makeStore(makeState(history: history), requests: requests)
        let page = try [transfer("new-1", timestamp: 2_000), transfer("old-1", timestamp: 1_000)]

        await store.handleInitialAccountActivities(update: .init(accountId: accountId, activities: page, hasMore: true))

        #expect(requests.all.isEmpty)
        let result = await store.getAccountState(accountId)
        #expect(Set((result.byId ?? [:]).keys) == ["new-1", "old-1"])
        #expect(result.idsMain == ["new-1", "old-1"])
    }

    @Test("A snapshot names the chains its page covers when the wallet reads the other chains of the account")
    func snapshotNamesTheChainsItsPageCovers() throws {
        let scoped = try JSONDecoder().decode(ApiUpdate.InitialAccountActivities.self, from: Data("""
        {"type":"initialAccountActivities","accountId":"0-testnet","hasMore":true,"activities":[],"chains":["ton","tron"]}
        """.utf8))
        let whole = try JSONDecoder().decode(ApiUpdate.InitialAccountActivities.self, from: Data("""
        {"type":"initialAccountActivities","accountId":"0-mainnet","hasMore":true,"activities":[]}
        """.utf8))

        #expect(scoped.chains == [.ton, .tron])
        #expect(whole.chains == nil)
    }

    @Test("A page of some chains leaves the pending rows, the loading and the end of history of the others to them")
    func pageOfSomeChainsLeavesTheOtherChainsToThem() async throws {
        // The wallet reads the EVM chains of a testnet account itself, and the page is that of its other chains
        let evmPending = try transfer("evm-pending", timestamp: 3_000, status: "pending", tokenId: "ethereum:native")
        let store = try await makeStore(makeState(history: [
            evmPending,
            try transfer("evm-old", timestamp: 1_000, tokenId: "ethereum:native"),
            try transfer("ton-old", timestamp: 900),
        ]))
        await store.applyActivitiesPatch(
            accountId: accountId,
            patch: ApiActivitiesPatch(accountId: accountId, upsert: [evmPending], removeIds: []),
            visibleChain: .ethereum
        )
        let page = try [transfer("ton-new", timestamp: 2_000)]

        await store.addInitialAccountActivities(accountId: accountId, mainActivities: page, hasMore: false, pageChains: [.ton])

        let result = await store.getAccountState(accountId)
        #expect(result.pendingActivityIds == ["ethereum": ["evm-pending"]])
        #expect(result.isInitialLoadedByChain == ["ton": true])
        #expect(result.isMainHistoryEndReached == nil)
        #expect(result.idsMain == ["evm-pending", "ton-new", "evm-old", "ton-old"])
    }

    @Test("A page of some chains that does not reach the held history forgets that of its chains alone")
    func pageOfSomeChainsForgetsOnlyTheHistoryOfItsChains() async throws {
        let store = try await makeStore(makeState(history: [
            try transfer("evm-old", timestamp: 1_000, tokenId: "ethereum:native"),
            try transfer("ton-old", timestamp: 900),
        ]))
        let page = try [transfer("ton-new", timestamp: 2_000)]

        await store.addInitialAccountActivities(accountId: accountId, mainActivities: page, hasMore: true, pageChains: [.ton])

        let result = await store.getAccountState(accountId)
        #expect(Set((result.byId ?? [:]).keys) == ["ton-new", "evm-old"])
        // The page bounds the history at its end until the pages that follow reach as far
        #expect(result.idsMain == ["ton-new"])
        #expect(result.isMainHistoryEndReached == nil)
    }

    @Test("A page of some chains takes a swap that touches one of them for a row of theirs, pending or held")
    func pageOfSomeChainsTakesACrossChainSwapForItsRow() async throws {
        // An EVM to TON swap is a row of the TON page, although it starts on the EVM chain and is listed under it
        let goneSwap = try swap(
            "0xswap-gone", timestamp: 3_000, status: "pending", from: "ethereum:native", to: "ton:native"
        )
        let evmPending = try transfer("evm-pending", timestamp: 2_500, status: "pending", tokenId: "ethereum:native")
        let store = try await makeStore(makeState(history: [goneSwap, evmPending]))
        await store.applyActivitiesPatch(
            accountId: accountId,
            patch: ApiActivitiesPatch(accountId: accountId, upsert: [goneSwap, evmPending], removeIds: []),
            visibleChain: .ethereum
        )
        let page = try [
            swap("0xswap-new", timestamp: 4_000, status: "pending", from: "ethereum:native", to: "ton:native"),
            transfer("ton-new", timestamp: 2_000),
        ]

        await store.addInitialAccountActivities(accountId: accountId, mainActivities: page, hasMore: false, pageChains: [.ton])

        let result = await store.getAccountState(accountId)
        #expect(result.byId?["0xswap-gone"] == nil)
        #expect(result.pendingActivityIds == ["ethereum": ["evm-pending", "0xswap-new"]])
    }

    @Test("A page of some chains that does not reach the held history forgets the swaps that touch its chains")
    func pageOfSomeChainsForgetsTheCrossChainSwapsOfItsChains() async throws {
        let store = try await makeStore(makeState(history: [
            try transfer("evm-old", timestamp: 1_000, tokenId: "ethereum:native"),
            try swap("0xswap-old", timestamp: 900, status: "completed", from: "ethereum:native", to: "ton:native"),
        ]))
        let page = try [transfer("ton-new", timestamp: 2_000)]

        await store.addInitialAccountActivities(accountId: accountId, mainActivities: page, hasMore: true, pageChains: [.ton])

        let result = await store.getAccountState(accountId)
        #expect(Set((result.byId ?? [:]).keys) == ["ton-new", "evm-old"])
    }

    @Test("Without the transport the perps rows go, local ones too, the transfers they hid are listed, and swaps stay")
    func removingFuturesRowsListsTheTransfersTheyHid() async throws {
        let history = try [
            perps("journal-1::backend-perps", timestamp: 2_000, status: "pendingTrusted"),
            hiddenLeg("0xleg", timestamp: 1_990, operationId: "perps:journal-1"),
            // Only a backend row would replace a local one, and none comes without the transport
            perps("journal-2::local", timestamp: 1_800, status: "pending"),
            swap("swap-1::backend-swap", timestamp: 1_500, status: "pending"),
        ]
        let store = try await makeStore(makeState(history: history))

        await store.removeFuturesActivities()

        let result = await store.getAccountState(accountId)
        #expect(Set((result.byId ?? [:]).keys) == ["0xleg", "swap-1::backend-swap"])
        #expect(result.idsMain == ["0xleg", "swap-1::backend-swap"])
        let leg = try #require(result.byId?["0xleg"]?.transaction)
        #expect(leg.shouldHide == nil)
        #expect(leg.extra == nil)
        #expect(leg.type == .perpsDeposit)
    }

    // MARK: - Fixtures

    private func makeHeldHistory() throws -> _ActivityStore.AccountState {
        var held = try makeState(history: [transfer("old-2", timestamp: 1_000), transfer("old-1", timestamp: 900)])
        held.idsByTokenId = ["ton:native": ["old-2", "old-1"]]
        return held
    }

    /// A main history of the given activities, which are listed from the newest to the oldest
    private func makeState(history: [ApiActivity]) -> _ActivityStore.AccountState {
        .init(
            accountId: accountId,
            byId: Dictionary(uniqueKeysWithValues: history.map { ($0.id, $0) }),
            idsMain: history.map(\.id)
        )
    }

    private func makeStore(
        _ cached: _ActivityStore.AccountState,
        requests: HeldRefreshRequests = .init(),
        isTransportEnabled: Bool = true,
        pendingCardMints: PendingCardMints? = nil
    ) async throws -> _ActivityStore {
        let db = try DatabaseQueue()
        try makeMigrator().migrate(db)
        try await db.write { db in
            try MAccount(id: cached.accountId, title: "Snapshot test", type: .view, byChain: ["ton": AccountChain(address: "test")]).insert(db)
            try cached.insert(db)
        }
        let store = _ActivityStore(
            requestHeldActivitiesRefresh: { accountId, activities in
                requests.add(.init(accountId: accountId, activityIds: activities.map(\.id)))
            },
            isTransportEnabled: { isTransportEnabled },
            // At a time close to the test activities
            pendingCardMints: pendingCardMints ?? PendingCardMints(defaults: cardMintStorage.defaults, now: { Date(timeIntervalSince1970: 60) })
        )
        await store.use(db: db)
        return store
    }

    private func transfer(
        _ id: String,
        timestamp: Int64,
        status: String = "completed",
        tokenId: String = "ton:native"
    ) throws -> ApiActivity {
        try decode("""
        {"kind":"transaction","id":"\(id)","timestamp":\(timestamp),
         "amount":"1000000000","fromAddress":"from","toAddress":"to","fee":"0",
         "tokenId":"\(tokenId)","isIncoming":false,"status":"\(status)"}
        """)
    }

    /// The transfer of a NEAR Intents deposit, which a perps row hides
    private func hiddenLeg(_ id: String, timestamp: Int64, operationId: String) throws -> ApiActivity {
        try decode("""
        {"kind":"transaction","id":"\(id)","timestamp":\(timestamp),"amount":"49800000","fromAddress":"0xwallet",
         "toAddress":"0xdeposit","fee":"0","tokenId":"arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
         "isIncoming":false,"status":"completed","shouldHide":true,
         "extra":{"reconciliation":{"operationId":"\(operationId)","sourceActionIds":["\(id)"],
          "hiddenSourceActionIds":["\(id)"],"reason":"perps-transfer"}}}
        """)
    }

    private func swap(
        _ id: String,
        timestamp: Int64,
        status: String,
        from: String = "solana:native",
        to: String = "ton:native"
    ) throws -> ApiActivity {
        try decode("""
        {"kind":"swap","id":"\(id)","timestamp":\(timestamp),
         "from":"\(from)","fromAmount":"0.32","to":"\(to)","toAmount":"0.13",
         "transactionIds":{},"status":"\(status)"}
        """)
    }

    private func perps(
        _ id: String,
        timestamp: Int64,
        status: String,
        direction: String = "deposit",
        stage: String = "pending"
    ) throws -> ApiActivity {
        try decode("""
        {"kind":"perps","id":"\(id)","timestamp":\(timestamp),"status":"\(status)",
         "tokenId":"arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831","amount":"49.8","hashes":[],
         "direction":"\(direction)","stage":"\(stage)","source":"bridge"}
        """)
    }

    private func decode(_ json: String) throws -> ApiActivity {
        try JSONDecoder().decode(ApiActivity.self, from: Data(json.utf8))
    }
}

@MainActor private final class SnapshotActivitiesObserver: WalletCoreData.EventsObserver {
    var activitiesByAccountId: [String: [ApiActivity]] = [:]

    func walletCore(event: WalletCoreData.Event) {
        if case .newSnapshotActivities(let accountId, let activities) = event {
            activitiesByAccountId[accountId, default: []] += activities
        }
    }
}

private final class HeldRefreshRequests: @unchecked Sendable {
    struct Request: Equatable {
        let accountId: String
        let activityIds: [String]
    }

    private let lock = NSLock()
    private var requests: [Request] = []

    var all: [Request] {
        lock.lock()
        defer { lock.unlock() }
        return requests
    }

    func add(_ request: Request) {
        lock.lock()
        defer { lock.unlock() }
        requests.append(request)
    }
}
