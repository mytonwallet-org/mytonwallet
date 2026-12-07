import UIKit
import XCTest
@testable import WalletContext

@MainActor
final class SheetBackgroundTests: XCTestCase {
    func testPageSheetUsesOpaqueBackground() throws {
        let controller = UIViewController()
        controller.modalPresentationStyle = .pageSheet
        let sheet = try XCTUnwrap(controller.sheetPresentationController)

        controller.configureSheetWithOpaqueBackground(color: .systemBlue)

        XCTAssertEqual(controller.view.backgroundColor, .systemBlue)
        if #available(iOS 26.2, *) {
            XCTAssertTrue(sheet.backgroundEffect is UIColorEffect)
        }
    }
}
