import UIKit
import UIComponents
import WalletContext

/// The feed's daily digests as Telegram's pinned messages: a glass capsule under the header, as Telegram's panels under
/// a chat's header, with a stripe of one bar per digest on its leading edge, the oldest at the top and the shown one
/// lit, the digest's day as the title and its headlines as the text. A tap goes to the digest the bar shows. As the bar
/// shows another digest it moves as the web app's bar does, after Telegram Web's `HeaderPinnedMessage`: the title rolls
/// the characters after the part it keeps and the text slides a whole line, both the same way, and the lit bar slides
/// along the stripe.
@MainActor
final class AgentNewsPinnedDigestBar: UIView {
    static let height: CGFloat = 50
    /// Telegram's list starts 4 pt under its header panels, and a day's capsule sticks 6 pt under the list's top
    static let bottomSpacing: CGFloat = 4

    struct Content: Equatable {
        var title: String
        var text: String
        /// The digest's place among the stripe's segments, the oldest first
        var index: Int
        var count: Int
    }

    /// The way the text moves as the bar shows another digest: in from below for a newer one, from above for an older one
    enum Transition {
        case newer
        case older
    }

    // Telegram's pinned message panel: the stripe 18 pt in, the text 10 pt after it and 14 pt short of the end, the
    // title 6 pt and the text 23 pt from the top, both in 15 pt type. The text slides as Telegram Web's
    // `slideVerticalFade`, a whole line over its `--slide-transition`.
    private enum Metrics {
        static let stripeInset: CGFloat = 18
        static let textSpacing: CGFloat = 10
        static let trailingInset: CGFloat = 14
        static let titleTop: CGFloat = 6
        static let textTop: CGFloat = 23
        static let fontSize: CGFloat = 15
        static let slideDuration: TimeInterval = 0.3
        static let slideCurve = (CGPoint(x: 0.25, y: 1), CGPoint(x: 0.5, y: 1))
        static let highlightDuration: TimeInterval = 0.2
        static let highlightedAlpha: CGFloat = 0.4
        /// The skeleton's bars: the title's as long as a day's, the text's most of the line
        static let skeletonBarHeight: CGFloat = 8
        static let skeletonTitleWidth: CGFloat = 72
        static let skeletonTextFraction: CGFloat = 0.7
        /// As a chat's messages come out of their skeleton: it fades out over 0.15 s, and the text fades in under
        /// 0.22 s as it goes
        static let textRevealDelay: TimeInterval = 0.14
        static let textRevealDuration: TimeInterval = 0.22
    }

    var onTap: (() -> Void)?
    private(set) var content: Content?
    /// Room at the bar's end for a button laid over it, which the text stops short of and a tap there leaves to
    var trailingAccessorySpace: CGFloat = 0 {
        didSet { setNeedsLayout() }
    }

    /// While the feed loads its first digests, or older pages may still bring one, the bar stands in their place with
    /// skeletons of the stripe, the title and the text, which fade out as the digest's own come in, and takes no taps
    var isPlaceholder = false {
        didSet {
            guard isPlaceholder != oldValue else { return }
            updatePlaceholder(animated: window != nil)
        }
    }

    private let glassView = WGlassView(cornerRadius: AgentNewsPinnedDigestBar.height / 2)
    private let contentContainer = UIView()
    private let stripeView = AgentPinnedStripeView()
    private let textContainer = UIView()
    private let titleView = RollingTitleView()
    /// The text's line, which clips the text as it slides by its own height
    private let textLineView = UIView()
    private let textLabel = UILabel()
    private let tapButton = HighlightButton()
    private let skeletonView = AgentPinnedDigestSkeletonView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        // The blur that stands in for the glass leaves the touches to the button, which then lies above it
        let isBlur = glassView.effect is UIBlurEffect
        if isBlur {
            glassView.isUserInteractionEnabled = false
        }
        addSubview(glassView)
        contentContainer.isUserInteractionEnabled = false
        glassView.contentView.addSubview(contentContainer)
        contentContainer.addSubview(stripeView)
        textContainer.clipsToBounds = true
        contentContainer.addSubview(textContainer)
        titleView.font = .systemFont(ofSize: Metrics.fontSize, weight: .medium)
        textContainer.addSubview(titleView)
        textLabel.font = .systemFont(ofSize: Metrics.fontSize)
        textLabel.numberOfLines = 1
        textLineView.clipsToBounds = true
        textLineView.addSubview(textLabel)
        textContainer.addSubview(textLineView)
        skeletonView.setVisible(false, animated: false)
        // Under the digest's own, which come in as it goes
        contentContainer.insertSubview(skeletonView, at: 0)
        tapButton.isAccessibilityElement = false
        tapButton.addTarget(self, action: #selector(handleTap), for: .touchUpInside)
        tapButton.onHighlight = { [weak self] isHighlighted in self?.setContentHighlighted(isHighlighted) }
        if isBlur {
            addSubview(tapButton)
        } else {
            glassView.contentView.addSubview(tapButton)
        }
        isAccessibilityElement = true
        accessibilityTraits = .button
        accessibilityIdentifier = "AgentNewsPinnedDigest"
        updateColors()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: Self.height)
    }

    override func tintColorDidChange() {
        super.tintColorDidChange()
        updateColors()
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        updateColors()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        glassView.frame = bounds
        contentContainer.frame = bounds
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        tapButton.frame = CGRect(
            x: isRightToLeft ? trailingAccessorySpace : 0,
            y: 0,
            width: max(0, bounds.width - trailingAccessorySpace),
            height: bounds.height
        )
        let trailingInset = max(Metrics.trailingInset, trailingAccessorySpace)
        let textX = Metrics.stripeInset + AgentPinnedStripeView.width + Metrics.textSpacing
        let textWidth = max(0, bounds.width - textX - trailingInset)
        stripeView.frame = CGRect(
            x: isRightToLeft ? bounds.width - Metrics.stripeInset - AgentPinnedStripeView.width : Metrics.stripeInset,
            y: (bounds.height - AgentPinnedStripeView.height) / 2,
            width: AgentPinnedStripeView.width,
            height: AgentPinnedStripeView.height
        )
        textContainer.frame = CGRect(x: isRightToLeft ? trailingInset : textX, y: 0, width: textWidth, height: bounds.height)
        layoutLabels()
        layoutSkeleton()
    }

    /// The skeleton's bars stand on the middle of the lines they stand for, and its stripe where the stripe does
    private func layoutSkeleton() {
        skeletonView.frame = bounds
        let barHeight = Metrics.skeletonBarHeight
        func getBar(lineFrame: CGRect, width: CGFloat) -> CGRect {
            let frame = CGRect(
                x: textContainer.frame.minX,
                y: (lineFrame.midY - barHeight / 2).rounded(),
                width: min(width, textContainer.bounds.width),
                height: barHeight
            )
            guard effectiveUserInterfaceLayoutDirection == .rightToLeft else { return frame }
            return frame.offsetBy(dx: textContainer.frame.maxX - frame.width - frame.minX, dy: 0)
        }
        skeletonView.shapes = [
            (stripeView.frame, AgentPinnedStripeView.width / 2),
            (getBar(lineFrame: titleView.frame, width: Metrics.skeletonTitleWidth), barHeight / 2),
            (
                getBar(lineFrame: textLineView.frame, width: textContainer.bounds.width * Metrics.skeletonTextFraction),
                barHeight / 2
            ),
        ]
    }

    private func updatePlaceholder(animated: Bool) {
        let isAnimated = animated && !UIAccessibility.isReduceMotionEnabled
        skeletonView.setVisible(isPlaceholder, animated: isAnimated)
        tapButton.isEnabled = !isPlaceholder
        isAccessibilityElement = !isPlaceholder
        accessibilityElementsHidden = isPlaceholder
        guard isAnimated, !isPlaceholder else {
            stripeView.isHidden = isPlaceholder
            textContainer.isHidden = isPlaceholder
            return
        }
        // The digest's own fade in as its skeleton has nearly gone, as a chat's messages come out of theirs
        stripeView.isHidden = false
        textContainer.isHidden = false
        stripeView.alpha = 0
        textContainer.alpha = 0
        UIView.animate(
            withDuration: Metrics.textRevealDuration,
            delay: Metrics.textRevealDelay,
            options: [.curveEaseInOut, .allowUserInteraction]
        ) {
            self.stripeView.alpha = 1
            self.textContainer.alpha = 1
        }
    }

    private func layoutLabels() {
        let width = textContainer.bounds.width
        titleView.frame = CGRect(x: 0, y: Metrics.titleTop, width: width, height: ceil(titleView.font.lineHeight))
        let lineHeight = ceil(textLabel.font.lineHeight)
        textLineView.frame = CGRect(x: 0, y: Metrics.textTop, width: width, height: lineHeight)
        textLabel.bounds = CGRect(x: 0, y: 0, width: width, height: lineHeight)
        textLabel.center = CGPoint(x: width / 2, y: lineHeight / 2)
    }

    /// Shows a digest. A transition rolls the title's changed characters, slides the text and moves the lit bar along
    /// the stripe.
    func setContent(_ content: Content, transition: Transition?) {
        guard content != self.content else { return }
        let isAnimated = transition != nil && self.content != nil && window != nil && !UIAccessibility.isReduceMotionEnabled
        // The old text leaves the way the new one comes from: up for a newer digest, down for an older one
        let direction: CGFloat = transition == .newer ? -1 : 1
        self.content = content
        if isAnimated {
            slideOutText(direction: direction)
        }
        titleView.setText(content.title, isFromBelow: transition == .newer, isAnimated: isAnimated)
        textLabel.text = content.text
        textLabel.textAlignment = effectiveUserInterfaceLayoutDirection == .rightToLeft ? .right : .left
        accessibilityLabel = "\(content.title), \(content.text)"
        stripeView.update(index: content.index, count: content.count, animated: isAnimated)
        if isAnimated {
            slideInText(direction: direction)
        }
    }

    /// The text that was shown leaves toward `direction` by its line's height, a copy of it fading as it goes
    private func slideOutText(direction: CGFloat) {
        guard let copy = textLabel.snapshotView(afterScreenUpdates: false) else { return }
        copy.frame = textLabel.frame
        textLineView.addSubview(copy)
        let animator = makeSlideAnimator {
            copy.transform = CGAffineTransform(translationX: 0, y: direction * self.textLineView.bounds.height)
            copy.alpha = 0
        }
        animator.addCompletion { _ in copy.removeFromSuperview() }
        animator.startAnimation()
    }

    /// The new text comes in from the side the old one left from
    private func slideInText(direction: CGFloat) {
        textLabel.layer.removeAllAnimations()
        textLabel.transform = CGAffineTransform(translationX: 0, y: -direction * textLineView.bounds.height)
        textLabel.alpha = 0
        makeSlideAnimator {
            self.textLabel.transform = .identity
            self.textLabel.alpha = 1
        }.startAnimation()
    }

    private func makeSlideAnimator(_ animations: @escaping () -> Void) -> UIViewPropertyAnimator {
        UIViewPropertyAnimator(
            duration: Metrics.slideDuration,
            controlPoint1: Metrics.slideCurve.0,
            controlPoint2: Metrics.slideCurve.1,
            animations: animations
        )
    }

    // A press dims the content, which comes back as it lets go, as Telegram's panel does
    private func setContentHighlighted(_ isHighlighted: Bool) {
        contentContainer.layer.removeAnimation(forKey: "opacity")
        if isHighlighted {
            contentContainer.alpha = Metrics.highlightedAlpha
        } else {
            UIView.animate(withDuration: Metrics.highlightDuration) { self.contentContainer.alpha = 1 }
        }
    }

    private func updateColors() {
        titleView.textColor = tintColor
        textLabel.textColor = .label
        stripeView.color = tintColor
    }

    @objc private func handleTap() {
        onTap?()
    }

    override func accessibilityActivate() -> Bool {
        guard !isPlaceholder else { return false }
        onTap?()
        return true
    }

    private final class HighlightButton: UIControl {
        var onHighlight: ((Bool) -> Void)?

        override var isHighlighted: Bool {
            didSet {
                guard isHighlighted != oldValue else { return }
                onHighlight?(isHighlighted)
            }
        }
    }
}

/// The stripe of Telegram Web's pinned message panel, its `PinnedMessageNavigation`, as the web app's bar draws it: a
/// bar per digest in a 36 pt window, the shown one lit over the others, which show at a quarter, and from five digests
/// on the bars scroll to keep the lit one in the window. The lit bar and the bars move over 0.25 s, eased in and out.
@MainActor
final class AgentPinnedStripeView: UIView {
    static let width: CGFloat = 2
    static let height: CGFloat = 36

    private enum Metrics {
        static let spacing: CGFloat = 2
        static let radius: CGFloat = 1
        static let trackAlpha: CGFloat = 0.25
        static let duration: CFTimeInterval = 0.25
    }

    var color: UIColor = .tintColor {
        didSet { updateColors() }
    }

    private let trackLayer = CALayer()
    private let barsLayer = CAShapeLayer()
    private let markContainer = CALayer()
    private let markMask = CAShapeLayer()
    private let markLayer = CALayer()
    private var index = 0
    private var count = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        clipsToBounds = true
        layer.addSublayer(trackLayer)
        trackLayer.addSublayer(barsLayer)
        trackLayer.addSublayer(markContainer)
        markContainer.mask = markMask
        markContainer.addSublayer(markLayer)
        markLayer.cornerRadius = Metrics.radius
        updateColors()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// Moves the lit bar to `index`; a stripe of another count of bars takes its place at once
    func update(index: Int, count: Int, animated: Bool) {
        guard index != self.index || count != self.count else { return }
        let isAnimated = animated && count == self.count
        self.index = index
        self.count = count
        CATransaction.begin()
        CATransaction.setDisableActions(!isAnimated)
        CATransaction.setAnimationDuration(Metrics.duration)
        CATransaction.setAnimationTimingFunction(CAMediaTimingFunction(name: .easeInEaseOut))
        layoutBars()
        CATransaction.commit()
    }

    // Telegram Web's `calculateMarkup`, whose `reverseIndex` is the digest's place from the oldest
    private func layoutBars() {
        guard count > 1 else {
            let window = CGRect(x: 0, y: 0, width: Self.width, height: Self.height)
            trackLayer.frame = window
            barsLayer.path = nil
            markContainer.frame = window
            markMask.path = UIBezierPath(roundedRect: window, cornerRadius: Metrics.radius).cgPath
            markLayer.frame = window
            return
        }
        let barHeight: CGFloat = count == 2 ? 17 : count == 3 ? 11 : 7.5
        let bars: [CGRect] = count == 3
            ? [(0, 11), (12, 12), (25, 11)].map { CGRect(x: 0, y: $0.0, width: Self.width, height: $0.1) }
            : (0..<count).map {
                CGRect(x: 0, y: CGFloat($0) * (barHeight + Metrics.spacing), width: Self.width, height: barHeight)
            }
        let trackHeight = count <= 3 ? Self.height : barHeight * CGFloat(count) + Metrics.spacing * CGFloat(count - 1)
        let trackShift: CGFloat
        if count <= 4 || index <= 1 {
            trackShift = 0
        } else if index >= count - 2 {
            trackShift = trackHeight - Self.height
        } else {
            trackShift = (barHeight + 4) / 2 + CGFloat(index - 2) * (barHeight + Metrics.spacing)
        }
        let path = UIBezierPath()
        bars.forEach { path.append(UIBezierPath(roundedRect: $0, cornerRadius: Metrics.radius)) }
        let trackBounds = CGRect(x: 0, y: 0, width: Self.width, height: trackHeight)
        trackLayer.frame = trackBounds.offsetBy(dx: 0, dy: -trackShift)
        barsLayer.frame = trackBounds
        barsLayer.path = path.cgPath
        markContainer.frame = trackBounds
        markMask.frame = trackBounds
        markMask.path = path.cgPath
        markLayer.frame = bars[min(max(index, 0), count - 1)]
    }

    private func updateColors() {
        barsLayer.fillColor = color.withAlphaComponent(Metrics.trackAlpha).cgColor
        markLayer.backgroundColor = color.cgColor
    }
}

/// The skeleton of the pinned digest bar while the feed loads: rounded bars where the stripe, the title and the text
/// go, swept from the leading to the trailing end by a soft highlight
@MainActor
final class AgentPinnedDigestSkeletonView: AgentSkeletonView {
    /// The highlight: a 250 pt band that crosses the bar in 1.3 s, slowing down as it goes, as the chat list's does
    private static let shimmerDuration: CFTimeInterval = 1.3
    private static let bandWidth: CGFloat = 250
    /// As a chat's skeleton fades out
    private static let fadeDuration: TimeInterval = 0.15

    /// The bars, each with its corner radius
    var shapes: [(CGRect, CGFloat)] = [] {
        didSet { setNeedsLayout() }
    }

    private let shapesLayer = CAShapeLayer()
    private let shimmerLayer = CALayer()
    private let bandLayer = CAGradientLayer()
    private let shimmerMask = CAShapeLayer()

    init() {
        super.init(fadeDuration: Self.fadeDuration)
        for layer in [shapesLayer, shimmerMask, shimmerLayer, bandLayer] as [CALayer] {
            layer.actions = Self.noImplicitGeometry
        }
        bandLayer.startPoint = CGPoint(x: 0, y: 0.5)
        bandLayer.endPoint = CGPoint(x: 1, y: 0.5)
        bandLayer.locations = [0, 0.5, 1]
        shimmerLayer.mask = shimmerMask
        shimmerLayer.addSublayer(bandLayer)
        layer.addSublayer(shapesLayer)
        layer.addSublayer(shimmerLayer)
        updateColors()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let path = UIBezierPath()
        for (rect, radius) in shapes {
            path.append(UIBezierPath(roundedRect: rect, cornerRadius: radius))
        }
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for layer in [shapesLayer, shimmerMask, shimmerLayer] as [CALayer] {
            layer.frame = bounds
        }
        shapesLayer.path = path.cgPath
        shimmerMask.path = path.cgPath
        bandLayer.frame = CGRect(
            x: isRightToLeft ? bounds.width : -Self.bandWidth,
            y: 0,
            width: Self.bandWidth,
            height: bounds.height
        )
        CATransaction.commit()
        startShimmer(isRestarting: true)
    }

    override func updateColors() {
        let isDark = traitCollection.userInterfaceStyle == .dark
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        shapesLayer.fillColor = UIColor.air.agentBubbleFill.resolvedColor(with: traitCollection).cgColor
        let peak = UIColor.white.withAlphaComponent(isDark ? 0.14 : 0.7)
        bandLayer.colors = [peak.withAlphaComponent(0).cgColor, peak.cgColor, peak.withAlphaComponent(0).cgColor]
        CATransaction.commit()
    }

    override func startShimmer(isRestarting: Bool = false) {
        guard window != nil, !UIAccessibility.isReduceMotionEnabled, bounds.width > 0 else { return }
        let travel = bounds.width + Self.bandWidth
        startSweep(
            of: bandLayer,
            along: "position.x",
            travel: effectiveUserInterfaceLayoutDirection == .rightToLeft ? -travel : travel,
            duration: Self.shimmerDuration,
            isRestarting: isRestarting
        )
    }

    override func stopShimmer() {
        bandLayer.removeAnimation(forKey: Self.shimmerKey)
    }
}
