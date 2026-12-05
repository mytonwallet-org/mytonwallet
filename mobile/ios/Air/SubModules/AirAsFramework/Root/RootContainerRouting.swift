import UIKit
import SwiftNavigation
import UIAgent
import UIHome
import UIAssets
import UIComponents
import UISettings
import WalletCore
import WalletContext
import UICreateWallet

@MainActor
protocol RootContainerRouting {
    func isHomeRootSelected() -> Bool
    func pushOnHome(_ viewController: UIViewController) -> Bool
    func showAddWallet(network: ApiNetwork, sourceView: UIView?)
    func showAgent(query: String?, entryPoint: ApiAgentV2EntryPoint?)
    func showAgentNewsChat(_ controller: UIViewController)
    func showAgentNewsFeed(digestId: String)
    /// With `screenshot`, asks whether to report a problem, the chat with support taking the screenshot into its field
    func showAgentSupportRequest(screenshot: UIImage?)
    func showAssets(accountSource: AccountSource, selectedTab: DisplayAssetTab, collectionsFilter: NftCollectionFilter, initialPosition: AssetListInitialPosition?)
    func showExplore()
    func showHome(popToRoot: Bool)
    func showRootAfterAccountSwitch()
    func showImportWalletVersion()
    func showSettings(path: [UIViewController])
    func showTemporaryViewAccount(accountId: String)
}

extension RootContainerRouting {
    @MainActor
    func showTab(_ id: AppTabId, popToRoot: Bool = false) {
        if let topTabsVC = findActiveViewController(of: TopTabsRootViewController.self),
           topTabsVC.selectTab(id, popToRoot: popToRoot) {
            return
        }
        guard AppTabManager.shared.contains(id) else {
            if let presenter = topViewController() {
                presentTabModally(id, from: presenter, makePath: { _ in [] })
            }
            return
        }
        if let splitVC = findActiveViewController(of: SplitRootViewController.self) {
            splitVC.select(tab: id, popToRoot: popToRoot)
        }
    }
}

@MainActor
func presentTabModally(
    _ id: AppTabId,
    from presenter: UIViewController,
    makePath: (UIViewController) -> [UIViewController]
) {
    if id == .futures && !PerpsStore.shared.isSupported { return }
    if AppTabAddons.addon(for: id) != nil && !AppTabManager.shared.isAddonTabEnabled(id) { return }
    guard let navigation = AppTabManager.shared.makeNavigationController(for: id, layout: .tab) else { return }
    (navigation as? AppTabLazyNavigationController)?.ensureRootViewControllerInstalled()
    let root = navigation.viewControllers.first!
    navigation.setViewControllers([root] + makePath(root), animated: false)
    navigation.modalPresentationStyle = .fullScreen
    let host = presenter.navigationController ?? presenter
    if id == .futures {
        presentFuturesModal(navigation, from: host)
    } else {
        host.present(navigation, animated: true)
    }
}


@MainActor
func presentFuturesModal(_ navigation: UINavigationController, from presenter: UIViewController, completion: (() -> Void)? = nil) {
    presenter.present(navigation, animated: true) {
        // UIKit can dismiss the whole flow once the presentation transition completes
        navigation.observe { [weak navigation, weak presenter] in
            guard !PerpsStore.shared.isSupported, let navigation,
                  let host = navigation.presentingViewController ?? presenter,
                  host.presentedViewController === navigation else { return }
            host.dismiss(animated: false)
        }
        if PerpsStore.shared.isSupported { completion?() }
    }
}

@MainActor
struct TopTabsRootContainerRouter: RootContainerRouting {
    private var topTabsVC: TopTabsRootViewController? {
        findActiveViewController()
    }

    func isHomeRootSelected() -> Bool {
        topTabsVC?.isHomeRootSelected == true
    }

    func pushOnHome(_ viewController: UIViewController) -> Bool {
        guard let topTabsVC,
              topTabsVC.currentTabId == .wallet,
              let navigationController = topTabsVC.homeVC.navigationController else {
            return false
        }
        navigationController.pushViewController(viewController, animated: true)
        return true
    }

    func showAddWallet(network: ApiNetwork, sourceView: UIView?) {
        presentAddWalletModally(network: network, sourceView: sourceView)
    }

    func showAgent(query: String?, entryPoint: ApiAgentV2EntryPoint?) {
        topTabsVC?.showAgent(query: query, entryPoint: entryPoint)
    }

    func showAgentNewsChat(_ controller: UIViewController) {
        topTabsVC?.showAgentNewsChat(controller)
    }

    func showAgentNewsFeed(digestId: String) {
        topTabsVC?.showAgentNewsFeed(digestId: digestId)
    }

    func showAgentSupportRequest(screenshot: UIImage?) {
        topTabsVC?.showAgentSupportRequest(screenshot: screenshot)
    }

    func showAssets(accountSource: AccountSource, selectedTab: DisplayAssetTab, collectionsFilter: NftCollectionFilter, initialPosition: AssetListInitialPosition?) {
        let navigationController = (topWViewController()?.navigationController as? WNavigationController)
            ?? (topTabsVC?.navigationController as? WNavigationController)
        navigationController?.showAssets(
            accountSource: accountSource,
            selectedTab: selectedTab,
            collectionsFilter: collectionsFilter,
            initialPosition: initialPosition
        )
    }

    func showExplore() {
        showTab(.explore)
    }

    func showHome(popToRoot: Bool) {
        topTabsVC?.switchToHome(popToRoot: popToRoot)
    }

    func showRootAfterAccountSwitch() {
        topTabsVC?.switchToHome(popToRoot: true, shouldPreserveSelectedTab: true)
    }

    func showImportWalletVersion() {
        showSettings(path: [WalletVersionsVC()])
    }

    func showSettings(path: [UIViewController]) {
        topTabsVC?.switchToSettings(path: path)
    }

    func showTemporaryViewAccount(accountId: String) {
        let viewController = HomeVC(
            accountSource: .accountId(accountId),
            rootNavigationStyle: .topTabsNavigationBar
        )
        if topTabsVC?.pushFromSearch(viewController) == true { return }
        if let rootVC = topTabsVC?.view.window?.rootViewController, rootVC.presentedViewController != nil {
            rootVC.dismiss(animated: true)
        }
        showTab(.wallet)
        topTabsVC?.homeVC.navigationController?.pushViewController(
            viewController,
            animated: true
        )
    }
}

@MainActor
struct SplitRootContainerRouter: RootContainerRouting {
    var isAvailable: Bool {
        splitVC != nil
    }

    private var splitVC: SplitRootViewController? {
        findActiveViewController()
    }

    func isHomeRootSelected() -> Bool {
        splitVC?.isHomeRootSelected() == true
    }

    func pushOnHome(_ viewController: UIViewController) -> Bool {
        splitVC?.pushOnHome(viewController) == true
    }

    func showAddWallet(network: ApiNetwork, sourceView: UIView?) {
        presentAddWalletModally(network: network, sourceView: sourceView)
    }

    func showAgent(query: String?, entryPoint: ApiAgentV2EntryPoint?) {
        splitVC?.showAgent(query: query, entryPoint: entryPoint)
    }

    func showAgentNewsChat(_ controller: UIViewController) {
        splitVC?.showAgentNewsChat(controller)
    }

    func showAgentNewsFeed(digestId: String) {
        splitVC?.showAgentNewsFeed(digestId: digestId)
    }

    func showAgentSupportRequest(screenshot: UIImage?) {
        splitVC?.showAgentSupportRequest(screenshot: screenshot)
    }

    func showAssets(accountSource: AccountSource, selectedTab: DisplayAssetTab, collectionsFilter: NftCollectionFilter, initialPosition: AssetListInitialPosition?) {
        splitVC?.showAssets(
            accountSource: accountSource,
            selectedTab: selectedTab,
            collectionsFilter: collectionsFilter,
            initialPosition: initialPosition
        )
    }

    func showExplore() {
        showTab(.explore)
    }

    func showHome(popToRoot: Bool) {
        if AppTabManager.shared.contains(.wallet) {
            splitVC?.showHome(popToRoot: popToRoot)
        } else {
            showTab(.wallet, popToRoot: popToRoot)
        }
    }

    func showRootAfterAccountSwitch() {
        splitVC?.showHome(popToRoot: true, shouldPreserveSelectedTab: true)
    }

    func showImportWalletVersion() {
        showSettings(path: [WalletVersionsVC()])
    }

    func showSettings(path: [UIViewController]) {
        if let destination = path.last, splitVC?.pushFromSearch(destination) == true { return }
        if AppTabManager.shared.contains(.settings) {
            splitVC?.showSettings(path: path)
        } else {
            guard let nc = AppTabManager.shared.makeNavigationController(for: .settings, layout: .split) else { return }
            if !path.isEmpty, let root = nc.viewControllers.first {
                nc.setViewControllers([root] + path, animated: false)
            }
            nc.modalPresentationStyle = .fullScreen
            topViewController()?.present(nc, animated: true)
        }
    }

    func showTemporaryViewAccount(accountId: String) {
        splitVC?.showTemporaryViewAccount(accountId: accountId)
    }
}

@MainActor
private func findActiveViewController<T: UIViewController>(of type: T.Type = T.self) -> T? {
    for window in UIApplication.shared.sceneWindows {
        if let vc = window.rootViewController?.descendantViewController(of: type) {
            return vc
        }
    }
    return nil
}

@MainActor
private func presentAddWalletModally(network: ApiNetwork, sourceView: UIView?) {
    guard let presenter = topViewController() else { return }
    let vc = AccountTypePickerVC(network: network)
    let navigationController = WNavigationController(rootViewController: vc)
    if presenter.isPresentedInRegularWidthWindow {
        navigationController.modalPresentationStyle = .popover
        if let popover = navigationController.popoverPresentationController {
            if let sourceView, sourceView.window != nil {
                popover.sourceView = sourceView
                popover.sourceRect = sourceView.bounds
            } else {
                popover.sourceView = presenter.view
                popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 0, height: 0)
                popover.permittedArrowDirections = []
            }
        }
    }
    presenter.present(navigationController, animated: true)
}

@MainActor
func shouldPushNftCollectionFullscreen(accountSource: AccountSource, selectedTab: DisplayAssetTab, collectionsFilter: NftCollectionFilter) -> Bool {
    guard collectionsFilter != .none else { return false }
    guard case .nftCollectionFilter = selectedTab else { return true }
    return !AssetsTabVC.canShow(accountSource: accountSource, tab: selectedTab)
}

extension WNavigationController {
    @MainActor
    func showAssets(
        accountSource: AccountSource,
        selectedTab: DisplayAssetTab,
        collectionsFilter: NftCollectionFilter,
        initialPosition: AssetListInitialPosition?
    ) {
        if showExistingAssetsTab(
            accountSource: accountSource,
            selectedTab: selectedTab,
            initialPosition: initialPosition,
            animated: true
        ) {
            return
        }

        let shouldPushCollection = shouldPushNftCollectionFullscreen(
            accountSource: accountSource,
            selectedTab: selectedTab,
            collectionsFilter: collectionsFilter
        )
        if shouldPushCollection, (visibleViewController is AssetsTabVC || visibleViewController is NftDetailsVC) {
            pushViewController(
                NftsFullScreenVC(
                    accountSource: accountSource,
                    filter: collectionsFilter,
                    initialNftID: initialPosition?.nftID
                ),
                animated: true
            )
            return
        }

        let assetsVC = AssetsTabVC(
            accountSource: accountSource,
            defaultTab: selectedTab,
            initialPosition: initialPosition
        )
        if shouldPushCollection {
            let collectionVC = NftsFullScreenVC(
                accountSource: accountSource,
                filter: collectionsFilter,
                initialNftID: initialPosition?.nftID
            )
            setViewControllers(viewControllers + [assetsVC, collectionVC], animated: true)
        } else {
            pushViewController(assetsVC, animated: true)
        }
    }

    @MainActor
    @discardableResult
    func showExistingAssetsTab(
        accountSource: AccountSource,
        selectedTab: DisplayAssetTab,
        initialPosition: AssetListInitialPosition? = nil,
        animated: Bool
    ) -> Bool {
        guard let assetsVC = viewControllers.compactMap({ $0 as? AssetsTabVC }).last,
              assetsVC.show(
                accountSource: accountSource,
                tab: selectedTab,
                initialPosition: initialPosition,
                animated: animated
              ) else {
            return false
        }
        if topViewController !== assetsVC {
            popToViewController(assetsVC, animated: animated)
        }
        return true
    }
}
