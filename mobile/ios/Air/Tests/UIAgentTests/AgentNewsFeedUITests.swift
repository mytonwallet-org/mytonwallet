import ContextMenuKit
import XCTest
import UIKit
@testable import UIAgent
import UIComponents
import WalletContext
@testable import WalletCore
import WalletResources
import Kingfisher

@MainActor
final class AgentNewsFeedUITests: XCTestCase {

    func testCopyAndShareTextIncludesPlainBodyAndFirstSource() {
        let item = ApiAgentV2NewsFeedItem(
            eventId: 1,
            deliveredAt: "2026-10-20T10:30:00Z",
            headline: "Headline",
            body: "A **bold** word.\nSecond paragraph.",
            sources: [.init(url: "https://example.com/first"), .init(url: "https://example.com/second")]
        )
        XCTAssertEqual(AgentNewsFeedVC.copyText(for: item), "Headline\n\nA bold word.\nSecond paragraph.\n\nhttps://example.com/first")
        XCTAssertEqual(AgentNewsFeedVC.copyText(for: makeItem(2)), "Headline 2\n\nNews body 2.")
    }

    func testNewsButtonPushesWithPageLocaleIgnoresRepeatedTapsAndUpdatesOlderCard() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = NewsFeedUIClient(first: .success(.init(locale: "pt", items: [makeItem(3)], nextCursor: "older")))
        client.older = .init(locale: "pt", items: [makeItem(1)])
        var threads: [String: ApiAgentV2ThreadSummary] = [:]
        let model = AgentNewsFeedModel(
            client: client,
            readState: AgentNewsReadState(userDefaults: makeDefaults()),
            language: { "pt-BR" },
            findThread: { threads[$0] }
        )
        await model.refresh()
        await model.loadMore()
        var requests: [(eventId: Int, locale: String)] = []
        var completions: [(ApiAgentV2ThreadSummary) -> Void] = []
        var chats: [UIViewController] = []
        let preloader = AgentPreloader(client: FakeAgentV2Client())
        defer { preloader.setWalletReady(false) }
        let controller = AgentNewsFeedVC(model: model, preloader: preloader, makeNewsChatViewController: { item, locale, completion in
            requests.append((item.eventId, locale))
            XCTAssertEqual(item, model.items.first { $0.eventId == item.eventId })
            completions.append(completion)
            let chat = UIViewController()
            chats.append(chat)
            return chat
        })
        let window = present(controller)
        defer { window.isHidden = true }
        let navigationController = try XCTUnwrap(controller.navigationController)
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        try await waitUntil { !model.isLoading && collection.visibleCells.contains { $0 is AgentNewsStreamCell } }
        collection.setContentOffset(CGPoint(x: 0, y: -collection.adjustedContentInset.top), animated: false)
        collection.layoutIfNeeded()
        let cell = try XCTUnwrap(
            collection.visibleCells.first { $0.accessibilityIdentifier == "AgentNewsStreamItem-1" }
        )
        let button = try self.button("AgentNewsDiscussion-1", in: cell)

        button.sendActions(for: .touchUpInside)
        button.sendActions(for: .touchUpInside)

        let request = try XCTUnwrap(requests.first)
        let completion = try XCTUnwrap(completions.first)
        XCTAssertEqual(requests.count, 1)
        XCTAssertEqual(request.eventId, 1)
        XCTAssertEqual(request.locale, "pt")
        XCTAssertEqual(navigationController.viewControllers.count, 2)
        XCTAssertTrue(navigationController.topViewController === chats.first)
        // The user has written in the discussion after its post, so the card offers to continue it
        let thread = try JSONDecoder().decode(ApiAgentV2ThreadSummary.self, from: Data("""
        {"id":"news-thread","revision":1,"createdAt":"2026-10-20T12:00:00Z","updatedAt":"2026-10-20T12:00:00Z",
         "lastActivityAt":"2026-10-20T12:00:00Z","messageCount":2,"icon":"📰"}
        """.utf8))
        threads[thread.id] = thread
        completion(thread)
        XCTAssertEqual(model.items.first?.discussion, .init(threadId: "news-thread", icon: "📰"))
        try await waitUntil { navigationController.transitionCoordinator == nil }
        navigationController.popViewController(animated: false)
        try await waitUntil {
            window.layoutIfNeeded()
            return navigationController.topViewController === controller && !model.isLoading
                && collection.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamItem-1" }
        }
        let updatedCell = try XCTUnwrap(
            collection.visibleCells.first { $0.accessibilityIdentifier == "AgentNewsStreamItem-1" }
        )
        let updatedButton = try self.button("AgentNewsDiscussion-1", in: updatedCell)
        try await waitUntil {
            updatedButton.accessibilityLabel == L10n.agentNewsContinueDiscussionAccessibility(headline: "Headline 1")
        }
        XCTAssertTrue(descendants(updatedButton).compactMap { $0 as? UILabel }.contains { $0.text == lang("$agent_news_continue_discussion") })
        XCTAssertEqual(model.items.first?.discussion?.threadId, "news-thread")

        WalletCoreData.notify(event: .agentThreadDeleted(threadId: "news-thread"))
        try await waitUntil { model.items.first?.discussion == nil }
        try await waitUntil {
            window.layoutIfNeeded()
            return navigationController.topViewController === controller && !model.isLoading
                && collection.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamItem-1" }
        }
        let resetCell = try XCTUnwrap(
            collection.visibleCells.first { $0.accessibilityIdentifier == "AgentNewsStreamItem-1" }
        )
        let resetButton = try self.button("AgentNewsDiscussion-1", in: resetCell)
        try await waitUntil {
            resetButton.accessibilityLabel == "\(lang("$agent_news_discuss")), Headline 1"
        }
        XCTAssertTrue(descendants(resetButton).compactMap { $0 as? UILabel }.contains { $0.text == lang("$agent_news_discuss") })
        // The thread avatar with the discussion's emoji gives way to the Agent's mark
        let avatar = try XCTUnwrap(descendants(resetButton).compactMap { $0 as? AgentThreadAvatarView }.first)
        XCTAssertTrue(avatar.isHidden)
    }

    func testNewsDiscussionPushKeepsTheNeighborVisibleWhileTheScreensMove() async throws {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
            throw XCTSkip("The news transition requires an application host with a window scene")
        }
        try XCTSkipIf(UIAccessibility.isReduceMotionEnabled, "The card stays in place with Reduce Motion")
        _ = WalletResourcesBundle.bundle.load()
        let imageKey = "https://example.invalid/news-neighbor-\(UUID().uuidString).png"
        let orangeImage = UIGraphicsImageRenderer(size: CGSize(width: 16, height: 9)).image { context in
            UIColor.orange.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 16, height: 9))
        }
        try await ImageCache.default.store(orangeImage, forKey: imageKey, toDisk: false)
        defer { ImageCache.default.removeImage(forKey: imageKey, fromDisk: false, completionHandler: nil) }
        let discussed = ApiAgentV2NewsFeedItem(
            eventId: 1, deliveredAt: "2026-10-20T10:00:00Z", headline: "The discussed news",
            body: String(repeating: "The news remains in place while its discussion opens. ", count: 14)
        )
        let neighbor = ApiAgentV2NewsFeedItem(
            eventId: 2, deliveredAt: "2026-10-20T10:01:00Z", headline: "The orange neighboring news",
            body: String(repeating: "The next post remains visible until the discussion covers it. ", count: 12),
            imageUrl: imageKey
        )
        let model = AgentNewsFeedModel(
            client: NewsFeedUIClient(first: .success(.init(locale: "en", items: [neighbor, discussed]))),
            readState: AgentNewsReadState(userDefaults: makeDefaults())
        )
        await model.refresh()
        let preloader = AgentPreloader(client: FakeAgentV2Client())
        var clients: [FakeAgentV2Client] = []
        var chats: [AgentVC] = []
        let feed = AgentNewsFeedVC(model: model, preloader: preloader, makeNewsChatViewController: { item, locale, _ in
            let client = FakeAgentV2Client()
            client.blocksThreadCreation = true
            clients.append(client)
            let chat = AgentVC(model: AgentV2Model(client: client, news: item, locale: locale) { _ in })
            chats.append(chat)
            return chat
        })
        let navigation = WNavigationController(rootViewController: feed)
        let previousKeyWindow = scene.windows.first(where: \.isKeyWindow)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 402, height: 874)
        window.overrideUserInterfaceStyle = .light
        window.rootViewController = navigation
        window.makeKeyAndVisible()
        defer {
            window.isHidden = true
            navigation.setViewControllers([], animated: false)
            chats.forEach { ($0.model as? AgentV2Model)?.stop() }
            clients.forEach { $0.resumeThreadCreation() }
            preloader.setWalletReady(false)
            previousKeyWindow?.makeKey()
        }
        let collection = try XCTUnwrap(descendants(feed.view).compactMap { $0 as? UICollectionView }.first)
        for attempt in 0..<3 {
            try await waitUntil {
                window.layoutIfNeeded()
                return !model.isLoading && navigation.transitionCoordinator == nil
                    && collection.numberOfItems(inSection: 0) >= 2
            }
            collection.setContentOffset(CGPoint(x: 0, y: -collection.adjustedContentInset.top), animated: false)
            collection.layoutIfNeeded()
            let card = try XCTUnwrap(collection.visibleCells.compactMap { $0 as? AgentNewsStreamCell }.first {
                $0.accessibilityIdentifier == "AgentNewsStreamItem-1"
            })
            let cardBottom = card.convert(card.bounds, to: window).maxY
            collection.setContentOffset(CGPoint(x: 0, y: collection.contentOffset.y + cardBottom - 340), animated: false)
            collection.layoutIfNeeded()
            let nextCard = try XCTUnwrap(collection.visibleCells.compactMap { $0 as? AgentNewsStreamCell }.first {
                $0.accessibilityIdentifier == "AgentNewsStreamItem-2"
            })
            try await waitUntil { nextCard.pictureView.image != nil }
            try await Task.sleep(for: .milliseconds(350))
            XCTAssertTrue(nextCard.convert(nextCard.bounds, to: window).intersects(window.bounds))

            let button = try XCTUnwrap(descendants(card).compactMap { $0 as? UIButton }.first)
            let action = try XCTUnwrap(button.actions(forTarget: card, forControlEvent: .touchUpInside)?.first)
            card.perform(NSSelectorFromString(action), with: button)
            let chat = try XCTUnwrap(chats.last)
            XCTAssertTrue(navigation.topViewController === chat)
            XCTAssertNotNil(chat.newsPostArrival)
            var movingSamples = 0
            // No synchronous hierarchy capture here: simctl records the actual committed frames, including
            // any intermediate composition before UIKit installs the push animation.
            for _ in 0..<50 {
                if let layer = chat.view.layer.presentation(), let windowLayer = window.layer.presentation() {
                    let x = layer.convert(layer.bounds, to: windowLayer).minX
                    if x > 1 && x < window.bounds.width - 1 {
                        movingSamples += 1
                        XCTAssertEqual(nextCard.avatarView.alpha, 1, "Neighbor hidden during push \(attempt)")
                        XCTAssertFalse(nextCard.isHidden)
                        XCTAssertTrue(nextCard.window === window)
                    }
                }
                try await Task.sleep(for: .milliseconds(10))
            }
            XCTAssertGreaterThan(movingSamples, 2, "Observe the actual sliding screens, not just the settled chat")
            try await waitUntil { navigation.transitionCoordinator == nil && chat.newsPostArrival == nil }
            navigation.popViewController(animated: true)
            try await waitUntil { navigation.transitionCoordinator == nil && navigation.topViewController === feed }
            XCTAssertEqual(card.avatarView.alpha, 1)
            clients.last?.resumeThreadCreation()
        }
    }

    func testSourceLinksOnlyDispatchAllowedAppScreensToDeeplinkHandler() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let oldDelegate = WalletContextManager.delegate
        let delegate = NewsFeedLinkDelegate()
        WalletContextManager.delegate = delegate
        defer { WalletContextManager.delegate = oldDelegate }
        let cases: [(String, String)] = [
            ("\(SELF_PROTOCOL)transfer?amount=1", "unsupported"),
            (SELF_PROTOCOL, "unsupported"),
            ("ton://transfer/EQaddress?amount=1", "unsupported"),
            ("tc://connect", "unsupported"),
            ("https://user:password@example.com/article", "unsupported"),
            ("https://example.com/article", "browser"),
            ("https://x.com/ton_blockchain/status/123?s=20", "external"),
            ("https://www.x.com/ton_blockchain/status/123", "external"),
            ("https://redirect.x.com/", "external"),
            ("https://twitter.com/ton_blockchain/status/123", "external"),
            ("http://mobile.twitter.com/ton_blockchain/status/123", "external"),
            ("https://X.COM/ton_blockchain/status/123", "external"),
            ("https://notx.com/article", "browser"),
            ("https://x.com.example.com/article", "browser"),
            ("https://twitter.com.example.com/article", "browser"),
            ("https://example.com/article?source=https://x.com", "browser"),
            ("https://user:password@x.com/article", "unsupported"),
            ("twitter://status?id=123", "unsupported"),
            ("javascript:alert(1)", "unsupported"),
            ("http://example.com/article", "browser"),
            ("\(SHORT_UNIVERSAL_URL)transfer?amount=1", "browser"),
            ("https://t.me/news/123", "external"),
            ("tg://resolve?domain=news", "external"),
            ("\(SELF_PROTOCOL)settings/appearance", "screen")
        ]
        for (rawURL, expected) in cases {
            let url = try XCTUnwrap(URL(string: rawURL))
            let item = ApiAgentV2NewsFeedItem(
                eventId: 1,
                deliveredAt: "2026-10-20T10:30:00Z",
                headline: "News",
                body: "Body",
                sources: [.init(url: rawURL)]
            )
            let client = NewsFeedUIClient(first: .success(.init(locale: "en", items: [item])))
            let model = AgentNewsFeedModel(client: client, readState: AgentNewsReadState(userDefaults: makeDefaults()))
            var browserURLs: [URL] = []
            var externalUrls: [URL] = []
            var errors: [DisplayError] = []
            let controller = AgentNewsFeedVC(
                model: model,
                openInBrowser: { browserURLs.append($0) },
                openExternalUrl: { externalUrls.append($0) },
                showLinkError: { errors.append($0) }
            )
            let window = present(controller)
            defer { window.isHidden = true }
            let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
            try await waitUntil {
                window.layoutIfNeeded()
                return collection.visibleCells.contains { $0 is AgentNewsStreamCell }
            }
            let cell = try XCTUnwrap(collection.visibleCells.compactMap { $0 as? AgentNewsStreamCell }.first)
            delegate.openedURLs = []
            guard let menu = cell.sourcesMenuConfigurationProvider?() else {
                // A source the app can't open isn't offered
                XCTAssertEqual(expected, "unsupported", rawURL)
                continue
            }
            guard case .action(let source)? = menu.rootPage.items.first else { return XCTFail(rawURL) }
            source.handler?()

            XCTAssertEqual(delegate.openedURLs, expected == "screen" ? [url] : [], rawURL)
            XCTAssertEqual(browserURLs, expected == "browser" ? [url] : [], rawURL)
            XCTAssertEqual(externalUrls, expected == "external" ? [url] : [], rawURL)
            XCTAssertEqual(errors.map(\.text), expected == "unsupported" ? [lang("Unsupported link")] : [], rawURL)
        }
    }

    func testVisibleFeedRefreshesOnForegroundAndHiddenFeedDoesNot() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = NewsFeedUIClient(first: .success(.init(locale: "en", items: [makeItem(1)])))
        let model = AgentNewsFeedModel(client: client, readState: AgentNewsReadState(userDefaults: makeDefaults()))
        let controller = AgentNewsFeedVC(model: model)
        controller.loadViewIfNeeded()
        controller.walletCore(event: .applicationWillEnterForeground)
        await Task.yield()
        XCTAssertTrue(client.cursors.isEmpty)

        controller.viewWillAppear(false)
        try await waitUntil { client.cursors.count == 1 && !model.isLoading }
        client.first = .success(.init(locale: "en", items: [makeItem(2), makeItem(1)]))
        WalletCoreData.notify(event: .applicationWillEnterForeground)
        try await waitUntil { client.cursors.count == 2 && model.items.count == 2 && !model.isLoading }
        XCTAssertEqual(client.cursors, [nil, nil])
        XCTAssertEqual(model.items.map(\.eventId), [1, 2])

        controller.viewWillDisappear(false)
        controller.walletCore(event: .applicationWillEnterForeground)
        for _ in 0..<10 { await Task.yield() }
        XCTAssertEqual(client.cursors.count, 2)
    }

    func testCachedPageShowsAtOnceAndAnEmptyFeedLoadsBehindTheSkeleton() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let page = ApiAgentV2NewsFeedPage(locale: "en", items: [makeItem(2), makeItem(1)])
        let cachedClient = NewsFeedUIClient(first: .success(page))
        let cached = AgentNewsFeedModel(
            client: cachedClient,
            readState: AgentNewsReadState(userDefaults: makeDefaults()),
            cachedPage: AgentNewsCachedPage(
                page: .init(locale: "en", items: page.items, nextCursor: "c"), language: "en",
                schedule: AgentNewsFeedModel(readState: AgentNewsReadState(userDefaults: makeDefaults())).currentDigestSchedule
            )
        )
        XCTAssertEqual(cached.items.map(\.eventId), [1, 2])
        XCTAssertEqual(cached.locale, "en")
        await cached.prefetchTask?.value
        let cachedController = AgentNewsFeedVC(model: cached)
        let cachedWindow = present(cachedController)
        defer { cachedWindow.isHidden = true }
        let cachedCollection = try XCTUnwrap(descendants(cachedController.view).compactMap { $0 as? UICollectionView }.first)
        cachedCollection.layoutIfNeeded()
        XCTAssertTrue(cachedCollection.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamItem-2" })
        XCTAssertTrue(try XCTUnwrap(descendants(cachedController.view).compactMap { $0 as? AgentMessagesSkeletonView }.first).isHidden)
        try await waitUntil { cachedClient.cursors.contains(nil) && !cached.isLoading }
        XCTAssertEqual(cachedClient.cursors, [nil])

        let model = AgentNewsFeedModel(
            client: NewsFeedUIClient(first: .success(page)),
            readState: AgentNewsReadState(userDefaults: makeDefaults())
        )
        let controller = AgentNewsFeedVC(model: model)
        let window = present(controller)
        defer { window.isHidden = true }
        let skeleton = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentMessagesSkeletonView }.first)
        XCTAssertFalse(skeleton.isHidden)
        XCTAssertFalse(descendants(controller.view).contains { ($0 as? UIActivityIndicatorView)?.isAnimating == true })
        try await waitUntil { model.items.count == 2 && skeleton.isHidden }
    }

    /// While the feed of posts loads, its skeleton shows posts from the top, where the first post comes under the header
    /// and its day's line, rather than the cards' bubbles from the bottom
    func testThePostsSkeletonShowsPostsFromTheTop() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let model = AgentNewsFeedModel(
            client: NewsFeedUIClient(first: .success(.init(locale: "en", items: [makeItem(1)]))),
            readState: AgentNewsReadState(userDefaults: makeDefaults())
        )
        let controller = AgentNewsFeedVC(model: model)
        let window = present(controller)
        defer { window.isHidden = true }
        let skeleton = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentMessagesSkeletonView }.first)
        XCTAssertFalse(skeleton.isHidden)
        controller.view.layoutIfNeeded()
        XCTAssertFalse(descendants(skeleton).contains { $0 is AgentBubbleBackgroundView && !$0.isHidden })
        let first = try XCTUnwrap(skeleton.placeholdersInWindow().first)
        let collection = controller.collectionView
        try await waitUntil { model.items.count == 1 && skeleton.isHidden }
        collection.layoutIfNeeded()
        let post = try XCTUnwrap(collection.visibleCells.first { $0.accessibilityIdentifier == "AgentNewsStreamItem-1" })
        XCTAssertEqual(first.frame.minY, post.convert(post.bounds, to: nil).minY, accuracy: 0.5)
    }

    func testConnectionErrorsUseOfflineCopyWithoutMaskingServerErrors() {
        let offlineText = lang("No internet connection. Please check your connection and try again.")
        for error: Error in [URLError(.notConnectedToInternet), URLError(.networkConnectionLost), ApiAgentV2MutationError(code: .networkError, retryable: true)] {
            XCTAssertEqual(AgentNewsFeedVC.errorText(error), offlineText)
            XCTAssertEqual(AgentV2Copy.displayError(error)?.text, offlineText)
        }
        XCTAssertEqual(AgentNewsFeedVC.errorText(ApiAgentV2MutationError(code: .internalError, retryable: true)), lang("$agent_error_generic"))
        XCTAssertEqual(AgentNewsFeedVC.errorText(ApiAgentV2MutationError(code: .newsUnavailable, retryable: true)), lang("$agent_news_unavailable"))
        XCTAssertEqual(AgentNewsFeedVC.errorText(URLError(.badServerResponse)), lang("$agent_error_generic"))
        XCTAssertNil(AgentV2Copy.displayError(CancellationError()))
    }

    func testInitialNewsUnavailableOffersRetryAndRecovers() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = NewsFeedUIClient(first: .failure(SdkError.apiReturnedError(error: "news_unavailable", data: nil)))
        let model = AgentNewsFeedModel(client: client, readState: AgentNewsReadState(userDefaults: makeDefaults()))
        let controller = AgentNewsFeedVC(model: model)
        let window = present(controller)
        defer { window.isHidden = true }
        try await waitUntil { model.error != nil }
        let errorView = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentLoadErrorView }.first)
        XCTAssertEqual(errorView.label.text, lang("$agent_news_unavailable"))
        let retry = errorView.retryButton
        XCTAssertFalse(retry.superview?.isHidden == true)
        client.first = .success(.init(locale: "en", items: [makeItem(1)]))
        let action = try XCTUnwrap(retry.actions(forTarget: errorView, forControlEvent: .touchUpInside)?.first)
        errorView.perform(NSSelectorFromString(action), with: retry)
        try await waitUntil { model.items.count == 1 && !model.isLoading }
        XCTAssertNil(model.error)
        XCTAssertTrue(retry.superview?.isHidden == true)
        XCTAssertEqual(client.cursors.count, 2)
        XCTAssertEqual(AgentNewsFeedVC.errorText(SdkError.unexpected(message: "Failure")), lang("$agent_error_generic"))
    }

    func testNewsRetryKeepsErrorVisibleUntilTheRequestFinishes() async throws {
        try await checkRetryTransition(view: .all)
    }

    func testDigestsRetryKeepsErrorVisibleUntilTheRequestFinishes() async throws {
        try await checkRetryTransition(view: .digests)
    }

    /// A feed that loads without news says so in the middle of its column, without Retry, in place of its placeholder,
    /// and keeps saying so while it reads the news again, until they come
    func testEmptyFeedSaysSoUntilNewsArrive() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = NewsFeedUIClient(first: .success(.init(locale: "en", items: [])))
        let model = AgentNewsFeedModel(client: client, readState: AgentNewsReadState(userDefaults: makeDefaults()))
        let controller = AgentNewsFeedVC(model: model)
        let window = present(controller)
        defer { window.isHidden = true }
        let skeleton = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentMessagesSkeletonView }.first)
        let message = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentLoadErrorView }.first)
        try await waitUntil { model.hasLoaded && !model.isLoading }
        window.layoutIfNeeded()
        XCTAssertFalse(skeleton.isShowing)
        XCTAssertFalse(message.isHidden)
        XCTAssertEqual(message.label.text, lang("$agent_news_empty"))
        XCTAssertTrue(message.retryButton.isHidden)
        XCTAssertEqual(message.frame.midX, controller.collectionView.frame.midX, accuracy: 1)
        XCTAssertEqual(message.frame.midY, controller.collectionView.frame.midY, accuracy: 1)

        var page: CheckedContinuation<Void, Never>?
        client.beforeFirstPage = { await withCheckedContinuation { page = $0 } }
        client.first = .success(.init(locale: "en", items: [makeItem(1)]))
        WalletCoreData.notify(event: .applicationWillEnterForeground)
        try await waitUntil { model.isLoading && page != nil }
        XCTAssertFalse(skeleton.isShowing)
        XCTAssertFalse(message.isHidden)
        client.beforeFirstPage = nil
        page?.resume()
        try await waitUntil {
            window.layoutIfNeeded()
            return message.isHidden && controller.collectionView.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamItem-1" }
        }
        XCTAssertFalse(skeleton.isShowing)
        XCTAssertEqual(client.cursors, [nil, nil])
    }

    /// A digest's headline opens its news item's discussion over the feed, as the item's card does, or once it loads
    /// when the feed hasn't loaded the item. Discuss opens the digest's thread once the user has written there,
    /// otherwise a visit that starts it, also over the feed.
    func testDigestCardOpensItsNewsAndItsDiscussionOverTheFeed() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let started = try makeDigest(id: "en:2026-10-20T10:05:00.000Z", headlines: [1], discussion: "digest-thread")
        let fresh = try makeDigest(id: "en:2026-10-20T10:06:00.000Z", headlines: [1, 42])
        let threads = try ["digest-thread", "fresh-digest-thread"].map { id in
            try JSONDecoder().decode(ApiAgentV2ThreadSummary.self, from: Data("""
            {"id":"\(id)","revision":1,"createdAt":"2026-10-20T12:00:00Z","updatedAt":"2026-10-20T12:00:00Z",
             "lastActivityAt":"2026-10-20T12:00:00Z","messageCount":2}
            """.utf8))
        }
        let thread = threads[0]
        let model = AgentNewsFeedModel(
            client: NewsFeedUIClient(first: .success(.init(locale: "en", items: [makeItem(1)], digests: [started, fresh]))),
            readState: AgentNewsReadState(userDefaults: makeDefaults()),
            findThread: { id in threads.first { $0.id == id } }
        )
        var newsChats: [Int] = []
        var loadedNewsChats: [Int] = []
        var digestChats: [String] = []
        var onDigestThreadCreated: ((ApiAgentV2ThreadSummary) -> Void)?
        var chats: [UIViewController] = []
        func makeChat() -> UIViewController {
            let chat = UIViewController()
            chats.append(chat)
            return chat
        }
        let preloader = AgentPreloader(client: FakeAgentV2Client())
        defer { preloader.setWalletReady(false) }
        let controller = AgentNewsFeedVC(
            model: model, preloader: preloader,
            makeNewsChatViewController: { item, _, _ in
                newsChats.append(item.eventId)
                return makeChat()
            },
            loadNewsChatViewController: { eventId in
                loadedNewsChats.append(eventId)
                return makeChat()
            },
            makeDigestChatViewController: { digest, _, onThreadCreated in
                digestChats.append(digest.id)
                onDigestThreadCreated = onThreadCreated
                return makeChat()
            }
        )
        let navigationController = PushRecordingNavigationController(rootViewController: controller)
        let window = makeKeyWindow(showing: navigationController)
        defer { window.isHidden = true }
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        try await waitUntil { !model.isLoading && model.digests.count == 2 }

        /// Taps `identifier` on the card of `digest`, waits for the chat to be pushed onto the feed's own stack, and goes
        /// back
        func tap(_ identifier: String, on digest: ApiAgentV2NewsFeedDigest) async throws -> UIViewController {
            // The feed refreshes as it comes back from a chat
            try await waitUntil { !model.isLoading && collection.numberOfItems(inSection: 0) == 4 }
            let cell = try await revealCell("AgentNewsStreamDigest-\(digest.id)", in: collection)
            try button(identifier, in: cell).sendActions(for: .touchUpInside)
            try await waitUntil { navigationController.viewControllers.count == 2 }
            XCTAssertTrue(navigationController.viewControllers.first === controller)
            let chat = try XCTUnwrap(navigationController.topViewController)
            // The screens appear and disappear a turn after the stack changes, which lets the feed open the next chat
            try await waitUntil { chat.viewIfLoaded?.window != nil && controller.viewIfLoaded?.window == nil }
            navigationController.popViewController(animated: false)
            try await waitUntil { controller.viewIfLoaded?.window != nil && chat.viewIfLoaded?.window == nil }
            try await Task.sleep(for: .milliseconds(50))
            return chat
        }

        let loadedItemChat = try await tap("AgentNewsDigestHeadline-1", on: fresh)
        XCTAssertTrue(loadedItemChat === chats.last)
        XCTAssertEqual(newsChats, [1])
        let otherItemChat = try await tap("AgentNewsDigestHeadline-42", on: fresh)
        XCTAssertTrue(otherItemChat === chats.last)
        XCTAssertEqual(loadedNewsChats, [42])
        let digestChat = try await tap("AgentNewsDigestDiscussion-\(fresh.id)", on: fresh)
        XCTAssertTrue(digestChat === chats.last)
        XCTAssertEqual(digestChats, [fresh.id])

        let chat = try await tap("AgentNewsDigestDiscussion-\(started.id)", on: started)
        XCTAssertEqual(digestChats, [fresh.id])
        XCTAssertEqual(((chat as? AgentVC)?.model as? AgentV2Model)?.threadId, thread.id)

        // The thread the digest's first message creates becomes its discussion, which the next visit opens
        try XCTUnwrap(onDigestThreadCreated)(threads[1])
        XCTAssertEqual(model.digests.first { $0.id == fresh.id }?.discussion?.threadId, threads[1].id)
        // The fake client has no history for the thread, so the chat the feed keeps for it fails to load and the next
        // visit opens the chat list's copy of the thread
        try await waitUntil { preloader.model(threadId: threads[1].id) == nil }
        let createdChat = try await tap("AgentNewsDigestDiscussion-\(fresh.id)", on: fresh)
        XCTAssertEqual(digestChats, [fresh.id])
        XCTAssertEqual(((createdChat as? AgentVC)?.model as? AgentV2Model)?.threadId, threads[1].id)
    }

    /// The feed opened for a digest scrolls to its card once older pages bring it, and stops asking for pages once
    /// they reach back past the digest without it
    func testRequestedDigestScrollsIntoViewAfterOlderPagesAndTheSearchStops() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let digest = try makeDigest(id: "en:2026-10-20T10:01:30.000Z", headlines: [1])
        let client = NewsFeedUIClient(first: .success(.init(
            locale: "en", items: (5...9).reversed().map { makeItem($0, longBody: true) }, nextCursor: "older1"
        )))
        client.pagesByCursor = [
            "older1": .init(locale: "en", items: [makeItem(4, longBody: true), makeItem(3, longBody: true)], nextCursor: "older2"),
            // Posts older than the digest follow it, so the newest-first feed can bring it to the top
            "older2": .init(
                locale: "en",
                items: [makeItem(2, longBody: true), makeItem(1, longBody: true, day: 18)]
                    + (10...13).reversed().map { makeItem($0, longBody: true, day: 17) },
                nextCursor: "older3",
                digests: [digest]
            ),
        ]
        let model = AgentNewsFeedModel(client: client, readState: AgentNewsReadState(userDefaults: makeDefaults()), requestedDigestId: digest.id)
        let controller = AgentNewsFeedVC(model: model)
        let window = present(controller)
        defer { window.isHidden = true }
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        try await waitUntil {
            window.layoutIfNeeded()
            return collection.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamDigest-\(digest.id)" }
        }
        let card = try XCTUnwrap(collection.visibleCells.first { $0.accessibilityIdentifier == "AgentNewsStreamDigest-\(digest.id)" })
        XCTAssertEqual(card.frame.minY - collection.contentOffset.y, collection.adjustedContentInset.top, accuracy: 3)
        XCTAssertEqual(client.cursors, [nil, "older1", "older2"])

        // A digest the pages reach back past without bringing it leaves the feed at its latest news, at its top
        let missingDigest = try makeDigest(id: "en:2026-10-20T10:05:30.000Z", headlines: [5])
        let missingPage = ApiAgentV2NewsFeedPage(
            locale: "en", items: (1...9).reversed().map { makeItem($0, longBody: true, day: $0 == 1 ? 18 : 20) }, nextCursor: "older"
        )
        let missingClient = NewsFeedUIClient(first: .success(missingPage))
        let missing = AgentNewsFeedModel(
            client: missingClient,
            readState: AgentNewsReadState(userDefaults: makeDefaults()),
            requestedDigestId: missingDigest.id
        )
        let missingController = AgentNewsFeedVC(model: missing)
        let missingWindow = present(missingController)
        defer { missingWindow.isHidden = true }
        let missingCollection = try XCTUnwrap(descendants(missingController.view).compactMap { $0 as? UICollectionView }.first)
        try await waitUntil {
            missingWindow.layoutIfNeeded()
            return !missing.isLoading && missingCollection.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamItem-9" }
        }
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertFalse(missing.isLoadingMore)
        XCTAssertEqual(missing.items.count, 9)
        XCTAssertEqual(missing.nextCursor, "older")
        XCTAssertEqual(missingCollection.contentOffset.y, -missingCollection.adjustedContentInset.top, accuracy: 3)

        let previousRowCount = missingCollection.numberOfItems(inSection: 0)
        missingClient.first = .success(.init(locale: "en", items: missingPage.items, digests: [missingDigest]))
        await missing.refresh()
        try await waitUntil {
            missingWindow.layoutIfNeeded()
            return missingCollection.numberOfItems(inSection: 0) == previousRowCount + 1
        }
        try await Task.sleep(for: .milliseconds(100))
        missingWindow.layoutIfNeeded()
        XCTAssertTrue(missingCollection.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamItem-9" })
        XCTAssertFalse(missingCollection.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamDigest-\(missingDigest.id)" })

        let failedClient = NewsFeedUIClient(first: .success(.init(
            locale: "en", items: (5...9).reversed().map { makeItem($0, longBody: true) }, nextCursor: "older1"
        )))
        failedClient.beforeOlderPage = { throw NewsFeedUIError.unavailable }
        let failed = AgentNewsFeedModel(
            client: failedClient, readState: AgentNewsReadState(userDefaults: makeDefaults()), requestedDigestId: digest.id
        )
        let failedController = AgentNewsFeedVC(model: failed)
        let failedWindow = present(failedController)
        defer { failedWindow.isHidden = true }
        let failedCollection = try XCTUnwrap(descendants(failedController.view).compactMap { $0 as? UICollectionView }.first)
        try await waitUntil { failedClient.cursors.contains("older1") && !failed.isLoadingMore }
        await failed.prefetchTask?.value
        XCTAssertFalse(failed.canLoadRequestedDigest)
        let previousFailedRowCount = failedCollection.numberOfItems(inSection: 0)

        failedClient.beforeOlderPage = nil
        failedClient.pagesByCursor["older1"] = .init(
            locale: "en", items: (1...4).reversed().map { makeItem($0, longBody: true, day: $0 == 1 ? 18 : 20) }, digests: [digest]
        )
        await failed.refresh()
        await failed.prefetchTask?.value
        try await waitUntil {
            failedWindow.layoutIfNeeded()
            return failedCollection.numberOfItems(inSection: 0) > previousFailedRowCount
        }
        try await Task.sleep(for: .milliseconds(100))
        failedWindow.layoutIfNeeded()
        XCTAssertEqual(failedClient.cursors, [nil, "older1", nil, "older1"])
        XCTAssertTrue(failedCollection.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamItem-9" })
        XCTAssertFalse(failedCollection.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamDigest-\(digest.id)" })
    }

    /// The scroll button the user taps while older pages load leaves the feed at its latest news when the digest comes
    func testScrollToLatestWhileOlderPagesLoadCancelsTheScrollToTheRequestedDigest() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let digest = try makeDigest(id: "en:2026-10-20T10:01:30.000Z", headlines: [1])
        let client = NewsFeedUIClient(first: .success(.init(
            locale: "en", items: (2...9).reversed().map { makeItem($0, longBody: true) }, nextCursor: "older"
        )))
        client.older = .init(locale: "en", items: [makeItem(1, longBody: true)], digests: [digest])
        var release: CheckedContinuation<Void, Never>?
        client.beforeOlderPage = { await withCheckedContinuation { release = $0 } }
        let model = AgentNewsFeedModel(client: client, readState: AgentNewsReadState(userDefaults: makeDefaults()), requestedDigestId: digest.id)
        let controller = AgentNewsFeedVC(model: model)
        let window = present(controller)
        defer { window.isHidden = true }
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        try await waitUntil { release != nil }
        controller.scrollToBottomButtonPressed()
        release?.resume()
        try await waitUntil { model.digests.count == 1 && !model.isLoadingMore }
        try await Task.sleep(for: .milliseconds(100))
        window.layoutIfNeeded()
        XCTAssertFalse(collection.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamDigest-\(digest.id)" })
        XCTAssertTrue(collection.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamItem-9" })

        let draggingClient = NewsFeedUIClient(first: .success(.init(
            locale: "en", items: (5...9).reversed().map { makeItem($0, longBody: true, day: 26) }, nextCursor: "older1",
            digests: try [makeDigest(id: "en:2026-10-26T10:00:00.000Z", headlines: [5]), makeDigest(id: "en:2026-10-25T10:00:00.000Z", headlines: [5])]
        )))
        draggingClient.pagesByCursor = [
            "older1": .init(locale: "en", items: [makeItem(4, longBody: true, day: 24)], nextCursor: "older2"),
            "older2": .init(locale: "en", items: [makeItem(3, longBody: true, day: 23)], nextCursor: "older3"),
            "older3": .init(locale: "en", items: [makeItem(2, longBody: true, day: 19)], nextCursor: "unneeded"),
        ]
        var releaseDraggingPage: CheckedContinuation<Void, Never>?
        draggingClient.beforeOlderPage = {
            await withCheckedContinuation { releaseDraggingPage = $0 }
        }
        let dragging = AgentNewsFeedModel(
            client: draggingClient, readState: AgentNewsReadState(userDefaults: makeDefaults()), requestedDigestId: digest.id
        )
        let draggingController = AgentNewsFeedVC(model: dragging)
        let draggingWindow = present(draggingController)
        defer { draggingWindow.isHidden = true }
        let draggingCollection = try XCTUnwrap(descendants(draggingController.view).compactMap { $0 as? UICollectionView }.first)
        try await waitUntil {
            draggingWindow.layoutIfNeeded()
            return releaseDraggingPage != nil
                && draggingCollection.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamItem-9" }
        }
        let prefetch = try XCTUnwrap(dragging.prefetchTask)
        draggingController.scrollViewWillBeginDragging(draggingCollection)
        draggingClient.beforeOlderPage = nil
        releaseDraggingPage?.resume()
        await prefetch.value

        XCTAssertFalse(dragging.canLoadRequestedDigest)
        XCTAssertEqual(draggingClient.cursors, [nil, "older1"])
        XCTAssertEqual(dragging.items.first?.eventId, 4)
        XCTAssertEqual(dragging.nextCursor, "older2")
    }

    /// A feed that opens at its top takes its first older page by its own pagination; the search for the requested
    /// digest goes on from there
    func testRequestedDigestSearchGoesOnAfterTheFeedsOwnPagination() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let digest = try makeDigest(id: "en:2026-10-20T10:01:30.000Z", headlines: [1])
        let client = NewsFeedUIClient(first: .success(.init(
            locale: "en", items: (5...9).reversed().map { makeItem($0, longBody: true) }, nextCursor: "older1"
        )))
        client.pagesByCursor = [
            // Tall enough that the feed, kept at its card, is no longer near its top after this page
            "older1": .init(locale: "en", items: [makeItem(4, longBody: true), makeItem(3, longBody: true)], nextCursor: "older2"),
            "older2": .init(locale: "en", items: [makeItem(2), makeItem(1)], digests: [digest]),
        ]
        // Everything on the first page is unread, so the feed opens at its top, at the unread line
        let readState = AgentNewsReadState(userDefaults: makeDefaults())
        readState.markRead(items: [makeItem(4)])
        let model = AgentNewsFeedModel(client: client, readState: readState, requestedDigestId: digest.id)
        let controller = AgentNewsFeedVC(model: model)
        let window = present(controller)
        defer { window.isHidden = true }
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        try await waitUntil {
            window.layoutIfNeeded()
            return collection.visibleCells.contains { $0.accessibilityIdentifier == "AgentNewsStreamDigest-\(digest.id)" }
        }
        XCTAssertEqual(client.cursors, [nil, "older1", "older2"])
    }

    /// A new digest hour or minute reloads the feed: the old time's digest goes, the new one's comes and the news stay
    func testNewDigestTimeReplacesTheDigestsAndKeepsTheNews() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let settings = AgentNewsNotificationSettings(userDefaults: makeDefaults())
        let evening = try makeDigest(id: "en:2026-10-20T10:05:00.000Z", headlines: [1])
        let morning = try makeDigest(id: "en:2026-10-20T10:06:00.000Z", headlines: [1])
        let client = NewsFeedUIClient(first: .success(.init(locale: "en", items: [makeItem(1)], digests: [evening])))
        let model = AgentNewsFeedModel(client: client, readState: AgentNewsReadState(userDefaults: makeDefaults()), digestSettings: settings)
        let controller = AgentNewsFeedVC(model: model)
        let window = present(controller)
        defer { window.isHidden = true }
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        func shows(_ identifier: String) -> Bool {
            window.layoutIfNeeded()
            return collection.visibleCells.contains { $0.accessibilityIdentifier == identifier }
        }
        try await waitUntil { shows("AgentNewsStreamDigest-\(evening.id)") && shows("AgentNewsStreamItem-1") }

        client.first = .success(.init(locale: "en", items: [makeItem(1)], digests: [morning]))
        let outcome = await settings.setDigestTime(hour: 9, minute: 0)
        XCTAssertEqual(outcome, .ok)
        try await waitUntil { shows("AgentNewsStreamDigest-\(morning.id)") && !shows("AgentNewsStreamDigest-\(evening.id)") && shows("AgentNewsStreamItem-1") }
        XCTAssertEqual(model.digests, [morning])
        XCTAssertEqual(model.items.map(\.eventId), [1])
        XCTAssertEqual(client.digestHours.last, 9)

        let quarter = try makeDigest(id: "en:2026-10-20T10:07:00.000Z", headlines: [1])
        client.first = .success(.init(locale: "en", items: [makeItem(1)], digests: [quarter]))
        let quarterOutcome = await settings.setDigestTime(hour: 9, minute: 45)
        XCTAssertEqual(quarterOutcome, .ok)
        try await waitUntil { shows("AgentNewsStreamDigest-\(quarter.id)") && !shows("AgentNewsStreamDigest-\(morning.id)") }
        XCTAssertEqual(model.digests, [quarter])
        XCTAssertEqual(client.digestMinutes.last, 45)
    }

    /// A digest's post is laid out as a news item's, without a time: the digests' target, smaller than an avatar, in the
    /// middle of the avatar's column, in All News the digest's title beside it, in the middle of the target, then its
    /// headlines under them, each led by its picture's square in the avatar's column, also when the row is laid out
    /// taller than it was measured
    func testADigestPostIsLaidOutAsANewsPost() throws {
        _ = WalletResourcesBundle.bundle.load()
        let digest = try makeDigest(id: "en:2026-10-20T18:00:00.000Z", headlines: [1, 2, 3])
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.isHidden = false
        defer { window.isHidden = true }
        let cell = AgentNewsStreamCell(frame: CGRect(x: 0, y: 0, width: 402, height: 180))
        window.addSubview(cell)
        cell.configure(with: digest, isInDigestsView: false)
        let attributes = UICollectionViewLayoutAttributes(forCellWith: IndexPath(item: 0, section: 0))
        attributes.size = CGSize(width: 402, height: 180)
        let size = cell.preferredLayoutAttributesFitting(attributes).size
        let labels = descendants(cell).compactMap { $0 as? UILabel }.filter { isShown($0, in: cell) }
        XCTAssertFalse(isShown(cell.avatarView, in: cell))
        let target = try XCTUnwrap(descendants(cell).first { $0 is AgentNewsDigestMarkView })
        let title = try XCTUnwrap(labels.first { $0.text == lang("$agent_digest_title") })
        XCTAssertFalse(labels.contains { $0.text == AgentNewsFeedContent.timeText(for: digest.deliveredAt) })
        let headline = try XCTUnwrap(labels.first { $0.text == "Headline 1" })
        let metrics = AgentNewsStreamMetrics.self
        for height in [size.height, size.height + 100] {
            cell.frame.size = CGSize(width: 402, height: height)
            cell.layoutIfNeeded()
            let post = cell.postView
            let targetFrame = target.convert(target.bounds, to: post)
            let titleFrame = title.convert(title.bounds, to: post)
            let headlineFrame = headline.convert(headline.bounds, to: post)
            let targetSize = metrics.digestTargetSize
            XCTAssertEqual(targetFrame, CGRect(x: (metrics.avatarSize - targetSize) / 2, y: 0, width: targetSize, height: targetSize))
            XCTAssertEqual(titleFrame.minX, metrics.avatarSize + metrics.avatarTextSpacing, accuracy: 0.5)
            XCTAssertEqual(titleFrame.midY, targetFrame.midY, accuracy: 1)
            XCTAssertEqual(headlineFrame.minX, AgentNewsDigestHeadlinesView.textLeading, accuracy: 0.5)
            XCTAssertGreaterThanOrEqual(headlineFrame.minY, targetFrame.maxY + metrics.digestHeadlinesSpacing - 0.5)
        }
    }

    /// In All News a digest is headed by its target and title, which VoiceOver reads as the post. In the digests view
    /// it starts with its headlines, without the target or a title, the first row where a news post's avatar and
    /// headline start, and VoiceOver reads the post by its headlines.
    func testADigestStartsWithItsHeadlinesInTheDigestsView() throws {
        _ = WalletResourcesBundle.bundle.load()
        let digest = try makeDigest(id: "en:2026-10-20T18:00:00.000Z", headlines: [1, 2])
        let cell = AgentNewsStreamCell(frame: CGRect(x: 0, y: 0, width: 402, height: 180))
        let target = try XCTUnwrap(descendants(cell).first { $0 is AgentNewsDigestMarkView })
        let title = lang("$agent_digest_title")
        func getShownTexts() -> Set<String> {
            let labels = descendants(cell.postView).compactMap { $0 as? UILabel }.filter { isShown($0, in: cell) }
            return Set(labels.compactMap(\.text))
        }
        func getPostElement() throws -> UIView {
            try XCTUnwrap((cell.accessibilityElements as? [Any])?.first as? UIView)
        }

        cell.configure(with: digest, isInDigestsView: false)
        XCTAssertTrue(isShown(target, in: cell))
        XCTAssertEqual(getShownTexts(), [title, "Headline 1", "Headline 2"])
        XCTAssertEqual(try getPostElement().accessibilityLabel, title)

        cell.configure(with: digest, isInDigestsView: true)
        cell.layoutIfNeeded()
        XCTAssertFalse(isShown(target, in: cell))
        XCTAssertEqual(getShownTexts(), ["Headline 1", "Headline 2"])
        let post = try getPostElement()
        XCTAssertTrue(isShown(post, in: cell))
        XCTAssertEqual(post.accessibilityLabel, "Headline 1, Headline 2")
        XCTAssertEqual(post.accessibilityCustomActions?.map(\.name), [lang("More actions")])
        // The first row's square and headline start where a news post's avatar and headline do, its highlight reaching
        // over the post's top, where it takes a tap too
        let newsCell = AgentNewsStreamCell(frame: CGRect(x: 0, y: 0, width: 402, height: 400))
        newsCell.configure(with: makeItem(1), isDiscussionStarted: false)
        newsCell.layoutIfNeeded()
        func getTop(of text: String, in root: UIView) throws -> CGFloat {
            let label = try XCTUnwrap(descendants(root).compactMap { $0 as? UILabel }.first { $0.text == text })
            return label.convert(label.bounds, to: root).minY
        }
        let rowTop = try getTop(of: "Headline 1", in: cell)
        let avatar = newsCell.avatarView
        XCTAssertEqual(rowTop, avatar.convert(avatar.bounds, to: newsCell).minY, accuracy: 0.5)
        XCTAssertEqual(rowTop, try getTop(of: "Headline 1", in: newsCell), accuracy: 0.5)
        let headline = try button("AgentNewsDigestHeadline-1", in: cell)
        let rowFrame = headline.convert(headline.bounds, to: cell.postView)
        XCTAssertLessThan(rowFrame.minY, 0)
        let hit = cell.postView.hitTest(CGPoint(x: rowFrame.midX, y: rowFrame.minY + 1), with: nil)
        XCTAssertTrue(hit?.isDescendant(of: headline) == true)
    }

    /// A digest headline's square is the feed's loading skeleton while its picture loads, shimmering only while its row
    /// is on screen, and leaves the square to the News mark once the picture fails
    func testADigestHeadlinesSquareIsASkeletonWhileItsPictureLoads() async throws {
        try XCTSkipIf(UIAccessibility.isReduceMotionEnabled, "Reduce Motion keeps the skeleton still")
        _ = WalletResourcesBundle.bundle.load()
        let digest = ApiAgentV2NewsFeedDigest(
            id: "en:2026-10-20T18:00:00.000Z",
            deliveredAt: "2026-10-20T18:00:00.000Z",
            top: [ApiAgentV2DigestHeadline(eventId: 1, headline: "Headline 1", imageUrl: "invalid-news-image://1")],
            total: 1
        )
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.isHidden = false
        defer { window.isHidden = true }
        let cell = AgentNewsStreamCell(frame: CGRect(x: 0, y: 0, width: 402, height: 180))
        window.addSubview(cell)
        cell.configure(with: digest, isInDigestsView: true)
        cell.layoutIfNeeded()
        let skeleton = try XCTUnwrap(descendants(cell).compactMap { $0 as? AgentMessagesSkeletonView }.first)
        func isShimmering() -> Bool {
            func layers(_ layer: CALayer) -> [CALayer] { [layer] + (layer.sublayers ?? []).flatMap(layers) }
            return layers(skeleton.layer).contains { $0.animation(forKey: AgentSkeletonView.shimmerKey) != nil }
        }
        let row = try button("AgentNewsDigestHeadline-1", in: cell)
        func isNewsMarkShown() -> Bool { descendants(row).contains { $0 is AgentNewsIconView && isShown($0, in: row) } }
        XCTAssertTrue(isShown(skeleton, in: cell))
        XCTAssertFalse(isNewsMarkShown())
        XCTAssertFalse(isShimmering())

        cell.isOnScreen = true
        XCTAssertTrue(isShimmering())
        cell.isOnScreen = false
        XCTAssertFalse(isShimmering())

        try await waitUntil { skeleton.superview == nil }
        XCTAssertTrue(isNewsMarkShown())
    }

    /// A digest's discussion opens with the header of the feed's view it was opened from
    func testADigestsDiscussionOpensWithTheFeedsView() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let digest = try makeDigest(id: "en:2026-10-20T18:00:00.000Z", headlines: [1])
        let model = AgentNewsFeedModel(
            client: NewsFeedUIClient(first: .success(.init(locale: "en", items: [], digests: [digest]))),
            readState: AgentNewsReadState(userDefaults: makeDefaults()),
            view: .digests
        )
        var openedViews: [ApiAgentV2NewsFeedView] = []
        let controller = AgentNewsFeedVC(model: model, makeDigestChatViewController: { _, view, _ in
            openedViews.append(view)
            return UIViewController()
        })
        // The discussion opens beside the feed, which stays on screen
        controller.showDiscussionBeside = { _ in }
        let window = present(controller)
        defer { window.isHidden = true }
        try await waitUntil { !model.isLoading && model.digests.count == 1 }
        let cell = try await revealCell("AgentNewsStreamDigest-\(digest.id)", in: controller.collectionView)
        try button("AgentNewsDigestDiscussion-\(digest.id)", in: cell).sendActions(for: .touchUpInside)
        XCTAssertEqual(openedViews, [.digests])
    }

    /// A digest's headline of two lines starts at its square's top, its first line's capitals as far under it as a news
    /// item's headline's under its avatar, in the feed's views alike, while a one-line headline stays in the middle of
    /// its square. An unread digest in the digests view has its dot in the middle of those capitals.
    func testATwoLineDigestHeadlineStartsAsANewsHeadlineDoes() throws {
        _ = WalletResourcesBundle.bundle.load()
        // Capitals with flat tops alone: lowercase letters rise past capitals, higher in a news headline's weight
        let twoLines = "THE BIT FUND HELD IN THE TIDE THEN TURNED UP IN THE LIVE WEEK TREND"
        let digest = ApiAgentV2NewsFeedDigest(
            id: "en:2026-10-20T18:00:00.000Z",
            deliveredAt: "2026-10-20T18:00:00.000Z",
            top: [
                ApiAgentV2DigestHeadline(eventId: 1, headline: twoLines),
                ApiAgentV2DigestHeadline(eventId: 2, headline: "Short"),
            ],
            total: 2
        )
        func layOut(_ cell: AgentNewsStreamCell) {
            let attributes = UICollectionViewLayoutAttributes(forCellWith: IndexPath(item: 0, section: 0))
            attributes.size = cell.bounds.size
            _ = cell.preferredLayoutAttributesFitting(attributes)
            cell.layoutIfNeeded()
        }
        func getLabel(_ text: String, in root: UIView) throws -> UILabel {
            try XCTUnwrap(descendants(root).compactMap { $0 as? UILabel }.first { $0.text == text })
        }
        let newsCell = AgentNewsStreamCell(frame: CGRect(x: 0, y: 0, width: 402, height: 400))
        let news = ApiAgentV2NewsFeedItem(
            eventId: 1, deliveredAt: "2026-10-20T10:01:00Z", headline: "THE BIT FELL", body: "News body 1."
        )
        newsCell.configure(with: news, isDiscussionStarted: false)
        layOut(newsCell)
        let avatar = newsCell.avatarView
        let newsHeadline = try getLabel("THE BIT FELL", in: newsCell)
        let newsOffset = getGlyphTop(of: newsHeadline, in: newsCell) - avatar.convert(avatar.bounds, to: newsCell).minY

        for isInDigestsView in [false, true] {
            let cell = AgentNewsStreamCell(frame: CGRect(x: 0, y: 0, width: 402, height: 400))
            cell.configure(with: digest, isInDigestsView: isInDigestsView)
            cell.setUnread(isInDigestsView)
            layOut(cell)
            func getOffset(eventId: Int, text: String) throws -> CGFloat {
                let row = try button("AgentNewsDigestHeadline-\(eventId)", in: cell)
                let square = try XCTUnwrap(descendants(row).first { $0.subviews.contains { $0 is AgentNewsIconView } })
                let headline = try getLabel(text, in: row)
                return getGlyphTop(of: headline, in: cell) - square.convert(square.bounds, to: cell).minY
            }
            let label = try getLabel(twoLines, in: cell)
            XCTAssertGreaterThan(
                label.textRect(forBounds: label.bounds, limitedToNumberOfLines: 0).height,
                label.textRect(forBounds: label.bounds, limitedToNumberOfLines: 1).height
            )
            XCTAssertEqual(try getOffset(eventId: 1, text: twoLines), newsOffset, accuracy: 0.5)
            XCTAssertGreaterThan(try getOffset(eventId: 2, text: "Short"), newsOffset + 1)
            guard isInDigestsView else { continue }
            let dot = try XCTUnwrap(descendants(cell).first { $0 is AgentUnreadBadgeView && isShown($0, in: cell) })
            XCTAssertEqual(
                dot.convert(dot.bounds, to: cell).midY,
                getGlyphTop(of: label, in: cell) + label.font.capHeight / 2,
                accuracy: 0.5
            )
        }
    }

    /// Where in `root` the first row of pixels lies that `label` draws its text with
    private func getGlyphTop(of label: UILabel, in root: UIView) -> CGFloat {
        let scale: CGFloat = 3
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        format.opaque = false
        let image = UIGraphicsImageRenderer(bounds: label.bounds, format: format).image { _ in
            label.drawText(in: label.bounds)
        }
        guard let cgImage = image.cgImage, let data = cgImage.dataProvider?.data,
              let bytes = CFDataGetBytePtr(data) else { return .nan }
        let rowLength = cgImage.width * cgImage.bitsPerPixel / 8
        for y in 0..<cgImage.height {
            let row = bytes + y * cgImage.bytesPerRow
            if (0..<rowLength).contains(where: { row[$0] != 0 }) {
                return label.convert(label.bounds, to: root).minY + CGFloat(y) / scale
            }
        }
        return .nan
    }

    private func isShown(_ view: UIView, in root: UIView) -> Bool {
        var current: UIView? = view
        while let ancestor = current, ancestor !== root {
            if ancestor.isHidden { return false }
            current = ancestor.superview
        }
        return true
    }

    /// On the home the posts hide the host's tabs and toolbar as the user's finger scrolls down to older news and show
    /// them as it scrolls back up, the chrome following the finger; as the finger lets go the chrome settles to the
    /// state it is closer to, or the way a fling goes, and it comes back as the list reaches the newest. The band
    /// under the header, the stuck capsule's place and the scroll button move with it.
    func testTheHomesPostsHideTheChromeScrollingDownAndShowItScrollingUp() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let items = (1...8).map { makeItem($0, longBody: true) }
        let model = AgentNewsFeedModel(
            client: NewsFeedUIClient(first: .success(.init(locale: "en", items: items))),
            readState: AgentNewsReadState(userDefaults: makeDefaults())
        )
        let controller = AgentNewsFeedVC(model: model)
        var settled: [CGFloat] = []
        controller.onChromeProgressChange = { progress, isSettling in
            if isSettling { settled.append(progress) }
        }
        controller.chromeTravel = 50
        let window = present(controller)
        defer { window.isHidden = true }
        let collection = controller.collectionView
        try await waitUntil {
            collection.layoutIfNeeded()
            return collection.contentSize.height > collection.bounds.height * 2
        }
        let startY = collection.contentOffset.y
        func drag(to offsetY: CGFloat) {
            collection.setContentOffset(CGPoint(x: 0, y: startY + offsetY), animated: false)
        }
        func letGo(velocity: CGFloat, targetY: CGFloat) {
            var target = CGPoint(x: 0, y: startY + targetY)
            controller.scrollViewWillEndDragging(
                collection, withVelocity: CGPoint(x: 0, y: velocity), targetContentOffset: &target
            )
            controller.scrollViewDidEndDragging(collection, willDecelerate: false)
        }

        // A move quicker than the chrome follows frame by frame takes it there on the spring
        controller.scrollViewWillBeginDragging(collection)
        drag(to: 200)
        XCTAssertEqual(controller.chromeProgress, 1)
        XCTAssertEqual(settled, [1])
        drag(to: 190)
        drag(to: 180)
        XCTAssertEqual(controller.chromeProgress, 0.6, accuracy: 0.01)
        XCTAssertEqual(settled, [1])
        letGo(velocity: 0, targetY: 180)
        XCTAssertEqual(settled, [1, 1])

        controller.scrollViewWillBeginDragging(collection)
        drag(to: 170)
        drag(to: 160)
        drag(to: 150)
        XCTAssertEqual(controller.chromeProgress, 0.4, accuracy: 0.01)
        letGo(velocity: 0, targetY: 150)
        XCTAssertEqual(settled, [1, 1, 0])

        // A fling down hides the chrome however little the finger moved
        controller.scrollViewWillBeginDragging(collection)
        drag(to: 155)
        letGo(velocity: 2, targetY: 800)
        XCTAssertEqual(settled, [1, 1, 0, 1])
        // Not scrolled by the finger, the posts keep the chrome as it is, until they reach the newest
        drag(to: 300)
        XCTAssertEqual(controller.chromeProgress, 1)
        drag(to: 0)
        XCTAssertEqual(settled, [1, 1, 0, 1, 0])

        // The band under the header and the stuck day capsule's place rise with the header into the tabs' place, and
        // the scroll button stays in the toolbar's row, which doesn't hide
        let band = try XCTUnwrap(descendants(controller.view).first {
            String(describing: type(of: $0)) == "NavigationBarEdgeEffectBackgroundView"
        })
        let capsuleContainer = try XCTUnwrap(controller.stickyDayCapsule.superview)
        let button = controller.scrollToBottomButton
        func frame(of view: UIView) -> CGRect { view.convert(view.bounds, to: controller.view) }
        let bandBottom = frame(of: band).maxY
        let capsuleTop = frame(of: capsuleContainer).minY
        let buttonBottom = frame(of: button).maxY
        let lift: CGFloat = 52
        controller.setHeaderLift(lift)
        XCTAssertEqual(frame(of: band).maxY, bandBottom - lift, accuracy: 0.5)
        XCTAssertEqual(frame(of: capsuleContainer).minY, capsuleTop - lift, accuracy: 0.5)
        XCTAssertEqual(frame(of: button).maxY, buttonBottom, accuracy: 0.5)
        controller.setHeaderLift(lift / 2)
        XCTAssertEqual(frame(of: band).maxY, bandBottom - lift / 2, accuracy: 0.5)
        controller.setHeaderLift(0)
        XCTAssertEqual(frame(of: band).maxY, bandBottom, accuracy: 0.5)
        XCTAssertEqual(frame(of: button).maxY, buttonBottom, accuracy: 0.5)
    }

    /// The posts' newest day's line names the day over the first post while the feed rests at its top, and its capsule
    /// stays away then, shows as the user scrolls its posts under the header, and fades out as they come back
    func testTheNewestDaysCapsuleShowsOnlyWhileItsPostsScrollUnderTheHeader() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let items = (1...8).map { makeItem($0, longBody: true) }
        let model = AgentNewsFeedModel(
            client: NewsFeedUIClient(first: .success(.init(locale: "en", items: items))),
            readState: AgentNewsReadState(userDefaults: makeDefaults())
        )
        let controller = AgentNewsFeedVC(model: model)
        let window = present(controller)
        defer { window.isHidden = true }
        let collection = controller.collectionView
        try await waitUntil {
            collection.layoutIfNeeded()
            return collection.contentSize.height > collection.bounds.height * 2
        }
        let capsule = controller.stickyDayCapsule
        let startY = collection.contentOffset.y
        XCTAssertEqual(capsule.alpha, 0)
        let line = try XCTUnwrap(collection.visibleCells.first { $0.accessibilityIdentifier == "AgentNewsDate" })
        let newestPost = try XCTUnwrap(
            collection.visibleCells.first { $0.accessibilityIdentifier == "AgentNewsStreamItem-8" }
        )
        XCTAssertTrue(line.isAccessibilityElement)
        // The date gains its year once the year is another
        XCTAssertEqual(line.accessibilityLabel?.hasPrefix("October 20"), true)
        XCTAssertEqual(descendants(line).compactMap { $0 as? UILabel }.first?.alpha, 1)
        XCTAssertGreaterThanOrEqual(line.frame.minY, startY + collection.adjustedContentInset.top - 0.5)
        XCTAssertGreaterThan(newestPost.frame.minY, line.frame.minY)
        controller.scrollViewWillBeginDragging(collection)
        XCTAssertEqual(capsule.alpha, 0)
        collection.setContentOffset(CGPoint(x: 0, y: startY + 300), animated: false)
        XCTAssertEqual(capsule.alpha, 1)
        // Back at the top, it fades out rather than vanishing
        collection.setContentOffset(CGPoint(x: 0, y: startY), animated: false)
        XCTAssertEqual(capsule.alpha, 0)
        XCTAssertEqual(capsule.layer.animationKeys()?.isEmpty, false)
    }

    /// A post longer than ten lines, its headline's counted, ends with Expand, which shows it whole
    func testALongPostEndsWithExpandWhichShowsItWhole() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let model = AgentNewsFeedModel(
            client: NewsFeedUIClient(first: .success(.init(locale: "en", items: [makeItem(1, longBody: true)]))),
            readState: AgentNewsReadState(userDefaults: makeDefaults())
        )
        let controller = AgentNewsFeedVC(model: model)
        let window = present(controller)
        defer { window.isHidden = true }
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        func findPost() -> AgentNewsStreamCell? {
            collection.layoutIfNeeded()
            return collection.visibleCells.compactMap { $0 as? AgentNewsStreamCell }.first
        }
        try await waitUntil { findPost()?.isCollapsed == true }
        let post = try XCTUnwrap(findPost())
        let collapsedHeight = post.frame.height
        let content = try XCTUnwrap(post.accessibilityElements?.first as? UIView)
        XCTAssertEqual(content.accessibilityCustomActions?.map(\.name), [lang("Expand"), lang("More actions")])

        let expand = try XCTUnwrap(content.accessibilityCustomActions?.first)
        XCTAssertEqual(expand.actionHandler?(expand), true)
        try await waitUntil { !post.isCollapsed && post.frame.height > collapsedHeight + 20 }
        XCTAssertEqual(content.accessibilityCustomActions?.map(\.name), [lang("More actions")])
    }

    /// The posts that came since the user last read the feed show the unread dot, and the line under them tells the
    /// user they read everything new
    func testThePostsMarkTheNewOnesAndTheLineUnderThemSaysTheUserIsCaughtUp() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let readState = AgentNewsReadState(userDefaults: makeDefaults())
        readState.markRead(items: [makeItem(1)])
        let model = AgentNewsFeedModel(
            client: NewsFeedUIClient(first: .success(.init(locale: "en", items: [makeItem(2), makeItem(1)]))),
            readState: readState
        )
        let controller = AgentNewsFeedVC(model: model)
        let window = present(controller)
        defer { window.isHidden = true }
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        func visibleCell(_ identifier: String) -> UICollectionViewCell? {
            collection.layoutIfNeeded()
            return collection.visibleCells.first { $0.accessibilityIdentifier == identifier }
        }
        func hasUnreadDot(_ cell: UICollectionViewCell) -> Bool {
            descendants(cell).contains { $0 is AgentUnreadBadgeView && !$0.isHidden }
        }
        try await waitUntil {
            visibleCell("AgentNewsStreamItem-1") != nil && visibleCell("AgentNewsUnreadDivider") != nil
        }
        let new = try XCTUnwrap(visibleCell("AgentNewsStreamItem-2"))
        let read = try XCTUnwrap(visibleCell("AgentNewsStreamItem-1"))
        let line = try XCTUnwrap(visibleCell("AgentNewsUnreadDivider") as? AgentNewsStreamDayCell)
        XCTAssertTrue(hasUnreadDot(new))
        XCTAssertFalse(hasUnreadDot(read))
        // The dot stands in the middle of the capitals of the headline's first line
        let dot = try XCTUnwrap(descendants(new).first { $0 is AgentUnreadBadgeView })
        let headline = try XCTUnwrap(descendants(new).compactMap { $0 as? UILabel }.first { $0.text == "Headline 2" })
        let font = try XCTUnwrap(headline.attributedText?.attribute(.font, at: 0, effectiveRange: nil) as? UIFont)
        let headlineTop = headline.convert(CGPoint.zero, to: new).y
        // A round dot of its own size, which the row's free width doesn't stretch
        XCTAssertEqual(dot.bounds.width, dot.intrinsicContentSize.width, accuracy: 0.5)
        XCTAssertEqual(dot.bounds.width, dot.bounds.height, accuracy: 0.5)
        XCTAssertEqual(
            dot.convert(CGPoint(x: 0, y: dot.bounds.midY), to: new).y,
            headlineTop + font.ascender - font.capHeight / 2,
            accuracy: 1
        )
        XCTAssertEqual(line.accessibilityLabel, lang("$agent_news_all_caught_up"))
        XCTAssertLessThan(new.frame.minY, line.frame.minY)
        XCTAssertLessThan(line.frame.minY, read.frame.minY)
    }

    /// Quick repeated taps open one chat; a failed opening releases the tap, which opens the chat when repeated
    func testRepeatedTapsOpenOneChatAndAFailedOpeningCanBeRetried() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let digest = try makeDigest(id: "en:2026-10-20T10:06:00.000Z", headlines: [42])
        let model = AgentNewsFeedModel(
            client: NewsFeedUIClient(first: .success(.init(locale: "en", items: [makeItem(1)], digests: [digest]))),
            readState: AgentNewsReadState(userDefaults: makeDefaults())
        )
        var loads = 0
        var pendingLoad: CheckedContinuation<Void, Error>?
        var digestChats = 0
        let controller = AgentNewsFeedVC(
            model: model,
            loadNewsChatViewController: { _ in
                loads += 1
                try await withCheckedThrowingContinuation { pendingLoad = $0 }
                return UIViewController()
            },
            makeDigestChatViewController: { _, _, _ in
                digestChats += 1
                return UIViewController()
            }
        )
        let navigationController = PushRecordingNavigationController(rootViewController: controller)
        let window = makeKeyWindow(showing: navigationController)
        defer { window.isHidden = true }
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        try await waitUntil { !model.isLoading && model.digests.count == 1 }
        let cell = try await revealCell("AgentNewsStreamDigest-\(digest.id)", in: collection)
        let headline = try button("AgentNewsDigestHeadline-42", in: cell)
        let discuss = try button("AgentNewsDigestDiscussion-\(digest.id)", in: cell)

        headline.sendActions(for: .touchUpInside)
        headline.sendActions(for: .touchUpInside)
        discuss.sendActions(for: .touchUpInside)
        try await waitUntil { pendingLoad != nil }
        XCTAssertEqual(loads, 1)
        XCTAssertEqual(digestChats, 0)
        pendingLoad?.resume(throwing: CancellationError())
        pendingLoad = nil
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(navigationController.viewControllers.count, 1)

        discuss.sendActions(for: .touchUpInside)
        discuss.sendActions(for: .touchUpInside)
        headline.sendActions(for: .touchUpInside)
        XCTAssertEqual(digestChats, 1)
        XCTAssertEqual(loads, 1)
        XCTAssertEqual(navigationController.viewControllers.count, 2)
    }

    private func checkRetryTransition(view: ApiAgentV2NewsFeedView) async throws {
        _ = WalletResourcesBundle.bundle.load()
        let settings = AgentNewsNotificationSettings(userDefaults: makeDefaults())
        settings.setNewsFeedView(view)
        let client = NewsFeedUIClient(first: .failure(URLError(.notConnectedToInternet)))
        var pendingPage: CheckedContinuation<Void, Never>?
        client.beforeFirstPage = { await withCheckedContinuation { pendingPage = $0 } }
        let model = AgentNewsFeedModel(
            client: client, readState: AgentNewsReadState(userDefaults: makeDefaults()), digestSettings: settings
        )
        let controller = AgentNewsFeedVC(model: model)
        let window = present(controller)
        defer { window.isHidden = true }
        let skeleton = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentMessagesSkeletonView }.first)
        let errorView = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentLoadErrorView }.first)
        try await waitUntil { pendingPage != nil }
        XCTAssertTrue(skeleton.isShowing)
        XCTAssertTrue(errorView.isHidden)
        pendingPage?.resume()
        pendingPage = nil
        try await waitUntil { model.error != nil && !model.isLoading }
        try await Task.sleep(for: .milliseconds(300))
        window.layoutIfNeeded()
        let errorFrame = errorView.frame

        let retryAction = try XCTUnwrap(errorView.retryButton.actions(forTarget: errorView, forControlEvent: .touchUpInside)?.first)
        for attempt in 1...3 {
            errorView.perform(NSSelectorFromString(retryAction), with: errorView.retryButton)
            try await waitUntil { pendingPage != nil }
            try await Task.sleep(for: .milliseconds(300))
            window.layoutIfNeeded()
            XCTAssertTrue(model.isLoading)
            XCTAssertFalse(skeleton.isShowing)
            XCTAssertFalse(errorView.isHidden)
            XCTAssertEqual(errorView.label.text, lang("No internet connection. Please check your connection and try again."))
            XCTAssertEqual(errorView.frame, errorFrame)
            XCTAssertFalse(errorView.retryButton.isEnabled)
            XCTAssertTrue(descendants(errorView).compactMap { $0 as? UIActivityIndicatorView }.contains { $0.isAnimating })

            XCTAssertEqual(client.cursors.count, attempt + 1)
            if attempt == 3 {
                client.first = .success(.init(locale: "en", items: []))
            }
            pendingPage?.resume()
            pendingPage = nil
            try await waitUntil { !model.isLoading }
            XCTAssertFalse(skeleton.isShowing)
            XCTAssertFalse(descendants(errorView).compactMap { $0 as? UIActivityIndicatorView }.contains { $0.isAnimating })
            XCTAssertTrue(errorView.retryButton.isEnabled)
        }

        XCTAssertNil(model.error)
        XCTAssertTrue(model.hasLoaded)
        XCTAssertFalse(errorView.isHidden)
        XCTAssertTrue(errorView.retryButton.isHidden)
        XCTAssertEqual(errorView.label.text, lang(view == .all ? "$agent_news_empty" : "$agent_news_digests_empty"))
    }

    private func makeDigest(id: String, headlines: [Int], discussion: String? = nil) throws -> ApiAgentV2NewsFeedDigest {
        var digest: [String: Any] = [
            "id": id, "deliveredAt": String(id.drop { $0 != ":" }.dropFirst()), "total": 12,
            "top": headlines.map { ["eventId": $0, "headline": "Headline \($0)"] },
        ]
        digest["discussion"] = discussion.map { ["threadId": $0] }
        return try JSONDecoder().decode(ApiAgentV2NewsFeedDigest.self, from: JSONSerialization.data(withJSONObject: digest))
    }

    /// Scrolls the row with `identifier` into view and returns its cell
    private func revealCell(_ identifier: String, in collection: UICollectionView) async throws -> UICollectionViewCell {
        for _ in 0..<20 {
            for item in 0..<collection.numberOfItems(inSection: 0) {
                let indexPath = IndexPath(item: item, section: 0)
                collection.scrollToItem(at: indexPath, at: .centeredVertically, animated: false)
                collection.layoutIfNeeded()
                if let cell = collection.cellForItem(at: indexPath), cell.accessibilityIdentifier == identifier { return cell }
            }
            try await Task.sleep(for: .milliseconds(50))
        }
        XCTFail("No row \(identifier)")
        throw NewsFeedUIError.timedOut
    }

    private func button(_ identifier: String, in cell: UIView) throws -> UIButton {
        try XCTUnwrap(descendants(cell).compactMap { $0 as? UIButton }.first { $0.accessibilityIdentifier == identifier })
    }

    private func makeDefaults() -> UserDefaults {
        let name = "AgentNewsFeedUITests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: name)!
        addTeardownBlock { UserDefaults(suiteName: name)?.removePersistentDomain(forName: name) }
        return defaults
    }

    private func makeItem(_ id: Int, longBody: Bool = false, day: Int = 20) -> ApiAgentV2NewsFeedItem {
        ApiAgentV2NewsFeedItem(
            eventId: id,
            deliveredAt: String(format: "2026-10-%02dT10:%02d:00Z", day, id),
            headline: "Headline \(id)",
            body: longBody ? Array(repeating: "News **market** text.", count: 12).joined(separator: "\n") : "News body \(id)."
        )
    }

    private func present(_ controller: UIViewController) -> UIWindow {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.rootViewController = UINavigationController(rootViewController: controller)
        window.makeKeyAndVisible()
        window.layoutIfNeeded()
        return window
    }

    private func descendants(_ view: UIView) -> [UIView] {
        view.subviews.flatMap { [$0] + descendants($0) }
    }

    private func waitUntil(file: StaticString = #filePath, line: UInt = #line, _ condition: () -> Bool) async throws {
        for _ in 0..<200 {
            if condition() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("News feed UI did not settle within 2 seconds", file: file, line: line)
        throw NewsFeedUIError.timedOut
    }
}

/// Pushes without the animation, which a test window can't finish between taps
private final class PushRecordingNavigationController: UINavigationController {
    override func pushViewController(_ viewController: UIViewController, animated: Bool) {
        super.pushViewController(viewController, animated: false)
    }
}

private enum NewsFeedUIError: Error {
    case timedOut
    case unavailable
}

@MainActor
private final class NewsFeedLinkDelegate: NSObject, WalletContextDelegate {
    var openedURLs: [URL] = []
    var isWalletReady: Bool { true }
    var isAppUnlocked: Bool { true }

    func bridgeIsReady() {}
    func walletIsReady(isReady: Bool) {}
    func restartApp() {}

    func handleDeeplink(url: URL, source: DeeplinkOpenSource) -> Bool {
        openedURLs.append(url)
        return true
    }
}

@MainActor
private final class NewsFeedUIClient: AgentNewsFeedClient {
    var first: Result<ApiAgentV2NewsFeedPage, Error>
    var older = ApiAgentV2NewsFeedPage(locale: "en", items: [])
    var pagesByCursor: [String: ApiAgentV2NewsFeedPage] = [:]
    var cursors: [String?] = []
    var digestHours: [Int] = []
    var digestMinutes: [Int] = []
    /// Holds the first page back until it returns
    var beforeFirstPage: (() async -> Void)?
    /// Holds an older page back until it returns
    var beforeOlderPage: (() async throws -> Void)?

    init(first: Result<ApiAgentV2NewsFeedPage, Error>) {
        self.first = first
    }

    func getNewsFeed(lang: String, cursor: String?, schedule: AgentNewsDigestSchedule, view: ApiAgentV2NewsFeedView = .all) async throws -> ApiAgentV2NewsFeedPage {
        cursors.append(cursor)
        digestHours.append(schedule.hour)
        digestMinutes.append(schedule.minute)
        if cursor == nil, let beforeFirstPage {
            await beforeFirstPage()
        }
        guard let cursor else { return try first.get() }
        try await beforeOlderPage?()
        return pagesByCursor[cursor] ?? older
    }
}
