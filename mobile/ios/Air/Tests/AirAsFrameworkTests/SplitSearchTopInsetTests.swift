import Dependencies
import UIKit
import XCTest
import UIComponents
@testable import AirAsFramework

@MainActor
final class SplitSearchTopInsetTests: XCTestCase {
    // Screens left over from earlier suites still read the current account's stores while this test runs, and those
    // stores have no test values
    override func invokeTest() {
        withDependencies { $0.context = .live } operation: { super.invokeTest() }
    }

    @available(iOS 17.0, *)
    func testResultsStayBelowSidebarToggleWhileSidebarIsHidden() async throws {
        for behavior: UISplitViewController.SplitBehavior in [.tile, .overlay] {
            let search = RootSearchViewController(configuration: UniversalSearchFieldConfiguration(placeholder: "Search"))
            let detail = UINavigationController(rootViewController: UIViewController())
            let split = UISplitViewController(style: .doubleColumn)
            split.traitOverrides.horizontalSizeClass = .regular
            split.preferredSplitBehavior = behavior
            split.preferredDisplayMode = behavior == .tile ? .oneBesideSecondary : .oneOverSecondary
            split.minimumPrimaryColumnWidth = 300
            split.maximumPrimaryColumnWidth = 360
            split.setViewController(UINavigationController(rootViewController: UIViewController()), for: .primary)
            split.setViewController(detail, for: .secondary)
            let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 1210, height: 834))
            window.rootViewController = split
            window.makeKeyAndVisible()
            defer { window.isHidden = true }
            try await settle(window)
            detail.pushViewController(search, animated: false)
            try await settle(window)

            if behavior == .tile {
                XCTAssertEqual(split.displayMode, .oneBesideSecondary)
                XCTAssertLessThan(getResultsTop(search), getBarBottom(detail, in: search))
            } else {
                XCTAssertEqual(split.displayMode, .oneOverSecondary)
                XCTAssertEqual(getResultsTop(search), getBarBottom(detail, in: search), accuracy: 0.5)
            }

            split.hide(.primary)
            try await settle(window)
            XCTAssertEqual(split.displayMode, .secondaryOnly)
            XCTAssertEqual(getResultsTop(search), getBarBottom(detail, in: search), accuracy: 0.5)

            if behavior == .tile {
                split.show(.primary)
                try await settle(window)
                XCTAssertLessThan(getResultsTop(search), getBarBottom(detail, in: search))
            }
        }
    }

    private func getResultsTop(_ search: UIViewController) -> CGFloat {
        search.view.safeAreaLayoutGuide.layoutFrame.minY
    }

    private func getBarBottom(_ navigationController: UINavigationController, in search: UIViewController) -> CGFloat {
        let bar = navigationController.navigationBar
        return search.view.convert(bar.bounds, from: bar).maxY
    }

    private func settle(_ window: UIWindow) async throws {
        try await Task.sleep(for: .milliseconds(500))
        window.layoutIfNeeded()
    }
}
