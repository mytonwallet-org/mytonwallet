//
//  ChartVisibilityView.swift
//  GraphTest
//
//  Created by Andrei Salavei on 4/13/19.
//  Copyright © 2019 Andrei Salavei. All rights reserved.
//

import UIKit

private enum Constants {
    static let itemHeight: CGFloat = 30
    static let itemSpacing: CGFloat = 8
    static let labelTextApproxInsets: CGFloat = 40
    static let insets = UIEdgeInsets(top: 0, left: 16, bottom: 16, right: 16)
}

public func calculateVisiblityHeight(
    width: CGFloat,
    items: [ChartVisibilityItem],
    bottomInset: CGFloat = 16,
    maximumRowCount: Int? = nil
) -> CGFloat {
    let frames = generateItemsFrames(
        frame: CGRect(origin: CGPoint(), size: CGSize(width: width, height: CGFloat.greatestFiniteMagnitude)),
        items: items,
        maximumRowCount: maximumRowCount
    )
    guard let bottom = frames.map(\.maxY).max() else { return .zero }
    return bottom + bottomInset
}

/// Items wrap while they fit in `maximumRowCount` rows, and otherwise share that many rows and scroll sideways
func generateItemsFrames(
    frame: CGRect,
    items: [ChartVisibilityItem],
    layoutDirection: UIUserInterfaceLayoutDirection = .leftToRight,
    maximumRowCount: Int? = nil
) -> [CGRect] {
    let wrappedFrames = generateWrappedItemsFrames(frame: frame, items: items, layoutDirection: layoutDirection)
    guard let maximumRowCount, maximumRowCount > 0, Set(wrappedFrames.map(\.minY)).count > maximumRowCount else {
        return wrappedFrames
    }
    return generateScrollingItemsFrames(items: items, rowCount: maximumRowCount, layoutDirection: layoutDirection)
}

/// Each item takes the row that ends first, so the first items stay at the leading edge whatever their widths
private func generateScrollingItemsFrames(
    items: [ChartVisibilityItem],
    rowCount: Int,
    layoutDirection: UIUserInterfaceLayoutDirection
) -> [CGRect] {
    var rowEnds = [CGFloat](repeating: Constants.insets.left, count: rowCount)
    let frames = items.map { item -> CGRect in
        let row = rowEnds.indices.min { rowEnds[$0] < rowEnds[$1] } ?? 0
        let frame = CGRect(
            x: rowEnds[row],
            y: Constants.insets.top + CGFloat(row) * (Constants.itemHeight + Constants.itemSpacing),
            width: makeItemWidth(item),
            height: Constants.itemHeight
        )
        rowEnds[row] = frame.maxX + Constants.itemSpacing
        return frame
    }
    guard layoutDirection == .rightToLeft else { return frames }
    let contentWidth = (frames.map(\.maxX).max() ?? 0) + Constants.insets.right
    return frames.map { CGRect(x: contentWidth - $0.maxX, y: $0.minY, width: $0.width, height: $0.height) }
}

private func makeItemWidth(_ item: ChartVisibilityItem) -> CGFloat {
    let labelSize = (item.title as NSString).size(withAttributes: [.font: ChartVisibilityItemView.textFont])
    return (labelSize.width + Constants.labelTextApproxInsets).rounded(.up)
}

private func generateWrappedItemsFrames(
    frame: CGRect,
    items: [ChartVisibilityItem],
    layoutDirection: UIUserInterfaceLayoutDirection
) -> [CGRect] {
    let minX = Constants.insets.left
    let maxX = frame.width - Constants.insets.right
    guard maxX > minX else {
        return []
    }

    var frames: [CGRect] = []
    var y = Constants.insets.top
    let itemWidth = makeItemWidth

    if layoutDirection == .rightToLeft {
        var nextMaxX = maxX
        for item in items {
            let width = itemWidth(item)
            if nextMaxX < maxX && nextMaxX - width <= minX {
                y += Constants.itemHeight + Constants.itemSpacing
                nextMaxX = maxX
            }

            let x = nextMaxX - width
            frames.append(CGRect(x: x, y: y, width: width, height: Constants.itemHeight))
            nextMaxX = x - Constants.itemSpacing
        }
    } else {
        var nextX = minX
        for item in items {
            let width = itemWidth(item)
            if nextX > minX && nextX + width >= maxX {
                y += Constants.itemHeight + Constants.itemSpacing
                nextX = minX
            }

            frames.append(CGRect(x: nextX, y: y, width: width, height: Constants.itemHeight))
            nextX += width + Constants.itemSpacing
        }
    }

    return frames
}

/// A drag that starts on an item scrolls the rows instead of staying on the item's button
private final class ChartVisibilityScrollView: UIScrollView {
    override func touchesShouldCancel(in view: UIView) -> Bool { true }
}

/// The toggles under a chart that show and hide its lines, one per line in its color
public class ChartVisibilityView: UIView {
    private let scrollView = ChartVisibilityScrollView()
    private var needsLeadingEdgeScroll = false

    public override init(frame: CGRect) {
        super.init(frame: frame)
        scrollView.isScrollEnabled = false
        scrollView.delaysContentTouches = false
        scrollView.showsHorizontalScrollIndicator = false
        scrollView.showsVerticalScrollIndicator = false
        scrollView.contentInsetAdjustmentBehavior = .never
        addSubview(scrollView)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// Nil wraps every item onto as many rows as it takes
    public var maximumRowCount: Int? {
        didSet {
            scrollView.isScrollEnabled = maximumRowCount != nil
            invalidateIntrinsicContentSize()
            setNeedsLayout()
        }
    }

    public var isScrollable: Bool {
        scrollView.isScrollEnabled && scrollView.contentSize.width > bounds.width
    }

    /// Setting them shows every line again
    public var items: [ChartVisibilityItem] = [] {
        didSet {
            if items.map(\.title) != oldValue.map(\.title) {
                needsLeadingEdgeScroll = true
                setNeedsLayout()
            }
            selectedItems = items.map { _ in true }
            while selectionViews.count > selectedItems.count {
                selectionViews.last?.removeFromSuperview()
                selectionViews.removeLast()
            }
            while selectionViews.count < selectedItems.count {
                let view = ChartVisibilityItemView(frame: bounds)
                scrollView.addSubview(view)
                selectionViews.append(view)
            }

            for (index, item) in items.enumerated() {
                let view = selectionViews[index]
                view.item = item
                view.tapClosure = { [weak self, weak view] in
                    guard let self = self else { return }
                    
                    let selected = !self.selectedItems[index]
                    
                    let selectedItemsCount = self.selectedItems.filter { $0 }.count
                    if selectedItemsCount == 1 && !selected {
                        view?.layer.addShakeAnimation()
                    } else {
                        self.setItemSelected(selected, at: index, animated: true)
                        self.notifyItemSelection()
                    }
                }
                
                view.longTapClosure = { [weak self] in
                    guard let self = self else { return }
                    let hasSelectedItem = self.selectedItems.enumerated().contains(where: { $0.element && $0.offset != index })
                    if hasSelectedItem {
                        for (itemIndex, _) in self.items.enumerated() {
                            self.setItemSelected(itemIndex == index, at: itemIndex, animated: true)
                        }
                    } else {
                        for (itemIndex, _) in self.items.enumerated() {
                            self.setItemSelected(true, at: itemIndex, animated: true)
                        }
                    }
                    self.notifyItemSelection()
                }
            }
        }
    }
    
    public private(set) var selectedItems: [Bool] = []
    var isExpanded: Bool = true {
        didSet {
            invalidateIntrinsicContentSize()
            setNeedsUpdateConstraints()
        }
    }

    private var selectionViews: [ChartVisibilityItemView] = []
        
    public var selectionCallbackClosure: (([Bool]) -> Void)?

    func setItemSelected(_ selected: Bool, at index: Int, animated: Bool) {
        self.selectedItems[index] = selected
        self.selectionViews[index].setChecked(isChecked: selected, animated: animated)
    }
    
    public func setItemsSelection(_ selection: [Bool]) {
        assert(selection.count == items.count)
        self.selectedItems = selection
        for (index, selected) in self.selectedItems.enumerated() {
            selectionViews[index].setChecked(isChecked: selected, animated: false)
        }
    }
    
    private func notifyItemSelection() {
        selectionCallbackClosure?(selectedItems)
    }
    
    public override func layoutSubviews() {
        super.layoutSubviews()
        
        updateFrames()
    }
    
    private func updateFrames() {
        let frames = generateItemsFrames(
            frame: bounds,
            items: items,
            layoutDirection: effectiveUserInterfaceLayoutDirection,
            maximumRowCount: maximumRowCount
        )
        for (index, view) in selectionViews.enumerated() {
            view.frame = index < frames.count ? frames[index] : .zero
        }
        let contentWidth = max(bounds.width, (frames.map(\.maxX).max() ?? 0) + Constants.insets.right)
        scrollView.frame = bounds
        scrollView.contentSize = CGSize(width: contentWidth, height: bounds.height)
        let maximumOffset = contentWidth - bounds.width
        if needsLeadingEdgeScroll {
            needsLeadingEdgeScroll = false
            scrollView.contentOffset.x = effectiveUserInterfaceLayoutDirection == .rightToLeft ? maximumOffset : 0
        } else if scrollView.contentOffset.x > maximumOffset {
            scrollView.contentOffset.x = maximumOffset
        }
    }

    public override var intrinsicContentSize: CGSize {
        guard isExpanded else {
            var size = self.bounds.size
            size.height = 0
            return size
        }
        let frames = generateItemsFrames(frame: UIScreen.main.bounds, items: self.items, maximumRowCount: maximumRowCount)
        guard let bottom = frames.map(\.maxY).max() else { return .zero }
        let size = CGSize(width: frame.width, height: bottom + Constants.insets.bottom)
        return size
    }
}

extension ChartVisibilityView: ChartThemeContainer {
    public func apply(theme: ChartTheme, strings: ChartStrings, animated: Bool) {
        UIView.perform(animated: animated) {
            self.backgroundColor = theme.chartBackgroundColor
        }
    }
}
