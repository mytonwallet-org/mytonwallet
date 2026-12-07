import ContextMenuKit
import UIKit
import WalletContext

/// The app's tabs as a screen outside the app's shell, such as the appearance settings, shows and arranges them
@MainActor
public protocol AppTabsArranging {
    /// The titles of the tabs the top bar shows, in order
    static var shownTabTitles: [String] { get }
    /// Whether the tabs differ from the app's own, in order or in the ones shown
    static var areTabsCustomized: Bool { get }
    /// The page of the app's tabs: a held row reorders them. With `canHideTabs` the page lists the hidden tabs too, and
    /// the eye on a row shows or hides its tab. A tap on a shown tab's row calls `onSelect`; without it the tap only
    /// closes the menu.
    static func makeTabsMenuPage(canHideTabs: Bool, onSelect: ((AppTabId) -> Void)?) -> ContextMenuPage
    /// Shows the app's own tabs in their own order
    static func resetTabs()
}

@MainActor
public enum AppTabsArrangement {
    /// Posted whenever the app's tabs or their order change
    public static let didChangeNotification = Notification.Name("AppTabsArrangementDidChange")
    /// The app's shell sets it up as the app starts
    public static var arranger: any AppTabsArranging.Type = UnconfiguredAppTabsArranger.self
}

private enum UnconfiguredAppTabsArranger: AppTabsArranging {
    static var shownTabTitles: [String] { [] }

    static var areTabsCustomized: Bool { false }

    static func makeTabsMenuPage(canHideTabs: Bool, onSelect: ((AppTabId) -> Void)?) -> ContextMenuPage {
        assertionFailure("AppTabsArrangement.arranger has not been configured")
        return ContextMenuPage(items: [])
    }

    static func resetTabs() {
        assertionFailure("AppTabsArrangement.arranger has not been configured")
    }
}
