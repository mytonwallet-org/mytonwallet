import CoreText
import UIKit

/// Shows a line of attributed text, usually a number, and animates changes as SwiftUI's
/// `.contentTransition(.numericText())` does, without SwiftUI.
///
/// Glyphs the old and new text share at their start and at their end stay, sliding to their new places and blending
/// to their new color. The glyphs between are replaced: each old one shrinks, blurs and fades as it moves away by most
/// of its height, and each new one arrives the same way from the other side, one after another from left to right.
/// The effects are Core Animation springs on each glyph's layers, so a transition costs no work on the main thread
/// after it starts. As in SwiftUI, the transition plays with Reduce Motion on; a caller that wants less passes
/// `animated: false`.
public final class NumericTextView: UIView {
    public enum Direction {
        /// New glyphs come from above, as with `.numericText()`, and with `.numericText(value:)` when the value falls
        case downwards
        /// New glyphs come from below, as with `.numericText(countsDown: true)`, and with `.numericText(value:)` when
        /// the value grows
        case upwards

        /// The direction `.numericText(value:)` takes from `oldValue` to `newValue`
        public init(from oldValue: Double, to newValue: Double) {
            self = newValue > oldValue ? .upwards : .downwards
        }
    }

    public enum Alignment {
        case leading
        case center
        case trailing
    }

    public struct Spring: Equatable, Sendable {
        public var mass: CGFloat
        public var stiffness: CGFloat
        public var damping: CGFloat

        public init(mass: CGFloat, stiffness: CGFloat, damping: CGFloat) {
            self.mass = mass
            self.stiffness = stiffness
            self.damping = damping
        }

        /// SwiftUI's `Animation.default`: a critically damped spring with a 0.5 s response
        public static let swiftUIDefault = Spring(mass: 1, stiffness: 157.91367, damping: 25.13274)
    }

    public var alignment: Alignment = .center {
        didSet { setNeedsLayout() }
    }

    /// How glyphs that stay move to their new places and blend to a new color: the animation that would wrap the
    /// change in SwiftUI
    public var layoutSpring = Spring.swiftUIDefault

    public private(set) var attributedText = NSAttributedString()

    private var glyphs: [GlyphLayer] = []
    private var lineWidth: CGFloat = 0
    private var ascent: CGFloat = 0
    private var descent: CGFloat = 0
    private var displayScale: CGFloat { window?.screen.scale ?? max(1, traitCollection.displayScale) }

    public override init(frame: CGRect) {
        super.init(frame: frame)
        isAccessibilityElement = true
        accessibilityTraits = .staticText
    }

    public required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    public override var intrinsicContentSize: CGSize {
        CGSize(width: ceil(lineWidth), height: ceil(ascent + descent))
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let origin = lineOrigin(width: lineWidth)
        for glyph in glyphs {
            glyph.position = glyph.position(at: origin)
        }
        CATransaction.commit()
    }

    public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        // Dynamic colors are drawn into the glyphs' images, so another appearance draws them again
        if traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection)
            || traitCollection.displayScale != previousTraitCollection?.displayScale {
            setAttributedText(attributedText, animated: false)
        }
    }

    /// Shows `text`. Animated, glyphs that change roll in `direction`; without animation, any transition in flight
    /// ends at once.
    public func setAttributedText(_ text: NSAttributedString, direction: Direction = .downwards, animated: Bool) {
        let old = glyphs
        let oldOrigin = lineOrigin(width: lineWidth)
        attributedText = text
        accessibilityLabel = text.string
        let layout = Self.layOut(text, scale: displayScale, traits: traitCollection)
        lineWidth = layout.width
        ascent = layout.ascent
        descent = layout.descent
        invalidateIntrinsicContentSize()
        let newOrigin = lineOrigin(width: lineWidth)
        let animates = animated && window != nil && !old.isEmpty

        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }

        if !animates {
            for sublayer in layer.sublayers ?? [] where sublayer is GlyphLayer {
                sublayer.removeFromSuperlayer()
            }
            glyphs = layout.glyphs.map { description in
                let glyph = GlyphLayer(description)
                glyph.position = glyph.position(at: newOrigin)
                layer.addSublayer(glyph)
                return glyph
            }
            return
        }

        // Glyphs the texts share at their start and at their end stay; all those between are replaced
        let oldKeys = old.map(\.key)
        let newKeys = layout.glyphs.map(\.key)
        let shared = min(oldKeys.count, newKeys.count)
        var prefix = 0
        while prefix < shared, oldKeys[prefix] == newKeys[prefix] { prefix += 1 }
        var suffix = 0
        while suffix < shared - prefix, oldKeys[oldKeys.count - 1 - suffix] == newKeys[newKeys.count - 1 - suffix] {
            suffix += 1
        }
        let removed = old[prefix..<(old.count - suffix)]
        let insertedCount = layout.glyphs.count - prefix - suffix
        let now = layer.convertTime(CACurrentMediaTime(), from: nil)

        glyphs = layout.glyphs.enumerated().map { index, description in
            let kept: GlyphLayer? = if index < prefix {
                old[index]
            } else if index >= layout.glyphs.count - suffix {
                old[old.count - (layout.glyphs.count - index)]
            } else {
                nil
            }
            if let kept {
                let from = kept.position
                kept.update(description)
                kept.position = kept.position(at: newOrigin)
                kept.slide(from: from, spring: layoutSpring)
                return kept
            }
            let glyph = GlyphLayer(description)
            glyph.position = glyph.position(at: newOrigin)
            layer.addSublayer(glyph)
            glyph.appear(at: now + Timing.delay(order: index - prefix, count: insertedCount), direction: direction)
            return glyph
        }
        for (order, glyph) in removed.enumerated() {
            // Leaving glyphs stay where they were in the old layout and show above the arriving ones
            glyph.zPosition = 1
            glyph.position = glyph.position(at: oldOrigin)
            glyph.disappear(at: now + Timing.delay(order: order, count: removed.count), direction: direction)
        }
    }

    /// Where the line starts, on its baseline. As SwiftUI places text, the text's frame is rounded out to whole pixels
    /// and placed on whole pixels, and the baseline is too, so the glyphs' images stay sharp.
    private func lineOrigin(width: CGFloat) -> CGPoint {
        let scale = displayScale
        func pixels(_ value: CGFloat, _ rule: FloatingPointRoundingRule) -> CGFloat { (value * scale).rounded(rule) / scale }
        let frameWidth = pixels(width, .up)
        let frameHeight = pixels(ascent + descent, .up)
        let x: CGFloat
        switch effectiveAlignment {
        case .leading: x = 0
        case .center: x = pixels((bounds.width - frameWidth) / 2, .toNearestOrEven)
        case .trailing: x = bounds.width - frameWidth
        }
        let top = pixels((bounds.height - frameHeight) / 2, .toNearestOrEven)
        return CGPoint(x: x, y: pixels(top + ascent, .toNearestOrEven))
    }

    private var effectiveAlignment: Alignment {
        guard effectiveUserInterfaceLayoutDirection == .rightToLeft else { return alignment }
        switch alignment {
        case .leading: return .trailing
        case .trailing: return .leading
        case .center: return .center
        }
    }

    // MARK: - Layout

    fileprivate struct GlyphDescription {
        struct Key: Hashable {
            let glyph: CGGlyph
            let fontName: String
            let fontSize: CGFloat
        }

        let key: Key
        let font: CTFont
        let color: CGColor
        /// The glyph's ink relative to its origin, y up
        let inkBounds: CGRect
        /// Where the glyph's image goes, relative to the line's start on the baseline, y down, on whole pixels
        let frame: CGRect
        /// How far the ink sits into its first pixel, drawn into the image so the image itself stays on whole pixels
        let subpixel: CGPoint
        let image: CGImage?
        let imageScale: CGFloat
    }

    private struct Layout {
        var glyphs: [GlyphDescription] = []
        var width: CGFloat = 0
        var ascent: CGFloat = 0
        var descent: CGFloat = 0
    }

    private static func layOut(_ text: NSAttributedString, scale: CGFloat, traits: UITraitCollection) -> Layout {
        var layout = Layout()
        let line = CTLineCreateWithAttributedString(text)
        var ascent: CGFloat = 0, descent: CGFloat = 0, leading: CGFloat = 0
        layout.width = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, &leading))
        layout.ascent = ascent
        layout.descent = descent
        let padding = GlyphImageCache.padding
        for run in CTLineGetGlyphRuns(line) as? [CTRun] ?? [] {
            let count = CTRunGetGlyphCount(run)
            guard count > 0 else { continue }
            let attributes = CTRunGetAttributes(run) as NSDictionary
            guard let fontValue = attributes[kCTFontAttributeName] else { continue }
            let font = fontValue as! CTFont
            let color = ((attributes[NSAttributedString.Key.foregroundColor] as? UIColor) ?? .label)
                .resolvedColor(with: traits).cgColor
            var glyphIDs = [CGGlyph](repeating: 0, count: count)
            var positions = [CGPoint](repeating: .zero, count: count)
            var bounds = [CGRect](repeating: .zero, count: count)
            CTRunGetGlyphs(run, CFRange(location: 0, length: count), &glyphIDs)
            CTRunGetPositions(run, CFRange(location: 0, length: count), &positions)
            CTFontGetBoundingRectsForGlyphs(font, .horizontal, glyphIDs, &bounds, count)
            let name = CTFontCopyPostScriptName(font) as String
            let size = CTFontGetSize(font)
            for i in 0..<count {
                let ink = bounds[i]
                // The image's left in the line, split into whole pixels and a remainder in quarter pixels
                func split(_ value: CGFloat) -> (whole: CGFloat, remainder: CGFloat) {
                    let whole = floor(value * scale) / scale
                    return (whole, ((value - whole) * scale * 4).rounded() / (scale * 4))
                }
                let left = split(positions[i].x + ink.minX - padding)
                // The image's top, y down, keeps the glyph's baseline on a whole pixel, as Core Text draws a line. A top
                // taken from the ink with a fraction of a pixel left over would land some glyphs a pixel below the rest,
                // as Core Graphics doesn't keep that fraction vertically
                let above = ceil((positions[i].y + ink.maxY + padding) * scale) / scale
                let top = (whole: -above, remainder: above - padding - (positions[i].y + ink.maxY))
                let subpixel = CGPoint(x: left.remainder, y: top.remainder)
                let frame = CGRect(
                    x: left.whole,
                    y: top.whole,
                    width: ceil((ink.width + padding * 2 + subpixel.x) * scale) / scale,
                    height: ceil((ink.height + padding * 2 + subpixel.y) * scale) / scale
                )
                layout.glyphs.append(GlyphDescription(
                    key: GlyphDescription.Key(glyph: glyphIDs[i], fontName: name, fontSize: size),
                    font: font, color: color, inkBounds: ink, frame: frame, subpixel: subpixel,
                    image: GlyphImageCache.shared.image(glyph: glyphIDs[i], font: font, color: color, bounds: ink,
                                                        subpixel: subpixel, scale: scale),
                    imageScale: scale
                ))
            }
        }
        return layout
    }
}

// MARK: - Timing

/// What SwiftUI's numeric text transition asks RenderBox for, as measured against it frame by frame
private enum Timing {
    /// The whole transition runs on a clock this much faster than real time
    static let clockRate: Float = 1.135
    /// The spring of a replaced glyph's opacity, scale and blur
    static let fade = NumericTextView.Spring(mass: 1, stiffness: 344, damping: 37)
    /// The spring of a replaced glyph's offset, which overshoots a little
    static let move = NumericTextView.Spring(mass: 2, stiffness: 470, damping: 34)
    /// The scale a replaced glyph shrinks to
    static let minimumScale: CGFloat = 51.0 / 128
    /// How far a replaced glyph moves, as a fraction of its height
    static let offset: CGFloat = 19.0 / 32
    /// The blur at the far end, as a fraction of the glyph's height, in the glyph's own unscaled points
    static let blur: CGFloat = 0.25
    /// Each replaced glyph starts this much after the one before, on the transition's clock
    static let step: CFTimeInterval = 0.8 * 38 / 255
    /// The starts of all replaced glyphs spread over at most this much of the transition's clock, whatever the
    /// animation. SwiftUI's `Animation.speed(_:)` widens it by 1 / speed, so a slowed SwiftUI transition staggers more.
    static let maximumSpread: CFTimeInterval = 0.16

    /// When the replaced glyph at `order` among `count` starts, in seconds
    static func delay(order: Int, count: Int) -> CFTimeInterval {
        guard count > 1 else { return 0 }
        let step = min(Self.step, maximumSpread / CFTimeInterval(count - 1))
        return CFTimeInterval(order) * step / CFTimeInterval(clockRate)
    }
}

// MARK: - Glyph layers

private final class GlyphLayer: CALayer {
    /// Draws the glyph and takes its scale and blur, so the blur shrinks with the glyph
    private let ink = CALayer()
    private(set) var key: NumericTextView.GlyphDescription.Key
    private var glyphDescription: NumericTextView.GlyphDescription
    /// The color the glyph had before `update`, for `slide` to blend from
    private var previousColor: CGColor?
    /// The color the blends in flight start from
    private var blendedColor: CGColor?
    /// The blends in flight, oldest first, each carrying on from what those before it show
    private var colorBlends: [ColorBlend] = []
    private var isLeaving = false
    private static let blurKeyPath = "filters.gaussianBlur.inputRadius"

    init(_ description: NumericTextView.GlyphDescription) {
        key = description.key
        glyphDescription = description
        super.init()
        addSublayer(ink)
        apply(description)
    }

    override init(layer: Any) {
        let other = layer as! GlyphLayer
        key = other.key
        glyphDescription = other.glyphDescription
        super.init(layer: layer)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    private var height: CGFloat { glyphDescription.inkBounds.height }

    private func apply(_ description: NumericTextView.GlyphDescription) {
        bounds = CGRect(origin: .zero, size: description.frame.size)
        ink.frame = bounds
        ink.contents = description.image
        ink.contentsScale = description.imageScale
    }

    @MainActor
    func update(_ description: NumericTextView.GlyphDescription) {
        key = description.key
        previousColor = OklabColor.isSame(glyphDescription.color, description.color) ? nil : glyphDescription.color
        glyphDescription = description
        apply(description)
    }

    /// The glyph's center in the view, with the line starting at `lineOrigin` on its baseline
    func position(at lineOrigin: CGPoint) -> CGPoint {
        CGPoint(x: lineOrigin.x + glyphDescription.frame.midX, y: lineOrigin.y + glyphDescription.frame.midY)
    }

    /// Moves the glyph from its previous place to its new one and blends in a new color, on `spring` and the transition's
    /// clock
    @MainActor
    func slide(from: CGPoint, spring: NumericTextView.Spring) {
        if let previousColor {
            ink.add(colorAnimation(from: previousColor, spring: spring), forKey: "color")
            self.previousColor = nil
        }
        guard from != position else { return }
        // Additive, as a spring that changes target is its motion so far plus a step to the new target: a slide in flight
        // goes on under this one, and a layout pass during the slide moves its destination instead of ending it
        let animation = Self.spring(
            "position",
            from: NSValue(cgPoint: CGPoint(x: from.x - position.x, y: from.y - position.y)),
            to: NSValue(cgPoint: .zero),
            spring: spring
        )
        animation.isAdditive = true
        animation.speed = Timing.clockRate
        add(animation, forKey: nil)
    }

    /// A blend to `color` that starts at `beginTime`, in layer time
    private struct ColorBlend {
        let color: CGColor
        let beginTime: CFTimeInterval
        let spring: NumericTextView.Spring

        private func elapsed(at time: CFTimeInterval) -> CFTimeInterval {
            max(0, time - beginTime) * CFTimeInterval(Timing.clockRate)
        }

        func progress(at time: CFTimeInterval) -> CGFloat { spring.value(at: elapsed(at: time)) }
        func isSettled(at time: CFTimeInterval) -> Bool { elapsed(at: time) >= CFTimeInterval(spring.settlingDuration) }
    }

    /// SwiftUI blends text colors in Oklab; the glyph's image steps through Oklab blends sampled along the spring. A blend
    /// still in flight goes on under the new one, so the color changes course without a jump.
    @MainActor
    private func colorAnimation(from color: CGColor, spring: NumericTextView.Spring) -> CAAnimation {
        let samples = 10
        let duration = CFTimeInterval(spring.settlingDuration)
        let description = glyphDescription
        let now = ink.convertTime(CACurrentMediaTime(), from: nil)
        if colorBlends.last?.isSettled(at: now) != false {
            colorBlends = []
            blendedColor = color
        }
        colorBlends.append(ColorBlend(color: description.color, beginTime: now, spring: spring))
        let blends = colorBlends
        let start = blendedColor ?? color
        let images: [Any] = (0...samples).compactMap { step in
            let time = now + duration * Double(step) / Double(samples) / CFTimeInterval(Timing.clockRate)
            let shown = blends.reduce(start) { OklabColor.mix($0, $1.color, $1.progress(at: time)) }
            return GlyphImageCache.shared.image(glyph: description.key.glyph, font: description.font, color: shown,
                                                bounds: description.inkBounds, subpixel: description.subpixel,
                                                scale: description.imageScale)
        }
        let animation = CAKeyframeAnimation(keyPath: "contents")
        animation.values = images
        animation.beginTime = now
        animation.duration = duration
        animation.speed = Timing.clockRate
        return animation
    }

    /// How a replaced glyph shows at a moment of its transition
    private struct State {
        var opacity: Float
        var scale: CGFloat
        var offset: CGFloat
        var blur: CGFloat
    }

    private var rest: State { State(opacity: 1, scale: 1, offset: 0, blur: 0) }

    private func away(offset: CGFloat) -> State {
        State(opacity: 0, scale: Timing.minimumScale, offset: offset, blur: Timing.blur * height)
    }

    @MainActor
    func appear(at beginTime: CFTimeInterval, direction: NumericTextView.Direction) {
        let offset = (direction == .downwards ? -1 : 1) * Timing.offset * height
        addEffects(beginTime: beginTime, from: away(offset: offset), to: rest, isLeaving: false)
    }

    /// Takes the glyph away. The departure adds to what the glyph shows, so an arrival still in flight goes on under it,
    /// as SwiftUI's does.
    @MainActor
    func disappear(at beginTime: CFTimeInterval, direction: NumericTextView.Direction) {
        isLeaving = true
        let offset = (direction == .downwards ? 1 : -1) * Timing.offset * height
        var change = away(offset: offset)
        change.opacity -= rest.opacity
        change.scale -= rest.scale
        addEffects(beginTime: beginTime, from: State(opacity: 0, scale: 0, offset: 0, blur: 0), to: change, isLeaving: true)
    }

    @MainActor
    private func addEffects(beginTime: CFTimeInterval, from: State, to: State, isLeaving: Bool) {
        var animations: [(CALayer, String, CASpringAnimation)] = [
            (self, "opacity", Self.spring("opacity", from: from.opacity, to: to.opacity, spring: Timing.fade)),
            (ink, "transform.scale", Self.spring("transform.scale", from: from.scale, to: to.scale, spring: Timing.fade)),
            (self, "transform.translation.y",
             Self.spring("transform.translation.y", from: from.offset, to: to.offset, spring: Timing.move)),
        ]
        if let filter = ink.filters?.first as? NSObject ?? WBlurredContentView.makeGaussianBlurFilter() {
            ink.filters = [filter]
            animations.append((ink, Self.blurKeyPath, Self.spring(Self.blurKeyPath, from: from.blur, to: to.blur, spring: Timing.fade)))
        }
        for (target, keyPath, animation) in animations {
            animation.beginTime = beginTime
            animation.speed = Timing.clockRate
            if isLeaving {
                // Until its turn the glyph goes on as it was, arriving or resting; then it leaves and stays gone
                animation.isAdditive = true
                animation.fillMode = .forwards
                animation.isRemovedOnCompletion = false
                if keyPath == "transform.translation.y" {
                    // The glyph goes when its longest effect ends, however fast the layers' time runs
                    animation.delegate = CompletionDelegate { [weak self] in self?.removeFromSuperlayer() }
                }
                target.add(animation, forKey: "leave." + keyPath)
            } else {
                // An arriving glyph waits hidden for its turn and then rests in its model state
                animation.fillMode = .backwards
                if keyPath == "transform.translation.y" {
                    // A blur filter costs an offscreen pass every frame, even at radius 0, so it goes with the effects
                    animation.delegate = CompletionDelegate { [weak self] in
                        guard let self, !self.isLeaving else { return }
                        self.ink.filters = nil
                    }
                }
                target.add(animation, forKey: keyPath)
            }
        }
    }

    private static func spring(_ keyPath: String, from: Any, to: Any, spring: NumericTextView.Spring) -> CASpringAnimation {
        let animation = CASpringAnimation(keyPath: keyPath)
        animation.mass = spring.mass
        animation.stiffness = spring.stiffness
        animation.damping = spring.damping
        animation.fromValue = from
        animation.toValue = to
        animation.duration = animation.settlingDuration
        return animation
    }
}

private final class CompletionDelegate: NSObject, CAAnimationDelegate {
    private let completion: @MainActor () -> Void

    init(_ completion: @escaping @MainActor () -> Void) {
        self.completion = completion
    }

    nonisolated func animationDidStop(_ animation: CAAnimation, finished: Bool) {
        let completion = completion
        MainActor.assumeIsolated { completion() }
    }
}

private extension NumericTextView.Spring {
    /// The spring's progress from 0 to 1, `time` seconds after it starts from rest
    func value(at time: Double) -> CGFloat {
        let m = Double(mass), k = Double(stiffness), c = Double(damping)
        let omega = (k / m).squareRoot()
        let zeta = c / (2 * (k * m).squareRoot())
        if zeta < 1 {
            let damped = omega * (1 - zeta * zeta).squareRoot()
            let envelope = exp(-zeta * omega * time)
            return CGFloat(1 - envelope * (cos(damped * time) + zeta * omega / damped * sin(damped * time)))
        }
        return CGFloat(1 - (1 + omega * time) * exp(-omega * time))
    }

    var settlingDuration: CGFloat {
        let animation = CASpringAnimation()
        animation.mass = mass
        animation.stiffness = stiffness
        animation.damping = damping
        return CGFloat(animation.settlingDuration)
    }
}

// MARK: - Colors

/// SwiftUI's perceptual color interpolation, in Oklab
private enum OklabColor {
    static func isSame(_ a: CGColor, _ b: CGColor) -> Bool {
        components(a) == components(b)
    }

    /// `a` blended `amount` of the way to `b`
    static func mix(_ a: CGColor, _ b: CGColor, _ amount: CGFloat) -> CGColor {
        let ca = components(a), cb = components(b)
        let la = oklab(ca), lb = oklab(cb)
        let t = Double(amount)
        let rgb = srgb((0..<3).map { la[$0] + (lb[$0] - la[$0]) * t })
        let alpha = ca[3] + (cb[3] - ca[3]) * t
        return UIColor(red: rgb[0], green: rgb[1], blue: rgb[2], alpha: alpha).cgColor
    }

    private static func components(_ color: CGColor) -> [Double] {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        UIColor(cgColor: color).getRed(&r, green: &g, blue: &b, alpha: &a)
        return [r, g, b, a].map(Double.init)
    }

    private static func linear(_ c: Double) -> Double {
        let v = abs(c)
        let l = v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
        return c < 0 ? -l : l
    }

    private static func gamma(_ c: Double) -> Double {
        let v = abs(c)
        let g = v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1 / 2.4) - 0.055
        return c < 0 ? -g : g
    }

    private static func oklab(_ c: [Double]) -> [Double] {
        let r = linear(c[0]), g = linear(c[1]), b = linear(c[2])
        let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        return [
            0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
        ]
    }

    private static func srgb(_ lab: [Double]) -> [CGFloat] {
        let l = pow(lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2], 3)
        let m = pow(lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2], 3)
        let s = pow(lab[0] - 0.0894841775 * lab[1] - 1.2914855480 * lab[2], 3)
        return [
            4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
        ].map { CGFloat(min(1, max(0, gamma($0)))) }
    }
}

// MARK: - Glyph images

/// Glyph images by glyph, font, color, quarter-pixel offset and scale; `NSCache` is safe to share
private final class GlyphImageCache: @unchecked Sendable {
    static let shared = GlyphImageCache()
    /// Room around the ink for antialiasing
    static let padding: CGFloat = 2

    private final class Key: NSObject {
        let glyph: CGGlyph
        let font: String
        let size: CGFloat
        let color: CGColor
        let subpixel: CGPoint
        let scale: CGFloat

        init(glyph: CGGlyph, font: String, size: CGFloat, color: CGColor, subpixel: CGPoint, scale: CGFloat) {
            self.glyph = glyph
            self.font = font
            self.size = size
            self.color = color
            self.subpixel = subpixel
            self.scale = scale
        }

        override var hash: Int {
            var hasher = Hasher()
            hasher.combine(glyph)
            hasher.combine(font)
            hasher.combine(size)
            hasher.combine(color)
            hasher.combine(subpixel.x)
            hasher.combine(subpixel.y)
            hasher.combine(scale)
            return hasher.finalize()
        }

        override func isEqual(_ object: Any?) -> Bool {
            guard let other = object as? Key else { return false }
            return glyph == other.glyph && font == other.font && size == other.size && color == other.color
                && subpixel == other.subpixel && scale == other.scale
        }
    }

    private let images: NSCache<Key, CGImage> = {
        let cache = NSCache<Key, CGImage>()
        cache.countLimit = 1000
        return cache
    }()

    func image(glyph: CGGlyph, font: CTFont, color: CGColor, bounds: CGRect, subpixel: CGPoint, scale: CGFloat) -> CGImage? {
        guard !bounds.isEmpty else { return nil }
        let key = Key(glyph: glyph, font: CTFontCopyPostScriptName(font) as String, size: CTFontGetSize(font),
                      color: color, subpixel: subpixel, scale: scale)
        if let image = images.object(forKey: key) { return image }
        let padding = Self.padding
        let width = Int(ceil((bounds.width + padding * 2 + subpixel.x) * scale))
        let height = Int(ceil((bounds.height + padding * 2 + subpixel.y) * scale))
        guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        context.scaleBy(x: scale, y: scale)
        context.setFillColor(color)
        var glyphs = [glyph]
        // y up: the ink's top sits `padding + subpixel.y` below the image's top
        let imageHeight = CGFloat(height) / scale
        var position = [CGPoint(x: padding + subpixel.x - bounds.minX, y: imageHeight - padding - subpixel.y - bounds.maxY)]
        CTFontDrawGlyphs(font, &glyphs, &position, 1, context)
        guard let image = context.makeImage() else { return nil }
        images.setObject(image, forKey: key)
        return image
    }
}
