import Foundation
import Perception
import WalletContext
import WalletCore

private let PERPS_ORDER_KIND = "perpsOrder"
private let PERPS_WITHDRAW_KIND = "withdraw"

/// How a long operation reads on its toast and its card, whatever its kind
public struct OperationDisplayData: Equatable, Identifiable {
    public enum Phase: Equatable {
        case inProgress
        /// Waits for the user, who continues it with the action
        case needsAction
        case completed
        /// Stopped; the status says where the funds it moved are
        case failed
    }

    public var id: String
    public var phase: Phase
    public var title: String
    /// What the operation is about, such as the market a buy is in
    public var subtitle: String
    /// What is happening now, or how it ended
    public var status: String
    /// The share of its steps done, from 0 to 1
    public var progress: Double
    public var image: URL?
    /// The card's button, which `AppActions.continueOperation` performs
    public var actionTitle: String?

    public init(id: String, phase: Phase, title: String, subtitle: String, status: String, progress: Double, image: URL? = nil,
                actionTitle: String? = nil) {
        self.id = id
        self.phase = phase
        self.title = title
        self.subtitle = subtitle
        self.status = status
        self.progress = progress
        self.image = image
        self.actionTitle = actionTitle
    }
}

/// A screen that shows one operation to its end, so no toast tells that end while it is on top
@MainActor public protocol OperationFollowingScreen: AnyObject {
    var followedOperationId: String? { get }
}

@MainActor public enum OperationDisplayAdapter {
    public struct AddonKind: Sendable {
        public let kind: String
        /// Nil while the add-on is off
        public let make: @MainActor @Sendable (ApiOperation) -> OperationDisplayData?

        public init(kind: String, make: @escaping @MainActor @Sendable (ApiOperation) -> OperationDisplayData?) {
            self.kind = kind
            self.make = make
        }
    }

    public static let addonKinds = AddonHooks<AddonKind>()

    /// Nil for a kind this version can't show, or one of a feature the backend config leaves out. With
    /// `hidesAmounts`, a Futures order shows its amounts as `***`, as a lock screen does while sensitive data is hidden.
    public static func make(_ operation: ApiOperation, hidesAmounts: Bool = false) -> OperationDisplayData? {
        switch operation.kind {
        case PERPS_ORDER_KIND:
            ConfigStore.shared.config?.isFuturesEnabled == true ? makePerpsOrder(operation, hidesAmounts: hidesAmounts) : nil
        default:
            addonKinds.all.first { $0.kind == operation.kind }?.make(operation)
        }
    }

    /// Whether the operation is a Futures order or withdrawal, which the Futures screens show too
    public nonisolated static func isPerpsOrder(_ operation: ApiOperation) -> Bool {
        operation.kind == PERPS_ORDER_KIND
    }

    /// Whether the operation takes the token from the wallet or pays it in, as a Futures withdrawal or the exit of a
    /// position pays USDC, so the token's page shows it too
    public static func movesToken(_ operation: ApiOperation, tokenId: String) -> Bool {
        guard let order = operation.order else { return operation.addonDeposit?.tokenId == tokenId }
        return order.deposit.map { $0.tokenId == tokenId } ?? (tokenId == PerpsFormatting.usdc.tokenId)
    }

    static func makePhase(_ state: ApiOperation.State) -> OperationDisplayData.Phase {
        switch state {
        case .running, .waiting, .unknown: .inProgress
        case .needsAuthorization: .needsAction
        case .completed: .completed
        case .needsAttention, .failed, .cancelled: .failed
        }
    }

    /// A running step counts as half done, so the progress moves when a step starts
    static func makeProgress(_ operation: ApiOperation) -> Double {
        guard operation.state != .completed, !operation.steps.isEmpty else { return 1 }
        let done = operation.steps.reduce(0.0) { sum, step in
            sum + (step.state == "done" ? 1 : step.state == "running" ? 0.5 : 0)
        }
        return done / Double(operation.steps.count)
    }
}

extension OperationDisplayAdapter {
    private static func makePerpsOrder(_ operation: ApiOperation, hidesAmounts: Bool) -> OperationDisplayData? {
        guard let order = operation.order else { return nil }
        let phase = makePhase(operation.state)
        let asset = PerpsStore.shared.asset(id: order.assetId)
        let actionTitle: String? = switch phase {
        case .needsAction: lang("$perps_operation_finish")
        case .failed: lang("Hide")
        case .inProgress, .completed: nil
        }
        let subtitle = order.deposit.map {
            hidesAmounts ? "\(hiddenAmount) \($0.symbol)" : PerpsFormatting.quantity($0.amount, symbol: $0.symbol)
        } ?? lang("PerpsWithdrawalToWallet")
        let image = order.kind == PERPS_WITHDRAW_KIND ? PerpsFormatting.usdc.image : asset?.image
        // A reduce or close that filled reads as done, even when the withdrawal of its proceeds stopped
        let titlePhase = phase == .failed && operation.stepState("trade") == "done" ? .completed : phase
        let money: (String?) -> String = { hidesAmounts ? hiddenAmount : PerpsFormatting.money($0) }
        return .init(id: operation.id, phase: phase, title: makePerpsOrderTitle(order, phase: titlePhase, symbol: asset?.symbol, money: money),
                     subtitle: subtitle, status: makePerpsOrderStatus(operation, order: order, money: money),
                     progress: makeProgress(operation), image: image.flatMap(URL.init(string:)), actionTitle: actionTitle)
    }

    private static let hiddenAmount = "***"

    /// Whether a Futures order that stopped left its funds in the Futures balance, as its status then says
    static func leavesFundsInBalance(_ operation: ApiOperation) -> Bool {
        guard let order = operation.order else { return false }
        return switch operation.error?.code {
        case "not_sent", "deposit_uncertain", "withdrawal_uncertain", "order_uncertain": false
        case "order_failed": order.deposit != nil
        default: true
        }
    }

    /// The titles of the order feedback the Futures screens show elsewhere
    private static func makePerpsOrderTitle(_ order: ApiOperation.PerpsOrder, phase: OperationDisplayData.Phase, symbol: String?,
                                            money: (String?) -> String) -> String {
        if order.kind == PERPS_WITHDRAW_KIND {
            let amount = money(order.amount)
            return switch phase {
            case .inProgress, .needsAction: L10n.operationWithdrawingTitle(amount: amount)
            case .completed: L10n.operationWithdrawnTitle(amount: amount)
            case .failed: L10n.operationWithdrawalFailedTitle(amount: amount)
            }
        }
        // A catalogue not read yet leaves the venue's name, the last part of the ID
        let asset = symbol ?? order.assetId.components(separatedBy: ":").last ?? ""
        let side = order.side == "short" ? lang("$perps_feedback_short") : order.side == "long" ? lang("$perps_feedback_long") : ""
        let leverage = order.leverage.map { "\($0)x" } ?? ""
        let title: String = switch (order.kind, phase) {
        case ("open", .inProgress), ("open", .needsAction): L10n.openingLeverageSideAsset(leverage: leverage, side: side, asset: asset)
        case ("open", .completed): L10n.leverageSideAssetOpened(leverage: leverage, side: side, asset: asset)
        case ("open", .failed): lang("Position Didn't Open")
        case ("close", .inProgress), ("close", .needsAction): L10n.closingLeverageSideAsset(leverage: leverage, side: side, asset: asset)
        case ("close", .completed): lang("Position Closed")
        case ("close", .failed): lang("Position Didn't Close")
        case ("reduce", .inProgress), ("reduce", .needsAction): L10n.reducingLeverageSideAsset(leverage: leverage, side: side, asset: asset)
        case ("reduce", .completed): lang("Position Reduced")
        case ("reduce", .failed): lang("Position Didn't Reduce")
        case (_, .inProgress), (_, .needsAction): L10n.increasingLeverageSideAsset(leverage: leverage, side: side, asset: asset)
        case (_, .completed): lang("Position Increased")
        case (_, .failed): lang("Position Didn't Increase")
        }
        return title.split(separator: " ", omittingEmptySubsequences: true).joined(separator: " ")
    }

    private static func makePerpsOrderStatus(_ operation: ApiOperation, order: ApiOperation.PerpsOrder,
                                             money: (String?) -> String) -> String {
        let isExit = order.deposit == nil
        switch operation.state {
        case .completed:
            guard isExit, order.kind != PERPS_WITHDRAW_KIND else { return money(order.amount) }
            // A reduce or close whose proceeds the venue did not offer to withdraw leaves them in the balance
            return order.withdrawalAmount.map { money($0) } ?? lang("$perps_operation_in_balance")
        case .needsAuthorization:
            return lang("$operation_step_authorize")
        case .needsAttention, .failed, .cancelled:
            return switch operation.error?.code {
            case "not_sent": lang("$operation_nothing_spent")
            case "deposit_uncertain", "withdrawal_uncertain": lang("$operation_check_activity")
            case "order_uncertain": lang("$operation_check_positions")
            case "order_failed" where isExit: lang("$perps_operation_nothing_changed")
            default: lang("$perps_operation_in_balance")
            }
        case .running, .waiting, .unknown:
            if operation.stepState("deposit") == "running" { return lang("$operation_step_deposit") }
            // The backend places the order once the deposit arrives
            if operation.stepState("deposit") == "done", operation.stepState("trade") != "done" { return lang("$operation_step_arrival") }
            if operation.stepState("withdrawal") == "running" { return lang("$operation_step_withdraw") }
            return lang("$operation_step_order")
        }
    }
}

/// What the toast and the in-progress sections show of the operations, so each operation shows in one of them
@Perceptible @MainActor public final class OperationsPresentation {
    public static let shared = OperationsPresentation()
    /// The operation the toast follows
    public var toastOperationId: String?
    /// While a confirmation starts an operation for the toast, when it began, per account. The sections leave out what
    /// starts meanwhile, so a screen under the confirmation shows no card that the toast is about to take.
    private var startTimes: [String: Int64] = [:]
    /// Operations whose end the toast showed
    @PerceptionIgnored private var toastEndedIds: Set<String> = []

    /// Call before the confirmation that starts an operation the toast will follow, and `endStart` once it closes
    public func beginStart(accountId: String) {
        startTimes[accountId] = Int64(Date().timeIntervalSince1970 * 1000)
    }

    public func endStart(accountId: String) {
        startTimes[accountId] = nil
    }

    /// The toast leaves an operation it followed to its end out of the sections
    public func releaseToast(_ operation: ApiOperation) {
        // The store forgets finished operations a day later, and they can't show again
        toastEndedIds = toastEndedIds.filter { OperationsStore.shared.operation(id: $0) != nil }
        if operation.state == .completed || operation.state == .cancelled { toastEndedIds.insert(operation.id) }
        if toastOperationId == operation.id { toastOperationId = nil }
    }

    /// The account's operations in progress, those waiting for the user, those that stopped until the user hides them,
    /// and those that just completed, newest first
    public func makeCards(accountId: String, where isIncluded: (ApiOperation) -> Bool = { _ in true }) -> [OperationDisplayData] {
        let store = OperationsStore.shared
        let startTime = startTimes[accountId]
        return (store.operations[accountId] ?? []).filter { operation in
            guard isIncluded(operation), operation.id != toastOperationId, !toastEndedIds.contains(operation.id) else { return false }
            if let startTime, operation.createdAt >= startTime { return false }
            return switch operation.state {
            case .completed: store.recentlyCompletedIds.contains(operation.id)
            case .cancelled: false
            default: true
            }
        }
        .sorted { $0.createdAt > $1.createdAt }
        .compactMap { OperationDisplayAdapter.make($0) }
    }

    /// The account's banners: the newest operation in progress, and the newest that stopped or waits for the user. A
    /// completed operation has none, and a stopped one has none once a later operation of its kind starts. A Futures order
    /// keeps its banner through operations and trades in other markets, unless it left its funds in the Futures balance,
    /// which every market spends from: the position of a close that stopped, or a result nobody knows, still needs a look.
    public func makeBanners(accountId: String, where isIncluded: (ApiOperation) -> Bool = { _ in true }) -> [OperationDisplayData] {
        let operations = OperationsStore.shared.operations[accountId] ?? []
        let cards = makeCards(accountId: accountId) { operation in
            guard isIncluded(operation) else { return false }
            guard operation.state == .needsAttention || operation.state == .failed else { return true }
            let isPerpsOrder = OperationDisplayAdapter.isPerpsOrder(operation)
            let isAnyMarket = !isPerpsOrder || OperationDisplayAdapter.leavesFundsInBalance(operation)
            let hasLaterOperation = operations.contains {
                $0.kind == operation.kind && $0.createdAt > operation.createdAt
                    && (isAnyMarket || $0.order?.assetId == operation.order?.assetId)
            }
            let hasLaterTrade = isPerpsOrder && PerpsStore.shared.operations.values.contains {
                $0.accountId == accountId && $0.id != operation.id && $0.createdAt > operation.updatedAt
                    && (isAnyMarket || $0.assetId == operation.order?.assetId)
            }
            return !hasLaterOperation && !hasLaterTrade
        }
        return [
            cards.first { $0.phase == .inProgress },
            cards.first { $0.phase == .failed || $0.phase == .needsAction },
        ].compactMap { $0 }
    }
}
