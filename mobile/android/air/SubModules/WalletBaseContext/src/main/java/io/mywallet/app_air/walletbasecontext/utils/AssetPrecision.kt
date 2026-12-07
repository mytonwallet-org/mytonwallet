package io.mywallet.app_air.walletbasecontext.utils

/** Matches backend `pricePrecisionFromUsdPrice` / web `src/util/assetPrecision.ts`. */
object AssetPrecision {
    const val ONE_MIN_USD = 0.48
    const val TWO_MIN_USD = 0.98
    private const val FOUR_MIN_USD = 1000.0
    const val DEFAULT_AMOUNT_PRECISION = 2
    const val MAX_AMOUNT_PRECISION = 18

    fun pricePrecisionFromUsdPrice(priceUsd: Double): Int {
        if (!priceUsd.isFinite() || priceUsd < ONE_MIN_USD) return 0
        if (priceUsd < TWO_MIN_USD) return 1
        if (priceUsd < FOUR_MIN_USD) return 2
        return 4
    }

    /** Prefers the backend field when it is in `0..MAX_AMOUNT_PRECISION`; otherwise derives from `priceUsd`, else the historic default of 2. */
    fun amountPrecision(precision: Int?, priceUsd: Double?): Int {
        if (precision != null && precision in 0..MAX_AMOUNT_PRECISION) return precision
        if (priceUsd == null || !priceUsd.isFinite() || priceUsd <= 0) {
            return DEFAULT_AMOUNT_PRECISION
        }
        return pricePrecisionFromUsdPrice(priceUsd)
    }
}
