import ContextMenuKit
import UIKit
import UIComponents
import WalletContext
import WalletCore

/// The News feed as a stream of posts, as Threads shows them: each news item or digest on its own row, a news item with
/// the avatar of its topic at the leading side and its headline and time, its text, picture and actions beside it, a
/// digest laid out as one, and a hairline under the row, without a bubble
enum AgentNewsStreamMetrics {
    static let leadingInset: CGFloat = 12
    static let trailingInset: CGFloat = 16
    /// The hairlines between the posts stand as far from both sides as the text from the trailing one
    static let separatorInset = trailingInset
    static let avatarSize: CGFloat = 40
    static let avatarTextSpacing: CGFloat = 10
    static let textLeading = leadingInset + avatarSize + avatarTextSpacing
    static let topInset: CGFloat = 12
    /// The unread dot after the headline
    static let titleDotSpacing: CGFloat = 6
    /// The time stands under the avatar, smaller than the text
    static let timeTopSpacing: CGFloat = 8
    /// A discussion's post is headed, as Telegram heads a channel's post, by a small avatar, "News" and the time at the
    /// header's end, with its text under them
    static let headerAvatarSize: CGFloat = 22
    /// "News", in the accent color, closer to the small avatar than the feed's text to its avatar
    static let headerAvatarTextSpacing: CGFloat = 8
    static let headerTextSpacing: CGFloat = 10
    /// A post longer than this many lines, its headline's counted, ends at the last of them with Expand
    static let collapsedLineCount = 10
    /// The style of a news item's headline, whose first line starts level with the avatar's top
    static let headlineTextStyle = WTextStyle.subheadlineStrong
    /// Under a news item's headline, its body, which shows as far under it as the body's paragraphs show apart, from
    /// one line's baseline to the next line's capitals
    static let headlineBodySpacing: CGFloat = 17
    /// As Threads spaces its posts' lines
    static let headlineLineSpacing: CGFloat = 2
    static let bodyLineSpacing: CGFloat = 3
    /// The empty line between the body's paragraphs, shorter than a line, as Threads separates them
    static let paragraphGap: CGFloat = 6
    /// Discuss stands as far under the text as above the hairline
    static let pillExtraTopInset = AgentNewsDiscussionMetrics.pillBottomInset - AgentNewsDiscussionMetrics.pillTopInset
    /// The room around a collapsed post's Expand that a tap on it takes, the rest of the post opening its discussion
    static let expandTapOutset: CGFloat = 10
    static let pictureSpacing: CGFloat = 10
    static let pictureCornerRadius: CGFloat = 12
    static let pictureAspectRatio: CGFloat = 9 / 16
    /// The digests' target in the avatar's place, smaller than the avatar, as it has no round fill
    static let digestTargetSize: CGFloat = 24
    /// A digest's headlines stand under its target and count as far as they stand apart, each row having half of that
    /// over its picture
    static let digestHeadlinesSpacing: CGFloat = 6
    /// A digest's headline lights across the feed's row, as a post does, or in a discussion a little past the post on
    /// a rounded card
    static let discussionHighlightReach: CGFloat = 8
    static let discussionHighlightCornerRadius: CGFloat = 14
    /// A post, or a digest's headline, lights up under the finger in this color
    static let highlightColor = UIColor { traits in
        traits.userInterfaceStyle == .dark ? UIColor(white: 1, alpha: 0.12) : UIColor(white: 0, alpha: 0.05)
    }
    /// The actions' icons beside Discuss, as small as the time
    static let actionSymbolConfiguration = UIImage.SymbolConfiguration(pointSize: 15, weight: .medium)
    static let actionSpacing: CGFloat = 4
    static let actionsTrailingInset: CGFloat = 8
    /// The card the post lifts on while its menu shows, as a chat list's row does
    static let menuCardInset: CGFloat = 4
    static let menuCardCornerRadius = AgentThreadMenuMetrics.cardCornerRadius
    static let menuCardShowDuration: TimeInterval = 0.42
    static let menuCardHideDuration: TimeInterval = 0.2
}

/// A news item or a digest of the News feed as a row of the stream: the post, Discuss and the post's actions under it,
/// and a hairline under the row
final class AgentNewsStreamCell: UICollectionViewCell, AgentNewsFlightSource {
    private static let highlightFadeDuration: TimeInterval = 0.2

    var contextMenuConfigurationProvider: (() -> ContextMenuConfiguration?)?
    /// The menu of the post's sources, which comes out of its sources button
    var sourcesMenuConfigurationProvider: (() -> ContextMenuConfiguration?)?
    var discussionAction: (() -> Void)?
    /// A tap on the loaded picture, with the view that shows it
    var onPictureTap: ((UIImageView) -> Void)? {
        get { postView.onPictureTap }
        set { postView.onPictureTap = newValue }
    }
    /// A tap on a digest's headline, with its news item's event ID
    var headlineAction: ((Int) -> Void)? {
        get { postView.headlineAction }
        set { postView.headlineAction = newValue }
    }
    var shareAction: ((UIView) -> Void)?
    /// A tap on a collapsed post's Expand
    var expandAction: (() -> Void)? {
        get { postView.expandAction }
        set { postView.expandAction = newValue }
    }
    var onPreferredHeightChanged: (() -> Void)?

    let postView = AgentNewsStreamPostView()
    let discussionStrip = AgentNewsDiscussionStrip()
    var avatarView: AgentThreadAvatarView { postView.avatarView }
    var pictureView: WImageView { postView.pictureView }
    /// The post ends at its last line shown with Expand
    var isCollapsed: Bool { postView.isCollapsed }
    /// The row shows on screen, where a digest's squares whose pictures still load shimmer
    var isOnScreen: Bool {
        get { postView.isOnScreen }
        set { postView.isOnScreen = newValue }
    }
    private let sourcesButton = UIButton(type: .system)
    private let shareButton = UIButton(type: .system)
    private let separatorView = UIView()
    /// The post's card while its menu shows, which the lifted post carries
    private let menuCardView = UIView()
    /// A tap on the sources button, or a press held on it, opens their menu over it
    private lazy var sourcesMenuInteraction = ContextMenuInteraction(triggers: .longPress) { [weak self] _ in
        self?.sourcesMenuConfigurationProvider?()
    }
    private lazy var contextMenuInteraction = ContextMenuInteraction(
        triggers: .longPress,
        sourcePortal: ContextMenuSourcePortal(mask: .customAttachmentPath { attachmentRect in
            UIBezierPath(
                roundedRect: attachmentRect.insetBy(dx: AgentNewsStreamMetrics.menuCardInset, dy: 0),
                cornerRadius: AgentNewsStreamMetrics.menuCardCornerRadius
            ).cgPath
        }),
        pressAnimation: .default(transformMode: .sublayerTransform),
        // A press on a control keeps to it, as on a card
        activationHitTestProvider: { sourceView, point in
            !(sourceView.hitTest(point, with: nil) is UIControl)
        },
        onWillPresent: { [weak self] in self?.setMenuCardVisible(true) },
        // The card stays until the menu is gone: the menu shows the row over its fading backdrop, and a row without its
        // card there lets the row under the backdrop show through it, with Discuss's tint twice
        onDidDismiss: { [weak self] in self?.setMenuCardVisible(false) }
    ) { [weak self] _ in
        self?.contextMenuConfigurationProvider?()
    }
    private lazy var moreActionsAccessibilityAction = UIAccessibilityCustomAction(name: lang("More actions")) {
        [weak self] _ in
        guard let self, self.contextMenuConfigurationProvider != nil else { return false }
        self.contextMenuInteraction.present()
        return true
    }
    private lazy var expandAccessibilityAction = UIAccessibilityCustomAction(name: lang("Expand")) { [weak self] _ in
        guard let self, self.isCollapsed, let expandAction = self.expandAction else { return false }
        expandAction()
        return true
    }

    /// The width the post has in a row `width` wide
    static func getPostWidth(forRowWidth width: CGFloat) -> CGFloat {
        width - AgentNewsStreamMetrics.leadingInset - AgentNewsStreamMetrics.trailingInset
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        configureViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// A tap anywhere on the post opens its discussion, so the row lights up while the finger is on it, as Twitter's
    /// posts do, and fades back as it lifts. A digest's headline lights up alone, as a press on it is its own.
    override var isHighlighted: Bool {
        didSet {
            // UIKit passes the row's highlight on to the actions, which light only as they are pressed themselves
            for button in [sourcesButton, shareButton] where button.isHighlighted && !button.isTracking {
                button.isHighlighted = false
            }
            guard isHighlighted != oldValue else { return }
            guard !isHighlighted, window != nil, !UIAccessibility.isReduceMotionEnabled else {
                contentView.backgroundColor = isHighlighted ? AgentNewsStreamMetrics.highlightColor : .clear
                return
            }
            UIView.animate(withDuration: Self.highlightFadeDuration, delay: 0, options: [.allowUserInteraction]) {
                self.contentView.backgroundColor = .clear
            }
        }
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        contentView.backgroundColor = .clear
        contextMenuConfigurationProvider = nil
        sourcesMenuConfigurationProvider = nil
        discussionAction = nil
        shareAction = nil
        onPreferredHeightChanged = nil
        postView.prepareForReuse()
        menuCardView.alpha = 0
        separatorView.alpha = 1
    }

    /// A picture of the row's post, which flies into the discussion's post, and its frame in the window
    func makeFlightSnapshot() -> (view: UIView, frame: CGRect)? {
        postView.makeFlightSnapshot()
    }

    /// The post lifts on its card, without its hairline, while its menu shows
    private func setMenuCardVisible(_ isVisible: Bool) {
        let changes = {
            self.menuCardView.alpha = isVisible ? 1 : 0
            self.separatorView.alpha = isVisible ? 0 : 1
        }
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

    func setUnread(_ isUnread: Bool) {
        postView.setUnread(isUnread)
    }

    /// A row a day's line or the "New" divider follows leaves its hairline to it
    func setSeparatorHidden(_ isHidden: Bool) {
        separatorView.isHidden = isHidden
    }

    /// The row keeps Discuss, its actions and its hairline while its post flies into the discussion
    func setFlightSourceHidden(_ isHidden: Bool) {
        postView.alpha = isHidden ? 0 : 1
    }

    override func preferredLayoutAttributesFitting(
        _ layoutAttributes: UICollectionViewLayoutAttributes
    ) -> UICollectionViewLayoutAttributes {
        // The text wraps at the row's width, so lay the row out at that width before measuring it
        bounds.size.width = layoutAttributes.size.width
        postView.updateTextWidths(forPostWidth: Self.getPostWidth(forRowWidth: layoutAttributes.size.width))
        layoutIfNeeded()
        return super.preferredLayoutAttributesFitting(layoutAttributes)
    }

    /// `isExpanded`: the user expanded the post, which then shows whole
    func setExpanded(_ isExpanded: Bool) {
        postView.setExpanded(isExpanded)
    }

    /// A news item: its discussion's avatar, which the news names before it is discussed, its headline and time, body
    /// and picture, and Discuss, its sources and Share. `isDiscussionStarted`: the user has written in the item's
    /// discussion, which only then is continued.
    func configure(with item: ApiAgentV2NewsFeedItem, isDiscussionStarted: Bool) {
        accessibilityIdentifier = "AgentNewsStreamItem-\(item.eventId)"
        let discussion = isDiscussionStarted ? item.discussion : nil
        let time = AgentNewsFeedContent.timeText(for: item.deliveredAt)
        postView.configure(
            headline: item.headline,
            body: item.body,
            pictureURL: item.imageUrl.flatMap(URL.init(string:)),
            time: time,
            avatarSeed: AgentNewsFeedContent.makeAvatarSeed(threadId: item.discussion?.threadId, eventId: item.eventId),
            avatarEmoji: item.discussion?.icon ?? item.discussionNaming?.icon
        )
        discussionStrip.configure(
            title: lang(discussion != nil ? "$agent_news_continue_discussion" : "$agent_news_discuss"),
            accessibilityLabel: discussion != nil
                ? L10n.agentNewsContinueDiscussionAccessibility(headline: item.headline)
                : "\(lang("$agent_news_discuss")), \(item.headline)",
            accessibilityIdentifier: "AgentNewsDiscussion-\(item.eventId)",
            discussion: discussion
        )
        let sourceCount = AgentNewsPostView.Content.makeSources(item.sources).count
        sourcesButton.isHidden = sourceCount == 0
        sourcesButton.configuration?.title = "\(sourceCount)"
        sourcesButton.accessibilityLabel = lang("$agent_news_sources")
        shareButton.isHidden = false
        updateAccessibilityElements()
    }

    /// A digest: its title over its top headlines, or in the digests view the headlines alone, and Discuss
    func configure(with digest: ApiAgentV2NewsFeedDigest, isInDigestsView: Bool) {
        accessibilityIdentifier = "AgentNewsStreamDigest-\(digest.id)"
        postView.configure(
            digestHeadlines: digest.top,
            isInDigestsView: isInDigestsView,
            date: AgentV2DateParser.date(digest.deliveredAt),
            time: AgentNewsFeedContent.timeText(for: digest.deliveredAt)
        )
        let title = lang("$agent_digest_title")
        discussionStrip.configure(
            title: lang("$agent_news_discuss"),
            accessibilityLabel: "\(lang("$agent_news_discuss")), \(title)",
            accessibilityIdentifier: "AgentNewsDigestDiscussion-\(digest.id)",
            discussion: nil
        )
        sourcesButton.isHidden = true
        shareButton.isHidden = true
        updateAccessibilityElements()
    }

    private func updateAccessibilityElements() {
        var elements = postView.accessibilityPostElements
        elements.append(discussionStrip.button)
        elements += [sourcesButton, shareButton].filter { !$0.isHidden } as [Any]
        accessibilityElements = elements
        // The element that reads the post can change with what the post shows
        updateAccessibilityActions()
    }

    private func updateAccessibilityActions() {
        postView.accessibilityPostElement.accessibilityCustomActions = isCollapsed
            ? [expandAccessibilityAction, moreActionsAccessibilityAction]
            : [moreActionsAccessibilityAction]
    }

    private func configureViews() {
        backgroundColor = .clear
        contentView.backgroundColor = .clear
        contextMenuInteraction.attach(to: contentView)
        menuCardView.backgroundColor = .air.background
        menuCardView.layer.cornerRadius = AgentNewsStreamMetrics.menuCardCornerRadius
        menuCardView.layer.cornerCurve = .continuous
        menuCardView.isUserInteractionEnabled = false
        menuCardView.alpha = 0
        menuCardView.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(menuCardView)

        postView.onPicturesChanged = { [weak self] in
            self?.updateAccessibilityElements()
            self?.onPreferredHeightChanged?()
        }
        postView.onCollapseChanged = { [weak self] in self?.updateAccessibilityActions() }
        updateAccessibilityActions()
        contentView.addSubview(postView)

        discussionStrip.button.addAction(UIAction { [weak self] _ in self?.discussionAction?() }, for: .touchUpInside)
        discussionStrip.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(discussionStrip)

        configureActionButton(sourcesButton, symbolName: "link") { [weak self] in
            self?.sourcesMenuInteraction.present()
        }
        sourcesMenuInteraction.attach(to: sourcesButton)
        configureActionButton(shareButton, symbolName: "square.and.arrow.up") { [weak self] in
            guard let self else { return }
            self.shareAction?(self.shareButton)
        }
        shareButton.accessibilityLabel = lang("Share")
        let actions = UIStackView(arrangedSubviews: [sourcesButton, shareButton])
        actions.axis = .horizontal
        actions.spacing = AgentNewsStreamMetrics.actionSpacing
        actions.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(actions)

        separatorView.backgroundColor = AgentThreadRowMetrics.separatorColor
        separatorView.isUserInteractionEnabled = false
        separatorView.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(separatorView)

        let metrics = AgentNewsStreamMetrics.self
        NSLayoutConstraint.activate([
            menuCardView.topAnchor.constraint(equalTo: contentView.topAnchor),
            menuCardView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            menuCardView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: metrics.menuCardInset),
            menuCardView.trailingAnchor.constraint(
                equalTo: contentView.trailingAnchor, constant: -metrics.menuCardInset
            ),
            postView.topAnchor.constraint(equalTo: contentView.topAnchor, constant: metrics.topInset),
            postView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: metrics.leadingInset),
            postView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -metrics.trailingInset),
            // Discuss's pill stands at the text's leading edge, under the text, the picture or the headlines, and under
            // the time of a post as short as its avatar and time
            discussionStrip.topAnchor.constraint(equalTo: postView.bottomAnchor, constant: metrics.pillExtraTopInset),
            discussionStrip.leadingAnchor.constraint(
                equalTo: postView.contentStack.leadingAnchor, constant: -AgentNewsDiscussionMetrics.pillLeadingInset
            ),
            discussionStrip.trailingAnchor.constraint(equalTo: actions.leadingAnchor),
            discussionStrip.button.trailingAnchor.constraint(lessThanOrEqualTo: discussionStrip.trailingAnchor),
            discussionStrip.bottomAnchor.constraint(equalTo: separatorView.topAnchor),
            actions.centerYAnchor.constraint(equalTo: discussionStrip.button.centerYAnchor),
            actions.trailingAnchor.constraint(
                equalTo: contentView.trailingAnchor, constant: -metrics.actionsTrailingInset
            ),
            separatorView.leadingAnchor.constraint(
                equalTo: contentView.leadingAnchor, constant: metrics.separatorInset
            ),
            separatorView.trailingAnchor.constraint(
                equalTo: contentView.trailingAnchor, constant: -metrics.separatorInset
            ),
            // A row laid out taller than its content, as measured before the content changed, leaves the room under
            // its hairline rather than stretching its text
            separatorView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor)
                .withPriority(UILayoutPriority(200)),
            separatorView.heightAnchor.constraint(
                equalToConstant: AgentThreadRowMetrics.getSeparatorThickness(displayScale: traitCollection.displayScale)
            ),
        ])
        isAccessibilityElement = false
    }

    /// An icon in the secondary color, with room around it for a finger
    private func configureActionButton(_ button: UIButton, symbolName: String, action: @escaping () -> Void) {
        var configuration = UIButton.Configuration.plain()
        configuration.image = UIImage(
            systemName: symbolName, withConfiguration: AgentNewsStreamMetrics.actionSymbolConfiguration
        )
        configuration.imagePadding = 4
        configuration.baseForegroundColor = .air.secondaryLabel
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 8, leading: 8, bottom: 8, trailing: 8)
        configuration.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = WTypography.uiFont(.footnote, scaling: .dynamic)
            return attributes
        }
        button.configuration = configuration
        button.addAction(UIAction { _ in action() }, for: .primaryActionTriggered)
    }
}

/// A day of the feed's posts in the middle of the hairline between them, which it splits in two, as "New" splits
/// its line; also the line under the posts that came since the user last read the feed. The newest day's row, over the
/// first post, names its day without the hairline, as no post stands above it.
final class AgentNewsStreamDayCell: UICollectionViewCell {
    private static let verticalInset: CGFloat = 8
    private static let titleSpacing: CGFloat = 10
    /// As the capsule stuck under the header writes it, which takes the title's place
    private static let titleStyle: WTextStyle = .footnoteEmphasized

    private let titleLabel = UILabel()
    private let leadingLine = UIView()
    private let trailingLine = UIView()
    private let stack = UIStackView()

    /// The row's height around its title's one line, as Auto Layout sizes it
    static func getHeight(compatibleWith traitCollection: UITraitCollection) -> CGFloat {
        let font = WTypography.uiFont(titleStyle, scaling: .dynamic, compatibleWith: traitCollection)
        let scale = max(traitCollection.displayScale, 1)
        return 2 * verticalInset + (font.lineHeight * scale).rounded(.up) / scale
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        titleLabel.applyTextStyle(Self.titleStyle, scaling: .dynamic)
        titleLabel.textColor = .air.secondaryLabel
        titleLabel.textAlignment = .center
        titleLabel.setContentHuggingPriority(.required, for: .horizontal)
        titleLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        for view in [leadingLine, titleLabel, trailingLine] { stack.addArrangedSubview(view) }
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .horizontal
        stack.alignment = .center
        stack.spacing = Self.titleSpacing
        contentView.addSubview(stack)
        let lineThickness = AgentThreadRowMetrics.getSeparatorThickness(displayScale: traitCollection.displayScale)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(
                equalTo: contentView.leadingAnchor, constant: AgentNewsStreamMetrics.separatorInset
            ),
            stack.trailingAnchor.constraint(
                equalTo: contentView.trailingAnchor, constant: -AgentNewsStreamMetrics.separatorInset
            ),
            stack.topAnchor.constraint(equalTo: contentView.topAnchor, constant: Self.verticalInset)
                .withPriority(.required - 1),
            stack.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -Self.verticalInset)
                .withPriority(.required - 1),
            leadingLine.heightAnchor.constraint(equalToConstant: lineThickness),
            trailingLine.heightAnchor.constraint(equalToConstant: lineThickness),
            leadingLine.widthAnchor.constraint(equalTo: trailingLine.widthAnchor),
        ])
        for line in [leadingLine, trailingLine] {
            line.backgroundColor = AgentThreadRowMetrics.separatorColor
        }
        isAccessibilityElement = true
        accessibilityTraits = .header
        contentView.accessibilityElementsHidden = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// `isLineHidden`: the newest day's row, which names its day over the first post without the hairline
    func configure(title: String, isLineHidden: Bool = false) {
        titleLabel.text = title
        accessibilityLabel = title
        // Transparent rather than hidden, so the stack keeps the title centred between them
        for line in [leadingLine, trailingLine] {
            line.alpha = isLineHidden ? 0 : 1
        }
        setTitleHidden(false)
    }

    /// The day gives way to the capsule stuck under the header while that shows it
    func setTitleHidden(_ isHidden: Bool) {
        titleLabel.alpha = isHidden ? 0 : 1
    }
}
