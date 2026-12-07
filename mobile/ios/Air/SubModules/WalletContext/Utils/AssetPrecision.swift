import Foundation

/// Matches backend `pricePrecisionFromUsdPrice` / web `src/util/assetPrecision.ts`.
public enum AssetPrecision {
    public static let oneMinUsd = 0.48
    public static let twoMinUsd = 0.98
    private static let fourMinUsd = 1000.0
    public static let defaultAmountPrecision = 2
    public static let smallHoldingMaxExclusive = 10
    public static let maxAmountPrecision = 18

    public static func pricePrecision(fromUsdPrice priceUsd: Double) -> Int {
        guard priceUsd.isFinite, priceUsd >= oneMinUsd else { return 0 }
        if priceUsd < twoMinUsd { return 1 }
        if priceUsd < fourMinUsd { return 2 }
        return 4
    }

    /// Prefers the backend field when it is in `0...maxAmountPrecision`; otherwise derives from `priceUsd`, else the historic default of 2.
    public static func amountPrecision(precision: Int?, priceUsd: Double?) -> Int {
        if let precision, (0...maxAmountPrecision).contains(precision) {
            return precision
        }
        guard let priceUsd, priceUsd.isFinite, priceUsd > 0 else {
            return defaultAmountPrecision
        }
        return pricePrecision(fromUsdPrice: priceUsd)
    }

    /// Fractional digits for a balance or an activity amount of a token with the given `precision`.
    /// Below `smallHoldingMaxExclusive` whole tokens, never fewer than `defaultAmountPrecision`.
    public static func amountDecimals(for amount: BigInt, tokenDecimals: Int, precision: Int) -> Int {
        let amount = abs(amount)
        let oneWholeToken = powI64(10, max(0, tokenDecimals))
        let smallHoldingExclusiveMax = oneWholeToken * 10

        if amount > 0 && amount < smallHoldingExclusiveMax {
            let effective = max(precision, defaultAmountPrecision)
            return WalletContext.tokenDecimals(
                for: amount,
                tokenDecimals: tokenDecimals,
                minimumSignificantDigits: effective
            )
        }
        if precision == 0 && amount >= oneWholeToken {
            return 0
        }
        return WalletContext.tokenDecimals(
            for: amount,
            tokenDecimals: tokenDecimals,
            minimumSignificantDigits: precision == 0 ? defaultAmountPrecision : precision
        )
    }
}
