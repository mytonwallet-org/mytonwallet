import UIKit
import UIComponents
import WalletContext
import WalletCore

/// A digest post's top in the look of the suggestions, as on the other platforms: the Agent's gradient glowing over its
/// headlines' box, and the title in the suggestions' gradient
enum AgentNewsDigestAppearance {
    static let glowHeight: CGFloat = 150
    static let glowColors = [
        makeColor("#0088FF", light: 0.12, dark: 0.18),
        makeColor("#00BEFF", light: 0.18, dark: 0.24),
        makeColor("#B656FF", light: 0.14, dark: 0.2),
    ]
    static let glowLocations: [NSNumber] = [0, 0.48, 1]
    /// How much of the suggestions' gradient the news count takes, as much contrast as the grey has
    static let metaGradientAlpha: (light: CGFloat, dark: CGFloat) = (0.65, 0.9)
    /// Under the gradient, so that it stays clear over the bubble's grey; none in the dark
    static let sheenColor = UIColor { traits in
        traits.userInterfaceStyle == .dark ? .clear : UIColor(white: 1, alpha: 0.7)
    }

    private static func makeColor(_ hex: String, light: CGFloat, dark: CGFloat) -> UIColor {
        UIColor { traits in
            UIColor(hex: hex).withAlphaComponent(traits.userInterfaceStyle == .dark ? dark : light)
        }
    }
}

/// The Agent's gradient over the top of a digest post's box of headlines, as over a suggestion's pill, on a light
/// sheen, melting into the box toward its headlines
final class AgentNewsDigestGlowView: UIView {
    private let gradientLayer = CAGradientLayer()
    private let fadeLayer = CAGradientLayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        gradientLayer.startPoint = .zero
        gradientLayer.endPoint = CGPoint(x: 1, y: 1)
        gradientLayer.locations = AgentNewsDigestAppearance.glowLocations
        // Whole at the top, gone by the bottom, eased so that it leaves no edge
        fadeLayer.colors = [1, 0.55, 0].map { UIColor.black.withAlphaComponent($0).cgColor }
        fadeLayer.locations = [0, 0.45, 1]
        layer.mask = fadeLayer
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
        fadeLayer.frame = bounds
        CATransaction.commit()
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        guard traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) else { return }
        updateColors()
    }

    private func updateColors() {
        backgroundColor = AgentNewsDigestAppearance.sheenColor
        gradientLayer.colors = AgentNewsDigestAppearance.glowColors.map {
            $0.resolvedColor(with: traitCollection).cgColor
        }
    }
}

/// Text in the suggestions' gradient, which runs across its longest line as across a suggestion's title, at the
/// opacity given for the light and the dark appearance
final class AgentNewsDigestGradientLabel: UILabel {
    private let lightAlpha: CGFloat
    private let darkAlpha: CGFloat
    /// The label above whose text the gradient runs across instead of this one's, so this line takes its colours at
    /// the same places, as the news count under the digest's title
    weak var gradientSource: AgentNewsDigestGradientLabel? {
        didSet {
            gradientSource?.gradientFollower = self
            setNeedsDisplay()
        }
    }
    private weak var gradientFollower: AgentNewsDigestGradientLabel?

    override var text: String? {
        didSet { gradientFollower?.setNeedsDisplay() }
    }

    override var bounds: CGRect {
        didSet {
            if bounds.size != oldValue.size { gradientFollower?.setNeedsDisplay() }
        }
    }

    init(lightAlpha: CGFloat = 1, darkAlpha: CGFloat = 1) {
        self.lightAlpha = lightAlpha
        self.darkAlpha = darkAlpha
        super.init(frame: .zero)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func drawText(in rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else {
            super.drawText(in: rect)
            return
        }
        let alpha = traitCollection.userInterfaceStyle == .dark ? darkAlpha : lightAlpha
        let colors = AgentSuggestionAppearance.titleGradientColors(for: traitCollection).map {
            $0.copy(alpha: alpha) ?? $0
        }
        guard let gradient = CGGradient(
            colorsSpace: CGColorSpaceCreateDeviceRGB(),
            colors: colors as CFArray,
            locations: Self.gradientLocations
        ) else {
            super.drawText(in: rect)
            return
        }
        let widthSource = gradientSource ?? self
        let textWidth = widthSource.textRect(
            forBounds: widthSource.bounds, limitedToNumberOfLines: widthSource.numberOfLines
        ).width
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
        guard traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) else { return }
        setNeedsDisplay()
    }

    /// As `AgentSuggestionAppearance.configureTitleGradient` lays the suggestions' gradient over their titles
    private static let gradientLocations: [CGFloat] = [0, 0.39547, 1]
    private static let gradientReach: CGFloat = 1.28324
}
