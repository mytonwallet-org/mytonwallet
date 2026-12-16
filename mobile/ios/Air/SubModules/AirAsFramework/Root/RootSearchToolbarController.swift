import ContextMenuKit
import SwiftUI
import SwiftNavigation
import UIKit
import UIAgent
import UIAssets
import UIComponents
import UIHome
import UIUniversalSearch
import UniversalSearchFeature
import WalletContext
import WalletCore

private let rootBottomChromeHeight: CGFloat = 64
private let rootBottomGradientHeight: CGFloat = 84
private let rootActionMenuWidth: CGFloat = 386
private let rootActionMenuMaximumCompactWidth: CGFloat = 424
private let rootActionMenuItemHeight: CGFloat = 124
private let rootSearchAnimationDuration: TimeInterval = 0.28

@MainActor
protocol RootSearchToolbarHost: AnyObject {
    var searchNavigationController: WNavigationController? { get }
    var searchRootContentControllers: [UIViewController] { get }
    var searchEditingNavigator: NftsEditingNavigator? { get }
    var showsRootSearchToolbar: Bool { get }
    /// What the toolbar's field searches on the page shown
    var searchScope: RootSearchScope { get }
    /// Whether Home's banners float above the root tabs' toolbar while Wallet is not the first tab, rather than stay
    /// where the layout keeps them, such as in a sidebar
    var canFloatPromotions: Bool { get }
    /// The loaded root screens the floating banners cover, which keep their content clear of them
    var promotionOverlayContentControllers: [UIViewController] { get }
    var searchToolbarVerticalEdge: UIRectEdge? { get }
    /// Whether the toolbar shows the account button where the user puts it; the split layout keeps the settings in
    /// its sidebar instead
    var isToolbarAccountsShown: Bool { get }
    /// The view beside the toolbar's screen, such as the split layout's sidebar
    var searchSideView: UIView? { get }
    func searchToolbarWillDetach()
    func searchToolbarGeometryDidChange()
    func setSearchVisible(_ isVisible: Bool, coordinator: (any UIViewControllerTransitionCoordinator)?)
    /// The Agent list's question field gained or lost focus
    func agentQuestionEditingDidChange(_ isEditing: Bool)
}

extension RootSearchToolbarHost {
    var searchToolbarVerticalEdge: UIRectEdge? {
        guard #available(iOS 27.1, *), let view = searchNavigationController?.view else { return nil }
        let isLTR = view.effectiveUserInterfaceLayoutDirection == .leftToRight
        switch view.traitCollection.verticalBarEdge {
        case .leading: return isLTR ? .left : .right
        case .trailing: return isLTR ? .right : .left
        default: return nil
        }
    }
    var canFloatPromotions: Bool { false }
    var promotionOverlayContentControllers: [UIViewController] { [] }
    var isToolbarAccountsShown: Bool { true }
    var searchSideView: UIView? { nil }
    var searchScope: RootSearchScope { .everything }
    func searchToolbarWillDetach() {}
    func searchToolbarGeometryDidChange() {}
    func setSearchVisible(_ isVisible: Bool, coordinator: (any UIViewControllerTransitionCoordinator)?) {}
    func agentQuestionEditingDidChange(_ isEditing: Bool) {}
}

/// Owns the same field, result controller and return deadline across root layout changes.
@MainActor
final class RootSearchToolbarController: NSObject {
    private weak var host: (any RootSearchToolbarHost)?
    private weak var sharedMainNavigationController: WNavigationController?
    private var hostConstraints: [NSLayoutConstraint] = []
    private var searchToolbarWidthConstraint: NSLayoutConstraint?
    private var searchToolbarMaxWidthConstraint: NSLayoutConstraint?
    private var sideBarEdge: UIRectEdge?
    private var sideTabBarFrame: CGRect?
    private var lastSideToolbarFrame: CGRect?
    private var viewportHorizontalConstraints: [NSLayoutConstraint] = []
    /// The host's trailing side a column beside its content takes, as the discussion beside News's feed, which the
    /// toolbar and its gradient keep clear of
    private var trailingColumnWidth: CGFloat = 0
    private var bottomGradientTrailingConstraint: NSLayoutConstraint?
    private var searchToolbarCenterXConstraint: NSLayoutConstraint?
    private var searchToolbarHeightConstraint: NSLayoutConstraint?
    private var searchToolbarSideWidthConstraint: NSLayoutConstraint?
    private var isMigrating = false
    private weak var overlayAppearanceController: UIViewController?
    private var overlayAppearanceTransitionID: UUID?
    private var pendingSystemQuery: String?
    private(set) lazy var agentBar = RootAgentBarController(
        host: self,
        searchToolbar: searchToolbar,
        containerView: searchToolbarContainerView
    )
    private var toolbarSettingsObservation: NSObjectProtocol?
    private var accountObservation: ObserveToken?
    private var accountsMenuInteraction: ContextMenuInteraction?
    private(set) lazy var toolbarEditor = HomeToolbarEditor(toolbar: searchToolbar, host: self)
    private let actionDragTracker = HomeToolbarTouchTracker()
    private weak var actionDragHint: HomeToolbarDragHintView?
    /// The account button's place on a side of the top bar, in window coordinates, for the screen whose top bar has it
    var topAccountFrameProvider: ((_ isAtStart: Bool) -> CGRect?)?
    /// The top bar's tabs as they stand on screen, in window coordinates
    var topBarFrameProvider: (() -> CGRect?)?
    var onTopAccountHeldChange: ((Bool) -> Void)?
    /// The account button is being dragged, so the top bar keeps room for it only at the end where it would drop,
    /// `isAtStart`, and none while it would go to the toolbar
    var onTopAccountDragChange: ((_ isActive: Bool, _ isAtStart: Bool?) -> Void)?
    /// A hold on an account button that opened its menu is turning into a drag
    var onWillLiftAccounts: (() -> Void)?
    /// The row of actions under the wallet card of the screen on show, where a dragged action can drop
    var cardRowProvider: (() -> (any HomeToolbarEditorCardRow)?)?
    private var traitCollection: UITraitCollection { searchToolbarHostView.traitCollection }

    override init() {
        super.init()
        installSearchToolbar()
        configureBottomBar()
        searchToolbar.onHomeConfigurationLayoutChange = { [weak self] in
            guard let self else { return }
            self.updateSearchToolbarGeometry(for: self.searchToolbar.presentation)
            self.searchToolbarHostView.layoutIfNeeded()
        }
        toolbarSettingsObservation = NotificationCenter.default.addObserver(
            forName: ToolbarSettings.didChangeNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.applyToolbarConfiguration(animated: true)
            }
        }
        accountObservation = observe { [weak self] in
            let accountID = AccountStore.currentAccountId
            self?.searchToolbar.accountsButton.configure(account: AccountStore.accountsById[accountID])
            // The actions an account can use come and go with it
            self?.applyToolbarConfiguration(animated: false)
        }
        if #available(iOS 27.1, *) {
            searchToolbarViewportView.registerForTraitChanges(
                UITraitCollection.systemTraitsAffectingVerticalBarEdge + [UITraitLayoutDirection.self]
            ) { [weak self] (_: WTouchPassView, _: UITraitCollection) in
                self?.updateToolbarPlacement()
            }
        }
        searchToolbarContainerView.onLayout = { [weak self] in
            guard let self else { return }
            self.updateToolbarPlacement()
            self.updateSearchToolbarGeometry(for: self.searchToolbar.presentation)
            // The toolbar measures its offscreen offsets against the viewport in its layout, which a move alone skips
            self.searchToolbar.setNeedsLayout()
            self.refreshContentOverlayAppearance(animated: false)
        }
        searchToolbarViewportView.onLayout = { [weak self] in
            // Minimizing the browser resizes the viewport but may only move the fixed-height toolbar.
            self?.searchToolbarContainerView.setNeedsLayout()
        }
        AppTabManager.shared.addObserver(self) { [weak self] _ in
            self?.updatePromotionPlacement()
        }
    }

    deinit {
        if let toolbarSettingsObservation { NotificationCenter.default.removeObserver(toolbarSettingsObservation) }
        MainActor.assumeIsolated {
            AppTabManager.shared.removeObserver(self)
        }
    }

    /// Home's banners float above the toolbar while Wallet is not the first tab, on a layout that floats them and
    /// keeps the toolbar at the bottom
    private func updatePromotionPlacement() {
        let isOverlay = host?.canFloatPromotions == true && sideBarEdge == nil
            && AppTabManager.shared.toolbarTabIds.first != .wallet
        if HomePromotionPlacement.shared.isOverlay != isOverlay {
            HomePromotionPlacement.shared.isOverlay = isOverlay
        }
    }

    private func applyToolbarConfiguration(animated: Bool) {
        guard !toolbarEditor.isDragging else { return }
        searchToolbar.setHomeConfiguration(
            getToolbarEditorDisplayedConfiguration(ToolbarSettings.configuration()),
            animated: animated
        )
    }

    func attach(to host: any RootSearchToolbarHost) {
        guard let navigation = host.searchNavigationController else { return }
        if sharedMainNavigationController !== navigation {
            if !isMigrating { discardSearch() }
            detach()
            self.host = host
            sharedMainNavigationController = navigation
            installBottomBar()
            updateToolbarPlacement()
            configureNavigationControllers()
            // The layout decides whether the account button stands on the toolbar
            applyToolbarConfiguration(animated: false)
        } else {
            self.host = host
        }
        updatePromotionPlacement()
        host.searchRootContentControllers.forEach(applyChromeInsets)
        navigation.viewControllers.forEach(applyChromeInsets)
        updatePresentation()
        fulfillSystemSearch()
        ToastController.findBarGuide = { [weak self] container in self?.findToastBoundary(for: container) }
    }

    func prepareForLayoutChange() {
        isMigrating = true
        // The next layout folds the toolbar for its own page, if it keeps only the circle
        setSearchCircleOnly(false)
        hostNewsScrollButton(nil)
        if isSearchVisible, searchToolbar.isEditing {
            universalSearchViewController?.restoresKeyboard = true
        }
        searchToolbar.endEditing()
        detach()
    }

    func finishLayoutChange() {
        isMigrating = false
        updatePresentation()
        guard let top = sharedMainNavigationController?.topViewController else { return }
        searchNavigationDidShow(top)
        fulfillSystemSearch()
    }

    private func detach() {
        sideTabBarFrame = nil
        searchToolbarDisplacementView.transform = .identity
        newsScrollButtonHolder.transform = .identity
        (overlayAppearanceController as? any ContentOverlayAppearanceProviding)?.onContentOverlayAppearanceChange = nil
        overlayAppearanceController = nil
        overlayAppearanceTransitionID = nil
        searchToolbar.setOverlayAppearance(search: .standard, actions: .standard, animated: false)
        host?.setSearchVisible(false, coordinator: nil)
        host?.searchToolbarWillDetach()
        searchToolbar.setPresentation(searchToolbar.presentation, animated: false)
        sharedMainNavigationController?.onWillShowViewController = nil
        sharedMainNavigationController?.onDidShowViewController = nil
        searchToolbarKeyboardAnimationID = nil
        isToolbarKeyboardShown = false
        searchToolbarKeyboardConstraint?.isActive = false
        searchToolbarKeyboardConstraint = nil
        NSLayoutConstraint.deactivate(viewportHorizontalConstraints)
        viewportHorizontalConstraints = []
        trailingColumnWidth = 0
        bottomGradientTrailingConstraint = nil
        sideBarEdge = nil
        NSLayoutConstraint.deactivate(hostConstraints)
        hostConstraints = []
        bottomGradientView.removeFromSuperview()
        searchToolbarViewportView.removeFromSuperview()
        NotificationCenter.default.removeObserver(self)
        activeSharedBottomToolbarProvider?.onSharedBottomToolbarActionsChange = nil
        activeSharedBottomToolbarProvider?.setSharedBottomToolbarHosted(false)
        activeSharedBottomToolbarProvider = nil
        searchToolbar.compactAccessibilityIdentifier = nil
        for inset in contentInsets.values {
            inset.controller?.additionalSafeAreaInsets.bottom -= inset.bottom
        }
        contentInsets = [:]
        sharedMainNavigationController = nil
        host = nil
        ToastController.findBarGuide = nil
    }

    @discardableResult
    func pushFromSearch(_ controller: UIViewController) -> Bool {
        guard isSearchVisible, let navigation = sharedMainNavigationController else { return false }
        navigation.pushViewController(controller, animated: true)
        return true
    }

    private let bottomGradientView = RootBottomGradientView()
    private let searchToolbarViewportView = RootSearchToolbarContainerView()
    private let searchToolbarContainerView = RootSearchToolbarContainerView()
    /// Holds News's scroll button at the toolbar's trailing end, under the toolbar, whose trailing button folds into it
    /// as News takes the screen. It shows only over the home toolbar.
    private let newsScrollButtonHolder = WTouchPassView()
    private let searchToolbarDisplacementView = WTouchPassView()
    private static var searchPlaceholder: String { lang("Search or Ask") }
    private static var searchShortPlaceholder: String { lang("Search") }
    /// The top of the toolbar, which the toasts of the screens over it rest above, as the Agent's rest above its field
    private let toastBoundary = UILayoutGuide()
    let searchToolbar = UniversalSearchFieldView(configuration: .init(
        placeholder: searchPlaceholder,
        shortPlaceholder: searchShortPlaceholder
    ))
    private var searchToolbarLeadingConstraint: NSLayoutConstraint?
    private var searchToolbarTrailingConstraint: NSLayoutConstraint?
    private var bottomBarBottomConstraint: NSLayoutConstraint?
    private var searchToolbarKeyboardConstraint: NSLayoutConstraint?
    private var searchToolbarKeyboardAnimationID: UUID?
    /// Home's banners floating above this toolbar, which moves them along with it between root layouts
    let promotionOverlay = RootPromotionOverlayController()
    /// Whether a docked keyboard lifts the toolbar for its own field or the Agent list's question field
    private var isToolbarKeyboardShown = false
    /// How far the toolbar has turned into the Agent tab's question field, which only its own tab shows
    private var agentMorphProgress: CGFloat = 0
    /// The page keeps only the toolbar's search circle, as News does, whose scroll button stands at the row's other
    /// end, with neither the gradient nor the banners under them
    private var isSearchCircleOnly = false
    /// The screen under the toolbar is dimmed while the toolbar is rearranged
    private var isToolbarEditorDimmed = false
    /// The Wallet's NFT selection toolbar stands in for the toolbar, and Home's banners leave with it
    private var isNftSelectionToolbarShown = false {
        didSet {
            guard isNftSelectionToolbarShown != oldValue else { return }
            host?.searchRootContentControllers.forEach(applyChromeInsets)
        }
    }
    private var actionsMenuInteraction: ContextMenuInteraction?
    private(set) var universalSearchViewController: RootSearchViewController?
    private var searchSheetObservation: MinimizableSheetObservation?

    /// Whether the toolbar's field or the Agent list's question field owns the keyboard
    private var isToolbarEditing: Bool {
        searchToolbar.isEditing || agentBar.isEditing
    }

    var isSearchVisible: Bool {
        guard let universalSearchViewController else { return false }
        return sharedMainNavigationController?.topViewController === universalSearchViewController
    }
    private weak var activeSharedBottomToolbarProvider: (any SharedBottomToolbarContentProviding)?
    private(set) var isClosingSearch = false
    private struct ContentInset {
        weak var controller: UIViewController?
        var bottom: CGFloat
    }
    private var contentInsets: [ObjectIdentifier: ContentInset] = [:]
    private var searchToolbarHostView: UIView {
        sharedMainNavigationController?.view ?? searchToolbarViewportView.superview ?? searchToolbarContainerView
    }

    private var homeToolbarBottomInset: CGFloat {
        homeToolbarBottomInset(in: searchToolbarHostView)
    }

    private func homeToolbarBottomInset(in hostView: UIView) -> CGFloat {
        hostView.safeAreaInsets.bottom > 0 ? 2 : -16
    }

    func discardSearch() {
        guard !isMigrating, let search = universalSearchViewController else { return }
        search.stop()
        universalSearchViewController = nil
        host?.setSearchVisible(false, coordinator: nil)
        clearSharedSearchField(leaving: search)
        searchSheetObservation?.invalidate()
        searchSheetObservation = nil
        if let navigationController = sharedMainNavigationController {
            navigationController.setViewControllers(
                navigationController.viewControllers.filter { $0 !== search },
                animated: false
            )
        }
        isClosingSearch = false
    }

    private func configureNavigationControllers() {
        sharedMainNavigationController?.onWillShowViewController = { [weak self] viewController in
            guard let self, let sharedMainNavigationController else { return }
            searchNavigationWillShow(viewController, in: sharedMainNavigationController)
            applyChromeInsets(to: viewController)
            updateRootChromeVisibility(
                for: sharedMainNavigationController,
                showing: viewController
            )
            if let coordinator = sharedMainNavigationController.transitionCoordinator, coordinator.isAnimated {
                NavigationOvershootFollower.follow(coordinator) { [weak self] offset, cornerRadius in
                    self?.applyNavigationOvershoot(offset, cornerRadius: cornerRadius)
                }
            }
        }
        sharedMainNavigationController?.onDidShowViewController = { [weak self] viewController in
            guard let self else { return }
            searchNavigationDidShow(viewController)
            updateContentOverlayAppearance(for: viewController, presentation: searchToolbar.presentation)
            if !isMigrating {
                host?.setSearchVisible(isSearchVisible, coordinator: nil)
            }
        }
    }

    /// Screens that spring past the edge, as the one under a fast swipe back does, carry the toolbar and its
    /// gradient along, so neither shows over the background they bare. While the transition rounds the screens, both
    /// are clipped as they are, so neither the gradient nor a search circle flying in reaches past a screen's corner.
    private func applyNavigationOvershoot(_ offset: CGFloat, cornerRadius: CGFloat) {
        let transform = offset == 0 ? CGAffineTransform.identity : CGAffineTransform(translationX: offset, y: 0)
        searchToolbarViewportView.transform = transform
        searchToolbarViewportView.layer.cornerRadius = cornerRadius
        searchToolbarViewportView.layer.cornerCurve = .continuous
        // Only the corners change: the viewport always clips the toolbar sliding through it
        searchToolbarViewportView.layer.masksToBounds = true
        bottomGradientView.transform = transform
        guard cornerRadius > 0 else {
            bottomGradientView.mask = nil
            return
        }
        // The gradient is shorter than twice the screen's corner radius, which its own rounding would be cut down to:
        // it is masked by the screen's whole rounded shape instead
        let screenHeight = searchToolbarHostView.bounds.height
        bottomGradientMaskView.backgroundColor = .black
        bottomGradientMaskView.layer.cornerRadius = cornerRadius
        bottomGradientMaskView.layer.cornerCurve = .continuous
        bottomGradientMaskView.frame = CGRect(
            x: 0,
            y: bottomGradientView.bounds.height - screenHeight,
            width: bottomGradientView.bounds.width,
            height: screenHeight
        )
        bottomGradientView.mask = bottomGradientMaskView
    }

    private let bottomGradientMaskView = UIView()

    private func updateRootChromeVisibility(
        for navigationController: WNavigationController,
        showing viewController: UIViewController
    ) {
        guard !isMigrating, navigationController === sharedMainNavigationController else {
            return
        }
        host?.setSearchVisible(
            viewController is RootSearchViewController,
            coordinator: navigationController.transitionCoordinator
        )
        let isShowingRoot = navigationController.viewControllers.first === viewController
        agentBar.updateForNavigation(showing: viewController, isShowingRoot: isShowingRoot, in: navigationController)
        if isShowingRoot, installHomeNftSelectionToolbarIfNeeded(in: navigationController) {
            return
        }
        let provider = sideBarEdge == nil ? viewController as? any SharedBottomToolbarContentProviding : nil
        let targetPresentation: UniversalSearchFieldPresentation = viewController is RootSearchViewController
            ? .search
            : sharedBottomToolbarPresentation(isShowingRoot: isShowingRoot, provider: provider)
        searchToolbar.isHidden = false
        isNftSelectionToolbarShown = false
        updateSharedBottomToolbar(
            provider: provider,
            targetPresentation: targetPresentation,
            in: navigationController,
            coordinator: navigationController.transitionCoordinator
        )
        updateContentOverlayAppearance(for: viewController, presentation: targetPresentation,
                                       coordinator: navigationController.transitionCoordinator)
    }

    private func bindContentOverlayAppearance(to controller: UIViewController?) {
        guard overlayAppearanceController !== controller else { return }
        (overlayAppearanceController as? any ContentOverlayAppearanceProviding)?.onContentOverlayAppearanceChange = nil
        overlayAppearanceController = controller
        (controller as? any ContentOverlayAppearanceProviding)?.onContentOverlayAppearanceChange = { [weak self] animated in
            self?.refreshContentOverlayAppearance(animated: animated)
        }
    }

    private func refreshContentOverlayAppearance(animated: Bool) {
        guard overlayAppearanceTransitionID == nil else { return }
        applyContentOverlayAppearance(animated: animated)
    }

    private func applyContentOverlayAppearance(animated: Bool) {
        let provider = overlayAppearanceController as? any ContentOverlayAppearanceProviding
        func appearance(over source: UIView) -> ContentOverlayAppearance {
            let rect = source.convert(source.bounds.insetBy(dx: 10, dy: 10), to: nil)
            return provider?.contentOverlayAppearance(in: rect) ?? .standard
        }
        searchToolbar.setOverlayAppearance(
            search: appearance(over: searchToolbar.searchButtonPresentationSourceView),
            actions: appearance(over: searchToolbar.trailingButtonPresentationSourceView),
            animated: animated
        )
    }

    private func updateContentOverlayAppearance(
        for controller: UIViewController,
        presentation: UniversalSearchFieldPresentation,
        coordinator: (any UIViewControllerTransitionCoordinator)? = nil
    ) {
        let source = presentation == .sideToolbar ? controller : nil
        if overlayAppearanceTransitionID != nil, overlayAppearanceController === source { return }
        bindContentOverlayAppearance(to: source)
        let transitionID = UUID()
        overlayAppearanceTransitionID = transitionID
        if let coordinator, coordinator.isAnimated,
           coordinator.animateAlongsideTransition(in: searchToolbar, animation: { [weak self] _ in
               self?.applyContentOverlayAppearance(animated: true)
           }, completion: { [weak self] _ in
               guard let self, overlayAppearanceTransitionID == transitionID else { return }
               overlayAppearanceTransitionID = nil
               guard let top = sharedMainNavigationController?.topViewController else { return }
               bindContentOverlayAppearance(to: searchToolbar.presentation == .sideToolbar ? top : nil)
               refreshContentOverlayAppearance(animated: false)
           }) {
            return
        }
        overlayAppearanceTransitionID = nil
        refreshContentOverlayAppearance(animated: false)
    }

    /// Stands News's scroll button at the toolbar's trailing end, outside the tabs' sliding pages, so it stays in
    /// place while they page. Its glass lives in the toolbar's container and takes over from the trailing button and the
    /// Agent's bar's trailing circle as they fold into its place, looking as they do, and its chevron, above them all,
    /// grows in as their glyphs shrink away.
    func hostNewsScrollButton(_ button: AgentScrollToBottomButton?) {
        guard button !== agentBar.trailingPlaceControl else { return }
        if let previous = agentBar.trailingPlaceControl {
            previous.setGlassHost(nil)
            previous.removeFromSuperview()
        }
        agentBar.trailingPlaceControl = nil
        guard let button else { return }
        if newsScrollButtonHolder.superview == nil {
            newsScrollButtonHolder.translatesAutoresizingMaskIntoConstraints = false
            searchToolbarContainerView.addSubview(newsScrollButtonHolder)
            // Above the Agent's bar too, which the container takes later
            newsScrollButtonHolder.layer.zPosition = 1
            NSLayoutConstraint.activate([
                newsScrollButtonHolder.trailingAnchor.constraint(equalTo: searchToolbar.trailingAnchor),
                newsScrollButtonHolder.bottomAnchor.constraint(equalTo: searchToolbar.bottomAnchor),
                newsScrollButtonHolder.widthAnchor.constraint(equalToConstant: HomeToolbarLayout.buttonSize),
                newsScrollButtonHolder.heightAnchor.constraint(equalToConstant: HomeToolbarLayout.buttonSize),
            ])
        }
        button.translatesAutoresizingMaskIntoConstraints = false
        newsScrollButtonHolder.addSubview(button)
        NSLayoutConstraint.activate([
            button.topAnchor.constraint(equalTo: newsScrollButtonHolder.topAnchor),
            button.bottomAnchor.constraint(equalTo: newsScrollButtonHolder.bottomAnchor),
            button.leadingAnchor.constraint(equalTo: newsScrollButtonHolder.leadingAnchor),
            button.trailingAnchor.constraint(equalTo: newsScrollButtonHolder.trailingAnchor),
        ])
        button.setGlassHost(searchToolbar.glassContentView)
        agentBar.trailingPlaceControl = button
        updateNewsScrollButtonVisibility(at: searchToolbar.presentation)
    }

    /// News's scroll button stands in the toolbar's row, or at the foot of its column beside the content, only while it
    /// is the root tabs' toolbar
    private func updateNewsScrollButtonVisibility(at presentation: UniversalSearchFieldPresentation) {
        let isHidden = presentation != .homeToolbar && presentation != .sideToolbar
        newsScrollButtonHolder.isHidden = isHidden
        agentBar.trailingPlaceControl?.isHostHidden = isHidden
    }

    /// Folds the toolbar into its search circle for a page that keeps only the circle, or unfolds it. The gradient
    /// under the toolbar fades out and the banners leave while it is folded.
    func setSearchCircleOnly(_ isCircleOnly: Bool) {
        guard isCircleOnly != isSearchCircleOnly else { return }
        isSearchCircleOnly = isCircleOnly
        agentBar.setSearchCircleOnly(isCircleOnly)
        let isGradientShown = showsBottomGradient(for: searchToolbar.presentation)
        if isGradientShown { bottomGradientView.isHidden = false }
        let changes = { self.bottomGradientView.alpha = isGradientShown ? 1 : 0 }
        if bottomGradientView.window != nil, !UIAccessibility.isReduceMotionEnabled {
            UIView.animate(
                withDuration: rootSearchAnimationDuration,
                delay: 0,
                options: [.beginFromCurrentState, .allowUserInteraction],
                animations: changes
            )
        } else {
            changes()
        }
        refreshPromotionOverlayVisibility()
    }

    /// The top of the bottom toolbar in the window, where it rests over the safe area's bottom, or nil while the
    /// toolbar stands beside the content
    func getToolbarTopInWindow() -> CGFloat? {
        let hostView = searchToolbarHostView
        guard sideBarEdge == nil, hostView.window != nil else { return nil }
        // The toolbar rests a little lower than its container's foot over a home indicator, and higher without one
        let top = hostView.bounds.maxY - hostView.safeAreaInsets.bottom - searchToolbarContainerView.bounds.height
            + homeToolbarBottomInset(in: hostView)
        return hostView.convert(CGPoint(x: 0, y: top), to: nil).y
    }

    func updatePresentation() {
        guard let navigationController = sharedMainNavigationController,
              let viewController = navigationController.topViewController else {
            return
        }
        // Presented sheets do not change the navigation stack's toolbar.
        updateRootChromeVisibility(for: navigationController, showing: viewController)
    }

    private func updateSharedBottomToolbar(
        provider: (any SharedBottomToolbarContentProviding)?,
        targetPresentation: UniversalSearchFieldPresentation,
        in navigationController: WNavigationController,
        coordinator: (any UIViewControllerTransitionCoordinator)?
    ) {
        if let provider {
            bindSharedBottomToolbarProvider(provider, coordinator: coordinator)
        }
        let targetActions = provider?.sharedBottomToolbarActions ?? searchToolbar.compactActions

        guard searchToolbar.presentation != targetPresentation || searchToolbar.compactActions != targetActions else {
            updateSearchToolbarGeometry(for: targetPresentation)
            finishBottomChromeVisibility(at: targetPresentation)
            if targetPresentation != .compactToolbar {
                finishSharedBottomToolbarPresentation(
                    provider: provider,
                    presentation: targetPresentation
                )
            }
            return
        }

        if targetPresentation != .homeToolbar && targetPresentation != .sideToolbar {
            actionsMenuInteraction?.detach()
        }
        prepareBottomChromeVisibilityForTransition()
        navigationController.view.layoutIfNeeded()

        let applyTargetPresentation = { [self] in
            updateSearchToolbarGeometry(for: targetPresentation)
            searchToolbar.setCompactActions(targetActions)
            searchToolbar.setPresentation(targetPresentation, animated: false)
            navigationController.view.layoutIfNeeded()
            finishBottomChromeVisibility(at: targetPresentation)
            finishSharedBottomToolbarPresentation(
                provider: provider,
                presentation: targetPresentation
            )
        }
        guard let coordinator else {
            applyTargetPresentation()
            return
        }
        if coordinator.isAnimated, !coordinator.isInteractive, navigationController.isTransitionInPlace {
            swapBottomChromeInPlace(along: coordinator, changes: applyTargetPresentation)
            return
        }

        let sourcePresentation = searchToolbar.presentation
        let isPop = coordinator.viewController(forKey: .from).map {
            !navigationController.viewControllers.contains($0)
        } ?? false
        guard let transitionID = searchToolbar.preparePresentationTransition(
            to: targetPresentation,
            compactActions: targetActions,
            navigationOperation: isPop ? .pop : .push
        ) else { return }
        let keyboardAnimationID = targetPresentation == .search
            && !coordinator.isInteractive
            && universalSearchViewController?.restoresKeyboard == true
            && !searchToolbar.isEditing
            ? prepareSearchToolbarKeyboardAnimation()
            : nil
        let accepted = coordinator.animateAlongsideTransition(in: searchToolbarHostView) { [weak self, weak navigationController] _ in
            guard let self, let navigationController,
                  navigationController === sharedMainNavigationController else { return }
            guard searchToolbar.applyPreparedPresentationTransition(transitionID) else { return }
            updateSearchToolbarGeometry(for: targetPresentation)
            if targetPresentation == .search, !coordinator.isInteractive,
               universalSearchViewController?.restoresKeyboard == true {
                _ = searchToolbar.focus()
            }
            bottomGradientView.alpha = showsBottomGradient(for: targetPresentation) ? 1 : 0
            navigationController.view.layoutIfNeeded()
        } completion: { [weak self, weak navigationController] context in
            if let keyboardAnimationID {
                self?.finishSearchToolbarKeyboardAnimation(keyboardAnimationID)
            }
            guard let self, let navigationController,
                  navigationController === sharedMainNavigationController,
                  searchToolbar.finishPreparedPresentationTransition(transitionID, isCancelled: context.isCancelled) else { return }
            let finalPresentation = context.isCancelled ? sourcePresentation : targetPresentation
            updateSearchToolbarGeometry(for: finalPresentation)
            finishBottomChromeVisibility(at: finalPresentation)
            guard let topViewController = navigationController.topViewController else {
                return
            }
            synchronizeSharedBottomToolbar(
                for: topViewController,
                in: navigationController
            )
        }

        if !accepted, let keyboardAnimationID {
            finishSearchToolbarKeyboardAnimation(keyboardAnimationID)
        }
        if !accepted, searchToolbar.finishPreparedPresentationTransition(transitionID, isCancelled: false) {
            updateSearchToolbarGeometry(for: targetPresentation)
            navigationController.view.layoutIfNeeded()
            finishBottomChromeVisibility(at: targetPresentation)
            finishSharedBottomToolbarPresentation(
                provider: provider,
                presentation: targetPresentation
            )
        }
    }

    /// Swaps the toolbar and its gradient where they are, for a transition that keeps the screens in place: sliding them
    /// away with screens that stay would leave them gliding over the screen that opens. The outgoing ones fade out before
    /// the swap, as their glass then keeps showing what lies under it while that blurs, where a still image of them would
    /// keep a sharp picture of it. The incoming ones appear once what opens has mostly settled.
    private func swapBottomChromeInPlace(
        along coordinator: any UIViewControllerTransitionCoordinator,
        changes: @escaping () -> Void
    ) {
        let duration = coordinator.transitionDuration
        UIView.animate(withDuration: duration * 0.3, delay: 0, options: .curveEaseInOut) { [self] in
            bottomGradientView.alpha = 0
            searchToolbarViewportView.alpha = 0
        } completion: { [self] _ in
            // Only this swap hides the toolbar's viewport, and the changes set the gradient, so a repeated update that
            // starts another swap before this one ends still leaves both shown as the changes have them
            searchToolbarViewportView.alpha = 1
            changes()
            let gradientAlpha = bottomGradientView.alpha
            bottomGradientView.alpha = 0
            // The glass materializes in place without a bounce, as Liquid Glass with no counterpart appears
            let materializeGlass = searchToolbar.prepareGlassToMaterialize()
            UIView.animate(
                withDuration: duration * 0.28,
                delay: 0,
                usingSpringWithDamping: 1,
                initialSpringVelocity: 0,
                options: []
            ) { [self] in
                bottomGradientView.alpha = gradientAlpha
                materializeGlass()
            }
        }
    }

    private func synchronizeSharedBottomToolbar(
        for viewController: UIViewController,
        in navigationController: WNavigationController
    ) {
        let isShowingRoot = navigationController.viewControllers.first === viewController
        if isShowingRoot, installHomeNftSelectionToolbarIfNeeded(in: navigationController) {
            return
        }
        let provider = sideBarEdge == nil ? viewController as? any SharedBottomToolbarContentProviding : nil
        let targetPresentation: UniversalSearchFieldPresentation = viewController is RootSearchViewController
            ? .search
            : sharedBottomToolbarPresentation(isShowingRoot: isShowingRoot, provider: provider)
        searchToolbar.isHidden = false
        isNftSelectionToolbarShown = false
        if let provider {
            bindSharedBottomToolbarProvider(provider)
            searchToolbar.setCompactActions(provider.sharedBottomToolbarActions)
        }
        updateSearchToolbarGeometry(for: targetPresentation)
        searchToolbar.setPresentation(targetPresentation, animated: false)
        navigationController.view.layoutIfNeeded()
        finishBottomChromeVisibility(at: targetPresentation)
        finishSharedBottomToolbarPresentation(
            provider: provider,
            presentation: targetPresentation
        )
    }

    private func updateToolbarPlacement() {
        let edge = host?.searchToolbarVerticalEdge
        guard edge != sideBarEdge else { return }
        sideBarEdge = edge
        updatePromotionPlacement()
        updateViewportConstraints()
        host?.searchRootContentControllers.forEach(applyChromeInsets)
        sharedMainNavigationController?.viewControllers.forEach(applyChromeInsets)
        updatePresentation()
    }

    /// Lays out the toolbar and its gradient with the discussion column as it opens, closes, or resizes.
    func discussionColumnWidthDidChange() {
        guard searchToolbarViewportView.superview != nil else { return }
        updateTrailingColumnWidth(for: searchToolbar.presentation)
        searchToolbarHostView.layoutIfNeeded()
    }

    private func updateTrailingColumnWidth(for presentation: UniversalSearchFieldPresentation) {
        let news = sharedMainNavigationController?.viewControllers.first as? AgentNewsTabVC
        let width = presentation == .homeToolbar ? news?.discussionColumnWidth ?? 0 : 0
        guard width != trailingColumnWidth else { return }
        trailingColumnWidth = width
        updateViewportConstraints()
        bottomGradientTrailingConstraint?.constant = -width
    }

    private func updateViewportConstraints() {
        guard searchToolbarViewportView.superview != nil else { return }
        NSLayoutConstraint.deactivate(viewportHorizontalConstraints)
        let hostView = searchToolbarHostView
        viewportHorizontalConstraints = sideBarEdge == nil ? [
            searchToolbarViewportView.leadingAnchor.constraint(equalTo: hostView.safeAreaLayoutGuide.leadingAnchor),
            searchToolbarViewportView.trailingAnchor.constraint(
                equalTo: hostView.safeAreaLayoutGuide.trailingAnchor,
                constant: -trailingColumnWidth
            ),
        ] : [
            searchToolbarViewportView.leadingAnchor.constraint(equalTo: hostView.leadingAnchor),
            searchToolbarViewportView.trailingAnchor.constraint(equalTo: hostView.trailingAnchor),
        ]
        NSLayoutConstraint.activate(viewportHorizontalConstraints)
    }

    private func updateSearchToolbarGeometry(for presentation: UniversalSearchFieldPresentation) {
        updateTrailingColumnWidth(for: presentation)
        let isSideToolbar = presentation == .sideToolbar && sideBarEdge != nil
        searchToolbarSideWidthConstraint?.isActive = isSideToolbar
        searchToolbarLeadingConstraint?.isActive = !isSideToolbar
        searchToolbarTrailingConstraint?.isActive = !isSideToolbar
        searchToolbarWidthConstraint?.isActive = !isSideToolbar
        searchToolbarHeightConstraint?.constant = isSideToolbar ? searchToolbar.sideToolbarHeight : 48
        if #available(iOS 27.1, *), isSideToolbar {
            let hostView = searchToolbarHostView
            guard let buttonFrame = hostView.verticalToolbarBottomButtonFrame else { return }
            let origin = searchToolbarContainerView.convert(CGPoint(x: buttonFrame.midX, y: buttonFrame.maxY), from: hostView)
            searchToolbarCenterXConstraint?.constant = origin.x - searchToolbarContainerView.bounds.midX
            bottomBarBottomConstraint?.constant = origin.y - searchToolbarContainerView.bounds.maxY
        } else {
            let isSearch = presentation == .search
            let hostView = searchToolbarHostView
            var insets = sideBarEdge == nil ? UIEdgeInsets.zero : hostView.safeAreaInsets
            if isSearch, sideBarEdge != nil, let window = hostView.window {
                // Extend into the window's side area, preserving any additional
                // inset that the split controller reserves for its sidebar.
                let windowSafeArea = hostView.convert(window.safeAreaLayoutGuide.layoutFrame, from: window)
                insets.left = max(0, insets.left - max(0, windowSafeArea.minX - hostView.bounds.minX))
                insets.right = max(0, insets.right - max(0, hostView.bounds.maxX - windowSafeArea.maxX))
            }
            // Search rests on the home toolbar's insets and widens above a docked keyboard; so does the Agent list's
            // question field, which the toolbar carries, as far as a chat's field does there
            let isAgentEditing = agentBar.isEditing
            let shouldUseKeyboardInsets = (isSearch || isAgentEditing) && isToolbarKeyboardShown
            let sideInset: CGFloat = shouldUseKeyboardInsets ? (isSearch ? 8 : 16) : 28
            searchToolbarCenterXConstraint?.constant = (insets.left - insets.right) / 2
            searchToolbarLeadingConstraint?.constant = sideInset
            searchToolbarTrailingConstraint?.constant = -sideInset
            searchToolbarWidthConstraint?.constant = -2 * sideInset - insets.left - insets.right
            bottomBarBottomConstraint?.constant = shouldUseKeyboardInsets ? -10 : homeToolbarBottomInset
            // The toolbar is as wide on every tab as on the Agent's, where the question field lands on a chat's
            // composer at its width. Only wide screens reach it.
            let maxWidth = AgentListBottomBar.getMaximumToolbarWidth(sideInset: sideInset)
            if searchToolbarMaxWidthConstraint?.constant != maxWidth {
                searchToolbarMaxWidthConstraint?.constant = maxWidth
            }
        }
        let frame = getSideToolbarFrame(in: searchToolbarHostView)
        if #available(iOS 27.1, *), let frame, let sideTabBarFrame, let sideBarEdge {
            let hostView = searchToolbarHostView
            let region = hostView.layoutGuide(for: .bar(onEdge: sideBarEdge, extent: frame.width)).layoutFrame
            let top = max(region.minY, hostView.bounds.minY + 24)
            let bounds = CGRect(x: hostView.bounds.minX, y: top, width: hostView.bounds.width, height: max(0, frame.maxY - top))
            let offset = getSideControlOffset(frame: frame, avoiding: sideTabBarFrame, within: bounds, isOnLeftEdge: sideBarEdge == .left)
            searchToolbarDisplacementView.transform = CGAffineTransform(translationX: offset.x, y: offset.y)
        } else {
            searchToolbarDisplacementView.transform = .identity
        }
        // News's scroll button stands on the toolbar, which moves aside from the side tab bar
        newsScrollButtonHolder.transform = searchToolbarDisplacementView.transform
        if frame != lastSideToolbarFrame {
            lastSideToolbarFrame = frame
            host?.searchToolbarGeometryDidChange()
        }
    }

    func getSideToolbarFrame(in view: UIView) -> CGRect? {
        guard #available(iOS 27.1, *), sideBarEdge != nil, searchToolbar.presentation == .sideToolbar,
              let buttonFrame = searchToolbarHostView.verticalToolbarBottomButtonFrame else { return nil }
        let frame = CGRect(x: buttonFrame.minX, y: buttonFrame.maxY - searchToolbar.sideToolbarHeight,
                           width: buttonFrame.width, height: searchToolbar.sideToolbarHeight)
        return view.convert(frame, from: searchToolbarHostView)
    }

    func setSideTabBarFrame(_ frame: CGRect?, in view: UIView) {
        sideTabBarFrame = frame.map { searchToolbarHostView.convert($0, from: view) }
        updateSearchToolbarGeometry(for: searchToolbar.presentation)
    }

    private func sharedBottomToolbarPresentation(
        isShowingRoot: Bool,
        provider: (any SharedBottomToolbarContentProviding)?
    ) -> UniversalSearchFieldPresentation {
        if sideBarEdge != nil, !isShowingRoot || host?.showsRootSearchToolbar == true {
            .sideToolbar
        } else if isShowingRoot, host?.showsRootSearchToolbar == true {
            .homeToolbar
        } else if provider?.isSharedBottomToolbarEnabled == true {
            .compactToolbar
        } else {
            .empty
        }
    }

    @discardableResult
    private func installHomeNftSelectionToolbarIfNeeded(
        in navigationController: WNavigationController
    ) -> Bool {
        guard let navigator = host?.searchEditingNavigator,
              navigator.state.editingState == .selection else {
            return false
        }
        bottomGradientView.isHidden = false
        searchToolbar.isHidden = true
        navigator.installToolbar(into: navigationController.view)
        isNftSelectionToolbarShown = true
        updatePromotionOverlayVisibility(at: searchToolbar.presentation)
        return true
    }

    private func bindSharedBottomToolbarProvider(
        _ provider: any SharedBottomToolbarContentProviding,
        coordinator: (any UIViewControllerTransitionCoordinator)? = nil
    ) {
        if let previousProvider = activeSharedBottomToolbarProvider,
           (previousProvider as AnyObject) !== (provider as AnyObject) {
            previousProvider.onSharedBottomToolbarActionsChange = nil
            // The outgoing screen must not show its local controls while the
            // shared controls are still following an interactive transition.
            let deferred = coordinator?.animate(alongsideTransition: nil) { [weak self, weak previousProvider] context in
                guard !context.isCancelled,
                      let previousProvider,
                      (self?.activeSharedBottomToolbarProvider as AnyObject?) !== (previousProvider as AnyObject) else {
                    return
                }
                previousProvider.setSharedBottomToolbarHosted(false)
            } ?? false
            if !deferred {
                previousProvider.setSharedBottomToolbarHosted(false)
            }
        }
        activeSharedBottomToolbarProvider = provider
        searchToolbar.compactAccessibilityIdentifier = provider.sharedBottomToolbarSearchAccessibilityIdentifier
        provider.setSharedBottomToolbarHosted(true)
        provider.onSharedBottomToolbarActionsChange = { [weak self, weak provider] in
            guard let self, let provider,
                  (activeSharedBottomToolbarProvider as AnyObject?) === (provider as AnyObject),
                  let navigationController = sharedMainNavigationController,
                  let viewController = navigationController.topViewController,
                  viewController === (provider as AnyObject) else {
                return
            }
            applyChromeInsets(to: viewController)
            updateRootChromeVisibility(for: navigationController, showing: viewController)
        }
    }

    private func finishSharedBottomToolbarPresentation(
        provider: (any SharedBottomToolbarContentProviding)?,
        presentation: UniversalSearchFieldPresentation
    ) {
        if provider == nil {
            activeSharedBottomToolbarProvider?.onSharedBottomToolbarActionsChange = nil
            activeSharedBottomToolbarProvider?.setSharedBottomToolbarHosted(false)
            activeSharedBottomToolbarProvider = nil
            // Search restores the field id of the screen it was opened from
            if presentation != .search {
                searchToolbar.compactAccessibilityIdentifier = nil
            }
            searchToolbar.setCompactActions([])
            if presentation == .homeToolbar || presentation == .sideToolbar {
                actionsMenuInteraction?.attach(to: searchToolbar.trailingButtonView)
            } else {
                actionsMenuInteraction?.detach()
            }
        } else {
            actionsMenuInteraction?.detach()
        }
    }

    private func prepareBottomChromeVisibilityForTransition() {
        searchToolbar.isHidden = false
        bottomGradientView.isHidden = false
        bottomGradientView.alpha = showsBottomGradient(for: searchToolbar.presentation) ? 1 : 0
        // Home's banners come back once the transition settles, so a cancelled one leaves them where they were
        promotionOverlay.setVisible(false)
    }

    private func finishBottomChromeVisibility(
        at presentation: UniversalSearchFieldPresentation
    ) {
        let isVisible = showsBottomGradient(for: presentation)
        searchToolbar.isHidden = false
        bottomGradientView.alpha = isVisible ? 1 : 0
        bottomGradientView.isHidden = !isVisible
        updatePromotionOverlayVisibility(at: presentation)
        updateNewsScrollButtonVisibility(at: presentation)
    }

    /// Home's banners float only over the root tabs' full toolbar, and not on the Agent tab, whose question field and
    /// suggestions take that place, nor on News, nor over the Wallet's NFT selection or while the toolbar is rearranged
    private func updatePromotionOverlayVisibility(at presentation: UniversalSearchFieldPresentation) {
        promotionOverlay.setVisible(
            presentation == .homeToolbar && agentMorphProgress == 0 && !isSearchCircleOnly
                && !isNftSelectionToolbarShown && !isToolbarEditorDimmed
        )
    }

    /// A navigation transition hides the banners until it settles, and its settling decides on them instead
    private func refreshPromotionOverlayVisibility() {
        guard sharedMainNavigationController?.transitionCoordinator == nil else { return }
        updatePromotionOverlayVisibility(at: searchToolbar.presentation)
    }

    private func showsBottomGradient(for presentation: UniversalSearchFieldPresentation) -> Bool {
        presentation != .empty && presentation != .sideToolbar && (presentation != .homeToolbar || !isSearchCircleOnly)
    }

    func applyChromeInsets(to controller: UIViewController) {
        let identifier = ObjectIdentifier(controller)
        let previous = contentInsets[identifier].flatMap { $0.controller === controller ? $0.bottom : nil } ?? 0
        let isRoot = host?.searchRootContentControllers.contains { $0 === controller } == true
        let usesToolbar = (controller as? any SharedBottomToolbarContentProviding)?.isSharedBottomToolbarEnabled == true
        let isUnderPromotions = !isNftSelectionToolbarShown
            && host?.promotionOverlayContentControllers.contains { $0 === controller } == true
        let promotionsHeight = isUnderPromotions ? promotionOverlay.reservedHeight : 0
        let bottom: CGFloat = sideBarEdge == nil && (isRoot || usesToolbar) ? rootBottomChromeHeight + promotionsHeight : 0
        if bottom != previous {
            controller.additionalSafeAreaInsets.bottom += bottom - previous
        }
        contentInsets[identifier] = ContentInset(controller: controller, bottom: bottom)
    }

    /// The toolbar's top, for the toasts of a screen it stands over, as the Agent's rest above its field: a screen of
    /// the main navigation while the toolbar shows at the bottom, not one in a sheet over it
    func findToastBoundary(for container: UIView) -> UILayoutGuide? {
        let hostView = searchToolbarHostView
        guard sideBarEdge == nil, searchToolbar.presentation != .empty, container.isDescendant(of: hostView),
              searchToolbarViewportView.window != nil, !searchToolbarViewportView.isHidden, searchToolbarViewportView.alpha > 0.01
        else { return nil }
        let toolbarTop = searchToolbar.convert(searchToolbar.bounds, to: nil).minY
        return toolbarTop < container.convert(container.bounds, to: nil).maxY ? toastBoundary : nil
    }

    func removeChrome(from controller: UIViewController) {
        if let inset = contentInsets.removeValue(forKey: ObjectIdentifier(controller)) {
            controller.additionalSafeAreaInsets.bottom -= inset.bottom
        }
    }

    private func configureBottomBar() {
        searchToolbar.bottomHitAreaExtension = 12
        searchToolbar.actionsAccessibilityLabel = lang("Actions")
        searchToolbar.closeAccessibilityLabel = lang("Close")
        searchToolbar.setPresentation(.homeToolbar, animated: false)
        searchToolbar.onActivate = { [weak self] in
            self?.openSearch()
        }
        searchToolbar.onCloseTap = { [weak self] in
            self?.closeSearch()
        }
        searchToolbar.onEditingChange = { [weak self] isEditing in
            self?.updateToolbarKeyboardFocus(isEditing: isEditing)
        }
        searchToolbar.onTextChange = { [weak self] text in
            guard let self, isSearchVisible, let search = universalSearchViewController else { return }
            search.fieldConfiguration.text = text
            search.updateQuery(text)
        }
        searchToolbar.onReturn = { [weak self] _ in
            guard let self else { return }
            if universalSearchViewController?.selectPreselectedItem() != true {
                searchToolbar.endEditing()
            }
        }
        searchToolbar.onToolbarActionTap = { [weak self] id in
            self?.activeSharedBottomToolbarProvider?.performSharedBottomToolbarAction(id: id)
        }
        searchToolbar.onAccountsTap = {
            AppActions.showSettings(section: nil)
        }
        searchToolbar.onHomeItemTap = { [weak self] item in
            guard let action = SplitHomeActionItem(toolbarItem: item) else { return }
            let accountContext = AccountContext(source: .current)
            if action == .scan {
                AppActions.scanAndHandleQR(accountContext: accountContext, sourceViewProvider: { [weak self] in
                    self?.searchToolbar.getHomeItemZoomSourceView(for: .scan)
                })
            } else {
                action.perform(accountContext: accountContext)
            }
        }
        searchToolbar.addGestureRecognizer(toolbarEditor.holdRecognizer)
        let accountsInteraction = ContextMenuInteraction(triggers: [.longPress]) { sourceView in
            SwitchAccountMenu.makeConfiguration(sourceView: sourceView)
        }
        accountsInteraction.attach(to: searchToolbar.accountsButton)
        accountsMenuInteraction = accountsInteraction

        let interaction = ContextMenuInteraction(
            triggers: [.tap, .longPress],
            presentationMode: .zoomSheetOrPopover,
            longPressDuration: 0.25,
            sourcePortal: ContextMenuSourcePortal(
                mask: .roundedAttachmentRect(cornerRadius: 24, cornerCurve: .continuous)
            ),
            activationViewProvider: { [weak searchToolbar] _ in
                searchToolbar?.trailingButtonPresentationSourceView
            },
            onWillPresent: { [weak self] in
                self?.installActionDragTracker()
            },
            onDidDismiss: { [weak self] in
                self?.hideActionDragHint()
                self?.removeActionDragTrackerIfIdle()
            }
        ) { [weak self] _ in
            self?.makeActionsMenuConfiguration()
        }
        interaction.attach(to: searchToolbar.trailingButtonView)
        actionsMenuInteraction = interaction
    }

    private func prepareSearchToolbarKeyboardAnimation() -> UUID {
        let hostView = searchToolbarHostView
        let animationID = UUID()
        searchToolbarKeyboardAnimationID = animationID
        // The live guide can move before UIKit posts the keyboard notification.
        // Pin the starting position before becoming first responder.
        searchToolbarKeyboardConstraint?.constant = (searchToolbarContainerView.layer.presentation()?.frame.maxY
            ?? searchToolbarContainerView.frame.maxY) - hostView.safeAreaLayoutGuide.layoutFrame.maxY
        searchToolbarKeyboardConstraint?.isActive = true
        return animationID
    }

    private func finishSearchToolbarKeyboardAnimation(_ animationID: UUID) {
        guard searchToolbarKeyboardAnimationID == animationID else { return }
        searchToolbarKeyboardAnimationID = nil
        // Keep unfocused Search at the bottom even if another field owns the keyboard.
        UIView.performWithoutAnimation {
            searchToolbarKeyboardConstraint?.constant = 0
            searchToolbarKeyboardConstraint?.isActive = !isToolbarEditing
            searchToolbarHostView.layoutIfNeeded()
        }
    }

    private func updateToolbarKeyboardFocus(isEditing: Bool) {
        let hostView = searchToolbarHostView
        let overlap = isEditing
            ? max(0, hostView.safeAreaLayoutGuide.layoutFrame.maxY - hostView.keyboardLayoutGuide.layoutFrame.minY)
            : 0
        // Responder transfers need not change the keyboard frame or send a notification.
        animateToolbarKeyboard(overlap: overlap, duration: 0.25, options: .curveEaseInOut)
    }

    @objc private func updateToolbarKeyboard(_ notification: Notification) {
        let hostView = searchToolbarHostView
        let overlap: CGFloat
        if !isToolbarEditing || notification.name == UIResponder.keyboardWillHideNotification {
            overlap = 0
        } else {
            guard let window = hostView.window,
                  let keyboardFrame = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
            let frameInWindow = window.convert(keyboardFrame, from: window.screen.coordinateSpace)
            let frame = hostView.convert(frameInWindow, from: window)
            let isDocked = frameInWindow.maxY >= window.bounds.maxY
                && frameInWindow.width >= window.bounds.width - 1
                && frame.intersects(hostView.bounds)
            overlap = isDocked
                ? max(0, hostView.bounds.maxY - frame.minY - hostView.safeAreaInsets.bottom)
                : 0
        }
        let duration = notification.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey]
            as? TimeInterval ?? 0.25
        let curve = notification.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey]
            as? UInt ?? UInt(UIView.AnimationCurve.easeInOut.rawValue)
        animateToolbarKeyboard(overlap: overlap, duration: duration, options: UIView.AnimationOptions(rawValue: curve << 16))
    }

    private func animateToolbarKeyboard(overlap: CGFloat, duration: TimeInterval, options: UIView.AnimationOptions) {
        let hostView = searchToolbarHostView
        guard let constraint = searchToolbarKeyboardConstraint else { return }
        let isKeyboardShown = overlap > 0
        guard !constraint.isActive || constraint.constant != -overlap
            || isKeyboardShown != isToolbarKeyboardShown else { return }
        let animationID = UUID()
        searchToolbarKeyboardAnimationID = animationID
        if !constraint.isActive {
            // Keep the live guide from consuming the keyboard's animation delta.
            constraint.constant = (searchToolbarContainerView.layer.presentation()?.frame.maxY
                ?? searchToolbarContainerView.frame.maxY) - hostView.safeAreaLayoutGuide.layoutFrame.maxY
            constraint.isActive = true
        }
        hostView.layoutIfNeeded()
        constraint.constant = -overlap
        isToolbarKeyboardShown = isKeyboardShown
        updateSearchToolbarGeometry(for: searchToolbar.presentation)
        UIView.animate(
            withDuration: duration,
            delay: 0,
            options: [options, .beginFromCurrentState, .allowUserInteraction, .overrideInheritedDuration, .overrideInheritedCurve]
        ) {
            hostView.layoutIfNeeded()
        } completion: { [weak self] _ in
            self?.finishSearchToolbarKeyboardAnimation(animationID)
        }
    }

    private func installSearchToolbar() {
        let container = searchToolbarContainerView
        searchToolbar.transitionViewportView = searchToolbarViewportView
        searchToolbarViewportView.clipsToBounds = true
        searchToolbarViewportView.addSubview(container)
        let placement = searchToolbarDisplacementView
        placement.translatesAutoresizingMaskIntoConstraints = false
        // Asks the toolbar, as the container does, so the glass it hosts takes touches past its bounds, such as the
        // Agent list's recording cross above the field
        placement.shouldAcceptTouchesOutside = true
        container.addSubview(placement)
        searchToolbar.translatesAutoresizingMaskIntoConstraints = false
        placement.addSubview(searchToolbar)
        searchToolbar.addLayoutGuide(toastBoundary)
        NSLayoutConstraint.activate([
            toastBoundary.topAnchor.constraint(equalTo: searchToolbar.topAnchor),
            toastBoundary.leadingAnchor.constraint(equalTo: searchToolbar.leadingAnchor),
            toastBoundary.trailingAnchor.constraint(equalTo: searchToolbar.trailingAnchor),
            toastBoundary.bottomAnchor.constraint(equalTo: searchToolbar.bottomAnchor),
            searchToolbar.leadingAnchor.constraint(equalTo: placement.leadingAnchor),
            searchToolbar.trailingAnchor.constraint(equalTo: placement.trailingAnchor),
            searchToolbar.topAnchor.constraint(equalTo: placement.topAnchor),
            searchToolbar.bottomAnchor.constraint(equalTo: placement.bottomAnchor),
        ])
        // Viewport placement and presentation insets already account for the split
        // panel. Do not inset Search again for Duo's side toolbar area.
        let leading = placement.leadingAnchor.constraint(greaterThanOrEqualTo: container.leadingAnchor, constant: 28)
        let trailing = placement.trailingAnchor.constraint(lessThanOrEqualTo: container.trailingAnchor, constant: -28)
        let width = placement.widthAnchor.constraint(equalTo: container.widthAnchor, constant: -56)
        width.priority = .defaultHigh
        let bottom = placement.bottomAnchor.constraint(equalTo: container.bottomAnchor, constant: homeToolbarBottomInset)
        let center = placement.centerXAnchor.constraint(equalTo: container.centerXAnchor)
        let height = placement.heightAnchor.constraint(equalToConstant: 48)
        searchToolbarCenterXConstraint = center
        searchToolbarHeightConstraint = height
        searchToolbarSideWidthConstraint = placement.widthAnchor.constraint(equalToConstant: 48)
        let maxWidth = placement.widthAnchor.constraint(
            lessThanOrEqualToConstant: AgentListBottomBar.getMaximumToolbarWidth(sideInset: 28)
        )
        searchToolbarMaxWidthConstraint = maxWidth
        NSLayoutConstraint.activate([
            leading, trailing, width, bottom, center, height, maxWidth,
        ])
        searchToolbarLeadingConstraint = leading
        searchToolbarTrailingConstraint = trailing
        searchToolbarWidthConstraint = width
        bottomBarBottomConstraint = bottom
    }

    private func makeActionsMenuConfiguration() -> ContextMenuConfiguration {
        guard let account = AccountStore.account else {
            return ContextMenuConfiguration(
                rootPage: ContextMenuPage(items: []),
                backdrop: .none
            )
        }
        let accountContext = AccountContext(accountId: account.id)
        let maximumWidth = traitCollection.horizontalSizeClass == .compact
            ? rootActionMenuMaximumCompactWidth
            : rootActionMenuWidth
        let availableItems = Set(SplitHomeActionItem.availableItems(for: account))
        var actions = ToolbarSettings.configuration().actionsOrder
            .compactMap(SplitHomeActionItem.init(toolbarItem:))
            .filter(availableItems.contains)
        var page = ContextMenuPage(
            items: actions.map { actionMenuItem($0, accountContext: accountContext) },
            layout: .grid(ContextMenuGridLayout(
                columns: 3,
                contentInsets: UIEdgeInsets(top: 48, left: 20, bottom: 20, right: 20),
                highlightInsets: UIEdgeInsets(top: -7, left: 4, bottom: 15, right: 4),
                highlightCornerRadius: 24
            ))
        )
        // A held action lifts: it takes another's place in the menu, or leaves the menu for the toolbar
        page.onReorder = { [weak self] sourceIndex, destinationIndex in
            actions.insert(actions.remove(at: sourceIndex), at: destinationIndex)
            self?.storeActionsOrder(actions)
        }
        page.rowDrag = ContextMenuRowDrag(
            onLift: { [weak self] lift in
                self?.showActionDragHint(above: lift.pageFrameInWindow)
            },
            onDrop: { [weak self] in
                self?.hideActionDragHint()
            },
            onExit: { [weak self] lift in
                guard let self, actions.indices.contains(lift.index) else { return false }
                return beginActionDrag(actions[lift.index], lift: lift)
            },
            // On the iPad the menu stands apart from the toolbar, and on the iPhone Duo the toolbar stands at the side,
            // so a held action reaches out of any side of the menu there
            exitEdges: traitCollection.horizontalSizeClass == .regular || sideBarEdge != nil ? .all : .top
        )

        return ContextMenuConfiguration(
            rootPage: page,
            backdrop: .none,
            // On the iPad the menu stands over the button with an arrow at it
            popoverPointsAtSource: true,
            style: ContextMenuStyle(
                minWidth: rootActionMenuWidth,
                maxWidth: maximumWidth,
                verticalPlacementBehavior: .screenBottom,
                panelCornerRadius: 54,
                screenInsets: UIEdgeInsets(top: 8, left: 8, bottom: 8, right: 8)
            ),
            sheetNavigationControllerProvider: { menu in
                menu.navigationItem.hidesBackButton = true
                if #available(iOS 26.0, *) {
                    return ActionMenuNavigationController(rootViewController: menu)
                }
                return UINavigationController(rootViewController: menu)
            }
        )
    }

    private func actionMenuItem(
        _ item: SplitHomeActionItem,
        accountContext: AccountContext
    ) -> ContextMenuItem {
        let handsOffSheet: Bool
        if #available(iOS 26.0, *), traitCollection.horizontalSizeClass == .compact {
            handsOffSheet = true
        } else {
            handsOffSheet = false
        }
        return .custom(
            .swiftUI(
                sizing: .fixed(height: rootActionMenuItemHeight),
                interaction: .selectable(dismissesMenu: !handsOffSheet) {
                    if #available(iOS 26.0, *), handsOffSheet,
                       let host = topViewController() as? ActionMenuNavigationController {
                        host.perform(item, accountContext: accountContext)
                    } else {
                        item.perform(accountContext: accountContext)
                    }
                }
            ) { _ in
                ActionMenuItem(item: item)
            }
        )
    }

    // MARK: - Dragging an action to the toolbar

    private func installActionDragTracker() {
        guard actionDragTracker.view == nil, let window = searchToolbar.window else { return }
        window.addGestureRecognizer(actionDragTracker)
    }

    private func removeActionDragTrackerIfIdle() {
        guard !toolbarEditor.isDragging else { return }
        actionDragTracker.onMove = nil
        actionDragTracker.onEnd = nil
        actionDragTracker.view?.removeGestureRecognizer(actionDragTracker)
    }

    private func showActionDragHint(above frame: CGRect) {
        guard actionDragHint == nil, canEditToolbar, let window = searchToolbar.window else { return }
        let hint = HomeToolbarDragHintView(text: lang("Drag here to add to the toolbar"))
        hint.show(in: window, above: frame)
        actionDragHint = hint
    }

    private func hideActionDragHint() {
        actionDragHint?.hide()
        actionDragHint = nil
    }

    /// The finger carried `action` out of the actions menu: the menu closes and the toolbar's editor takes the drag
    private func beginActionDrag(_ action: SplitHomeActionItem, lift: ContextMenuRowLift) -> Bool {
        guard canEditCardRow, actionDragTracker.trackedTouch != nil else { return false }
        let rowView = lift.rowView
        let tileSize = ActionMenuTileView.size
        let tileFrame = rowView.convert(
            CGRect(x: rowView.bounds.midX - tileSize / 2, y: (72 - tileSize) / 2, width: tileSize, height: tileSize),
            to: nil
        )
        guard toolbarEditor.beginExternalDrag(
            item: action.toolbarItem,
            standIn: ActionMenuTileView(item: action.toolbarItem),
            frame: tileFrame,
            cornerRadius: ActionMenuTileView.getCornerRadius(width: tileSize),
            touch: lift.locationInWindow
        ) else { return false }
        rowView.isHidden = true
        hideActionDragHint()
        actionDragTracker.onMove = { [weak self] point in
            self?.toolbarEditor.moveDrag(to: point)
        }
        actionDragTracker.onEnd = { [weak self] point, isCancelled in
            guard let self else { return }
            if isCancelled {
                toolbarEditor.cancel()
            } else {
                toolbarEditor.endDrag(at: point)
            }
            removeActionDragTrackerIfIdle()
        }
        actionsMenuInteraction?.dismiss()
        return true
    }

    /// Stores the menu's order of the actions it shows; the actions the account cannot use keep their places
    private func storeActionsOrder(_ actions: [SplitHomeActionItem]) {
        var configuration = ToolbarSettings.configuration()
        var shown = actions.map(\.toolbarItem)[...]
        let shownItems = Set(shown)
        configuration.actionsOrder = configuration.actionsOrder.map { shownItems.contains($0) ? shown.removeFirst() : $0 }
        ToolbarSettings.setConfiguration(configuration)
    }

    func showSearch(query: String) {
        pendingSystemQuery = query
        fulfillSystemSearch()
    }

    private func fulfillSystemSearch() {
        guard let query = pendingSystemQuery, !isMigrating,
              let navigationController = sharedMainNavigationController else { return }
        // A full-screen presentation can detach the navigation view from its
        // window. Its controller ancestry still identifies the presenting root.
        var root: UIViewController = navigationController
        while let parent = root.parent { root = parent }
        if let presented = root.presentedViewController {
            if presented.isBeingPresented || presented.isBeingDismissed,
               let coordinator = presented.transitionCoordinator,
               coordinator.animate(alongsideTransition: nil, completion: { [weak self] _ in
                   Task { @MainActor [weak self] in self?.fulfillSystemSearch() }
               }) { return }
            root.dismiss(animated: true) { [weak self] in self?.fulfillSystemSearch() }
            return
        }
        if let coordinator = navigationController.transitionCoordinator,
           coordinator.animate(alongsideTransition: nil, completion: { [weak self] _ in
               Task { @MainActor [weak self] in self?.fulfillSystemSearch() }
           }) { return }
        if let sheet = root.descendantViewController(of: MinimizableSheetContainerViewController.self)?.sheetController,
           sheet.state == .expanded {
            sheet.minimize(animated: false)
        }
        pendingSystemQuery = nil
        if let search = universalSearchViewController,
           navigationController.viewControllers.contains(where: { $0 === search }) {
            search.expirationTask?.cancel()
            search.returnDeadline = nil
            search.restoresKeyboard = false
            search.fieldConfiguration.text = query
            search.fieldConfiguration.autocomplete = nil
            search.updateQuery(query)
            navigationController.popToViewController(search, animated: false)
            searchToolbar.configuration = search.fieldConfiguration
            searchToolbar.endEditing()
            searchDidReturn(search)
        } else {
            openSearch(initialQuery: query, focusKeyboard: false)
        }
    }

    func openSearch() {
        guard sharedMainNavigationController?.transitionCoordinator == nil else { return }
        openSearch(initialQuery: "", focusKeyboard: true, scope: host?.searchScope ?? .everything)
    }

    /// A query from outside the app, such as Spotlight's, searches everything
    private func openSearch(initialQuery: String, focusKeyboard: Bool, scope: RootSearchScope = .everything) {
        guard !isMigrating, !isSearchVisible,
              sharedMainNavigationController?.presentedViewController == nil,
              let navigationController = sharedMainNavigationController else { return }
        discardSearch()
        var configuration = searchToolbar.configuration
        configuration.text = initialQuery
        configuration.autocomplete = nil
        if case .tab(let id) = scope, let tabSearch = AppTabAddons.addon(for: id)?.search {
            configuration.placeholder = tabSearch.placeholder()
            configuration.shortPlaceholder = nil
        }
        let search = RootSearchViewController(configuration: configuration, scope: scope)
        search.restoresKeyboard = focusKeyboard
        search.fieldAccessibilityIdentifier = searchToolbar.compactAccessibilityIdentifier
        if scope == .everything {
            search.screen.onClose = { [weak self] in self?.closeSearch() }
            search.session.onSelectRoute = { [weak self] route in
                self?.handleUniversalSearchRoute(route)
            }
            search.session.onAutocompleteChange = { [weak self, weak search] autocomplete in
                guard let self, let search else { return }
                search.fieldConfiguration.autocomplete = autocomplete
                if isSearchVisible, searchToolbar.presentation == .search {
                    searchToolbar.configuration = search.fieldConfiguration
                }
            }
        }
        search.onAppear = { [weak self, weak search] in
            guard let self, let search, universalSearchViewController === search else { return }
            searchDidReturn(search)
        }
        universalSearchViewController = search
        actionsMenuInteraction?.detach()
        search.start(initialQuery: initialQuery)
        navigationController.withCrossfade(
            duration: rootSearchAnimationDuration,
            keepingAboveTransition: [bottomGradientView, searchToolbarViewportView]
        ) {
            navigationController.pushViewController(search, animated: true)
        }
    }

    /// Leaves universal search for the tab's own search of the query, which lists every match, on that tab
    private func showTabSearch(tabID: AppTabId, query: String) {
        guard AppTabManager.shared.isAvailable(tabID) else { return }
        discardSearch()
        currentRootContainerRouter().showTab(tabID, popToRoot: true)
        openSearch(initialQuery: query, focusKeyboard: false, scope: .tab(tabID))
    }

    func closeSearch() {
        guard let search = universalSearchViewController,
              let navigationController = sharedMainNavigationController else { return }
        guard !isClosingSearch else { return }
        if let coordinator = navigationController.transitionCoordinator {
            isClosingSearch = true
            coordinator.animate(alongsideTransition: nil) { [weak self] _ in
                Task { @MainActor [weak self] in
                    self?.isClosingSearch = false
                    self?.closeSearch()
                }
            }
            return
        }
        guard navigationController.topViewController === search else {
            discardSearch()
            return
        }
        isClosingSearch = true
        search.stop()
        searchToolbar.endEditing()
        navigationController.withCrossfade(
            duration: rootSearchAnimationDuration,
            keepingAboveTransition: [bottomGradientView, searchToolbarViewportView]
        ) {
            _ = navigationController.popViewController(animated: true)
        }
    }

    private func searchNavigationWillShow(_ viewController: UIViewController, in navigationController: WNavigationController) {
        guard !isMigrating, let search = universalSearchViewController else { return }
        if viewController === search {
            searchToolbar.configuration = search.fieldConfiguration
            searchToolbar.compactAccessibilityIdentifier = search.fieldAccessibilityIdentifier
        } else if navigationController.transitionCoordinator?.viewController(forKey: .from) === search {
            if searchToolbar.isEditing { search.restoresKeyboard = true }
            searchToolbar.endEditing()
        }
    }

    private func searchNavigationDidShow(_ viewController: UIViewController) {
        guard !isMigrating, let search = universalSearchViewController,
              let navigationController = sharedMainNavigationController else { return }
        if viewController !== search { clearSharedSearchField(leaving: search) }
        if !navigationController.viewControllers.contains(where: { $0 === search }) {
            search.stop()
            universalSearchViewController = nil
            searchSheetObservation?.invalidate()
            searchSheetObservation = nil
            isClosingSearch = false
        } else if viewController === search {
            if isSearchCoveredByPresentation {
                expireSearchIfNeeded(search)
            } else {
                searchDidReturn(search)
            }
        } else if search.returnDeadline == nil {
            retainSearchForReturn(search)
        } else {
            expireSearchIfNeeded(search)
        }
    }

    private func clearSharedSearchField(leaving search: RootSearchViewController) {
        var configuration = searchToolbar.configuration
        configuration.text = ""
        configuration.autocomplete = nil
        // A tab's own search names what it searches in its placeholder, so leaving it brings the toolbar's own back.
        // Any other search took the toolbar's placeholders and leaves them as they are.
        if search.tabSearch != nil {
            configuration.placeholder = Self.searchPlaceholder
            configuration.shortPlaceholder = Self.searchShortPlaceholder
        }
        searchToolbar.configuration = configuration
    }

    private func searchDidReturn(_ search: RootSearchViewController) {
        guard !isMigrating, isSearchVisible, !isClosingSearch, !isSearchCoveredByPresentation else { return }
        search.expirationTask?.cancel()
        search.expirationTask = nil
        search.returnDeadline = nil
        searchToolbar.configuration = search.fieldConfiguration
        searchToolbar.compactAccessibilityIdentifier = search.fieldAccessibilityIdentifier
        if search.restoresKeyboard { _ = searchToolbar.focus() }
    }

    private func retainSearchForReturn(_ search: RootSearchViewController) {
        guard universalSearchViewController === search, search.returnDeadline == nil else { return }
        let deadline = ContinuousClock.now.advanced(by: .seconds(10))
        search.returnDeadline = deadline
        search.expirationTask = Task { [weak self, weak search] in
            do { try await ContinuousClock().sleep(until: deadline) } catch { return }
            guard let self, let search else { return }
            expireSearchIfNeeded(search)
        }
    }

    private var isSearchCoveredByPresentation: Bool {
        let root = sharedMainNavigationController?.view.window?.rootViewController
        return root?.presentedViewController != nil
            || root?.descendantViewController(of: MinimizableSheetContainerViewController.self)?.sheetController.state == .expanded
    }

    func expireSearchIfNeeded(_ search: RootSearchViewController) {
        guard !isMigrating, universalSearchViewController === search,
              let deadline = search.returnDeadline, ContinuousClock.now >= deadline,
              let navigationController = sharedMainNavigationController else { return }
        let coveredByPresentation = isSearchCoveredByPresentation
        guard !isSearchVisible || coveredByPresentation else { return }
        // UIKit can defer a newly installed navigation stack's appearance until
        // its covering modal goes away. That must not suspend Search's deadline.
        if !coveredByPresentation, let coordinator = navigationController.transitionCoordinator {
            coordinator.animate(alongsideTransition: nil) { [weak self, weak search] _ in
                Task { @MainActor [weak self, weak search] in
                    guard let self, let search else { return }
                    expireSearchIfNeeded(search)
                }
            }
            return
        }
        discardSearch()
    }

    private func trackSearchPresentation(_ search: RootSearchViewController) {
        if isSearchCoveredByPresentation { retainSearchForReturn(search) }
        if let controller = sharedMainNavigationController?.view.window?.rootViewController?
            .descendantViewController(of: MinimizableSheetContainerViewController.self)?.sheetController {
            searchSheetObservation?.invalidate()
            searchSheetObservation = controller.addObserver(options: .stateChanges) { [weak self, weak search] event in
                guard let self, let search, universalSearchViewController === search,
                      case let .stateDidChange(change) = event else { return }
                if change.toState == .expanded {
                    retainSearchForReturn(search)
                } else if isSearchVisible {
                    searchDidReturn(search)
                }
            }
        }
    }

    private func handleUniversalSearchRoute(_ route: UniversalSearchFeatureRoute) {
        guard isSearchVisible, !isClosingSearch,
              sharedMainNavigationController?.transitionCoordinator == nil,
              let search = universalSearchViewController else { return }
        search.expirationTask?.cancel()
        search.returnDeadline = nil
        search.restoresKeyboard = searchToolbar.isEditing
        searchToolbar.endEditing()
        switch route {
        case .walletAction(let action):
            let context = AccountContext(source: .current)
            switch action {
            case .fund: AppActions.showReceive(accountContext: context, chain: nil)
            case .send: AppActions.showSend(accountContext: context, prefilledValues: .init())
            case .earn: AppActions.showEarn(accountContext: context, tokenId: nil)
            case .buyWithCard: AppActions.showBuyWithCard(accountContext: context, chain: nil, push: nil)
            case .sell: AppActions.showSell(accountContext: context, tokenId: nil)
            case .scan: AppActions.scanAndHandleQR(accountContext: context)
            case .swap:
                Task {
                    await AppActions.showSwap(accountContext: context, defaultSellingToken: nil,
                                              defaultBuyingToken: nil, defaultSellingAmount: nil, push: nil)
                    if self.universalSearchViewController === search {
                        self.trackSearchPresentation(search)
                    }
                }
            }

        case .settings(let section):
            AppActions.showSettings(section: section)

        case .token(let accountID, let token):
            AppActions.showToken(
                accountSource: .accountId(accountID),
                token: token,
                isInModal: false
            )

        case .collectible(let accountID, let nft):
            AppActions.showNft(
                accountContext: AccountContext(accountId: accountID),
                nft: nft,
                isExpanded: true
            )

        case .collection(let accountID, let collection):
            let filter = NftCollectionFilter.collection(collection)
            AppActions.showAssets(
                accountSource: .accountId(accountID),
                selectedTab: .nftCollectionFilter(filter),
                collectionsFilter: filter
            )

        case .application(let url, let title, let opensExternally):
            if opensExternally {
                UIApplication.shared.open(url)
            } else {
                AppActions.openInBrowser(
                    url,
                    title: title,
                    injectDappConnect: true
                )
            }

        case .futuresMarket(let accountID, let assetID):
            AppActions.showPerpsMarket(accountId: accountID, assetId: assetID)

        case .addon(let action):
            AddonActions.perform(action)

        case .tabSearch(let tabID, let query):
            showTabSearch(tabID: tabID, query: query)

        case .wallet(let account):
            Task {
                do {
                    _ = try await AccountStore.activateAccount(accountId: account.id)
                    self.discardSearch()
                    AppActions.showHome(popToRoot: true)
                } catch {
                    AppActions.showError(error: error)
                }
            }

        case .externalWallet(let network, let addressOrDomainByChain):
            AppActions.showTemporaryViewAccount(
                network: network,
                addressOrDomainByChain: addressOrDomainByChain
            )

        case .agent(let query, let entryPoint):
            AppActions.showAgent(
                query: query,
                entryPoint: query.map { _ in entryPoint }
            )

        case .agentSupport:
            Task { @MainActor [weak self, weak search] in
                guard await AgentSearchProvider.isSupportAvailable(),
                      let self, let search, self.universalSearchViewController === search,
                      self.isSearchVisible, !self.isClosingSearch else { return }
                AppActions.showAgentSupportRequest()
            }

        case .agentThread(let thread):
            sharedMainNavigationController?.pushViewController(
                AgentEntryPoint.makeRootViewController(thread: thread),
                animated: true
            )

        case .website(let url, let title):
            AppActions.openInBrowser(
                url,
                title: title,
                injectDappConnect: true,
                historyTag: "explore"
            )

        case .google(let query):
            guard let url = UniversalSearchWebIntent.googleSearchURL(for: query) else { return }
            AppActions.openInBrowser(
                url,
                title: nil,
                injectDappConnect: false,
                historyTag: "explore"
            )
        }
        trackSearchPresentation(search)
    }

    private func installBottomBar() {
        bottomGradientView.translatesAutoresizingMaskIntoConstraints = false
        bottomGradientView.toolbarView = searchToolbar
        let toolbarHostView = searchToolbarHostView
        toolbarHostView.addSubview(bottomGradientView)
        searchToolbarViewportView.translatesAutoresizingMaskIntoConstraints = false
        toolbarHostView.addSubview(searchToolbarViewportView)
        // Keep keyboard movement separate from the field's navigation morph.
        searchToolbarContainerView.translatesAutoresizingMaskIntoConstraints = false
        searchToolbarContainerView.shouldAcceptTouchesOutside = true
        let keyboardConstraint = searchToolbarContainerView.bottomAnchor.constraint(
            equalTo: toolbarHostView.safeAreaLayoutGuide.bottomAnchor
        )
        searchToolbarKeyboardConstraint = keyboardConstraint
        let keyboardGuideConstraint = searchToolbarContainerView.bottomAnchor.constraint(
            equalTo: toolbarHostView.keyboardLayoutGuide.topAnchor
        )
        // Only a focused Search follows the guide; other fields must not lift this toolbar.
        keyboardGuideConstraint.priority = UILayoutPriority(999)
        for name in [UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardWillHideNotification] {
            NotificationCenter.default.addObserver(
                self,
                selector: #selector(updateToolbarKeyboard(_:)),
                name: name,
                object: nil
            )
        }
        let bottomGradientTrailingConstraint = bottomGradientView.trailingAnchor.constraint(
            equalTo: toolbarHostView.safeAreaLayoutGuide.trailingAnchor,
            constant: -trailingColumnWidth
        )
        self.bottomGradientTrailingConstraint = bottomGradientTrailingConstraint
        hostConstraints = [
            // A split secondary can span the window behind the sidebar. Its safe
            // area identifies the actual content panel in both split behaviors.
            searchToolbarViewportView.topAnchor.constraint(equalTo: toolbarHostView.topAnchor),
            searchToolbarViewportView.bottomAnchor.constraint(equalTo: toolbarHostView.bottomAnchor),
            searchToolbarContainerView.leadingAnchor.constraint(equalTo: searchToolbarViewportView.leadingAnchor),
            searchToolbarContainerView.trailingAnchor.constraint(equalTo: searchToolbarViewportView.trailingAnchor),
            keyboardConstraint,
            keyboardGuideConstraint,
            searchToolbarContainerView.heightAnchor.constraint(equalToConstant: 48),
            bottomGradientView.leadingAnchor.constraint(equalTo: toolbarHostView.safeAreaLayoutGuide.leadingAnchor),
            bottomGradientTrailingConstraint,
            bottomGradientView.bottomAnchor.constraint(equalTo: toolbarHostView.bottomAnchor),
            bottomGradientView.heightAnchor.constraint(equalToConstant: rootBottomGradientHeight),
        ]
        promotionOverlay.onReservedHeightChange = { [weak self] in
            guard let self else { return }
            host?.searchRootContentControllers.forEach(applyChromeInsets)
        }
        hostConstraints += promotionOverlay.install(
            in: searchToolbarViewportView,
            below: searchToolbarContainerView,
            above: searchToolbar
        )
        NSLayoutConstraint.activate(hostConstraints)
        updateViewportConstraints()
    }
}

extension RootSearchToolbarController: HomeToolbarEditorHost {
    var toolbarEditorConfiguration: HomeToolbarConfiguration { ToolbarSettings.configuration() }

    func getToolbarEditorDisplayedConfiguration(_ configuration: HomeToolbarConfiguration) -> HomeToolbarConfiguration {
        let configuration = host?.isToolbarAccountsShown == false ? configuration.hiding([.accounts]) : configuration
        guard let account = AccountStore.account else { return configuration }
        let availableItems = Set(SplitHomeActionItem.availableItems(for: account).map(\.toolbarItem))
        return configuration.hiding(Set(HomeToolbarItem.actionItems).subtracting(availableItems))
    }

    func commitToolbarEditorConfiguration(_ configuration: HomeToolbarConfiguration) {
        ToolbarSettings.setConfiguration(configuration)
    }

    /// The Agent tab's bar stands where the toolbar is, and on News the toolbar is folded into its search circle, so
    /// there only the top bar is rearranged
    var canEditToolbar: Bool {
        let isSideToolbar = searchToolbar.presentation == .sideToolbar && canEditCardRow
        return (canEditTopBar || isSideToolbar) && agentMorphProgress == 0 && !isSearchCircleOnly
    }

    var canEditTopBar: Bool {
        searchToolbar.presentation == .homeToolbar && sideBarEdge == nil && canEditCardRow
    }

    /// On the home the row under the card is rearranged with the toolbar a row at the bottom or a column at the side,
    /// as on the iPhone Duo
    var canEditCardRow: Bool {
        let presentation = searchToolbar.presentation
        return (presentation == .homeToolbar || presentation == .sideToolbar) && !isSearchVisible && !isToolbarEditing
            && searchToolbar.window != nil && sharedMainNavigationController?.transitionCoordinator == nil
    }

    var toolbarEditorDimmingAnchor: (container: UIView, sibling: UIView)? {
        guard let container = bottomGradientView.superview else { return nil }
        return (container, bottomGradientView)
    }

    var toolbarEditorBarView: UIView? { searchToolbarViewportView }

    var toolbarEditorSideView: UIView? { host?.searchSideView }

    func setToolbarEditorDimmed(_ isDimmed: Bool) {
        isToolbarEditorDimmed = isDimmed
        refreshPromotionOverlayVisibility()
    }

    func getTopAccountFrame(isAtStart: Bool) -> CGRect? {
        topAccountFrameProvider?(isAtStart)
    }

    func setTopAccountHeld(_ isHeld: Bool) {
        onTopAccountHeldChange?(isHeld)
    }

    func setTopAccountDrag(isActive: Bool, isAtStart: Bool?) {
        onTopAccountDragChange?(isActive, isAtStart)
    }

    var toolbarEditorTopBarFrame: CGRect? {
        topBarFrameProvider?()
    }

    var opensMenuOnAccountsHold: Bool { true }

    var toolbarEditorCardRow: (any HomeToolbarEditorCardRow)? {
        cardRowProvider?()
    }

    func toolbarEditorWillLiftAccounts() {
        accountsMenuInteraction?.cancelActivationGesture()
        accountsMenuInteraction?.dismiss()
        onWillLiftAccounts?()
    }
}

extension RootSearchToolbarController: RootAgentBarHost {
    var agentBarHostView: UIView { searchToolbarHostView }
    var agentBarNavigationController: WNavigationController? { sharedMainNavigationController }
    var agentBarSideEdge: UIRectEdge? { sideBarEdge }
    var agentBarSearchViewController: UIViewController? { universalSearchViewController }

    func agentBarMorphProgressDidChange(_ progress: CGFloat) {
        bottomGradientView.agentProgress = progress
        agentMorphProgress = progress
        refreshPromotionOverlayVisibility()
    }

    func agentBarEditingDidChange(_ isEditing: Bool) {
        updateToolbarKeyboardFocus(isEditing: isEditing)
        host?.agentQuestionEditingDidChange(isEditing)
    }

    func agentBarDidHandOffEditingToComposedChat() {
        host?.agentQuestionEditingDidChange(false)
        DispatchQueue.main.async { [weak self] in
            // No keyboard went down, such as with a hardware keyboard
            guard let self, searchToolbarKeyboardConstraint?.isActive == false, !isToolbarEditing else { return }
            updateToolbarKeyboardFocus(isEditing: false)
        }
    }
}

@MainActor
private final class RootBottomGradientView: UIView {
    weak var toolbarView: UIView?
    private let gradientLayer = CAGradientLayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        layer.addSublayer(gradientLayer)
        updateColors()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        guard let toolbarView,
              let hostView = superview,
              toolbarView.isDescendant(of: hostView),
              !toolbarView.isHidden,
              toolbarView.alpha > 0.01,
              toolbarView.isUserInteractionEnabled else { return false }
        // Absorb touches beside and below the toolbar, keeping content above it interactive.
        return super.point(inside: point, with: event)
            && convert(point, to: toolbarView).y >= toolbarView.bounds.minY
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        gradientLayer.frame = bounds
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        updateColors()
    }

    /// 0 on the grouped tabs, 1 on the Agent list, whose white background has a stronger fade under its bar
    var agentProgress: CGFloat = 0 {
        didSet {
            if agentProgress != oldValue { updateColors() }
        }
    }

    private func updateColors() {
        let grouped = UIColor.air.groupedBackground.resolvedColor(with: traitCollection)
        let plain = UIColor.air.background.resolvedColor(with: traitCollection)
        let color = grouped.interpolate(to: plain, progress: agentProgress)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        gradientLayer.colors = [
            color.withAlphaComponent(0).cgColor,
            color.withAlphaComponent(0.6 + 0.2 * agentProgress).cgColor,
        ]
        gradientLayer.locations = [0, 1]
        CATransaction.commit()
    }
}

@MainActor
private final class RootSearchToolbarContainerView: WTouchPassView {
    var onLayout: (() -> Void)?
    override func layoutSubviews() {
        super.layoutSubviews()
        onLayout?()
    }
}

func getSideControlOffset(frame: CGRect, avoiding expandedFrame: CGRect, within bounds: CGRect, isOnLeftEdge: Bool) -> CGPoint {
    guard frame.insetBy(dx: -12, dy: -12).intersects(expandedFrame) else { return .zero }
    let verticalOffset = frame.midY < expandedFrame.midY
        ? expandedFrame.minY - 12 - frame.maxY
        : expandedFrame.maxY + 12 - frame.minY
    if bounds.contains(frame.offsetBy(dx: 0, dy: verticalOffset)) {
        return CGPoint(x: 0, y: verticalOffset)
    }
    let horizontalOffset = isOnLeftEdge
        ? expandedFrame.maxX + 12 - frame.minX
        : expandedFrame.minX - 12 - frame.maxX
    return CGPoint(x: horizontalOffset, y: 0)
}
