import WalletContext
@testable import WalletCore
import XCTest
@testable import UIComponents

private let SAMPLE_ADDON_KIND = "sampleAddonOperation"

@MainActor
final class OperationDisplayAdapterTests: XCTestCase {
    private var previousConfig: ApiUpdate.UpdateConfig?

    /// An add-on's kind that reads as its state and steps, for the toast and the sections
    private static let sampleKind: Void = OperationDisplayAdapter.addonKinds.install(.init(kind: SAMPLE_ADDON_KIND) { operation in
        OperationDisplayData(id: operation.id, phase: OperationDisplayAdapter.makePhase(operation.state), title: operation.id,
                             subtitle: "", status: "", progress: OperationDisplayAdapter.makeProgress(operation))
    })

    override func setUpWithError() throws {
        try super.setUpWithError()
        MainActor.assumeIsolated {
            _ = Self.sampleKind
            previousConfig = ConfigStore.shared.config
        }
    }

    override func tearDown() {
        MainActor.assumeIsolated { ConfigStore.shared.config = previousConfig }
        super.tearDown()
    }

    func testKindThisVersionCantShowIsLeftOut() throws {
        let operation = try makeOperation(kind: "chainedSwap", state: "running", steps: ["running"])
        XCTAssertNil(OperationDisplayAdapter.make(operation))
    }

    func testEachOperationShowsInTheToastOrInTheSections() throws {
        let accountId = "operations-test-" + UUID().uuidString
        let presentation = OperationsPresentation.shared
        let running = makeObject(id: "running", accountId: accountId, state: "waiting", steps: ["done", "running", "pending"], createdAt: 3)
        let stopped = makeObject(id: "stopped", accountId: accountId, state: "failed", steps: ["failed", "pending", "pending"],
                                 error: "deposit_not_sent", createdAt: 2)
        let cancelled = makeObject(id: "cancelled", accountId: accountId, state: "cancelled", steps: ["done", "pending", "pending"])
        let done = makeObject(id: "done", accountId: accountId, state: "completed", steps: ["done", "done", "done"])
        try send(accountId: accountId, [running, stopped, cancelled, done])
        XCTAssertEqual(presentation.makeCards(accountId: accountId).map(\.id), ["running", "stopped"])

        presentation.toastOperationId = "running"
        XCTAssertEqual(presentation.makeCards(accountId: accountId).map(\.id), ["stopped"])

        // Completing while the app watches shows the card as done for a moment, unless the toast showed the end
        presentation.toastOperationId = nil
        let completed = makeObject(id: "running", accountId: accountId, state: "completed", steps: ["done", "done", "done"], createdAt: 3)
        try send(accountId: accountId, [completed, stopped, cancelled, done])
        XCTAssertEqual(presentation.makeCards(accountId: accountId).map(\.id), ["running", "stopped"])
        XCTAssertEqual(presentation.makeCards(accountId: accountId).first?.phase, .completed)
        presentation.releaseToast(try decode(completed))
        XCTAssertEqual(presentation.makeCards(accountId: accountId).map(\.id), ["stopped"])
        XCTAssertEqual(presentation.makeCards(accountId: accountId, where: { $0.id != "stopped" }).map(\.id), [])
    }

    func testOperationStartingForTheToastStaysOutOfTheSections() throws {
        let accountId = "operations-test-" + UUID().uuidString
        let presentation = OperationsPresentation.shared
        let earlier = makeObject(id: "earlier", accountId: accountId, state: "waiting", steps: ["done", "running", "pending"], createdAt: 1)
        try send(accountId: accountId, [earlier])
        presentation.beginStart(accountId: accountId)
        defer { presentation.endStart(accountId: accountId) }
        let starting = makeObject(id: "starting", accountId: accountId, state: "running", steps: ["running", "pending", "pending"],
                                  createdAt: Int64(Date().timeIntervalSince1970 * 1000) + 1)
        try send(accountId: accountId, [starting, earlier])
        XCTAssertEqual(presentation.makeCards(accountId: accountId).map(\.id), ["earlier"])
        presentation.endStart(accountId: accountId)
        XCTAssertEqual(presentation.makeCards(accountId: accountId).map(\.id), ["starting", "earlier"])
    }

    func testFuturesOrderPaidFromTheWalletFollowsItsDepositToTheFill() throws {
        ConfigStore.shared.config = try makeConfig(#"{"isFuturesEnabled":true}"#)
        let long = lang("$perps_feedback_long")
        let sending = try XCTUnwrap(OperationDisplayAdapter.make(makePerpsOperation(kind: "open", state: "running", steps: ["running", "pending"])))
        XCTAssertEqual(sending.phase, .inProgress)
        XCTAssertEqual(sending.title, L10n.openingLeverageSideAsset(leverage: "10x", side: long, asset: "BTC"))
        XCTAssertEqual(sending.subtitle, PerpsFormatting.quantity("6.5", symbol: "TON"))
        XCTAssertEqual(sending.status, lang("$operation_step_deposit"))
        XCTAssertNil(sending.actionTitle)

        let waiting = try XCTUnwrap(OperationDisplayAdapter.make(makePerpsOperation(kind: "open", state: "waiting", steps: ["done", "running"])))
        XCTAssertEqual(waiting.status, lang("$operation_step_arrival"))
        XCTAssertEqual(waiting.progress, 1.5 / 2, accuracy: 0.001)

        let opened = try XCTUnwrap(OperationDisplayAdapter.make(makePerpsOperation(kind: "open", state: "completed", steps: ["done", "done"])))
        XCTAssertEqual(opened.title, L10n.leverageSideAssetOpened(leverage: "10x", side: long, asset: "BTC"))
        XCTAssertEqual(opened.status, PerpsFormatting.money("20"))

        let rejected = try XCTUnwrap(OperationDisplayAdapter.make(makePerpsOperation(kind: "open", state: "needsAttention",
                                                                                   steps: ["done", "failed"], error: "order_failed")))
        XCTAssertEqual(rejected.phase, .failed)
        XCTAssertEqual(rejected.title, lang("Position Didn't Open"))
        XCTAssertEqual(rejected.status, lang("$perps_operation_in_balance"))
        XCTAssertEqual(rejected.actionTitle, lang("Hide"))

        let uncertain = try XCTUnwrap(OperationDisplayAdapter.make(makePerpsOperation(kind: "increase", state: "needsAttention",
                                                                                    steps: ["failed", "pending"], error: "deposit_uncertain")))
        XCTAssertEqual(uncertain.title, lang("Position Didn't Increase"))
        XCTAssertEqual(uncertain.status, lang("$operation_check_activity"))
    }

    func testFuturesCloseWaitsForAnAuthorizationToWithdraw() throws {
        ConfigStore.shared.config = try makeConfig(#"{"isFuturesEnabled":true}"#)
        let authorizing = try XCTUnwrap(OperationDisplayAdapter.make(makePerpsOperation(kind: "close", state: "needsAuthorization",
                                                                                      steps: ["done", "pending"])))
        XCTAssertEqual(authorizing.phase, .needsAction)
        XCTAssertEqual(authorizing.title, L10n.closingLeverageSideAsset(leverage: "10x", side: lang("$perps_feedback_long"), asset: "BTC"))
        XCTAssertEqual(authorizing.subtitle, lang("PerpsWithdrawalToWallet"))
        XCTAssertEqual(authorizing.status, lang("$operation_step_authorize"))
        XCTAssertEqual(authorizing.actionTitle, lang("$perps_operation_finish"))

        let withdrawing = try XCTUnwrap(OperationDisplayAdapter.make(makePerpsOperation(kind: "close", state: "running", steps: ["done", "running"])))
        XCTAssertEqual(withdrawing.status, lang("$operation_step_withdraw"))

        let kept = try XCTUnwrap(OperationDisplayAdapter.make(makePerpsOperation(kind: "close", state: "completed", steps: ["done", "done"])))
        XCTAssertEqual(kept.title, lang("Position Closed"))
        XCTAssertEqual(kept.status, lang("$perps_operation_in_balance"))

        let refused = try XCTUnwrap(OperationDisplayAdapter.make(makePerpsOperation(kind: "close", state: "failed", steps: ["failed", "pending"],
                                                                                  error: "order_failed")))
        XCTAssertEqual(refused.title, lang("Position Didn't Close"))
        XCTAssertEqual(refused.status, lang("$perps_operation_nothing_changed"))
    }

    func testFuturesCloseThatFilledReadsAsClosedWhenItsWithdrawalStops() throws {
        ConfigStore.shared.config = try makeConfig(#"{"isFuturesEnabled":true}"#)
        let stopped = try XCTUnwrap(OperationDisplayAdapter.make(makePerpsOperation(kind: "close", state: "needsAttention",
                                                                                  steps: ["done", "failed"], error: "withdrawal_uncertain")))
        XCTAssertEqual(stopped.phase, .failed)
        XCTAssertEqual(stopped.title, lang("Position Closed"))
        XCTAssertEqual(stopped.status, lang("$operation_check_activity"))

        let withdrawn = try XCTUnwrap(OperationDisplayAdapter.make(makePerpsOperation(kind: "close", state: "completed", steps: ["done", "done"],
                                                                                    withdrawalAmount: "20.2")))
        XCTAssertEqual(withdrawn.status, PerpsFormatting.money("20.2"))
    }

    func testFuturesAmountsHideWhileSensitiveDataIsHidden() throws {
        ConfigStore.shared.config = try makeConfig(#"{"isFuturesEnabled":true}"#)
        let sending = try XCTUnwrap(OperationDisplayAdapter.make(makePerpsOperation(kind: "open", state: "running", steps: ["running", "pending"]),
                                                                 hidesAmounts: true))
        XCTAssertEqual(sending.subtitle, "*** TON")
        let opened = try XCTUnwrap(OperationDisplayAdapter.make(makePerpsOperation(kind: "open", state: "completed", steps: ["done", "done"]),
                                                                hidesAmounts: true))
        XCTAssertEqual(opened.status, "***")
    }

    func testFuturesOrdersShowOnlyWhileTheConfigEnablesFutures() throws {
        let operation = try makePerpsOperation(kind: "open", state: "running", steps: ["running", "pending"])
        XCTAssertTrue(OperationDisplayAdapter.isPerpsOrder(operation))
        XCTAssertNil(OperationDisplayAdapter.make(operation))
        ConfigStore.shared.config = try makeConfig(#"{"isFuturesEnabled":true}"#)
        XCTAssertNotNil(OperationDisplayAdapter.make(operation))
    }

    func testBannersShowTheNewestOperationInProgressAndTheNewestThatStoppedOrWaits() throws {
        let accountId = "operations-test-" + UUID().uuidString
        let older = makeObject(id: "older", accountId: accountId, state: "running", steps: ["running", "pending", "pending"], createdAt: 1)
        let newer = makeObject(id: "newer", accountId: accountId, state: "waiting", steps: ["done", "running", "pending"], createdAt: 2)
        let authorizing = makeObject(id: "authorizing", accountId: accountId, state: "needsAuthorization", steps: ["done", "done", "pending"],
                                     createdAt: 3)
        let done = makeObject(id: "done", accountId: accountId, state: "completed", steps: ["done", "done", "done"], createdAt: 4)
        try send(accountId: accountId, [older, newer, authorizing, done])
        let banners = OperationsPresentation.shared.makeBanners(accountId: accountId)
        XCTAssertEqual(banners.map(\.id), ["newer", "authorizing"])
        XCTAssertEqual(banners.map(\.phase), [.inProgress, .needsAction])
        XCTAssertEqual(OperationsPresentation.shared.makeBanners(accountId: accountId, where: { $0.id == "older" }).map(\.id), ["older"])
    }

    func testAStoppedOperationLosesItsBannerOnceALaterOneOfItsKindStarts() throws {
        ConfigStore.shared.config = try makeConfig(#"{"isFuturesEnabled":true}"#)
        let accountId = "operations-test-" + UUID().uuidString
        let stopped = makeObject(id: "stopped", accountId: accountId, state: "failed", steps: ["failed", "pending", "pending"],
                                 error: "deposit_not_sent", createdAt: 1)
        try send(accountId: accountId, [stopped])
        XCTAssertEqual(OperationsPresentation.shared.makeBanners(accountId: accountId).map(\.id), ["stopped"])

        // A Futures order is of another product, so its funds are not the ones the buy left
        let order = perpsObject(id: "order", accountId: accountId, kind: "open", state: "running", steps: ["running", "pending"],
                                    createdAt: 2)
        try send(accountId: accountId, [order, stopped])
        XCTAssertEqual(OperationsPresentation.shared.makeBanners(accountId: accountId).map(\.id), ["order", "stopped"])

        let retry = makeObject(id: "retry", accountId: accountId, state: "running", steps: ["running", "pending", "pending"], createdAt: 3)
        try send(accountId: accountId, [retry, order, stopped])
        XCTAssertEqual(OperationsPresentation.shared.makeBanners(accountId: accountId, where: { $0.kind == SAMPLE_ADDON_KIND }).map(\.id),
                       ["retry"])
    }

    func testARejectedFuturesOpenLosesItsBannerOnceALaterOrderPutsTheBalanceToUse() throws {
        ConfigStore.shared.config = try makeConfig(#"{"isFuturesEnabled":true}"#)
        let accountId = "operations-test-" + UUID().uuidString
        let rejected = perpsObject(id: "rejected", accountId: accountId, kind: "open", state: "needsAttention", steps: ["done", "failed"],
                                       error: "order_failed", createdAt: 1)
        try send(accountId: accountId, [rejected])
        let onBtc: (ApiOperation) -> Bool = { $0.order?.assetId == "hyperliquid:hl:BTC" }
        XCTAssertEqual(OperationsPresentation.shared.makeBanners(accountId: accountId, where: onBtc).map(\.id), ["rejected"])

        let retry = perpsObject(id: "retry", accountId: accountId, kind: "open", state: "completed", steps: ["done", "done"], createdAt: 2)
        try send(accountId: accountId, [retry, rejected])
        XCTAssertEqual(OperationsPresentation.shared.makeBanners(accountId: accountId, where: onBtc).map(\.id), [])
    }

    func testAnOrderInAnotherMarketClearsOnlyABannerWhoseFundsAreInTheBalance() throws {
        ConfigStore.shared.config = try makeConfig(#"{"isFuturesEnabled":true}"#)
        func banners(kind: String, error: String) throws -> [String] {
            let accountId = "operations-test-" + UUID().uuidString
            let stopped = perpsObject(id: "stopped", accountId: accountId, kind: kind, state: "needsAttention", steps: ["done", "failed"],
                                      error: error, createdAt: 1)
            var other = perpsObject(id: "other", accountId: accountId, kind: "open", state: "completed", steps: ["done", "done"], createdAt: 2)
            var order = try XCTUnwrap(other["order"] as? [String: Any])
            order["assetId"] = "hyperliquid:hl:ETH"
            other["order"] = order
            try send(accountId: accountId, [other, stopped])
            return OperationsPresentation.shared.makeBanners(accountId: accountId).filter { $0.phase == .failed }.map(\.id)
        }
        XCTAssertEqual(try banners(kind: "open", error: "order_failed"), [])
        XCTAssertEqual(try banners(kind: "close", error: "withdrawal_failed"), [])
        XCTAssertEqual(try banners(kind: "close", error: "order_failed"), ["stopped"])
        XCTAssertEqual(try banners(kind: "open", error: "order_uncertain"), ["stopped"])
        XCTAssertEqual(try banners(kind: "open", error: "deposit_uncertain"), ["stopped"])
    }

    func testWalletFundedOrdersAndExitsShowOnTheirTokensPage() throws {
        let open = try makePerpsOperation(kind: "open", state: "running", steps: ["running", "pending"])
        XCTAssertTrue(OperationDisplayAdapter.movesToken(open, tokenId: "ton:native"))
        XCTAssertFalse(OperationDisplayAdapter.movesToken(open, tokenId: PerpsFormatting.usdc.tokenId))

        // An exit pays USDC on Arbitrum to the wallet
        let close = try makePerpsOperation(kind: "close", state: "running", steps: ["done", "running"])
        XCTAssertTrue(OperationDisplayAdapter.movesToken(close, tokenId: PerpsFormatting.usdc.tokenId))
        XCTAssertFalse(OperationDisplayAdapter.movesToken(close, tokenId: "ton:native"))

        let withdrawal = try decode([
            "id": "withdrawal", "kind": "perpsOrder", "accountId": "account", "state": "running", "createdAt": 1, "updatedAt": 1,
            "steps": [["id": "withdrawal", "state": "running"]],
            "order": ["kind": "withdraw", "assetId": "hyperliquid:hl:USDC", "amount": "19", "withdrawalAmount": "20"],
        ])
        XCTAssertTrue(OperationDisplayAdapter.movesToken(withdrawal, tokenId: PerpsFormatting.usdc.tokenId))
    }

    private func makePerpsOperation(kind: String, state: String, steps: [String], error: String? = nil,
                                    withdrawalAmount: String? = nil) throws -> ApiOperation {
        try decode(perpsObject(kind: kind, state: state, steps: steps, error: error, withdrawalAmount: withdrawalAmount))
    }

    private func perpsObject(id: String = "order", accountId: String = "account", kind: String,
                             state: String, steps: [String], error: String? = nil, withdrawalAmount: String? = nil,
                             createdAt: Int64 = 1) -> [String: Any] {
        let isExit = kind == "close" || kind == "reduce"
        var order: [String: Any] = ["kind": kind, "assetId": "hyperliquid:hl:BTC", "side": "long", "leverage": 10, "amount": "20"]
        if let withdrawalAmount { order["withdrawalAmount"] = withdrawalAmount }
        if !isExit { order["deposit"] = ["tokenId": "ton:native", "symbol": "TON", "amount": "6.5"] }
        var object: [String: Any] = [
            "id": id, "kind": "perpsOrder", "accountId": accountId, "state": state, "createdAt": createdAt, "updatedAt": createdAt,
            "steps": zip(isExit ? ["trade", "withdrawal"] : ["deposit", "trade"], steps).map { ["id": $0, "state": $1] },
            "order": order,
        ]
        if let error { object["error"] = ["code": error, "message": error] }
        return object
    }

    private func makeConfig(_ json: String) throws -> ApiUpdate.UpdateConfig {
        try JSONDecoder().decode(ApiUpdate.UpdateConfig.self, from: Data(json.utf8))
    }

    private func send(accountId: String, _ operations: [[String: Any]]) throws {
        let data = try JSONSerialization.data(withJSONObject: ["accountId": accountId, "operations": operations])
        OperationsStore.shared.walletCore(event: .updateOperations(try JSONDecoder().decode(ApiUpdate.UpdateOperations.self, from: data)))
    }

    private func makeOperation(kind: String = SAMPLE_ADDON_KIND, state: String, steps: [String], error: String? = nil) throws -> ApiOperation {
        try decode(makeObject(kind: kind, state: state, steps: steps, error: error))
    }

    private func decode(_ object: [String: Any]) throws -> ApiOperation {
        try JSONDecoder().decode(ApiOperation.self, from: JSONSerialization.data(withJSONObject: object))
    }

    private func makeObject(id: String = "operation", accountId: String = "account", kind: String = SAMPLE_ADDON_KIND, state: String,
                            steps: [String], error: String? = nil, createdAt: Int64 = 1) -> [String: Any] {
        var object: [String: Any] = [
            "id": id, "kind": kind, "accountId": accountId, "state": state, "createdAt": createdAt, "updatedAt": createdAt,
            "steps": zip(["deposit", "arrival", "buy"], steps).map { ["id": $0, "state": $1] },
        ]
        if let error { object["error"] = ["code": error, "message": error] }
        return object
    }
}
