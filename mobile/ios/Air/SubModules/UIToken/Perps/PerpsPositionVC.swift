import Dependencies
import GraphKit
import SwiftUI
import UIKit
import UIComponents
import WalletContext
import WalletCore

@MainActor
public final class PerpsPositionVC: WViewController, UIScrollViewDelegate {
    @Dependency(\.sensitiveData) private var sensitiveData
    public let accountId: String?
    public var onLoadMoreActivity: (() -> Void)?
    public var tokenId: String { data.market.token.tokenId }
    public var onVisibilityChanged: ((Bool) -> Void)?
    public var isPreparingClose = false {
        didSet { if isViewLoaded { updateActionButtons() } }
    }
    private(set) var data: PerpsPositionDisplayData
    let onSelectPeriod: (ApiPriceHistoryPeriod) -> Void
    private let onAction: (PerpsPositionAction) -> Void
    private var heroController: UIHostingController<PerpsPositionView>?
    private var detailsController: UIHostingController<PerpsPositionView>?
    private lazy var infoModel = TokenInfoModel(state: .summary(data.market.infoSummary), hasBalance: true)
    private let infoCard = TokenInfoCardView(sizesItself: true)
    private let banners = OperationBannerStackView()
    private var detailsView: AssetDetailsView?
    private var titleKey: String?
    private lazy var activitySection = PerpsPositionActivitySectionView { [weak self] id in
        self?.onAction(.activity(id))
    }
    private lazy var chartView = TokenExpandableChartView(usesStoredPresentation: false) { [weak self] in
        self?.view.layoutIfNeeded()
    }
    private lazy var editButton = makeButton(title: lang("PerpsEditPositionAction"), style: .secondary, action: .edit)
    private lazy var closeButton = makeButton(title: lang("PerpsClosePositionAction"), style: .primary, action: .close)
    private lazy var closeButtonPresenter = DraftButtonPresenter(button: closeButton)
    private lazy var editLock = PerpsRegionLock(button: editButton, owner: self)
    private lazy var closeLock = PerpsRegionLock(button: closeButton, owner: self)

    public init(accountId: String? = nil, data: PerpsPositionDisplayData, onSelectPeriod: @escaping (ApiPriceHistoryPeriod) -> Void,
                onAction: @escaping (PerpsPositionAction) -> Void) {
        self.accountId = accountId
        self.data = data
        self.onSelectPeriod = onSelectPeriod
        self.onAction = onAction
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public override func viewDidLoad() {
        super.viewDidLoad()
        configureNavigationItemWithTransparentBackground()
        view.backgroundColor = .air.groupedBackground
        let hero = addHostingController(PerpsPositionView(data: data, part: .hero))
        hero.sizingOptions = .intrinsicContentSize
        heroController = hero
        let details = addHostingController(PerpsPositionView(data: data, part: .details))
        details.sizingOptions = .intrinsicContentSize
        detailsController = details
        // The banners of the position's operations go under its hero, as under the summary of Futures home
        let layout = AssetDetailsView(sections: [hero.view, banners, details.view, chartView, infoCard, activitySection],
                                      buttons: [editButton, closeButton])
        // The app's toasts rest above the buttons at the bottom, as above the toolbar of the main screens
        toastController.keepAbove(layout.actionsTopGuide, spacing: ToastController.spacingAboveBar)
        detailsView = layout
        layout.content.setCustomSpacing(24, after: hero.view)
        layout.content.setCustomSpacing(24, after: banners)
        layout.content.setCustomSpacing(24, after: details.view)
        layout.scrollView.delegate = self
        layout.scrollView.accessibilityIdentifier = "futures_position_content"
        infoCard.configure(model: infoModel, onHeightChange: { [weak layout] in layout?.layoutKeepingScrollPosition() })
        layout.install(in: view)
        addCustomNavigationBarBackground(color: .air.groupedBackground)
        applyData()
        observe { [weak self] in self?.updateChartAnnotations() }
    }

    public func scrollViewDidScroll(_ scrollView: UIScrollView) {
        if scrollView.contentOffset.y + scrollView.bounds.height > scrollView.contentSize.height - 300 {
            onLoadMoreActivity?()
        }
    }

    public override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        onVisibilityChanged?(true)
    }

    public override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        onVisibilityChanged?(false)
    }

    /// Ignores snapshots of another position.
    public func update(data: PerpsPositionDisplayData) {
        guard data.id == self.data.id else { return }
        self.data = data
        if isViewLoaded { applyData() }
    }

    private func applyData() {
        updateTitle()
        heroController?.rootView = PerpsPositionView(data: data, part: .hero)
        detailsController?.rootView = PerpsPositionView(data: data, part: .details)
        banners.configure(data.market.operations)
        infoModel.configure(state: .summary(data.market.infoSummary))
        infoCard.modelStateDidChange()
        activitySection.configure(activities: data.activities, title: data.activityTitle, isStale: data.isActivityStale)
        activitySection.isHidden = data.activities.isEmpty
        chartView.configure(token: data.market.token, price: data.market.price, percentChange24h: data.market.percentChange24h,
                            baseCurrency: data.market.baseCurrency, period: data.market.period, showsTokenIcon: false,
                            priceTitle: L10n.perpsAssetPrice(asset: data.market.token.name), historyData: data.market.history,
                            isHistoryRestored: data.market.isHistoryRestored, isHistoryStale: data.market.isHistoryRestored,
                            isValueStale: data.market.isStale,
                            onPeriodChange: { [weak self] in self?.onSelectPeriod($0) })
        updateChartAnnotations()
        updateActionButtons()
    }

    private func updateChartAnnotations() {
        let isAmountHidden = sensitiveData.isHidden
        let activities = Dictionary(data.activities.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        chartView.setAnnotations(
            markers: data.chartOverlay.trades.map {
                Self.chartMarker($0, activity: activities[$0.id], isAmountHidden: isAmountHidden)
            },
            levels: Self.chartLevels(data.chartOverlay)
        )
    }

    private func updateTitle() {
        let token = data.market.token.symbol
        let direction = data.direction
        let leverage = L10n.perpsLeverageDirection(
            leverage: data.leverage.formatted(.number.locale(.forNumberFormatters)),
            direction: lang(direction == .long ? "Long" : "Short"))
        let key = token + " " + leverage
        guard key != titleKey else { return }
        titleKey = key
        title = token
        let titleLabel = NavigationHeader2.makeTitleLabel(token)
        let badge = BadgeView(style: .large)
        let color: UIColor = direction == .long ? .air.positiveAmount : .air.negativeAmount
        badge.configure(text: leverage, foregroundColor: color, backgroundColor: color.withAlphaComponent(0.15), content: .default)
        let header = NavigationHeader2()
        header.setStack(of: [titleLabel, badge], spacing: 4)
        header.accessibilityElementsHidden = false
        navigationItem.titleView = header
        navigationItem.accessibilityLabel = key
    }

    private func updateActionButtons() {
        detailsView?.setActionNotice(data.market.tradingUnavailableReason, isInformational: data.market.isUnavailableReasonInformational)
        editButton.isEnabled = data.market.canTrade && !isPreparingClose
        closeButtonPresenter.apply(.init(title: .text(lang("PerpsClosePositionAction")),
                                         isEnabled: data.canClose && !isPreparingClose,
                                         showLoading: isPreparingClose))
        editLock.update(message: data.market.regionLimit)
        closeLock.update(message: data.isCloseLocked ? data.market.regionLimit : nil)
    }

    private func makeButton(title: String, style: WButtonStyle, action: PerpsPositionAction) -> WButton {
        let button = WButton(style: style)
        button.customTitleFont = WButton.capsuleFont
        button.setTitle(title, for: .normal)
        button.accessibilityIdentifier = "futures_position_" + (style == .primary ? "close" : "edit")
        if style == .secondary { button.customTintColor = .label }
        button.addAction(UIAction { [weak self] _ in
            guard let self, !isPreparingClose else { return }
            onAction(action)
        }, for: .touchUpInside)
        return button
    }

    private static func chartMarker(_ trade: PerpsPositionChartOverlay.Trade, activity: PerpsTradeActivity?,
                                    isAmountHidden: Bool) -> CompactLineChartMarker {
        let (image, color): (UIImage, UIColor) = switch trade.direction {
        case .buy: (.airBundle("PerpsLong"), .air.positiveAmount)
        case .sell: (.airBundle("PerpsShort"), .air.negativeAmount)
        case .liquidation: (.airBundle("PerpsActivityLiquidated"), .air.negativeAmount)
        }
        let time = MwChartDateFormatter.portfolioChart.singleDateString(
            from: Date(timeIntervalSince1970: trade.timestamp), includesTime: true
        )
        let details = activity.map {
            CompactLineChartMarkerDetails(time: time, title: $0.title,
                                          value: isAmountHidden ? hiddenAmount : $0.amount.text,
                                          valueColor: isAmountHidden ? .air.secondaryLabel : $0.amount.tone.uiColor)
        }
        return CompactLineChartMarker(timestamp: trade.timestamp, value: trade.price, image: image, color: color, details: details)
    }

    private static let hiddenAmount = "***"

    private static func chartLevels(_ overlay: PerpsPositionChartOverlay) -> [CompactLineChartLevel] {
        var levels: [CompactLineChartLevel] = []
        if let entryPrice = overlay.entryPrice {
            levels.append(CompactLineChartLevel(value: entryPrice, label: lang("$perps_chart_entry"),
                                                color: .air.secondaryLabel,
                                                labelBackgroundColor: UIColor.air.secondaryLabel.withAlphaComponent(0.12)))
        }
        if let liquidationPrice = overlay.liquidationPrice {
            levels.append(CompactLineChartLevel(value: liquidationPrice, label: lang("$perps_chart_liquidation"),
                                                color: .air.negativeAmount,
                                                labelBackgroundColor: UIColor.air.negativeAmount.withAlphaComponent(0.15)))
        }
        return levels
    }
}
