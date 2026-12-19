import CoreText
import UIKit
import WalletContext

/// The flip of the mint button's countdown. When it changes units, such as "1d 00h 00m" into "23:59:59", the time
/// flips over character by character, as on a departure board, in the title's color. The button and its title keep
/// their size.
///
/// `titleOverlay` lies over the button and draws the title while it flips or fades, the button hiding its own then
/// (`hidesButtonTitle`). The view itself draws nothing: it lies under the button, as large as its parent, only so that
/// the flip can tell it is on screen. The title is Core Animation layers, which the render server draws, so the flip
/// costs the app nothing per frame and runs on older devices too.
@MainActor
final class MintButtonEffectsView: UIView {
    // A change of units, in seconds from the change unless noted, as the web matched them to the prototype
    private static let flipOutStagger: CFTimeInterval = 0.038
    private static let flipOutDuration: CFTimeInterval = 0.12
    private static let flipInDelay: CFTimeInterval = 0.16
    private static let flipInStagger: CFTimeInterval = 0.05
    private static let flipInTurn: CFTimeInterval = 0.08
    /// Exactly edge-on, so a character waiting to turn in draws nothing
    private static let flipFold = CGFloat.pi / 2
    /// Each character turns in a perspective centred on itself, so it swells about its own middle as it turns
    private static let flipPerspective: CATransform3D = {
        var perspective = CATransform3DIdentity
        perspective.m34 = -1 / 160
        return perspective
    }()
    private static let wordSlideDuration: CFTimeInterval = 0.65

    /// The frame of the button, in this view's coordinates
    var buttonFrame: CGRect = .zero {
        didSet { if buttonFrame != oldValue { layoutEffects() } }
    }

    /// Lies over the button, in its parent, at `buttonFrame`
    let titleOverlay = UIView()
    /// The button's title font and color, which the overlay draws the title in
    var titleFont = UIFont.systemFont(ofSize: 17, weight: .semibold)
    var titleColor = UIColor.white
    /// The width the button wraps its title at. The overlay draws only titles whose lines fit it.
    var titleWidth: CGFloat = .greatestFiniteMagnitude
    /// True while the overlay draws the title; `onTitleHiddenChange` tells when this changes
    private(set) var hidesButtonTitle = false
    var onTitleHiddenChange: (() -> Void)?

    /// The characters of the time on the new side of a flip, kept current while it runs
    private var flipTimeLayers: [CATextLayer] = []
    /// The lines of the whole title while it fades in, kept current while they do
    private var lineLayers: [CATextLayer] = []
    private var titleShownUntil: CFTimeInterval = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        titleOverlay.isUserInteractionEnabled = false
        titleOverlay.isAccessibilityElement = false
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    private var areAnimationsOn: Bool { MintCardTransition.isEnabled(in: self) }

    override func layoutSubviews() {
        super.layoutSubviews()
        layoutEffects()
    }

    private func layoutEffects() {
        titleOverlay.frame = buttonFrame
    }

    /// The countdown changed units: `before` and `after` are the words around the time, which turns from `fromTime`
    /// into `toTime`, and may hold line breaks. `fromFrame` and `toFrame` are where the button lays out its title
    /// before and after the change, in the button. In a right-to-left language the new title fades in instead:
    /// characters laid out one by one would lose the order of the digits there.
    func changeStage(before: String, after: String, fromTime: String, toTime: String, from fromFrame: CGRect?, to toFrame: CGRect?) {
        guard areAnimationsOn else { return }
        guard !Language.current.isRtl else {
            fadeInTitle(layOutTitle(before + toTime + after, in: toFrame))
            return
        }
        let from = layOutTitle(before, time: fromTime, after: after, in: fromFrame)
        let to = layOutTitle(before, time: toTime, after: after, in: toFrame)
        guard from.fits, to.fits, from.lineOrigins.count == to.lineOrigins.count, from.words.count == to.words.count else { return }
        clearTitle()
        let now = CACurrentMediaTime()

        // The words slide from where the old time put them to where the new one does
        for (word, start) in zip(to.words, from.words) {
            slide(makeTextLayer(word.text, frame: word.frame), from: start.frame.origin)
        }

        // The old time slides with the words of its line and folds away, and the new one folds in where it lands
        let fold = Self.flipFold
        for (index, character) in from.time.enumerated() {
            let lineShift = CGPoint(x: to.lineOrigins[character.line].x - from.lineOrigins[character.line].x,
                                    y: to.lineOrigins[character.line].y - from.lineOrigins[character.line].y)
            let layer = makeTextLayer(character.text, frame: character.frame.offsetBy(dx: lineShift.x, dy: lineShift.y))
            slide(layer, from: character.frame.origin)
            layer.opacity = 0
            let turn = CABasicAnimation(keyPath: "transform")
            turn.fromValue = Self.flipPerspective
            turn.toValue = CATransform3DRotate(Self.flipPerspective, fold, 1, 0, 0)
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 1
            fade.toValue = 0
            // A group clips its animations rather than scaling them, so each needs the group's duration
            turn.duration = Self.flipOutDuration
            fade.duration = Self.flipOutDuration
            let group = CAAnimationGroup()
            group.animations = [turn, fade]
            group.duration = Self.flipOutDuration
            group.beginTime = now + Double(index) * Self.flipOutStagger
            group.timingFunction = CAMediaTimingFunction(name: .easeIn)
            group.fillMode = .backwards
            layer.add(group, forKey: "flip")
        }
        flipTimeLayers = to.time.enumerated().map { index, character in
            let layer = makeTextLayer(character.text, frame: character.frame)
            let turn = CABasicAnimation(keyPath: "transform")
            turn.fromValue = CATransform3DRotate(Self.flipPerspective, -fold, 1, 0, 0)
            turn.toValue = Self.flipPerspective
            turn.duration = Self.flipInTurn
            turn.timingFunction = CAMediaTimingFunction(name: .easeOut)
            turn.beginTime = now + Self.flipInDelay + Double(index) * Self.flipInStagger
            turn.fillMode = .backwards
            layer.add(turn, forKey: "flip")
            return layer
        }
        let lastTurnEnd = Self.flipInDelay + Double(flipTimeLayers.count - 1) * Self.flipInStagger + Self.flipInTurn
        showTitle(for: max(lastTurnEnd, Self.wordSlideDuration))
    }

    /// Moves `layer` from where its origin was at `origin` to where it lies, as the words slide
    private func slide(_ layer: CALayer, from origin: CGPoint) {
        let offset = CGPoint(x: origin.x - layer.frame.minX, y: origin.y - layer.frame.minY)
        guard offset != .zero else { return }
        let slide = CABasicAnimation(keyPath: "position")
        slide.fromValue = CGPoint(x: layer.position.x + offset.x, y: layer.position.y + offset.y)
        slide.toValue = layer.position
        slide.duration = Self.wordSlideDuration
        slide.timingFunction = CAMediaTimingFunction(controlPoints: 0.3, 0, 0.2, 1)
        layer.add(slide, forKey: "slide")
    }

    /// Keeps the title the overlay draws current as the countdown ticks
    func updateTitle(_ title: String, time: String) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let lines = title.components(separatedBy: "\n")
        if lines.count == lineLayers.count {
            for (layer, line) in zip(lineLayers, lines) { layer.string = line }
        }
        let characters = time.map(String.init)
        if characters.count == flipTimeLayers.count {
            for (layer, character) in zip(flipTimeLayers, characters) { layer.string = character }
        }
        CATransaction.commit()
    }

    /// The new title fades in over where the old one was
    private func fadeInTitle(_ layout: TitleLayout) {
        guard layout.fits else { return }
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0
        fade.toValue = 1
        fade.duration = 0.3
        fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
        for line in makeLineLayers(layout) { line.add(fade, forKey: "fade") }
        showTitle(for: fade.duration)
    }

    /// Draws the whole title in the overlay, a layer per line, in place of anything it drew before
    private func makeLineLayers(_ layout: TitleLayout) -> [CATextLayer] {
        clearTitle()
        lineLayers = layout.words.map { makeTextLayer($0.text, frame: $0.frame) }
        return lineLayers
    }

    /// A part of the title the overlay draws in one layer, on line `line`, in the button's coordinates
    private struct TitlePiece {
        var text: String
        var line: Int
        var frame: CGRect
    }

    private struct TitleLayout {
        /// The words before and after the time, a piece per line
        var words: [TitlePiece]
        /// A piece per character
        var time: [TitlePiece]
        var lineOrigins: [CGPoint]
        /// Whether every line fits the button unwrapped, as the overlay draws it
        var fits: Bool
    }

    /// Lays the title out as the button's label does, so the overlay draws it where the button does: lines split at
    /// its line breaks, one under another, each centred on the centre of `frame`, the label's frame in the button,
    /// with the label's kerning
    private func layOutTitle(_ before: String, time: String = "", after: String = "", in frame: CGRect?) -> TitleLayout {
        let center = frame.map { CGPoint(x: $0.midX, y: $0.midY) } ?? CGPoint(x: titleOverlay.bounds.midX, y: titleOverlay.bounds.midY)
        let attributes: [NSAttributedString.Key: Any] = [.font: titleFont]
        let texts = (before + time + after).components(separatedBy: "\n")
        let lines = texts.map { CTLineCreateWithAttributedString(NSAttributedString(string: $0, attributes: attributes)) }
        let widths = lines.map { CGFloat(CTLineGetTypographicBounds($0, nil, nil, nil) - CTLineGetTrailingWhitespaceWidth($0)) }
        let lineHeight = titleFont.lineHeight
        let top = center.y - CGFloat(lines.count) * lineHeight / 2
        let origins = widths.enumerated().map { index, width in
            CGPoint(x: center.x - width / 2, y: top + CGFloat(index) * lineHeight)
        }
        var words: [TitlePiece] = []
        var timePieces: [TitlePiece] = []
        var lineIndex = 0
        var offset = 0
        func piece(_ text: String) -> TitlePiece {
            let length = (text as NSString).length
            let origin = origins[lineIndex]
            defer { offset += length }
            // A whole line takes the line's frame: carets in a line that mixes directions do not span it
            guard offset > 0 || length != (texts[lineIndex] as NSString).length else {
                return TitlePiece(text: text, line: lineIndex, frame: CGRect(origin: origin, size: CGSize(width: widths[lineIndex], height: lineHeight)))
            }
            let start = CTLineGetOffsetForStringIndex(lines[lineIndex], offset, nil)
            let end = CTLineGetOffsetForStringIndex(lines[lineIndex], offset + length, nil)
            return TitlePiece(text: text, line: lineIndex,
                              frame: CGRect(x: origin.x + min(start, end), y: origin.y, width: abs(end - start), height: lineHeight))
        }
        func addWords(_ text: String) {
            for (index, part) in text.components(separatedBy: "\n").enumerated() {
                if index > 0 {
                    lineIndex += 1
                    offset = 0
                }
                if !part.isEmpty { words.append(piece(part)) }
            }
        }
        addWords(before)
        for character in time { timePieces.append(piece(String(character))) }
        addWords(after)
        return TitleLayout(words: words, time: timePieces, lineOrigins: origins, fits: widths.allSatisfy { $0 <= titleWidth })
    }

    private func makeTextLayer(_ text: String, frame: CGRect) -> CATextLayer {
        let layer = CATextLayer()
        layer.contentsScale = traitCollection.displayScale
        layer.font = titleFont
        layer.fontSize = titleFont.pointSize
        layer.foregroundColor = titleColor.cgColor
        layer.string = text
        // A point wider than the text, so its last glyph is not clipped
        layer.frame = CGRect(x: frame.minX, y: frame.minY, width: frame.width + 1, height: frame.height)
        titleOverlay.layer.addSublayer(layer)
        return layer
    }

    /// The overlay draws the title for `duration`, and the button its own again after it
    private func showTitle(for duration: CFTimeInterval) {
        let until = CACurrentMediaTime() + duration
        titleShownUntil = until
        if !hidesButtonTitle {
            hidesButtonTitle = true
            onTitleHiddenChange?()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + duration) { [weak self] in
            guard let self, titleShownUntil == until else { return }
            clearTitle()
            hidesButtonTitle = false
            onTitleHiddenChange?()
        }
    }

    private func clearTitle() {
        titleOverlay.layer.sublayers?.forEach { $0.removeFromSuperlayer() }
        flipTimeLayers = []
        lineLayers = []
    }

    /// Stops drawing the title at once, and the button shows its own again
    func cancelTitle() {
        titleShownUntil = 0
        clearTitle()
        if hidesButtonTitle {
            hidesButtonTitle = false
            onTitleHiddenChange?()
        }
    }
}
