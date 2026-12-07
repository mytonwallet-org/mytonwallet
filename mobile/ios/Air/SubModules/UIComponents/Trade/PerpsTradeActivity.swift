import UIKit
import WalletContext
import WalletCore

/// One futures trade as listed in the account and market activity.
public struct PerpsTradeActivity: Identifiable {
    private enum DateValue {
        case text(String)
        case timestamp(Date)
    }

    public let id: String
    public var event: ApiPerpsFillEvent
    public var title: String
    /// Direction with the leverage the trade used, when the venue reports it.
    public var badge: String
    private let dateValue: DateValue
    public var date: String { formatDate(relativeTo: .now) }
    public var amount: PerpsValue
    public var detail: String
    /// An order that failed, which made no trade.
    public private(set) var isFailed = false
    /// Set for an order or withdrawal the SDK runs as a long operation: a clock while it runs, a cross once it stopped
    public private(set) var operationStatus: ActivityAccessoryStatus?
    /// A reduction that a liquidation forced, which leaves the rest of the position open.
    public private(set) var isPartialLiquidation = false

    public init(id: String, event: ApiPerpsFillEvent, title: String, badge: String, date: String,
                amount: PerpsValue, detail: String) {
        self.id = id
        self.event = event
        self.title = title
        self.badge = badge
        self.dateValue = .text(date)
        self.amount = amount
        self.detail = detail
    }

    public init(fill: ApiPerpsFill, asset: ApiPerpsAsset) {
        let symbol = asset.symbol
        id = fill.id
        event = fill.eventKind
        title = switch fill.eventKind {
        case .opened: L10n.perpsActivityOpened(asset: symbol)
        case .increased: L10n.perpsActivityIncreased(asset: symbol)
        case .reduced: fill.isPartialLiquidation == true
            ? L10n.perpsActivityPartiallyLiquidated(asset: symbol) : L10n.perpsActivityReduced(asset: symbol)
        case .closed: L10n.perpsActivityClosed(asset: symbol)
        case .liquidated: L10n.perpsActivityLiquidated(asset: symbol)
        }
        badge = Self.badge(side: fill.positionSide, leverage: fill.leverage)
        isPartialLiquidation = fill.isPartialLiquidation == true
        if fill.status == "failed" {
            // As a failed swap and a stopped operation: the trade's own icon in red with a cross in the corner, and "Failed"
            // before the date
            let notional = fill.notional.flatMap(Double.init) ?? 0
            amount = .init(notional > 0 ? PerpsFormatting.roundedMoney(fill.notional) : "")
            detail = notional > 0 ? lang("Trade Size") : ""
            isFailed = true
            operationStatus = .failed
        } else {
            // What a trade put in, as its receipt shows it, where the journal knows the collateral before and after it; the
            // venue alone records only the traded notional
            let invested = Self.invested(fill)
            if fill.eventKind.realizesProfitLoss {
                amount = PerpsFormatting.profitLoss(fill.netPnl, isRounded: true)
                detail = Self.profitLossCaption(fill.netPnl)
            } else if let invested {
                amount = .init(PerpsFormatting.roundedMoney(invested))
                detail = lang("Invested")
            } else {
                amount = .init(PerpsFormatting.roundedMoney(fill.notional))
                detail = lang("Trade Size")
            }
        }
        dateValue = .timestamp(Date(timeIntervalSince1970: Double(fill.time) / 1000))
    }

    /// An order or withdrawal that runs as a long operation, or stopped. Nil once it completed, when its trade lists instead.
    /// As a swap in progress or failed, it keeps the title and badge its trade has, with a clock or a cross in the
    /// corner of its icon and the status before the date.
    init?(operation: ApiOperation, display: OperationDisplayData, symbol: String?) {
        guard let order = operation.order else { return nil }
        switch display.phase {
        case .inProgress, .needsAction: operationStatus = .pendingTrusted
        case .failed: operationStatus = .failed
        case .completed:
            #if DEBUG
            // A sample has no trade to list in its place
            guard operation.id.hasPrefix("sample-") else { return nil }
            operationStatus = nil
            #else
            return nil
            #endif
        }
        id = operation.id
        event = switch order.kind {
        case "open": .opened
        case "increase": .increased
        case "close": .closed
        default: .reduced
        }
        let asset = symbol ?? order.assetId
        if order.kind == "withdraw" {
            title = lang("Futures Withdrawal")
            badge = ""
        } else {
            title = switch event {
            case .opened: L10n.perpsActivityOpened(asset: asset)
            case .increased: L10n.perpsActivityIncreased(asset: asset)
            case .closed: L10n.perpsActivityClosed(asset: asset)
            default: L10n.perpsActivityReduced(asset: asset)
            }
            badge = order.side.flatMap(ApiPerpsPositionSide.init(rawValue:)).map { Self.badge(side: $0, leverage: order.leverage) } ?? ""
        }
        amount = .init(PerpsFormatting.roundedMoney(order.amount))
        detail = ""
        dateValue = .timestamp(Date(timeIntervalSince1970: Double(operation.createdAt) / 1000))
    }

    /// The account's Futures orders and withdrawals that run as long operations or stopped, newest first, which
    /// Activity lists above the trades. `assetId` keeps those of one market.
    @MainActor public static func makeOperations(accountId: String, assetId: String? = nil) -> [PerpsTradeActivity] {
        let hidesAmounts = AppStorageHelper.isSensitiveDataHidden
        return (OperationsStore.shared.operations[accountId] ?? [])
            .filter { OperationDisplayAdapter.isPerpsOrder($0) && (assetId == nil || $0.order?.assetId == assetId) }
            .sorted { $0.createdAt > $1.createdAt }
            .compactMap { operation in
                OperationDisplayAdapter.make(operation, hidesAmounts: hidesAmounts).flatMap {
                    PerpsTradeActivity(operation: operation, display: $0,
                                       symbol: operation.order.flatMap { PerpsStore.shared.asset(id: $0.assetId)?.symbol })
                }
            }
    }

    /// The collateral a trade added, when both sides of it are known and it added any. Only an open starts from nothing.
    private static func invested(_ fill: ApiPerpsFill) -> String? {
        let locale = Locale(identifier: "en_US_POSIX")
        let before = fill.collateralBefore ?? (fill.eventKind == .opened ? "0" : nil)
        guard let after = fill.collateralAfter.flatMap({ Decimal(string: $0, locale: locale) }),
              let before = before.flatMap({ Decimal(string: $0, locale: locale) }) else { return nil }
        let added = after - before
        return added > 0 ? "\(added)" : nil
    }

    /// As on Android and Classic. A hidden balance masks it along with the amount, as it tells the sign.
    private static func profitLossCaption(_ amount: String?) -> String {
        guard let amount, let decimal = Decimal(string: amount) else { return lang("Profit and Loss") }
        return lang(decimal < 0 ? "Loss" : "Profit")
    }

    private static func badge(side: ApiPerpsPositionSide, leverage: Int?) -> String {
        let direction = lang(side == .long ? "Long" : "Short")
        guard let leverage, leverage > 0 else { return direction }
        return L10n.perpsLeverageDirection(leverage: leverage.formatted(.number.locale(.forNumberFormatters)), direction: direction)
    }

    func formatDate(
        relativeTo now: Date,
        calendar: Calendar = LocalizationSupport.shared.calendar,
        locale: Locale = LocalizationSupport.shared.locale
    ) -> String {
        switch dateValue {
        case .text(let text):
            return text
        case .timestamp(let time):
            let format = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone)
            let date = ActivityDateFormatting.shortDateText(for: time, relativeTo: now, calendar: calendar, locale: locale)
                + " · " + time.formatted(format.hour().minute())
            guard let operationStatus else { return date }
            return lang(operationStatus == .failed ? "Failed" : "In Progress") + " · " + date
        }
    }
}

public final class PerpsTradeActivityCell: ActivitySummaryCell, ActivityDateDisplaying {
    private var activity: PerpsTradeActivity?

    public func configure(_ activity: PerpsTradeActivity, isStale: Bool, accessibilityPrefix: String) {
        self.activity = activity
        let amount = NSAttributedString(string: activity.amount.text, attributes: [.foregroundColor: activity.amount.tone.uiColor])
        let liquidated = activity.event == .liquidated || activity.isPartialLiquidation
        let symbol = activity.event == .opened || activity.event == .increased ? "arrow.up" : "arrow.down"
        let glyph = liquidated ? UIImage.airBundle("PerpsActivityLiquidated")
            : UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .semibold))!
        configure(title: activity.title, badge: activity.badge, date: activity.date, amount: amount, detail: activity.detail,
                  // Red once it failed, as a failed swap
                  image: glyph, gradientColors: liquidated || activity.operationStatus == .failed ? UIColor.air.redGradient
                      : UIColor.air.blueGradient,
                  accessibilityIdentifier: accessibilityPrefix + activity.id, canSelect: true, isStale: isStale)
        icon.configureActivityAccessory(activity.operationStatus)
    }

    @discardableResult public func updateDate(relativeTo now: Date) -> Date? {
        guard let activity else { return nil }
        let date = activity.formatDate(relativeTo: now)
        if dateLabel.text != date {
            dateLabel.text = date
            accessibilityLabel = [activity.title, activity.badge, date].filter { !$0.isEmpty }.joined(separator: ", ")
        }
        return nil
    }

    public override func prepareForReuse() {
        super.prepareForReuse()
        activity = nil
    }
}
