import ContextMenuKit
import XCTest
import UIKit
@testable import UIAgent
import UIComponents
import WalletContext
import WalletCore
import WalletResources

@MainActor
final class AgentNewsPostCellTests: XCTestCase {
    override class func setUp() {
        super.setUp()
        _ = WalletResourcesBundle.bundle.load()
    }

    /// A source without a name shows its site without "www.", whatever the letters' case
    func testSourceWithoutANameShowsItsSiteWithoutWww() {
        let sources = AgentNewsPostView.Content.makeSources([
            .init(url: "https://WWW.Decrypt.co/news"),
            .init(url: "https://decrypt.co/other"),
        ])
        XCTAssertEqual(sources, [.init(name: "Decrypt.co", url: "https://WWW.Decrypt.co/news")])
    }

    /// Sources lists the sources the app can open, each by its name or its site, and opens the one picked; Copy gives
    /// the full post, and Share only its short link in the language it was shown in
    func testNewsMenuListsTheSourcesCopiesTheFullPostAndSharesOnlyItsLink() throws {
        let news = makeNews()
        var openedSources: [String] = []
        var sharedItems: [Any]?
        let items = AgentMessageMenuItems.makeItems(
            for: AgentNewsPostView.Content(news: news),
            locale: "ru",
            openSource: { openedSources.append($0) },
            share: { sharedItems = $0 }
        )
        guard case .submenu(let sources) = items.first else { return XCTFail("The menu has no Sources") }
        XCTAssertEqual(sources.title, lang("$agent_news_sources"))
        let sourceActions = sources.makePage().items.compactMap { item -> ContextMenuAction? in
            guard case .action(let action) = item else { return nil }
            return action
        }
        XCTAssertEqual(sourceActions.map(\.title), ["Market Source", "example.com"])
        sourceActions[1].handler?()
        XCTAssertEqual(openedSources, ["https://www.example.com/second"])

        let actions = items.compactMap { item -> ContextMenuAction? in
            guard case .action(let action) = item else { return nil }
            return action
        }
        XCTAssertEqual(actions.map(\.title), [lang("Copy"), lang("Share")])
        let pasteboard = UIPasteboard.withUniqueName()
        AgentClipboard.pasteboard = pasteboard
        defer {
            AgentClipboard.pasteboard = .general
            UIPasteboard.remove(withName: pasteboard.name)
        }
        actions[0].handler?()
        XCTAssertEqual(pasteboard.string, "Headline\n\nA bold report.\nSecond paragraph.\n\nhttps://example.com/first")
        actions[1].handler?()
        let shared = try XCTUnwrap(sharedItems)
        XCTAssertEqual(shared.count, 1)
        XCTAssertEqual(shared.first as? URL, URL(string: "https://my.tt/agent?news=3&lang=ru&utm_source=pulse_share"))
        let text = "Headline\n\nA bold report.\nSecond paragraph.\n\nhttps://example.com/first"
        XCTAssertEqual(AgentNewsPostView.Content(news: news).copyText, text)

        let oldNews = makeNews(body: nil, sourceURL: "ton://transfer/EQaddress", hasSecondSource: false)
        let oldItems = AgentMessageMenuItems.makeItems(
            for: AgentNewsPostView.Content(news: oldNews), locale: "en", openSource: { _ in }, share: { sharedItems = $0 }
        )
        let oldActions = oldItems.compactMap { item -> ContextMenuAction? in
            guard case .action(let action) = item else { return nil }
            return action
        }
        XCTAssertEqual(oldActions.map(\.title), [lang("Copy"), lang("Share")])
        XCTAssertEqual(oldItems.count, 2)
        oldActions[1].handler?()
        XCTAssertEqual(sharedItems?.last as? URL, URL(string: "https://my.tt/agent?news=3&lang=en&utm_source=pulse_share"))
        XCTAssertEqual(AgentNewsPostView.Content(news: oldNews).copyText, "Headline\n\nExcerpt\n\nton://transfer/EQaddress")
    }

    /// VoiceOver reads the post and its time without the source's name, and Copy keeps the first source's link
    func testAccessibilityReadsThePostWithoutItsSourceAndCopyKeepsTheFirstSource() throws {
        let cell = AgentNewsPostCell(frame: .zero)
        let news = makeNews()
        cell.configure(with: news)
        let post = try XCTUnwrap((cell.accessibilityElements as? [UIView])?.first)
        XCTAssertFalse(cell.isAccessibilityElement)
        XCTAssertTrue(post.isAccessibilityElement)
        XCTAssertTrue(post.accessibilityTraits.contains(.staticText))
        XCTAssertEqual(post.accessibilityIdentifier, "AgentNewsPost-3")
        XCTAssertEqual(
            post.accessibilityLabel,
            "Headline, A bold report.\nSecond paragraph., \(AgentNewsFeedContent.formatDiscussionTime(for: news.publishedAt))"
        )
        XCTAssertEqual(post.accessibilityCustomActions?.map(\.name), [lang("$agent_news_open_source"), lang("More actions")])
        XCTAssertEqual(cell.contextMenuCopyText, "Headline\n\nA bold report.\nSecond paragraph.\n\nhttps://example.com/first")
        var openedSources = 0
        cell.openSourceAction = { openedSources += 1 }
        let openSource = try XCTUnwrap(post.accessibilityCustomActions?.first)
        XCTAssertEqual(openSource.actionHandler?(openSource), true)
        XCTAssertEqual(openedSources, 1)
    }

    func testUnsupportedSourceHasNoOpenSourceActionAndOldCardsUseExcerpt() throws {
        let cell = AgentNewsPostCell(frame: .zero)
        cell.configure(with: makeNews(body: nil, sourceURL: "ton://transfer/EQaddress"))
        let post = try XCTUnwrap((cell.accessibilityElements as? [UIView])?.first)
        XCTAssertEqual(post.accessibilityCustomActions?.map(\.name), [lang("More actions")])
        XCTAssertEqual(cell.contextMenuCopyText, "Headline\n\nExcerpt\n\nton://transfer/EQaddress")

        let noBody = makeNews(body: "", excerpt: nil)
        cell.configure(with: noBody)
        XCTAssertNil(cell.newsView.postView.bodyText)
        XCTAssertEqual(post.accessibilityLabel, "Headline, \(AgentNewsFeedContent.formatDiscussionTime(for: noBody.publishedAt))")
    }

    /// A digest's post opened from elsewhere than the digests view is laid out as in All News, without a time: the
    /// digests' target in the avatar's place and the digest's title beside it, its headlines listed under them, each
    /// opening its news item, with nothing under them, without a picture or a source to open, keeping the post's menu
    func testDigestPostListsTheDigestsHeadlinesWithoutSourceOrPicture() throws {
        let digest = try JSONDecoder().decode(ApiAgentV2ThreadDigestCard.self, from: Data("""
        {"id":"en:2026-11-08T18:00:00.000Z","windowEnd":"2026-11-08T18:00:00.000Z","total":26,
         "top":[{"eventId":1,"headline":"Binance restored its tokens"},{"eventId":2,"headline":"BlackRock sold Bitcoin"}]}
        """.utf8))
        let cell = AgentNewsPostCell(frame: CGRect(x: 0, y: 0, width: 402, height: 600))
        cell.configure(with: AgentNewsPostView.Content(digest: digest))
        cell.layoutIfNeeded()
        let post = try XCTUnwrap((cell.accessibilityElements as? [UIView])?.first)
        let title = lang("$agent_digest_title")
        let labels = descendants(cell).compactMap { $0 as? UILabel }.filter { isShown($0, in: cell) }
        XCTAssertEqual(Set(labels.compactMap(\.text)), [title, "Binance restored its tokens", "BlackRock sold Bitcoin"])
        XCTAssertFalse(isShown(cell.newsView.postView.avatarView, in: cell))
        XCTAssertEqual(post.accessibilityIdentifier, "AgentDigestPost-\(digest.id)")
        XCTAssertEqual(post.accessibilityLabel, "\(title), Binance restored its tokens, BlackRock sold Bitcoin")
        XCTAssertEqual(
            post.accessibilityCustomActions?.map(\.name),
            [lang("More actions"), "Binance restored its tokens", "BlackRock sold Bitcoin"]
        )
        XCTAssertEqual(
            cell.contextMenuCopyText,
            "\(lang("$agent_digest_title"))\n\n• Binance restored its tokens\n• BlackRock sold Bitcoin"
        )
        XCTAssertTrue(try XCTUnwrap(descendants(cell).compactMap { $0 as? WImageView }.first).isHidden)

        let headlines = descendants(cell).compactMap { $0 as? UIButton }
            .filter { $0.accessibilityIdentifier?.hasPrefix("AgentNewsDigestHeadline-") == true }
        XCTAssertEqual(headlines.map(\.accessibilityLabel), ["Binance restored its tokens", "BlackRock sold Bitcoin"])
        var openedEventIds: [Int] = []
        cell.onDigestHeadlineTap = { openedEventIds.append($0) }
        headlines[1].sendActions(for: .touchUpInside)
        XCTAssertEqual(openedEventIds, [2])
        // The headlines' squares stand at the post's leading edge, under the target, and their text past them
        let postView = cell.newsView.postView
        for text in ["Binance restored its tokens", "BlackRock sold Bitcoin"] {
            let label = try XCTUnwrap(labels.first { $0.text == text })
            XCTAssertEqual(
                label.convert(label.bounds, to: postView).minX, AgentNewsDigestHeadlinesView.textLeading, accuracy: 0.5
            )
        }
    }

    /// A digest's post opened from the digests view starts with its headlines, without the target or a title, as its
    /// card there does, the first row where a news post's avatar starts, VoiceOver reading it by its headlines, and
    /// flies as its headlines alone, each apart from its square
    func testDigestPostFromTheDigestsViewStartsWithItsHeadlines() throws {
        let digest = ApiAgentV2ThreadDigestCard(
            id: "digest-1",
            windowEnd: "2026-11-08T18:00:00.000Z",
            total: 3,
            top: [ApiAgentV2DigestHeadline(eventId: 1, headline: "Binance restored its tokens")]
        )
        let cell = AgentNewsPostCell(frame: CGRect(x: 0, y: 0, width: 402, height: 600))
        cell.configure(with: AgentNewsPostView.Content(digest: digest, feedView: .digests))
        cell.layoutIfNeeded()
        let post = try XCTUnwrap((cell.accessibilityElements as? [UIView])?.first)
        let shownTexts = Set(
            descendants(cell).compactMap { $0 as? UILabel }.filter { isShown($0, in: cell) }.compactMap(\.text)
        )
        XCTAssertEqual(shownTexts, ["Binance restored its tokens"])
        XCTAssertFalse(descendants(cell).contains { $0 is AgentNewsDigestMarkView && isShown($0, in: cell) })
        XCTAssertTrue(isShown(post, in: cell))
        XCTAssertEqual(post.accessibilityIdentifier, "AgentDigestPost-\(digest.id)")
        XCTAssertEqual(post.accessibilityLabel, "Binance restored its tokens")
        XCTAssertEqual(
            post.accessibilityCustomActions?.map(\.name), [lang("More actions"), "Binance restored its tokens"]
        )
        let parts = cell.newsView.postView.makeFlightParts()
        XCTAssertEqual(parts.map(\.kind), [.digestHeadline(1), .digestSquare(1)])
        let squareSize = AgentNewsStreamMetrics.avatarSize
        XCTAssertEqual(parts.last?.frame.size, CGSize(width: squareSize, height: squareSize))
        XCTAssertEqual(parts.last?.frame.minX ?? -1, 0, accuracy: 0.5)

        // The first row's square and headline start where a news post's avatar does, at the post's top
        let newsCell = AgentNewsPostCell(frame: CGRect(x: 0, y: 0, width: 402, height: 600))
        newsCell.configure(with: makeNews())
        newsCell.layoutIfNeeded()
        let avatar = newsCell.newsView.postView.avatarView
        let headline = try XCTUnwrap(
            descendants(cell).compactMap { $0 as? UILabel }.first { $0.text == "Binance restored its tokens" }
        )
        XCTAssertEqual(
            headline.convert(headline.bounds, to: cell).minY,
            avatar.convert(avatar.bounds, to: newsCell).minY,
            accuracy: 0.5
        )
    }

    /// An unread digest in the digests view, which leaves out its title, shows its dot after its first headline as an
    /// unread news post shows one after its headline: at the text's end, as far past the headline, level with its first
    /// line's capitals, the headline still starting at the post's top, and VoiceOver reads it as unread
    func testUnreadDigestInTheDigestsViewShowsItsDotAfterItsFirstHeadline() throws {
        _ = WalletResourcesBundle.bundle.load()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 800))
        window.isHidden = false
        defer { window.isHidden = true }
        let headline = "Binance restored the tokens it had paused while it moved its wallets to another network"
        let digestPost = AgentNewsStreamPostView()
        digestPost.configure(
            digestHeadlines: [
                ApiAgentV2DigestHeadline(eventId: 1, headline: headline),
                ApiAgentV2DigestHeadline(eventId: 2, headline: "BlackRock sold Bitcoin"),
            ],
            isInDigestsView: true,
            date: Date(),
            time: "21:00"
        )
        let newsPost = AgentNewsStreamPostView()
        newsPost.configure(
            headline: headline,
            body: "A report.",
            pictureURL: nil,
            time: "21:00",
            avatarSeed: "news-1",
            avatarEmoji: nil
        )
        var dots: [CGRect] = []
        var headlines: [CGRect] = []
        for post in [digestPost, newsPost] {
            post.setUnread(true)
            window.addSubview(post)
            post.widthAnchor.constraint(equalToConstant: 370).isActive = true
            post.frame = CGRect(x: 16, y: 100, width: 370, height: 0)
            post.updateTextWidths(forPostWidth: 370)
            post.frame.size.height = post.systemLayoutSizeFitting(
                CGSize(width: 370, height: UIView.layoutFittingCompressedSize.height),
                withHorizontalFittingPriority: .required,
                verticalFittingPriority: .fittingSizeLevel
            ).height
            post.layoutIfNeeded()
            post.layoutIfNeeded()
            let shownDots = descendants(post).filter { $0 is AgentUnreadBadgeView && isShown($0, in: post) }
            XCTAssertEqual(shownDots.count, 1)
            let dot = try XCTUnwrap(shownDots.first)
            let label = try XCTUnwrap(descendants(post).compactMap { $0 as? UILabel }.first { $0.text == headline })
            dots.append(dot.convert(dot.bounds, to: post))
            headlines.append(label.convert(label.bounds, to: post))
        }
        XCTAssertEqual(dots[0].maxX, 370, accuracy: 0.5)
        XCTAssertEqual(dots[0].minX - headlines[0].maxX, AgentNewsStreamMetrics.titleDotSpacing, accuracy: 0.5)
        XCTAssertEqual(dots[0].minX - headlines[0].maxX, dots[1].minX - headlines[1].maxX, accuracy: 0.5)
        XCTAssertEqual(dots[0].midY - headlines[0].minY, dots[1].midY - headlines[1].minY, accuracy: 1)
        XCTAssertEqual(headlines[0].minY, 0, accuracy: 0.5)
        XCTAssertEqual(digestPost.accessibilityPostElement.accessibilityValue, lang("Unread"))
    }

    func testFailedImageIsHiddenAndRequestsHeightUpdate() async throws {
        let cell = AgentNewsPostCell(frame: .zero)
        var heightChanges = 0
        cell.onPreferredHeightChanged = { heightChanges += 1 }
        cell.configure(with: makeNews(imageURL: "invalid-news-image://unavailable"))
        let image = try XCTUnwrap(descendants(cell).compactMap { $0 as? WImageView }.first)
        for _ in 0..<200 {
            if image.isHidden, heightChanges > 0 { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertTrue(image.isHidden)
        XCTAssertNil(image.image)
        XCTAssertEqual(heightChanges, 1)
    }

    func testPrepareForReuseClearsContentActionsAndImage() throws {
        let cell = AgentNewsPostCell(frame: .zero)
        cell.configure(with: makeNews())
        cell.openSourceAction = {}
        cell.contextMenuConfigurationProvider = { nil }
        cell.onPreferredHeightChanged = {}
        let post = try XCTUnwrap((cell.accessibilityElements as? [UIView])?.first)
        let image = try XCTUnwrap(descendants(cell).compactMap { $0 as? WImageView }.first)

        cell.prepareForReuse()

        XCTAssertNil(cell.contextMenuCopyText)
        XCTAssertNil(cell.openSourceAction)
        XCTAssertNil(cell.contextMenuConfigurationProvider)
        XCTAssertNil(cell.onPreferredHeightChanged)
        XCTAssertNil(post.accessibilityLabel)
        XCTAssertNil(post.accessibilityIdentifier)
        XCTAssertNil(post.accessibilityCustomActions)
        XCTAssertTrue(image.isHidden)
        XCTAssertNil(image.image)
        XCTAssertTrue(descendants(cell).compactMap { $0 as? UILabel }.allSatisfy { $0.text == nil })
    }

    func testFollowupsAppearUnderThePostAndAreClearedOnReuse() throws {
        let cell = AgentNewsPostCell(frame: CGRect(x: 0, y: 0, width: 402, height: 400))
        cell.configure(with: makeNews())
        cell.configureFollowups([
            AgentMessageControl(id: "action:open", title: "Open Portfolio", isEnabled: true),
            AgentMessageControl(id: "followup:why", title: "Why does it matter?", isEnabled: true, kind: .followup),
            AgentMessageControl(id: "followup:next", title: "What happens next?", isEnabled: false, kind: .followup),
        ])
        var tappedControls: [String] = []
        cell.onFollowupTap = { tappedControls.append($0) }
        let elements = try XCTUnwrap(cell.accessibilityElements as? [UIView])
        XCTAssertEqual(elements.count, 2)
        let followups = elements[1]
        let buttons = descendants(cell).compactMap { $0 as? AgentSuggestionButton }

        XCTAssertFalse(followups.isHidden)
        XCTAssertEqual(buttons.map(\.accessibilityLabel), ["Why does it matter?", "What happens next?"])
        XCTAssertTrue(buttons.allSatisfy { $0.isDescendant(of: followups) && $0.accessibilityIdentifier == "agent_followup" })
        XCTAssertEqual(buttons.map(\.isEnabled), [true, false])
        buttons[0].sendActions(for: .touchUpInside)
        XCTAssertEqual(tappedControls, ["followup:why"])

        cell.prepareForReuse()

        XCTAssertNil(cell.onFollowupTap)
        XCTAssertTrue(followups.isHidden)
        XCTAssertTrue(descendants(cell).compactMap { $0 as? AgentSuggestionButton }.isEmpty)
    }

    func testPostKeepsItsHeightWhenLoadingSuggestionsAreReplaced() throws {
        let cell = AgentNewsPostCell(frame: CGRect(x: 0, y: 0, width: 402, height: 900))
        cell.configure(with: makeNews(imageURL: "https://example.invalid/news.png"))
        let image = try XCTUnwrap(descendants(cell).compactMap { $0 as? WImageView }.first)
        let suggestions = [
            AgentMessageControl(id: "followup:why", title: "Why does it matter?", isEnabled: true, kind: .followup),
            AgentMessageControl(id: "followup:next", title: "What happens next?", isEnabled: true, kind: .followup),
        ]
        var postFrames: [CGRect] = []
        for state in 0..<3 {
            cell.configureFollowups(state == 1 ? suggestions : [], isLoading: state == 0)
            // Measured from the row's estimated height, then from the height the previous state gave it
            layOut(cell)
            postFrames.append(cell.postView.convert(cell.postView.bounds, to: cell))
            // The picture takes the post's full width, 9:16, under its text
            let imageFrame = image.convert(image.bounds, to: cell.postView)
            XCTAssertEqual(imageFrame.width, cell.postView.bounds.width, accuracy: 0.5)
            XCTAssertEqual(imageFrame.height, imageFrame.width * 9 / 16, accuracy: 0.5)
            XCTAssertEqual(imageFrame.maxY, cell.postView.bounds.height, accuracy: 0.5)
        }
        // The post never absorbs the row's estimated or previous height
        let heights = postFrames.map(\.height)
        for height in heights {
            XCTAssertEqual(height, heights[0], accuracy: 0.5, "\(heights)")
        }
        XCTAssertEqual(postFrames[0].width, 402 - 2 * AgentMessageCellMetrics.horizontalInset, accuracy: 0.5)
    }

    /// A post flies as its avatar, time and content, each a picture at its place in the post, which a flight moves
    /// between the feed's layout, the content beside the avatar, and a discussion's, the content under a header of a
    /// small avatar, "News", which fades in, and the time at its end
    func testFlightPartsArePicturesOfThePostsPartsAtTheirPlaces() throws {
        _ = WalletResourcesBundle.bundle.load()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 800))
        let post = AgentNewsStreamPostView()
        post.configure(
            headline: "Headline", body: "A report.", pictureURL: nil, time: "21:00", avatarSeed: "news-1", avatarEmoji: nil
        )
        window.addSubview(post)
        // The post is as wide as a feed's row lays it out
        post.widthAnchor.constraint(equalToConstant: 370).isActive = true
        window.isHidden = false
        defer { window.isHidden = true }
        func layOut() {
            post.frame = CGRect(x: 16, y: 100, width: 370, height: 0)
            post.updateTextWidths(forPostWidth: 370)
            post.frame.size.height = post.systemLayoutSizeFitting(
                CGSize(width: 370, height: UIView.layoutFittingCompressedSize.height),
                withHorizontalFittingPriority: .required,
                verticalFittingPriority: .fittingSizeLevel
            ).height
            post.layoutIfNeeded()
        }
        layOut()

        let parts = post.makeFlightParts()
        // Without a picture the post flies as its avatar, time and content
        XCTAssertEqual(parts.map(\.kind), [.avatar, .time, .content])
        let views: [UIView] = [post.avatarView, post.timeLabel, post.contentStack]
        for (part, view) in zip(parts, views) {
            XCTAssertEqual(part.frame, view.convert(view.bounds, to: post))
            XCTAssertEqual(part.view.bounds.size, view.bounds.size)
        }
        // The post's flight picture carries them, when the post is on the screen to be pictured
        if let picture = post.makeFlightSnapshot()?.view {
            XCTAssertEqual((picture as? AgentNewsFlightSnapshotView)?.parts.map(\.kind), parts.map(\.kind))
        }
        let feedParts = parts.map(\.frame)
        XCTAssertGreaterThan(feedParts[2].minX, feedParts[0].maxX)
        XCTAssertGreaterThan(feedParts[1].minY, feedParts[0].maxY)

        post.isHeadedByAvatar = true
        layOut()
        let discussion = post.makeFlightParts()
        XCTAssertEqual(discussion.map(\.kind), [.avatar, .time, .content, .author])
        XCTAssertEqual(post.authorLabel.text, lang("News"))
        let discussionParts = discussion.map(\.frame)
        XCTAssertEqual(discussionParts[0].size, CGSize(width: 22, height: 22))
        XCTAssertGreaterThan(discussionParts[3].minX, discussionParts[0].maxX)
        XCTAssertGreaterThan(discussionParts[1].minX, discussionParts[3].maxX)
        XCTAssertEqual(discussionParts[1].maxX, 370, accuracy: 0.5)
        XCTAssertEqual(discussionParts[1].midY, discussionParts[0].midY, accuracy: 1)
        XCTAssertGreaterThan(discussionParts[2].minY, discussionParts[0].maxY)
        XCTAssertEqual(discussionParts[2].minX, 0, accuracy: 0.5)
    }

    /// The picture flies on its own, as one picture filling the frames it moves through, rather than as part of the
    /// content, whose text cross-fades between the feed's wrapping and the discussion's
    func testFlightPictureFliesThePostsPictureOnItsOwn() throws {
        _ = WalletResourcesBundle.bundle.load()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 800))
        let post = AgentNewsStreamPostView()
        post.configure(
            headline: "Headline",
            body: "A report.",
            pictureURL: URL(string: "https://example.invalid/news.png"),
            time: "21:00",
            avatarSeed: "news-1",
            avatarEmoji: nil
        )
        window.addSubview(post)
        window.isHidden = false
        defer { window.isHidden = true }
        post.frame = CGRect(x: 16, y: 100, width: 370, height: 0)
        post.updateTextWidths(forPostWidth: 370)
        post.frame.size.height = post.systemLayoutSizeFitting(
            CGSize(width: 370, height: UIView.layoutFittingCompressedSize.height),
            withHorizontalFittingPriority: .required,
            verticalFittingPriority: .fittingSizeLevel
        ).height
        post.layoutIfNeeded()

        let parts = post.makeFlightParts()
        XCTAssertEqual(parts.map(\.kind), [.avatar, .time, .content, .picture])
        let picture = try XCTUnwrap(parts.last?.view as? UIImageView)
        XCTAssertEqual(parts.last?.frame, post.pictureView.convert(post.pictureView.bounds, to: post))
        XCTAssertEqual(picture.contentMode, post.pictureView.contentMode)
        XCTAssertTrue(picture.clipsToBounds)
        XCTAssertFalse(post.pictureView.layer.isHidden)
    }

    func testSuggestionsHangFromThePostAsFromAnAnswer() async throws {
        try XCTSkipIf(UIAccessibility.isReduceMotionEnabled, "Reduce Motion shows the suggestions at once")
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
            throw XCTSkip("Composed motion requires an app-hosted test")
        }
        let host = UIViewController()
        let window = makeKeyWindow(showing: host)
        window.windowScene = scene
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        let cell = AgentNewsPostCell(frame: CGRect(x: 0, y: 0, width: 402, height: 100))
        host.view.addSubview(cell)
        cell.configure(with: makeNews())
        cell.configureFollowups([])
        layOut(cell)
        let postHeight = cell.postView.bounds.height

        let followups = [
            AgentMessageControl(id: "followup:why", title: "Why does it matter?", isEnabled: true, kind: .followup),
            AgentMessageControl(id: "followup:next", title: "What happens next?", isEnabled: true, kind: .followup),
        ]
        cell.configureFollowups(followups)
        layOut(cell)
        let buttons = descendants(cell).compactMap { $0 as? AgentSuggestionButton }
        let frames = buttons.map { $0.convert($0.bounds, to: cell) }.sorted { $0.minY < $1.minY }
        let post = cell.newsView.convert(cell.newsView.bounds, to: cell)

        // The post keeps its height, and the first suggestion stands as far below its room as the next below the first
        XCTAssertEqual(cell.postView.bounds.height, postHeight, accuracy: 0.5)
        XCTAssertEqual(frames.count, 2)
        XCTAssertEqual(frames[0].minY - post.maxY, AgentSuggestionButton.spacing, accuracy: 0.5)
        XCTAssertEqual(frames[1].minY - frames[0].maxY, AgentSuggestionButton.spacing, accuracy: 0.5)
        // Suggestions that arrive for the post on screen rise into place, and configuring the post again, as the chat
        // does on every update, leaves them rising
        XCTAssertTrue(buttons.allSatisfy { $0.layer.animationKeys()?.isEmpty == false })
        cell.configureFollowups(followups)
        XCTAssertTrue(buttons.allSatisfy { $0.layer.animationKeys()?.isEmpty == false })
        buttons.forEach { $0.layer.removeAllAnimations() }
        cell.revealFollowups()
        XCTAssertTrue(buttons.allSatisfy { $0.layer.animationKeys()?.isEmpty == false })

        cell.configureFollowups([])
        layOut(cell)
        XCTAssertEqual(cell.postView.bounds.height, postHeight, accuracy: 0.5)

        // The chat configures its rows in updates without animation, as a news discussion does with its post while it
        // still opens and again once it can be written in: the suggestions rise all the same, and end as enabled as
        // they are by then
        let heldBack = followups.map { AgentMessageControl(id: $0.id, title: $0.title, isEnabled: false, kind: .followup) }
        UIView.performWithoutAnimation {
            cell.configureFollowups(heldBack)
            cell.configureFollowups(followups)
        }
        let arrived = descendants(cell).compactMap { $0 as? AgentSuggestionButton }
        XCTAssertEqual(arrived.count, 2)
        XCTAssertTrue(arrived.allSatisfy { $0.layer.animationKeys()?.isEmpty == false })
        let revealStarts = try arrived.map {
            try XCTUnwrap($0.layer.animation(forKey: "agentFollowupRevealOpacity")).beginTime
        }
        XCTAssertEqual(revealStarts[1] - revealStarts[0], 0.15, accuracy: 0.01)
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertGreaterThan(arrived[0].layer.presentation()?.opacity ?? 0, 0.05)
        XCTAssertLessThan(arrived[1].layer.presentation()?.opacity ?? 1, 0.01)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertTrue(arrived.allSatisfy { button in
            button.isEnabled && button.alpha == 1 && abs((button.layer.presentation()?.opacity ?? 1) - 1) < 0.01
        })

        // A delayed discussion response does not replay the sequence once its placeholders have appeared.
        cell.configureFollowups([], isLoading: true)
        layOut(cell)
        try await Task.sleep(for: .seconds(AgentNewsPostCell.followupPlaceholderDelay + 0.65))
        XCTAssertTrue(cell.showsFollowupPlaceholders)
        cell.configureFollowups(followups)
        layOut(cell)
        let replacementButtons = descendants(cell).compactMap { $0 as? AgentSuggestionButton }
        let replacementStarts = try replacementButtons.map { try XCTUnwrap($0.contentAppearance).beginTime }
        XCTAssertEqual(replacementStarts.count, 2)
        XCTAssertEqual(replacementStarts[1] - replacementStarts[0], 0, accuracy: 0.02)
    }

    /// Suggestions that come within `followupPlaceholderDelay` come in on their own, with no placeholder before them,
    /// and a post that stops waiting for them sooner, through a failure or a reuse, never gets placeholders
    func testSuggestionsWithinASecondComeInWithoutPlaceholders() async throws {
        let (cell, window) = try makeHostedCell()
        defer { window.isHidden = true }
        cell.configureFollowups([], isLoading: true)
        layOut(cell)
        XCTAssertFalse(cell.showsFollowupPlaceholders)
        XCTAssertTrue(placeholders(in: cell).isEmpty)

        try await Task.sleep(for: .seconds(AgentNewsPostCell.followupPlaceholderDelay / 2))
        cell.configureFollowups(makeFollowups(), isLoading: true)
        layOut(cell)
        let buttons = descendants(cell).compactMap { $0 as? AgentSuggestionButton }
        XCTAssertEqual(buttons.count, 2)
        XCTAssertTrue(placeholders(in: cell).isEmpty)
        if !UIAccessibility.isReduceMotionEnabled {
            XCTAssertTrue(buttons.allSatisfy { $0.layer.animation(forKey: "agentFollowupRevealOpacity") != nil },
                          "The suggestions come in with their own entrance")
            XCTAssertTrue(buttons.allSatisfy { $0.contentAppearance == nil && $0.pillFrameOverride == nil },
                          "No placeholder turns into them")
        }
        try await Task.sleep(for: .seconds(AgentNewsPostCell.followupPlaceholderDelay))
        XCTAssertTrue(placeholders(in: cell).isEmpty, "The delay ends with the wait")

        // A failure before the delay: the post stops waiting, with nothing coming in after it
        let failed = AgentNewsPostCell(frame: cell.frame)
        cell.superview?.addSubview(failed)
        failed.configure(with: makeNews())
        failed.configureFollowups([], isLoading: true)
        // Leaving the chat before the delay: the cell goes back to the pool
        let left = AgentNewsPostCell(frame: cell.frame)
        cell.superview?.addSubview(left)
        left.configure(with: makeNews())
        left.configureFollowups([], isLoading: true)
        try await Task.sleep(for: .seconds(AgentNewsPostCell.followupPlaceholderDelay / 2))
        failed.configureFollowups([], isLoading: false)
        left.prepareForReuse()
        try await Task.sleep(for: .seconds(AgentNewsPostCell.followupPlaceholderDelay))
        for post in [failed, left] {
            XCTAssertFalse(post.showsFollowupPlaceholders)
            XCTAssertTrue(placeholders(in: post).isEmpty)
        }
    }

    /// Suggestions that take longer than `followupPlaceholderDelay` get placeholders then, which come in one by one out of
    /// a blur and turn into the suggestions once they arrive
    func testPlaceholdersShowOnceTheSuggestionsTakeASecondAndGiveWayToThem() async throws {
        let (cell, window) = try makeHostedCell()
        defer { window.isHidden = true }
        var heightChanges = 0
        cell.onPreferredHeightChanged = { heightChanges += 1 }
        cell.configureFollowups([], isLoading: true)
        layOut(cell)
        try await Task.sleep(for: .seconds(AgentNewsPostCell.followupPlaceholderDelay * 0.8))
        XCTAssertTrue(placeholders(in: cell).isEmpty, "Not before the delay")
        // The chat configures the post again on its updates meanwhile, which keeps the delay running
        cell.configureFollowups([], isLoading: true)

        var shown: [AgentSuggestionButton] = []
        for _ in 0..<100 where shown.isEmpty {
            try await Task.sleep(for: .milliseconds(10))
            shown = placeholders(in: cell)
        }
        XCTAssertEqual(shown.count, 3)
        XCTAssertTrue(cell.showsFollowupPlaceholders)
        // Each is a suggestion's pill, with its fill and border, and the passing light inside it alone
        layOut(cell)
        for placeholder in shown {
            XCTAssertEqual(placeholder.bounds.height, AgentSuggestionButton.height, accuracy: 0.5)
            XCTAssertEqual(descendants(placeholder).compactMap { $0 as? AgentSuggestionBackgroundView }.count, 1)
            let light = try XCTUnwrap(placeholder.pillOverlayView as? AgentMessagesSkeletonView)
            let pill = try XCTUnwrap(light.superview)
            XCTAssertEqual(light.frame, pill.bounds)
            XCTAssertFalse(placeholder.isUserInteractionEnabled)
            XCTAssertFalse(placeholder.isAccessibilityElement)
        }
        layOut(cell)
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(heightChanges, 1, "The chat measures the post's row again for its placeholders")
        if !UIAccessibility.isReduceMotionEnabled {
            let starts = try shown.map { try XCTUnwrap($0.layer.animation(forKey: "agentFollowupRevealOpacity")).beginTime }
            XCTAssertEqual(starts[1] - starts[0], 0.15, accuracy: 0.01, "The placeholders come in one by one")
            // Each comes into focus out of its own blur and rises into place, as a suggestion does
            for placeholder in shown {
                let blur = try XCTUnwrap(placeholder.layer.animation(forKey: "agentFollowupRevealBlur") as? CABasicAnimation)
                XCTAssertEqual(blur.fromValue as? CGFloat, BlurTransition.radius)
                XCTAssertNotNil(placeholder.layer.animation(forKey: "agentFollowupRevealOffset"))
            }
        }

        try await Task.sleep(for: .milliseconds(700))
        cell.configureFollowups(makeFollowups(), isLoading: true)
        layOut(cell)
        XCTAssertFalse(cell.showsFollowupPlaceholders)
        XCTAssertTrue(placeholders(in: cell).isEmpty)
        let buttons = descendants(cell).compactMap { $0 as? AgentSuggestionButton }
        XCTAssertEqual(buttons.map(\.accessibilityLabel), ["Why does it matter?", "What happens next?"])
        // The suggestions fill the placeholders' own pills, so the fill and the border stay as they are
        XCTAssertEqual(buttons.map(ObjectIdentifier.init), shown.prefix(2).map(ObjectIdentifier.init))
        XCTAssertTrue(buttons.allSatisfy { $0.isUserInteractionEnabled && $0.isAccessibilityElement })
        if !UIAccessibility.isReduceMotionEnabled {
            // Only the titles come in, as each pill goes from its placeholder's width to its title's
            XCTAssertTrue(buttons.allSatisfy { $0.contentAppearance != nil }, "The titles fade in")
            XCTAssertEqual(try XCTUnwrap(buttons[0].pillFrameOverride).width, 230, accuracy: 0.5)
            XCTAssertEqual(try XCTUnwrap(buttons[1].pillFrameOverride).width, 270, accuracy: 0.5)
            try await Task.sleep(for: .milliseconds(500))
        }
        XCTAssertTrue(buttons.allSatisfy { $0.pillFrameOverride == nil && $0.pillOverlayView == nil })
        XCTAssertTrue(buttons.allSatisfy { abs($0.bounds.width - $0.intrinsicContentSize.width) < 1 })
    }

    /// The post opens as Telegram heads a channel's post, without a bubble: its small avatar, "News" and the time at the
    /// header's end head it, and its headline runs under them as wide as the Agent's answers, without the source's name
    func testPostIsHeadedByItsAvatarAndTimeOverItsText() throws {
        let cell = AgentNewsPostCell(frame: CGRect(x: 0, y: 0, width: 402, height: 100))
        let news = makeNews()
        cell.configure(with: news)
        layOut(cell)

        XCTAssertTrue(descendants(cell).compactMap { $0 as? AgentBubbleBackgroundView }.isEmpty)
        let post = cell.newsView.postView
        XCTAssertEqual(post.timeLabel.text, AgentNewsFeedContent.formatDiscussionTime(for: news.publishedAt))
        XCTAssertFalse(descendants(cell).compactMap { $0 as? UILabel }.contains { $0.text?.contains("Market Source") == true })
        let avatar = post.avatarView.convert(post.avatarView.bounds, to: cell)
        let time = post.timeLabel.convert(post.timeLabel.bounds, to: cell)
        let headline = try XCTUnwrap(descendants(cell).compactMap { $0 as? UILabel }.first { $0.text == news.headline })
        let headlineFrame = headline.convert(headline.bounds, to: cell)
        // The 22 pt avatar 16 pt from the leading edge, as the answers' text, the time at the header's end, and the
        // headline 10 pt under it, from its leading edge to 16 pt from the trailing one
        XCTAssertEqual(avatar, CGRect(x: 16, y: avatar.minY, width: 22, height: 22))
        XCTAssertEqual(time.maxX, 402 - 16, accuracy: 0.5)
        XCTAssertEqual(time.midY, avatar.midY, accuracy: 0.5)
        XCTAssertEqual(headlineFrame.minX, 16, accuracy: 0.5)
        XCTAssertEqual(headlineFrame.maxX, 402 - 16, accuracy: 0.5)
        XCTAssertEqual(headlineFrame.minY, avatar.maxY + 10, accuracy: 0.5)
    }

    func testDiscussionTimeShowsTheDateForEarlierNews() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let now = AgentV2DateParser.date("2026-10-24T12:00:00Z")
        let russian = Locale(identifier: "ru_RU")
        XCTAssertEqual(
            AgentNewsFeedContent.formatDiscussionTime(
                for: "2026-10-24T09:05:00Z", relativeTo: now, calendar: calendar, locale: russian, hourCycle: .zeroToTwentyThree
            ),
            "09:05"
        )
        let earlier = AgentNewsFeedContent.formatDiscussionTime(
            for: "2026-07-20T15:38:00Z", relativeTo: now, calendar: calendar, locale: russian, hourCycle: .zeroToTwentyThree
        )
        XCTAssertTrue(earlier.contains("20"))
        XCTAssertTrue(earlier.contains("июл"))
        XCTAssertFalse(earlier.contains("июл."))
        XCTAssertTrue(earlier.hasSuffix("15:38"))
        let lastYear = AgentNewsFeedContent.formatDiscussionTime(
            for: "2025-07-20T15:38:00Z", relativeTo: now, calendar: calendar, locale: russian, hourCycle: .zeroToTwentyThree
        )
        XCTAssertTrue(lastYear.contains("2025"))
        XCTAssertFalse(lastYear.contains("г"), "The year goes without its abbreviated word")
        let september = AgentNewsFeedContent.formatDiscussionTime(
            for: "2026-09-04T15:38:00Z", relativeTo: now, calendar: calendar, locale: russian, hourCycle: .zeroToTwentyThree
        )
        XCTAssertTrue(september.hasPrefix("4 сен"))
    }

    /// The discussion's time is on the device's 12- or 24-hour clock in the app's language, as the feed's cards are
    func testDiscussionTimeFollowsTheHourCycle() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let now = AgentV2DateParser.date("2026-10-24T18:00:00Z")
        let english = Locale(identifier: "en")
        func format(_ timestamp: String, _ hourCycle: Locale.HourCycle) -> String {
            AgentNewsFeedContent.formatDiscussionTime(
                for: timestamp, relativeTo: now, calendar: calendar, locale: english, hourCycle: hourCycle
            )
        }
        XCTAssertEqual(format("2026-10-24T15:38:00Z", .zeroToTwentyThree), "15:38")
        let today = format("2026-10-24T15:38:00Z", .oneToTwelve)
        XCTAssertTrue(today.hasPrefix("3:38"))
        XCTAssertTrue(today.contains("PM"))
        let earlier = format("2026-07-20T15:38:00Z", .zeroToTwentyThree)
        XCTAssertTrue(earlier.contains("Jul"))
        XCTAssertTrue(earlier.hasSuffix("15:38"))
        let earlierOnTwelveHours = format("2026-07-20T15:38:00Z", .oneToTwelve)
        XCTAssertTrue(earlierOnTwelveHours.contains("3:38"))
        XCTAssertTrue(earlierOnTwelveHours.contains("PM"))
    }

    func testBubblesSqueezeAsTheirMenuPressBuilds() {
        let messageCell = AgentMessageCell(frame: CGRect(x: 0, y: 0, width: 402, height: 80))
        messageCell.configure(with: AgentMessage(role: .assistant, text: "An answer", isStreaming: false), onURLTap: { _ in })
        let postCell = AgentNewsPostCell(frame: CGRect(x: 0, y: 0, width: 402, height: 300))
        postCell.configure(with: makeNews())
        for cell in [messageCell, postCell] as [UICollectionViewCell] {
            XCTAssertTrue(hasPressAnimation(in: cell.contentView), "\(type(of: cell))")
        }
    }

    /// Whether `view` or a view in it opens a menu with Telegram's press-down
    private func hasPressAnimation(in view: UIView) -> Bool {
        let hasRecognizer = view.gestureRecognizers?.contains {
            String(describing: type(of: $0)) == "ContextMenuPressAnimationGestureRecognizer"
        } ?? false
        return hasRecognizer || view.subviews.contains { hasPressAnimation(in: $0) }
    }

    private func makeNews(
        body: String? = "A **bold** report.\nSecond paragraph.",
        excerpt: String? = "Excerpt",
        sourceURL: String = "https://example.com/first",
        imageURL: String? = nil,
        hasSecondSource: Bool = true
    ) -> ApiAgentV2ThreadNewsCard {
        .init(
            eventId: 3,
            headline: "Headline",
            excerpt: excerpt,
            imageUrl: imageURL,
            publishedAt: "2026-10-20T10:30:00Z",
            source: "Old source",
            body: body,
            sources: [.init(name: "Market Source", url: sourceURL)]
                + (hasSecondSource ? [.init(url: "https://www.example.com/second")] : [])
        )
    }

    private func makeFollowups() -> [AgentMessageControl] {
        [
            AgentMessageControl(id: "followup:why", title: "Why does it matter?", isEnabled: true, kind: .followup),
            AgentMessageControl(id: "followup:next", title: "What happens next?", isEnabled: true, kind: .followup),
        ]
    }

    /// A post in a window, where its suggestions' entrances play
    private func makeHostedCell() throws -> (AgentNewsPostCell, UIWindow) {
        let host = UIViewController()
        let window = makeKeyWindow(showing: host)
        if let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first {
            window.windowScene = scene
        }
        window.makeKeyAndVisible()
        let cell = AgentNewsPostCell(frame: CGRect(x: 0, y: 0, width: 402, height: 100))
        host.view.addSubview(cell)
        cell.configure(with: makeNews())
        cell.configureFollowups([])
        layOut(cell)
        return (cell, window)
    }

    /// The suggestions' pills that stand in for them while they load
    private func placeholders(in cell: AgentNewsPostCell) -> [AgentSuggestionButton] {
        descendants(cell).compactMap { $0 as? AgentSuggestionButton }.filter {
            !$0.isHidden && $0.accessibilityIdentifier == AgentFollowupView.placeholderIdentifier
        }
    }

    /// Gives `cell` the height its content needs at its width and lays it out
    private func layOut(_ cell: AgentNewsPostCell) {
        cell.layoutIfNeeded()
        cell.frame.size.height = cell.contentView.systemLayoutSizeFitting(
            CGSize(width: cell.bounds.width, height: UIView.layoutFittingCompressedSize.height),
            withHorizontalFittingPriority: .required,
            verticalFittingPriority: .fittingSizeLevel
        ).height
        cell.layoutIfNeeded()
    }

    private func isShown(_ view: UIView, in root: UIView) -> Bool {
        var current: UIView? = view
        while let ancestor = current, ancestor !== root {
            if ancestor.isHidden { return false }
            current = ancestor.superview
        }
        return true
    }

    private func descendants(_ view: UIView) -> [UIView] {
        view.subviews.flatMap { [$0] + descendants($0) }
    }
}
