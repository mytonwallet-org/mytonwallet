import UIKit
import WalletContext

/// A free place for a button: a dashed outline in the shape of what would stand there, with a plus where a button
/// can be added, ringed while a dragged button would drop there. A tap on it is the host's to handle.
@MainActor
public final class HomeFreePlaceView: UIControl {
    public enum Style {
        /// A button under the wallet card: the plus with Add under it, as a button's glyph and title, or beside it in a
        /// wide place
        case cardButton
        /// A round button, of the toolbar or the top bar
        case circle
        /// The search field's place: a capsule with nothing in it
        case field
        /// An action's tile among the actions not added, with corners of `cornerRadius`
        case tile(cornerRadius: CGFloat)
    }

    public var isWide = false {
        didSet {
            if isWide != oldValue { setNeedsLayout() }
        }
    }
    /// A ring says a dragged button would drop here
    public var isTargeted = false {
        didSet {
            guard isTargeted != oldValue else { return }
            // The same everywhere, also where the place moves with a layout's own animation
            let options: UIView.AnimationOptions = [
                .beginFromCurrentState, .overrideInheritedDuration, .overrideInheritedCurve, .curveEaseInOut,
            ]
            UIView.animate(withDuration: Self.ringDuration, delay: 0, options: options) {
                self.ringView.alpha = self.isTargeted ? 1 : 0
                self.ringView.transform = self.isTargeted ? .identity : self.restingRingTransform
            }
        }
    }

    private let style: Style

    /// The ring waits on the outline and grows out of it as the place becomes the target, the same distance on a
    /// circle as on a wide place
    private var restingRingTransform: CGAffineTransform {
        let size = ringView.bounds.size
        guard size.width > 0, size.height > 0 else { return .identity }
        return CGAffineTransform(scaleX: bounds.width / size.width, y: bounds.height / size.height)
    }
    /// The outline is the layer's own border, so its corners are a button's continuous ones; the mask cuts it into
    /// dashes
    private let outlineView = UIView()
    private let dashMask = CAShapeLayer()
    private let ringView = UIView()
    private let plusView = UIImageView(image: UIImage(
        systemName: "plus",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: HomeFreePlaceView.plusPointSize, weight: .semibold)
    ))
    private let titleLabel = UILabel()

    private static let ringInset: CGFloat = 4
    private static let ringWidth: CGFloat = 2
    private static let ringDuration: TimeInterval = 0.25
    private static let plusPointSize: CGFloat = 17
    private static let titleMinimumScale: CGFloat = 0.5
    private static let highlightedAlpha: CGFloat = 0.5
    private static let outlineAlpha: CGFloat = 0.3
    private static let outlineWidth: CGFloat = 1.3
    private static let dashPattern: [NSNumber] = [4, 3.5]
    /// Wide enough to cover the border wherever the continuous corner leaves it from the circular one the dashes follow
    private static let dashMaskWidth: CGFloat = 8
    private static let plusSize = CGSize(width: 22, height: 22)
    private static let plusSpacing: CGFloat = 4
    /// Where a button's glyph centre and title stand in its block, as `WScalableButton` lays them out
    private static let glyphCenterY: CGFloat = 21.5
    private static let titleInset: CGFloat = 8
    private static let titleBottomInset: CGFloat = 9

    public init(style: Style) {
        self.style = style
        super.init(frame: .zero)
        isAccessibilityElement = false
        outlineView.isUserInteractionEnabled = false
        outlineView.layer.borderWidth = Self.outlineWidth
        outlineView.layer.cornerCurve = .continuous
        dashMask.fillColor = nil
        dashMask.strokeColor = UIColor.black.cgColor
        dashMask.lineWidth = Self.dashMaskWidth
        dashMask.lineDashPattern = Self.dashPattern
        outlineView.layer.mask = dashMask
        addSubview(outlineView)
        ringView.isUserInteractionEnabled = false
        ringView.layer.borderWidth = Self.ringWidth
        ringView.layer.cornerCurve = .continuous
        ringView.alpha = 0
        addSubview(ringView)
        plusView.contentMode = .center
        switch style {
        case .cardButton, .circle: addSubview(plusView)
        case .field, .tile: break
        }
        if case .cardButton = style {
            titleLabel.text = lang("Add")
            titleLabel.font = WScalableButton.preferredTitleFont
            titleLabel.textAlignment = .center
            titleLabel.adjustsFontSizeToFitWidth = true
            titleLabel.minimumScaleFactor = Self.titleMinimumScale
            addSubview(titleLabel)
        }
        updateColors()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    public override var isHighlighted: Bool {
        didSet {
            outlineView.alpha = isHighlighted ? Self.highlightedAlpha : 1
            plusView.alpha = isHighlighted ? Self.highlightedAlpha : 1
            titleLabel.alpha = isHighlighted ? Self.highlightedAlpha : 1
        }
    }

    private var cornerRadius: CGFloat {
        switch style {
        case .cardButton: min(WScalableButton.preferredCornerRadius, bounds.height / 2)
        case .circle, .field: bounds.height / 2
        case .tile(let cornerRadius): cornerRadius
        }
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        let cornerRadius = cornerRadius
        outlineView.frame = bounds
        outlineView.layer.cornerRadius = cornerRadius
        let inset = Self.outlineWidth / 2
        let dashRect = bounds.insetBy(dx: inset, dy: inset)
        let dashRadius = max(0, min(cornerRadius, dashRect.height / 2, dashRect.width / 2))
        let path = CGPath(roundedRect: dashRect, cornerWidth: dashRadius, cornerHeight: dashRadius, transform: nil)
        // The dashes follow the place's own animation, as a layer's path does not
        if let animation = layer.animation(forKey: "bounds.size") as? CABasicAnimation,
           let pathAnimation = animation.copy() as? CABasicAnimation {
            pathAnimation.keyPath = "path"
            pathAnimation.fromValue = dashMask.presentation()?.path ?? dashMask.path
            pathAnimation.toValue = path
            dashMask.add(pathAnimation, forKey: "path")
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        dashMask.frame = bounds
        dashMask.path = path
        CATransaction.commit()
        ringView.bounds = CGRect(origin: .zero, size: bounds.insetBy(dx: -Self.ringInset, dy: -Self.ringInset).size)
        ringView.center = CGPoint(x: bounds.midX, y: bounds.midY)
        ringView.layer.cornerRadius = cornerRadius + Self.ringInset
        if !isTargeted { ringView.transform = restingRingTransform }

        let plusSize = Self.plusSize
        guard case .cardButton = style else {
            plusView.frame = CGRect(
                x: bounds.midX - plusSize.width / 2, y: bounds.midY - plusSize.height / 2,
                width: plusSize.width, height: plusSize.height
            )
            return
        }
        let titleWidth = ceil(titleLabel.intrinsicContentSize.width)
        let titleHeight = WScalableButton.preferredTitleHeight
        // The plus and the title stand where a button's glyph and title do, or side by side in a wide place
        let blockTop = (bounds.height - WScalableButton.preferredHeight) / 2
        if isWide {
            let width = plusSize.width + Self.plusSpacing + titleWidth
            let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
            let start = (bounds.width - width) / 2
            plusView.frame = CGRect(
                x: isRightToLeft ? start + width - plusSize.width : start, y: bounds.midY - plusSize.height / 2,
                width: plusSize.width, height: plusSize.height
            )
            titleLabel.frame = CGRect(
                x: isRightToLeft ? start : start + plusSize.width + Self.plusSpacing, y: bounds.midY - titleHeight / 2,
                width: titleWidth, height: titleHeight
            )
        } else {
            plusView.frame = CGRect(
                x: bounds.midX - plusSize.width / 2, y: blockTop + Self.glyphCenterY - plusSize.height / 2,
                width: plusSize.width, height: plusSize.height
            )
            titleLabel.frame = CGRect(
                x: Self.titleInset, y: blockTop + WScalableButton.preferredHeight - Self.titleBottomInset - titleHeight,
                width: bounds.width - Self.titleInset * 2, height: titleHeight
            )
        }
    }

    public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        updateColors()
    }

    public override func tintColorDidChange() {
        super.tintColorDidChange()
        updateColors()
    }

    private func updateColors() {
        let traits = traitCollection
        outlineView.layer.borderColor = UIColor.label.withAlphaComponent(Self.outlineAlpha).resolvedColor(with: traits).cgColor
        ringView.layer.borderColor = tintColor.resolvedColor(with: traits).cgColor
        plusView.tintColor = .air.secondaryLabel
        titleLabel.textColor = .air.secondaryLabel
    }
}
