import UIKit

public struct CompactLineChartPoint: Equatable, Sendable {
    public let timestamp: TimeInterval
    public let value: Double

    public init(timestamp: TimeInterval, value: Double) {
        self.timestamp = timestamp
        self.value = value
    }
}

public struct CompactLineChartSelection: Equatable, Sendable {
    public let point: CompactLineChartPoint
    public let index: Int

    public init(point: CompactLineChartPoint, index: Int) {
        self.point = point
        self.index = index
    }
}

public struct CompactLineChartMarker {
    /// Unix seconds, as the points
    public let timestamp: TimeInterval
    public let value: Double
    public let image: UIImage
    public let color: UIColor
    public let details: CompactLineChartMarkerDetails?

    public init(timestamp: TimeInterval, value: Double, image: UIImage, color: UIColor,
                details: CompactLineChartMarkerDetails? = nil) {
        self.timestamp = timestamp
        self.value = value
        self.image = image
        self.color = color
        self.details = details
    }
}

/// A row of the popup that a touch next to the marker opens
public struct CompactLineChartMarkerDetails {
    /// Heads the popup when the marker is alone in it, and stands under `title` otherwise
    public let time: String
    public let title: String
    public let value: String
    public let valueColor: UIColor

    public init(time: String, title: String, value: String, valueColor: UIColor) {
        self.time = time
        self.title = title
        self.value = value
        self.valueColor = valueColor
    }
}

public struct CompactLineChartLevel {
    public let value: Double
    public let label: String
    public let color: UIColor
    public let labelBackgroundColor: UIColor

    public init(value: Double, label: String, color: UIColor, labelBackgroundColor: UIColor) {
        self.value = value
        self.label = label
        self.color = color
        self.labelBackgroundColor = labelBackgroundColor
    }
}

public struct CompactLineChartStyle {
    public var lineColor: UIColor
    public var backgroundColor: UIColor
    public var rangeTintColor: UIColor
    public var rangeCropImage: UIImage?
    public var fillTopAlpha: CGFloat
    public var fillOpacity: CGFloat
    public var lineAlphaAfterSelection: CGFloat

    public init(
        lineColor: UIColor,
        backgroundColor: UIColor,
        rangeTintColor: UIColor,
        rangeCropImage: UIImage?,
        fillTopAlpha: CGFloat = 0.2,
        fillOpacity: CGFloat = 1,
        lineAlphaAfterSelection: CGFloat = 0.25
    ) {
        self.lineColor = lineColor
        self.backgroundColor = backgroundColor
        self.rangeTintColor = rangeTintColor
        self.rangeCropImage = rangeCropImage
        self.fillTopAlpha = fillTopAlpha
        self.fillOpacity = fillOpacity
        self.lineAlphaAfterSelection = lineAlphaAfterSelection
    }
}

public final class CompactLineChartView: UIView {
    fileprivate let chartView = ChartView()
    fileprivate var colorAppearanceDidChange: (() -> Void)?

    override public init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        chartView.chartInsets = .zero
        addSubview(chartView)
        if #available(iOS 17.0, *) {
            registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in
                self.colorAppearanceDidChange?()
            }
        }
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        chartView.frame = bounds
    }

    public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)

        guard #unavailable(iOS 17.0),
              traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) else {
            return
        }
        colorAppearanceDidChange?()
    }

    public func snapshotFrame(padding: CGFloat = 0) -> CGRect {
        layoutIfNeeded()
        return chartView.chartFrame.insetBy(dx: -padding, dy: -padding)
    }

    public func snapshotImage(padding: CGFloat = 0) -> UIImage {
        let originalAlpha = alpha
        let originalIsHidden = isHidden
        alpha = 1
        isHidden = false
        defer {
            alpha = originalAlpha
            isHidden = originalIsHidden
        }

        layoutIfNeeded()
        chartView.setNeedsDisplay()
        chartView.layer.displayIfNeeded()

        let imageBounds = snapshotFrame(padding: padding)
        guard imageBounds.width > 0, imageBounds.height > 0 else { return UIImage() }
        return UIGraphicsImageRenderer(bounds: imageBounds).image { context in
            layer.render(in: context.cgContext)
        }
    }
}

public final class CompactLineChartRangeView: UIView {
    fileprivate let rangeView = RangeChartView()
    private let horizontalInteractionBlocker = HorizontalInteractionBlockerGestureRecognizer()

    public var horizontalInteractionBlockingGestureRecognizer: UIGestureRecognizer {
        horizontalInteractionBlocker
    }

    override public init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        addSubview(rangeView)
        horizontalInteractionBlocker.shouldBlockTouch = { [weak self] point in
            guard let self else { return false }
            return self.rangeView.isEnabled && self.bounds.contains(point)
        }
        addGestureRecognizer(horizontalInteractionBlocker)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        rangeView.frame = bounds
    }

    public func setRange(_ range: ClosedRange<CGFloat>, animated: Bool) {
        rangeView.setRange(range, animated: animated)
    }
}

private final class CompactLineSelectionRenderer: BaseChartRenderer {
    var coordinate: CGPoint? {
        didSet { setNeedsDisplay() }
    }
    var color: UIColor = .tintColor {
        didSet { setNeedsDisplay() }
    }
    var backgroundColor: UIColor = .systemBackground {
        didSet { setNeedsDisplay() }
    }

    override func render(context: CGContext, bounds: CGRect, chartFrame: CGRect) {
        guard isEnabled, let coordinate else { return }
        let chartAlpha = chartAlphaAnimator.current
        guard chartAlpha > 0 else { return }
        let point = transform(toChartCoordinate: coordinate, chartFrame: chartFrame)

        context.saveGState()
        context.setAlpha(chartAlpha)
        defer { context.restoreGState() }

        if point.x < chartFrame.maxX - 0.5 {
            context.saveGState()
            context.setLineWidth(1)
            context.setLineDash(phase: 0, lengths: [5, 3])
            context.move(to: point)
            context.addLine(to: CGPoint(x: point.x, y: chartFrame.minY + 8))
            context.move(to: point)
            context.addLine(to: CGPoint(x: point.x, y: chartFrame.maxY - 8))
            context.replacePathWithStrokedPath()
            context.clip()

            let colors = [color.cgColor, color.withAlphaComponent(0).cgColor] as CFArray
            if let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1]) {
                context.drawLinearGradient(
                    gradient,
                    start: point,
                    end: CGPoint(x: point.x, y: chartFrame.minY),
                    options: []
                )
                context.drawLinearGradient(
                    gradient,
                    start: point,
                    end: CGPoint(x: point.x, y: chartFrame.maxY),
                    options: []
                )
            }
            context.restoreGState()
        }

        context.setFillColor(backgroundColor.cgColor)
        context.fillEllipse(in: CGRect(x: point.x - 4, y: point.y - 4, width: 8, height: 8))
        context.setFillColor(color.cgColor)
        context.fillEllipse(in: CGRect(x: point.x - 3, y: point.y - 3, width: 6, height: 6))
    }
}

private final class CompactLineAnnotationRenderer: BaseChartRenderer {
    enum Layer {
        case lines
        case labelsAndMarkers
    }

    private enum PinnedDirection {
        case up
        case down
    }

    private struct PlacedLevel {
        let level: CompactLineChartLevel
        let lineY: CGFloat?
        let labelY: CGFloat
        let pinnedDirection: PinnedDirection?
    }

    private static let markerRadius: CGFloat = 8
    private static let markerRingWidth: CGFloat = 2
    private static let markerGlyphSize: CGFloat = 13
    private static let labelHeight: CGFloat = 16
    private static let labelSpacing: CGFloat = 18
    private static let labelInset: CGFloat = 16
    private static let labelPadding: CGFloat = 6
    private static let labelFont = UIFont.systemFont(ofSize: 11, weight: .semibold)

    let layer: Layer
    /// Oldest first, so a later trade draws over an earlier one at the same place
    var markers: [CompactLineChartMarker] = [] {
        didSet { setNeedsDisplay() }
    }
    var levels: [CompactLineChartLevel] = [] {
        didSet { setNeedsDisplay() }
    }
    var selectedX: CGFloat? {
        didSet { setNeedsDisplay() }
    }
    var backgroundColor: UIColor = .systemBackground {
        didSet { setNeedsDisplay() }
    }
    var dimmedAlpha: CGFloat = 0.25 {
        didSet { setNeedsDisplay() }
    }

    init(layer: Layer) {
        self.layer = layer
        super.init()
    }

    override func render(context: CGContext, bounds: CGRect, chartFrame: CGRect) {
        guard isEnabled, verticalRange.current.distance > 0, horizontalRange.current.distance > 0 else { return }
        let chartAlpha = chartAlphaAnimator.current
        guard chartAlpha > 0 else { return }

        context.saveGState()
        UIGraphicsPushContext(context)
        defer {
            UIGraphicsPopContext()
            context.restoreGState()
        }
        context.setAlpha(chartAlpha)

        let placedLevels = placeLevels(chartFrame: chartFrame)
        switch layer {
        case .lines:
            renderLines(placedLevels, context: context, chartFrame: chartFrame)
        case .labelsAndMarkers:
            renderLabels(placedLevels, chartFrame: chartFrame)
            renderMarkers(context: context, bounds: bounds, chartFrame: chartFrame, chartAlpha: chartAlpha)
        }
    }

    private func placeLevels(chartFrame: CGRect) -> [PlacedLevel] {
        let range = verticalRange.current
        let middle = (range.lowerBound + range.upperBound) / 2
        let byDistance = levels.sorted { abs(CGFloat($0.value) - middle) > abs(CGFloat($1.value) - middle) }
        var placed: [PlacedLevel] = []
        for level in byDistance {
            let value = CGFloat(level.value)
            let pinnedDirection: PinnedDirection? = value > range.upperBound ? .up : (value < range.lowerBound ? .down : nil)
            let clampedY = transform(
                toChartCoordinateVertical: min(max(value, range.lowerBound), range.upperBound),
                chartFrame: chartFrame
            )
            var labelY = clampedY
            for other in placed where abs(other.labelY - labelY) < Self.labelSpacing {
                labelY = labelY > chartFrame.midY ? other.labelY - Self.labelSpacing : other.labelY + Self.labelSpacing
            }
            placed.append(PlacedLevel(
                level: level,
                lineY: pinnedDirection == nil ? clampedY : nil,
                labelY: labelY,
                pinnedDirection: pinnedDirection
            ))
        }
        return placed.reversed()
    }

    private func renderLines(_ placedLevels: [PlacedLevel], context: CGContext, chartFrame: CGRect) {
        context.setLineWidth(1)
        context.setLineDash(phase: 0, lengths: [4, 4])
        for placed in placedLevels {
            guard let lineY = placed.lineY else { continue }
            context.setStrokeColor(placed.level.color.cgColor)
            context.move(to: CGPoint(x: chartFrame.minX, y: lineY))
            context.addLine(to: CGPoint(x: chartFrame.maxX, y: lineY))
            context.strokePath()
        }
    }

    private func renderLabels(_ placedLevels: [PlacedLevel], chartFrame: CGRect) {
        for placed in placedLevels {
            let text = NSAttributedString(string: placed.level.label, attributes: [
                .font: Self.labelFont,
                .foregroundColor: placed.level.color,
            ])
            let textSize = text.size()
            let chevron = placed.pinnedDirection.flatMap { direction in
                UIImage(
                    systemName: direction == .up ? "chevron.up" : "chevron.down",
                    withConfiguration: UIImage.SymbolConfiguration(pointSize: 8, weight: .bold)
                )?.withTintColor(placed.level.color, renderingMode: .alwaysOriginal)
            }
            let chevronWidth = chevron.map { $0.size.width + 2 } ?? 0
            let rect = CGRect(
                x: chartFrame.minX + Self.labelInset,
                y: placed.labelY - Self.labelHeight / 2,
                width: ceil(textSize.width) + chevronWidth + Self.labelPadding * 2,
                height: Self.labelHeight
            )
            let path = UIBezierPath(roundedRect: rect, cornerRadius: Self.labelHeight / 2)
            backgroundColor.setFill()
            path.fill()
            placed.level.labelBackgroundColor.setFill()
            path.fill()

            var textX = rect.minX + Self.labelPadding
            if let chevron {
                chevron.draw(at: CGPoint(x: textX, y: rect.midY - chevron.size.height / 2))
                textX += chevronWidth
            }
            text.draw(at: CGPoint(x: textX, y: rect.midY - textSize.height / 2))
        }
    }

    private func renderMarkers(context: CGContext, bounds: CGRect, chartFrame: CGRect, chartAlpha: CGFloat) {
        let ringRadius = Self.markerRadius + Self.markerRingWidth
        for marker in markers {
            let x = CGFloat(marker.timestamp)
            var center = transform(toChartCoordinate: CGPoint(x: x, y: CGFloat(marker.value)), chartFrame: chartFrame)
            center.x = min(max(center.x, bounds.minX + ringRadius), bounds.maxX - ringRadius)
            let isDimmed = selectedX.map { x > $0 } ?? false
            context.setAlpha(isDimmed ? chartAlpha * dimmedAlpha : chartAlpha)

            backgroundColor.setFill()
            context.fillEllipse(in: CGRect(x: center.x - ringRadius, y: center.y - ringRadius,
                                           width: ringRadius * 2, height: ringRadius * 2))
            marker.color.setFill()
            context.fillEllipse(in: CGRect(x: center.x - Self.markerRadius, y: center.y - Self.markerRadius,
                                           width: Self.markerRadius * 2, height: Self.markerRadius * 2))

            let imageSize = marker.image.size
            let scale = Self.markerGlyphSize / max(imageSize.width, imageSize.height, 1)
            let glyphSize = CGSize(width: imageSize.width * scale, height: imageSize.height * scale)
            marker.image.withTintColor(.white, renderingMode: .alwaysOriginal).draw(in: CGRect(
                x: center.x - glyphSize.width / 2,
                y: center.y - glyphSize.height / 2,
                width: glyphSize.width,
                height: glyphSize.height
            ))
        }
        context.setAlpha(chartAlpha)
    }
}

@MainActor
public final class CompactLineChart {
    public let mainView = CompactLineChartView()
    public let previewView = CompactLineChartView()
    public let rangeView = CompactLineChartRangeView()

    public var selectionDidChange: ((CompactLineChartSelection?) -> Void)?
    public var rangeDidChange: ((ClosedRange<CGFloat>) -> Void)?

    private let mainRenderer = LinesChartRenderer()
    private let previewRenderer = LinesChartRenderer()
    private let rangeRenderer = LinesChartRenderer()
    private let selectionRenderer = CompactLineSelectionRenderer()
    private let levelLineRenderer = CompactLineAnnotationRenderer(layer: .lines)
    private let annotationRenderer = CompactLineAnnotationRenderer(layer: .labelsAndMarkers)
    private let feedbackGenerator = UISelectionFeedbackGenerator()
    private var points: [CompactLineChartPoint] = []
    private var markers: [CompactLineChartMarker] = []
    private var previewPoints: [CompactLineChartPoint] = []
    private var selectedRange: ClosedRange<CGFloat> = 0...1
    private var visibleIndices: ClosedRange<Int> = 0...0
    private var selectedIndex: Int?
    private var isShowingDetails = false
    private var style: CompactLineChartStyle?
    private var dimmedBefore: TimeInterval?
    private let dimmedAlpha: CGFloat = 0.4
    private static let markerHitRadius: CGFloat = 10
    private static let maxDetailedMarkers = 3

    public init() {
        mainRenderer.lineWidth = 2
        mainRenderer.interpolation = .cubicBezier
        mainRenderer.optimizationLevel = BaseConstants.linesChartOptimizationLevel
        previewRenderer.lineWidth = 1
        previewRenderer.interpolation = .cubicBezier
        previewRenderer.optimizationLevel = BaseConstants.previewLinesChartOptimizationLevel
        rangeRenderer.lineWidth = 1
        rangeRenderer.interpolation = .cubicBezier
        rangeRenderer.optimizationLevel = BaseConstants.previewLinesChartOptimizationLevel

        mainView.chartView.chartInsets = UIEdgeInsets(top: 10, left: 0, bottom: 10, right: 4)
        mainView.chartView.renderers = [levelLineRenderer, mainRenderer, selectionRenderer, annotationRenderer]
        previewView.chartView.chartInsets = UIEdgeInsets(top: 10, left: 10, bottom: 10, right: 10)
        previewView.chartView.renderers = [previewRenderer]
        previewView.isUserInteractionEnabled = false
        rangeView.rangeView.chartView.renderers = [rangeRenderer]
        rangeView.rangeView.chartView.chartInsets = UIEdgeInsets(top: 2, left: 10, bottom: 2, right: 10)
        rangeView.rangeView.minimumRangeDistance = 0.05

        mainView.colorAppearanceDidChange = { [weak self] in
            self?.refreshStyle()
        }

        mainView.chartView.minimumPressDuration = 0
        mainView.chartView.userDidSelectCoordinateClosure = { [weak self] point in
            self?.select(at: point.x)
        }
        mainView.chartView.userDidDeselectCoordinateClosure = { [weak self] in
            self?.finishSelection()
        }
        rangeView.rangeView.rangeDidChangeClosure = { [weak self] range in
            guard let self else { return }
            self.setRange(range, animated: false, updateRangeView: false)
            self.rangeDidChange?(range)
        }
    }

    /// Points earlier than `dimmedBefore` are drawn translucent, up to the first point at or after it.
    public func setData(
        _ points: [CompactLineChartPoint],
        previewPoints: [CompactLineChartPoint]? = nil,
        dimmedBefore: TimeInterval? = nil
    ) {
        self.dimmedBefore = dimmedBefore
        self.points = points
            .filter { $0.timestamp.isFinite && $0.value.isFinite }
            .sorted { $0.timestamp < $1.timestamp }
        self.previewPoints = (previewPoints ?? points)
            .filter { $0.timestamp.isFinite && $0.value.isFinite }
            .sorted { $0.timestamp < $1.timestamp }
        selectedRange = 0...1
        rangeView.setRange(selectedRange, animated: false)

        let lineColor = style?.lineColor ?? .tintColor
        mainRenderer.setLines(lines: makeLines(self.points, color: lineColor), animated: false)
        let previewLines = makeLines(self.previewPoints, color: lineColor)
        previewRenderer.setLines(lines: previewLines, animated: false)
        rangeRenderer.setLines(lines: previewLines, animated: false)
        levelLineRenderer.isEnabled = !self.points.isEmpty
        annotationRenderer.isEnabled = !self.points.isEmpty

        guard !self.points.isEmpty else {
            visibleIndices = 0...0
            setup(renderers: [mainRenderer, previewRenderer, rangeRenderer, selectionRenderer, levelLineRenderer, annotationRenderer],
                  horizontalRange: 0...1, verticalRange: 0...1)
            selectionRenderer.coordinate = nil
            selectedIndex = nil
            isShowingDetails = false
            return
        }

        let totalHorizontalRange = previewHorizontalRange()
        let totalVerticalRange = previewVerticalRange()
        for renderer in [previewRenderer, rangeRenderer] {
            renderer.setup(horizontalRange: totalHorizontalRange, animated: false)
            renderer.setup(verticalRange: totalVerticalRange, animated: false)
        }
        setRange(selectedRange, animated: false, updateRangeView: false)
    }

    public func setRange(_ range: ClosedRange<CGFloat>, animated: Bool) {
        setRange(range, animated: animated, updateRangeView: true)
    }

    public func setAnnotations(markers: [CompactLineChartMarker], levels: [CompactLineChartLevel]) {
        self.markers = markers
        levelLineRenderer.levels = levels
        annotationRenderer.levels = levels
        guard !points.isEmpty else { return }
        annotationRenderer.markers = visibleMarkers(for: visibleIndices)
        setup(renderers: [mainRenderer, selectionRenderer, levelLineRenderer, annotationRenderer],
              horizontalRange: horizontalRange(for: visibleIndices), verticalRange: verticalRange(for: visibleIndices))
        if isShowingDetails, let selectedIndex, points.indices.contains(selectedIndex) {
            let point = points[selectedIndex]
            showDetails(of: self.markers(near: point), at: point)
        }
    }

    public func apply(style: CompactLineChartStyle) {
        self.style = style
        refreshStyle()
    }

    private func refreshStyle() {
        guard let style else { return }
        let resolvedLineColor = style.lineColor.resolvedColor(with: mainView.traitCollection)
        let resolvedBackgroundColor = style.backgroundColor.resolvedColor(with: mainView.traitCollection)
        let fillGradient = LinesChartRenderer.FillGradient(
            top: resolvedLineColor.withAlphaComponent(style.fillTopAlpha * style.fillOpacity),
            bottom: resolvedLineColor.withAlphaComponent(0),
            locationRange: 0.4...1
        )

        mainRenderer.fillGradient = fillGradient
        mainRenderer.lineAlphaAfterSelection = style.lineAlphaAfterSelection
        previewRenderer.fillGradient = fillGradient
        rangeRenderer.fillGradient = fillGradient
        selectionRenderer.color = resolvedLineColor
        selectionRenderer.backgroundColor = resolvedBackgroundColor
        annotationRenderer.backgroundColor = resolvedBackgroundColor
        annotationRenderer.dimmedAlpha = style.lineAlphaAfterSelection

        if !points.isEmpty {
            let mainLines = makeLines(visibleIndices.map { points[$0] }, color: resolvedLineColor)
            let previewLines = makeLines(previewPoints, color: resolvedLineColor)
            mainRenderer.setLines(lines: mainLines, animated: false)
            previewRenderer.setLines(lines: previewLines, animated: false)
            rangeRenderer.setLines(lines: previewLines, animated: false)
        }

        let detailsTheme = ChartTheme.extractedTheme(for: mainView.traitCollection.userInterfaceStyle)
        let theme = ChartTheme(
            chartTitleColor: resolvedLineColor,
            actionButtonColor: resolvedLineColor,
            chartBackgroundColor: resolvedBackgroundColor,
            chartLabelsColor: resolvedLineColor,
            chartHelperLinesColor: .clear,
            chartStrongLinesColor: .clear,
            barChartStrongLinesColor: .clear,
            chartDetailsTextColor: detailsTheme.chartDetailsTextColor,
            chartDetailsArrowColor: detailsTheme.chartDetailsArrowColor,
            chartDetailsViewColor: resolvedBackgroundColor,
            rangeViewFrameColor: .clear,
            rangeViewTintColor: style.rangeTintColor,
            rangeViewMarkerColor: resolvedBackgroundColor,
            rangeCropImage: style.rangeCropImage
        )
        rangeView.rangeView.apply(theme: theme, strings: .defaultStrings, animated: false)
        mainView.chartView.loadDetailsViewIfNeeded()
        mainView.chartView.apply(theme: theme, strings: .defaultStrings, animated: false)
    }

    private func setRange(_ range: ClosedRange<CGFloat>, animated: Bool, updateRangeView: Bool) {
        selectedRange = max(0, min(range.lowerBound, 1))...max(0, min(range.upperBound, 1))
        if updateRangeView {
            rangeView.setRange(selectedRange, animated: animated)
        }
        guard !points.isEmpty else { return }

        let segmentsCount = CGFloat(points.count - 1)
        let lowerIndex = max(0, min(points.count - 1, Int(floor(selectedRange.lowerBound * segmentsCount))))
        let upperIndex = max(lowerIndex, min(points.count - 1, Int(ceil(selectedRange.upperBound * segmentsCount))))
        visibleIndices = lowerIndex...upperIndex
        annotationRenderer.markers = visibleMarkers(for: visibleIndices)

        let horizontalRange = horizontalRange(for: visibleIndices)
        let verticalRange = verticalRange(for: visibleIndices)
        mainRenderer.setLines(lines: makeLines(visibleIndices.map { points[$0] }, color: resolvedLineColor), animated: false)
        setup(renderers: [mainRenderer, selectionRenderer, levelLineRenderer, annotationRenderer],
              horizontalRange: horizontalRange, verticalRange: verticalRange, animated: animated)
        select(index: upperIndex, notifies: false)
        selectionDidChange?(nil)
    }

    private func select(at horizontalFraction: CGFloat) {
        guard !points.isEmpty else { return }
        let horizontalRange = mainRenderer.horizontalRange.current
        let targetTimestamp = horizontalRange.lowerBound + horizontalRange.distance * max(0, min(horizontalFraction, 1))
        let closestIndex = visibleIndices.min { lhs, rhs in
            abs(points[lhs].timestamp - targetTimestamp) < abs(points[rhs].timestamp - targetTimestamp)
        } ?? visibleIndices.upperBound
        select(index: closestIndex, notifies: true)
    }

    private func select(index: Int, notifies: Bool) {
        guard points.indices.contains(index) else { return }
        if notifies, selectedIndex != index {
            feedbackGenerator.selectionChanged()
        }
        selectedIndex = index
        isShowingDetails = notifies
        let point = points[index]
        let detailedMarkers = notifies ? markers(near: point) : []
        selectionRenderer.color = isDimmed(point) ? resolvedLineColor.withAlphaComponent(dimmedAlpha) : resolvedLineColor
        mainRenderer.selectedX = point.timestamp
        annotationRenderer.selectedX = CGFloat(max(point.timestamp, detailedMarkers.map(\.timestamp).max() ?? point.timestamp))
        selectionRenderer.coordinate = CGPoint(x: point.timestamp, y: point.value)
        showDetails(of: detailedMarkers, at: point)
        if notifies {
            selectionDidChange?(CompactLineChartSelection(point: point, index: index))
        }
    }

    private func markers(near point: CompactLineChartPoint) -> [CompactLineChartMarker] {
        guard mainRenderer.horizontalRange.current.distance > 0 else { return [] }
        let chartFrame = mainView.chartView.chartFrame
        let pointX = mainRenderer.transform(toChartCoordinateHorizontal: CGFloat(point.timestamp), chartFrame: chartFrame)
        let radius = max(Self.markerHitRadius, chartFrame.width / CGFloat(max(1, visibleIndices.count - 1)) / 2)
        func distance(_ marker: CompactLineChartMarker) -> CGFloat {
            abs(mainRenderer.transform(toChartCoordinateHorizontal: CGFloat(marker.timestamp), chartFrame: chartFrame) - pointX)
        }
        return annotationRenderer.markers.enumerated()
            .filter { $0.element.details != nil && distance($0.element) <= radius }
            .sorted { lhs, rhs in
                let lhsDistance = distance(lhs.element), rhsDistance = distance(rhs.element)
                return lhsDistance == rhsDistance ? lhs.offset > rhs.offset : lhsDistance < rhsDistance
            }
            .map(\.element)
    }

    private func showDetails(of markers: [CompactLineChartMarker], at point: CompactLineChartPoint) {
        let chartView = mainView.chartView
        let shownDetails = markers.prefix(Self.maxDetailedMarkers).sorted { $0.timestamp > $1.timestamp }.compactMap(\.details)
        guard let newest = shownDetails.first else {
            chartView.setDetailsChartVisible(false, animated: true)
            return
        }
        let isSingle = shownDetails.count == 1
        var rows = shownDetails.enumerated().map { index, details in
            ChartDetailsViewModel.Value(id: "\(index)", prefix: nil, title: details.title, value: details.value,
                                        color: details.valueColor, visible: true,
                                        subtitle: isSingle ? nil : details.time)
        }
        if markers.count > shownDetails.count {
            rows.append(.init(id: "more", prefix: nil, title: "+\(markers.count - shownDetails.count)", value: "",
                              color: .clear, visible: true))
        }
        chartView.setDetailsViewModel(viewModel: ChartDetailsViewModel(
            title: isSingle ? newest.time : "", showArrow: false, showPrefixes: false, isLoading: false,
            values: rows, totalValue: nil, tapAction: nil, hideAction: nil
        ), animated: false)
        chartView.detailsViewPosition = mainRenderer.transform(
            toChartCoordinateHorizontal: CGFloat(point.timestamp), chartFrame: chartView.chartFrame
        )
        chartView.setDetailsChartVisible(true, animated: true)
    }

    private func finishSelection() {
        guard !points.isEmpty else { return }
        select(index: visibleIndices.upperBound, notifies: false)
        selectionDidChange?(nil)
    }

    private func horizontalRange<C: BidirectionalCollection>(for indices: C) -> ClosedRange<CGFloat> where C.Element == Int {
        horizontalRange(
            lower: indices.first.map { points[$0].timestamp },
            upper: indices.last.map { points[$0].timestamp }
        )
    }

    private func verticalRange<C: BidirectionalCollection>(for indices: C) -> ClosedRange<CGFloat> where C.Element == Int {
        let markerValues = visibleMarkers(for: indices).map { CGFloat($0.value) }
        return paddedRange(values: indices.map { CGFloat(points[$0].value) } + markerValues)
    }

    private func visibleMarkers<C: BidirectionalCollection>(for indices: C) -> [CompactLineChartMarker] where C.Element == Int {
        guard let first = indices.first, let last = indices.last else { return [] }
        let lowerBound = points[first].timestamp
        let lastTimestamp = points[last].timestamp
        let upperBound = last == points.count - 1 ? TimeInterval.infinity : lastTimestamp
        return markers
            .filter { (lowerBound...upperBound).contains($0.timestamp) }
            .sorted { $0.timestamp < $1.timestamp }
            .map {
                CompactLineChartMarker(timestamp: min($0.timestamp, lastTimestamp), value: $0.value, image: $0.image,
                                       color: $0.color, details: $0.details)
            }
    }

    private func previewHorizontalRange() -> ClosedRange<CGFloat> {
        horizontalRange(lower: previewPoints.first?.timestamp, upper: previewPoints.last?.timestamp)
    }

    private func previewVerticalRange() -> ClosedRange<CGFloat> {
        paddedRange(values: previewPoints.map { CGFloat($0.value) })
    }

    private func horizontalRange(lower: TimeInterval?, upper: TimeInterval?) -> ClosedRange<CGFloat> {
        guard let lower, let upper else { return 0...1 }
        let lowerValue = CGFloat(lower)
        let upperValue = CGFloat(upper)
        return lowerValue == upperValue ? lowerValue...(lowerValue + 1) : lowerValue...upperValue
    }

    private func paddedRange(values: [CGFloat]) -> ClosedRange<CGFloat> {
        guard let lower = values.min(), let upper = values.max() else { return 0...1 }
        let padding = lower == upper ? max(abs(lower) * 0.1, 1) : (upper - lower) * 0.1
        return (lower - padding)...(upper + padding)
    }

    private func isDimmed(_ point: CompactLineChartPoint) -> Bool {
        dimmedBefore.map { point.timestamp < $0 } ?? false
    }

    private func makeLines(_ points: [CompactLineChartPoint], color: UIColor) -> [LinesChartRenderer.LineData] {
        let chartPoints = points.map { CGPoint(x: $0.timestamp, y: $0.value) }
        guard let dimmedBefore, chartPoints.first.map({ $0.x < dimmedBefore }) == true else {
            return [LinesChartRenderer.LineData(color: color, points: chartPoints)]
        }
        guard let firstRegularIndex = chartPoints.firstIndex(where: { $0.x >= dimmedBefore }) else {
            return [LinesChartRenderer.LineData(color: color, points: chartPoints, alpha: dimmedAlpha)]
        }
        // The translucent line ends on the first regular point, so the two lines join without a gap
        return [
            LinesChartRenderer.LineData(color: color, points: Array(chartPoints[...firstRegularIndex]), alpha: dimmedAlpha),
            LinesChartRenderer.LineData(color: color, points: Array(chartPoints[firstRegularIndex...])),
        ]
    }

    private var resolvedLineColor: UIColor {
        (style?.lineColor ?? .tintColor).resolvedColor(with: mainView.traitCollection)
    }

    private func setup(
        renderers: [BaseChartRenderer],
        horizontalRange: ClosedRange<CGFloat>,
        verticalRange: ClosedRange<CGFloat>,
        animated: Bool = false
    ) {
        for renderer in renderers {
            renderer.setup(horizontalRange: horizontalRange, animated: animated)
            renderer.setup(verticalRange: verticalRange, animated: animated)
        }
    }
}
