import XCTest
import UIKit
@testable import UIAgent
import UIComponents
import WalletContext
import WalletCore
import WalletResources

/// The News feed behaves as the Agent's chats do, through the chat's own code
@MainActor
final class AgentNewsFeedParityTests: XCTestCase {
    override class func setUp() {
        super.setUp()
        _ = WalletResourcesBundle.bundle.load()
    }

    /// A tap on the current tab goes to the latest news at the feed's top, as a chat goes to its latest message
    func testTabTapGoesToTheLatestNews() async throws {
        let feed = try await makeFeed(count: 20)
        let collectionView = feed.controller.collectionView
        collectionView.contentOffset.y = feed.controller.maxContentOffsetY
        try await feed.waitForStableLayout()
        XCTAssertFalse(feed.controller.isNearBottom())
        feed.controller.scrollToTop(animated: false)
        XCTAssertEqual(collectionView.contentOffset.y, feed.controller.topContentOffsetY, accuracy: 1)
        XCTAssertTrue(feed.controller.isNearBottom())
    }

    /// A drag that starts on a button scrolls a chat as it scrolls the feed: both lists are the same list view
    func testDragFromAButtonScrollsChatsAndTheFeed() async throws {
        let feed = try await makeFeed(count: 3)
        let chat = AgentTestChat(messages: [AgentMessage(role: .assistant, text: "An answer", isStreaming: false)])
        defer { chat.close() }
        chat.layout()
        for list in [feed.controller.collectionView, chat.collectionView] {
            XCTAssertFalse(list.delaysContentTouches)
            XCTAssertTrue(list.touchesShouldCancel(in: UIButton()))
            XCTAssertTrue(list.touchesShouldCancel(in: AgentSuggestionButton()))
        }
    }

    /// A chat keeps its spinner under its header while it loads older messages
    func testChatShowsItsSpinnerWhileLoadingOlderMessages() throws {
        let chat = AgentTestChat(messages: [AgentMessage(role: .assistant, text: "An answer", isStreaming: false)])
        defer { chat.close() }
        chat.layout()
        let chatSpinner = try XCTUnwrap(findDescendants(of: chat.controller.view).compactMap { $0 as? AgentLoadingOlderIndicator }.first)
        XCTAssertFalse(chatSpinner.isAnimating)
        chat.backend.isLoadingOlderMessages = true
        chat.controller.agentModelDidUpdateState()
        XCTAssertTrue(chatSpinner.isAnimating)
        chat.backend.isLoadingOlderMessages = false
        chat.controller.agentModelDidUpdateState()
        XCTAssertFalse(chatSpinner.isAnimating)
    }

    /// A refresh that fails with news shown keeps them and heads the feed, at its newest end, with a chat's failure line
    /// and Retry, as a chat that fails to reload ends with it; with nothing to show the failure stands in the middle
    func testFailedRefreshWithNewsShownEndsTheFeedWithAChatsFailureLine() async throws {
        let feed = try await makeFeed(count: 3)
        let errorView = try XCTUnwrap(findDescendants(of: feed.controller.view).compactMap { $0 as? AgentLoadErrorView }.first)
        feed.client.firstPageError = URLError(.notConnectedToInternet)
        await feed.model.refresh()
        try await feed.waitForStableLayout()
        XCTAssertTrue(errorView.isHidden)
        let list = feed.controller.collectionView
        let newestIndexPath = IndexPath(item: 0, section: 0)
        let line = try XCTUnwrap(list.cellForItem(at: newestIndexPath) as? AgentSystemMessageCell)
        let caption = try XCTUnwrap(findDescendants(of: line).compactMap { $0 as? UITextView }.first { !$0.isHidden })
        XCTAssertTrue(caption.text.hasPrefix(AgentV2Copy.loadError(.networkError)), caption.text)
        XCTAssertTrue(caption.text.hasSuffix(lang("Retry")), caption.text)
        XCTAssertTrue(feed.controller.isNearBottom())
        XCTAssertEqual(list.visibleCells.filter { $0 is AgentNewsStreamCell }.count, 3)
        XCTAssertEqual(try XCTUnwrap(line.contextMenuConfigurationProvider?()).style.horizontalAlignment, .center)

        // Retry refreshes, and the line goes with the failure
        let retryURL = try XCTUnwrap(URL(string: "agent-control:retry-load"))
        _ = line.textView(caption, shouldInteractWith: retryURL, in: NSRange(location: 0, length: 1))
        try await feed.waitUntil { !feed.model.isLoading && feed.model.error == nil }
        try await feed.waitForStableLayout()
        XCTAssertFalse(list.visibleCells.contains { $0 is AgentSystemMessageCell && list.indexPath(for: $0) == newestIndexPath })
    }

    func makeFeed(
        count: Int,
        size: CGSize = CGSize(width: 402, height: 874),
        safeAreaBottom: CGFloat = 0
    ) async throws -> TestFeed {
        let items = (1...count).map { makeNewsItem($0, isLong: true) }
        let feed = TestFeed(page: .init(locale: "en", items: items.reversed()), safeAreaBottom: safeAreaBottom, size: size)
        addTeardownBlock { feed.close() }
        try await feed.waitUntil {
            !feed.model.isLoading && !feed.controller.isScrollToBottomButtonHeld
                && feed.controller.collectionView.visibleCells.contains { $0 is AgentNewsStreamCell }
        }
        try await feed.waitForStableLayout()
        return feed
    }
}

/// The News feed in a key window, over a client that serves `page`
@MainActor
final class TestFeed {
    final class Client: AgentNewsFeedClient {
        var page: ApiAgentV2NewsFeedPage
        var older: ApiAgentV2NewsFeedPage?
        /// Fails the next first-page request
        var firstPageError: Error?
        /// How long an older page takes to come
        var olderDelay: Duration?
        var beforeOlderPage: (() async -> Void)?
        /// How many times the feed asked for an older page
        var olderRequestCount = 0

        init(page: ApiAgentV2NewsFeedPage) {
            self.page = page
        }

        func getNewsFeed(lang: String, cursor: String?, schedule: AgentNewsDigestSchedule, view: ApiAgentV2NewsFeedView = .all) async throws -> ApiAgentV2NewsFeedPage {
            guard cursor != nil else {
                if let firstPageError {
                    self.firstPageError = nil
                    throw firstPageError
                }
                return page
            }
            olderRequestCount += 1
            await beforeOlderPage?()
            if let olderDelay {
                try await Task.sleep(for: olderDelay)
            }
            return older ?? .init(locale: page.locale, items: [])
        }
    }

    let client: Client
    let model: AgentNewsFeedModel
    let controller: AgentNewsFeedVC
    let window: UIWindow
    private let defaultsName = "TestFeed-\(UUID().uuidString)"

    init(
        page: ApiAgentV2NewsFeedPage,
        readThrough: ApiAgentV2NewsFeedItem? = nil,
        safeAreaBottom: CGFloat = 0,
        size: CGSize = CGSize(width: 402, height: 874)
    ) {
        client = Client(page: page)
        let readState = AgentNewsReadState(userDefaults: UserDefaults(suiteName: defaultsName)!)
        if let readThrough {
            readState.markRead(items: [readThrough])
        }
        model = AgentNewsFeedModel(client: client, readState: readState)
        controller = AgentNewsFeedVC(model: model)
        let navigation = UINavigationController(rootViewController: controller)
        navigation.additionalSafeAreaInsets.bottom = safeAreaBottom
        window = UIWindow(frame: CGRect(origin: .zero, size: size))
        window.rootViewController = navigation
        window.makeKeyAndVisible()
        window.layoutIfNeeded()
    }

    func close() {
        window.rootViewController = nil
        window.isHidden = true
        UserDefaults(suiteName: defaultsName)?.removePersistentDomain(forName: defaultsName)
    }

    func layout() {
        window.layoutIfNeeded()
        controller.view.layoutIfNeeded()
        controller.collectionView.layoutIfNeeded()
    }

    /// Waits until the list's offset and content stay put for 20 frames, as the posts settle their heights
    func waitForStableLayout() async throws {
        var state: [CGFloat] = []
        var stableSamples = 0
        for _ in 0..<600 {
            try await Task.sleep(for: .milliseconds(16))
            layout()
            let collectionView = controller.collectionView
            let nextState = [
                collectionView.contentOffset.y,
                collectionView.collectionViewLayout.collectionViewContentSize.height,
                collectionView.adjustedContentInset.bottom,
            ]
            stableSamples = nextState == state ? stableSamples + 1 : 0
            state = nextState
            if stableSamples >= 20 { return }
        }
        throw AgentTestTimeout()
    }

    func waitUntil(_ condition: () -> Bool) async throws {
        for _ in 0..<300 {
            layout()
            if condition() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        throw AgentTestTimeout()
    }
}

func makeNewsItem(_ id: Int, isLong: Bool = false, imageURL: String? = nil) -> ApiAgentV2NewsFeedItem {
    ApiAgentV2NewsFeedItem(
        eventId: id,
        deliveredAt: String(format: "2026-10-20T10:%02d:00Z", id % 60),
        headline: "Headline \(id)",
        body: isLong ? Array(repeating: "News **market** text.", count: 6).joined(separator: "\n") : "News body \(id).",
        imageUrl: imageURL,
        sources: [.init(name: "Source", url: "https://example.com/\(id)")]
    )
}
