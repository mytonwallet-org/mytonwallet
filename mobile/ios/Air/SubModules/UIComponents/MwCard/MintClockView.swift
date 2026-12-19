import UIKit
import WalletContext
import WalletCore

/// The clock on the card's mint wand while a card is being minted: a disc in the tint color whose two hands are cut
/// out of it and turn, as the web app's `ClockIcon`
final class MintClockView: UIView {
    /// One turn of each hand, in seconds
    private static let minuteTurn: CFTimeInterval = 2
    private static let hourTurn: CFTimeInterval = 12
    /// The web icon's 32-unit box, its hands from the centre up to these heights and this wide
    private static let viewBox: CGFloat = 32
    private static let minuteHandTop: CGFloat = 7.5
    private static let hourHandTop: CGFloat = 10.625
    private static let handWidth: CGFloat = 2.75

    private let disc = CALayer()
    private let hourMasked = CALayer()
    private let minuteMask = CAShapeLayer()
    private let hourMask = CAShapeLayer()
    private let isMotionAllowed: @MainActor () -> Bool

    /// `isMotionAllowed` reads the user's settings, and `notificationCenter` tells when they change
    init(frame: CGRect, isMotionAllowed: @escaping @MainActor () -> Bool, notificationCenter: NotificationCenter) {
        self.isMotionAllowed = isMotionAllowed
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        // Each mask is the disc less one hand; turning a mask about the centre turns only its hand
        for mask in [minuteMask, hourMask] {
            mask.fillRule = .evenOdd
            mask.fillColor = UIColor.white.cgColor
        }
        disc.mask = minuteMask
        hourMasked.mask = hourMask
        hourMasked.addSublayer(disc)
        layer.addSublayer(hourMasked)
        tintColorDidChange()
        for name in [UIAccessibility.reduceMotionStatusDidChangeNotification, AppStorageHelper.animationsChangedNotification] {
            notificationCenter.addObserver(self, selector: #selector(motionSettingsChanged), name: name, object: nil)
        }
    }

    override convenience init(frame: CGRect) {
        self.init(frame: frame, isMotionAllowed: { AppStorageHelper.animations && !UIAccessibility.isReduceMotionEnabled },
                  notificationCenter: .default)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for sublayer in [hourMasked, disc, minuteMask, hourMask] {
            sublayer.frame = bounds
        }
        disc.cornerRadius = bounds.width / 2
        minuteMask.path = maskPath(handTop: Self.minuteHandTop)
        hourMask.path = maskPath(handTop: Self.hourHandTop)
        CATransaction.commit()
    }

    override func tintColorDidChange() {
        super.tintColorDidChange()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        disc.backgroundColor = tintColor.cgColor
        CATransaction.commit()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        updateAnimation()
    }

    override var isHidden: Bool {
        didSet { if isHidden != oldValue { updateAnimation() } }
    }

    @objc private func motionSettingsChanged() {
        updateAnimation()
    }

    /// The hands stand still with animations off, as on the web
    func updateAnimation() {
        let isAnimated = window != nil && !isHidden && isMotionAllowed()
        for (mask, turn) in [(minuteMask, Self.minuteTurn), (hourMask, Self.hourTurn)] {
            if !isAnimated {
                mask.removeAnimation(forKey: "turn")
            } else if mask.animation(forKey: "turn") == nil {
                let rotation = CABasicAnimation(keyPath: "transform.rotation.z")
                rotation.fromValue = 0
                rotation.toValue = 2 * CGFloat.pi
                rotation.duration = turn
                rotation.repeatCount = .infinity
                rotation.isRemovedOnCompletion = false
                mask.add(rotation, forKey: "turn")
            }
        }
    }

    private func maskPath(handTop: CGFloat) -> CGPath {
        let scale = bounds.width / Self.viewBox
        let path = UIBezierPath(ovalIn: bounds)
        let center = Self.viewBox / 2
        let hand = CGRect(x: (center - Self.handWidth / 2) * scale, y: handTop * scale,
                          width: Self.handWidth * scale, height: (center + Self.handWidth / 2 - handTop) * scale)
        path.append(UIBezierPath(roundedRect: hand, cornerRadius: Self.handWidth * scale / 2))
        return path.cgPath
    }
}
