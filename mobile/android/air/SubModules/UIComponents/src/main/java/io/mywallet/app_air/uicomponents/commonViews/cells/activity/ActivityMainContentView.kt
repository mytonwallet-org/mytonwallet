package io.mywallet.app_air.uicomponents.commonViews.cells.activity

import android.content.Context
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextUtils
import android.text.style.ForegroundColorSpan
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import androidx.constraintlayout.widget.ConstraintSet
import androidx.constraintlayout.widget.Guideline
import androidx.core.text.buildSpannedString
import androidx.core.view.isGone
import androidx.core.view.isVisible
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.commonViews.IconView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.exactly
import io.mywallet.app_air.uicomponents.extensions.setBoundsFit
import io.mywallet.app_air.uicomponents.extensions.setPaddingDpLocalized
import io.mywallet.app_air.uicomponents.extensions.styleDots
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.helpers.spans.ScamLabelSpan
import io.mywallet.app_air.uicomponents.helpers.spans.WTypefaceSpan
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.uicomponents.image.Content
import io.mywallet.app_air.uicomponents.image.WCustomImageView
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WProtectedView
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.sensitiveDataContainer.SensitiveDataMaskView
import io.mywallet.app_air.uicomponents.widgets.sensitiveDataContainer.WSensitiveDataContainer
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletbasecontext.utils.doubleAbsRepresentation
import io.mywallet.app_air.walletbasecontext.utils.formatTime
import io.mywallet.app_air.walletbasecontext.utils.formatTimeOrDate
import io.mywallet.app_air.walletbasecontext.utils.negative
import io.mywallet.app_air.walletbasecontext.utils.requireDrawableCompat
import io.mywallet.app_air.walletbasecontext.utils.toBigInteger
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcontext.utils.VerticalImageSpan
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.moshi.ApiTransactionStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.stores.StakingStore
import java.math.BigInteger
import java.math.RoundingMode
import java.util.Date
import kotlin.math.abs

// The record moves no funds, so the word in the amount slot stays readable with amounts hidden.
// An emulated record, as on the 2FA confirmation, is not sent yet.
private val MApiTransaction.isPreparedReserveKeyRecord: Boolean
    get() = this is MApiTransaction.Transaction && reserveKeyRegistration != null &&
        status != ApiTransactionStatus.FAILED && !isPendingForUser() && !isEmulation

class ActivityMainContentView(context: Context) :
    WView(context),
    WProtectedView,
    WThemedView {

    init {
        id = generateViewId()
        clipChildren = false
    }

    private val iconView = IconView(context, ApplicationContextHolder.adaptiveIconSize.dp).apply {
        id = generateViewId()
        clipChildren = false
    }

    private val topLeftLabel = WLabel(context).apply {
        id = UIComponentsR.id.activity_row_title
        setStyle(adaptiveFontSize(), WFont.Medium)
        setSingleLine()
        ellipsize = TextUtils.TruncateAt.END
        setTextColor(WColor.PrimaryText)
        minHeight = 24.dp
        gravity = Gravity.CENTER_VERTICAL
    }

    private val scamLabelSpan by lazy {
        ScamLabelSpan(LocaleController.getString("Scam").uppercase())
    }

    private val topRightIconView by lazy {
        WCustomImageView(context)
    }

    private val topRightLabel by lazy {
        WSensitiveDataContainer(
            WLabel(context).apply {
                setStyle(adaptiveFontSize())
                setSingleLine()
                ellipsize = TextUtils.TruncateAt.MARQUEE
                isSelected = true
                isHorizontalFadingEdgeEnabled = true
                applyFontOffsetFix = true
                minHeight = 24.dp
                gravity = Gravity.CENTER_VERTICAL
            },
            WSensitiveDataContainer.MaskConfig(
                0,
                2,
                Gravity.END or Gravity.CENTER_VERTICAL
            )
        )
    }

    private val bottomLeftLabel = WLabel(context).apply {
        id = UIComponentsR.id.activity_row_details
        setStyle(13f, WFont.Regular)
        setSingleLine()
        ellipsize = TextUtils.TruncateAt.MARQUEE
        isHorizontalFadingEdgeEnabled = true
        isSelected = true
        useCustomEmoji = true
    }

    private val bottomRightLabel: WSensitiveDataContainer<WLabel> by lazy {
        val lbl = WLabel(context).apply {
            setStyle(13f)
            setSingleLine()
            gravity = Gravity.END
            setTextColor(WColor.PrimaryLightText)
        }
        WSensitiveDataContainer(
            lbl,
            WSensitiveDataContainer.MaskConfig(0, 2, Gravity.END or Gravity.CENTER_VERTICAL)
        )
    }

    private val activitySwapIconsView: ActivitySwapIconsView by lazy {
        ActivitySwapIconsView(context).apply {
            setPaddingDpLocalized(4, 0, 0, 0)
            isGone = true
        }
    }

    // Holds the end inset: a gone view drops its margins, and every view at the end can be gone
    private val endGuideline = Guideline(context).apply {
        id = generateViewId()
    }

    override fun setupViews() {
        super.setupViews()

        addView(
            iconView,
            LayoutParams(
                (ApplicationContextHolder.adaptiveIconSize + 2).dp,
                (ApplicationContextHolder.adaptiveIconSize + 2).dp
            )
        )
        addView(topLeftLabel, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(bottomLeftLabel, LayoutParams(0, WRAP_CONTENT))
        addView(topRightIconView, LayoutParams(18.dp, 18.dp))
        addView(topRightLabel, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(bottomRightLabel)
        addView(activitySwapIconsView)
        addVerticalGuideline(endGuideline)
        setConstraints {
            guidelineEndPx(endGuideline, END_MARGIN_PX)

            // Swap Icons View
            toCenterY(activitySwapIconsView)
            endToEnd(activitySwapIconsView, endGuideline)

            // Icon View
            toTop(iconView, ApplicationContextHolder.adaptiveIconTopMargin)
            toStart(iconView, 12f)

            // Top Left View
            setHorizontalBias(topLeftLabel.id, 0f)
            toStart(topLeftLabel, ApplicationContextHolder.adaptiveContentStart)
            toTop(topLeftLabel, 8f)

            // Top Right View
            setHorizontalBias(topRightLabel.id, 1f)
            constrainedWidth(topRightLabel.id, true)
            startToEnd(topRightLabel, topLeftLabel, 4f)
            toTop(topRightLabel, 8f)
            endToStart(topRightIconView, activitySwapIconsView)
            endToStart(topRightLabel, topRightIconView, 4f)
            topToTop(topRightIconView, topRightLabel)
            bottomToBottom(topRightIconView, topRightLabel)
            setGoneMargin(topRightLabel.id, ConstraintSet.END, 0)

            // Bottom Views
            endToStart(bottomRightLabel, activitySwapIconsView)
            toBottom(bottomRightLabel, 10f)
            setHorizontalBias(bottomLeftLabel.id, 0f)
            toStart(bottomLeftLabel, ApplicationContextHolder.adaptiveContentStart)
            toBottom(bottomLeftLabel, 10f)
            endToStart(bottomLeftLabel, bottomRightLabel, 4f)
        }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        super.onMeasure(widthMeasureSpec, 60.dp.exactly)
    }

    private var transaction: MApiTransaction? = null

    // When set, the subtitle carries the date instead of relying on day headers around the cell.
    var showsInlineDate = false

    private fun formatSubtitleTime(dt: Date): String =
        if (showsInlineDate) dt.formatTimeOrDate() else dt.formatTime()

    fun configure(transaction: MApiTransaction, accountId: String, isMultichain: Boolean) {
        if (this.transaction?.id != transaction.id) {
            topRightLabel.resetReveal()
            bottomRightLabel.resetReveal()
        }
        this.transaction = transaction
        topRightLabel.isSensitiveData = !transaction.isPreparedReserveKeyRecord
        when (transaction) {
            is MApiTransaction.Transaction -> {
                configureTransaction(accountId, isMultichain)
            }

            is MApiTransaction.Swap -> {
                configureSwap()
            }

            is MApiTransaction.Perps -> {
                configureFutures(transaction)
            }
        }
        bottomLeftLabel.isGone = transaction.isEmulation
        if (transaction.isEmulation) {
            topLeftLabel.setPadding(0, 10.dp, 0, 0)
        }
    }

    override fun updateTheme() {
        topLeftLabel.updateTheme()
        bottomLeftLabel.updateTheme()
        topRightLabel.contentView.updateTheme()
        bottomRightLabel.contentView.updateTheme()
        activitySwapIconsView.updateTheme()
        iconView.updateTheme()
        when (val transaction = transaction) {
            is MApiTransaction.Transaction -> iconView.config(transaction)
            is MApiTransaction.Perps -> iconView.config(transaction)
            is MApiTransaction.Swap, null -> Unit
        }
    }

    override fun updateProtectedView() {
        bottomRightLabel.updateProtectedView()
    }

    private fun configureTransaction(accountId: String, isMultichain: Boolean) {
        val transaction = transaction as MApiTransaction.Transaction
        iconView.config(transaction)
        setTopLeftTitle(transaction.title)
        activitySwapIconsView.isGone = true
        with(bottomRightLabel) {
            contentView.setStyle(13f)
            contentView.setTextColor(WColor.PrimaryLightText)
            maskView.skin = null
        }
        configureTransactionSubtitle(accountId, isMultichain)
        configureTransactionEquivalentAmount()
        configureTransactionTopRight(transaction)
    }

    fun configureTransactionTopRight(transaction: MApiTransaction.Transaction) {
        topRightLabel.contentView.setStyle(adaptiveFontSize())

        if (transaction.isPreparedReserveKeyRecord) {
            topRightLabel.setMaskCols(0)
            topRightLabel.maskView.skin = null
            topRightLabel.contentView.text = LocaleController.getString("\$qp_history_added_short")
            topRightLabel.contentView.setTextColor(WColor.PrimaryText)
            topRightIconView.isGone = true
            topRightIconView.clear()
            return
        }

        val amountCols = if (transaction.hidesAmount) {
            0
        } else {
            4 + abs(
                transaction.id.hashCode() % 8
            )
        }
        topRightLabel.setMaskCols(amountCols)

        val token = transaction.token
        if (token == null || transaction.hidesAmount) {
            topRightLabel.contentView.text = ""
            topRightIconView.isGone = true
            topRightIconView.clear()
            return
        }

        val isStake = transaction.type == ApiTransactionType.STAKE
        if (transaction.type == ApiTransactionType.APPROVAL) {
            topRightLabel.contentView.text = transaction.formatApprovalAmount()
        } else {
            val amount = if (isStake) transaction.amount.abs() else transaction.amount
            topRightLabel.contentView.setAmount(
                amount,
                token.decimals,
                token.symbol,
                transaction.displayAmountDecimals(token),
                false,
                !isStake,
                forceCurrencyToRight = true,
                amountPrecision = token.amountPrecision
            )
        }
        topRightLabel.maskView.skin = if (transaction.type == null && transaction.isIncoming) {
            SensitiveDataMaskView.Skin.GREEN
        } else {
            null
        }
        topRightLabel.contentView.setTextColor(
            when {
                transaction.status == ApiTransactionStatus.FAILED -> WColor.Red
                transaction.type == ApiTransactionType.STAKE -> WColor.Purple
                transaction.type == ApiTransactionType.BURN -> WColor.Red
                transaction.type == ApiTransactionType.APPROVAL -> WColor.PrimaryText
                transaction.amount > BigInteger.ZERO -> WColor.Green
                else -> WColor.PrimaryText
            }
        )

        topRightIconView.isVisible = true
        topRightIconView.set(Content.of(token, showChain = false))
    }

    private fun configureSwap() {
        val swap = transaction as MApiTransaction.Swap
        iconView.config(swap)
        setTopLeftTitle(swap.title)
        activitySwapIconsView.isVisible = true
        activitySwapIconsView.configure(swap)
        configureSwapSubtitle()
        configureSwapTo(swap)
        configureSwapTopRight(swap)
    }

    fun configureSwapTopRight(swap: MApiTransaction.Swap) {
        topRightLabel.contentView.setStyle(adaptiveFontSize(14f))
        topRightLabel.setMaskCols(4 + abs(swap.id.hashCode() % 8))

        val fromToken = swap.fromToken
        if (fromToken == null) {
            topRightLabel.contentView.text = ""
            topRightIconView.isGone = true
            topRightIconView.clear()
            return
        }

        val status = swap.cex?.status?.uiStatus ?: swap.status.uiStatus
        val isFailed =
            status == MApiTransaction.UIStatus.EXPIRED || status == MApiTransaction.UIStatus.FAILED

        val fromAmount =
            swap.fromAmount.negative().toBigInteger(fromToken.decimals) ?: BigInteger.ZERO
        topRightLabel.contentView.setAmount(
            amount = fromAmount,
            decimals = fromToken.decimals,
            currency = fromToken.symbol,
            currencyDecimals = fromAmount.balanceDecimalsCount(fromToken),
            smartDecimals = false,
            showPositiveSign = true,
            forceCurrencyToRight = true,
            amountPrecision = fromToken.amountPrecision
        )
        topRightLabel.maskView.skin = if (isFailed) {
            SensitiveDataMaskView.Skin.RED
        } else {
            null
        }
        topRightLabel.contentView.setTextColor(
            if (isFailed) {
                WColor.Red
            } else {
                WColor.PrimaryLightText
            }
        )

        topRightIconView.visibility = GONE
        topRightIconView.clear()
    }

    /**
     * A perps operation that moves the wallet's money. The row reads as the operation the wallet asked for, and
     * shows the amount the wallet sends or receives while there is, or may still be, such a transfer. Under it stand
     * the market of the trade, and what a reduce or a close realized.
     */
    private fun configureFutures(perps: MApiTransaction.Perps) {
        iconView.config(perps)
        setTopLeftTitle(perps.title)
        activitySwapIconsView.isGone = true
        configureFuturesSubtitle(perps)
        configureFuturesRealizedPnl(perps)
        configureFuturesTopRight(perps)
    }

    private fun configureFuturesTopRight(perps: MApiTransaction.Perps) {
        topRightLabel.contentView.setStyle(adaptiveFontSize())

        val token = perps.token
        val amount = perps.amount.toBigDecimalOrNull()
        if (!perps.hasWalletLeg || token == null || amount == null) {
            topRightLabel.setMaskCols(0)
            topRightLabel.contentView.text = ""
            topRightIconView.isGone = true
            topRightIconView.clear()
            return
        }

        val isReceived = !perps.isDeposit
        val unsignedAmount = amount.abs().movePointRight(token.decimals).toBigInteger()
        val signedAmount = if (isReceived) unsignedAmount else unsignedAmount.negate()
        topRightLabel.setMaskCols(4 + abs(perps.id.hashCode() % 8))
        topRightLabel.contentView.setAmount(
            signedAmount,
            token.decimals,
            token.symbol,
            signedAmount.balanceDecimalsCount(token),
            false,
            true,
            forceCurrencyToRight = true,
            amountPrecision = token.amountPrecision
        )
        val isGreen = isReceived && !perps.isFailed
        topRightLabel.maskView.skin = if (isGreen) SensitiveDataMaskView.Skin.GREEN else null
        topRightLabel.contentView.setTextColor(if (isGreen) WColor.Green else WColor.PrimaryText)

        topRightIconView.isVisible = true
        topRightIconView.set(Content.of(token, showChain = false))
    }

    // The market of the trade, then how the operation went and when it was made, as a transfer names its address
    private fun configureFuturesSubtitle(perps: MApiTransaction.Perps) {
        val builder = SpannableStringBuilder()
        perps.operation?.let { operation ->
            builder.append(operation.positionLabel)
            builder.append(if (LocaleController.isRTL) " \u200F· " else " · ")
            builder.setSpan(
                WTypefaceSpan(WFont.Medium.typeface),
                0,
                builder.length,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
        }
        if (perps.isFailed) {
            builder.append(LocaleController.getString("Failed")).append(" · ")
        }
        builder.append(formatSubtitleTime(perps.dt))
        builder.setSpan(
            ForegroundColorSpan(WColor.PrimaryLightText.color),
            0,
            builder.length,
            Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
        )
        bottomLeftLabel.text = builder
    }

    // What a reduce or a close realized, named as a profit or a loss: a bare signed amount under the transfer
    // would read as its value in the base currency
    private fun configureFuturesRealizedPnl(perps: MApiTransaction.Perps) {
        bottomRightLabel.contentView.setStyle(13f)
        val realizedPnl = perps.operation?.realizedPnl?.toDoubleOrNull()?.takeIf { it != 0.0 }
        if (realizedPnl == null) {
            bottomRightLabel.contentView.text = ""
            bottomRightLabel.setMaskCols(0)
            return
        }

        val isProfit = realizedPnl > 0
        val amount = abs(realizedPnl).toString(
            decimals = PERPS_PNL_DECIMALS,
            currency = "$",
            currencyDecimals = PERPS_PNL_DECIMALS,
            smartDecimals = false
        )
        bottomRightLabel.contentView.text =
            "${LocaleController.getString(if (isProfit) "Profit" else "Loss")} $amount"
        bottomRightLabel.contentView.setTextColor(if (isProfit) WColor.Green else WColor.Red)
        bottomRightLabel.maskView.skin = if (isProfit) {
            SensitiveDataMaskView.Skin.GREEN
        } else {
            SensitiveDataMaskView.Skin.RED
        }
        updateBottomRightLabelMaskCols()
    }

    private fun configureTransactionEquivalentAmount() {
        val transaction = transaction as MApiTransaction.Transaction
        if (transaction.hidesAmount ||
            transaction.type == ApiTransactionType.APPROVAL
        ) {
            bottomRightLabel.contentView.text = ""
            bottomRightLabel.setMaskCols(0)
            return
        }
        val token = transaction.token
        if (token == null) {
            bottomRightLabel.contentView.text = ""
            bottomRightLabel.setMaskCols(0)
            return
        }
        bottomRightLabel.contentView.text = token.price?.let { price ->
            val equivalentAmount =
                (price * transaction.amount.doubleAbsRepresentation(decimals = token.decimals))
            equivalentAmount.toString(
                token.decimals,
                WalletCore.baseCurrency.sign,
                WalletCore.baseCurrency.decimalsCount,
                smartDecimals = true,
                rounding = RoundingMode.DOWN
            )
        }
        updateBottomRightLabelMaskCols()
    }

    private fun setTopLeftTitle(title: String) {
        topLeftLabel.text = buildTopLeftTitle(title)
        // The scam badge is a span drawn over a space, so screen readers and tests read it from here
        topLeftLabel.contentDescription = if (transaction?.isScam == true) {
            "$title ${LocaleController.getString("Scam")}"
        } else {
            null
        }
    }

    private fun buildTopLeftTitle(title: String): CharSequence {
        if (transaction?.isScam != true) {
            return title
        }
        return buildSpannedString {
            append(title)
            append(" ")
            append(" ", scamLabelSpan, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
    }

    private fun configureTransactionSubtitle(accountId: String, isMultichain: Boolean) {
        val transaction = transaction as MApiTransaction.Transaction
        val token = transaction.token
        val timeStr = formatSubtitleTime(transaction.dt)
        val builder = SpannableStringBuilder()
        if (transaction.status == ApiTransactionStatus.FAILED) {
            builder.append(
                LocaleController.getString("Failed")
            ).append(" · ")
        }
        if (transaction.shouldShowTransactionAddress) {
            builder.append(
                LocaleController.getString(
                    if (transaction.isIncoming) "from" else "to"
                ).lowercase()
            )
            builder.append(" ")
            if (isMultichain) {
                token?.mBlockchain?.symbolIcon?.let {
                    val drawable = context.requireDrawableCompat(it)
                    drawable.mutate()
                    drawable.setTint(WColor.PrimaryLightText.color)
                    drawable.setBoundsFit(12.dp)
                    val imageSpan = VerticalImageSpan(drawable)
                    builder.append(" ", imageSpan, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    builder.append(" ")
                }
            }
            val addressStart = builder.length
            val addressToShow = transaction.addressToShow()
            builder.append(addressToShow?.first)
            builder.append(if (LocaleController.isRTL) " \u200F· " else " · ")
            builder.setSpan(
                WTypefaceSpan(WFont.Medium.typeface),
                addressStart,
                builder.length,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            if (addressToShow?.second == false) builder.styleDots(startIndex = addressStart)
        } else if (transaction.shouldShowTransactionAnnualYield) {
            val stakingState =
                StakingStore.getStakingState(accountId)?.states?.firstOrNull {
                    it?.tokenId == transaction.tokenId
                }
            stakingState?.let { stakingState ->
                val annualYield = LocaleController.getString("at %annual_yield%")
                val addressStart = builder.length + annualYield.indexOf("%")
                val yieldString =
                    stakingState.yieldType.toString() + " " + stakingState.annualYield + "%"
                builder.append(
                    annualYield.replace(
                        "%annual_yield%",
                        yieldString
                    )
                )
                builder.setSpan(
                    WTypefaceSpan(WFont.Medium.typeface),
                    addressStart,
                    builder.length,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                )
                builder.append(" · ")
                builder.setSpan(
                    WTypefaceSpan(WFont.Medium.typeface),
                    builder.length - 3,
                    builder.length,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                )
            }
        }
        builder.append(timeStr)
        builder.setSpan(
            ForegroundColorSpan(WColor.PrimaryLightText.color),
            0,
            builder.length,
            Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
        )
        bottomLeftLabel.text = builder
    }

    private fun configureSwapSubtitle() {
        val swap = transaction as MApiTransaction.Swap
        val subtitle = swap.subtitle(ignoreInProgress = true) ?: ""
        val timeStr = formatSubtitleTime(swap.dt)
        val builder = SpannableStringBuilder()
        if (subtitle.isNotEmpty()) {
            builder.append(subtitle)
            builder.append(" · ")
            builder.setSpan(
                WTypefaceSpan(WFont.Medium.typeface),
                0,
                builder.length,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
        }
        builder.append(timeStr)
        builder.setSpan(
            ForegroundColorSpan(WColor.PrimaryLightText.color),
            0,
            builder.length,
            Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
        )
        bottomLeftLabel.text = builder
    }

    private fun configureSwapTo(swap: MApiTransaction.Swap) {
        val toToken = swap.toToken
        bottomRightLabel.contentView.setStyle(16f)
        if (toToken == null) {
            bottomRightLabel.contentView.text = ""
            bottomRightLabel.setMaskCols(0)
            return
        }
        val toAmount = swap.toAmount.toBigInteger(toToken.decimals) ?: BigInteger.ZERO
        bottomRightLabel.contentView.setAmount(
            amount = toAmount,
            decimals = toToken.decimals,
            currency = toToken.symbol,
            currencyDecimals = toAmount.balanceDecimalsCount(toToken),
            smartDecimals = false,
            showPositiveSign = true,
            forceCurrencyToRight = true,
            amountPrecision = toToken.amountPrecision
        )
        val status = swap.cex?.status?.uiStatus ?: swap.status.uiStatus
        when (status) {
            MApiTransaction.UIStatus.PENDING,
            MApiTransaction.UIStatus.COMPLETED -> {
                bottomRightLabel.maskView.skin = SensitiveDataMaskView.Skin.GREEN
                bottomRightLabel.contentView.setTextColor(WColor.Green)
            }

            MApiTransaction.UIStatus.EXPIRED,
            MApiTransaction.UIStatus.FAILED -> {
                bottomRightLabel.maskView.skin = SensitiveDataMaskView.Skin.RED
                bottomRightLabel.contentView.setTextColor(WColor.Red)
            }

            MApiTransaction.UIStatus.HOLD -> {
                bottomRightLabel.maskView.skin = null
                bottomRightLabel.contentView.setTextColor(WColor.PrimaryLightText)
            }
        }
        updateBottomRightLabelMaskCols()
    }

    private fun updateBottomRightLabelMaskCols() {
        val amountCols =
            if (bottomRightLabel.contentView.text.isNullOrEmpty()) {
                0
            } else {
                4 +
                    abs(bottomRightLabel.contentView.text.hashCode() % 4)
            }
        bottomRightLabel.setMaskCols(amountCols)
    }

    companion object {
        val END_MARGIN_PX = 16.dp
        private const val PERPS_PNL_DECIMALS = 2
    }
}
