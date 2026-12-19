import Testing
import UIKit
@testable import UIComponents
import WalletCore

@MainActor
@Suite("Minting clock")
struct MintClockViewTests {
    @Test
    func handsTurnOnlyWhileAnimationsAreOn() {
        // The setting and its notifications belong to this test, so tests that run at the same time never see them
        var isMotionAllowed = true
        let notificationCenter = NotificationCenter()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 100, height: 100))
        let clock = MintClockView(frame: CGRect(x: 0, y: 0, width: 16, height: 16),
                                  isMotionAllowed: { isMotionAllowed }, notificationCenter: notificationCenter)
        window.addSubview(clock)
        func setMotionAllowed(_ isAllowed: Bool) {
            isMotionAllowed = isAllowed
            notificationCenter.post(name: AppStorageHelper.animationsChangedNotification, object: nil)
        }
        func turningHands(_ layer: CALayer) -> Int {
            (layer.animationKeys()?.isEmpty == false ? 1 : 0)
                + (layer.mask.map(turningHands) ?? 0)
                + (layer.sublayers ?? []).map(turningHands).reduce(0, +)
        }
        #expect(turningHands(clock.layer) == 2)
        setMotionAllowed(false)
        #expect(turningHands(clock.layer) == 0)
        setMotionAllowed(true)
        #expect(turningHands(clock.layer) == 2)
    }
}
