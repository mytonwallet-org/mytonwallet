import UIKit
import UIComponents
import WalletContext

/// Shows a lock on a button that the user's region disables, and explains the limit in a tip over the button when tapped
@MainActor final class PerpsRegionLock {
    /// Between the lock and the title, as between the icon and the title of a compact capsule
    private static let lockPadding: CGFloat = 6

    private weak var button: WButton?
    private weak var owner: UIViewController?
    private let image: UIImage?
    private let imagePadding: CGFloat
    private let tapView = UIView()
    private var message: String?
    private weak var tip: PerpsRegionTipView?

    init(button: WButton, owner: UIViewController) {
        self.button = button
        self.owner = owner
        image = button.image(for: .normal)
        imagePadding = button.configuration?.imagePadding ?? 0
        tapView.isHidden = true
        tapView.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(showTip)))
    }

    /// A disabled button takes no touches, so the tap view covers it from the button's superview
    func update(message: String?) {
        guard let button else { return }
        installIfNeeded(over: button)
        guard message != self.message else { return }
        self.message = message
        tapView.isHidden = message == nil
        if message == nil { tip?.dismiss() }
        // VoiceOver reads the limit with the disabled button
        button.accessibilityHint = message
        button.setImage(message == nil ? image : Self.makeLockImage(for: button), for: .normal)
        if var configuration = button.configuration {
            configuration.imagePadding = message == nil ? imagePadding : Self.lockPadding
            button.configuration = configuration
        }
    }

    /// The lock at the size of the title's capitals and in its color, so it reads as part of the label rather than an
    /// icon beside it. A button whose style sets its title white, as one in a color of its own, gets a white lock, as
    /// a disabled button grays its image; the others' lock takes the color the button gives its title.
    private static func makeLockImage(for button: WButton) -> UIImage? {
        let image = UIImage(systemName: "lock.fill", withConfiguration: UIImage.SymbolConfiguration(font: WButton.capsuleFont, scale: .small))
        let isTitleWhite = button.style == .destructive || (button.style == .primary && button.customTintColor != nil)
        return isTitleWhite ? image?.withTintColor(.white, renderingMode: .alwaysOriginal) : image
    }

    private func installIfNeeded(over button: WButton) {
        guard tapView.superview == nil, let superview = button.superview else { return }
        tapView.translatesAutoresizingMaskIntoConstraints = false
        superview.addSubview(tapView)
        NSLayoutConstraint.activate([
            tapView.leadingAnchor.constraint(equalTo: button.leadingAnchor),
            tapView.trailingAnchor.constraint(equalTo: button.trailingAnchor),
            tapView.topAnchor.constraint(equalTo: button.topAnchor),
            tapView.bottomAnchor.constraint(equalTo: button.bottomAnchor),
        ])
    }

    @objc private func showTip() {
        guard let button, let message, tip == nil, owner?.presentedViewController == nil,
              let window = button.window else { return }
        tip = PerpsRegionTipView.show(message: message, over: button, in: window)
    }
}

/// The text of a region limit in a dark bubble that points at the locked button, as Telegram shows its tips.
/// Any tap closes it, and it closes by itself after a while.
private final class PerpsRegionTipView: UIView {
    private static let maxWidth: CGFloat = 280
    private static let insets = UIEdgeInsets(top: 9, left: 12, bottom: 9, right: 12)
    private static let cornerRadius: CGFloat = 12
    private static let arrowSize = CGSize(width: 16, height: 7)
    /// How far from the point its rounding starts along each side
    private static let arrowTipRounding: CGFloat = 2.5
    /// From the button, and from the edges of the window
    private static let gap: CGFloat = 6
    private static let margin: CGFloat = 12
    private static let lifetime: Duration = .seconds(5)

    private let bubble = UIView()
    private let shape = CAShapeLayer()
    private let label = UILabel()
    private weak var source: UIView?
    private var isDismissing = false
    private var shownBounds: CGRect = .zero

    @discardableResult
    static func show(message: String, over source: UIView, in window: UIWindow) -> PerpsRegionTipView {
        let view = PerpsRegionTipView(message: message, source: source)
        view.frame = window.bounds
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        window.addSubview(view)
        view.placeBubble()
        view.appear()
        return view
    }

    private init(message: String, source: UIView) {
        self.source = source
        super.init(frame: .zero)
        backgroundColor = .clear
        // A dark bubble in both themes, lighter in the dark one so it stays apart from a black screen
        shape.fillColor = UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.24, alpha: 0.94) : UIColor(white: 0, alpha: 0.82) }
            .resolvedColor(with: source.traitCollection).cgColor
        bubble.layer.addSublayer(shape)
        label.text = message
        label.numberOfLines = 0
        label.applyTextStyle(.subheadline, scaling: .dynamic)
        label.textColor = .white
        bubble.addSubview(label)
        addSubview(bubble)
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(dismiss)))
        isAccessibilityElement = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    override func layoutSubviews() {
        super.layoutSubviews()
        // A turn or a resize of the window moves the button, so the tip goes rather than point at the wrong place
        if shownBounds != .zero, shownBounds != bounds { dismiss() }
    }

    /// Once, before the bubble appears: a layout pass during its spring would fight the transform
    private func placeBubble() {
        guard let source, source.window != nil else { return }
        let insets = Self.insets
        let arrow = Self.arrowSize
        let maxWidth = min(Self.maxWidth, bounds.width - Self.margin * 2) - insets.left - insets.right
        let text = label.sizeThatFits(CGSize(width: maxWidth, height: .greatestFiniteMagnitude))
        let size = CGSize(width: ceil(min(text.width, maxWidth)) + insets.left + insets.right,
                          height: ceil(text.height) + insets.top + insets.bottom)
        let target = source.convert(source.bounds, to: self)
        let safe = bounds.inset(by: safeAreaInsets)
        // Above the button, as on Telegram, unless there is no room for it there
        let isAbove = target.minY - Self.gap - arrow.height - size.height >= safe.minY
        let x = min(max(target.midX - size.width / 2, Self.margin), bounds.width - Self.margin - size.width)
        let y = isAbove ? target.minY - Self.gap - arrow.height - size.height : target.maxY + Self.gap + arrow.height
        bubble.frame = CGRect(x: x, y: y, width: size.width, height: size.height + arrow.height)
        let body = CGRect(x: 0, y: isAbove ? 0 : arrow.height, width: size.width, height: size.height)
        label.frame = body.inset(by: insets)
        let tipX = min(max(target.midX - x, Self.cornerRadius + arrow.width / 2), size.width - Self.cornerRadius - arrow.width / 2)
        shape.path = Self.path(body: body, tipX: tipX, isAbove: isAbove, arrow: arrow).cgPath
        // Grows from the point of the arrow
        let anchorY = isAbove ? bubble.bounds.height : 0
        bubble.layer.anchorPoint = CGPoint(x: tipX / bubble.bounds.width, y: anchorY / bubble.bounds.height)
        bubble.layer.position = CGPoint(x: x + tipX, y: y + anchorY)
    }

    private static func path(body: CGRect, tipX: CGFloat, isAbove: Bool, arrow: CGSize) -> UIBezierPath {
        let path = UIBezierPath(roundedRect: body, cornerRadius: cornerRadius)
        let baseY = isAbove ? body.maxY : body.minY
        let pointY = isAbove ? body.maxY + arrow.height : body.minY - arrow.height
        let triangle = UIBezierPath()
        // Straight sides to a point rounded only slightly, as Telegram's tips point
        let left = CGPoint(x: tipX - arrow.width / 2, y: baseY)
        let right = CGPoint(x: tipX + arrow.width / 2, y: baseY)
        let point = CGPoint(x: tipX, y: pointY)
        let side = hypot(arrow.width / 2, arrow.height)
        let rounding = min(Self.arrowTipRounding / side, 1)
        func toward(_ end: CGPoint) -> CGPoint {
            CGPoint(x: point.x + (end.x - point.x) * rounding, y: point.y + (end.y - point.y) * rounding)
        }
        triangle.move(to: left)
        triangle.addLine(to: toward(left))
        triangle.addQuadCurve(to: toward(right), controlPoint: point)
        triangle.addLine(to: right)
        triangle.close()
        path.append(triangle)
        return path
    }

    private func appear() {
        shownBounds = bounds
        bubble.alpha = 0
        bubble.transform = CGAffineTransform(scaleX: 0.6, y: 0.6)
        UIView.animate(withDuration: 0.35, delay: 0, usingSpringWithDamping: 0.72, initialSpringVelocity: 0, options: [.allowUserInteraction]) {
            self.bubble.alpha = 1
            self.bubble.transform = .identity
        }
        UIAccessibility.post(notification: .announcement, argument: label.text)
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: Self.lifetime)
            self?.dismiss()
        }
    }

    @objc func dismiss() {
        guard !isDismissing else { return }
        isDismissing = true
        UIView.animate(withDuration: 0.18, delay: 0, options: [.beginFromCurrentState]) {
            self.bubble.alpha = 0
            self.bubble.transform = CGAffineTransform(scaleX: 0.85, y: 0.85)
        } completion: { _ in
            self.removeFromSuperview()
        }
    }
}
