import UIKit
import UIComponents
import WalletContext

/// The onboarding stays one tap away without crowding the market, as on Android and Classic: a pill under the cards,
/// in the colors of the Withdraw pill of Futures Home.
final class PerpsOnboardingPill: UIView {
    var onTap: ((StoriesPresentationSource) -> Void)?
    private let control = PillButton(type: .custom)
    private let triangle = CAShapeLayer()
    private let label = UILabel()

    override init(frame: CGRect) {
        super.init(frame: frame)
        control.layer.cornerRadius = 15
        control.translatesAutoresizingMaskIntoConstraints = false
        control.isAccessibilityElement = true
        control.accessibilityTraits = .button
        control.accessibilityLabel = lang("How Futures Work")
        control.accessibilityIdentifier = "futures_market_onboarding"
        control.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            // The stories open from the pill and close back into it, as from the banner on Futures Home, so it gives
            // them its look at rest rather than pressed
            control.alpha = 1
            let source = StoriesPresentationSource(view: control, button: control, cornerRadius: 15)
            // The pill stays under the stories, as the button they open from
            source.keepsViewVisible = true
            onTap?(source)
        }, for: .touchUpInside)
        // The path hugs the triangle, so the pill shows the same space before its tip as after the text
        triangle.path = UIBezierPath(svgPlayTriangleIn: CGRect(x: 0, y: 0, width: 9, height: 10)).cgPath
        let glyph = UIView()
        glyph.isUserInteractionEnabled = false
        glyph.layer.addSublayer(triangle)
        glyph.translatesAutoresizingMaskIntoConstraints = false
        label.text = lang("How Futures Work")
        label.applyTextStyle(.supportingBold)
        label.textColor = .tintColor
        label.translatesAutoresizingMaskIntoConstraints = false
        control.addSubview(glyph)
        control.addSubview(label)
        addSubview(control)
        NSLayoutConstraint.activate([
            control.topAnchor.constraint(equalTo: topAnchor),
            control.bottomAnchor.constraint(equalTo: bottomAnchor),
            control.centerXAnchor.constraint(equalTo: centerXAnchor),
            control.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor),
            control.heightAnchor.constraint(equalToConstant: 30),
            glyph.leadingAnchor.constraint(equalTo: control.leadingAnchor, constant: 12),
            glyph.centerYAnchor.constraint(equalTo: control.centerYAnchor),
            glyph.widthAnchor.constraint(equalToConstant: 9),
            glyph.heightAnchor.constraint(equalToConstant: 10),
            label.leadingAnchor.constraint(equalTo: glyph.trailingAnchor, constant: 6),
            label.trailingAnchor.constraint(equalTo: control.trailingAnchor, constant: -12),
            label.centerYAnchor.constraint(equalTo: control.centerYAnchor),
        ])
        updateColors()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    override func tintColorDidChange() {
        super.tintColorDidChange()
        updateColors()
    }

    private func updateColors() {
        // Twice as strong in the dark appearance, where a faint tint barely shows on the black
        let tint: UIColor = tintColor
        control.backgroundColor = UIColor { traits in
            tint.resolvedColor(with: traits).withAlphaComponent(traits.userInterfaceStyle == .dark ? 0.2 : 0.1)
        }
        triangle.fillColor = tintColor.cgColor
        label.textColor = tintColor
    }
}

/// Dims while pressed, and only then
private final class PillButton: UIButton {
    override var isHighlighted: Bool {
        didSet { alpha = isHighlighted ? 0.6 : 1 }
    }
}

private extension UIBezierPath {
    /// The rounded play triangle of Android and Classic, drawn in a 9×10 box
    convenience init(svgPlayTriangleIn rect: CGRect) {
        self.init()
        let sx = rect.width / 9, sy = rect.height / 10
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * sx, y: rect.minY + y * sy) }
        move(to: p(0, 0.9))
        addLine(to: p(0, 9.1))
        addQuadCurve(to: p(1.2, 9.8), controlPoint: p(0, 10.2))
        addLine(to: p(8.6, 5.7))
        addQuadCurve(to: p(8.6, 4.3), controlPoint: p(9.4, 5))
        addLine(to: p(1.2, 0.2))
        addQuadCurve(to: p(0, 0.9), controlPoint: p(0, -0.2))
        close()
    }
}
