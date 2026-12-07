import CoreText
import UIKit
import UIComponents
import WalletContext

/// A thread avatar: the wallet avatar gradient with the thread emoji in the middle, or the Agent's mark until the
/// thread has an emoji. A chat with support has the headset, and Telegram's online marker while an operator is in it.
final class AgentThreadAvatarView: UIView {
    /// Emoji font size relative to the avatar diameter, shared by every thread avatar: Telegram draws an emoji avatar's
    /// emoji at 26 pt in its 60 pt chat list circle
    static let emojiScale: CGFloat = 26 / 60
    /// The Agent mark's design box relative to the avatar diameter: its silhouette comes out about as large as an
    /// emoji's glyph
    static let agentMarkScale: CGFloat = 0.6
    /// The silhouette within the mark's design box, which it doesn't fill evenly
    private static let agentMarkBounds = AgentSpinningTopIcon.makeSilhouette().cgPath.boundingBoxOfPath

    /// The avatar's picture, which the online marker's ring cuts
    private let contentView = UIView()
    private let gradientLayer = CAGradientLayer()
    private let emojiLabel = AgentAvatarEmojiLabel()
    private let symbolView = UIImageView()
    private var resolveColors: (() -> [CGColor])?
    private var isShowingAgentMark = false
    private var isShowingDigestMark = false
    private var isNews = false
    private var agentMarkSize: CGFloat = 0
    private var digestMarkSize: CGFloat = 0
    private let onlineCutoutLayer = CAShapeLayer()
    let onlineDotView = UIView()
    private(set) var isOnline = false

    init() {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        contentView.isUserInteractionEnabled = false
        addSubview(contentView)
        gradientLayer.startPoint = CGPoint(x: 0.5, y: 0)
        gradientLayer.endPoint = CGPoint(x: 0.5, y: 1)
        gradientLayer.actions = ["bounds": NSNull(), "position": NSNull(), "colors": NSNull(), "cornerRadius": NSNull()]
        contentView.layer.addSublayer(gradientLayer)
        emojiLabel.textAlignment = .center
        emojiLabel.adjustsFontSizeToFitWidth = true
        emojiLabel.minimumScaleFactor = 0.5
        contentView.addSubview(emojiLabel)
        symbolView.contentMode = .center
        symbolView.tintColor = .white
        contentView.addSubview(symbolView)
        onlineCutoutLayer.fillRule = .evenOdd
        onlineCutoutLayer.actions = ["path": NSNull(), "bounds": NSNull(), "position": NSNull()]
        onlineDotView.backgroundColor = OnlineMarker.color
        onlineDotView.layer.cornerRadius = OnlineMarker.dotSize / 2
        onlineDotView.isHidden = true
        addSubview(onlineDotView)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func configure(seed: String, emoji: String?) {
        isNews = false
        setLinearGradient()
        resolveColors = { seed.gradientColors }
        gradientLayer.colors = resolveColors?()
        configureContent(emoji: emoji)
    }

    /// The Agent's own gradient, as its unread mark has it, behind `image`
    func configureAgentMark(image: UIImage?) {
        isNews = false
        resolveColors = nil
        AgentMarkGradient.apply(to: gradientLayer)
        configureImage(image)
    }

    /// A chat with support: the system's headphones, as Contact Support has them, on the chat's own gradient
    func configureSupport(seed: String) {
        isNews = false
        setLinearGradient()
        resolveColors = { seed.gradientColors }
        gradientLayer.colors = resolveColors?()
        configureImage(UIImage(systemName: "headphones"))
        setNeedsLayout()
    }

    /// Shows or hides Telegram's online marker: it grows in and out on 0.2 s, its ring cut out of the avatar with it
    func setOnline(_ isOnline: Bool, animated: Bool) {
        guard isOnline != self.isOnline else { return }
        self.isOnline = isOnline
        let isAnimated = animated && window != nil && UIView.areAnimationsEnabled && !UIAccessibility.isReduceMotionEnabled
        let startPath = onlineCutoutLayer.presentation()?.path
            ?? makeOnlineCutoutPath(radius: isOnline ? OnlineMarker.hiddenRadius : OnlineMarker.size / 2)
        contentView.layer.mask = onlineCutoutLayer
        onlineDotView.isHidden = false
        let endRadius = isOnline ? OnlineMarker.size / 2 : OnlineMarker.hiddenRadius
        let endPath = makeOnlineCutoutPath(radius: endRadius)
        guard isAnimated else {
            onlineCutoutLayer.removeAllAnimations()
            onlineDotView.layer.removeAllAnimations()
            onlineCutoutLayer.path = endPath
            onlineDotView.transform = .identity
            finishOnlineChange()
            return
        }
        let animation = CABasicAnimation(keyPath: "path")
        animation.fromValue = startPath
        animation.toValue = endPath
        animation.duration = OnlineMarker.duration
        animation.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        onlineCutoutLayer.path = endPath
        onlineCutoutLayer.add(animation, forKey: "path")
        if isOnline, onlineDotView.layer.animationKeys() == nil {
            onlineDotView.transform = OnlineMarker.hiddenTransform
        }
        UIView.animate(
            withDuration: OnlineMarker.duration,
            delay: 0,
            options: [.beginFromCurrentState, .curveEaseInOut]
        ) {
            self.onlineDotView.transform = isOnline ? .identity : OnlineMarker.hiddenTransform
        } completion: { [weak self] _ in
            self?.finishOnlineChange()
        }
    }

    /// Without the marker, the avatar goes uncut
    private func finishOnlineChange() {
        guard !isOnline else { return }
        contentView.layer.mask = nil
        onlineDotView.isHidden = true
        onlineDotView.transform = .identity
    }

    /// The marker's center: on the avatar's edge at its bottom trailing corner, as Telegram's sits on its 60 pt avatar
    private var onlineMarkerCenter: CGPoint {
        let radius = min(bounds.width, bounds.height) / 2
        let offset = radius * (1 + 1 / sqrt(2))
        let x = effectiveUserInterfaceLayoutDirection == .rightToLeft ? bounds.width - offset : offset
        return CGPoint(x: x, y: offset)
    }

    private func makeOnlineCutoutPath(radius: CGFloat) -> CGPath {
        let path = UIBezierPath(rect: bounds.insetBy(dx: -OnlineMarker.size, dy: -OnlineMarker.size))
        path.append(UIBezierPath(arcCenter: onlineMarkerCenter, radius: radius, startAngle: 0, endAngle: .pi * 2, clockwise: true))
        return path.cgPath
    }

    /// News's mark on the Agent's gradient: the pulse line, or a digest's target
    func configureNews(isDigest: Bool = false) {
        configureAgentMark(image: isDigest ? nil : AgentNewsAppearance.pulseImage)
        if isDigest {
            // Drawn to the avatar's size as it lays out
            isShowingDigestMark = true
            digestMarkSize = 0
            symbolView.isHidden = false
        }
        isNews = true
        // Figma's 40 pt avatar: radial origin (1.8182, 30.497), radius 41.99.
        gradientLayer.startPoint = CGPoint(x: 0.045455, y: 0.762425)
        gradientLayer.endPoint = CGPoint(x: 1.095205, y: 1.812175)
        gradientLayer.cornerCurve = .continuous
        setNeedsLayout()
    }

    private func setLinearGradient() {
        gradientLayer.type = .axial
        gradientLayer.startPoint = CGPoint(x: 0.5, y: 0)
        gradientLayer.endPoint = CGPoint(x: 0.5, y: 1)
    }

    private func configureImage(_ image: UIImage?) {
        isShowingAgentMark = false
        isShowingDigestMark = false
        emojiLabel.text = nil
        emojiLabel.isHidden = true
        symbolView.image = image
        symbolView.isHidden = image == nil
    }

    /// The Agent's mark stands in for a missing emoji
    private func configureContent(emoji: String?) {
        isShowingAgentMark = false
        isShowingDigestMark = false
        if let emoji = emoji?.nilIfEmpty {
            emojiLabel.text = emoji
            emojiLabel.isHidden = false
            symbolView.isHidden = true
        } else {
            emojiLabel.text = nil
            emojiLabel.isHidden = true
            isShowingAgentMark = true
            agentMarkSize = 0
            symbolView.isHidden = false
        }
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let side = min(bounds.width, bounds.height)
        contentView.frame = bounds
        onlineCutoutLayer.frame = bounds
        if onlineCutoutLayer.animation(forKey: "path") == nil {
            onlineCutoutLayer.path = makeOnlineCutoutPath(radius: isOnline ? OnlineMarker.size / 2 : OnlineMarker.hiddenRadius)
        }
        onlineDotView.bounds = CGRect(x: 0, y: 0, width: OnlineMarker.dotSize, height: OnlineMarker.dotSize)
        onlineDotView.center = onlineMarkerCenter
        gradientLayer.frame = bounds
        gradientLayer.cornerRadius = side * (isNews ? stockTokenCornerRadiusRatio : 0.5)
        emojiLabel.font = .systemFont(ofSize: max(1, side * Self.emojiScale))
        emojiLabel.frame = bounds
        symbolView.preferredSymbolConfiguration = UIImage.SymbolConfiguration(
            pointSize: side * (isNews ? 21 / 40 : 0.45),
            weight: isNews ? .bold : .semibold
        )
        if isShowingDigestMark {
            let markSize = (side * AgentNewsAppearance.digestMarkShare).rounded()
            if markSize != digestMarkSize, markSize > 0 {
                digestMarkSize = markSize
                symbolView.image = AgentNewsAppearance.makeDigestImage(size: markSize)
            }
        }
        guard isShowingAgentMark else {
            symbolView.frame = bounds
            return
        }
        let markSize = (side * Self.agentMarkScale).rounded()
        if markSize != agentMarkSize, markSize > 0 {
            agentMarkSize = markSize
            symbolView.image = AgentSpinningTopIcon.makeTemplateImage(size: markSize)
        }
        // The silhouette, rather than its design box, sits in the middle
        let scale = markSize / AgentSpinningTopIcon.designSize
        let center = AgentSpinningTopIcon.designSize / 2
        symbolView.frame = bounds.offsetBy(
            dx: (center - Self.agentMarkBounds.midX) * scale,
            dy: (center - Self.agentMarkBounds.midY) * scale
        )
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if let resolveColors {
            gradientLayer.colors = resolveColors()
        }
    }
}

/// The avatar's emoji, centered by its glyph's drawn bounds as Telegram centers avatar letters, rather than by the
/// font's line box
final class AgentAvatarEmojiLabel: UILabel {
    override func drawText(in rect: CGRect) {
        guard let text = text?.nilIfEmpty, let font, let context = UIGraphicsGetCurrentContext() else {
            super.drawText(in: rect)
            return
        }
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [
            .font: font,
            .foregroundColor: textColor ?? UIColor.label,
        ]))
        let glyphBounds = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
        // Glyphs that cannot be measured, or that overflow and need the label's shrinking, are drawn as usual
        guard !glyphBounds.isEmpty, glyphBounds.width <= bounds.width, glyphBounds.height <= bounds.height else {
            super.drawText(in: rect)
            return
        }
        let scale = max(1, traitCollection.displayScale)
        let origin = CGPoint(
            x: floor((-glyphBounds.minX + (bounds.width - glyphBounds.width) / 2) * scale) / scale,
            y: floor((-glyphBounds.minY + (bounds.height - glyphBounds.height) / 2) * scale) / scale
        )
        context.saveGState()
        context.textMatrix = .identity
        context.translateBy(x: 0, y: bounds.height)
        context.scaleBy(x: 1, y: -1)
        context.textPosition = origin
        CTLineDraw(line, context)
        context.restoreGState()
    }
}

enum AgentNewsAppearance {
    static var pulseImage: UIImage? {
        UIImage(systemName: "waveform.path.ecg")
    }

    /// A digest's mark takes half its avatar, as on Android and the web
    static let digestMarkShare: CGFloat = 0.5

    /// A digest's mark, which the digests' switch has too: a ring with a short tick out of each side, the same as on
    /// Android and the web, `size` points across, its lines `lineWidth` of the 24 pt box it is drawn in, and tinted as a
    /// template. The avatar's white mark takes bolder lines than the switch's.
    static func makeDigestImage(size: CGFloat, lineWidth: CGFloat = 2.4) -> UIImage {
        // Drawn in a 24 pt box
        let scale = size / 24
        let point = { (x: CGFloat, y: CGFloat) in CGPoint(x: x * scale, y: y * scale) }
        let path = UIBezierPath(
            arcCenter: point(12, 12), radius: 7.125 * scale, startAngle: 0, endAngle: 2 * .pi, clockwise: true
        )
        for (start, end) in [
            (point(12, 2), point(12, 4.5)), (point(12, 19.5), point(12, 22)),
            (point(2, 12), point(4.5, 12)), (point(19.5, 12), point(22, 12)),
        ] {
            path.move(to: start)
            path.addLine(to: end)
        }
        path.lineWidth = lineWidth * scale
        path.lineCapStyle = .round
        return UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { _ in
            UIColor.black.setStroke()
            path.stroke()
        }.withRenderingMode(.alwaysTemplate)
    }

    /// A news item the backend names no emoji for shows this one on its colors, as the other news show theirs
    static let defaultNewsEmoji = "📰"
}

/// Telegram's online marker: a 10 pt dot in its online green, in a 2 pt ring cut out of the avatar
private enum OnlineMarker {
    static let size: CGFloat = 14
    static let dotSize: CGFloat = 10
    static let duration: TimeInterval = 0.2
    static let color = UIColor(red: 0x4C / 255, green: 0xC9 / 255, blue: 0x1F / 255, alpha: 1)
    static let hiddenRadius: CGFloat = 0.001
    static let hiddenTransform = CGAffineTransform(scaleX: 0.001, y: 0.001)
}
