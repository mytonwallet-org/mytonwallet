import XCTest
import UIKit
@testable import UIAgent
import UIComponents
import WalletContext
import WalletCore
import WalletResources

/// A News post's Discuss strip and its time
@MainActor
final class AgentNewsStreamPostTests: XCTestCase {
    func testDiscussionStripShowsThreadAvatarAndSpinningTopAfterReconfiguration() throws {
        _ = WalletResourcesBundle.bundle.load()
        let cell = AgentNewsStreamCell(frame: .zero)
        let item = makeItem(discussion: .init(threadId: "thread", icon: "🛡️"))
        cell.configure(with: item, isDiscussionStarted: true)
        let button = cell.discussionStrip.button
        let icon = try findDiscussionIcon(in: button)
        XCTAssertFalse(icon.avatar.isHidden)
        XCTAssertTrue(icon.spinningTop.isHidden)
        XCTAssertTrue(descendants(icon.avatar).compactMap { $0 as? UILabel }.contains { $0.text == "🛡️" && !$0.isHidden })
        XCTAssertEqual(button.accessibilityLabel, L10n.agentNewsContinueDiscussionAccessibility(headline: item.headline))
        let continueTitle = try XCTUnwrap(descendants(button).compactMap { $0 as? UILabel }.first {
            $0.text == lang("$agent_news_continue_discussion")
        })
        // Continue Discussion stands out in the accent color, on a tint of it
        XCTAssertEqual(continueTitle.textColor, button.tintColor)
        let light = UITraitCollection(userInterfaceStyle: .light)
        let dark = UITraitCollection(userInterfaceStyle: .dark)
        XCTAssertEqual(
            button.backgroundColor?.resolvedColor(with: light),
            button.tintColor.resolvedColor(with: light).withAlphaComponent(0.1)
        )
        XCTAssertEqual(
            button.backgroundColor?.resolvedColor(with: dark),
            button.tintColor.resolvedColor(with: dark).withAlphaComponent(0.2)
        )

        cell.configure(with: makeItem(discussion: .init(threadId: "thread", icon: "")), isDiscussionStarted: true)
        // A thread without an emoji shows the Agent's mark, drawn for the avatar's laid-out size
        cell.frame = CGRect(x: 0, y: 0, width: 370, height: preferredHeight(of: cell))
        cell.layoutIfNeeded()
        let symbol = try XCTUnwrap(descendants(icon.avatar).compactMap { $0 as? UIImageView }.first)
        XCTAssertFalse(icon.avatar.isHidden)
        XCTAssertNotNil(symbol.image)
        XCTAssertFalse(symbol.isHidden)
        XCTAssertEqual(symbol.tintColor, .white)
        XCTAssertFalse(descendants(icon.avatar).compactMap { $0 as? UILabel }.contains { !$0.isHidden })

        cell.configure(with: makeItem(), isDiscussionStarted: true)
        XCTAssertTrue(icon.avatar.isHidden)
        XCTAssertFalse(icon.spinningTop.isHidden)
        XCTAssertTrue(descendants(button).compactMap { $0 as? UILabel }.contains { $0.text == lang("$agent_news_discuss") })
        XCTAssertEqual(continueTitle.textColor, AgentNewsDiscussionMetrics.contentColor)
        XCTAssertEqual(button.backgroundColor, AgentNewsDiscussionMetrics.pillColor)

        // A discussion opened without a message from the user is still to be started
        cell.configure(with: makeItem(discussion: .init(threadId: "thread", icon: "🛡️")), isDiscussionStarted: false)
        XCTAssertTrue(icon.avatar.isHidden)
        XCTAssertFalse(icon.spinningTop.isHidden)
        XCTAssertTrue(descendants(button).compactMap { $0 as? UILabel }.contains { $0.text == lang("$agent_news_discuss") })
    }

    /// A post shows its time alone, on the device's 12- or 24-hour clock whatever the language, in the device's time zone
    func testTimeFollowsTheDeviceClockAndTimeZone() {
        let utc = TimeZone(secondsFromGMT: 0)!
        let timestamp = "2026-10-20T16:30:00Z"
        func formatTime(in locale: Locale, _ hourCycle: Locale.HourCycle, timeZone: TimeZone? = nil) -> String {
            AgentNewsFeedContent.timeText(for: timestamp, timeZone: timeZone ?? utc, locale: locale, hourCycle: hourCycle)
                .replacingOccurrences(of: "\u{202F}", with: " ")
        }
        let english = Locale(identifier: "en_US")
        let russian = Locale(identifier: "ru_RU")
        XCTAssertEqual(formatTime(in: english, .oneToTwelve), "4:30 PM")
        XCTAssertEqual(formatTime(in: english, .zeroToTwentyThree), "16:30")
        XCTAssertEqual(formatTime(in: russian, .zeroToTwentyThree), "16:30")
        XCTAssertTrue(formatTime(in: russian, .oneToTwelve).hasPrefix("4:30"), formatTime(in: russian, .oneToTwelve))
        XCTAssertEqual(formatTime(in: russian, .zeroToTwentyThree, timeZone: TimeZone(secondsFromGMT: 3 * 60 * 60)!), "19:30")
        // Whatever the date, as the day capsule above it gives the date
        let lastYear = AgentNewsFeedContent.timeText(for: "2025-01-02T08:05:00Z", timeZone: utc, locale: russian, hourCycle: .zeroToTwentyThree)
        XCTAssertTrue(lastYear.hasSuffix("8:05") && !lastYear.contains("2025"), lastYear)
    }

    private func isShown(_ view: UIView, in root: UIView) -> Bool {
        var current: UIView? = view
        while let ancestor = current, ancestor !== root {
            if ancestor.isHidden || ancestor.alpha == 0 { return false }
            current = ancestor.superview
        }
        return true
    }

    private func makeItem(
        sources: [ApiAgentV2NewsFeedItem.Source] = [],
        discussion: ApiAgentV2NewsFeedItem.Discussion? = nil
    ) -> ApiAgentV2NewsFeedItem {
        ApiAgentV2NewsFeedItem(
            eventId: 1,
            deliveredAt: "2026-10-20T16:30:00Z",
            headline: "Headline",
            body: "A **bold** report.",
            sources: sources,
            discussion: discussion
        )
    }

    /// The pill's icon: a discussion's thread avatar, or the Agent's spinning top for a new discussion
    private func findDiscussionIcon(in button: UIButton) throws -> (avatar: AgentThreadAvatarView, spinningTop: UIImageView) {
        let avatar = try XCTUnwrap(descendants(button).compactMap { $0 as? AgentThreadAvatarView }.first)
        let container = try XCTUnwrap(avatar.superview)
        let spinningTop = try XCTUnwrap(container.subviews.compactMap { $0 as? UIImageView }.first)
        XCTAssertEqual(container.subviews.count, 2)
        return (avatar, spinningTop)
    }

    private func preferredHeight(of cell: UICollectionViewCell) -> CGFloat {
        cell.contentView.systemLayoutSizeFitting(
            CGSize(width: 370, height: UIView.layoutFittingCompressedSize.height),
            withHorizontalFittingPriority: .required,
            verticalFittingPriority: .fittingSizeLevel
        ).height
    }

    private func descendants(_ view: UIView) -> [UIView] {
        view.subviews.flatMap { [$0] + descendants($0) }
    }
}
