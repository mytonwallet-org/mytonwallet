import UIKit
import WalletContext
import WalletCore

public struct MwCardContentData {
    public var account: MAccount
    public var addressLine: MAccount.AddressLine
    public var balance: BaseCurrencyAmount?
    public var previousBalance: BaseCurrencyAmount?
    public var balanceChange: Double?
    public var nft: ApiNft?
    public var showsWalletName: Bool
    public var seasonalTheme: ApiUpdate.UpdateConfig.SeasonalTheme?
    public var promotion: ApiPromotion?
    public var hasCardsInfo: Bool
    public var isCardMinting: Bool
    public var isNftBuyingDisabled: Bool

    public var showsMintAction: Bool {
        !account.isView && !isNftBuyingDisabled && (hasCardsInfo || isCardMinting)
    }

    public init(account: MAccount, addressLine: MAccount.AddressLine, balance: BaseCurrencyAmount?,
                previousBalance: BaseCurrencyAmount?, balanceChange: Double?, nft: ApiNft?,
                showsWalletName: Bool = false, seasonalTheme: ApiUpdate.UpdateConfig.SeasonalTheme? = nil,
                promotion: ApiPromotion? = nil, hasCardsInfo: Bool = false,
                isCardMinting: Bool = false, isNftBuyingDisabled: Bool = false) {
        self.account = account
        self.addressLine = addressLine
        self.balance = balance
        self.previousBalance = previousBalance
        self.balanceChange = balanceChange
        self.nft = nft
        self.showsWalletName = showsWalletName
        self.seasonalTheme = seasonalTheme
        self.promotion = promotion
        self.hasCardsInfo = hasCardsInfo
        self.isCardMinting = isCardMinting
        self.isNftBuyingDisabled = isNftBuyingDisabled
    }
}

public final class MwCardContentView: UIView {
    public enum Mode { case expanded, collapsed }
    public let balance = MwCardBalanceLabelView()
    public let change = MwCardChangeView()
    public let accountLine = MwCardAccountLineView()
    public let promotionButton = MwCardTapView()
    public let mintButton = MwCardTapView()
    public let seasonal = MwCardSeasonalView()
    private static let mintActionSize: CGFloat = 50
    /// After the web's 28 px wand: its clock is 16 px wide, 2 px past the wand's lower trailing corner, and the
    /// loading wand cuts out a circle of 236.7 of its 768 units around it
    private static let mintClockCenter: CGFloat = 22 / 28
    private static let mintClockRadius: CGFloat = 8 / 28
    private static let mintClockGapRadius: CGFloat = 236.7 / 768
    private static let mintImage = UIImage(
        systemName: "wand.and.sparkles.inverse",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .black)
    )
    private let mintIcon = UIImageView()
    private let mintClock = MintClockView()
    private let mintIconCutout = CAShapeLayer()
    private let title = MwCardCollapsedTitleView()
    private let centerContent = UIView()
    private let mode: Mode
    private var data: MwCardContentData?
    private var progress: CGFloat = 0
    private var topTabs = false
    private var balanceStyle: MwCardBalanceView.Style = .homeCard

    private var showsMintAction: Bool {
        data?.showsMintAction == true
    }

    public init(mode: Mode) {
        self.mode = mode
        super.init(frame: .zero)
        // Home defers configuring the inactive face until it is first shown.
        isHidden = true
        addSubview(centerContent)
        centerContent.addSubview(balance)
        centerContent.addSubview(change)
        addSubview(accountLine)
        addSubview(title)
        addSubview(seasonal)
        addSubview(promotionButton)
        addSubview(mintButton)
        mintButton.accessibilityLabel = lang("Mint Cards")
        mintButton.accessibilityIdentifier = "MintCardsButton"
        mintIcon.contentMode = .center
        mintIcon.isHidden = true
        mintIcon.accessibilityElementsHidden = true
        mintButton.addSubview(mintIcon)
        mintIconCutout.fillRule = .evenOdd
        mintClock.isHidden = true
        mintButton.addSubview(mintClock)
        accountLine.isHidden = mode == .collapsed
        seasonal.isHidden = mode == .collapsed
        promotionButton.isHidden = true
        mintButton.isHidden = true
        title.isHidden = mode == .expanded
    }

    public override var semanticContentAttribute: UISemanticContentAttribute {
        didSet {
            for view in [balance, change, accountLine, title, seasonal] {
                view.semanticContentAttribute = semanticContentAttribute
                view.setNeedsLayout()
            }
        }
    }

    public required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    public func configure(_ data: MwCardContentData, cardWidth: CGFloat, minimumFontScale: CGFloat = 1,
                          collapseProgress: CGFloat = 0, usesTopTabs: Bool = false,
                          isSensitiveDataHidden: Bool = false, isScrolling: Bool = false,
                          animatesBalance: Bool = true) {
        self.data = data
        progress = collapseProgress
        updateLayout(cardWidth: cardWidth, minimumFontScale: minimumFontScale, usesTopTabs: usesTopTabs)
        balance.configure(balance: data.balance, style: balanceStyle, nft: data.nft, usesCardGradient: mode == .expanded,
                          isHidden: isSensitiveDataHidden, isScrolling: isScrolling, animates: animatesBalance)
        change.configure(balance: data.balance, previous: data.previousBalance, percent: data.balanceChange, nft: data.nft,
                         style: mode == .expanded ? .card : .plainBackground, isHidden: isSensitiveDataHidden,
                         animates: animatesBalance && !isScrolling)
        change.isHidden = mode == .collapsed && !usesTopTabs
        if mode == .expanded {
            accountLine.configure(address: data.addressLine, name: data.account.displayName, showsName: data.showsWalletName,
                                  isTemporary: data.account.isTemporary == true, nft: data.nft)
            seasonal.configure(theme: data.seasonalTheme)
            promotionButton.isHidden = data.promotion?.kind != .cardOverlay
            promotionButton.accessibilityLabel = promotionAccessibilityLabel(data.promotion)
            mintButton.isHidden = !showsMintAction
            mintButton.tintColor = UIColor(getSecondaryForegroundColor(nft: data.nft))
            mintIcon.isHidden = !showsMintAction
            if showsMintAction { mintIcon.image = Self.mintImage }
            mintIcon.alpha = data.nft?.metadata?.mtwCardType?.isPremium == true ? 1 : 0.75
            let showsMintClock = showsMintAction && data.isCardMinting
            mintClock.isHidden = !showsMintClock
            mintClock.alpha = mintIcon.alpha
            mintIcon.layer.mask = showsMintClock ? mintIconCutout : nil
        } else {
            title.configure(name: data.account.displayName, isView: data.account.isView)
            title.isHidden = usesTopTabs
        }
        setNeedsLayout()
        isHidden = false
    }

    /// Prepare both faces' geometry without rendering the inactive balance.
    public func updateLayout(cardWidth: CGFloat, minimumFontScale: CGFloat, usesTopTabs: Bool) {
        topTabs = usesTopTabs
        balanceStyle = mode == .expanded
            ? .homeCard(cardWidth: cardWidth, minimumScale: minimumFontScale)
            : (usesTopTabs ? .homeNavigationBarCollapsed : .homeCollaped)
        setNeedsLayout()
    }

    public func balanceAlignmentFrame(for amount: BaseCurrencyAmount?, isSensitiveDataHidden: Bool) -> CGRect {
        layoutIfNeeded()
        let frame = balance.alignmentFrame(for: amount, style: balanceStyle, isHidden: isSensitiveDataHidden)
        return balance.convert(frame, to: self)
    }

    /// Scroll geometry must not reconfigure balances, privacy transitions or menus.
    public func updateCollapseProgress(_ value: CGFloat) {
        guard progress != value else { return }
        progress = value
        setNeedsLayout()
    }

    public func prepareForReuse() {
        isHidden = true
        balance.prepareForReuse()
        change.prepareForReuse()
        accountLine.prepareForReuse()
        seasonal.prepareForReuse()
        promotionButton.isHidden = true
        promotionButton.accessibilityLabel = nil
        promotionButton.accessibilityIdentifier = nil
        mintButton.isHidden = true
        mintIcon.isHidden = true
        mintClock.isHidden = true
        mintIcon.layer.mask = nil
        data = nil
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        // Lay out the printed positions, then restore the material planes.
        // Setting a transformed view's frame otherwise cancels its visible
        // parallax offset whenever balances or header geometry are refreshed.
        let planes: [UIView] = mode == .expanded ? [balance, change, accountLine, seasonal] : []
        let transforms = planes.map(\.transform)
        planes.forEach { $0.transform = .identity }
        defer { for (plane, transform) in zip(planes, transforms) { plane.transform = transform } }
        let displayScale = max(traitCollection.displayScale, 1)
        let lineHeight = balanceStyle.integerFont.lineHeight
        let height = (lineHeight * displayScale).rounded() / displayScale
        let layoutHeight = ceil(lineHeight * displayScale) / displayScale
        if mode == .expanded {
            // SwiftUI's reveal mask imposed a 224 pt minimum balance width, plus
            // the 65 pt balance insets. Preserve that layout in narrow sidebars.
            let contentWidth = max(bounds.width, data?.balance == nil ? 0 : 289)
            let contentX = (bounds.width - contentWidth) / 2
            let scale = interpolate(from: 1, to: 17.0 / 40, progress: progress)
            let bottom = interpolate(from: 0, to: -16 + (IOS_26_MODE_ENABLED ? -3 : -14), progress: progress)
            centerContent.bounds = CGRect(x: 0, y: 0, width: contentWidth, height: layoutHeight + 5 + 26)
            centerContent.center = CGPoint(x: bounds.midX, y: bounds.midY - bottom - 5 * scale)
            centerContent.transform = CGAffineTransform(scaleX: scale, y: scale)
            let balanceWidth = max(0, contentWidth - 65)
            let leading: CGFloat = effectiveUserInterfaceLayoutDirection == .rightToLeft ? -0.5 : 0.5
            let balanceX = ceil((bounds.midX + leading - balanceWidth / 2) * displayScale) / displayScale
            balance.frame = CGRect(x: balanceX - contentX, y: 0, width: balanceWidth, height: height)
            change.frame = CGRect(x: 0, y: height + 5, width: contentWidth, height: 26)
            guard let data else { return }
            let rawLineHeight = data.showsWalletName ? WTypography.uiFont(.bodyStrong).lineHeight : UIFont.compactDisplay(ofSize: 17, weight: .medium).lineHeight
            let lineHeight = (rawLineHeight * displayScale).rounded() / displayScale
            let padding: CGFloat = data.showsWalletName ? 20 : 16
            let bottomPadding: CGFloat = data.showsWalletName ? 6 : 9
            let accountLineWidth = max(0, showsMintAction ? bounds.width - 2 * Self.mintActionSize : contentWidth - 80)
            accountLine.frame = CGRect(x: (bounds.width - accountLineWidth) / 2, y: bounds.height - bottomPadding - lineHeight - padding,
                                       width: accountLineWidth, height: lineHeight + padding)
            seasonal.frame = CGRect(x: contentX, y: 0, width: contentWidth, height: contentWidth * 72 / 378)
            let mintSize = Self.mintActionSize
            mintButton.frame = CGRect(x: bounds.width - mintSize, y: bounds.height - mintSize, width: mintSize, height: mintSize)
            mintIcon.frame = mintButton.bounds
            layoutMintClock()
            let mascot = data.promotion?.cardOverlay?.mascotIcon
            let size = mascot.map { CGSize(width: $0.width * 1.072, height: $0.height * 1.075) } ?? CGSize(width: 64, height: 64)
            promotionButton.frame = CGRect(x: bounds.width - size.width + (mascot?.right ?? 0), y: -(mascot?.top ?? 0), width: size.width, height: size.height)
        } else {
            centerContent.frame = bounds
            let subtitleHeight: CGFloat = topTabs ? 26 : WTypography.uiFont(.body).lineHeight
            let spacing = topTabs ? 6 : interpolate(from: 5, to: -2, progress: progress)
            let padding = topTabs ? 24 : interpolate(from: 12, to: 16 + (IOS_26_MODE_ENABLED ? -3 : -14), progress: progress)
            let subtitleY = bounds.height - padding - subtitleHeight
            let scale = topTabs ? 1 : interpolate(from: 1, to: 17.0 / 40, progress: progress)
            let minimumWidth: CGFloat = (topTabs ? 15 : 14) * 14
            balance.bounds = CGRect(x: 0, y: 0, width: max(minimumWidth, bounds.width - 160), height: height)
            balance.center = CGPoint(x: bounds.midX, y: subtitleY - spacing - height / 2 + (1 - scale) * height / 2)
            balance.transform = CGAffineTransform(scaleX: scale, y: scale)
            change.frame = CGRect(x: 80, y: subtitleY, width: max(0, bounds.width - 160), height: 26)
            let subtitleScale = interpolate(from: 1, to: 13.0 / 17, progress: progress)
            title.bounds = CGRect(x: 0, y: 0, width: max(0, bounds.width - 160), height: subtitleHeight)
            title.center = CGPoint(x: bounds.midX, y: subtitleY + subtitleHeight * subtitleScale / 2)
            title.transform = CGAffineTransform(scaleX: subtitleScale, y: subtitleScale)
        }
    }

    /// As the web's loading wand: the clock sits over the wand's lower trailing corner, in a gap cut out of the wand
    private func layoutMintClock() {
        let imageSize = Self.mintImage?.size ?? .zero
        let side = max(imageSize.width, imageSize.height)
        let box = CGRect(x: mintIcon.bounds.midX - side / 2, y: mintIcon.bounds.midY - side / 2, width: side, height: side)
        let center = CGPoint(x: box.minX + side * Self.mintClockCenter, y: box.minY + side * Self.mintClockCenter)
        let radius = side * Self.mintClockRadius
        mintClock.frame = CGRect(x: center.x - radius, y: center.y - radius, width: 2 * radius, height: 2 * radius)
        let cutout = UIBezierPath(rect: mintIcon.bounds)
        let gap = side * Self.mintClockGapRadius
        cutout.append(UIBezierPath(ovalIn: CGRect(x: center.x - gap, y: center.y - gap, width: 2 * gap, height: 2 * gap)))
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        mintIconCutout.frame = mintIcon.bounds
        mintIconCutout.path = cutout.cgPath
        CATransaction.commit()
    }

    private func promotionAccessibilityLabel(_ promotion: ApiPromotion?) -> String {
        guard let promotion, let overlay = promotion.cardOverlay else { return lang("More") }
        switch overlay.onClickAction {
        case .openPromotionModal: return promotion.modal?.title.nilIfEmpty ?? promotion.modal?.actionButton?.title.nilIfEmpty ?? lang("More")
        case .openMintCardModal: return lang("Mint Cards")
        }
    }
}
