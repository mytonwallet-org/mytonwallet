#if DEBUG
import Foundation
import UIToken
import WalletContext
import WalletCore

private let QUOTE_LIFETIME: TimeInterval = 60
/// Hyperliquid's taker fee and the service fee, as shares of the traded notional
private let EXCHANGE_FEE_RATE = 0.000_45
private let SERVICE_FEE_RATE = 0.000_25
/// The CCTP fee of a deposit from the wallet, and of proceeds sent back to it
private let BRIDGE_FEE = 0.2
/// What the paymaster takes for a gasless deposit
private let DEPOSIT_GAS_USDC = 0.05
/// The Arbitrum USDC the sample wallet pays orders with, which the order form shows as the wallet's
let PERPS_SAMPLE_WALLET_USDC = 1_000.0
private let WALLET_USDC = PERPS_SAMPLE_WALLET_USDC
private let FUTURES_BALANCE = 150.0
/// A position is liquidated once its loss takes this share of its margin
private let LIQUIDATION_MARGIN_SHARE = 0.9
/// How far along the way to its liquidation price a position is near it, as the SDK tells
private let NEAR_LIQUIDATION_SHARE = 0.8
private let DEFAULT_SLIPPAGE = 0.05
private let MINIMUM_ORDER_USD = 10.0
private let MINIMUM_WITHDRAWAL_USD = 1.0
private let AMOUNT_TOLERANCE = 0.000_001
private let READ_INTERVAL: Duration = .seconds(20)
private let DEPOSIT_SENT_DELAY: Duration = .seconds(3)
private let ORDER_PLACED_DELAY: Duration = .milliseconds(3_500)
private let ORDER_FILLED_DELAY: Duration = .milliseconds(2_500)
private let WITHDRAWAL_DELAY: Duration = .seconds(8)
private let DAY: Int64 = 86_400_000
private let HOUR: Int64 = 3_600_000

/// The Futures account the demo menu's Sample positions shows in place of every wallet's own, on Futures home, the
/// wallet's positions and the other Futures screens: a long in profit and a short near liquidation, with a balance.
/// Orders, edits and withdrawals work on it without sending anything, and those that move funds to or from the wallet
/// run for a few seconds as long operations. Turning it off brings the wallets' own data back.
@MainActor enum PerpsSampleAccount {
    private(set) static var isShown = false
    private static var book: PerpsSampleBook?
    private static var reading: Task<Void, Never>?

    static func setShown(_ isShown: Bool) {
        guard isShown != self.isShown else { return }
        self.isShown = isShown
        let store = PerpsStore.shared
        let accountId = AccountStore.currentAccountId
        reading?.cancel()
        book?.stop()
        book = nil
        guard isShown else {
            store.useDemoClient(nil)
            reading = Task {
                await store.loadFromCache(accountIds: Set(AccountStore.accountsById.keys))
                await store.refresh(accountId: accountId, force: true)
            }
            return
        }
        let live = store.client
        let book = PerpsSampleBook(live: live)
        self.book = book
        store.useDemoClient(book.makeClient(live: live))
        OperationsStore.shared.load(accountId: accountId)
        // Nothing pushes the sample's positions, so they are read as often as Futures home reads an account
        reading = Task {
            while !Task.isCancelled {
                await store.refresh(accountId: AccountStore.currentAccountId, force: true)
                try? await Task.sleep(for: READ_INTERVAL)
            }
        }
    }
}

/// The sample account of each wallet, which starts at its first read, and what its orders do. The catalogue and the
/// charts stay the SDK's.
@MainActor private final class PerpsSampleBook {
    private struct Account {
        var positions: [Position]
        /// The USDC on the Futures balance, which every market can spend
        var balance: Double
        /// Newest first
        var fills: [ApiPerpsFill]
        var quotes: [String: ApiPerpsQuote] = [:]
        var withdrawalQuotes: [String: ApiPerpsBalanceWithdrawalQuote] = [:]
        var operations: [String: ApiPerpsOperation] = [:]
    }

    private struct Position {
        let assetId: String
        let coin: String
        let dex: String
        let side: ApiPerpsPositionSide
        var leverage: Int
        var collateral: Double
        var size: Double
        var entry: Double
        var funding: Double
        let openedAt: Int64
    }

    /// A position at the catalogue's mark price
    private struct Valuation {
        let price: Double
        let profitLoss: Double
        let equity: Double
        let liquidationPrice: Double?
        let isNearLiquidation: Bool
    }

    private var accounts: [String: Account] = [:]
    private var tasks: [Task<Void, Never>] = []
    private var longOperationIds: Set<String> = []
    private var lastOrderId = Int64(Date().timeIntervalSince1970 * 10)
    private let readLiveAssetDetail: (String, String, String?) async throws -> ApiPerpsAssetDetail

    init(live: PerpsClient) {
        readLiveAssetDetail = live.assetDetail
    }

    func makeClient(live: PerpsClient) -> PerpsClient {
        var client = live
        client.positions = { [self] accountId in try await readSnapshot(accountId: accountId) }
        client.history = { [self] accountId in try await readHistory(accountId: accountId) }
        client.historyPage = { [self] accountId, _ in try await readHistory(accountId: accountId) }
        client.assetDetail = { [self] accountId, assetId, _ in try await readAssetDetail(accountId: accountId, assetId: assetId) }
        client.prepare = { [self] accountId, draft in try await makeQuote(accountId: accountId, draft: draft, isKept: true) }
        client.preview = { [self] accountId, draft in try await makeQuote(accountId: accountId, draft: draft, isKept: false) }
        client.fundingRequirements = { [self] accountId, draft in try await makeFundingRequirements(accountId: accountId, draft: draft) }
        client.leverageEstimate = { [self] _, draft in try await makeLeverageEstimate(draft) }
        client.receiptDetails = { [self] input in try await makeReceiptDetails(input) }
        client.execute = { [self] accountId, _, quoteId, operationId in
            try await execute(accountId: accountId, quoteId: quoteId, operationId: operationId)
        }
        client.reconcile = { [self] accountId, operation in try await reconcile(accountId: accountId, operation: operation) }
        // The sample's orders never leave their proceeds on the balance, so there is nothing to withdraw again
        client.prepareWithdrawal = { _, _ in throw PerpsError.unavailable }
        client.retryWithdrawal = { _, _, _ in throw PerpsError.unavailable }
        client.prepareBalanceWithdrawal = { [self] accountId in try await prepareBalanceWithdrawal(accountId: accountId) }
        client.executeBalanceWithdrawal = { [self] accountId, _, quoteId, operationId in
            try await executeBalanceWithdrawal(accountId: accountId, quoteId: quoteId, operationId: operationId)
        }
        return client
    }

    /// Stops the long operations under way and takes them out of the app's store
    func stop() {
        for task in tasks { task.cancel() }
        tasks.removeAll()
        for id in longOperationIds { OperationSamples.remove(id: id) }
        longOperationIds.removeAll()
    }

    // MARK: - Reads

    private func readSnapshot(accountId: String) async throws -> ApiPerpsAccountSnapshot {
        let account = try loadAccount(accountId)
        var positions: [ApiPerpsAccountPosition] = []
        var totalEquity = 0.0
        var totalProfitLoss = 0.0
        var totalCollateral = 0.0
        for position in account.positions {
            let valuation = makeValuation(position)
            var item: ApiPerpsAccountPosition = try decodeObject([
                "id": "sample:" + position.assetId, "assetId": position.assetId, "dex": position.dex, "side": position.side.rawValue,
                "collateral": formatNumber(position.collateral), "equity": formatNumber(valuation.equity),
                "raw": [
                    "leverage": ["value": position.leverage], "positionValue": formatNumber(position.size * valuation.price),
                    "unrealizedPnl": formatNumber(valuation.profitLoss),
                ] as [String: Any],
            ])
            item.size = formatNumber(position.size)
            item.isNearLiquidation = valuation.isNearLiquidation
            item.returnOnEquity = formatNumber(valuation.profitLoss / position.collateral)
            item.funding = formatNumber(position.funding)
            item.raw.entryPx = formatNumber(position.entry)
            item.raw.liquidationPx = valuation.liquidationPrice.map { formatNumber($0) }
            positions.append(item)
            totalEquity += valuation.equity
            totalProfitLoss += valuation.profitLoss
            totalCollateral += position.collateral
        }
        var snapshot: ApiPerpsAccountSnapshot = try decodeObject([
            "positions": [Any](), "totalEquity": formatNumber(totalEquity), "totalPnl": formatNumber(totalProfitLoss),
            "timestamp": makeTimestamp(), "unavailableDexs": [String](),
        ])
        snapshot.positions = positions
        snapshot.tradingAvailability = ApiPerpsTradingAvailability(isAvailable: true)
        snapshot.totalReturnOnEquity = totalCollateral > 0 ? formatNumber(totalProfitLoss / totalCollateral) : nil
        let dexes = Set((PerpsStore.shared.market?.assets ?? []).map(\.dex) + account.positions.map(\.dex) + [""])
        snapshot.spendableUsdcByDex = Dictionary(uniqueKeysWithValues: dexes.map { ($0, formatNumber(account.balance)) })
        if account.balance > MINIMUM_WITHDRAWAL_USD {
            let preview: ApiPerpsBalanceWithdrawalPreview = try decodeObject([
                "balance": formatNumber(account.balance), "amount": formatNumber(account.balance),
                "bridgeFee": formatNumber(BRIDGE_FEE), "receiveAmount": formatNumber(account.balance - BRIDGE_FEE),
            ])
            snapshot.balanceWithdrawal = preview
        }
        return snapshot
    }

    private func readHistory(accountId: String) async throws -> ApiPerpsActivityHistory {
        try ApiPerpsActivityHistory(fills: loadAccount(accountId).fills)
    }

    /// The SDK's read brings the market's description, and the sample its trades in that market
    private func readAssetDetail(accountId: String, assetId: String) async throws -> ApiPerpsAssetDetail {
        guard let asset = PerpsStore.shared.asset(id: assetId) else { throw PerpsError.unavailable }
        let read = try? await readLiveAssetDetail(accountId, assetId, nil)
        let history = try ApiPerpsActivityHistory(fills: loadAccount(accountId).fills.filter { $0.coin == asset.name })
        guard var detail = read else {
            return try JSONDecoder().decode(ApiPerpsAssetDetail.self,
                                            from: JSONEncoder().encode(AssetDetailBody(asset: asset, history: history)))
        }
        detail.history = history
        return detail
    }

    /// An order of another sample, such as those of the long operations' demos, has no record here, as the SDK has none
    private func reconcile(accountId: String, operation: ApiPerpsOperation) async throws -> ApiPerpsOperation {
        guard let recorded = accounts[accountId]?.operations[operation.id] else { throw PerpsError.unavailable }
        return recorded
    }

    // MARK: - Orders

    private func makeQuote(accountId: String, draft: ApiPerpsDraft, isKept: Bool) async throws -> ApiPerpsQuote {
        var account = try loadAccount(accountId)
        let quote = try buildQuote(draft, accountId: accountId, account: account)
        guard isKept else { return quote }
        account.quotes[quote.id] = quote
        accounts[accountId] = account
        return quote
    }

    /// The order a draft makes, worked out as the SDK does: the amount is the position's margin after the order
    private func buildQuote(_ draft: ApiPerpsDraft, accountId: String, account: Account) throws -> ApiPerpsQuote {
        guard let asset = PerpsStore.shared.asset(id: draft.assetId), let price = Double(asset.context.markPx), price > 0 else {
            throw PerpsError.unavailable
        }
        let position = account.positions.first { $0.assetId == draft.assetId }
        if draft.editing == true, position == nil { throw PerpsSampleError("PerpsPositionChanged") }
        if draft.editing != true, position != nil { throw PerpsSampleError("PerpsPositionExists") }
        let leverage = draft.leverage
        guard leverage >= 1, leverage <= asset.maxLeverage || leverage == position?.leverage else {
            throw PerpsSampleError("PerpsInvalidLeverage")
        }
        let target = resolveTarget(draft, position: position, balance: account.balance)
        guard position != nil || target > 0 else { throw PerpsSampleError("PerpsInvalidAmount") }
        let kind = makeKind(position: position, target: target, leverage: leverage)
        if let position, kind != "leverage", kind != "close", leverage != position.leverage {
            throw PerpsSampleError("PerpsChangeLeverageSeparately")
        }
        let isEntry = kind == "open" || kind == "increase"
        let isExit = kind == "reduce" || kind == "close"
        let isNearIntents = isEntry && draft.depositFrom != nil
        let isFromBalance = isPaidFromBalance(draft) && (isEntry || kind == "leverage")
        let depositFee = isEntry && !isFromBalance && !isNearIntents ? BRIDGE_FEE : 0
        let oldSize = position?.size ?? 0
        let delta = target - (position?.collateral ?? 0)
        let payment = isEntry ? roundNumber(delta + depositFee, decimals: 6, rule: .up) : 0
        let tradeSize: Double = switch kind {
        case "close": oldSize
        case "reduce": min(roundNumber(-delta * Double(leverage) / price, decimals: asset.szDecimals, rule: .up), oldSize)
        case "open", "increase": roundNumber(delta * Double(leverage) / price, decimals: asset.szDecimals, rule: .down)
        default: 0
        }
        if kind == "reduce", -delta <= BRIDGE_FEE { throw PerpsSampleError("PerpsAmountTooSmall") }
        if isEntry, tradeSize * price < MINIMUM_ORDER_USD { throw PerpsSampleError("PerpsAmountTooSmall") }
        let exchangeFee = tradeSize * price * EXCHANGE_FEE_RATE
        let serviceFee = tradeSize * price * SERVICE_FEE_RATE
        if isFromBalance, payment + exchangeFee + serviceFee > account.balance + AMOUNT_TOLERANCE {
            throw PerpsSampleError("PerpsInsufficientBalance")
        }
        let bridgeFee = !isFromBalance && !isNearIntents && (payment > 0 || isExit) ? BRIDGE_FEE : 0
        let side = position?.side ?? draft.side
        let size = isExit ? oldSize - tradeSize : oldSize + tradeSize
        let now = makeTimestamp()
        var quote: ApiPerpsQuote = try decodeObject([
            "id": UUID().uuidString, "accountId": accountId, "assetId": asset.id, "kind": kind, "side": side.rawValue,
            "leverage": leverage, "inputAmount": formatNumber(target), "collateral": formatNumber(target),
            "size": formatNumber(size), "notional": formatNumber(size * price), "markPrice": formatNumber(price),
            "paymentAmount": formatNumber(payment), "bridgeFee": formatNumber(bridgeFee),
            "expiresAt": now + Int64(QUOTE_LIFETIME * 1_000), "createdAt": now,
        ])
        var fees: ApiPerpsFees = try decodeObject([
            "trading": formatNumber(exchangeFee + serviceFee), "total": formatNumber(exchangeFee + serviceFee + bridgeFee),
        ])
        fees.exchange = formatNumber(exchangeFee)
        fees.service = formatNumber(serviceFee)
        fees.bridge = bridgeFee > 0 ? formatNumber(bridgeFee) : nil
        quote.estimatedFees = fees
        quote.isCross = false
        if size > 0 {
            let entry = isEntry ? (oldSize * (position?.entry ?? 0) + tradeSize * price) / size : position?.entry ?? price
            quote.estimatedCollateral = formatNumber(target)
            quote.estimatedLiquidationPrice = makeLiquidationPrice(side: side, entry: entry, collateral: target, size: size)
                .map { formatNumber($0) }
        }
        if let position {
            let valuation = makeValuation(position)
            quote.previousLeverage = position.leverage
            quote.previousCollateral = formatNumber(position.collateral)
            quote.previousFunding = formatNumber(position.funding)
            quote.equity = formatNumber(valuation.equity)
            quote.profitLoss = formatNumber(valuation.profitLoss)
            quote.returnOnEquity = formatNumber(valuation.profitLoss / position.collateral)
            quote.previousSize = formatNumber(position.size)
            quote.previousNotional = formatNumber(position.size * price)
            quote.entryPrice = formatNumber(position.entry)
            quote.liquidationPrice = valuation.liquidationPrice.map { formatNumber($0) }
            if isExit {
                let share = kind == "close" ? 1 : tradeSize / position.size
                let receiveAmount = valuation.equity * share - exchangeFee - serviceFee - bridgeFee
                quote.estimatedReceiveAmount = receiveAmount > 0 ? formatNumber(receiveAmount) : nil
                quote.receiveStatus = .pending
            }
        }
        if isFromBalance {
            quote.funding = .balance
            quote.estimatedRemainingCollateral = formatNumber(account.balance - payment - exchangeFee - serviceFee)
        }
        if depositFee > 0 { quote.estimatedNetworkFeeUsdc = formatNumber(DEPOSIT_GAS_USDC) }
        if isNearIntents, let deposit = draft.depositFrom {
            quote.funding = .nearIntents
            quote.nearIntents = try makeNearIntentsQuote(deposit, amountOut: payment)
        }
        if kind != "leverage", kind != "unchanged" { quote.slippage = draft.slippage ?? DEFAULT_SLIPPAGE }
        return quote
    }

    /// The margin the position is to have: the typed amount, the current one, or a share of either
    private func resolveTarget(_ draft: ApiPerpsDraft, position: Position?, balance: Double) -> Double {
        let current = position?.collateral ?? 0
        var target = Double(draft.amount) ?? 0
        if draft.reset == true || draft.leverageOnly == true { target = current }
        if let fraction = draft.fraction {
            if position != nil {
                target = current * Double(100 + fraction) / 100
            } else {
                let available = isPaidFromBalance(draft) ? makeAvailableCollateral(balance: balance, leverage: draft.leverage)
                    : WALLET_USDC - BRIDGE_FEE - DEPOSIT_GAS_USDC
                target = max(available, 0) * Double(fraction) / 100
            }
        }
        return draft.close == true ? 0 : roundNumber(target, decimals: 6, rule: .down)
    }

    private func makeKind(position: Position?, target: Double, leverage: Int) -> String {
        guard let position else { return "open" }
        if target <= 0 { return "close" }
        let delta = target - position.collateral
        if delta > AMOUNT_TOLERANCE { return "increase" }
        if delta < -AMOUNT_TOLERANCE { return "reduce" }
        return leverage != position.leverage ? "leverage" : "unchanged"
    }

    private func makeNearIntentsQuote(_ deposit: ApiPerpsNearDeposit, amountOut: Double) throws -> ApiPerpsNearIntentsQuote {
        let priceUsd = PerpsStore.shared.depositAssets.first { $0.tokenId == deposit.tokenId }?.priceUsd ?? 0
        var object: [String: Any] = [
            "tokenId": deposit.tokenId, "symbol": deposit.symbol, "decimals": deposit.decimals, "blockchain": deposit.blockchain,
            "amountIn": formatNumber(priceUsd > 0 ? amountOut / priceUsd : amountOut, decimals: min(deposit.decimals, 8)),
            "amountOut": formatNumber(amountOut),
        ]
        if let contract = deposit.contract { object["contract"] = contract }
        return try decodeObject(object)
    }

    /// The sample wallet always has the USDC and the gas an order asks for
    private func makeFundingRequirements(accountId: String, draft: ApiPerpsDraft) async throws -> ApiPerpsFundingRequirements {
        let account = try loadAccount(accountId)
        let isFromBalance = isPaidFromBalance(draft)
        let current = account.positions.first { $0.assetId == draft.assetId }?.collateral ?? 0
        let deposit = max((Double(draft.amount) ?? 0) - current, 0)
        let available = isFromBalance ? makeAvailableCollateral(balance: account.balance, leverage: draft.leverage)
            : WALLET_USDC - BRIDGE_FEE - DEPOSIT_GAS_USDC
        return try decodeObject([
            "requiredUsdc": formatNumber(isFromBalance || deposit == 0 ? 0 : deposit + BRIDGE_FEE),
            "requiredBridgeFeeUsdc": formatNumber(isFromBalance ? 0 : BRIDGE_FEE),
            "requiredGasUsdc": formatNumber(isFromBalance ? 0 : DEPOSIT_GAS_USDC),
            "requiredEth": "0", "requiredEthUsd": "0",
            "usdcBalance": formatNumber(isFromBalance ? account.balance : WALLET_USDC),
            "availableCollateral": formatNumber(max(available, 0)),
            "ethBalance": "0", "needsUsdc": false, "needsEth": false,
        ])
    }

    private func makeLeverageEstimate(_ draft: ApiPerpsDraft) async throws -> ApiPerpsLeverageEstimate {
        guard draft.leverage >= 1, let price = PerpsStore.shared.asset(id: draft.assetId).flatMap({ Double($0.context.markPx) }),
              price > 0 else { throw PerpsError.unavailable }
        var estimate: ApiPerpsLeverageEstimate = try decodeObject(["leverage": draft.leverage])
        let distance = price * LIQUIDATION_MARGIN_SHARE / Double(draft.leverage)
        estimate.liquidationPrice = formatNumber(draft.side == .long ? price - distance : price + distance)
        return estimate
    }

    private func makeReceiptDetails(_ input: ApiPerpsReceiptInput) async throws -> ApiPerpsReceiptDetails {
        var details: ApiPerpsReceiptDetails = try decodeObject([:])
        details.fees = input.quote.estimatedFees
        details.receiveAmount = input.operation.withdrawalAmount
        details.remainingCollateral = input.quote.estimatedRemainingCollateral
        return details
    }

    /// An order paid from the Futures balance fills at once. One paid from the wallet fills once its deposit arrives, and
    /// a reduce or a close fills at once and sends its proceeds to the wallet; both run as long operations meanwhile.
    private func execute(accountId: String, quoteId: String, operationId: String) async throws -> ApiPerpsOperation {
        var account = try loadAccount(accountId)
        guard let quote = account.quotes.removeValue(forKey: quoteId), quote.expiresAt >= makeTimestamp() else {
            throw PerpsSampleError("PerpsQuoteExpired")
        }
        guard quote.kind != "unchanged" else { throw PerpsSampleError("PerpsUnchanged") }
        guard account.positions.contains(where: { $0.assetId == quote.assetId }) == (quote.kind != "open") else {
            throw PerpsSampleError("PerpsPositionChanged")
        }
        var operation = ApiPerpsOperation(id: operationId, accountId: accountId, assetId: quote.assetId, kind: quote.kind,
                                          createdAt: makeTimestamp())
        operation.reviewedQuote = quote
        let orderId = makeOrderId()
        let isExit = quote.kind == "reduce" || quote.kind == "close"
        if PerpsSDKAdapter.movesFunds(quote), !isExit {
            operation.stage = "deposit"
            account.operations[operationId] = operation
            accounts[accountId] = account
            publishOrder(operation, quote: quote, state: "running", steps: [("deposit", "running"), ("trade", "pending")])
            runDeposit(operationId: operationId, accountId: accountId, orderId: orderId)
            return operation
        }
        var fill = try trade(quote, orderId: orderId, in: &account)
        settle(&operation, quote: quote, orderId: orderId, fill: fill)
        guard isExit else {
            operation.state = "completed"
            operation.stage = "finished"
            if let fill { account.fills.insert(fill, at: 0) }
            account.operations[operationId] = operation
            accounts[accountId] = account
            return operation
        }
        let receiveAmount = Double(quote.estimatedReceiveAmount ?? "") ?? 0
        operation.stage = "withdrawal"
        operation.withdrawalAmount = formatNumber(receiveAmount)
        let withdrawal: ApiPerpsFill.Withdrawal = try decodeObject([
            "amount": formatNumber(receiveAmount + BRIDGE_FEE), "bridgeFee": formatNumber(BRIDGE_FEE),
            "receivedAmount": formatNumber(receiveAmount), "status": "pending",
        ])
        fill?.withdrawal = withdrawal
        if let fill { account.fills.insert(fill, at: 0) }
        account.operations[operationId] = operation
        accounts[accountId] = account
        publishOrder(operation, quote: quote, state: "running", steps: [("trade", "done"), ("withdrawal", "running")])
        runWithdrawal(operationId: operationId, accountId: accountId)
        return operation
    }

    /// The deposit leaves the wallet and arrives, then the order is placed and fills
    private func runDeposit(operationId: String, accountId: String, orderId: Int64) {
        tasks.append(Task { [self] in
            do {
                try await Task.sleep(for: DEPOSIT_SENT_DELAY)
                advanceOrder(operationId, accountId: accountId, state: "waiting", steps: [("deposit", "done"), ("trade", "pending")])
                try await Task.sleep(for: ORDER_PLACED_DELAY)
                advanceOrder(operationId, accountId: accountId, state: "running", steps: [("deposit", "done"), ("trade", "running")])
                try await Task.sleep(for: ORDER_FILLED_DELAY)
                guard var account = accounts[accountId], var operation = account.operations[operationId],
                      let quote = operation.reviewedQuote else { return }
                var fill = try trade(quote, orderId: orderId, in: &account)
                if fill != nil {
                    let payment = Double(quote.paymentAmount) ?? 0
                    let credited = quote.nearIntents.flatMap { Double($0.amountOut) } ?? payment - BRIDGE_FEE
                    var deposit: ApiPerpsFill.Deposit = try decodeObject([
                        "grossAmount": formatNumber(payment), "bridgeFee": formatNumber(payment - credited),
                        "creditedAmount": formatNumber(credited),
                    ])
                    deposit.chain = quote.nearIntents?.blockchain ?? "arbitrum"
                    fill?.deposit = deposit
                }
                settle(&operation, quote: quote, orderId: orderId, fill: fill)
                operation.state = "completed"
                operation.stage = "finished"
                if let fill { account.fills.insert(fill, at: 0) }
                account.operations[operationId] = operation
                accounts[accountId] = account
                await syncStore(accountId: accountId)
                publishOrder(operation, quote: quote, state: "completed", steps: [("deposit", "done"), ("trade", "done")])
            } catch {
                // Stopped with the sample
            }
        })
    }

    /// The proceeds of a reduce or a close reach the wallet
    private func runWithdrawal(operationId: String, accountId: String) {
        tasks.append(Task { [self] in
            do {
                try await Task.sleep(for: WITHDRAWAL_DELAY)
                guard var account = accounts[accountId], var operation = account.operations[operationId],
                      let quote = operation.reviewedQuote else { return }
                operation.state = "completed"
                operation.stage = "finished"
                account.operations[operationId] = operation
                if let index = account.fills.firstIndex(where: { $0.oid != nil && $0.oid == operation.orderId }) {
                    account.fills[index].withdrawal?.status = "completed"
                }
                accounts[accountId] = account
                await syncStore(accountId: accountId)
                publishOrder(operation, quote: quote, state: "completed", steps: [("trade", "done"), ("withdrawal", "done")])
            } catch {
                // Stopped with the sample
            }
        })
    }

    /// Moves an order paid from the wallet on to its next step, as the SDK reports it
    private func advanceOrder(_ operationId: String, accountId: String, state: String, steps: [(String, String)]) {
        guard var operation = accounts[accountId]?.operations[operationId], let quote = operation.reviewedQuote else { return }
        operation.stage = steps.first { $0.1 == "running" }?.0 ?? "trade"
        accounts[accountId]?.operations[operationId] = operation
        publishOrder(operation, quote: quote, state: state, steps: steps)
    }

    /// Fills `quote` at its reviewed price on `account`, and returns its trade, which a leverage change has none of
    private func trade(_ quote: ApiPerpsQuote, orderId: Int64, in account: inout Account) throws -> ApiPerpsFill? {
        guard let asset = PerpsStore.shared.asset(id: quote.assetId), let price = Double(quote.markPrice) else {
            throw PerpsError.unavailable
        }
        let index = account.positions.firstIndex { $0.assetId == quote.assetId }
        let before = index.map { account.positions[$0] }
        let size = Double(quote.size) ?? 0
        let collateral = Double(quote.collateral) ?? 0
        let fee = Double(quote.estimatedFees?.trading ?? "") ?? 0
        let now = makeTimestamp()
        var after = before
        var profitLoss: Double?
        let event: ApiPerpsFillEvent?
        switch (quote.kind, before) {
        case ("open", _):
            after = Position(assetId: asset.id, coin: asset.name, dex: asset.dex, side: quote.side, leverage: quote.leverage,
                             collateral: collateral, size: size, entry: price, funding: 0, openedAt: now)
            event = .opened
        case ("increase", var position?):
            position.entry = (position.size * position.entry + (size - position.size) * price) / size
            position.size = size
            position.collateral = collateral
            after = position
            event = .increased
        case ("reduce", var position?), ("close", var position?):
            let sign: Double = position.side == .long ? 1 : -1
            profitLoss = (price - position.entry) * (position.size - size) * sign - fee
            position.size = size
            position.collateral = collateral
            after = quote.kind == "close" ? nil : position
            event = quote.kind == "close" ? .closed : .reduced
        case ("leverage", var position?):
            position.leverage = quote.leverage
            after = position
            event = nil
        default:
            throw PerpsSampleError("PerpsPositionChanged")
        }
        if let index {
            if let after { account.positions[index] = after } else { account.positions.remove(at: index) }
        } else if let after {
            account.positions.append(after)
        }
        if quote.funding == .balance { account.balance -= (Double(quote.paymentAmount) ?? 0) + fee }
        guard let event, let position = after ?? before else { return nil }
        let tradeSize = abs(size - (before?.size ?? 0))
        var fill: ApiPerpsFill = try decodeObject([
            "coin": position.coin, "time": now, "feeToken": "USDC", "eventKind": event.rawValue,
            "positionSide": position.side.rawValue,
        ])
        fill.activityId = "sample-fill-\(orderId)"
        fill.oid = orderId
        fill.leverage = position.leverage
        fill.px = formatNumber(price)
        fill.size = formatNumber(tradeSize)
        fill.fee = formatNumber(fee)
        fill.receiptFees = quote.estimatedFees
        fill.netPnl = profitLoss.map { formatNumber($0) }
        fill.notional = formatNumber(tradeSize * price)
        fill.sizeBefore = formatNumber(before?.size ?? 0)
        fill.sizeAfter = formatNumber(after?.size ?? 0)
        fill.notionalBefore = formatNumber((before?.size ?? 0) * price)
        fill.notionalAfter = formatNumber((after?.size ?? 0) * price)
        fill.collateralBefore = formatNumber(before?.collateral ?? 0)
        fill.collateralAfter = formatNumber(after?.collateral ?? 0)
        fill.entryPrice = formatNumber(position.entry)
        fill.positionOpenedAt = position.openedAt
        fill.liquidationPriceBefore = before.flatMap { makeLiquidationPrice(of: $0) }.map { formatNumber($0) }
        fill.liquidationPriceAfter = after.flatMap { makeLiquidationPrice(of: $0) }.map { formatNumber($0) }
        return fill
    }

    /// The order's result as the SDK records it once it filled. The position's size is written as the positions read
    /// writes it, so the receipt finds the position the order left.
    private func settle(_ operation: inout ApiPerpsOperation, quote: ApiPerpsQuote, orderId: Int64, fill: ApiPerpsFill?) {
        guard let fill else { return }
        operation.orderId = orderId
        operation.orderStatus = "filled"
        operation.submittedOrderSize = fill.size
        operation.filledSize = fill.size
        operation.positionSize = formatNumber(Double(quote.size) ?? 0)
        operation.averagePrice = fill.px
    }

    // MARK: - Balance withdrawal

    private func prepareBalanceWithdrawal(accountId: String) async throws -> ApiPerpsBalanceWithdrawalQuote {
        var account = try loadAccount(accountId)
        guard account.balance > MINIMUM_WITHDRAWAL_USD else { throw PerpsSampleError("PerpsNothingToWithdraw") }
        let destination = AccountStore.accountsById[accountId]?.byChain["arbitrum"]?.address ?? ""
        let quote: ApiPerpsBalanceWithdrawalQuote = try decodeObject([
            "id": UUID().uuidString, "accountId": accountId, "destination": destination,
            "balance": formatNumber(account.balance), "amount": formatNumber(account.balance),
            "bridgeFee": formatNumber(BRIDGE_FEE), "receiveAmount": formatNumber(account.balance - BRIDGE_FEE),
            "expiresAt": makeTimestamp() + Int64(QUOTE_LIFETIME * 1_000),
        ])
        account.withdrawalQuotes[quote.id] = quote
        accounts[accountId] = account
        return quote
    }

    /// The balance goes at once, and reaches the wallet a few seconds later
    private func executeBalanceWithdrawal(accountId: String, quoteId: String, operationId: String) async throws -> ApiPerpsOperation {
        var account = try loadAccount(accountId)
        guard let quote = account.withdrawalQuotes.removeValue(forKey: quoteId), quote.expiresAt >= makeTimestamp() else {
            throw PerpsSampleError("PerpsQuoteExpired")
        }
        guard let amount = Double(quote.amount), amount <= account.balance + AMOUNT_TOLERANCE else {
            throw PerpsSampleError("PerpsReviewChanged")
        }
        account.balance = max(account.balance - amount, 0)
        var operation = ApiPerpsOperation(id: operationId, accountId: accountId, assetId: "USDC", kind: "withdraw",
                                          createdAt: makeTimestamp())
        operation.stage = "withdrawal"
        operation.withdrawalAmount = quote.amount
        operation.balanceWithdrawal = quote
        account.operations[operationId] = operation
        accounts[accountId] = account
        publishWithdrawal(operation, quote: quote, state: "running", step: "running")
        tasks.append(Task { [self] in
            do {
                try await Task.sleep(for: WITHDRAWAL_DELAY)
                guard var operation = accounts[accountId]?.operations[operationId] else { return }
                operation.state = "completed"
                operation.stage = "finished"
                accounts[accountId]?.operations[operationId] = operation
                await syncStore(accountId: accountId)
                publishWithdrawal(operation, quote: quote, state: "completed", step: "done")
            } catch {
                // Stopped with the sample
            }
        })
        return operation
    }

    // MARK: - Long operations

    /// The long operation that records an order moving funds between the wallet and the Futures balance, as the SDK
    /// stores it, which the toast, the banners and Futures Activity show
    private func publishOrder(_ operation: ApiPerpsOperation, quote: ApiPerpsQuote, state: String, steps: [(String, String)]) {
        var order: [String: Any] = ["kind": quote.kind, "assetId": quote.assetId, "side": quote.side.rawValue, "leverage": quote.leverage]
        if quote.kind == "reduce" || quote.kind == "close" {
            order["amount"] = operation.withdrawalAmount ?? "0"
            if state == "completed" { order["withdrawalAmount"] = operation.withdrawalAmount ?? "0" }
        } else {
            order["amount"] = quote.nearIntents?.amountOut ?? formatNumber((Double(quote.paymentAmount) ?? 0) - BRIDGE_FEE)
            order["deposit"] = makeDeposit(quote)
        }
        if let orderId = operation.orderId {
            order["result"] = [
                "orderId": orderId, "filledSize": operation.filledSize ?? "0", "averagePrice": operation.averagePrice ?? "0",
            ] as [String: Any]
        }
        publish(id: operation.id, accountId: operation.accountId, createdAt: operation.createdAt, state: state, steps: steps,
                order: order)
    }

    private func publishWithdrawal(_ operation: ApiPerpsOperation, quote: ApiPerpsBalanceWithdrawalQuote, state: String, step: String) {
        let order: [String: Any] = ["kind": "withdraw", "assetId": "USDC", "amount": quote.receiveAmount, "withdrawalAmount": quote.amount]
        publish(id: operation.id, accountId: operation.accountId, createdAt: operation.createdAt, state: state,
                steps: [("withdrawal", step)], order: order)
    }

    /// What left the wallet: its USDC over the bridge, or the token a Near Intents swap took, by the wallet's ID of it
    private func makeDeposit(_ quote: ApiPerpsQuote) -> [String: Any] {
        guard let near = quote.nearIntents else {
            return ["tokenId": PerpsFormatting.usdc.tokenId, "symbol": PerpsFormatting.usdc.symbol, "amount": quote.paymentAmount]
        }
        let asset = ApiPerpsDepositAsset(tokenId: near.tokenId, symbol: near.symbol, name: near.symbol, decimals: near.decimals,
                                         blockchain: near.blockchain, contract: near.contract)
        return ["tokenId": PerpsSDKAdapter.walletToken(asset)?.tokenId ?? near.tokenId, "symbol": near.symbol, "amount": near.amountIn]
    }

    private func publish(id: String, accountId: String, createdAt: Int64, state: String, steps: [(String, String)],
                         order: [String: Any]) {
        let object: [String: Any] = [
            "id": id, "kind": "perpsOrder", "accountId": accountId, "state": state, "createdAt": createdAt,
            "updatedAt": makeTimestamp(), "steps": steps.map { ["id": $0.0, "state": $0.1] }, "order": order,
        ]
        guard let operation: ApiOperation = try? decodeObject(object) else { return }
        longOperationIds.insert(id)
        OperationSamples.publish(operation)
    }

    /// Records the sample's step in the store as its watch would, and reads the positions and Activity it left
    private func syncStore(accountId: String) async {
        let store = PerpsStore.shared
        await store.reconcile(accountId: accountId)
        await store.refresh(accountId: accountId, force: true)
    }

    // MARK: - Account

    /// The wallet's sample account, which starts once the catalogue it trades in is read
    private func loadAccount(_ accountId: String) throws -> Account {
        if let account = accounts[accountId] { return account }
        guard PerpsStore.shared.market != nil else { throw PerpsError.unavailable }
        let account = makeAccount()
        accounts[accountId] = account
        return account
    }

    /// A 10x long whose price rose 5%, and a 10x short whose price rose 7.5%, a little short of its liquidation price
    private func makeAccount() -> Account {
        let now = makeTimestamp()
        var account = Account(positions: [], balance: FUTURES_BALANCE, fills: [])
        let samples: [(name: String, side: ApiPerpsPositionSide, notional: Double, priceChange: Double, funding: Double, age: Int64)] = [
            ("BTC", .long, 2_000, 1.05, -1.2, 2 * DAY),
            ("ETH", .short, 1_000, 1.075, 0.4, 5 * HOUR),
        ]
        for sample in samples {
            guard let asset = PerpsStore.shared.asset(named: sample.name), let price = Double(asset.context.markPx), price > 0 else {
                continue
            }
            let entry = price / sample.priceChange
            let leverage = min(10, asset.maxLeverage)
            let position = Position(assetId: asset.id, coin: asset.name, dex: asset.dex, side: sample.side, leverage: leverage,
                                    collateral: sample.notional / Double(leverage),
                                    size: roundNumber(sample.notional / entry, decimals: asset.szDecimals, rule: .down),
                                    entry: entry, funding: sample.funding, openedAt: now - sample.age)
            account.positions.append(position)
            if let fill = try? makeOpeningFill(position) { account.fills.append(fill) }
        }
        account.fills.sort { $0.time > $1.time }
        return account
    }

    private func makeOpeningFill(_ position: Position) throws -> ApiPerpsFill {
        let notional = position.size * position.entry
        var fill: ApiPerpsFill = try decodeObject([
            "coin": position.coin, "time": position.openedAt, "feeToken": "USDC", "eventKind": ApiPerpsFillEvent.opened.rawValue,
            "positionSide": position.side.rawValue,
        ])
        let orderId = makeOrderId()
        fill.activityId = "sample-fill-\(orderId)"
        fill.oid = orderId
        fill.leverage = position.leverage
        fill.px = formatNumber(position.entry)
        fill.size = formatNumber(position.size)
        fill.fee = formatNumber(notional * (EXCHANGE_FEE_RATE + SERVICE_FEE_RATE))
        fill.notional = formatNumber(notional)
        fill.sizeBefore = formatNumber(0)
        fill.sizeAfter = formatNumber(position.size)
        fill.notionalBefore = formatNumber(0)
        fill.notionalAfter = formatNumber(notional)
        fill.collateralBefore = formatNumber(0)
        fill.collateralAfter = formatNumber(position.collateral)
        fill.entryPrice = formatNumber(position.entry)
        fill.positionOpenedAt = position.openedAt
        fill.liquidationPriceAfter = makeLiquidationPrice(of: position).map { formatNumber($0) }
        return fill
    }

    private func makeValuation(_ position: Position) -> Valuation {
        let markPrice = PerpsStore.shared.asset(id: position.assetId).flatMap { Double($0.context.markPx) } ?? 0
        let price = markPrice > 0 ? markPrice : position.entry
        let sign: Double = position.side == .long ? 1 : -1
        let profitLoss = (price - position.entry) * position.size * sign
        let liquidationPrice = makeLiquidationPrice(of: position)
        let distance = liquidationPrice.map { abs(position.entry - $0) } ?? 0
        let movement = (position.entry - price) * sign
        return Valuation(price: price, profitLoss: profitLoss, equity: position.collateral + profitLoss,
                         liquidationPrice: liquidationPrice, isNearLiquidation: distance > 0 && movement >= distance * NEAR_LIQUIDATION_SHARE)
    }

    private func makeLiquidationPrice(of position: Position) -> Double? {
        makeLiquidationPrice(side: position.side, entry: position.entry, collateral: position.collateral, size: position.size)
    }

    private func makeLiquidationPrice(side: ApiPerpsPositionSide, entry: Double, collateral: Double, size: Double) -> Double? {
        guard size > 0 else { return nil }
        let distance = collateral * LIQUIDATION_MARGIN_SHARE / size
        let price = side == .long ? entry - distance : entry + distance
        return price > 0 ? price : nil
    }

    /// The margin the balance pays for, with the trading fee of the order it opens on top
    private func makeAvailableCollateral(balance: Double, leverage: Int) -> Double {
        roundNumber(balance / (1 + (EXCHANGE_FEE_RATE + SERVICE_FEE_RATE) * Double(leverage)), decimals: 6, rule: .down)
    }

    private func isPaidFromBalance(_ draft: ApiPerpsDraft) -> Bool {
        draft.depositFrom == nil && draft.funding == .balance
    }

    private func makeOrderId() -> Int64 {
        lastOrderId += 1
        return lastOrderId
    }
}

/// An SDK error code, which the Futures screens read as they read the SDK's
private struct PerpsSampleError: Error, CustomStringConvertible {
    let description: String

    init(_ code: String) {
        description = code
    }
}

private struct AssetDetailBody: Encodable {
    let asset: ApiPerpsAsset
    let history: ApiPerpsActivityHistory
}

private func makeTimestamp() -> Int64 {
    Int64(Date().timeIntervalSince1970 * 1_000)
}

/// As the SDK writes amounts: digits and a point, whatever the locale
private func formatNumber(_ value: Double, decimals: Int = 8) -> String {
    String(format: "%.\(decimals)f", value)
}

private func roundNumber(_ value: Double, decimals: Int, rule: FloatingPointRoundingRule) -> Double {
    let scale = pow(10, Double(decimals))
    return (value * scale).rounded(rule) / scale
}

/// The SDK's types decode from the SDK's JSON, and the sample writes that JSON
private func decodeObject<T: Decodable>(_ object: [String: Any]) throws -> T {
    try JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: object))
}
#endif
