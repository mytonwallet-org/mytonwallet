import Testing
import UIKit
@testable import GraphKit

@Suite("Line chart value axis")
@MainActor
struct LinesChartVerticalAxisTests {
    private func makeController(ceiling: CGFloat?) -> GeneralLinesChartController {
        let collection = ChartsCollection(
            axisValues: [Date(timeIntervalSince1970: 0), Date(timeIntervalSince1970: 3600)],
            chartValues: [ChartsCollection.Chart(color: .blue, name: "Yes", values: [0.5, 0.945])])
        let controller = GeneralLinesChartController(chartsCollection: collection)
        controller.chartFrame = { CGRect(x: 16, y: 40, width: 320, height: 240) }
        controller.verticalAxisCeiling = ceiling
        return controller
    }

    @Test func aRangeThatReachesTheCeilingMarksItWithAnUnlabeledLine() {
        let (range, labels) = makeController(ceiling: 1).verticalLimitsLabels(verticalRange: 0...0.945)
        #expect(range == 0...1)
        #expect(labels.map(\.value) == [0, 0.25, 0.5, 0.75, 1])
        #expect(labels.last?.text == "")
        #expect(labels.dropLast().allSatisfy { !$0.text.isEmpty })
    }

    @Test func aStepThatAddsUpJustShortOfTheCeilingStillMarksIt() throws {
        let (_, labels) = makeController(ceiling: 1).verticalLimitsLabels(verticalRange: 0.5...0.97)
        let top = try #require(labels.last)
        #expect(top.text == "")
        #expect(abs(top.value - 1) < 1e-9)
        #expect(labels.count == 6)
    }

    @Test func aRangeBelowTheCeilingGetsNoExtraLine() {
        let (range, labels) = makeController(ceiling: 1).verticalLimitsLabels(verticalRange: 0...0.55)
        #expect(range.upperBound < 1)
        #expect(labels.allSatisfy { $0.value < 0.55 && !$0.text.isEmpty })
    }

    @Test func withoutACeilingTheTopOfTheRangeGetsNoLine() {
        let (range, labels) = makeController(ceiling: nil).verticalLimitsLabels(verticalRange: 0...0.945)
        #expect(range == 0...1)
        #expect(labels.map(\.value) == [0, 0.25, 0.5, 0.75])
    }
}
