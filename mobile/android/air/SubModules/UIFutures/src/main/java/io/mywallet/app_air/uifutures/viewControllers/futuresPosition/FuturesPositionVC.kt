package io.mywallet.app_air.uifutures.viewControllers.futuresPosition

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.core.animation.doOnEnd
import androidx.core.graphics.ColorUtils
import androidx.core.view.isGone
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uiassets.viewControllers.token.cells.TokenChartCell
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.base.ITabsVC
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingDp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.helpers.CubicBezierInterpolator
import io.mywallet.app_air.uicomponents.helpers.SelectiveItemAnimator
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WRecyclerView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uifutures.FuturesScreen
import io.mywallet.app_air.uifutures.FuturesWalletPickerVC
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesActivityCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesOperationStatusCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesTransferBannerCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesWalletBannerView
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.pendingDepositAmount
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.FuturesOnboarding
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.FuturesStoryMediaCache
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.FuturesWalletRestriction
import io.mywallet.app_air.uifutures.viewControllers.futuresActivity.presentAllFuturesActivities
import io.mywallet.app_air.uifutures.viewControllers.futuresActivity.presentFuturesActivity
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.FuturesEditPositionVC
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.FuturesEditPositionView
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.FuturesModifyReviewVC
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.FuturesPositionChange
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.futuresErrorText
import io.mywallet.app_air.uifutures.viewControllers.futuresOpen.FuturesOpenPositionVC
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.FuturesOperationActions
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.FuturesOrderFeedback
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.presentFuturesOperation
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.showFuturesOperationAlert
import io.mywallet.app_air.uifutures.viewControllers.futuresPosition.cells.FuturesMarketOnboardingCell
import io.mywallet.app_air.uifutures.viewControllers.futuresPosition.cells.FuturesPositionDetailsCell
import io.mywallet.app_air.uifutures.viewControllers.futuresPosition.cells.FuturesPositionHeaderCell
import io.mywallet.app_air.uifutures.viewControllers.futuresPosition.cells.FuturesPositionInfoCell
import io.mywallet.app_air.uiswap.screens.swap.views.SwapHintView
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.IndexPath
import io.mywallet.app_air.walletcontext.utils.VerticalImageSpan
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.moshi.MApiPerpsSide
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_CLOSE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_OPEN
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import java.lang.ref.WeakReference
import kotlin.math.abs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel

@SuppressLint("ViewConstructor")
class FuturesPositionVC(context: Context, private val coin: String) :
    WViewController(context),
    FuturesScreen,
    WRecyclerViewAdapter.WRecyclerViewDataSource,
    FuturesPositionVM.Delegate {
    @Suppress("PropertyName")
    override val TAG = "FuturesPosition"

    override val shouldDisplayBottomBar = true

    override val additionalBottomGradientHeight: Int
        get() = actionAreaHeight + BUTTONS_BOTTOM_MARGIN.dp

    private val actionAreaHeight: Int
        get() = when {
            !walletBanner.isGone -> walletBanner.height

            // Holds the notice too; zero until its first layout
            else -> buttonsView.height.takeIf { it > 0 } ?: BUTTON_HEIGHT.dp
        }

    private var marketAccount =
        DisplayedAccount(AccountStore.activeAccountId, AccountStore.isPushedTemporary)
    private var addWalletNavigation: WNavigationController? = null

    private val accountActivatedByAddWallet: String?
        get() = AccountStore.activeAccountId?.takeIf {
            addWalletNavigation != null && !AccountStore.isPushedTemporary &&
                it != marketAccount.accountId
        }

    // The tabs consult this during AccountChanged, before the Add Wallet sheet closes.
    override val displayedAccount: DisplayedAccount
        get() = accountActivatedByAddWallet?.let { DisplayedAccount(it, isPushedTemporary = false) }
            ?: marketAccount

    private val positionVM = FuturesPositionVM(coin, marketAccount.accountId, this)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var operationActions: FuturesOperationActions? = null
    private var isSwitchingTradingWallet = false

    private val walletRestriction: FuturesWalletRestriction?
        get() = FuturesWalletRestriction.forAccount(AccountStore.accountById(positionVM.accountId))

    private val symbolLabel = WLabel(context).apply {
        setStyle(20f, WFont.Medium)
        setSingleLine()
        ellipsize = TextUtils.TruncateAt.END
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    private val leverageLabel = WLabel(context).apply {
        setStyle(14f, WFont.Medium)
        setSingleLine()
        setPaddingDp(8, 0, 8, 0)
        gravity = Gravity.CENTER
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    private val positionTitleView = LinearLayout(context).apply {
        id = View.generateViewId()
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        isBaselineAligned = false
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
        addView(symbolLabel, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, 1f))
        addView(
            leverageLabel,
            LinearLayout.LayoutParams(WRAP_CONTENT, 24.dp).apply { marginStart = 6.dp }
        )
    }

    private val rvAdapter = WRecyclerViewAdapter(
        WeakReference(this),
        arrayOf(
            HEADER_CELL,
            ADDING_BANNER_CELL,
            ORDER_FAILURE_CELL,
            DETAILS_CELL,
            CHART_CELL,
            INFO_CELL,
            ACTIVITY_CELL,
            ONBOARDING_CELL
        )
    ).apply {
        setHasStableIds(true)
    }

    private val scrollListener = object : RecyclerView.OnScrollListener() {
        override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
            if (dy != 0) updateBlurViews(recyclerView)
        }
    }

    private val recyclerView by lazy {
        WRecyclerView(this).apply {
            adapter = rvAdapter
            layoutManager = LinearLayoutManager(context)
            itemAnimator = SelectiveItemAnimator().apply {
                setAll(WGlobalStorage.getAreAnimationsActive())
            }
            clipToPadding = false
            addOnScrollListener(scrollListener)
        }
    }

    private var chartCell: TokenChartCell? = null
    private var infoCell: FuturesPositionInfoCell? = null
    private var displayedRows: List<WCell.Type> = emptyList()
    private var shownMarketMode: Boolean? = null
    private var modeAnimator: ValueAnimator? = null

    private val editButton = WButton(context).apply {
        id = io.mywallet.app_air.uifutures.R.id.futures_market_long
        type = WButton.Type.SECONDARY_WITH_BACKGROUND
        text = LocaleController.getString("Edit Position")
        setOnClickListener {
            if (positionVM.position ==
                null
            ) {
                if (ensureTradingWallet { openNewPosition(MApiPerpsSide.LONG) }) {
                    openNewPosition(MApiPerpsSide.LONG)
                }
            } else if (ensureTradingWallet()) {
                openEditPosition()
            }
        }
    }

    private val closeButton = WButton(context).apply {
        id = io.mywallet.app_air.uifutures.R.id.futures_market_short
        type = WButton.Type.PRIMARY
        text = LocaleController.getString("Close Position")
        setOnClickListener {
            if (positionVM.position ==
                null
            ) {
                if (ensureTradingWallet { openNewPosition(MApiPerpsSide.SHORT) }) {
                    openNewPosition(MApiPerpsSide.SHORT)
                }
            } else if (ensureTradingWallet()) {
                openClosePosition()
            }
        }
    }

    private val noticeHint = SwapHintView(context, topPadding = 10) {}

    // Pads the hint off the buttons, so the gap goes with it when it hides
    private val noticeView = FrameLayout(context).apply {
        id = View.generateViewId()
        setPadding(0, 0, 0, NOTICE_BOTTOM_PADDING.dp)
        addView(noticeHint, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        isGone = true
    }

    private val buttonsView = WView(context).apply {
        addView(noticeView, ViewGroup.LayoutParams(0, WRAP_CONTENT))
        addView(editButton, ViewGroup.LayoutParams(0, WRAP_CONTENT))
        addView(closeButton, ViewGroup.LayoutParams(0, WRAP_CONTENT))
        setConstraints {
            toTop(noticeView)
            toCenterX(noticeView)
            topToBottom(editButton, noticeView)
            toBottom(editButton)
            toStart(editButton)
            endToStart(editButton, closeButton, BUTTONS_SPACING / 2f)
            topToBottom(closeButton, noticeView)
            toBottom(closeButton)
            startToEnd(closeButton, editButton, BUTTONS_SPACING / 2f)
            toEnd(closeButton)
        }
        // The notice wraps by its text and by the width, which rotation and the mode change
        addOnLayoutChangeListener { _, _, top, _, bottom, _, oldTop, _, oldBottom ->
            if (!isGone && bottom - top != oldBottom - oldTop) {
                insetsUpdated()
            }
        }
    }

    private val walletBanner = FuturesWalletBannerView(context) { chooseTradingWallet() }.apply {
        isGone = true
        addOnLayoutChangeListener { _, _, top, _, bottom, _, oldTop, _, oldBottom ->
            if (!isGone && bottom - top != oldBottom - oldTop) {
                insetsUpdated()
            }
        }
    }

    override fun didSetupViews() {
        super.didSetupViews()
        buttonsView.bringToFront()
        walletBanner.bringToFront()
    }

    override fun setupViews() {
        super.setupViews()
        setupNavBar(true)
        view.addView(recyclerView, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        view.addView(buttonsView, ViewGroup.LayoutParams(0, WRAP_CONTENT))
        view.addView(walletBanner, ViewGroup.LayoutParams(0, WRAP_CONTENT))
        view.setConstraints {
            allEdges(recyclerView)
            toCenterX(buttonsView, BUTTONS_HORIZONTAL_MARGIN)
        }
        positionVM.start()
        updateTitle()
        insetsUpdated()
        updateTheme()
    }

    override fun viewWillAppear() {
        super.viewWillAppear()
        positionVM.refresh()
        positionVM.startPolling()
    }

    override fun viewWillDisappear() {
        super.viewWillDisappear()
        positionVM.stopPolling()
    }

    override fun viewDidEnterForeground() {
        val addWallet = addWalletNavigation
        if (addWallet != null && window?.navigationControllers?.contains(addWallet) != true) {
            val accountId = accountActivatedByAddWallet
            addWalletNavigation = null
            accountId?.let(::bindTradingWallet)
        }
        super.viewDidEnterForeground()
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        rvAdapter.updateTheme()
        walletBanner.updateTheme()
        // Solid, as the notice floats over the scrolling content
        noticeHint.setBackgroundColor(
            ColorUtils.blendARGB(WColor.Background.color, WColor.Orange.color, NOTICE_TINT),
            12f.dp,
            true
        )
        updateTitle()
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        val bottomInset = navigationController?.getSystemBars()?.bottom ?: 0
        view.setConstraints {
            toBottomPx(buttonsView, bottomInset + BUTTONS_BOTTOM_MARGIN.dp)
            toBottomPx(walletBanner, bottomInset + BUTTONS_BOTTOM_MARGIN.dp)
            toStartPx(walletBanner, ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset)
            toEndPx(walletBanner, ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset)
        }
        recyclerView.setPaddingLocalized(
            additionalTabletPadding + systemBarStartInset,
            navigationBar?.calculatedMinHeight ?: 0,
            systemBarEndInset,
            bottomInset + 2 * BUTTONS_BOTTOM_MARGIN.dp + actionAreaHeight
        )
    }

    override fun scrollToTop() {
        recyclerView.smoothScrollToPosition(0)
    }

    override fun onDestroy() {
        scope.cancel()
        positionVM.onDestroy()
        modeAnimator?.cancel()
        chartCell?.onDestroy()
        infoCell?.onDestroy()
        recyclerView.removeOnScrollListener(scrollListener)
        recyclerView.adapter = null
        recyclerView.layoutManager = null
        super.onDestroy()
    }

    override fun positionUpdated() {
        updateTitle()
        updateMode()
        updateAvailability()
        chartCell?.title = chartTitle
        reloadRows()
    }

    /** Moves between the market and the position layouts, like the token screen's balance mode. */
    private fun updateMode() {
        val marketMode = isMarketMode
        val previousMode = shownMarketMode
        if (previousMode == marketMode) return
        shownMarketMode = marketMode
        modeAnimator?.cancel()
        val target = if (marketMode) 1f else 0f
        if (previousMode == null ||
            !view.isLaidOut ||
            !WGlobalStorage.getAreAnimationsActive()
        ) {
            updateButtons()
            chartCell?.iconProgress = target
            return
        }
        val startIconProgress = chartCell?.iconProgress ?: (1f - target)
        var areButtonsSwapped = false
        modeAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = AnimationConstants.QUICK_ANIMATION
            interpolator = CubicBezierInterpolator.EASE_BOTH
            addUpdateListener {
                val fraction = it.animatedValue as Float
                chartCell?.iconProgress =
                    startIconProgress + (target - startIconProgress) * fraction
                buttonsView.alpha = abs(1f - fraction * 2f)
                if (fraction >= 0.5f && !areButtonsSwapped) {
                    areButtonsSwapped = true
                    updateButtons()
                }
            }
            doOnEnd {
                if (modeAnimator === it) modeAnimator = null
                buttonsView.alpha = 1f
                if (!areButtonsSwapped) updateButtons()
                chartCell?.iconProgress = if (isMarketMode) 1f else 0f
            }
            start()
        }
    }

    /**
     * Inserts and removes rows individually so the list animates when the layout changes; rows that
     * stay are updated in place, as TokenVC updates its cells, so no change animation runs.
     */
    private fun reloadRows() {
        val oldRows = displayedRows
        val newRows = rows
        displayedRows = newRows
        if (oldRows.isEmpty() || newRows.isEmpty() || !view.isLaidOut) {
            rvAdapter.reloadData()
            return
        }
        // A banner inserted above the first row would otherwise stay above the viewport
        val isAtTop = !recyclerView.canScrollVertically(-1)
        DiffUtil.calculateDiff(
            object : DiffUtil.Callback() {
                override fun getOldListSize() = oldRows.size
                override fun getNewListSize() = newRows.size
                override fun areItemsTheSame(oldPos: Int, newPos: Int) =
                    oldRows[oldPos] == newRows[newPos]

                override fun areContentsTheSame(oldPos: Int, newPos: Int) = true
            },
            false
        ).dispatchUpdatesTo(WRecyclerViewAdapter.OffsetUpdateCallback(rvAdapter, 0))
        if (isAtTop) recyclerView.scrollToPosition(0)
        rvAdapter.updateVisibleCells()
    }

    /** No position is open in this market, so the screen shows the market and offers to open one. */
    private val isMarketMode: Boolean
        get() = positionVM.position == null

    private val longTitle by lazy { sideTitle(R.drawable.ic_futures_long, "Long") }
    private val shortTitle by lazy { sideTitle(R.drawable.ic_futures_short, "Short") }

    private fun sideTitle(icon: Int, title: String): CharSequence {
        val text = LocaleController.getString(title)
        val drawable = context.getDrawableCompat(icon)?.mutate() ?: return text
        drawable.setTint(WColor.TextOnTint.color)
        drawable.setBounds(0, 0, SIDE_ICON_SIZE.dp, SIDE_ICON_SIZE.dp)
        return SpannableStringBuilder()
            .append(
                " ",
                VerticalImageSpan(drawable, startPadding = 0, endPadding = 6.dp),
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            .append(text)
    }

    private fun updateButtons() {
        val sideInset = if (isMarketMode) SIDE_BUTTONS_EXTRA_INSET.dp else 0
        buttonsView.setPaddingRelative(sideInset, 0, sideInset, 0)
        if (isMarketMode) {
            editButton.type = WButton.Type.PRIMARY
            editButton.customTint = WColor.Buy.color
            editButton.text = longTitle
            closeButton.customTint = WColor.Sell.color
            closeButton.text = shortTitle
        } else {
            editButton.type = WButton.Type.SECONDARY_WITH_BACKGROUND
            editButton.customTint = null
            editButton.text = LocaleController.getString("Edit Position")
            closeButton.customTint = null
            closeButton.text = LocaleController.getString("Close Position")
        }
    }

    private fun updateAvailability() {
        val restriction = walletRestriction
        val showsWalletBanner = isMarketMode && restriction != null && positionVM.asset != null
        val isAssetUnavailable = isMarketMode && !showsWalletBanner &&
            positionVM.asset?.isTradingUnavailable == true
        // No wallet can trade past the region's limit, so it applies whichever wallet is shown
        val region = ConfigStore.perpsRegionAccess
        val regionAllowsEdit = showsWalletBanner || region.allowsEntry
        val regionAllowsClose = showsWalletBanner ||
            if (isMarketMode) region.allowsEntry else region.allowsClose
        val notice = when {
            isAssetUnavailable -> LocaleController.getString(
                positionVM.asset?.tradingAvailability?.reason ?: "PerpsTradingUnavailable"
            )

            !regionAllowsEdit -> region.refusalCode?.let(LocaleController::getString)

            else -> null
        }
        val needsInsetsUpdate = walletBanner.isGone == showsWalletBanner
        if (restriction != null) walletBanner.configure(restriction)
        walletBanner.isGone = !showsWalletBanner
        buttonsView.visibility = when {
            showsWalletBanner -> View.GONE
            positionVM.asset == null -> View.INVISIBLE
            else -> View.VISIBLE
        }
        editButton.isEnabled = !isAssetUnavailable && regionAllowsEdit
        closeButton.isEnabled = !isAssetUnavailable && regionAllowsClose
        if (notice != null) noticeHint.configure(title = "", message = notice, actionTitle = "")
        noticeView.isGone = notice == null
        if (needsInsetsUpdate) {
            insetsUpdated()
        }
    }

    /** An unsettled order blocks another, so its status opens in place of a new review. */
    private fun presentPendingOperation(assetId: String? = null, kind: String? = null): Boolean {
        val accountId = displayedAccount.accountId ?: return false
        val operation = PerpsStore.pendingOperation(accountId, assetId, kind) ?: return false
        if (DEBUG_MODE) {
            presentFuturesOperation(operation)
        } else {
            val actions = operationActions?.takeIf { it.accountId == accountId }
                ?: FuturesOperationActions(this, accountId, scope).also { operationActions = it }
            showFuturesOperationAlert(operation, actions)
        }
        return true
    }

    /** Returns `false` after offering a trading wallet, as the shown one can't sign orders. */
    private fun ensureTradingWallet(onSwitched: () -> Unit = {}): Boolean {
        if (isSwitchingTradingWallet) return false
        if (PerpsStore.canTrade(AccountStore.accountById(displayedAccount.accountId))) return true
        if (displayedAccount.isPushedTemporary) {
            showAlert(
                null,
                LocaleController.getString("Action is not possible on a view-only wallet.")
            )
            return false
        }
        chooseTradingWallet(onSwitched)
        return false
    }

    private fun chooseTradingWallet(onSwitched: () -> Unit = {}) {
        if (isSwitchingTradingWallet) return
        presentInNavigation(
            FuturesWalletPickerVC(context, onAddWallet = { addWalletNavigation = it }) {
                switchAccount(it, onSwitched)
            }
        )
    }

    private fun switchAccount(account: MAccount, onSwitched: () -> Unit) {
        if (isSwitchingTradingWallet) return
        isSwitchingTradingWallet = true
        val previousAccount = marketAccount
        // Set first, so the tabs don't pop this screen on the account change
        marketAccount = DisplayedAccount(account.accountId, isPushedTemporary = false)
        WalletCore.ensureAccountActivated(
            account.accountId,
            onFailure = {
                view.post {
                    marketAccount = previousAccount
                    isSwitchingTradingWallet = false
                }
            }
        ) {
            view.post {
                isSwitchingTradingWallet = false
                bindTradingWallet(account.accountId)
                if (isMarketMode) onSwitched()
            }
        }
    }

    private fun bindTradingWallet(accountId: String) {
        marketAccount = DisplayedAccount(accountId, isPushedTemporary = false)
        positionVM.switchAccount(accountId)
    }

    private fun openNewPosition(side: MApiPerpsSide) {
        val asset = positionVM.asset?.takeIf { it.context?.markPx != null } ?: return
        if (presentPendingOperation(asset.id, PERPS_QUOTE_OPEN)) return
        val window = window ?: return
        val navVC = marginNavigationController(window)
        navVC.setRoot(FuturesOpenPositionVC(context, asset, side, positionVM.displayName))
        window.present(navVC)
    }

    override fun priceDataUpdated() {
        configureChartCell()
    }

    override fun chartAnnotationsUpdated() {
        chartCell?.annotations = positionVM.chartAnnotations
    }

    private val chartTitle: String
        get() = if (isMarketMode) {
            LocaleController.getString("Price")
        } else {
            LocaleController.getStringWithKeyValues(
                "\$perps_asset_price",
                listOf("%asset%" to positionVM.displayName)
            )
        }

    private fun openEditPosition() {
        val position = positionVM.position?.takeIf { it.asset != null && it.markPrice != null }
            ?: return
        if (presentPendingOperation()) return
        val window = window ?: return
        val navVC = marginNavigationController(window)
        navVC.setRoot(FuturesEditPositionVC(context, position, positionVM.displayName))
        window.present(navVC)
    }

    private fun marginNavigationController(window: WWindow) = object : WNavigationController(
        window,
        PresentationConfig.PreferredFullScreen
    ) {
        override val centeredWindowMinHeight: Int
            get() = FuturesEditPositionView.centeredWindowMinHeight
    }

    // On tablets this screen sits in a navigation inside the tabs container, which is then the window's top
    private fun isOnTop(): Boolean {
        if (navigationController?.viewControllers?.lastOrNull() !== this) return false
        val top = window?.topViewController ?: return false
        return top === this || top is ITabsVC
    }

    private fun openClosePosition() {
        if (closeButton.isLoading) return
        val position = positionVM.position ?: return
        if (presentPendingOperation(position.asset?.id, PERPS_QUOTE_CLOSE)) return
        closeButton.isLoading = true
        positionVM.prepareClose { result ->
            closeButton.isLoading = false
            // Skipped if the user left this screen meanwhile
            if (isDisappeared || !isOnTop()) return@prepareClose
            val quote = result.quote
            if (quote == null || FuturesPositionChange.of(quote) == null) {
                showAlert(
                    LocaleController.getString("Error"),
                    futuresErrorText(result.error.orEmpty())
                )
                return@prepareClose
            }
            val assetId = position.asset?.id ?: return@prepareClose
            val accountId = displayedAccount.accountId ?: return@prepareClose
            presentInNavigation(
                FuturesModifyReviewVC(
                    context,
                    accountId,
                    position,
                    positionVM.displayName,
                    quote,
                    positionVM.closeDraft(position, assetId)
                )
            )
        }
    }

    private fun updateTitle() {
        val position = positionVM.position ?: run {
            navigationBar?.setTitleView(null, animated = false)
            setNavTitle(
                LocaleController.getStringWithKeyValues(
                    "\$perps_market_title",
                    listOf("%asset%" to positionVM.displayName)
                ),
                animated = false
            )
            return
        }
        val sideText = "${position.leverage}x ${position.side.title}"
        val title = if (LocaleController.isRTL) {
            "\u200F${position.symbol} \u2068$sideText\u2069"
        } else {
            "${position.symbol} $sideText"
        }
        setNavTitle(title, animated = false)
        symbolLabel.text = position.symbol
        symbolLabel.setTextColor(WColor.PrimaryText.color)
        leverageLabel.text = if (LocaleController.isRTL) "\u2068$sideText\u2069" else sideText
        val sideColor = if (position.side == MApiPerpsSide.LONG) {
            WColor.Green.color
        } else {
            WColor.Red.color
        }
        leverageLabel.setTextColor(sideColor)
        leverageLabel.setBackgroundColor(sideColor.colorWithAlpha(38), 12f.dp)
        positionTitleView.contentDescription = title
        navigationBar?.setCenteredTitleView(positionTitleView, animated = false)
    }

    private val replayOnboarding
        get() = PerpsStore.onboarding?.takeIf { it.stories.isNotEmpty() }

    private val marketAssetId get() = positionVM.position?.assetId ?: positionVM.asset?.id

    private val orderFailure
        get() = marketAssetId?.let {
            FuturesOrderFeedback.get(window)?.failureFor(positionVM.accountId, it)
        }

    private val pendingDepositAmount
        get() = PerpsStore.pendingOperation(positionVM.accountId)
            ?.takeIf { it.assetId == marketAssetId }
            ?.takeUnless { FuturesOrderFeedback.get(window)?.hidesBanner(it) == true }
            ?.pendingDepositAmount

    private val rows: List<WCell.Type>
        get() {
            val onboardingRow = ONBOARDING_CELL.takeIf {
                (!isMarketMode || walletRestriction == null) && replayOnboarding != null
            }
            val feedbackRow = when {
                pendingDepositAmount != null -> ADDING_BANNER_CELL
                orderFailure != null -> ORDER_FAILURE_CELL
                else -> null
            }
            if (isMarketMode) {
                if (positionVM.asset == null) return emptyList()
                return listOfNotNull(
                    feedbackRow,
                    CHART_CELL.takeIf { positionVM.chartToken != null },
                    INFO_CELL,
                    ACTIVITY_CELL.takeIf { positionVM.activities.isNotEmpty() },
                    onboardingRow
                )
            }
            return listOfNotNull(
                HEADER_CELL,
                feedbackRow,
                DETAILS_CELL,
                CHART_CELL.takeIf { positionVM.chartToken != null },
                INFO_CELL.takeIf {
                    positionVM.position?.asset != null || positionVM.description != null
                },
                ACTIVITY_CELL.takeIf { positionVM.activities.isNotEmpty() },
                onboardingRow
            )
        }

    override fun recyclerViewNumberOfSections(rv: RecyclerView): Int = 1

    override fun recyclerViewNumberOfItems(rv: RecyclerView, section: Int): Int = displayedRows.size

    override fun recyclerViewCellItemId(rv: RecyclerView, indexPath: IndexPath): String =
        displayedRows[indexPath.row].value.toString()

    override fun recyclerViewCellType(rv: RecyclerView, indexPath: IndexPath): WCell.Type =
        displayedRows[indexPath.row]

    override fun recyclerViewCellView(rv: RecyclerView, cellType: WCell.Type): WCell =
        when (cellType) {
            HEADER_CELL -> FuturesPositionHeaderCell(context)

            ADDING_BANNER_CELL -> FuturesTransferBannerCell(context)

            ORDER_FAILURE_CELL -> FuturesOperationStatusCell(context) {
                orderFailure?.let { operation ->
                    showAlert(
                        FuturesOrderFeedback.label(operation, FuturesOrderFeedback.Stage.FAILURE),
                        futuresErrorText(operation.error.orEmpty()),
                        buttonPressed = {
                            FuturesOrderFeedback.get(window)?.dismissFailure(operation)
                        }
                    )
                }
            }

            DETAILS_CELL -> FuturesPositionDetailsCell(context) { title, text ->
                showAlert(title, text)
            }

            CHART_CELL -> chartCell ?: TokenChartCell(
                recyclerView,
                activePeriod = positionVM.selectedPeriod,
                onSelectedPeriodChanged = { positionVM.selectedPeriod = it },
                onAnalyze = null,
                onHeightChange = null,
                title = chartTitle,
                isExpandedByDefault = true,
                isPricedInUsd = true
            ).also {
                it.iconProgress = if (isMarketMode) 1f else 0f
                chartCell = it
            }

            INFO_CELL -> infoCell ?: FuturesPositionInfoCell(context) { title, text ->
                showAlert(title, text)
            }.also { infoCell = it }

            ONBOARDING_CELL -> FuturesMarketOnboardingCell(context) {
                val window = window ?: return@FuturesMarketOnboardingCell
                val onboarding = replayOnboarding ?: return@FuturesMarketOnboardingCell
                FuturesOnboarding.makeStoriesView(window, onboarding).present()
            }.also {
                // Stories opened from here start with their media on disk, as from Futures home
                replayOnboarding?.let { onboarding ->
                    FuturesStoryMediaCache.prefetch(context, onboarding.stories) {}
                }
            }

            else -> FuturesActivityCell(context, ::presentFuturesActivity) {
                presentAllFuturesActivities(coin)
            }
        }

    override fun recyclerViewConfigureCell(
        rv: RecyclerView,
        cellHolder: WCell.Holder,
        indexPath: IndexPath
    ) {
        val position = positionVM.position
        when (val cell = cellHolder.cell) {
            is FuturesPositionHeaderCell -> position?.let(cell::configure)

            is FuturesTransferBannerCell -> pendingDepositAmount?.let(cell::configureDeposit)

            is FuturesOperationStatusCell -> orderFailure?.let(cell::configure)

            is FuturesPositionDetailsCell -> position?.let(cell::configure)

            is TokenChartCell -> {
                cell.insetLikeTokenScreen()
                configureChartCell()
            }

            is FuturesPositionInfoCell -> cell.configure(
                positionVM.asset,
                positionVM.description,
                isCollapsible = !isMarketMode
            )

            is FuturesMarketOnboardingCell -> cell.configure()

            is FuturesActivityCell -> cell.configure(
                positionVM.activities,
                bottomSpacing = if (ONBOARDING_CELL in displayedRows) ViewConstants.GAP else 0,
                showsAll = positionVM.hasMoreActivities,
                animatesChanges = WGlobalStorage.getAreAnimationsActive()
            )
        }
    }

    /**
     * The cell sizes its chart and loading indicator from its own width, so it is inset by margins
     * as TokenVC's list insets it, not by padding inside it.
     */
    private fun TokenChartCell.insetLikeTokenScreen() {
        val inset = ViewConstants.HORIZONTAL_PADDINGS.dp
        val params = layoutParams as? ViewGroup.MarginLayoutParams ?: return
        if (params.marginStart == inset && params.marginEnd == inset) return
        params.marginStart = inset
        params.marginEnd = inset
        layoutParams = params
    }

    private fun configureChartCell() {
        val token = positionVM.chartToken ?: return
        chartCell?.configure(token, positionVM.historyData, positionVM.selectedPeriod)
        chartCell?.annotations = positionVM.chartAnnotations
    }

    private companion object {
        const val SIDE_ICON_SIZE = 20
        val HEADER_CELL = WCell.Type(1)
        val DETAILS_CELL = WCell.Type(2)
        val CHART_CELL = WCell.Type(3)
        val INFO_CELL = WCell.Type(4)
        val ACTIVITY_CELL = WCell.Type(5)
        val ONBOARDING_CELL = WCell.Type(6)
        val ADDING_BANNER_CELL = WCell.Type(7)
        val ORDER_FAILURE_CELL = WCell.Type(8)

        const val BUTTON_HEIGHT = 50
        const val BUTTONS_SPACING = 12f
        const val BUTTONS_HORIZONTAL_MARGIN = 16f
        const val SIDE_BUTTONS_EXTRA_INSET = 4
        const val BUTTONS_BOTTOM_MARGIN = 16
        const val NOTICE_BOTTOM_PADDING = 12

        // The share of the alert color in the notice, as iOS tints it
        const val NOTICE_TINT = 0.12f
    }
}
