
import Foundation
import WalletContext

/// A perps operation that moves the wallet's money: one row of the backend journal, sent by the backend transport
/// (`<journalId>::backend-perps`), or the local row the SDK shows until that row arrives (`<journalId>::local`).
///
/// | direction | status    | stage     | what it is                                      |
/// |-----------|-----------|-----------|-------------------------------------------------|
/// | deposit   | pending*  | any       | the operation, under way                        |
/// | deposit   | completed | executed  | the operation                                   |
/// | deposit   | failed    | any       | hidden: the wallet's transfer is shown          |
/// | withdraw  | pending*  | any       | the operation with its withdrawal, under way    |
/// | withdraw  | completed | withdrawn | the operation with its withdrawal               |
/// | withdraw  | completed | executed  | the operation alone: nothing reached the wallet |
///
/// The words the SDK spells (`status`, `stage`, `direction`, `source` and the ones of `operation`) are kept as
/// strings: the row goes back to the SDK with every reconciliation, and a word this build does not know must
/// neither fail the update that carries the row nor change on the way back.
public struct ApiFuturesActivity: BaseActivity, Codable, Equatable, Hashable, Sendable {

    // BaseActivity
    public let id: String
    public var kind: String = "perps"
    public var shouldHide: Bool?
    public let externalMsgHashNorm: String?
    public let traceId: String?
    public var shouldReload: Bool?
    public var shouldLoadDetails: Bool?
    public var extra: BaseActivityExtra?

    public let timestamp: Int64
    /// The outcome, where `stage` is the progress: `pendingTrusted` (`pending` on a local row) while the operation is
    /// under way, `completed` once it is over, `failed` only on a deposit, which is hidden then
    public var status: String
    /// The token the wallet sends or receives
    public let tokenId: String
    /// Human amount of that token, unsigned: `direction` tells which way it goes
    public let amount: String
    /// The chain transactions of the wallet leg, as the journal names them
    public let hashes: [String]
    /// The position trade the row belongs to. A deposit or a withdrawal on its own has none.
    public let operation: PositionOperation?
    /// `deposit` or `withdraw`
    public let direction: String
    /// A deposit goes `pending`, `deposited`, `executed`; a withdrawal `executed`, `withdrawPending`, `withdrawn`
    public let stage: String
    /// Only on a deposit: `bridge` burns USDC on Arbitrum through CCTP, `nearIntents` swaps an origin asset
    public let source: String?
    public let deposit: Deposit?
    public let withdrawal: Withdrawal?

    public struct PositionOperation: Codable, Equatable, Hashable, Sendable {
        /// `open`, `increase`, `reduce`, `close`, `leverage` or `liquidate`
        public let kind: String
        public let positionId: String
        /// Catalogue id of the market
        public let assetId: String
        /// `long` or `short`
        public let side: String
        public let leverage: Int?
        /// Exchange order id, once the order was accepted: the trade history names the same order by it
        public let orderId: Int64?
        /// What the fill of a reduce or a close realized, in USDC, before fees: positive is a profit
        public let realizedPnl: String?
    }

    public struct Deposit: Codable, Equatable, Hashable, Sendable {
        public let grossAmount: String
        public let bridgeFee: String
        public let creditedAmount: String
        /// Chain `txHash` was broadcast on. Arbitrum for a CCTP burn, the origin chain for Near Intents.
        public let chain: String?
        public let txHash: String?
        /// 1Click swap id. A Near Intents swap shows the same value as its Swap ID.
        public let correlationId: String?
        /// The address a Near Intents deposit is sent to. Absent for a CCTP burn.
        public let depositAddress: String?
        public let depositMemo: String?
    }

    public struct Withdrawal: Codable, Equatable, Hashable, Sendable {
        public let amount: String
        public let bridgeFee: String
        public let receivedAmount: String
        public let txHash: String?
        public let status: String
    }
}

public extension ApiFuturesActivity {
    /// The transfer brings money to the wallet
    var isIncoming: Bool {
        direction == "withdraw"
    }

    /// The operation is still under way
    var isPending: Bool {
        status == "pending" || status == "pendingTrusted"
    }

    var isError: Bool {
        status == "failed" || status == "expired"
    }

    /// Whether the wallet's money moves, or may still move, with the operation. A deposit that failed is the transfer
    /// the wallet made, which stands for it; a withdrawal that stopped at its order brought the wallet nothing.
    var hasWalletLeg: Bool {
        if direction == "deposit" {
            return status != "failed"
        }
        return !(status == "completed" && stage == "executed")
    }

    /// The row is called by the trade the wallet asked for, or by the bare transfer when it funds or settles no trade
    var title: String {
        switch operation?.kind ?? "" {
        case "open": lang("$futures_operation_open")
        case "increase": lang("$futures_operation_increase")
        case "reduce": lang("$futures_operation_reduce")
        case "close": lang("$futures_operation_close")
        case "leverage": lang("$futures_operation_leverage")
        case "liquidate": lang("Position Liquidated")
        default: lang(direction == "deposit" ? "Futures Deposit" : "Futures Withdrawal")
        }
    }
}

public extension ApiFuturesActivity.PositionOperation {
    /// The ticker the asset id ends with, as in "BTC" for `hyperliquid:hl:BTC`: the name of a market the catalogue
    /// has not loaded
    var assetTicker: String {
        assetId.split(separator: ":").last.map(String.init) ?? assetId
    }

    /// The market, the leverage and the side, as in "BTC 5x Long"
    func positionLabel(symbol: String?) -> String {
        let ticker = symbol ?? assetTicker
        guard let positionSide = ApiPerpsPositionSide(rawValue: side) else { return ticker }
        let direction = lang(positionSide == .long ? "Long" : "Short")
        guard let leverage, leverage > 0 else { return ticker + " " + direction }
        return ticker + " " + L10n.perpsLeverageDirection(
            leverage: leverage.formatted(.number.locale(.forNumberFormatters)),
            direction: direction
        )
    }
}

public extension ApiFuturesActivity {
    /// The trade of the row, for the receipt that shows a trade of the Futures history. The row knows the trade by its
    /// journal: the market, the side, the leverage and the transfer to or from the wallet. What only the venue reports
    /// (the price, the size, the P&L) stays empty until the history brings the trade itself.
    ///
    /// A leverage change is no trade of the history, and a bare transfer belongs to no market, so they have none.
    func buildFill(asset: ApiPerpsAsset?) -> ApiPerpsFill? {
        guard let operation, let positionSide = ApiPerpsPositionSide(rawValue: operation.side) else { return nil }
        let eventKind: ApiPerpsFillEvent
        switch operation.kind {
        case "open": eventKind = .opened
        case "increase": eventKind = .increased
        case "reduce": eventKind = .reduced
        case "close": eventKind = .closed
        case "liquidate": eventKind = .liquidated
        default: return nil
        }
        let fillDeposit: ApiPerpsFill.Deposit? = direction == "deposit" ? deposit.map {
            ApiPerpsFill.Deposit(grossAmount: $0.grossAmount, bridgeFee: $0.bridgeFee, creditedAmount: $0.creditedAmount,
                                 chain: $0.chain, txHash: $0.txHash)
        } : nil
        let fillWithdrawal: ApiPerpsFill.Withdrawal? = direction == "deposit" ? nil : withdrawal.map {
            ApiPerpsFill.Withdrawal(amount: $0.amount, bridgeFee: $0.bridgeFee, receivedAmount: $0.receivedAmount,
                                    txHash: $0.txHash, status: $0.status)
        }
        return ApiPerpsFill(
            activityId: getParsedTxId(id: id).hash,
            leverage: operation.leverage,
            deposit: fillDeposit,
            withdrawal: fillWithdrawal,
            // The receipt finds the market by its wire name
            coin: asset?.name ?? operation.assetTicker,
            oid: operation.orderId,
            time: timestamp,
            feeToken: PerpsFormatting.usdc.symbol,
            eventKind: eventKind,
            positionSide: positionSide
        )
    }
}
