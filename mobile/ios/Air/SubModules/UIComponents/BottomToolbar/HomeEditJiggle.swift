import UIKit
import WalletCore

/// The wiggle of the buttons in the places a drag is rearranging, as Home Screen icons wiggle while they are edited
@MainActor
enum HomeEditJiggle {
    /// The swing of a toolbar button's glyph either way, in radians
    static let toolbarAngle: CGFloat = 0.07
    /// A button under the card swings as a whole and is wider, so it swings less
    static let cardRowAngle: CGFloat = 0.03

    private static let animationKey = "homeEditJiggle"
    private static let duration: CFTimeInterval = 0.26

    /// Neighbouring layers swing out of step. Reduced motion and turned-off animations keep them still.
    static func set(_ isJiggling: Bool, on layers: [CALayer], angle: CGFloat) {
        let isAnimated = AppStorageHelper.animations && !UIAccessibility.isReduceMotionEnabled
        for (index, layer) in layers.enumerated() {
            guard isJiggling, isAnimated else {
                layer.removeAnimation(forKey: animationKey)
                continue
            }
            guard layer.animation(forKey: animationKey) == nil else { continue }
            let animation = CAKeyframeAnimation(keyPath: "transform.rotation.z")
            animation.values = [-angle, angle, -angle]
            animation.duration = duration
            animation.repeatCount = .infinity
            animation.timeOffset = duration * Double(index % 3) / 3
            animation.timingFunctions = [
                CAMediaTimingFunction(name: .easeInEaseOut),
                CAMediaTimingFunction(name: .easeInEaseOut),
            ]
            layer.add(animation, forKey: animationKey)
        }
    }
}
