package io.mywallet.app_air.uiportfolio.viewControllers.portfolio.views

import android.annotation.SuppressLint
import android.content.Context
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import androidx.constraintlayout.widget.Barrier
import androidx.constraintlayout.widget.ConstraintLayout.LayoutParams.MATCH_CONSTRAINT
import androidx.constraintlayout.widget.Guideline
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WBaseView
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.fadeIn
import io.mywallet.app_air.uicomponents.widgets.fadeOut
import io.mywallet.app_air.uicomponents.widgets.sensitiveDataContainer.WSensitiveDataContainer
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uiportfolio.viewControllers.portfolio.models.PortfolioOverview
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.models.MBaseCurrency
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.theme.signColor
import io.mywallet.app_air.walletbasecontext.utils.WDateFormatter
import io.mywallet.app_air.walletbasecontext.utils.signSpace
import io.mywallet.app_air.walletbasecontext.utils.toBigInteger
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletbasecontext.utils.withLocalizedNumbers
import java.math.BigInteger
import java.util.Date
import kotlin.math.abs
import kotlin.math.roundToInt

@SuppressLint("ViewConstructor")
class OverviewSectionView(context: Context) :
    WView(context),
    WThemedView {

    private val titleLabel = WLabel(context).apply {
        id = generateViewId()
        text = LocaleController.getString("Overview")
        setStyle(14f, WFont.Medium)
        setTextColor(WColor.Tint)
    }
    private val dateRangeLabel = WLabel(context).apply {
        id = generateViewId()
        setStyle(14f, WFont.Regular)
        setTextColor(WColor.SecondaryText)
    }
    private val totalValueLabel = WLabel(context).apply {
        setStyle(16f, WFont.Medium)
        setPaddingRelative(0, 0, 16.dp, 0)
    }
    private val totalValueContainer = WSensitiveDataContainer(
        totalValueLabel,
        WSensitiveDataContainer.MaskConfig(
            8,
            2,
            Gravity.START or Gravity.CENTER_VERTICAL,
            cellSize = 6.dp,
            cornerRadius = 6.dp,
            protectContentLayoutSize = false
        )
    ).apply { id = generateViewId() }
    private val totalCaptionLabel = WLabel(context).apply {
        id = generateViewId()
        text = LocaleController.getString("Total Balance")
        setStyle(13f)
        setTextColor(WColor.SecondaryText)
        setPaddingRelative(0, 0, 16.dp, 0)
    }
    private val netChangeLabel = WLabel(context).apply {
        id = generateViewId()
        setStyle(16f, WFont.Medium)
        setTextColor(WColor.PrimaryText)
        layoutDirection = LAYOUT_DIRECTION_LTR
    }
    private val netChangeContainer = WSensitiveDataContainer(
        netChangeLabel,
        WSensitiveDataContainer.MaskConfig(
            8,
            2,
            Gravity.START or Gravity.CENTER_VERTICAL,
            cellSize = 6.dp,
            cornerRadius = 6.dp,
            protectContentLayoutSize = false
        )
    ).apply { id = generateViewId() }
    private val netPctLabel = WLabel(context).apply {
        id = generateViewId()
        setStyle(13f, WFont.Medium)
    }
    private val netCaptionLabel = WLabel(context).apply {
        id = generateViewId()
        text = LocaleController.getString("Net Change")
        maxLines = 2
        setStyle(13f)
        setLineSpacing(0f, 0.9f)
        setTextColor(WColor.SecondaryText)
    }

    private val totalValuePlaceholder = WBaseView(context).apply {
        id = generateViewId()
        alpha = 0f
        visibility = GONE
    }
    private val netChangePlaceholder = WBaseView(context).apply {
        id = generateViewId()
        alpha = 0f
        visibility = GONE
    }

    private val netChangeBox = WView(context).apply {
        id = generateViewId()
        addView(netChangeContainer, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(netPctLabel, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(netCaptionLabel, LayoutParams(MATCH_CONSTRAINT, WRAP_CONTENT))
        addView(netChangePlaceholder, LayoutParams(140.dp, 22.dp))
        setConstraints {
            toTop(netChangeContainer)
            toStart(netChangeContainer)
            startToEnd(netPctLabel, netChangeContainer, 6f)
            bottomToBottom(netPctLabel, netChangeContainer)
            toEnd(netPctLabel)
            setHorizontalBias(netPctLabel.id, 0f)
            topToBottom(netCaptionLabel, netChangeContainer, 1f)
            toCenterX(netCaptionLabel)
            toBottom(netCaptionLabel)
            topToTop(netChangePlaceholder, netChangeContainer)
            startToStart(netChangePlaceholder, netChangeContainer)
        }
    }

    private val centerGuideline = Guideline(context).apply {
        id = generateViewId()
    }
    private val centerAnchor = WBaseView(context).apply {
        id = generateViewId()
    }
    private val netStartBarrier = Barrier(context).apply {
        id = generateViewId()
        type = Barrier.END
    }

    init {
        setPaddingRelative(16.dp, 16.dp, 20.dp, 10.dp)

        addView(titleLabel, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(dateRangeLabel, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(totalValueContainer, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(totalCaptionLabel, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(netChangeBox, LayoutParams(MATCH_CONSTRAINT, WRAP_CONTENT))
        addView(totalValuePlaceholder, LayoutParams(120.dp, 22.dp))
        addVerticalGuideline(centerGuideline)
        addView(centerAnchor, LayoutParams(0, 0))
        addView(netStartBarrier)
        netStartBarrier.referencedIds =
            intArrayOf(totalValueContainer.id, totalCaptionLabel.id, centerAnchor.id)
        setConstraints {
            guidelinePercent(centerGuideline, 0.5f)
            startToStart(centerAnchor, centerGuideline)
            endToEnd(centerAnchor, centerGuideline)
            toTop(centerAnchor)
            toTop(titleLabel)
            toStart(titleLabel, 4f)
            toTop(dateRangeLabel)
            toEnd(dateRangeLabel)
            topToBottom(totalValueContainer, titleLabel, 14f)
            toStart(totalValueContainer)
            topToBottom(totalCaptionLabel, totalValueContainer, 1f)
            toStart(totalCaptionLabel)
            toBottom(totalCaptionLabel)
            topToBottom(netChangeBox, dateRangeLabel, 14f)
            startToEnd(netChangeBox, netStartBarrier)
            endToEnd(netChangeBox, dateRangeLabel)
            toBottom(netChangeBox)
            setHorizontalBias(netChangeBox.id, 0f)

            topToTop(totalValuePlaceholder, totalValueContainer)
            startToStart(totalValuePlaceholder, totalValueContainer)
        }
    }

    fun maskTargets(): List<Pair<View, Float>> = listOf(
        totalValuePlaceholder to 4f.dp,
        netChangePlaceholder to 4f.dp
    )

    fun crossFadeTargets(): List<View> =
        listOf(dateRangeLabel, totalValueContainer, netChangeContainer, netPctLabel)

    fun render(overview: PortfolioOverview?, baseCurrency: MBaseCurrency?) {
        if (overview == null || baseCurrency == null) {
            dateRangeLabel.text = ""
            totalValueLabel.text = ""
            netChangeLabel.text = ""
            netPctLabel.visibility = GONE
            return
        }
        dateRangeLabel.text =
            if (overview.startTimestampMs <= 0L || overview.endTimestampMs <= 0L) {
                ""
            } else {
                formatDateRange(overview.startTimestampMs, overview.endTimestampMs)
            }
        totalValueLabel.text =
            formatOverviewCurrency(overview.totalValue, baseCurrency, showSign = false)
        netChangeLabel.text =
            "‭" + formatOverviewCurrency(overview.netChangeAbs, baseCurrency, showSign = true)
        val deltaColor = overview.netChangeAbs.signColor().color
        val pct = overview.netChangePct
        if (pct == null) {
            netPctLabel.text = ""
            netPctLabel.visibility = GONE
        } else {
            netPctLabel.visibility = VISIBLE
            netPctLabel.text = formatPercent(pct)
            netPctLabel.setTextColor(deltaColor)
        }
    }

    fun showPlaceholders(animated: Boolean = false) {
        val clearText = {
            dateRangeLabel.text = ""
            totalValueLabel.text = ""
            netChangeLabel.text = ""
            netPctLabel.visibility = GONE
        }
        val targets = listOf(totalValuePlaceholder, netChangePlaceholder)
        targets.forEach { it.visibility = VISIBLE }
        if (animated) {
            targets.forEachIndexed { index, placeholder ->
                if (index == 0) {
                    placeholder.fadeIn(onCompletion = clearText)
                } else {
                    placeholder.fadeIn()
                }
            }
        } else {
            targets.forEach { it.alpha = 1f }
            clearText()
        }
    }

    fun hidePlaceholders() {
        totalValuePlaceholder.fadeOut { totalValuePlaceholder.visibility = GONE }
        netChangePlaceholder.fadeOut { netChangePlaceholder.visibility = GONE }
    }

    fun setDateVisible(visible: Boolean, animated: Boolean) {
        dateRangeLabel.animate().cancel()
        if (animated) {
            if (visible) {
                dateRangeLabel.alpha = 0f
                dateRangeLabel.fadeIn()
            } else {
                dateRangeLabel.fadeOut()
            }
        } else {
            dateRangeLabel.alpha = if (visible) 1f else 0f
        }
    }

    override fun updateTheme() {
        setBackgroundColor(WColor.Background.color, ViewConstants.BLOCK_RADIUS.dp)
        totalValueLabel.setTextColor(WColor.PrimaryText)
        val placeholderBg = WColor.SecondaryBackground.color
        totalValuePlaceholder.setBackgroundColor(placeholderBg, 4f.dp)
        netChangePlaceholder.setBackgroundColor(placeholderBg, 4f.dp)
    }

    private fun formatDateRange(startMs: Long, endMs: Long): String {
        val fmt = WDateFormatter.ofActiveLanguage("d MMM yyyy")
        return "${fmt.format(Date(startMs))} – ${fmt.format(Date(endMs))}"
    }

    private fun formatOverviewCurrency(
        value: Double,
        baseCurrency: MBaseCurrency,
        showSign: Boolean
    ): String {
        val decimals = when (baseCurrency) {
            MBaseCurrency.BTC -> 8
            MBaseCurrency.TON -> 9
            else -> 6
        }
        val amount = abs(value).toBigInteger(decimals) ?: BigInteger.ZERO
        val isNegative = value < 0 && amount.signum() != 0
        val requiredDecimals = decimals + 2 - amount.toString().length
        val formatted = amount.toString(
            decimals = decimals,
            currency = baseCurrency.sign,
            currencyDecimals = if (amount.signum() ==
                0
            ) {
                0
            } else {
                minOf(decimals, maxOf(2, requiredDecimals))
            },
            showPositiveSign = showSign && !isNegative,
            zeroCountSubscriptMinCount = null
        )
        return if (isNegative) "-$signSpace$formatted" else formatted
    }

    private fun formatPercent(ratio: Double): String {
        val pct = ratio * 100.0
        val rounded = abs(pct).roundToInt()
        val text = "${rounded.withLocalizedNumbers}%"
        return if (pct < 0 && rounded != 0) "‭-$signSpace$text" else text
    }
}
