@testable import AirAsFramework
import Dependencies
import UIComponents
@testable import WalletCore
import XCTest

@MainActor
final class OperationsRouterTests: XCTestCase {
    override func invokeTest() {
        withDependencies {
            $0.context = .live
        } operation: {
            super.invokeTest()
        }
    }

    func testRetryKeepsAnOrderWhoseFormCannotComeUp() async throws {
        let accountId = "operations-router-test-" + UUID().uuidString
        // A sample clears from the store at once, without the SDK
        let id = "sample-" + UUID().uuidString
        try send(accountId: accountId, [[
            "id": id, "kind": "perpsOrder", "accountId": accountId, "state": "needsAttention", "createdAt": 1, "updatedAt": 1,
            "steps": [["id": "deposit", "state": "done"], ["id": "trade", "state": "failed"]],
            "order": ["kind": "open", "assetId": "hyperliquid:hl:DELISTED", "side": "long", "leverage": 10, "amount": "20"],
            "error": ["code": "order_failed", "message": "order_failed"],
        ]])
        OperationsRouter.shared.retry(operationId: id)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertNotNil(OperationsStore.shared.operation(id: id))

        OperationsRouter.shared.continue(operationId: id)
        XCTAssertNil(OperationsStore.shared.operation(id: id))
    }

    /// A position in profit pays out more than the collateral taken out of it
    func testRetriedReductionTakesOutTheCollateralItAskedFor() throws {
        let reduce = try decodeOrder(["kind": "reduce", "assetId": "hyperliquid:hl:ETH", "amount": "73.8", "withdrawalRequestedAmount": "50"])
        XCTAssertEqual(PerpsOrderPrefill(changing: "120.5", by: reduce).amount, "70.5")
        let increase = try decodeOrder(["kind": "increase", "assetId": "hyperliquid:hl:ETH", "amount": "20"])
        XCTAssertEqual(PerpsOrderPrefill(changing: "120.5", by: increase).amount, "140.5")
    }

    private func decodeOrder(_ order: [String: Any]) throws -> ApiOperation.PerpsOrder {
        try JSONDecoder().decode(ApiOperation.PerpsOrder.self, from: JSONSerialization.data(withJSONObject: order))
    }

    private func send(accountId: String, _ operations: [[String: Any]]) throws {
        let data = try JSONSerialization.data(withJSONObject: ["accountId": accountId, "operations": operations])
        OperationsStore.shared.walletCore(event: .updateOperations(try JSONDecoder().decode(ApiUpdate.UpdateOperations.self, from: data)))
    }
}
