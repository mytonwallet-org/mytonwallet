import Testing
import UIKit
@testable import GraphKit

@Suite("Line chart time axis")
@MainActor
struct LinesChartHorizontalAxisTests {
    private static let chartWidth: CGFloat = 370
    /// A day of points 10 minutes apart, from 8:50 PM UTC
    private static let axisValues = (0...144).map { Date(timeIntervalSince1970: 1_764_276_600 + TimeInterval($0) * 600) }
    private static let day = CGFloat(axisValues[0].timeIntervalSince1970)...CGFloat(axisValues[144].timeIntervalSince1970)

    private func makeController(timeFormat: String) -> GeneralLinesChartController {
        let collection = ChartsCollection(
            axisValues: Self.axisValues,
            chartValues: [ChartsCollection.Chart(color: .blue, name: "Yes", values: Self.axisValues.map { _ in 0.5 })])
        let controller = GeneralLinesChartController(chartsCollection: collection)
        controller.chartFrame = { CGRect(x: 16, y: 40, width: Self.chartWidth, height: 240) }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = timeFormat
        controller.strings = ChartStrings(
            zoomOut: "", total: "", revenueInTon: "", revenueInStars: "", revenueInUsd: "",
            dateTextFormatter: ChartDateTextFormatter(
                rangeTitle: { _, _ in "" }, singleDate: { _ in "" }, singleDateTime: { _ in "" },
                axisDate: { _ in "" }, axisTime: { formatter.string(from: $0) }))
        return controller
    }

    @Test func twelveHourLabelsAcrossADayStayApart() throws {
        let (_, labels) = try #require(makeController(timeFormat: "h:mm a")
            .horizontalLimitsLabels(horizontalRange: Self.day, scaleType: .day, prevoiusHorizontalStrideInterval: -1))
        #expect(labels.count > 2)
        let pointsPerSecond = Self.chartWidth / Self.day.distance
        for (left, right) in zip(labels, labels.dropFirst()) {
            // A label ends at its time, so the next one starts its own width before its time
            let width = (right.text as NSString).size(withAttributes: [.font: GraphTypography.technicalAxisFont]).width
            let gap = (right.value - left.value) * pointsPerSecond - width
            #expect(gap >= 8, "\(left.text) and \(right.text) are \(gap) pt apart")
        }
    }

    @Test func twentyFourHourLabelsKeepTheirSpacing() throws {
        let (stride, labels) = try #require(makeController(timeFormat: "HH:mm")
            .horizontalLimitsLabels(horizontalRange: Self.day, scaleType: .day, prevoiusHorizontalStrideInterval: -1))
        // Every 16th point, 2 h 40 min apart, as before labels were measured
        #expect(stride == 16)
        #expect(labels.last?.text == "20:50")
        #expect(labels.dropLast().last?.text == "18:10")
    }

    @Test func aLabelThatWouldSpillPastTheEdgeIsLeftOut() {
        let renderer = HorizontalScalesRenderer()
        renderer.setup(horizontalRange: 0...100, animated: false)
        renderer.setup(verticalRange: 0...1, animated: false)
        // Each label ends at its time: "6:50 PM" at x 29 needs more room than the 29 pt left of it
        renderer.setup(labels: [LinesChartLabel(value: 5, text: "6:50 PM"), LinesChartLabel(value: 60, text: "10:50 AM")], animated: false)
        let width = 300
        let height = 100
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        pixels.withUnsafeMutableBytes { bytes in
            let context = CGContext(data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8,
                                    bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
                                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
            context.translateBy(x: 0, y: CGFloat(height))
            context.scaleBy(x: 1, y: -1)
            renderer.render(context: context, bounds: CGRect(x: 0, y: 0, width: width, height: height),
                            chartFrame: CGRect(x: 16, y: 0, width: 268, height: 60))
        }
        func hasInk(columns: Range<Int>) -> Bool {
            (60..<height).contains { y in columns.contains { x in pixels[(y * width + x) * 4 + 3] > 0 } }
        }
        #expect(!hasInk(columns: 0..<30))
        #expect(hasInk(columns: 130..<177))
    }

    @Test func theSameRangeKeepsItsLabels() throws {
        let controller = makeController(timeFormat: "h:mm a")
        let (stride, _) = try #require(controller.horizontalLimitsLabels(
            horizontalRange: Self.day, scaleType: .day, prevoiusHorizontalStrideInterval: -1))
        #expect(controller.horizontalLimitsLabels(horizontalRange: Self.day, scaleType: .day, prevoiusHorizontalStrideInterval: stride) == nil)
    }
}
