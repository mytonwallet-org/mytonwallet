import Foundation
import Testing
import WebKit
@testable import WalletCore

// Serialized because every test observes the same global `runtimeReady` events.
@Suite("JS bridge update delivery", .serialized)
struct JSBridgeUpdateDeliveryTests {
    @Test @MainActor
    func nftChangesDecodeAndReachObservers() async throws {
        let source = WKWebView()
        let bridge = JSWebViewBridge()
        bridge.replaceWebView(source)
        let observer = UpdateObserver()
        WalletCoreData.addImmediately(eventObserver: observer)
        defer { WalletCoreData.remove(observer: observer) }
        let controller = WKUserContentController()
        bridge.userContentController(controller, didReceive: UpdateMessage(source: source, update: #"{"type":"nftChanged","accountId":"nft-changed-account","chain":"ton","nft":{"chain":"ton","address":"nft-address","name":"Updated NFT","isOnSale":true}}"#))
        bridge.userContentController(controller, didReceive: UpdateMessage(source: source, generation: 1))
        await bridge.waitForPendingUpdates()

        let update = try #require(observer.nftChanges.first)
        #expect(observer.nftChanges.count == 1)
        #expect(update.accountId == "nft-changed-account")
        #expect(update.chain == .ton)
        #expect(update.nft.address == "nft-address")
        #expect(update.nft.name == "Updated NFT")
        #expect(update.nft.isOnSale)
        #expect(observer.generations == [1])
    }

    @Test @MainActor
    func accountSnapshotWithAFuturesRowDecodesAndReachesObservers() async throws {
        let source = WKWebView()
        let bridge = JSWebViewBridge()
        bridge.replaceWebView(source)
        let observer = UpdateObserver()
        WalletCoreData.addImmediately(eventObserver: observer)
        defer { WalletCoreData.remove(observer: observer) }
        let controller = WKUserContentController()
        bridge.userContentController(controller, didReceive: UpdateMessage(source: source, update: accountSnapshotUpdate))
        bridge.userContentController(controller, didReceive: UpdateMessage(source: source, generation: 1))
        await bridge.waitForPendingUpdates()

        let update = try #require(observer.accountSnapshots.first)
        #expect(observer.accountSnapshots.count == 1)
        #expect(update.accountId == "snapshot-account")
        #expect(update.hasMore)
        #expect(update.activities.map(\.id) == ["journal-1::backend-perps", "0xleg"])

        let perps = try #require(update.activities.first?.perps)
        #expect(perps.status == "pendingTrusted")
        #expect(perps.stage == "deposited")
        #expect(perps.direction == "deposit")
        #expect(perps.source == "bridge")
        #expect(perps.amount == "49.8")
        #expect(perps.hashes == ["0xleg"])
        #expect(perps.operation?.kind == "open")
        #expect(perps.operation?.assetId == "hyperliquid:hl:BTC")
        #expect(perps.operation?.leverage == 5)
        #expect(perps.operation?.orderId == 42)
        #expect(perps.deposit?.creditedAmount == "49.8")
        #expect(perps.extra?.reconciliation?.hiddenSourceActionIds == ["0xleg"])

        let leg = try #require(update.activities.last)
        #expect(leg.isHiddenUnderFutures)
        #expect(observer.generations == [1])
    }

    @Test @MainActor
    func accountSnapshotWithAnActivityThatDoesNotDecodeKeepsTheOthers() async throws {
        let source = WKWebView()
        let bridge = JSWebViewBridge()
        bridge.replaceWebView(source)
        let observer = UpdateObserver()
        WalletCoreData.addImmediately(eventObserver: observer)
        defer { WalletCoreData.remove(observer: observer) }
        let controller = WKUserContentController()
        bridge.userContentController(controller, didReceive: UpdateMessage(source: source, update: """
        {"type":"initialAccountActivities","accountId":"snapshot-account","hasMore":false,"activities":[
         {"kind":"futureKind","id":"unknown-1","timestamp":3000},
         {"kind":"transaction","id":"0xtransfer","timestamp":2000,"amount":"1000000000","fromAddress":"from",
          "toAddress":"to","fee":"0","tokenId":"ton:native","isIncoming":true,"status":"completed"}
        ]}
        """))
        bridge.userContentController(controller, didReceive: UpdateMessage(source: source, generation: 1))
        await bridge.waitForPendingUpdates()

        let update = try #require(observer.accountSnapshots.first)
        #expect(update.accountId == "snapshot-account")
        #expect(update.activities.map(\.id) == ["0xtransfer"])
        #expect(observer.generations == [1])
    }

    @Test(arguments: ["perpsPositionBuildComplete", "perpsDepositSubmitted", "perpsExecuteComplete", "perpsExecuteFailed"])
    @MainActor func perpsProgressEventsDoNotCrashOrBlockSubsequentUpdates(type: String) async {
        let source = WKWebView()
        let bridge = JSWebViewBridge()
        bridge.replaceWebView(source)
        let observer = UpdateObserver()
        WalletCoreData.addImmediately(eventObserver: observer)
        defer { WalletCoreData.remove(observer: observer) }
        let controller = WKUserContentController()
        bridge.userContentController(controller, didReceive: PerpsUpdateMessage(source: source, type: type))
        bridge.userContentController(controller, didReceive: UpdateMessage(source: source, generation: 1))
        await bridge.waitForPendingUpdates()
        #expect(observer.generations == [1])
    }

    @Test @MainActor
    func pendingUpdatesReachObserversBeforeCompletion() async {
        let source = WKWebView()
        let bridge = JSWebViewBridge()
        bridge.replaceWebView(source)
        let observer = UpdateObserver()
        WalletCoreData.addImmediately(eventObserver: observer)
        defer { WalletCoreData.remove(observer: observer) }

        let controller = WKUserContentController()
        for generation in 1...3 {
            bridge.userContentController(controller, didReceive: UpdateMessage(source: source, generation: generation))
        }
        #expect(observer.generations.isEmpty)

        await bridge.waitForPendingUpdates()

        #expect(observer.generations == [1, 2, 3])
    }

    @Test @MainActor
    func updatesFromAReplacedWebViewDoNotReachObservers() async {
        let stale = WKWebView()
        let current = WKWebView()
        let bridge = JSWebViewBridge()
        bridge.replaceWebView(current)
        let observer = UpdateObserver()
        WalletCoreData.addImmediately(eventObserver: observer)
        defer { WalletCoreData.remove(observer: observer) }

        let controller = WKUserContentController()
        bridge.userContentController(controller, didReceive: UpdateMessage(source: stale, generation: 1))
        bridge.userContentController(controller, didReceive: UpdateMessage(source: current, generation: 2))
        await bridge.waitForPendingUpdates()

        #expect(observer.generations == [2])
    }
}

/// The snapshot of a subscription whose page holds a Futures deposit under way: its row, and the burn hidden under it
private let accountSnapshotUpdate = """
{"type":"initialAccountActivities","accountId":"snapshot-account","hasMore":true,"activities":[
 {"kind":"perps","id":"journal-1::backend-perps","timestamp":2000,"status":"pendingTrusted",
  "tokenId":"arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831","amount":"49.8","hashes":["0xleg"],
  "operation":{"kind":"open","positionId":"position-1","assetId":"hyperliquid:hl:BTC","side":"long","leverage":5,"orderId":42},
  "direction":"deposit","stage":"deposited","source":"bridge",
  "deposit":{"grossAmount":"50","bridgeFee":"0.2","creditedAmount":"49.8","chain":"arbitrum","txHash":"0xleg"},
  "extra":{"reconciliation":{"operationId":"perps:journal-1","sourceActionIds":["journal-1::backend-perps","0xleg"],
   "hiddenSourceActionIds":["0xleg"],"reason":"perps-transfer"}}},
 {"kind":"transaction","id":"0xleg","timestamp":1990,"amount":"49800000","fromAddress":"0xwallet","toAddress":"0xbridge",
  "fee":"0","tokenId":"arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831","isIncoming":false,"type":"perps_deposit",
  "status":"completed","shouldHide":true,
  "extra":{"reconciliation":{"operationId":"perps:journal-1","sourceActionIds":["journal-1::backend-perps","0xleg"],
   "hiddenSourceActionIds":["0xleg"],"reason":"perps-transfer"}}}
]}
"""

@MainActor private final class PerpsUpdateMessage: WKScriptMessage {
    let source: WKWebView
    let type: String
    init(source: WKWebView, type: String) {
        self.source = source; self.type = type
        super.init()
    }
    override var name: String { "onUpdate" }
    override var webView: WKWebView? { source }
    override var body: Any {
        ["update": "{\"type\":\"\(type)\",\"accountId\":\"account\",\"flow\":\"open\",\"assetId\":\"hyperliquid:hl:BTC\"}"]
    }
}

@MainActor private final class UpdateObserver: WalletCoreData.EventsObserver {
    var generations: [Int] = []
    var nftChanges: [ApiUpdate.NftChanged] = []
    var accountSnapshots: [ApiUpdate.InitialAccountActivities] = []

    func walletCore(event: WalletCoreData.Event) {
        if case .agentV2(.runtimeReady(let generation)) = event {
            generations.append(generation)
        }
        if case .initialAccountActivities(let update) = event {
            accountSnapshots.append(update)
        }
        if case .nftChanged(let update) = event {
            nftChanges.append(update)
        }
    }
}

@MainActor private final class UpdateMessage: WKScriptMessage {
    let source: WKWebView
    let update: String

    convenience init(source: WKWebView, generation: Int) {
        self.init(source: source, update: "{\"type\":\"agentV2\",\"update\":{\"kind\":\"runtimeReady\",\"generation\":\(generation)}}")
    }

    init(source: WKWebView, update: String) {
        self.source = source
        self.update = update
        super.init()
    }

    override var name: String { "onUpdate" }
    override var webView: WKWebView? { source }

    override var body: Any {
        ["update": update]
    }
}
