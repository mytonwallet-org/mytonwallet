import Foundation
import WalletContext

/// Display text with the color role of its sign.
public struct PerpsValue: Sendable, Equatable {
    public enum Tone: Sendable {
        case neutral, positive, negative

        public init<Value: SignedNumeric & Comparable>(signOf value: Value) {
            self = value > 0 ? .positive : value < 0 ? .negative : .neutral
        }
    }
    public var text: String
    public var tone: Tone

    public init(_ text: String, tone: Tone = .neutral) {
        self.text = text
        self.tone = tone
    }
}

public enum PerpsFormatting {
    private static let NETWORK_ERROR_MESSAGES: Set<String> = [
        "Load failed", "Failed to fetch", "NetworkError when attempting to fetch resource.", "Request timed out.",
    ]

    /// The account's USDC on Arbitrum, which funds orders and receives withdrawals.
    public static var usdc: ApiToken {
        TokenStore.tokens["arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831"] ?? ApiToken(
            tokenId: "arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831", name: "USD Coin", symbol: "USDC", decimals: 6,
            chain: .arbitrum, tokenAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
            image: ApiToken.SOLANA_USDC_MAINNET.image, priceUsd: 1)
    }

    /// The USDC on the Hyperliquid balance.
    public static var hyperliquidUsdc: ApiToken {
        ApiToken(tokenId: "perps/hyperliquid-usdc", name: usdc.name, symbol: usdc.symbol, decimals: usdc.decimals,
                 chain: .hyperliquid, image: usdc.image, priceUsd: 1)
    }

    public static func operationMessage(_ operation: ApiPerpsOperation) -> String {
        if operation.isWithdrawalRejected { return errorMessage(operation.error) }
        if operation.isBalanceWithdrawal {
            return switch operation.state {
            case "running": lang("PerpsWithdrawalProcessing")
            case "unknown": lang("PerpsWithdrawalUnknown")
            case "failed": errorMessage(operation.error)
            default: lang("PerpsWithdrawalOnItsWay")
            }
        }
        return switch operation.state {
        case "running": lang("PerpsProcessing")
        case "partial": lang("PerpsWithdrawalPending")
        case "unknown": lang("PerpsExecutionUnknown")
        case "failed": errorMessage(operation.error)
        default: lang(operation.error == "PerpsPartialFill" ? "PerpsPartialFill" : "PerpsReconciled")
        }
    }

    public static func operationTitle(_ operation: ApiPerpsOperation, symbol: String) -> String {
        let key: String
        switch operation.kind {
        case "open": key = "Open Position"
        case "increase": key = "Increase Position"
        case "reduce": key = "Reduce Position"
        case "close": key = "Close Position"
        case ApiPerpsOperation.balanceWithdrawalKind: key = "Withdrawal"
        default: key = "Edit Position"
        }
        return lang(key) + (symbol.isEmpty ? "" : " · " + symbol)
    }

    public static func usd(_ value: String?) -> BaseCurrencyAmount {
        parseAmount(value, in: .USD)
    }

    public static func roundedUsd(_ value: String?) -> BaseCurrencyAmount {
        rounded(usd(value))
    }

    public static func roundedFormat(_ amount: BaseCurrencyAmount) -> DecimalAmountFormatStyle<MBaseCurrency>? {
        hasWholeUnits(amount) ? .init(maxDecimals: 0) : nil
    }

    /// SDK decimal strings retain their precision without passing through `Double`
    public static func parseAmount<Backing: DecimalBackingType>(_ value: String?, in type: Backing) -> DecimalAmount<Backing> {
        var result = DecimalAmount(0, type)
        let isNegative = value?.hasPrefix("-") == true
        guard let unsigned = value.map({ isNegative ? String($0.dropFirst()) : $0 }),
              unsigned.contains(where: \.isNumber), unsigned.allSatisfy({ ("0"..."9").contains($0) || $0 == "." }),
              unsigned.filter({ $0 == "." }).count <= 1 else {
            result.optionalAmount = nil
            return result
        }
        let amount = normalizedAmountValue(unsigned, digits: result.decimals)
        result.optionalAmount = isNegative ? -amount : amount
        return result
    }

    public static func money(_ value: String?) -> String {
        formatAmount(value, in: MBaseCurrency.USD)
    }

    public static func roundedMoney(_ value: String?) -> String {
        formatAmount(value, in: MBaseCurrency.USD, isRounded: true)
    }

    public static func token(_ asset: ApiPerpsAsset) -> ApiToken {
        var token = ApiToken(tokenId: "perps/" + asset.id, name: asset.displayName ?? asset.symbol, symbol: asset.symbol, decimals: asset.szDecimals,
                 chain: .hyperliquid, image: asset.image, priceUsd: Double(asset.context.markPx),
                 percentChange24h: asset.context.percentChange24h)
        token.label = asset.label
        token.keywords = asset.keywords
        return token
    }

    public static func formatAmount<Backing: DecimalBackingType>(
        _ value: String?, in type: Backing, format: DecimalAmountFormatStyle<Backing> = .init(preset: .defaultAdaptive),
        isRounded: Bool = false
    ) -> String {
        let amount = parseAmount(value, in: type)
        guard amount.optionalAmount != nil else { return "—" }
        return format.format(isRounded ? rounded(amount) : amount)
    }

    private static func rounded<Backing: DecimalBackingType>(_ amount: DecimalAmount<Backing>) -> DecimalAmount<Backing> {
        guard hasWholeUnits(amount) else { return amount }
        var result = amount
        result.amount = amount.amount.rounded(digitsToRound: amount.decimals, roundHalfUp: true)
        return result
    }

    private static func hasWholeUnits<Backing: DecimalBackingType>(_ amount: DecimalAmount<Backing>) -> Bool {
        guard let value = amount.optionalAmount else { return false }
        return value.magnitude >= BigUInt(10).power(amount.decimals)
    }

    /// The venue identifies position sizes and fill fees by symbol
    public static func quantity(_ value: String?, symbol: String, preset: AdaptivePreset<AnyDecimalBackingType> = .defaultAdaptive,
                                isRounded: Bool = false) -> String {
        guard let value else { return "—" }
        let decimals = value.firstIndex(of: ".").map { value.distance(from: value.index(after: $0), to: value.endIndex) } ?? 0
        let type = AnyDecimalBackingType(decimals: decimals, displaySymbol: symbol, forceCurrencyToRight: true)
        return formatAmount(value, in: type, format: .init(preset: preset), isRounded: isRounded)
    }

    /// The slippages a review offers, as fractions of the price. The SDK signs nothing past 5%.
    public static let slippageOptions: [Double] = [0.005, 0.01, 0.02, 0.05]

    /// A slippage a review offers, a fraction of the price, as "0.5%"
    public static func slippage(_ fraction: Double) -> String {
        let percent = (Decimal(string: String(fraction)) ?? 0) * 100
        return NSDecimalNumber(decimal: percent).stringValue + "%"
    }

    /// How far a trade went from its reviewed price, as "−0.12%", where a minus is a worse price for the user
    public static func fillSlippage(_ fraction: String) -> String {
        guard var percent = Decimal(string: fraction).map({ $0 * 100 }) else { return "—" }
        var rounded = Decimal()
        NSDecimalRound(&rounded, &percent, 2, .plain)
        let sign = rounded > 0 ? "+" : rounded < 0 ? "−" : ""
        return sign + NSDecimalNumber(decimal: abs(rounded)).stringValue + "%"
    }

    public static func profitLoss(_ amount: String?, returnOnEquity: String? = nil, isPositionRow: Bool = false,
                                  isRounded: Bool = false) -> PerpsValue {
        guard let amount, let decimal = Decimal(string: amount) else { return .init("—") }
        var text = isRounded ? roundedMoney(amount) : money(amount)
        if decimal > 0 { text = "+" + (isPositionRow ? signSpace : "") + text }
        if let returnOnEquity, let ratio = Double(returnOnEquity) {
            let percentage = formatPercent(ratio, showPlus: false, showMinus: false)
            text += (isPositionRow ? " • " : " · ") + percentage
        }
        return .init(text, tone: .init(signOf: decimal))
    }

    /// The token an order pays with, which a minimum amount is told in where it isn't USDC
    public struct Payment: Sendable {
        public var symbol: String
        public var priceUsd: Double

        public init(symbol: String, priceUsd: Double) {
            self.symbol = symbol
            self.priceUsd = priceUsd
        }
    }

    public static func error(_ error: Error, payment: Payment? = nil) -> String {
        if let error = error as? PerpsError { return error.localizedDescription }
        if let error = error as? SdkError {
            if case .javaScriptException(let exception) = error,
               exception.name == "NetworkError" || exception.name == "TimeoutError" {
                return lang("Please make sure your internet connection is working and try again.")
            }
            if case .javaScriptException(let exception) = error, let data = exception.data,
               let details = try? JSONDecoder().decode(PerpsInputErrorPayload.self, fromString: data).additionalData,
               let message = formatInputError(exception.message, details: details, payment: payment) {
                return message
            }
            return errorMessage(error.backendMessage)
        }
        return errorMessage(String(describing: error))
    }

    private static func formatInputError(_ code: String, details: PerpsInputErrorPayload.Details, payment: Payment?) -> String? {
        if code == "PerpsAmountTooSmall" {
            if var minimum = parseInputAmount(details.minimumAmount) {
                var rounded = Decimal()
                NSDecimalRound(&rounded, &minimum, 2, details.isMinimumExclusive == true ? .down : .up)
                if details.isMinimumExclusive == true { rounded += Decimal(string: "0.01")! }
                // In the token the order pays with, rounded up to about four significant digits
                if let payment, payment.symbol != "USDC", payment.priceUsd > 0, rounded > 0 {
                    let amount = NSDecimalNumber(decimal: rounded).doubleValue / payment.priceUsd
                    let scale = max(2, 3 - Int(floor(log10(amount))))
                    var inToken = Decimal(amount)
                    var roundedInToken = Decimal()
                    NSDecimalRound(&roundedInToken, &inToken, scale, .up)
                    return L10n.perpsMinimumAmount(amount: formatInputAmount(roundedInToken), symbol: payment.symbol)
                }
                return L10n.perpsMinimumAmount(amount: formatInputAmount(rounded), symbol: "USDC")
            }
            if let reduction = parseInputAmount(details.minimumReduction) {
                return L10n.perpsMinimumReduction(amount: formatInputAmount(reduction))
            }
        }
        if code == "PerpsInsufficientDeposit", let symbol = details.symbol, !symbol.isEmpty,
           let available = parseInputAmount(details.availableBalance) {
            let availableText = formatInputAmount(available)
            if let required = parseInputAmount(details.requiredBalance) {
                return lang("$perps_required_deposit")
                    .replacingOccurrences(of: "%required%", with: formatInputAmount(required))
                    .replacingOccurrences(of: "%available%", with: availableText)
                    .replacingOccurrences(of: "%symbol%", with: symbol)
            }
            return lang("$perps_available_deposit")
                .replacingOccurrences(of: "%available%", with: availableText)
                .replacingOccurrences(of: "%symbol%", with: symbol)
        }
        if code == "PerpsInsufficientBalance", let available = parseInputAmount(details.availableBalance) {
            if let required = parseInputAmount(details.requiredBalance) {
                return L10n.perpsRequiredBalance(required_: formatInputAmount(required), available: formatInputAmount(available))
            }
            return L10n.perpsAvailableBalance(available: formatInputAmount(available))
        }
        return nil
    }

    private static func parseInputAmount(_ value: String?) -> Decimal? {
        guard let value, !value.isEmpty, value.contains(where: \.isNumber),
              value.allSatisfy({ ("0"..."9").contains($0) || $0 == "." }), value.filter({ $0 == "." }).count <= 1,
              let amount = Decimal(string: value, locale: Locale(identifier: "en_US_POSIX")), !amount.isNaN else { return nil }
        return amount
    }

    private static func formatInputAmount(_ amount: Decimal) -> String {
        formatAmount(NSDecimalNumber(decimal: amount).stringValue, in: usdc, format: .init(showSymbol: false))
    }

    public static func errorMessage(_ code: String?) -> String {
        let description = code ?? ""
        if description == "Insufficient liquidity" { return lang("Insufficient liquidity") }

        let keys = ["PerpsReviewChanged", "PerpsWithdrawalPending", "PerpsQuoteExpired", "PerpsInsufficientUsdc", "PerpsInsufficientDeposit", "PerpsInsufficientBalance", "PerpsMarketNeedsUnifiedAccount", "PerpsInsufficientGas", "PerpsAmountTooSmall", "PerpsUnchanged",
                    "PerpsOrderTooSmall", "PerpsOrderNotFilled", "PerpsOrderNotPlaced", "PerpsInsufficientMargin", "PerpsOrderRejected",
                    "PerpsPositionChanged", "PerpsPositionExists", "PerpsOperationPending", "PerpsUnsupportedAccount",
                    "PerpsInvalidLeverage", "PerpsInvalidAmount", "PerpsChangeLeverageSeparately", "PerpsTradingUnavailable",
                    "PerpsNothingToWithdraw", "PerpsWithdrawalRejected", "PerpsRegionCloseOnly", "PerpsRegionRestricted"]
        if let key = keys.first(where: { description.contains($0) }) { return lang(key) }
        if let error = ApiAnyDisplayError.from(description) { return error.toLocalized }
        let fetchMessage = description.components(separatedBy: " | ").last ?? description
        let isRetriedRequest = description.contains(" | attempts=") && !description.contains(" | status=")
        if NETWORK_ERROR_MESSAGES.contains(description) || (isRetriedRequest && NETWORK_ERROR_MESSAGES.contains(fetchMessage)) {
            return lang("Please make sure your internet connection is working and try again.")
        }
        return lang("PerpsUnavailable")
    }
}

private struct PerpsInputErrorPayload: Decodable {
    struct Details: Decodable {
        let minimumAmount: String?
        let isMinimumExclusive: Bool?
        let minimumReduction: String?
        let requiredBalance: String?
        let availableBalance: String?
        let symbol: String?
    }
    let additionalData: Details
}
