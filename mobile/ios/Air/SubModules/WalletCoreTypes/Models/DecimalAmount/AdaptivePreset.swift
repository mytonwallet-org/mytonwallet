
import WalletContext

public enum AdaptivePreset<Backing: DecimalBackingType>: Codable {
    /// Default token display.
    case defaultAdaptive
    /// Compact token display. Used for swaps.
    case compact
    /// Displays 2 fiat decimals for fiat currencies, even for large values. Used on card.
    case baseCurrencyEquivalent
    /// Same as `baseCurrencyEquivalent`, but keeps at least 2 fraction digits for animated card balances.
    case baseCurrencyEquivalentWithMinimumFractionDigits
    /// Similar to `baseCurrencyEquivalent` but shortened for large values with K/M format (as is for less than 1000, then 1.5K, 9.2K, 123K, 999.1K, 1M, 2.5M etc)
    case baseCurrencyEquivalentShortened
    /// Hide decimals for large amounts. Used for widgets.
    case baseCurrencyPrice
    /// Used on chart hover.
    case baseCurrencyHighPrecision
    /// Used for fee values.
    case fee
    
    func resolve(_ decimalAmount: DecimalAmount<Backing>) -> Int? {
        let v = abs(decimalAmount.doubleValue)
        let decimals = decimalAmount.decimals
        switch self {
        case .defaultAdaptive:
            if let precision = Self.tokenPrecision(of: decimalAmount) {
                return AssetPrecision.amountDecimals(
                    for: decimalAmount.amount,
                    tokenDecimals: decimals,
                    precision: precision
                )
            }
            if let preferred = decimalAmount.type.preferredDecimals {
                if preferred == 0 { return 0 }
                return tokenDecimals(
                    for: abs(decimalAmount.amount),
                    tokenDecimals: decimals,
                    minimumSignificantDigits: preferred
                )
            }
            return tokenDecimals(for: abs(decimalAmount.amount), tokenDecimals: decimals)

        case .compact:
            let resolved = if v < 0.00_00_05 {
                min(decimals, 8)
            } else if v < 0.00_05 {
                min(decimals, 6)
            } else if v < 0.05 {
                min(decimals, 4)
            } else if v < 50 {
                min(decimals, 2)
            } else {
                0
            }
            return resolved

        case .baseCurrencyEquivalent, .baseCurrencyEquivalentWithMinimumFractionDigits, .baseCurrencyEquivalentShortened:
            return tokenDecimals(for: abs(decimalAmount.amount), tokenDecimals: decimals)
            
        case .baseCurrencyPrice:
            return if v < 10_000 {
                tokenDecimals(for: abs(decimalAmount.amount), tokenDecimals: decimals)
            } else {
                0
            }

        case .baseCurrencyHighPrecision:
            return tokenDecimals(for: abs(decimalAmount.amount), tokenDecimals: decimals, minimumSignificantDigits: 4)

        case .fee:
            if let precision = Self.tokenPrecision(of: decimalAmount) {
                return AssetPrecision.amountDecimals(
                    for: decimalAmount.amount,
                    tokenDecimals: decimals,
                    precision: precision
                )
            }
            return tokenDecimals(for: abs(decimalAmount.amount), tokenDecimals: decimals)
        }
    }

    /// Token precision; fiat and perps amounts keep their own digits.
    private static func tokenPrecision(of decimalAmount: DecimalAmount<Backing>) -> Int? {
        guard let token = decimalAmount.type as? ApiToken, !token.isPerps else {
            return nil
        }
        return token.preferredDecimals
    }

    var zeroCountSubscriptMinCount: Int? {
        switch self {
        case .fee:
            return 6
        default:
            return nil
        }
    }

    var minDecimals: Int? {
        switch self {
        case .baseCurrencyEquivalentWithMinimumFractionDigits:
            return 2
        default:
            return nil
        }
    }
}
