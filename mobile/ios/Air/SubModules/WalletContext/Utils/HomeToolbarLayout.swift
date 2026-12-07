import CoreGraphics

/// Where the home toolbar's buttons stand around its search field, along the toolbar's axis from its leading end.
///
/// The buttons before the field form one group and the buttons after it another. A group with a shared background
/// is one capsule, in which the buttons touch.
public struct HomeToolbarLayout: Equatable, Sendable {
    public struct Slot: Equatable, Sendable {
        public var item: HomeToolbarItem
        public var isBeforeField: Bool
        /// The distance from the toolbar's leading end for a button before the field, and from its trailing end to
        /// the button's far edge for a button after it
        public var offset: CGFloat
    }

    public static let buttonSize: CGFloat = 48
    public static let buttonGap: CGFloat = 8
    public static let fieldGap: CGFloat = 12
    /// The field's width below which the toolbar takes no more buttons, and leaves out buttons it was given on a wider
    /// screen: the field can shrink to a circle with the magnifier alone
    public static let minimumFieldWidth: CGFloat = buttonSize
    /// The field's width below which it leaves out its placeholder and becomes a circle with the magnifier alone
    public static let minimumLabeledFieldWidth: CGFloat = 140

    public private(set) var slots: [Slot] = []
    /// The space the buttons before the field take, with their gap to the field
    public private(set) var fieldLeadingInset: CGFloat = 0
    public private(set) var fieldTrailingInset: CGFloat = 0
    /// Where a free place for another button stands, among the buttons as one of them
    public private(set) var freePlace: FreePlace?
    /// Where in the space the buttons leave a field too narrow for its placeholder stands: at its start, middle or end
    private var fieldCircleAlignment: CGFloat = 0
    /// The field is a circle however much room the buttons leave it
    private var isFieldCompact = false

    public struct FreePlace: Equatable, Sendable {
        public var isBeforeField: Bool
        /// Measured as a slot's offset is
        public var offset: CGFloat
    }

    /// - Parameters:
    ///   - items: The shown items in order, the search field among them
    ///   - freePlaceIndex: The index among `items` at which a free place stands, taking room as a button does
    ///   - isFieldCompact: The field is a circle however much room it has, as at one end of the toolbar
    public init(
        items: [HomeToolbarItem],
        sharesBackground: Bool,
        freePlaceIndex: Int? = nil,
        isFieldCompact: Bool = false
    ) {
        self.isFieldCompact = isFieldCompact
        var entries: [HomeToolbarItem?] = items
        if let freePlaceIndex {
            entries.insert(nil, at: min(max(freePlaceIndex, 0), entries.count))
        }
        let fieldIndex = entries.firstIndex(of: .search) ?? 0
        let before = Array(entries[..<fieldIndex])
        let after = Array(entries[fieldIndex...].dropFirst())
        let stride = Self.buttonSize + (sharesBackground ? 0 : Self.buttonGap)
        for (index, entry) in before.enumerated() {
            let offset = CGFloat(index) * stride
            if let entry {
                slots.append(Slot(item: entry, isBeforeField: true, offset: offset))
            } else {
                freePlace = FreePlace(isBeforeField: true, offset: offset)
            }
        }
        for (index, entry) in after.enumerated() {
            let offset = CGFloat(after.count - 1 - index) * stride
            if let entry {
                slots.append(Slot(item: entry, isBeforeField: false, offset: offset))
            } else {
                freePlace = FreePlace(isBeforeField: false, offset: offset)
            }
        }
        // A circle stays next to the buttons on its own side of the toolbar, or between them in the middle
        fieldCircleAlignment = before.isEmpty ? 0 : after.isEmpty ? 1 : 0.5
        fieldLeadingInset = Self.getGroupSpan(count: before.count, stride: stride)
        fieldTrailingInset = Self.getGroupSpan(count: after.count, stride: stride)
    }

    /// Where a button put on the toolbar goes among its shown `items`: just after the search field while the actions
    /// button ends the toolbar, which it keeps doing, and else at the end. A compact field that ends the toolbar keeps
    /// doing so.
    public static func getAddedItemIndex(in items: [HomeToolbarItem], isFieldCompact: Bool = false) -> Int {
        if isFieldCompact, items.count > 1, items.last == .search { return items.count - 1 }
        guard items.last == .actions, let fieldIndex = items.firstIndex(of: .search) else { return items.count }
        return fieldIndex + 1
    }

    /// `order` with the field at the end of the toolbar `isAtStart`, and every button at the other end, as a compact
    /// field stands
    public static func getCompactFieldOrder(_ order: [HomeToolbarItem], isAtStart: Bool) -> [HomeToolbarItem] {
        let others = order.filter { $0 != .search }
        return isAtStart ? [.search] + others : others + [.search]
    }

    /// The field's span along the axis of a toolbar `length` long: the space the buttons leave, or a circle in that
    /// space when it is too narrow for the placeholder
    public func getFieldSpan(length: CGFloat) -> ClosedRange<CGFloat> {
        let start = fieldLeadingInset
        let width = max(Self.buttonSize, length - buttonsSpan)
        guard isFieldCompact || Self.checkFieldCircle(width: width) else { return start...(start + width) }
        let circleStart = start + (width - Self.buttonSize) * fieldCircleAlignment
        return circleStart...(circleStart + Self.buttonSize)
    }

    /// Whether a field given `width` along the toolbar shows as a circle with the magnifier alone
    public static func checkFieldCircle(width: CGFloat) -> Bool {
        width < minimumLabeledFieldWidth
    }

    /// The leading offset of the free place in a toolbar `length` long
    public func getFreePlaceStart(length: CGFloat) -> CGFloat? {
        guard let freePlace else { return nil }
        return freePlace.isBeforeField ? freePlace.offset : length - freePlace.offset - Self.buttonSize
    }

    public func slot(for item: HomeToolbarItem) -> Slot? {
        slots.first { $0.item == item }
    }

    /// The length along the axis that the buttons take, leaving the rest to the field
    public var buttonsSpan: CGFloat { fieldLeadingInset + fieldTrailingInset }

    /// The leading offset of `slot` in a toolbar `length` long
    public func getStart(of slot: Slot, length: CGFloat) -> CGFloat {
        slot.isBeforeField ? slot.offset : length - slot.offset - Self.buttonSize
    }

    /// Whether a toolbar `length` long still has a usable search field with `item` shown too
    public static func canHold(
        _ item: HomeToolbarItem,
        in configuration: HomeToolbarConfiguration,
        length: CGFloat
    ) -> Bool {
        if configuration.isShown(item) { return true }
        var configuration = configuration
        configuration.setShown(true, item)
        let layout = HomeToolbarLayout(items: configuration.visibleItems, sharesBackground: configuration.sharesBackground)
        return length - layout.buttonsSpan >= minimumFieldWidth
    }

    /// `items` less the buttons that would leave the search field too little room in a toolbar `length` long. The
    /// buttons last in order give way first; the actions and accounts buttons always stay, as settings and the wallets
    /// are reached only through the latter.
    public static func getFittingItems(
        _ items: [HomeToolbarItem],
        sharesBackground: Bool,
        length: CGFloat
    ) -> [HomeToolbarItem] {
        var items = items
        while HomeToolbarLayout(items: items, sharesBackground: sharesBackground).buttonsSpan > length - minimumFieldWidth,
              let index = items.lastIndex(where: { $0.isHideable && $0 != .accounts }) {
            items.remove(at: index)
        }
        return items
    }

    /// `order` with `item` moved to the place whose slot center is nearest to `position`, a distance from the
    /// toolbar's leading end. `shownItems` are the items that take space, `item` among them.
    public static func getOrder(
        moving item: HomeToolbarItem,
        in order: [HomeToolbarItem],
        shownItems: Set<HomeToolbarItem>,
        sharesBackground: Bool,
        toward position: CGFloat,
        length: CGFloat
    ) -> [HomeToolbarItem] {
        let others = order.filter { $0 != item }
        var bestOrder = order
        var bestDistance = CGFloat.greatestFiniteMagnitude
        for index in 0...others.count {
            var candidate = others
            candidate.insert(item, at: index)
            let layout = HomeToolbarLayout(
                items: candidate.filter(shownItems.contains),
                sharesBackground: sharesBackground
            )
            let center: CGFloat
            if item == .search {
                let span = layout.getFieldSpan(length: length)
                center = (span.lowerBound + span.upperBound) / 2
            } else if let slot = layout.slot(for: item) {
                center = layout.getStart(of: slot, length: length) + buttonSize / 2
            } else {
                continue
            }
            let distance = abs(center - position)
            // Hidden items between two shown ones give several orders the same look: the current one wins
            if distance < bestDistance || (distance == bestDistance && candidate == order) {
                bestDistance = distance
                bestOrder = candidate
            }
        }
        return bestOrder
    }

    private static func getGroupSpan(count: Int, stride: CGFloat) -> CGFloat {
        count == 0 ? 0 : CGFloat(count - 1) * stride + buttonSize + fieldGap
    }
}
