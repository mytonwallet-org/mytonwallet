package io.mywallet.app_air.uiassets.viewControllers.token.helpers

import io.mywallet.app_air.walletbasecontext.utils.MHistoryTimePeriod
import kotlin.math.round

internal fun resolveTokenChartPercentChange(
    activePeriod: MHistoryTimePeriod,
    startPercentage: Float,
    endPercentage: Float,
    tokenPercentChange: Double?,
    price: Double?,
    firstPrice: Double?
): Double? {
    val finiteTokenPercentChange = tokenPercentChange?.takeIf { it.isFinite() }
    if (
        activePeriod == MHistoryTimePeriod.DAY &&
        startPercentage == 0f &&
        endPercentage == 1f &&
        finiteTokenPercentChange != null
    ) {
        return finiteTokenPercentChange
    }

    return firstPrice?.let { firstPriceInChart ->
        price?.let { (it - firstPriceInChart) / firstPriceInChart * 10000 }
    }?.let {
        round(it) / 100
    }
}
