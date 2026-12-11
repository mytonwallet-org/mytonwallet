import UIKit
import UIComponents
import WalletContext
import WalletCore

/// A news item or a digest as a post of the stream, as Threads shows one, without a bubble: a news item with the avatar
/// of its topic at the leading side, the time under it, and beside it the headline, text and picture; a digest with the
/// digests' target in the avatar's place and its title beside it in the suggestions' gradient, without a time, then
/// its headlines under them, each led by its news item's picture in the avatar's column, or in the digests view its
/// headlines alone. The feed's rows show it over Discuss and the post's actions. A discussion starts with it: a news
/// item headed, as Telegram heads a channel's post, by a small avatar, "News" and the time at the header's end, with
/// the text across the post's width under them; a digest laid out as in the feed. The view is as large as the post,
/// without room around it.
final class AgentNewsStreamPostView: UIView {
    /// A tap on the loaded picture, with the view that shows it
    var onPictureTap: ((UIImageView) -> Void)?
    /// A tap on a digest's headline, with its news item's event ID
    var headlineAction: ((Int) -> Void)?
    /// A tap on a collapsed post's Expand
    var expandAction: (() -> Void)?
    /// The picture of a news item or a digest's headline loaded or failed, which can change the post's height
    var onPicturesChanged: (() -> Void)?
    /// A body with a table or code was drawn, once the post's width is known
    var onBodyRendered: (() -> Void)?
    var onCollapseChanged: (() -> Void)?

    let avatarView = AgentThreadAvatarView()
    let pictureView = WImageView()
    let timeLabel = UILabel()
    /// "News" in the accent color between the avatar and the time heading a discussion's post
    let authorLabel = UILabel()
    /// The post's title, time and text, which VoiceOver reads as one
    let contentStack = UIStackView()
    /// The post ends at its last line shown with Expand
    private(set) var isCollapsed = false {
        didSet {
            if isCollapsed != oldValue { onCollapseChanged?() }
        }
    }
    /// A small avatar, "News" and the time head the post, and the text takes its full width, as a discussion opens with
    /// it
    var isHeadedByAvatar = false {
        didSet {
            guard isHeadedByAvatar != oldValue else { return }
            timeLabel.applyTextStyle(isHeadedByAvatar ? .subheadline : .caption, scaling: .dynamic)
            let metrics = AgentNewsStreamMetrics.self
            for constraint in [avatarWidthConstraint, avatarHeightConstraint] {
                constraint.constant = isHeadedByAvatar ? metrics.headerAvatarSize : metrics.avatarSize
            }
            updateLayout()
        }
    }
    /// The body as it reads whole, without its markdown
    var bodyText: String? { bodyBlocks == nil ? fullBody?.string : bodyRichView.displayText }
    /// The post shows on screen, where a digest's squares whose pictures still load shimmer
    var isOnScreen: Bool {
        get { digestHeadlinesView.isOnScreen }
        set { digestHeadlinesView.isOnScreen = newValue }
    }

    /// A news item's headline, or a digest's title in the suggestions' gradient
    private let titleLabel = AgentNewsTitleLabel()
    /// The digests' target in the avatar's place, on no fill of its own
    private let digestMarkView = AgentNewsDigestMarkView()
    /// A chat's unread dot in the Agent's gradient, after the headline of a post that came since the user last read the
    /// feed
    private let unreadDot = AgentUnreadBadgeView()
    /// Holds the dot's place after the headline, the dot standing in the middle of the headline's first line
    private let unreadDotHolder = UIView()
    private lazy var unreadDotOnTitleConstraint = unreadDot.centerYAnchor.constraint(
        equalTo: titleLabel.firstBaselineAnchor
    )
    private var isUnread = false
    private let bodyLabel = UILabel()
    /// The body when it holds a table or code, which stand apart from the text as they do in an answer
    private let bodyRichView = AgentRichMessageView()
    /// The blocks of a body that holds a table or code, which wait for the post's width to be drawn
    private var bodyBlocks: [AgentMessageBlock]?
    private var bodyRichWidth: CGFloat = 0
    private let digestHeadlinesView = AgentNewsDigestHeadlinesView()
    private let textStack = UIStackView()
    private let titleRow = UIStackView()
    /// A news item's headline, or a digest's title when it shows one
    private(set) var title = ""
    private var body: String?
    /// The body as it renders whole, which a collapsed post cuts at its last line
    private var fullBody: NSAttributedString?
    private var isExpanded = false
    /// The post's width the body was last cut for, so it is cut again only when that or the text changes
    private var bodyLayoutWidth: CGFloat = 0
    private var pictureURL: URL?
    /// Lifts the picture out of the post to zoom it, as a card's picture is
    private lazy var pictureZoom = ImagePinchZoom(imageView: pictureView)
    private var isDigest = false
    /// A digest shows its target and title over its headlines, unless the digests view shows it
    private var hasDigestHeader = true
    private var digestHeadlines: [ApiAgentV2DigestHeadline] = []
    private lazy var avatarWidthConstraint = avatarView.widthAnchor.constraint(
        equalToConstant: AgentNewsStreamMetrics.avatarSize
    )
    private lazy var avatarHeightConstraint = avatarView.heightAnchor.constraint(
        equalToConstant: AgentNewsStreamMetrics.avatarSize
    )
    /// The text beside the avatar, with the time under the avatar
    private var columnConstraints: [NSLayoutConstraint] = []
    /// The avatar, "News" and the time over the text
    private var headerConstraints: [NSLayoutConstraint] = []
    /// A digest's target and title as a news item's avatar and headline, with its headlines under them, in the feed
    /// and in a discussion alike
    private var digestConstraints: [NSLayoutConstraint] = []
    /// A digest's headlines from the post's top, without its target and title, the first row's square and headline
    /// where a news item's avatar and headline start
    private var headerlessDigestConstraints: [NSLayoutConstraint] = []
    /// The title stands in the middle of the target
    private lazy var digestTitleTopConstraint = contentStack.topAnchor.constraint(equalTo: topAnchor)
    private var activeLayoutConstraints: [NSLayoutConstraint] = []

    /// The width the text has in a post `width` wide
    private func getTextWidth(inPostWidth width: CGFloat) -> CGFloat {
        isHeadedByAvatar && !isDigest
            ? width
            : width - AgentNewsStreamMetrics.avatarSize - AgentNewsStreamMetrics.avatarTextSpacing
    }

    /// Lays the post out as a digest, a discussion's post or the feed's
    private func updateLayout() {
        let isHeaderlessDigest = isDigest && !hasDigestHeader
        avatarView.isHidden = isDigest
        digestMarkView.isHidden = !isDigest || isHeaderlessDigest
        digestHeadlinesView.isHidden = !isDigest
        contentStack.isHidden = isHeaderlessDigest
        digestHeadlinesView.isAccessibilityElement = isHeaderlessDigest
        authorLabel.isHidden = isDigest || !isHeadedByAvatar
        timeLabel.isHidden = isDigest
        titleLabel.isGradient = isDigest
        let metrics = AgentNewsStreamMetrics.self
        digestHeadlinesView.rowHighlightReach = isHeadedByAvatar
            ? .init(leading: metrics.discussionHighlightReach, trailing: metrics.discussionHighlightReach,
                    cornerRadius: metrics.discussionHighlightCornerRadius)
            : .init(leading: metrics.leadingInset, trailing: metrics.trailingInset, cornerRadius: 0)
        let constraints = isDigest
            ? (isHeaderlessDigest ? headerlessDigestConstraints : digestConstraints)
            : isHeadedByAvatar ? headerConstraints : columnConstraints
        guard constraints != activeLayoutConstraints else { return }
        NSLayoutConstraint.deactivate(activeLayoutConstraints)
        NSLayoutConstraint.activate(constraints)
        activeLayoutConstraints = constraints
        bodyLayoutWidth = 0
        setNeedsLayout()
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        configureViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// Clears the post and its picture, and drops what its taps do
    func prepareForReuse() {
        onPictureTap = nil
        headlineAction = nil
        expandAction = nil
        // Its emoji goes with the post it showed, the newspaper of a news item without one included
        avatarView.configure(seed: "", emoji: nil)
        title = ""
        titleLabel.attributedText = nil
        timeLabel.text = nil
        authorLabel.text = nil
        body = nil
        fullBody = nil
        isCollapsed = false
        bodyLabel.attributedText = nil
        clearRichBody()
        contentStack.accessibilityLabel = nil
        digestHeadlinesView.accessibilityLabel = nil
        setPicture(nil)
        digestHeadlinesView.prepareForReuse()
        alpha = 1
        setUnread(false)
        setExpanded(false)
    }

    /// A news item: the avatar of `avatarSeed` with `avatarEmoji`, or with the default emoji without one, the
    /// headline and time, the body and the picture
    func configure(
        headline: String, body: String?, pictureURL: URL?, time: String, avatarSeed: String, avatarEmoji: String?
    ) {
        avatarView.configure(seed: avatarSeed, emoji: avatarEmoji?.nilIfEmpty ?? AgentNewsAppearance.defaultNewsEmoji)
        isDigest = false
        updateLayout()
        setTitle(headline, spacingAfter: AgentNewsStreamMetrics.headlineBodySpacing)
        timeLabel.text = time
        authorLabel.text = lang("News")
        self.body = body
        renderBody()
        setPicture(pictureURL)
        updateUnreadDots()
        updateAccessibilityLabel()
    }

    /// A digest's headlines, headed by its title, or alone in the digests view, `isInDigestsView`. `date`: when the
    /// digest came, as the media viewer dates its headlines' pictures.
    func configure(
        digestHeadlines headlines: [ApiAgentV2DigestHeadline], isInDigestsView: Bool, date: Date, time: String
    ) {
        isDigest = true
        hasDigestHeader = !isInDigestsView
        digestHeadlines = headlines
        updateLayout()
        setTitle(hasDigestHeader ? lang("$agent_digest_title") : "", spacingAfter: 0)
        timeLabel.text = time
        body = nil
        fullBody = nil
        isCollapsed = false
        bodyLabel.attributedText = nil
        bodyLabel.isHidden = true
        clearRichBody()
        digestHeadlinesView.configure(headlines: headlines, date: date)
        updateDigestTextWidth(forPostWidth: bounds.width)
        setPicture(nil)
        updateUnreadDots()
        updateAccessibilityLabel()
    }

    /// The element VoiceOver reads as the post, which carries its actions: its title, time and text, or a digest's
    /// headlines when it shows no title
    var accessibilityPostElement: UIView { isDigest && !hasDigestHeader ? digestHeadlinesView : contentStack }

    /// The post as VoiceOver reads it, once its body is drawn: a body with a table or code waits for the post's width
    private func updateAccessibilityLabel() {
        // A digest is read by its title, or by its headlines without one
        accessibilityPostElement.accessibilityLabel = !isDigest
            ? [title, timeLabel.text, bodyBlocks == nil ? bodyLabel.text : bodyRichView.displayText]
                .compactMap { $0 }.joined(separator: ", ")
            : hasDigestHeader ? title : digestHeadlines.map(\.headline).joined(separator: ", ")
    }

    /// What VoiceOver reads of the post, in order: the post, a digest's headlines, the picture
    var accessibilityPostElements: [Any] {
        var elements: [Any] = [accessibilityPostElement]
        if isDigest { elements += digestHeadlinesView.headlineButtons as [Any] }
        if !pictureView.isHidden { elements.append(pictureView) }
        return elements
    }

    /// The action that opens the picture of a digest's headline of `eventId` once the picture has loaded
    func makeDigestPictureAccessibilityAction(eventId: Int) -> UIAccessibilityCustomAction? {
        digestHeadlinesView.makePictureAccessibilityAction(eventId: eventId)
    }

    func setUnread(_ isUnread: Bool) {
        self.isUnread = isUnread
        updateUnreadDots()
        accessibilityPostElement.accessibilityValue = isUnread ? lang("Unread") : nil
    }

    /// The dot after a news item's headline or a digest's title, or after the first headline of a digest the digests
    /// view shows without its title
    private func updateUnreadDots() {
        let isOnFirstHeadline = isDigest && !hasDigestHeader
        let isAfterTitle = isUnread && !isOnFirstHeadline
        // The dot narrows the headline, which can take another line
        if unreadDotHolder.isHidden == isAfterTitle { bodyLayoutWidth = 0 }
        unreadDotHolder.isHidden = !isAfterTitle
        unreadDot.isHidden = !isAfterTitle
        digestHeadlinesView.isUnreadDotShown = isUnread && isOnFirstHeadline
    }

    /// `isExpanded`: the post shows whole, rather than ending at its last line shown with Expand
    func setExpanded(_ isExpanded: Bool) {
        guard isExpanded != self.isExpanded else { return }
        self.isExpanded = isExpanded
        bodyLayoutWidth = 0
        setNeedsLayout()
    }

    /// Wraps the text at the width it has in a post `width` wide, known before the post is laid out: wrapped at
    /// whatever width it had before, the post would be measured a line short or long
    func updateTextWidths(forPostWidth width: CGFloat) {
        updateDigestTextWidth(forPostWidth: width)
        updateBodyCut(forPostWidth: width)
        let textWidth = getTextWidth(inPostWidth: width)
        if let bodyBlocks, width > 0, abs(bodyRichWidth - textWidth) > 0.25 {
            configureRichBody(bodyBlocks, width: textWidth)
        }
    }

    /// A picture of the post and its frame in the window, which flies between the feed and the discussion. The picture
    /// carries pictures of the post's parts, which a flight moves apart between the feed's layout and a discussion's.
    func makeFlightSnapshot() -> (view: UIView, frame: CGRect)? {
        guard let window,
              let snapshot = resizableSnapshotView(from: bounds, afterScreenUpdates: false, withCapInsets: .zero)
        else { return nil }
        let picture = AgentNewsFlightSnapshotView(frame: CGRect(origin: .zero, size: bounds.size))
        snapshot.frame = picture.bounds
        snapshot.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        picture.addSubview(snapshot)
        picture.parts = makeFlightParts()
        // The discussion's post shows the same pictures, which it then takes from memory as the flight pictures it
        pictureView.keepImageInMemory()
        if isDigest { digestHeadlinesView.keepPicturesInMemory() }
        return (picture, convert(bounds, to: window))
    }

    /// Pictures of the post's avatar or target, time, "News", content, a digest's headlines and their squares one by
    /// one, and the loaded picture, each with its frame in the post, which a flight moves from where the feed lays them
    /// out to where a discussion does: the time from under the avatar to the header's end, and the rest from beside the
    /// avatar to under it. The content's picture leaves out the picture, which flies on its own, and a headline's
    /// leaves out its square.
    func makeFlightParts() -> [AgentNewsFlightPart] {
        layoutIfNeeded()
        let format = UIGraphicsImageRendererFormat(for: traitCollection)
        let isPictureFlying = !pictureView.isHidden && !pictureView.bounds.isEmpty
        let avatar = isDigest ? digestMarkView : avatarView
        var parts: [(kind: AgentNewsFlightPart.Kind, view: UIView, rect: CGRect, leftOut: [UIView])] = [
            (.avatar, avatar, avatar.bounds, []),
            (.time, timeLabel, timeLabel.bounds, []),
            (.content, contentStack, contentStack.bounds, isPictureFlying ? [pictureView] : []),
            (.author, authorLabel, authorLabel.bounds, []),
        ]
        if isDigest {
            for row in digestHeadlinesView.shownRows {
                let square = row.squareViews
                    .map { $0.convert($0.bounds, to: row.view) }
                    .reduce(CGRect.null) { $0.union($1) }
                parts.append((.digestHeadline(row.eventId), row.view, row.view.bounds, row.squareViews))
                parts.append((.digestSquare(row.eventId), row.view, square, []))
            }
        }
        var flightParts: [AgentNewsFlightPart] = parts.compactMap { kind, view, rect, leftOut in
            guard !view.isHidden, rect.width > 0, rect.height > 0 else { return nil }
            let wereHidden = leftOut.map(\.layer.isHidden)
            leftOut.forEach { $0.layer.isHidden = true }
            let image = UIGraphicsImageRenderer(bounds: rect, format: format).image { context in
                view.layer.render(in: context.cgContext)
            }
            for (leftOutView, wasHidden) in zip(leftOut, wereHidden) {
                leftOutView.layer.isHidden = wasHidden
            }
            return AgentNewsFlightPart(kind: kind, view: UIImageView(image: image), frame: view.convert(rect, to: self))
        }
        if isPictureFlying {
            // The picture fills whatever frame it flies through, as the post's own does, so its corners and crop stay.
            // Until it loads, it is the grey the post shows in its place.
            let picture = UIImageView(image: pictureView.image)
            picture.backgroundColor = pictureView.backgroundColor
            picture.contentMode = pictureView.contentMode
            picture.clipsToBounds = true
            picture.layer.cornerRadius = pictureView.layer.cornerRadius
            picture.layer.cornerCurve = pictureView.layer.cornerCurve
            flightParts.append(AgentNewsFlightPart(
                kind: .picture, view: picture, frame: pictureView.convert(pictureView.bounds, to: self)
            ))
        }
        return flightParts
    }

    override func layoutSubviews() {
        updateTextWidths(forPostWidth: bounds.width)
        super.layoutSubviews()
    }

    /// The first row of a digest without its title reaches over the post's top, and takes a tap there as anywhere
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        super.point(inside: point, with: event)
            || isDigest && !hasDigestHeader && digestHeadlinesView.frame.contains(point)
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        guard traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection)
            || traitCollection.preferredContentSizeCategory != previousTraitCollection?.preferredContentSizeCategory
        else { return }
        renderTitle()
        renderBody()
        updateHairlines()
    }

    /// A post longer than `collapsedLineCount` lines, its headline's counted, ends at the last of them with Expand
    private func updateBodyCut(forPostWidth width: CGFloat) {
        guard let fullBody, width > 0, width != bodyLayoutWidth else { return }
        bodyLayoutWidth = width
        let metrics = AgentNewsStreamMetrics.self
        let textWidth = getTextWidth(inPostWidth: width)
        let dotWidth = unreadDotHolder.isHidden ? 0 : unreadDot.intrinsicContentSize.width + metrics.titleDotSpacing
        let titleLines = titleLabel.attributedText.map { Self.countLines(of: $0, width: textWidth - dotWidth) } ?? 0
        let bodyLines = max(1, metrics.collapsedLineCount - titleLines)
        let cut = isExpanded
            ? nil
            : Self.cut(fullBody, width: textWidth, maxLines: bodyLines, suffix: makeExpandSuffix())
        isCollapsed = cut != nil
        bodyLabel.attributedText = cut ?? fullBody
        bodyLabel.accessibilityLabel = fullBody.string
    }

    /// "… Expand" at the end of a collapsed post, Expand in the accent color
    private func makeExpandSuffix() -> NSAttributedString {
        let font = WTypography.uiFont(.subheadline, scaling: .dynamic, compatibleWith: traitCollection)
        let accent: UIColor = tintColor
        let suffix = NSMutableAttributedString(
            string: "… ", attributes: [.font: font, .foregroundColor: UIColor.label]
        )
        suffix.append(NSAttributedString(string: lang("Expand"), attributes: [.font: font, .foregroundColor: accent]))
        return suffix
    }

    @objc private func handleBodyTap() {
        guard isCollapsed else { return }
        expandAction?()
    }

    /// `point` in the body is on a collapsed post's Expand, with room around it for a finger
    private func isOnExpand(_ point: CGPoint) -> Bool {
        guard isCollapsed, let text = bodyLabel.attributedText else { return false }
        let expandLength = (lang("Expand") as NSString).length
        guard text.length >= expandLength else { return false }
        let storage = NSTextStorage(attributedString: text)
        let layoutManager = NSLayoutManager()
        let container = NSTextContainer(size: CGSize(width: bodyLabel.bounds.width, height: .greatestFiniteMagnitude))
        container.lineFragmentPadding = 0
        layoutManager.addTextContainer(container)
        storage.addLayoutManager(layoutManager)
        let glyphRange = layoutManager.glyphRange(
            forCharacterRange: NSRange(location: text.length - expandLength, length: expandLength),
            actualCharacterRange: nil
        )
        let outset = AgentNewsStreamMetrics.expandTapOutset
        return layoutManager.boundingRect(forGlyphRange: glyphRange, in: container)
            .insetBy(dx: -outset, dy: -outset)
            .contains(point)
    }

    private static func countLines(of text: NSAttributedString, width: CGFloat) -> Int {
        let storage = NSTextStorage(attributedString: text)
        let layoutManager = NSLayoutManager()
        let container = NSTextContainer(size: CGSize(width: width, height: .greatestFiniteMagnitude))
        container.lineFragmentPadding = 0
        layoutManager.addTextContainer(container)
        storage.addLayoutManager(layoutManager)
        var count = 0
        layoutManager.enumerateLineFragments(
            forGlyphRange: NSRange(location: 0, length: layoutManager.numberOfGlyphs)
        ) { _, _, _, _, _ in count += 1 }
        return count
    }

    /// `text` cut at a word to end with `suffix` within `maxLines` lines `width` wide, or nil when it fits whole
    private static func cut(
        _ text: NSAttributedString, width: CGFloat, maxLines: Int, suffix: NSAttributedString
    ) -> NSAttributedString? {
        guard countLines(of: text, width: width) > maxLines else { return nil }
        let string = text.string as NSString
        func make(length: Int) -> NSAttributedString {
            var end = length
            while end > 0, let scalar = UnicodeScalar(string.character(at: end - 1)),
                  CharacterSet.whitespacesAndNewlines.contains(scalar) {
                end -= 1
            }
            let head = NSMutableAttributedString(
                attributedString: text.attributedSubstring(from: NSRange(location: 0, length: end))
            )
            head.append(suffix)
            return head
        }
        var low = 0
        var high = text.length
        while low < high {
            let middle = (low + high + 1) / 2
            if countLines(of: make(length: middle), width: width) <= maxLines {
                low = middle
            } else {
                high = middle - 1
            }
        }
        // Back to the word's start, unless the word is longer than a line's part
        let wordStart = string.rangeOfCharacter(
            from: .whitespacesAndNewlines, options: .backwards, range: NSRange(location: 0, length: low)
        ).location
        let length = wordStart != NSNotFound && low - wordStart < maxWordCutLength ? wordStart : low
        return make(length: length)
    }

    private static let maxWordCutLength = 24

    /// A digest's headlines, their pictures in the avatar's column, wrap at the post's width, known before they are
    /// laid out
    private func updateDigestTextWidth(forPostWidth width: CGFloat) {
        digestHeadlinesView.updateTextMaxWidth(width)
    }

    /// The picture is edged with the separator's hairline, so a picture as light or as dark as the screen keeps its
    /// shape
    private func updateHairlines() {
        let color = AgentThreadRowMetrics.separatorColor
        pictureView.layer.borderColor = color.resolvedColor(with: traitCollection).cgColor
        pictureView.layer.borderWidth = AgentThreadRowMetrics.getSeparatorThickness(
            displayScale: traitCollection.displayScale
        )
    }

    private func setTitle(_ title: String, spacingAfter spacing: CGFloat) {
        self.title = title
        bodyLayoutWidth = 0
        renderTitle()
        textStack.setCustomSpacing(spacing, after: titleRow)
    }

    /// The headline or the title, with Threads's space between its lines
    private func renderTitle() {
        let style = NSMutableParagraphStyle()
        style.lineSpacing = AgentNewsStreamMetrics.headlineLineSpacing
        let font = WTypography.uiFont(
            AgentNewsStreamMetrics.headlineTextStyle, scaling: .dynamic, compatibleWith: traitCollection
        )
        titleLabel.attributedText = NSAttributedString(string: title, attributes: [
            .font: font,
            .foregroundColor: UIColor.label,
            .paragraphStyle: style,
        ])
        // The unread dot stands in the middle of the capitals of the headline's first line
        unreadDotOnTitleConstraint.constant = -font.capHeight / 2
        let targetSize = AgentNewsStreamMetrics.digestTargetSize
        digestTitleTopConstraint.constant = max(0, ((targetSize - font.lineHeight) / 2).rounded())
    }

    /// The body as Threads spaces it: its lines `bodyLineSpacing` apart and the empty line between its paragraphs
    /// `paragraphGap` tall, keeping the paragraph styles its markdown gave it
    private static func spaceBody(_ text: NSAttributedString) -> NSAttributedString {
        let result = NSMutableAttributedString(attributedString: text)
        let range = NSRange(location: 0, length: result.length)
        result.enumerateAttribute(.paragraphStyle, in: range) { value, range, _ in
            let style = (value as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle
                ?? NSMutableParagraphStyle()
            style.lineSpacing = AgentNewsStreamMetrics.bodyLineSpacing
            result.addAttribute(.paragraphStyle, value: style, range: range)
        }
        (result.string as NSString).enumerateSubstrings(
            in: range, options: [.byParagraphs, .substringNotRequired]
        ) { _, paragraphRange, enclosingRange, _ in
            guard paragraphRange.length == 0, enclosingRange.length > 0 else { return }
            let style = NSMutableParagraphStyle()
            style.minimumLineHeight = AgentNewsStreamMetrics.paragraphGap
            style.maximumLineHeight = AgentNewsStreamMetrics.paragraphGap
            result.addAttribute(.paragraphStyle, value: style, range: enclosingRange)
        }
        return result
    }

    /// The body as the post renders it, at the stream's smaller size and with Threads's space between its lines. A
    /// body with a table or code shows them apart from its text, as an answer does, and whole, without Expand.
    private func renderBody() {
        guard let body else {
            fullBody = nil
            isCollapsed = false
            bodyLabel.attributedText = nil
            bodyLabel.isHidden = true
            clearRichBody()
            return
        }
        let blocks = AgentMessageBlockParser.separatingCode(AgentMessageBlockParser.parse(body))
        if blocks.contains(where: \.standsApart) {
            fullBody = nil
            isCollapsed = false
            bodyLabel.attributedText = nil
            bodyLabel.isHidden = true
            bodyBlocks = blocks
            bodyRichWidth = 0
            bodyRichView.isHidden = false
            updateTextWidths(forPostWidth: bounds.width)
            return
        }
        clearRichBody()
        let key = AgentTextLayoutCache.Key(
            text: body,
            textColor: .label,
            linkColor: .tintColor,
            font: WTypography.uiFont(.subheadline, scaling: .dynamic, compatibleWith: traitCollection),
            rendersMarkdown: true,
            markdownProfile: .agentMarkdownV1,
            detectsLinks: false,
            maxWidth: 0
        )
        bodyLabel.textColor = .label
        let text = AgentTextLayoutCache.shared.getAttributedText(for: key) {
            AgentMessageTextRenderer.makeAttributedText(
                body,
                textColor: key.textColor,
                rendersMarkdown: key.rendersMarkdown,
                detectsLinks: key.detectsLinks,
                markdownProfile: key.markdownProfile,
                baseFont: key.font
            )
        }
        fullBody = Self.spaceBody(text)
        bodyLayoutWidth = 0
        bodyLabel.attributedText = fullBody
        bodyLabel.isHidden = body.isEmpty
        setNeedsLayout()
    }

    private func configureRichBody(_ blocks: [AgentMessageBlock], width: CGFloat) {
        bodyRichWidth = width
        bodyRichView.configure(
            blocks: blocks,
            textColor: .label,
            maximumContentWidth: width,
            detectsLinks: false,
            markdownProfile: .agentMarkdownV1,
            baseFont: WTypography.uiFont(.subheadline, scaling: .dynamic, compatibleWith: traitCollection),
            onURLTap: nil
        )
        updateAccessibilityLabel()
        onBodyRendered?()
    }

    private func clearRichBody() {
        guard bodyBlocks != nil else { return }
        bodyBlocks = nil
        bodyRichWidth = 0
        bodyRichView.isHidden = true
        bodyRichView.configure(
            blocks: [],
            textColor: .label,
            maximumContentWidth: 1,
            detectsLinks: false,
            markdownProfile: .agentMarkdownV1,
            onURLTap: nil
        )
    }

    /// Shows the picture once it loads, fading it in as it comes; one that fails gives way, and the post its height
    private func setPicture(_ url: URL?) {
        guard pictureURL != url || url == nil else { return }
        pictureURL = url
        pictureView.isHidden = url == nil
        guard let url else {
            pictureView.loadImage(url: nil)
            return
        }
        pictureView.loadImage(url: url, fadesIn: true) { [weak self] didLoad in
            guard let self, self.pictureURL == url, !didLoad, !self.pictureView.isHidden else { return }
            self.pictureView.isHidden = true
            self.onPicturesChanged?()
        }
    }

    @objc private func handlePictureTap() {
        guard pictureView.image != nil else { return }
        onPictureTap?(pictureView)
    }

    private func configureViews() {
        translatesAutoresizingMaskIntoConstraints = false
        avatarView.translatesAutoresizingMaskIntoConstraints = false
        avatarView.isAccessibilityElement = false
        addSubview(avatarView)

        titleLabel.numberOfLines = 0
        titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        timeLabel.applyTextStyle(.caption, scaling: .dynamic)
        timeLabel.textColor = .air.secondaryLabel
        timeLabel.textAlignment = .center
        timeLabel.setContentHuggingPriority(.required, for: .horizontal)
        timeLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        timeLabel.translatesAutoresizingMaskIntoConstraints = false
        addSubview(timeLabel)
        authorLabel.applyTextStyle(.subheadlineStrong, scaling: .dynamic)
        authorLabel.textColor = .tintColor
        authorLabel.isHidden = true
        authorLabel.translatesAutoresizingMaskIntoConstraints = false
        addSubview(authorLabel)
        unreadDot.isHidden = true
        unreadDot.translatesAutoresizingMaskIntoConstraints = false
        // The dot keeps its own size, and its holder, as wide as the dot, can't take the post's free width either
        unreadDot.setContentHuggingPriority(.required, for: .horizontal)
        unreadDot.setContentCompressionResistancePriority(.required, for: .horizontal)
        unreadDotHolder.isHidden = true
        unreadDotHolder.addSubview(unreadDot)
        titleRow.addArrangedSubview(titleLabel)
        titleRow.addArrangedSubview(unreadDotHolder)
        titleRow.axis = .horizontal
        titleRow.alignment = .top
        titleRow.spacing = AgentNewsStreamMetrics.titleDotSpacing
        // Once the dot and the headline are in the same row
        NSLayoutConstraint.activate([
            unreadDotHolder.widthAnchor.constraint(equalTo: unreadDot.widthAnchor),
            unreadDotHolder.heightAnchor.constraint(equalToConstant: 0),
            unreadDot.centerXAnchor.constraint(equalTo: unreadDotHolder.centerXAnchor),
            unreadDotOnTitleConstraint,
        ])

        bodyLabel.numberOfLines = 0
        bodyLabel.isUserInteractionEnabled = true
        let bodyTap = UITapGestureRecognizer(target: self, action: #selector(handleBodyTap))
        bodyTap.delegate = self
        bodyLabel.addGestureRecognizer(bodyTap)

        bodyRichView.isHidden = true
        for view in [titleRow, bodyLabel, bodyRichView] { textStack.addArrangedSubview(view) }
        textStack.axis = .vertical

        pictureView.contentMode = .scaleAspectFill
        pictureView.clipsToBounds = true
        pictureView.backgroundColor = .air.secondaryFill
        pictureView.layer.cornerRadius = AgentNewsStreamMetrics.pictureCornerRadius
        pictureView.layer.cornerCurve = .continuous
        pictureZoom.cornerRadius = AgentNewsStreamMetrics.pictureCornerRadius
        pictureView.isUserInteractionEnabled = true
        pictureView.isAccessibilityElement = true
        pictureView.accessibilityTraits = .image
        pictureView.accessibilityLabel = lang("Picture")
        let pictureTap = UITapGestureRecognizer(target: self, action: #selector(handlePictureTap))
        pictureTap.delegate = self
        pictureView.addGestureRecognizer(pictureTap)
        // The picture's own pixel size never sizes the post, and the picture gives way rather than any text when the
        // post's height comes out a fraction of a point short
        pictureView.heightAnchor.constraint(
            equalTo: pictureView.widthAnchor, multiplier: AgentNewsStreamMetrics.pictureAspectRatio
        ).withPriority(UILayoutPriority(700)).isActive = true
        pictureView.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        pictureView.isHidden = true

        digestHeadlinesView.headlineAction = { [weak self] eventId in self?.headlineAction?(eventId) }
        digestHeadlinesView.onPicturesChanged = { [weak self] in self?.onPicturesChanged?() }
        digestHeadlinesView.accessibilityTraits = .staticText
        digestHeadlinesView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(digestHeadlinesView)
        digestMarkView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(digestMarkView)
        updateHairlines()

        for view in [textStack, pictureView] as [UIView] { contentStack.addArrangedSubview(view) }
        // The text keeps its own height, so no room the post has to spare ever opens over or within it
        for view in [titleLabel, bodyLabel, titleRow, textStack, digestHeadlinesView, contentStack] as [UIView] {
            view.setContentHuggingPriority(.required, for: .vertical)
        }
        contentStack.axis = .vertical
        contentStack.setCustomSpacing(AgentNewsStreamMetrics.pictureSpacing, after: textStack)
        contentStack.isAccessibilityElement = true
        contentStack.accessibilityTraits = .staticText
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(contentStack)

        let metrics = AgentNewsStreamMetrics.self
        NSLayoutConstraint.activate([
            avatarView.topAnchor.constraint(equalTo: topAnchor),
            avatarView.leadingAnchor.constraint(equalTo: leadingAnchor),
            avatarWidthConstraint,
            avatarHeightConstraint,
            // The target stands in the middle of the avatar's column, also where a discussion's avatar is small
            digestMarkView.centerXAnchor.constraint(equalTo: leadingAnchor, constant: metrics.avatarSize / 2),
            digestMarkView.widthAnchor.constraint(equalToConstant: metrics.digestTargetSize),
            digestMarkView.heightAnchor.constraint(equalToConstant: metrics.digestTargetSize),
            bottomAnchor.constraint(greaterThanOrEqualTo: contentStack.bottomAnchor),
            bottomAnchor.constraint(equalTo: contentStack.bottomAnchor).withPriority(.defaultHigh),
        ])
        let contentTrailing = contentStack.trailingAnchor.constraint(equalTo: trailingAnchor)
        columnConstraints = [
            contentTrailing,
            timeLabel.topAnchor.constraint(equalTo: avatarView.bottomAnchor, constant: metrics.timeTopSpacing),
            timeLabel.centerXAnchor.constraint(equalTo: avatarView.centerXAnchor),
            contentStack.topAnchor.constraint(equalTo: topAnchor),
            contentStack.leadingAnchor.constraint(
                equalTo: avatarView.trailingAnchor, constant: metrics.avatarTextSpacing
            ),
            // The post ends at its text, picture or box, or at the time of a post shorter than its avatar and time
            bottomAnchor.constraint(greaterThanOrEqualTo: timeLabel.bottomAnchor),
        ]
        headerConstraints = [
            contentTrailing,
            authorLabel.leadingAnchor.constraint(
                equalTo: avatarView.trailingAnchor, constant: metrics.headerAvatarTextSpacing
            ),
            authorLabel.centerYAnchor.constraint(equalTo: avatarView.centerYAnchor),
            timeLabel.leadingAnchor.constraint(
                greaterThanOrEqualTo: authorLabel.trailingAnchor, constant: metrics.avatarTextSpacing
            ),
            timeLabel.trailingAnchor.constraint(equalTo: trailingAnchor),
            timeLabel.centerYAnchor.constraint(equalTo: avatarView.centerYAnchor),
            contentStack.topAnchor.constraint(equalTo: avatarView.bottomAnchor, constant: metrics.headerTextSpacing),
            contentStack.leadingAnchor.constraint(equalTo: leadingAnchor),
        ]
        digestConstraints = [
            digestHeadlinesView.leadingAnchor.constraint(equalTo: leadingAnchor),
            digestHeadlinesView.trailingAnchor.constraint(equalTo: trailingAnchor),
            bottomAnchor.constraint(equalTo: digestHeadlinesView.bottomAnchor),
            digestMarkView.topAnchor.constraint(equalTo: topAnchor),
            digestTitleTopConstraint,
            contentStack.leadingAnchor.constraint(
                equalTo: leadingAnchor, constant: metrics.avatarSize + metrics.avatarTextSpacing
            ),
            contentStack.trailingAnchor.constraint(equalTo: trailingAnchor),
            // The headlines start under the target, or under a title long enough to reach past it
            digestHeadlinesView.topAnchor.constraint(
                equalTo: digestMarkView.bottomAnchor, constant: metrics.digestHeadlinesSpacing
            ).withPriority(.defaultHigh),
            digestHeadlinesView.topAnchor.constraint(
                greaterThanOrEqualTo: digestMarkView.bottomAnchor, constant: metrics.digestHeadlinesSpacing
            ),
            digestHeadlinesView.topAnchor.constraint(
                greaterThanOrEqualTo: contentStack.bottomAnchor, constant: metrics.digestHeadlinesSpacing
            ),
        ]
        // The first row's highlight reaches over the post's top, and the hidden target and title keep their places
        headerlessDigestConstraints = [
            digestHeadlinesView.leadingAnchor.constraint(equalTo: leadingAnchor),
            digestHeadlinesView.trailingAnchor.constraint(equalTo: trailingAnchor),
            digestHeadlinesView.topAnchor.constraint(
                equalTo: topAnchor, constant: -AgentNewsDigestHeadlinesView.rowContentTopInset
            ),
            bottomAnchor.constraint(equalTo: digestHeadlinesView.bottomAnchor),
            digestMarkView.topAnchor.constraint(equalTo: topAnchor),
            contentStack.topAnchor.constraint(equalTo: topAnchor),
            contentStack.leadingAnchor.constraint(
                equalTo: leadingAnchor, constant: metrics.avatarSize + metrics.avatarTextSpacing
            ),
            contentStack.trailingAnchor.constraint(equalTo: trailingAnchor),
        ]
        updateLayout()
        isAccessibilityElement = false
    }
}

/// The body takes a tap on Expand alone and the picture once it loaded; elsewhere the tap goes on to the feed's row
extension AgentNewsStreamPostView: UIGestureRecognizerDelegate {
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        gestureRecognizer.view === pictureView ? pictureView.image != nil : isOnExpand(touch.location(in: bodyLabel))
    }
}
