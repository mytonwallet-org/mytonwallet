import UIKit
import WalletContext

private let SPIN_KEY = "spin"
private let MINIMUM_ARC: CGFloat = 0.12

/// A ring that fills with an operation's progress and turns while it runs. Once the operation ends or waits for the
/// user, a symbol takes the ring's place.
@MainActor
public final class OperationStatusView: UIView {
    private let size: CGFloat
    private let track = CAShapeLayer()
    private let arc = CAShapeLayer()
    private let symbol = UIImageView()
    private var phase: OperationDisplayData.Phase?
    private var progress: Double = 0

    public init(size: CGFloat) {
        self.size = size
        super.init(frame: CGRect(x: 0, y: 0, width: size, height: size))
        let lineWidth = max(2, (size / 9).rounded())
        for ring in [track, arc] {
            ring.fillColor = UIColor.clear.cgColor
            ring.lineWidth = lineWidth
            ring.lineCap = .round
            layer.addSublayer(ring)
        }
        arc.strokeEnd = MINIMUM_ARC
        symbol.contentMode = .scaleAspectFit
        symbol.preferredSymbolConfiguration = .init(pointSize: size, weight: .semibold)
        symbol.alpha = 0
        addSubview(symbol)
        updateColors()
    }
    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    public override var intrinsicContentSize: CGSize { CGSize(width: size, height: size) }

    public override func layoutSubviews() {
        super.layoutSubviews()
        let inset = track.lineWidth / 2
        let path = UIBezierPath(arcCenter: CGPoint(x: bounds.midX, y: bounds.midY), radius: bounds.width / 2 - inset,
                                startAngle: -.pi / 2, endAngle: .pi * 3 / 2, clockwise: true).cgPath
        for ring in [track, arc] {
            ring.frame = bounds
            ring.path = path
        }
        symbol.frame = bounds
    }

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        // Core Animation drops a layer's animations when it leaves the window
        updateSpinning()
    }

    public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        updateColors()
    }

    public override func tintColorDidChange() {
        super.tintColorDidChange()
        updateColors()
    }

    public func configure(phase: OperationDisplayData.Phase, progress: Double, animated: Bool) {
        let previousPhase = self.phase
        self.phase = phase
        self.progress = progress
        updateColors()
        let isRing = phase == .inProgress
        let strokeEnd = isRing ? max(MINIMUM_ARC, CGFloat(progress)) : 1
        if animated, previousPhase != nil {
            let animation = CABasicAnimation(keyPath: "strokeEnd")
            animation.fromValue = arc.presentation()?.strokeEnd ?? arc.strokeEnd
            animation.toValue = strokeEnd
            animation.duration = 0.35
            animation.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            arc.add(animation, forKey: "strokeEnd")
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        arc.strokeEnd = strokeEnd
        CATransaction.commit()
        updateSpinning()
        guard previousPhase != phase else { return }
        symbol.image = Self.makeImage(phase)
        let isAnimated = animated && previousPhase != nil
        // The rings are standalone layers, which fade on their own implicit animation
        CATransaction.begin()
        CATransaction.setDisableActions(!isAnimated)
        CATransaction.setAnimationDuration(0.25)
        track.opacity = isRing ? 1 : 0
        arc.opacity = isRing ? 1 : 0
        CATransaction.commit()
        let change = {
            self.symbol.alpha = isRing ? 0 : 1
            self.symbol.transform = isRing ? CGAffineTransform(scaleX: 0.4, y: 0.4) : .identity
        }
        guard isAnimated else {
            UIView.performWithoutAnimation(change)
            return
        }
        if !isRing { symbol.transform = CGAffineTransform(scaleX: 0.4, y: 0.4) }
        UIView.animate(withDuration: 0.45, delay: 0, usingSpringWithDamping: 0.6, initialSpringVelocity: 0,
                       options: [.beginFromCurrentState, .allowUserInteraction], animations: change)
    }

    private func updateSpinning() {
        let shouldSpin = phase == .inProgress && window != nil
        if !shouldSpin {
            arc.removeAnimation(forKey: SPIN_KEY)
        } else if arc.animation(forKey: SPIN_KEY) == nil {
            let spin = CABasicAnimation(keyPath: "transform.rotation.z")
            spin.fromValue = 0
            spin.toValue = CGFloat.pi * 2
            spin.duration = 1.1
            spin.repeatCount = .infinity
            spin.isRemovedOnCompletion = false
            arc.add(spin, forKey: SPIN_KEY)
        }
    }

    private func updateColors() {
        let color = makeColor(phase ?? .inProgress).resolvedColor(with: traitCollection)
        track.strokeColor = color.withAlphaComponent(0.2).cgColor
        arc.strokeColor = color.cgColor
        symbol.tintColor = color
    }

    /// The view's own tint, which follows the app's accent
    private func makeColor(_ phase: OperationDisplayData.Phase) -> UIColor {
        switch phase {
        case .inProgress, .needsAction: tintColor
        case .completed: .air.positiveAmount
        case .failed: .air.error
        }
    }

    private static func makeImage(_ phase: OperationDisplayData.Phase) -> UIImage? {
        switch phase {
        case .inProgress: nil
        case .needsAction: UIImage(systemName: "exclamationmark.circle.fill")
        case .completed: UIImage(systemName: "checkmark.circle.fill")
        case .failed: UIImage(systemName: "xmark.circle.fill")
        }
    }
}
