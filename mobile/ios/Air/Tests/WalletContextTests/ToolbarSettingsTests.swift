import Foundation
import Testing
@testable import WalletContext

struct ToolbarSettingsTests {
    @Test(arguments: [false, true]) func `switches from before the toolbar could be rearranged carry over`(showsScan: Bool) throws {
        let defaults = try makeDefaults()
        #expect(HomeToolbarConfiguration().visibleItems == [.search, .scan, .actions])
        #expect(ToolbarSettings.configuration(in: defaults) == HomeToolbarConfiguration())
        defaults.set(true, forKey: ToolbarSettings.accountsKey)
        defaults.set(showsScan, forKey: ToolbarSettings.scanKey)
        #expect(ToolbarSettings.configuration(in: defaults) == .init(showsAccounts: true, showsScan: showsScan))
    }

    @Test func `a stored arrangement survives and replaces the old switches`() throws {
        let defaults = try makeDefaults()
        defaults.set(true, forKey: ToolbarSettings.accountsKey)
        var configuration = HomeToolbarConfiguration()
        configuration.order = [.send, .search, .actions, .scan, .accounts, .buy, .fund, .trade, .sell, .earn]
        configuration.setShown(true, .send)
        configuration.actionsOrder = [.scan, .buy, .fund, .trade, .sell, .send, .earn]
        configuration.isAccountsAtStart = true
        configuration.putOnCard(.buy, at: 0)
        ToolbarSettings.setConfiguration(configuration, in: defaults)
        let stored = ToolbarSettings.configuration(in: defaults)
        #expect(stored == configuration)
        #expect(stored.cardItems == [.buy, .fund, .trade, .earn])
        #expect(stored.visibleItems == [.send, .search, .actions, .scan])
        #expect(!stored.showsAccounts)
    }

    @Test func `items missing from a stored arrangement join it with their default visibility`() throws {
        let defaults = try makeDefaults()
        defaults.set([
            "order": ["scan", "search", "actions", "scan", "unknown"],
            "hidden": ["search", "actions"],
            "actionsOrder": ["send", "search"],
        ] as [String: Any], forKey: ToolbarSettings.configurationKey)
        let stored = ToolbarSettings.configuration(in: defaults)
        #expect(stored.order == [.scan, .search, .actions, .accounts, .buy, .fund, .trade, .sell, .send, .earn])
        #expect(stored.visibleItems == [.scan, .search, .actions])
        #expect(stored.actionsOrder == [.send, .buy, .fund, .trade, .sell, .earn, .scan])
        #expect(stored.sharesBackground)
    }

    @Test func `the card shows four actions by default, which the toolbar leaves out`() {
        let configuration = HomeToolbarConfiguration()
        #expect(configuration.cardItems == [.fund, .send, .trade, .earn])
        #expect(configuration.visibleItems == [.search, .scan, .actions])
    }

    @Test func `an action stands either on the toolbar or under the card`() {
        var configuration = HomeToolbarConfiguration()
        configuration.setShown(true, .send)
        #expect(configuration.cardItems == [.fund, .trade, .earn])
        configuration.putOnCard(.scan, at: 1)
        #expect(configuration.cardItems == [.fund, .scan, .trade, .earn])
        #expect(configuration.visibleItems == [.search, .actions, .send])
    }

    @Test func `a full card only reorders its own actions`() {
        var configuration = HomeToolbarConfiguration()
        configuration.putOnCard(.buy, at: 0)
        #expect(configuration.cardItems == [.fund, .send, .trade, .earn])
        configuration.putOnCard(.earn, at: 0)
        #expect(configuration.cardItems == [.earn, .fund, .send, .trade])
        configuration.removeFromCard(.send)
        configuration.putOnCard(.buy, at: 9)
        #expect(configuration.cardItems == [.earn, .fund, .trade, .buy])
    }

    @Test(arguments: [false, true]) func `the card keeps the row it had before its actions could be chosen`(
        isRowHidden: Bool
    ) throws {
        let defaults = try makeDefaults()
        defaults.set(isRowHidden, forKey: "experimental_topTabsHideActionButtonsRow")
        defaults.set([
            "order": HomeToolbarItem.allCases.map(\.rawValue),
            "hidden": ["accounts", "buy", "fund", "trade", "sell", "earn"],
        ] as [String: Any], forKey: ToolbarSettings.configurationKey)
        let stored = ToolbarSettings.configuration(in: defaults)
        #expect(stored.cardItems == (isRowHidden ? [] : [.fund, .trade, .earn]))
        #expect(stored.visibleItems == [.search, .scan, .actions, .send])
    }

    @Test(arguments: [false, true]) func `an install without an arrangement keeps its row of actions`(
        isRowHidden: Bool
    ) throws {
        let defaults = try makeDefaults()
        defaults.set(isRowHidden, forKey: "experimental_topTabsHideActionButtonsRow")
        #expect(ToolbarSettings.configuration(in: defaults).cardItems == (isRowHidden ? [] : [.fund, .send, .trade, .earn]))
    }

    @Test func `the search field and the actions button cannot be hidden`() {
        var configuration = HomeToolbarConfiguration()
        configuration.setShown(false, .search)
        configuration.setShown(false, .actions)
        #expect(configuration.hiding([.search, .actions, .scan]).visibleItems == [.search, .actions])
    }

    @Test func `only an action goes under the card`() {
        var configuration = HomeToolbarConfiguration()
        configuration.removeFromCard(.earn)
        let before = configuration
        for item in [HomeToolbarItem.search, .accounts, .actions] {
            configuration.putOnCard(item, at: 0)
        }
        #expect(configuration == before)
        #expect(configuration.cardItems == [.fund, .send, .trade])
    }

    @Test func `a card stored with more than four actions keeps the first four`() throws {
        let defaults = try makeDefaults()
        defaults.set([
            "order": HomeToolbarItem.allCases.map(\.rawValue),
            "hidden": ["accounts"],
            "card": ["scan", "buy", "fund", "trade", "sell", "send"],
        ] as [String: Any], forKey: ToolbarSettings.configurationKey)
        let stored = ToolbarSettings.configuration(in: defaults)
        #expect(stored.cardItems == [.scan, .buy, .fund, .trade])
        #expect(stored.isCardFull)
        // The actions under the card leave the toolbar
        #expect(!stored.isShown(.scan))
        #expect(stored.isShown(.sell))
        #expect(HomeToolbarConfiguration(cardItems: [.scan, .buy, .fund, .trade, .sell]).cardItems == [.scan, .buy, .fund, .trade])
    }

    @Test(arguments: [false, true]) func `a stored card outlives the legacy row switch`(isRowHidden: Bool) throws {
        let defaults = try makeDefaults()
        var configuration = HomeToolbarConfiguration()
        configuration.removeFromCard(.send)
        ToolbarSettings.setConfiguration(configuration, in: defaults)
        defaults.set(isRowHidden, forKey: "experimental_topTabsHideActionButtonsRow")
        #expect(ToolbarSettings.configuration(in: defaults).cardItems == [.fund, .trade, .earn])
    }

    private func makeDefaults() throws -> UserDefaults {
        let name = "ToolbarSettingsTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: name))
        defaults.removePersistentDomain(forName: name)
        return defaults
    }
}

struct HomeToolbarLayoutTests {
    @Test(arguments: [false, true]) func `buttons stand on both sides of the field`(sharesBackground: Bool) throws {
        let layout = HomeToolbarLayout(items: [.accounts, .send, .search, .scan, .actions], sharesBackground: sharesBackground)
        let stride: CGFloat = sharesBackground ? 48 : 56
        let groupSpan = stride + 48 + 12
        #expect(layout.fieldLeadingInset == groupSpan)
        #expect(layout.fieldTrailingInset == groupSpan)
        let starts = try [HomeToolbarItem.accounts, .send, .scan, .actions].map {
            layout.getStart(of: try #require(layout.slot(for: $0)), length: 400)
        }
        #expect(starts == [0, stride, 400 - stride - 48, 400 - 48])
    }

    @Test func `an added button goes after the field while the actions button ends the toolbar, and else last`() {
        var configuration = HomeToolbarConfiguration()
        configuration.addToToolbar(.buy)
        #expect(configuration.visibleItems == [.search, .buy, .scan, .actions])
        configuration.order = [.actions, .search] + configuration.order.filter { $0 != .actions && $0 != .search }
        configuration.addToToolbar(.fund)
        #expect(configuration.visibleItems == [.actions, .search, .buy, .scan, .fund])
    }

    @Test(arguments: [false, true]) func `the free place takes a button's room where an added button goes`(sharesBackground: Bool) throws {
        let items: [HomeToolbarItem] = [.search, .scan, .actions]
        let index = HomeToolbarLayout.getAddedItemIndex(in: items)
        let layout = HomeToolbarLayout(items: items, sharesBackground: sharesBackground, freePlaceIndex: index)
        let withButton = HomeToolbarLayout(items: [.search, .buy, .scan, .actions], sharesBackground: sharesBackground)
        #expect(layout.buttonsSpan == withButton.buttonsSpan)
        let freePlaceStart = try #require(layout.getFreePlaceStart(length: 400))
        #expect(freePlaceStart == withButton.getStart(of: try #require(withButton.slot(for: .buy)), length: 400))
    }

    @Test func `a field too narrow for its placeholder is a circle next to its buttons`() {
        let length: CGFloat = 300
        let after = HomeToolbarLayout(items: [.search, .buy, .fund, .scan, .actions], sharesBackground: true)
        // The buttons take 204 points, which leaves the field 96, short of its placeholder
        #expect(after.getFieldSpan(length: length) == 0...48)
        let before = HomeToolbarLayout(items: [.buy, .fund, .scan, .actions, .search], sharesBackground: true)
        #expect(before.getFieldSpan(length: length) == (length - 48)...length)
        let wide = HomeToolbarLayout(items: [.search, .actions], sharesBackground: true)
        #expect(wide.getFieldSpan(length: length) == 0...(length - 60))
    }

    @Test func `a field with no buttons beside it takes the whole toolbar`() {
        let layout = HomeToolbarLayout(items: [.search], sharesBackground: true)
        #expect(layout.buttonsSpan == 0)
        #expect(layout.slots.isEmpty)
    }

    @Test func `the toolbar refuses a button that would squeeze the field`() {
        var configuration = HomeToolbarConfiguration()
        for item in [HomeToolbarItem.accounts, .buy, .fund] { configuration.setShown(true, item) }
        // Six buttons after the field take 300 points with their gap, and the field keeps a button's width
        #expect(HomeToolbarLayout.canHold(.send, in: configuration, length: 300 + 48))
        #expect(!HomeToolbarLayout.canHold(.send, in: configuration, length: 299 + 48))
        #expect(HomeToolbarLayout.canHold(.fund, in: configuration, length: 100))
    }

    @Test(arguments: [false, true]) func `a narrow toolbar leaves out the buttons last in order`(sharesBackground: Bool) {
        let items: [HomeToolbarItem] = [.accounts, .fund, .search, .trade, .scan, .actions]
        func getFittingItems(length: CGFloat) -> [HomeToolbarItem] {
            HomeToolbarLayout.getFittingItems(items, sharesBackground: sharesBackground, length: length)
        }
        let span = HomeToolbarLayout(items: items, sharesBackground: sharesBackground).buttonsSpan
        #expect(getFittingItems(length: span + 48) == items)
        #expect(getFittingItems(length: span + 47) == [.accounts, .fund, .search, .trade, .actions])
        // The accounts and actions buttons stay when nothing else does
        #expect(getFittingItems(length: 100) == [.accounts, .search, .actions])
    }

    @Test func `a dragged button takes the place nearest to the finger`() {
        let order = HomeToolbarConfiguration().order
        let shownItems: Set<HomeToolbarItem> = [.search, .scan, .actions]
        func getVisibleOrder(toward position: CGFloat) -> [HomeToolbarItem] {
            HomeToolbarLayout.getOrder(
                moving: .scan,
                in: order,
                shownItems: shownItems,
                sharesBackground: true,
                toward: position,
                length: 334
            ).filter(shownItems.contains)
        }
        #expect(getVisibleOrder(toward: 20) == [.scan, .search, .actions])
        #expect(getVisibleOrder(toward: 262) == [.search, .scan, .actions])
        #expect(getVisibleOrder(toward: 320) == [.search, .actions, .scan])
        // Staying over its own place keeps the stored order, hidden items included
        #expect(HomeToolbarLayout.getOrder(
            moving: .scan, in: order, shownItems: shownItems, sharesBackground: true, toward: 262, length: 334
        ) == order)
    }
}
