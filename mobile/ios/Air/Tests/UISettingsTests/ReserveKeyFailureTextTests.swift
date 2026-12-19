import Foundation
import ProtectedAction
import WalletContext
import WalletCore
import WalletResources
import XCTest
@testable import UISettings

final class ReserveKeyFailureTextTests: XCTestCase {
    override func setUp() {
        super.setUp()
        _ = WalletResourcesBundle.bundle.load()
    }

    @MainActor
    func testPreparationIsProtectedEvenWhenTheFirstLookupFails() async {
        let account = MAccount(id: "first", title: "Test", type: .mnemonic, byChain: [.ton: .init(address: "wallet")])
        var isPreparing = false
        let action = ProtectedAction.publishReserveKeys(
            account: account,
            fee: ExplainedTransferFee(isGasless: false, canTransferFullBalance: false),
            prepare: { _, _ in
                XCTAssertTrue(isPreparing, "The screen must be held before the first lookup")
                throw URLError(.notConnectedToInternet)
            },
            onAuthorized: {},
            onStage: { stage in
                guard case .preparing = stage else { return XCTFail("No draft is ready") }
                isPreparing = true
            }
        )
        XCTAssertFalse(isPreparing)
        guard case .resolved(.notCommitted) = await action.software.submit("test") else {
            return XCTFail("A failed lookup must stop before submission")
        }
        XCTAssertTrue(isPreparing)
    }

    func testLookupFailureAlertsTheConnectionAdvice() {
        let error: any Error = ReserveKeyLookupError(underlying: URLError(.notConnectedToInternet))

        XCTAssertEqual(
            error.localizedDescription,
            lang("Please make sure your internet connection is working and try again.")
        )
    }

    func testLookupErrorsGiveSpecificAdviceAtEitherStage() {
        for (code, reason) in [
            ("ReserveKeyLookupFailed", lang("Please make sure your internet connection is working and try again.")),
            ("ReserveKeyMismatch", lang("$qp_mismatch")),
            ("ReserveKeyUnsupportedVersion", lang("$qp_unsupported_version")),
        ] {
            let error = SdkError.javaScriptException(
                SdkJavaScriptException(methodName: "prepareReserveKeyRegistration", exceptionMessage: code)
            )
            for failure in [reserveKeyFailure(error), reserveKeyFailure(ReserveKeyLookupError(underlying: error))] {
                XCTAssertEqual(failure.reason, reason)
                XCTAssertEqual(failure.canRetry, code != "ReserveKeyUnsupportedVersion")
            }
            XCTAssertEqual(ReserveKeyLookupError(underlying: error).localizedDescription, reason)
        }
    }

    func testChangedWalletAlertsTheGenericFailure() {
        let error: any Error = ReserveKeyWalletChangedError()

        XCTAssertEqual(error.localizedDescription, lang("Something went wrong"))
    }
}
