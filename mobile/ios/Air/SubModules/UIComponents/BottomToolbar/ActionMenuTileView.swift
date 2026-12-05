import UIKit
import WalletContext

/// An action's tile as the actions menu draws it, at any size: the glyph and the corners scale with the width
@MainActor
public final class ActionMenuTileView: UIView, HomeToolbarGlyphLocating {
    /// The tile's width in the actions menu
    public static let size: CGFloat = 67
    private static let cornerRadius: CGFloat = 24

    private let backgroundView = UIImageView()
    private let glyphView = UIImageView()
    private let item: HomeToolbarItem

    public init(item: HomeToolbarItem) {
        self.item = item
        super.init(frame: CGRect(x: 0, y: 0, width: Self.size, height: Self.size))
        isUserInteractionEnabled = false
        backgroundView.image = .airBundle(item.actionMenuBackgroundAssetName)
        backgroundView.layer.cornerCurve = .continuous
        backgroundView.clipsToBounds = true
        addSubview(backgroundView)
        glyphView.image = .airBundle(item.actionMenuGlyphAssetName)
        // The glyph's fading white lightens the tile as the actions menu draws it, rather than letting it show through
        glyphView.layer.compositingFilter = "plusL"
        addSubview(glyphView)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    public var glyphFrame: CGRect {
        glyphView.frame
    }

    /// The corners of a tile `width` wide
    public static func getCornerRadius(width: CGFloat) -> CGFloat {
        cornerRadius * width / size
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        let scale = bounds.width / Self.size
        backgroundView.frame = bounds
        backgroundView.layer.cornerRadius = Self.getCornerRadius(width: bounds.width)
        let glyphSize = item.actionMenuGlyphSize
        glyphView.bounds.size = CGSize(width: glyphSize.width * scale, height: glyphSize.height * scale)
        glyphView.center = CGPoint(x: bounds.midX, y: bounds.midY)
    }
}
