import UIComponents
import UIKit
import UISettings
import XCTest
@testable import AirAsFramework

@MainActor
final class AirShakeTests: XCTestCase {
    /// A sheet that leaves the recovery phrase showing around it doesn't let a shake's screenshot take the phrase
    func testRecoveryPhraseUnderASheetKeepsAShakeFromReporting() {
        let sheet = UIViewController()
        sheet.modalPresentationStyle = .pageSheet
        let recoveryPhrase = PresentingNavigationController(
            rootViewController: RecoveryPhraseVC(wordList: Array(repeating: "abandon", count: 24))
        )
        let root = PresentingViewController()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.rootViewController = root
        XCTAssertFalse(AirShake.showsSecret(in: window))

        // A test without an application host has no window scene for UIKit to present in
        root.shown = recoveryPhrase
        recoveryPhrase.shown = sheet

        XCTAssertTrue(AirShake.showsSecret(in: window))
    }

    /// On iPad the root reports the sheet a tab's navigation controller presents as what shows, not the recovery
    /// phrase still showing under it
    func testRecoveryPhraseUnderASheetInTheSplitLayoutKeepsAShakeFromReporting() {
        let recoveryPhrase = UINavigationController(
            rootViewController: RecoveryPhraseVC(wordList: Array(repeating: "abandon", count: 24))
        )
        let root = ProvidingSplitViewController()
        root.viewControllers = [UINavigationController(rootViewController: UIViewController()), recoveryPhrase]
        root.visible = recoveryPhrase.topViewController
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 1024, height: 768))
        window.rootViewController = root
        XCTAssertTrue(AirShake.showsSecret(in: window))

        let sheet = UIViewController()
        sheet.modalPresentationStyle = .pageSheet
        root.shown = sheet
        root.visible = sheet

        XCTAssertTrue(AirShake.showsSecret(in: window))
    }
}

private final class ProvidingSplitViewController: UISplitViewController, VisibleContentProviding {
    var shown: UIViewController?
    var visible: UIViewController?
    override var presentedViewController: UIViewController? { shown }
    var visibleContentProviderViewController: UIViewController { visible ?? self }
}

private final class PresentingViewController: UIViewController {
    var shown: UIViewController?
    override var presentedViewController: UIViewController? { shown }
}

private final class PresentingNavigationController: UINavigationController {
    var shown: UIViewController?
    override var presentedViewController: UIViewController? { shown }
}
