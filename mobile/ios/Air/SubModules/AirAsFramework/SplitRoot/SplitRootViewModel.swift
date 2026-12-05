import Perception
import WalletContext

@Perceptible
@MainActor
final class SplitRootViewModel {

    var selectedTab: AppTabId = .wallet
    var onCurrentTabTap: (AppTabId) -> Void = { _ in }
    /// Shows the tab a tap chose at once, rather than once the observation of `selectedTab` runs on a later turn of the
    /// run loop, so the tab's screen and the toolbar change in the frame the sidebar marks the tab
    var onTabSelect: (AppTabId) -> Void = { _ in }

    func onTabTap(_ tab: AppTabId) {
        if tab != selectedTab {
            selectedTab = tab
            onTabSelect(tab)
        } else {
            onCurrentTabTap(tab)
        }
    }
}
