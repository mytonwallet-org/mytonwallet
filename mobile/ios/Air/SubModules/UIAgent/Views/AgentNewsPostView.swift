import ContextMenuKit
import UIKit
import UIComponents
import WalletContext
import WalletCore

/// The post a news or digest discussion starts with, without a bubble, as wide as the Agent's answers: a news item
/// headed, as Telegram heads a channel's post, by the small avatar of its topic, "News" and the time, with the headline,
/// text and picture under them, or the digest's box of headlines as the feed's view it was opened from shows it. The
/// discussion hangs its follow-ups under it.
final class AgentNewsPostView: UIView {
    struct Content: Equatable {
        let accessibilityIdentifier: String
        /// The news item's, which its share link carries; a digest has none
        let eventId: Int?
        let headline: String
        let body: String?
        let imageURL: URL?
        let sourceURL: String?
        /// What the menu's Sources lists
        let sources: [Source]
        let time: String
        /// The thread of the news item's discussion, which colors the post's avatar, and the emoji the avatar shows
        var threadId: String?
        var avatarEmoji: String?
        /// A digest's top headlines, which the post lists as the digest's card does
        var digestHeadlines: [ApiAgentV2DigestHeadline] = []
        /// The feed's view the digest's discussion was opened from, whose look its post takes: its headlines alone in
        /// the digests view; under its title in all news, as opened from elsewhere
        var digestFeedView = ApiAgentV2NewsFeedView.all
        /// When the digest came, as the media viewer dates its headlines' pictures
        var digestDate = Date.distantPast

        struct Source: Equatable {
            let name: String
            let url: String
        }

        /// The post at the top of a news discussion, dated unless it is today's, with the avatar of the discussion's
        /// thread `threadId` and its emoji `avatarEmoji`
        init(news: ApiAgentV2ThreadNewsCard, threadId: String? = nil, avatarEmoji: String? = nil) {
            accessibilityIdentifier = "AgentNewsPost-\(news.eventId)"
            eventId = news.eventId
            self.threadId = threadId
            self.avatarEmoji = avatarEmoji
            headline = news.headline
            body = news.body?.nilIfEmpty ?? news.excerpt?.nilIfEmpty
            imageURL = news.imageUrl.flatMap(URL.init(string:))
            sourceURL = news.sources?.first?.url
            sources = Self.makeSources(news.sources)
            time = AgentNewsFeedContent.formatDiscussionTime(for: news.publishedAt)
        }

        /// A news item of the feed, where the day line above it gives its date
        init(item: ApiAgentV2NewsFeedItem, time: String) {
            accessibilityIdentifier = "AgentNewsPost-\(item.eventId)"
            eventId = item.eventId
            headline = item.headline
            body = item.body.nilIfEmpty
            imageURL = item.imageUrl.flatMap(URL.init(string:))
            sourceURL = item.sources.first?.url
            sources = Self.makeSources(item.sources)
            self.time = time
        }

        /// The post at the top of a digest discussion: its headlines listed as on its card in `feedView`, the feed's
        /// view the discussion was opened from
        init(digest: ApiAgentV2ThreadDigestCard, feedView: ApiAgentV2NewsFeedView = .all) {
            accessibilityIdentifier = "AgentDigestPost-\(digest.id)"
            eventId = nil
            headline = lang("$agent_digest_title")
            body = nil
            digestHeadlines = digest.top
            digestFeedView = feedView
            digestDate = AgentV2DateParser.date(digest.windowEnd)
            imageURL = nil
            sourceURL = nil
            sources = []
            time = AgentNewsFeedContent.formatDiscussionTime(for: digest.windowEnd)
        }

        /// The sources the app can open, in the API's order, each once, by its name or its site without "www."
        static func makeSources(_ sources: [ApiAgentV2NewsFeedItem.Source]?) -> [Source] {
            var names = Set<String>()
            return (sources ?? []).compactMap { source in
                guard let url = AgentTextLinks.newsSourceURL(source.url) else { return nil }
                let host = url.host.map { $0.lowercased().hasPrefix("www.") ? String($0.dropFirst(4)) : $0 }
                guard let name = source.name?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty ?? host?.nilIfEmpty,
                      names.insert(name.lowercased()).inserted else { return nil }
                return Source(name: name, url: source.url)
            }
        }

        var canOpenSource: Bool {
            AgentTextLinks.newsSourceURL(sourceURL) != nil
        }

        var copyText: String {
            AgentTextLinks.newsCopyText(headline: headline, body: body ?? digestText, sourceURL: sourceURL)
        }

        /// What Share gives the share sheet: only the news' short link in `locale`, the feed's language it was shown in,
        /// or the app language's when it is unknown. A digest has no Share.
        func makeShareItems(locale: String?) -> [Any]? {
            guard let eventId else { return nil }
            let lang = AgentNewsFeedModel.getLocale(langCode: locale ?? LocalizationSupport.shared.langCode)
            return [ExplorerHelper.makeAgentNewsShareUrl(eventId: eventId, lang: lang)]
        }

        /// The digest's headlines one per line
        var digestText: String? {
            Self.makeDigestText(digestHeadlines)
        }

        static func makeDigestText(_ headlines: [ApiAgentV2DigestHeadline]) -> String? {
            headlines.map { "• \($0.headline)" }.joined(separator: "\n").nilIfEmpty
        }
    }

    var contextMenuConfigurationProvider: (() -> ContextMenuConfiguration?)?
    var onPreferredHeightChanged: (() -> Void)?
    var openSourceAction: (() -> Void)?
    /// A tap on the loaded picture, with the view that shows it
    var onPictureTap: ((UIImageView) -> Void)? {
        get { postView.onPictureTap }
        set { postView.onPictureTap = newValue }
    }
    /// A tap on a digest's headline, with its news item's event ID
    var onDigestHeadlineTap: ((Int) -> Void)? {
        get { postView.headlineAction }
        set { postView.headlineAction = newValue }
    }

    let postView = AgentNewsStreamPostView()
    var imageView: WImageView { postView.pictureView }
    private(set) var content: Content?

    /// The post's card while its menu shows, which the lifted post carries, as the feed's
    private let menuCardView = UIView()
    private lazy var contextMenuInteraction = ContextMenuInteraction(
        triggers: .longPress,
        sourcePortal: ContextMenuSourcePortal(mask: .customAttachmentPath { attachmentRect in
            UIBezierPath(
                roundedRect: attachmentRect.insetBy(dx: AgentNewsStreamMetrics.menuCardInset, dy: 0),
                cornerRadius: AgentNewsStreamMetrics.menuCardCornerRadius
            ).cgPath
        }),
        pressAnimation: .default(transformMode: .sublayerTransform),
        // A press on a digest's headline keeps to it: the post doesn't shrink under it and its menu stays closed
        activationHitTestProvider: { sourceView, point in
            !(sourceView.hitTest(point, with: nil) is UIControl)
        },
        onWillPresent: { [weak self] in self?.setMenuCardVisible(true) },
        onWillDismiss: { [weak self] in self?.setMenuCardVisible(false) }
    ) { [weak self] _ in
        self?.contextMenuConfigurationProvider?()
    }
    private lazy var openSourceAccessibilityAction = UIAccessibilityCustomAction(
        name: lang("$agent_news_open_source")
    ) { [weak self] _ in
        self?.openSourceAction?()
        return true
    }
    private lazy var moreActionsAccessibilityAction = UIAccessibilityCustomAction(
        name: lang("More actions")
    ) { [weak self] _ in
        self?.presentMenu()
        return true
    }

    /// The element VoiceOver reads as the post, with a digest's headlines, and its actions
    var accessibilityContentElement: UIView { postView.accessibilityPostElement }

    /// The width the post has in a view `width` wide
    static func getPostWidth(forWidth width: CGFloat) -> CGFloat {
        width - 2 * AgentMessageCellMetrics.horizontalInset
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func configure(with content: Content) {
        self.content = content
        if let eventId = content.eventId {
            postView.configure(
                headline: content.headline,
                body: content.body,
                pictureURL: content.imageURL,
                time: content.time,
                avatarSeed: AgentNewsFeedContent.makeAvatarSeed(threadId: content.threadId, eventId: eventId),
                avatarEmoji: content.avatarEmoji
            )
        } else {
            postView.configure(
                digestHeadlines: content.digestHeadlines,
                isInDigestsView: content.digestFeedView == .digests,
                date: content.digestDate,
                time: content.time
            )
        }
        // The discussion shows its post whole
        postView.setExpanded(true)
        accessibilityContentElement.accessibilityIdentifier = content.accessibilityIdentifier
        updateAccessibilityLabel()
        updateAccessibilityActions()
    }

    /// The post as VoiceOver reads it, a digest by its title when it shows one and the news listed in it, once its body
    /// is drawn: a body with a table or code waits for the post's width
    private func updateAccessibilityLabel() {
        guard let content else { return }
        accessibilityContentElement.accessibilityLabel = [
            postView.title,
            postView.bodyText,
            content.digestHeadlines.map(\.headline).joined(separator: ", "),
            // A digest's post shows no time
            content.eventId == nil ? nil : content.time,
        ].compactMap { $0?.nilIfEmpty }.joined(separator: ", ")
    }

    private func updateAccessibilityActions() {
        guard let content else { return }
        accessibilityContentElement.accessibilityCustomActions = [
            content.canOpenSource ? openSourceAccessibilityAction : nil,
            moreActionsAccessibilityAction,
        ].compactMap { $0 } + makeDigestHeadlineAccessibilityActions(for: content.digestHeadlines)
    }

    /// An action named after each of a digest's headlines, opening its news item as a tap on its row does, then one
    /// opening its picture once the picture has loaded
    private func makeDigestHeadlineAccessibilityActions(
        for headlines: [ApiAgentV2DigestHeadline]
    ) -> [UIAccessibilityCustomAction] {
        headlines.flatMap { headline in
            let open = UIAccessibilityCustomAction(name: headline.headline) { [weak self] _ in
                self?.onDigestHeadlineTap?(headline.eventId)
                return true
            }
            let picture = postView.makeDigestPictureAccessibilityAction(eventId: headline.eventId)
            return [open] + [picture].compactMap { $0 }
        }
    }

    func prepareForReuse() {
        content = nil
        postView.prepareForReuse()
        accessibilityContentElement.accessibilityLabel = nil
        accessibilityContentElement.accessibilityIdentifier = nil
        accessibilityContentElement.accessibilityCustomActions = nil
        contextMenuConfigurationProvider = nil
        onPreferredHeightChanged = nil
        openSourceAction = nil
        menuCardView.alpha = 0
        alpha = 1
    }

    /// Wraps the text at the width it has in a view `width` wide, known before the view is laid out: wrapped at
    /// whatever width it had before, the post would be measured a line short or long
    func updateTextWidths(forWidth width: CGFloat) {
        postView.updateTextWidths(forPostWidth: Self.getPostWidth(forWidth: width))
    }

    /// A picture of the post and its frame in the window, for a picture of the post that flies elsewhere
    func makeFlightSnapshot() -> (view: UIView, frame: CGRect)? {
        postView.makeFlightSnapshot()
    }

    private func presentMenu() {
        contextMenuInteraction.present()
    }

    /// The post lifts on its card while its menu shows
    private func setMenuCardVisible(_ isVisible: Bool) {
        let changes = { self.menuCardView.alpha = isVisible ? 1 : 0 }
        guard window != nil, !UIAccessibility.isReduceMotionEnabled else {
            changes()
            return
        }
        UIView.animate(
            withDuration: isVisible ? AgentNewsStreamMetrics.menuCardShowDuration
                : AgentNewsStreamMetrics.menuCardHideDuration,
            delay: 0,
            options: [.beginFromCurrentState, .allowUserInteraction],
            animations: changes
        )
    }

    private func setupViews() {
        translatesAutoresizingMaskIntoConstraints = false
        contextMenuInteraction.attach(to: self)
        menuCardView.backgroundColor = .air.background
        menuCardView.layer.cornerRadius = AgentNewsStreamMetrics.menuCardCornerRadius
        menuCardView.layer.cornerCurve = .continuous
        menuCardView.isUserInteractionEnabled = false
        menuCardView.alpha = 0
        menuCardView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(menuCardView)
        postView.onBodyRendered = { [weak self] in self?.updateAccessibilityLabel() }
        postView.onPicturesChanged = { [weak self] in
            guard let self, self.content != nil else { return }
            self.updateAccessibilityActions()
            self.superview?.setNeedsLayout()
            self.onPreferredHeightChanged?()
        }
        postView.isHeadedByAvatar = true
        addSubview(postView)

        let metrics = AgentNewsStreamMetrics.self
        NSLayoutConstraint.activate([
            menuCardView.topAnchor.constraint(equalTo: topAnchor),
            menuCardView.bottomAnchor.constraint(equalTo: bottomAnchor),
            menuCardView.leadingAnchor.constraint(equalTo: leadingAnchor, constant: metrics.menuCardInset),
            menuCardView.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -metrics.menuCardInset),
            postView.topAnchor.constraint(equalTo: topAnchor, constant: metrics.topInset),
            // Lined up with the Agent's answers under it
            postView.leadingAnchor.constraint(
                equalTo: leadingAnchor, constant: AgentMessageCellMetrics.horizontalInset
            ),
            postView.trailingAnchor.constraint(
                equalTo: trailingAnchor, constant: -AgentMessageCellMetrics.horizontalInset
            ),
            postView.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -metrics.topInset),
        ])
        isAccessibilityElement = false
    }
}
