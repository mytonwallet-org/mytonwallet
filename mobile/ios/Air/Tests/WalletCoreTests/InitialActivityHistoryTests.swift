import Foundation
import GRDB
import Testing
@testable import WalletCore

@Suite("Initial Activity History")
struct InitialActivityHistoryTests {
    /// Pending card mints of this test's stores, kept apart from the app's
    private let cardMintStorage = TemporaryUserDefaults()

    @Test(arguments: [false, true])
    func `cross-chain initial updates preserve BCH history after restart`(swapArrivesFirst: Bool) async throws {
        let db = try DatabaseQueue()
        try makeMigrator().migrate(db)
        let account = MAccount(
            id: "0-mainnet", title: "History test", type: .view,
            byChain: ["bitcoincash": AccountChain(address: "bch-test")]
        )
        let transfers = try (1...5).map { index in
            try JSONDecoder().decode(ApiActivity.self, from: Data("""
            {"kind":"transaction","id":"bch-\(index)","timestamp":\(1000 + index),
             "amount":"1","fromAddress":"from","toAddress":"to","fee":"0",
             "tokenId":"bitcoincash:native","isIncoming":false,"status":"confirmed"}
            """.utf8))
        }.reversed().map { $0 }
        let swap = try JSONDecoder().decode(ApiActivity.self, from: Data("""
        {"kind":"swap","id":"sol-bch:backend-swap","timestamp":900,
         "from":"solana:native","fromAmount":"0.32","to":"bitcoincash:native","toAmount":"0.13",
         "transactionIds":{},"status":"completed"}
        """.utf8))
        let history = transfers + [swap]
        let cached = _ActivityStore.AccountState(
            accountId: account.id,
            byId: Dictionary(uniqueKeysWithValues: history.map { ($0.id, $0) }),
            idsMain: history.map(\.id),
            idsByTokenId: ["bch": history.map(\.id)],
            isHistoryEndReachedByTokenId: ["bch": true]
        )
        try await db.write { db in
            try account.insert(db)
            try cached.insert(db)
        }

        let store = _ActivityStore(pendingCardMints: PendingCardMints(defaults: cardMintStorage.defaults))
        await store.use(db: db)
        let updates = swapArrivesFirst ? [[swap], history] : [history, [swap]]
        for activities in updates {
            await store.addInitialActivities(
                accountId: account.id, mainActivities: activities, byTokenId: ["bch": activities]
            )
        }
        let refreshed = await store.getAccountState(account.id)
        #expect(refreshed.idsByTokenId?["bch"] == history.map(\.id))
        #expect(refreshed.newestActivitiesByTokenId?["bch"] == transfers.first)
        // An empty initial slice must not erase already downloaded history either.
        await store.addInitialActivities(accountId: account.id, mainActivities: [], byTokenId: ["bch": []])

        let state = await store.getAccountState(account.id)
        #expect(state.idsByTokenId?["bch"] == history.map(\.id))
        #expect(state.newestActivitiesByTokenId?["bch"] == transfers.first)
        // A verdict an earlier version stored does not survive the relaunch, so the token asks again.
        #expect(state.isHistoryEndReachedByTokenId?["bch"] == nil)
        let persisted = try await db.read { db in
            try _ActivityStore.AccountState.fetchOne(db, key: account.id)
        }
        #expect(persisted?.idsByTokenId?["bch"] == history.map(\.id))
        #expect(persisted?.newestActivitiesByTokenId?["bch"] == transfers.first)
    }

    @Test
    func `empty history ends only after every supported chain reports no more pages`() {
        var progress = _ActivityStore.InitialMainHistoryProgress()

        progress.record(chain: .ton, hasMore: false)

        #expect(!progress.isEndReached(supportedChains: [.ton, .solana]))

        progress.record(chain: .solana, hasMore: false)

        #expect(progress.isEndReached(supportedChains: [.ton, .solana]))
    }

    @Test
    func `failed initial load remains unknown and can recover as empty`() {
        var progress = _ActivityStore.InitialMainHistoryProgress()

        progress.record(chain: .ton, hasMore: nil)

        #expect(!progress.isEndReached(supportedChains: [.ton]))

        progress.record(chain: .ton, hasMore: false)

        #expect(progress.isEndReached(supportedChains: [.ton]))
    }

    @Test
    func `a chain with more pages keeps the main history open`() {
        var progress = _ActivityStore.InitialMainHistoryProgress()
        progress.record(chain: .ton, hasMore: false)
        progress.record(chain: .solana, hasMore: true)

        #expect(!progress.isEndReached(supportedChains: [.ton, .solana]))
    }

    @Test
    func `a chain with more pages reopens previously completed history`() {
        var progress = _ActivityStore.InitialMainHistoryProgress()
        progress.record(chain: .ton, hasMore: false)
        progress.record(chain: .solana, hasMore: false)

        #expect(progress.reconciledEndState(
            current: true,
            supportedChains: [.ton, .solana]
        ) == true)

        progress.record(chain: .solana, hasMore: true)

        #expect(progress.reconciledEndState(
            current: true,
            supportedChains: [.ton, .solana]
        ) == nil)
    }

    @Test
    func `missing chain metadata preserves a completed history`() {
        var progress = _ActivityStore.InitialMainHistoryProgress()
        progress.record(chain: .ton, hasMore: false)
        progress.record(chain: .solana, hasMore: nil)

        #expect(progress.reconciledEndState(
            current: true,
            supportedChains: [.ton, .solana]
        ) == true)
    }

    @Test
    func `loaded TON settlement survives history snapshots and persistence`() async throws {
        let db = try DatabaseQueue()
        try makeMigrator().migrate(db)
        let account = MAccount(
            id: "0-mainnet", title: "Swap history", type: .view,
            byChain: ["ton": AccountChain(address: "UQA5N9G17i0-OisuddXGlY-M1VKBN4P59yzx-d_IMo6Aplgu")]
        )
        try await db.write { db in try account.insert(db) }
        let loadedJSON = """
        {"kind":"swap","id":"2668::backend-swap","timestamp":1796156857598,
         "from":"ton:EQBZ_cafPyDr5KUTs0aNxh0ZTDhkpEZONmLJA2SNGlLm4Cko","fromAmount":"1690.266618149",
         "to":"ton:native","toAmount":"63.429286565","status":"completed","transactionIds":{},
         "networkFee":"0.038439232","ourFee":"14.789832908",
         "extra":{"mtwAggregator":{"traceId":"trace","swapIds":["chain-leg"],"from":"ton:native","to":"ton:native"},
                  "reconciliation":{"operationId":"swap:2668","sourceActionIds":["2668::backend-swap","chain-leg"],
                                    "hiddenSourceActionIds":["chain-leg"],"reason":"ton-aggregated-swap"}}}
        """
        let completed = try JSONDecoder().decode(ApiActivity.self, from: Data(loadedJSON.utf8))
        var stale = try #require(JSONSerialization.jsonObject(with: Data(loadedJSON.utf8)) as? [String: Any])
        stale["status"] = "pendingTrusted"
        stale["toAmount"] = "63.876377843"
        stale["networkFee"] = "0.03"
        stale.removeValue(forKey: "ourFee")
        stale["shouldLoadDetails"] = true
        let pending = try JSONDecoder().decode(ApiActivity.self, from: JSONSerialization.data(withJSONObject: stale))
        stale["status"] = "completed"
        stale["toAmount"] = "63.429286565"
        let repeated = try JSONDecoder().decode(ApiActivity.self, from: JSONSerialization.data(withJSONObject: stale))
        let store = _ActivityStore(pendingCardMints: PendingCardMints(defaults: cardMintStorage.defaults))
        await store.use(db: db)
        await store.addInitialActivities(accountId: account.id, mainActivities: [pending], byTokenId: [:])
        #expect(await store.getActivity(accountId: account.id, activityId: pending.id) == pending)
        for activity in [completed, pending, repeated, pending] {
            await store.addInitialActivities(accountId: account.id, mainActivities: [activity], byTokenId: [:])
            #expect(await store.getActivity(accountId: account.id, activityId: completed.id) == completed)
            #expect(await store.getAccountState(account.id).idsMain == [completed.id])
        }
        let restored = _ActivityStore(pendingCardMints: PendingCardMints(defaults: cardMintStorage.defaults))
        await restored.use(db: db)
        #expect(await restored.getActivity(accountId: account.id, activityId: completed.id) == completed)
        #expect(await restored.getAccountState(account.id).idsMain == [completed.id])
    }
}

@Suite("Activity History Load Retry")
struct ActivityHistoryLoadRetryTests {
    @Test
    func `full history retries while its end is unknown`() {
        let policy = ActivityListViewModel.LoadRetryPolicy.standard

        #expect(policy.shouldRetry(isEndReached: nil))
        #expect(policy.shouldRetry(isEndReached: false))
    }

    @Test
    func `completed history does not retry`() {
        let policy = ActivityListViewModel.LoadRetryPolicy.standard

        #expect(!policy.shouldRetry(isEndReached: true))
    }
}
