import UIKit
import UIComponents
import WalletContext
import WalletCore

/// The digests' target in the suggestions' gradient, as on the other platforms
enum AgentNewsDigestAppearance {
    /// As `AgentSuggestionAppearance.configureTitleGradient` lays the suggestions' gradient over their titles
    static let titleGradientLocations: [CGFloat] = [0, 0.39547, 1]
}

/// A post's headline, or with `isGradient` a digest's count in the suggestions' gradient, which runs across its longest
/// line as across a suggestion's title
final class AgentNewsTitleLabel: UILabel {
    var isGradient = false {
        didSet {
            if isGradient != oldValue { setNeedsDisplay() }
        }
    }

    override func drawText(in rect: CGRect) {
        guard isGradient, let context = UIGraphicsGetCurrentContext(), let gradient = CGGradient(
            colorsSpace: CGColorSpaceCreateDeviceRGB(),
            colors: AgentSuggestionAppearance.titleGradientColors(for: traitCollection) as CFArray,
            locations: AgentNewsDigestAppearance.titleGradientLocations
        ) else {
            super.drawText(in: rect)
            return
        }
        let textWidth = textRect(forBounds: bounds, limitedToNumberOfLines: numberOfLines).width
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        let start = isRightToLeft ? rect.maxX : rect.minX
        let end = start + (isRightToLeft ? -1 : 1) * textWidth * Self.gradientReach
        // The text is drawn as a shape and the gradient fills only that shape
        context.beginTransparencyLayer(auxiliaryInfo: nil)
        super.drawText(in: rect)
        context.setBlendMode(.sourceIn)
        context.drawLinearGradient(
            gradient,
            start: CGPoint(x: start, y: 0),
            end: CGPoint(x: end, y: 0),
            options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        )
        context.endTransparencyLayer()
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        guard isGradient, traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) else { return }
        setNeedsDisplay()
    }

    private static let gradientReach: CGFloat = 1.28324
}

/// The digests' target in the suggestions' gradient, on no fill of its own, in a digest post's avatar's place
final class AgentNewsDigestMarkView: UIView {
    /// The target's lines, as heavy at any size as the 22 pt target's 2.3 pt
    private static let lineWidthRatio: CGFloat = 2.3 / 22

    private let gradientLayer = CAGradientLayer()
    private let markLayer = CALayer()
    private var markSize: CGFloat = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        gradientLayer.startPoint = .zero
        gradientLayer.endPoint = CGPoint(x: 1, y: 1)
        gradientLayer.locations = AgentNewsDigestAppearance.titleGradientLocations.map { NSNumber(value: Double($0)) }
        gradientLayer.mask = markLayer
        layer.addSublayer(gradientLayer)
        updateColors()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        gradientLayer.frame = bounds
        markLayer.frame = bounds
        let size = min(bounds.width, bounds.height)
        if size != markSize, size > 0 {
            markSize = size
            let image = AgentNewsAppearance.makeDigestImage(size: size, lineWidth: size * Self.lineWidthRatio)
            markLayer.contents = image.cgImage
        }
        CATransaction.commit()
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        guard traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) else { return }
        updateColors()
    }

    private func updateColors() {
        gradientLayer.colors = AgentSuggestionAppearance.titleGradientColors(for: traitCollection)
    }
}
