package io.mywallet.app_air.uifutures.viewControllers.futuresAmount

import android.annotation.SuppressLint
import android.content.Context
import android.text.SpannableStringBuilder
import android.text.TextPaint
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import androidx.constraintlayout.widget.ConstraintLayout
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.AccountSelectorView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingDp
import io.mywallet.app_air.uicomponents.extensions.sp
import io.mywallet.app_air.uicomponents.viewControllers.selector.TokenSelectorVC
import io.mywallet.app_air.uicomponents.widgets.WImageButton
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uicomponents.widgets.setOnMenuClickListener
import io.mywallet.app_air.uifutures.FuturesScreen
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toPriceString
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.FuturesEditPositionView
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.FuturesModifyReviewVC
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.FuturesPositionChange
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.FuturesQuoteResult
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.futuresExplanation
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.isArbitrumUsdc
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.prepareFuturesQuote
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.walletToken
import io.mywallet.app_air.uiswap.screens.tokenTrade.TokenTradeDirection
import io.mywallet.app_air.uiswap.screens.tokenTrade.TokenTradeVC
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.MApiPerpsDraftRequest
import io.mywallet.app_air.walletcore.moshi.MApiPerpsNativePosition
import io.mywallet.app_air.walletcore.moshi.MApiSwapAsset
import io.mywallet.app_air.walletcore.moshi.PERPS_PAYMENT_TOKEN_ID
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.math.BigDecimal
import kotlin.math.max
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@SuppressLint("ViewConstructor")
abstract class FuturesAmountVC(context: Context) :
    WViewController(context),
    FuturesScreen,
    WalletCore.EventObserver {
    override val shouldDisplayBottomBar = false

    override val displayedAccount =
        DisplayedAccount(AccountStore.activeAccountId, AccountStore.isPushedTemporary)
    protected val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var estimateJob: Job? = null
    private var reviewJob: Job? = null

    /** Set while a funding trade covers the screen, so balance and price updates do not re-quote. */
    protected var isEstimateRefreshSuspended = false
        private set

    /** Set when a balance change arrives while another screen covers this one. */
    private var hasPendingFundingCheck = false

    protected abstract val model: FuturesAmountModel
    protected abstract val amountView: FuturesEditPositionView
    protected abstract val navTitle: String
    protected abstract val displayName: String

    protected abstract val reviewedPosition: MApiPerpsNativePosition?
    protected abstract val explanationKeys: List<String>

    protected abstract fun menuItems(): List<WMenuPopup.Item>

    protected abstract fun scheduleEstimate()

    /** Checks funding again after a funding trade closes. */
    protected abstract fun refreshFunding()

    /** Checks funding again after a balance change, when funding blocks the order. */
    protected abstract fun refreshBlockedFunding()

    protected abstract fun reviewRequest(): ReviewRequest

    protected class ReviewRequest(
        val draft: MApiPerpsDraftRequest,
        val onRejected: (FuturesQuoteResult) -> Unit
    )

    private val accountSelectorView by lazy {
        AccountSelectorView(context, accountsProvider = {
            emptyList()
        }, onAccountSelected = {}).apply {
            isSwitchable = false
        }
    }

    private val infoButton by lazy {
        WImageButton(context).apply {
            updateColors(WColor.PrimaryLightText, WColor.BackgroundRipple)
            setImageDrawable(
                context.getDrawableCompat(
                    io.mywallet.app_air.icons.R.drawable.ic_token_trade_top_info
                )
            )
            setPaddingDp(8)
            contentDescription = LocaleController.getString("Info")
            setOnMenuClickListener { presentInfoMenu() }
        }
    }

    override fun setupViews() {
        super.setupViews()
        setTopBlur(visible = false, animated = false)
        setupNavBar(true)
        navigationBar?.setTitleGravity(Gravity.CENTER)
        navigationBar?.addCloseButton()
        AccountStore.activeAccount?.let { accountSelectorView.config(it) }
        navigationBar?.addLeadingView(
            FrameLayout(context).apply {
                id = View.generateViewId()
                setPaddingRelative(8.dp, 0, 0, 0)
                addView(accountSelectorView)
            }
        )
        navigationBar?.addTrailingView(infoButton, ConstraintLayout.LayoutParams(40.dp, 40.dp))
        infoButton.translationX = 8.dp.toFloat() * if (LocaleController.isRTL) -1f else 1f
        navigationBar?.keepsCenteredTitleClearOfSideViews = true
        setNavTitle(navTitle)
        navigationBar?.titleLabel?.let { label ->
            label.id = io.mywallet.app_air.uifutures.R.id.futures_order_title
            val titleSize = label.textSize
            label.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
                label.fitTextSize(titleSize)
            }
        }
        updatePriceSubtitle()
        WalletCore.registerObserver(this)

        view.addView(amountView, ConstraintLayout.LayoutParams(MATCH_PARENT, 0))
        view.setConstraints {
            toTop(amountView)
            toBottom(amountView)
            toCenterX(amountView)
        }
        updateTheme()
        scope.launch {
            val assets = try {
                WalletCore.call(ApiMethod.Perps.GetDepositAssets())
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                null
            } ?: return@launch
            model.setDepositAssets(assets)
            amountView.render()
        }
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        amountView.updateTheme()
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        amountView.topInset = (navigationController?.getSystemBars()?.top ?: 0) +
            WNavigationBar.DEFAULT_HEIGHT.dp
        amountView.bottomInset = navigationController?.getSystemBars()?.bottom ?: 0
        amountView.setPaddingRelative(systemBarStartInset, 0, systemBarEndInset, 0)
        amountView.requestLayout()
    }

    override fun viewWillAppear() {
        super.viewWillAppear()
        PerpsStore.watch(this)
    }

    override fun viewDidEnterForeground() {
        super.viewDidEnterForeground()
        if (!hasPendingFundingCheck || isEstimateRefreshSuspended) return
        hasPendingFundingCheck = false
        refreshBlockedFunding()
    }

    override fun viewWillDisappear() {
        super.viewWillDisappear()
        PerpsStore.unwatch(this)
    }

    override fun onDestroy() {
        WalletCore.unregisterObserver(this)
        scope.cancel()
        super.onDestroy()
    }

    /** A long title, such as in Russian, shrinks to fit between the side buttons instead of scrolling. */
    private fun WLabel.fitTextSize(maxSize: Float) {
        val available = width - paddingLeft - paddingRight
        if (available <= 0) return
        val textWidth = TextPaint(paint).apply { textSize = maxSize }.measureText(text.toString())
        val size = if (textWidth > available) {
            max(MIN_TITLE_SIZE_SP.sp, maxSize * available / textWidth)
        } else {
            maxSize
        }
        setTextSize(TypedValue.COMPLEX_UNIT_PX, size)
    }

    protected fun updatePriceSubtitle() {
        setNavSubtitle("${LocaleController.getString("Price")} ${model.markPrice.toPriceString()}")
    }

    protected fun onInputChanged() {
        cancelReview()
        amountView.render()
        scheduleEstimate()
    }

    protected fun onFundingSelected() {
        cancelReview()
        amountView.render()
        refreshSelectedFunding()
    }

    protected open fun refreshSelectedFunding() = refreshFunding()

    /**
     * Pay With, in the shared token picker as on iOS: the Futures balance first, then the wallet's
     * tokens Futures accepts, those it holds none of below the others
     */
    protected fun presentFundingPicker() {
        val window = window ?: return
        val usdc = TokenStore.getToken(PERPS_PAYMENT_TOKEN_ID)
        val deposits = model.depositAssets.filterNot { it.isArbitrumUsdc() }
            .mapNotNull { asset -> asset.walletToken()?.let { it.tokenId to asset } }
            .toMap()
        val tokens = (listOfNotNull(usdc) + model.depositAssets.mapNotNull { it.walletToken() })
            .distinctBy { it.tokenId }
        val futuresBalance = usdc?.takeIf {
            model.hyperliquidBalance != null || model.isFundedFromBalance
        }?.let { token ->
            TokenSelectorVC.ExternalBalance(
                LocaleController.getString("Futures"),
                token,
                (model.hyperliquidBalance ?: BigDecimal.ZERO)
                    .movePointRight(token.decimals).toBigInteger()
            ) {
                model.selectFunding(true)
                onFundingSelected()
            }
        }
        if (tokens.size + listOfNotNull(futuresBalance).size < 2) return
        val picker = TokenSelectorVC(
            context,
            LocaleController.getString("Pay With"),
            tokens,
            showMyAssets = true,
            showChain = true,
            showsAssetCategories = true,
            showOnlyMyAssets = true,
            externalBalances = listOfNotNull(futuresBalance),
            listsEmptyAssets = true
        )
        picker.setOnAssetSelectListener { token ->
            val deposit = deposits[token.tokenId]
            if (deposit == null) model.selectFunding(false) else model.selectDeposit(deposit)
            onFundingSelected()
        }
        window.present(
            WNavigationController(
                window,
                WNavigationController.PresentationConfig.PreferredFullScreen
            )
                .apply { setRoot(picker) }
        )
    }

    // Re-quotes on each refresh while shown, as iOS does
    protected fun refreshEstimate() {
        if (model.isPreparingReview || isDisappeared || isEstimateRefreshSuspended) return
        scheduleEstimate()
    }

    /** Opens the funding action and checks funding again when it closes. */
    protected fun presentFundsAction(tokenId: String, action: FuturesFundsHint.Action) {
        if (isEstimateRefreshSuspended) return
        val window = window ?: return
        val fundingVC = if (action == FuturesFundsHint.Action.RECEIVE) {
            if (AccountStore.activeAccountId != displayedAccount.accountId) return
            WalletContextManager.delegate?.get()
                ?.getReceiveVC(
                    MBlockchain.arbitrum.name,
                    tokenId,
                    isAccountSwitchable = false
                ) as? WViewController
                ?: return
        } else {
            if (AccountStore.accountById(displayedAccount.accountId)?.supportsSwap != true) {
                showAlert(
                    null,
                    LocaleController.getString("Swap is not supported on this account.")
                )
                return
            }
            val token = TokenStore.getToken(tokenId) ?: return
            TokenTradeVC(context, MApiSwapAsset.from(token), TokenTradeDirection.BUY).apply {
                displayedAccount = this@FuturesAmountVC.displayedAccount
                isAccountSwitchable = false
            }
        }
        val navVC = object : WNavigationController(window, PresentationConfig.PreferredFullScreen) {
            override val centeredWindowMinHeight: Int?
                get() = if (fundingVC is TokenTradeVC) {
                    TokenTradeVC.centeredWindowMinHeight
                } else {
                    super.centeredWindowMinHeight
                }

            override fun onDestroy() {
                super.onDestroy()
                isEstimateRefreshSuspended = false
                hasPendingFundingCheck = false
                refreshFunding()
            }
        }
        navVC.setRoot(fundingVC)
        cancelEstimate()
        isEstimateRefreshSuspended = true
        window.present(navVC)
    }

    // Balance updates check funding only while nothing covers the screen
    protected fun onBalanceChanged() {
        val isOnTop = navigationController?.viewControllers?.lastOrNull() === this &&
            window?.navigationControllers?.lastOrNull { !it.isDismissed } === navigationController
        if (isOnTop) {
            refreshBlockedFunding()
        } else {
            hasPendingFundingCheck = true
            amountView.render()
        }
    }

    // The notice's action appears once its token loads
    protected fun onTokensChanged() {
        if (model.fundsHint != null || model.quoteError != null) amountView.render()
    }

    protected fun estimate(isDebounced: Boolean = true, load: suspend () -> Unit) {
        estimateJob?.cancel()
        estimateJob = scope.launch {
            if (isDebounced) delay(ESTIMATE_DEBOUNCE_MS)
            load()
            amountView.render()
        }
    }

    protected fun cancelEstimate() {
        estimateJob?.cancel()
    }

    protected fun openReview() {
        val accountId = displayedAccount.accountId ?: return
        if (!model.canReview || reviewJob?.isActive == true) return
        val request = reviewRequest()
        model.isPreparingReview = true
        amountView.render()
        reviewJob = scope.launch {
            val result = try {
                prepareFuturesQuote(accountId, request.draft)
            } finally {
                model.isPreparingReview = false
            }
            val quote = result.quote
            val refusal = quote?.let { ConfigStore.perpsRegionAccess.tradeRefusalCode(it.kind) }
            if (quote == null || FuturesPositionChange.of(quote) == null) {
                request.onRejected(result)
            } else if (refusal != null) {
                request.onRejected(FuturesQuoteResult(null, refusal))
            } else {
                push(
                    FuturesModifyReviewVC(
                        context,
                        accountId,
                        reviewedPosition,
                        displayName,
                        quote,
                        request.draft
                    )
                )
            }
            amountView.render()
        }
    }

    private fun cancelReview() {
        reviewJob?.cancel()
        model.isPreparingReview = false
    }

    protected fun menuItem(titleKey: String, value: String?) = WMenuPopup.Item(
        WMenuPopup.Item.Config.Item(
            icon = null,
            title = LocaleController.getString(titleKey),
            subtitle = value ?: "—"
        )
    )

    private fun presentInfoMenu() {
        val explanation = explanationView()
        explanation.measure(
            View.MeasureSpec.makeMeasureSpec(INFO_MENU_WIDTH.dp, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        )
        val items = menuItems() + WMenuPopup.Item(
            WMenuPopup.Item.Config.CustomView(explanation, explanation.measuredHeight)
        )
        WMenuPopup.present(
            infoButton,
            items,
            popupWidth = INFO_MENU_WIDTH.dp,
            positioning = WMenuPopup.Positioning.ALIGNED,
            windowBackgroundStyle = WMenuPopup.BackgroundStyle.Cutout.fromView(
                infoButton,
                roundRadius = infoButton.height / 2f
            ),
            backdropStyle = WMenuPopup.BackdropStyle.Transparent
        )
    }

    private fun explanationView() = FrameLayout(context).apply {
        addView(
            WLabel(context).apply {
                setStyle(15f)
                setTextColor(WColor.SecondaryText.color)
                text = SpannableStringBuilder().apply {
                    explanationKeys.forEachIndexed { index, key ->
                        if (index > 0) append("\n\n")
                        append(futuresExplanation(key))
                    }
                }
                setPadding(20.dp, 12.dp, 20.dp, 16.dp)
            },
            FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
        )
    }

    private companion object {
        const val ESTIMATE_DEBOUNCE_MS = 300L
        const val INFO_MENU_WIDTH = 260
        const val MIN_TITLE_SIZE_SP = 14f
    }
}
