
import ContextMenuKit
import Kingfisher
import UIKit
import UIComponents
import WalletContext
import WalletCore
import Perception
import Dependencies
import SwiftNavigation

@Perceptible @MainActor
public class ActivityCellViewModel {

    @PerceptionIgnored
    var activity: ApiActivity

    @PerceptionIgnored
    var tokenStore: _TokenStore
    @PerceptionIgnored
    var isEmulation: Bool
    @PerceptionIgnored
    @AccountContext var account: MAccount

    init(accountId: String?, activity: ApiActivity, tokenStore providedTokenStore: _TokenStore? = nil, isEmulation: Bool = false) {
        @Dependency(\.tokenStore) var defaultTokenStore
        self.tokenStore = providedTokenStore ?? defaultTokenStore
        self.isEmulation = isEmulation
        self._account = AccountContext(accountId: accountId)
        self.activity = activity
    }
}

public class ActivityCell: WHighlightCollectionViewCell, ActivityDateDisplaying {

    @MainActor
    public protocol Delegate: AnyObject {
        func onSelect(transaction: ApiActivity)
    }

    class Layer: CALayer {
        override var cornerRadius: CGFloat {
            get { S.homeInsetSectionCornerRadius }
            set { _ = newValue }
        }
    }
    public override class var layerClass: AnyClass { Layer.self }

    var skeletonView: ActivitySkeletonView? = nil

    let mainView = UIView()
    let firstTwoRows: UIView = .init()

    let iconView: IconView = .init(size: 40, accessoryGeometry: .forIcon40)

    let titleLabel: UILabel = .init()
    private weak var centeredLabelIfLoaded: UILabel?
    private lazy var centeredLabel: UILabel = {
        let label = UILabel()
        label.translatesAutoresizingMaskIntoConstraints = false
        label.applyTextStyle(.calloutEmphasized)
        label.accessibilityIdentifier = "activity_row_title"
        label.isHidden = true
        mainView.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerYAnchor.constraint(equalTo: iconView.centerYAnchor),
            label.leadingAnchor.constraint(equalTo: firstTwoRows.leadingAnchor),
        ])
        centeredLabelIfLoaded = label
        return label
    }()
    private let scamBadge: UIImageView = .init()
    private var scamBadgeAmountConstraint: NSLayoutConstraint!

    let detailsLabel: UILabel = .init()
    private var detailsLabelLeadingConstraint: NSLayoutConstraint!
    private weak var marketIconIfLoaded: IconView?
    /// The market of a perps operation, before the details that name its position
    private lazy var marketIcon: IconView = {
        let icon = IconView(size: ActivityCell.marketIconSize)
        icon.isHidden = true
        firstTwoRows.addSubview(icon)
        NSLayoutConstraint.activate([
            icon.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor),
            icon.centerYAnchor.constraint(equalTo: detailsLabel.centerYAnchor),
        ])
        marketIconIfLoaded = icon
        return icon
    }()
    private static let marketIconSize: CGFloat = 14
    private static let marketIconSpacing: CGFloat = 4

    private let rightChevron: UIImageView = {
        let imageView = UIImageView(image: .airBundle("RightArrowIcon"))
        imageView.translatesAutoresizingMaskIntoConstraints = false
        return imageView
    }()
    private let amountContainer: WSensitiveData<UILabel> = .init(cols: 12, rows: 2, cellSize: 9, cornerRadius: 5, theme: .adaptive, alignment: .trailing, reservesMaskWidth: true)
    private let amountLabel = WAmountLabel()
    private let amount2Container: WSensitiveData<UILabel> = .init(cols: 9, rows: 2, cellSize: 7, cornerRadius: 4, theme: .adaptive, alignment: .trailing, reservesMaskWidth: true)
    private let amount2Label = UILabel()
    private var amountIcons = AmountIcons()

    private(set) var nftView: NftPreviewLarge = .init()
    private var nftViewConstraints: [NSLayoutConstraint] = []

    var commentView: BubbleView = .init()
    private var commentViewConstraints: [NSLayoutConstraint] = []
    private var commentViewLeadingConstraint: NSLayoutConstraint!
    private var commentViewTrailingConstraint: NSLayoutConstraint!
    private var firstTwoRowsTrailingConstraint: NSLayoutConstraint!
    private var firstTwoRowsTrailingToChevronConstraint: NSLayoutConstraint!

    var nftAndCommentConstraint: NSLayoutConstraint!

    weak var delegate: Delegate? = nil
    var activity: ApiActivity?
    private var contextMenuInteraction: ContextMenuInteraction?
    private var trackedValue: Double?
    private var timestampDisplayMode: ActivityTimestampDisplayMode = .timeOnly
    private var displayedTimestamp: String?
    /// The status of the long operation the activity started, which its icon shows
    private var operationStatus: ActivityAccessoryStatus?

    private var viewModel: ActivityCellViewModel?

    private var observeAccountAndActivity: ObserveToken?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        setupViews()
    }

    @available(*, unavailable)
    public required init?(coder: NSCoder) { nil }

    public override func prepareForReuse() {
        super.prepareForReuse()
        activity = nil
        displayedTimestamp = nil
        contentView.alpha = 1
        setShowsRightChevron(false)
        resetTitleVisibility()
        amountContainer.resetReveal()
        amount2Container.resetReveal()
        nftView.stopNftAnimationPlayback()
        setContextMenuInteraction(nil)
    }

    @objc private func itemSelected() {
        if let activity, let delegate {
            delegate.onSelect(transaction: activity)
        }
    }

    func setupViews() {
        accessibilityIdentifier = "activity_row"
        isExclusiveTouch = true
        layer.cornerRadius = 20

        contentView.isUserInteractionEnabled = true
        contentView.backgroundColor = .clear
        contentView.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(itemSelected)))
        // setup whole cell as a vertical stack view

        mainView.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(mainView)
        NSLayoutConstraint.activate([
            mainView.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 10),
            mainView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 12),
            mainView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -12),
            mainView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -10).withPriority(.init(999)), // affordance for cell separator
        ])

        // MARK: left icon
        mainView.addSubview(iconView)
        NSLayoutConstraint.activate([
            iconView.topAnchor.constraint(equalTo: mainView.topAnchor),
            iconView.leadingAnchor.constraint(equalTo: mainView.leadingAnchor),
        ])

        firstTwoRows.accessibilityIdentifier = "firstTwoRows"
        firstTwoRows.translatesAutoresizingMaskIntoConstraints = false
        mainView.addSubview(firstTwoRows)
        mainView.addSubview(rightChevron)
        rightChevron.isHidden = true

        firstTwoRowsTrailingConstraint = firstTwoRows.trailingAnchor.constraint(equalTo: mainView.trailingAnchor)
        firstTwoRowsTrailingToChevronConstraint = firstTwoRows.trailingAnchor.constraint(equalTo: rightChevron.leadingAnchor, constant: -10)
        firstTwoRowsTrailingToChevronConstraint.isActive = false
        NSLayoutConstraint.activate([
            firstTwoRows.topAnchor.constraint(equalTo: mainView.topAnchor),
            firstTwoRows.bottomAnchor.constraint(equalTo: mainView.bottomAnchor).withPriority(.init(500)),
            firstTwoRowsTrailingConstraint,
            firstTwoRows.leadingAnchor.constraint(equalTo: iconView.trailingAnchor, constant: 10),

            rightChevron.trailingAnchor.constraint(equalTo: mainView.trailingAnchor),
            rightChevron.centerYAnchor.constraint(equalTo: firstTwoRows.centerYAnchor),
        ])

        // MARK: address
        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        firstTwoRows.addSubview(titleLabel)
        titleLabel.applyTextStyle(.calloutEmphasized)
        titleLabel.accessibilityIdentifier = "activity_row_title"
        titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        NSLayoutConstraint.activate([
            titleLabel.topAnchor.constraint(equalTo: firstTwoRows.topAnchor, constant: 1.667),
            titleLabel.leadingAnchor.constraint(equalTo: firstTwoRows.leadingAnchor),
            titleLabel.trailingAnchor.constraint(lessThanOrEqualTo: firstTwoRows.trailingAnchor)
        ])

        scamBadge.translatesAutoresizingMaskIntoConstraints = false
        firstTwoRows.addSubview(scamBadge)
        scamBadge.contentMode = .center
        scamBadge.setContentCompressionResistancePriority(.required, for: .horizontal)
        NSLayoutConstraint.activate([
            scamBadge.bottomAnchor.constraint(equalTo: titleLabel.firstBaselineAnchor, constant: 2),
            scamBadge.leadingAnchor.constraint(equalTo: titleLabel.trailingAnchor, constant: 4.333),
        ])
        scamBadge.isHidden = true
        scamBadge.isAccessibilityElement = true
        scamBadge.accessibilityIdentifier = "activity_row_scam_badge"
        scamBadge.accessibilityLabel = lang("Scam")

        // MARK: type + time
        detailsLabel.translatesAutoresizingMaskIntoConstraints = false
        firstTwoRows.addSubview(detailsLabel)
        detailsLabelLeadingConstraint = detailsLabel.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor)
        NSLayoutConstraint.activate([
            detailsLabel.heightAnchor.constraint(equalToConstant: 18),
            detailsLabelLeadingConstraint,
            detailsLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 1)
        ])
        detailsLabel.applyTextStyle(.supporting)
        detailsLabel.accessibilityIdentifier = "activity_row_details"
        detailsLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        detailsLabel.lineBreakMode = .byTruncatingMiddle

        // MARK: amount1
        amountLabel.applyTextStyle(.callout, content: .technical)
        amountLabel.translatesAutoresizingMaskIntoConstraints = false
        amountContainer.addContent(amountLabel)
        firstTwoRows.addSubview(amountContainer)
        NSLayoutConstraint.activate([
            amountLabel.leadingAnchor.constraint(greaterThanOrEqualTo: titleLabel.trailingAnchor, constant: 8),
            amountLabel.firstBaselineAnchor.constraint(equalTo: titleLabel.firstBaselineAnchor),
        ])
        scamBadgeAmountConstraint = amountLabel.leadingAnchor.constraint(greaterThanOrEqualTo: scamBadge.trailingAnchor, constant: 8)

        // MARK: amount2
        amount2Label.applyTextStyle(.supporting, content: .technical)
        amount2Label.textColor = .air.secondaryLabel
        amount2Label.translatesAutoresizingMaskIntoConstraints = false
        amount2Label.setContentCompressionResistancePriority(.defaultHigh, for: .horizontal)
        amount2Container.addContent(amount2Label)
        firstTwoRows.addSubview(amount2Container)
        NSLayoutConstraint.activate([
            amount2Label.heightAnchor.constraint(greaterThanOrEqualTo: detailsLabel.heightAnchor),
            amount2Label.firstBaselineAnchor.constraint(equalTo: detailsLabel.firstBaselineAnchor),
            amount2Label.leadingAnchor.constraint(greaterThanOrEqualTo: detailsLabel.trailingAnchor, constant: 6)
        ])

        NSLayoutConstraint.activate([
            firstTwoRows.heightAnchor.constraint(equalToConstant: 40)
        ])

        amountIcons.translatesAutoresizingMaskIntoConstraints = false
        firstTwoRows.addSubview(amountIcons)

        let amountLabelTrailingConstraint = amountLabel.trailingAnchor.constraint(equalTo: firstTwoRows.trailingAnchor)
        let amount2LabelTrailingConstraint = amount2Label.trailingAnchor.constraint(equalTo: firstTwoRows.trailingAnchor)
        NSLayoutConstraint.activate([
            amountLabelTrailingConstraint,
            amount2LabelTrailingConstraint,
            amountIcons.topAnchor.constraint(equalTo: firstTwoRows.topAnchor),
            amountIcons.bottomAnchor.constraint(equalTo: firstTwoRows.bottomAnchor),
            amountIcons.trailingAnchor.constraint(equalTo: firstTwoRows.trailingAnchor)
        ])
        amountIcons.attachTo(
            amountLabelTrailingConstraint: amountLabelTrailingConstraint,
            amountLabelBaselineAnchor: amountLabel.firstBaselineAnchor,
            amount2LabelTrailingConstraint: amount2LabelTrailingConstraint
        )

        amountContainer.isTapToRevealEnabled = false
        amount2Container.isTapToRevealEnabled = false

        // MARK: Nft

        nftView.translatesAutoresizingMaskIntoConstraints = false
        mainView.addSubview(nftView)
        nftViewConstraints = [
            nftView.topAnchor.constraint(equalTo: firstTwoRows.bottomAnchor, constant: 6),
            nftView.bottomAnchor.constraint(equalTo: mainView.bottomAnchor).withPriority(.init(510)),
            nftView.leadingAnchor.constraint(equalTo: firstTwoRows.leadingAnchor),
            nftView.trailingAnchor.constraint(lessThanOrEqualTo: mainView.trailingAnchor),
        ]

        // MARK: Comment

        commentView.translatesAutoresizingMaskIntoConstraints = false
        mainView.addSubview(commentView)
        commentViewConstraints = [
            commentView.topAnchor.constraint(equalTo: firstTwoRows.bottomAnchor, constant: 6).withPriority(.init(910)),
            commentView.bottomAnchor.constraint(equalTo: mainView.bottomAnchor),

            commentView.leadingAnchor.constraint(greaterThanOrEqualTo: firstTwoRows.leadingAnchor),
            commentView.trailingAnchor.constraint(lessThanOrEqualTo: mainView.trailingAnchor),
        ]
        commentViewLeadingConstraint = commentView.leadingAnchor.constraint(equalTo: firstTwoRows.leadingAnchor)
        commentViewTrailingConstraint = commentView.trailingAnchor.constraint(equalTo: mainView.trailingAnchor)

        // MARK: Shared constraints
        nftAndCommentConstraint = commentView.topAnchor.constraint(equalTo: nftView.bottomAnchor, constant: 6).withPriority(.init(920))

        updateTheme()
    }

    public func setContextMenuInteraction(_ interaction: ContextMenuInteraction?) {
        contextMenuInteraction?.detach()
        contextMenuInteraction = interaction
        interaction?.attach(to: self)
    }

    private func updateTheme() {
        baseBackgroundColor = UIColor.air.groupedItem
        contentView.backgroundColor = .clear
        highlightBackgroundColor = UIColor.air.highlight
        skeletonView?.backgroundColor = UIColor.air.groupedItem
        detailsLabel.textColor = UIColor.air.secondaryLabel
        amount2Label.textColor = UIColor.air.secondaryLabel
    }

    private func setShowsRightChevron(_ shows: Bool) {
        rightChevron.isHidden = !shows
        firstTwoRowsTrailingConstraint.isActive = !shows
        firstTwoRowsTrailingToChevronConstraint.isActive = shows
    }

    private func showMainContent() {
        if skeletonView?.alpha ?? 0 > 0 {
            skeletonView?.alpha = 0
            mainView.alpha = 1
        }
    }

    private func resetTitleVisibility() {
        centeredLabelIfLoaded?.isHidden = true
        titleLabel.isHidden = false
        detailsLabel.isHidden = false
    }

    private func configureWithoutAnimation(_ configure: () -> Void) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)

        configure()

        UIView.performWithoutAnimation {
            setNeedsLayout()
            layoutIfNeeded()
        }

        CATransaction.commit()
    }

    // MARK: - Configure

    public func configure(
        with activity: ApiActivity,
        accountContext: AccountContext,
        delegate: Delegate,
        showsRightChevron: Bool = false,
        timestampDisplayMode: ActivityTimestampDisplayMode = .timeOnly
    ) {
        showMainContent()
        self.activity = activity
        self.delegate = delegate
        self.timestampDisplayMode = timestampDisplayMode
        setShowsRightChevron(showsRightChevron)
        resetTitleVisibility()

        let viewModel = configureViewModel(accountId: accountContext.accountId, activity: activity, isEmulation: false)

        operationStatus = OperationsStore.shared.activityStatus(activity, accountId: accountContext.accountId)
        iconView.config(with: activity, operationStatus: operationStatus)

        configureWithoutAnimation {
            configureTitle(activity: activity, accountChains: accountContext.account.supportedChains)
            configureDetails(.init(
                activity: activity,
                accountContext: accountContext,
                isEmulation: false,
                timestampDisplayMode: timestampDisplayMode
            ))
            configureAmount(.init(activity: activity, tokenStore: viewModel.tokenStore, isEmulation: false))
            configureAmount2(.init(activity: activity, tokenStore: viewModel.tokenStore, isEmulation: false))
            configureSensitiveData(activity: activity)
            configureNft(activity: activity, accountContext: accountContext)
            configureComment(activity: activity)

            nftAndCommentConstraint.isActive = !nftView.isHidden && !commentView.isHidden
        }
    }

    public func configurePreview(with activity: ApiActivity, accountContext: AccountContext, tokenStore: _TokenStore) {
        showMainContent()
        self.activity = activity
        self.delegate = nil
        self.timestampDisplayMode = .timeOnly
        setShowsRightChevron(false)
        configureViewModel(accountId: accountContext.accountId, activity: activity, tokenStore: tokenStore, isEmulation: true)

        operationStatus = nil
        iconView.config(with: activity)

        configureWithoutAnimation {
            let shouldShowCenteredTitle = activity.shouldShowCenteredTitle
            if shouldShowCenteredTitle {
                configureCenteredLabel(activity: activity)
            }
            configureTitle(activity: activity, isEmulation: true, accountChains: accountContext.account.supportedChains)
            configureDetails(.init(activity: activity, accountContext: accountContext, isEmulation: true))
            centeredLabelIfLoaded?.isHidden = !shouldShowCenteredTitle
            titleLabel.isHidden = shouldShowCenteredTitle
            detailsLabel.isHidden = shouldShowCenteredTitle
            if shouldShowCenteredTitle {
                setMarketToken(nil)
            }

            configureAmount(.init(activity: activity, tokenStore: tokenStore, isEmulation: true))
            configureAmount2(.init(activity: activity, tokenStore: tokenStore, isEmulation: true))
            configureSensitiveData(activity: activity)
            configureNft(activity: activity, accountContext: accountContext)
            configureComment(activity: activity)

            nftAndCommentConstraint.isActive = !nftView.isHidden && !commentView.isHidden
        }
    }

    @discardableResult
    private func configureViewModel(accountId: String, activity: ApiActivity, tokenStore: _TokenStore? = nil, isEmulation: Bool) -> ActivityCellViewModel {
        if let viewModel {
            viewModel.activity = activity
            if let tokenStore {
                viewModel.tokenStore = tokenStore
            }
            viewModel.isEmulation = isEmulation
            viewModel.$account.accountId = accountId
            return viewModel
        } else {
            let viewModel = ActivityCellViewModel(accountId: accountId, activity: activity, tokenStore: tokenStore, isEmulation: isEmulation)
            self.viewModel = viewModel
            observeAccountAndActivity = observe { [weak self] in
                guard let self, let viewModel = self.viewModel else { return }
                let activity = viewModel.activity
                if let chain = getChainByTokenId(activity.tokenId), let peerAddress = activity.peerAddress {
                    _ = viewModel.$account.getLocalName(chain: chain, address: peerAddress)
                }
                let details = ConfigureDetailsOptions(
                    activity: activity,
                    accountContext: viewModel.$account,
                    isEmulation: viewModel.isEmulation,
                    timestampDisplayMode: timestampDisplayMode
                )
                configureDetails(details)
                if details.operationStatus != operationStatus {
                    operationStatus = details.operationStatus
                    iconView.configureActivityAccessory(details.operationStatus ?? activityAccessoryStatus(for: activity))
                }
                configureAmount(.init(activity: activity, tokenStore: viewModel.tokenStore, isEmulation: viewModel.isEmulation))
                configureAmount2(.init(activity: activity, tokenStore: viewModel.tokenStore, isEmulation: viewModel.isEmulation))
            }
            return viewModel
        }
    }

    public func updateToken() {
        guard let activity, let viewModel else { return }
        if amountIcons.hasUnloadedIcons {
            configureAmount(.init(activity: activity, tokenStore: viewModel.tokenStore, isEmulation: viewModel.isEmulation))
        }
        if !amount2Label.isHidden, case .transaction(let tx) = activity, let token = viewModel.tokenStore[tx.tokenId], token.price != self.trackedValue {
            configureAmount2(.init(activity: activity, tokenStore: viewModel.tokenStore, isEmulation: viewModel.isEmulation))
        }
    }

    private func configureCenteredLabel(activity: ApiActivity) {
        centeredLabel.text = activity.displayTitle.future
    }

    func configureTitle(activity: ApiActivity, isEmulation: Bool = false, accountChains: Set<ApiChain>? = nil) {
        if isEmulation {
            titleLabel.text = activity.displayTitle.future
        } else {
            titleLabel.text = activity.resolvedOptimisticDisplayTitle(accountChains: accountChains)
        }

        let isScam = activity.isScamTransaction
        // Keep the action and warning readable before truncating a scam token's symbol.
        titleLabel.setContentCompressionResistancePriority(isScam ? .init(751) : .defaultLow, for: .horizontal)
        scamBadgeAmountConstraint.isActive = isScam
        if isScam {
            if scamBadge.image == nil {
                scamBadge.image = .airBundle("ScamBadge")
            }
            scamBadge.isHidden = false
        } else {
            scamBadge.isHidden = true
        }
    }

    @MainActor struct ConfigureDetailsOptions {
        enum AddressLabel {
            case from
            case on
            case to

            var localize: (String) -> String {
                switch self {
                case .from: L10n.transactionFrom
                case .on: L10n.transactionOn
                case .to: L10n.transactionTo
                }
            }
        }

        var activity: ApiActivity
        var isMultichain = false
        var stakingState: ApiStakingState?
        var accountChains: Set<ApiChain> = []
        var isEmulation: Bool
        var timestampDisplayMode: ActivityTimestampDisplayMode
        /// Read from `OperationsStore`, so an observation that builds the options follows the operation
        var operationStatus: ActivityAccessoryStatus?
        var address: String = ""
        var addressLabel: AddressLabel = .to
        init(
            activity: ApiActivity,
            accountContext: AccountContext,
            isEmulation: Bool,
            timestampDisplayMode: ActivityTimestampDisplayMode = .timeOnly
        ) {
            self.activity = activity
            self.isEmulation = isEmulation
            self.timestampDisplayMode = timestampDisplayMode
            self.accountChains = accountContext.account.supportedChains
            if !isEmulation {
                operationStatus = OperationsStore.shared.activityStatus(activity, accountId: accountContext.accountId)
            }
            if  case .transaction(let transaction) = activity {
                let chain = getChainByTokenId(transaction.tokenId) ?? FALLBACK_CHAIN
                isMultichain = accountContext.account.isMultichain
                if activity.shouldShowTransactionAnnualYield {
                    stakingState = accountContext.stakingData?.byTokenId(activity.tokenId)
                }
                if let address = transaction.extra?.dex?.displayName ?? transaction.extra?.marketplace?.displayName {
                    self.address = address
                    self.addressLabel = .on
                } else {
                    self.addressLabel = transaction.isIncoming ? .from : .to
                    let vm = AddressViewModel.fromTransaction(transaction, chain: chain, addressKind: .peer).withLocalName(account: accountContext)
                    if let name = vm.name {
                        self.address = name
                    } else {
                        self.address = formatStartEndAddress(vm.address ?? "", prefix: 4, suffix: 4)
                    }
                }
            }
        }
    }

    @discardableResult public func updateDate(relativeTo now: Date) -> Date? {
        guard let activity, let viewModel, !viewModel.isEmulation, mainView.alpha > 0 else { return nil }
        let timestamp = ActivityDateFormatting.timestampText(for: activity.timestampDate, mode: timestampDisplayMode, relativeTo: now)
        if timestamp != displayedTimestamp {
            configureDetails(.init(
                activity: activity, accountContext: viewModel.$account, isEmulation: false,
                timestampDisplayMode: timestampDisplayMode
            ), relativeTo: now)
        }
        return ActivityDateFormatting.getNextTimestampUpdate(
            for: activity.timestampDate, mode: timestampDisplayMode, relativeTo: now
        )
    }

    func configureDetails(_ options: ConfigureDetailsOptions, relativeTo now: Date = .now) {
        let activity = options.activity
        let attr = NSMutableAttributedString()
        let detailsAttributes: [NSAttributedString.Key: Any] = [
            .font: WTypography.uiFont(.supporting)
        ]
        var marketToken: ApiToken?

        switch activity {
        case .transaction(let transaction):
            if let operationStatus = options.operationStatus {
                let status = lang(operationStatus == .failed ? "Failed" : "In Progress")
                attr.append(NSAttributedString(string: status, attributes: detailsAttributes))
            } else if transaction.status == .failed {
                attr.append(NSAttributedString(string: lang("Failed"), attributes: detailsAttributes))
            }

            if activity.shouldShowTransactionAddress(in: .list) {
                if !attr.string.isEmpty {
                    attr.append(NSAttributedString(string: " · ", attributes: detailsAttributes))
                }

                let addressFont = WTypography.uiFont(.supportingStrong, content: .technical)
                var address = NSAttributedString(string: options.address, attributes: [
                    .font: addressFont
                ])

                if let chain = getChainByTokenId(activity.tokenId) {
                    address = ChainIcon(chain).prepended(to: options.address, font: addressFont, separator: .hairline)
                }

                attr.append(attributedLocalizedString(
                    attributes: detailsAttributes,
                    argument: address,
                    localize: options.addressLabel.localize
                ))

            }

            if activity.shouldShowTransactionAnnualYield, let stakingState = options.stakingState {
                if !attr.string.isEmpty {
                    attr.append(NSAttributedString(string: " · ", attributes: detailsAttributes))
                }
                let annualYield = NSAttributedString(string: "\(stakingState.yieldType.rawValue) \(stakingState.annualYield.value)%", attributes: [
                    .font: WTypography.uiFont(.supportingStrong, content: .technical)
                ])
                attr.append(attributedLocalizedString(
                    attributes: detailsAttributes,
                    argument: annualYield,
                    localize: L10n.atAnnualYield
                ))
            } else {
                // TODO: auction bid, nft bought
            }
        case .swap(let swap):
            var status: String?
            switch swap.displayStatus(accountChains: options.accountChains) {
            case .waitingForPayment:
                status = lang("Waiting for Payment")
            case .pending:
                status = lang("In Progress")
            case .hold:
                status = lang("On Hold")
            case .expired:
                status = lang("Expired")
            case .refunded:
                status = lang("Refunded")
            case .failed:
                status = lang("Failed")
            case .completed:
                status = nil
            }
            if let status {
                attr.append(NSAttributedString(string: status, attributes: detailsAttributes))
            }
        case .perps(let perps):
            // The market of the trade, then how the operation went and when it was made, as a transfer names its address
            if let operation = perps.operation {
                // The catalogue may not be loaded on the wallet screen: the asset id names the market until it is
                let asset = PerpsStore.shared.asset(id: operation.assetId)
                marketToken = asset.map { PerpsFormatting.token($0) }
                attr.append(NSAttributedString(string: operation.positionLabel(symbol: asset?.symbol), attributes: [
                    .font: WTypography.uiFont(.supportingStrong, content: .technical)
                ]))
            }
            if perps.isError {
                if !attr.string.isEmpty {
                    attr.append(NSAttributedString(string: " · ", attributes: detailsAttributes))
                }
                attr.append(NSAttributedString(string: lang("Failed"), attributes: detailsAttributes))
            }
        }
        setMarketToken(marketToken)
        if !options.isEmulation {
            if !attr.string.isEmpty {
                attr.append(NSAttributedString(string: " · ", attributes: detailsAttributes))
            }
            let timestamp = ActivityDateFormatting.timestampText(
                for: activity.timestampDate,
                mode: options.timestampDisplayMode,
                relativeTo: now
            )
            displayedTimestamp = timestamp
            attr.append(NSAttributedString(string: timestamp, attributes: [
                .font: WTypography.uiFont(.supporting, content: .technical)
            ]))
        }
        detailsLabel.textColor = UIColor.air.secondaryLabel
        if detailsLabel.attributedText != attr { detailsLabel.attributedText = attr }
    }

    /// Shows the market of a perps operation before the details, or takes it away
    private func setMarketToken(_ token: ApiToken?) {
        guard let token, !detailsLabel.isHidden else {
            marketIconIfLoaded?.isHidden = true
            detailsLabelLeadingConstraint.constant = 0
            return
        }
        marketIcon.config(with: token, shouldShowChain: false)
        marketIcon.isHidden = false
        detailsLabelLeadingConstraint.constant = ActivityCell.marketIconSize + ActivityCell.marketIconSpacing
    }

    struct ConfigureAmountOptions {
        var activity: ApiActivity
        /// The token the wallet sends or receives: the one of a transfer, or of the transfer of a perps operation
        var transactionToken: ApiToken?
        var baseCurrency: MBaseCurrency
        var isEmulation: Bool

        // Required, as a redraw that forgets it would show an unsigned record as added
        init(activity: ApiActivity, tokenStore: _TokenStore, isEmulation: Bool) {
            if case .transaction(let transaction) = activity {
                transactionToken = tokenStore[transaction.tokenId]
            } else if case .perps(let perps) = activity {
                transactionToken = tokenStore[perps.tokenId]
            }
            self.baseCurrency = tokenStore.baseCurrency
            self.activity = activity
            self.isEmulation = isEmulation
        }
    }

    func configureAmount(_ options: ConfigureAmountOptions) {
        let activity = options.activity
        let displayMode = activity.amountDisplayMode
        // An emulated record, as on the 2FA confirmation, is not sent yet
        let isPreparedRecord = !options.isEmulation && !getIsActivityPendingForUser(activity)
            && activity.transaction.map { $0.reserveKeyRegistration != nil && $0.status != .failed } ?? false

        switch activity {
        case .transaction(let transaction):
            if isPreparedRecord {
                amountLabel.attributedText = NSAttributedString(string: lang("$qp_history_added_short"), attributes: [
                    .font: WTypography.uiFont(.callout),
                    .foregroundColor: UIColor.label,
                ])
                amountIcons.setHideMode()
            } else if displayMode != .hide, let token = options.transactionToken {
                let amount = TokenAmount(transaction.amount, token)
                let color: UIColor = transaction.type == .stake
                    ? .air.textPurple
                    : transaction.isIncoming && displayMode != .approval ? UIColor.air.positiveAmount : UIColor.label
                let amountString: NSAttributedString
                if displayMode == .approval {
                    amountString = NSAttributedString(string: transaction.formatApprovalAmount(token: token), attributes: [
                        .font: WTypography.uiFont(.callout, content: .technical),
                        .foregroundColor: color,
                    ])
                } else {
                    amountString = amount.formatAttributed(
                        format: .init(
                            preset: transaction.activityAmountPreset,
                            showPlus: displayMode == .normal,
                            showMinus: displayMode == .normal,
                            roundHalfUp: false
                        ),
                        integerFont: WTypography.uiFont(.callout, content: .technical),
                        fractionFont: WTypography.uiFont(.callout, content: .technical),
                        symbolFont: WTypography.uiFont(.callout, content: .technical),
                        integerColor: color,
                        fractionColor: color,
                        symbolColor: color
                    )
                }
                amountLabel.attributedText = amountString
                if displayMode == .hide {
                    amountIcons.setHideMode()
                } else {
                    amountIcons.setTransactionMode(token: token)
                }
            } else {
                amountLabel.text = nil
                amountIcons.setHideMode()
            }

        case .swap(let swap):
            if let fromToken = swap.fromToken, let toToken = swap.toToken {
                let fromDecimalAmount = TokenAmount(-swap.fromAmount.exactBigintAmount(decimals: fromToken.decimals), fromToken)
                let from = fromDecimalAmount.formatted(.defaultAdaptive, showMinus: true, roundHalfUp: false)
                amountLabel.attributedText = swapAmountText(text: from, swap: swap, isFrom: true)
                amountIcons.setSwapMode(fromToken: fromToken, toToken: toToken)
            } else {
                amountLabel.attributedText = nil
                amountIcons.setHideMode()
            }

        case .perps(let perps):
            let parsedAmount = options.transactionToken.map { PerpsFormatting.parseAmount(perps.amount, in: $0) }
            if displayMode != .hide, var amount = parsedAmount, let magnitude = amount.optionalAmount {
                amount.optionalAmount = perps.isIncoming ? abs(magnitude) : -abs(magnitude)
                let color: UIColor = perps.isIncoming && !perps.isError ? UIColor.air.positiveAmount : UIColor.label
                amountLabel.attributedText = amount.formatAttributed(
                    format: .init(preset: .defaultAdaptive, showPlus: true, showMinus: true, roundHalfUp: false),
                    integerFont: WTypography.uiFont(.callout, content: .technical),
                    fractionFont: WTypography.uiFont(.callout, content: .technical),
                    symbolFont: WTypography.uiFont(.callout, content: .technical),
                    integerColor: color,
                    fractionColor: color,
                    symbolColor: color
                )
                amountIcons.setTransactionMode(token: amount.type)
            } else {
                amountLabel.text = nil
                amountIcons.setHideMode()
            }
        }

        amountLabel.isHidden = displayMode == .hide && !isPreparedRecord
    }

    private func swapAmountText(text: String, swap: ApiSwapActivity, isFrom: Bool) -> NSAttributedString {
        var color: UIColor
        if swap.cex?.status == .hold {
            color = .air.secondaryLabel
        } else {
            switch swap.status {
            case .expired, .failed:
                color = .air.error
            case .pending, .pendingTrusted, .confirmed, .completed:
                color = isFrom ? .air.secondaryLabel : .air.positiveAmount
            }
        }

        return NSAttributedString(string: text, attributes: [
            .foregroundColor: color,
            .font: WTypography.uiFont(isFrom ? .supporting : .callout, content: .technical)
        ])
    }

    func configureAmount2(_ options: ConfigureAmountOptions) {
        let activity = options.activity

        amount2Label.applyTextStyle(.supporting, content: .technical)
        amount2Label.textColor = UIColor.air.secondaryLabel

        let displayMode = activity.amountDisplayMode
        amount2Label.isHidden = displayMode == .hide || displayMode == .approval

        switch activity {
        case .transaction(let transaction):
            if displayMode != .hide, displayMode != .approval,
               let token = options.transactionToken, let price = token.price {
                let amount: BaseCurrencyAmount = TokenAmount(transaction.amount, token).convertTo(options.baseCurrency, exchangeRate: price)
                let color = UIColor.air.secondaryLabel
                let amountString = amount.formatAttributed(
                    format: .init(
                        preset: .baseCurrencyEquivalent,
                        showMinus: false,
                        roundHalfUp: false
                    ),
                    integerFont: WTypography.uiFont(.supporting, content: .technical),
                    fractionFont: WTypography.uiFont(.supporting, content: .technical),
                    symbolFont: WTypography.uiFont(.supporting, content: .technical),
                    integerColor: color,
                    fractionColor: color,
                    symbolColor: color
                )
                amount2Label.attributedText = amountString
                self.trackedValue = token.price
            } else {
                amount2Label.text = nil
                self.trackedValue = nil
            }
        case .swap(let swap):
            if let toToken = swap.toToken {
                let toDecimalAmount = TokenAmount(swap.toAmount.exactBigintAmount(decimals: toToken.decimals), toToken)
                let to = toDecimalAmount.formatted(.defaultAdaptive, showPlus: true, showMinus: false, roundHalfUp: false)
                amount2Label.attributedText = swapAmountText(text: to, swap: swap, isFrom: false)
            } else {
                amount2Label.attributedText = nil
            }
            self.trackedValue = nil
        case .perps(let perps):
            // What a reduce or a close realized, named as a profit or a loss: a bare signed amount under the transfer
            // would read as its value in the base currency
            let realizedPnl = perps.operation?.realizedPnl
            let tone = PerpsFormatting.profitLoss(realizedPnl).tone
            if let realizedPnl, tone != .neutral {
                let unsignedPnl = realizedPnl.hasPrefix("-") ? String(realizedPnl.dropFirst()) : realizedPnl
                amount2Label.text = lang(tone == .positive ? "Profit" : "Loss") + " " + PerpsFormatting.money(unsignedPnl)
                amount2Label.textColor = tone == .positive ? UIColor.air.positiveAmount : UIColor.air.error
                amount2Label.isHidden = false
            } else {
                amount2Label.text = nil
                amount2Label.isHidden = true
            }
            self.trackedValue = nil
        }
    }


    func configureSensitiveData(activity: ApiActivity?) {
        let hasAmount = activity.map { $0.amountDisplayMode != .hide } ?? false
        // The realized result of a perps operation is shown whether or not money reached the wallet
        let hasAmount2 = activity?.perps.map { PerpsFormatting.profitLoss($0.operation?.realizedPnl).tone != .neutral } ?? hasAmount
        if let activity, hasAmount || hasAmount2 {
            let amountCols = 4 + abs(activity.id.hash % 8)
            let fiatAmountCols = 5 + (amountCols % 6)
            amountContainer.setCols(amountCols)
            amount2Container.setCols(fiatAmountCols)
            if let tx = activity.transaction, tx.type != .approval, tx.isIncoming, tx.amount > 0, tx.nft == nil {
                amountContainer.setTheme(.color(UIColor.air.positiveAmount))
            } else if let perps = activity.perps, perps.isIncoming, !perps.isError {
                amountContainer.setTheme(.color(UIColor.air.positiveAmount))
            } else {
                amountContainer.setTheme(.adaptive)
            }
        }
        amountContainer.isDisabled = !hasAmount
        amount2Container.isDisabled = !hasAmount2
    }

    func configureNft(activity: ApiActivity?, accountContext: AccountContext? = nil) {

        if activity?.isScamTransaction != true, let nft = activity?.transaction?.nft {
            guard let accountContext = accountContext ?? viewModelAccountContext else {
                nftView.stopNftAnimationPlayback()
                nftView.isHidden = true
                NSLayoutConstraint.deactivate(nftViewConstraints)
                return
            }
            nftView.setNft(resolvedNftForActivityPreview(nft, accountContext: accountContext), accountContext: accountContext)
            nftView.isHidden = false
            NSLayoutConstraint.activate(nftViewConstraints)
        } else {
            if let accountContext = accountContext ?? viewModelAccountContext {
                nftView.setNft(nil, accountContext: accountContext)
            }
            nftView.stopNftAnimationPlayback()
            nftView.isHidden = true
            NSLayoutConstraint.deactivate(nftViewConstraints)
        }
    }

    private var viewModelAccountContext: AccountContext? {
        guard let viewModel else { return nil }
        return viewModel.$account
    }

    private func resolvedNftForActivityPreview(_ nft: ApiNft, accountContext: AccountContext) -> ApiNft {
        NftStore.nftWithStoredTelegramGiftLottie(accountId: accountContext.accountId, nft: nft)
    }

    public override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let touch = touches.first else { return }
        let location = touch.location(in: mainView)
        if nftView.isHidden || !nftView.frame.contains(location) {
            super.touchesBegan(touches, with: event)
        }
    }

    func configureComment(activity: ApiActivity?) {

        let hasComment: Bool
        let shouldShowComment = activity?.shouldShowTransactionComment == true
        let isIncoming = activity?.transaction?.isIncoming == true

        if shouldShowComment, let tx = activity?.transaction, let commment = tx.comment?.nilIfEmpty {
            commentView.setComment(commment, direction: isIncoming ? .incoming : .outgoing, isError: tx.status == .failed)
            hasComment = true
        } else if shouldShowComment, let tx = activity?.transaction, tx.encryptedComment != nil {
            commentView.setEncryptedComment(direction: isIncoming ? .incoming : .outgoing, isError: tx.status == .failed)
            hasComment = true
        } else {
            hasComment = false
        }

        commentView.isHidden = !hasComment
        if hasComment {
            NSLayoutConstraint.activate(commentViewConstraints)
            commentViewLeadingConstraint.isActive = isIncoming
            commentViewTrailingConstraint.isActive = !isIncoming
        } else {
            NSLayoutConstraint.deactivate(commentViewConstraints)
        }
    }
}

extension ActivityCell: NftAnimationPlaybackTarget {
    public var nftAnimationPlaybackID: String? {
        self.activity?.id
    }

    public var hasPlayableNftAnimation: Bool {
        !self.nftView.isHidden && self.nftView.hasPlayableAnimation
    }

    public func playNftAnimationOnce() {
        self.nftView.playNftAnimationOnce()
    }

    public func stopNftAnimationPlayback() {
        self.nftView.stopNftAnimationPlayback()
    }
}

private class AmountIcons: UIView {
    private var amountLabelTrailingConstraint: NSLayoutConstraint!
    private var amount2LabelTrailingConstraint: NSLayoutConstraint!
    private var icon1BaselineConstraint: NSLayoutConstraint!
    private var icon1CenterYConstraint: NSLayoutConstraint!
    private var icon2CenterYConstraint: NSLayoutConstraint!

    private static let iconSize: CGFloat = 18
    private static let centerVOffset: CGFloat = 3
    private static let iconedLabelTrailingOffset: CGFloat = iconSize + 4

    private let icon1: IconView
    private var icon2: IconView?

    enum Mode {
        case hide
        case transaction
        case swap
    }

    private(set) var mode: Mode = .hide

    private lazy var icon1MaskLayer: CALayer = {
        let mask = CAShapeLayer()
        mask.fillRule = .evenOdd

        let b = CGRect.square(Self.iconSize)
        let outerPath = UIBezierPath(ovalIn: b)
        let oval = CGRect(origin: .init(x: 0, y: Self.iconSize - Self.centerVOffset * 2), size: b.size).insetBy(dx: -1, dy: -1)
        outerPath.append(UIBezierPath(ovalIn: oval))
        mask.path = outerPath.cgPath
        mask.frame = b
        return mask
    }()

    override init(frame: CGRect) {
        icon1 = IconView(size: Self.iconSize)

        super.init(frame: .zero)

        icon1.isHidden = true
        icon1.translatesAutoresizingMaskIntoConstraints = false
        addSubview(icon1)

        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: Self.iconSize),
            icon1.centerXAnchor.constraint(equalTo: centerXAnchor),
        ])
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func attachTo(
        amountLabelTrailingConstraint: NSLayoutConstraint,
        amountLabelBaselineAnchor: NSLayoutYAxisAnchor,
        amount2LabelTrailingConstraint: NSLayoutConstraint
    ) {
        self.amountLabelTrailingConstraint = amountLabelTrailingConstraint
        self.amount2LabelTrailingConstraint = amount2LabelTrailingConstraint

        icon1BaselineConstraint = icon1.bottomAnchor.constraint(equalTo: amountLabelBaselineAnchor, constant: 3)
        icon1CenterYConstraint = icon1.bottomAnchor.constraint(equalTo: centerYAnchor, constant: Self.centerVOffset)
    }

    var hasUnloadedIcons: Bool {
        switch mode {
        case .hide: false
        case .transaction: icon1.imageView.image == nil
        case .swap: icon1.imageView.image == nil || icon2?.imageView.image == nil
        }
    }

    func setHideMode() {
        mode = .hide
        icon1.isHidden = true
        icon2?.isHidden = true
        amountLabelTrailingConstraint.constant = 0
        amount2LabelTrailingConstraint.constant = 0
    }

    private func setIcon1Mask(_ maskLayer: CALayer?) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        icon1.layer.mask = maskLayer
        CATransaction.commit()
    }

    func setSwapMode(fromToken: ApiToken, toToken: ApiToken) {
        mode = .swap
        icon1.config(with: fromToken, shouldShowChain: false)
        icon1.isHidden = false
        icon1BaselineConstraint.isActive = false
        icon1CenterYConstraint.isActive = true
        amountLabelTrailingConstraint.constant = -Self.iconedLabelTrailingOffset
        setIcon1Mask(icon1MaskLayer)

        if icon2 == nil {
            let icon2 = IconView(size: Self.iconSize)
            self.icon2 = icon2
            icon2.translatesAutoresizingMaskIntoConstraints = false
            addSubview(icon2)

            icon2CenterYConstraint = icon2.topAnchor.constraint(equalTo: centerYAnchor, constant: -Self.centerVOffset)
            NSLayoutConstraint.activate([
                icon2.centerXAnchor.constraint(equalTo: centerXAnchor),
                icon2CenterYConstraint,
            ])
        }
        icon2?.config(with: toToken, shouldShowChain: false)
        icon2?.isHidden = false
        amount2LabelTrailingConstraint.constant = -Self.iconedLabelTrailingOffset
    }

    func setTransactionMode(token: ApiToken) {
        mode = .transaction
        icon1.config(with: token, shouldShowChain: false)
        icon1.isHidden = false
        icon1CenterYConstraint.isActive = false
        icon1BaselineConstraint.isActive = true
        amountLabelTrailingConstraint.constant = -Self.iconedLabelTrailingOffset
        setIcon1Mask(nil)

        icon2?.isHidden = true
        amount2LabelTrailingConstraint.constant = 0
    }
}
