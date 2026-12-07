import Foundation
import WalletCore
import WalletContext

/// An adapter-owned quote, already priced and validated for review. No order is built by the view.
public struct PerpsOrderReviewDisplayData {
    public enum Operation: String, Sendable { case open, increase, reduce, close }
    public enum Mode {
        case open
        case increase(PerpsPositionChange)
        case reduce(PerpsPositionChange)
        case close(PerpsPositionClosing)

        public var operation: Operation {
            switch self {
            case .open: .open
            case .increase: .increase
            case .reduce: .reduce
            case .close: .close
            }
        }

        var previous: PerpsPositionChange? {
            switch self {
            case .increase(let values), .reduce(let values): values
            default: nil
            }
        }

        var title: String {
            switch self {
            case .open: lang("Open Position")
            case .increase: lang("Increase Position")
            case .reduce: lang("Reduce Position")
            case .close: lang("Close Position")
            }
        }

        /// What the operation has set out to do with `position`, as the web app's toast says it
        func startedTitle(position: String) -> String {
            switch self {
            case .open: L10n.perpsToastOpening(position: position)
            case .increase: L10n.perpsToastIncreasing(position: position)
            case .reduce: L10n.perpsToastReducing(position: position)
            case .close: L10n.perpsToastClosing(position: position)
            }
        }

        /// What the operation did, as its receipt titles it
        public var completedTitle: String {
            switch self {
            case .open: lang("Position Opened")
            case .increase: lang("Position Increased")
            case .reduce: lang("Position Reduced")
            case .close: lang("Position Closed")
            }
        }
    }
    public enum Status: Equatable {
        case ready
        case loading
        case unavailable(String)
        case positionChanged
    }

    public var mode: Mode = .open
    public var token: ApiToken
    public var direction: PerpsTradeDirection
    public var leverage: Int
    public var margin: BaseCurrencyAmount
    var summaryTone: PerpsValue.Tone {
        mode.operation == .close ? .init(signOf: margin.amount) : .neutral
    }
    public var positionSize: String
    public var price: String
    /// How far the order may fill from `price`, as a fraction of it. Nil for an order the review doesn't bound.
    public var slippage: Double?
    public var liquidationPrice: String?
    public var paymentAmount: String
    public var paymentHint: String?
    public var remainingCollateral: String?
    public var status: Status = .ready
    public var arePricesUpdated = false
    /// Set when the order also changes the whole Hyperliquid account.
    public var accountNotice: String?
    public var paymentToken: ApiToken

    /// What the order has set out to do, such as "Closing BTC Long 10x": the toast after the passcode says no more,
    /// as the order is still under way and its banners follow it to the end
    public var startedTitle: String {
        let position = L10n.perpsFeedbackPosition(leverage: "\(leverage)x", direction: lang(direction == .long ? "Long" : "Short"), asset: token.symbol)
        return mode.startedTitle(position: position)
    }

    public init(token: ApiToken, direction: PerpsTradeDirection, leverage: Int,
                margin: BaseCurrencyAmount, positionSize: String, price: String, liquidationPrice: String?,
                paymentAmount: String, paymentToken: ApiToken) {
        self.token = token
        self.direction = direction
        self.leverage = leverage
        self.margin = margin
        self.positionSize = positionSize
        self.price = price
        self.liquidationPrice = liquidationPrice
        self.paymentAmount = paymentAmount
        self.paymentToken = paymentToken
    }
}

public struct PerpsFeeRow: Identifiable {
    public var id: String
    public var title: String
    public var value: String
}

/// Identifies one confirmation; an update for an older one is ignored.
public struct PerpsOrderReviewRequest {
    public let id: UUID
}
