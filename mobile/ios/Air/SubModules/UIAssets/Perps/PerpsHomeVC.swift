import UIActivityList
import UIComponents
import UIKit
import WalletContext
import WalletCore

private typealias PerpsSection = ActivityListViewController.CustomSectionDescriptor

@MainActor
public final class PerpsHomeVC: WViewController {
    public var onLoadMoreActivity: (() -> Void)?
    public var onVisibilityChanged: ((Bool) -> Void)?
    public var onOpenOnboarding: ((StoriesPresentationSource) -> Void)?
    public var onDismissOnboarding: (() -> Void)?
    private var data: PerpsHomeDisplayData
    private let onAction: (PerpsHomeAction) -> Void
    private let positions = PerpsPositionsSectionDataProvider(id: "positions", showsHeader: false, topSpacing: 0)
    private let balanceWithdrawal = PerpsBalanceWithdrawalSectionDataProvider()
    private let operations = OperationsSectionDataProvider(id: "operations", bottomSpacing: 16)
    private let collection = PerpsCollectionView()
    private let activity = PerpsActivitySectionDataProvider()
    private var previousShowsChange: Bool?
    private var previousPositions: PerpsPositionsDisplayData?
    private var previousShowsOnboarding: Bool?
    private var previousCardIDs: [String]?
    /// The cards over the market that come and go
    private static let cardSectionIDs: Set<String> = ["account-notice", "operation", "data-status", "region-status"]
    private var hasCompletedInitialAppearance = false
    private lazy var summaryRegistration = UICollectionView.CellRegistration<PerpsPositionsSummaryCell, PerpsPositionsDisplayData> { cell, _, data in
        cell.configure(data)
    }
    private lazy var onboardingRegistration = UICollectionView.CellRegistration<PerpsOnboardingBannerCell, String> { [weak self] cell, _, _ in
        cell.onOpen = { [weak self, weak cell] in
            guard let self, let cell, data.showsOnboarding else { return }
            onOpenOnboarding?(cell.presentationSource())
        }
        cell.onDismiss = { [weak self] in self?.onDismissOnboarding?() }
    }
    private lazy var marketRegistration = UICollectionView.CellRegistration<MarketSectionCell, MarketSectionDisplayData> { [weak self] cell, _, section in
        guard let self else { return }
        let margins = collection.directionalLayoutMargins
        cell.market.configure(section, insets: .init(top: 0, leading: margins.leading + 16, bottom: 0, trailing: margins.trailing + 16),
                              onSeeAll: { [weak self] in self?.onAction(.marketSection(section.id)) },
                              onSelect: { [weak self] in self?.onAction(.marketToken(sectionID: section.id, tokenID: $0.id)) })
    }
    private let dividerRegistration = UICollectionView.CellRegistration<PerpsMarketDividerCell, String> { cell, _, title in
        cell.configure(title: title)
    }
    private let accountNoticeRegistration = UICollectionView.CellRegistration<AccountNoticeCell, String> { cell, _, message in
        cell.configure(message: message)
        cell.accessibilityIdentifier = "futures_home_account_notice"
    }
    private lazy var regionStatusRegistration = UICollectionView.CellRegistration<StatusRowCell, StatusRowDisplayData> { [weak self] cell, _, status in
        cell.row.accessibilityIdentifier = "futures_home_region_status"
        cell.configure(status)
        cell.onSelect = { [weak self] in
            guard case .info(let title, let message) = status.accessory else { return }
            self?.showTip(title: title, message: message)
        }
    }
    private lazy var dataStatusRegistration = UICollectionView.CellRegistration<StatusRowCell, StatusRowDisplayData> { [weak self] cell, _, status in
        cell.row.accessibilityIdentifier = "futures_home_data_status"
        cell.configure(status)
        cell.onSelect = { [weak self] in self?.onAction(.refresh) }
    }
    private lazy var operationRegistration = UICollectionView.CellRegistration<UICollectionViewListCell, PerpsOperationStatusDisplayData> { cell, _, data in
        var content = cell.defaultContentConfiguration()
        content.text = data.title
        content.applyTextStyle(.bodyStrong, scaling: .dynamic)
        content.secondaryText = data.message
        content.secondaryTextProperties.font = WTypography.uiFont(.supporting, scaling: .dynamic)
        content.secondaryTextProperties.adjustsFontForContentSizeCategory = true
        content.secondaryTextProperties.color = .air.secondaryLabel
        content.secondaryTextProperties.numberOfLines = 0
        content.image = UIImage(systemName: "clock")
        cell.contentConfiguration = content
        let dismiss = UIButton(type: .system)
        dismiss.setImage(UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold)), for: .normal)
        dismiss.tintColor = .air.secondaryLabel
        dismiss.accessibilityLabel = lang("Hide")
        dismiss.accessibilityIdentifier = "futures_home_operation_dismiss"
        dismiss.addAction(UIAction { _ in data.onDismiss() }, for: .touchUpInside)
        dismiss.widthAnchor.constraint(equalToConstant: 44).isActive = true
        dismiss.heightAnchor.constraint(equalToConstant: 44).isActive = true
        cell.accessories = [.customView(configuration: .init(customView: dismiss, placement: .trailing()))]
        cell.accessibilityIdentifier = "futures_home_operation_banner"
        var background = UIBackgroundConfiguration.listGroupedCell()
        background.backgroundColor = .air.groupedItem
        background.cornerRadius = 16
        cell.backgroundConfiguration = background
    }

    public init(data: PerpsHomeDisplayData, onAction: @escaping (PerpsHomeAction) -> Void) {
        self.data = data
        self.onAction = onAction
        super.init(nibName: nil, bundle: nil)
    }
    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    public override func viewDidLoad() {
        super.viewDidLoad()
        title = lang("Futures")
        view.backgroundColor = .air.groupedBackground
        view.addStretchedToBounds(subview: collection)
        collection.onNearBottom = { [weak self] in self?.onLoadMoreActivity?() }
        collection.accessibilityIdentifier = "futures_home_content"
        collection.contentInset.bottom = 32
        positions.onAction = { [weak self] in self?.onAction($0) }
        balanceWithdrawal.onSelect = { [weak self] in self?.onAction(.withdrawBalance) }
        activity.onSelect = { [weak self] in self?.onAction(.activity($0)) }
        MarketSectionContentView.prepareForUse()
        _ = summaryRegistration; _ = onboardingRegistration; _ = marketRegistration; _ = operationRegistration; _ = accountNoticeRegistration
        _ = regionStatusRegistration; _ = dataStatusRegistration
        render()
    }

    public func update(data: PerpsHomeDisplayData) {
        self.data = data
        if isViewLoaded { render() }
    }

    private func render() {
        let data = data
        positions.data = data.positions
        var sections: [any ActivityListViewController.CustomSectionDataProvider] = []
        if let accountNotice = data.accountNotice {
            sections.append(PerpsSection(id: "account-notice", contentInsets: .init(top: 8, leading: 16, bottom: 0, trailing: 16)) { [weak self] collection, index in
                guard let self else { return UICollectionViewCell() }
                return collection.dequeueConfiguredReusableCell(using: accountNoticeRegistration, for: index, item: accountNotice)
            })
        } else if data.showsOnboarding {
            sections.append(PerpsSection(id: "onboarding", contentInsets: .init(top: 0, leading: 16, bottom: 0, trailing: 16)) { [weak self] collection, index in
                guard let self else { return UICollectionViewCell() }
                return collection.dequeueConfiguredReusableCell(using: onboardingRegistration, for: index, item: "onboarding")
            })
        } else if data.positions.status != .ready || data.positions.hasOpenPositions {
            sections.append(PerpsSection(id: "summary", contentInsets: .zero) { [weak self] collection, index in
                guard let self else { return UICollectionViewCell() }
                return collection.dequeueConfiguredReusableCell(using: summaryRegistration, for: index, item: data.positions)
            })
        }
        // The onboarding card ends at its own edge, so a card right under it keeps the space cards keep between them
        operations.cards = data.operations
        operations.topSpacing = sections.last?.id == "onboarding" ? 16 : 0
        if !operations.cards.isEmpty { sections.append(operations) }
        if let operation = data.operationStatus {
            let top: CGFloat = sections.last?.id == "onboarding" ? 16 : 0
            sections.append(PerpsSection(id: "operation", contentInsets: .init(top: top, leading: 16, bottom: 16, trailing: 16),
                                         onSelect: operation.onSelect) { [weak self] collection, index in
                guard let self else { return UICollectionViewCell() }
                return collection.dequeueConfiguredReusableCell(using: operationRegistration, for: index, item: operation)
            })
        }
        let statusTop: CGFloat = sections.last?.id == "onboarding" ? 16 : 0
        if data.accountNotice == nil, let status = data.dataStatus {
            sections.append(PerpsSection(id: "data-status", contentInsets: .init(top: statusTop, leading: 16, bottom: 16, trailing: 16)) { [weak self] collection, index in
                guard let self else { return UICollectionViewCell() }
                return collection.dequeueConfiguredReusableCell(using: dataStatusRegistration, for: index, item: status)
            })
        } else if data.accountNotice == nil, let status = data.regionStatus {
            sections.append(PerpsSection(id: "region-status", contentInsets: .init(top: statusTop, leading: 16, bottom: 16, trailing: 16)) { [weak self] collection, index in
                guard let self else { return UICollectionViewCell() }
                return collection.dequeueConfiguredReusableCell(using: regionStatusRegistration, for: index, item: status)
            })
        }
        if data.accountNotice == nil, !positions.itemIdentifiers.isEmpty { sections.append(positions) }
        balanceWithdrawal.data = data.accountNotice == nil ? data.balanceWithdrawal : nil
        if !balanceWithdrawal.itemIdentifiers.isEmpty { sections.append(balanceWithdrawal) }
        if let lastMarketID = data.marketSections.last?.id {
            sections.append(PerpsSection(id: "market-divider", height: 70) { [weak self] collection, index in
                guard let self else { return UICollectionViewCell() }
                return collection.dequeueConfiguredReusableCell(using: dividerRegistration, for: index, item: lang("Futures Market"))
            })
            for var section in data.marketSections {
                for index in section.tokens.indices { section.tokens[index].isStale = data.isMarketStale }
                let bottomSpacing: CGFloat = section.id == lastMarketID ? 0 : 24
                let margins = collection.directionalLayoutMargins
                // Market sections apply their own insets so carousel cells are recycled at the viewport edges
                sections.append(PerpsSection(id: "market:" + section.id, contentInsets: .init(top: 0, leading: -margins.leading, bottom: bottomSpacing, trailing: -margins.trailing)) { [weak self] collection, index in
                    guard let self else { return UICollectionViewCell() }
                    return collection.dequeueConfiguredReusableCell(using: marketRegistration, for: index, item: section)
                })
            }
        }
        activity.activities = data.activities
        activity.isStale = data.isActivityStale
        if !activity.itemIdentifiers.isEmpty { sections.append(activity) }
        let showsChange = PerpsPositionsSummaryCell.showsChange(for: data.positions)
        let animatePositions = data.positions.shouldAnimatePositionsChange(from: previousPositions)
        let animateHeight = previousPositions?.status == .ready && previousShowsChange != nil && previousShowsChange != showsChange
        let animateOnboarding = previousPositions?.accountID == data.positions.accountID
            && previousShowsOnboarding != nil && previousShowsOnboarding != data.showsOnboarding
        // A banner or a status row comes and goes with the rows under it moving to make room, as on the wallet home
        let cardIDs = sections.map(\.id).filter(Self.cardSectionIDs.contains) + data.operations.map(\.id)
        let animateCards = previousPositions?.accountID == data.positions.accountID && previousCardIDs != nil
            && previousCardIDs != cardIDs
        let animated = (animatePositions || animateHeight || animateOnboarding || animateCards) && hasCompletedInitialAppearance
            && viewIfLoaded?.window != nil && AppStorageHelper.animations && !UIAccessibility.isReduceMotionEnabled
        previousShowsChange = showsChange
        previousPositions = data.positions
        previousShowsOnboarding = data.showsOnboarding
        previousCardIDs = cardIDs
        collection.update(sections: sections, animatingDifferences: animated)
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // A replacement account can be laid out offscreen before the pager
        // supplies its safe area. Keep the initial header below that inset.
        if !hasCompletedInitialAppearance { scrollToTop(animated: false) }
    }
    public override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if !hasCompletedInitialAppearance {
            scrollToTop(animated: false)
            hasCompletedInitialAppearance = true
        }
        collection.visibleCells.compactMap { $0 as? PerpsPositionsSummaryCell }.forEach { $0.setPrivacyAnimationActive(true) }
        onVisibilityChanged?(true)
    }
    public override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        collection.visibleCells.compactMap { $0 as? PerpsPositionsSummaryCell }.forEach { $0.setPrivacyAnimationActive(false) }
        onVisibilityChanged?(false)
    }
    // Embedded roots supply insets even when a replacement child has no inherited safe area
    public func updateScrollInsets(_ safeAreaInsets: UIEdgeInsets, layoutMargins: UIEdgeInsets) {
        loadViewIfNeeded()
        if collection.updateHorizontalMargins(layoutMargins) { render() }
        // The first card stands as far below the tabs as the Agent's pinned digests do
        let topInset = safeAreaInsets.top == 0 ? 16 : safeAreaInsets.top + 3
        let insets = UIEdgeInsets(top: topInset, left: 0, bottom: safeAreaInsets.bottom + 32, right: 0)
        guard collection.contentInsetAdjustmentBehavior != .never || collection.contentInset != insets else { return }
        let wasAtTop = abs(collection.contentOffset.y + collection.adjustedContentInset.top) < 0.5
        collection.contentInsetAdjustmentBehavior = .never
        collection.contentInset = insets
        if wasAtTop || !hasCompletedInitialAppearance { scrollToTop(animated: false) }
    }
    public override func scrollToTop(animated: Bool) { collection.setContentOffset(CGPoint(x: 0, y: -collection.adjustedContentInset.top), animated: animated) }
}

@MainActor
public final class PerpsPositionsVC: WViewController {
    public var onVisibilityChanged: ((Bool) -> Void)?
    private var data: PerpsPositionsDisplayData
    private let onAction: (PerpsHomeAction) -> Void
    private let positions: PerpsPositionsSectionDataProvider
    private let collection = PerpsCollectionView()
    private var previousPositions: PerpsPositionsDisplayData?
    public init(data: PerpsPositionsDisplayData, product: PerpsPositionsDisplayData.Product = .futures, onAction: @escaping (PerpsHomeAction) -> Void) {
        self.data = data
        self.onAction = onAction
        positions = PerpsPositionsSectionDataProvider(id: "positions", product: product, showsHeader: false, previewLimit: nil)
        super.init(nibName: nil, bundle: nil)
    }
    @available(*, unavailable) required init?(coder: NSCoder) { nil }
    public override func viewDidLoad() {
        super.viewDidLoad()
        title = lang("Open Positions")
        view.backgroundColor = .air.groupedBackground
        view.addStretchedToBounds(subview: collection)
        collection.accessibilityIdentifier = "futures_positions_list"
        collection.contentInset.bottom = 32
        positions.onAction = { [weak self] in self?.onAction($0) }
        render()
    }
    public override func viewDidAppear(_ animated: Bool) { super.viewDidAppear(animated); onVisibilityChanged?(true) }
    public override func viewDidDisappear(_ animated: Bool) { super.viewDidDisappear(animated); onVisibilityChanged?(false) }
    public func update(data: PerpsPositionsDisplayData) {
        self.data = data
        if isViewLoaded { render() }
    }
    private func render() {
        positions.data = data
        let animated = data.shouldAnimatePositionsChange(from: previousPositions)
            && viewIfLoaded?.window != nil && AppStorageHelper.animations && !UIAccessibility.isReduceMotionEnabled
        previousPositions = data
        collection.update(sections: [positions], animatingDifferences: animated)
    }
}
