import Testing
import UIKit
@testable import GraphKit

@Suite("Chart line toggles layout")
@MainActor
struct ChartVisibilityLayoutTests {
    private let frame = CGRect(x: 0, y: 0, width: 370, height: 1000)

    private func makeItems(_ titles: [String]) -> [ChartVisibilityItem] {
        titles.map { ChartVisibilityItem(title: $0, color: .red) }
    }

    private var longItems: [ChartVisibilityItem] {
        makeItems(["Zohran Mamdani", "Pope Leo XIV", "Mark Carney", "James Talarico", "Lula da Silva", "Donald Trump", "Dario Amodei", "Victor Glover"])
    }

    private func countRows(_ frames: [CGRect]) -> Int {
        Set(frames.map(\.minY)).count
    }

    @Test func togglesThatFitWrapWithoutScrolling() {
        let items = makeItems(["Up", "Down"])
        let frames = generateItemsFrames(frame: frame, items: items, maximumRowCount: 2)
        #expect(countRows(frames) == 1)
        #expect(frames == generateItemsFrames(frame: frame, items: items))
    }

    @Test func togglesThatNeedMoreRowsShareTheLimitAndGrowSideways() throws {
        let wrapped = generateItemsFrames(frame: frame, items: longItems)
        #expect(countRows(wrapped) > 2)

        let frames = generateItemsFrames(frame: frame, items: longItems, maximumRowCount: 2)
        #expect(frames.count == longItems.count)
        #expect(countRows(frames) == 2)
        let contentEnd = try #require(frames.map(\.maxX).max())
        #expect(contentEnd > frame.width)
    }

    @Test func theRowCountIsConfigurable() {
        #expect(countRows(generateItemsFrames(frame: frame, items: longItems, maximumRowCount: 1)) == 1)
        #expect(countRows(generateItemsFrames(frame: frame, items: longItems, maximumRowCount: 3)) == 3)
    }

    @Test func theFirstTogglesStayAtTheLeadingEdge() {
        let frames = generateItemsFrames(frame: frame, items: longItems, maximumRowCount: 2)
        #expect(frames[0].minX == frames[1].minX)
        #expect(frames[0].minY != frames[1].minY)
        // Each toggle takes the row that ends first, so an earlier toggle never starts after a later one in its row
        for row in Set(frames.map(\.minY)) {
            let starts = frames.filter { $0.minY == row }.map(\.minX)
            #expect(starts == starts.sorted())
        }
    }

    @Test func togglesInARowDoNotOverlap() {
        let frames = generateItemsFrames(frame: frame, items: longItems, maximumRowCount: 2)
        for row in Set(frames.map(\.minY)) {
            let rowFrames = frames.filter { $0.minY == row }
            for (first, second) in zip(rowFrames, rowFrames.dropFirst()) {
                #expect(first.maxX < second.minX)
            }
        }
    }

    @Test func rightToLeftMirrorsTheRows() throws {
        let leftToRight = generateItemsFrames(frame: frame, items: longItems, maximumRowCount: 2)
        let rightToLeft = generateItemsFrames(frame: frame, items: longItems, layoutDirection: .rightToLeft, maximumRowCount: 2)
        let contentWidth = try #require(leftToRight.map(\.maxX).max()) + 16
        for (mirrored, original) in zip(rightToLeft, leftToRight) {
            #expect(mirrored.minY == original.minY)
            #expect(mirrored.maxX == contentWidth - original.minX)
        }
    }

    @Test func theHeightCountsOnlyTheRowsInUse() {
        let limited = calculateVisiblityHeight(width: frame.width, items: longItems, bottomInset: 0, maximumRowCount: 2)
        let wrapped = calculateVisiblityHeight(width: frame.width, items: longItems, bottomInset: 0)
        let twoRows: CGFloat = 30 * 2 + 8
        #expect(limited == twoRows)
        #expect(wrapped > limited)
    }

    @Test func aSingleLineHasNoTogglesWhenAsked() throws {
        let single = ##"{"columns":[["x",1,2],["y0",0.1,0.2]],"types":{"x":"x","y0":"line"},"names":{"y0":"Up"},"colors":{"y0":"#3497ED"}}"##
        let pair = ##"{"columns":[["x",1,2],["y0",0.1,0.2],["y1",0.3,0.4]],"types":{"x":"x","y0":"line","y1":"line"},"names":{"y0":"A","y1":"B"},"colors":{"y0":"#3497ED","y1":"#E65850"}}"##
        let singleController = try #require(createChartController(single, type: .lines))
        #expect(singleController.drawChartVisibity)
        singleController.hidesSingleChartVisibility = true
        #expect(!singleController.drawChartVisibity)

        let pairController = try #require(createChartController(pair, type: .lines))
        pairController.hidesSingleChartVisibility = true
        #expect(pairController.drawChartVisibity)
    }

    @Test func valuesThatRoundToTheRenderersStartingRangeStillGetAnAxis() throws {
        let json = ##"{"columns":[["x",1000,2000],["y0",0.002,0.79]],"types":{"x":"x","y0":"line"},"names":{"y0":"A"},"colors":{"y0":"#3497ED"}}"##
        let controller = try #require(createChartController(json, type: .lines))
        let frame = CGRect(x: 0, y: 0, width: 340, height: 200)
        controller.chartFrame = { frame }
        controller.cartViewBounds = { frame }
        controller.initializeChart()
        controller.updateChartRange(0...1, animated: false)
        let renderer = try #require(controller.mainChartRenderers.compactMap { $0 as? VerticalScalesRenderer }.first)
        #expect(renderer.verticalRange.end == 0...1)
        #expect(renderer.hasLabels)
    }

    @Test func theChartWithoutItsTitleGivesUpTheSpace() {
        let width: CGFloat = 370
        let withTitle = ChartStackSection.mainChartHeight(for: width, plotAspectRatio: 356.0 / 235.0, showsTitle: true)
        let withoutTitle = ChartStackSection.mainChartHeight(for: width, plotAspectRatio: 356.0 / 235.0, showsTitle: false)
        #expect(withoutTitle < withTitle)
    }
}
