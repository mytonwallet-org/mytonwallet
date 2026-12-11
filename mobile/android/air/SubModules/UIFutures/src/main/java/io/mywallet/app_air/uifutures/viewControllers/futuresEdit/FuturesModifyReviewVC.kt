package io.mywallet.app_air.uifutures.viewControllers.futuresEdit

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.PorterDuff
import android.os.Build
import android.text.Spannable
import android.text.SpannableString
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.appcompat.widget.AppCompatImageView
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.view.isVisible
import androidx.core.widget.NestedScrollView
import androidx.transition.ChangeBounds
import androidx.transition.Fade
import androidx.transition.TransitionManager
import androidx.transition.TransitionSet
import io.mywallet.app_air.icons.R as IconsR
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.KeyValueRowView
import io.mywallet.app_air.uicomponents.commonViews.ReversedCornerViewUpsideDown
import io.mywallet.app_air.uicomponents.extensions.GradientDrawables
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingDp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.spans.WTypefaceSpan
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.uicomponents.image.Content
import io.mywallet.app_air.uicomponents.image.WActivityImageView
import io.mywallet.app_air.uicomponents.viewControllers.StatementsConsentVC
import io.mywallet.app_air.uicomponents.widgets.WAlertLabel
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uifutures.FuturesPasscodeConfirmVC
import io.mywallet.app_air.uifutures.FuturesScreen
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.pendingDepositAmount
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.formatFuturesChange
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toFuturesAmountString
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toPriceString
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toUsdcString
import io.mywallet.app_air.uifutures.viewControllers.futuresActivity.FuturesActivityHeaderView
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.FuturesOperationHandoff
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.FuturesOrderFeedback
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.depositsFromWallet
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.futuresOperationSymbol
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.futuresOperationTitle
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.futuresSubmissionFailure
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.hasOrderFeedback
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.movesFunds
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.paysFromArbitrum
import io.mywallet.app_air.uipasscode.ProtectedActionAuth
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeViewState
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.MApiPerpsDraftRequest
import io.mywallet.app_air.walletcore.moshi.MApiPerpsNativePosition
import io.mywallet.app_air.walletcore.moshi.MApiPerpsOperation
import io.mywallet.app_air.walletcore.moshi.MApiPerpsQuote
import io.mywallet.app_air.walletcore.moshi.PERPS_FUNDING_BALANCE
import io.mywallet.app_air.walletcore.moshi.PERPS_FUNDING_NEAR
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_COMPLETED
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_FAILED
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_PARTIAL
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_RUNNING
import io.mywallet.app_air.walletcore.moshi.PERPS_PARTIAL_FILL_ERROR
import io.mywallet.app_air.walletcore.moshi.PERPS_PAYMENT_TOKEN_ID
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_CLOSE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_INCREASE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_OPEN
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_REDUCE
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.text.BreakIterator
import java.util.Locale
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

enum class FuturesPositionChange(
    private val kind: String,
    val titleKey: String,
    val paymentKey: String
) {
    INCREASE(PERPS_QUOTE_INCREASE, "Increase Position", "You Pay"),
    REDUCE(PERPS_QUOTE_REDUCE, "Reduce Position", "You Receive"),
    CLOSE(PERPS_QUOTE_CLOSE, "Close Position", "You Receive"),
    OPEN(PERPS_QUOTE_OPEN, "Open Position", "You Pay");

    companion object {
        fun of(quote: MApiPerpsQuote): FuturesPositionChange? =
            entries.firstOrNull { it.kind == quote.kind }
    }
}

/** Shows the effect of an opening, margin change or close, and submits it after confirmation */
@SuppressLint("ViewConstructor")
class FuturesModifyReviewVC(
    context: Context,
    private val accountId: String,
    /** The position being changed; a new one has none yet. */
    private val position: MApiPerpsNativePosition?,
    private val displayName: String,
    initialQuote: MApiPerpsQuote,
    private val draft: MApiPerpsDraftRequest
) : WViewController(context),
    FuturesScreen,
    WalletCore.EventObserver {
    @Suppress("PropertyName")
    override val TAG = "FuturesModifyReview"

    override val shouldDisplayBottomBar = false

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    override val displayedAccount =
        DisplayedAccount(accountId, AccountStore.isPushedTemporary)
    private var submittingOperationId: String? = null
    private var orderFeedback: FuturesOrderFeedback? = null

    // Takes an order that moves funds to the toast, which follows it as a long operation
    private var handoff: FuturesOperationHandoff? = null
    private var isRefreshing = false
    private var positionChanged = false
    private var quote = initialQuote

    // A refreshed quote can only replace this review for the same operation.
    private val change = FuturesPositionChange.of(initialQuote)!!

    private val margin
        get() = quote.previousCollateral?.toDoubleOrNull() ?: position?.invested
    private val newMargin
        get() = (quote.estimatedCollateral ?: quote.collateral).toDoubleOrNull()
            ?: position?.invested
            ?: 0.0
    private val badgeText
        get() = "${quote.leverage}x ${quote.side.title}"

    private val scrollView = NestedScrollView(context).apply {
        id = View.generateViewId()
        isVerticalScrollBarEnabled = false
    }
    private val content = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    private val headerCard = FrameLayout(context).apply {
        setPadding(0, HEADER_VERTICAL_PADDING.dp, 0, HEADER_VERTICAL_PADDING.dp)
    }
    private val reviewNotice = WAlertLabel(context, coloredText = true).apply {
        isVisible = false
        setStyle(14f)
        setLineHeight(20f)
        setPaddingDp(16, 12, 12, 12)
    }
    private val reviewRows = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }

    // Above the Confirm button rather than in the rows, so it shows without scrolling however tall the rows grow
    private val liquidationWarning by lazy { warningCard().apply { id = View.generateViewId() } }
    private val showsLiquidationWarning
        get() = change != FuturesPositionChange.CLOSE

    private val bottomPanel by lazy { ReversedCornerViewUpsideDown(context, scrollView) }

    private val confirmButton = WButton(context).apply {
        id = View.generateViewId()
        type = WButton.Type.PRIMARY
        text = LocaleController.getString("Confirm")
        setOnClickListener { confirm() }
    }

    override fun setupViews() {
        super.setupViews()
        WalletCore.registerObserver(this)
        setupNavBar(true)
        navigationBar?.addCloseButton()
        setNavTitle(LocaleController.getString(change.titleKey))

        content.addView(headerCard, sectionLayoutParams())
        content.addView(reviewNotice, sectionLayoutParams())
        content.addView(reviewRows, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        bindQuote()

        scrollView.addView(content, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        view.addView(scrollView, ConstraintLayout.LayoutParams(MATCH_PARENT, 0))
        view.addView(bottomPanel, ConstraintLayout.LayoutParams(MATCH_PARENT, 0))
        view.addView(confirmButton, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
        if (showsLiquidationWarning) {
            view.addView(liquidationWarning, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
        }
        val panelTop = if (showsLiquidationWarning) liquidationWarning else confirmButton
        view.setConstraints {
            toTop(scrollView)
            toCenterX(scrollView)
            bottomToTop(scrollView, panelTop, 12f)
            if (showsLiquidationWarning) bottomToTop(liquidationWarning, confirmButton, 12f)
            toCenterX(confirmButton, 20f)
            topToTop(bottomPanel, panelTop, -ViewConstants.GAP - ViewConstants.BLOCK_RADIUS)
            toBottom(bottomPanel)
        }
        insetsUpdated()
        updateTheme()
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        styleCard(headerCard)
        for (index in 0 until reviewRows.childCount) {
            styleCard(reviewRows.getChildAt(index))
        }
        if (showsLiquidationWarning) styleCard(liquidationWarning)
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        val bottomInset = navigationController?.getSystemBars()?.bottom ?: 0
        content.setPaddingRelative(
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset,
            (navigationController?.getSystemBars()?.top ?: 0) + WNavigationBar.DEFAULT_HEIGHT.dp,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            0
        )
        view.setConstraints {
            toBottomPx(confirmButton, bottomInset + BUTTON_BOTTOM_MARGIN.dp)
            if (showsLiquidationWarning) {
                toStartPx(
                    liquidationWarning,
                    ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset
                )
                toEndPx(
                    liquidationWarning,
                    ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset
                )
            }
        }
    }

    override fun onDestroy() {
        WalletCore.unregisterObserver(this)
        submittingOperationId?.let { orderFeedback?.releaseConfirmation(it) }
        handoff?.stop()
        scope.cancel()
        super.onDestroy()
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        if (walletEvent != WalletEvent.PerpsUpdated || handoff != null) return
        val operationId = submittingOperationId ?: return
        val operation = PerpsStore.operation(accountId, operationId) ?: return
        val showsTradeFeedback = operation.hasOrderFeedback && !operation.paysFromArbitrum() &&
            operation.state == PERPS_OPERATION_RUNNING && operation.stage == "trade"
        if (operation.pendingDepositAmount == null && !showsTradeFeedback) return

        val nav = navigationController ?: return
        if (nav.isDismissed) return
        val window = window ?: return
        val topController = window.topViewController
        val isConfirmingHere = topController is FuturesPasscodeConfirmVC &&
            topController.navigationController === nav &&
            nav.viewControllers.getOrNull(nav.viewControllers.lastIndex - 1) === this
        if (topController !== this && !isConfirmingHere) return

        // PerpsStore owns execution after the review closes.
        submittingOperationId = null
        val feedback = orderFeedback
        if (feedback == null) {
            finish()
        } else {
            feedback.dismissConfirmation(operation) { dismissed ->
                window.dismissLastNav(onCompletion = dismissed)
            }
        }
    }

    private fun bindQuote() {
        headerCard.removeAllViews()
        headerCard.addView(headerView(), FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        reviewRows.removeAllViews()
        if (change == FuturesPositionChange.CLOSE) addCloseSections() else addChangeSections()
    }

    private fun refreshReview() {
        if (isRefreshing) return
        isRefreshing = true
        confirmButton.isLoading = true
        scope.launch {
            val refreshed = prepareFuturesQuote(accountId, draft, loadsFunding = false)
            isRefreshing = false
            confirmButton.isLoading = false
            val updated = refreshed.quote
            if (refreshed.error in POSITION_CHANGED_ERRORS ||
                (updated != null && !quote.matchesReviewedPosition(updated))
            ) {
                showPositionChanged()
                return@launch
            }
            if (updated == null) {
                showAlert(
                    LocaleController.getString("Error"),
                    failureText(refreshed.error)
                )
                return@launch
            }
            quote = updated
            bindQuote()
            updateTheme()
            updateReviewNotice(pricesUpdatedText())
        }
    }

    private fun MApiPerpsQuote.matchesReviewedPosition(refreshed: MApiPerpsQuote): Boolean =
        accountId == refreshed.accountId && assetId == refreshed.assetId &&
            kind == refreshed.kind && side == refreshed.side &&
            previousSize == refreshed.previousSize &&
            previousLeverage == refreshed.previousLeverage && isCross == refreshed.isCross

    private fun showPositionChanged() {
        positionChanged = true
        confirmButton.isEnabled = false
        updateReviewNotice(LocaleController.getString("PerpsPositionChanged"))
    }

    private fun updateReviewNotice(text: CharSequence?) {
        val isVisible = text != null
        val systemAnimationsAllowed =
            !DEBUG_MODE || Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
                ValueAnimator.areAnimatorsEnabled()
        val animates = content.isLaidOut && WGlobalStorage.getAreAnimationsActive() &&
            systemAnimationsAllowed
        if (reviewNotice.isVisible != isVisible && animates) {
            val transition = TransitionSet()
                .addTransition(ChangeBounds().addTarget(reviewRows))
                .addTransition(Fade().addTarget(reviewNotice))
                .setDuration(AnimationConstants.VERY_QUICK_ANIMATION)
                .setInterpolator(DecelerateInterpolator())
            TransitionManager.beginDelayedTransition(content, transition)
        }
        if (text != null) reviewNotice.text = text
        reviewNotice.isVisible = isVisible
        if (isVisible && scrollView.scrollY > 0) {
            if (animates) scrollView.smoothScrollTo(0, 0) else scrollView.scrollTo(0, 0)
        }
    }

    private fun pricesUpdatedText(): CharSequence {
        val text = LocaleController.getString("PerpsReviewUpdated")
        val sentences = BreakIterator.getSentenceInstance(
            Locale.forLanguageTag(LocaleController.activeLanguage.langCode)
        ).apply { setText(text) }
        val end = sentences.following(0)
        if (end <= 0 || end >= text.length) return text

        val title = text.substring(0, end).trimEnd()
        return SpannableString("$title\n${text.substring(end).trimStart()}").apply {
            setSpan(
                WTypefaceSpan(WFont.Medium.typeface),
                0,
                title.length,
                Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
            )
        }
    }

    private fun addChangeSections() {
        addSection(card(listOf(positionSizeRow())))
        addSection(
            card(
                listOf(
                    row(priceTitle("\$perps_asset_price"), markPriceText()),
                    row(
                        "Liquidation Price",
                        formatFuturesChange(
                            quote.liquidationPrice,
                            quote.estimatedLiquidationPrice,
                            isAfterKnown = false,
                            isPrice = true
                        ),
                        "\$perps_liquidation_price_hint"
                    )
                )
            )
        )
        addSection(card(listOf(reviewPaymentRow())))
        quote.estimatedRemainingCollateral?.toDoubleOrNull()?.takeIf { it > 0 }?.let {
            addSection(
                card(
                    listOf(
                        row(
                            "PerpsUnallocatedCollateral",
                            it.toUsdcString(futuresPaymentSymbol, isEstimated = true),
                            "PerpsUnallocatedCollateralHint"
                        )
                    )
                )
            )
        }
        if (quote.switchesToUnified == true) {
            addSection(noticeCard(LocaleController.getString("PerpsSwitchesToUnifiedAccount")))
        }
    }

    private fun positionSizeRow() = row(
        "Position Size",
        formatFuturesChange(quote.previousNotional, quote.notional)
    ).apply {
        setHint { showAlert(key, positionSizeHint()) }
    }

    private fun positionSizeHint(): String {
        val size = quote.notional.toDoubleOrNull()
            ?: return LocaleController.getString("PerpsPositionSizeEstimateHint")
        return LocaleController.getStringWithKeyValues(
            "PerpsReviewPositionSizeHint",
            listOf(
                "%collateral%" to newMargin.toFuturesAmountString(),
                "%leverage%" to quote.leverage.toString(),
                "%position_size%" to size.toFuturesAmountString()
            )
        )
    }

    // From the quote, so a refreshed review stays current
    private fun addCloseSections() {
        val invested = quote.previousCollateral?.toDoubleOrNull() ?: position?.invested
        val value = quote.equity?.toDoubleOrNull() ?: position?.value
        val entryPrice = quote.entryPrice?.toDoubleOrNull() ?: position?.entryPrice
        addSection(
            card(
                listOf(
                    row(
                        "Invested",
                        invested?.toFuturesAmountString() ?: "—",
                        "\$perps_invested_hint"
                    ),
                    row(
                        "Current Value",
                        value?.toFuturesAmountString() ?: "—",
                        "\$perps_current_value_hint"
                    )
                )
            )
        )
        addSection(
            card(
                listOf(
                    row(
                        priceTitle("\$perps_price_when_opened"),
                        entryPrice?.toPriceString() ?: "—"
                    ),
                    row(priceTitle("\$perps_price_now"), markPriceText())
                )
            )
        )
        addSection(paymentRow())
    }

    private fun priceTitle(key: String) =
        LocaleController.getStringWithKeyValues(key, listOf("%asset%" to displayName))

    private fun markPriceText() = quote.markPrice.toDoubleOrNull()?.toPriceString() ?: "—"

    private fun paymentRow() = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = PAYMENT_ROW_HEIGHT.dp
        setPaddingRelative(12.dp, 0, 20.dp, 0)
        val near = quote.nearIntents?.takeIf { quote.funding == PERPS_FUNDING_NEAR }
        val paymentTokenId = near?.tokenId ?: PERPS_PAYMENT_TOKEN_ID
        addView(
            WActivityImageView(context, 28.dp).apply {
                chainSize = 12.dp
                set(
                    TokenStore.getToken(paymentTokenId)?.let {
                        Content.of(it, showChain = true)
                    }?.let {
                        if (quote.funding == PERPS_FUNDING_BALANCE) {
                            it.copy(subImageRes = MBlockchain.hyperliquid.icon)
                        } else {
                            it
                        }
                    }
                )
            },
            LinearLayout.LayoutParams(30.dp, 30.dp)
        )
        val title = LocaleController.getString(change.paymentKey)
        val hint = if (paysForPosition) null else receiveEstimateHint()
        addView(
            LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                addView(
                    WLabel(context).apply {
                        setStyle(17f, WFont.Medium)
                        setSingleLine()
                        setTextColor(WColor.PrimaryText.color)
                        text = title
                    },
                    LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT)
                )
                if (hint != null) {
                    addView(
                        AppCompatImageView(context).apply {
                            setImageResource(io.mywallet.app_air.icons.R.drawable.ic_info_24)
                            setColorFilter(WColor.SecondaryText.color, PorterDuff.Mode.SRC_IN)
                            imageAlpha = 128
                        },
                        LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                            marginStart =
                                4.dp
                        }
                    )
                }
            },
            LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f).apply { marginStart = 8.dp }
        )
        hint?.let { text -> setOnClickListener { showAlert(title, text) } }
        addView(
            WLabel(context).apply {
                setStyle(17f)
                setSingleLine()
                setTextColor(WColor.PrimaryText.color)
                text = paymentText()
            },
            LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT)
        )
    }

    private fun addSection(view: View) {
        reviewRows.addView(view, sectionLayoutParams())
    }

    private fun sectionLayoutParams() =
        LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
            bottomMargin = ViewConstants.GAP.dp
        }

    private fun styleCard(card: View) {
        card.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.BLOCK_RADIUS.dp,
            clipToBounds = true
        )
    }

    private fun headerView() = if (change == FuturesPositionChange.CLOSE) {
        FuturesActivityHeaderView(
            context,
            PerpsStore.assetsById[quote.assetId],
            quote.side,
            badgeText,
            quote.profitLoss?.toDoubleOrNull() ?: position?.pnl ?: 0.0,
            showsSign = true
        )
    } else {
        FuturesActivityHeaderView(
            context,
            PerpsStore.assetsById[quote.assetId],
            quote.side,
            badgeText,
            newMargin,
            previousAmount = margin
        )
    }

    private fun card(rows: List<KeyValueRowView>) = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        rows.forEachIndexed { index, row ->
            row.setLast(index == rows.lastIndex)
            addView(row)
        }
    }

    private fun row(key: String, value: CharSequence, hintKey: String? = null) =
        KeyValueRowView(context, LocaleController.getString(key), value).apply {
            hintKey?.let { setHint { showAlert(this.key, LocaleController.getString(it)) } }
        }

    private fun reviewPaymentRow(): KeyValueRowView {
        val amount = paymentText()
        if (!paysForPosition) {
            return row(change.paymentKey, amount).apply {
                receiveEstimateHint()?.let { hint -> setHint { showAlert(key, hint) } }
            }
        }
        if (quote.funding != PERPS_FUNDING_BALANCE) return row(change.paymentKey, amount)

        val row = row(change.paymentKey, "")
        row.setValueView(
            LinearLayout(context).apply {
                id = View.generateViewId()
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                addView(
                    WLabel(context).apply {
                        setStyle(16f)
                        setSingleLine()
                        ellipsize = TextUtils.TruncateAt.END
                        setTextColor(WColor.PrimaryText)
                        text = amount
                    },
                    LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, 1f)
                )
                addView(
                    FuturesFundingTag(context).apply {
                        text = LocaleController.getString("Futures Balance")
                    },
                    LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                        marginStart = 4.dp
                    }
                )
            }
        )
        return row
    }

    private val paysForPosition: Boolean
        get() = change == FuturesPositionChange.OPEN || change == FuturesPositionChange.INCREASE

    private fun receiveEstimateHint(): String? =
        quote.estimatedReceiveAmount?.toDoubleOrNull()?.let {
            LocaleController.getStringWithKeyValues(
                "\$perps_receive_estimate_hint",
                listOf("%amount%" to it.toUsdcString(futuresPaymentSymbol, isEstimated = false))
            )
        }

    private fun paymentText(): String {
        val near = quote.nearIntents?.takeIf {
            paysForPosition &&
                quote.funding == PERPS_FUNDING_NEAR
        }
        if (near != null) {
            return near.amountIn.toDoubleOrNull()?.toString(
                near.decimals.coerceAtMost(6),
                near.symbol,
                near.decimals.coerceAtMost(6),
                smartDecimals = true,
                forceCurrencyToRight = true
            ).orEmpty().ifEmpty { "—" }
        }
        val amount = (if (paysForPosition) quote.chargedAmount else quote.estimatedReceiveAmount)
            ?.toDoubleOrNull()
            ?: return "—"
        return amount.toUsdcString(futuresPaymentSymbol, isEstimated = !paysForPosition)
    }

    private fun noticeCard(text: String) = WLabel(context).apply {
        setStyle(14f)
        setLineHeight(20f)
        setTextColor(WColor.SecondaryText.color)
        setPaddingRelative(20.dp, 14.dp, 20.dp, 14.dp)
        this.text = text
    }

    private fun warningCard() = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPaddingRelative(12.dp, 14.dp, 20.dp, 14.dp)
        addView(
            AppCompatImageView(context).apply {
                setImageResource(io.mywallet.app_air.icons.R.drawable.ic_warning_triangle_28)
                scaleType = ImageView.ScaleType.CENTER
                setPadding(0, 0, 0, 4.dp)
                background = GradientDrawables.redDrawable
            },
            LinearLayout.LayoutParams(WARNING_ICON_SIZE.dp, WARNING_ICON_SIZE.dp)
        )
        addView(
            WLabel(context).apply {
                setStyle(14f)
                setLineHeight(20f)
                setTextColor(WColor.PrimaryText)
                text = LocaleController.getString("\$perps_liquidation_acknowledgment")
            },
            LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f).apply { marginStart = 12.dp }
        )
    }

    private fun confirm() {
        if (submittingOperationId != null || isRefreshing || positionChanged) return
        if (window?.topViewController !== this || !isOrderAllowed(quote)) return
        if (change != FuturesPositionChange.REDUCE && change != FuturesPositionChange.CLOSE &&
            !WGlobalStorage.isFuturesRiskDisclosureAccepted()
        ) {
            presentInNavigation(
                StatementsConsentVC(
                    context,
                    title = LocaleController.getString("PerpsRiskDisclosure"),
                    description = StatementsConsentVC.Description(
                        LocaleController.getString("PerpsRiskDisclosureDescription"),
                        iconRes = IconsR.drawable.ic_warning_triangle_28
                    ),
                    statements = listOf(
                        LocaleController.getString("PerpsRiskDisclosureUnderstand"),
                        LocaleController.getString("PerpsRiskDisclosureUSPerson")
                    ),
                    onAccept = WGlobalStorage::acceptFuturesRiskDisclosure,
                    onAccepted = ::confirm
                ),
                WNavigationController.PresentationConfig(
                    style = WNavigationController.PresentationStyle.BottomSheet
                )
            )
            return
        }
        if (quote.expiresAt <= System.currentTimeMillis()) {
            refreshReview()
            return
        }
        updateReviewNotice(null)
        val reviewedQuote = quote
        val task = { enclaveToken: String -> submit(reviewedQuote, enclaveToken) }
        ProtectedActionAuth.confirm(
            onConfirmed = task,
            requiresFreshAuthentication = true,
            onPasscodeRequired = passcode@{
                if (!ConfigStore.isFuturesEnabled) return@passcode
                push(
                    FuturesPasscodeConfirmVC(
                        context,
                        PasscodeViewState.CustomHeader(
                            createConfirmationHeader(),
                            LocaleController.getString("Confirm")
                        ),
                        task = task
                    )
                )
            }
        )
    }

    private fun createConfirmationHeader() = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(0, CONFIRM_HEADER_GAP.dp, 0, CONFIRM_HEADER_BOTTOM_PADDING.dp)
        addView(headerView(), LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        addView(
            WLabel(context).apply {
                setStyle(16f)
                setLineHeight(24f)
                gravity = Gravity.CENTER
                setTextColor(WColor.PrimaryText)
                text = LocaleController.getString(change.titleKey)
            },
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                topMargin = CONFIRM_OPERATION_GAP.dp
            }
        )
    }

    private fun isOrderAllowed(quote: MApiPerpsQuote): Boolean {
        val refusal = if (!ConfigStore.isFuturesEnabled ||
            AccountStore.activeAccountId != accountId
        ) {
            "This action is no longer available."
        } else {
            ConfigStore.perpsRegionAccess.tradeRefusalCode(quote.kind) ?: return true
        }
        updateReviewNotice(LocaleController.getString(refusal))
        return false
    }

    /** Signs the quote shown at confirmation, even if it has expired since. */
    private fun submit(reviewedQuote: MApiPerpsQuote, enclaveToken: String) {
        if (submittingOperationId != null) return
        if (!isOrderAllowed(reviewedQuote)) {
            popPasscodeIfShown()
            return
        }
        val operationId = UUID.randomUUID().toString()
        submittingOperationId = operationId
        view.lockView()
        confirmButton.isLoading = true
        val operation = MApiPerpsOperation(
            id = operationId,
            accountId = accountId,
            assetId = reviewedQuote.assetId,
            kind = reviewedQuote.kind,
            state = PERPS_OPERATION_RUNNING,
            stage = "preparing",
            createdAt = System.currentTimeMillis(),
            reviewedQuote = reviewedQuote.copy(
                liquidationPrice = null,
                estimatedLiquidationPrice = null
            )
        )
        val handoff = FuturesOperationHandoff(
            accountId,
            operationId,
            waitsForDeposit = reviewedQuote.depositsFromWallet
        ) {
            submittingOperationId = null
            finish()
        }.takeIf { reviewedQuote.movesFunds }
        handoff?.start()
        this.handoff = handoff
        val feedback = window?.takeIf {
            handoff == null && operation.hasOrderFeedback
        }?.let(FuturesOrderFeedback::attach)
        feedback?.begin(operation)
        orderFeedback = feedback
        // Saved before execution so a restart reconciles it instead of allowing a second order
        val execution = PerpsStore.execute(
            operation,
            submit = {
                WalletCore.call(
                    ApiMethod.Perps.ExecuteReviewedOrder(
                        accountId,
                        enclaveToken,
                        reviewedQuote.id,
                        operationId
                    )
                )
            },
            resolveFailure = ::futuresSubmissionFailure
        )
        feedback?.follow(operation, execution)
        scope.launch {
            val result = execution.await()
            if (submittingOperationId != operationId) return@launch
            // Ended before the toast took it, so the review says how it ended
            handoff?.stop()
            submittingOperationId = null
            view.unlockView()
            confirmButton.isLoading = false
            if (feedback != null && result.state == PERPS_OPERATION_COMPLETED &&
                result.error != PERPS_PARTIAL_FILL_ERROR
            ) {
                feedback.dismissConfirmation(result) { dismissed ->
                    window?.dismissLastNav(onCompletion = dismissed) ?: false
                }
                return@launch
            }
            feedback?.keepInReview(result)
            when (result.state) {
                PERPS_OPERATION_COMPLETED -> {
                    if (result.error != PERPS_PARTIAL_FILL_ERROR) {
                        finish()
                        return@launch
                    }
                    PerpsStore.dismissOperationStatus(result.id)
                    popPasscodeIfShown()
                    showAlert(
                        futuresOperationTitle(result),
                        partialFillText(result),
                        buttonPressed = ::finish
                    )
                }

                PERPS_OPERATION_FAILED -> {
                    popPasscodeIfShown()
                    if (result.error in POSITION_CHANGED_ERRORS) {
                        showPositionChanged()
                        return@launch
                    }
                    if (result.error in REVIEW_CHANGED_ERRORS) {
                        refreshReview()
                        return@launch
                    }
                    showAlert(
                        LocaleController.getString("Error"),
                        failureText(result.error)
                    )
                }

                PERPS_OPERATION_PARTIAL -> {
                    popPasscodeIfShown()
                    showAlert(
                        LocaleController.getString("Position Closed"),
                        LocaleController.getString("PerpsWithdrawalPending"),
                        buttonPressed = ::finish
                    )
                }

                // Unconfirmed; must not be repeated
                else -> {
                    popPasscodeIfShown()
                    showAlert(
                        LocaleController.getString("Error"),
                        LocaleController.getString("PerpsExecutionUnknown"),
                        buttonPressed = ::finish
                    )
                }
            }
        }
    }

    private fun failureText(error: String?): String = when (error) {
        "InsufficientBalance" -> LocaleController.getString("Insufficient Balance")
        else -> futuresErrorText(error.orEmpty())
    }

    // The text refers to the amount below
    private fun partialFillText(operation: MApiPerpsOperation): String {
        val text = LocaleController.getString(PERPS_PARTIAL_FILL_ERROR)
        val filled = operation.filledSize ?: return text
        return "$text\n\n$filled ${futuresOperationSymbol(operation)}"
    }

    private fun popPasscodeIfShown() {
        if (navigationController?.viewControllers?.lastOrNull() is FuturesPasscodeConfirmVC) pop()
    }

    private fun finish() {
        window?.dismissLastNav()
    }

    private companion object {
        const val HEADER_VERTICAL_PADDING = 24
        const val BUTTON_BOTTOM_MARGIN = 16
        const val WARNING_ICON_SIZE = 40
        const val CONFIRM_HEADER_GAP = 20
        const val CONFIRM_HEADER_BOTTOM_PADDING = 32
        const val CONFIRM_OPERATION_GAP = 8
        const val PAYMENT_ROW_HEIGHT = 50
        val POSITION_CHANGED_ERRORS = setOf("PerpsPositionChanged", "PerpsPositionExists")
        val REVIEW_CHANGED_ERRORS = setOf(PERPS_QUOTE_EXPIRED_ERROR, PERPS_REVIEW_CHANGED_ERROR)
    }
}
