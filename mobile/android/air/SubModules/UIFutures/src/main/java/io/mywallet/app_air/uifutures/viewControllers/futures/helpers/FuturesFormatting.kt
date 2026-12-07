package io.mywallet.app_air.uifutures.viewControllers.futures.helpers

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.style.ForegroundColorSpan
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uifutures.viewControllers.futures.FuturesChangeArrowDrawable
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.futuresPaymentSymbol
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.signSpace
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletbasecontext.utils.withLocalizedNumbers
import io.mywallet.app_air.walletcontext.utils.VerticalImageSpan
import io.mywallet.app_air.walletcore.moshi.MApiPerpsAssetContext
import java.math.RoundingMode
import java.util.Locale
import kotlin.math.abs

fun Double.toUsdString(
    showPositiveSign: Boolean = false,
    decimals: Int = 2,
    rounding: RoundingMode = RoundingMode.HALF_UP
): String {
    val formatted = abs(this).toString(
        decimals = USD_PRECISION_DECIMALS,
        currency = "$",
        currencyDecimals = decimals,
        smartDecimals = false,
        rounding = rounding
    ).orEmpty()
    return when {
        formatted.none { it in '1'..'9' } -> formatted
        this < 0 -> "-$formatted"
        showPositiveSign -> "+$formatted"
        else -> formatted
    }
}

fun Double.toFuturesAmountString(showPositiveSign: Boolean = false): String =
    toUsdString(showPositiveSign, decimals = roundedDecimals(belowOne = 2))

internal fun Double.toUsdcString(symbol: String, isEstimated: Boolean): String {
    val decimals = if (isEstimated) {
        roundedDecimals(belowOne = USDC_DISPLAY_DECIMALS)
    } else {
        USDC_DISPLAY_DECIMALS
    }
    return toString(
        USDC_DISPLAY_DECIMALS,
        symbol,
        decimals,
        smartDecimals = decimals > 0,
        forceCurrencyToRight = true
    ).orEmpty()
}

private fun Double.roundedDecimals(belowOne: Int): Int = if (abs(this) < 1) belowOne else 0

/** A price with the decimals a low price needs, as iOS shows it. */
fun Double.toPriceString(): String =
    toString(USD_PRECISION_DECIMALS, "$", 2, smartDecimals = true).orEmpty()

/** Rounded down, so a withdrawal never shows more than the wallet receives. */
internal fun Double.toWithdrawalUsdcText(): String = toString(
    USD_PRECISION_DECIMALS,
    futuresPaymentSymbol,
    2,
    smartDecimals = false,
    forceCurrencyToRight = true,
    rounding = RoundingMode.DOWN
).orEmpty()

fun Double.toPercentString(shouldUseLatinDigits: Boolean = false): String {
    val value = abs(this).toString(1, "", 1, smartDecimals = true).orEmpty()
    return "${value.withLocalizedNumbers(!shouldUseLatinDigits)}%"
}

fun formatPnlChange(pnl: Double, pnlPercent: Double): String {
    val sign = when {
        pnl > 0 -> "+$signSpace"
        pnl < 0 -> "-$signSpace"
        else -> ""
    }
    return "\u202D$sign${pnlPercent.toPercentString()} · ${abs(pnl).toFuturesAmountString()}"
}

fun wrapLtrInRtl(text: String): String =
    if (LocaleController.isRTL) "\u200F\u202D$text\u202C\u200F" else text

/** `isAfterKnown` is false where the SDK may not estimate the new value, shown as unknown. */
internal fun formatFuturesChange(
    before: String?,
    after: String?,
    isAfterKnown: Boolean = true,
    isPrice: Boolean = false
): CharSequence {
    val format = { value: Double ->
        if (isPrice) value.toPriceString() else value.toFuturesAmountString()
    }
    val formattedAfter = after?.toDoubleOrNull()?.let(format)
    val beforeText = before?.toDoubleOrNull()?.let(format) ?: return formattedAfter ?: "—"
    val afterText = formattedAfter ?: if (isAfterKnown) return beforeText else "—"
    if (afterText == beforeText) return afterText
    val arrow = FuturesChangeArrowDrawable().apply {
        setBounds(0, 0, intrinsicWidth, intrinsicHeight)
    }
    return SpannableStringBuilder(beforeText).apply {
        setSpan(
            ForegroundColorSpan(WColor.SecondaryText.color),
            0,
            beforeText.length,
            Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
        )
        append(
            "→",
            VerticalImageSpan(arrow, 6.dp, 4.dp),
            Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
        )
        append(afterText)
    }
}

private const val USD_PRECISION_DECIMALS = 6
private const val USDC_DISPLAY_DECIMALS = 4

internal fun MApiPerpsAssetContext.fundingText(): String? {
    val percent = fundingPercent?.toDoubleOrNull() ?: return null
    val rate = "${percent.toString(6, "", 6, smartDecimals = true).orEmpty()}%"
    val hours = fundingIntervalHours ?: return rate
    return "$rate · ${formatFuturesDuration(hours = hours.toLong(), shouldUseLatinDigits = true)}"
}

internal fun formatFuturesDuration(
    days: Long = 0,
    hours: Long = 0,
    minutes: Long = 0,
    shouldUseLatinDigits: Boolean = false
): String {
    val measures = listOf(
        days to MeasureUnit.DAY,
        hours to MeasureUnit.HOUR,
        minutes to MeasureUnit.MINUTE
    ).filter { it.first > 0 }.map { Measure(it.first, it.second) }
    return MeasureFormat.getInstance(
        Locale.forLanguageTag(
            LocaleController.activeLanguage.langCode +
                if (shouldUseLatinDigits) "-u-nu-latn" else ""
        ),
        MeasureFormat.FormatWidth.NARROW
    ).formatMeasures(*measures.toTypedArray())
}
