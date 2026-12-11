//
//  ChartVerticalAxis.swift
//  GraphKit
//

import Foundation
#if os(macOS)
import Cocoa
#else
import UIKit
#endif

/// The round values a line chart marks a vertical range with, about `minimumAxisYLabelsDistance` apart over the chart's
/// height, and the range the chart shows for them: from the first mark to one step past the last
public struct ChartVerticalAxis: Equatable {
    public let range: ClosedRange<CGFloat>
    public let values: [CGFloat]
    public let step: CGFloat
    /// The fraction digits that tell the values apart
    public let maximumFractionDigits: Int

    public init?(range verticalRange: ClosedRange<CGFloat>, chartHeight: CGFloat) {
        let distance = verticalRange.distance
        guard distance.isFinite, distance > 0, chartHeight.isFinite, chartHeight > 0 else { return nil }
        let approximateNumberOfChartValues = chartHeight / BaseConstants.minimumAxisYLabelsDistance
        var numberOfOffsetsPerItem = distance / approximateNumberOfChartValues
        guard numberOfOffsetsPerItem.isFinite, numberOfOffsetsPerItem > 0 else { return nil }
        var multiplier: CGFloat = 1.0
        while numberOfOffsetsPerItem > 10 {
            numberOfOffsetsPerItem /= 10
            multiplier *= 10
        }
        var dividor: CGFloat = 1.0
        var maximumNumberOfDecimals = 2
        while numberOfOffsetsPerItem < 1 {
            numberOfOffsetsPerItem *= 10
            dividor *= 10
            maximumNumberOfDecimals += 1
        }
        var base: CGFloat = BaseConstants.verticalBaseAnchors.first { numberOfOffsetsPerItem > $0 } ?? BaseConstants.defaultVerticalBaseAnchor
        base = base * multiplier / dividor
        guard base.isFinite, base > 0 else { return nil }

        var values: [CGFloat] = []
        var value = (verticalRange.lowerBound / base).rounded(.down) * base
        guard value.isFinite else { return nil }
        let lowerBound = value
        while value < verticalRange.upperBound {
            values.append(value)
            let nextValue = value + base
            guard nextValue.isFinite, nextValue > value else { return nil }
            value = nextValue
        }
        let updatedDistance = value - lowerBound
        guard updatedDistance.isFinite, updatedDistance > 0 else { return nil }
        self.range = lowerBound...value
        self.values = values
        self.step = base
        self.maximumFractionDigits = maximumNumberOfDecimals
    }
}
