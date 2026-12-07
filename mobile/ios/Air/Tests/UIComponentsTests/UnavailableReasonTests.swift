import Testing
import UIKit
@testable import UIComponents

/// A disabled control passes taps to whatever is behind it, so a tap only explains itself if something above takes it
@Suite @MainActor
struct UnavailableReasonTests {
    private func makeButton() -> (container: UIView, button: UIButton) {
        let container = UIView(frame: CGRect(x: 0, y: 0, width: 200, height: 100))
        let button = UIButton(type: .system)
        button.frame = CGRect(x: 50, y: 30, width: 100, height: 40)
        container.addSubview(button)
        return (container, button)
    }

    private let center = CGPoint(x: 100, y: 50)

    @Test func aDisabledControlWithAReasonTakesItsTaps() {
        let (container, button) = makeButton()
        button.isEnabled = false
        button.setUnavailableReason("Why")
        container.layoutIfNeeded()

        let hit = container.hitTest(center, with: nil)
        #expect(hit != nil && hit !== container && hit !== button)
        #expect(button.accessibilityHint == "Why")
    }

    @Test func anEnabledControlKeepsItsOwnTaps() {
        let (container, button) = makeButton()
        button.isEnabled = false
        button.setUnavailableReason("Why")
        button.isEnabled = true
        container.layoutIfNeeded()

        #expect(container.hitTest(center, with: nil) === button)
    }

    @Test func noReasonOrAHiddenControlStopsTakingTaps() {
        let (container, button) = makeButton()
        button.isEnabled = false
        button.setUnavailableReason("Why")
        button.setUnavailableReason(nil)
        container.layoutIfNeeded()
        #expect(container.hitTest(center, with: nil) === container)
        #expect(button.accessibilityHint == nil)

        button.setUnavailableReason("Why")
        button.isHidden = true
        container.layoutIfNeeded()
        #expect(container.hitTest(center, with: nil) === container)
    }
}
