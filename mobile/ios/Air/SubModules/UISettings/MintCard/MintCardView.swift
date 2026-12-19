import Kingfisher
import UIKit
import UIComponents
import WalletContext
import WalletCore

final class MintCardView: UIView {
    private static let topSnapDistance: CGFloat = 50
    /// The web's 38 pt from an advantage's text to the next one's title, less the 29 pt the rows pad themselves with
    private static let benefitsSpacing: CGFloat = 9
    /// From the discount notice's bottom edge to the button's top edge, as on web and Android
    private static let noticeButtonGap: CGFloat = 8
    private static let buttonSideInset: CGFloat = 36
    private static let buttonTitleInsets = NSDirectionalEdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 16)
    private static let countdownFontStep: CGFloat = 0.25
    private static let countdownMinFontSize: CGFloat = 9

    var onUpgrade: (ApiMwCardType, MintCardPayment) -> Void = { _, _ in }
    /// Called once per start instant when a visible countdown reaches it
    var onMintStartReached: (Date) -> Void = { _ in }
    /// Whether the config this screen shows is the one the SDK polls. Until it is, the start is not marked as asked
    /// for, so switching to the account later with the screen open still asks
    var canRequestConfigAtMintStart: () -> Bool = { true }
    var isSubmitting = false {
        didSet { updateControls(); updatePlayback() }
    }
    /// The tiers whose button waits for the tokens of a top-up swap, see `MintCardMintRequest.isAwaitingSwap`
    var awaitingSwapTypes: Set<ApiMwCardType> = [] {
        didSet { if awaitingSwapTypes != oldValue { updateControls() } }
    }
    private(set) var selectedPage = 0
    let scrollView = UIScrollView()
    let hero = MintCardHeroView(frame: .zero)
    let benefits = MintCardBenefitsView(frame: .zero)
    let upgradeButton = UIButton(type: .system)
    let discountNotice = UIView()
    let discountLabel = UILabel()
    let footerBackground = EdgeGradientView()
    private let content = UIView()
    private let pagingGesture = MintCardPagingGesture()
    private var cardsInfo: ApiCardsInfo?
    /// Tokens a tier may be paid in, by token id
    private var tokens: [String: ApiToken] = [:]
    private var playbackActive = false
    private var posterPrefetcher: ImagePrefetcher?
    private var purchase = MintCardPurchaseState(cardInfo: nil, token: nil)
    private var countdownTimer: Timer?
    /// The start the config was already re-requested for, so a countdown at zero asks once and not every second
    private var checkedMintStartsAt: Date?
    private var contentTransitionSnapshot: UIView?
    private let buttonEffects = MintButtonEffectsView()
    /// The time the countdown last showed, for the old side of a flip
    private var shownCountdownTime: String?
    /// The font the button's title was last given
    private var shownButtonTitleFont: UIFont?
    /// The countdown's font for a title width, a largest size and the countdown's longest texts
    private var countdownFontCache: (width: CGFloat, maxSize: CGFloat, texts: [String], font: UIFont)?
    /// The tier whose notice has risen in. A tier's notice rises each time it shows, as a new slide's does on web.
    private var risenNoticeType: ApiMwCardType?
    private var noticeCountUp: Timer?
    /// The full notice text, which sizes the notice while its percent counts up
    private var noticeFullText: NSAttributedString?
    private var noticeAttributes: [NSAttributedString.Key: Any] = [:]
    private let noticeSizer: UILabel = {
        let label = UILabel()
        label.numberOfLines = 0
        return label
    }()
    private let noticeRing = MintNoticeRingLayer()

    private var info: MintCardTypeInfo { .at(page: selectedPage) }
    private var canSelect: Bool { !isSubmitting && !hero.isTransitioning }
    private var isAwaitingSwap: Bool { awaitingSwapTypes.contains(info.type) && purchase.isEnabled }

    override init(frame: CGRect) {
        super.init(frame: frame)
        scrollView.delegate = self
        scrollView.contentInsetAdjustmentBehavior = .never
        scrollView.showsVerticalScrollIndicator = false
        if #available(iOS 26, *) { scrollView.topEdgeEffect.isHidden = true; scrollView.bottomEdgeEffect.isHidden = true }
        addSubview(scrollView)
        scrollView.addSubview(content)
        content.addSubview(hero)
        content.addSubview(benefits)
        footerBackground.direction = .bottom
        addSubview(footerBackground)
        addSubview(discountNotice)
        discountNotice.addSubview(discountLabel)
        discountNotice.backgroundColor = .air.background
        discountNotice.layer.cornerCurve = .continuous
        discountLabel.applyTextStyle(.supporting, scaling: .dynamic)
        discountLabel.numberOfLines = 0
        discountLabel.textAlignment = .center
        discountLabel.lineBreakStrategy = .pushOut
        discountLabel.textColor = .air.secondaryLabel
        discountLabel.isAccessibilityElement = true
        discountLabel.accessibilityIdentifier = "MintCardDiscount"
        addSubview(upgradeButton)
        insertSubview(buttonEffects, belowSubview: upgradeButton)
        insertSubview(buttonEffects.titleOverlay, aboveSubview: upgradeButton)
        buttonEffects.onTitleHiddenChange = { [weak self] in self?.updateControls() }
        discountNotice.layer.addSublayer(noticeRing)
        upgradeButton.accessibilityIdentifier = "MintCardUpgrade"
        upgradeButton.addAction(UIAction { [weak self] _ in
            guard let self, canSelect, purchase.isEnabled, !isAwaitingSwap, let payment = purchase.payment else { return }
            onUpgrade(info.type, payment)
        }, for: .touchUpInside)
        hero.onSelect = { [weak self] in self?.select(offset: $0) }
        hero.onTransitionEnd = { [weak self] in self?.upgradeButton.isUserInteractionEnabled = true }
        pagingGesture.canSelect = { [weak self] in self?.canSelect == true }
        pagingGesture.onSelect = { [weak self] in self?.select(offset: $0) }
        addGestureRecognizer(pagingGesture)
        updateSelection()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    deinit {
        MainActor.assumeIsolated {
            countdownTimer?.invalidate()
            noticeCountUp?.invalidate()
        }
    }

    func configure(cardsInfo: ApiCardsInfo?, tokens: [String: ApiToken]) {
        guard self.cardsInfo != cardsInfo || self.tokens != tokens else { return }
        self.cardsInfo = cardsInfo
        self.tokens = tokens
        updateSelection()
    }

    /// Shows `type` without a transition, as the screen opens on it
    func showInitially(_ type: ApiMwCardType) {
        guard let page = MintCardTypeInfo.ordered.firstIndex(where: { $0.type == type }), page != selectedPage else { return }
        selectedPage = page
        updateSelection()
    }

    func select(offset: Int, animated: Bool = true) {
        guard canSelect, offset != 0 else { return }
        selectedPage = (selectedPage + offset % MintCardTypeInfo.ordered.count + MintCardTypeInfo.ordered.count) % MintCardTypeInfo.ordered.count
        // A flip still running would show the previous card's countdown over this card's button
        buttonEffects.cancelTitle()
        shownCountdownTime = nil
        updateSelection(direction: offset, animated: animated)
        upgradeButton.isUserInteractionEnabled = !hero.isTransitioning
        UIAccessibility.post(notification: .pageScrolled, argument: lang(info.displayNameKey))
    }

    private func updateSelection(direction: Int = 1, animated: Bool = false) {
        contentTransitionSnapshot?.removeFromSuperview()
        contentTransitionSnapshot = nil
        layoutIfNeeded()
        let lowerTop = min(bounds.height, max(0, hero.convert(hero.bounds, to: self).maxY))
        let lowerFrame = CGRect(x: 0, y: lowerTop, width: bounds.width, height: bounds.height - lowerTop)
        // Fade the lower surface together without including the hero's separate wipe.
        let snapshot = animated && MintCardTransition.isEnabled(in: self) && lowerFrame.height > 0
            ? resizableSnapshotView(from: lowerFrame, afterScreenUpdates: false, withCapInsets: .zero) : nil
        purchase = purchaseState()
        UIView.performWithoutAnimation {
            backgroundColor = info.surfaceColor
            footerBackground.color = info.surfaceColor
            benefits.configure(info)
        }
        hero.configure(info: info, cardInfo: cardsInfo?[info.type], direction: direction, animated: animated)
        noticeRing.color = info.noticeRingColor
        updateDiscountNotice()
        updateControls(animated: snapshot == nil && animated && hero.isTransitioning)
        updateCountdownTimer()
        requestConfigAtMintStartIfNeeded()
        preloadNeighbors()
        layoutIfNeeded()
        if let snapshot {
            snapshot.frame = lowerFrame
            snapshot.isUserInteractionEnabled = false
            snapshot.accessibilityElementsHidden = true
            addSubview(snapshot)
            contentTransitionSnapshot = snapshot
            UIView.animate(withDuration: MintCardTransition.duration, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
                snapshot.alpha = 0
            } completion: { [weak self] _ in
                snapshot.removeFromSuperview()
                if self?.contentTransitionSnapshot === snapshot { self?.contentTransitionSnapshot = nil }
            }
        }
    }

    /// The notice of the shown tier. A tier without a discount has no notice and no room for one.
    private func updateDiscountNotice() {
        let discount = discount(of: info)
        if discount == nil || risenNoticeType != info.type {
            risenNoticeType = nil
            discountNotice.layer.removeAnimation(forKey: "rise")
            noticeCountUp?.invalidate()
            noticeCountUp = nil
            // Unseen until its rise starts, which may wait for the screen to be shown
            let waitsForRise = discount != nil && MintCardTransition.isMotionAllowed
            UIView.performWithoutAnimation { discountNotice.alpha = waitsForRise ? 0 : 1 }
        }
        discountNotice.isHidden = discount == nil
        let text = discount.map { noticeText(info, $0) }
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = .center
        paragraph.lineBreakStrategy = .pushOut
        paragraph.minimumLineHeight = UIFontMetrics(forTextStyle: .subheadline).scaledValue(for: 20)
        // Center the line box, then lift the text slightly for optical alignment.
        let baselineOffset = (paragraph.minimumLineHeight - discountLabel.font.lineHeight) / 2 + 0.3
        noticeAttributes = [.paragraphStyle: paragraph, .baselineOffset: baselineOffset]
        // A count-up shows the tier it started on, so the notice of another tier ends it
        if noticeCountUp != nil, noticeFullText?.string != text {
            noticeCountUp?.invalidate()
            noticeCountUp = nil
        }
        noticeFullText = text.map { NSAttributedString(string: $0, attributes: noticeAttributes) }
        if noticeCountUp == nil {
            discountLabel.attributedText = noticeFullText
        }
        setNeedsLayout()
    }

    /// The shown tier's notice rises once it is laid out on a shown screen. A sheet that opens slides in for about as
    /// long as the rise takes, so a rise started on its way in would end unseen.
    private func riseNoticeIfNeeded() {
        guard playbackActive, risenNoticeType != info.type, let discount = discount(of: info), window != nil,
              discountNotice.bounds.width > 0, discountNotice.bounds.height > 0 else { return }
        risenNoticeType = info.type
        riseNotice(info: info, discount: discount)
    }

    /// The notice rises in, slowing into place without overshooting it, counts its percent up from zero, and then
    /// lights run around its border
    private func riseNotice(info: MintCardTypeInfo, discount: ApiCardInfo.Discount) {
        UIView.performWithoutAnimation { discountNotice.alpha = 1 }
        // Only the user's settings stop the rise. An added Core Animation plays even in a layout pass that runs with
        // UIKit animations off, and another animation block cannot retime it.
        guard MintCardTransition.isMotionAllowed else {
            noticeRing.start(animated: false)
            return
        }
        let lift = CABasicAnimation(keyPath: "transform")
        lift.fromValue = CATransform3DScale(CATransform3DMakeTranslation(0, 24, 0), 0.96, 0.96, 1)
        lift.toValue = CATransform3DIdentity
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0
        fade.toValue = 1
        // A group clips its animations rather than scaling them: without their own duration they would end at the
        // default 0.25 s, which the fast-out curve reaches within a few frames, and the notice would pop in
        lift.duration = 0.7
        fade.duration = 0.7
        let rise = CAAnimationGroup()
        rise.animations = [lift, fade]
        rise.duration = 0.7
        rise.timingFunction = CAMediaTimingFunction(controlPoints: 0.16, 1, 0.3, 1)
        discountNotice.layer.add(rise, forKey: "rise")
        noticeRing.start(animated: true, delay: 0.9)
        // Starts once the notice has risen most of the way in
        let startedAt = Date.now.addingTimeInterval(0.3)
        let percent = discount.percent
        let attributes = noticeAttributes
        discountLabel.attributedText = NSAttributedString(string: noticeText(info, discount, shownPercent: 0), attributes: attributes)
        noticeCountUp?.invalidate()
        let timer = Timer(timeInterval: 1.0 / 30, repeats: true) { [weak self] timer in
            MainActor.assumeIsolated {
                guard let self else { timer.invalidate(); return }
                let t = min(1, max(0, Date.now.timeIntervalSince(startedAt) / 0.7))
                let shown = Int((Double(percent) * (1 - pow(1 - t, 3))).rounded())
                if t >= 1 {
                    timer.invalidate()
                    self.noticeCountUp = nil
                    self.discountLabel.attributedText = self.noticeFullText
                } else {
                    self.discountLabel.attributedText = NSAttributedString(
                        string: self.noticeText(info, discount, shownPercent: shown), attributes: attributes)
                }
            }
        }
        noticeCountUp = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    private func discount(of type: MintCardTypeInfo) -> ApiCardInfo.Discount? {
        let cardInfo = cardsInfo?[type.type]
        return MintCardPurchaseState.isSoldOut(cardInfo) ? nil : cardInfo?.discount
    }

    private func noticeText(_ type: MintCardTypeInfo, _ discount: ApiCardInfo.Discount, shownPercent: Int? = nil) -> String {
        let card = lang(type.displayNameKey)
        let percent = "\(localizedIntegerString(shownPercent ?? discount.percent))%"
        return discount.isApplied
            ? L10n.congratsYourFirstCardComesAtPercentOff(card: card, percent: percent)
            : L10n.mostActiveUsersGetPercentOffTheirFirstCardTradeOrStakeToQualifyForNextTime(percent: percent, card: card)
    }

    private func updateControls(animated: Bool = false) {
        let showsCountdown = purchase.countdownStage != nil
        let isLoading = isSubmitting || isAwaitingSwap
        let isEnabled = purchase.isEnabled && !isLoading
        var configuration: UIButton.Configuration
        if showsCountdown {
            configuration = .filled()
            configuration.background.backgroundColor = .systemGray2
            configuration.background.backgroundColorTransformer = UIConfigurationColorTransformer { _ in .systemGray2 }
        } else if #available(iOS 26, *) {
            configuration = .prominentGlass()
        } else {
            configuration = .filled()
        }
        configuration.cornerStyle = .capsule
        configuration.buttonSize = .large
        configuration.contentInsets = Self.buttonTitleInsets
        configuration.baseBackgroundColor = info.accentColor(for: traitCollection)
        let titleColor = showsCountdown ? UIColor.white : info.titleColor(for: traitCollection, isEnabled: isEnabled)
        buttonEffects.titleColor = titleColor
        // The effects draw the title while it flips or fades
        let shownTitleColor = buttonEffects.hidesButtonTitle ? UIColor.clear : titleColor
        configuration.baseForegroundColor = shownTitleColor
        // Glass styling otherwise replaces the disabled title color on iOS 26.
        configuration.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
            var outgoing = incoming
            outgoing.foregroundColor = shownTitleColor
            return outgoing
        }
        let font = buttonTitleFont(showsCountdown: showsCountdown)
        var titleAttributes: [NSAttributedString.Key: Any] = [.font: font]
        if showsCountdown {
            titleAttributes[.foregroundColor] = shownTitleColor
        }
        buttonEffects.titleFont = font
        shownButtonTitleFont = font
        configuration.attributedTitle = AttributedString(purchase.title, attributes: AttributeContainer(titleAttributes))
        configuration.titleAlignment = .center
        configuration.titleLineBreakMode = .byWordWrapping
        configuration.showsActivityIndicator = isLoading
        MintCardTransition.crossfade(upgradeButton, animated: animated) {
            self.upgradeButton.configuration = configuration
            self.upgradeButton.isEnabled = isEnabled
        }
        upgradeButton.accessibilityLabel = purchase.title
        upgradeButton.accessibilityValue = isLoading ? lang("Loading") : nil
        setNeedsLayout()
    }

    /// The font of the button's title. A countdown's has digits of one width, so its time keeps its width as it ticks,
    /// and one size for the whole countdown, at which its longest text fits on one line, so neither the title nor the
    /// button changes size as the time changes units.
    private func buttonTitleFont(showsCountdown: Bool) -> UIFont {
        let font = WTypography.uiFont(.bodyEmphasized, scaling: .dynamic)
        return showsCountdown ? countdownFont(maxSize: font.pointSize) : font
    }

    private func countdownFont(maxSize: CGFloat) -> UIFont {
        let width = buttonTitleWidth
        let texts = MintCardCountdown.longestOfEachStage.map { L10n.mintStartsInTime(time: $0.text()) }
        if let cached = countdownFontCache, cached.width == width, cached.maxSize == maxSize, cached.texts == texts {
            return cached.font
        }
        func font(_ size: CGFloat) -> UIFont { UIFont.monospacedDigitSystemFont(ofSize: size, weight: .semibold) }
        func longestWidth(_ font: UIFont) -> CGFloat {
            texts.map { ($0 as NSString).size(withAttributes: [.font: font]).width }.max() ?? 0
        }
        let step = Self.countdownFontStep
        let fullWidth = longestWidth(font(maxSize))
        var size = fullWidth > width
            ? max(Self.countdownMinFontSize, min(maxSize, (maxSize * width / fullWidth / step).rounded(.down) * step))
            : maxSize
        // A text's width does not scale exactly with its font's size
        while size - step >= Self.countdownMinFontSize, longestWidth(font(size)) > width {
            size -= step
        }
        let result = font(size)
        countdownFontCache = (width, maxSize, texts, result)
        return result
    }

    /// The width the button lays out its title in
    private var buttonTitleWidth: CGFloat {
        let insets = Self.buttonTitleInsets
        return max(1, bounds.width - 2 * Self.buttonSideInset - insets.leading - insets.trailing)
    }

    /// The words around a countdown's time
    private func countdownWords() -> (before: String, after: String)? {
        // Split at a mark that stands in for the time
        let mark = "\u{FFFC}"
        let parts = L10n.mintStartsInTime(time: mark).components(separatedBy: mark)
        return parts.count == 2 ? (parts[0], parts[1]) : nil
    }

    /// Where the button lays out its current title, in the button
    private func buttonTitleFrame() -> CGRect? {
        layoutIfNeeded()
        upgradeButton.layoutIfNeeded()
        guard let label = upgradeButton.titleLabel, label.bounds.width > 0 else { return nil }
        return label.convert(label.bounds, to: upgradeButton)
    }

    func setPlaybackActive(_ active: Bool) {
        playbackActive = active
        noticeRing.isPaused = !active
        updatePlayback()
        refreshCountdown()
        if active {
            layoutIfNeeded()
            riseNoticeIfNeeded()
        }
    }

    func refreshCountdown(now: Date = .now) {
        let previousStage = purchase.countdownStage
        let next = purchaseState(now: now)
        // The time flips into its next units, such as "1d 00h 00m" into "23:59:59", and otherwise changes in place, its
        // digits of one width
        let isStageChanged = previousStage != nil && next.countdownStage != nil && previousStage != next.countdownStage
        let previousTitleFrame = isStageChanged ? buttonTitleFrame() : nil
        purchase = next
        // The button lays out its new title first, so the effects draw it where the button will
        updateControls()
        playCountdownEffects(now: now, isStageChanged: isStageChanged, previousTitleFrame: previousTitleFrame)
        updateCountdownTimer(now: now)
        requestConfigAtMintStartIfNeeded(now: now)
    }

    /// At the start the backend opens the sale, and the screen learns it only from a fresh account config.
    /// Without asking for one it would show a countdown at zero until the next scheduled poll.
    private func requestConfigAtMintStartIfNeeded(now: Date = .now) {
        guard playbackActive, window != nil,
              let startsAt = cardsInfo?[info.type]?.mintCountdownDate, startsAt <= now,
              checkedMintStartsAt != startsAt, canRequestConfigAtMintStart() else { return }
        checkedMintStartsAt = startsAt
        onMintStartReached(startsAt)
    }

    /// The countdown's effect: the time flips over when it changes units
    private func playCountdownEffects(now: Date, isStageChanged: Bool, previousTitleFrame: CGRect?) {
        guard let startsAt = cardsInfo?[info.type]?.mintCountdownDate else {
            shownCountdownTime = nil
            return
        }
        let time = MintCardCountdown(now: now, startsAt: startsAt).text()
        let fromTime = shownCountdownTime
        shownCountdownTime = time
        buttonEffects.updateTitle(purchase.title, time: time)
        if isStageChanged, let fromTime, let words = countdownWords() {
            buttonEffects.changeStage(before: words.before, after: words.after, fromTime: fromTime, toTime: time,
                                      from: previousTitleFrame, to: buttonTitleFrame())
        }
    }

    private func purchaseState(now: Date = .now) -> MintCardPurchaseState {
        let cardInfo = cardsInfo?[info.type]
        return MintCardPurchaseState(cardInfo: cardInfo, token: cardInfo?.paymentTokenId.flatMap { tokens[$0] }, now: now)
    }

    private func updateCountdownTimer(now: Date = .now) {
        guard playbackActive, window != nil,
              let startsAt = cardsInfo?[info.type]?.mintCountdownDate, startsAt > now else {
            countdownTimer?.invalidate()
            countdownTimer = nil
            return
        }
        guard countdownTimer == nil else { return }
        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.refreshCountdown() }
        }
        countdownTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    private func updatePlayback() {
        hero.setPlaybackActive(playbackActive && !isSubmitting)
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil {
            posterPrefetcher?.stop()
            posterPrefetcher = nil
            hero.setPlaybackActive(false)
        } else {
            preloadNeighbors()
            updatePlayback()
        }
        refreshCountdown()
    }

    private func preloadNeighbors() {
        guard window != nil else { return }
        posterPrefetcher?.stop()
        let urls = [-1, 0, 1].compactMap { MintCardTypeInfo.at(page: selectedPage + $0).posterURL }
        posterPrefetcher = ImagePrefetcher(urls: urls, options: MintCardMediaView.imageOptions)
        posterPrefetcher?.start()
        guard AppStorageHelper.animations, !UIAccessibility.isReduceMotionEnabled else { return }
        let page = selectedPage
        Task(priority: .utility) { await MintCardVideoCache.shared.preloadNeighbors(of: page) }
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        updateSelection()
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let width = bounds.width
        let showsCountdown = purchase.countdownStage != nil
        let titleFont = buttonTitleFont(showsCountdown: showsCountdown)
        // A countdown's font depends on the width
        if titleFont != shownButtonTitleFont {
            updateControls()
        }
        let titleAttributes: [NSAttributedString.Key: Any] = [.font: titleFont]
        var titles = [purchase.title]
        // A countdown's button is as tall as its tallest text needs, so it keeps its size as the time changes units
        if showsCountdown {
            titles += countdownFontCache?.texts ?? []
        }
        let titleHeight = titles.map { title in
            (title as NSString).boundingRect(
                with: CGSize(width: buttonTitleWidth, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading],
                attributes: titleAttributes, context: nil
            ).height.rounded(.up)
        }.max() ?? 0
        let insets = Self.buttonTitleInsets
        let buttonHeight = max(52, titleHeight + insets.top + insets.bottom)
        upgradeButton.frame = CGRect(x: Self.buttonSideInset, y: bounds.height - safeAreaInsets.bottom - 2 - buttonHeight,
                                     width: max(0, width - 2 * Self.buttonSideInset), height: buttonHeight)
        buttonEffects.frame = bounds
        buttonEffects.buttonFrame = upgradeButton.frame
        buttonEffects.titleWidth = buttonTitleWidth
        let hasNotice = !discountNotice.isHidden && discountLabel.text?.isEmpty == false
        // Sized by the full text, so the notice keeps its size while its percent counts up
        func noticeTextSize(width: CGFloat) -> CGSize {
            guard hasNotice, let noticeFullText else { return .zero }
            // Measured as the label lays it out, in the label's font and line height
            noticeSizer.font = discountLabel.font
            noticeSizer.attributedText = noticeFullText
            let size = noticeSizer.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
            return CGSize(width: ceil(size.width), height: ceil(size.height))
        }
        let naturalNoticeSize = noticeTextSize(width: .greatestFiniteMagnitude)
        let noticeWidth = min(max(0, width - 32), naturalNoticeSize.width + 24)
        let noticeSize = noticeTextSize(width: max(1, noticeWidth - 24))
        let noticeHeight = noticeSize.height > 0 ? ceil(noticeSize.height) + 16 : 0
        let heroHeight = hero.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        let benefitsWidth = max(0, width - 32)
        let benefitsHeight = benefits.sizeThatFits(CGSize(width: benefitsWidth, height: .greatestFiniteMagnitude)).height
        // Placed by bounds and center, which hold while the notice rises in under a transform
        let noticeTop = upgradeButton.frame.minY - Self.noticeButtonGap - noticeHeight
        discountNotice.bounds = CGRect(x: 0, y: 0, width: noticeWidth, height: noticeHeight)
        discountNotice.center = CGPoint(x: width / 2, y: noticeTop + noticeHeight / 2)
        discountNotice.layer.cornerRadius = min(26, noticeHeight / 2)
        discountLabel.frame = discountNotice.bounds.insetBy(dx: 12, dy: 8)
        noticeRing.frame = discountNotice.bounds
        noticeRing.cornerRadius = discountNotice.layer.cornerRadius
        riseNoticeIfNeeded()
        // The footer follows the shown tier's notice. A tier swipe changes it under the lower surface's crossfade, and
        // the advantages stay at the top, so they do not move with it.
        let footerTop = hasNotice ? noticeTop - 16 : upgradeButton.frame.minY - 16
        let fadeTop = max(0, footerTop - 32)
        // As on the web, the advantages keep together under the hero and the spare height stays above the footer. The
        // notice stays above the button on every screen; one too short scrolls the advantages beneath it.
        benefits.spacing = Self.benefitsSpacing
        footerBackground.frame = CGRect(x: 0, y: fadeTop, width: width, height: bounds.height - fadeTop)
        footerBackground.solidEdgeLength = max(0, bounds.height - footerTop)
        // Scroll beneath the fade, with enough clearance to reveal the last row above it.
        let previousOffset = scrollView.contentOffset
        let previousSize = scrollView.bounds.size
        let previousContentSize = scrollView.contentSize
        let previousInsets = scrollView.contentInset
        if scrollView.frame != bounds { scrollView.frame = bounds }
        let bottomInset = bounds.height - fadeTop + 16
        if scrollView.contentInset.bottom != bottomInset { scrollView.contentInset.bottom = bottomInset }
        hero.frame = CGRect(x: 0, y: 0, width: width, height: heroHeight)
        benefits.frame = CGRect(x: 16, y: heroHeight + 16, width: benefitsWidth, height: benefitsHeight + 2 * benefits.spacing)
        content.frame = CGRect(x: 0, y: 0, width: width, height: benefits.frame.maxY)
        if scrollView.contentSize != content.bounds.size { scrollView.contentSize = content.bounds.size }
        if previousSize != scrollView.bounds.size || previousContentSize != scrollView.contentSize || previousInsets != scrollView.contentInset {
            // Correct offsets after resizing, but let bottom bounce continue during ordinary layouts.
            let minimumOffset = -scrollView.adjustedContentInset.top
            let maximumOffset = max(minimumOffset, scrollView.contentSize.height + scrollView.adjustedContentInset.bottom - scrollView.bounds.height)
            scrollView.contentOffset = CGPoint(x: previousOffset.x, y: max(minimumOffset, min(previousOffset.y, maximumOffset)))
        }
    }

    override func accessibilityScroll(_ direction: UIAccessibilityScrollDirection) -> Bool {
        guard canSelect else { return false }
        let forward = effectiveUserInterfaceLayoutDirection == .rightToLeft ? -1 : 1
        switch direction {
        case .left: select(offset: forward)
        case .right: select(offset: -forward)
        case .next: select(offset: 1)
        case .previous: select(offset: -1)
        default: return false
        }
        return true
    }
}

extension MintCardView: UIScrollViewDelegate {
    func scrollViewWillEndDragging(_ scrollView: UIScrollView, withVelocity velocity: CGPoint, targetContentOffset: UnsafeMutablePointer<CGPoint>) {
        let minimumOffset = -scrollView.adjustedContentInset.top
        if targetContentOffset.pointee.y <= minimumOffset + Self.topSnapDistance {
            targetContentOffset.pointee.y = minimumOffset
        }
    }

    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        // A slow release may not start deceleration toward the adjusted target.
        let minimumOffset = -scrollView.adjustedContentInset.top
        if !decelerate, scrollView.contentOffset.y > minimumOffset,
           scrollView.contentOffset.y <= minimumOffset + Self.topSnapDistance {
            scrollView.setContentOffset(CGPoint(x: scrollView.contentOffset.x, y: minimumOffset), animated: true)
        }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        let minimumOffset = -scrollView.adjustedContentInset.top
        if scrollView.contentOffset.y < minimumOffset {
            scrollView.contentOffset.y = minimumOffset
        }
    }
}

@MainActor
struct MintCardPurchaseState {
    let title: String
    let isEnabled: Bool
    var payment: MintCardPayment?
    /// The units the countdown shows, while there is one
    var countdownStage: MintCardCountdown.Stage? = nil

    /// No cards left and no announced start: a tier that opened and sold out
    static func isSoldOut(_ cardInfo: ApiCardInfo?) -> Bool {
        guard let cardInfo, cardInfo.mintCountdownDate == nil else { return false }
        return cardInfo.all <= 0 || cardInfo.notMinted <= 0
    }

    init(cardInfo: ApiCardInfo?, token: ApiToken?, now: Date = .now) {
        if let startsAt = cardInfo?.mintCountdownDate {
            let countdown = MintCardCountdown(now: now, startsAt: startsAt)
            title = L10n.mintStartsInTime(time: countdown.text())
            isEnabled = false
            countdownStage = countdown.stage
        } else if !Self.isSoldOut(cardInfo), let cardInfo, let payment = MintCardPayment(cardInfo: cardInfo, token: token) {
            self.payment = payment
            title = L10n.upgradeForAmountCurrency(
                amount: DecimalAmountFormatStyle(maxDecimals: payment.token.decimals, showSymbol: false).format(TokenAmount(payment.amount, payment.token)),
                currency: payment.token.symbol
            )
            isEnabled = true
        } else {
            // The availability line already says the tier is sold out
            title = lang("Unavailable")
            isEnabled = false
        }
    }
}
