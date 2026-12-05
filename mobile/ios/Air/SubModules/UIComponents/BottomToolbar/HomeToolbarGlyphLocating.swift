import UIKit

/// A view that draws a toolbar item with its glyph somewhere in it, for the dragged glass to carry the glyph across as
/// it turns from one look of the item into another
@MainActor
public protocol HomeToolbarGlyphLocating: UIView {
    /// The glyph's frame in the view's bounds, as the view is laid out now
    var glyphFrame: CGRect { get }
}

/// A toolbar button's glyph alone, in the middle of the view
@MainActor
final class HomeToolbarItemGlyphView: UIImageView, HomeToolbarGlyphLocating {
    var glyphFrame: CGRect {
        let size = image?.size ?? .zero
        return CGRect(x: bounds.midX - size.width / 2, y: bounds.midY - size.height / 2, width: size.width, height: size.height)
    }
}
