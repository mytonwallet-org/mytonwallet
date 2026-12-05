import Foundation
#if os(macOS)
import Cocoa
#else
import UIKit
#endif

/// A label at the end of each line, such as a team's code and its chance, on a pill of the line's color above the line's
/// last point. Labels that would overlap are pushed apart, and all of them stay inside the plot.
class LineEndLabelsRenderer: BaseChartRenderer {
    struct Label {
        /// The line's last point, in chart values
        var point: CGPoint
        var text: String
        var color: GColor
    }

    var labels: [Label] = [] {
        willSet {
            if alphaAnimators.count != newValue.count {
                alphaAnimators = newValue.map { _ in AnimationController<CGFloat>(current: 1.0, refreshClosure: refreshClosure) }
            }
        }
        didSet {
            setNeedsDisplay()
        }
    }
    private var alphaAnimators: [AnimationController<CGFloat>] = []
    var font: NSFont = GraphTypography.technicalCaptionBoldFont
    var textColor: GColor = .white
    private let padding = CGSize(width: 6, height: 3)
    /// Between a label and the point it names, and between two labels
    private let gap: CGFloat = 4

    func setLineVisible(_ isVisible: Bool, at index: Int, animated: Bool) {
        if alphaAnimators.count > index {
            alphaAnimators[index].animate(to: isVisible ? 1 : 0, duration: animated ? .defaultDuration : 0)
        }
    }

    override func render(context: CGContext, bounds: CGRect, chartFrame: CGRect) {
        guard isEnabled, verticalRange.current.distance > 0, horizontalRange.current.distance > 0 else { return }
        let generalAlpha = chartAlphaAnimator.current
        guard generalAlpha > 0 else { return }

        struct Placed {
            var frame: CGRect
            let text: (TextLayout, TextRenderer)
            let color: GColor
            let alpha: CGFloat
        }
        var placed: [Placed] = []
        for (index, label) in labels.enumerated() {
            let alpha = alphaAnimators[index].current * generalAlpha
            guard alpha > 0, !label.text.isEmpty else { continue }
            let x = transform(toChartCoordinateHorizontal: label.point.x, chartFrame: chartFrame)
            // A line whose end is out of view has nothing to name
            guard x >= chartFrame.minX, x <= chartFrame.maxX + 1 else { continue }
            let y = transform(toChartCoordinateVertical: label.point.y, chartFrame: chartFrame)
            let text = TextRenderer.layoutText(NSAttributedString(string: label.text, attributes: [.font: font, .foregroundColor: textColor]), bounds.size)
            let size = CGSize(width: ceil(text.0.size.width) + padding.width * 2, height: ceil(text.0.size.height) + padding.height * 2)
            let frame = CGRect(x: min(x, chartFrame.maxX) - size.width, y: y - gap - size.height, width: size.width, height: size.height)
            placed.append(Placed(frame: frame, text: text, color: label.color, alpha: alpha))
        }
        guard !placed.isEmpty else { return }

        // Each label starts inside the plot; top to bottom each clears the one above it, then bottom to top each clears the
        // one below it, so a label pushed past the bottom moves only as far up as it must
        for index in placed.indices {
            placed[index].frame.origin.y = min(max(placed[index].frame.minY, chartFrame.minY), chartFrame.maxY - placed[index].frame.height)
        }
        placed.sort { $0.frame.minY < $1.frame.minY }
        for index in placed.indices.dropFirst() where placed[index].frame.minY < placed[index - 1].frame.maxY + gap {
            placed[index].frame.origin.y = placed[index - 1].frame.maxY + gap
        }
        if let last = placed.indices.last, placed[last].frame.maxY > chartFrame.maxY {
            placed[last].frame.origin.y = chartFrame.maxY - placed[last].frame.height
            for index in placed.indices.dropLast().reversed() where placed[index].frame.maxY > placed[index + 1].frame.minY - gap {
                placed[index].frame.origin.y = placed[index + 1].frame.minY - gap - placed[index].frame.height
            }
        }

        for item in placed {
            context.saveGState()
            context.setAlpha(item.alpha)
            context.setFillColor(item.color.cgColor)
            context.addPath(CGPath(roundedRect: item.frame, cornerWidth: item.frame.height / 2, cornerHeight: item.frame.height / 2, transform: nil))
            context.fillPath()
            let textRect = CGRect(x: item.frame.minX + padding.width, y: item.frame.minY + padding.height,
                                  width: item.frame.width - padding.width * 2, height: item.frame.height - padding.height * 2)
            item.text.1.draw(textRect, in: context, backingScaleFactor: deviceScale)
            context.restoreGState()
        }
    }
}
