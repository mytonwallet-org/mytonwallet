import UIKit
import WalletContext

/// A drag that is rearranging the home toolbar
public struct HomeToolbarEdit: Equatable, Sendable {
    /// The dragged item, whose button stays empty
    public var item: HomeToolbarItem
    public var order: [HomeToolbarItem]
    /// Whether the toolbar keeps the place where the item would drop
    public var reservesSlot: Bool
    /// Whether the field would drop as a circle at an end of the toolbar; `nil` keeps it as it is stored
    public var isFieldCompact: Bool?

    public init(item: HomeToolbarItem, order: [HomeToolbarItem], reservesSlot: Bool, isFieldCompact: Bool? = nil) {
        self.item = item
        self.order = order
        self.reservesSlot = reservesSlot
        self.isFieldCompact = isFieldCompact
    }
}

public extension HomeToolbarItem {
    var title: String {
        switch self {
        case .search: lang("Search")
        // The avatar opens Settings
        case .accounts: lang("Settings")
        case .scan: lang("Scan QR")
        case .actions: lang("Actions")
        case .buy: lang("Buy")
        case .fund: lang("Fund")
        case .trade: lang("Trade")
        case .sell: lang("Sell")
        case .send: lang("Send")
        case .earn: lang("Earn")
        }
    }

    var toolbarAccessibilityIdentifier: String {
        self == .scan ? "home_scan_qr_button" : "home_toolbar_\(rawValue)_button"
    }

    /// The glyph of the item's toolbar button: its actions menu glyph, drawn at the size and stroke of the toolbar's
    /// plus. The accounts button shows the wallet's avatar instead. Buttons use drawn glyphs: a button draws a symbol larger
    /// than the image view of the copy that lands on it.
    @MainActor
    func makeToolbarImage() -> UIImage? {
        switch self {
        case .accounts:
            nil
        case .search:
            UIImage(systemName: "magnifyingglass", withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .medium))
        case .scan: UIImage.airBundle("ToolbarScan")
        case .actions:
            UIImage.airBundle("UniversalSearchPlus").withRenderingMode(.alwaysTemplate)
        case .buy: UIImage.airBundle("ToolbarBuy")
        case .fund: UIImage.airBundle("ToolbarFund")
        case .trade: UIImage.airBundle("ToolbarTrade")
        case .sell: UIImage.airBundle("ToolbarSell")
        case .send: UIImage.airBundle("ToolbarSend")
        case .earn: UIImage.airBundle("ToolbarEarn")
        }
    }

    /// The title of the action's button under the wallet card
    var cardTitle: String {
        assert(isAction, "\(self) is not an action")
        return switch self {
        case .fund: lang("Fund")
        case .send: lang("Send")
        case .trade: lang("Trade")
        case .earn: lang("Earn")
        case .sell: lang("Sell")
        case .buy: lang("Buy")
        case .scan: lang("Scan")
        case .search, .accounts, .actions: ""
        }
    }

    /// The glyph of the action's button under the wallet card
    @MainActor
    var cardImage: UIImage? {
        assert(isAction, "\(self) is not an action")
        return switch self {
        case .fund: WActionButtonIcon.fund
        case .send: WActionButtonIcon.send
        case .trade: WActionButtonIcon.trade
        case .earn: WActionButtonIcon.earn
        case .sell: WActionButtonIcon.sell
        case .buy: WActionButtonIcon.buy
        case .scan: WActionButtonIcon.scan
        case .search, .accounts, .actions: nil
        }
    }

    /// The identifier UI tests find the action's button under the wallet card by
    var cardAccessibilityIdentifier: String {
        "header_action_\(self == .trade ? "swap" : rawValue)"
    }

    /// The colored square behind the action's glyph in the actions menu
    var actionMenuBackgroundAssetName: String {
        assert(isAction, "\(self) is not an action")
        return switch self {
        case .buy: "ActionMenuBuyBackground"
        case .fund: "ActionMenuFundBackground"
        case .trade: "ActionMenuTradeBackground"
        case .sell: "ActionMenuSellBackground"
        case .send: "ActionMenuSendBackground"
        case .earn: "ActionMenuEarnBackground"
        case .scan, .search, .accounts, .actions: "ActionMenuScanBackground"
        }
    }

    /// The action's glyph in the actions menu
    var actionMenuGlyphAssetName: String {
        assert(isAction, "\(self) is not an action")
        return switch self {
        case .buy: "ActionMenuBuyGlyph"
        case .fund: "ActionMenuFundGlyph"
        case .trade: "ActionMenuTradeGlyph"
        case .sell: "ActionMenuSellGlyph"
        case .send: "ActionMenuSendGlyph"
        case .earn: "ActionMenuEarnGlyph"
        case .scan, .search, .accounts, .actions: "ActionMenuScanGlyph"
        }
    }

    /// The glyph's size on the actions menu's tile, `ActionMenuTileView.size` wide
    var actionMenuGlyphSize: CGSize {
        assert(isAction, "\(self) is not an action")
        return switch self {
        case .buy: CGSize(width: 41, height: 37)
        case .fund: CGSize(width: 28, height: 34)
        case .trade: CGSize(width: 35, height: 42)
        case .sell: CGSize(width: 24, height: 40)
        case .send: CGSize(width: 28, height: 34)
        case .earn: CGSize(width: 36.002, height: 35.1)
        case .scan, .search, .accounts, .actions: CGSize(width: 33.841, height: 33.841)
        }
    }
}
