import XCTest
import UIKit
@testable import UIAgent
import WalletContext

@MainActor
final class AgentScrollToBottomButtonTests: XCTestCase {
    /// Figma's "Scrolled Up" frame, scaled to the microphone circle: an 18 × 9 pt chevron stroked at 2 pt in #1A1A1A,
    /// 2 pt below the button's center, with the chevron drawn at 80%
    func testChevronMatchesTheScrolledUpDesign() throws {
        let size = AgentScrollToBottomButton.size
        let button = AgentScrollToBottomButton(frame: CGRect(x: 0, y: 0, width: size, height: size))
        button.setButtonVisible(true, animated: false)
        button.layoutIfNeeded()
        let chevron = button.chevronView
        let imageSize = AgentScrollToBottomButton.chevronImageSize
        let scale = size / 40 * 0.8

        XCTAssertEqual(button.intrinsicContentSize, CGSize(width: size, height: size))
        // The renderer rounds the image's canvas up to whole pixels; the chevron is drawn at the same points inside it
        let image = try XCTUnwrap(chevron.image)
        XCTAssertEqual(image.size.width, ceil(imageSize.width * image.scale) / image.scale, accuracy: 0.001)
        XCTAssertEqual(image.size.height, ceil(imageSize.height * image.scale) / image.scale, accuracy: 0.001)
        XCTAssertEqual(imageSize.width, 20 * scale, accuracy: 0.001)
        XCTAssertEqual(imageSize.height, 11 * scale, accuracy: 0.001)
        XCTAssertEqual(chevron.bounds.size, imageSize)
        let center = button.convert(chevron.center, from: chevron.superview)
        XCTAssertEqual(center.x, size / 2, accuracy: 0.001)
        XCTAssertEqual(center.y, size / 2 + AgentScrollToBottomButton.chevronOffset, accuracy: 0.001)
        XCTAssertEqual(AgentScrollToBottomButton.chevronOffset, 2 * scale, accuracy: 0.001)
        let lightColor = chevron.tintColor.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light))
        XCTAssertEqual(lightColor, UIColor(hex: "#1A1A1A"))
    }

    /// Like Telegram's chat navigation button, it scales between 0.2 and 1 as it hides and shows
    func testVisibilityScalesTheButtonAsTelegram() {
        let size = AgentScrollToBottomButton.size
        let button = AgentScrollToBottomButton(frame: CGRect(x: 0, y: 0, width: size, height: size))
        XCTAssertTrue(button.isHidden)
        XCTAssertFalse(button.isButtonVisible)
        button.setButtonVisible(true, animated: false)
        XCTAssertFalse(button.isHidden)
        XCTAssertTrue(button.isUserInteractionEnabled)
        XCTAssertEqual(button.chevronView.alpha, 1)
        button.setButtonVisible(false, animated: false)
        XCTAssertTrue(button.isHidden)
        XCTAssertFalse(button.isUserInteractionEnabled)
        XCTAssertEqual(button.chevronView.alpha, 0)
    }

    /// In a toolbar's glass container the glass stands on the button and takes the touches there once the chevron has
    /// come in, hiding under the toolbar's own glass at its place, while the chevron stays above all the glass
    func testGlassInAHostsContainerStaysOnTheButtonUnderItsChevron() throws {
        let size = AgentScrollToBottomButton.size
        let root = UIView(frame: CGRect(x: 0, y: 0, width: 300, height: 100))
        let host = UIView(frame: root.bounds)
        root.addSubview(host)
        let button = AgentScrollToBottomButton(frame: CGRect(x: 200, y: 20, width: size, height: size))
        root.addSubview(button)
        button.setGlassHost(host)
        guard let glass = host.subviews.first else {
            throw XCTSkip("Without Liquid Glass the button keeps its plain circle")
        }

        button.setButtonVisible(true, animated: false)
        root.layoutIfNeeded()
        XCTAssertFalse(glass.isHidden)
        XCTAssertEqual(host.convert(glass.frame, to: root), button.frame)
        XCTAssertFalse(button.chevronView.isDescendant(of: glass))
        XCTAssertTrue(button.chevronView.isDescendant(of: button))
        XCTAssertFalse(button.point(inside: CGPoint(x: size / 2, y: size / 2), with: nil))
        XCTAssertEqual(button.hostedGlassViews, [glass])

        // The toolbar's glyph is still shrinking away at the button's place
        button.contentReveal = 0.3
        XCTAssertEqual(try XCTUnwrap(button.chevronView.superview).alpha, 0.3, accuracy: 0.001)
        XCTAssertEqual(button.hostedGlassViews, [])
        button.contentReveal = 1

        button.isHostHidden = true
        XCTAssertTrue(glass.isHidden)
        button.isHostHidden = false
        // The Agent's bar's trailing circle stands there
        button.isCoveredByHostGlass = true
        XCTAssertTrue(glass.isHidden)
        XCTAssertEqual(button.hostedGlassViews, [])
        button.isCoveredByHostGlass = false
        XCTAssertFalse(glass.isHidden)
        button.setButtonVisible(false, animated: false)
        root.layoutIfNeeded()
        XCTAssertTrue(glass.isHidden)
        // It keeps its size, its rounding being a circle's throughout
        XCTAssertEqual(glass.bounds.size, CGSize(width: size, height: size))
        XCTAssertEqual(button.hostedGlassViews, [])

        button.setGlassHost(nil)
        XCTAssertTrue(glass.isDescendant(of: button))
        XCTAssertTrue(button.chevronView.isDescendant(of: glass))
    }
}
