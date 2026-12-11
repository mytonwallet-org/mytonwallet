import UIKit
import UIComponents

/// Telegram's chat loading placeholder: a column of bubbles from the bottom, the Agent's and the user's in turn, each
/// with its tail, swept by a soft highlight with a brighter glint along their outlines. The news feed shows its posts
/// as their avatars and lines from the top, as Threads shows its loading posts, and a picture loading in a post as its
/// shape.
final class AgentMessagesSkeletonView: AgentSkeletonView {
    struct Placeholder {
        let frame: CGRect
        let isOutgoing: Bool
    }
    private var placeholders: [Placeholder] = []

    func placeholdersInWindow() -> [Placeholder] {
        layoutIfNeeded()
        return placeholders.map { Placeholder(frame: convert($0.frame, to: nil), isOutgoing: $0.isOutgoing) }
    }
    enum Style: Equatable {
        case messages
        /// The feed's posts: an avatar, the headline's and the body's lines, and a picture in every other post
        case newsPosts
        /// The passing light alone, inside a suggestion's pill that stands in for the suggestion
        case suggestion
        /// A picture while it loads, as large as the view, with its corners
        case picture(cornerRadius: CGFloat)
    }

    private struct Bubble {
        let widthFraction: CGFloat
        let height: CGFloat
    }

    /// The lowest bubble is the Agent's last answer; above it the user's question, and so on
    private static func isOutgoing(at index: Int) -> Bool {
        !index.isMultiple(of: 2)
    }

    /// Telegram's sequence from the bottom, with widths as fractions of the screen width. The Agent's answers run
    /// several paragraphs and the user's questions a line or two, so the Agent's placeholders are tall and the user's
    /// bubbles short and narrow. An answer stands without a bubble, so its placeholder is its text's lines between the
    /// sides' margins, as tall as its entry here; only the user's questions keep their bubbles.
    private static let bubbles: [Bubble] = [
        Bubble(widthFraction: 0.86, height: 248),
        Bubble(widthFraction: 0.56, height: 56),
        Bubble(widthFraction: 0.92, height: 216),
        Bubble(widthFraction: 0.44, height: 40),
        Bubble(widthFraction: 0.80, height: 264),
        Bubble(widthFraction: 0.60, height: 56),
        Bubble(widthFraction: 0.86, height: 232),
        Bubble(widthFraction: 0.48, height: 40),
    ]
    /// The chat's spacing between messages, so a tail never reaches the bubble below it
    private static let bubbleSpacing = AgentVCLayout.rowSpacing
    /// The chat's insets of a bubble: at its own side, and the most it leaves at the other
    private static let bubbleSideInset = AgentMessageCellMetrics.horizontalInset
    private static let outgoingOppositeInset = AgentMessageCellMetrics.outgoingOppositeInset
    private static let minimumBubbleWidth: CGFloat = 44

    /// An answer's lines, as tall as a line's capitals and as far apart as its text's lines, in paragraphs whose last
    /// line is shorter
    private static let answerLineHeight: CGFloat = 12
    private static let answerLinePitch: CGFloat = 22
    private static let answerLineWidths: [CGFloat] = [1, 0.94, 0.98, 0.66]
    private static let answerParagraphSpacing: CGFloat = 10

    /// The posts' lines, as tall as a line's capitals and as far apart as the text's lines
    private static let postLineHeight: CGFloat = 12
    private static let postLinePitch: CGFloat = 20
    private static let postHeadlineWidths: [CGFloat] = [0.92, 0.56]
    private static let postBodyWidths: [CGFloat] = [1, 0.96, 0.64]
    private static let postPillSize = CGSize(width: 96, height: 32)

    private static let shimmerDuration: CFTimeInterval = 1.6
    private static let fillBandWidth: CGFloat = 280
    private static let outlineBandWidth: CGFloat = 320

    /// Keeps the highlight from sweeping, as over a placeholder whose row is off screen
    var isShimmerPaused = false {
        didSet {
            guard isShimmerPaused != oldValue else { return }
            if isShimmerPaused { stopShimmer() } else { startShimmer() }
        }
    }
    /// Space kept free below the lowest placeholder
    var bottomInset: CGFloat = 0 {
        didSet { setNeedsLayout() }
    }
    /// Space kept free above the first post, under the header
    var topInset: CGFloat = 0 {
        didSet {
            guard topInset != oldValue else { return }
            setNeedsLayout()
        }
    }

    private let style: Style
    private var bubbleViews: [AgentBubbleBackgroundView] = []
    /// What the placeholders' layer fills itself: everything but the user's bubbles, which draw their own fill
    private var drawnPath = UIBezierPath()
    private let cardsLayer = CAShapeLayer()
    private let fillShimmerLayer = CALayer()
    private let fillBandLayer = CAGradientLayer()
    private let fillMask = CAShapeLayer()
    private let outlineShimmerLayer = CALayer()
    private let outlineBandLayer = CAGradientLayer()
    private let outlineMask = CAShapeLayer()

    init(style: Style = .messages) {
        self.style = style
        // Telegram's loading placeholder fades out over 0.15 s as the messages fade in
        super.init(fadeDuration: 0.15)
        switch style {
        case .messages:
            for index in Self.bubbles.indices {
                let view = AgentBubbleBackgroundView()
                // Placed by frame: without constraints of its own, Auto Layout would collapse the body to the tail
                view.translatesAutoresizingMaskIntoConstraints = true
                // Telegram's placeholders share one colour on both sides
                view.configure(
                    direction: Self.isOutgoing(at: index) ? .outgoing : .incoming,
                    fillColor: .air.agentBubbleFill,
                    showsTail: true
                )
                addSubview(view)
                bubbleViews.append(view)
            }
            // Over the bubbles' views, it draws the answers' lines
            layer.addSublayer(cardsLayer)
        case .newsPosts, .suggestion, .picture:
            layer.addSublayer(cardsLayer)
        }
        for (container, band, mask) in [
            (fillShimmerLayer, fillBandLayer, fillMask),
            (outlineShimmerLayer, outlineBandLayer, outlineMask),
        ] {
            band.startPoint = CGPoint(x: 0, y: 0.5)
            band.endPoint = CGPoint(x: 1, y: 0.5)
            band.locations = [0, 0.25, 0.5, 0.75, 1]
            band.actions = Self.noImplicitGeometry
            mask.actions = Self.noImplicitGeometry
            container.actions = Self.noImplicitGeometry
            container.mask = mask
            container.addSublayer(band)
            layer.addSublayer(container)
        }
        cardsLayer.actions = Self.noImplicitGeometry
        outlineMask.fillColor = nil
        outlineMask.strokeColor = UIColor.black.cgColor
        outlineMask.lineWidth = 1
        // The pill under the light draws its own fill and border
        outlineShimmerLayer.isHidden = style == .suggestion
        updateColors()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        placeholders.removeAll()
        let path = UIBezierPath()
        drawnPath = UIBezierPath()
        switch style {
        case .messages:
            layoutBubbles(into: path)
        case .newsPosts:
            layoutPosts(into: path)
            drawnPath = path
        case .suggestion:
            path.append(UIBezierPath(roundedRect: bounds, cornerRadius: AgentSuggestionButton.height / 2))
            drawnPath = path
        case .picture(let cornerRadius):
            path.append(UIBezierPath(roundedRect: bounds, cornerRadius: cornerRadius))
            drawnPath = path
        }
        // One contour without the edges where a tail overlaps its bubble, so the glint follows only the outline
        let shape = path.cgPath.normalized()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        cardsLayer.frame = bounds
        cardsLayer.path = drawnPath === path ? shape : drawnPath.cgPath
        for (container, band, mask, bandWidth) in [
            (fillShimmerLayer, fillBandLayer, fillMask, Self.fillBandWidth),
            (outlineShimmerLayer, outlineBandLayer, outlineMask, Self.outlineBandWidth),
        ] {
            container.frame = bounds
            mask.frame = bounds
            mask.path = shape
            band.frame = CGRect(x: -bandWidth, y: 0, width: bandWidth, height: bounds.height)
        }
        CATransaction.commit()
        startShimmer(isRestarting: true)
    }

    private func layoutBubbles(into path: UIBezierPath) {
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        var maxY = bounds.maxY - bottomInset
        for (index, (view, bubble)) in zip(bubbleViews, Self.bubbles).enumerated() {
            let isOutgoing = Self.isOutgoing(at: index)
            guard isOutgoing else {
                // The answer's text runs between the sides' margins
                view.isHidden = true
                let frame = CGRect(
                    x: bounds.minX + Self.bubbleSideInset,
                    y: maxY - bubble.height,
                    width: bounds.width - 2 * Self.bubbleSideInset,
                    height: bubble.height
                )
                maxY = frame.minY - Self.bubbleSpacing
                guard frame.maxY >= bounds.minY, frame.width > 0 else { continue }
                placeholders.append(Placeholder(frame: frame, isOutgoing: false))
                addAnswerLines(in: frame, isRightToLeft: isRightToLeft, into: path)
                continue
            }
            let oppositeInset = Self.outgoingOppositeInset
            let maximumWidth = bounds.width - Self.bubbleSideInset - oppositeInset
            let width = min(maximumWidth, max(Self.minimumBubbleWidth, (bounds.width * bubble.widthFraction).rounded()))
            let height = bubble.height + AgentBubbleBackgroundView.tailBottomOverflow
            let isAtTrailingEdge = isOutgoing != isRightToLeft
            let frame = CGRect(
                x: isAtTrailingEdge ? bounds.maxX - Self.bubbleSideInset - width : bounds.minX + Self.bubbleSideInset,
                y: maxY - height,
                width: width,
                height: height
            )
            maxY = frame.minY - Self.bubbleSpacing
            view.isHidden = frame.maxY < bounds.minY || width <= 0
            guard !view.isHidden else { continue }
            placeholders.append(Placeholder(frame: frame, isOutgoing: isOutgoing))
            view.frame = frame
            view.layoutIfNeeded()
            let bubblePath = view.previewPath()
            bubblePath.apply(CGAffineTransform(translationX: frame.minX, y: frame.minY))
            path.append(bubblePath)
        }
    }

    /// An answer's lines from the top of `frame`, at its leading side, in paragraphs
    private func addAnswerLines(in frame: CGRect, isRightToLeft: Bool, into path: UIBezierPath) {
        let lineOffset = (Self.answerLinePitch - Self.answerLineHeight) / 2
        var y = frame.minY
        var lineIndex = 0
        while y + lineOffset + Self.answerLineHeight <= frame.maxY {
            let fraction = Self.answerLineWidths[lineIndex % Self.answerLineWidths.count]
            let width = (frame.width * fraction).rounded()
            let rect = CGRect(
                x: isRightToLeft ? frame.maxX - width : frame.minX,
                y: y + lineOffset,
                width: width,
                height: Self.answerLineHeight
            )
            let line = UIBezierPath(roundedRect: rect, cornerRadius: Self.answerLineHeight / 2)
            path.append(line)
            drawnPath.append(line)
            lineIndex += 1
            y += Self.answerLinePitch
            if lineIndex.isMultiple(of: Self.answerLineWidths.count) { y += Self.answerParagraphSpacing }
        }
    }

    /// The posts from the top with the feed's insets: the avatar at the leading side, the lines beside it, a picture in
    /// every other post, and Discuss under them
    private func layoutPosts(into path: UIBezierPath) {
        typealias Metrics = AgentNewsStreamMetrics
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        let textWidth = bounds.width - Metrics.textLeading - Metrics.trailingInset
        guard textWidth > 0 else { return }
        func place(_ rect: CGRect) -> CGRect {
            guard isRightToLeft else { return rect }
            return CGRect(x: bounds.maxX - rect.maxX, y: rect.minY, width: rect.width, height: rect.height)
        }
        func addLine(y: CGFloat, widthFraction: CGFloat) {
            let rect = CGRect(x: Metrics.textLeading, y: y, width: (textWidth * widthFraction).rounded(),
                              height: Self.postLineHeight)
            path.append(UIBezierPath(roundedRect: place(rect), cornerRadius: Self.postLineHeight / 2))
        }
        let lineOffset = (Self.postLinePitch - Self.postLineHeight) / 2
        var y = bounds.minY + topInset
        var index = 0
        while y < bounds.maxY - bottomInset {
            let top = y + Metrics.topInset
            let avatar = CGRect(x: Metrics.leadingInset, y: top, width: Metrics.avatarSize, height: Metrics.avatarSize)
            path.append(UIBezierPath(ovalIn: place(avatar)))
            var lineY = top
            for width in Self.postHeadlineWidths {
                addLine(y: lineY + lineOffset, widthFraction: width)
                lineY += Self.postLinePitch
            }
            lineY += Metrics.headlineBodySpacing
            for width in Self.postBodyWidths {
                addLine(y: lineY + lineOffset, widthFraction: width)
                lineY += Self.postLinePitch
            }
            if index.isMultiple(of: 2) {
                let picture = CGRect(x: Metrics.textLeading, y: lineY + Metrics.pictureSpacing, width: textWidth,
                                     height: (textWidth * Metrics.pictureAspectRatio).rounded())
                path.append(UIBezierPath(roundedRect: place(picture), cornerRadius: Metrics.pictureCornerRadius))
                lineY = picture.maxY
            }
            let pill = CGRect(origin: CGPoint(x: Metrics.textLeading, y: lineY + Metrics.pictureSpacing),
                              size: Self.postPillSize)
            path.append(UIBezierPath(roundedRect: place(pill), cornerRadius: Self.postPillSize.height / 2))
            let postFrame = CGRect(x: bounds.minX, y: y, width: bounds.width, height: pill.maxY + Metrics.topInset - y)
            placeholders.append(Placeholder(frame: postFrame, isOutgoing: false))
            y = postFrame.maxY
            index += 1
        }
    }

    /// Telegram's highlight: a white band over the bubbles and a brighter one along their outlines. Light bubbles sit on a
    /// white background, so the band is stronger there to stay visible.
    override func updateColors() {
        let isDark = traitCollection.userInterfaceStyle == .dark
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        cardsLayer.fillColor = style == .suggestion
            ? nil
            : UIColor.air.agentBubbleFill.resolvedColor(with: traitCollection).cgColor
        fillBandLayer.colors = Self.makeBandColors(peakAlpha: isDark ? 0.14 : 0.7)
        outlineBandLayer.colors = Self.makeBandColors(peakAlpha: isDark ? 0.35 : 0.6)
        CATransaction.commit()
    }

    private static func makeBandColors(peakAlpha: CGFloat) -> [CGColor] {
        [0, 0.35, 1, 0.35, 0].map { UIColor.white.withAlphaComponent(peakAlpha * $0).cgColor }
    }

    override func startShimmer(isRestarting: Bool = false) {
        guard window != nil, !isShimmerPaused, !UIAccessibility.isReduceMotionEnabled, bounds.width > 0 else { return }
        for (band, bandWidth) in [(fillBandLayer, Self.fillBandWidth), (outlineBandLayer, Self.outlineBandWidth)] {
            // The band enters past the leading edge and leaves past the trailing one
            startSweep(
                of: band,
                along: "position.x",
                travel: bounds.width + bandWidth,
                duration: Self.shimmerDuration,
                isRestarting: isRestarting
            )
        }
    }

    override func stopShimmer() {
        fillBandLayer.removeAnimation(forKey: Self.shimmerKey)
        outlineBandLayer.removeAnimation(forKey: Self.shimmerKey)
    }
}
