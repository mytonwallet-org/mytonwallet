import UIKit
import WalletContext

/// The raised card behind large market items and operation cards, which is glass where the system offers it
public final class GlassCardSurface: UIView {
    public let content: UIView

    public init(cornerRadius: CGFloat) {
        if IOS_26_MODE_ENABLED, #available(iOS 26, *) {
            let effect = UIGlassEffect(style: .regular)
            effect.isInteractive = true
            let glass = UIVisualEffectView(effect: effect)
            glass.cornerConfiguration = .corners(radius: UICornerRadius(floatLiteral: cornerRadius))
            content = glass.contentView
            super.init(frame: .zero)
            addStretchedToBounds(subview: glass)
        } else {
            content = UIView()
            super.init(frame: .zero)
            backgroundColor = .air.groupedItem
            layer.cornerRadius = cornerRadius
            layer.cornerCurve = .continuous
            layer.borderWidth = 0.5
            layer.borderColor = UIColor.air.separator.withAlphaComponent(0.55).cgColor
            layer.shadowColor = UIColor.black.cgColor
            layer.shadowOpacity = 0.02
            layer.shadowRadius = 7.5
            layer.shadowOffset = CGSize(width: 0, height: 8)
            addStretchedToBounds(subview: content)
        }
        content.layer.cornerRadius = cornerRadius
        content.layer.cornerCurve = .continuous
        content.clipsToBounds = true
    }
    @available(*, unavailable) required init?(coder: NSCoder) { nil }
}
