import UIKit
import UIComponents
import WalletContext
import WalletCore

/// A news item or a digest as a post of the stream, as Threads shows one, without a bubble: the avatar of its topic at
/// the leading side with the time under it, and beside it the headline, text and picture, or a digest's title, count of
/// news and box of headlines. The feed's rows show it over Discuss and the post's actions. A discussion starts with it
/// as Threads opens a post: the avatar and the time head it, and the text runs the post's full width under them. The
/// view is as large as the post, without room around it.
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
    /// The post's title, time and text, which VoiceOver reads as one
    let contentStack = UIStackView()
    /// The post ends at its last line shown with Expand
    private(set) var isCollapsed = false {
        didSet {
            if isCollapsed != oldValue { onCollapseChanged?() }
        }
    }
    /// The avatar and the time head the post, and the text takes its full width, as a discussion opens with it
    var isHeadedByAvatar = false {
        didSet {
            guard isHeadedByAvatar != oldValue else { return }
            NSLayoutConstraint.deactivate(isHeadedByAvatar ? columnConstraints : headerConstraints)
            NSLayoutConstraint.activate(isHeadedByAvatar ? headerConstraints : columnConstraints)
            timeLabel.applyTextStyle(isHeadedByAvatar ? .subheadline : .caption, scaling: .dynamic)
            bodyLayoutWidth = 0
            setNeedsLayout()
        }
    }
    /// The body as it reads whole, without its markdown
    var bodyText: String? { bodyBlocks == nil ? fullBody?.string : bodyRichView.displayText }

    /// A news item's headline
    private let titleLabel = UILabel()
    /// A digest's title and its count of news in the Agent's gradient, as on its card
    private let digestTitleLabel = AgentNewsDigestGradientLabel()
    private let digestCountLabel = AgentNewsDigestGradientLabel(
        lightAlpha: AgentNewsDigestAppearance.metaGradientAlpha.light,
        darkAlpha: AgentNewsDigestAppearance.metaGradientAlpha.dark
    )
    private let digestHeader = UIStackView()
    /// The Agent's gradient over the top of a digest's box of headlines
    private let digestGlowView = AgentNewsDigestGlowView()
    /// A chat's unread dot in the Agent's gradient, after the headline of a post that came since the user last read the
    /// feed
    private let unreadDot = AgentUnreadBadgeView()
    /// Holds the dot's place after the headline, the dot standing in the middle of the headline's first line
    private let unreadDotHolder = UIView()
    private lazy var unreadDotOnTitleConstraint = unreadDot.centerYAnchor.constraint(
        equalTo: titleLabel.firstBaselineAnchor
    )
    private lazy var unreadDotOnDigestTitleConstraint = unreadDot.centerYAnchor.constraint(
        equalTo: digestTitleLabel.firstBaselineAnchor
    )
    private let bodyLabel = UILabel()
    /// The body when it holds a table or code, which stand apart from the text as they do in an answer
    private let bodyRichView = AgentRichMessageView()
    /// The blocks of a body that holds a table or code, which wait for the post's width to be drawn
    private var bodyBlocks: [AgentMessageBlock]?
    private var bodyRichWidth: CGFloat = 0
    private let digestBox = UIStackView()
    private let digestHeadlinesView = AgentNewsDigestHeadlinesView()
    private let textStack = UIStackView()
    private let titleRow = UIStackView()
    private var title = ""
    private var body: String?
    /// The body as it renders whole, which a collapsed post cuts at its last line
    private var fullBody: NSAttributedString?
    private var isExpanded = false
    /// The post's width the body was last cut for, so it is cut again only when that or the text changes
    private var bodyLayoutWidth: CGFloat = 0
    private var pictureURL: URL?
    /// Lifts the picture out of the post to zoom it, as a card's picture is
    private lazy var pictureZoom = ImagePinchZoom(imageView: pictureView)
    /// The text beside the avatar, with the time under the avatar
    private var columnConstraints: [NSLayoutConstraint] = []
    /// The avatar and the time over the text
    private var headerConstraints: [NSLayoutConstraint] = []

    /// The width the text has in a post `width` wide
    private func getTextWidth(inPostWidth width: CGFloat) -> CGFloat {
        isHeadedByAvatar ? width : width - AgentNewsStreamMetrics.avatarSize - AgentNewsStreamMetrics.avatarTextSpacing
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
        digestTitleLabel.text = nil
        digestCountLabel.text = nil
        timeLabel.text = nil
        body = nil
        fullBody = nil
        isCollapsed = false
        bodyLabel.attributedText = nil
        clearRichBody()
        contentStack.accessibilityLabel = nil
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
        setTitle(headline, spacingAfter: AgentNewsStreamMetrics.headlineBodySpacing)
        titleLabel.isHidden = false
        digestHeader.isHidden = true
        unreadDotOnDigestTitleConstraint.isActive = false
        unreadDotOnTitleConstraint.isActive = true
        timeLabel.text = time
        self.body = body
        renderBody()
        digestBox.isHidden = true
        setPicture(pictureURL)
        updateAccessibilityLabel()
    }

    /// A digest: the News avatar, the digest's title and how many news it covers, the time, and its top headlines in a
    /// box, which ends with `remainder`, the line of the news the box leaves out. `date`: when the digest came, as the
    /// media viewer dates its headlines' pictures.
    func configure(
        digestTotal: Int, headlines: [ApiAgentV2DigestHeadline], remainder: String?, date: Date, time: String
    ) {
        avatarView.configureNews(isDigest: true)
        let title = lang("$agent_digest_title")
        setTitle(title, spacingAfter: AgentNewsStreamMetrics.titleTextSpacing)
        titleLabel.isHidden = true
        digestHeader.isHidden = false
        unreadDotOnTitleConstraint.isActive = false
        unreadDotOnDigestTitleConstraint.isActive = true
        digestTitleLabel.text = title
        digestCountLabel.text = L10n.agentDigestMeta(count: digestTotal)
        timeLabel.text = time
        body = nil
        fullBody = nil
        isCollapsed = false
        bodyLabel.attributedText = nil
        bodyLabel.isHidden = true
        clearRichBody()
        digestHeadlinesView.configure(headlines: headlines, remainder: remainder, date: date)
        digestBox.isHidden = headlines.isEmpty
        updateDigestTextWidth(forPostWidth: bounds.width)
        setPicture(nil)
        updateAccessibilityLabel()
    }

    /// The post as VoiceOver reads it, once its body is drawn: a body with a table or code waits for the post's width
    private func updateAccessibilityLabel() {
        contentStack.accessibilityLabel = digestHeader.isHidden
            ? [title, timeLabel.text, bodyBlocks == nil ? bodyLabel.text : bodyRichView.displayText]
                .compactMap { $0 }.joined(separator: ", ")
            : [title, timeLabel.text, digestCountLabel.text].compactMap { $0 }.joined(separator: ", ")
    }

    /// What VoiceOver reads of the post, in order: the post, a digest's headlines and the line after them, the picture
    var accessibilityPostElements: [Any] {
        var elements: [Any] = [contentStack]
        if !digestBox.isHidden {
            elements += digestHeadlinesView.headlineButtons as [Any]
            if digestHeadlinesView.hasRemainder { elements.append(digestHeadlinesView.remainderLabel) }
        }
        if !pictureView.isHidden { elements.append(pictureView) }
        return elements
    }

    /// The action that opens the picture of a digest's headline of `eventId` once the picture has loaded
    func makeDigestPictureAccessibilityAction(eventId: Int) -> UIAccessibilityCustomAction? {
        digestHeadlinesView.makePictureAccessibilityAction(eventId: eventId)
    }

    func setUnread(_ isUnread: Bool) {
        // The dot narrows the headline, which can take another line
        if unreadDotHolder.isHidden == isUnread { bodyLayoutWidth = 0 }
        unreadDotHolder.isHidden = !isUnread
        unreadDot.isHidden = !isUnread
        contentStack.accessibilityValue = isUnread ? lang("Unread") : nil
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
        return (picture, convert(bounds, to: window))
    }

    /// Pictures of the post's avatar, time, content, digest's box of headlines and loaded picture, each with its frame
    /// in the post, which a flight moves from where the feed lays them out to where a discussion does: the time from
    /// under the avatar to beside it, and the rest from beside the avatar to under it. The content's picture leaves out
    /// the box and the picture, which fly on their own.
    func makeFlightParts() -> [AgentNewsFlightPart] {
        layoutIfNeeded()
        let format = UIGraphicsImageRendererFormat(for: traitCollection)
        let isPictureFlying = !pictureView.isHidden && !pictureView.bounds.isEmpty
        let isBoxFlying = !digestBox.isHidden && !digestBox.bounds.isEmpty
        let parts: [(AgentNewsFlightPart.Kind, UIView)] = [
            (.avatar, avatarView), (.time, timeLabel), (.content, contentStack), (.digestBox, digestBox),
        ]
        var flightParts: [AgentNewsFlightPart] = parts.compactMap { kind, view in
            guard !view.isHidden, view.bounds.width > 0, view.bounds.height > 0 else { return nil }
            let leftOut = kind == .content
                ? [isPictureFlying ? pictureView : nil, isBoxFlying ? digestBox : nil].compactMap { $0 }
                : []
            leftOut.forEach { $0.layer.isHidden = true }
            let image = UIGraphicsImageRenderer(bounds: view.bounds, format: format).image { context in
                view.layer.render(in: context.cgContext)
            }
            leftOut.forEach { $0.layer.isHidden = false }
            return AgentNewsFlightPart(
                kind: kind, view: UIImageView(image: image), frame: view.convert(view.bounds, to: self)
            )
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

    /// A digest's headlines wrap at its box's width, which the post's gives before the box is laid out
    private func updateDigestTextWidth(forPostWidth width: CGFloat) {
        let insets = AgentNewsStreamMetrics.digestBoxInsets
        let boxContentWidth = getTextWidth(inPostWidth: width) - insets.leading - insets.trailing
        digestHeadlinesView.updateTextMaxWidth(max(0, boxContentWidth))
    }

    /// The picture and the digest's box are edged with the separator's hairline, so a picture as light or as dark as
    /// the screen keeps its shape
    private func updateHairlines() {
        let color = AgentThreadRowMetrics.separatorColor.resolvedColor(with: traitCollection).cgColor
        let width = AgentThreadRowMetrics.getSeparatorThickness(displayScale: traitCollection.displayScale)
        for layer in [pictureView.layer, digestBox.layer] {
            layer.borderColor = color
            layer.borderWidth = width
        }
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
        let font = WTypography.uiFont(.subheadlineStrong, scaling: .dynamic, compatibleWith: traitCollection)
        titleLabel.attributedText = NSAttributedString(string: title, attributes: [
            .font: font,
            .foregroundColor: UIColor.label,
            .paragraphStyle: style,
        ])
        // The unread dot stands in the middle of the capitals of the first line, of the headline or the digest's title,
        // which have the same font
        for constraint in [unreadDotOnTitleConstraint, unreadDotOnDigestTitleConstraint] {
            constraint.constant = -font.capHeight / 2
        }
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
        timeLabel.translatesAutoresizingMaskIntoConstraints = false
        addSubview(timeLabel)
        unreadDot.isHidden = true
        unreadDot.translatesAutoresizingMaskIntoConstraints = false
        // The dot keeps its own size, and its holder, as wide as the dot, can't take the post's free width either
        unreadDot.setContentHuggingPriority(.required, for: .horizontal)
        unreadDot.setContentCompressionResistancePriority(.required, for: .horizontal)
        unreadDotHolder.isHidden = true
        unreadDotHolder.addSubview(unreadDot)
        // The count as large as the title over it
        digestTitleLabel.applyTextStyle(.subheadlineStrong, scaling: .dynamic)
        digestTitleLabel.numberOfLines = 0
        digestCountLabel.applyTextStyle(.subheadline, scaling: .dynamic)
        digestCountLabel.gradientSource = digestTitleLabel
        digestHeader.addArrangedSubview(digestTitleLabel)
        digestHeader.addArrangedSubview(digestCountLabel)
        digestHeader.axis = .vertical
        digestHeader.spacing = AgentNewsStreamMetrics.titleTextSpacing
        digestHeader.isHidden = true
        titleRow.addArrangedSubview(titleLabel)
        titleRow.addArrangedSubview(digestHeader)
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
        digestBox.addArrangedSubview(digestHeadlinesView)
        digestBox.isLayoutMarginsRelativeArrangement = true
        digestBox.insetsLayoutMarginsFromSafeArea = false
        digestBox.directionalLayoutMargins = AgentNewsStreamMetrics.digestBoxInsets
        digestBox.layer.cornerRadius = AgentNewsStreamMetrics.digestBoxCornerRadius
        digestBox.layer.cornerCurve = .continuous
        digestBox.clipsToBounds = true
        digestGlowView.translatesAutoresizingMaskIntoConstraints = false
        digestBox.insertSubview(digestGlowView, at: 0)
        NSLayoutConstraint.activate([
            digestGlowView.topAnchor.constraint(equalTo: digestBox.topAnchor),
            digestGlowView.leadingAnchor.constraint(equalTo: digestBox.leadingAnchor),
            digestGlowView.trailingAnchor.constraint(equalTo: digestBox.trailingAnchor),
            digestGlowView.heightAnchor.constraint(lessThanOrEqualTo: digestBox.heightAnchor),
            digestGlowView.heightAnchor.constraint(equalToConstant: AgentNewsDigestAppearance.glowHeight)
                .withPriority(.defaultHigh),
        ])
        digestBox.isHidden = true
        updateHairlines()

        for view in [textStack, pictureView, digestBox] as [UIView] { contentStack.addArrangedSubview(view) }
        // The text keeps its own height, so no room the post has to spare ever opens over or within it
        for view in [titleLabel, bodyLabel, titleRow, textStack, digestBox, contentStack] as [UIView] {
            view.setContentHuggingPriority(.required, for: .vertical)
        }
        contentStack.axis = .vertical
        contentStack.setCustomSpacing(AgentNewsStreamMetrics.pictureSpacing, after: textStack)
        contentStack.setCustomSpacing(AgentNewsStreamMetrics.digestBoxSpacing, after: pictureView)
        contentStack.isAccessibilityElement = true
        contentStack.accessibilityTraits = .staticText
        contentStack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(contentStack)

        let metrics = AgentNewsStreamMetrics.self
        NSLayoutConstraint.activate([
            avatarView.topAnchor.constraint(equalTo: topAnchor),
            avatarView.leadingAnchor.constraint(equalTo: leadingAnchor),
            avatarView.widthAnchor.constraint(equalToConstant: metrics.avatarSize),
            avatarView.heightAnchor.constraint(equalToConstant: metrics.avatarSize),
            contentStack.trailingAnchor.constraint(equalTo: trailingAnchor),
            bottomAnchor.constraint(greaterThanOrEqualTo: contentStack.bottomAnchor),
            bottomAnchor.constraint(equalTo: contentStack.bottomAnchor).withPriority(.defaultHigh),
        ])
        columnConstraints = [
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
            timeLabel.leadingAnchor.constraint(equalTo: avatarView.trailingAnchor, constant: metrics.avatarTextSpacing),
            timeLabel.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor),
            timeLabel.centerYAnchor.constraint(equalTo: avatarView.centerYAnchor),
            contentStack.topAnchor.constraint(equalTo: avatarView.bottomAnchor, constant: metrics.headerTextSpacing),
            contentStack.leadingAnchor.constraint(equalTo: leadingAnchor),
        ]
        NSLayoutConstraint.activate(columnConstraints)
        isAccessibilityElement = false
    }
}

/// The body takes a tap on Expand alone and the picture once it loaded; elsewhere the tap goes on to the feed's row
extension AgentNewsStreamPostView: UIGestureRecognizerDelegate {
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        gestureRecognizer.view === pictureView ? pictureView.image != nil : isOnExpand(touch.location(in: bodyLabel))
    }
}
