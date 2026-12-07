import Kingfisher
import UIKit
import WalletCore

@MainActor
public final class ToastController {

    private weak var containerView: UIView?

    private var toastView: ToastView?
    private var toastHider: DispatchWorkItem?
    private var currentToastIdentity: ToastIdentity?
    /// What the toasts keep above besides the keyboard and the safe area
    private var bottomBoundary: BottomBoundary?

    private struct BottomBoundary {
        weak var guide: UILayoutGuide?
        let spacing: CGFloat
    }

    /// Note this does not include action handler, because it is not equatable.
    /// In practice this should be fine - things like this are not going to be updated.
    private struct ToastIdentity: Equatable {
        let id: String?
        let icon: ToastIcon?
        let message: String
        let actionTitle: String?
    }

    public init(containerView: UIView) {
        self.containerView = containerView
    }

    /// Rests the toasts `spacing` above `guide`, such as the top of a screen's input field or of the toolbar over it, as
    /// Telegram's chat keeps its overlays above its input panel, in place of the safe area, and never lower than the
    /// keyboard allows. The guide may belong to a view outside the container, such as a field a parent screen hosts over
    /// it; while that view is away from the container's hierarchy, the toasts rest as they would without the guide.
    public func keepAbove(_ guide: UILayoutGuide, spacing: CGFloat) {
        bottomBoundary = BottomBoundary(guide: guide, spacing: spacing)
    }

    /// How far toasts rest above a field or a toolbar at the bottom of a screen, the Agent's field and the toolbar of the
    /// main screens alike
    public static let spacingAboveBar: CGFloat = 15
    /// How far toasts rest above the safe area of a screen without a bar at the bottom
    public static let spacingAboveSafeArea: CGFloat = 8

    /// The top of the toolbar of the main screens, when it stands over `container`'s bottom, which the toasts of a
    /// screen that sets no boundary of its own rest above
    public static var findBarGuide: (@MainActor (_ container: UIView) -> UILayoutGuide?)?

    /// The boundary `keepAbove` set, or else the toolbar over the container
    private func findBoundary(in containerView: UIView) -> BottomBoundary? {
        if let bottomBoundary, bottomBoundary.guide != nil { return bottomBoundary }
        return Self.findBarGuide?(containerView).map { BottomBoundary(guide: $0, spacing: Self.spacingAboveBar) }
    }

    /// Where the bottom of a toast rests in window coordinates, as `showToast` places it: above the boundary `keepAbove`
    /// set, or `spacingAboveSafeArea` above the container's safe area, which holds its panel; nil while the container
    /// is off screen
    func restingBottom() -> CGFloat? {
        guard let containerView, containerView.window != nil else { return nil }
        if let bottomBoundary = findBoundary(in: containerView), let guide = bottomBoundary.guide, let owner = guide.owningView,
           owner.window != nil {
            return owner.convert(guide.layoutFrame, to: nil).minY - bottomBoundary.spacing
        }
        return containerView.convert(containerView.safeAreaLayoutGuide.layoutFrame, to: nil).maxY - Self.spacingAboveSafeArea
    }

    /// Shows the toast, resting it `spacing` above `guide` when one is given, as above a field that floats over the
    /// screen, in place of the boundary `keepAbove` set
    public func showToast(_ config: ToastConfig, keepingAbove guide: UILayoutGuide? = nil, spacing: CGFloat = 12) {
        guard let containerView else { return }
        let bottomBoundary = guide.map { BottomBoundary(guide: $0, spacing: spacing) } ?? findBoundary(in: containerView)

        let identity = ToastIdentity(id: config.id, icon: config.icon, message: config.message, actionTitle: config.actionTitle)

        if let toastView {
            if currentToastIdentity != identity {
                currentToastIdentity = identity
                toastView.update(config: config)
            } else {
                toastView.replayIcon()
            }
            rescheduleToastHider(duration: config.duration)
            return
        }

        currentToastIdentity = identity

        let toastView = ToastView(config: config) { [weak self] in
            self?.toastHider?.perform()
        }
        self.toastView = toastView

        toastView.translatesAutoresizingMaskIntoConstraints = false
        containerView.addSubview(toastView)
        // Above the keyboard. Without it, a screen's own guide stands at the screen's safe area, which the toolbar of the
        // main screens deepens past its top, and would lift the toast off the toolbar; the window's stands at the window's.
        let keyboardGuide = containerView.window?.keyboardLayoutGuide ?? containerView.keyboardLayoutGuide
        var constraints = [
            toastView.bottomAnchor.constraint(lessThanOrEqualTo: keyboardGuide.topAnchor, constant: -12),
            toastView.leftAnchor.constraint(equalTo: containerView.safeAreaLayoutGuide.leftAnchor, constant: 12),
            toastView.rightAnchor.constraint(equalTo: containerView.safeAreaLayoutGuide.rightAnchor, constant: -12),
        ]
        // A guide outside the container's hierarchy, such as a field its host has taken away, shares no ancestor with
        // the toast to constrain them in
        var containerRoot: UIView = containerView
        while let superview = containerRoot.superview {
            containerRoot = superview
        }
        if let bottomBoundary,
           let guide = bottomBoundary.guide,
           guide.owningView?.isDescendant(of: containerRoot) == true {
            // The toast rests on the boundary itself. A pull toward the screen's bottom would weigh as much as the
            // boundary view's own height, so the layout could as well squeeze that view under the toast.
            constraints += [
                toastView.bottomAnchor.constraint(lessThanOrEqualTo: guide.topAnchor, constant: -bottomBoundary.spacing),
                toastView.bottomAnchor.constraint(equalTo: guide.topAnchor, constant: -bottomBoundary.spacing).withPriority(.defaultHigh),
            ]
        } else {
            // Above the safe area without the keyboard, also where the keyboard guide leaves the safe area out
            constraints += [
                toastView.bottomAnchor.constraint(lessThanOrEqualTo: containerView.safeAreaLayoutGuide.bottomAnchor, constant: -Self.spacingAboveSafeArea),
                toastView.bottomAnchor.constraint(equalTo: containerView.safeAreaLayoutGuide.bottomAnchor, constant: -Self.spacingAboveSafeArea)
                    .withPriority(.defaultHigh),
            ]
        }
        NSLayoutConstraint.activate(constraints)

        containerView.layoutIfNeeded()

        UIView.animate(withDuration: 0.3) {
            toastView.setShown(true)
        }
        toastView.layer.add(Self.makeScaleAnimation(from: Self.overlayHiddenScale, to: 1), forKey: "scale")
        if config.opensDetails {
            ToastShine.play(over: toastView, cornerRadius: ToastView.cornerRadius, delay: 0.3)
        }

        rescheduleToastHider(duration: config.duration)
    }

    private func rescheduleToastHider(duration: Double) {
        toastHider?.cancel()
        let toastHider = DispatchWorkItem { [weak self] in
            guard let self else { return }
            hideToastView()
        }
        self.toastHider = toastHider
        DispatchQueue.main.asyncAfter(deadline: .now() + duration, execute: toastHider)
    }

    private func hideToastView() {
        currentToastIdentity = nil
        guard let toastView else {
            return
        }
        UIView.animate(withDuration: 0.25, delay: 0, options: [.curveEaseOut]) {
            toastView.setShown(false)
        } completion: { _ in
            toastView.removeFromSuperview()
        }
        let animation = Self.makeScaleAnimation(from: 1, to: Self.overlayHiddenScale)
        animation.fillMode = .forwards
        animation.isRemovedOnCompletion = false
        toastView.layer.add(animation, forKey: "scale")
        self.toastView = nil
    }

    static let overlayHiddenScale: CGFloat = 0.96

    /// The spring Telegram's undo overlay scales on over 0.5 s
    static func makeScaleAnimation(from: CGFloat, to: CGFloat) -> CASpringAnimation {
        let animation = makeSpringAnimation("transform.scale")
        if #available(iOS 26.0, *) {
            // Telegram's iOS 26 spring from UIKitRuntimeUtils/make26SpringAnimationImpl
            animation.mass = 1
            animation.stiffness = 555.027
            animation.damping = 47.118
            animation.allowsOverdamping = false
        }
        animation.fromValue = from
        animation.toValue = to
        return animation
    }
}

public class ToastView: UIView {
    private let surface = ToastSurface()
    private var dismiss: (() -> ())?
    private var contentView: ToastContentView?
    private var heightConstraint: NSLayoutConstraint!

    init(config: ToastConfig, dismiss: (() -> ())? = nil) {
        self.dismiss = dismiss
        super.init(frame: .zero)
        backgroundColor = .clear

        layer.cornerRadius = Self.cornerRadius
        if !ToastSurface.isGlass {
            layer.shadowColor = UIColor.black.cgColor
            layer.shadowOpacity = 0.2
            layer.shadowOffset = CGSize(width: 0, height: 1)
            layer.shadowRadius = Self.cornerRadius
        }

        surface.cornerRadius = Self.cornerRadius
        surface.translatesAutoresizingMaskIntoConstraints = false
        insertSubview(surface, at: 0)
        NSLayoutConstraint.activate([
            surface.leadingAnchor.constraint(equalTo: leadingAnchor),
            surface.trailingAnchor.constraint(equalTo: trailingAnchor),
            surface.topAnchor.constraint(equalTo: topAnchor),
            surface.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])

        heightAnchor.constraint(greaterThanOrEqualToConstant: 50).isActive = true
        heightConstraint = heightAnchor.constraint(equalToConstant: 50)

        setContent(config: config, animated: false)
        setShown(false)
    }
    
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: layer.cornerRadius).cgPath
    }

    func update(config: ToastConfig) {
        setContent(config: config, animated: true)
    }

    /// Shows or hides the toast, in an animation block to fade it: the glass comes and goes as the system's glass does,
    /// as it shows nothing under a fading view, and the blur fades with the toast
    func setShown(_ isShown: Bool) {
        if ToastSurface.isGlass {
            surface.setMaterialized(isShown)
            contentView?.alpha = isShown ? 1 : 0
        } else {
            alpha = isShown ? 1 : 0
        }
    }

    /// Telegram's undo overlay: the toasts' dark glass in the light theme, and in the dark one Telegram's #1D1D1D at
    /// 90%, its tab bar's colour, which shows against a black screen
    static let overlayBackgroundColor = UIColor { traits in
        traits.userInterfaceStyle == .dark ? UIColor(rgb: 0x1D1D1D).withAlphaComponent(0.9) : UIColor.air.toastBackground
    }

    static let cornerRadius: CGFloat = 25

    func replayIcon() {
        contentView?.replayIcon()
    }

    private func setContent(config: ToastConfig, animated: Bool) {
        let oldContent = contentView
        let newContent = ToastContentView(config: config, dismiss: dismiss)
        newContent.translatesAutoresizingMaskIntoConstraints = false
        if let oldContent {
            insertSubview(newContent, belowSubview: oldContent)
        } else {
            addSubview(newContent)
        }
        NSLayoutConstraint.activate([
            newContent.topAnchor.constraint(equalTo: topAnchor),
            newContent.bottomAnchor.constraint(equalTo: bottomAnchor),
            newContent.leadingAnchor.constraint(equalTo: leadingAnchor),
            newContent.trailingAnchor.constraint(equalTo: trailingAnchor),
        ])

        contentView = newContent

        guard animated, let oldContent, let superview else {
            oldContent?.removeFromSuperview()
            return
        }

        let oldHeight = bounds.height
        let fitting = newContent.systemLayoutSizeFitting(
            CGSize(width: bounds.width, height: UIView.layoutFittingCompressedSize.height),
            withHorizontalFittingPriority: .required,
            verticalFittingPriority: .fittingSizeLevel)
        let targetHeight = max(50, fitting.height)

        heightConstraint.constant = oldHeight
        heightConstraint.isActive = true
        UIView.performWithoutAnimation {
            superview.layoutIfNeeded()
        }

        UIView.animate(withDuration: 0.4, delay: 0, usingSpringWithDamping: 1, initialSpringVelocity: 0,
                       options: [.allowUserInteraction, .beginFromCurrentState]) {
            self.heightConstraint.constant = targetHeight
            oldContent.alpha = 0
            superview.layoutIfNeeded()
        } completion: { _ in
            oldContent.removeFromSuperview()
        }
    }
}

private final class ToastContentView: UIView {
    private let action: (() -> ())?
    private let dismiss: (() -> ())?
    private weak var iconSticker: WAnimatedSticker?

    init(config: ToastConfig, dismiss: (() -> ())?) {
        self.action = config.action
        self.dismiss = dismiss
        super.init(frame: .zero)
        backgroundColor = .clear
        build(icon: config.icon, message: config.message, actionTitle: config.actionTitle, opensDetails: config.opensDetails)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func build(icon: ToastIcon?, message: String, actionTitle: String?, opensDetails: Bool) {
        // The text starts 50 pt in after the icon, 16 pt in without one, and is centred in the toast's 50 pt or more
        let iconSize = Self.iconSize
        var leftContentInsets: CGFloat = icon == nil ? 16 : 50

        var constraints: [NSLayoutConstraint] = []

        let contentLayoutGuide = UILayoutGuide()
        addLayoutGuide(contentLayoutGuide)
        constraints += [
            contentLayoutGuide.topAnchor.constraint(equalTo: topAnchor),
            contentLayoutGuide.bottomAnchor.constraint(equalTo: bottomAnchor),
        ]

        if let icon {
            let iconView = UIView()
            iconView.translatesAutoresizingMaskIntoConstraints = false
            addSubview(iconView)

            constraints += [
                iconView.widthAnchor.constraint(equalToConstant: iconSize),
                iconView.heightAnchor.constraint(equalToConstant: iconSize),
                iconView.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 8),
                iconView.centerYAnchor.constraint(equalTo: centerYAnchor),
            ]

            switch icon {
            case .animatedCopy:
                constraints += addAnimation(named: "Copy", size: iconSize, to: iconView)

            case .animation(let name, let size):
                constraints += addAnimation(named: name, size: size, to: iconView)

            case .symbolImage, .outcome:
                let imageView = UIImageView()
                if case .outcome(let isSuccess) = icon {
                    imageView.image = UIImage(systemName: isSuccess ? "checkmark.circle.fill" : "xmark.circle.fill")
                    imageView.preferredSymbolConfiguration = UIImage.SymbolConfiguration(pointSize: 20)
                        .applying(UIImage.SymbolConfiguration(paletteColors: [.white, isSuccess ? .air.positiveAmount : .air.error]))
                } else if case .symbolImage(let name) = icon {
                    imageView.image = UIImage(systemName: name)
                    imageView.tintColor = .white
                    imageView.preferredSymbolConfiguration = .init(pointSize: 15)
                }
                imageView.contentMode = .center
                imageView.translatesAutoresizingMaskIntoConstraints = false
                iconView.addSubview(imageView)
                constraints += [
                    imageView.centerXAnchor.constraint(equalTo: iconView.centerXAnchor),
                    imageView.centerYAnchor.constraint(equalTo: iconView.centerYAnchor),
                    imageView.widthAnchor.constraint(equalToConstant: iconSize),
                    imageView.heightAnchor.constraint(equalToConstant: iconSize),
                ]

            case .networkImage(let url):
                let imageImageSize = iconSize - 8
                let imageView = UIImageView()
                imageView.contentMode = .scaleAspectFill
                imageView.clipsToBounds = true
                imageView.layer.cornerRadius = 8
                imageView.layer.cornerCurve = .continuous
                imageView.translatesAutoresizingMaskIntoConstraints = false
                iconView.addSubview(imageView)
                constraints += [
                    imageView.centerXAnchor.constraint(equalTo: iconView.centerXAnchor, constant: 4),
                    imageView.centerYAnchor.constraint(equalTo: iconView.centerYAnchor),
                    imageView.widthAnchor.constraint(equalToConstant: imageImageSize),
                    imageView.heightAnchor.constraint(equalToConstant: imageImageSize),
                ]
                imageView.kf.setImage(with: url, options: [
                    .transition(.fade(0.15)),
                    .alsoPrefetchToMemory,
                    .cacheOriginalImage,
                ])
                leftContentInsets += 8
            }
        }

        constraints += [
            contentLayoutGuide.leadingAnchor.constraint(equalTo: leadingAnchor, constant: leftContentInsets),
        ]

        if let actionTitle {
            var config = UIButton.Configuration.plain()
            config.baseForegroundColor = .air.toastAction
            config.contentInsets = NSDirectionalEdgeInsets(top: 16, leading: 18, bottom: 16, trailing: 18)
            var titleAttr = AttributedString(actionTitle)
            titleAttr.font = .systemFont(ofSize: 17)
            config.attributedTitle = titleAttr
            config.titleLineBreakMode = .byTruncatingTail

            let actionButton = UIButton(configuration: config)
            actionButton.translatesAutoresizingMaskIntoConstraints = false
            actionButton.setContentCompressionResistancePriority(.required, for: .horizontal)
            actionButton.setContentHuggingPriority(.required, for: .horizontal)
            addSubview(actionButton)

            constraints += [
                actionButton.trailingAnchor.constraint(equalTo: trailingAnchor),
                actionButton.centerYAnchor.constraint(equalTo: centerYAnchor),
                contentLayoutGuide.trailingAnchor.constraint(equalTo: actionButton.leadingAnchor, constant: -4),
            ]

            actionButton.addTarget(self, action: #selector(onActionTap), for: .touchUpInside)
            addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(onDismissTap)))
        } else if opensDetails {
            let chevron = ToastChevron.makeView()
            chevron.translatesAutoresizingMaskIntoConstraints = false
            addSubview(chevron)
            constraints += [
                chevron.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -ToastChevron.trailingInset),
                chevron.centerYAnchor.constraint(equalTo: centerYAnchor),
                contentLayoutGuide.trailingAnchor.constraint(equalTo: chevron.leadingAnchor, constant: -ToastChevron.spacing),
            ]
            addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(onActionTap)))
        } else {
            constraints += [
                contentLayoutGuide.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -24)
            ]
            addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(onActionTap)))
        }

        let lbl = UILabel()
        lbl.font = .systemFont(ofSize: 14)
        lbl.textColor = .white
        lbl.text = message
        lbl.numberOfLines = 2
        lbl.translatesAutoresizingMaskIntoConstraints = false
        lbl.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        addSubview(lbl)

        let labelBottom = lbl.bottomAnchor.constraint(equalTo: bottomAnchor)
        labelBottom.priority = .init(999)
        constraints += [
            lbl.topAnchor.constraint(equalTo: contentLayoutGuide.topAnchor),
            labelBottom,
            lbl.leadingAnchor.constraint(equalTo: contentLayoutGuide.leadingAnchor),
            lbl.trailingAnchor.constraint(equalTo: contentLayoutGuide.trailingAnchor),
        ]

        NSLayoutConstraint.activate(constraints)
    }

    /// Telegram's copy animation, 512 pt drawn at 0.066
    private static let iconSize: CGFloat = 34

    /// The bundle's `<name>.tgs` in a square of `size` centred in `iconView`. It plays once the toast is in and rests
    /// on its last frame.
    private func addAnimation(named name: String, size: CGFloat, to iconView: UIView) -> [NSLayoutConstraint] {
        let animatedSticker = WAnimatedSticker()
        animatedSticker.animationName = name
        animatedSticker.setup(width: Int(size), height: Int(size), playbackMode: .still(position: .begin))
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak animatedSticker] in
            animatedSticker?.playOnceFromStart()
        }
        animatedSticker.translatesAutoresizingMaskIntoConstraints = false
        iconView.addSubview(animatedSticker)
        iconSticker = animatedSticker
        return [
            animatedSticker.centerXAnchor.constraint(equalTo: iconView.centerXAnchor),
            animatedSticker.centerYAnchor.constraint(equalTo: iconView.centerYAnchor),
            animatedSticker.widthAnchor.constraint(equalToConstant: size),
            animatedSticker.heightAnchor.constraint(equalToConstant: size),
        ]
    }

    func replayIcon() {
        iconSticker?.playOnceFromStart()
    }

    @objc private func onDismissTap() {
        dismiss?()
    }

    @objc private func onActionTap() {
        action?()
        dismiss?()
    }
}

/// The chevron that ends a toast which opens details, in the white of its text, softened
enum ToastChevron {
    static let trailingInset: CGFloat = 16
    /// From the end of the text
    static let spacing: CGFloat = 12
    static let pointSize: CGFloat = 14
    static let opacity: CGFloat = 0.55

    @MainActor static func makeView() -> UIImageView {
        let view = UIImageView(image: UIImage(systemName: "chevron.forward"))
        view.preferredSymbolConfiguration = .init(pointSize: pointSize, weight: .semibold)
        view.tintColor = .white.withAlphaComponent(opacity)
        view.setContentHuggingPriority(.required, for: .horizontal)
        view.setContentCompressionResistancePriority(.required, for: .horizontal)
        return view
    }
}

/// The panel behind a toast. With the system's Liquid Glass it is glass that bends what passes behind it, dark and
/// tinted a little darker so the toast's white text reads over any screen; otherwise the dark blur of Telegram's undo
/// overlay. Its frame and `cornerRadius` animate in UIKit's own animations, which the glass and the blur keep their
/// look in.
final class ToastSurface: UIView {
    static var isGlass: Bool {
        if IOS_26_MODE_ENABLED, #available(iOS 26, *) { return true }
        return false
    }

    private let effectView: UIVisualEffectView

    var cornerRadius: CGFloat = ToastView.cornerRadius {
        didSet { effectView.layer.cornerRadius = cornerRadius }
    }

    init() {
        if Self.isGlass {
            effectView = UIVisualEffectView(effect: nil)
            effectView.overrideUserInterfaceStyle = .dark
        } else {
            effectView = WBlurView(background: ToastView.overlayBackgroundColor)
        }
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        effectView.translatesAutoresizingMaskIntoConstraints = true
        effectView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        effectView.frame = bounds
        effectView.layer.cornerRadius = cornerRadius
        effectView.layer.cornerCurve = .continuous
        effectView.clipsToBounds = true
        addSubview(effectView)
        setMaterialized(true)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    /// Brings the panel or takes it away, in an animation block to fade it: the glass comes and goes as the system's
    /// glass does, and the blur fades
    func setMaterialized(_ isMaterialized: Bool) {
        if Self.isGlass, #available(iOS 26, *) {
            effectView.effect = isMaterialized ? Self.makeGlass() : nil
        } else {
            effectView.alpha = isMaterialized ? 1 : 0
        }
    }

    @available(iOS 26, *)
    private static func makeGlass() -> UIGlassEffect {
        let glass = UIGlassEffect(style: .regular)
        glass.tintColor = UIColor.black.withAlphaComponent(0.3)
        return glass
    }
}

/// A band of light that sweeps once across a toast which opens details as it comes, to show it can be tapped
@MainActor enum ToastShine {
    static func play(over view: UIView, cornerRadius: CGFloat, delay: TimeInterval) {
        view.layoutIfNeeded()
        let bounds = view.bounds
        guard !UIAccessibility.isReduceMotionEnabled, !bounds.isEmpty else { return }
        let clip = CALayer()
        clip.frame = bounds
        clip.cornerRadius = cornerRadius
        clip.cornerCurve = .continuous
        clip.masksToBounds = true
        let band = CAGradientLayer()
        let width = min(max(bounds.width * 0.3, 80), 140)
        let clear = UIColor.white.withAlphaComponent(0).cgColor
        band.colors = [clear, UIColor.white.withAlphaComponent(0.2).cgColor, clear]
        band.startPoint = CGPoint(x: 0, y: 0.5)
        band.endPoint = CGPoint(x: 1, y: 0.5)
        // Slanted, and tall enough to cross the toast whole at its slant
        band.bounds = CGRect(x: 0, y: 0, width: width, height: bounds.height * 2)
        band.setAffineTransform(CGAffineTransform(rotationAngle: .pi / 10))
        let start = -width
        let end = bounds.width + width
        band.position = CGPoint(x: end, y: bounds.midY)
        clip.addSublayer(band)
        view.layer.addSublayer(clip)
        let sweep = CABasicAnimation(keyPath: "position.x")
        sweep.fromValue = start
        sweep.toValue = end
        sweep.duration = 0.8
        sweep.beginTime = CACurrentMediaTime() + delay
        sweep.fillMode = .backwards
        sweep.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        CATransaction.begin()
        CATransaction.setCompletionBlock { clip.removeFromSuperlayer() }
        band.add(sweep, forKey: "sweep")
        CATransaction.commit()
    }
}
