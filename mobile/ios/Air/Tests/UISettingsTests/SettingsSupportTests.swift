import Dependencies
import UIKit
import UIComponents
import WalletContext
@testable import WalletCore
import WalletResources
import XCTest
@testable import UISettings

@MainActor
final class SettingsSupportTests: XCTestCase {
    override func invokeTest() {
        withDependencies { $0.context = .live } operation: { super.invokeTest() }
    }

    func testSupportNamesTheBotOnlyWithoutSupportInTheAgentsConfig() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let previousConfig = ConfigStore.shared.config
        defer { ConfigStore.shared.config = previousConfig }

        for (json, isBotShown) in [
            (#"{"isAgentSupportEnabled": true}"#, false),
            (#"{"isAgentSupportEnabled": false}"#, true),
            (#"{}"#, true),
        ] {
            ConfigStore.shared.config = try JSONDecoder().decode(ApiUpdate.UpdateConfig.self, from: Data(json.utf8))
            let settings = SettingsVC()
            let navigation = WNavigationController(rootViewController: settings)
            let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
            window.rootViewController = navigation
            window.makeKeyAndVisible()
            defer {
                window.isHidden = true
                WalletCoreData.remove(observer: settings)
            }
            for _ in 0..<200 where settings.viewIfLoaded?.window == nil || navigation.transitionCoordinator != nil {
                try await Task.sleep(for: .milliseconds(20))
            }
            window.layoutIfNeeded()
            let collection = try XCTUnwrap(settings.view.subviews.compactMap { $0 as? UICollectionView }.first)
            // Support is in the Help section, near the end of the list
            collection.contentOffset.y = max(
                -collection.adjustedContentInset.top,
                collection.contentSize.height - collection.bounds.height + collection.adjustedContentInset.bottom
            )
            collection.layoutIfNeeded()

            XCTAssertTrue(findLabel(withText: lang("Get Support"), in: collection), json)
            XCTAssertEqual(findLabel(withText: "@\(SUPPORT_USERNAME)", in: collection), isBotShown, json)
        }
    }

    private func findLabel(withText text: String, in view: UIView) -> Bool {
        if let label = view as? UILabel, label.text == text, label.window != nil {
            return true
        }
        return view.subviews.contains { findLabel(withText: text, in: $0) }
    }
}
