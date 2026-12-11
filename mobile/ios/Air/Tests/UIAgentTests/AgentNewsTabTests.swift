import XCTest
import UIKit
@testable import UIAgent
import UIComponents
import WalletContext
import WalletCore
import WalletResources

/// The News tab's header: the pinned digests with the switch to the digests at their end
@MainActor
final class AgentNewsTabTests: XCTestCase {
    override class func setUp() {
        super.setUp()
        _ = WalletResourcesBundle.bundle.load()
    }

    func testThePinnedDigestsSpanTheHeaderAndTheSwitchTurnsTheFeedToTheDigests() async throws {
        let digest = try JSONDecoder().decode(ApiAgentV2NewsFeedDigest.self, from: Data("""
        {"id":"en:2026-10-20T18:00:00.000Z","deliveredAt":"2026-10-20T18:00:00.000Z","total":3,
         "top":[{"eventId":1,"headline":"Headline 1"}]}
        """.utf8))
        let newsClient = ThreadListNewsClient(items: [ApiAgentV2NewsFeedItem(
            eventId: 1, deliveredAt: "2026-10-20T10:00:00Z", headline: "Headline 1", body: "News body"
        )])
        newsClient.digests = [digest]
        let name = "AgentNewsTabTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let threads = AgentThreadListModel(
            client: NewsTabThreadsClient(),
            newsClient: newsClient,
            readState: AgentNewsReadState(userDefaults: defaults)
        )
        let tab = AgentNewsTabVC(threads: threads)
        let navigationController = UINavigationController(rootViewController: tab)
        let window = makeKeyWindow(showing: navigationController)
        defer { window.isHidden = true }

        let header = try XCTUnwrap(
            findDescendants(of: tab.view).first { $0.accessibilityIdentifier == "AgentNewsHeader" }
        )
        // Outside a split view, with no sidebar beside it, the header stands under the bar
        window.layoutIfNeeded()
        XCTAssertEqual(
            header.convert(header.bounds, to: window).minY, navigationController.navigationBar.frame.maxY, accuracy: 0.5
        )
        func findShown(_ identifier: String) -> UIView? {
            findDescendants(of: header).first { view in
                view.accessibilityIdentifier == identifier
                    && sequence(first: view, next: \.superview).prefix { $0 !== header }.allSatisfy { !$0.isHidden }
            }
        }
        // While the feed loads, the row holds the pinned digests' skeleton alone, without a title over it
        window.layoutIfNeeded()
        let shownTexts = findDescendants(of: header).compactMap { view -> String? in
            guard let label = view as? UILabel, label.text?.isEmpty == false, label.alpha > 0,
                  sequence(first: view, next: \.superview).prefix(while: { $0 !== header }).allSatisfy({ !$0.isHidden })
            else { return nil }
            return label.text
        }
        XCTAssertEqual(shownTexts, [])
        let placeholder = try XCTUnwrap(findShown("AgentNewsPinnedDigest") as? AgentNewsPinnedDigestBar)
        XCTAssertFalse(placeholder.isAccessibilityElement)
        XCTAssertFalse(placeholder.accessibilityActivate())
        try await waitUntil {
            window.layoutIfNeeded()
            return findShown("AgentNewsPinnedDigest") != nil && findShown("AgentNewsDigestsToggle") != nil
        }

        // The pinned digests reach across the header, 16 pt from its sides, and the switch at their end has no circle
        // while it is off
        let pinnedBar = try XCTUnwrap(findShown("AgentNewsPinnedDigest"))
        XCTAssertTrue(pinnedBar.isAccessibilityElement)
        let pinnedBarFrame = pinnedBar.convert(pinnedBar.bounds, to: header)
        XCTAssertEqual(pinnedBarFrame.minX, 16, accuracy: 0.5)
        XCTAssertEqual(pinnedBarFrame.maxX, header.bounds.width - 16, accuracy: 0.5)
        XCTAssertEqual(findShown("AgentNewsDigestsToggle")?.backgroundColor, .clear)

        // The switch turns the feed to the digests alone, where the bar keeps the pinned digest's day and text, as in
        // all news, and lights up
        let toggle = try XCTUnwrap(findShown("AgentNewsDigestsToggle") as? UIButton)
        let bar = try XCTUnwrap(pinnedBar as? AgentNewsPinnedDigestBar)
        let content = bar.content
        toggle.sendActions(for: .touchUpInside)
        XCTAssertEqual(tab.feed?.currentView, .digests)
        XCTAssertTrue(toggle.isSelected)
        XCTAssertEqual(toggle.backgroundColor, toggle.tintColor)
        try await waitUntil {
            window.layoutIfNeeded()
            return findShown("AgentNewsPinnedDigest") != nil && bar.content != nil
        }
        XCTAssertEqual(bar.content?.title, content?.title)
        XCTAssertTrue(bar.isUserInteractionEnabled)
        XCTAssertNotNil(findShown("AgentNewsDigestsToggle"))

        toggle.sendActions(for: .touchUpInside)
        XCTAssertEqual(tab.feed?.currentView, .all)
        XCTAssertFalse(toggle.isSelected)
        XCTAssertEqual(toggle.backgroundColor, .clear)
        XCTAssertNotNil(findShown("AgentNewsPinnedDigest"))
    }

    /// The header holds the digests' skeleton while the feed loads, and collapses once the feed has no digests to pin,
    /// so the feed starts right under the bar
    func testTheHeaderCollapsesWithoutDigestsToPin() async throws {
        let newsClient = ThreadListNewsClient(items: [ApiAgentV2NewsFeedItem(
            eventId: 1, deliveredAt: "2026-10-20T10:00:00Z", headline: "Headline 1", body: "News body"
        )])
        newsClient.holdsFirstPages = true
        let name = "AgentNewsTabTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let threads = AgentThreadListModel(
            client: NewsTabThreadsClient(),
            newsClient: newsClient,
            readState: AgentNewsReadState(userDefaults: defaults)
        )
        let tab = AgentNewsTabVC(threads: threads)
        let navigationController = UINavigationController(rootViewController: tab)
        let window = makeKeyWindow(showing: navigationController)
        defer { window.isHidden = true }
        let header = try XCTUnwrap(
            findDescendants(of: tab.view).first { $0.accessibilityIdentifier == "AgentNewsHeader" }
        )
        try await waitUntil { newsClient.heldFirstPageCount > 0 }
        window.layoutIfNeeded()
        XCTAssertEqual(header.bounds.height, AgentNewsHeaderView.height, accuracy: 0.5)
        XCTAssertEqual(tab.feed?.additionalSafeAreaInsets.top ?? -1, AgentNewsHeaderView.height, accuracy: 0.5)

        newsClient.releaseFirstPages()
        try await waitUntil {
            window.layoutIfNeeded()
            return header.bounds.height < 0.5
        }
        XCTAssertEqual(tab.feed?.additionalSafeAreaInsets.top ?? -1, 0, accuracy: 0.5)
    }

    /// Within a host whose bar is hidden, as the top tabs beside their side tabs, the header's row stands on the line
    /// the host gives, where a pushed screen's bar holds its items, and keeps its top there as the header collapses
    func testTheHeaderStandsOnTheLineItsHostGives() async throws {
        let name = "AgentNewsTabTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let threads = AgentThreadListModel(
            client: NewsTabThreadsClient(),
            newsClient: ThreadListNewsClient(items: []),
            readState: AgentNewsReadState(userDefaults: defaults)
        )
        let tab = AgentNewsTabVC(threads: threads)
        tab.getHeaderLineInWindow = { 48 }
        let host = UIViewController()
        host.addChild(tab)
        host.view.addSubview(tab.view)
        tab.view.frame = host.view.bounds
        tab.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        tab.didMove(toParent: host)
        let navigationController = UINavigationController(rootViewController: host)
        navigationController.setNavigationBarHidden(true, animated: false)
        let window = makeKeyWindow(showing: navigationController)
        defer { window.isHidden = true }
        window.layoutIfNeeded()

        let header = try XCTUnwrap(
            findDescendants(of: tab.view).first { $0.accessibilityIdentifier == "AgentNewsHeader" }
        )
        XCTAssertEqual(
            header.convert(header.bounds, to: window).minY, 48 - AgentNewsHeaderView.height / 2, accuracy: 0.5
        )
        let feedTop = try XCTUnwrap(tab.feed).additionalSafeAreaInsets.top

        // An empty feed collapses the header, whose row keeps its top, and the feed keeps its top under the bar's place
        try await waitUntil {
            window.layoutIfNeeded()
            return header.bounds.height < 0.5
        }
        XCTAssertEqual(
            header.convert(header.bounds, to: window).minY, 48 - AgentNewsHeaderView.height / 2, accuracy: 0.5
        )
        XCTAssertEqual(tab.feed?.additionalSafeAreaInsets.top ?? -1, feedTop, accuracy: 0.5)
    }

    /// On a wide screen, as an iPad's split view column, a discussion opens in a column beside the feed, which keeps
    /// to the rest of the tab, and the chat's close button closes the column; on a narrow one it is pushed
    @available(iOS 17.0, *)
    func testADiscussionOpensBesideTheFeedOnAWideScreenAndOverItOnANarrowOne() async throws {
        let name = "AgentNewsTabTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let threads = AgentThreadListModel(
            client: NewsTabThreadsClient(),
            newsClient: ThreadListNewsClient(items: []),
            readState: AgentNewsReadState(userDefaults: defaults)
        )
        let tab = AgentNewsTabVC(threads: threads)
        let navigationController = UINavigationController(rootViewController: tab)
        navigationController.traitOverrides.horizontalSizeClass = .regular
        let window = makeKeyWindow(showing: navigationController)
        defer { window.isHidden = true }
        window.frame = CGRect(x: 0, y: 0, width: 1000, height: 800)
        window.layoutIfNeeded()
        var columnWidths: [CGFloat] = []
        tab.onDiscussionColumnWidthChange = { columnWidths.append($0) }

        let chat = UIViewController()
        XCTAssertTrue(tab.showDiscussion(chat))
        window.layoutIfNeeded()
        XCTAssertTrue(navigationController.topViewController === tab)
        XCTAssertTrue(chat.view.isDescendant(of: tab.view))
        XCTAssertGreaterThan(tab.discussionColumnWidth, 0)
        XCTAssertEqual(columnWidths.last, tab.discussionColumnWidth)
        let column = try XCTUnwrap(
            findDescendants(of: tab.view).first { $0.accessibilityIdentifier == "AgentNewsDiscussionColumn" }
        )
        let columnFrame = column.convert(column.bounds, to: tab.view)
        XCTAssertEqual(columnFrame.maxX, tab.view.bounds.maxX, accuracy: 0.5)
        XCTAssertEqual(columnFrame.width, tab.discussionColumnWidth, accuracy: 0.5)
        let feedView = try XCTUnwrap(tab.feed?.view)
        XCTAssertEqual(feedView.frame.maxX, columnFrame.minX, accuracy: 0.5)
        let header = try XCTUnwrap(
            findDescendants(of: tab.view).first { $0.accessibilityIdentifier == "AgentNewsHeader" }
        )
        XCTAssertLessThanOrEqual(header.convert(header.bounds, to: tab.view).maxX, columnFrame.minX + 0.5)

        // Another discussion takes the column's place
        let otherChat = UIViewController()
        XCTAssertTrue(tab.showDiscussion(otherChat))
        XCTAssertNil(chat.parent)
        XCTAssertTrue(otherChat.view.isDescendant(of: tab.view))

        let close = try XCTUnwrap(
            otherChat.navigationItem.leftBarButtonItem.flatMap { item in
                item.customView.map { findDescendants(of: $0) }?.compactMap { $0 as? UIButton }.first
            }
        )
        XCTAssertEqual(close.accessibilityIdentifier, AgentChatNavigation.closeButtonIdentifier)
        close.sendActions(for: .touchUpInside)
        let client = FakeAgentV2Client()
        let item = ApiAgentV2NewsFeedItem(
            eventId: 1, deliveredAt: "2026-10-20T10:00:00Z", headline: "Headline", body: "News body"
        )
        let opening = AgentV2Model(client: client, news: item, locale: "en", onThreadCreated: { _ in })
        let existing = AgentV2Model(client: client)
        let nextChat = AgentVC(model: opening)
        // Selecting a discussion during the previous column's close must keep the new one open.
        XCTAssertTrue(tab.showDiscussion(nextChat))
        try await waitUntil {
            window.layoutIfNeeded()
            return otherChat.parent == nil
        }
        let discussionNavigation = try XCTUnwrap(nextChat.navigationController)
        XCTAssertGreaterThan(tab.discussionColumnWidth, 0)
        XCTAssertTrue(nextChat.view.isDescendant(of: tab.view))

        opening.redirectOpening(to: existing)
        let replacement = try XCTUnwrap(discussionNavigation.viewControllers.first)
        XCTAssertFalse(replacement === nextChat)
        XCTAssertEqual(replacement.navigationItem.leftBarButtonItem?.accessibilityIdentifier,
                       AgentChatNavigation.closeButtonIdentifier)

        await withCheckedContinuation { continuation in
            AgentEntryPoint.removeDeletedChat(replacement) { continuation.resume() }
        }
        window.layoutIfNeeded()
        XCTAssertEqual(tab.discussionColumnWidth, 0)
        XCTAssertEqual(columnWidths.last, 0)
        XCTAssertEqual(feedView.frame.maxX, tab.view.bounds.maxX, accuracy: 0.5)
        XCTAssertFalse(discussionNavigation.view.isDescendant(of: tab.view))

        let resizedChat = UIViewController()
        let detail = UIViewController()
        XCTAssertTrue(tab.showDiscussion(resizedChat))
        let nestedNavigation = try XCTUnwrap(resizedChat.navigationController)
        nestedNavigation.pushViewController(detail, animated: false)
        window.frame = CGRect(x: 0, y: 0, width: 402, height: 874)
        window.layoutIfNeeded()
        try await waitUntil { navigationController.topViewController === detail }
        XCTAssertEqual(navigationController.viewControllers, [tab, resizedChat, detail])
        XCTAssertNil(resizedChat.navigationItem.leftBarButtonItem)
        navigationController.popToRootViewController(animated: false)
        XCTAssertTrue(navigationController.topViewController === tab)
        XCTAssertFalse(tab.showDiscussion(UIViewController()))
    }

    /// A split view's sidebar standing over the tab's leading side, as on an iPad in portrait, leaves the feed too
    /// little room for the column: the discussion is pushed over it instead. With room enough beside the sidebar, as
    /// in landscape, the column takes its share of what shows.
    @available(iOS 17.0, *)
    func testASidebarOverTheTabLeavesNoRoomForTheDiscussionColumnInPortrait() throws {
        let name = "AgentNewsTabTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let threads = AgentThreadListModel(
            client: NewsTabThreadsClient(),
            newsClient: ThreadListNewsClient(items: []),
            readState: AgentNewsReadState(userDefaults: defaults)
        )
        let tab = AgentNewsTabVC(threads: threads)
        let navigationController = UINavigationController(rootViewController: tab)
        navigationController.traitOverrides.horizontalSizeClass = .regular
        navigationController.additionalSafeAreaInsets.left = 320
        let window = makeKeyWindow(showing: navigationController)
        defer { window.isHidden = true }
        window.frame = CGRect(x: 0, y: 0, width: 834, height: 1194)
        window.layoutIfNeeded()

        XCTAssertFalse(tab.showDiscussion(UIViewController()))

        window.frame = CGRect(x: 0, y: 0, width: 1194, height: 834)
        window.layoutIfNeeded()

        XCTAssertTrue(tab.showDiscussion(UIViewController()))
        window.layoutIfNeeded()
        // 42% of the 874 points beside the sidebar
        XCTAssertEqual(tab.discussionColumnWidth, 367, accuracy: 0.5)
    }

    /// A drag of the column's edge resizes the column and the feed beside it, as an iPad's sidebar is resized, as far
    /// as each keeps a phone's width. The column keeps the share of the tab the drag chose as the sidebar beside the
    /// tab hides, and when it opens again.
    @available(iOS 17.0, *)
    func testADragOfTheDiscussionColumnsEdgeResizesItAndTheFeed() throws {
        let name = "AgentNewsTabTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let threads = AgentThreadListModel(
            client: NewsTabThreadsClient(),
            newsClient: ThreadListNewsClient(items: []),
            readState: AgentNewsReadState(userDefaults: defaults)
        )
        let tab = AgentNewsTabVC(threads: threads)
        let navigationController = UINavigationController(rootViewController: tab)
        navigationController.traitOverrides.horizontalSizeClass = .regular
        navigationController.additionalSafeAreaInsets.left = 320
        let window = makeKeyWindow(showing: navigationController)
        defer { window.isHidden = true }
        window.frame = CGRect(x: 0, y: 0, width: 1194, height: 834)
        window.layoutIfNeeded()
        XCTAssertTrue(tab.showDiscussion(UIViewController()))
        window.layoutIfNeeded()
        XCTAssertNotNil(
            findDescendants(of: tab.view).first { $0.accessibilityIdentifier == "AgentNewsDiscussionColumnResizeHandle" }
        )

        tab.resizeDiscussionColumn(toProposedWidth: 437)
        window.layoutIfNeeded()
        XCTAssertEqual(tab.discussionColumnWidth, 437, accuracy: 0.5)
        let feedView = try XCTUnwrap(tab.feed?.view)
        XCTAssertEqual(feedView.frame.maxX, tab.view.bounds.maxX - 437, accuracy: 0.5)

        // The feed keeps 360 of the 874 points beside the sidebar, and the column its own 360
        tab.resizeDiscussionColumn(toProposedWidth: 700)
        XCTAssertEqual(tab.discussionColumnWidth, 514, accuracy: 0.5)
        tab.resizeDiscussionColumn(toProposedWidth: 200)
        XCTAssertEqual(tab.discussionColumnWidth, 360, accuracy: 0.5)

        // Half of what shows, with the sidebar and without it
        tab.resizeDiscussionColumn(toProposedWidth: 437)
        navigationController.additionalSafeAreaInsets.left = 0
        window.layoutIfNeeded()
        XCTAssertEqual(tab.discussionColumnWidth, 597, accuracy: 0.5)

        tab.closeDiscussion(animated: false)
        XCTAssertTrue(tab.showDiscussion(UIViewController()))
        window.layoutIfNeeded()
        XCTAssertEqual(tab.discussionColumnWidth, 597, accuracy: 0.5)
    }

    private func waitUntil(_ condition: () -> Bool) async throws {
        for _ in 0..<300 {
            if condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        throw AgentTestTimeout()
    }
}

@MainActor
private final class NewsTabThreadsClient: AgentThreadListClient {
    func listThreads(cursor: String?, limit: Int?, query: String?) async throws -> ApiAgentV2ThreadListResponse {
        let json = #"{"protocolVersion":4,"threads":[]}"#
        return try JSONDecoder().decode(ApiAgentV2ThreadListResponse.self, from: Data(json.utf8))
    }

    func cachedThreads() async -> [ApiAgentV2ThreadListItem]? { nil }

    func updateThread(id: String, update: ApiAgentV2ThreadUpdate) async throws -> ApiAgentV2ThreadUpdateResponse {
        throw AgentTestTimeout()
    }

    func deleteThread(id: String) async throws -> ApiAgentV2ThreadDeleteResponse {
        throw AgentTestTimeout()
    }
}
