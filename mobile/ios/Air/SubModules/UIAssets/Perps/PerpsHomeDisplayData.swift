import UIComponents
import UIKit
import WalletContext
import WalletCore

/// Account-scoped, render-ready snapshots built by `PerpsHomeAdapter`.
public struct PerpsPositionsDisplayData {
    /// What the positions are of: Futures, or what an add-on trades
    public struct Product: Sendable {
        public typealias RowCellDequeuer = @MainActor (UICollectionView, IndexPath, PerpsPositionRowDisplayData) -> UICollectionViewCell

        let title: @Sendable (_ isViewOnly: Bool) -> String
        /// Draws the rows that carry a badge, which only an add-on's positions have
        let makeBadgeRowCell: (@MainActor @Sendable (PerpsPositionsSectionDataProvider) -> RowCellDequeuer)?

        public init(title: @escaping @Sendable (_ isViewOnly: Bool) -> String,
                    makeBadgeRowCell: (@MainActor @Sendable (PerpsPositionsSectionDataProvider) -> RowCellDequeuer)? = nil) {
            self.title = title
            self.makeBadgeRowCell = makeBadgeRowCell
        }

        public static let futures = Product { lang($0 ? "Open Positions" : "My Positions") }
    }
    public enum Status: Equatable { case loading, ready, unavailable(String) }
    public let accountID: String
    private let isViewOnly: Bool
    public var totalValue: BaseCurrencyAmount
    public var totalFormat: DecimalAmountFormatStyle<MBaseCurrency>?
    public var profitLoss: PerpsValue
    public var positions: [PerpsPositionRowDisplayData]
    public var hasOpenPositions: Bool { !positions.isEmpty || hasUnresolvedPositions }
    public var status: Status
    public var isStale: Bool
    /// The positions as last saved, faded and without taps
    public var isDimmed = false
    private let hasUnresolvedPositions: Bool

    public init(accountID: String, isViewOnly: Bool = false, totalValue: BaseCurrencyAmount,
                totalFormat: DecimalAmountFormatStyle<MBaseCurrency>? = nil, profitLoss: PerpsValue,
                positions: [PerpsPositionRowDisplayData], status: Status = .ready, isStale: Bool = false,
                hasUnresolvedPositions: Bool = false) {
        self.accountID = accountID
        self.isViewOnly = isViewOnly
        self.totalValue = totalValue
        self.totalFormat = totalFormat
        self.profitLoss = profitLoss
        self.positions = positions
        self.status = status
        self.isStale = isStale
        self.hasUnresolvedPositions = hasUnresolvedPositions
    }

    func title(for product: Product) -> String {
        product.title(isViewOnly)
    }

    public func shouldAnimatePositionsChange(from previous: Self?) -> Bool {
        guard let previous, previous.accountID == accountID else { return false }
        let previousIDs = previous.status == .ready ? previous.positions.map(\.id) : []
        let currentIDs = status == .ready ? positions.map(\.id) : []
        return previousIDs != currentIDs
    }
}

public struct PerpsPositionRowDisplayData: Identifiable {
    public let id: String
    public var token: ApiToken
    public var detail: String
    public var value: String
    public var profitLoss: PerpsValue
    public var isAtRisk: Bool
    /// Set for an add-on's position, whose row shows it beside `detail`
    public var badge: PerpsValue?
    public var valueTone: PerpsValue.Tone

    public init(id: String, token: ApiToken, detail: String, value: String,
                profitLoss: PerpsValue, isAtRisk: Bool = false, badge: PerpsValue? = nil, valueTone: PerpsValue.Tone = .neutral) {
        self.id = id
        self.token = token
        self.detail = detail
        self.value = value
        self.profitLoss = profitLoss
        self.isAtRisk = isAtRisk
        self.badge = badge
        self.valueTone = valueTone
    }
}

public struct PerpsOperationStatusDisplayData {
    public let title: String
    public let message: String
    public let onSelect: @MainActor () -> Void
    public let onDismiss: @MainActor () -> Void

    public init(title: String, message: String, onSelect: @escaping @MainActor () -> Void, onDismiss: @escaping @MainActor () -> Void) {
        self.title = title; self.message = message; self.onSelect = onSelect; self.onDismiss = onDismiss
    }
}

/// The Hyperliquid balance a withdrawal can send back to the wallet.
public struct PerpsBalanceWithdrawalRowDisplayData {
    public var token: ApiToken
    public var balance: String
    /// A view account sees its balance and cannot withdraw it.
    public var canWithdraw: Bool
    public var isStale: Bool
    /// The balance as last saved, faded
    public var isDimmed: Bool
    public var isPreparing: Bool

    public init(token: ApiToken, balance: String, canWithdraw: Bool = true, isStale: Bool = false, isDimmed: Bool = false, isPreparing: Bool = false) {
        self.token = token
        self.balance = balance
        self.canWithdraw = canWithdraw
        self.isStale = isStale
        self.isDimmed = isDimmed
        self.isPreparing = isPreparing
    }
}

public struct PerpsHomeDisplayData {
    public var positions: PerpsPositionsDisplayData
    /// Set when the account cannot use Futures. It replaces the balance summary, the positions and the balance row.
    public var accountNotice: String?
    /// What the user's region leaves, under the summary
    public var regionStatus: StatusRowDisplayData?
    /// When the positions shown were saved, as reads keep failing, in place of `regionStatus`
    public var dataStatus: StatusRowDisplayData?
    public var balanceWithdrawal: PerpsBalanceWithdrawalRowDisplayData?
    public var operationStatus: PerpsOperationStatusDisplayData?
    /// The banners of the Futures orders and withdrawals the SDK follows as long operations, under the positions
    public var operations: [OperationDisplayData] = []
    public var marketSections: [MarketSectionDisplayData]
    public var isMarketStale: Bool
    public var activities: [PerpsTradeActivity]
    public var isActivityStale: Bool
    public var showsOnboarding: Bool

    public init(positions: PerpsPositionsDisplayData, accountNotice: String? = nil, balanceWithdrawal: PerpsBalanceWithdrawalRowDisplayData? = nil,
                operationStatus: PerpsOperationStatusDisplayData? = nil,
                marketSections: [MarketSectionDisplayData] = [], isMarketStale: Bool = false,
                activities: [PerpsTradeActivity] = [], isActivityStale: Bool = false, showsOnboarding: Bool = false) {
        self.positions = positions
        self.accountNotice = accountNotice
        self.balanceWithdrawal = balanceWithdrawal
        self.operationStatus = operationStatus
        self.marketSections = marketSections
        self.isMarketStale = isMarketStale
        self.activities = activities
        self.isActivityStale = isActivityStale
        self.showsOnboarding = showsOnboarding
    }
}

public enum PerpsHomeAction: Equatable {
    case position(String)
    case allPositions
    case withdrawBalance
    case refresh
    case marketToken(sectionID: String, tokenID: String)
    case marketSection(String)
    case activity(String)
}

extension PerpsPositionsDisplayData {
    /// How faded a row shows what was last saved
    static let dimmedAlpha: CGFloat = 0.5
}
