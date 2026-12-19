import UIKit
import WalletCore

/// Two lights that run around the discount notice's border, after fading in. The render server turns them, so they
/// cost the app nothing per frame.
final class MintNoticeRingLayer: CALayer {
    var color: UIColor = .white {
        didSet { updateColors() }
    }

    /// Hidden lights hold still, so a sheet out of sight or in the background does not turn them
    @MainActor var isPaused = false {
        didSet {
            guard isPaused != oldValue else { return }
            updateTurning()
        }
    }

    private let lights = CAGradientLayer()
    private let border = CAShapeLayer()
    private let isMotionAllowed: @MainActor () -> Bool

    /// `isMotionAllowed` reads the user's settings, and `notificationCenter` tells when they change
    init(isMotionAllowed: @escaping @MainActor () -> Bool, notificationCenter: NotificationCenter) {
        self.isMotionAllowed = isMotionAllowed
        super.init()
        opacity = 0
        lights.type = .conic
        lights.startPoint = CGPoint(x: 0.5, y: 0.5)
        lights.endPoint = CGPoint(x: 0.5, y: 0)
        lights.locations = [0, 40, 90, 180, 220, 270, 360].map { NSNumber(value: Double($0) / 360) }
        addSublayer(lights)
        border.fillColor = nil
        border.strokeColor = UIColor.black.cgColor
        border.lineWidth = 1.5
        mask = border
        updateColors()
        for name in [UIAccessibility.reduceMotionStatusDidChangeNotification, AppStorageHelper.animationsChangedNotification] {
            notificationCenter.addObserver(self, selector: #selector(motionSettingsChanged), name: name, object: nil)
        }
    }

    override convenience init() {
        self.init(isMotionAllowed: { MintCardTransition.isMotionAllowed }, notificationCenter: .default)
    }

    override init(layer: Any) {
        isMotionAllowed = (layer as? MintNoticeRingLayer)?.isMotionAllowed ?? { @MainActor in MintCardTransition.isMotionAllowed }
        super.init(layer: layer)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSublayers() {
        super.layoutSublayers()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        // A square around the notice, so the turning lights cover all of its border
        let side = hypot(bounds.width, bounds.height)
        lights.bounds = CGRect(x: 0, y: 0, width: side, height: side)
        lights.position = CGPoint(x: bounds.midX, y: bounds.midY)
        border.frame = bounds
        let inset = border.lineWidth / 2
        border.path = UIBezierPath(roundedRect: bounds.insetBy(dx: inset, dy: inset),
                                   cornerRadius: max(0, cornerRadius - inset)).cgPath
        CATransaction.commit()
    }

    /// Shows the lights. Animated, they fade in after `delay` and keep turning; each call starts them over.
    func start(animated: Bool, delay: CFTimeInterval = 0) {
        removeAnimation(forKey: "fade")
        lights.removeAnimation(forKey: "turn")
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        opacity = 1
        CATransaction.commit()
        guard animated else { return }
        let beginTime = CACurrentMediaTime() + delay
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0
        fade.toValue = 1
        fade.duration = 0.8
        fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
        fade.beginTime = beginTime
        fade.fillMode = .backwards
        add(fade, forKey: "fade")
        startTurning(beginTime: beginTime)
    }

    private func startTurning(beginTime: CFTimeInterval) {
        let turn = CABasicAnimation(keyPath: "transform.rotation.z")
        turn.fromValue = 0
        turn.toValue = 2 * Double.pi
        turn.duration = 3.2
        turn.beginTime = beginTime
        turn.repeatCount = .infinity
        turn.isRemovedOnCompletion = false
        lights.add(turn, forKey: "turn")
    }

    private func updateColors() {
        let clear = color.withAlphaComponent(0).cgColor
        let light = color.cgColor
        lights.colors = [clear, light, clear, clear, light, clear, clear]
    }

    /// Holds the lights still; they stay shown
    func stop() {
        removeAnimation(forKey: "fade")
        lights.removeAnimation(forKey: "turn")
    }

    @MainActor @objc private func motionSettingsChanged() {
        updateTurning()
    }

    /// Shown lights turn only while they are not paused and motion is allowed, and turn again once both hold
    @MainActor private func updateTurning() {
        guard opacity > 0 else { return }
        if isPaused || !isMotionAllowed() {
            stop()
        } else if lights.animation(forKey: "turn") == nil {
            // Shown already, so they only turn again, without fading in from nothing
            startTurning(beginTime: CACurrentMediaTime())
        }
    }
}
