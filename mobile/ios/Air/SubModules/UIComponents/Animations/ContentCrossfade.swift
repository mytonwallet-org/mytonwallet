import UIKit
import WalletCore

/// Crossfades a view into a new state while it is on screen. A collection view that applies a snapshot without animation
/// reconfigures its cells with animations off, so the crossfade then starts right after, unless the view changes again
/// first.
@MainActor
public final class ContentCrossfade {
    private var generation = 0

    public init() {}

    public func apply(to view: UIView, animated: Bool, _ changes: @escaping @MainActor () -> Void) {
        generation += 1
        guard animated, view.window != nil, AppStorageHelper.animations, !UIAccessibility.isReduceMotionEnabled else {
            changes()
            return
        }
        let current = generation
        let run = { [weak self, weak view] in
            guard let self, let view, generation == current else { return }
            UIView.transition(with: view, duration: 0.25, options: [.transitionCrossDissolve, .allowUserInteraction, .beginFromCurrentState],
                              animations: changes)
        }
        if UIView.areAnimationsEnabled {
            run()
        } else {
            DispatchQueue.main.async(execute: run)
        }
    }
}
