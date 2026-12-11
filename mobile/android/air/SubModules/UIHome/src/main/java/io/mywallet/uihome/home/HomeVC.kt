package io.mywallet.uihome.home

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.RectF
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.URLUtil
import android.widget.FrameLayout
import android.widget.Toast
import androidx.core.animation.doOnEnd
import androidx.core.view.doOnPreDraw
import androidx.core.view.isGone
import androidx.core.view.isInvisible
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import androidx.lifecycle.ViewModelProvider
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.sqscan.screen.QrScannerDialog
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.base.ISortableView
import io.mywallet.app_air.uicomponents.base.WActionBar.TitleAnimationMode
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewControllerWithModelStore
import io.mywallet.app_air.uicomponents.base.executeWithLowPriority
import io.mywallet.app_air.uicomponents.commonViews.HeaderActionsView
import io.mywallet.app_air.uicomponents.commonViews.IHeaderActionsView
import io.mywallet.app_air.uicomponents.commonViews.ReversedCornerView
import io.mywallet.app_air.uicomponents.commonViews.TabletHeaderActionsView
import io.mywallet.app_air.uicomponents.commonViews.UpdateStatusView
import io.mywallet.app_air.uicomponents.commonViews.cells.HeaderSpaceCell
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.CubicBezierInterpolator
import io.mywallet.app_air.uicomponents.helpers.DirectionalTouchHandler
import io.mywallet.app_air.uicomponents.helpers.HomeToolbarActions
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WFrameLayout
import io.mywallet.app_air.uicomponents.widgets.WProtectedView
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.fadeIn
import io.mywallet.app_air.uireceive.ReceiveVC
import io.mywallet.app_air.uisend.send.MultisendLauncher
import io.mywallet.app_air.uisend.send.SellWithCardLauncher
import io.mywallet.app_air.uisend.send.SendVC
import io.mywallet.app_air.uistake.earn.EarnRootVC
import io.mywallet.app_air.uistake.earn.EarnViewModel
import io.mywallet.app_air.uistake.earn.EarnViewModelFactory
import io.mywallet.app_air.uistake.staking.StakingVC
import io.mywallet.app_air.uistake.staking.StakingViewModel
import io.mywallet.app_air.uiswap.BuyWithCardLauncher
import io.mywallet.app_air.uiswap.screens.cex.SwapSendAddressOutputVC
import io.mywallet.app_air.uiswap.screens.swap.SwapVC
import io.mywallet.app_air.uitonconnect.TonConnectController
import io.mywallet.app_air.uitransaction.viewControllers.transaction.TransactionVC
import io.mywallet.app_air.uiwalletconnectpay.WalletConnectPayController
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.toBigInteger
import io.mywallet.app_air.walletcontext.DeeplinkOpenSource
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MToolbarConfiguration
import io.mywallet.app_air.walletcontext.models.MToolbarItem
import io.mywallet.app_air.walletcontext.models.MWalletSettingsViewMode
import io.mywallet.app_air.walletcontext.utils.AnimUtils.Companion.lerp
import io.mywallet.app_air.walletcore.MYCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MScreenMode
import io.mywallet.app_air.walletcore.models.SwapType
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiPromotion
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.NftStore
import io.mywallet.app_air.walletcore.stores.RestrictedFeature
import io.mywallet.uihome.home.views.ActivityListView
import io.mywallet.uihome.home.views.header.HomeHeaderView
import io.mywallet.uihome.home.views.header.StickyHeaderView
import io.mywallet.uihome.home.views.header.StickyHeaderView.Mode
import io.mywallet.uihome.tabletTabs.TabletTabsVC
import io.mywallet.uihome.tabs.BaseTabsVC
import io.mywallet.uihome.tabs.PhoneTabsVC
import io.mywallet.uihome.tabs.views.HomeSearchField
import io.mywallet.uihome.walletsTabs.WalletsTabsVC
import java.lang.ref.WeakReference
import kotlin.math.abs
import kotlin.math.absoluteValue
import kotlin.math.min
import kotlin.math.roundToInt

class HomeVC(context: Context, private val mode: MScreenMode) :
    WViewControllerWithModelStore(context),
    HomeVM.Delegate,
    ActivityListView.DataSource,
    ActivityListView.Delegate,
    WThemedView,
    WProtectedView,
    ISortableView {
    companion object {
        private const val TOP_TABS_CARD_OFFSET = 7
        private const val WIDE_HOME_TOP_GAP_REDUCTION = 10

        /** The row under the card takes drops while it shows at least this much, as it fades with the header */
        private const val CARD_ROW_SHOWN_ALPHA = 0.5f

        private val TOP_TABS_BLUR_OFFSET =
            PhoneTabsVC.TOP_TABS_TOP_MARGIN + PhoneTabsVC.TOP_TABS_BOTTOM_EDGE + 4
    }

    @Suppress("PropertyName")
    override val TAG = "Home"

    private val px92 = 92.dp

    override val isWideHome: Boolean
        get() = window?.isWideLayout == true

    private var appliedWideHome: Boolean? = null
    private var restoreScrollOnAppear = false
    private val hasTopTabs = mode == MScreenMode.Default

    override fun wideLayoutChanged() {
        infoBannerPlacementChanged()
        val nowWide = isWideHome
        if (appliedWideHome == nowWide) return
        appliedWideHome = nowWide
        syncTopOverlayMode()

        swapActionsView(nowWide)
        if (nowWide) {
            (phoneHeaderView.parent as? ViewGroup)?.removeView(phoneHeaderView)
            stickyHeaderView.updateStatusView.setAppearance(
                isShowing = false,
                animated = false
            )
            stickyHeaderView.update(stickyHeaderViewMode, null, false)
            allActivityListViews.forEach {
                it.recyclerView.removeOverScroll()
            }
        } else {
            if (phoneHeaderView.parent != view) {
                (phoneHeaderView.parent as? ViewGroup)?.removeView(phoneHeaderView)
                view.addView(phoneHeaderView, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            }
            phoneHeaderView.doOnPreDraw { restorePhoneHeaderState() }
            applyHeaderCards(false)
            updateBalance(false)
            updateAccountName(homeVM.showingAccount?.name ?: "")
            stickyHeaderView.update(
                stickyHeaderViewMode,
                UpdateStatusView.State.Updated(homeVM.showingAccount?.name ?: ""),
                false
            )
        }
        allActivityListViews.forEach {
            it.onWideLayoutChanged()
        }
        if (!nowWide) {
            moveActionsViewToCell()
            sortViews()
        }
        rvMode = if (nowWide) recyclerViewModeValue() else phoneHeaderView.mode
        if (!nowWide) {
            allActivityListViews.forEach { it.updateHeaderHeights() }
        }
    }

    private fun restorePhoneHeaderState() {
        if (window?.isConfiguring == true) {
            phoneHeaderView.post { restorePhoneHeaderState() }
            return
        }
        val verticalOffset = currentActivityListView.recyclerView.computeVerticalScrollOffset()
        updateScroll(verticalOffset, null, false)
        if (rvMode != phoneHeaderView.mode) {
            headerModeChanged()
        } else {
            allActivityListViews.forEach {
                it.updateHeaderHeights()
                if (phoneHeaderView.mode == HomeHeaderView.Mode.Collapsed) {
                    it.recyclerView.setupOverScroll()
                    it.recyclerView.setMaxOverscrollOffset(
                        if (phoneHeaderView.canExpandForHeight) phoneHeaderView.diffPx else 0f
                    )
                }
            }
        }
        currentActivityListView.scrollEnded()
    }

    private fun swapActionsView(wide: Boolean) {
        _actionsView?.onDestroy()
        _actionsView?.let { (it.asCell.parent as? ViewGroup)?.removeView(it.asCell) }
        _actionsView = null
        if (!wide) {
            updateCardActions(headerView.centerAccount ?: homeVM.showingAccount)
            updateActionsAlpha()
        }
    }

    override val shouldDisplayTopBar = false
    override val shouldDisplayBottomBar: Boolean
        get() {
            return window?.isWideLayout == true || mode is MScreenMode.SingleWallet
        }

    override val isSwipeBackAllowed = false
    override val isEdgeSwipeBackAllowed = mode is MScreenMode.SingleWallet

    override val displayedAccount: DisplayedAccount
        get() {
            return DisplayedAccount(
                homeVM.showingAccount?.accountId,
                mode is MScreenMode.SingleWallet
            )
        }
    // override val shouldMonitorFrames = true

    private data class InfoBanners(
        val promotions: List<ApiPromotion>,
        val onAction: (ApiPromotion) -> Unit,
        val onDismiss: (ApiPromotion) -> Unit
    )

    private val infoBannersByAccount = mutableMapOf<String, InfoBanners>()
    override fun infoBannersUpdated(accountId: String, promotions: List<ApiPromotion>) {
        setInfoBanners(
            accountId,
            promotions,
            onAction = { promotion ->
                window?.let {
                    presentHomeInfoBannerAction(
                        it,
                        promotion,
                        accountId,
                        homeVM.isGeneralDataAvailable
                    )
                }
            },
            onDismiss = { promotion -> homeVM.dismissInfoBanner(accountId, promotion.id) }
        )
    }

    fun setInfoBanners(
        accountId: String,
        promotions: List<ApiPromotion>,
        onAction: (ApiPromotion) -> Unit,
        onDismiss: (ApiPromotion) -> Unit
    ) {
        val banners = promotions.filter {
            it.infoBanner != null && (it.kind == "infoBanner" || it.kind == "foreignStaking")
        }
            .distinctBy { it.id }
        if (banners.isEmpty()) {
            infoBannersByAccount.remove(accountId)
        } else {
            infoBannersByAccount[accountId] = InfoBanners(banners, onAction, onDismiss)
        }
        allActivityListViews.filter { it.showingAccountId == accountId }
            .forEach { it.infoBannersUpdated() }
    }

    // The banners float above the phone toolbar instead while Wallet is not the first tab
    private val isInfoBannerFloating: Boolean
        get() = hasTopTabs &&
            (navigationController?.tabBarController as? BaseTabsVC)?.floatsHomePromotions == true

    override fun activityListInfoBanners(accountId: String): List<ApiPromotion> {
        if (isInfoBannerFloating) return emptyList()
        return infoBannersByAccount[accountId]?.promotions.orEmpty()
    }

    // The banners moved between the list and the toolbar. They reload, as the floating ones may have been
    // dismissed meanwhile.
    internal fun infoBannerPlacementChanged() {
        allActivityListViews.mapNotNull {
            it.showingAccountId
        }.distinct().forEach(homeVM::loadInfoBanners)
        allActivityListViews.forEach { it.infoBannersUpdated() }
    }

    override fun onInfoBannerAction(accountId: String, promotion: ApiPromotion) {
        val banners = infoBannersByAccount[accountId] ?: return
        if (banners.promotions.firstOrNull()?.id != promotion.id) return
        banners.onAction(promotion)
    }

    override fun onInfoBannerDismiss(accountId: String, promotion: ApiPromotion) {
        val banners = infoBannersByAccount[accountId] ?: return
        if (banners.promotions.firstOrNull()?.id != promotion.id) return
        setInfoBanners(
            accountId,
            banners.promotions.filter { it.id != promotion.id },
            banners.onAction,
            banners.onDismiss
        )
        banners.onDismiss(promotion)
    }

    private val homeVM by lazy {
        HomeVM(mode, this)
    }

    private var rvMode = HomeHeaderView.DEFAULT_MODE

    private val earnToncoinViewModel by lazy {
        ViewModelProvider(
            window!!,
            EarnViewModelFactory(TONCOIN_TOKEN_ID)
        )[EarnViewModel.alias(TONCOIN_TOKEN_ID), EarnViewModel::class.java]
    }
    private val earnMycoinViewModel by lazy {
        ViewModelProvider(
            window!!,
            EarnViewModelFactory(MYCOIN_TOKEN_ID)
        )[EarnViewModel.alias(MYCOIN_TOKEN_ID), EarnViewModel::class.java]
    }

    private val walletConnectPayController by lazy {
        WalletConnectPayController(window!!)
    }

    private fun isSellAllowed(): Boolean = homeVM.showingAccount?.supportsSellOnCard == true &&
        !ConfigStore.isRestricted(RestrictedFeature.OFF_RAMP)

    private var prevActivityListView =
        ActivityListView(
            context,
            WeakReference(this),
            WeakReference(this)
        ).apply {
            isGone = true
        }
    private var currentActivityListView =
        ActivityListView(
            context,
            WeakReference(this),
            WeakReference(this)
        )
    private var nextActivityListView =
        ActivityListView(
            context,
            WeakReference(this),
            WeakReference(this)
        ).apply {
            isGone = true
        }
    private val allActivityListViews =
        listOf(prevActivityListView, currentActivityListView, nextActivityListView)

    private var areAnimationsSuspended = false

    fun setAnimationsSuspended(suspended: Boolean) {
        if (areAnimationsSuspended == suspended) return
        areAnimationsSuspended = suspended
        if (isViewConfigured) phoneHeaderView.setEffectsSuspended(suspended)
        panelHeaderView?.setEffectsSuspended(suspended)
        allActivityListViews.forEach { it.areAnimationsSuspendedByOwner = suspended }
        if (suspended) {
            if (swipeItemsOffset == 0) {
                listOf(prevActivityListView, nextActivityListView).forEach {
                    if (it.isInvisible) it.isGone = true
                }
            }
        } else {
            showOffscreenPagesWhenIdle()
        }
    }

    // While Home is being revealed an off-screen page skips layout until it is shown.
    private fun hideOffscreenPage(page: ActivityListView<HomeVC>) {
        if (areAnimationsSuspended) page.isGone = true else page.isInvisible = true
    }

    private fun showOffscreenPagesWhenIdle() {
        executeWithLowPriority {
            if (isDestroyed || areAnimationsSuspended) return@executeWithLowPriority
            allActivityListViews.forEach { if (it.isGone) it.isInvisible = true }
        }
    }

    private val activityListViewsContainer = object : WFrameLayout(context) {
        override fun onVisibilityAggregated(isVisible: Boolean) {
            super.onVisibilityAggregated(isVisible)
            if (isVisible) {
                post {
                    scheduleInitialContentRenderCallback()
                }
            }
        }
    }.apply {
        addView(prevActivityListView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        addView(currentActivityListView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        addView(nextActivityListView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    }

    private var initialContentRenderCallback: (() -> Unit)? = null

    private val headerCell: HeaderSpaceCell
        get() {
            return currentActivityListView.headerCell
        }
    private val actionsCell: WCell
        get() {
            return currentActivityListView.actionsCell
        }
    private var swipeItemsOffset = 0
    private var swipeFadeInPercent = 1f
    private var actionsLayoutFadeInPercent = 0f

    private val touchHandler by lazy {
        DirectionalTouchHandler(
            verticalView = activityListViewsContainer,
            horizontalView = phoneHeaderView,
            interceptedViews = listOf(),
            interceptedByVerticalScrollViews = listOf(),
            isDirectionalScrollAllowed = { isVertical, event ->
                isVertical || (event?.y ?: 0f) < activityListViewHeaderHeight()
            },
            horizontalScrollAngle = 70.0
        ).apply {
            onScrollDetected = { isVertical ->
                phoneHeaderView.releaseCardPress(cancelled = true)
                if (isVertical) {
                    moveHeaderViewToCell()
                } else {
                    phoneHeaderView.beginHorizontalScroll()
                    moveHeaderViewToParent()
                }
            }
            onScrollEnd = { wasVertical ->
                if (!wasVertical && phoneHeaderView.mode == HomeHeaderView.Mode.Expanded) {
                    moveHeaderViewToCell()
                }
            }
        }
    }
    override val view: ContainerView by lazy {
        object : ContainerView(WeakReference(this)) {
            private var isPassingToDirectionalTouchHandler = false
            override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
                if (ev.action == MotionEvent.ACTION_DOWN) {
                    isPassingToDirectionalTouchHandler =
                        phoneHeaderView.mode == HomeHeaderView.Mode.Expanded &&
                        ev.y < activityListViewHeaderHeight()
                    if (!isPassingToDirectionalTouchHandler) {
                        if (phoneHeaderView.mode ==
                            HomeHeaderView.Mode.Expanded
                        ) {
                            moveHeaderViewToCell()
                        }
                    }
                }
                val wasCardPlaying = phoneHeaderView.isCardPlaying
                val handled = if (isPassingToDirectionalTouchHandler && !wasCardPlaying) {
                    touchHandler.dispatchTouch(view, ev) ?: super.dispatchTouchEvent(ev)
                } else {
                    super.dispatchTouchEvent(ev)
                }
                if (ev.actionMasked == MotionEvent.ACTION_UP ||
                    ev.actionMasked == MotionEvent.ACTION_CANCEL
                ) {
                    if (wasCardPlaying) touchHandler.dispatchTouch(view, ev)
                    phoneHeaderView.releaseCardPress(
                        cancelled =
                            ev.actionMasked == MotionEvent.ACTION_CANCEL
                    )
                    phoneHeaderView.endHorizontalScroll()
                }
                return handled
            }
        }
    }

    private val stickyHeaderView = StickyHeaderView(context, mode) { onClick(it) }

    private val stickyHeaderViewMode: Mode
        get() {
            return when {
                isWideHome -> Mode.WideScreen
                phoneHeaderView.mode == HomeHeaderView.Mode.Expanded -> Mode.Expanded
                else -> Mode.Collapsed
            }
        }

    private var isHeaderActionModeActive = false
    private var isActionGradientExpanded = false

    private fun stickyHeaderTop(): Int {
        if (isWideHome) {
            // Centers the buttons on the search field.
            val searchCenterOffset = if (isRootTopGradientEnabled) {
                (TabletTabsVC.SEARCH_TOP_MARGIN + HomeSearchField.HEIGHT / 2).dp -
                    HomeHeaderView.navDefaultHeight / 2
            } else {
                0
            }
            return (window?.systemBars?.top ?: 0) + searchCenterOffset
        }
        if (!hasTopTabs || !isHeaderActionModeActive) {
            return navigationController?.getSystemBars()?.top ?: 0
        }
        val tabsCenteringOffset = PhoneTabsVC.TOP_TABS_TOP_MARGIN.dp +
            PhoneTabsVC.TOP_TABS_CENTERING_OFFSET.dp -
            (HomeHeaderView.navDefaultHeight - PhoneTabsVC.TOP_TABS_HEIGHT.dp) / 2
        return (window?.systemBars?.top ?: 0) + tabsCenteringOffset
    }

    private fun enterHeaderActionMode() {
        if (!hasTopTabs) return
        // The exit fade keeps the flag set until it completes; re-entering during that window must
        // still restore the expanded gradient and hide the tabs.
        if (isHeaderActionModeActive && isActionGradientExpanded) return
        isHeaderActionModeActive = true
        isActionGradientExpanded = true
        updateStickyHeaderTop()
        updateTopReversedCornerViewHeight(animated = true)
        animateWideActionBarSpace(1f)
        navigationController?.tabBarController?.hideTabBar()
    }

    private fun exitHeaderActionMode() {
        if (!isHeaderActionModeActive) return
        isActionGradientExpanded = false
        updateTopReversedCornerViewHeight(animated = true)
        animateWideActionBarSpace(0f)
        navigationController?.tabBarController?.showTabBar()
    }

    private var wideActionBarSpace = 0f
    private var wideActionBarSpaceAnimator: ValueAnimator? = null

    private fun animateWideActionBarSpace(target: Float) {
        wideActionBarSpaceAnimator?.cancel()
        wideActionBarSpaceAnimator = null
        if (!isWideHome || wideActionBarSpace == target) {
            wideActionBarSpace = target
            return
        }
        if (!WGlobalStorage.getAreAnimationsActive()) {
            wideActionBarSpace = target
            allActivityListViews.forEach { it.updateHeaderHeights() }
            return
        }
        wideActionBarSpaceAnimator = ValueAnimator.ofFloat(wideActionBarSpace, target).apply {
            duration = AnimationConstants.VERY_VERY_QUICK_ANIMATION
            interpolator = CubicBezierInterpolator.EASE_BOTH
            addUpdateListener { animator ->
                wideActionBarSpace = animator.animatedValue as Float
                allActivityListViews.forEach { it.updateHeaderHeights() }
            }
            start()
        }
    }

    private fun finishHeaderActionMode() {
        if (!isHeaderActionModeActive) return
        isHeaderActionModeActive = false
        updateStickyHeaderTop()
    }

    private fun updateStickyHeaderTop() {
        view.setConstraints {
            toTopPx(stickyHeaderView, stickyHeaderTop())
        }
    }

    var panelHeaderView: HomeHeaderView? = null
        set(value) {
            field = value
            value?.updateMintIconVisibility()
            value?.updatePromotion()
            if (areAnimationsSuspended) value?.setEffectsSuspended(true)
        }

    val overrideAccountIds: Array<String>?
        get() = (mode as? MScreenMode.SingleWallet)?.let { arrayOf(it.accountId) }

    val headerView: HomeHeaderView
        get() {
            return if (isWideHome) (panelHeaderView ?: phoneHeaderView) else phoneHeaderView
        }
    override val phoneHeaderView: HomeHeaderView by lazy {
        val v = HomeHeaderView(
            window!!,
            overrideAccountIds,
            stickyHeaderView.updateStatusView,
            onModeChange = { animated ->
                if (animated) {
                    currentActivityListView.recyclerView.setBounceBackSkipValue(
                        if (rvMode ==
                            phoneHeaderView.mode
                        ) {
                            0
                        } else {
                            phoneHeaderView.diffPx.toInt()
                        }
                    )
                } else {
                    headerModeChanged()
                }
                stickyHeaderView.update(
                    stickyHeaderViewMode,
                    stickyHeaderView.updateStatusView.state
                        ?.takeIf { it !is UpdateStatusView.State.Updated }
                        ?: UpdateStatusView.State.Updated(homeVM.showingAccount?.name ?: ""),
                    true
                )
            },
            onExpandPressed = {
                expand()
                allActivityListViews.forEach {
                    it.recyclerView.removeOverScroll()
                }
            },
            onHeaderPressed = {
                scrollToTop()
            },
            onHorizontalScrollListener = { progress, verticalOffset, actionsFadeInPercent ->
                applyHorizontalSwipe(progress, verticalOffset, actionsFadeInPercent)
            },
            wideHomeHeaderView = false,
            collapsedCardTopInsetOverride = {
                navigationController?.getSystemBars()?.top?.plus(
                    if (hasTopTabs) 0 else PhoneTabsVC.TOP_TABS_ROOT_INSET.dp
                )
            },
            collapsedCardWidthOverride = 40.5f.dp,
            collapsedCardTopOffsetOverride = 12f.dp,
            collapsedBalanceStyle = HomeHeaderView.CollapsedBalanceStyle(
                topOffset = 44f.dp,
                currencySize = 34f,
                primarySize = 40f,
                decimalsSize = 28f
            ),
            collapsedHeightExtra = 51.dp,
            scrollCollapsedContent = true,
            keepCollapsedCardVisibleForStatus = true,
            topInsetExtra = { TOP_TABS_CARD_OFFSET.dp }
        )
        v.canBeginCardPlay = {
            currentActivityListView.recyclerView.scrollState == RecyclerView.SCROLL_STATE_IDLE &&
                !touchHandler.isScrolling
        }
        v.apply {
            background = null
            onAccountScrollIdle = { moveHeaderViewToCell() }
            onLayoutRecalculated = {
                currentActivityListView.updateHeaderHeights()
                if (mode == HomeHeaderView.Mode.Collapsed) {
                    currentActivityListView.recyclerView.setMaxOverscrollOffset(
                        if (canExpandForHeight) diffPx else 0f
                    )
                }
            }
        }
    }

    private fun createActionsView(wide: Boolean): IHeaderActionsView {
        return if (wide) {
            TabletHeaderActionsView(
                context,
                TabletHeaderActionsView.headerTabs(context, true),
                onClick = {
                    if (currentActivityListView.skeletonVisible) return@TabletHeaderActionsView
                    onClick(HeaderActionsView.Identifier.valueOf(it.name))
                }
            ).apply {
                onHorizontalScroll = { updateTopBlurHorizontalPadding() }
            }
        } else {
            HeaderActionsView(
                context,
                HeaderActionsView.cardTabs(context, cardItems),
                onClick = {
                    if (currentActivityListView.skeletonVisible) return@HeaderActionsView
                    onClick(it)
                }
            ).apply {
                layoutItemCount = MToolbarConfiguration.MAX_CARD_ITEM_COUNT
                shouldWidenFewerItems = true
                setPadding(0, 0, 0, 16.dp)
                onItemHold = ::liftCardAction
            }
        }
    }

    private var _actionsView: IHeaderActionsView? = null
    private var actionsView: IHeaderActionsView
        get() = _actionsView ?: createActionsView(isWideHome).also {
            _actionsView = it
        }
        set(value) {
            _actionsView = value
        }
    private val actionsCellView: WCell get() = actionsView.asCell

    private fun openSellWithCard(tokenId: String) {
        if (!isSellAllowed()) return
        val activeAccount = headerView.centerAccount ?: homeVM.showingAccount ?: return
        SellWithCardLauncher.launch(
            caller = WeakReference(this),
            account = activeAccount,
            tokenId = tokenId,
            canOpen = ::isSellAllowed
        )
    }

    override fun onHeaderAction(identifier: HeaderActionsView.Identifier) {
        onClick(identifier)
    }

    private fun onClick(identifier: HeaderActionsView.Identifier) {
        val window = window ?: return
        when (identifier) {
            HeaderActionsView.Identifier.BACK -> {
                navigationController?.pop()
            }

            HeaderActionsView.Identifier.LOCK_APP -> {
                WalletContextManager.delegate?.get()?.lockScreen(startWithBiometrics = false)
            }

            HeaderActionsView.Identifier.TOGGLE_SENSITIVE_DATA_PROTECTION -> {
                WGlobalStorage.toggleSensitiveDataHidden()
            }

            HeaderActionsView.Identifier.BUY -> {
                val account = homeVM.showingAccount ?: return
                // Without a served chain, as after a config update, the launcher refuses on the first one
                val chain = account.onRampChain ?: account.firstChain ?: return
                BuyWithCardLauncher.launch(WeakReference(this), chain.name)
            }

            HeaderActionsView.Identifier.RECEIVE -> {
                val receiveVC = ReceiveVC.createIfAvailable(context) ?: return
                val navVC = WNavigationController(
                    window,
                    WNavigationController.PresentationConfig.PreferredFullScreen
                )
                navVC.setRoot(receiveVC)
                window.present(navVC)
            }

            HeaderActionsView.Identifier.SEND -> {
                val navVC = WNavigationController(
                    window,
                    WNavigationController.PresentationConfig.PreferredFullScreen
                )
                navVC.setRoot(SendVC(context))
                window.present(navVC)
            }

            HeaderActionsView.Identifier.SELL -> {
                openSellWithCard(TONCOIN_TOKEN_ID)
            }

            HeaderActionsView.Identifier.MULTISEND -> {
                MultisendLauncher.launch(this)
            }

            HeaderActionsView.Identifier.SWAP -> {
                val navVC = WNavigationController(
                    window,
                    WNavigationController.PresentationConfig.PreferredFullScreen
                )
                navVC.setRoot(SwapVC(context))
                window.present(navVC)
            }

            HeaderActionsView.Identifier.SCAN_QR -> {
                if (currentActivityListView.skeletonVisible) return
                QrScannerDialog.build(context) { qr ->
                    MBlockchain.chainForAddress(qr)?.let { blockchain ->
                        val navVC = WNavigationController(
                            window,
                            WNavigationController.PresentationConfig.PreferredFullScreen
                        )
                        navVC.setRoot(
                            SendVC(
                                context,
                                blockchain.nativeTokenId,
                                SendVC.InitialValues(
                                    address = qr
                                )
                            )
                        )
                        window.present(navVC)
                        return@build
                    }
                    val validDeeplink = WalletContextManager.delegate?.get()?.handleDeeplink(
                        qr,
                        DeeplinkOpenSource.QR_SCAN
                    )
                    if (validDeeplink == true) return@build
                    if (URLUtil.isValidUrl(qr)) {
                        TonConnectController.connectStart(qr)
                        return@build
                    }
                    Toast.makeText(
                        context,
                        LocaleController.getString("This QR Code is not supported"),
                        Toast.LENGTH_SHORT
                    ).show()
                }.show()
            }

            HeaderActionsView.Identifier.EARN -> {
                val canShowEarn =
                    homeVM.isGeneralDataAvailable || AccountStore.activeAccount?.isNew == true
                if (!canShowEarn) return

                val activeStakingTokenId = AccountStore.stakingData?.activeStakingTokenId()
                val navVC = WNavigationController(
                    window,
                    WNavigationController.PresentationConfig.PreferredFullScreen
                )
                if (activeStakingTokenId != null) {
                    navVC.setRoot(EarnRootVC(context, tokenId = activeStakingTokenId))
                } else {
                    navVC.setRoot(StakingVC(context, TONCOIN_TOKEN_ID, StakingViewModel.Mode.STAKE))
                }
                window.present(navVC)
            }

            HeaderActionsView.Identifier.SCROLL_TO_TOP -> {
                scrollToTop()
            }

            HeaderActionsView.Identifier.WALLET_SETTINGS -> {
                if (phoneHeaderView.mode == HomeHeaderView.Mode.Collapsed) return
                val navVC = WNavigationController(
                    window,
                    WNavigationController.PresentationConfig(
                        style = WNavigationController.PresentationStyle.BottomSheet
                    )
                )
                navVC.setRoot(
                    WalletsTabsVC(
                        context,
                        WGlobalStorage.getAccountSelectorViewMode() ?: MWalletSettingsViewMode.GRID
                    )
                )
                window.present(navVC)
            }

            HeaderActionsView.Identifier.WALLET_MENU -> {
                val account = headerView.centerAccount ?: homeVM.showingAccount ?: return
                WalletNameMenuHelper.present(
                    viewController = this,
                    anchor = stickyHeaderView.updateStatusView,
                    account = account,
                    onManageWallets = {
                        onClick(HeaderActionsView.Identifier.WALLET_SETTINGS)
                    }
                )
            }

            HeaderActionsView.Identifier.EDIT -> {
                // Wide-screen home-assets edit/reorder entry point (sticky header Edit button).
                startSorting()
            }

            else -> {
                throw Error()
            }
        }
    }

    override val topBlurView: View
        get() = topBlurReversedCornerView

    private val usesTopGradient: Boolean
        get() = (
            isRootTopGradientEnabled || (!hasTopTabs && !isWideHome) || (hasTopTabs && isWideHome)
            ) &&
            WGlobalStorage.isGradientNavigationBarActive()

    override fun onRootTopGradientModeChanged(enabled: Boolean) = syncTopOverlayMode()

    private fun syncTopOverlayMode() {
        if (topBlurReversedCornerView.isGradientMode == usesTopGradient) return
        topBlurReversedCornerView.setGradientMode(usesTopGradient)
        updateTopReversedCornerViewHeight()
    }

    private val topBlurReversedCornerView = ReversedCornerView(
        context,
        ReversedCornerView.Config(blurRootView = activityListViewsContainer)
    ).apply {
        isGone = true
    }

    override fun setupViews() {
        super.setupViews()
        val initialAccountId = when (mode) {
            MScreenMode.Default -> WGlobalStorage.getActiveAccountId()
            is MScreenMode.SingleWallet -> mode.accountId
        }
        initialAccountId?.let(NftStore::preloadCollections)

        view.addView(activityListViewsContainer, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        view.addView(
            topBlurReversedCornerView,
            ViewGroup.LayoutParams(
                MATCH_PARENT,
                topOverlayHeight()
            )
        )
        if (!isWideHome) {
            view.addView(phoneHeaderView, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
        view.addView(stickyHeaderView, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        view.setConstraints {
            toTopPx(stickyHeaderView, stickyHeaderTop())
            toCenterX(stickyHeaderView)
            toTop(topBlurReversedCornerView)
        }
        if (!isWideHome) sortViews()

        val fadesInOnItsOwn = mode != MScreenMode.Default || isWideHome
        if (fadesInOnItsOwn) view.alpha = 0f
        view.post {
            moveActionsViewToCell()
            if (fadesInOnItsOwn) view.fadeIn()
            if (isWideHome) {
                stickyHeaderView.update(Mode.WideScreen, null, false)
            } else {
                allActivityListViews.forEach {
                    it.recyclerView.setMaxOverscrollOffset(
                        if (phoneHeaderView.canExpandForHeight) phoneHeaderView.diffPx else 0f
                    )
                }
            }
        }

        if (areAnimationsSuspended) phoneHeaderView.setEffectsSuspended(true)

        WalletCore.doOnBridgeReady {
            homeVM.setupObservers()
            updateHeaderCards(false)
            updateBalance(false)
            configureAccountViews(shouldLoadNewWallets = true, skipSkeletonOnCache = false)
            showOffscreenPagesWhenIdle()
        }

        if (mode == MScreenMode.Default) {
            walletConnectPayController.onCreate()
        }

        updateTheme()
    }

    override fun viewWillAppear() {
        super.viewWillAppear()
        if (isWideHome) updateTopBlurHorizontalPadding()
        phoneHeaderView.viewWillAppear()
        syncTopOverlayMode()
        if (restoreScrollOnAppear) {
            restoreScrollOnAppear = false
            if (!isWideHome) {
                updateScroll(
                    currentActivityListView.recyclerView.computeVerticalScrollOffset(),
                    null,
                    false
                )
            }
        }
    }

    override fun viewWillDisappear() {
        super.viewWillDisappear()
        (navigationController?.tabBarController as? TabletTabsVC)?.setContentBottomBarPadding(null)
        restoreScrollOnAppear = !isWideHome &&
            currentActivityListView.recyclerView.scrollState != RecyclerView.SCROLL_STATE_IDLE
        phoneHeaderView.viewWillDisappear()
    }

    override fun didSetupViews() {
        super.didSetupViews()
        setBottomBlurSeparator(false)
    }

    private fun expand() {
        if (isWideHome) return
        if (phoneHeaderView.mode == HomeHeaderView.Mode.Expanded) return
        if (!phoneHeaderView.canExpandForHeight) return
        currentActivityListView.expandingProgrammatically = true
        topBlurReversedCornerView.isGone = true
        val overScroll = (
            phoneHeaderView.expandedContentHeight -
                phoneHeaderView.collapsedHeight
            ).toInt()
        currentActivityListView.recyclerView.scrollToOverScroll(overScroll)
        currentActivityListView.recyclerView.setBounceBackSkipValue(overScroll)
    }

    override fun onDestroy() {
        super.onDestroy()
        topOverlayHeightAnimator?.cancel()
        wideActionBarSpaceAnimator?.cancel()
        initialContentRenderCallback = null
        homeVM.destroy()
        infoBannersByAccount.clear()
        if (mode is MScreenMode.SingleWallet &&
            WGlobalStorage.temporaryAddedAccountIds.contains(mode.accountId)
        ) {
            homeVM.removeTemporaryAccount()
        }
        _actionsView?.onDestroy()
        phoneHeaderView.onDestroy()
        if (mode == MScreenMode.Default) {
            walletConnectPayController.onDestroy()
        }
        allActivityListViews.forEach {
            it.onDestroy()
        }
    }

    // Header view is moved to recycler-view cell, to keep over-scroll effect
    fun moveHeaderViewToCell() {
        if (isWideHome) return
        if (phoneHeaderView.parent != headerCell &&
            currentActivityListView.recyclerView.computeVerticalScrollOffset() == 0 &&
            phoneHeaderView.mode == HomeHeaderView.Mode.Expanded
        ) {
            phoneHeaderView.setReparenting(true)
            try {
                (phoneHeaderView.parent as? ViewGroup)?.removeView(phoneHeaderView)
                headerCell?.addView(phoneHeaderView)
                headerCell?.setConstraints {
                    toCenterX(phoneHeaderView, -ViewConstants.HORIZONTAL_PADDINGS.toFloat())
                }
            } finally {
                phoneHeaderView.setReparenting(false)
            }
        }
    }

    // Header view is moved to parent view, to cross-fade content without effecting header
    private fun moveHeaderViewToParent() {
        if (isWideHome) return
        if (phoneHeaderView.parent != view) {
            phoneHeaderView.setReparenting(true)
            try {
                (phoneHeaderView.parent as? ViewGroup)?.removeView(phoneHeaderView)
                view.addView(
                    phoneHeaderView,
                    ViewGroup.LayoutParams(
                        MATCH_PARENT,
                        headerCell?.height ?: WRAP_CONTENT
                    )
                )
                sortViews()
            } finally {
                phoneHeaderView.setReparenting(false)
            }
        }
    }

    // Header view is moved to recycler-view cell whenever user overscroll, to keep over-scroll effect
    private fun moveActionsViewToCell() {
        if (isWideHome || !activityListReserveActionsCell()) return
        updateCardActions(headerView.centerAccount ?: homeVM.showingAccount)
        view.clipChildren = true
        view.post {
            val actionsCellView = actionsCellView
            val actionsCell = actionsCell ?: return@post
            for (i in actionsCell.childCount - 1 downTo 0) {
                val child = actionsCell.getChildAt(i)
                if (child !== actionsCellView) actionsCell.removeViewAt(i)
            }
            if (actionsCellView.parent != actionsCell) {
                (actionsCellView.parent as? ViewGroup)?.removeView(actionsCellView)
                // Its own height, as the cell opens and closes around it
                actionsCell.addView(
                    actionsCellView,
                    FrameLayout.LayoutParams(MATCH_PARENT, HeaderActionsView.HEIGHT.dp)
                )
            }
        }
    }

    // Actions view is moved to parent view, to cross-fade content without effecting this view
    private fun moveActionsViewToParent() {
        if (isWideHome || !activityListReserveActionsCell()) return
        updateCardActions(headerView.centerAccount ?: homeVM.showingAccount)
        val actionsCellView = actionsCellView
        if (actionsCellView.parent != view) {
            (actionsCellView.parent as? ViewGroup)?.removeView(actionsCellView)
            view.addView(
                actionsCellView,
                FrameLayout.LayoutParams(
                    view.width - ViewConstants.HORIZONTAL_PADDINGS.dp * 2,
                    HeaderActionsView.HEIGHT.dp
                )
            )
            view.clipChildren = true
            view.setConstraints {
                toCenterX(actionsCellView)
                toTopPx(actionsCellView, phoneHeaderView.height)
            }
        }
    }

    // Sort views in hierarchy to keep all the buttons clickable
    private fun sortViews() {
        if (rvMode == HomeHeaderView.Mode.Expanded) {
            if (!isWideHome) {
                topBlurReversedCornerView.bringToFront()
            }
            stickyHeaderView.bringToFront()
            navigationBar?.bringToFront()
        } else {
            phoneHeaderView.bringToFront()
            if (!isWideHome) {
                topBlurReversedCornerView.bringToFront()
            }
            stickyHeaderView.bringToFront()
        }
    }

    fun applyHorizontalSwipe(progress: Float, verticalOffset: Int, actionsFadeInPercent: Float) {
        if (!currentActivityListView.isVisible) currentActivityListView.isInvisible = false
        currentActivityListView.updateAlpha(1 - abs(progress))
        if (progress == 0f) {
            actionsCellView.translationY = 0f
            view.post {
                configureActivityLists(
                    shouldLoadNewWallets = true,
                    skipSkeletonOnCache = true,
                    resetCurrentScroll = false
                )
                moveActionsViewToCell()
            }
        } else {
            moveActionsViewToParent()
            actionsCellView.translationY = swipeItemsOffset.toFloat()
            endSorting()
        }
        this.swipeFadeInPercent = actionsFadeInPercent
        swipeItemsOffset = if (isWideHome) {
            (
                verticalOffset * (TabletHeaderActionsView.HEIGHT - ViewConstants.GAP) /
                    HomeHeaderView.ACTIONS_SWIPE_OFFSET
                ).roundToInt()
        } else {
            verticalOffset
        }
        if (isWideHome) {
            val tabletActionsAlpha = if (progress == 0f) 1f else actionsFadeInPercent
            allActivityListViews.forEach { it.tabletActionsAlpha = tabletActionsAlpha }
        }
        allActivityListViews.forEach { it.updateHeaderHeights(isHorizontalSwipe = progress != 0f) }
        if (progress > 0.02) {
            nextActivityListView.isInvisible = false
            nextActivityListView.updateAlpha(progress)
        } else {
            nextActivityListView.updateAlpha(0f)
            if (!nextActivityListView.isGone) nextActivityListView.isInvisible = true
        }
        if (progress < -0.02) {
            prevActivityListView.isInvisible = false
            prevActivityListView.updateAlpha(-progress)
        } else {
            prevActivityListView.updateAlpha(0f)
            if (!prevActivityListView.isGone) prevActivityListView.isInvisible = true
        }
        updateActionsAlpha()
    }

    override fun updateScroll(dy: Int, velocity: Float?, isGoingBack: Boolean) {
        if (isWideHome) {
            if (dy > 1) {
                resumeBlurViews()
            } else if (currentActivityListView.recyclerView.scrollState !=
                RecyclerView.SCROLL_STATE_IDLE
            ) {
                pauseBlurViews()
            }
            actionsLayoutFadeInPercent = 1f
            updateActionsAlpha()
            updateTopBlurHorizontalPadding()
            return
        }
        if (dy > 1) { // Ignore 1 pixel to prevent ui glitches
            if (phoneHeaderView.mode == HomeHeaderView.Mode.Collapsed) {
                resumeBlurViews()
                moveHeaderViewToParent()
            }
        } else {
            val isScrolling =
                currentActivityListView.recyclerView.scrollState != RecyclerView.SCROLL_STATE_IDLE
            if (isScrolling ||
                currentActivityListView.recyclerView.getOverScrollOffset() > 0
            ) {
                pauseBlurViews()
            }
        }
        val scrollY =
            dy -
                (
                    if (rvMode ==
                        HomeHeaderView.Mode.Expanded
                    ) {
                        phoneHeaderView.diffPx
                    } else {
                        0f
                    }
                    ).roundToInt()
        // Do NOT accept negative scrollY values if user is not dragging anymore and dy >= 0, to prevent ui jumps/glitches.
        val acceptNegativeScrollY =
            dy < 0 ||
                phoneHeaderView.mode == HomeHeaderView.Mode.Expanded ||
                currentActivityListView.recyclerView.scrollState ==
                RecyclerView.SCROLL_STATE_DRAGGING
        if (!acceptNegativeScrollY && scrollY < 0) {
            currentActivityListView.scrollEnded(0)
            currentActivityListView.recyclerView.stopScroll()
            currentActivityListView.recyclerView.scrollTo(0, 0)
        }
        if (!isWideHome && window?.isConfiguring != true) {
            phoneHeaderView.updateScroll(
                if (acceptNegativeScrollY) scrollY else scrollY.coerceAtLeast(0),
                velocity,
                isGoingBack
            )
            if (phoneHeaderView.parent == headerCell) {
                phoneHeaderView.y = dy.toFloat()
            } else {
                phoneHeaderView.y = 0f
            }
        }

        val actionsFadeStart = px92 + PhoneTabsVC.TOP_TABS_HEIGHT.dp + 16.dp
        val actionsFadeProgress = if (scrollY > actionsFadeStart) {
            (scrollY - actionsFadeStart) / px92.toFloat()
        } else {
            0f
        }
        actionsLayoutFadeInPercent = 1 - actionsFadeProgress.coerceIn(0f, 1f)
        updateActionsAlpha()
    }

    override fun scrollToTop() {
        super.scrollToTop()
        currentActivityListView.scrollToTop()
    }

    override fun pauseBlurViews() {
        if (rvMode == HomeHeaderView.Mode.Expanded ||
            phoneHeaderView.mode == HomeHeaderView.Mode.Expanded
        ) {
            topBlurReversedCornerView.isGone = true
        }
    }

    private fun resumeBlurViews() {
        topBlurReversedCornerView.isGone = false
    }

    override fun onTopItemHorizontalScroll() {
        updateTopBlurHorizontalPadding()
    }

    private var minHeaderHeight =
        ((navigationController?.getSystemBars()?.top ?: 0) + HomeHeaderView.navDefaultHeight)

    private fun topOverlayHeight(): Int = (navigationController?.getSystemBars()?.top ?: 0) +
        when {
            isActionGradientExpanded || (isWideHome && !hasTopTabs) ->
                HomeHeaderView.navDefaultHeight + ViewConstants.TOOLBAR_RADIUS.dp.roundToInt()

            isWideHome -> ViewConstants.TOOLBAR_RADIUS.dp.roundToInt()

            usesTopGradient ->
                if (hasTopTabs) {
                    (PhoneTabsVC.TOP_TABS_TOP_MARGIN + PhoneTabsVC.TOP_TABS_BOTTOM_EDGE).dp -
                        (navigationController?.additionalRootTopInset ?: 0)
                } else {
                    HomeHeaderView.navDefaultHeight
                }

            hasTopTabs ->
                TOP_TABS_BLUR_OFFSET.dp - (navigationController?.additionalRootTopInset ?: 0) +
                    ViewConstants.TOOLBAR_RADIUS.dp.roundToInt()

            else ->
                HomeHeaderView.navDefaultHeight + ViewConstants.TOOLBAR_RADIUS.dp.roundToInt()
        }

    private var topOverlayHeightAnimator: ValueAnimator? = null

    private fun updateTopReversedCornerViewHeight(animated: Boolean = false) {
        if (topBlurReversedCornerView.layoutParams == null) return
        topBlurReversedCornerView.gradientFadeStartY =
            (
                (navigationController?.getSystemBars()?.top ?: 0) -
                    (navigationController?.additionalRootTopInset ?: 0)
                ).toFloat()
        val targetHeight = topOverlayHeight()
        val currentHeight = topBlurReversedCornerView.layoutParams.height
        // An unanimated refresh (insets, theme) must not snap a running transition to its end.
        if (!animated && topOverlayHeightAnimator?.isRunning == true) return
        topOverlayHeightAnimator?.cancel()
        if (!animated || currentHeight <= 0 || !WGlobalStorage.getAreAnimationsActive()) {
            topBlurReversedCornerView.updateLayoutParams {
                height = targetHeight
            }
            return
        }
        topOverlayHeightAnimator = ValueAnimator.ofInt(currentHeight, targetHeight).apply {
            duration = AnimationConstants.VERY_VERY_QUICK_ANIMATION
            interpolator = CubicBezierInterpolator.EASE_BOTH
            addUpdateListener { animator ->
                topBlurReversedCornerView.updateLayoutParams {
                    height = animator.animatedValue as Int
                }
            }
            start()
        }
    }

    override fun updateTheme() {
        super.updateTheme()
        topBlurReversedCornerView.alpha = 1f
        activityListViewsContainer.setBackgroundColor(WColor.SecondaryBackground.color)
        allActivityListViews.forEach {
            it.updateTheme()
        }
        updateTopReversedCornerViewHeight()
        currentActivityListView.assetsCell?.updateSegmentItemsTheme()
        if (phoneHeaderView.parent is WCell) phoneHeaderView.updateTheme()
        if (!isWideHome && actionsCellView.parent is WCell) actionsView.updateTheme()
    }

    // Configure lists
    var renderedAccounts = ""

    fun doOnInitialContentRendered(callback: () -> Unit) {
        initialContentRenderCallback = callback
        scheduleInitialContentRenderCallback()
    }

    private fun scheduleInitialContentRenderCallback() {
        val callback = initialContentRenderCallback ?: return
        if (isDestroyed || !activityListViewsContainer.isShown) return

        val accountId = (headerView.centerAccount ?: homeVM.showingAccount)?.accountId ?: return
        if (currentActivityListView.showingAccountId != accountId) return

        initialContentRenderCallback = null
        activityListViewsContainer.doOnPreDraw {
            activityListViewsContainer.post {
                if (isDestroyed) return@post
                val renderedAccountId =
                    (headerView.centerAccount ?: homeVM.showingAccount)?.accountId
                if (!activityListViewsContainer.isShown ||
                    renderedAccountId != accountId ||
                    currentActivityListView.showingAccountId != accountId
                ) {
                    initialContentRenderCallback = callback
                    scheduleInitialContentRenderCallback()
                    return@post
                }
                currentActivityListView.doOnCachedContentShown(callback)
            }
        }
    }

    private fun configureActivityLists(
        shouldLoadNewWallets: Boolean,
        skipSkeletonOnCache: Boolean,
        resetCurrentScroll: Boolean = shouldLoadNewWallets
    ) {
        val activeAccount = headerView.centerAccount ?: homeVM.showingAccount ?: return
        homeVM.loadInfoBanners(activeAccount.accountId)
        NftStore.preloadCollections(activeAccount.accountId)
        homeVM.loadedAccountId = activeAccount.accountId
        val accountIds = WGlobalStorage.accountIds()
        val activeAccountIndex = accountIds.indexOf(activeAccount.accountId)
        val prevAccountId =
            accountIds.getOrNull(activeAccountIndex - LocaleController.rtlMultiplier)
        val nextAccountId =
            accountIds.getOrNull(activeAccountIndex + LocaleController.rtlMultiplier)
        if (shouldLoadNewWallets) {
            val newRenderedAccounts =
                "$prevAccountId${activeAccount.accountId}$nextAccountId"
            if (renderedAccounts == newRenderedAccounts) return
            renderedAccounts = newRenderedAccounts
        }

        // Recycle the activity list views to prevent unnecessary `configure` calls
        val activityListViewsCopy =
            mutableListOf(
                prevActivityListView,
                currentActivityListView,
                nextActivityListView
            )

        fun getViewForAccountId(id: String?): ActivityListView<HomeVC>? =
            activityListViewsCopy.firstOrNull { activityListView ->
                activityListView.showingAccountId == id
            }

        val prevView = getViewForAccountId(prevAccountId)
        if (prevView != null) activityListViewsCopy.remove(prevView)
        val currentView = getViewForAccountId(activeAccount.accountId)
        if (currentView != null) activityListViewsCopy.remove(currentView)
        val nextView = getViewForAccountId(nextAccountId)
        if (nextView != null) activityListViewsCopy.remove(nextView)

        prevActivityListView =
            (
                prevView ?: activityListViewsCopy.removeAt(0).apply {
                    configure(
                        prevAccountId,
                        shouldLoadNewWallets,
                        skipSkeletonOnCache = skipSkeletonOnCache
                    )
                }
                ).apply {
                if (swipeItemsOffset == 0 && isVisible) hideOffscreenPage(this)
                if (prevView == null || alpha == 0f) instantScrollToTop()
            }
        currentActivityListView =
            (
                currentView ?: activityListViewsCopy.removeAt(0).apply {
                    configure(
                        activeAccount.accountId,
                        shouldLoadNewWallets,
                        skipSkeletonOnCache = skipSkeletonOnCache
                    )
                }
                ).apply {
                isInvisible = false
                if (currentView == null || alpha == 0f || resetCurrentScroll) {
                    instantScrollToTop(shouldLoadNewWallets)
                }
                if (swipeItemsOffset == 0) alpha = 1f
            }
        nextActivityListView = (
            nextView ?: activityListViewsCopy.removeAt(0).apply {
                configure(
                    nextAccountId,
                    shouldLoadNewWallets,
                    skipSkeletonOnCache = skipSkeletonOnCache
                )
            }
            ).apply {
            if (swipeItemsOffset == 0 && isVisible) hideOffscreenPage(this)
            if (nextView == null || alpha == 0f) instantScrollToTop()
        }
    }

    override fun updateProtectedView() {
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        stickyHeaderView.insetsUpdated(systemBarStartInset, systemBarEndInset)
        updateStickyHeaderTop()
        if (!isWideHome && window?.isConfiguring != true) phoneHeaderView.insetsUpdated()
        minHeaderHeight =
            ((navigationController?.getSystemBars()?.top ?: 0) + HomeHeaderView.navDefaultHeight)
        updateTopReversedCornerViewHeight()
        allActivityListViews.forEach {
            it.insetsUpdated()
        }
        updateTopBlurHorizontalPadding()
        _actionsView?.insetsUpdated()
    }

    private fun updateTopBlurHorizontalPadding() {
        val (start, end) = blurHorizontalPadding(0, topBlurReversedCornerView.height)
        topBlurReversedCornerView.setHorizontalPadding(start, end)
        val tabs = navigationController?.tabBarController as? TabletTabsVC ?: return
        val bottomBarHeight = (window?.systemBars?.bottom ?: 0) +
            ViewConstants.TOOLBAR_RADIUS.dp.roundToInt()
        tabs.setContentBottomBarPadding(
            blurHorizontalPadding(view.height - bottomBarHeight, view.height)
        )
    }

    // Assets reach the trailing edge; a scrolled row also the leading one.
    private fun blurHorizontalPadding(bandTop: Int, bandBottom: Int): Pair<Float, Float> {
        fun isUnder(cell: View?): Boolean =
            cell?.parent != null && cell.top < bandBottom && cell.bottom > bandTop

        val isAssetsUnder = isUnder(currentActivityListView.assetsCell?.asCell)
        val innerScrollOffset = if (isUnder(_actionsView?.asCell)) {
            _actionsView?.horizontalScrollOffset ?: 0
        } else if (isAssetsUnder) {
            currentActivityListView.assetsCell?.horizontalScrollOffset ?: 0
        } else {
            0
        }
        val padding = ViewConstants.HORIZONTAL_PADDINGS.dp.toFloat()
        return when {
            innerScrollOffset != 0 -> -ViewConstants.TABLET_CONTENT_START_PADDING.dp to 0f
            isAssetsUnder -> padding to 0f
            else -> padding to padding
        }
    }

    override fun onTransactionTap(accountId: String, transaction: MApiTransaction) {
        if (transaction is MApiTransaction.Perps) {
            WalletCore.notifyEvent(WalletEvent.OpenActivity(accountId, transaction))
            return
        }
        window?.let { window ->
            val isWaitingToPaySwap = (transaction is MApiTransaction.Swap) &&
                transaction.status.isPending &&
                transaction.swapType == SwapType.CROSS_CHAIN_TO_WALLET &&
                transaction.cex?.status?.uiStatus == MApiTransaction.UIStatus.PENDING

            val transactionNav: WNavigationController
            if (isWaitingToPaySwap) {
                val fromToken = transaction.fromToken ?: return@let
                val toToken = transaction.toToken ?: return@let
                transactionNav = WNavigationController(
                    window,
                    WNavigationController.PresentationConfig.PreferredFullScreen
                )
                transactionNav.setRoot(
                    SwapSendAddressOutputVC(
                        context,
                        fromToken,
                        toToken,
                        transaction.fromAmount.absoluteValue
                            .toBigInteger(fromToken.decimals),
                        transaction.toAmount
                            .toBigInteger(toToken.decimals),
                        transaction.cex?.payinAddress ?: "",
                        transaction.cex?.transactionId ?: ""
                    )
                )
            } else {
                transactionNav = WNavigationController(
                    window,
                    WNavigationController.PresentationConfig(
                        style = WNavigationController.PresentationStyle.BottomSheet
                    )
                )
                transactionNav.setRoot(TransactionVC(context, accountId, transaction))
            }
            window.present(transactionNav)
        }
    }

    override fun update(state: UpdateStatusView.State, animated: Boolean) {
        val walletContextDelegate = WalletContextManager.delegate?.get()
        val shouldNotifyWalletReady = homeVM.isGeneralDataAvailable &&
            (!homeVM.calledReady || walletContextDelegate?.isWalletReady() == false)
        if (shouldNotifyWalletReady) {
            homeVM.calledReady = true
            walletContextDelegate?.walletIsReady()
        }
        val accountNotLoadedYet = !homeVM.isGeneralDataAvailable &&
            state == UpdateStatusView.State.Updating &&
            stickyHeaderView.updateStatusView.state is UpdateStatusView.State.Updated
        if (accountNotLoadedYet) return
        if (isWideHome) {
            return
        }
        phoneHeaderView.update(state, animated)
        stickyHeaderView.update(stickyHeaderViewMode, state, animated)
    }

    override fun updateHeaderCards(expand: Boolean) {
        if (window?.isConfiguring == true) return
        applyHeaderCards(expand)
    }

    private fun applyHeaderCards(expand: Boolean) {
        homeVM.showingAccount?.let {
            if (isWideHome) {
                headerView.updateAccountData(it)
                headerView.layoutCardView()
                return
            }
            phoneHeaderView.updateAccountData(it)
            if (expand) {
                phoneHeaderView.isExpandAllowed = true
                phoneHeaderView.expand(animated = false, velocity = null)
                pauseBlurViews()
            } else {
                phoneHeaderView.layoutCardView()
            }
        }
    }

    override fun updateBalance(accountChangedFromOtherScreens: Boolean) {
        val canShowBalance =
            homeVM.isGeneralDataAvailable || AccountStore.activeAccount?.isNew == true
        if (!canShowBalance && phoneHeaderView.isShowingSkeletons) {
            return
        }
        phoneHeaderView.updateBalance(!accountChangedFromOtherScreens)
    }

    override fun reloadCard() {
        phoneHeaderView.updateCardImage()
        panelHeaderView?.updateCardImage()
    }

    override fun reloadCardAddress(accountId: String) {
        phoneHeaderView.updateAddressLabel(accountId)
        panelHeaderView?.updateAddressLabel(accountId)
    }

    override fun transactionsUpdated(isUpdateEvent: Boolean) {
        allActivityListViews.forEach {
            if (it == currentActivityListView) {
                it.transactionsUpdated(isUpdateEvent)
            } else {
                it.markTransactionsDirty()
            }
        }
    }

    override fun loadStakingData() {
        if (!homeVM.isGeneralDataAvailable) return

        if (homeVM.showingAccount?.supportsSend == true) {
            executeWithLowPriority {
                earnToncoinViewModel.loadOrRefreshStakingData()
                earnMycoinViewModel.loadOrRefreshStakingData()
            }
        }
    }

    override fun stakingDataUpdated() {
        if (isWideHome) {
            allActivityListViews.forEach { it.updateActionsView() }
        } else {
            updateCardActions(headerView.centerAccount ?: homeVM.showingAccount)
        }
    }

    override fun headerModeChanged() {
        rvMode = phoneHeaderView.mode
        allActivityListViews.forEach {
            it.headerModeChanged()
        }
        sortViews()
    }

    private fun updateActionsAlpha() {
        if (isWideHome) return
        actionsView.fadeInPercent =
            min(
                swipeFadeInPercent,
                if (headerView.centerAccount?.isViewOnly == true) 0f else actionsLayoutFadeInPercent
            )
    }

    private fun updateAccountName(accountName: String) {
        phoneHeaderView.updateAccountName(accountName)
        if (isWideHome) {
            return
        }
        stickyHeaderView.updateStatusView.setAppearance(false, animated = false)
    }

    override fun configureAccountViews(
        shouldLoadNewWallets: Boolean,
        skipSkeletonOnCache: Boolean
    ) {
        stickyHeaderView.updateActions()
        accountConfigChanged()
        val account = headerView.centerAccount ?: homeVM.showingAccount
        configureActivityLists(shouldLoadNewWallets, skipSkeletonOnCache)
        if (isWideHome) {
            allActivityListViews.forEach { it.updateActionsView() }
        } else {
            updateCardActions(account)
            updateActionsAlpha()
        }
        if (shouldLoadNewWallets) {
            updateAccountName((headerView.centerAccount ?: homeVM.showingAccount)?.name ?: "")
            if (isWideHome || rvMode == phoneHeaderView.mode) {
                currentActivityListView.updateHeaderHeights()
            } else {
                headerModeChanged()
            }
            moveActionsViewToCell()
            scheduleInitialContentRenderCallback()
        }
        loadStakingData()
    }

    // Nft tabs could be updated, should reload tabs
    override fun reloadTabs() {
        currentActivityListView.assetsCell?.reloadTabs(resetSelection = false)
        currentActivityListView.nftsUpdated()
    }

    override fun accountRenamed(accountId: String, accountName: String) {
        phoneHeaderView.accountRenamed(accountId, accountName)
        if (headerView.centerAccount?.accountId == accountId) {
            phoneHeaderView.updateAccountName(accountName)
        }
    }

    override fun accountConfigChanged() {
        phoneHeaderView.updateMintIconVisibility()
        phoneHeaderView.updatePromotion()
        panelHeaderView?.updateMintIconVisibility()
        panelHeaderView?.updatePromotion()
    }

    override fun seasonalThemeChanged() {
        phoneHeaderView.updateSeasonalTheme()
    }

    override fun walletCardTopLineChanged() {
        phoneHeaderView.updateCardFooterTopLine()
    }

    override fun cardActionsChanged() {
        if (isWideHome) {
            // Wide layouts have no chosen actions, but a config update can still close one of theirs
            allActivityListViews.forEach { it.updateActionsView() }
            return
        }
        updateCardActions(headerView.centerAccount ?: homeVM.showingAccount)
    }

    /**
     * The row under the card takes the actions [account] can take of those chosen for it. While an action is dragged
     * it leaves its place, and the row keeps a free place for it while it has room. The row's cell comes and goes as
     * it gets its first action or free place, or loses its last.
     */
    private fun updateCardActions(account: MAccount?) {
        val actionsView = actionsView as? HeaderActionsView ?: return
        val configuration = WGlobalStorage.getToolbarConfiguration()
        val drag = cardDrag
        val storedItems = configuration.cardItems - listOfNotNull(drag?.first)
        val items = HomeToolbarActions.getCardItems(
            configuration.copy(cardItems = storedItems),
            account
        )
        val placeIndex = drag?.let { (item, index) ->
            when {
                // Only an action stands under the card
                !item.isAction -> null

                account == null || account.isViewOnly -> null

                storedItems.size >= MToolbarConfiguration.MAX_CARD_ITEM_COUNT -> null

                index == null -> items.size

                else -> items.count { storedItems.indexOf(it) < index }
            }
        }
        val wasEmpty = isCardRowEmpty
        // Another wallet's row takes its place at once, as the swipe between wallets already moves the content
        val isSameAccount = account?.accountId == cardActionsAccountId
        cardActionsAccountId = account?.accountId
        if (items != cardItems) {
            cardItems = items
            actionsView.resetTabs(HeaderActionsView.cardTabs(context, items))
        }
        showsCardPlace = placeIndex != null
        actionsView.setPlaceholder(placeIndex, isTargeted = drag?.second != null)
        if (isCardRowEmpty != wasEmpty) {
            animateActionsCell(isOpen = !isCardRowEmpty, animated = isSameAccount)
        }
        actionsView.updateActions(account)
    }

    /** The wallet whose actions the row shows */
    private var cardActionsAccountId: String? = null

    /** How far the row's cell is open, from 0 to 1 */
    private var actionsCellOpening = 1f
    private var actionsCellAnimator: ValueAnimator? = null

    /** The emptied row's cell stays in the list while it closes */
    private var isActionsCellClosing = false

    /** The row's cell opens with its first action or free place and closes after its last, moving the content */
    private fun animateActionsCell(isOpen: Boolean, animated: Boolean) {
        val running = actionsCellAnimator
        actionsCellAnimator = null
        running?.cancel()
        if (isOpen) {
            if (!isActionsCellClosing) {
                actionsCellOpening = 0f
                allActivityListViews.forEach { it.updateActionsCell() }
            }
            isActionsCellClosing = false
            view.post { moveActionsViewToCell() }
        } else {
            isActionsCellClosing = true
        }
        val target = if (isOpen) 1f else 0f
        if (!animated || !WGlobalStorage.getAreAnimationsActive()) {
            setActionsCellOpening(target)
            if (!isOpen) finishActionsCellClosing()
            return
        }
        val from = actionsCellOpening
        actionsCellAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            interpolator = CubicBezierInterpolator.EASE_BOTH
            addUpdateListener {
                setActionsCellOpening(from + (target - from) * (it.animatedValue as Float))
            }
            doOnEnd { animator ->
                if (actionsCellAnimator !== animator) return@doOnEnd
                actionsCellAnimator = null
                if (!isOpen) finishActionsCellClosing()
            }
            start()
        }
    }

    private fun setActionsCellOpening(opening: Float) {
        actionsCellOpening = opening
        val height = activityListActionsCellHeight()
        for (listView in allActivityListViews) {
            val cell = listView.actionsCell
            if (cell.layoutParams != null && cell.layoutParams.height != height) {
                cell.updateLayoutParams { this.height = height }
            }
        }
    }

    private fun finishActionsCellClosing() {
        isActionsCellClosing = false
        allActivityListViews.forEach { it.updateActionsCell() }
        (actionsCellView.parent as? ViewGroup)?.removeView(actionsCellView)
        actionsCellOpening = 1f
    }

    // MARK: - Dragging actions

    /** The action dragged over the home screen, and its place among the stored actions where a drop would leave it */
    private var cardDrag: Pair<MToolbarItem, Int?>? = null
    private var showsCardPlace = false

    /** The row under the card on screen, null while it is not shown */
    fun getCardRowFrame(): RectF? {
        val actionsView = actionsView as? HeaderActionsView ?: return null
        if (isCardRowEmpty || !actionsView.isShown ||
            actionsView.alpha < CARD_ROW_SHOWN_ALPHA
        ) {
            return null
        }
        val location = IntArray(2)
        actionsView.getLocationOnScreen(location)
        return RectF(
            location[0].toFloat(),
            location[1].toFloat(),
            location[0] + actionsView.width.toFloat(),
            location[1] + actionsView.height.toFloat()
        )
    }

    /** The place among the stored actions, less a dragged one, where an action at [screenX] would drop */
    fun getCardRowIndex(screenX: Float): Int {
        val actionsView = actionsView as? HeaderActionsView ?: return 0
        val storedItems = WGlobalStorage.getToolbarConfiguration().cardItems -
            listOfNotNull(cardDrag?.first)
        val index = actionsView.getInsertionIndex(screenX)
        // A place among the shown buttons is the place before the stored action that follows it
        return cardItems.getOrNull(index)?.let { storedItems.indexOf(it) } ?: storedItems.size
    }

    /** [item] is dragged, with the place where a drop would leave it, or no drag for null */
    fun setCardRowDrag(item: MToolbarItem?, index: Int?) {
        val drag = item?.let { it to index }
        if (drag == cardDrag) return
        cardDrag = drag
        (actionsView as? HeaderActionsView)?.setShaking(item != null)
        updateCardActions(headerView.centerAccount ?: homeVM.showingAccount)
    }

    /** [item]'s button in the row, which a dropped action lands on */
    fun getCardRowButton(item: MToolbarItem): View? =
        (actionsView as? HeaderActionsView)?.getItemView(HomeToolbarActions.getIdentifier(item))

    /** The circle of [item]'s button in the row on screen */
    fun getCardRowCircleFrame(item: MToolbarItem): RectF? =
        (actionsView as? HeaderActionsView)?.getCircleFrame(HomeToolbarActions.getIdentifier(item))

    /** The row's buttons and its free place on screen as they stand now, while the row shows */
    fun getCardRowSlotFrames(): List<RectF> {
        if (getCardRowFrame() == null) return emptyList()
        return (actionsView as? HeaderActionsView)?.getSlotFrames().orEmpty()
    }

    private fun liftCardAction(
        identifier: HeaderActionsView.Identifier,
        opensMenu: Boolean,
        downX: Float,
        downY: Float
    ): Boolean {
        val actionsView = actionsView as? HeaderActionsView ?: return false
        val item = cardItems.firstOrNull { HomeToolbarActions.getIdentifier(it) == identifier }
            ?: return false
        val tabs = navigationController?.tabBarController as? PhoneTabsVC ?: return false
        val frame = actionsView.getCircleFrame(identifier) ?: return false
        val onLift = if (opensMenu) actionsView::dismissSendMenu else null
        return tabs.startCardActionDrag(item, frame, onLift, downX, downY)
    }

    override fun accountWillChange(fromHome: Boolean) {
        configureAccountViews(
            shouldLoadNewWallets = !fromHome || isDisappeared,
            skipSkeletonOnCache = fromHome
        )
        if (fromHome) {
            updateAccountName(headerView.centerAccount?.name ?: "")
        } else {
            // Account will change from another screen, invalidate swipeFadeInPercent
            swipeFadeInPercent = 1f
            moveHeaderViewToParent()
        }
    }

    override fun removeScreenFromStack() {
        navigationController?.removeViewController(this)
    }

    override fun popToRoot() {
        navigationController?.popToRoot(false)
    }

    override fun startSorting() {
        if (currentActivityListView.assetsCell?.isInSelectionMode == true) {
            currentActivityListView.assetsCell?.closeSelectionMode()
            phoneHeaderView.setUpdateStatusHidden(false)
        }
        setHeaderActionModeClipEnabled(true)
        enterHeaderActionMode()
        currentActivityListView.assetsCell?.startSorting()
        stickyHeaderView.enterActionMode(onResult = ::endSorting)
        sortViews()
    }

    override fun endSorting() {
        endSorting(true)
    }

    private fun endSorting(save: Boolean) {
        currentActivityListView.assetsCell?.endSorting(save)
        setHeaderActionModeClipEnabled(false)
        exitHeaderActionMode()
        stickyHeaderView.exitActionMode(::finishHeaderActionMode)
        sortViews()
    }

    override fun startSelectionMode(selectedCount: Int, shouldShowTransferActions: Boolean) {
        setHeaderActionModeClipEnabled(true)
        enterHeaderActionMode()
        phoneHeaderView.setUpdateStatusHidden(true)
        stickyHeaderView.enterSelectionMode(
            selectedCount = selectedCount,
            shouldShowTransferActions = shouldShowTransferActions,
            onClose = ::endSelectionMode,
            onHide = ::hideSelectedAssets,
            onSelectAll = ::selectAllVisibleAssets,
            onSend = ::sendSelectedAssets,
            onBurn = ::burnSelectedAssets
        )
        sortViews()
    }

    override fun updateSelectionMode(
        selectedCount: Int,
        animationMode: TitleAnimationMode?,
        shouldShowTransferActions: Boolean
    ) {
        stickyHeaderView.updateSelectionMode(
            selectedCount = selectedCount,
            animationMode = animationMode,
            shouldShowTransferActions = shouldShowTransferActions,
            onClose = ::endSelectionMode,
            onHide = ::hideSelectedAssets,
            onSelectAll = ::selectAllVisibleAssets,
            onSend = ::sendSelectedAssets,
            onBurn = ::burnSelectedAssets
        )
    }

    override fun endSelectionMode() {
        currentActivityListView.assetsCell?.closeSelectionMode()
        setHeaderActionModeClipEnabled(false)
        phoneHeaderView.setUpdateStatusHidden(false)
        exitHeaderActionMode()
        stickyHeaderView.exitActionMode(::finishHeaderActionMode)
        sortViews()
    }

    private fun setHeaderActionModeClipEnabled(isEnabled: Boolean) {
        phoneHeaderView.setTopContentClipInset(
            if (isEnabled && isWideHome) {
                phoneHeaderView.collapsedMinHeight
            } else {
                0
            }
        )
    }

    private fun hideSelectedAssets() {
        currentActivityListView.assetsCell?.hideSelectedAssets()
        endSelectionMode()
    }

    private fun sendSelectedAssets() {
        if (currentActivityListView.assetsCell?.sendSelectedNfts() == true) {
            endSelectionMode()
        }
    }

    private fun burnSelectedAssets() {
        if (currentActivityListView.assetsCell?.burnSelectedNfts() == true) {
            endSelectionMode()
        }
    }

    private fun selectAllVisibleAssets() {
        currentActivityListView.assetsCell?.selectAllVisibleAssets()
    }

    override fun onBackPressed(): Boolean {
        if (currentActivityListView.assetsCell?.isInSelectionMode == true) {
            endSelectionMode()
            return false
        }
        if (currentActivityListView.assetsCell?.isInDragMode == true) {
            endSorting(false)
            return false
        }
        return super.onBackPressed()
    }

    // Return header height to activity list viewer
    override fun activityListViewHeaderHeight(): Int {
        if (isWideHome) {
            val topBarHeight = if (hasTopTabs) {
                lerp(
                    -WIDE_HOME_TOP_GAP_REDUCTION.dp.toFloat(),
                    HomeHeaderView.navDefaultHeight.toFloat(),
                    wideActionBarSpace
                ).roundToInt()
            } else {
                HomeHeaderView.navDefaultHeight
            }
            return (
                (window?.systemBars?.top ?: 0) + topBarHeight +
                    if (activityListReserveActionsCell()) 0 else ViewConstants.GAP.dp
                ).coerceAtLeast(0)
        }
        return phoneHeaderView.collapsedMinHeight +
            if (rvMode == HomeHeaderView.Mode.Expanded) {
                phoneHeaderView.expandedContentHeight.toInt().takeIf { it > 0 }
                    ?: HomeHeaderView.expandedContentHeight(view.width).toInt()
            } else {
                phoneHeaderView.collapsedHeight
            }
    }

    override fun swipeItemsOffset(): Int = swipeItemsOffset

    /** The actions under the card for the account on screen */
    private var cardItems: List<MToolbarItem> = HomeToolbarActions.getCardItems(
        WGlobalStorage.getToolbarConfiguration(),
        AccountStore.activeAccount
    )

    private val isCardRowEmpty: Boolean
        get() = !isWideHome && cardItems.isEmpty() && !showsCardPlace

    // The wide home's actions are not arranged by the user, and a view-only wallet has none
    override fun activityListReserveActionsCell(): Boolean = if (isWideHome) {
        headerView.centerAccount?.isViewOnly != true
    } else {
        !isCardRowEmpty || isActionsCellClosing
    }

    override fun activityListActionsCellHeight(): Int = if (isWideHome) {
        TabletHeaderActionsView.HEIGHT.dp
    } else {
        (HeaderActionsView.HEIGHT.dp * actionsCellOpening).roundToInt()
    }

    override fun activityListReserveAssetsCell(): Boolean = true

    override fun activityListUsesCardSections(): Boolean = true

    override fun activityListShouldSnapCollapsedHeader(): Boolean = false

    override fun recyclerViewModeValue(): HomeHeaderView.Mode {
        if (isWideHome) return HomeHeaderView.Mode.Collapsed
        return rvMode
    }
}
