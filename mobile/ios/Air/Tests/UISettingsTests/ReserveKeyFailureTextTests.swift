import Foundation
import WalletContext
import WalletResources
import XCTest
@testable import UISettings

final class ReserveKeyFailureTextTests: XCTestCase {
    override func setUp() {
        super.setUp()
        _ = WalletResourcesBundle.bundle.load()
    }

    func testLookupFailureAlertsTheConnectionAdvice() {
        let error: any Error = ReserveKeyLookupError(underlying: URLError(.notConnectedToInternet))

        XCTAssertEqual(
            error.localizedDescription,
            lang("Please make sure your internet connection is working and try again.")
        )
    }

    func testChangedWalletAlertsTheGenericFailure() {
        let error: any Error = ReserveKeyWalletChangedError()

        XCTAssertEqual(error.localizedDescription, lang("Something went wrong"))
    }
}
