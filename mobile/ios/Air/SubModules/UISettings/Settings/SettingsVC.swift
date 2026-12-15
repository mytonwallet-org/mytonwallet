//
//  SettingsVC.swift
//  UISettings
//
//  Created by Sina on 6/26/24.
//

import UIKit
import UIPasscode
import UIComponents
import WalletCore
import WalletContext
import Dependencies
import Perception

private let log = Log("SettingsVC")

@MainActor
public class SettingsVC: SettingsBaseVC, Sendable, WalletCoreData.EventsObserver, UICollectionViewDelegate {
    
    private typealias Section = SettingsSection.Section
    private typealias Row = SettingsItem.Identifier
    
    private var collectionView: UICollectionView!
    private var dataSource: UICollectionViewDiffableDataSource<Section, Row>!
    private var settingsHeaderView = SettingsHeaderView()
    private var navBarBlurView: UIView?
    private var pauseReloadData: Bool = false
    private var isVisible = false
    private var shouldShowPortfolio = false
    private var reserveKeyStatus: ReserveKeyStatus?
    private var isExpandedSplitLayout: Bool {
        splitViewController?.isCollapsed == false
    }
        
    @Dependency(\.accountStore.currentAccountId) private var currentAccountId
    @AccountContext(source: .current) private var account: MAccount
        
    public override func viewDidLoad() {
        super.viewDidLoad()
        title = lang("Settings")

        setupViews()
        WalletCoreData.add(eventObserver: self)
        observe { [weak self] in
            self?.setUpdateStatus(WalletUpdateStatusModel.shared.state)
        }
        observe { [weak self] in
            guard let self else { return }
            let shouldShowPortfolio = ($account.balanceUsd ?? 0) > 0
            guard self.shouldShowPortfolio != shouldShowPortfolio else { return }
            self.shouldShowPortfolio = shouldShowPortfolio
            reloadData(animated: true)
        }
        observe { [weak self] in
            guard let self else { return }
            // A record found or expired in the background changes its row while Settings stays open
            let reserveKeyStatus = $account.reserveKeyStatus
            guard self.reserveKeyStatus != reserveKeyStatus else { return }
            self.reserveKeyStatus = reserveKeyStatus
            reloadData(animated: false)
        }
    }
    
    public override func viewWillAppear(_ animated: Bool) {
        settingsHeaderView.shouldPreserveTitleWidth = animated
        super.viewWillAppear(animated)
        isVisible = true
        pauseReloadData = false
        updateHeader()
        reloadData(animated: false)
        syncScrollDrivenChrome()
    }

    public override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        settingsHeaderView.shouldPreserveTitleWidth = false
        syncScrollDrivenChrome()
    }

    public override func viewWillDisappear(_ animated: Bool) {
        settingsHeaderView.shouldPreserveTitleWidth = true
        super.viewWillDisappear(animated)
    }

    public override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        isVisible = false
    }

    private func setupViews() {
        if IS_DEBUG_OR_TESTFLIGHT_DEFAULT {
            settingsHeaderView.onLargeAvatarLongPress = {
                AppActions.showDebugView()
            }
        }
        configureNavigationItems()
        navigationItem.titleView = settingsHeaderView.headerTouchTarget
        
        var _configuration = UICollectionLayoutListConfiguration(appearance: .insetGrouped)
        _configuration.trailingSwipeActionsConfigurationProvider = { [weak self] indexPath in
            if case .account(let accountId) = self?.dataSource.itemIdentifier(for: indexPath) {
                let deleteAction = UIContextualAction(style: .destructive, title: lang("Remove Wallet")) { _, _, callback in
                    self?.signoutPressed(removingAccountId: accountId, callback: callback)
                }
                let actions = UISwipeActionsConfiguration(actions: [deleteAction])
                actions.performsFirstActionWithFullSwipe = true
                return actions
            }
            return nil
        }
        if IOS_26_MODE_ENABLED, #available(iOS 26, iOSApplicationExtension 26, *) {
        } else {
            _configuration.separatorConfiguration.color = .air.separator
        }
        _configuration.separatorConfiguration.bottomSeparatorInsets.leading = 62
        _configuration.headerMode = .none
        
        let topSectionInset = settingsHeaderView.layoutGeometry.topSectionInset
        let layout = UICollectionViewCompositionalLayout(sectionProvider: { [weak self] sectionIdx, env in
            var configuration = _configuration
            configuration.footerMode = sectionIdx + 1 == self?.collectionView.numberOfSections ? .supplementary : .none
            let section = NSCollectionLayoutSection.list(using: configuration, layoutEnvironment: env)
            section.contentInsets.top = sectionIdx == 0 ? topSectionInset : 0
            section.contentInsets.bottom = 16
            return section
        })
        
        collectionView = UICollectionView(frame: .zero, collectionViewLayout: layout)
        collectionView.translatesAutoresizingMaskIntoConstraints = false
        collectionView.register(SettingsItemCell.self, forCellWithReuseIdentifier: "settingsItem")
        collectionView.register(FooterView.self, forSupplementaryViewOfKind: UICollectionView.elementKindSectionFooter, withReuseIdentifier: UICollectionView.elementKindSectionFooter)
        collectionView.delegate = self
        collectionView.delaysContentTouches = false
        collectionView.allowsSelection = true
        collectionView.showsVerticalScrollIndicator = false
        collectionView.showsHorizontalScrollIndicator = false
        collectionView.contentInset.top = settingsHeaderView.layoutGeometry.scrollTopContentInset
        collectionView.backgroundColor = .air.groupedBackground
        if IOS_26_MODE_ENABLED, #available(iOS 26, iOSApplicationExtension 26, *) {
            collectionView.topEdgeEffect.isHidden = true
        }

        let listCellRegistration = AccountListCell.makeRegistration(
            showsAddress: false,
            accessibilityIdentifier: "settings_account_row",
            contextMenuConfigurationProvider: { accountId in
                WalletNameContextMenu.makeConfiguration(accountId: { accountId })
            }
        )
        
        dataSource = UICollectionViewDiffableDataSource<Section, Row>(collectionView: collectionView) { [weak self] (collectionView, indexPath, itemIdentifier) -> UICollectionViewCell? in
            guard let self else { fatalError() }
            let settingsItem = itemIdentifier.content
            switch itemIdentifier {
            case .account(accountId: let accountId):
                return collectionView.dequeueConfiguredReusableCell(using: listCellRegistration, for: indexPath, item: accountId)
            default:
                guard let cell = collectionView.dequeueReusableCell(withReuseIdentifier: "settingsItem", for: indexPath) as? SettingsItemCell else { return nil }
                cell.configure(
                    with: settingsItem,
                    value: value(for: settingsItem)
                )
                return cell
            }
        }
        dataSource.supplementaryViewProvider = { [weak self] collectionView, kind, indexPath in
            switch kind {
            case UICollectionView.elementKindSectionFooter:
                let cell = collectionView.dequeueReusableSupplementaryView(ofKind: kind, withReuseIdentifier: kind, for: indexPath) as! FooterView
                cell.bounds = CGRect(x: 0, y: 0, width: collectionView.contentSize.width, height: 46)
                let g = UITapGestureRecognizer(target: self, action: #selector(SettingsVC.onVersionMultipleTap(_:)))
                g.numberOfTapsRequired = 5
                cell.addGestureRecognizer(g)
                return cell
            default:
                return nil
            }
        }
        dataSource.apply(makeSnapshot(), animatingDifferences: false)
        
        view.addSubview(collectionView)
        NSLayoutConstraint.activate([
            collectionView.topAnchor.constraint(equalTo: view.topAnchor),
            collectionView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            collectionView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            collectionView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        
        view.backgroundColor = .air.groupedBackground

        navBarBlurView = addCustomNavigationBarBackground(color: .air.groupedBackground)
        navBarBlurView?.alpha = 0
        navigationBarProgressiveBlurDelta = 24
        navigationBarProgressiveBlurMinY = max(0, settingsHeaderView.layoutGeometry.fullScrollRange - navigationBarProgressiveBlurDelta)
 
        settingsHeaderView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(settingsHeaderView)
        NSLayoutConstraint.activate([
            settingsHeaderView.topAnchor.constraint(equalTo: view.topAnchor),
            settingsHeaderView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            settingsHeaderView.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])

        syncScrollDrivenChrome()

        collectionView.reloadData()
    }

    public var morphAvatarView: UIView {
        loadViewIfNeeded()
        return settingsHeaderView.largeAvatarView
    }

    /// The avatar at the retained scroll offset, including when the destination bar has not been laid out yet.
    /// `islandShade` is the black over the top and the bottom of the avatar as it sinks into `island`, the Dynamic
    /// Island, from 0 to 1.
    public func morphAvatarState(
        navigationBarMidY: CGFloat
    ) -> (frame: CGRect, alpha: CGFloat, blurRadius: CGFloat, islandShade: (top: CGFloat, bottom: CGFloat), island: CGRect?) {
        loadViewIfNeeded()
        view.layoutIfNeeded()
        let offset = collectionView.contentOffset.y + collectionView.adjustedContentInset.top
        let state = settingsHeaderView.avatarState(
            scrollOffset: offset,
            navigationCenterY: settingsHeaderView.convert(CGPoint(x: 0, y: navigationBarMidY), from: view).y
        )
        return (
            settingsHeaderView.convert(state.frame, to: view),
            state.alpha,
            state.blurRadius,
            state.islandShade,
            settingsHeaderView.dynamicIsland.map { settingsHeaderView.convert($0, to: view) }
        )
    }

    private func configureNavigationItems() {
        let receiveBarButtonItem = UIBarButtonItem(
            title: lang("Receive"),
            image: UIImage.airBundle("QRIcon").withRenderingMode(.alwaysTemplate),
            primaryAction: UIAction { [weak self] _ in self?.showReceiveWithQR() }
        )
        receiveBarButtonItem.accessibilityIdentifier = "settings_qr_button"
        navigationItem.trailingItemGroups = [
            UIBarButtonItemGroup(
                barButtonItems: [receiveBarButtonItem, makeMoreBarButtonItem()],
                representativeItem: nil
            )
        ]
    }

    private func makeMoreBarButtonItem() -> UIBarButtonItem {
        UIBarButtonItem(
            title: lang("More"),
            image: UIImage(systemName: "ellipsis")?.withRenderingMode(.alwaysTemplate),
            menu: makeMoreMenu()
        )
    }

    private func setUpdateStatus(_ state: WalletUpdateStatus) {
        let previousGeometry = settingsHeaderView.layoutGeometry
        let scrollOffset = collectionView.contentOffset.y + collectionView.adjustedContentInset.top
        let animated = view.window != nil && !UIAccessibility.isReduceMotionEnabled
        settingsHeaderView.setUpdateStatus(state, animated: animated)
        let geometry = settingsHeaderView.layoutGeometry
        guard geometry.scrollTopContentInset != previousGeometry.scrollTopContentInset else { return }

        // Keep the collapse progress and leave fully scrolled content in place as the header resizes.
        let collapseProgress = clamp(scrollOffset / previousGeometry.fullScrollRange, to: 0...1)
        let nextScrollOffset = scrollOffset + (geometry.fullScrollRange - previousGeometry.fullScrollRange) * collapseProgress
        UIView.animate(
            withDuration: animated ? 0.3 : 0,
            delay: 0,
            options: [.beginFromCurrentState, .allowUserInteraction]
        ) {
            self.collectionView.contentInset.top = geometry.scrollTopContentInset
            self.collectionView.contentOffset.y = nextScrollOffset - self.collectionView.adjustedContentInset.top
            self.navigationBarProgressiveBlurMinY = max(0, geometry.fullScrollRange - self.navigationBarProgressiveBlurDelta)
            self.syncScrollDrivenChrome()
            self.view.layoutIfNeeded()
        }
    }

    private func syncScrollDrivenChrome() {
        guard let collectionView else { return }
        let offset = collectionView.contentOffset.y + collectionView.adjustedContentInset.top
        settingsHeaderView.update(scrollOffset: offset)
        navBarBlurView?.alpha = calculateNavigationBarProgressiveBlurProgress(offset)
    }
        
    public override func scrollToTop(animated: Bool) {
        collectionView?.setContentOffset(CGPoint(x: 0, y: -collectionView.adjustedContentInset.top), animated: animated)
    }
    
    private func selected(item: SettingsItem.Identifier, sourceView: UIView?) {
        switch item {
        case .editWalletName:
            AppActions.showRenameAccount(accountId: AccountStore.accountId!)
            
        case .account(let accountId):
            pauseReloadData = true // prevent showing new data while switching away from settings tab
            Task {
                do {
                    _ = try await AccountStore.activateAccount(accountId: accountId)
                    // Split layouts replace the tab's navigation controller when showing Home.
                    if let transitionView = splitViewController?.view ?? navigationController?.view,
                       transitionView.window != nil,
                       AppStorageHelper.animations, !UIAccessibility.isReduceMotionEnabled {
                        UIView.transition(with: transitionView, duration: 0.25,
                                          options: [.transitionCrossDissolve, .beginFromCurrentState, .allowUserInteraction]) {
                            UIView.performWithoutAnimation {
                                AppActions.showRootAfterAccountSwitch()
                                transitionView.layoutIfNeeded()
                            }
                        }
                    } else {
                        AppActions.showRootAfterAccountSwitch()
                    }
                } catch {
                    log.error("failed to activate account: \(accountId, .public) \(error, .public)")
                    AppActions.showError(error: error)
                }
            }
        case .walletSettings:
            AppActions.showWalletSettings()
        case .addAccount:
            AppActions.showAddWallet(network: .mainnet, sourceView: sourceView)
        case .notifications:
            navigationController?.pushViewController(NotificationsSettingsVC(), animated: true)
        case .appearance:
            navigationController?.pushViewController(AppearanceSettingsVC(), animated: true)
        case .assetsAndActivity:
            navigationController?.pushViewController(AssetsAndActivityVC(), animated: true)
        case .subwallets:
            Task { @MainActor in
                // The screen behind the passcode keeps the token for as long as it is open and
                // spends it when the user acts on it, not when it appears.
                if let enclaveToken = await UnlockVC.presentAuthAsync(
                    on: self,
                    sessionKind: .userPacedFlow,
                    // Loading variants and creating a subwallet each read the secret.
                    extraAuthUsages: 1
                ) {
                    self.navigationController?.pushViewController(SubwalletsVC(enclaveToken: enclaveToken), animated: true)
                }
            }
        case .connectedApps:
            navigationController?.pushViewController(ConnectedAppsVC(isModal: false), animated: true)
        case .language:
            AppActions.showSettings(section: .language)
        case .security:
            navigationController?.pushViewController(SecurityVC(), animated: true)
        case .quantumProtection:
            navigationController?.pushViewController(
                QuantumProtectionVC(accountContext: AccountContext(source: .current)),
                animated: true
            )
        case .walletVersions:
            navigationController?.pushViewController(WalletVersionsVC(), animated: true)
        case .tips:
            AppActions.openTipsChannel()
        case .helpCenter:
            let title = lang("Help Center")
            let url = Language.current == .ru ? HELP_CENTER_URL_RU : HELP_CENTER_URL
            navigationController?.pushPlainWebView(title: title, url: URL(string: url)!)
        case .support:
            // An operator answers in the Agent's chat when the config turns support on there, and the bot otherwise
            if isAgentSupportEnabled {
                AppActions.showAgentSupportRequest()
            } else {
                UIApplication.shared.open(SupportDiagnostics.supportURL)
            }
        case .about:
            let vc = AboutVC(showLegalSection: true)
            navigationController?.pushViewController(vc, animated: true)
        case .useResponsibly:
            navigationController?.pushViewController(UseResponsiblyVC(), animated: true)
        case .portfolio:
            AppActions.showPortfolio(accountContext: AccountContext(source: .current))
        }
    }
    
    private func signoutPressed(removingAccountId: String, callback: @escaping (Bool) -> ()) {
        let isCurrentAccount = removingAccountId == AccountStore.accountId
        let removingAccount = AccountStore.accountsById[removingAccountId] ?? DUMMY_ACCOUNT
        showDeleteAccountAlert(
            accountToDelete: removingAccount,
            isCurrentAccount: isCurrentAccount,
            onSuccess: {
                if isCurrentAccount {
                    AppActions.showHome(popToRoot: true)
                }
                callback(true)
            },
            onCancel: { [weak self] in
                self?.reloadData(animated: true)
                callback(false)
            },
            onFailure: { [weak self] error in
                log.error("delete account error: \(error)")
                self?.showAlert(error: error)
                callback(false)
            }
        )
    }
    
    @objc private func onVersionMultipleTap(_ gesture: UIGestureRecognizer) {
        if gesture.state == .ended {
            AppActions.showDebugView()
        }
    }
    
    private func showReceiveWithQR() {
        AppActions.showReceive(accountContext: AccountContext(source: .current), chain: nil)
    }

    private func removeWalllet() {
        if let accountId = AccountStore.accountId {
            signoutPressed(removingAccountId: accountId, callback: { _ in })
        }
    }
    
    private func makeMoreMenu() -> UIMenu {
        var items: [UIMenuElement] = []
        
        items += UIAction(title: lang("Remove Wallet"), image: UIImage(systemName: "trash"), attributes: .destructive) { [weak self] _ in
            self?.removeWalllet()
        }
                    
        return UIMenu(title: "", children: items)
    }
    
    // MARK: Data source
    
    private func makeSnapshot() -> NSDiffableDataSourceSnapshot<SettingsVC.Section, SettingsVC.Row> {
        var snapshot = NSDiffableDataSourceSnapshot<SettingsVC.Section, SettingsVC.Row>()
        snapshot.appendSections([.header])
        snapshot.appendItems([.editWalletName])
        
        if !isExpandedSplitLayout {
            snapshot.appendSections([.accounts])
            let currentAccountId = self.currentAccountId
            let otherAccounts = AccountStore.orderedAccountIds
                .filter { $0 != currentAccountId }
            if otherAccounts.count <= 6 {
                snapshot.appendItems(otherAccounts.map(SettingsItem.Identifier.account))
            } else {
                snapshot.appendItems(otherAccounts.prefix(5).map(SettingsItem.Identifier.account))
                snapshot.appendItems([.walletSettings])
            }
            
            snapshot.appendItems([.addAccount])
        }

        // Tabs & Modules
        if shouldShowPortfolio {
            snapshot.appendSections([.tabsAndModules])
            snapshot.appendItems([.portfolio])
        }

        // General section
        snapshot.appendSections([.general])
        snapshot.appendItems([.appearance])
        if AuthSupport.status.requiresAuthorization {
            snapshot.appendItems([.security])
        }
        if AccountStore.account?.supportsReserveKeys == true {
            snapshot.appendItems([.quantumProtection])
        }
        snapshot.appendItems([.assetsAndActivity])
        if currentAccountSupportsSubwallets() {
            snapshot.appendItems([.subwallets])
        }
        if let account = AccountStore.account,
           !account.isHardware,
           let count = AccountStore.walletVersionsData?.versions.count,
           count > 0 {
            snapshot.appendItems([.walletVersions])
        }
        if let count = DappsStore.dappsCount, count > 0 {
            snapshot.appendItems([.connectedApps])
        }
        snapshot.appendItems([.notifications])
        snapshot.appendItems([.language])

        // Questions and answers
        snapshot.appendSections([.questionAndAnswers])
        if ConfigStore.shared.config?.supportAccountsCount ?? 1 > 0 {
            snapshot.appendItems([.support])
        }
        snapshot.appendItems([.helpCenter])
        snapshot.appendItems([.tips])
        snapshot.appendItems([.useResponsibly])

        // About
        snapshot.appendSections([.about])
        snapshot.appendItems([.about])
                
        return snapshot
    }
    
    private func value(for item: SettingsItem) -> String? {
        if let value = item.value {
            // item already has a cached value on the item model
            return value
        }
        switch item.id {
        case .language:
            return Language.current.nativeName
        case .walletVersions:
            return AccountStore.walletVersionsData?.currentVersion
        case .quantumProtection:
            switch AccountContext(source: .current).reserveKeyStatus {
            case .ready: return lang("$qp_status_ready")
            case .pending: return lang("$qp_status_pending")
            case .notPrepared: return lang("$qp_status_not_ready")
            }
        case .connectedApps:
            return DappsStore.dappsCount != nil ? "\(DappsStore.dappsCount!)" : ""
        case .support:
            return isAgentSupportEnabled ? nil : "@\(SUPPORT_USERNAME)"
        default:
            return nil
        }
    }

    private var isAgentSupportEnabled: Bool {
        ConfigStore.shared.config?.isAgentSupportEnabled(at: .settings) == true
    }

    private func currentAccountSupportsSubwallets() -> Bool {
        guard let account = AccountStore.account, account.type == .mnemonic else {
            return false
        }

        return account.orderedChains.contains { chain, _ in account.supportsSubwallets(on: chain) }
    }

    // MARK: - Collection view delegate
    
    public func collectionView(_ collectionView: UICollectionView, shouldSelectItemAt indexPath: IndexPath) -> Bool {
        true
    }
    
    public func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        if let id = dataSource.itemIdentifier(for: indexPath) {
            log.info("didSelectItemAt \(indexPath, .public) -> \(id, .public)")
            selected(item: id, sourceView: collectionView.cellForItem(at: indexPath))
        }
        collectionView.deselectItem(at: indexPath, animated: true)
    }
    
    public func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        if collectionView.contentSize.height + view.safeAreaInsets.vertical > collectionView.frame.height {
            let requiredInset: CGFloat = max(16.0, collectionView.frame.height + 56.0 - collectionView.contentSize.height - view.safeAreaInsets.vertical)
            collectionView.contentInset.bottom = requiredInset
        }
    }
    
    public func scrollViewDidScroll(_ scrollView: UIScrollView) {
        syncScrollDrivenChrome()
    }
    
    public func scrollViewWillEndDragging(_ scrollView: UIScrollView,
                                          withVelocity velocity: CGPoint,
                                          targetContentOffset: UnsafeMutablePointer<CGPoint>) {
        let topInset = collectionView.adjustedContentInset.top
        let realTargetY = targetContentOffset.pointee.y + topInset
        let lg = settingsHeaderView.layoutGeometry
        let fullScrollRange = lg.fullScrollRange
        
        if realTargetY > 0 && collectionView.contentSize.height + view.safeAreaInsets.vertical > collectionView.frame.height {
            if realTargetY < fullScrollRange {
                var isGoingDown = targetContentOffset.pointee.y > scrollView.contentOffset.y
                if abs(velocity.y) < 5 {
                    isGoingDown = realTargetY < fullScrollRange * lg.collapseThreshold
                }
                if isGoingDown {
                    targetContentOffset.pointee.y = -topInset
                } else {
                    targetContentOffset.pointee.y = fullScrollRange - topInset
                }
            }
        }
    }

    // MARK: - Observer
    
    public nonisolated func walletCore(event: WalletCoreData.Event) {
        DispatchQueue.main.async { [self] in
            switch event {
            case .accountChanged:
                pauseReloadData = true // prevent showing new data while switching away from settings tab
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [self] in
                    pauseReloadData = false
                    reloadData(animated: false)
                    updateHeader()
                    // Settings can share a navigation stack with Home and other screens.
                    navigationController?.popToViewController(self, animated: false)
                }

            case .accountNameChanged:
                updateHeader()

            case .balanceChanged:
                updateHeaderBalance()

            case .notActiveAccountBalanceChanged:
                reloadData(animated: true)

            case .baseCurrencyChanged(to: _), .tokensChanged:
                updateHeaderBalance()
                reloadData(animated: true)
                
            case .stakingAccountData(let data):
                if data.accountId == AccountStore.accountId {
                    updateHeaderBalance()
                    reloadData(animated: true)
                }

            case .walletVersionsDataReceived:
                reloadData(animated: true)

            case .dappsCountUpdated:
                reloadData(animated: true)

            default:
                break
            }
        }
    }
    
    private func updateHeader() {
        if isVisible && !pauseReloadData {
            settingsHeaderView.updateAll()
        }
    }
    
    private func updateHeaderBalance() {
        if isVisible && !pauseReloadData {
            settingsHeaderView.updateBalance()
        }
    }
    
    private func reloadData(animated: Bool) {
        // viewWillAppear always refreshes the complete presentation.
        guard isVisible else { return }
        if animated {
            if !pauseReloadData {
                dataSource.apply(makeSnapshot(), animatingDifferences: animated)
            }
        } else {
            UIView.performWithoutAnimation {
                var snapshot = makeSnapshot()
                snapshot.reconfigureItems(snapshot.itemIdentifiers)
                dataSource.apply(snapshot, animatingDifferences: false)
            }
        }
    }
}
