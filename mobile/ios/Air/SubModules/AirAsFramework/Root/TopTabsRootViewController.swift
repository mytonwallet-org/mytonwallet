import ContextMenuKit
import SwiftUI
import SwiftNavigation
import UIKit
import UIAgent
import UIBrowser
import UIAssets
import UIComponents
import UIHome
import UISettings
import UIToken
import WalletContext
import WalletCore

private let topTabsNavigationBarHeight: CGFloat = 44
private let topTabsSegmentedControlHeight: CGFloat = 40
private let topTabsNavigationBarSpacing: CGFloat = 10

@MainActor
final class TopTabsRootViewController: WViewController, VisibleContentProviding {
    enum Page: Hashable, CaseIterable {
        case wallet
        case market
        case news
        case futures
        case addon(AppTabId)
        case agent
        case explore

        static var allCases: [Page] {
            [.wallet, .market, .news, .futures] + AppTabAddons.hooks.all.map { .addon($0.id) } + [.agent, .explore]
        }

        init?(tabId: AppTabId) {
            switch tabId {
            case .wallet: self = .wallet
            case .market: self = .market
            case .news: self = .news
            case .futures: self = .futures
            case .agent: self = .agent
            case .explore: self = .explore
            case let id where AppTabAddons.addon(for: id) != nil: self = .addon(id)
            default: return nil
            }
        }

        @MainActor var navigationTitle: String {
            switch self {
            case .wallet: lang("Wallet")
            case .market: lang("Market")
            case .news: lang("News")
            case .futures: lang("Futures")
            case .addon(let id): AppTabManager.shared.title(for: id) ?? ""
            case .agent: lang("Agent")
            case .explore: lang("Explore")
            }
        }

        var tabId: AppTabId {
            switch self {
            case .wallet: .wallet
            case .market: .market
            case .news: .news
            case .futures: .futures
            case .addon(let id): id
            case .agent: .agent
            case .explore: .explore
            }
        }

        @MainActor var menuDescription: String {
            switch self {
            case .wallet: lang("View your assets and activity")
            case .market: lang("$perps_explore_market")
            case .news: lang("$news_explore")
            case .futures: lang("$perps_explore_futures")
            case .addon(let id): AppTabAddons.addon(for: id)?.menuDescription() ?? ""
            case .agent: lang("PerpsExploreAgentDescription")
            case .explore: lang("$perps_explore_apps")
            }
        }

        @MainActor var menuIcon: UIImage {
            switch self {
            case .wallet: .airBundle("TabMenuWallet")
            case .market: .airBundle("TabMenuMarket")
            case .news: .airBundle("TabMenuNews")
            case .futures: .airBundle("TabMenuFutures")
            case .addon(let id): AppTabAddons.addon(for: id)?.menuIcon() ?? UIImage()
            case .agent: .airBundle("TabMenuAgent")
            case .explore: .airBundle("TabMenuApps")
            }
        }

        var menuAnimationName: String? {
            switch self {
            case .addon: nil
            case .wallet: "tab_menu_wallet"
            case .market: "tab_menu_market"
            case .news: "tab_menu_news"
            case .futures: "tab_menu_futures"
            case .agent: "tab_menu_agent"
            case .explore: "tab_menu_explore"
            }
        }

        /// The Agent's list and News are white, where the other pages show the grouped background
        var hasPlainBackground: Bool {
            self == .agent || self == .news
        }
    }

    private(set) var homeVC: HomeVC {
        didSet {
            oldValue.onWalletAssetsEditingStateChange = nil
            oldValue.onUpdateStatusChange = nil
            oldValue.onCardActionHold = nil
            oldValue.canHoldCardAction = nil
            if isViewLoaded {
                observeHomeWalletAssetsEditingState()
                observeHomeUpdateStatus()
                connectHomeCardActions()
            }
        }
    }

    private let walletPage: TopTabsPageViewController
    private let addonPages: [AppTabId: TopTabsPageViewController]
    private let futuresPage: TopTabsPageViewController
    private let marketPage: TopTabsPageViewController
    private let newsPage: TopTabsPageViewController
    private let agentPage: TopTabsPageViewController
    private let explorePage: TopTabsPageViewController

    private var pager: WPagerViewController!
    /// The band under the tabs, faded while they are hidden, see `setNewsChromeProgress`
    private var navigationBarBackground: UIView?
    /// The pages in the user's tab order; the pager, the segmented control and the side tab bar follow it
    private var pageOrder = TopTabsRootViewController.pageOrder(for: AppTabManager.shared.orderedTabIds)
    private var segmentedControl: WSegmentedControl!
    private let tabControlContainer = UIView()
    private var headerContentView: UIView?
    private var horizontalHeaderConstraints: [NSLayoutConstraint] = []
    private var sideHeaderConstraints: [NSLayoutConstraint] = []
    private var sideHeaderCenterConstraint: NSLayoutConstraint?
    private var sideHeaderTopConstraint: NSLayoutConstraint?
    private var sideTabTopConstraint: NSLayoutConstraint?
    private var sideTabHeightConstraint: NSLayoutConstraint?
    private enum SideTabEdge { case left, right }
    private var sideTabEdge: SideTabEdge?
    private var sideTabBar: UIView?

    override var hideNavigationBar: Bool {
        sideTabEdge != nil && (selectedPage != .wallet || homeVC.walletAssetsEditingNavigator?.state.editingState == nil)
    }
    private var navigationBarTitleWidthConstraint: NSLayoutConstraint?
    private var tabControlTrailingConstraint: NSLayoutConstraint?
    private var toolbarSettingsObservation: NSObjectProtocol?
    private var accountVisibilityAnimationID: UUID?
    private var tabControlLeadingConstraint: NSLayoutConstraint?
    private var accountLeadingConstraint: NSLayoutConstraint?
    private var accountTrailingConstraint: NSLayoutConstraint?
    private var accountButtonPlacement: (isHidden: Bool, isAtStart: Bool, isOnToolbar: Bool, isReservedAtStart: Bool?)?
    private var isAccountDragged = false
    /// The end of the bar the dragged account button would drop at, which the tabs leave free; nil while it would go
    /// to the toolbar
    private var isAccountDropAtStart: Bool?
    /// Lifts the account button for a drag to the toolbar or the bar's other side. It is on the button's container:
    /// the button's menu cancels the recognizers on the button itself as it opens.
    private lazy var accountHoldRecognizer: UILongPressGestureRecognizer = {
        let recognizer = UILongPressGestureRecognizer(target: self, action: #selector(handleAccountHold(_:)))
        recognizer.minimumPressDuration = 0.4
        recognizer.delegate = self
        return recognizer
    }()
    private var headerPlatterTransition: AgentHeaderPlatterTransition?
    /// A chat composed in the list is taking the screen's place, carrying the header with it
    private var isPresentingComposedChat = false
    /// The tabs' content as they last showed, for a pop that brings them back while they are not on screen
    private var tabsTransitionSnapshot: UIView?
    private lazy var composeHeaderSwap = AgentComposeHeaderSwap { [weak self] in
        self?.view.window?.endEditing(true)
    }
    private let accountSwitcherButton = WalletAccountButton()
    let searchController: RootSearchToolbarController
    var presentHiddenTab = presentTabModally
    private var accountSwitcherMenuInteraction: ContextMenuInteraction?
    private var isSearchVisible: Bool { searchController.isSearchVisible }

    private var accountObservation: ObserveToken?
    private struct TintedBackground {
        weak var view: UIView?
        let original: UIColor?
    }
    private var tintedPageBackgrounds: [ObjectIdentifier: [TintedBackground]] = [:]
    private var appliedPageTintShares: [Page: CGFloat?] = [:]
    private var sharedNavigationPaths: [Page: [UIViewController]] = [:]
    /// The screen opens on the first page in the user's tab order
    private var activePage: Page = TopTabsRootViewController.pageOrder(for: AppTabManager.shared.orderedTabIds)[0] {
        didSet {
            title = activePage.navigationTitle
        }
    }
    private var standardSettingsRootViewController: SettingsVC?
    private var pendingStandardSettingsStack: [UIViewController]?
    private var detachedStandardSettingsStackForMigration: [UIViewController]?
    private var didPrepareStandardNavigationMigration = false

    private var sharedMainNavigationController: WNavigationController? {
        return navigationController as? WNavigationController
    }

    var visibleContentProviderViewController: UIViewController {
        if let visibleViewController = sharedMainNavigationController?.visibleViewController,
           visibleViewController !== self {
            return visibleViewController
        }
        return page(for: selectedPage).contentViewController
    }

    var searchScope: RootSearchScope {
        AppTabAddons.addon(for: currentTabId)?.search == nil ? .everything : .tab(currentTabId)
    }

    var currentTabId: AppTabId {
        if isShowingStandardSettings {
            return .settings
        }
        return switch selectedPage {
        case .explore: .explore
        case .market: .market
        case .news: .news
        case .futures: .futures
        case .addon(let id): id
        case .agent: .agent
        case .wallet: .wallet
        }
    }

    var isHomeRootSelected: Bool {
        guard currentTabId == .wallet else { return false }
        return sharedMainNavigationController?.viewControllers.count == 1
            && sharedMainNavigationController?.viewControllers.first === self
    }

    private var selectedPage: Page {
        guard let pager else { return activePage }
        return page(at: pager.selectedIndex) ?? .wallet
    }

    private func pagerIndex(of page: Page) -> Int? {
        pageOrder.firstIndex(of: page)
    }

    /// The pages of the tabs the user shows, in their order
    private static func pageOrder(for ids: [AppTabId]) -> [Page] {
        ids.compactMap(Page.init(tabId:)).filter {
            $0 != .futures || AppTabManager.shared.isFuturesEnabled
        }
    }

    private func page(at index: Int) -> Page? {
        pageOrder.indices.contains(index) ? pageOrder[index] : nil
    }

    init(searchController: RootSearchToolbarController = RootSearchToolbarController()) {
        self.searchController = searchController
        let homeVC = HomeVC(rootNavigationStyle: .topTabsNavigationBar)
        self.homeVC = homeVC
        self.walletPage = TopTabsPageViewController { homeVC }
        self.marketPage = TopTabsPageViewController {
            MarketVC(showsLargeTitle: false, usesTopTabsChrome: true)
        }
        self.newsPage = TopTabsPageViewController { AgentNewsTabVC(userDefaults: .standard) }
        self.futuresPage = TopTabsPageViewController { PerpsTabVC() }
        self.addonPages = Dictionary(uniqueKeysWithValues: AppTabAddons.hooks.all.map { addon in
            (addon.id, TopTabsPageViewController { addon.makePage() })
        })
        self.agentPage = TopTabsPageViewController {
            AgentThreadListVC(userDefaults: .standard)
        }
        self.explorePage = TopTabsPageViewController {
            ExploreTabVC(showsSearchBar: false, showsLargeTitle: false, usesTopTabsChrome: true)
        }

        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = activePage.navigationTitle
        view.backgroundColor = .air.groupedBackground

        let pages = allPages
        AgentHeaderPlatterTransition.installBetweenChats()
        searchController.attach(to: self)
        pages.forEach { page in
            page.onLoadContent = { [weak self] in self?.applyChromeInsets(to: $0) }
        }
        agentPage.onLoadContent = { [weak self] controller in
            self?.applyChromeInsets(to: controller)
            self?.installAgentBottomBar(from: controller)
        }
        newsPage.onLoadContent = { [weak self] controller in
            self?.applyChromeInsets(to: controller)
            self?.installNewsTab(from: controller)
        }
        pages.compactMap(\.loadedContentViewController).forEach(applyChromeInsets)
        agentPage.loadedContentViewController.map(installAgentBottomBar)
        newsPage.loadedContentViewController.map(installNewsTab)
        configurePager()
        configureToolbarPaging()
        observeHomeWalletAssetsEditingState()
        observeAccountSwitcher()
        observeHomeUpdateStatus()
        toolbarSettingsObservation = NotificationCenter.default.addObserver(
            forName: ToolbarSettings.didChangeNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.updateAccountButtonPlacement(animated: true) }
        }
        if #available(iOS 27.1, *) {
            registerForTraitChanges(UITraitCollection.systemTraitsAffectingVerticalBarEdge + [UITraitLayoutDirection.self]) { (controller: TopTabsRootViewController, _: UITraitCollection) in
                controller.updateTabBarPlacement()
            }
        }
        updateTabBarPlacement()
        updateAccountButtonPlacement(animated: false)
    }

    deinit {
        if let toolbarSettingsObservation { NotificationCenter.default.removeObserver(toolbarSettingsObservation) }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        updateTabBarPlacement()
        animateTabsChatHandoff(isCollapsing: false)
        if let coordinator = transitionCoordinator, coordinator.isAnimated {
            // The header lives in the navigation bar's title view, which stays put while this screen springs past the
            // leading edge after a fast swipe back: the capsules move along with the screen so they don't show beside it.
            // Their glass takes the move from the title view around its container, not from the container itself.
            NavigationOvershootFollower.follow(coordinator) { [weak self] offset, _ in
                self?.tabControlContainer.transform = offset == 0 ? .identity : CGAffineTransform(translationX: offset, y: 0)
            }
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if #available(iOS 26.0, *) { (sideTabBar as? WVerticalTabBar)?.cancelInteraction() }
        animateTabsChatHandoff(isCollapsing: true)
    }

    /// Pushing a chat from the Agent list turns the tabs' capsule into the chat's title pill, out of which its threads
    /// button grows, and the avatar's into its more button; popping turns them back
    private func animateTabsChatHandoff(isCollapsing: Bool) {
        if isPresentingComposedChat {
            // The composed chat's own transition carries the header; the new chat's header steps aside under it
            composeHeaderSwap.setActive(false, animated: false)
            updatePagingEnabled()
            return
        }
        headerPlatterTransition?.cancel()
        headerPlatterTransition = nil
        if isCollapsing, composeHeaderSwap.isActive {
            // A sent question's chat has the new chat's header in the same place; the bar's crossfade carries it
            let accepted = transitionCoordinator?.animate(alongsideTransition: nil) { [weak self] context in
                guard !context.isCancelled else { return }
                self?.composeHeaderSwap.setActive(false, animated: false)
            } ?? false
            if !accepted { composeHeaderSwap.setActive(false, animated: false) }
            return
        }
        guard sideTabEdge == nil, selectedPage == .agent || selectedPage == .news, segmentedControl != nil,
              let window = view.window ?? navigationController?.view.window,
              let coordinator = transitionCoordinator, coordinator.isAnimated,
              let chat = coordinator.viewController(forKey: isCollapsing ? .to : .from) as? any AgentChatNavigationHandoff else {
            return
        }
        let listBar: @MainActor () -> AgentHeaderPlatterTransition.Bar = { [weak self] in
            self?.makeListHeaderBar() ?? AgentHeaderPlatterTransition.Bar()
        }
        let chatBar: @MainActor () -> AgentHeaderPlatterTransition.Bar = { [weak chat] in
            AgentHeaderPlatterTransition.Bar.chat(chat)
        }
        // The chat's title pill swells a third as wide as it turns back into the tabs, as tall as ever
        let transition = AgentHeaderPlatterTransition(
            outgoing: isCollapsing ? listBar : chatBar,
            incoming: isCollapsing ? chatBar : listBar,
            pillSwellStrength: isCollapsing ? CGSize(width: 1, height: 1) : CGSize(width: 1 / 3, height: 1)
        )
        headerPlatterTransition = transition
        transition.run(in: window, alongside: coordinator)
    }

    /// A question sent while the list composes one, from its field or its suggestions, continues on the same screen: the
    /// chat takes the list's place without sliding in, its content fading in over the list's, and the new chat's header
    /// turns into the chat's where it is. Returns false when the chat should be pushed as usual.
    private func presentComposedChat(_ chat: UIViewController) -> Bool {
        guard composeHeaderSwap.isActive, let navigationController = sharedMainNavigationController,
              navigationController.topViewController === self, navigationController.transitionCoordinator == nil,
              let window = view.window, chat is any AgentChatNavigationHandoff else { return false }
        // The field gives up the keyboard first, and the chat comes on the next turn of the run loop, once nothing on
        // this screen is editing: a field still editing when the chat covers it would take the keyboard back as the
        // chat closes
        isPresentingComposedChat = true
        searchController.agentBar.beginComposedChatHandoff()
        window.endEditing(true)
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let isShown = showComposedChat(chat)
            isPresentingComposedChat = false
            if !isShown {
                composeHeaderSwap.setActive(false, animated: false)
                updatePagingEnabled()
                navigationController.pushViewController(chat, animated: true)
            }
        }
        return true
    }

    private func showComposedChat(_ chat: UIViewController) -> Bool {
        guard composeHeaderSwap.isActive, let navigationController = sharedMainNavigationController,
              navigationController.topViewController === self, navigationController.transitionCoordinator == nil,
              let window = view.window, let handoff = chat as? any AgentChatNavigationHandoff else { return false }
        headerPlatterTransition?.cancel()
        let transition = AgentHeaderPlatterTransition(
            outgoing: { [weak self] in self?.composeHeaderSwap.makeBar() ?? AgentHeaderPlatterTransition.Bar() },
            incoming: { [weak handoff] in AgentHeaderPlatterTransition.Bar.chat(handoff) }
        )
        headerPlatterTransition = transition
        transition.run(in: window) {
            let push = { navigationController.pushViewController(chat, animated: false) }
            if UIAccessibility.isReduceMotionEnabled {
                push()
            } else {
                UIView.transition(
                    with: navigationController.view,
                    duration: 0.25,
                    options: [.transitionCrossDissolve, .allowUserInteraction],
                    animations: push
                )
            }
            navigationController.view.layoutIfNeeded()
        }
        return true
    }

    /// The list header's capsules for the header transitions: the tabs and the wallet avatar
    private func makeListHeaderBar() -> AgentHeaderPlatterTransition.Bar {
        let hasAvatar = accountButtonPlacement?.isHidden != true
        // The tabs and the avatar share one glass container, which the transition hides as a whole: hidden one by
        // one, each would linger a moment as the container merges it away
        return AgentHeaderPlatterTransition.Bar(
            pill: AgentHeaderPlatterTransition.Capsule(
                view: segmentedControl,
                makeItem: { [weak self] in self?.makeTabsTransitionItem() },
                shouldSwapOnHandOff: true,
                shouldKeepContentScale: true,
                hidingView: tabControlContainer
            ),
            trailing: hasAvatar ? AgentHeaderPlatterTransition.Capsule(
                view: accountSwitcherButton,
                makeItem: { [weak self] in self?.accountSwitcherButton.makeContentCopy() },
                hidingView: tabControlContainer
            ) : nil,
            // With the avatar in the bottom toolbar, the chat's more button grows out of the tabs
            isTrailingGrowingFromPill: !hasAvatar
        )
    }

    /// The tabs' content for the header transition: taken fresh while they show, kept for the way back
    private func makeTabsTransitionItem() -> UIView? {
        if let snapshot = segmentedControl.makeContentSnapshot() {
            tabsTransitionSnapshot = snapshot
            return snapshot
        }
        guard let snapshot = tabsTransitionSnapshot else { return nil }
        snapshot.removeFromSuperview()
        snapshot.transform = .identity
        snapshot.alpha = 1
        return snapshot
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        installSettingsMorph()
        settingsMorphSource = nil
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        updateTabBarPlacement()
        let availableWidth = max(0, view.bounds.width - 32)
        if navigationBarTitleWidthConstraint?.constant != availableWidth {
            navigationBarTitleWidthConstraint?.constant = availableWidth
        }
    }

    func discardSearch() { searchController.discardSearch() }

    func finishPaging() { pager?.finishPaging() }

    func applyTabConfiguration(_ orderedIds: [AppTabId]) {
        let order = Self.pageOrder(for: orderedIds)
        guard order != pageOrder else { return }
        pager?.finishPaging()
        // The page under Settings, whose tab was hidden there, changes without the screens over it
        var isPageUnderSettingsReplaced = false
        if !order.contains(activePage) {
            if let navigation = sharedMainNavigationController,
               let settingsIndex = standardSettingsIndex(in: navigation.viewControllers) {
                // The tab was hidden in Settings, which stays on screen, with its menu, over the wallet's page. The
                // hidden page's screens leave the stack under it.
                navigation.setViewControllers([self] + navigation.viewControllers[settingsIndex...], animated: false)
                sharedNavigationPaths[activePage] = nil
                activePage = .wallet
                // The pager leaves the hidden page while it still has it, as its new pages no longer will
                pager?.select(index: pagerIndex(of: .wallet) ?? 0, animated: false)
                isPageUnderSettingsReplaced = true
            } else {
                if let navigation = sharedMainNavigationController, navigation.presentedViewController != nil {
                    navigation.dismiss(animated: false)
                }
                _ = selectTab(.wallet, animated: false)
            }
        }
        for page in pageOrder where !order.contains(page) {
            if case .addon = page { sharedNavigationPaths[page] = nil }
        }
        if pageOrder.contains(.futures), !order.contains(.futures) {
            sharedNavigationPaths[.futures] = nil
            sharedNavigationPaths = sharedNavigationPaths.mapValues { path in
                Array(path.prefix { !($0 is PerpsMarketVC || $0 is PerpsPositionVC) })
            }
        }
        pageOrder = order
        guard isViewLoaded, let pager, let segmentedControl else { return }
        if isPageUnderSettingsReplaced {
            segmentedControl.model.selection = .init(item1: activePage.tabId.rawValue)
        }
        let items = makeTabItems()
        segmentedControl.model.setItems(order.compactMap { page in
            items.first { $0.id == page.tabId.rawValue }
        })
        pager.setPages(makePagerPages())
        segmentedControl.setPagingProgress(CGFloat(pager.selectedIndex))
        updateBottomBar(committedIndex: pager.committedIndex)
        updateSideTabBarOrder()
    }

    /// Saves the order the tab menu or the side tab bar was given. A page shown without being in the user's order
    /// keeps its place after the others
    private func reorderTabs(_ ids: [AppTabId]) {
        AppTabManager.shared.reorderTabs(ids.filter { AppTabManager.shared.contains($0) })
        updateSideTabBarOrder()
    }

    /// The side tab bar takes its items once, so it is built again when the pages' order differs from its own. A bar
    /// that moved a tab itself already shows the order
    private func updateSideTabBarOrder() {
        guard let sideTabBar else { return }
        if #available(iOS 26.0, *),
           (sideTabBar as? WVerticalTabBar)?.itemIds == pageOrder.map(\.tabId.rawValue) {
            return
        }
        sideTabBar.removeFromSuperview()
        self.sideTabBar = nil
        sideTabEdge = nil
        updateTabBarPlacement()
    }

    func takeNavigationStack(for id: AppTabId, keepingRoot: Bool) -> [UIViewController]? {
        prepareStandardNavigationMigrationIfNeeded()
        if id == .settings {
            return detachedStandardSettingsStackForMigration
        }
        guard let page = page(for: id), let pageValue = pageValue(for: id) else { return nil }
        let path = sharedNavigationPaths[pageValue] ?? []
        // An unused page has nothing to migrate; do not run its factory while leaving this layout.
        guard page.loadedContentViewController != nil || !path.isEmpty else { return nil }
        let stack = [page.contentViewController] + path
        stack.forEach(removeChrome)
        return stack
    }

    func setNavigationStack(_ stack: [UIViewController], for id: AppTabId) {
        if id == .settings {
            setPendingStandardSettingsStack(stack)
            return
        }
        guard !stack.isEmpty,
              let page = page(for: id),
              let pageValue = pageValue(for: id) else {
            return
        }
        let rootViewController = stack[0]
        page.setContentViewController(rootViewController)
        if id == .wallet, let homeVC = rootViewController as? HomeVC {
            self.homeVC = homeVC
        }
        sharedNavigationPaths[pageValue] = Array(stack.dropFirst())
        stack.forEach(applyChromeInsets)
        if pageValue == activePage {
            installSharedNavigationPath(for: pageValue)
        }
        updateRootChromeVisibilityForSelectedPage()
    }

    func setNavigationPath(_ path: [UIViewController], for id: AppTabId) {
        if id == .settings {
            setPendingStandardSettingsStack([SettingsVC()] + path)
            return
        }
        guard let pageValue = pageValue(for: id) else { return }
        sharedNavigationPaths[pageValue] = path
        path.forEach(applyChromeInsets)
        if pageValue == activePage {
            installSharedNavigationPath(for: pageValue)
        }
        updateRootChromeVisibilityForSelectedPage()
    }

    @discardableResult
    func selectTab(_ id: AppTabId, popToRoot: Bool = false, animated: Bool = true) -> Bool {
        loadViewIfNeeded()

        if id == .settings {
            return showStandardSettings(
                path: nil,
                popToRoot: popToRoot,
                animated: animated
            )
        }

        let page: Page
        switch id {
        case .wallet: page = .wallet
        case .market: page = .market
        case .news: page = .news
        case .futures: page = .futures
        case .agent: page = .agent
        case .explore: page = .explore
        case let id where addonPages[id] != nil: page = .addon(id)
        default: return false
        }
        guard let index = pagerIndex(of: page) else { return false }
        if page != activePage {
            discardSearch()
            captureSharedNavigationPath(for: activePage)
            sharedMainNavigationController?.setViewControllers([self], animated: false)
        }
        // The pager can call its completion delegate synchronously.
        activePage = page
        if popToRoot {
            sharedNavigationPaths[page] = []
        }
        if animated, index != pager.selectedIndex {
            segmentedControl.beginSelectionScroll(toItemId: id.rawValue)
        }
        pager.select(index: index, animated: animated)
        if #available(iOS 26.0, *) { (sideTabBar as? WVerticalTabBar)?.select(index, animated: animated) }
        installSharedNavigationPath(for: page)
        return true
    }

    /// Pushes the news's discussion over the News tab
    func showAgentNewsChat(_ controller: UIViewController) {
        guard AppTabManager.shared.contains(.news) else {
            presentHiddenTab(.news, topViewController() ?? self, { _ in [controller] })
            return
        }
        discardSearch()
        selectTab(.news, popToRoot: true, animated: false)
        sharedMainNavigationController?.pushViewController(
            controller, animated: sharedMainNavigationController?.viewIfLoaded?.window != nil
        )
    }

    /// Opens the News tab at the digest
    func showAgentNewsFeed(digestId: String) {
        guard AppTabManager.shared.contains(.news) else {
            presentHiddenTab(.news, topViewController() ?? self) { root in
                (root as? AgentNewsTabVC)?.openNewsDigest(id: digestId)
                return []
            }
            return
        }
        discardSearch()
        selectTab(.news, popToRoot: true, animated: false)
        (newsPage.contentViewController as? AgentNewsTabVC)?.openNewsDigest(id: digestId)
    }

    /// Asks over what shows, as the settings, whether to call an operator, and on Call takes the user to the Agent's
    /// list, which calls one. With `screenshot` it asks whether to report a problem, and over a screen presented above
    /// the root the list comes over that screen, which stays.
    func showAgentSupportRequest(screenshot: UIImage? = nil) {
        let isOverPresentedScreen = screenshot != nil && presentedViewController != nil
        AgentThreadListVC.confirmSupportRequest(over: topViewController() ?? self, screenshot: screenshot) {
            [weak self] attachedScreenshot in
            self?.openAgentSupportRequest(isOverPresentedScreen: isOverPresentedScreen, screenshot: attachedScreenshot)
        }
    }

    private func openAgentSupportRequest(isOverPresentedScreen: Bool, screenshot: UIImage?) {
        guard AppTabManager.shared.contains(.agent), !isOverPresentedScreen else {
            presentHiddenTab(.agent, topViewController() ?? self) { root in
                (root as? AgentThreadListVC)?.requestSupport(screenshot: screenshot)
                return []
            }
            return
        }
        discardSearch()
        selectTab(.agent, popToRoot: true, animated: false)
        (agentPage.contentViewController as? AgentThreadListVC)?.requestSupport(screenshot: screenshot)
    }

    func showAgent(query: String?, entryPoint: ApiAgentV2EntryPoint?) {
        let makeChat = { AgentEntryPoint.makeNewChatViewController(query: query, entryPoint: entryPoint) }
        guard AppTabManager.shared.contains(.agent) else {
            presentHiddenTab(.agent, topViewController() ?? self, { _ in [makeChat()] })
            return
        }
        discardSearch()
        selectTab(.agent, popToRoot: true, animated: false)
        sharedMainNavigationController?.pushViewController(makeChat(), animated: true)
    }

    func switchToHome(popToRoot: Bool, shouldPreserveSelectedTab: Bool = false) {
        var tab: AppTabId = .wallet
        if shouldPreserveSelectedTab {
            tab = currentTabId == .settings
                ? Self.pageOrder(for: AppTabManager.shared.orderedTabIds)[0].tabId
                : currentTabId
            discardSearch()
        }
        selectTab(tab, popToRoot: popToRoot, animated: !shouldPreserveSelectedTab)
        if shouldPreserveSelectedTab, popToRoot, tab != .wallet {
            setNavigationPath([], for: .wallet)
        }
        if let rootViewController = view.window?.rootViewController,
           rootViewController.presentedViewController != nil {
            rootViewController.dismiss(animated: true)
        }
    }

    func switchToSettings(path: [UIViewController]) {
        if let destination = path.last, pushFromSearch(destination) { return }
        _ = showStandardSettings(
            path: path,
            popToRoot: false,
            animated: true
        )
    }

    @discardableResult
    func pushFromSearch(_ viewController: UIViewController) -> Bool {
        searchController.pushFromSearch(viewController)
    }

    @discardableResult
    func pushOnSettingsRoot(_ viewController: UIViewController, animated: Bool = true) -> Bool {
        guard showStandardSettings(path: nil, popToRoot: false, animated: false),
              let sharedMainNavigationController else {
            return false
        }
        applyChromeInsets(to: viewController)
        sharedMainNavigationController.pushViewController(
            viewController,
            animated: animated && sharedMainNavigationController.viewIfLoaded?.window != nil
        )
        return true
    }

    func scrollToTop() {
        page(for: selectedPage).scrollToTop(animated: true)
    }

    private func makePagerPages() -> [WPagerViewController.Page] {
        pageOrder.map { page in
            .init(id: page.tabId.rawValue, makeViewController: { [unowned self] in self.page(for: page) })
        }
    }

    private func makeTabItems() -> [SegmentedControlItem] {
        [
            SegmentedControlItem(
                id: AppTabId.wallet.rawValue,
                title: lang("Wallet"),
                isDeletable: false,
                accessibilityIdentifier: "tab_wallet",
                viewController: walletPage
            ),
            SegmentedControlItem(
                id: AppTabId.market.rawValue,
                title: lang("Market"),
                isDeletable: false,
                accessibilityIdentifier: "tab_market",
                viewController: marketPage
            ),
            SegmentedControlItem(
                id: AppTabId.news.rawValue,
                title: lang("News"),
                isDeletable: false,
                accessibilityIdentifier: "tab_news",
                viewController: newsPage
            ),
            SegmentedControlItem(
                id: AppTabId.futures.rawValue,
                title: lang("Futures"),
                isDeletable: false,
                accessibilityIdentifier: "tab_futures",
                viewController: futuresPage
            ),
        ] + addonPages.keys.sorted { $0.rawValue < $1.rawValue }.map { id in
            SegmentedControlItem(
                id: id.rawValue,
                title: AppTabManager.shared.title(for: id) ?? "",
                isDeletable: false,
                accessibilityIdentifier: "tab_\(id.rawValue)",
                viewController: addonPages[id]!
            )
        } + [
            SegmentedControlItem(
                id: AppTabId.agent.rawValue,
                title: lang("Agent"),
                isDeletable: false,
                accessibilityIdentifier: "tab_agent",
                viewController: agentPage
            ),
            SegmentedControlItem(
                id: AppTabId.explore.rawValue,
                title: lang("Explore"),
                isDeletable: false,
                accessibilityIdentifier: "tab_explore",
                viewController: explorePage
            ),
        ]
    }

    private func configurePager() {
        let itemsInDefaultOrder = makeTabItems()
        let items = pageOrder.compactMap { page in
            itemsInDefaultOrder.first { $0.id == page.tabId.rawValue }
        }

        let model = SegmentedControlModel(
            items: items,
            selection: .init(item1: activePage.tabId.rawValue),
            primaryColor: .tintColor,
            capsuleColor: .air.thumbBackground,
            style: .compactRootHeader
        )
        let segmentedControl = WSegmentedControl(model: model, isGlassInteractive: true)
        if #available(iOS 26, *) {
            segmentedControl.tintAdjustmentMode = .normal
        }
        self.segmentedControl = segmentedControl
        segmentedControl.translatesAutoresizingMaskIntoConstraints = false
        segmentedControl.longPressContextMenuAccessibilityLabel = lang("Tabs")
        segmentedControl.longPressContextMenuProvider = SegmentedControlContextMenuProvider { [weak self] in
            ContextMenuConfiguration(
                rootPage: AppTabsArranger.makeTabsMenuPage(canHideTabs: false) { [weak self] tabId in
                    guard let self, let page = Page(tabId: tabId),
                          self.segmentedControl.model.items.contains(where: { $0.id == tabId.rawValue })
                    else { return }
                    let isSelected = pager.selectedIndex == pagerIndex(of: page)
                    selectTab(tabId)
                    if isSelected { self.segmentedControl.centerSelectedItem(animated: true) }
                },
                backdrop: .none,
                popoverUsesSourceViewBounds: true,
                popoverDisablesInteractiveDismissal: true,
                style: ContextMenuStyle(minWidth: 340, maxWidth: 340, subtitleNumberOfLines: 2)
            )
        }
        model.onSelect = { [weak self] item in
            self?.selectTab(AppTabId(item.id))
        }

        let initialIndex = pagerIndex(of: activePage) ?? 0
        let pager = WPagerViewController(pages: makePagerPages(), selectedIndex: initialIndex, preloadsPages: true)
        self.pager = pager
        segmentedControl.setPagingProgress(CGFloat(initialIndex))
        pager.onProgressChanged = { [weak self] progress in
            guard let self else { return }
            self.segmentedControl.setPagingProgress(progress.logicalOffset)
            self.updateNewsPagingVisibility(progress)
            self.updatePlainPaging(
                source: self.page(at: progress.source),
                destination: self.page(at: progress.destination),
                fraction: progress.fraction
            )
        }
        pager.onSelectionChanged = { [weak self] index in
            self?.pagerDidSelect(index)
        }
        pager.onCommittedIndexChanged = { [weak self] index in
            self?.updateBottomBar(committedIndex: index)
        }
        addChild(pager)
        view.addStretchedToBounds(subview: pager.view)
        pager.didMove(toParent: self)
        configureNavigationBarHeader(segmentedControl: segmentedControl)
    }

    private func configureNavigationBarHeader(segmentedControl: WSegmentedControl) {
        configureNavigationItemWithTransparentBackground()
        navigationBarBackground = addCustomNavigationBarBackground(color: .clear)

        accountSwitcherButton.configure(account: AccountStore.account)
        accountSwitcherButton.addTarget(self, action: #selector(openSettings), for: .touchUpInside)
        let accountSwitcherMenuInteraction = ContextMenuInteraction(
            triggers: [.longPress],
            configurationProvider: { sourceView in
                SwitchAccountMenu.makeConfiguration(sourceView: sourceView)
            }
        )
        accountSwitcherMenuInteraction.attach(to: accountSwitcherButton)
        self.accountSwitcherMenuInteraction = accountSwitcherMenuInteraction
        tabControlContainer.addGestureRecognizer(accountHoldRecognizer)
        searchController.topAccountFrameProvider = { [weak self] isAtStart in
            self?.getTopAccountFrame(isAtStart: isAtStart)
        }
        searchController.topBarFrameProvider = { [weak self] in
            self?.getTopTabsFrame()
        }
        searchController.onTopAccountHeldChange = { [weak self] isHeld in
            self?.accountSwitcherButton.alpha = isHeld ? 0 : 1
        }
        searchController.onTopAccountDragChange = { [weak self] isActive, isAtStart in
            guard let self else { return }
            let side = isActive ? isAtStart : nil
            guard isAccountDragged != isActive || isAccountDropAtStart != side else { return }
            isAccountDragged = isActive
            isAccountDropAtStart = side
            updateAccountButtonPlacement(animated: true)
        }
        searchController.onWillLiftAccounts = { [weak self] in
            self?.accountSwitcherMenuInteraction?.cancelActivationGesture()
            self?.accountSwitcherMenuInteraction?.dismiss()
        }
        searchController.cardRowProvider = { [weak self] in
            guard let self, selectedPage == .wallet else { return nil }
            return homeVC.cardActionsRow
        }
        connectHomeCardActions()
        tabControlContainer.backgroundColor = .clear
        tabControlContainer.translatesAutoresizingMaskIntoConstraints = false
        let contentView: UIView
        if #available(iOS 26, iOSApplicationExtension 26, *), IOS_26_MODE_ENABLED {
            let effect = UIGlassContainerEffect()
            effect.spacing = topTabsNavigationBarSpacing
            let glassContainerView = UIVisualEffectView(effect: effect)
            glassContainerView.translatesAutoresizingMaskIntoConstraints = false
            tabControlContainer.addSubview(glassContainerView)
            NSLayoutConstraint.activate([
                glassContainerView.leadingAnchor.constraint(equalTo: tabControlContainer.leadingAnchor),
                glassContainerView.trailingAnchor.constraint(equalTo: tabControlContainer.trailingAnchor),
                glassContainerView.topAnchor.constraint(equalTo: tabControlContainer.topAnchor),
                glassContainerView.bottomAnchor.constraint(equalTo: tabControlContainer.bottomAnchor),
            ])
            contentView = glassContainerView.contentView
        } else {
            contentView = tabControlContainer
        }
        headerContentView = contentView
        contentView.addSubview(accountSwitcherButton)
        contentView.addSubview(segmentedControl)
        composeHeaderSwap.install(in: contentView, tabs: segmentedControl, avatar: accountSwitcherButton) { [weak self] in
            self?.makeListHeaderBar() ?? AgentHeaderPlatterTransition.Bar()
        }
        navigationItem.titleView = tabControlContainer

        let titleWidthConstraint = tabControlContainer.widthAnchor.constraint(
            equalToConstant: max(0, view.bounds.width - 32)
        )
        navigationBarTitleWidthConstraint = titleWidthConstraint

        // The tabs leave room for the account button on the side it is on
        let tabControlLeadingConstraint = segmentedControl.leadingAnchor.constraint(equalTo: contentView.leadingAnchor)
        let tabControlTrailingConstraint = segmentedControl.trailingAnchor.constraint(
            equalTo: contentView.trailingAnchor, constant: -topTabsNavigationBarHeight - topTabsNavigationBarSpacing
        )
        self.tabControlLeadingConstraint = tabControlLeadingConstraint
        self.tabControlTrailingConstraint = tabControlTrailingConstraint
        let accountLeadingConstraint = accountSwitcherButton.leadingAnchor.constraint(equalTo: contentView.leadingAnchor)
        let accountTrailingConstraint = accountSwitcherButton.trailingAnchor.constraint(equalTo: contentView.trailingAnchor)
        self.accountLeadingConstraint = accountLeadingConstraint
        self.accountTrailingConstraint = accountTrailingConstraint
        horizontalHeaderConstraints = [
            titleWidthConstraint,
            tabControlContainer.heightAnchor.constraint(equalToConstant: topTabsNavigationBarHeight),

            accountTrailingConstraint,
            accountSwitcherButton.topAnchor.constraint(equalTo: contentView.topAnchor),
            accountSwitcherButton.widthAnchor.constraint(equalToConstant: topTabsNavigationBarHeight),
            accountSwitcherButton.heightAnchor.constraint(equalToConstant: topTabsNavigationBarHeight),

            tabControlLeadingConstraint,
            tabControlTrailingConstraint,
            segmentedControl.centerYAnchor.constraint(equalTo: contentView.centerYAnchor),
            segmentedControl.heightAnchor.constraint(equalToConstant: topTabsSegmentedControlHeight),
        ]
        NSLayoutConstraint.activate(horizontalHeaderConstraints)
    }

    private func updateTabBarPlacement() {
        guard segmentedControl != nil else { return }
        let edge: SideTabEdge?
        // The navigation container owns bar placement while the root enters or leaves a Back transition
        switch searchToolbarVerticalEdge {
        case .left: edge = .left
        case .right: edge = .right
        default: edge = nil
        }
        guard sideTabEdge != edge else {
            updateSideHeaderGeometry()
            return
        }
        if #available(iOS 26.0, *) { (sideTabBar as? WVerticalTabBar)?.cancelInteraction() }
        composeHeaderSwap.setActive(false, animated: false)
        sideTabEdge = edge
        NSLayoutConstraint.deactivate(sideHeaderConstraints)
        sideHeaderConstraints = []
        sideHeaderCenterConstraint = nil
        sideHeaderTopConstraint = nil
        sideTabTopConstraint = nil
        sideTabHeightConstraint = nil
        if let edge, #available(iOS 27.1, *) {
            if sideTabBar == nil {
                let ids = pageOrder.map(\.tabId)
                let items = ids.compactMap { id -> WVerticalTabBar.Item? in
                    guard let registration = AppTabManager.shared.registration(for: id) else { return nil }
                    return .init(id: id.rawValue, title: registration.titleProvider(), image: registration.compactIcon)
                }
                let bar = WVerticalTabBar(items: items)
                bar.tintColor = .tintColor
                bar.onSelect = { [weak self] index, repeated in
                    guard let self, let page = self.page(at: index) else { return }
                    self.selectTab(page.tabId, popToRoot: repeated)
                    if repeated { self.scrollToTop() }
                }
                bar.onReorder = { [weak self, weak bar] _, _ in
                    guard let self, let bar else { return }
                    self.reorderTabs(bar.itemIds.map { AppTabId($0) })
                }
                bar.onExpandedFrameChange = { [weak self, weak bar] frame in
                    guard let self, let bar else { return }
                    self.searchController.setSideTabBarFrame(frame, in: bar)
                    if let frame, let bounds = bar.expansionBounds {
                        let button = self.accountSwitcherButton
                        let buttonFrame = CGRect(x: button.center.x - button.bounds.width / 2,
                                                 y: button.center.y - button.bounds.height / 2,
                                                 width: button.bounds.width, height: button.bounds.height)
                        let offset = getSideControlOffset(frame: buttonFrame, avoiding: self.view.convert(frame, from: bar),
                                                          within: self.view.convert(bounds, from: bar), isOnLeftEdge: bar.isOnLeftEdge)
                        button.transform = CGAffineTransform(translationX: offset.x, y: offset.y)
                    } else {
                        self.accountSwitcherButton.transform = .identity
                    }
                }
                bar.translatesAutoresizingMaskIntoConstraints = false
                sideTabBar = bar
                view.addSubview(bar)
            }
            (sideTabBar as? WVerticalTabBar)?.isOnLeftEdge = edge == .left
            (sideTabBar as? WVerticalTabBar)?.select(pagerIndex(of: selectedPage) ?? 0, animated: false)
            NSLayoutConstraint.deactivate(horizontalHeaderConstraints)
            accountSwitcherButton.removeFromSuperview()
            accountSwitcherButton.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(accountSwitcherButton)
            navigationItem.titleView = nil
            if let bar = sideTabBar {
                let center = accountSwitcherButton.centerXAnchor.constraint(equalTo: view.leftAnchor)
                let top = accountSwitcherButton.topAnchor.constraint(equalTo: view.topAnchor)
                sideHeaderCenterConstraint = center
                sideHeaderTopConstraint = top
                let tabsTop = bar.topAnchor.constraint(equalTo: accountSwitcherButton.bottomAnchor,
                    constant: ToolbarSettings.configuration().showsAccounts ? -48 : 12)
                sideTabTopConstraint = tabsTop
                let height = bar.heightAnchor.constraint(equalToConstant: bar.intrinsicContentSize.height)
                sideTabHeightConstraint = height
                sideHeaderConstraints = [
                    center,
                    top,
                    accountSwitcherButton.widthAnchor.constraint(equalToConstant: 48),
                    accountSwitcherButton.heightAnchor.constraint(equalToConstant: 48),
                    bar.centerXAnchor.constraint(equalTo: accountSwitcherButton.centerXAnchor),
                    tabsTop,
                    bar.widthAnchor.constraint(equalToConstant: bar.intrinsicContentSize.width),
                    height,
                ]
                NSLayoutConstraint.activate(sideHeaderConstraints)
                updateSideHeaderGeometry()
            }
        } else {
            sideTabBar?.isHidden = true
            accountSwitcherButton.removeFromSuperview()
            accountSwitcherButton.translatesAutoresizingMaskIntoConstraints = false
            headerContentView?.addSubview(accountSwitcherButton)
            NSLayoutConstraint.activate(horizontalHeaderConstraints)
        }
        segmentedControl.accessibilityElementsHidden = edge != nil
        allPages.compactMap(\.loadedContentViewController).forEach(applyChromeInsets)
        // Beside the content the tabs stay, so News brings back the ones it hid
        (newsPage.loadedContentViewController as? AgentNewsTabVC)?.expandChrome()
        newsPage.loadedContentViewController?.viewIfLoaded?.setNeedsLayout()
        agentPage.loadedContentViewController.map(installAgentBottomBar)
        updateBottomBar(committedIndex: pager?.committedIndex ?? pagerIndex(of: selectedPage) ?? 0)
        updateHomeWalletAssetsNavigationChrome()
        updateRootChromeVisibilityForSelectedPage()
    }

    private func updateSideHeaderGeometry() {
        guard #available(iOS 27.1, *), let edge = sideTabEdge, let bar = sideTabBar,
              let container = navigationController?.view, view.isDescendant(of: container) else { return }
        // The navigation container owns the bar region. Its content already has
        // the side-bar safe-area inset, which would move a content-local region inward.
        let region = container.layoutGuide(for: .bar(
            onEdge: edge == .left ? UIRectEdge.left : .right,
            extent: bar.intrinsicContentSize.width
        )).layoutFrame
        guard !region.isEmpty else { return }
        // Native vertical navigation groups have a 24 pt minimum outer margin.
        let origin = view.convert(CGPoint(x: region.midX, y: max(region.minY, container.bounds.minY + 24)), from: container)
        // Local constraints survive the root view being detached on a navigation push.
        sideHeaderCenterConstraint?.constant = origin.x - view.bounds.minX
        sideHeaderTopConstraint?.constant = origin.y - view.bounds.minY
        let top = origin.y + (ToolbarSettings.configuration().showsAccounts ? 0 : 60)
        let bottom = searchController.getSideToolbarFrame(in: view)?.minY
            ?? view.convert(CGPoint(x: region.midX, y: region.maxY), from: container).y
        sideTabHeightConstraint?.constant = min(bar.intrinsicContentSize.height, max(0, bottom - 12 - top))
        if let bar = bar as? WVerticalTabBar {
            let regionBottom = view.convert(CGPoint(x: region.midX, y: min(region.maxY, container.bounds.maxY - 24)), from: container).y
            let available = CGRect(x: view.bounds.minX, y: origin.y, width: view.bounds.width, height: max(0, regionBottom - origin.y))
            bar.expansionBounds = available.offsetBy(dx: -origin.x + bar.bounds.width / 2, dy: -top)
        }
    }

    func searchToolbarGeometryDidChange() {
        viewIfLoaded?.setNeedsLayout()
    }

    private func observeAccountSwitcher() {
        accountObservation = observe { [weak self] in
            guard let self else { return }
            let currentAccountId = AccountStore.currentAccountId
            accountSwitcherButton.configure(account: AccountStore.accountsById[currentAccountId])
        }
    }

    private func observeHomeUpdateStatus() {
        homeVC.onUpdateStatusChange = { [weak self] state, animated in
            self?.accountSwitcherButton.setUpdateStatus(state, animated: animated)
            self?.searchController.searchToolbar.accountsButton.setUpdateStatus(state, animated: animated)
        }
        accountSwitcherButton.setUpdateStatus(homeVC.updateStatus, animated: false)
        searchController.searchToolbar.accountsButton.setUpdateStatus(homeVC.updateStatus, animated: false)
    }

    /// A held action under the card lifts off it as the toolbar's buttons do
    private func connectHomeCardActions() {
        homeVC.onCardActionHold = { [weak self] state, point, item, makeStandIn, opensMenu in
            self?.searchController.toolbarEditor.handleCardRowHold(
                state: state,
                point: point,
                item: item,
                makeStandIn: makeStandIn,
                opensMenu: opensMenu
            )
        }
        homeVC.canHoldCardAction = { [weak self] in
            guard let searchController = self?.searchController else { return false }
            return !searchController.toolbarEditor.isDragging && searchController.canEditCardRow
        }
    }

    private func updateAccountButtonPlacement(animated: Bool) {
        let configuration = ToolbarSettings.configuration()
        let movedToToolbar = configuration.showsAccounts
        let isAtStart = configuration.isAccountsAtStart
        let isHidden = movedToToolbar
            || (sideTabEdge != nil && homeVC.walletAssetsEditingNavigator?.state.editingState != nil)
        let isReservedAtStart = isAccountDragged ? isAccountDropAtStart : movedToToolbar ? nil : isAtStart
        guard accountButtonPlacement?.isHidden != isHidden || accountButtonPlacement?.isAtStart != isAtStart
            || accountButtonPlacement?.isOnToolbar != movedToToolbar
            || accountButtonPlacement?.isReservedAtStart != isReservedAtStart else { return }
        let hasSideChanged = accountButtonPlacement.map { $0.isAtStart != isAtStart } ?? isAtStart
        accountButtonPlacement = (isHidden, isAtStart, movedToToolbar, isReservedAtStart)
        let animationID = UUID()
        accountVisibilityAnimationID = animationID
        tabControlContainer.layoutIfNeeded()
        if sideTabEdge != nil { view.layoutIfNeeded() }
        if hasSideChanged, let leading = accountLeadingConstraint, let trailing = accountTrailingConstraint {
            let (side, otherSide) = isAtStart ? (leading, trailing) : (trailing, leading)
            horizontalHeaderConstraints.removeAll { $0 === otherSide }
            otherSide.isActive = false
            horizontalHeaderConstraints.append(side)
            // The button changes sides at once, before the tabs start to move: it does so out of sight, or under the
            // dragged copy that lands on it
            if sideTabEdge == nil {
                UIView.performWithoutAnimation {
                    side.isActive = true
                    accountSwitcherButton.superview?.layoutIfNeeded()
                }
            }
        }
        sideTabTopConstraint?.constant = movedToToolbar ? -48 : 12
        let reserve = topTabsNavigationBarHeight + topTabsNavigationBarSpacing
        tabControlLeadingConstraint?.constant = isReservedAtStart == true ? reserve : 0
        tabControlTrailingConstraint?.constant = isReservedAtStart == false ? -reserve : 0
        accountSwitcherButton.isHidden = false
        accountSwitcherButton.isUserInteractionEnabled = !isHidden
        accountSwitcherButton.accessibilityElementsHidden = isHidden
        let updates = {
            self.accountSwitcherButton.setToolbarAppearance(showsBackground: !isHidden, showsContent: !isHidden)
            self.tabControlContainer.layoutIfNeeded()
            if self.sideTabEdge != nil { self.view.layoutIfNeeded() }
        }
        let completion: (Bool) -> Void = { [weak self] _ in
            guard let self, self.accountVisibilityAnimationID == animationID else { return }
            self.accountSwitcherButton.isHidden = isHidden
        }
        if animated, view.window != nil, UIView.areAnimationsEnabled, !UIAccessibility.isReduceMotionEnabled {
            UIView.animate(withDuration: 0.42, delay: 0, usingSpringWithDamping: 0.8, initialSpringVelocity: 0,
                           options: [.beginFromCurrentState, .allowUserInteraction], animations: updates, completion: completion)
        } else {
            UIView.performWithoutAnimation(updates)
            completion(true)
        }
    }

    /// The account button's place on a side of the horizontal top bar, in window coordinates
    private func getTopAccountFrame(isAtStart: Bool) -> CGRect? {
        guard sideTabEdge == nil, !isSearchVisible, let contentView = headerContentView, contentView.window != nil,
              navigationItem.titleView === tabControlContainer else { return nil }
        let size = topTabsNavigationBarHeight
        let isOnLeft = isAtStart != (contentView.effectiveUserInterfaceLayoutDirection == .rightToLeft)
        return contentView.convert(
            CGRect(x: isOnLeft ? 0 : contentView.bounds.width - size, y: 0, width: size, height: size),
            to: nil
        )
    }

    /// The tabs where they stand on screen, also while they make room for the account button, in window coordinates
    private func getTopTabsFrame() -> CGRect? {
        guard sideTabEdge == nil, !isSearchVisible, let superview = segmentedControl.superview,
              segmentedControl.window != nil, navigationItem.titleView === tabControlContainer else { return nil }
        let frame = segmentedControl.layer.presentation()?.frame ?? segmentedControl.frame
        return superview.convert(frame, to: nil)
    }

    @objc private func handleAccountHold(_ recognizer: UILongPressGestureRecognizer) {
        searchController.toolbarEditor.handleTopAccountHold(
            recognizer,
            isAtStart: ToolbarSettings.configuration().isAccountsAtStart
        )
    }

    private func updateRootChromeVisibilityForSelectedPage() {
        updateAccountButtonPlacement(animated: view.window != nil)
        searchController.updatePresentation()
    }

    private var allPages: [TopTabsPageViewController] {
        [walletPage, marketPage, newsPage, futuresPage] + Page.allCases.compactMap { page in
            if case .addon(let id) = page { addonPages[id] } else { nil }
        } + [agentPage, explorePage]
    }

    /// News's header rises into the tabs' place while its posts scroll down, and its scroll button stands in the
    /// toolbar's row, beside the search circle
    private func installNewsTab(from controller: UIViewController) {
        guard let news = controller as? AgentNewsTabVC else { return }
        news.collapsedHeaderLift = topTabsNavigationBarHeight + topTabsNavigationBarSpacing
        news.onChromeProgressChange = { [weak self] progress, isSettling in
            self?.setNewsChromeProgress(progress, isSettling: isSettling) ?? 0
        }
        news.getToolbarTopInWindow = { [weak self] in
            guard let self, sideTabEdge == nil else { return nil }
            return searchController.getToolbarTopInWindow()
        }
        // Beside the side tabs the shared bar is hidden, and the header stands where a pushed screen's bar holds its
        // items: without a status bar that bar keeps the native 24 pt top margin, its items' line 24 pt below its top
        news.getHeaderLineInWindow = { [weak self] in
            guard let self, sideTabEdge != nil, let container = navigationController?.view,
                  let window = container.window else { return nil }
            let barTop = max(container.safeAreaInsets.top, 24)
            return container.convert(CGPoint(x: 0, y: barTop + 24), to: window).y
        }
        // The scroll button stands in the toolbar's row outside the sliding pages, so it stays put while they page
        news.setPagedAway(selectedPage != .news)
        searchController.hostNewsScrollButton(news.makeToolbarScrollButton())
        updatePlainPaging(source: selectedPage, destination: selectedPage, fraction: 1)
        // A launch on News folds the toolbar at once, as the pager reports no first index
        updateBottomBar(committedIndex: pager?.committedIndex ?? pagerIndex(of: selectedPage) ?? 0)
    }

    private func installAgentBottomBar(from controller: UIViewController) {
        guard let list = controller as? AgentThreadListVC else { return }
        list.presentComposedChat = { [weak self] chat in self?.presentComposedChat(chat) ?? false }
        // A side tab bar keeps the toolbar beside the content, so the list lays out its own field there
        let isBarHostedInToolbar = sideTabEdge == nil
        list.setBottomBarHostedExternally(isBarHostedInToolbar)
        if isBarHostedInToolbar {
            searchController.agentBar.install(list.bottomBar)
        }
        updatePlainPaging(source: selectedPage, destination: selectedPage, fraction: 1)
        updateBottomBar(committedIndex: pager?.committedIndex ?? pagerIndex(of: selectedPage) ?? 0)
    }

    /// Once paging commits to the Agent tab, its bar grows out of the toolbar, and on News the toolbar folds into its
    /// search circle, beside which News's scroll button stands. They go back once paging commits elsewhere: as with
    /// Telegram's bars, nothing changes while the finger holds the pages.
    private func updateBottomBar(committedIndex: Int) {
        let isAgent = committedIndex == pagerIndex(of: .agent)
        let isNews = committedIndex == pagerIndex(of: .news)
        if !isNews {
            (newsPage.loadedContentViewController as? AgentNewsTabVC)?.expandChrome()
        }
        searchController.agentBar.isAvailable = true
        // News's scroll button, while it shows, takes the toolbar's trailing buttons' place as they fold, and gives
        // it back as they unfold
        let news = newsPage.loadedContentViewController as? AgentNewsTabVC
        searchController.agentBar.isTrailingPlaceKept = news?.isScrollButtonWanted == true
        searchController.agentBar.setMorphProgress(sideTabEdge == nil && isAgent ? 1 : 0)
        // Beside the content the toolbar is a column, which folds as the row does
        searchController.setSearchCircleOnly(isNews)
    }

    /// The tabs rise out of sight as far as `progress` goes, 1 for hidden, while News's posts scroll down, as Threads
    /// hides its bars, and come back as they scroll up. The toolbar stays. The tabs stay too while they are beside the
    /// content. Returns how far they have gone. A settling change is animated, the rest follows the user's finger.
    ///
    /// News's header rises into the bar's place, so the bar lets its touches through to the header once the tabs are
    /// mostly gone, and the band under the tabs, which would blur the header, fades with them.
    private func setNewsChromeProgress(_ progress: CGFloat, isSettling: Bool) -> CGFloat {
        let progress = sideTabEdge == nil && selectedPage == .news ? progress : 0
        let lift = (topTabsNavigationBarHeight + topTabsNavigationBarSpacing) * progress
        let changes = {
            self.tabControlContainer.transform = CGAffineTransform(translationX: 0, y: -lift)
            self.tabControlContainer.alpha = 1 - progress
            self.navigationBarBackground?.alpha = 1 - progress
        }
        navigationController?.navigationBar.isUserInteractionEnabled = progress < 0.5
        guard isSettling, view.window != nil, !UIAccessibility.isReduceMotionEnabled else {
            changes()
            return progress
        }
        GlassMotion.transition.animate(animations: changes)
        return progress
    }

    private func updateNewsPagingVisibility(_ progress: WPagerViewController.Progress) {
        guard let news = newsPage.loadedContentViewController as? AgentNewsTabVC,
              let newsIndex = pagerIndex(of: .news) else { return }
        let showsNews = (progress.source == newsIndex && progress.fraction < 1)
            || (progress.destination == newsIndex && progress.fraction > 0)
        news.setPagedAway(!showsNews)
    }

    /// The white pages, the Agent's list and News, fade their background in with paging on them and on the grouped page
    /// beside them, so the two screens change color together. Two white pages side by side stay white.
    ///
    /// `fraction` is how far paging has gone from `source` to `destination`.
    private func updatePlainPaging(source: Page?, destination: Page?, fraction: CGFloat) {
        let fraction = min(1, max(0, fraction))
        var shares: [Page: CGFloat] = [:]
        if let source, source.hasPlainBackground {
            shares[source] = destination?.hasPlainBackground == true || source == destination ? 1 : 1 - fraction
        }
        if let destination, destination.hasPlainBackground, destination != source {
            shares[destination] = source?.hasPlainBackground == true ? 1 : fraction
        }
        let list = agentPage.loadedContentViewController as? AgentThreadListVC
        let news = newsPage.loadedContentViewController as? AgentNewsTabVC
        list?.setTabTransitionProgress(shares[.agent] ?? 0)
        news?.setTabTransitionProgress(shares[.news] ?? 0)
        // The grouped page in the transition takes the white page's color as far as the white page has come
        let plain = [source, destination].compactMap { $0 }.first { $0.hasPlainBackground }
        let neighbor = [source, destination].compactMap { $0 }.first { !$0.hasPlainBackground }
        let share = plain.flatMap { shares[$0] } ?? 0
        let getColor: ((CGFloat) -> UIColor)? = switch plain {
        case .agent: list.map { list in { list.getBackgroundColor(for: $0) } }
        case .news: news.map { news in { news.getBackgroundColor(for: $0) } }
        default: nil
        }
        for page in Page.allCases where !page.hasPlainBackground {
            let tintShare: CGFloat? = page == neighbor && share > 0 && getColor != nil ? share : nil
            guard appliedPageTintShares[page] != tintShare else { continue }
            appliedPageTintShares[page] = tintShare
            tintPageBackground(self.page(for: page), with: tintShare.flatMap { getColor?($0) })
        }
    }

    /// Paints a page's grouped backgrounds with `color`, or restores them when `color` is nil. A screen that draws
    /// its background itself, in SwiftUI for example, takes the color through `WPagingBackgroundTinting`.
    private func tintPageBackground(_ page: TopTabsPageViewController, with color: UIColor?) {
        if let content = page.loadedContentViewController {
            let screen = (content as? UINavigationController)?.topViewController ?? content
            // The band under the bar changes color with the page, or the Agent tab's background meets it in a seam
            (screen as? WViewController)?.setCustomNavigationBarBackgroundTint(color)
            if let tinting = screen as? any WPagingBackgroundTinting {
                page.viewIfLoaded?.backgroundColor = color
                tinting.setPagingBackgroundColor(color)
                return
            }
        }
        let key = ObjectIdentifier(page)
        guard let color else {
            for entry in tintedPageBackgrounds.removeValue(forKey: key) ?? [] {
                entry.view?.backgroundColor = entry.original
            }
            return
        }
        if tintedPageBackgrounds[key] == nil {
            tintedPageBackgrounds[key] = findPageBackgroundViews(of: page).map { TintedBackground(view: $0, original: $0.backgroundColor) }
        }
        for entry in tintedPageBackgrounds[key] ?? [] {
            entry.view?.backgroundColor = color
        }
    }

    /// The page's views that show the grouped background: the page, its screen and that screen's scroll views
    private func findPageBackgroundViews(of page: TopTabsPageViewController) -> [UIView] {
        guard page.isViewLoaded, let content = page.loadedContentViewController else { return [] }
        let screen = (content as? UINavigationController)?.topViewController ?? content
        guard screen.isViewLoaded else { return [] }
        let grouped = UIColor.air.groupedBackground.resolvedColor(with: traitCollection)
        let candidates = [page.view, content.view, screen.view] + screen.view.subviews.filter { $0 is UIScrollView }
        var seen = Set<ObjectIdentifier>()
        return candidates.compactMap { $0 }.filter { view in
            guard seen.insert(ObjectIdentifier(view)).inserted else { return false }
            guard let background = view.backgroundColor?.resolvedColor(with: traitCollection) else {
                // A clear page shows the root's grouped background through it
                return view === page.view
            }
            return background.isApproximatelyEqual(to: grouped)
        }
    }

    private func applyChromeInsets(to controller: UIViewController) { searchController.applyChromeInsets(to: controller) }
    private func removeChrome(from controller: UIViewController) { searchController.removeChrome(from: controller) }

    private func observeHomeWalletAssetsEditingState() {
        homeVC.onWalletAssetsEditingStateChange = { [weak self] in
            self?.homeWalletAssetsEditingStateDidChange()
        }
        homeWalletAssetsEditingStateDidChange()
    }

    private func homeWalletAssetsEditingStateDidChange() {
        updateHomeWalletAssetsNavigationChrome()
        guard !isSearchVisible,
              selectedPage == .wallet,
              let navigationController = sharedMainNavigationController,
              navigationController.visibleViewController === self else {
            return
        }
        searchController.updatePresentation()
    }

    private var isWalletAssetsEditing = false

    /// Paging stops while the wallet's assets are edited and while a question is composed in the Agent list
    private func updatePagingEnabled() {
        pager?.isPagingEnabled = !isWalletAssetsEditing && !composeHeaderSwap.isActive
    }

    private func updateHomeWalletAssetsNavigationChrome() {
        // Keep the root item's controls in sync while a transient controller is presented.
        let isShowingWalletRoot = selectedPage == .wallet
            && sharedMainNavigationController?.topViewController === self
        let navigator = isShowingWalletRoot ? homeVC.walletAssetsEditingNavigator : nil
        let editingState = navigator?.state.editingState

        isWalletAssetsEditing = editingState != nil
        updatePagingEnabled()
        navigationItem.titleView = editingState == nil && sideTabEdge == nil ? tabControlContainer : UIView()
        if editingState != nil, #available(iOS 26.0, *) {
            (sideTabBar as? WVerticalTabBar)?.cancelInteraction()
        }
        sideTabBar?.isHidden = sideTabEdge == nil || editingState != nil
        updateAccountButtonPlacement(animated: false)
        if sharedMainNavigationController?.topViewController === self {
            sharedMainNavigationController?.setNavigationBarHidden(hideNavigationBar, animated: false)
        }

        switch editingState {
        case .reordering:
            navigationItem.leadingItemGroups = (navigator?.cancelEditingBarButtonItem
                .asSingleItemGroup()).map { [$0] } ?? []
            navigationItem.trailingItemGroups = (navigator?.commitEditingBarButtonItem
                .asSingleItemGroup()).map { [$0] } ?? []
        case .selection:
            navigationItem.leadingItemGroups = (navigator?.selectAllBarButtonItem
                .asSingleItemGroup()).map { [$0] } ?? []
            navigationItem.trailingItemGroups = (navigator?.cancelXEditingBarButtonItem
                .asSingleItemGroup()).map { [$0] } ?? []
        case nil:
            navigationItem.leadingItemGroups = []
            navigationItem.trailingItemGroups = []
        }
    }

    private func configureToolbarPaging() {
        let isPagingEnabled: () -> Bool = { [weak self] in
            guard let self,
                  let navigationController = sharedMainNavigationController else { return false }
            return navigationController.topViewController === self
                && navigationController.presentedViewController == nil
                && navigationController.transitionCoordinator == nil
                && !isSearchVisible
                && !searchController.isClosingSearch
                && !searchController.searchToolbar.isHidden
                && !composeHeaderSwap.isActive
        }
        pager.setAdditionalPagingGestureView(
            searchController.searchToolbar,
            allowsPagingFromInactiveTextInput: true,
            isEnabled: isPagingEnabled
        )
        pager.setForwardNavigation(in: sharedMainNavigationController?.view ?? view, allowsEdgeNavigation: true, beginTransition: { [weak self] in
            guard let self, let navigationController = sharedMainNavigationController else { return nil }
            let settings = standardSettingsRootViewController ?? SettingsVC()
            standardSettingsRootViewController = settings
            applyChromeInsets(to: settings)
            return navigationController.beginInteractivePush(settings)
        }, isEnabled: isPagingEnabled)
    }

    private var settingsMorphSource: SettingsMorphSource?
    private let settingsMorphPressRecognizer = SettingsMorphPressRecognizer()

    private var canMorphSettings: Bool {
        guard IOS_26_MODE_ENABLED, AppStorageHelper.animations, UIView.areAnimationsEnabled,
              !UIAccessibility.isReduceMotionEnabled, !ToolbarSettings.configuration().showsAccounts,
              sideTabEdge == nil, !isSearchVisible, !composeHeaderSwap.isActive,
              accountButtonPlacement?.isHidden == false,
              navigationItem.titleView === tabControlContainer else { return false }
        if #available(iOS 27.1, *) {
            switch traitCollection.verticalBarEdge {
            case .leading, .trailing: return false
            default: break
            }
        }
        return true
    }

    private func installSettingsMorph() {
        guard #available(iOS 26.1, *), let navigationController = sharedMainNavigationController else { return }
        let bar = navigationController.navigationBar
        if settingsMorphPressRecognizer.view !== bar {
            bar.addGestureRecognizer(settingsMorphPressRecognizer)
        }
        navigationController.customTransitionProvider = { [weak self, weak navigationController] operation, from, to in
            guard let self, let navigationController, canMorphSettings,
                  !navigationController.isInteractivePopInProgress else { return nil }
            switch operation {
            case .push where from === self && to === standardSettingsRootViewController:
                settingsMorphSource = captureSettingsMorphSource()
                guard let source = settingsMorphSource else { return nil }
                return SettingsMorphTransition(isPush: true, source: source, navigationController: navigationController)
            case .pop where to === self && from === standardSettingsRootViewController:
                guard var source = settingsMorphSource, source.matches(navigationController.view) else { return nil }
                let bar = navigationController.navigationBar
                let isRTL = source.layoutDirection == .rightToLeft
                source.pressLift = settingsMorphPressRecognizer.recentLift(in: CGRect(
                    x: isRTL ? bar.bounds.width - 90 : 0, y: 0, width: 90, height: bar.bounds.height
                ))
                return SettingsMorphTransition(isPush: false, source: source, navigationController: navigationController)
            default:
                return nil
            }
        }
    }

    private func captureSettingsMorphSource() -> SettingsMorphSource? {
        guard canMorphSettings, let navigationView = sharedMainNavigationController?.view,
              let segmentedControl, segmentedControl.window != nil,
              accountSwitcherButton.window != nil, !accountSwitcherButton.isHidden,
              let titles = segmentedControl.makeContentSnapshot(),
              let bar = sharedMainNavigationController?.navigationBar else { return nil }
        return SettingsMorphSource(
            segmentedFrame: segmentedControl.convert(segmentedControl.bounds, to: navigationView),
            segmentedSnapshot: titles,
            avatarGlassFrame: accountSwitcherButton.convert(accountSwitcherButton.bounds, to: navigationView),
            avatarFrame: accountSwitcherButton.convert(accountSwitcherButton.avatarFrame, to: navigationView),
            containerSize: navigationView.bounds.size,
            safeAreaInsets: navigationView.safeAreaInsets,
            layoutDirection: navigationView.effectiveUserInterfaceLayoutDirection,
            pressLift: settingsMorphPressRecognizer.recentLift(in: accountSwitcherButton.convert(accountSwitcherButton.bounds, to: bar))
        )
    }

    @objc private func openSettings() {
        selectTab(.settings)
    }

    private var isShowingStandardSettings: Bool {
        guard let sharedMainNavigationController else { return false }
        return standardSettingsIndex(in: sharedMainNavigationController.viewControllers) != nil
    }

    @discardableResult
    private func showStandardSettings(
        path: [UIViewController]?,
        popToRoot: Bool,
        animated: Bool
    ) -> Bool {
        guard let sharedMainNavigationController else { return false }

        loadViewIfNeeded()
        // Older UIKit can drop an animated stack change before the container is onscreen.
        let animated = animated && sharedMainNavigationController.viewIfLoaded?.window != nil

        let currentStack = sharedMainNavigationController.viewControllers
        let existingSettingsIndex = standardSettingsIndex(in: currentStack)
        let baseStack = existingSettingsIndex.map { Array(currentStack[..<$0]) } ?? currentStack

        if let pendingStandardSettingsStack {
            self.pendingStandardSettingsStack = nil
            let settingsStack = popToRoot
                ? Array(pendingStandardSettingsStack.prefix(1))
                : pendingStandardSettingsStack
            settingsStack.forEach(applyChromeInsets)
            sharedMainNavigationController.setViewControllers(
                baseStack + settingsStack,
                animated: animated
            )
            updateRootChromeVisibilityForSelectedPage()
            return true
        }

        let settingsRoot: SettingsVC
        if let existingSettingsIndex,
           let existingRoot = currentStack[existingSettingsIndex] as? SettingsVC {
            settingsRoot = existingRoot
        } else if let standardSettingsRootViewController {
            settingsRoot = standardSettingsRootViewController
        } else {
            settingsRoot = SettingsVC()
        }
        standardSettingsRootViewController = settingsRoot
        applyChromeInsets(to: settingsRoot)

        if existingSettingsIndex == nil, path == nil, !popToRoot {
            sharedMainNavigationController.pushViewController(settingsRoot, animated: animated)
            return true
        }

        let settingsPath: [UIViewController]
        if popToRoot {
            settingsPath = []
        } else if let path {
            settingsPath = path
        } else if let existingSettingsIndex {
            settingsPath = Array(currentStack.dropFirst(existingSettingsIndex + 1))
        } else {
            settingsPath = []
        }
        settingsPath.forEach(applyChromeInsets)
        sharedMainNavigationController.setViewControllers(
            baseStack + [settingsRoot] + settingsPath,
            animated: animated
        )
        updateRootChromeVisibilityForSelectedPage()
        return true
    }

    private func standardSettingsIndex(in stack: [UIViewController]) -> Int? {
        // A Settings result above Search belongs to its source tab, even after
        // Search expires. Only the explicitly opened Settings root is shared.
        guard let standardSettingsRootViewController else { return nil }
        return stack.firstIndex { $0 === standardSettingsRootViewController }
    }

    private func setPendingStandardSettingsStack(_ stack: [UIViewController]) {
        guard let settingsRoot = stack.first as? SettingsVC else { return }
        standardSettingsRootViewController = settingsRoot
        pendingStandardSettingsStack = stack
        stack.forEach(applyChromeInsets)
    }

    private func prepareStandardNavigationMigrationIfNeeded() {
        guard !didPrepareStandardNavigationMigration else { return }
        didPrepareStandardNavigationMigration = true

        if let sharedMainNavigationController {
            sharedNavigationPaths[activePage] = Array(
                sharedMainNavigationController.viewControllers.dropFirst()
            )
            sharedMainNavigationController.setViewControllers([self], animated: false)
            // Finish UIKit's nonanimated removal before another navigation container
            // takes ownership of the outgoing detail controllers.
            sharedMainNavigationController.viewIfLoaded?.layoutIfNeeded()
        }

        for page in Page.allCases {
            guard let path = sharedNavigationPaths[page],
                  let settingsIndex = standardSettingsIndex(in: path) else {
                continue
            }
            detachedStandardSettingsStackForMigration = Array(path[settingsIndex...])
            sharedNavigationPaths[page] = Array(path[..<settingsIndex])
            return
        }

        detachedStandardSettingsStackForMigration = pendingStandardSettingsStack
        pendingStandardSettingsStack = nil
    }

    private func captureSharedNavigationPath(for page: Page) {
        guard let sharedMainNavigationController else { return }
        let path = Array(sharedMainNavigationController.viewControllers.dropFirst())
        // Settings is shared across tabs and must not reopen when returning to the source tab.
        let endIndex = standardSettingsIndex(in: path) ?? path.endIndex
        sharedNavigationPaths[page] = Array(path[..<endIndex])
    }

    private func installSharedNavigationPath(for page: Page) {
        guard let sharedMainNavigationController else { return }
        let path = sharedNavigationPaths[page] ?? []
        let viewControllers = [self] + path
        if !sharedMainNavigationController.viewControllers.elementsEqual(viewControllers, by: { $0 === $1 }) {
            sharedMainNavigationController.setViewControllers(viewControllers, animated: false)
        }
        updateRootChromeVisibilityForSelectedPage()
    }

    private func navigationController(for page: Page) -> WNavigationController? {
        sharedMainNavigationController
    }

    private func page(for id: AppTabId) -> TopTabsPageViewController? {
        return switch id {
        case .wallet: walletPage
        case .market: marketPage
        case .news: newsPage
        case .futures: futuresPage
        case .agent: agentPage
        case .explore: explorePage
        default: addonPages[id]
        }
    }

    private func pageValue(for id: AppTabId) -> Page? {
        return switch id {
        case .wallet: .wallet
        case .market: .market
        case .news: .news
        case .futures: .futures
        case .agent: .agent
        case .explore: .explore
        case let id where addonPages[id] != nil: .addon(id)
        default: nil
        }
    }

    private func page(for page: Page) -> TopTabsPageViewController {
        return switch page {
        case .wallet: walletPage
        case .market: marketPage
        case .news: newsPage
        case .futures: futuresPage
        case .addon(let id): addonPages[id]!
        case .agent: agentPage
        case .explore: explorePage
        }
    }
}

extension TopTabsRootViewController {
    private func pagerDidSelect(_ index: Int) {
        segmentedControl.setPagingProgress(CGFloat(index))
        segmentedControl.endSelectionScroll()
        let page = selectedPage
        // A nonanimated selection settles without reporting paging progress.
        (newsPage.loadedContentViewController as? AgentNewsTabVC)?.setPagedAway(page != .news)
        updatePlainPaging(source: page, destination: page, fraction: 1)
        updateBottomBar(committedIndex: index)
        if #available(iOS 26.0, *) { (sideTabBar as? WVerticalTabBar)?.select(index) }
        if page != activePage {
            captureSharedNavigationPath(for: activePage)
            activePage = page
            installSharedNavigationPath(for: page)
        }
        navigationController(for: page)?.viewControllers.forEach(applyChromeInsets)
        updateHomeWalletAssetsNavigationChrome()
        updateRootChromeVisibilityForSelectedPage()
    }
}

@MainActor
private final class TopTabsPageViewController: UIViewController, WSegmentedControllerContent {
    var onScroll: ((CGFloat) -> Void)?
    var scrollingView: UIScrollView? { nil }

    private var makeContent: (() -> UIViewController)?
    private(set) var loadedContentViewController: UIViewController?
    var onLoadContent: ((UIViewController) -> Void)?
    var contentViewController: UIViewController {
        if let loadedContentViewController { return loadedContentViewController }
        guard let makeContent else { preconditionFailure("A page requires content or a factory") }
        let controller = makeContent()
        loadedContentViewController = controller
        self.makeContent = nil
        onLoadContent?(controller)
        return controller
    }

    init(makeContent: @escaping () -> UIViewController) {
        self.makeContent = makeContent
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        installContentViewController()
    }

    func setContentViewController(_ viewController: UIViewController) {
        guard loadedContentViewController !== viewController else { return }
        uninstallContentViewController()
        loadedContentViewController = viewController
        makeContent = nil
        onLoadContent?(viewController)
        if isViewLoaded {
            installContentViewController()
        }
    }

    private func uninstallContentViewController() {
        guard let contentViewController = loadedContentViewController,
              contentViewController.parent === self else { return }
        contentViewController.willMove(toParent: nil)
        contentViewController.view.removeFromSuperview()
        contentViewController.removeFromParent()
    }

    private func installContentViewController() {
        addChild(contentViewController)
        contentViewController.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(contentViewController.view)
        NSLayoutConstraint.activate([
            contentViewController.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            contentViewController.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            contentViewController.view.topAnchor.constraint(equalTo: view.topAnchor),
            contentViewController.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        contentViewController.didMove(toParent: self)
    }

    func scrollToTop(animated: Bool) {
        let viewController = (contentViewController as? UINavigationController)?.visibleViewController
            ?? contentViewController
        if let viewController = viewController as? WViewController {
            viewController.scrollToTop(animated: animated)
        }
    }

    func calculateHeight(isHosted: Bool) -> CGFloat {
        view.bounds.height
    }
}

extension TopTabsRootViewController: RootSearchToolbarHost {
    func searchToolbarWillDetach() {
        pager?.setAdditionalPagingGestureView(nil)
    }

    var searchNavigationController: WNavigationController? { sharedMainNavigationController }
    var searchRootContentControllers: [UIViewController] {
        allPages.compactMap(\.loadedContentViewController)
    }
    var searchEditingNavigator: NftsEditingNavigator? {
        selectedPage == .wallet ? homeVC.walletAssetsEditingNavigator : nil
    }
    var showsRootSearchToolbar: Bool { true }
    var canFloatPromotions: Bool { true }
    /// The Agent tab's question field and suggestions take the banners' place there, and News keeps its bottom free for
    /// its posts
    var promotionOverlayContentControllers: [UIViewController] {
        [walletPage, marketPage, futuresPage, explorePage].compactMap(\.loadedContentViewController)
    }

    func agentQuestionEditingDidChange(_ isEditing: Bool) {
        guard isEditing else {
            // Sending pushes the question's chat right after the field resigns; that chat's header takes over then
            DispatchQueue.main.async { [weak self] in
                guard let self, !isPresentingComposedChat, composeHeaderSwap.isActive,
                      sharedMainNavigationController?.topViewController === self,
                      sharedMainNavigationController?.transitionCoordinator == nil else { return }
                composeHeaderSwap.setActive(false, animated: true)
                updatePagingEnabled()
            }
            return
        }
        guard sideTabEdge == nil, selectedPage == .agent,
              sharedMainNavigationController?.topViewController === self else { return }
        composeHeaderSwap.setActive(true, animated: view.window != nil)
        updatePagingEnabled()
    }
}

extension TopTabsRootViewController: UIGestureRecognizerDelegate {
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard gestureRecognizer === accountHoldRecognizer else { return true }
        return !accountSwitcherButton.isHidden
            && accountSwitcherButton.bounds.contains(touch.location(in: accountSwitcherButton))
    }

    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
        gestureRecognizer === accountHoldRecognizer && !(otherGestureRecognizer is UIPanGestureRecognizer)
    }
}
