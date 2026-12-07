package io.mywallet.app_air.uifutures.viewControllers.futuresPosition

import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.widgets.chart.WChartBubble
import io.mywallet.app_air.uicomponents.widgets.chart.WLineChartAnnotations
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toUsdString
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.signColor
import io.mywallet.app_air.walletcore.moshi.MApiPerpsActivityType
import io.mywallet.app_air.walletcore.moshi.MApiPerpsFill
import io.mywallet.app_air.walletcore.moshi.MApiPerpsNativePosition
import io.mywallet.app_air.walletcore.moshi.MApiPerpsSide
import java.math.BigDecimal

private const val ENTRY_LABEL_ALPHA = 31
private const val EMPTY_VALUE = "—"
private const val LIQUIDATION_LABEL_ALPHA = 38
private val ENTRY_PRICE_TOLERANCE = BigDecimal("0.0001")
private val HISTORY_PRICE_STEP = BigDecimal("0.000001")

/**
 * The trades of [position] and its entry and liquidation prices, in USD as the chart. The trades show only while the
 * newest trade of the market [fills] left the position as it is, so none of them belongs to an earlier position. An
 * opening also has to be at the entry price, up to the six decimals the history keeps, since a history that lags
 * behind may end with the opening of a closed position of the same size.
 */
internal fun buildPositionChartAnnotations(
    position: MApiPerpsNativePosition,
    fills: List<MApiPerpsFill>
): WLineChartAnnotations {
    val openedAt = findOpenedAt(position, fills)
    val markers = if (openedAt == null) {
        emptyList()
    } else {
        fills.mapNotNull { fill ->
            val price = fill.price?.takeIf {
                fill.positionOpenedAt == openedAt && !fill.isFailed
            } ?: return@mapNotNull null
            val (icon, color) = when {
                fill.activityType == MApiPerpsActivityType.LIQUIDATED ||
                    fill.isPartialLiquidation == true ->
                    R.drawable.ic_act_liquidated to WColor.Red

                fill.isBuy -> R.drawable.ic_futures_long to WColor.Green

                else -> R.drawable.ic_futures_short to WColor.Red
            }
            WLineChartAnnotations.Marker(
                fill.time / 1000.0,
                price,
                icon,
                color,
                fill.chartDetails
            )
        }
    }
    val levels = listOfNotNull(
        position.entryPrice?.let {
            WLineChartAnnotations.Level(
                it,
                LocaleController.getString("\$perps_chart_entry"),
                WColor.SecondaryText,
                ENTRY_LABEL_ALPHA
            )
        },
        position.liquidationPrice?.let {
            WLineChartAnnotations.Level(
                it,
                LocaleController.getString("\$perps_chart_liquidation"),
                WColor.Red,
                LIQUIDATION_LABEL_ALPHA
            )
        }
    )
    return WLineChartAnnotations(markers, levels)
}

private fun findOpenedAt(position: MApiPerpsNativePosition, fills: List<MApiPerpsFill>): Long? {
    val newest = fills.filterNot { it.isFailed }.maxByOrNull { it.time } ?: return null
    val positionSize = position.size.toBigDecimalOrNull()?.abs() ?: return null
    val sizeAfter = newest.sizeAfter?.toBigDecimalOrNull()?.abs() ?: return null
    val isCurrentPosition =
        sizeAfter.compareTo(positionSize) == 0 && newest.positionSide == position.side &&
            (newest.eventKind != "opened" || isEntryPrice(newest.px, position.raw.entryPx))
    return newest.positionOpenedAt.takeIf { isCurrentPosition }
}

private fun isEntryPrice(price: String?, entryPrice: String?): Boolean {
    val tradePrice = price?.toBigDecimalOrNull() ?: return false
    val positionEntry = entryPrice?.toBigDecimalOrNull() ?: return false
    return (tradePrice - positionEntry).abs() <=
        positionEntry.abs() * ENTRY_PRICE_TOLERANCE + HISTORY_PRICE_STEP
}

private val MApiPerpsFill.chartDetails: WLineChartAnnotations.Details
    get() {
        val realizesPnl = activityType == MApiPerpsActivityType.REDUCED || isResult
        val amount = if (realizesPnl) realizedPnl else tradeSize
        val value = when {
            amount == null -> EMPTY_VALUE
            realizesPnl -> amount.toUsdString(showPositiveSign = true)
            else -> amount.toUsdString()
        }
        val color =
            amount?.takeIf { realizesPnl }?.signColor(zero = WColor.PrimaryText)
                ?: WColor.PrimaryText
        return WLineChartAnnotations.Details(
            WChartBubble.formatTime(time),
            title,
            value,
            color
        )
    }

private val MApiPerpsFill.isBuy: Boolean
    get() {
        val addsToPosition = activityType == MApiPerpsActivityType.OPENED ||
            activityType == MApiPerpsActivityType.INCREASED
        return addsToPosition == (resolvedSide == MApiPerpsSide.LONG)
    }
