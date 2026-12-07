import UIKit
import UIComponents
import WalletContext

/// The glass "scroll to latest" button, built like Telegram's chat navigation button: the button as a whole fades and
/// scales between 0.2 and 1 on Telegram's spring as it appears and disappears, while its interactive glass inside
/// stretches under the finger on its own. Glass ignores alpha, so it materializes and dematerializes with the fade.
public final class AgentScrollToBottomButton: UIControl {
    /// As large as the composer's microphone circle, with the design's 40 pt button scaled up to it
    nonisolated static let size: CGFloat = AgentComposerMetrics.actionCircleSize
    /// The chevron is drawn at 80% of the design's chevron scaled with the button
    private static let scale: CGFloat = size / 40 * 0.8
    /// The design's 18 × 9 pt chevron with its 2 pt stroke, scaled
    static let chevronImageSize = CGSize(width: 20 * scale, height: 11 * scale)
    /// The chevron sits 2 pt below the button's center in the design, scaled with it
    static let chevronOffset: CGFloat = 2 * scale

    private static let chevronColor = UIColor { traits in
        traits.userInterfaceStyle == .dark ? .white : UIColor(hex: "#1A1A1A")
    }
    static let hiddenScale: CGFloat = 0.2
    /// Telegram's `.animated(duration: 0.3, curve: .spring)`: a critically damped spring
    static let animationDuration: TimeInterval = 0.3
    /// The glass is gone by the time the shrinking button gets small
    private static let dematerializeDuration: TimeInterval = 0.15

    /// Scaled as the button appears and disappears, so the glass's own stretch under the finger keeps its transform
    private let containerView = UIView()
    private let glassView: WGlassView?
    private let plainBackgroundView: UIView?
    /// Holds the chevron as it comes in at a place it shares with a host's glyph, apart from the button's own fade
    private let chevronRevealView = UIView()
    let chevronView = UIImageView(image: AgentScrollToBottomButton.chevronImage)
    /// The content view of a glass container the button's glass lives in, such as a toolbar's, whose glass it merges
    /// with
    private weak var glassHost: UIView?
    private var hostedGlassConstraints: [NSLayoutConstraint] = []
    private var visibilityGeneration = 0
    private(set) var isButtonVisible = false
    /// The list shows the button or hides it, with or without animation, as `setButtonVisible` was told
    var onVisibilityChange: ((_ isVisible: Bool, _ animated: Bool) -> Void)?
    /// Another button stands in for this one, as a host's outside the list's screen, which `onVisibilityChange` shows
    /// and hides: this one stays hidden
    var isShownElsewhere = false {
        didSet {
            guard isShownElsewhere, !isHidden else { return }
            isHidden = true
            isUserInteractionEnabled = false
            accessibilityElementsHidden = true
        }
    }
    /// How far the chevron has come in at a place it shares with a host's glyph, as that glyph shrinks away there: 0
    /// keeps it out of sight, 1 shows it as the button does
    public var contentReveal: CGFloat = 1 {
        didSet {
            if contentReveal != oldValue { applyContentReveal() }
        }
    }
    /// The host hides the row the button stands in, and with it the glass the button placed in the host's container
    public var isHostHidden = false {
        didSet {
            if isHostHidden != oldValue { updateHostedGlassVisibility() }
        }
    }
    /// The host's own glass stands at the button's place, as the Agent's bar's trailing circle does while the bar
    /// shows: the button's glass in the host's container hides under it, rather than flowing into it while their
    /// shapes differ, and comes back as the host's glass goes, in the same frame, the two alike there
    public var isCoveredByHostGlass = false {
        didSet {
            if isCoveredByHostGlass != oldValue { updateHostedGlassVisibility() }
        }
    }
    /// The glass the button placed in a host's container, which the host routes its touches to, once the chevron has
    /// mostly come in
    public var hostedGlassViews: [UIView] {
        guard let glassView, glassHost != nil, !glassView.isHidden, isButtonVisible, contentReveal > 0.5 else {
            return []
        }
        return [glassView]
    }
    public override var isHidden: Bool {
        didSet { updateHostedGlassVisibility() }
    }
    /// The chevron points up, to the latest row of a list that starts with it, and is read so
    var isPointingUp = false {
        didSet {
            guard isPointingUp != oldValue else { return }
            chevronView.transform = isPointingUp ? CGAffineTransform(scaleX: 1, y: -1) : .identity
            accessibilityLabel = Self.getAccessibilityLabel(isPointingUp: isPointingUp)
            setNeedsLayout()
        }
    }

    override init(frame: CGRect) {
        glassView = Self.makeGlassView()
        plainBackgroundView = glassView == nil ? UIView() : nil
        super.init(frame: frame)
        setupViews()
        applyTheme()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public override var intrinsicContentSize: CGSize {
        CGSize(width: Self.size, height: Self.size)
    }

    public override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        // Glass in a host's container takes the touches there, and stretches under the finger
        glassHost == nil && super.point(inside: point, with: event)
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        let transform = containerView.transform
        containerView.transform = .identity
        containerView.frame = bounds
        containerView.transform = transform
        if glassHost == nil {
            glassView?.frame = containerView.bounds
        }
        plainBackgroundView?.frame = containerView.bounds
        plainBackgroundView?.layer.cornerRadius = containerView.bounds.height / 2
        let chevronSize = Self.chevronImageSize
        let chevronOffset = isPointingUp ? -Self.chevronOffset : Self.chevronOffset
        chevronRevealView.bounds = CGRect(origin: .zero, size: chevronSize)
        chevronRevealView.center = CGPoint(x: containerView.bounds.midX, y: containerView.bounds.midY + chevronOffset)
        chevronView.bounds = chevronRevealView.bounds
        chevronView.center = CGPoint(x: chevronSize.width / 2, y: chevronSize.height / 2)
    }

    /// Places the glass in `host`, the content view of a glass container whose glass stands where the button does, so
    /// the two are one piece of glass and look alike; the chevron stays on the button, above them both. The host routes
    /// touches to `hostedGlassViews`. Nil brings the glass back to the button. Without Liquid Glass the button keeps
    /// its plain circle.
    public func setGlassHost(_ host: UIView?) {
        guard let glassView, host !== glassHost else { return }
        glassHost = host
        NSLayoutConstraint.deactivate(hostedGlassConstraints)
        hostedGlassConstraints = []
        if let host {
            glassView.translatesAutoresizingMaskIntoConstraints = false
            // Under the host's glass, whose content stays in sight while the two overlap
            host.insertSubview(glassView, at: 0)
            containerView.addSubview(chevronRevealView)
            // Constraints keep the glass on the button through the layout passes that move either of them. The glass
            // keeps its size as it materializes and dematerializes: glass in a host's container takes its shape from
            // its bounds, whose animation its rounding wouldn't follow.
            hostedGlassConstraints = [
                glassView.centerXAnchor.constraint(equalTo: centerXAnchor),
                glassView.centerYAnchor.constraint(equalTo: centerYAnchor),
                glassView.widthAnchor.constraint(equalTo: widthAnchor),
                glassView.heightAnchor.constraint(equalTo: heightAnchor),
            ]
            NSLayoutConstraint.activate(hostedGlassConstraints)
        } else {
            glassView.translatesAutoresizingMaskIntoConstraints = true
            containerView.insertSubview(glassView, at: 0)
            glassView.contentView.addSubview(chevronRevealView)
        }
        updateHostedGlassVisibility()
        setNeedsLayout()
    }

    /// Glass in a host's container hides with the button and with the host's row
    private func updateHostedGlassVisibility() {
        guard let glassView, glassHost != nil else { return }
        glassView.isHidden = isHidden || isHostHidden || isCoveredByHostGlass
    }

    private func applyContentReveal() {
        let reveal = min(1, max(0, contentReveal))
        let hidden = GlassMotion.matchScale
        let scale = hidden + (1 - hidden) * reveal
        chevronRevealView.alpha = reveal
        chevronRevealView.transform = reveal == 1 ? .identity : CGAffineTransform(scaleX: scale, y: scale)
        // Without glass to share, the plain circle comes in with the chevron
        plainBackgroundView?.alpha = reveal
    }

    func applyTheme() {
        chevronView.tintColor = Self.chevronColor
        if let plainBackgroundView {
            Self.stylePlainBackground(plainBackgroundView)
        }
    }

    /// The button's glass: Liquid Glass, or nil before it, where the button is a plain circle
    private static func makeGlassView() -> WGlassView? {
        if #available(iOS 26, iOSApplicationExtension 26, *), IOS_26_MODE_ENABLED {
            return WGlassView(cornerRadius: nil)
        }
        return nil
    }

    /// The plain circle of the chat's floating buttons without Liquid Glass, with a soft shadow
    static func stylePlainBackground(_ view: UIView) {
        view.backgroundColor = .air.groupedItem
        view.layer.shadowColor = UIColor.black.cgColor
        view.layer.shadowOpacity = 0.08
        view.layer.shadowRadius = 8
        view.layer.shadowOffset = CGSize(width: 0, height: 4)
    }

    func setButtonVisible(_ isVisible: Bool, animated: Bool) {
        guard isVisible != isButtonVisible else { return }
        isButtonVisible = isVisible
        onVisibilityChange?(isVisible, animated)
        guard !isShownElsewhere else { return }
        isUserInteractionEnabled = isVisible
        accessibilityElementsHidden = !isVisible
        visibilityGeneration += 1
        let generation = visibilityGeneration

        let targetScale = isVisible ? 1 : Self.hiddenScale
        let applyGlass = {
            if let glassView = self.glassView {
                glassView.setMaterialized(isVisible)
            } else {
                self.containerView.alpha = isVisible ? 1 : 0
            }
        }
        let apply = {
            self.containerView.transform = CGAffineTransform(scaleX: targetScale, y: targetScale)
            self.chevronView.alpha = isVisible ? 1 : 0
            if isVisible { applyGlass() }
        }
        guard animated, !UIAccessibility.isReduceMotionEnabled, window != nil else {
            UIView.performWithoutAnimation {
                apply()
                applyGlass()
            }
            isHidden = !isVisible
            return
        }
        isHidden = false
        if !isVisible {
            // Glass doesn't fade with an alpha: it dematerializes, which takes longer than the shrink. Left to the
            // shrink's spring, a small dark drop of it would stay behind until the button hides.
            UIView.animate(
                withDuration: Self.dematerializeDuration,
                delay: 0,
                options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseOut],
                animations: applyGlass
            )
        }
        let completion: (Bool) -> Void = { [weak self] _ in
            guard let self, generation == self.visibilityGeneration, !self.isButtonVisible else { return }
            self.isHidden = true
        }
        if #available(iOS 17.0, *) {
            UIView.animate(
                springDuration: Self.animationDuration,
                bounce: 0,
                initialSpringVelocity: 0,
                delay: 0,
                options: [.beginFromCurrentState, .allowUserInteraction],
                animations: apply,
                completion: completion
            )
        } else {
            UIView.animate(
                withDuration: Self.animationDuration,
                delay: 0,
                usingSpringWithDamping: 1,
                initialSpringVelocity: 0,
                options: [.beginFromCurrentState, .allowUserInteraction],
                animations: apply,
                completion: completion
            )
        }
    }

    private func setupViews() {
        isHidden = true
        isUserInteractionEnabled = false
        isAccessibilityElement = true
        accessibilityTraits = .button
        accessibilityLabel = Self.getAccessibilityLabel(isPointingUp: isPointingUp)

        containerView.isUserInteractionEnabled = true
        addSubview(containerView)
        let contentHost: UIView
        if let glassView {
            containerView.addSubview(glassView)
            contentHost = glassView.contentView
        } else if let plainBackgroundView {
            containerView.addSubview(plainBackgroundView)
            contentHost = containerView
        } else {
            contentHost = containerView
        }
        chevronView.contentMode = .center
        chevronView.isUserInteractionEnabled = false
        chevronRevealView.isUserInteractionEnabled = false
        chevronRevealView.addSubview(chevronView)
        contentHost.addSubview(chevronRevealView)

        // The tap goes to the glass itself, which stretches under the finger as Telegram's does
        let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap))
        let tapTarget: UIView = glassView ?? containerView
        tapTarget.addGestureRecognizer(tap)

        UIView.performWithoutAnimation {
            containerView.transform = CGAffineTransform(scaleX: Self.hiddenScale, y: Self.hiddenScale)
            chevronView.alpha = 0
            glassView?.setMaterialized(false)
            if glassView == nil { containerView.alpha = 0 }
        }
    }

    private static func getAccessibilityLabel(isPointingUp: Bool) -> String {
        lang(isPointingUp ? "Scroll To Top" : "Scroll To Bottom")
    }

    @objc private func handleTap() {
        guard isButtonVisible else { return }
        sendActions(for: .touchUpInside)
    }

    private static let chevronImage = AgentGlyph.makeImage(size: chevronImageSize, lineWidth: 2 * scale, strokes: [
        [CGPoint(x: 1 * scale, y: 1 * scale), CGPoint(x: 10 * scale, y: 10 * scale), CGPoint(x: 19 * scale, y: 1 * scale)],
    ])
}
