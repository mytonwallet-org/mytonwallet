import Dependencies
import SwiftUI
import Testing
import UIKit
import UIComponents
import WalletContext
import WalletCore
import WalletResources
@testable import UIToken

@Suite(.serialized) @MainActor
struct PerpsOperationPresentationTests {
    @Test func interruptedOrderDoesNotBlockTheNextOrder() throws {
        _ = WalletResourcesBundle.bundle.load()
        let operation = ApiPerpsOperation(id: "interrupted-ui", accountId: "account", assetId: "hyperliquid:hl:BTC", kind: "open", createdAt: 1793089091825)
        var client = PerpsClient()
        client.supported = { true }
        client.reconcile = { _, saved in saved }
        client.marketSnapshot = { try self.market() }
        client.positions = { _ in try self.snapshot() }
        client.history = { _, _ in .init(fills: []) }
        let store = PerpsStore(client: client, load: { [operation] }, save: { _ in }, loadDismissedStatuses: { [] }, saveDismissedStatuses: { _ in })
        let controller = PerpsOperationVC(store: store, accountId: "account", operationId: operation.id, onWithdraw: {}, onReceipt: {})
        controller.loadViewIfNeeded()
        controller.view.frame = CGRect(x: 0, y: 0, width: 402, height: 874)
        controller.view.layoutIfNeeded()
        let status = try data(controller)
        #expect(status.badge == .inProgress)
        #expect(status.message == lang("PerpsExecutionUnknown"))
        #expect(status.actionTitle == nil)
        #expect(store.pendingOperation(accountId: "account") == nil)
    }

    private func withdrawalQuote() throws -> ApiPerpsBalanceWithdrawalQuote {
        try JSONDecoder().decode(ApiPerpsBalanceWithdrawalQuote.self, from: Data("""
        {"id":"quote","accountId":"account","destination":"0xwallet","balance":"1.5","amount":"1.47",
         "bridgeFee":"0.2","receiveAmount":"1.27","expiresAt":\(Int64(Date.now.timeIntervalSince1970 * 1000) + 60_000)}
        """.utf8))
    }

    @discardableResult
    private func expectWithdrawalStatus(store: PerpsStore, operationId: String, message: String) throws -> PerpsOperationStatusDisplayData {
        // A completed withdrawal shows its amount, which hides with the balance
        let controller = withDependencies {
            $0.sensitiveData = SensitiveData.liveValue
        } operation: {
            let controller = PerpsOperationVC(store: store, accountId: "account", operationId: operationId, onWithdraw: {}, onReceipt: {})
            controller.loadViewIfNeeded()
            controller.view.frame = CGRect(x: 0, y: 0, width: 402, height: 874)
            controller.view.layoutIfNeeded()
            return controller
        }
        let status = try data(controller)
        #expect(controller.title == lang("PerpsWithdrawalStatus"))
        #expect(status.title == lang("Futures Withdrawal"))
        #expect(status.message == lang(message))
        #expect(status.actionTitle == nil)
        return status
    }

    @Test(arguments: [
        ("completed", "PerpsWithdrawalOnItsWay"),
        ("unknown", "PerpsWithdrawalUnknown"),
        ("failed", "PerpsWithdrawalRejected"),
    ])
    func settledWithdrawalSpeaksAboutTheWithdrawal(state: String, message: String) throws {
        _ = WalletResourcesBundle.bundle.load()
        var withdrawal = ApiPerpsOperation(id: "withdrawal-\(state)", accountId: "account", assetId: "USDC", kind: "withdraw", createdAt: 0)
        withdrawal.balanceWithdrawal = try withdrawalQuote()
        withdrawal.state = state
        if state == "failed" { withdrawal.error = "PerpsWithdrawalRejected: [HL_EXCHANGE_ERROR] nope" }
        let store = PerpsStore(client: PerpsClient(), load: { [withdrawal] }, save: { _ in },
                               loadDismissedStatuses: { [] }, saveDismissedStatuses: { _ in })
        let status = try expectWithdrawalStatus(store: store, operationId: withdrawal.id, message: message)
        let badge: ActivityDisplayStatus? = state == "completed" ? nil : state == "failed" ? .failed : .inProgress
        #expect(status.badge == badge)
        if state == "failed" { #expect(status.caption == lang("PerpsWithdrawalFailedTitle")) }
    }

    @Test func runningWithdrawalSpeaksAboutTheWithdrawal() async throws {
        _ = WalletResourcesBundle.bundle.load()
        var client = PerpsClient()
        client.supported = { true }
        var response: CheckedContinuation<ApiPerpsOperation, Error>?
        client.executeBalanceWithdrawal = { _, _, _, _ in try await withCheckedThrowingContinuation { response = $0 } }
        let store = PerpsStore(client: client, load: { [] }, save: { _ in },
                               loadDismissedStatuses: { [] }, saveDismissedStatuses: { _ in })
        let quote = try withdrawalQuote()
        let submission = Task { try await store.executeBalanceWithdrawal(quote: quote, enclaveToken: "test") }
        while response == nil { await Task.yield() }
        var operation = try #require(store.operations.values.first)
        let status = try expectWithdrawalStatus(store: store, operationId: operation.id, message: "PerpsWithdrawalProcessing")
        #expect(status.badge == .inProgress)
        operation.state = "failed"
        operation.stage = "finished"
        response?.resume(returning: operation)
        _ = try await submission.value
    }

    private func operation() -> ApiPerpsOperation {
        var operation = ApiPerpsOperation(id: "operation", accountId: "account", assetId: "hyperliquid:hl:BTC", kind: "open", createdAt: 0)
        operation.state = "completed"
        operation.orderId = 42
        return operation
    }

    private func market() throws -> ApiPerpsMarketSnapshot {
        try JSONDecoder().decode(ApiPerpsMarketSnapshot.self, from: Data("""
        {"assets":[{"id":"hyperliquid:hl:BTC","name":"BTC","symbol":"BTC","chain":"hyperliquid","provider":"hyperliquid",
         "dex":"","szDecimals":4,"maxLeverage":40,"context":{"markPx":"100","prevDayPx":"100"}}],"assetsFetchedAt":0}
        """.utf8))
    }

    private func snapshot() throws -> ApiPerpsAccountSnapshot {
        try JSONDecoder().decode(ApiPerpsAccountSnapshot.self, from: Data("""
        {"positions":[],"totalEquity":"0","totalPnl":"0","timestamp":0,"unavailableDexs":[]}
        """.utf8))
    }

    private func fill(coin: String = "BTC", orderId: Int64 = 42, kind: ApiPerpsFillEvent = .opened) throws -> ApiPerpsFill {
        try JSONDecoder().decode(ApiPerpsFill.self, from: Data("""
        {"coin":"\(coin)","oid":\(orderId),"time":1786454400000,"px":"100","sz":"0.1",
         "fee":"0","feeToken":"USDC","eventKind":"\(kind.rawValue)","positionSide":"long"}
        """.utf8))
    }

    @Test func completedOperationOffersOnlyTheReceiptOfItsOwnFill() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let snapshot = try snapshot()
        let market = try market()
        var fills: [ApiPerpsFill] = []
        var client = PerpsClient()
        client.supported = { true }
        client.marketSnapshot = { market }
        client.positions = { _ in snapshot }
        client.history = { _, _ in .init(fills: fills) }
        let operation = operation()
        let store = PerpsStore(client: client, load: { [operation] }, save: { _ in })
        await store.refresh(accountId: "account")
        var receiptOpened = false
        let controller = PerpsOperationVC(store: store, accountId: "account", operationId: operation.id,
            onWithdraw: {}, onReceipt: { receiptOpened = true })
        controller.loadViewIfNeeded()
        controller.viewDidAppear(false)
        let status = try data(controller)
        #expect(status.badge == nil)
        #expect(!status.canOpenReceipt)
        #expect(status.actionTitle == nil)
        controller.viewWillDisappear(false)

        for unrelated in [try fill(orderId: 99), try fill(coin: "ETH")] {
            fills = [unrelated]
            await store.refresh(accountId: "account")
            controller.viewDidAppear(false)
            #expect(try !data(controller).canOpenReceipt)
            controller.viewWillDisappear(false)
        }
        fills = [try fill()]
        await store.refresh(accountId: "account")
        controller.viewDidAppear(false)
        #expect(try data(controller).canOpenReceipt)
        try content(controller).rootView.onDetails()
        #expect(receiptOpened)
        controller.viewWillDisappear(false)
    }

    @Test func completedPartialFillKeepsWarningAndOffersReceipt() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let snapshot = try snapshot()
        let market = try market()
        let fill = try fill()
        var client = PerpsClient()
        client.supported = { true }
        client.marketSnapshot = { market }
        client.positions = { _ in snapshot }
        client.history = { _, _ in .init(fills: [fill]) }
        var operation = operation()
        operation.error = "PerpsPartialFill"
        let store = PerpsStore(client: client, load: { [operation] }, save: { _ in })
        await store.refresh(accountId: "account")
        var receiptOpened = false
        let controller = PerpsOperationVC(store: store, accountId: "account", operationId: operation.id,
            onWithdraw: {}, onReceipt: { receiptOpened = true })
        controller.loadViewIfNeeded()
        controller.viewDidAppear(false)
        let status = try data(controller)
        #expect(status.message == lang("PerpsPartialFill"))
        #expect(status.messageStyle == .caution)
        #expect(status.canOpenReceipt)
        try content(controller).rootView.onDetails()
        #expect(receiptOpened)
        controller.viewWillDisappear(false)
    }

    @Test func completedCloseWithARejectedWithdrawalSaysTheMoneyStayedOnTheBalance() throws {
        _ = WalletResourcesBundle.bundle.load()
        var operation = operation()
        operation.state = "completed"
        operation.error = "PerpsWithdrawalRejected: [HL_EXCHANGE_ERROR] Insufficient USDC or HYPE balance"
        let store = PerpsStore(load: { [operation] }, save: { _ in })
        let controller = PerpsOperationVC(store: store, accountId: "account", operationId: operation.id, onWithdraw: {}, onReceipt: {})
        controller.loadViewIfNeeded()
        controller.viewDidAppear(false)
        #expect(try data(controller).message == lang("PerpsWithdrawalRejected"))
        controller.viewWillDisappear(false)
    }

    @Test func stoppedOrderWithAnUnknownReasonNeverSaysFuturesIsUnavailable() throws {
        _ = WalletResourcesBundle.bundle.load()
        var operation = ApiPerpsOperation(id: "stopped", accountId: "account", assetId: "hyperliquid:hl:BTC", kind: "increase", createdAt: 0)
        operation.state = "failed"
        operation.error = "order_failed"
        let store = PerpsStore(load: { [operation] }, save: { _ in })
        let controller = PerpsOperationVC(store: store, accountId: "account", operationId: operation.id, onWithdraw: {}, onReceipt: {})
        controller.loadViewIfNeeded()
        let status = try data(controller)
        #expect(status.badge == .failed)
        #expect(status.caption == lang("Position Didn't Increase"))
        #expect(status.message == nil)
    }

    @Test func closePopsAPushedStatusAndScrollingUsesTheWholeViewport() throws {
        _ = WalletResourcesBundle.bundle.load()
        let operation = operation()
        let store = PerpsStore(load: { [operation] }, save: { _ in })
        let controller = PerpsOperationVC(store: store, accountId: "account", operationId: operation.id, onWithdraw: {}, onReceipt: {})
        let root = UIViewController()
        let navigation = UINavigationController(rootViewController: root)
        navigation.setViewControllers([root, controller], animated: false)
        controller.loadViewIfNeeded()
        controller.view.frame = CGRect(x: 0, y: 0, width: 402, height: 874)
        controller.view.layoutIfNeeded()
        let layout = try #require(controller.view.subviews.compactMap { $0 as? AssetDetailsView }.first)
        #expect(layout.frame == controller.view.bounds)
        #expect(layout.scrollView.frame == layout.bounds)
        #expect(!layout.scrollView.delaysContentTouches)
        controller.close()
        #expect(navigation.viewControllers.count == 1)
    }

    private func content(_ controller: PerpsOperationVC) throws -> UIHostingController<PerpsOperationStatusView> {
        try #require(controller.children.compactMap { $0 as? UIHostingController<PerpsOperationStatusView> }.first)
    }

    private func data(_ controller: PerpsOperationVC) throws -> PerpsOperationStatusDisplayData {
        try content(controller).rootView.presentation.data
    }
}
