import Foundation

public enum HomeToolbarItem: String, CaseIterable, Hashable, Sendable {
    case search
    case accounts
    case scan
    case actions
    case buy
    case fund
    case trade
    case sell
    case send
    case earn

    /// The items of the actions menu, in its default order
    public static let actionItems: [HomeToolbarItem] = [.buy, .fund, .trade, .sell, .send, .earn, .scan]

    public var isHideable: Bool { self != .search && self != .actions }
    public var isAction: Bool { Self.actionItems.contains(self) }
}

/// Hidden items keep their place in `order`. An action stands in one place at most: on the toolbar or under the wallet
/// card.
public struct HomeToolbarConfiguration: Equatable, Sendable {
    public var order: [HomeToolbarItem]
    public private(set) var hiddenItems: Set<HomeToolbarItem>
    /// The actions under the wallet card, in order. The toolbar hides them.
    public private(set) var cardItems: [HomeToolbarItem]
    /// Neighbouring buttons stand on one piece of glass. Not a setting: separate glass is how a toolbar without glass
    /// looks.
    public var sharesBackground: Bool
    public var actionsOrder: [HomeToolbarItem]
    /// The top bar side of the account button while it is off the toolbar
    public var isAccountsAtStart: Bool
    /// The search field is a circle at one end of the toolbar, however much room it has, and the buttons stand at the
    /// other end
    public var isSearchCompact: Bool

    public static let defaultHiddenItems = Set(HomeToolbarItem.allCases.filter {
        $0 == .accounts || ($0.isAction && $0 != .scan)
    })
    public static let defaultCardItems: [HomeToolbarItem] = [.fund, .send, .trade, .earn]
    public static let maxCardItemCount = 4

    public init(
        order: [HomeToolbarItem] = HomeToolbarItem.allCases,
        hiddenItems: Set<HomeToolbarItem> = HomeToolbarConfiguration.defaultHiddenItems,
        sharesBackground: Bool = true,
        actionsOrder: [HomeToolbarItem] = HomeToolbarItem.actionItems,
        isAccountsAtStart: Bool = false,
        cardItems: [HomeToolbarItem] = HomeToolbarConfiguration.defaultCardItems,
        isSearchCompact: Bool = false
    ) {
        let order = order.removingDuplicates()
        let missing = HomeToolbarItem.allCases.filter { !order.contains($0) }
        let actionsOrder = actionsOrder.filter(\.isAction).removingDuplicates()
        let cardItems = Array(cardItems.filter(\.isAction).removingDuplicates().prefix(Self.maxCardItemCount))
        self.order = order + missing
        self.hiddenItems = hiddenItems.filter(\.isHideable).union(cardItems)
        self.cardItems = cardItems
        self.sharesBackground = sharesBackground
        self.actionsOrder = actionsOrder + HomeToolbarItem.actionItems.filter { !actionsOrder.contains($0) }
        self.isAccountsAtStart = isAccountsAtStart
        self.isSearchCompact = isSearchCompact
    }

    public init(showsAccounts: Bool, showsScan: Bool = true, sharesBackground: Bool = true) {
        self.init(sharesBackground: sharesBackground)
        setShown(showsAccounts, .accounts)
        setShown(showsScan, .scan)
    }

    public var showsAccounts: Bool { isShown(.accounts) }
    public var showsScan: Bool { isShown(.scan) }

    /// The shown items in toolbar order
    public var visibleItems: [HomeToolbarItem] { order.filter(isShown) }

    public func isShown(_ item: HomeToolbarItem) -> Bool { !hiddenItems.contains(item) }

    /// Shows `item` on the toolbar, taking it from under the card, or hides it
    public mutating func setShown(_ isShown: Bool, _ item: HomeToolbarItem) {
        guard item.isHideable else { return }
        if isShown {
            hiddenItems.remove(item)
            cardItems.removeAll { $0 == item }
        } else {
            hiddenItems.insert(item)
        }
    }

    /// Shows `item` on the toolbar where an added button goes, taking it from under the card
    public mutating func addToToolbar(_ item: HomeToolbarItem) {
        guard item.isHideable, !isShown(item) else { return }
        let items = visibleItems
        let index = HomeToolbarLayout.getAddedItemIndex(in: items, isFieldCompact: isSearchCompact)
        order.removeAll { $0 == item }
        if index < items.count, let orderIndex = order.firstIndex(of: items[index]) {
            order.insert(item, at: orderIndex)
        } else if let last = items.last, let orderIndex = order.firstIndex(of: last) {
            order.insert(item, at: orderIndex + 1)
        } else {
            order.append(item)
        }
        setShown(true, item)
    }

    public var isCardFull: Bool { cardItems.count >= Self.maxCardItemCount }

    /// Puts `action` under the card at `index`, taking it from the toolbar or from its place under the card. A full
    /// card takes only an action already under it.
    public mutating func putOnCard(_ action: HomeToolbarItem, at index: Int) {
        guard action.isAction, !isCardFull || cardItems.contains(action) else { return }
        cardItems.removeAll { $0 == action }
        cardItems.insert(action, at: min(max(index, 0), cardItems.count))
        hiddenItems.insert(action)
    }

    public mutating func removeFromCard(_ action: HomeToolbarItem) {
        cardItems.removeAll { $0 == action }
    }

    /// The configuration with `items` hidden as well, for an account that cannot use them
    public func hiding(_ items: Set<HomeToolbarItem>) -> HomeToolbarConfiguration {
        var configuration = self
        configuration.hiddenItems.formUnion(items.filter(\.isHideable))
        return configuration
    }
}

public enum ToolbarSettings {
    public static let configurationKey = "toolbarConfiguration"
    public static let accountsKey = "toolbarShowsAccounts"
    public static let scanKey = "toolbarShowsScan"
    public static let didChangeNotification = Notification.Name("ToolbarSettingsDidChange")

    private static let orderField = "order"
    private static let hiddenField = "hidden"
    private static let actionsOrderField = "actionsOrder"
    private static let accountsAtStartField = "accountsAtStart"
    private static let cardField = "card"
    private static let searchCompactField = "searchCompact"
    /// The switch that showed or hid the whole row of actions under the card, before its actions could be chosen
    private static let hidesCardRowKey = "experimental_topTabsHideActionButtonsRow"

    public static func configuration(in defaults: UserDefaults = .standard) -> HomeToolbarConfiguration {
        guard let stored = defaults.dictionary(forKey: configurationKey) else {
            // Installs from before the toolbar could be rearranged keep their three switches
            var configuration = HomeToolbarConfiguration(
                showsAccounts: defaults.bool(forKey: accountsKey),
                showsScan: defaults.object(forKey: scanKey) as? Bool ?? true
            )
            if defaults.bool(forKey: hidesCardRowKey) {
                HomeToolbarConfiguration.defaultCardItems.forEach { configuration.removeFromCard($0) }
            }
            return configuration
        }
        let order = readItems(stored[orderField])
        // Items added since the configuration was stored take their default visibility
        let hiddenItems = Set(readItems(stored[hiddenField])).union(
            HomeToolbarConfiguration.defaultHiddenItems.filter { !order.contains($0) }
        )
        return HomeToolbarConfiguration(
            order: order,
            hiddenItems: hiddenItems,
            actionsOrder: readItems(stored[actionsOrderField]),
            isAccountsAtStart: stored[accountsAtStartField] as? Bool ?? false,
            cardItems: readCardItems(stored, hiddenItems: hiddenItems, in: defaults),
            isSearchCompact: stored[searchCompactField] as? Bool ?? false
        )
    }

    /// Stores `configuration` and tells the toolbars to pick it up
    public static func setConfiguration(_ configuration: HomeToolbarConfiguration, in defaults: UserDefaults = .standard) {
        guard configuration != self.configuration(in: defaults) || defaults.dictionary(forKey: configurationKey) == nil else {
            return
        }
        defaults.set([
            orderField: configuration.order.map(\.rawValue),
            hiddenField: configuration.hiddenItems.map(\.rawValue).sorted(),
            actionsOrderField: configuration.actionsOrder.map(\.rawValue),
            accountsAtStartField: configuration.isAccountsAtStart,
            cardField: configuration.cardItems.map(\.rawValue),
            searchCompactField: configuration.isSearchCompact,
        ] as [String: Any], forKey: configurationKey)
        notifyDidChange()
    }

    public static func notifyDidChange() {
        NotificationCenter.default.post(name: didChangeNotification, object: nil)
    }

    /// An arrangement stored before the card's actions could be chosen keeps the row the card had: the default actions,
    /// less those the toolbar shows, or none where the row was switched off
    private static func readCardItems(
        _ stored: [String: Any],
        hiddenItems: Set<HomeToolbarItem>,
        in defaults: UserDefaults
    ) -> [HomeToolbarItem] {
        if stored[cardField] != nil {
            return readItems(stored[cardField])
        }
        if defaults.bool(forKey: hidesCardRowKey) {
            return []
        }
        return HomeToolbarConfiguration.defaultCardItems.filter(hiddenItems.contains)
    }

    private static func readItems(_ value: Any?) -> [HomeToolbarItem] {
        (value as? [String] ?? []).compactMap(HomeToolbarItem.init(rawValue:))
    }
}

private extension Array where Element: Hashable {
    func removingDuplicates() -> [Element] {
        var seen = Set<Element>()
        return filter { seen.insert($0).inserted }
    }
}
