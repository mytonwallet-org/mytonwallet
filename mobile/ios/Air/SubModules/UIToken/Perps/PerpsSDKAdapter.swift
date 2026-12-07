import Foundation
import UIComponents
import WalletCore
import WalletContext

@MainActor public enum PerpsSDKAdapter {
    public static var usdc: ApiToken { PerpsFormatting.usdc }

    /// The USDC a balance-funded order spends on Hyperliquid.
    public static var hyperliquidUsdc: ApiToken { PerpsFormatting.hyperliquidUsdc }

    /// The Hyperliquid balance is offered as a payment source only above this many dollars.
    static let minimumHyperliquidBalance: Decimal = 0.25

    /// The two USDC balances an order can pay from.
    public struct FundingBalances: Equatable, Sendable {
        public var wallet: String?
        /// Spendable from the Hyperliquid balance in the asset's book.
        public var hyperliquid: String?

        public init(wallet: String?, hyperliquid: String?) {
            self.wallet = wallet
            self.hyperliquid = hyperliquid
        }
    }

    public static func market(_ asset: ApiPerpsAsset, canTrade: Bool, period: ApiPriceHistoryPeriod = .day,
                              history: [[Double]]? = nil, tradingUnavailableReason: String? = nil) -> PerpsMarketDisplayData {
        let available = canTrade && asset.tradingAvailability?.isAvailable == true
        let unavailableReason = tradingUnavailableReason
            ?? lang(asset.tradingAvailability?.reason ?? "PerpsUnavailable")
        let interval = asset.context.fundingIntervalHours.flatMap { duration(seconds: Double($0) * 3600, units: [.hour]) }
        return .init(title: L10n.perpsMarketTitle(asset: asset.displayName ?? asset.symbol),
              token: PerpsFormatting.token(asset), price: Double(asset.context.markPx),
              percentChange24h: asset.context.percentChange24h, period: period, history: history, description: asset.description ?? "",
              fundingRate: fundingRate(asset).map { $0 + (interval.map { " · " + $0 } ?? "") }, maxLeverage: "\(asset.maxLeverage)x",
              volume24h: asset.context.dayNtlVlm.flatMap(Double.init).map { formatCompactNumber($0, currency: MBaseCurrency.USD.sign) },
              openInterest: asset.context.openInterestUsd.flatMap(Double.init).map { formatCompactNumber($0, currency: MBaseCurrency.USD.sign) },
              canTrade: available, tradingUnavailableReason: available ? nil : unavailableReason)
    }

    /// `canClose` is `canTrade` unless the region allows closing alone
    public static func position(_ position: ApiPerpsAccountPosition, asset: ApiPerpsAsset,
                                fills: [ApiPerpsFill], canTrade: Bool, canClose: Bool? = nil, history: [[Double]]? = nil,
                                tradingUnavailableReason: String? = nil) -> PerpsPositionDisplayData {
        let market = market(asset, canTrade: canTrade, history: history, tradingUnavailableReason: tradingUnavailableReason)
        let recent = fills.filter { $0.coin == asset.name }
        let openedAt = recent.first(where: { $0.status != "failed" }).flatMap { newest -> Int64? in
            guard let newestSizeAfter = decimal(newest.resolvedSizeAfter), let positionSize = decimal(position.size),
                  abs(newestSizeAfter) == abs(positionSize), newest.positionSide == position.side,
                  newest.eventKind != .opened || isEntryPrice(newest.px, position.raw.entryPx) else { return nil }
            return newest.positionOpenedAt
        }
        let historyFills = openedAt.map { start in recent.filter { $0.positionOpenedAt == start } } ?? recent
        var profitLoss = PerpsFormatting.profitLoss(position.raw.unrealizedPnl, isRounded: true)
        let profitLossAmount = PerpsFormatting.roundedUsd(position.raw.unrealizedPnl)
        // The hero's arrow tells a profit from a loss, so its figures go without a sign, as on Classic
        if profitLossAmount.optionalAmount != nil {
            let amount = profitLossAmount.formatted(.baseCurrencyEquivalent, showMinus: false)
            if let ratio = position.returnOnEquity.flatMap(Double.init), ratio.isFinite {
                profitLoss.text = formatPercent(ratio, showPlus: false, showMinus: false) + " · " + amount
            } else {
                profitLoss.text = amount
            }
        }
        var data = PerpsPositionDisplayData(id: position.id, market: market,
              direction: position.side, leverage: position.raw.leverage.value,
              equity: PerpsFormatting.roundedUsd(position.equity), profitLoss: profitLoss,
              invested: PerpsFormatting.roundedMoney(position.collateral), entryPrice: PerpsFormatting.money(position.raw.entryPx),
              currentPrice: PerpsFormatting.money(asset.context.markPx),
              liquidationPrice: position.raw.liquidationPx.map { PerpsFormatting.money($0) },
              positionSize: PerpsFormatting.roundedMoney(position.raw.positionValue) + " · " + PerpsFormatting.quantity(position.size, symbol: asset.symbol),
              fundingPayments: PerpsFormatting.profitLoss(position.funding, isRounded: true),
              activities: historyFills.map { PerpsTradeActivity(fill: $0, asset: asset) })
        if openedAt == nil { data.activityTitle = lang("Recent Market Activity") }
        data.chartOverlay = PerpsPositionChartOverlay(
            trades: openedAt == nil ? [] : historyFills.compactMap { fill -> PerpsPositionChartOverlay.Trade? in
                guard fill.status != "failed", let price = fill.px.flatMap(Double.init) else { return nil }
                return PerpsPositionChartOverlay.Trade(id: fill.id, timestamp: Double(fill.time) / 1000, price: price,
                                                       direction: direction(of: fill))
            },
            entryPrice: position.raw.entryPx.flatMap(Double.init),
            liquidationPrice: position.raw.liquidationPx.flatMap(Double.init)
        )
        data.canClose = (canClose ?? canTrade) && asset.tradingAvailability?.isAvailable == true
        data.isNearLiquidation = position.isNearLiquidation == true
        #if DEBUG
        if PerpsDemo.shared.isLiquidationRiskForced { data.isNearLiquidation = true }
        #endif
        return data
    }

    /// A history that lags behind may end with the opening of a closed position of the same size, at another price.
    /// The history keeps prices to six decimals.
    private static func isEntryPrice(_ price: String?, _ entryPrice: String?) -> Bool {
        guard let price = decimal(price), let entryPrice = decimal(entryPrice) else { return false }
        return abs(price - entryPrice) <= abs(entryPrice) * entryPriceTolerance + historyPriceStep
    }

    private static let entryPriceTolerance: Decimal = 0.0001
    private static let historyPriceStep: Decimal = 0.000001

    private static func direction(of fill: ApiPerpsFill) -> PerpsPositionChartOverlay.Trade.Direction {
        guard fill.eventKind != .liquidated, fill.isPartialLiquidation != true else { return .liquidation }
        let addsToPosition = fill.eventKind == .opened || fill.eventKind == .increased
        return addsToPosition == (fill.positionSide == .long) ? .buy : .sell
    }

    private static func decimal(_ value: String?) -> Decimal? {
        value.flatMap { Decimal(string: $0, locale: Locale(identifier: "en_US_POSIX")) }
    }

    public static func order(asset: ApiPerpsAsset, account: MAccount, side: PerpsTradeDirection,
                             input: PerpsOrderInput, position: ApiPerpsAccountPosition? = nil,
                             quote: ApiPerpsQuote? = nil,
                             fundingRequirements: ApiPerpsFundingRequirements? = nil,
                             balances: FundingBalances? = nil) -> PerpsOrderDisplayData {
        var data = PerpsOrderDisplayData(token: PerpsFormatting.token(asset), direction: side,
                                         paymentToken: input.funding == .balance ? hyperliquidUsdc : usdc,
                                         input: input, maxLeverage: asset.maxLeverage)
        data.account = account
        data.walletBalance = balances?.wallet
        // A selected balance stays switchable after it falls below the minimum.
        data.hyperliquidBalance = balances?.hyperliquid.flatMap {
            input.funding == .balance || (Decimal(string: $0, locale: Locale(identifier: "en_US_POSIX")) ?? 0) > minimumHyperliquidBalance
                ? $0 : nil
        }
        let requirements = fundingRequirements ?? quote?.fundingRequirements
        data.availableCollateral = requirements?.availableCollateral.map { .init(text: $0) }
        data.price = PerpsFormatting.money(quote?.markPrice ?? asset.context.markPx)
        data.fundingRate = fundingRate(asset)
        data.fundingRequirement = fundingRequirement(requirements, isEditing: position != nil)
        if let position {
            let collateral = quote?.previousCollateral ?? position.collateral
            let current = currentInput(collateral)
            data.editingPosition = .init(id: position.id, currentInput: current, currentCollateral: collateral,
                                         currentAmount: PerpsFormatting.money(current.text),
                                         currentLeverage: quote?.previousLeverage ?? position.raw.leverage.value,
                                         change: quote.flatMap {
                                             switch $0.kind {
                                             case "increase": .increase
                                             case "reduce": .reduce
                                             default: nil
                                             }
                                         },
                                         liquidationPrice: (quote?.liquidationPrice ?? position.raw.liquidationPx).map { PerpsFormatting.money($0) })
            if input.amount == current {
                data.positionSize = PerpsFormatting.roundedMoney(position.raw.positionValue)
                data.conversion = PerpsFormatting.quantity(position.size, symbol: asset.symbol)
            }
        }
        if let quote {
            // A reduction releases its margin to the wallet; the selected funding stays for a later increase.
            if quote.kind == "reduce" { data.paymentToken = usdc }
            data.status = quote.kind == "unchanged" ? .idle : .ready
            data.positionSize = PerpsFormatting.roundedMoney(quote.notional)
            if quote.kind != "unchanged" {
                let format = DecimalAmountFormatStyle<ApiToken>(preset: .defaultAdaptive, showSymbol: false)
                if quote.funding == .nearIntents, let origin = quote.nearIntents {
                    data.paymentToken = payToken(input.deposit ?? depositAsset(origin))
                    data.paymentAmount = PerpsFormatting.formatAmount(origin.amountIn, in: data.paymentToken, format: format)
                } else {
                    data.paymentAmount = quote.receiveStatus == .pending
                        ? quote.estimatedReceiveAmount.map { PerpsFormatting.formatAmount($0, in: data.paymentToken, format: format, isRounded: true) }
                        : PerpsFormatting.formatAmount(quote.chargedAmount, in: data.paymentToken, format: format)
                }
            }
            data.conversion = PerpsFormatting.quantity(quote.size, symbol: asset.symbol)
            data.fee = orderFee(quote).map { PerpsFormatting.roundedMoney($0) }
            data.networkFee = networkFee(quote)
            data.leverageEstimate = leverageEstimate(quote)
            if quote.kind != "unchanged" {
                data.editingPosition?.liquidationPrice = quote.estimatedLiquidationPrice.map { PerpsFormatting.money($0) }
            }
        }
        if let deposit = input.deposit, data.editingPosition?.change != .reduce, quote?.funding != .nearIntents {
            data.paymentToken = payToken(deposit)
        }
        return data
    }

    /// A position's collateral in cents, as the order screen enters it.
    public static func currentInput(_ collateral: String) -> TradeAmountInput {
        Decimal(string: collateral, locale: Locale(identifier: "en_US_POSIX")).map(TradeAmountInput.cents) ?? .init(text: collateral)
    }

    /// The SDK draft for the order screen's input. A percentage and the current collateral are sent as intents,
    /// which the SDK applies to the exact balance or collateral that the amount shows in cents.
    public static func draft(assetId: String, side: PerpsTradeDirection, input: PerpsOrderInput, isEditing: Bool,
                             currentCollateral: String? = nil) -> ApiPerpsDraft {
        let deposit = nearDeposit(input, isEditing: isEditing, currentCollateral: currentCollateral)
        return ApiPerpsDraft(assetId: assetId, side: side, amount: input.amount.text, leverage: input.leverage,
                             editing: isEditing, fraction: input.fraction, reset: isEditing && input.intent == .current,
                             funding: deposit == nil && input.funding == .balance ? .balance : nil, depositFrom: deposit)
    }

    /// An open always deposits. An edit deposits only when the typed collateral grows.
    private static func nearDeposit(_ input: PerpsOrderInput, isEditing: Bool, currentCollateral: String?) -> ApiPerpsNearDeposit? {
        guard let asset = input.deposit else { return nil }
        if isEditing {
            guard let current = Decimal(string: currentCollateral ?? "", locale: Locale(identifier: "en_US_POSIX")),
                  let target = Decimal(string: input.amount.text, locale: Locale(identifier: "en_US_POSIX")),
                  target > current else { return nil }
        }
        return asset.nearDeposit
    }

    /// The wallet token behind a deposit-asset id (`chain:native` or `chain:<address>`), when this wallet lists it.
    public static func walletToken(_ asset: ApiPerpsDepositAsset) -> ApiToken? {
        let parts = asset.tokenId.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2, let chain = ApiChain(rawValue: parts[0]), !isUnsupported(chain) else { return nil }
        if parts[1] == "native" { return TokenStore.tokens[chain.nativeToken.tokenId] }
        return TokenStore.tokens.values.first { token in
            token.chain == chain && token.tokenAddress?.caseInsensitiveCompare(parts[1]) == .orderedSame
        } ?? TokenStore.swapAssets?.first { asset in
            asset.chain == chain && asset.tokenAddress?.caseInsensitiveCompare(parts[1]) == .orderedSame
        }
    }

    private static func isUnsupported(_ chain: ApiChain) -> Bool {
        if case .other = chain { return true }
        return false
    }

    /// An order that moves funds between the wallet and the Futures balance, which the SDK records as a long operation:
    /// one paid by a deposit from the wallet, or a reduce or close whose proceeds go to the wallet
    public static func movesFunds(_ quote: ApiPerpsQuote) -> Bool {
        quote.kind == "close" || quote.kind == "reduce" || quote.funding == .nearIntents
            || (quote.funding != .balance && (Decimal(string: quote.paymentAmount) ?? 0) > 0)
    }

    private static func nearPayment(_ quote: ApiPerpsQuote) -> String? {
        guard quote.funding == .nearIntents, let origin = quote.nearIntents else { return nil }
        return PerpsFormatting.quantity(origin.amountIn, symbol: origin.symbol)
    }

    private static func depositAsset(_ quote: ApiPerpsNearIntentsQuote?) -> ApiPerpsDepositAsset {
        ApiPerpsDepositAsset(tokenId: quote?.tokenId ?? "", symbol: quote?.symbol ?? "", name: quote?.symbol ?? "",
                             decimals: quote?.decimals ?? 0, blockchain: quote?.blockchain ?? "", contract: quote?.contract)
    }

    public static func payToken(_ asset: ApiPerpsDepositAsset) -> ApiToken {
        if let token = walletToken(asset) { return token }
        guard let chain = ApiChain(rawValue: asset.blockchain), !isUnsupported(chain) else {
            return .unknown(tokenId: asset.tokenId)
        }
        var token = ApiToken(tokenId: asset.tokenId, name: asset.name, symbol: asset.symbol, decimals: asset.decimals, chain: chain)
        token.image = asset.image
        token.priceUsd = asset.priceUsd
        return token
    }

    public static func fundingRequirement(_ requirements: ApiPerpsFundingRequirements?, isEditing: Bool = false) -> PerpsOrderDisplayData.FundingRequirement? {
        guard let requirements, requirements.needsUsdc || requirements.needsEth else { return nil }
        let usdc = fundingUsdc(requirements)
        let eth = PerpsFormatting.formatAmount(requirements.requiredEth, in: ApiToken.ETH, format: .init(showSymbol: false))
        if requirements.needsUsdc && requirements.needsEth {
            return .init(title: lang("PerpsFundingMissingTitle"),
                         message: L10n.perpsFundingMissing(minUSDC: usdc, feeETH: eth),
                         buttonTitle: lang("Not Enough Funds"), actionTitle: L10n.buyToken(token: "USDC"), action: .buyUsdc)
        } else if requirements.needsUsdc {
            let message = isEditing ? L10n.perpsFundingUsdcIncrease(minUSDC: usdc) : L10n.perpsFundingUsdc(minUSDC: usdc)
            return .init(title: L10n.notEnoughSymbolLowercase(symbol: "USDC"), message: message,
                         buttonTitle: L10n.notEnoughSymbol(symbol: "USDC"), actionTitle: L10n.buyToken(token: "USDC"), action: .buyUsdc)
        } else {
            return .init(title: lang("PerpsFundingGasTitle"),
                         message: L10n.perpsFundingGas(feeETH: eth, feeFiat: PerpsFormatting.money(requirements.requiredEthUsd)),
                         buttonTitle: L10n.notEnoughSymbol(symbol: "ETH"), actionTitle: L10n.buyToken(token: "ETH"), action: .buyEth)
        }
    }

    /// Deposit plus the gasless paymaster reserve. Buying only the deposit leaves the reserve unpaid.
    private static func fundingUsdc(_ requirements: ApiPerpsFundingRequirements) -> String {
        let locale = Locale(identifier: "en_US_POSIX")
        guard let deposit = Decimal(string: requirements.requiredUsdc, locale: locale) else {
            return "—"
        }
        let gas = Decimal(string: requirements.requiredGasUsdc, locale: locale) ?? 0
        var total = deposit + gas
        var rounded = Decimal()
        NSDecimalRound(&rounded, &total, 1, .up)
        return PerpsFormatting.formatAmount(NSDecimalNumber(decimal: rounded).stringValue, in: usdc, format: .init(showSymbol: false))
    }

    public static func balanceWithdrawalReview(_ quote: ApiPerpsBalanceWithdrawalQuote) -> PerpsBalanceWithdrawalReviewDisplayData {
        let token = hyperliquidUsdc
        return .init(token: token,
              receiveAmount: PerpsFormatting.parseAmount(quote.receiveAmount, in: token),
              amount: PerpsFormatting.formatAmount(quote.amount, in: usdc),
              fee: formatWithdrawalFee(quote),
              bridgeFee: formatUsdcFee(quote.bridgeFee),
              firstTransferFee: quote.firstTransferFee.map { formatUsdcFee($0) },
              destination: formatStartEndAddress(quote.destination))
    }

    public static func balanceWithdrawalReceipt(_ operation: ApiPerpsOperation) -> PerpsPositionReceiptDisplayData? {
        guard let quote = operation.balanceWithdrawal else { return nil }
        var withdrawal = balanceWithdrawalReview(quote)
        // A refused withdrawal leaves the USDC on the balance, so nothing is on its way.
        if operation.state == "failed" { withdrawal.receiveAmount.optionalAmount = nil }
        var data = PerpsPositionReceiptDisplayData(balanceWithdrawal: withdrawal, timestamp: operation.createdAt)
        switch operation.state {
        case "running": data.status = operation.stage == "withdrawal" ? .submitted : .pending
        case "completed": data.status = .completed
        case "failed": data.status = .failed(PerpsFormatting.operationMessage(operation))
        default: data.status = .attention(PerpsFormatting.operationMessage(operation))
        }
        return data
    }

    public static func review(_ quote: ApiPerpsQuote, asset: ApiPerpsAsset) -> PerpsOrderReviewDisplayData {
        var data = PerpsOrderReviewDisplayData(token: PerpsFormatting.token(asset), direction: quote.side,
            leverage: quote.leverage, margin: PerpsFormatting.roundedUsd(quote.estimatedCollateral ?? quote.collateral),
            positionSize: PerpsFormatting.roundedMoney(quote.notional), price: PerpsFormatting.money(quote.markPrice),
            liquidationPrice: quote.estimatedLiquidationPrice.map { PerpsFormatting.money($0) },
            paymentAmount: nearPayment(quote) ?? PerpsFormatting.formatAmount(quote.chargedAmount, in: usdc)
                // The USDC already on the Futures Balance, named as on Android and Classic
                + (quote.funding == .balance ? " · " + lang("PerpsBalance") : ""),
            paymentToken: quote.funding == .nearIntents ? payToken(depositAsset(quote.nearIntents))
                : quote.funding == .balance ? hyperliquidUsdc : usdc)
        data.slippage = quote.slippage
        data.remainingCollateral = positiveRemainder(quote.estimatedRemainingCollateral)
        data.accountNotice = quote.switchesToUnified == true ? lang("PerpsSwitchesToUnifiedAccount") : nil
        let previous = PerpsPositionChange(margin: PerpsFormatting.roundedUsd(quote.previousCollateral),
                                          positionSize: PerpsFormatting.roundedMoney(quote.previousNotional),
                                          liquidationPrice: quote.liquidationPrice.map { PerpsFormatting.money($0) })
        switch quote.kind {
        case "increase": data.mode = .increase(previous)
        case "reduce": data.mode = .reduce(previous)
        case "leverage": data.status = .unavailable(lang("PerpsUnavailable"))
        case "close":
            data.mode = .close(.init(invested: PerpsFormatting.roundedMoney(quote.previousCollateral),
                                     currentValue: PerpsFormatting.roundedMoney(quote.equity), entryPrice: PerpsFormatting.money(quote.entryPrice)))
            data.margin = PerpsFormatting.roundedUsd(quote.profitLoss)
            data.positionSize = PerpsFormatting.roundedMoney(quote.previousNotional)
        default: break
        }
        if quote.kind == "reduce" || quote.kind == "close" {
            data.paymentAmount = PerpsFormatting.formatAmount(quote.estimatedReceiveAmount, in: usdc, isRounded: true)
            data.paymentHint = quote.estimatedReceiveAmount.map {
                L10n.perpsReceiveEstimateHint(amount: PerpsFormatting.formatAmount($0, in: usdc))
            }
        }
        return data
    }

    public static func receipt(fill: ApiPerpsFill, asset: ApiPerpsAsset) -> PerpsPositionReceiptDisplayData {
        let pnl = PerpsFormatting.profitLoss(fill.netPnl, isRounded: true)
        let receivedAmount = fill.eventKind == .closed && fill.withdrawal?.status == "completed" ? fill.withdrawal?.receivedAmount : nil
        let outcome = PerpsPositionOutcome(invested: PerpsFormatting.roundedMoney(fill.collateralBefore),
                                          closingValue: PerpsFormatting.roundedMoney(receivedAmount), entryPrice: PerpsFormatting.money(fill.entryPrice),
                                          exitPrice: PerpsFormatting.money(fill.px), profitLoss: pnl, heldDuration: heldDuration(fill),
                                          closingValueAmount: PerpsFormatting.usd(receivedAmount))
        let liquidation = Self.journalLiquidation(fill)
        let previous = PerpsPositionChange(margin: PerpsFormatting.roundedUsd(fill.collateralBefore),
                                          positionSize: PerpsFormatting.roundedMoney(fill.resolvedNotionalBefore),
                                          liquidationPrice: liquidation.before.map { PerpsFormatting.money($0) })
        let event: PerpsPositionReceiptDisplayData.Event = switch fill.eventKind {
        case .liquidated: .liquidated(outcome)
        case .closed: .closed(outcome)
        case .reduced: .reduced(previous, profitLoss: pnl, entryPrice: PerpsFormatting.money(fill.entryPrice))
        case .increased: .increased(previous)
        case .opened: .opened
        }
        let positionSize = fill.eventKind.endsPosition ? fill.resolvedNotionalBefore : fill.resolvedNotionalAfter
        var data = PerpsPositionReceiptDisplayData(token: PerpsFormatting.token(asset), direction: fill.positionSide,
                     leverage: fill.leverage ?? 0, margin: PerpsFormatting.roundedUsd(fill.eventKind.endsPosition ? fill.netPnl : fill.collateralAfter),
                     timestamp: fill.time, positionSize: PerpsFormatting.roundedMoney(positionSize), price: PerpsFormatting.money(fill.px),
                     liquidationPrice: liquidation.after.map { PerpsFormatting.money($0) },
                     paymentAmount: fill.deposit.map { PerpsFormatting.formatAmount($0.grossAmount, in: usdc) }
                        ?? fill.withdrawal.map { $0.status == "completed" ? PerpsFormatting.formatAmount($0.receivedAmount, in: usdc) : "—" } ?? "—",
                     fee: PerpsFormatting.quantity(fill.receiptFees?.total ?? fill.fee, symbol: fill.feeToken, preset: .fee, isRounded: true),
                     transferID: fill.deposit?.txHash ?? fill.withdrawal?.txHash, event: event)
        data.isPartialLiquidation = fill.isPartialLiquidation == true
        if fill.deposit?.txHash != nil, let chain = fill.deposit?.chain.flatMap(ApiChain.init(rawValue:)) {
            data.transferChain = chain
        }
        let tradeSize = PerpsFormatting.roundedUsd(fill.notional)
        if tradeSize.optionalAmount != nil, tradeSize.amount >= 0 {
            if !fill.eventKind.endsPosition, data.margin.optionalAmount == nil {
                data.summaryTradeSize = tradeSize
            }
            if PerpsFormatting.usd(positionSize).optionalAmount == nil {
                data.positionSize = PerpsFormatting.roundedMoney(fill.notional)
                data.isTradeSize = true
            }
        }
        if let fees = fill.receiptFees { data.feeRows = feeRows(fees) }
        return data
    }

    public static func receipt(operation: ApiPerpsOperation, asset: ApiPerpsAsset,
                               fill: ApiPerpsFill? = nil) -> PerpsPositionReceiptDisplayData? {
        guard let quote = operation.reviewedQuote else { return nil }
        let position = operation.receiptPosition
        let isClose = operation.kind == "close"
        let partialFill = operation.error == "PerpsPartialFill"
        let withdrawalRejected = operation.isWithdrawalRejected
        let canUseEstimate = !partialFill && !withdrawalRejected && ["running", "completed"].contains(operation.state)
        let settledFees = operation.receiptDetails?.fees ?? fill?.receiptFees
        let receivedAmount: String? = if let withdrawal = fill?.withdrawal {
            withdrawal.status == "completed" ? withdrawal.receivedAmount : nil
        } else {
            operation.receiptDetails?.receiveAmount
        }
        let price = (fill?.px ?? operation.averagePrice).map { PerpsFormatting.money($0) } ?? "—"
        let liquidation = fill.map { Self.journalLiquidation($0) }
        let previous = PerpsPositionChange(margin: PerpsFormatting.roundedUsd(fill?.collateralBefore ?? quote.previousCollateral),
            positionSize: PerpsFormatting.roundedMoney(fill?.resolvedNotionalBefore ?? quote.previousNotional),
            liquidationPrice: (liquidation?.before ?? quote.liquidationPrice).map { PerpsFormatting.money($0) })
        var pnl = PerpsFormatting.profitLoss(fill?.netPnl, isRounded: true)
        if isClose, fill == nil, canUseEstimate, let profitLoss = quote.profitLoss {
            pnl = PerpsFormatting.profitLoss(profitLoss, isRounded: true)
        }
        let event: PerpsPositionReceiptDisplayData.Event
        switch operation.kind {
        case "increase": event = .increased(previous)
        case "reduce": event = .reduced(previous, profitLoss: pnl, entryPrice: PerpsFormatting.money(fill?.entryPrice ?? quote.entryPrice))
        case "leverage": event = .leverageChanged
        case "close": event = .closed(.init(invested: PerpsFormatting.roundedMoney(fill?.collateralBefore ?? quote.previousCollateral),
            closingValue: PerpsFormatting.roundedMoney(receivedAmount),
            entryPrice: PerpsFormatting.money(fill?.entryPrice ?? quote.entryPrice),
            exitPrice: price, profitLoss: pnl,
            heldDuration: fill.flatMap { heldDuration($0) }, closingValueAmount: PerpsFormatting.usd(receivedAmount)))
        default: event = .opened
        }
        var data = PerpsPositionReceiptDisplayData(token: PerpsFormatting.token(asset),
            direction: fill?.positionSide ?? quote.side, leverage: fill?.leverage ?? quote.leverage,
            margin: PerpsFormatting.roundedUsd(isClose ? (fill?.netPnl ?? (canUseEstimate ? quote.profitLoss : nil))
                : fill?.collateralAfter ?? position?.collateral ?? (canUseEstimate ? quote.estimatedCollateral ?? quote.collateral : nil)),
            timestamp: fill?.time ?? operation.createdAt,
            positionSize: isClose ? PerpsFormatting.roundedMoney(fill?.resolvedNotionalBefore ?? quote.previousNotional)
                : (fill?.resolvedNotionalAfter ?? position?.raw.positionValue).map { PerpsFormatting.roundedMoney($0) }
                    ?? (canUseEstimate ? PerpsFormatting.roundedMoney(quote.notional) : "—"),
            price: price,
            liquidationPrice: isClose ? nil : (
                liquidation?.after.map { PerpsFormatting.money($0) }
                    ?? position?.raw.liquidationPx.map { PerpsFormatting.money($0) }
                    ?? (canUseEstimate ? quote.estimatedLiquidationPrice.map { PerpsFormatting.money($0) } : nil)
            ),
            paymentAmount: isClose || operation.kind == "reduce"
                ? receivedAmount.map { PerpsFormatting.formatAmount($0, in: usdc) } ?? "—"
                : PerpsFormatting.formatAmount(fill?.deposit?.grossAmount ?? quote.chargedAmount, in: usdc),
            fee: settledFees.map { formatReceiptFee($0.total) }
                ?? fill.map { PerpsFormatting.quantity($0.fee, symbol: $0.feeToken, preset: .fee, isRounded: true) }
                ?? (canUseEstimate ? quote.estimatedFees.map { formatReceiptFee($0.total) } : nil) ?? lang("PerpsFeesAtExecution"),
            transferID: fill?.deposit?.txHash ?? fill?.withdrawal?.txHash ?? operation.depositTxHash, event: event)
        if fill?.withdrawal?.txHash == nil {
            let chainName = fill?.deposit?.txHash != nil ? fill?.deposit?.chain : operation.depositChain
            if let chainName, let chain = ApiChain(rawValue: chainName) { data.transferChain = chain }
        }
        if let fees = settledFees {
            data.feeRows = feeRows(fees)
        } else if canUseEstimate, let fees = quote.estimatedFees {
            data.feeRows = feeRows(fees)
            data.feesAreEstimated = true
        }
        if let details = operation.receiptDetails {
            data.remainingCollateral = positiveRemainder(details.remainingCollateral)
            if let slippage = details.slippage, let reviewedPrice = details.reviewedPrice {
                data.slippage = .init(value: PerpsFormatting.fillSlippage(slippage), reviewedPrice: PerpsFormatting.money(reviewedPrice))
            }
        } else if canUseEstimate {
            data.remainingCollateral = positiveRemainder(quote.estimatedRemainingCollateral)
        }
        switch operation.state {
        case "running":
            data.status = partialFill ? .attention(lang("PerpsPartialFill"))
                : ["deposit", "trade", "withdrawal"].contains(operation.stage) ? .submitted : .pending
        case "failed": data.status = .failed(PerpsFormatting.errorMessage(operation.error))
        case "partial": data.status = .attention(lang("PerpsWithdrawalPending"))
        case "completed":
            data.status = withdrawalRejected ? .attention(PerpsFormatting.errorMessage(operation.error))
                : partialFill ? .attention(lang("PerpsPartialFill")) : .completed
        default: data.status = .attention(lang("PerpsExecutionUnknown"))
        }
        return data
    }

    public static func leverageEstimate(_ estimate: ApiPerpsLeverageEstimate) -> PerpsOrderDisplayData.LeverageEstimate {
        .init(leverage: estimate.leverage, liquidationPrice: estimate.liquidationPrice.map { PerpsFormatting.money($0) })
    }

    private static func leverageEstimate(_ quote: ApiPerpsQuote) -> PerpsOrderDisplayData.LeverageEstimate {
        .init(leverage: quote.leverage,
              liquidationPrice: (quote.estimatedLiquidationPrice ?? (quote.kind == "unchanged" ? quote.liquidationPrice : nil))
                .map { PerpsFormatting.money($0) })
    }

    private static func orderFee(_ quote: ApiPerpsQuote) -> String? {
        // An order paid from the Hyperliquid balance or through Near Intents crosses no bridge.
        let isBridged = quote.funding != .balance && quote.funding != .nearIntents
        if let fees = quote.estimatedFees { return isBridged ? fees.total : fees.trading }
        return isBridged ? quote.bridgeFee : nil
    }

    /// The Bridge Fee of a withdrawal of a reduce's or close's proceeds, which its passcode shows as no review comes
    /// before it: the fee its order was reviewed with, or else the one a withdrawal of the balance costs now
    public static func releasedWithdrawalFee(_ operation: ApiPerpsOperation?, preview: ApiPerpsBalanceWithdrawalPreview?) -> String? {
        (operation?.reviewedQuote?.bridgeFee ?? preview?.bridgeFee).map(formatUsdcFee)
    }

    private static func formatUsdcFee(_ amount: String) -> String {
        PerpsFormatting.formatAmount(amount, in: usdc, format: .init(preset: .fee))
    }

    private static func formatUsdFee(_ amount: String) -> String {
        let value = PerpsFormatting.roundedUsd(amount)
        guard let fixedAmount = value.optionalAmount else { return "—" }
        if fixedAmount == 0, let decimal = Decimal(string: amount), decimal > 0 {
            return BaseCurrencyAmount(1, .USD).formatted(.baseCurrencyEquivalent, precision: .lessThan)
        }
        return value.formatted(.baseCurrencyEquivalent)
    }

    /// Arbitrum gas of the deposit a quote makes; absent when the quote does not deposit.
    private static func networkFee(_ quote: ApiPerpsQuote) -> String? {
        if let amount = quote.estimatedNetworkFeeUsdc {
            return PerpsFormatting.formatAmount(amount, in: usdc, format: .init(preset: .fee), isRounded: true)
        }
        if let usd = quote.estimatedNetworkFeeUsd { return formatUsdFee(usd) }
        if let eth = quote.estimatedNetworkFeeEth { return PerpsFormatting.formatAmount(eth, in: ApiToken.ETH, format: .init(preset: .fee)) }
        // A deposit pays gas even when the SDK could not estimate it; the Hyperliquid balance pays none.
        let deposits = quote.funding != .balance && quote.funding != .nearIntents
            && quote.receiveStatus != .pending && (Decimal(string: quote.paymentAmount) ?? 0) > 0
        return deposits ? "—" : nil
    }

    private static func formatWithdrawalFee(_ quote: ApiPerpsBalanceWithdrawalQuote) -> String {
        guard let bridgeFee = Decimal(string: quote.bridgeFee),
              let firstTransferFee = Decimal(string: quote.firstTransferFee ?? "0") else { return "—" }
        return formatUsdcFee(NSDecimalNumber(decimal: bridgeFee + firstTransferFee).stringValue)
    }

    private static func fundingRate(_ asset: ApiPerpsAsset) -> String? {
        asset.context.fundingPercent.flatMap { Decimal(string: $0) }.map {
            $0.formatted(.number.locale(.forNumberFormatters).precision(.fractionLength(0...6))) + "%"
        }
    }

    private static func positiveRemainder(_ amount: String?) -> String? {
        guard let amount, let value = Decimal(string: amount), value > 0 else { return nil }
        return PerpsFormatting.formatAmount(amount, in: usdc, isRounded: true)
    }

    private static func formatReceiptFee(_ amount: String) -> String {
        PerpsFormatting.formatAmount(amount, in: usdc, format: .init(preset: .fee), isRounded: true)
    }

    private static func feeRows(_ fees: ApiPerpsFees) -> [PerpsFeeRow] {
        var rows: [PerpsFeeRow] = []
        if let exchange = fees.exchange, let service = fees.service {
            rows += [.init(id: "exchange", title: lang("PerpsExchangeFee"), value: formatReceiptFee(exchange)),
                     .init(id: "service", title: lang("PerpsServiceFee"), value: formatReceiptFee(service))]
        } else {
            rows.append(.init(id: "trading", title: lang("Trading Fee"), value: formatReceiptFee(fees.trading)))
        }
        rows.append(.init(id: "bridge", title: lang("PerpsBridgeFee"), value: fees.bridge.map(formatReceiptFee) ?? "—"))
        if let firstTransfer = fees.firstTransfer {
            rows.append(.init(id: "firstTransfer", title: lang("PerpsFirstWithdrawalFee"), value: formatReceiptFee(firstTransfer)))
        }
        if fees.bridge != nil {
            rows.append(.init(id: "total", title: lang("PerpsTotalFees"), value: formatReceiptFee(fees.total)))
        }
        return rows
    }

    /// An open reports the resulting liquidation price. A resize reports the price before and after.
    /// A close has no position left.
    private static func journalLiquidation(_ fill: ApiPerpsFill) -> (before: String?, after: String?) {
        if fill.eventKind.endsPosition { return (nil, nil) }
        let after = fill.liquidationPriceAfter ?? (fill.liquidationPriceBefore == nil ? fill.liquidationPrice : nil)
        let before = fill.eventKind == .opened ? nil : fill.liquidationPriceBefore
        return (before, after)
    }

    private static func heldDuration(_ fill: ApiPerpsFill) -> String? {
        guard let openedAt = fill.positionOpenedAt, openedAt <= fill.time else { return nil }
        return duration(seconds: Double(fill.time - openedAt) / 1000, units: [.day, .hour, .minute])
    }

    private static func duration(seconds: Double, units: NSCalendar.Unit) -> String? {
        let formatter = DateComponentsFormatter()
        var calendar = LocalizationSupport.shared.calendar
        calendar.locale = LocalizationSupport.shared.locale
        formatter.calendar = calendar
        formatter.allowedUnits = units
        formatter.maximumUnitCount = 2
        formatter.unitsStyle = .abbreviated
        return formatter.string(from: seconds)
    }
}
