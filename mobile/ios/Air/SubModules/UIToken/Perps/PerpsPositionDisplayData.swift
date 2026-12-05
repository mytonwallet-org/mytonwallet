import Foundation
import UIComponents
import WalletCore
import WalletContext

/// A caller-owned position snapshot. Equity, P&L, funding, and history are never calculated by the UI.
public struct PerpsPositionDisplayData {
    public var id: String
    public var market: PerpsMarketDisplayData
    public var direction: PerpsTradeDirection
    public var leverage: Int
    public var equity: BaseCurrencyAmount
    public var profitLoss: Value
    public var invested: String
    public var entryPrice: String
    /// The market's mark price, which the position's profit or loss follows
    public var currentPrice: String
    public var liquidationPrice: String?
    public var positionSize: String
    public var fundingPayments: Value
    public var activities: [PerpsTradeActivity]
    public var activityTitle: String
    public var chartOverlay = PerpsPositionChartOverlay()
    public var isActivityStale = false
    /// The market catalogue that `currentPrice` comes from is stale, while the positions may be fresh
    public var isCurrentPriceStale = false
    /// Closing can stay open where the region allows nothing else
    public var canClose = false
    /// The region stops closing too, so the close button shows a lock as well
    public var isCloseLocked = false
    /// The lists mark such a position with "!"
    public var isNearLiquidation = false

    public typealias Value = PerpsValue

    public init(
        id: String, market: PerpsMarketDisplayData, direction: PerpsTradeDirection, leverage: Int,
        equity: BaseCurrencyAmount, profitLoss: Value, invested: String, entryPrice: String,
        currentPrice: String, liquidationPrice: String?, positionSize: String, fundingPayments: Value,
        activities: [PerpsTradeActivity] = [], activityTitle: String = lang("Activity")
    ) {
        self.id = id
        self.market = market
        self.direction = direction
        self.leverage = leverage
        self.equity = equity
        self.profitLoss = profitLoss
        self.invested = invested
        self.entryPrice = entryPrice
        self.currentPrice = currentPrice
        self.liquidationPrice = liquidationPrice
        self.positionSize = positionSize
        self.fundingPayments = fundingPayments
        self.activities = activities
        self.activityTitle = activityTitle
    }
}

public struct PerpsPositionChartOverlay: Equatable {
    public struct Trade: Equatable {
        public enum Direction: Equatable {
            case buy
            case sell
            case liquidation
        }

        /// The trade's row in `activities`
        public var id: String
        /// Unix seconds, as the chart history
        public var timestamp: TimeInterval
        public var price: Double
        public var direction: Direction
    }

    public var trades: [Trade] = []
    public var entryPrice: Double?
    public var liquidationPrice: Double?
}

public enum PerpsPositionAction {
    case edit
    case close
    case activity(String)
}
