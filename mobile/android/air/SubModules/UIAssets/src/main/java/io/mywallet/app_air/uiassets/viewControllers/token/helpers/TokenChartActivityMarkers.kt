package io.mywallet.app_air.uiassets.viewControllers.token.helpers

import androidx.annotation.DrawableRes
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.widgets.chart.WChartBubble
import io.mywallet.app_air.uicomponents.widgets.chart.WLineChartAnnotations
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.utils.negative
import io.mywallet.app_air.walletbasecontext.utils.toBigInteger
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.moshi.ApiTransactionStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import java.math.BigInteger
import java.math.RoundingMode
import kotlin.math.abs

private class MarkerAppearance(@param:DrawableRes val icon: Int, val isIncoming: Boolean)

private val FAILED_SWAP_STATUSES =
    setOf(MApiTransaction.UIStatus.FAILED, MApiTransaction.UIStatus.EXPIRED)

internal fun buildTokenChartAnnotations(
    history: Array<Array<Double>>,
    activities: List<MApiTransaction>,
    token: MToken
): WLineChartAnnotations? {
    val firstTime = history.firstOrNull()?.get(0) ?: return null
    val markers = activities.mapNotNull { activity ->
        val time = activity.timestamp / 1000.0
        if (time < firstTime) return@mapNotNull null
        val appearance =
            activity.markerAppearance(token.tokenId) ?: return@mapNotNull null
        WLineChartAnnotations.Marker(
            time,
            TokenChartTransition.valueAt(history, time),
            appearance.icon,
            if (appearance.isIncoming) WColor.Green else WColor.Red,
            activity.chartDetails(token, appearance.isIncoming)
        )
    }
    return if (markers.isEmpty()) null else WLineChartAnnotations(markers, emptyList())
}

private fun MApiTransaction.markerAppearance(tokenId: String): MarkerAppearance? = when (this) {
    is MApiTransaction.Swap -> {
        val status = cex?.status?.uiStatus ?: status.uiStatus
        when {
            status in FAILED_SWAP_STATUSES || isCanceled == true || from == to -> null
            to == tokenId -> MarkerAppearance(R.drawable.ic_futures_long, true)
            from == tokenId -> MarkerAppearance(R.drawable.ic_futures_short, false)
            else -> null
        }
    }

    is MApiTransaction.Transaction -> {
        val isTransfer = type == null
        when {
            status == ApiTransactionStatus.FAILED ||
                nft != null ||
                amount.signum() == 0 ||
                this.tokenId != tokenId ||
                (!isTransfer && !isStaking) -> null

            else -> MarkerAppearance(
                when {
                    !isTransfer -> R.drawable.ic_act_percent
                    isIncoming -> R.drawable.ic_act_received
                    else -> R.drawable.ic_act_sent
                },
                isIncoming
            )
        }
    }

    // A perps operation is no trade of the token: the Futures screens show it
    is MApiTransaction.Perps -> null
}

private fun MApiTransaction.chartDetails(
    token: MToken,
    isIncoming: Boolean
): WLineChartAnnotations.Details {
    val (amount, showsSign) = when (this) {
        is MApiTransaction.Swap -> {
            val decimalAmount = if (isIncoming) abs(toAmount) else fromAmount.negative()
            Pair(decimalAmount.toBigInteger(token.decimals) ?: BigInteger.ZERO, true)
        }

        is MApiTransaction.Transaction -> {
            val isStake = type == ApiTransactionType.STAKE
            Pair(if (isStake) amount.abs() else amount, !isStake)
        }

        // Never marked ([markerAppearance])
        is MApiTransaction.Perps -> Pair(BigInteger.ZERO, false)
    }
    return WLineChartAnnotations.Details(
        WChartBubble.formatTime(timestamp),
        title,
        amount.toString(
            decimals = token.decimals,
            currency = token.symbol,
            currencyDecimals = amount.balanceDecimalsCount(token),
            showPositiveSign = showsSign,
            forceCurrencyToRight = true,
            rounding = RoundingMode.DOWN
        ),
        if (isIncoming) WColor.Green else WColor.PrimaryText
    )
}
