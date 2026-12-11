import UIKit
import UIComponents
import WalletContext
import WalletCore

/// A digest's top headlines, as its post in the feed and its post at the top of its discussion show them: one row for
/// each, led by a square as large as a post's avatar, with the headline beside it at a post's text size. A row opens
/// its news item's discussion.
///
/// The square shows the headline's picture, a target of its own that opens the digest's pictures in the media viewer,
/// or the News mark for a headline without one or whose picture fails. While the picture loads, the square is the News
/// feed's loading skeleton. VoiceOver opens a picture that has loaded through an action of its row.
final class AgentNewsDigestHeadlinesView: UIView {
    private enum Metrics {
        static let thumbnailSize = AgentNewsStreamMetrics.avatarSize
        static let thumbnailSpacing = AgentNewsStreamMetrics.avatarTextSpacing
        static let thumbnailCornerRadius: CGFloat = 10
        static let newsMarkSize: CGFloat = 20
        /// The rows stand edge to edge, so no tap between them falls through to the post: each has half the room
        /// between them over and under its picture
        static let rowVerticalInset: CGFloat = 6
    }

    /// Where the headlines' text starts, past their squares, where a post's text starts past its avatar
    static let textLeading = Metrics.thumbnailSize + Metrics.thumbnailSpacing
    /// How far under a row's top its square and headline start, the room its highlight takes over them
    static let rowContentTopInset = Metrics.rowVerticalInset

    /// How far a row's highlight reaches past the view's sides, and its corners: across the feed's row as a post's
    /// light, or a little past a discussion's post on a rounded card
    struct RowHighlightReach: Equatable {
        var leading: CGFloat
        var trailing: CGFloat
        var cornerRadius: CGFloat
    }

    /// A tap on the headline of the news item with this event ID
    var headlineAction: ((Int) -> Void)?
    /// A picture loaded or failed, so the actions that open the pictures changed
    var onPicturesChanged: (() -> Void)?
    var rowHighlightReach = RowHighlightReach(leading: 0, trailing: 0, cornerRadius: 0) {
        didSet {
            guard rowHighlightReach != oldValue else { return }
            highlights.forEach(applyRowHighlightReach)
        }
    }
    /// The rows show on screen, where the squares whose pictures still load shimmer
    var isOnScreen = false {
        didSet {
            guard isOnScreen != oldValue else { return }
            for thumbnail in thumbnails { thumbnail.setOnScreen(isOnScreen) }
        }
    }
    /// A news post's unread dot after the first headline, for a digest whose post leaves out its title
    var isUnreadDotShown = false {
        didSet {
            guard isUnreadDotShown != oldValue else { return }
            unreadDotHolder.isHidden = !isUnreadDotShown
            updateTextMaxWidths()
        }
    }

    private(set) var headlineButtons: [AgentNewsDimmingButton] = []
    /// The pictures of the headlines that have one, in their order
    private(set) var thumbnails: [Thumbnail] = []
    private var headlines: [ApiAgentV2DigestHeadline] = []
    private var headlineLabels: [AgentNewsDigestHeadlineLabel] = []
    /// The width the headlines wrap at, past their squares
    private var textMaxWidth: CGFloat = 0
    private let unreadDot = AgentUnreadBadgeView()
    /// Holds the dot's place after the first headline, the dot standing in the middle of the headline's first line
    private let unreadDotHolder = UIView()
    private lazy var unreadDotCenterYConstraint = unreadDot.centerYAnchor.constraint(
        equalTo: unreadDotHolder.topAnchor
    )
    /// Each row's square and the picture over it, if the headline has one
    private var squareViews: [[UIView]] = []
    /// A row's highlight with its leading and trailing constraints
    private typealias RowHighlight = (view: UIView, leading: NSLayoutConstraint, trailing: NSLayoutConstraint)
    private var highlights: [RowHighlight] = []
    private var date = Date.distantPast
    private let stackView = UIStackView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        configureViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// The headlines' rows, with their news items' event IDs, in their order, each with its square and the picture over
    /// it
    var shownRows: [(eventId: Int, view: UIView, squareViews: [UIView])] {
        zip(headlines.map(\.eventId), zip(headlineButtons, squareViews)).map { eventId, row in
            (eventId: eventId, view: row.0 as UIView, squareViews: row.1)
        }
    }

    /// `date` is when the digest came, as the media viewer dates its pictures
    func configure(headlines: [ApiAgentV2DigestHeadline], date: Date) {
        self.date = date
        // The rows stay as they are for the same news, so their pictures don't load again
        guard headlines != self.headlines else { return }
        removeRows()
        self.headlines = headlines
        headlineButtons = headlines.enumerated().map { index, headline in
            let label = makeHeadlineLabel(headline.headline)
            headlineLabels.append(label)
            let isFirst = index == 0
            label.firstLineCapitalsConstraint = isFirst ? unreadDotCenterYConstraint : nil
            let (button, square, thumbnail) = makeRow(
                for: headline, label: label, trailingView: isFirst ? unreadDotHolder : nil
            )
            if let thumbnail { thumbnails.append(thumbnail) }
            squareViews.append([square] + (thumbnail.map { [$0.button] } ?? []))
            stackView.addArrangedSubview(button)
            return button
        }
    }

    /// Lets the headlines go, with the pictures still loading for them
    func prepareForReuse() {
        removeRows()
    }

    /// Wraps the headlines at the width a view `width` wide gives them, known before it is laid out
    func updateTextMaxWidth(_ width: CGFloat) {
        guard width > 0 else { return }
        textMaxWidth = max(0, width - Self.textLeading)
        updateTextMaxWidths()
    }

    /// The first headline gives the unread dot its room while the dot shows
    private func updateTextMaxWidths() {
        let dotRoom = isUnreadDotShown
            ? unreadDot.intrinsicContentSize.width + AgentNewsStreamMetrics.titleDotSpacing
            : 0
        for (index, label) in headlineLabels.enumerated() {
            label.preferredMaxLayoutWidth = max(0, textMaxWidth - (index == 0 ? dotRoom : 0))
        }
    }

    /// Keeps the pictures of the rows shown in memory, so a discussion's post that lists the same news shows them at once,
    /// also in a flight that pictures it before they could load from the disk
    func keepPicturesInMemory() {
        for thumbnail in thumbnails where thumbnail.isShowingPicture {
            thumbnail.imageView.keepImageInMemory()
        }
    }

    /// Opens the digest's pictures shown that haven't failed in the media viewer at `thumbnail`'s, each captioned with
    /// its headline alone and dated with the digest, without the actions and the sources of a news post
    private func openPicture(_ thumbnail: Thumbnail) {
        guard let window else { return }
        let shown = thumbnails.filter { !$0.hasFailed }
        guard let index = shown.firstIndex(where: { $0 === thumbnail }) else { return }
        let (day, time) = AgentModel.formatChatDate(for: date)
        let pictures = shown.map { thumbnail in
            MediaViewer.Picture(
                url: thumbnail.headline.imageURL,
                image: thumbnail.imageView.image,
                title: thumbnail.headline.headline,
                details: MediaViewer.Details(
                    date: "\(day), \(time)",
                    caption: NSAttributedString(string: thumbnail.headline.headline, attributes: [
                        .font: AgentNewsPictureViewer.captionTitleFont,
                        .foregroundColor: UIColor.white,
                    ]),
                    actions: []
                )
            )
        }
        MediaViewer.present(pictures: pictures, index: index, in: window) { [weak self] index in
            let thumbnail = shown[index]
            guard self?.thumbnails.contains(where: { $0 === thumbnail }) == true, thumbnail.isShowingPicture else { return nil }
            return thumbnail.imageView
        }
    }

    /// The action that opens the picture of the headline of `eventId` once it has loaded
    func makePictureAccessibilityAction(eventId: Int) -> UIAccessibilityCustomAction? {
        thumbnails.first { $0.headline.eventId == eventId && $0.isShowingPicture }.map(makePictureAccessibilityAction(for:))
    }

    /// Named after the picture and its headline, as no wording of the app tells opening a picture
    private func makePictureAccessibilityAction(for thumbnail: Thumbnail) -> UIAccessibilityCustomAction {
        UIAccessibilityCustomAction(name: "\(lang("Picture")), \(thumbnail.headline.headline)") { [weak self, weak thumbnail] _ in
            guard let self, let thumbnail else { return false }
            self.openPicture(thumbnail)
            return true
        }
    }

    private func removeRows() {
        for thumbnail in thumbnails { thumbnail.imageView.loadImage(url: nil) }
        stackView.arrangedSubviews.forEach { $0.removeFromSuperview() }
        highlights = []
        headlines = []
        headlineLabels = []
        squareViews = []
        headlineButtons = []
        thumbnails = []
    }

    /// A headline whose lines stand as far apart as a news item's headline's
    private func makeHeadlineLabel(_ headline: String) -> AgentNewsDigestHeadlineLabel {
        let label = AgentNewsDigestHeadlineLabel()
        label.applyTextStyle(.subheadline, scaling: .dynamic)
        label.numberOfLines = 0
        let style = NSMutableParagraphStyle()
        style.lineSpacing = AgentNewsStreamMetrics.headlineLineSpacing
        label.attributedText = NSAttributedString(string: headline, attributes: [
            .font: label.font!,
            .foregroundColor: UIColor.label,
            .paragraphStyle: style,
        ])
        return label
    }

    /// A row of the headline `label` shows, led by the square, with the headline centred on it while shorter and from
    /// its top when taller. The picture, if the headline has one, lies over the square apart from the row, so a tap on
    /// it opens it and not the news item's discussion. `trailingView`, if any, follows the headline as a news item's
    /// unread dot follows its headline.
    private func makeRow(
        for headline: ApiAgentV2DigestHeadline, label: UILabel, trailingView: UIView?
    ) -> (button: AgentNewsDimmingButton, square: UIView, thumbnail: Thumbnail?) {
        let button = AgentNewsDimmingButton()
        button.highlightBackgroundView = makeHighlightBackground(in: button)
        button.highlightBackgroundColor = AgentNewsStreamMetrics.highlightColor
        button.isAccessibilityElement = true
        button.accessibilityTraits = .button
        button.accessibilityLabel = label.text
        button.accessibilityIdentifier = "AgentNewsDigestHeadline-\(headline.eventId)"
        button.addAction(
            UIAction { [weak self] _ in self?.headlineAction?(headline.eventId) }, for: .touchUpInside
        )

        let tile = UIView()
        tile.backgroundColor = .air.secondaryFill
        tile.layer.cornerRadius = Metrics.thumbnailCornerRadius
        tile.layer.cornerCurve = .continuous
        tile.translatesAutoresizingMaskIntoConstraints = false
        let newsMark = AgentNewsIconView(size: Metrics.newsMarkSize)
        tile.addSubview(newsMark)
        let row = UIStackView(arrangedSubviews: [tile, label])
        row.axis = .horizontal
        row.alignment = .top
        row.spacing = Metrics.thumbnailSpacing
        if let trailingView {
            row.addArrangedSubview(trailingView)
            row.setCustomSpacing(AgentNewsStreamMetrics.titleDotSpacing, after: label)
        }
        row.isUserInteractionEnabled = false
        row.translatesAutoresizingMaskIntoConstraints = false
        let content = AgentNewsDigestRowContentView()
        content.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(row)
        button.addSubview(content)
        NSLayoutConstraint.activate([
            tile.widthAnchor.constraint(equalToConstant: Metrics.thumbnailSize),
            tile.heightAnchor.constraint(equalToConstant: Metrics.thumbnailSize),
            // A label draws a line in the middle of its height, which a one-line headline takes on its square
            label.heightAnchor.constraint(greaterThanOrEqualToConstant: Metrics.thumbnailSize),
            newsMark.centerXAnchor.constraint(equalTo: tile.centerXAnchor),
            newsMark.centerYAnchor.constraint(equalTo: tile.centerYAnchor),
            row.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            row.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            row.topAnchor.constraint(equalTo: content.topAnchor),
            row.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            content.leadingAnchor.constraint(equalTo: button.leadingAnchor),
            content.trailingAnchor.constraint(equalTo: button.trailingAnchor),
            content.topAnchor.constraint(equalTo: button.topAnchor, constant: Metrics.rowVerticalInset),
            content.bottomAnchor.constraint(equalTo: button.bottomAnchor, constant: -Metrics.rowVerticalInset),
        ])
        guard let url = headline.imageURL else { return (button, tile, nil) }

        newsMark.isHidden = true
        let thumbnail = Thumbnail(headline: headline)
        thumbnail.setOnScreen(isOnScreen)
        let thumbnailButton = thumbnail.button
        // A press on the picture lights its row up, as one on the headline does
        thumbnailButton.highlightBackgroundView = button.highlightBackgroundView
        thumbnailButton.highlightBackgroundColor = AgentNewsStreamMetrics.highlightColor
        thumbnailButton.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(thumbnailButton)
        NSLayoutConstraint.activate([
            thumbnailButton.leadingAnchor.constraint(equalTo: tile.leadingAnchor),
            thumbnailButton.trailingAnchor.constraint(equalTo: tile.trailingAnchor),
            thumbnailButton.topAnchor.constraint(equalTo: tile.topAnchor),
            thumbnailButton.bottomAnchor.constraint(equalTo: tile.bottomAnchor),
        ])
        thumbnailButton.addAction(UIAction { [weak self, weak thumbnail] _ in
            guard let self, let thumbnail else { return }
            self.openPicture(thumbnail)
        }, for: .touchUpInside)
        thumbnail.imageView.loadImage(url: url, fadesIn: true) {
            [weak self, weak thumbnail, weak newsMark, weak button] didLoad in
            guard let self, let thumbnail else { return }
            thumbnail.setLoaded(didLoad)
            newsMark?.isHidden = didLoad
            button?.accessibilityCustomActions = didLoad ? [self.makePictureAccessibilityAction(for: thumbnail)] : nil
            self.onPicturesChanged?()
        }
        return (button, tile, thumbnail)
    }

    /// The row's background, which lights up under the finger as a post does, as far past the view's sides as
    /// `rowHighlightReach` says
    private func makeHighlightBackground(in button: UIButton) -> UIView {
        let background = UIView()
        background.isUserInteractionEnabled = false
        background.layer.cornerCurve = .continuous
        background.translatesAutoresizingMaskIntoConstraints = false
        button.insertSubview(background, at: 0)
        let leading = background.leadingAnchor.constraint(equalTo: button.leadingAnchor)
        let trailing = background.trailingAnchor.constraint(equalTo: button.trailingAnchor)
        NSLayoutConstraint.activate([
            leading,
            trailing,
            background.topAnchor.constraint(equalTo: button.topAnchor),
            background.bottomAnchor.constraint(equalTo: button.bottomAnchor),
        ])
        let highlight: RowHighlight = (view: background, leading: leading, trailing: trailing)
        applyRowHighlightReach(highlight)
        highlights.append(highlight)
        return background
    }

    private func applyRowHighlightReach(_ highlight: RowHighlight) {
        highlight.leading.constant = -rowHighlightReach.leading
        highlight.trailing.constant = rowHighlightReach.trailing
        highlight.view.layer.cornerRadius = rowHighlightReach.cornerRadius
    }

    private func configureViews() {
        stackView.axis = .vertical
        stackView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stackView)
        NSLayoutConstraint.activate([
            stackView.topAnchor.constraint(equalTo: topAnchor),
            stackView.leadingAnchor.constraint(equalTo: leadingAnchor),
            stackView.trailingAnchor.constraint(equalTo: trailingAnchor),
            stackView.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])

        unreadDot.translatesAutoresizingMaskIntoConstraints = false
        // The dot keeps its own size, and its holder, as wide as the dot, can't take the headline's width either
        unreadDot.setContentHuggingPriority(.required, for: .horizontal)
        unreadDot.setContentCompressionResistancePriority(.required, for: .horizontal)
        unreadDotHolder.isHidden = true
        unreadDotHolder.addSubview(unreadDot)
        NSLayoutConstraint.activate([
            unreadDotHolder.widthAnchor.constraint(equalTo: unreadDot.widthAnchor),
            unreadDotHolder.heightAnchor.constraint(equalToConstant: 0),
            unreadDot.centerXAnchor.constraint(equalTo: unreadDotHolder.centerXAnchor),
            unreadDotCenterYConstraint,
        ])
    }
}

extension AgentNewsDigestHeadlinesView {
    /// A headline's picture over its square, which takes taps once it shows the picture and lights its row up under the
    /// finger as the headline does. Until the picture comes, the square is a skeleton, which shimmers while its row is
    /// on screen and which the picture fades in over. A picture that fails leaves the square to the News mark, and the
    /// viewer leaves it out.
    @MainActor
    final class Thumbnail {
        let headline: ApiAgentV2DigestHeadline
        let button = AgentNewsDimmingButton()
        let imageView = WImageView()
        private(set) var hasFailed = false
        private var skeleton: AgentMessagesSkeletonView?

        init(headline: ApiAgentV2DigestHeadline) {
            self.headline = headline
            let skeleton = AgentMessagesSkeletonView(style: .picture(cornerRadius: Metrics.thumbnailCornerRadius))
            skeleton.isShimmerPaused = true
            // Between its sweeps the highlight rests outside the square, which keeps it out of a picture of the row, as
            // a flight takes one
            skeleton.clipsToBounds = true
            skeleton.translatesAutoresizingMaskIntoConstraints = false
            button.addSubview(skeleton)
            self.skeleton = skeleton
            imageView.contentMode = .scaleAspectFill
            imageView.clipsToBounds = true
            imageView.layer.cornerRadius = Metrics.thumbnailCornerRadius
            imageView.layer.cornerCurve = .continuous
            imageView.isUserInteractionEnabled = false
            imageView.translatesAutoresizingMaskIntoConstraints = false
            button.addSubview(imageView)
            // Without wording of its own, the picture leaves VoiceOver to its row
            button.isAccessibilityElement = false
            button.accessibilityElementsHidden = true
            // Until the picture shows, a tap on its square opens the row
            button.isUserInteractionEnabled = false
            NSLayoutConstraint.activate([
                skeleton.leadingAnchor.constraint(equalTo: button.leadingAnchor),
                skeleton.trailingAnchor.constraint(equalTo: button.trailingAnchor),
                skeleton.topAnchor.constraint(equalTo: button.topAnchor),
                skeleton.bottomAnchor.constraint(equalTo: button.bottomAnchor),
                imageView.leadingAnchor.constraint(equalTo: button.leadingAnchor),
                imageView.trailingAnchor.constraint(equalTo: button.trailingAnchor),
                imageView.topAnchor.constraint(equalTo: button.topAnchor),
                imageView.bottomAnchor.constraint(equalTo: button.bottomAnchor),
            ])
        }

        var isShowingPicture: Bool { !button.isHidden && imageView.image != nil }

        /// The skeleton shimmers while the row is on screen
        func setOnScreen(_ isOnScreen: Bool) {
            skeleton?.isShimmerPaused = !isOnScreen
        }

        /// The picture has faded in over the skeleton, or failed and left the square to the News mark
        func setLoaded(_ didLoad: Bool) {
            hasFailed = !didLoad
            button.isHidden = !didLoad
            button.isUserInteractionEnabled = didLoad
            skeleton?.removeFromSuperview()
            skeleton = nil
        }
    }
}

/// A digest's headline beside its square: one line in the middle of the square, and longer ones from the square's top,
/// their first line's capitals as far under it as a news item's headline's under its avatar
private final class AgentNewsDigestHeadlineLabel: UILabel {
    /// Keeps a view, by its offset from the label's top, in the middle of the capitals of the first line as the label
    /// draws it, as a news item's unread dot stands on its headline
    var firstLineCapitalsConstraint: NSLayoutConstraint? {
        didSet { setNeedsLayout() }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let firstLineCapitalsConstraint else { return }
        let textTop = getLinesFrame(in: bounds)?.minY
            ?? bounds.midY - textRect(forBounds: bounds, limitedToNumberOfLines: numberOfLines).height / 2
        let capitalsMiddle = textTop + font.ascender - font.capHeight / 2
        if firstLineCapitalsConstraint.constant != capitalsMiddle {
            firstLineCapitalsConstraint.constant = capitalsMiddle
        }
    }

    override func drawText(in rect: CGRect) {
        guard let linesFrame = getLinesFrame(in: rect) else {
            super.drawText(in: rect)
            return
        }
        super.drawText(in: linesFrame)
    }

    /// Where text of more than one line stands in `rect`: drawn in a rect as tall as the text, which is where the label
    /// starts it. `nil` for a lone line, which the label centres in `rect`.
    private func getLinesFrame(in rect: CGRect) -> CGRect? {
        let lineHeight = textRect(forBounds: rect, limitedToNumberOfLines: 1).height
        let textHeight = textRect(forBounds: rect, limitedToNumberOfLines: numberOfLines).height
        // A line's spacing under a lone line, which some scripts get, doesn't make it a second line
        guard textHeight >= 2 * lineHeight else { return nil }
        // A news item's headline starts at its label's top, beside the avatar's
        let newsFont = WTypography.uiFont(
            AgentNewsStreamMetrics.headlineTextStyle, scaling: .dynamic, compatibleWith: traitCollection
        )
        let capitalsOffset = (newsFont.ascender - newsFont.capHeight) - (font.ascender - font.capHeight)
        return CGRect(x: rect.minX, y: rect.minY + capitalsOffset, width: rect.width, height: textHeight)
    }
}

/// A row that leads with a picture: only the picture takes a touch, and the rest goes to the row's button
private final class AgentNewsDigestRowContentView: UIView {
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let view = super.hitTest(point, with: event)
        return view === self ? nil : view
    }
}

private extension ApiAgentV2DigestHeadline {
    var imageURL: URL? {
        imageUrl?.nilIfEmpty.flatMap(URL.init(string:))
    }
}
