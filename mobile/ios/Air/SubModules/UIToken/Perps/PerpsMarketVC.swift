import SwiftUI
import UIKit
import UIComponents
import WalletContext
import WalletCore

@MainActor
public final class PerpsMarketVC: WViewController {
    public let accountId: String?
    public var tokenId: String { data.token.tokenId }
    public var onVisibilityChanged: ((Bool) -> Void)?
    /// Replays the onboarding stories from the pill under the cards
    public var onOpenOnboarding: ((StoriesPresentationSource) -> Void)?
    private var data: PerpsMarketDisplayData
    let onSelectPeriod: (ApiPriceHistoryPeriod) -> Void
    private let onSelectDirection: (PerpsTradeDirection) -> Void
    private lazy var chartView = TokenExpandableChartView(usesStoredPresentation: false) { [weak self] in
        self?.view.layoutIfNeeded()
    }
    private lazy var infoModel = TokenInfoModel(state: .summary(data.infoSummary), hasBalance: false)
    private let infoCard = TokenInfoCardView(sizesItself: true)
    private let onboardingPill = PerpsOnboardingPill()
    private let banners = OperationBannerStackView()
    private var detailsView: AssetDetailsView?
    private lazy var longButton = makeTradeButton(.long)
    private lazy var shortButton = makeTradeButton(.short)
    private lazy var longLock = PerpsRegionLock(button: longButton, owner: self)
    private lazy var shortLock = PerpsRegionLock(button: shortButton, owner: self)

    public init(
        accountId: String? = nil,
        data: PerpsMarketDisplayData,
        onSelectPeriod: @escaping (ApiPriceHistoryPeriod) -> Void,
        onSelectDirection: @escaping (PerpsTradeDirection) -> Void
    ) {
        self.accountId = accountId
        self.data = data
        self.onSelectPeriod = onSelectPeriod
        self.onSelectDirection = onSelectDirection
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public override func viewDidLoad() {
        super.viewDidLoad()
        configureNavigationItemWithTransparentBackground()
        view.backgroundColor = .air.groupedBackground
        onboardingPill.onTap = { [weak self] source in self?.onOpenOnboarding?(source) }
        let layout = AssetDetailsView(sections: [banners, chartView, infoCard, onboardingPill], buttons: [longButton, shortButton])
        // The app's toasts rest above the buttons at the bottom, as above the toolbar of the main screens
        toastController.keepAbove(layout.actionsTopGuide, spacing: ToastController.spacingAboveBar)
        detailsView = layout
        layout.scrollView.accessibilityIdentifier = "futures_market_content"
        infoCard.configure(model: infoModel, onHeightChange: { [weak layout] in layout?.layoutKeepingScrollPosition() })
        layout.install(in: view)
        addCustomNavigationBarBackground(color: .air.groupedBackground)
        applyData()
    }

    public override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        onVisibilityChanged?(true)
    }

    public override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        onVisibilityChanged?(false)
    }

    public func update(data: PerpsMarketDisplayData) {
        self.data = data
        if isViewLoaded {
            applyData()
        }
    }

    private func applyData() {
        title = data.title
        banners.configure(data.operations)
        infoModel.configure(state: .summary(data.infoSummary))
        infoCard.modelStateDidChange()
        chartView.configure(
            token: data.token, price: data.price, percentChange24h: data.percentChange24h,
            baseCurrency: data.baseCurrency, period: data.period, historyData: data.history,
            isHistoryRestored: data.isHistoryRestored, isHistoryStale: data.isHistoryRestored, isValueStale: data.isStale,
            onPeriodChange: { [weak self] period in self?.onSelectPeriod(period) }
        )
        longButton.isEnabled = data.canTrade
        shortButton.isEnabled = data.canTrade
        detailsView?.setActionNotice(data.tradingUnavailableReason, isInformational: data.isUnavailableReasonInformational)
        longLock.update(message: data.regionLimit)
        shortLock.update(message: data.regionLimit)
    }

    private func makeTradeButton(_ direction: PerpsTradeDirection) -> WButton {
        let isLong = direction == .long
        let button = WButton(style: .primary)
        button.customTintColor = isLong ? .air.positiveAmount : .air.negativeAmount
        button.customTitleFont = WButton.capsuleFont
        button.setTitle(lang(isLong ? "Long" : "Short"), for: .normal)
        button.setImage(.airBundle(isLong ? "PerpsLong" : "PerpsShort").withRenderingMode(.alwaysTemplate), for: .normal)
        if var configuration = button.configuration {
            configuration.imagePadding = 4
            button.configuration = configuration
        }
        button.accessibilityIdentifier = isLong ? "futures_market_long" : "futures_market_short"
        button.addAction(UIAction { [weak self] _ in self?.onSelectDirection(direction) }, for: .touchUpInside)
        return button
    }
}
