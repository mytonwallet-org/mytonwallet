//
//  BaseLinesChartController.swift
//  GraphTest
//
//  Created by Andrei Salavei on 4/14/19.
//  Copyright © 2019 Andrei Salavei. All rights reserved.
//

import Foundation
#if os(macOS)
import Cocoa
#else
import UIKit
#endif

public class BaseLinesChartController: BaseChartController {
    var chartVisibility: [Bool]
    var zoomChartVisibility: [Bool]
    var lastChartInteractionPoint: CGPoint = .zero
    var isChartInteractionBegun: Bool = false
    var isChartInteracting: Bool = false
    var ignoreInteraction: Bool = false
    
    var initialChartRange: ClosedRange<CGFloat> = BaseConstants.defaultRange
    var zoomedChartRange: ClosedRange<CGFloat> = BaseConstants.defaultRange
    var previousHorizontalLabelScaleType: ChartScaleType?
    var horizontalLabelWidths: [ChartScaleType: CGFloat] = [:]
    
    override public init(chartsCollection: ChartsCollection) {
        self.chartVisibility = Array(repeating: true, count: chartsCollection.chartValues.count)
        self.zoomChartVisibility = []
        super.init(chartsCollection: chartsCollection)
    }
    
    func setupChartCollection(chartsCollection: ChartsCollection, animated: Bool, isZoomed: Bool) {
        if animated {
            TimeInterval.setDefaultDuration(.expandAnimationDuration)
            DispatchQueue.main.asyncAfter(deadline: .now() + .expandAnimationDuration) {
                TimeInterval.setDefaultDuration(.osXDuration)
            }
        }
        
        self.initialChartsCollection = chartsCollection
        self.isZoomed = isZoomed
        
        self.setBackButtonVisibilityClosure?(isZoomed, animated)
        
        updateChartRangeTitle(animated: animated)
    }
    
    func updateChartRangeTitle(animated: Bool) {
        let range: ClosedRange<CGFloat>
        if zoomedChartRange == BaseConstants.defaultRange {
            range = initialChartRange
        } else {
            range = zoomedChartRange
        }
        let fromDate = Date(timeIntervalSince1970: TimeInterval(range.lowerBound) + .hour)
        let toDate = Date(timeIntervalSince1970: TimeInterval(range.upperBound))

        let string = strings.formattedRangeTitle(from: fromDate, to: toDate)
        self.setChartTitleClosure?(string, animated)
    }
    
    public override func chartInteractionDidBegin(point: CGPoint, manual: Bool = true) {
        lastChartInteractionPoint = point
        isChartInteractionBegun = true
        isChartInteracting = true
    }
    
    public override func chartInteractionDidEnd() {
        isChartInteracting = false
        ignoreInteraction = false
    }
    
    public override func cancelChartInteraction() {
        isChartInteracting = false
        isChartInteractionBegun = false
    }
    
    public override func updateChartRange(_ rangeFraction: ClosedRange<CGFloat>, animated: Bool = true) {
        
    }
    
    public override var actualChartVisibility: [Bool] {
        return isZoomed ? zoomChartVisibility : chartVisibility
    }
    
    public override var actualChartsCollection: ChartsCollection {
        return initialChartsCollection
    }

    var visibleChartValues: [ChartsCollection.Chart] {
        let visibleCharts: [ChartsCollection.Chart] = actualChartVisibility.enumerated().compactMap { args in
            args.element ? initialChartsCollection.chartValues[args.offset] : nil
        }
        return visibleCharts
    }
    
    
    func chartDetailsViewModel(closestDate: Date, pointIndex: Int, loading: Bool) -> ChartDetailsViewModel {
        let items: [ChartDetailsItemContext] = actualChartsCollection.chartValues.enumerated().map { arg in
            let (index, component) = arg
            let rawValue = Double(component.values[pointIndex])
            return ChartDetailsItemContext(
                id: "series-\(index)",
                index: index,
                role: .series,
                prefix: nil,
                title: component.name,
                rawValue: rawValue,
                formattedValue: BaseConstants.detailsNumberFormatter.string(from: component.values[pointIndex]),
                color: component.color,
                isVisible: actualChartVisibility[index] && (!hidesZeroDetailsRows || abs(rawValue) > Double.ulpOfOne)
            )
        }
        let orderedItems: [ChartDetailsItemContext]
        switch detailsRowSortOrder {
        case .original:
            orderedItems = items
        case .descendingValue:
            orderedItems = items.sorted { lhs, rhs in
                if lhs.rawValue == rhs.rawValue {
                    return lhs.index < rhs.index
                }
                return lhs.rawValue > rhs.rawValue
            }
        }
        let values = orderedItems.map { item in
            ChartDetailsViewModel.Value(
                id: item.id,
                prefix: item.prefix,
                title: item.title,
                value: detailsValueTextProvider?(item) ?? item.formattedValue,
                color: item.color,
                visible: item.isVisible
            )
        }
        let total = actualChartsCollection.chartValues.enumerated().map { $0.element.values[pointIndex] }.reduce(0, +)
        
        let dateString = strings.formattedSingleDateTitle(closestDate, includesTime: isZoomed)
        let viewModel = ChartDetailsViewModel(title: dateString,
                                              showArrow: total > 0 && self.isZoomable && !self.isZoomed,
                                              showPrefixes: false,
                                              isLoading: loading,
                                              values: values,
                                              totalValue: nil,
                                              tapAction: { [weak self] in
                                                self?.didTapZoomIn(date: closestDate, pointIndex: pointIndex)
                                              }, hideAction: { [weak self] in
                                                self?.cancelChartInteraction()
                                              })
        return viewModel
    }
    
    public override func didTapZoomIn(date: Date, pointIndex: Int) {
        guard !isZoomed, isZoomable else { return }
                
        setDetailsViewModel?(chartDetailsViewModel(closestDate: date, pointIndex: pointIndex, loading: true), false, false)
        
        self.getDetailsData?(date, { updatedCollection in
            if let updatedCollection = updatedCollection {
                self.cancelChartInteraction()
                self.initialChartRange = self.currentHorizontalRange
                if let startDate = updatedCollection.axisValues.first,
                    let endDate = updatedCollection.axisValues.last {
                    self.zoomedChartRange = CGFloat(max(date.timeIntervalSince1970, startDate.timeIntervalSince1970))...CGFloat(min(date.timeIntervalSince1970 + .day - .hour, endDate.timeIntervalSince1970))
                } else {
                    self.zoomedChartRange = CGFloat(date.timeIntervalSince1970)...CGFloat(date.timeIntervalSince1970 + .day - 1)
                }
                self.setupChartCollection(chartsCollection: updatedCollection, animated: true, isZoomed: true)
            }
        })
    }
    
    func horizontalLimitsLabels(horizontalRange: ClosedRange<CGFloat>,
                                scaleType: ChartScaleType,
                                prevoiusHorizontalStrideInterval: Int) -> (Int, [LinesChartLabel])? {
        guard let (strideInterval, labelScaleType, labels) = ChartScaleType.axisLabels(
            axisValues: initialChartsCollection.axisValues,
            horizontalRange: horizontalRange,
            requested: scaleType,
            chartWidth: chartFrame().width,
            minimumDistance: minimumHorizontalLabelDistance,
            previous: (prevoiusHorizontalStrideInterval, previousHorizontalLabelScaleType),
            labelWidths: &horizontalLabelWidths,
            text: axisLabel(for:scaleType:)
        ) else { return nil }
        previousHorizontalLabelScaleType = labelScaleType
        return (strideInterval, labels)
    }
    
    func findClosestDateTo(dateToFind: Date) -> (Date, Int)? {
        guard initialChartsCollection.axisValues.count > 0 else { return nil }
        var closestDate = initialChartsCollection.axisValues[0]
        var minIndex = 0
        for (index, date) in initialChartsCollection.axisValues.enumerated() {
            if abs(dateToFind.timeIntervalSince(date)) < abs(dateToFind.timeIntervalSince(closestDate)) {
                closestDate = date
                minIndex = index
            }
        }
        return (closestDate, minIndex)
    }

    func axisLabel(for date: Date, scaleType: ChartScaleType) -> String {
        switch scaleType {
        case .day:
            return strings.formattedAxisDate(date)
        case .hour, .minutes5:
            return strings.formattedAxisTime(date)
        }
    }
    
    func verticalLimitsLabels(verticalRange: ClosedRange<CGFloat>) -> (ClosedRange<CGFloat>, [LinesChartLabel]) {
        let distance = verticalRange.distance
        let chartHeight = chartFrame().height
        
        guard distance.isFinite, distance > 0, chartHeight.isFinite, chartHeight > 0 else {
            return (BaseConstants.defaultRange, [])
        }
        
        let approximateNumberOfChartValues = (chartHeight / BaseConstants.minimumAxisYLabelsDistance)
        
        var numberOfOffsetsPerItem = distance / approximateNumberOfChartValues
        guard numberOfOffsetsPerItem.isFinite, numberOfOffsetsPerItem > 0 else { return (verticalRange, []) }
        var multiplier: CGFloat = 1.0
        if numberOfOffsetsPerItem > 0 {
            while numberOfOffsetsPerItem > 10 {
                numberOfOffsetsPerItem /= 10
                multiplier *= 10
            }
        }
        var dividor: CGFloat = 1.0
        var maximumNumberOfDecimals = 2
        if numberOfOffsetsPerItem > 0 {
            while numberOfOffsetsPerItem < 1 {
                numberOfOffsetsPerItem *= 10
                dividor *= 10
                maximumNumberOfDecimals += 1
            }
        }
        
        var base: CGFloat = BaseConstants.verticalBaseAnchors.first { numberOfOffsetsPerItem > $0 } ?? BaseConstants.defaultVerticalBaseAnchor
        base = base * multiplier / dividor
        guard base.isFinite, base > 0 else { return (verticalRange, []) }
        
        var verticalLabels: [LinesChartLabel] = []
        var verticalValue = (verticalRange.lowerBound / base).rounded(.down) * base
        guard verticalValue.isFinite else { return (verticalRange, []) }
        let lowerBound = verticalValue
        
        let numberFormatter = BaseConstants.chartNumberFormatter
        numberFormatter.maximumFractionDigits = maximumNumberOfDecimals
        while verticalValue < verticalRange.upperBound {
            let text: String = verticalAxisValueTextProvider?(Double(verticalValue))
                ?? numberFormatter.string(from: NSNumber(value: Double(verticalValue))) ?? ""

            verticalLabels.append(LinesChartLabel(value: verticalValue, text: text))
            let nextValue = verticalValue + base
            guard nextValue.isFinite, nextValue > verticalValue else { return (verticalRange, []) }
            verticalValue = nextValue
        }
        let updatedDistance = verticalValue - lowerBound
        guard updatedDistance.isFinite, updatedDistance > 0 else { return (verticalRange, []) }
        if let verticalAxisCeiling, abs(verticalValue - verticalAxisCeiling) < base / 2 {
            verticalLabels.append(LinesChartLabel(value: verticalValue, text: ""))
        }
        let updatedRange = lowerBound...verticalValue
        
        return (updatedRange, verticalLabels)
    }
}

enum ChartScaleType {
    case day
    case hour
    case minutes5
}

extension ChartScaleType {
    private static let intradayRangeThreshold = TimeInterval.day * 2

    var timeInterval: TimeInterval {
        switch self {
        case .day: return .day
        case .hour: return .hour
        case .minutes5: return .minute * 5
        }
    }
    
    var minimumAxisXDistance: CGFloat {
        switch self {
        case .day: return 50
        case .hour: return 40
        case .minutes5: return 40
        }
    }
    var dateFormatter: DateFormatter {
        switch self {
        case .day: return BaseConstants.monthDayDateFormatter
        case .hour: return BaseConstants.timeDateFormatter
        case .minutes5: return BaseConstants.timeDateFormatter
        }
    }

    static func axisLabelScaleType(
        requested scaleType: ChartScaleType,
        horizontalRange: ClosedRange<CGFloat>,
        axisValues: [Date]
    ) -> ChartScaleType {
        guard scaleType == .day else {
            return scaleType
        }

        let visibleRangeIsIntraday = TimeInterval(horizontalRange.distance) <= intradayRangeThreshold
        let pointIntervalIsIntraday = axisScaleTimeInterval(requested: scaleType, axisValues: axisValues) < .day
        return visibleRangeIsIntraday && pointIntervalIsIntraday ? .hour : .day
    }

    static func axisScaleTimeInterval(requested scaleType: ChartScaleType, axisValues: [Date]) -> TimeInterval {
        guard axisValues.count > 1 else {
            return scaleType.timeInterval
        }

        let intervals = zip(axisValues, axisValues.dropFirst())
            .map { $1.timeIntervalSince1970 - $0.timeIntervalSince1970 }
            .filter { $0 > 0 }

        return intervals.min() ?? scaleType.timeInterval
    }

    /// The room between a time label's end and the start of the next one
    private static let axisLabelSpacing: CGFloat = 8

    /// The time axis labels for `horizontalRange`: every `stride`-th axis value back from the last, with the least power of two
    /// that keeps each label clear of the next. Nil when the stride and scale match `previous`, whose labels stay.
    /// `labelWidths` holds the widest label measured for each scale and only grows, so the stride settles.
    static func axisLabels(
        axisValues: [Date],
        horizontalRange: ClosedRange<CGFloat>,
        requested scaleType: ChartScaleType,
        chartWidth: CGFloat,
        minimumDistance: CGFloat?,
        previous: (stride: Int, scaleType: ChartScaleType?)?,
        labelWidths: inout [ChartScaleType: CGFloat],
        text: (Date, ChartScaleType) -> String
    ) -> (stride: Int, scaleType: ChartScaleType, labels: [LinesChartLabel])? {
        let labelScaleType = axisLabelScaleType(requested: scaleType, horizontalRange: horizontalRange, axisValues: axisValues)
        let numberOfItems = horizontalRange.distance / CGFloat(axisScaleTimeInterval(requested: scaleType, axisValues: axisValues))
        func fittingStride(labelWidth: CGFloat) -> Int {
            let labelDistance = max(minimumDistance ?? labelScaleType.minimumAxisXDistance, labelWidth + axisLabelSpacing)
            let maximumNumberOfItems = max(1, chartWidth / labelDistance)
            let tempStride = max(1, Int((numberOfItems / maximumNumberOfItems).rounded(.up)))
            var strideInterval = 1
            while strideInterval < tempStride {
                strideInterval *= 2
            }
            return strideInterval
        }

        var labelWidth = labelWidths[labelScaleType] ?? 0
        var strideInterval = fittingStride(labelWidth: labelWidth)
        while previous?.stride != strideInterval || previous?.scaleType != labelScaleType {
            let labels = stride(from: axisValues.count - 1, to: -1, by: -strideInterval).reversed().map { index in
                let timestamp = axisValues[index].timeIntervalSince1970
                return LinesChartLabel(
                    value: CGFloat(timestamp),
                    text: timestamp <= 24 ? "\(Int(timestamp)):00" : text(axisValues[index], labelScaleType)
                )
            }
            labelWidth = labels.reduce(labelWidth) { max($0, textSize(with: $1.text, font: GraphTypography.technicalAxisFont).width) }
            labelWidths[labelScaleType] = labelWidth
            let widerStride = fittingStride(labelWidth: labelWidth)
            guard widerStride != strideInterval else {
                return (strideInterval, labelScaleType, labels)
            }
            strideInterval = widerStride
        }
        return nil
    }
}
