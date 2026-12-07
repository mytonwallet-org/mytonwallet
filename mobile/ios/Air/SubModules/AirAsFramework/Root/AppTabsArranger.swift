import ContextMenuKit
import UIComponents
import UIKit
import WalletContext
import WalletCore

/// The top bar's tabs as their menu arranges them, on home and in the appearance settings: a held row reorders the
/// tabs, and in the settings the eye on a row shows or hides its tab. The wallet and the market always show.
enum AppTabsArranger: AppTabsArranging {
    private typealias Page = TopTabsRootViewController.Page

    static var shownTabTitles: [String] {
        AppTabManager.shared.toolbarTabIds.compactMap(Page.init(tabId:)).map(\.navigationTitle)
    }

    static var areTabsCustomized: Bool {
        AppTabManager.shared.isCustomized
    }

    static func makeTabsMenuPage(canHideTabs: Bool, onSelect: ((AppTabId) -> Void)?) -> ContextMenuPage {
        let manager = AppTabManager.shared
        let shownPages = manager.toolbarTabIds.compactMap(Page.init(tabId:))
        let arrangeablePages = canHideTabs ? Page.allCases.filter { page in
            manager.isRegistered(page.tabId) && manager.isAvailable(page.tabId)
        } : shownPages
        // Hidden tabs wait after the shown ones, and come back where they stand in the menu
        var menuOrder = shownPages + arrangeablePages.filter { !shownPages.contains($0) }
        var shownIds = Set(shownPages.map(\.tabId))
        let arrangeableIds = Set(arrangeablePages.map(\.tabId))
        let apply = {
            manager.setShownTabs(menuOrder.map(\.tabId).filter(shownIds.contains), among: arrangeableIds)
        }
        // Reduced motion and turned-off animations keep the static icons
        let areIconsAnimated = AppStorageHelper.animations && !UIAccessibility.isReduceMotionEnabled
        let items = menuOrder.map { page in
            ContextMenuItem.action(ContextMenuAction(
                id: "tab_menu_\(page.tabId.rawValue)",
                title: page.navigationTitle,
                subtitle: page.menuDescription,
                icon: .image(page.menuIcon, renderingMode: .template),
                trailingToggle: !canHideTabs || !page.tabId.isHideable ? nil : ContextMenuRowToggle(
                    isOn: shownIds.contains(page.tabId),
                    onIcon: .system("eye"),
                    offIcon: .system("eye.slash"),
                    onAccessibilityLabel: lang("Hide"),
                    offAccessibilityLabel: lang("Show"),
                    onChange: { isShown in
                        if isShown { shownIds.insert(page.tabId) } else { shownIds.remove(page.tabId) }
                        apply()
                        return true
                    }
                ),
                handler: {
                    guard shownIds.contains(page.tabId) else { return }
                    onSelect?(page.tabId)
                },
                animatedIcon: {
                    guard areIconsAnimated, let animationName = page.menuAnimationName else { return nil }
                    return ContextMenuStickerIconView(animationName: animationName)
                }
            ))
        }
        return ContextMenuPage(items: items, onReorder: { sourceIndex, destinationIndex in
            menuOrder.insert(menuOrder.remove(at: sourceIndex), at: destinationIndex)
            apply()
        })
    }

    static func resetTabs() {
        AppTabManager.shared.resetToDefault()
    }
}
