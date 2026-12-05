//
//  HomeVC.swift
//  UIHome
//
//  Created by Sina on 3/20/24.
//

import UIKit
import Combine
import UIActivityList
import UIComponents
import WalletCore
import WalletContext
import UIAssets
import UISettings
import ContextMenuKit
import Perception
import SwiftUI

private let homeCollectionViewBottomExtension: CGFloat = 0
private let homeContentBottomSpacing: CGFloat = 32
private let isInitialHomeFadeInEnabled = false

@MainActor
public protocol HomeRootLayoutMigrating: AnyObject {
    var homeRootAccountSource: AccountSource { get }
    func prepareForRootLayoutMigration()
}

public enum HomeRootNavigationStyle: Sendable {
    case standard
    case topTabsNavigationBar
}

@MainActor
public class HomeVC: ActivityListViewController, WSensitiveDataProtocol, HomeVMDelegate, HomeRootLayoutMigrating, Sendable {

    let homeVM: HomeViewModel
    let headerViewModel: HomeHeaderViewModel
    let rootNavigationStyle: HomeRootNavigationStyle
    private let bodyAccountSource: AccountSource
    private struct AccountPresentation {
        let activities: ActivityPreviewViewModel
        let assetTabs: WalletAssetsViewModel.PreparedTabs
    }
    private let accountTransition = HomeAccountTransition<AccountPresentation>()
    var isCommittingAccount = false
    private var accountPresentationRevision = 0
    private var imagePreloadTask: Task<Void, Never>?
    private var removesTemporaryAccountOnDeinit = true

    private var didReportDataReady = false

    /// `headerContainerView` is used to set colored background under safe area and also under the collection view when scrolling down. (bounce mode)
    private var headerContainerView = WTouchPassView()

    private let headerContainer: HomeHeaderContainer = HomeHeaderContainer()

    // navbar buttons
    private lazy var lockNavigationItem = WNavigationBarIconGroup.Item(
        title: lang("Lock"),
        accessibilityIdentifier: "home_lock_button",
        image: .airBundle("HomeLock")
    ) { [weak self] in
        self?.lockPressed()
    }
    private lazy var hideNavigationItem = WNavigationBarIconGroup.Item(
        title: lang("Hide"),
        accessibilityIdentifier: "home_eye_button",
        image: .airBundle(AppStorageHelper.isSensitiveDataHidden ? "HomeUnhide" : "HomeHide")
    ) { [weak self] in
        self?.hidePressed()
    }
    private lazy var scanNavigationItem = WNavigationBarIconGroup.Item(
        title: lang("Scan"),
        accessibilityIdentifier: "home_scan_button",
        image: .airBundle("HomeScan")
    ) { [weak self] in
        self?.scanPressed()
    }

    /// The header containing balance and other actions like send/receive/scan/settings and balance in other currencies.
    private(set) lazy var balanceHeaderView = BalanceHeaderView(headerViewModel: headerViewModel,
                                                                accountSource: homeVM.$account.source,
                                                                delegate: self)
    private var headerBlurView: UIView?
    private var titleMenuInteraction: ContextMenuInteraction?
    private var windowSafeAreaGuide = UILayoutGuide()
    private var windowSafeAreaGuideContraint: NSLayoutConstraint?

    private let actionsVC: ActionsVC
    private weak var actionsHostView: UIView?
    private var actionsBottomConstraint: NSLayoutConstraint?
    private var walletAssetsVC: WalletAssetsVC?
    private let tokensSectionDataProvider: HomeWalletTokensSectionDataProvider
    private let activitySectionDataProvider = HomeActivitySectionDataProvider()
    private let bannersSection = HomeBannersSection(topSpacing: 16, bottomSpacing: 0)
    private let perpsSections = HomePerpsSections()
    /// Banners of the long operations the toast doesn't follow, such as a Deposit and Buy left running, under the actions
    private let operationsSection = OperationsSectionDataProvider(id: "home-operations", topSpacing: 16)
    private var operationsAccountId: String?
    private var exploreAccountId: String?
    private var hasLivePerpsSections = false
    /// The account whose positions were read because none were known; cleared once they arrive.
    private var perpsReadAccountId: String?
    private var pendingPerpsUpdate: (accountID: String, apply: () -> Void)?
    private var pendingAddonUpdates: [String: (accountID: String, apply: () -> Void)] = [:]
    private(set) var isInView = false {
        didSet { addonControllers.forEach { $0.visibilityDidChange() } }
    }
    private lazy var addonControllers: [any HomeSectionAddonController] = HomeSectionAddons.hooks.all.map { $0.makeController(self) }

    /// The SDK adapter supplies snapshots only for this home controller's currently selected account.
    /// Sections stay absent until configured; switching wallets cannot display the previous wallet's positions.
    public func updatePerpsSections(data: PerpsPositionsDisplayData?,
                                   exploreDestinations: [HomeExploreDestination]? = nil,
                                   onPositionAction: @escaping (PerpsHomeAction) -> Void,
                                   onExplore: @escaping (HomeExploreDestination) -> Void) {
        guard data == nil || data?.accountID == homeVM.account.id else { return }
        let accountId = data?.accountID ?? (exploreDestinations == nil ? nil : homeVM.account.id)
        if let accountId, accountId != displayedActivitiesAccountId {
            // Keep the old wallet's visible content intact until its replacement snapshot commits.
            pendingPerpsUpdate = (accountId, { [weak self] in
                self?.updatePerpsSections(data: data, exploreDestinations: exploreDestinations,
                                          onPositionAction: onPositionAction, onExplore: onExplore)
            })
            return
        }
        pendingPerpsUpdate = nil
        let animatePositions = data?.shouldAnimatePositionsChange(from: perpsSections.data) == true
            && viewIfLoaded?.window != nil && AppStorageHelper.animations && !UIAccessibility.isReduceMotionEnabled
        perpsSections.data = data
        exploreAccountId = accountId
        perpsSections.destinations = exploreDestinations ?? (data == nil ? [] : HomeExploreDestination.allCases)
        perpsSections.onPositionAction = { [weak self] action in
            guard let self, let snapshot = perpsSections.data,
                  snapshot.accountID == displayedActivitiesAccountId, snapshot.accountID == homeVM.account.id else { return }
            if case .position(let id) = action {
                guard snapshot.status == .ready, snapshot.positions.contains(where: { $0.id == id }) else { return }
            }
            onPositionAction(action)
        }
        perpsSections.onExplore = { [weak self] destination in
            guard let self, exploreAccountId == displayedActivitiesAccountId,
                  exploreAccountId == homeVM.account.id,
                  perpsSections.destinations.contains(destination) else { return }
            onExplore(destination)
        }
        if isViewLoaded, !isCommittingAccount {
            applySnapshot(makeSnapshot(reconfiguringCustomSections: [perpsSections.positionsID, perpsSections.exploreID]), animatingDifferences: animatePositions)
        }
    }
    /// The positions of an add-on's section in the selected wallet. Like the positions above, a section waits for its
    /// wallet's snapshot to commit.
    public func updateAddonPositionsSection(id: String, data: PerpsPositionsDisplayData?, onAction: @escaping (PerpsHomeAction) -> Void) {
        guard let section = perpsSections.addonSection(id: id), data == nil || data?.accountID == homeVM.account.id else { return }
        let accountId = data?.accountID ?? homeVM.account.id
        if accountId != displayedActivitiesAccountId {
            pendingAddonUpdates[id] = (accountId, { [weak self] in self?.updateAddonPositionsSection(id: id, data: data, onAction: onAction) })
            return
        }
        pendingAddonUpdates[id] = nil
        let animate = data?.shouldAnimatePositionsChange(from: section.descriptor.data) == true
            && viewIfLoaded?.window != nil && AppStorageHelper.animations && !UIAccessibility.isReduceMotionEnabled
        section.descriptor.data = data
        section.descriptor.onAction = { [weak self, weak section] action in
            guard let self, let snapshot = section?.descriptor.data,
                  snapshot.accountID == displayedActivitiesAccountId, snapshot.accountID == homeVM.account.id else { return }
            if case .position(let id) = action, !snapshot.positions.contains(where: { $0.id == id }) { return }
            onAction(action)
        }
        if isViewLoaded, !isCommittingAccount {
            applySnapshot(makeSnapshot(reconfiguringCustomSections: [id]), animatingDifferences: animate)
        }
    }

    @objc private func addonFlagsDidChange() {
        renderLivePerpsSections()
    }

    private func renderOperationsSection() {
        let accountId = homeVM.account.id
        OperationsStore.shared.load(accountId: accountId)
        let cards = OperationsPresentation.shared.makeBanners(accountId: accountId)
        let isStructureChanged = operationsAccountId != accountId || cards.map(\.id) != operationsSection.cards.map(\.id)
        operationsAccountId = accountId
        operationsSection.cards = cards
        guard isViewLoaded, !isCommittingAccount, accountId == displayedActivitiesAccountId else { return }
        if isStructureChanged {
            applySnapshot(makeSnapshot(reconfiguringCustomSections: [operationsSection.id]), animatingDifferences: true)
        } else {
            reconfigureCustomSection(id: operationsSection.id, animated: true)
        }
    }

    private func renderLivePerpsSections() {
        let account = homeVM.account
        guard account.network == .mainnet, account.byChain["arbitrum"] != nil else {
            // Leave explicit Lab injection alone while the live feature is disabled.
            if hasLivePerpsSections {
                updatePerpsSections(data: nil, onPositionAction: { _ in }, onExplore: { _ in })
                hasLivePerpsSections = false
            }
            return
        }
        hasLivePerpsSections = true
        let store = PerpsStore.shared
        // The SDK pushes the active account's positions when they change. Read them here only while none are known,
        // as for an account without cached data or after caches were cleared.
        if !store.isSupported || store.snapshots[account.id] != nil {
            if perpsReadAccountId == account.id { perpsReadAccountId = nil }
        } else if perpsReadAccountId != account.id {
            perpsReadAccountId = account.id
            Task {
                guard PerpsAvailability.canRead(account, store: store), store.snapshots[account.id] == nil else { return }
                await store.refresh(accountId: account.id, includesHistory: false)
            }
        }
        updatePerpsSections(data: store.isSupported ? PerpsHomeAdapter.positions(store: store, accountId: account.id, isViewOnly: account.isView) : nil,
            exploreDestinations: HomeExploreDestination.allCases.filter {
                switch $0 {
                case .futures: store.isSupported
                case .market, .agent, .apps: true
                default: HomeExploreAddons.addon(for: $0)?.isAvailable() == true
                }
            },
            onPositionAction: { action in
                switch action {
                case .position(let id): AppActions.showPerpsPosition(accountId: account.id, positionId: id)
                case .refresh: Task { await store.refresh(accountId: account.id, includesHistory: false) }
                case .allPositions: AppActions.showPerps(accountId: account.id, showsAllPositions: true)
                default: break
                }
            }, onExplore: { destination in
                switch destination {
                case .market: AppActions.showMarket()
                case .agent: AppActions.showAgentTab()
                case .futures: AppActions.showPerps(accountId: account.id)
                case .apps: AppActions.showExplore()
                default: HomeExploreAddons.addon(for: destination)?.open(account.id)
                }
            })
    }

    private var activityPreviewViewModel: ActivityPreviewViewModel?
    private var isPreparingActivityHistory = false

    public var onWalletAssetsEditingStateChange: (() -> Void)?
    public var onUpdateStatusChange: ((UpdateStatusView.State, Bool) -> Void)?
    /// The row of actions under the card, where the toolbar's editor drops actions and lifts them off
    public var cardActionsRow: any HomeToolbarEditorCardRow { actionsVC }
    /// A held action under the card, for the toolbar's editor to lift: each state of the hold with its point in window
    /// coordinates, the action, a view that draws its button, and whether the hold also opens the button's menu
    public var onCardActionHold: ((UIGestureRecognizer.State, CGPoint, HomeToolbarItem, @escaping () -> UIView?, Bool) -> Void)? {
        get { actionsVC.onHold }
        set { actionsVC.onHold = newValue }
    }
    /// Whether the toolbar's editor can lift an action under the card now
    public var canHoldCardAction: (() -> Bool)? {
        get { actionsVC.canHold }
        set { actionsVC.canHold = newValue }
    }
    public private(set) var updateStatus: UpdateStatusView.State = .updated

    public var walletAssetsEditingNavigator: NftsEditingNavigator? {
        walletAssetsVC?.editingNavigator
    }

    private var headerBottomConstraint: NSLayoutConstraint?
    private var headerContainerHeightConstraint: NSLayoutConstraint?
    private var headerGradientLeading = EdgeGradientView()
    private var headerGradientTrailing = EdgeGradientView()
    private let headerGradientAnimator = HomeCardEdgeGradientAnimator()
    private var headerGradientSettingsObservation: AnyCancellable?
    private var accountSelector: HomeAccountSelector?
    private var headerGradientLeadingWidthConstraint: NSLayoutConstraint?
    private var headerGradientTrailingWidthConstraint: NSLayoutConstraint?

    // Temporary set to true when user taps on wallet card icon to expand it!
    var isExpandingProgrammatically: Bool = false

    private var appearedOneTime = false
    private var hasAppliedInitialSnapshot = false
    private var hasStartedInitialFadeIn = false
    private var hasCompletedInitialTopTabsAppearance = false
    private let multisigWalletWarningCustomSectionID = "multisig-wallet-warning"
    private let tokensCustomSectionID = "tokens"
    let assetsCustomSectionID = "assets"
    private let activityCustomSectionID = "activity"
    private var multisigWalletWarningCustomSectionDescriptor: CustomSectionDescriptor?
    private var assetsCustomSectionDescriptor: CustomSectionDescriptor?

    public init(
        accountSource: AccountSource = .current,
        rootNavigationStyle: HomeRootNavigationStyle = .standard
    ) {
        let homeVM = HomeViewModel(accountSource: accountSource)
        self.homeVM = homeVM
        let bodyAccountSource: AccountSource = if case .constant = accountSource {
            accountSource
        } else {
            .accountId(homeVM.account.id)
        }
        self.bodyAccountSource = bodyAccountSource
        self.actionsVC = ActionsVC(accountSource: bodyAccountSource)
        self.tokensSectionDataProvider = HomeWalletTokensSectionDataProvider(
            id: "tokens",
            accountSource: bodyAccountSource
        )
        self.rootNavigationStyle = rootNavigationStyle
        headerViewModel = HomeHeaderViewModel(
            accountSource: accountSource,
            rootNavigationStyle: rootNavigationStyle
        )
        if rootNavigationStyle.usesNavigationBarTopTabs, !homeVM.account.isTemporaryView {
            headerViewModel.state = .collapsed
        }
        super.init(nibName: nil, bundle: nil)
        activitySectionDataProvider.activityDelegate = self
        activitySectionDataProvider.contextMenuProvider = { [weak self] activity in
            self?.makeNftActivityContextMenuInteraction(for: activity)
        }
        activitySectionDataProvider.onShowAll = { [weak self] activityID in
            self?.showActivityHistory(initialActivityID: activityID)
        }
        tokensSectionDataProvider.onStateChange = { [weak self] hasStructuralChanges, animated in
            self?.tokensSectionDidChange(
                hasStructuralChanges: hasStructuralChanges,
                animated: animated
            )
        }
        configureCustomSections()
        homeVM.delegate = self
    }

    public override var hideBottomBar: Bool { false }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    nonisolated deinit {
        imagePreloadTask?.cancel()
        guard removesTemporaryAccountOnDeinit else { return }
        Task { @MainActor [homeVM] in
            let accountId = homeVM.account.id
            try? await AccountStore.removeAccountIfTemporary(accountId: accountId)
        }
    }

    public var homeRootAccountSource: AccountSource {
        homeVM.$account.source
    }

    public func prepareForRootLayoutMigration() {
        removesTemporaryAccountOnDeinit = false
    }

    public override func loadView() {
        super.loadView()
        StartupTrace.markOnce("home.loadView", details: "layout=tab")

        setupViews()

        homeVM.initWalletInfo()
        StartupTrace.markOnce("home.initWalletInfo.begin", details: "layout=tab")
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        title = lang("Wallet")
        StartupTrace.markOnce("home.viewDidLoad", details: "layout=tab")
        registerForOtherViewControllerAppearNotifications()
    }

    public override func otherViewControllerDidAppear(_ vc: UIViewController) {
        super.otherViewControllerDidAppear(vc)

        // We are interested only in other VCs, not in itself or its children
        // Any foreign VC is considered as an action/navigation and a signal to stop current reordering
        var topVC: UIViewController = vc
        while topVC != self, let parent = topVC.parent {
            topVC = parent
        }
        if topVC != self {
            walletAssetsVC?.editingNavigator.cancelEditing()
        }
    }

    // MARK: - Setup home views
    
    private func setupViews() {
        view.backgroundColor = .air.headerBackground

        if rootNavigationStyle.usesNavigationBarTopTabs {
            navigationItem.titleView = nil
        } else {
            navigationItem.titleView = {
                let header = NavigationHeader2()
                header.viewToRedirectTouchesTo = headerContainer
                let g = UITapGestureRecognizer(target: self, action: #selector(onHeaderTap(_:)))
                header.addGestureRecognizer(g)
                let titleMenuInteraction = ContextMenuInteraction(
                    triggers: [.longPress],
                    pressAnimation: .default(transformMode: .sublayerTransform),
                    activationViewProvider: { [weak self] _ in
                        self?.balanceHeaderView.updateStatusView
                    },
                    activationHitTestProvider: { [weak self] sourceView, point in
                        self?.isPointInUpdateStatusView(point, from: sourceView) ?? false
                    }
                ) { [weak self] _ in
                    self?.makeTitleMenuConfiguration()
                }
                titleMenuInteraction.attach(to: header)
                self.titleMenuInteraction = titleMenuInteraction
                return header
            }()
        }

        navigationController?.setNavigationBarHidden(false, animated: false)

        view.addLayoutGuide(windowSafeAreaGuide)
        let windowSafeAreaGuideContraint = windowSafeAreaGuide.topAnchor.constraint(equalTo: view.topAnchor, constant: 0)
        self.windowSafeAreaGuideContraint = windowSafeAreaGuideContraint
        windowSafeAreaGuideContraint.isActive = true

        // Must be created before the collection view's data source, because the assets custom
        // section cell registration reads `walletAssetsVC.view` / `walletAssetsVC.computedHeight()`.
        // This keeps the first dequeue/layout pass consistent with the assets section.
        let walletAssetsVC = WalletAssetsVC(accountSource: bodyAccountSource)
        self.walletAssetsVC = walletAssetsVC
        tokensSectionDataProvider.menuProvider = { [weak walletAssetsVC] in
            walletAssetsVC?.tokensMenu
        }
        addChild(walletAssetsVC)
        walletAssetsVC.loadViewIfNeeded()
        walletAssetsVC.didMove(toParent: self)
        walletAssetsVC.editingNavigator.onStateChange = { [weak self] oldState, newState in
            guard let self, oldState.editingState != newState.editingState else { return }
            if newState.editingState == .selection,
               !self.rootNavigationStyle.usesNavigationBarTopTabs {
                self.walletAssetsVC?.editingNavigator.installToolbar(into: self.view)
            }
            self.updateNavigationItem()
            self.onWalletAssetsEditingStateChange?()
        }

        collectionView.tracesHomeUpdates = true
        super.setupCollectionView(collectionViewBottomConstraint: homeCollectionViewBottomExtension)
        collectionView.traceHome("home.setup", "account=\(homeVM.account.id) navigation=\(rootNavigationStyle)")
        collectionView.alpha = isInitialHomeFadeInEnabled ? 0 : 1
        if #available(iOS 26, iOSApplicationExtension 26, *) {
            collectionView.topEdgeEffect.isHidden = true
        }

        // header container view (used to make animating views on start, possible)
        headerContainerView.accessibilityIdentifier = "headerContainerView"
        headerContainerView.shouldAcceptTouchesOutside = true
        headerContainerView.translatesAutoresizingMaskIntoConstraints = false
        headerContainerView.layer.masksToBounds = true
        collectionView.addSubview(headerContainerView)
        NSLayoutConstraint.activate([
            headerContainerView.topAnchor.constraint(equalTo: collectionView.frameLayoutGuide.topAnchor),
            headerContainerView.leadingAnchor.constraint(equalTo: collectionView.frameLayoutGuide.leadingAnchor),
            headerContainerView.trailingAnchor.constraint(equalTo: collectionView.frameLayoutGuide.trailingAnchor)
        ])

        // balance header view
        balanceHeaderView.alpha = isInitialHomeFadeInEnabled ? 0 : 1
        headerContainerView.addSubview(balanceHeaderView)
        NSLayoutConstraint.activate([
            balanceHeaderView.topAnchor.constraint(equalTo: windowSafeAreaGuide.topAnchor),
            balanceHeaderView.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            balanceHeaderView.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
            balanceHeaderView.bottomAnchor.constraint(equalTo: headerContainerView.bottomAnchor).withPriority(.defaultHigh)
        ])

        headerBlurView = addCustomNavigationBarBackground(color: .air.headerBackground, inside: collectionView)
        headerBlurView?.alpha = 0

        addChild(actionsVC)
        let actionsContainerView = actionsVC.actionsContainerView
        let actionsView = actionsVC.actionsView
        let actionsHostView: UIView
        if #available(iOS 26, *) {
            let effect = UIGlassContainerEffect()
            effect.spacing = actionsView.spacing * 1.0 // merge effect intensity
            let glassContainerView = UIVisualEffectView(effect: effect)
            glassContainerView.translatesAutoresizingMaskIntoConstraints = false
            glassContainerView.contentView.addSubview(actionsContainerView)
            NSLayoutConstraint.activate([
                actionsContainerView.leadingAnchor.constraint(equalTo: glassContainerView.contentView.leadingAnchor),
                actionsContainerView.trailingAnchor.constraint(equalTo: glassContainerView.contentView.trailingAnchor),
                actionsContainerView.topAnchor.constraint(equalTo: glassContainerView.contentView.topAnchor),
                actionsContainerView.bottomAnchor.constraint(equalTo: glassContainerView.contentView.bottomAnchor),
            ])
            actionsHostView = glassContainerView
        } else {
            actionsHostView = actionsContainerView
        }
        collectionView.addSubview(actionsHostView)
        self.actionsHostView = actionsHostView
        updateScrollingHeaderTransforms()
        let actionsBottomConstraint = actionsHostView.bottomAnchor.constraint(equalTo: collectionView.contentLayoutGuide.topAnchor, constant: headerPlaceholderHeight).withPriority(.init(950))
        self.actionsBottomConstraint = actionsBottomConstraint
        NSLayoutConstraint.activate([
            actionsHostView.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            actionsHostView.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
            actionsBottomConstraint,
            actionsView.topAnchor.constraint(greaterThanOrEqualTo: windowSafeAreaGuide.topAnchor,
                                             constant: 50).withPriority(.init(900)), // will be broken when assets push it from below and out of frame; button height constrain has priority = 800
        ])
        actionsVC.didMove(toParent: self)

        let spacing: CGFloat = IOS_26_MODE_ENABLED ? -112 : -100
        NSLayoutConstraint.activate([
            balanceHeaderView.updateStatusView.trailingAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.trailingAnchor,
                                                constant: spacing)
        ])
        balanceHeaderView.updateStatusView.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        isInitializingCache = false
        applySnapshot(makeSnapshot(), animatingDifferences: false)
        updateSkeletonState()

        headerContainer.translatesAutoresizingMaskIntoConstraints = false
        collectionView.addSubview(headerContainer)

        let headerBottomConstraint = headerContainer.bottomAnchor.constraint(
            equalTo: actionsHostView.bottomAnchor,
            constant: 0
        ).withPriority(.defaultHigh)
        self.headerBottomConstraint = headerBottomConstraint
        let headerContainerHeightConstraint = headerContainer.heightAnchor.constraint(equalToConstant: HomeCardLayoutMetrics.screen.itemHeight)
        self.headerContainerHeightConstraint = headerContainerHeightConstraint

        NSLayoutConstraint.activate([
            headerContainerHeightConstraint,
            headerContainer.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            headerContainer.trailingAnchor.constraint(equalTo: view.trailingAnchor),

            headerBottomConstraint,
            rootNavigationStyle.usesNavigationBarTopTabs
                ? headerContainer.bottomAnchor.constraint(greaterThanOrEqualTo: collectionView.frameLayoutGuide.topAnchor)
                : headerContainer.bottomAnchor.constraint(
                    greaterThanOrEqualTo: collectionView.safeAreaLayoutGuide.topAnchor
                ),
        ])

        let accountSelector = HomeAccountSelector(viewModel: headerViewModel)
        self.accountSelector = accountSelector
        headerContainer.addSubview(accountSelector)
        accountSelector.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            accountSelector.leadingAnchor.constraint(equalTo: headerContainer.leadingAnchor),
            accountSelector.trailingAnchor.constraint(equalTo: headerContainer.trailingAnchor),
            accountSelector.topAnchor.constraint(equalTo: headerContainer.topAnchor),
            accountSelector.bottomAnchor.constraint(equalTo: headerContainer.bottomAnchor),
        ])

        headerGradientLeading.translatesAutoresizingMaskIntoConstraints = false
        headerGradientLeading.color = .air.groupedBackground.withAlphaComponent(0.6)
        headerGradientLeading.direction = .leading
        headerContainer.addSubview(headerGradientLeading)
        let leadingGradientWidthConstraint = headerGradientLeading.widthAnchor.constraint(equalToConstant: 0)
        headerGradientLeadingWidthConstraint = leadingGradientWidthConstraint
        NSLayoutConstraint.activate([
            headerGradientLeading.leadingAnchor.constraint(equalTo: accountSelector.leadingAnchor),
            leadingGradientWidthConstraint,
            headerGradientLeading.topAnchor.constraint(equalTo: accountSelector.topAnchor),
            headerGradientLeading.bottomAnchor.constraint(equalTo: accountSelector.bottomAnchor),
        ])

        headerGradientTrailing.translatesAutoresizingMaskIntoConstraints = false
        headerGradientTrailing.color = .air.groupedBackground.withAlphaComponent(0.6)
        headerGradientTrailing.direction = .trailing
        headerContainer.addSubview(headerGradientTrailing)
        let trailingGradientWidthConstraint = headerGradientTrailing.widthAnchor.constraint(equalToConstant: 0)
        headerGradientTrailingWidthConstraint = trailingGradientWidthConstraint
        NSLayoutConstraint.activate([
            headerGradientTrailing.trailingAnchor.constraint(equalTo: accountSelector.trailingAnchor),
            trailingGradientWidthConstraint,
            headerGradientTrailing.topAnchor.constraint(equalTo: accountSelector.topAnchor),
            headerGradientTrailing.bottomAnchor.constraint(equalTo: accountSelector.bottomAnchor),
        ])
        updateHeaderCardLayout()
        observe { [weak self] in
            guard let self else { return }
            updateCardEdgeGradients(animated: true)
        }

        headerGradientSettingsObservation = CardBackgroundAnimationEnvironment.shared.objectWillChange
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in self?.updateCardEdgeGradients(animated: false) }

        let initialTopInset: CGFloat = headerViewModel.state == .expanded ? expansionInset : 0
        collectionView.contentInset.top = initialTopInset
        collectionView.contentOffset.y = -initialTopInset

        headerViewModel.onSelect = { [weak self] in
            guard let self else { return }
            interactivelySwitchAccountTo(accountId: $0)
        }
        headerViewModel.onExpand = { [weak self] in
            self?.expandHeader()
        }

        walletAssetsVC.delegate = self

        updateNavigationItem()
        observe { [weak self] in self?.renderLivePerpsSections() }
        NotificationCenter.default.addObserver(self, selector: #selector(addonFlagsDidChange),
                                               name: ConfigStore.addonFlagsDidChange, object: nil)
        addonControllers.forEach { $0.start() }
        observe { [weak self] in self?.renderOperationsSection() }
        observeCurrentAccount()
        observeActionsRowHeight()
        actionsVC.onAnimatedHeightChange = { [weak self] in self?.actionsRowHeightChanged() }
        observe { [weak self] in
            guard let self else { return }
            let context = AccountContext(accountId: displayedActivitiesAccountId)
            if bannersSection.update(accountContext: context, canFloat: homeVM.isTrackingActiveAccount) {
                tokensSectionDataProvider.topSpacing = bannersSection.isVisible ? 8 : nil
                applySnapshot(makeSnapshot(reconfiguringCustomSections: [bannersSection.id]), animatingDifferences: true)
            }
        }
    }

    private func appearedForFirstTime() {
        Task {
            await changeAccountTo(accountId: homeVM.account.id, isNew: false)
        }
    }

    private func fadeInInitialContentIfNeeded() {
        // Include the first snapshot's rows and loading placeholders in the shared fade.
        guard isInitialHomeFadeInEnabled, appearedOneTime, hasAppliedInitialSnapshot, !hasStartedInitialFadeIn,
              view.window != nil else { return }
        hasStartedInitialFadeIn = true
        collectionView.layoutIfNeeded()
        UIView.animate(withDuration: 0.3) {
            self.balanceHeaderView.alpha = 1
            self.collectionView.alpha = 1
        }
    }

    public override func scrollToTop(animated: Bool) {
        collectionView.traceHome("scroll.toTop", "animated=\(animated)")
        collectionView.setContentOffset(
            CGPoint(x: 0, y: -collectionView.adjustedContentInset.top),
            animated: animated
        )
        scrollViewDidScroll(collectionView)
    }

    public override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        isInView = true
        if appearedOneTime {
            return
        }
        appearedOneTime = true
        StartupTrace.markOnce("home.viewWillAppear.first", details: "layout=tab")
        appearedForFirstTime()
    }

    public override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        updateSafeAreaInsets()
        UIView.performWithoutAnimation {
            walletAssetDidChangeHeight(animated: false)
            view.layoutIfNeeded()
        }
        fadeInInitialContentIfNeeded()
    }

    public override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        headerViewModel.isVisible = true
        collectionView.traceHome("home.appeared", "account=\(homeVM.account.id)")
        if rootNavigationStyle.usesTopTabs, !hasCompletedInitialTopTabsAppearance {
            updateSafeAreaInsets()
            hasCompletedInitialTopTabsAppearance = true
        }
        StartupTrace.markOnce("home.visible", details: "layout=tab")
        StartupTrace.endInterval("startup.toHomeVisible", details: "layout=tab")
        // Deep links can proceed while activity history is loading; the runtime still requires unlock.
        if WalletContextManager.delegate?.isWalletReady == false {
            WalletContextManager.delegate?.walletIsReady(isReady: true)
        }
    }

    public override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        isInView = false
        headerViewModel.isVisible = false
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        collectionView.countHomeWork("homeLayout")
        updateScrollingHeaderTransforms()
        updateScrollingHeaderZOrder()
        updateHeaderCardLayout()
        updateCollectionViewBottomInset()
        updateCardVisibility()
    }

    public override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        updateSafeAreaInsets()
    }

    private func updateSafeAreaInsets() {
        collectionView.traceHome("home.safeArea", "top=\(view.safeAreaInsets.top) bottom=\(view.safeAreaInsets.bottom)")
        updateCollectionViewBottomInset()
        guard let navigationController else { return }
        let navBarHeight = navigationController.navigationBar.frame.height
        windowSafeAreaGuideContraint?.constant = view.safeAreaInsets.top - navBarHeight
        let titleBarHeight = max(44, navBarHeight)
        balanceHeaderView.updateStatusViewContainerTopConstraint.constant = (titleBarHeight - 44) / 2 - S.updateStatusViewTopAdjustment
        if rootNavigationStyle.usesTopTabs, !hasCompletedInitialTopTabsAppearance {
            headerViewModel.state = homeVM.account.isTemporaryView ? .expanded : .collapsed
            collectionView.contentInset.top = headerViewModel.state == .expanded ? expansionInset : 0
            collectionView.contentOffset.y = -collectionView.adjustedContentInset.top
        }
        scrollViewDidScroll(collectionView)
    }

    private func updateCollectionViewBottomInset() {
        let automaticTopInset = collectionView.adjustedContentInset.top - collectionView.contentInset.top
        let automaticBottomInset = collectionView.adjustedContentInset.bottom - collectionView.contentInset.bottom
        // Inset-grouped sections already include space after their last row; count it toward the 32-point gap.
        let baseBottomInset = max(
            0,
            homeCollectionViewBottomExtension
                + homeContentBottomSpacing
                - collectionViewTrailingLayoutSpacing
        )
        let minimumCollapseContentOffset = rootNavigationStyle.collapsedHeaderSnapThreshold + 1 - automaticTopInset
        let maximumContentOffsetWithBaseInset = collectionView.contentSize.height
            + automaticBottomInset
            + baseBottomInset
            - collectionView.bounds.height
        // Short content only needs enough range to settle on the collapsed side of the snap threshold.
        let additionalCollapseInset = max(0, minimumCollapseContentOffset - maximumContentOffsetWithBaseInset)
        let bottomInset = baseBottomInset + additionalCollapseInset
        if abs(collectionView.contentInset.bottom - bottomInset) > 0.5 {
            collectionView.traceHome("home.bottomInset", "old=\(collectionView.contentInset.bottom) new=\(bottomInset) collapseExtra=\(additionalCollapseInset)")
            collectionView.contentInset.bottom = bottomInset
        }
    }

    private var collectionViewTrailingLayoutSpacing: CGFloat {
        let lastSection = collectionView.numberOfSections - 1
        guard lastSection >= 0 else { return 0 }
        let lastItem = collectionView.numberOfItems(inSection: lastSection) - 1
        guard lastItem >= 0,
              let attributes = collectionView.collectionViewLayout.layoutAttributesForItem(
                at: IndexPath(item: lastItem, section: lastSection)
              ) else {
            return 0
        }
        return max(0, collectionView.contentSize.height - attributes.frame.maxY)
    }

    private func updateScrollingHeaderTransforms() {
        // UICollectionView compensates its cells when its content is mirrored for RTL, but
        // direct subviews inherit that mirror and need to counter it themselves.
        let isRTL = collectionView.effectiveUserInterfaceLayoutDirection == .rightToLeft
        let transform = isRTL ? CGAffineTransform(scaleX: -1, y: 1) : .identity
        if actionsHostView?.transform != transform {
            actionsHostView?.transform = transform
        }
        if headerContainerView.transform != transform {
            headerContainerView.transform = transform
        }
        if headerContainer.transform != transform {
            headerContainer.transform = transform
        }
    }

    private func updateScrollingHeaderZOrder() {
        collectionView.bringSubviewToFront(headerContainerView)
        if let headerBlurView {
            collectionView.bringSubviewToFront(headerBlurView)
        }
        if rootNavigationStyle.usesNavigationBarTopTabs, !homeVM.isTrackingActiveAccount, let headerBlurView {
            // Account previews own their navigation bar blur, including after being saved.
            collectionView.insertSubview(headerContainer, belowSubview: headerBlurView)
        } else {
            collectionView.bringSubviewToFront(headerContainer)
        }
    }

    private func updateCardEdgeGradients(animated: Bool) {
        let environment = CardBackgroundAnimationEnvironment.shared
        let motionEnabled = environment.animationsEnabled && environment.cardEffectsEnabled
            && !environment.reduceMotion && !environment.lowPowerMode
        let slidesAway = headerViewModel.isAccountScrolling && !headerViewModel.isCollapsed
        let isRTL = headerContainer.effectiveUserInterfaceLayoutDirection == .rightToLeft
        let direction: CGFloat = isRTL ? -1 : 1
        let leading = slidesAway ? -direction * (headerGradientLeadingWidthConstraint?.constant ?? 0) : 0
        let trailing = slidesAway ? direction * (headerGradientTrailingWidthConstraint?.constant ?? 0) : 0
        headerGradientAnimator.update(leading: headerGradientLeading, trailing: headerGradientTrailing,
                                      leadingOffset: leading, trailingOffset: trailing,
                                      animated: animated && view.window != nil, motionEnabled: motionEnabled)
    }

    private func updateHeaderCardLayout() {
        let width = headerContainer.bounds.width > 0 ? headerContainer.bounds.width : view.bounds.width
        guard width > 0 else { return }
        let margins = view.directionalLayoutMargins
        accountSelector?.contentMargins = margins
        let metrics = HomeCardLayoutMetrics.forContainerWidth(width, contentMargins: margins)
        let metricsChanged = balanceHeaderView.cardLayoutMetrics != metrics
        balanceHeaderView.cardLayoutMetrics = metrics
        let isAtTopScreenEdge = view.window.map { window in
            view.safeAreaInsets.top == 0
                && abs(view.convert(view.bounds, to: window).minY - window.bounds.minY) < 0.5
        } ?? false
        let topSpacingChanged = balanceHeaderView.isAtTopScreenEdge != isAtTopScreenEdge
        balanceHeaderView.isAtTopScreenEdge = isAtTopScreenEdge
        if headerContainerHeightConstraint?.constant != metrics.itemHeight {
            headerContainerHeightConstraint?.constant = metrics.itemHeight
        }
        let fadeWidth = min(metrics.leadingInset, metrics.trailingInset)
        headerGradientLeading.solidEdgeLength = metrics.leadingInset - fadeWidth
        headerGradientTrailing.solidEdgeLength = metrics.trailingInset - fadeWidth
        if headerGradientLeadingWidthConstraint?.constant != metrics.leadingInset {
            headerGradientLeadingWidthConstraint?.constant = metrics.leadingInset
        }
        if headerGradientTrailingWidthConstraint?.constant != metrics.trailingInset {
            headerGradientTrailingWidthConstraint?.constant = metrics.trailingInset
        }
        // A layout pass can see a scroll-state change before the observation does.
        updateCardEdgeGradients(animated: true)
        if metricsChanged || topSpacingChanged, view.window != nil {
            contentOffsetChanged()
            updateTableViewHeaderFrame(animated: false)
        }
    }

    func contentOffsetChanged() {
        // `contentInset` is not applied until `scrollViewWillEndDragging` so inset is calculated here based on expansion state
        let topContentInset = (collectionView.adjustedContentInset.top - collectionView.contentInset.top) + (headerViewModel.state == .expanded ? expansionInset : 0.0)
        let previousState = headerViewModel.state
        balanceHeaderView.updateHeight(scrollOffset: collectionView.contentOffset.y + topContentInset, isExpandingProgrammatically: isExpandingProgrammatically)
        if previousState != headerViewModel.state {
            collectionView.traceHome("header.state", "old=\(previousState) new=\(headerViewModel.state) programmatic=\(isExpandingProgrammatically)")
        }
        updateHeaderBlur()
        headerViewModel.scrollOffsetChanged(to: collectionView.contentOffset.y + (collectionView.adjustedContentInset.top - collectionView.contentInset.top))
        updateCardVisibility()
    }

    private func updateCardVisibility() {
        guard let window = view.window else { return }
        // The miniature transform pins its bottom at this offset from the full card's bottom.
        let cardBottom = headerContainer.convert(headerContainer.bounds, to: window).maxY
            + headerViewModel.miniatureCardVerticalOffset
        headerViewModel.updateCardVisibility(bottomOffsetFromSafeArea: cardBottom - window.safeAreaInsets.top)
    }

    private func updateHeaderBlur() {
        if rootNavigationStyle.usesNavigationBarTopTabs {
            headerBlurView?.alpha = 1
            return
        }
        var progress = 0.0
        if let tokensFrame = firstItemFrame(inCustomSection: tokensCustomSectionID) {
            let frame = collectionView.convert(tokensFrame, to: view)
            let y = view.safeAreaInsets.top - frame.origin.y + navigationBarProgressiveBlurDelta
            progress = calculateNavigationBarProgressiveBlurProgress(y)
        }
        headerBlurView?.alpha = progress
    }

    // MARK: - Variable height

    var bhvHeight: CGFloat {
        balanceHeaderView.calculatedHeight
    }
    var actionsHeight: CGFloat {
        actionsVC.calculatedHeight
    }
    var actionsHeightWithSpacer: CGFloat {
        let actionsHeight = self.actionsHeight
        let usesCollapsedTopTabsSpacing = rootNavigationStyle.usesNavigationBarTopTabs
            && headerViewModel.state == .collapsed
        let spacer: CGFloat = usesCollapsedTopTabsSpacing ? 8 : sectionSpacing
        return actionsHeight > 0 ? actionsHeight + spacer : 0
    }
    var assetsHeight: CGFloat {
        walletAssetsVC?.computedHeight() ?? 0
    }

    // MARK: Collection view placeholders

    public override var headerPlaceholderHeight: CGFloat {
        return max(0, bhvHeight + actionsHeightWithSpacer)
    }
    public override var headerPlaceholderBottomSpacing: CGFloat { 0 }
    private var assetsCustomSectionHeight: CGFloat {
        return InsetSectionHeader.height + max(0, assetsHeight - sectionSpacing)
    }
    public override var customSections: [any CustomSectionDataProvider] {
        var dataProviders: [any CustomSectionDataProvider] = [
            multisigWalletWarningCustomSectionDescriptor,
        ].compactMap { $0 }
        dataProviders.append(tokensSectionDataProvider)
        dataProviders.insert(bannersSection.descriptor, at: 0)
        dataProviders.insert(operationsSection, at: 0)
        dataProviders.append(perpsSections.positionsDescriptor)
        dataProviders.append(contentsOf: perpsSections.addonSections.map(\.descriptor) as [any CustomSectionDataProvider])
        if let assetsCustomSectionDescriptor {
            dataProviders.append(assetsCustomSectionDescriptor)
        }
        dataProviders.append(activitySectionDataProvider)
        dataProviders.append(perpsSections.exploreDescriptor)
        return dataProviders
    }
    public override var displaysActivitySections: Bool { false }
    public override var usesBackgroundSnapshotDiffing: Bool { false }
    public override var activityAccountContext: AccountContext? {
        activityPreviewViewModel?.accountContext
    }
    public override var isActivityDataAvailableForSkeleton: Bool {
        activityPreviewViewModel?.activityIDs != nil
    }
    public override var isActivityHistoryEndReachedForSkeleton: Bool {
        activityPreviewViewModel?.isEndReached == true
    }
    private var displayedActivitiesAccountId: String {
        activityPreviewViewModel?.accountId ?? homeVM.account.id
    }
    private func customSectionIDs(for accountId: String) -> [String] {
        let account = AccountStore.get(accountId: accountId)
        var ids: [String] = []
        if operationsAccountId == accountId, !operationsSection.cards.isEmpty { ids.append(operationsSection.id) }
        if bannersSection.isVisible { ids.append(bannersSection.id) }
        if account.byChain.values.contains(where: { $0.isMultisig == true }) {
            ids.append(multisigWalletWarningCustomSectionID)
        }
        ids.append(tokensCustomSectionID)
        if let data = perpsSections.data, data.accountID == accountId, !data.positions.isEmpty {
            ids.append(perpsSections.positionsID)
        }
        for section in perpsSections.addonSections {
            if let data = section.descriptor.data, data.accountID == accountId, !data.positions.isEmpty { ids.append(section.id) }
        }
        if walletAssetsVC?.hasVisibleContent == true {
            ids.append(assetsCustomSectionID)
        }
        if !activitySectionDataProvider.hasEmptyHistory {
            ids.append(activityCustomSectionID)
        }
        if exploreAccountId == accountId, !perpsSections.destinations.isEmpty { ids.append(perpsSections.exploreID) }
        return ids
    }
    public override var activeCustomSectionIDs: [String] {
        customSectionIDs(for: displayedActivitiesAccountId)
    }
    private func configureAssetsCustomSection(cell: HomeAssetsRowCell) {
        guard let walletAssetsVC else { return }
        cell.host(assetsView: walletAssetsVC.view, height: assetsCustomSectionHeight)
    }
    private func configureCustomSections() {
        let multisigWalletWarningCustomSectionCellRegistration = UICollectionView.CellRegistration<UICollectionViewCell, Row> { cell, _, _ in
            cell.backgroundColor = .clear
            cell.contentConfiguration = UIHostingConfiguration {
                MultisigWalletWarning()
            }
            .background {
                Color.clear
            }
            .margins(.all, 0)
        }
        multisigWalletWarningCustomSectionDescriptor = CustomSectionDescriptor(
            id: multisigWalletWarningCustomSectionID,
            usesInsetGroupedMargins: true,
            topSpacing: sectionSpacing,
            bottomSpacing: 0
        ) { [unowned self] collectionView, indexPath in
            collectionView.dequeueConfiguredReusableCell(using: multisigWalletWarningCustomSectionCellRegistration, for: indexPath, item: .custom(multisigWalletWarningCustomSectionID))
        }
        // The shared assets view is hosted in `willDisplay` rather than at dequeue, so prefetched
        // cells size correctly without stealing the view from the cell that is on screen
        let assetsCustomSectionCellRegistration = UICollectionView.CellRegistration<HomeAssetsRowCell, Row> { [unowned self] cell, _, _ in
            cell.update(height: assetsCustomSectionHeight)
        }
        assetsCustomSectionDescriptor = CustomSectionDescriptor(
            id: assetsCustomSectionID,
            usesInsetGroupedMargins: true,
            topSpacing: sectionSpacing,
            bottomSpacing: 0,
            dequeueCell: { [unowned self] collectionView, indexPath in
                collectionView.dequeueConfiguredReusableCell(using: assetsCustomSectionCellRegistration, for: indexPath, item: .custom(assetsCustomSectionID))
            },
            willDisplay: { [unowned self] cell in
                if let cell = cell as? HomeAssetsRowCell {
                    configureAssetsCustomSection(cell: cell)
                }
            }
        )
    }

    private func tokensSectionDidChange(hasStructuralChanges: Bool, animated: Bool) {
        guard isViewLoaded, !isCommittingAccount else { return }
        collectionView.traceHome("home.tokensChanged", "structureChanged=\(hasStructuralChanges) animated=\(animated)")
        if hasStructuralChanges {
            applySnapshot(makeSnapshot(reconfiguringCustomSections: [tokensCustomSectionID]), animatingDifferences: animated)
        } else {
            reconfigureCustomSection(id: tokensCustomSectionID, animated: animated)
        }
        updateSkeletonState()
    }
    private var appliedHeaderHeightWithoutAssets: CGFloat?
    private var appliedHeaderPlaceholderHeight: CGFloat?
    private var appliedAssetsCustomSectionHeight: CGFloat?

    private func updateHeaderBottomConstraint() {
        headerBottomConstraint?.constant = -actionsHeightWithSpacer
    }

    func updateTableViewHeaderFrame(animated: Bool = true, reason: String = #function) {
        let animated = animated && shouldAnimateContentUpdates && skeletonState != .loading
        let headerHeight = headerPlaceholderHeight
        let balanceHeight = bhvHeight
        let assetsHeight = assetsCustomSectionHeight
        let headerChanged = headerHeight != appliedHeaderPlaceholderHeight
            || balanceHeight != appliedHeaderHeightWithoutAssets
        let assetsChanged = assetsHeight != appliedAssetsCustomSectionHeight
        if headerChanged || assetsChanged {
            collectionView.traceHome("home.heights", "reason=\(reason) header=\(appliedHeaderPlaceholderHeight ?? -1)->\(headerHeight) balance=\(appliedHeaderHeightWithoutAssets ?? -1)->\(balanceHeight) assets=\(appliedAssetsCustomSectionHeight ?? -1)->\(assetsHeight) animated=\(animated)")
            appliedHeaderPlaceholderHeight = headerHeight
            appliedHeaderHeightWithoutAssets = balanceHeight
            appliedAssetsCustomSectionHeight = assetsHeight
            let updates = { [self] in
                if headerChanged {
                    actionsBottomConstraint?.constant = headerHeight
                    updateHeaderBottomConstraint()
                    reconfigureHeaderPlaceholder(animated: animated)
                }
                if assetsChanged {
                    if let cell = visibleCustomSectionCell(id: assetsCustomSectionID) as? HomeAssetsRowCell {
                        configureAssetsCustomSection(cell: cell)
                        invalidateCustomSectionLayout(id: assetsCustomSectionID)
                    } else {
                        // A batch update can temporarily hide the cell; queue its new height.
                        reconfigureCustomSection(id: assetsCustomSectionID, animated: animated)
                    }
                }
            }
            if animated {
                UIView.animateAdaptive(duration: isExpandingProgrammatically == true ? 0.2 : 0.3) { [self] in
                    updates()
                    view.layoutIfNeeded()
                }
            } else {
                UIView.performWithoutAnimation {
                    updates()
                }
            }
        }
    }

    public func updateSensitiveData() {
        let isHidden = AppStorageHelper.isSensitiveDataHidden
        let image = UIImage.airBundle(isHidden ? "HomeUnhide" : "HomeHide")
        hideNavigationItem.setImage(image)
        scrollViewDidScroll(collectionView)
    }

    public override func applySnapshot(_ snapshot: NSDiffableDataSourceSnapshot<Section, Row>, animatingDifferences: Bool = true) {
        if activityPreviewViewModel?.activityIDs != nil && !didReportDataReady {
            didReportDataReady = true
            StartupTrace.markOnce("home.dataReady", details: "layout=tab")
            StartupTrace.endInterval("startup.toHomeReady", details: "layout=tab")
        }
        super.applySnapshot(snapshot, animatingDifferences: animatingDifferences)
    }

    public override func didApplySnapshot() {
        super.didApplySnapshot()
        StartupTrace.markOnce("home.firstSnapshot.applied", details: "layout=tab")
        hasAppliedInitialSnapshot = true
        fadeInInitialContentIfNeeded()
    }

    @objc private func scanPressed() {
        AppActions.scanAndHandleQR(accountContext: actionsVC.$account)
    }

    @objc private func settingsPressed() {
        AppActions.showSettings(section: nil)
    }

    @objc private func lockPressed() {
        AppActions.lockApp(animated: true)
    }

    @objc private func hidePressed() {
        let isHidden = AppStorageHelper.isSensitiveDataHidden
        AppActions.setSensitiveDataIsHidden(!isHidden)
    }

    private func showActivityHistory(initialActivityID: String?) {
        guard !isPreparingActivityHistory, let navigationController else { return }
        isPreparingActivityHistory = true
        let accountId = displayedActivitiesAccountId
        let sourceViewController = navigationController.topViewController
        Task { [weak self, weak navigationController] in
            guard let self else { return }
            defer { isPreparingActivityHistory = false }
            let viewController = await ActivityHistoryVC(
                accountId: accountId,
                initialActivityID: initialActivityID
            )
            guard let navigationController,
                  navigationController.topViewController === sourceViewController,
                  viewIfLoaded?.window != nil,
                  displayedActivitiesAccountId == accountId else { return }
            navigationController.pushViewController(viewController, animated: true)
        }
    }

    private func makeActivityPreviewViewModel(accountId: String) async -> ActivityPreviewViewModel {
        await ActivityPreviewViewModel(
            accountId: accountId,
            requestedCount: AppStorageHelper.homeActivityVisibleItemsLimit.rawValue,
            delegate: self
        )
    }

    public override func updateSkeletonViewMask() {
        var skeletonViews = [UIView]()
        for cell in collectionView.visibleCells {
            if let transactionCell = cell as? ActivityCell {
                skeletonViews.append(transactionCell.contentView)
            } else if let placeholderCell = cell as? ActivitySkeletonCollectionCell {
                skeletonViews.append(placeholderCell.contentView)
            }
        }
        for view in collectionView.visibleSupplementaryViews(ofKind: UICollectionView.elementKindSectionHeader) {
            if let headerCell = view as? ActivityDateCell, let skeletonView = headerCell.skeletonView {
                skeletonViews.append(skeletonView)
            }
        }
        skeletonView.applyMask(with: skeletonViews)
    }

    @objc private func onHeaderTap(_ recognizer: UITapGestureRecognizer) {
        guard recognizer.state == .ended else { return }
        guard let sourceView = recognizer.view else { return }

        if isPointInUpdateStatusView(recognizer.location(in: sourceView), from: sourceView) {
            AppActions.showWalletSettings()
        }
    }

    private func isPointInUpdateStatusView(_ point: CGPoint, from sourceView: UIView) -> Bool {
        guard headerViewModel.state == .expanded else { return false }
        guard let targetView = balanceHeaderView.updateStatusView else { return false }
        let ptAtTarget = sourceView.convert(point, to: targetView)
        return targetView.bounds.insetBy(dx: -10, dy: -10).contains(ptAtTarget)
    }

    private func makeTitleMenuConfiguration() -> ContextMenuConfiguration {
        WalletNameContextMenu.makeConfiguration(accountId: { [homeVM] in
            homeVM.account.id
        })
    }

    private func updateNavigationItem() {
        guard let navigator = walletAssetsVC?.editingNavigator else { return }

        guard !rootNavigationStyle.usesNavigationBarTopTabs else {
            navigationItem.leadingItemGroups = []
            navigationItem.trailingItemGroups = []
            return
        }

        var leadingItemGroups: [UIBarButtonItemGroup] = []
        var trailingItemGroups: [UIBarButtonItemGroup] = []

        switch navigator.state.editingState {
        case .reordering:
            leadingItemGroups += navigator.cancelEditingBarButtonItem.asSingleItemGroup()
            trailingItemGroups += navigator.commitEditingBarButtonItem.asSingleItemGroup()
        case .selection:
            leadingItemGroups += navigator.selectAllBarButtonItem.asSingleItemGroup()
            trailingItemGroups += navigator.cancelXEditingBarButtonItem.asSingleItemGroup()
        case nil:
            if navigationController?.viewControllers.count == 1 {
                switch rootNavigationStyle {
                case .standard:
                    if let leadingItem = WNavigationBarIconGroup(items: [scanNavigationItem]).barButtonItem {
                        leadingItemGroups += leadingItem.asSingleItemGroup()
                    }
                case .topTabsNavigationBar:
                    break
                }
            }
            if rootNavigationStyle != .topTabsNavigationBar {
                let trailingItems = AuthSupport.accountsSupportAppLock
                    ? [lockNavigationItem, hideNavigationItem]
                    : [hideNavigationItem]
                if let trailingItem = WNavigationBarIconGroup(items: trailingItems).barButtonItem {
                    trailingItemGroups += trailingItem.asSingleItemGroup()
                }
            }
        }

       navigationItem.leadingItemGroups = leadingItemGroups
       navigationItem.trailingItemGroups = trailingItemGroups
    }

    // MARK: HomeVMDelegate
    func update(state: UpdateStatusView.State, animated: Bool) {
        let cause = HomeTrace.cause
        DispatchQueue.main.async {
            HomeTrace.$cause.withValue(cause) {
                if self.isViewLoaded {
                    self.collectionView.traceHome("home.status", "old=\(self.updateStatus) new=\(state) same=\(self.updateStatus == state) animated=\(animated)")
                }
                self.updateStatus = state
                self.onUpdateStatusChange?(state, animated)
                self.balanceHeaderView.update(status: state, animatedWithDuration: animated ? 0.3 : nil)
            }
        }
    }

    func changeAccountTo(accountId: String, isNew: Bool) async {
        updateContent(accountId: accountId)
        if isNew {
            expandHeader()
        }
        scrollViewDidScroll(collectionView)
        updateNavigationItem()
    }

    func interactivelySwitchAccountTo(accountId: String) {
        guard homeVM.isTrackingActiveAccount else { return }
        prepareAccountTransition(accountId: accountId, activatesAccount: true)
    }

    private func observeCurrentAccount() {
        withPerceptionTracking {
            _ = AccountStore.currentAccountId
        } onChange: { [weak self] in
            DispatchQueue.main.async {
                self?.currentAccountChanged()
                self?.observeCurrentAccount()
            }
        }
    }

    private func currentAccountChanged() {
        guard homeVM.isTrackingActiveAccount else { return }
        updateContent(accountId: AccountStore.currentAccountId)
    }

    /// Account replacement updates this height synchronously; other availability changes still
    /// need to update the header when the actions row changes independently.
    private func observeActionsRowHeight() {
        withPerceptionTracking {
            _ = actionsVC.calculatedHeight
        } onChange: { [weak self] in
            DispatchQueue.main.async {
                self?.actionsRowHeightChanged()
                self?.observeActionsRowHeight()
            }
        }
    }

    private func actionsRowHeightChanged() {
        guard !isCommittingAccount else { return }
        walletAssetDidChangeHeight(animated: shouldAnimateContentUpdates)
    }

    private func updateContent(accountId: String) {
        guard accountId != accountTransition.displayedAccountId else { return }
        prepareAccountTransition(accountId: accountId, activatesAccount: false)
    }

    private func preloadNeighboringContent() {
        let ids = Array(headerViewModel.accountStore.orderedAccountIds)
        guard let index = ids.firstIndex(of: tokensSectionDataProvider.accountId) else { return }
        let neighbors = [index - 1, index + 1].filter { ids.indices.contains($0) }.map { ids[$0] }
        tokensSectionDataProvider.preloadAccounts(neighbors,
            rowWidth: max(0, collectionView.bounds.width - 32),
            visibleRowCount: Int(ceil(collectionView.bounds.height / WalletTokenCell.defaultHeight)))
        imagePreloadTask?.cancel()
        imagePreloadTask = Task {
            try? await Task.sleep(for: .milliseconds(400))
            for accountId in neighbors {
                guard !Task.isCancelled else { return }
                let nfts = NftStore.getAccountShownNfts(accountId: accountId).map { $0.values.prefix(6).map(\.nft) } ?? []
                await NftMediaView.prepareCachedImages(for: nfts)
            }
        }
    }

    public override func didReceiveMemoryWarning() {
        super.didReceiveMemoryWarning()
        imagePreloadTask?.cancel()
        tokensSectionDataProvider.discardPreparedContent()
    }

    private func prepareAccountTransition(accountId: String, activatesAccount: Bool) {
        tokensSectionDataProvider.cancelPreloading()
        imagePreloadTask?.cancel()
        collectionView.traceHome("home.account.prepare", "old=\(accountTransition.displayedAccountId ?? "-") new=\(accountId) interactive=\(activatesAccount)")
        let sourceAccountId = AccountStore.currentAccountId
        accountTransition.request(accountId: accountId) { [weak self] in
            guard let self else { return nil }
            async let assetTabs = WalletAssetsViewModel.prepareTabs(accountId: accountId)
            let activities = await self.makeActivityPreviewViewModel(accountId: accountId)
            let presentation = await AccountPresentation(activities: activities, assetTabs: assetTabs)
            if activatesAccount {
                guard AccountStore.currentAccountId == sourceAccountId,
                      AccountStore.accountsById[accountId] != nil else { return nil }
            } else if self.homeVM.isTrackingActiveAccount {
                // A direct switch can return to the displayed account before this load finishes.
                guard AccountStore.currentAccountId == accountId else { return nil }
            }
            return presentation
        } commit: { [weak self] presentation in
            self?.commitAccountTransition(presentation, activatesAccount: activatesAccount)
        }
    }

    private func commitAccountTransition(_ presentation: AccountPresentation, activatesAccount: Bool) {
        let accountId = presentation.activities.accountId
        #if DEBUG || HOME_FRAME_PROBE
        HomeFrameProbe.shared.commit()
        #endif
        accountPresentationRevision += 1
        let revision = accountPresentationRevision
        collectionView.traceHome("home.account.commit", "account=\(accountId)")
        let animated = activityPreviewViewModel != nil && AppStorageHelper.animations && !UIAccessibility.isReduceMotionEnabled
        isCommittingAccount = true
        walletAssetsVC?.prepareAccountTransition(animated: animated)
        UIView.performWithoutAnimation {
            // Scrolling may request offscreen rows from the still-displayed account.
            scrollToTop(animated: false)
            if activatesAccount {
                AccountStore.activateAccountInteractively(accountId: accountId)
                AccountThemeObserver.shared.apply(animated: false)
            }
            activityPreviewViewModel?.delegate = nil
            activityPreviewViewModel = presentation.activities
            let perpsUpdate = pendingPerpsUpdate
            pendingPerpsUpdate = nil
            if perpsUpdate?.accountID == accountId { perpsUpdate?.apply() }
            let addonUpdates = pendingAddonUpdates
            pendingAddonUpdates = [:]
            for update in addonUpdates.values where update.accountID == accountId { update.apply() }
            _ = bannersSection.update(
                accountContext: AccountContext(accountId: accountId),
                canFloat: homeVM.isTrackingActiveAccount
            )
            tokensSectionDataProvider.topSpacing = bannersSection.isVisible ? 8 : nil
            activitySectionDataProvider.update(viewModel: presentation.activities)
            tokensSectionDataProvider.switchAccountTo(accountId)
            walletAssetsVC?.switchAccountTo(accountId, preparedTabs: presentation.assetTabs)
            updateNavigationItem()
        }
        applyContentReplacementSnapshot(makeSnapshot(), animatingDifferences: animated, alongside: { [weak self] in
            guard let self, self.accountPresentationRevision == revision else { return }
            self.walletAssetsVC?.animateAccountTransition()
            self.actionsVC.switchAccountTo(accountId, animated: animated)
            self.updateTableViewHeaderFrame(animated: false)
            self.isCommittingAccount = false
        }) { [weak self] in
            guard let self, self.accountPresentationRevision == revision else { return }
            self.updateSkeletonState()
            self.preloadNeighboringContent()
        }
    }

    func removeSelfFromStack() {
        if let navigationController {
            if navigationController.topViewController === self {
                navigationController.popViewController(animated: true)
            } else {
                navigationController.viewControllers = navigationController.viewControllers.filter { $0 !== self }
            }
        }
    }

    public override func transactionsUpdated(accountChanged: Bool, isUpdateEvent: Bool) {
        guard !isCommittingAccount else { return }
        collectionView.traceHome("home.activitiesChanged", "account=\(displayedActivitiesAccountId) accountChanged=\(accountChanged) updateEvent=\(isUpdateEvent) visible=\(activityPreviewViewModel?.activityIDs?.count ?? -1) state=\(String(describing: activityPreviewViewModel?.loadState))")
        activitySectionDataProvider.update(viewModel: activityPreviewViewModel)
        applySnapshot(makeSnapshot(reconfiguringCustomSections: [activityCustomSectionID]), animatingDifferences: true)
        updateSkeletonState()
    }
}

extension HomeVC: ActivityPreviewViewModelDelegate {
    public func activityPreviewViewModelChanged() {
        transactionsUpdated(accountChanged: false, isUpdateEvent: true)
    }
}

@MainActor
private final class HomeAssetsRowCell: FirstRowCell {
    private var heightConstraint: NSLayoutConstraint?
    private let header = InsetSectionHeaderCell()

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        contentView.backgroundColor = .clear
        header.configure(title: lang("Collectibles"))
        header.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(header)
        NSLayoutConstraint.activate([
            header.topAnchor.constraint(equalTo: contentView.topAnchor),
            header.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            header.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            header.heightAnchor.constraint(equalToConstant: InsetSectionHeader.height),
        ])
        let heightConstraint = contentView.heightAnchor.constraint(equalToConstant: 0).withPriority(.init(999))
        heightConstraint.isActive = true
        self.heightConstraint = heightConstraint
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    func update(height: CGFloat) {
        heightConstraint?.constant = height
        self.height = height
    }

    /// The assets view is shared between cell instances, so ownership follows the actual view
    /// hierarchy, and the shared view only gets edge constraints that die with it when another
    /// cell takes it over — its height is defined solely by the hosting cell
    func host(assetsView: UIView, height: CGFloat) {
        if assetsView.superview !== contentView {
            assetsView.removeFromSuperview()
            assetsView.translatesAutoresizingMaskIntoConstraints = false
            contentView.addSubview(assetsView)
            NSLayoutConstraint.activate([
                assetsView.topAnchor.constraint(equalTo: header.bottomAnchor),
                assetsView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
                assetsView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
                assetsView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            ])
        }
        update(height: height)
    }
}

extension S {
    static var bhvTopAdjustment: CGFloat {
        if IOS_26_MODE_ENABLED, #available(iOS 26, iOSApplicationExtension 26, *) {
            6
        } else {
            0
        }
    }
    static var updateStatusViewTopAdjustment: CGFloat {
        if IOS_26_MODE_ENABLED, #available(iOS 26, iOSApplicationExtension 26, *) {
            3.33
        } else {
            0
        }
    }
}
