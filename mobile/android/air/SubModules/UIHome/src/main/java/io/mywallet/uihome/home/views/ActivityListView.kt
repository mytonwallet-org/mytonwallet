package io.mywallet.uihome.home.views

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import androidx.core.animation.doOnCancel
import androidx.core.animation.doOnEnd
import androidx.core.view.children
import androidx.core.view.doOnNextLayout
import androidx.core.view.isInvisible
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import androidx.core.view.updatePadding
import androidx.dynamicanimation.animation.FloatValueHolder
import androidx.dynamicanimation.animation.SpringAnimation
import androidx.dynamicanimation.animation.SpringForce
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uiagent.viewControllers.agent.MarkdownParser
import io.mywallet.app_air.uiassets.viewControllers.views.MultisigWalletWarningView
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.addons.AddonHomeSection
import io.mywallet.app_air.uicomponents.addons.UiAddon
import io.mywallet.app_air.uicomponents.base.ITabsVC
import io.mywallet.app_air.uicomponents.base.WActionBar.TitleAnimationMode
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.executeWithLowPriority
import io.mywallet.app_air.uicomponents.commonViews.HeaderActionsView
import io.mywallet.app_air.uicomponents.commonViews.InfoBannerStackView
import io.mywallet.app_air.uicomponents.commonViews.SkeletonView
import io.mywallet.app_air.uicomponents.commonViews.TabletHeaderActionsView
import io.mywallet.app_air.uicomponents.commonViews.cells.EmptyCell
import io.mywallet.app_air.uicomponents.commonViews.cells.HeaderCell
import io.mywallet.app_air.uicomponents.commonViews.cells.HeaderSpaceCell
import io.mywallet.app_air.uicomponents.commonViews.cells.ShowAllView
import io.mywallet.app_air.uicomponents.commonViews.cells.SkeletonCell
import io.mywallet.app_air.uicomponents.commonViews.cells.SkeletonContainer
import io.mywallet.app_air.uicomponents.commonViews.cells.SkeletonHeaderCell
import io.mywallet.app_air.uicomponents.commonViews.cells.activity.ActivityCell
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.helpers.ActivitySectionBackgroundDecoration
import io.mywallet.app_air.uicomponents.helpers.LinearLayoutManagerAccurateOffset
import io.mywallet.app_air.uicomponents.helpers.RevealUpdates
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WFrameLayout
import io.mywallet.app_air.uicomponents.widgets.WRecyclerView
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uifutures.viewControllers.operations.OperationDisplayData
import io.mywallet.app_air.uifutures.viewControllers.operations.OperationsCarouselView
import io.mywallet.app_air.uifutures.viewControllers.operations.OperationsKeepAlive
import io.mywallet.app_air.uifutures.viewControllers.operations.OperationsPresentation
import io.mywallet.app_air.uifutures.viewControllers.operations.OperationsRouter
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.isSameDayAs
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcontext.utils.IndexPath
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.helpers.ActivityLoader
import io.mywallet.app_air.walletcore.helpers.IActivityLoader
import io.mywallet.app_air.walletcore.moshi.ApiPromotion
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.NftStore
import io.mywallet.app_air.walletcore.stores.OperationsStore
import io.mywallet.app_air.walletcore.stores.StakingStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import io.mywallet.uihome.home.activities.AllActivitiesVC
import io.mywallet.uihome.home.cells.HomeAssetsVCPool
import io.mywallet.uihome.home.cells.HomeExploreCell
import io.mywallet.uihome.home.cells.HomePhoneAssetsCell
import io.mywallet.uihome.home.cells.HomeTabletAssetsCell
import io.mywallet.uihome.home.cells.HomeTabletAssetsSkeletonCell
import io.mywallet.uihome.home.cells.HomeTokensCell
import io.mywallet.uihome.home.cells.IHomeAssetsCell
import io.mywallet.uihome.home.views.header.HomeHeaderView
import java.lang.ref.WeakReference
import java.util.Date
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.roundToInt
import me.everything.android.ui.overscroll.IOverScrollState

@SuppressLint("ViewConstructor")
class ActivityListView<T>(
    context: Context,
    private val dataSourceRef: WeakReference<T>,
    private val delegateRef: WeakReference<Delegate>
) : WFrameLayout(context),
    WThemedView,
    WRecyclerViewAdapter.WRecyclerViewDataSource,
    IActivityLoader.Delegate where T : WViewController, T : ActivityListView.DataSource {

    val delegate: Delegate?
        get() {
            return delegateRef.get()
        }

    val dataSource: T?
        get() {
            return dataSourceRef.get()
        }

    companion object {
        private const val REMOVE_ANIMATION_FALLBACK_MS = 1500L
        private const val SHOW_ALL_ROW_HEIGHT = 56
        private const val EMPTY_CARD_HEIGHT = 160
        val HEADER_CELL = WCell.Type(1)
        val ACTIONS_CELL = WCell.Type(2)
        val ASSETS_CELL = WCell.Type(3)
        val TRANSACTION_CELL = WCell.Type(4)
        val EMPTY_VIEW_CELL = WCell.Type(5)
        val BLACK_CELL = WCell.Type(6)
        val TRANSACTION_SMALL_CELL = WCell.Type(7)
        val TRANSACTION_SMALL_FIRST_IN_DAY_CELL = WCell.Type(8)

        val SKELETON_HEADER_CELL = WCell.Type(9)
        val SKELETON_CELL = WCell.Type(10)
        val TABLET_ASSETS_SKELETON_CELL = WCell.Type(11)
        val MULTISIG_WARNING_CELL = WCell.Type(12)
        val TOKENS_CELL = WCell.Type(13)
        val ACTIVITY_TITLE_CELL = WCell.Type(14)
        val SHOW_ALL_ACTIVITIES_CELL = WCell.Type(15)

        val PROMOTIONS_CELL = WCell.Type(16)
        val EXPLORE_CELL = WCell.Type(17)
        val OPERATIONS_CELL = WCell.Type(18)
        val ADDON_CELL = WCell.Type(19)

        const val HEADER_SECTION = 0
        const val PROMOTIONS_SECTION = 1
        const val MULTISIG_WARNING_SECTION = 2
        const val OPERATIONS_SECTION = 3
        const val ASSETS_SECTION = 4

        // An addon's section, after the assets
        const val ADDON_SECTION = 5
        const val TRANSACTION_SECTION = 6
        const val EMPTY_VIEW_SECTION = 7
        const val LOADING_SECTION = 8
        const val EXPLORE_SECTION = 9
        private const val SECTION_COUNT = 10

        const val LARGE_INT = 10000

        private val HOME_ACTIVITIES_TOP_LIMITS = listOf(5, 10, 30)

        // Cache reads for accounts other than the active one stay off the main thread.
        private val collectiblesExecutor = Executors.newSingleThreadExecutor()
    }

    // DATA SOURCE /////////////////////////////////////////////////////////////////////////////////
    interface DataSource {
        fun activityListViewHeaderHeight(): Int
        fun swipeItemsOffset(): Int
        fun activityListReserveActionsCell(): Boolean
        fun activityListActionsCellHeight(): Int = HeaderActionsView.HEIGHT.dp
        fun activityListReserveAssetsCell(): Boolean = true
        fun activityListInfoBanners(accountId: String): List<ApiPromotion> = emptyList()

        // Tokens, collectibles and the latest activities are laid out as separate cards; the
        // activities card is capped to the per-account top limit and ends with a "Show All" row.
        fun activityListUsesCardSections(): Boolean = false
        fun activityListShouldSnapCollapsedHeader(): Boolean = true
        fun recyclerViewModeValue(): HomeHeaderView.Mode
        val phoneHeaderView: HomeHeaderView
        val isWideHome: Boolean
    }

    val additionalTabletPadding: Int
        get() {
            return if (dataSourceRef.get()?.isWideHome == true) {
                ViewConstants.ADDITIONAL_TABLET_PADDING
            } else {
                0
            }
        }

    interface Delegate {
        fun updateScroll(dy: Int, velocity: Float? = null, isGoingBack: Boolean = false)
        fun headerModeChanged()
        fun startSorting()
        fun endSorting()
        fun startSelectionMode(selectedCount: Int, shouldShowTransferActions: Boolean)
        fun updateSelectionMode(
            selectedCount: Int,
            animationMode: TitleAnimationMode?,
            shouldShowTransferActions: Boolean
        )

        fun endSelectionMode()
        fun onTransactionTap(accountId: String, transaction: MApiTransaction)
        fun pauseBlurViews()
        fun onHeaderAction(identifier: HeaderActionsView.Identifier)

        fun onTopItemHorizontalScroll()
        fun onInfoBannerAction(accountId: String, promotion: ApiPromotion) {}
        fun onInfoBannerDismiss(accountId: String, promotion: ApiPromotion) {}
    }

    // PUBLIC //////////////////////////////////////////////////////////////////////////////////////
    var expandingProgrammatically = false
    var isInstantSwitchingAccount = false

    fun configure(accountId: String?, shouldLoadNewWallets: Boolean, skipSkeletonOnCache: Boolean) {
        if (showingAccountId == accountId) return
        pendingTransactionsUpdate = false
        assetsShown = false
        isMainnetAccount =
            accountId != null && MBlockchainNetwork.ofAccountId(accountId).isMainnet
        val isInitialConfiguration = showingAccountId == null
        this.showingAccountId = if (shouldLoadNewWallets) accountId else null
        configureInfoBanners(animated = isInitialConfiguration)
        this.showingAccountId?.let(OperationsStore::load)
        operationCards = OperationsPresentation.makeCards(this.showingAccountId)
        showsAddonSection = addonSection?.update(this.showingAccountId) == true

        childrenFadeAnimator?.cancel()
        childrenFadeAnimator = null
        isShowingRecyclerView = false
        setChildrenAlpha(0f)
        clearRemovingActivities()
        oldDisplayedTransactions = null
        showAllRowRevealAnimation?.cancel()
        pendingShowAllRowReveal = false
        showAllRowShown = false
        resetShowAllActivitiesRow()

        activityLoader?.clean()
        activityLoader = null
        showingTransactions = null
        val showingAccountId = showingAccountId
        if (showingAccountId != null) {
            isInstantSwitchingAccount =
                (skipSkeletonOnCache || dataSource?.activityListReserveAssetsCell() == false) &&
                isGeneralDataAvailable &&
                WGlobalStorage.hasCachedActivities(showingAccountId, null)
            isShowingAccountMultichain = WGlobalStorage.isMultichain(showingAccountId)
            homeActivitiesLimit = WGlobalStorage.getHomeActivitiesTopLimit(showingAccountId)
            refreshCollectiblesCard(showingAccountId)
            activityLoader =
                ActivityLoader(
                    context,
                    showingAccountId,
                    null,
                    WeakReference(this),
                    minimumVisibleCount = if (usesCardSections) homeActivitiesLimit + 2 else 0
                )
            activityLoader?.askForActivities()
            tokensCell?.configure(showingAccountId)
            assetsCell?.configure(showingAccountId)
            updateSkeletonState(animated = false)
        }
        reloadData()
    }

    // Called to update reserved header space when user scrolls on header cells
    private var horizontalSwipeInProgress = false

    fun updateHeaderHeights(isHorizontalSwipe: Boolean = horizontalSwipeInProgress) {
        if (horizontalSwipeInProgress != isHorizontalSwipe) {
            val layerType = if (isHorizontalSwipe) LAYER_TYPE_HARDWARE else LAYER_TYPE_NONE
            recyclerView.setLayerType(layerType, null)
            skeletonRecyclerView.setLayerType(layerType, null)
        }
        horizontalSwipeInProgress = isHorizontalSwipe
        if (isHorizontalSwipe) {
            val dataSource = dataSource ?: return
            updateActionsCell()
            val headerHeight =
                dataSource.activityListViewHeaderHeight() + dataSource.swipeItemsOffset()
            recyclerView.translationY = (headerHeight - headerCell.layoutParams.height).toFloat()
            val actionsHeight = if (dataSource.activityListReserveActionsCell()) {
                dataSource.activityListActionsCellHeight()
            } else {
                0
            }
            skeletonRecyclerView.translationY = (
                headerHeight + actionsHeight - (skeletonEmptyHeaderCell?.layoutParams?.height ?: 0)
                ).toFloat()
            return
        }
        recyclerView.translationY = 0f
        skeletonRecyclerView.translationY = 0f
        updateHeaderCellHeight()
        updateSkeletonHeaderCellHeight()
        updateActionsCell()
    }

    // Scroll to top animated, when user taps on header or double tap on tabs
    fun scrollToTop() {
        if (recyclerView.computeVerticalScrollOffset() > 0) {
            recyclerView.layoutManager?.smoothScrollToPosition(recyclerView, null, 0)
        } else {
            assetsCell?.scrollToFirst()
        }
    }

    private fun scrollAssetsCellToVisible(cell: View? = assetsCell?.asCell) {
        cell ?: return
        val visibleTop = (dataSource?.navigationController?.getSystemBars()?.top ?: 0) +
            HomeHeaderView.navDefaultHeight
        if (cell.top < visibleTop) {
            recyclerView.smoothScrollBy(0, cell.top - visibleTop)
        }
    }

    fun instantScrollToTop(force: Boolean = false) {
        if (!force && recyclerView.computeVerticalScrollOffset() == 0) {
            return
        }
        (recyclerView.layoutManager as? LinearLayoutManager)?.scrollToPositionWithOffset(0, 0)
        if (isVisible) delegate?.updateScroll(0)
    }

    fun onDestroy() {
        WalletCore.unregisterObserver(operationsObserver)
        contentShownCallback = null
        activityLoader?.clean()
        activityLoader = null
        showingTransactions = null
        removalFallbackHandler.removeCallbacksAndMessages(null)
        emptyCellCollapseAnimation?.cancel()
        showAllRowRevealAnimation?.cancel()
        recyclerView.setOnOverScrollListener(null)
        recyclerView.removeOnScrollListener(scrollListener)
        recyclerView.layoutManager = null
        recyclerView.onFlingListener = null
        recyclerView.adapter = null
        recyclerView.removeAllViews()
        skeletonRecyclerView.adapter = null
        skeletonRecyclerView.removeAllViews()
        skeletonView.onDestroy()
        tokensCell?.onDestroy()
        assetsCell?.onDestroy()
        assetsVCPool?.destroy()
        assetsVCPool = null
        tabletActionsView?.onDestroy()
    }

    // On a live phone<->tablet switch the cell types change (segmented vs columns for assets, and
    // phone shared vs tablet per-instance actions), so cached instances are dropped and rebuilt on
    // the next bind.
    fun onWideLayoutChanged() {
        activityLoader?.setMinimumVisibleCount(if (usesCardSections) homeActivitiesLimit + 2 else 0)
        clearRemovingActivities()
        assetsCell?.let {
            if (it.isInDragMode) it.endSorting(false)
            if (it.isInSelectionMode) it.closeSelectionMode()
            (it.asCell.parent as? android.view.ViewGroup)?.removeView(it.asCell)
            it.onDestroy()
        }
        assetsCell = null
        tokensCell?.let {
            (it.parent as? android.view.ViewGroup)?.removeView(it)
            it.onDestroy()
        }
        tokensCell = null

        tabletActionsView?.let {
            (it.parent as? android.view.ViewGroup)?.removeView(it)
            it.onDestroy()
        }
        tabletActionsView = null

        // Clear the actions placeholder cell so the correct actions view (phone shared view via
        // HomeVC.moveActionsViewToCell, or a fresh tablet view via mountTabletActionsView) is
        // re-inserted on the next bind. The placeholder cell itself (and its holder) is reused.
        actionsCell.removeAllViews()

        rvAdapter.invalidateCellType(ASSETS_CELL)
        rvAdapter.invalidateCellType(TOKENS_CELL)
        rvAdapter.invalidateCellType(TRANSACTION_CELL)
        rvAdapter.invalidateCellType(TRANSACTION_SMALL_CELL)
        reloadData()
        rvSkeletonAdapter.reloadData()
    }

    private var animationsPaused = false
    fun updateAlpha(newAlpha: Float) {
        alpha = newAlpha
        val newAnimationsPaused = newAlpha < 1
        if (animationsPaused != newAnimationsPaused) {
            animationsPaused = newAnimationsPaused
            if (animationsPaused) {
                tokensCell?.setAnimations(paused = true)
                assetsCell?.setAnimations(paused = true)
            } else {
                post {
                    if (!animationsPaused) {
                        tokensCell?.setAnimations(paused = false)
                        assetsCell?.setAnimations(paused = false)
                    }
                }
            }
        }
    }

    // PRIVATE VARIABLES ///////////////////////////////////////////////////////////////////////////
    private var assetsShown = false
    private var isMainnetAccount = false
    private var skeletonAlphaFromLoadValue = 0f
    private var childrenAlpha = 1f
    private var headerReservedActionsCell: Boolean? = null
    var showingAccountId: String? = null
        private set
    private var isShowingAccountMultichain = false
    private var homeActivitiesLimit = WGlobalStorage.getHomeActivitiesTopLimit("")

    private val usesCardSections: Boolean
        get() = dataSource?.activityListUsesCardSections() == true && !isWideLayout

    // Every loaded activity fits in the activities card: the cap stretches by one row so a
    // single overflow activity renders in place of the "Show All" row.
    private val allActivitiesFitCard: Boolean
        get() = (showingTransactions?.size ?: 0) <= homeActivitiesLimit + 1

    // Number of activity rows rendered in the activities card (card sections only).
    private val displayedTransactionsCount: Int
        get() {
            val count = showingTransactions?.size ?: 0
            return if (usesCardSections && !allActivitiesFitCard) {
                minOf(count, homeActivitiesLimit)
            } else {
                count
            }
        }

    private fun transactionIndex(row: Int): Int = if (usesCardSections) row - 1 else row

    private fun isShowAllActivitiesRow(row: Int): Boolean = showsShowAllActivitiesRow &&
        row == displayedTransactionsCount + removingTransactionsCount + 1

    // Activities that just fell off the capped card (pushed out by newer ones). They stay
    // rendered right below the displayed ones while their cell collapses, then get dropped in
    // `finishRemovingActivity`. Card sections only.
    private val removingTransactions = mutableListOf<MApiTransaction>()

    // Owns the collapse safety-net posts so they can be dropped on destroy.
    private val removalFallbackHandler = Handler(Looper.getMainLooper())

    private val removingTransactionsCount: Int
        get() = if (usesCardSections) removingTransactions.size else 0

    private fun isRemovingActivityIndex(index: Int): Boolean = usesCardSections &&
        index >= displayedTransactionsCount &&
        index - displayedTransactionsCount < removingTransactions.size

    // The activity rendered at `index`, either a displayed one or one being removed.
    private fun activityAt(index: Int): MApiTransaction? = if (isRemovingActivityIndex(index)) {
        removingTransactions.getOrNull(index - displayedTransactionsCount)
    } else if (index < displayedTransactionsCount) {
        showingTransactions?.getOrNull(index)
    } else {
        null
    }

    // Diffs the previously displayed activities against the current ones and queues the
    // pushed-out tail for the collapse animation. Idempotent across rapid updates: already
    // queued ids are kept once, and anything that made it back into the displayed set is dropped.
    private fun queueRemovedActivities(previouslyDisplayed: List<MApiTransaction>) {
        if (!usesCardSections) return
        val transactions = showingTransactions ?: return
        val displayedIds = HashSet<String>(displayedTransactionsCount)
        for (i in 0 until displayedTransactionsCount) {
            displayedIds.add(transactions[i].getStableId())
        }
        removingTransactions.removeAll { displayedIds.contains(it.getStableId()) }
        val queuedIds = removingTransactions.mapTo(HashSet()) { it.getStableId() }
        for (transaction in previouslyDisplayed) {
            val id = transaction.getStableId()
            if (displayedIds.contains(id) || queuedIds.contains(id)) continue
            removingTransactions.add(transaction)
            queuedIds.add(id)
            // Safety net: a cell recycled mid-collapse never reports back, so the row must not
            // outlive the animation regardless.
            removalFallbackHandler.postDelayed(
                { finishRemovingActivity(id) },
                REMOVE_ANIMATION_FALLBACK_MS
            )
        }
    }

    private fun finishRemovingActivity(stableId: String) {
        if (!removingTransactions.removeAll { it.getStableId() == stableId }) return
        reloadData()
    }

    private fun clearRemovingActivities() {
        removingTransactions.clear()
        emptyCellCollapseAnimation?.cancel()
        removingEmptyCell = false
    }

    // The empty card stays rendered while it collapses under the first revealed activity, then
    // gets dropped in `finishRemovingEmptyCell`. Card sections only.
    private var removingEmptyCell = false
    private var emptyCellCollapseAnimation: SpringAnimation? = null

    private fun collapseEmptyCell(cell: EmptyCell) {
        if (emptyCellCollapseAnimation?.isRunning == true) return
        val startHeight = if (cell.height > 0) cell.height else cell.layoutParams.height
        if (startHeight <= 0 || areAnimationsSuspendedByOwner) {
            finishRemovingEmptyCell()
            return
        }
        // Mirror of the row reveal: the text is fully faded once the card is at 70% of its height.
        val fadeStartHeight = 0.7f * startHeight
        val fadeRange = startHeight - fadeStartHeight
        emptyCellCollapseAnimation = SpringAnimation(FloatValueHolder()).apply {
            setStartValue(startHeight.toFloat())
            spring = SpringForce(0f).apply {
                stiffness = 500f
                dampingRatio = SpringForce.DAMPING_RATIO_NO_BOUNCY
            }
            setMinValue(0f)
            addUpdateListener { _, value, _ ->
                cell.updateLayoutParams { height = value.toInt().coerceAtLeast(0) }
                cell.emptyView.alpha = ((value - fadeStartHeight) / fadeRange).coerceIn(0f, 1f)
            }
            addEndListener { _, _, _, _ ->
                emptyCellCollapseAnimation = null
                finishRemovingEmptyCell()
            }
            start()
        }
    }

    private fun finishRemovingEmptyCell() {
        if (!removingEmptyCell) return
        removingEmptyCell = false
        reloadData()
        recyclerView.doOnNextLayout {
            if (dataSource?.isDestroyed != false || !isVisible ||
                recyclerView.scrollState != RecyclerView.SCROLL_STATE_IDLE ||
                recyclerView.getOverScrollOffset() != 0f
            ) {
                return@doOnNextLayout
            }
            scrollListener.onScrolled(recyclerView, 0, 0)
            scrollEnded()
        }
    }

    private val showsShowAllActivitiesRow: Boolean
        get() = usesCardSections &&
            (showingTransactions?.size ?: 0) > 0 &&
            !allActivitiesFitCard

    // Set by the owner while a screen transition runs over the list.
    var areAnimationsSuspendedByOwner = false
        set(value) {
            if (field == value) return
            field = value
            applyAssetAnimationsSuspended()
        }

    private val areAssetAnimationsSuspended: Boolean
        get() = areAnimationsSuspendedByOwner ||
            recyclerView.scrollState != RecyclerView.SCROLL_STATE_IDLE

    private fun applyAssetAnimationsSuspended() {
        assetsCell?.setAnimationsSuspended(areAssetAnimationsSuspended)
    }

    // The collectibles card is only laid out when the account has something to show in it.
    private var showsCollectiblesCard = false

    private fun refreshCollectiblesCard(accountId: String) {
        val activeData = NftStore.nftData?.takeIf { it.accountId == accountId }
        if (activeData?.cachedNfts != null) {
            applyCollectiblesCardVisibility(accountId, NftStore.hasVisibleNfts(accountId))
            return
        }
        collectiblesExecutor.execute {
            val hasNfts = NftStore.hasVisibleNfts(accountId)
            post { applyCollectiblesCardVisibility(accountId, hasNfts) }
        }
    }

    private fun applyCollectiblesCardVisibility(accountId: String, hasNfts: Boolean) {
        if (accountId != showingAccountId || hasNfts == showsCollectiblesCard) return
        showsCollectiblesCard = hasNfts
        if (usesCardSections) reloadData()
    }

    /** Re-evaluates the collectibles card after the account's NFTs changed. */
    fun nftsUpdated() {
        val accountId = showingAccountId ?: return
        refreshCollectiblesCard(accountId)
    }

    /**
     * Set alpha on recyclerView children for sections other than header and actions.
     * This allows header and actions to remain visible while transactions fade.
     */
    private fun setChildrenAlpha(alpha: Float) {
        val newHeaderReservedActionsCell = dataSource?.activityListReserveActionsCell()
        if (childrenAlpha == alpha &&
            headerReservedActionsCell == newHeaderReservedActionsCell
        ) {
            return
        }
        headerReservedActionsCell = newHeaderReservedActionsCell
        childrenAlpha = alpha
        applyChildrenAlpha()
    }

    private fun applyChildrenAlpha() {
        val layoutManager = recyclerView.layoutManager as? LinearLayoutManager ?: return
        var itemCursor = layoutManager.findFirstVisibleItemPosition()
        if (itemCursor == RecyclerView.NO_POSITION) return
        while (true) {
            val child = layoutManager.findViewByPosition(itemCursor++) ?: break
            child.alpha = if (stickyCells.contains(child)) 1f else childrenAlpha
        }
        recyclerView.invalidate()
    }

    private var childrenFadeAnimator: ValueAnimator? = null
    private fun fadeInChildren() {
        childrenFadeAnimator?.cancel()
        childrenFadeAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = AnimationConstants.QUICK_ANIMATION
            interpolator = DecelerateInterpolator()
            addUpdateListener { animation ->
                setChildrenAlpha(animation.animatedValue as Float)
            }
            doOnCancel {
                headerReservedActionsCell = dataSource?.activityListReserveActionsCell()
            }
            doOnEnd {
                headerReservedActionsCell = dataSource?.activityListReserveActionsCell()
            }
            start()
        }
    }

    val isGeneralDataAvailable: Boolean
        get() {
            if (BalanceStore.isAccountNew(showingAccountId)) return true
            return TokenStore.swapAssetsLoaded &&
                TokenStore.loadedAllTokens &&
                !BalanceStore.getBalances(showingAccountId).isNullOrEmpty() &&
                (
                    !isMainnetAccount ||
                        StakingStore.getStakingState(showingAccountId ?: "") != null ||
                        WGlobalStorage.getAccountTonAddress(showingAccountId ?: "") == null
                    )
        }

    var showingTransactions: List<MApiTransaction>? = null
        private set

    internal var activityLoader: IActivityLoader? = null

    private val skeletonRecyclerView: WRecyclerView by lazy {
        object : WRecyclerView(dataSource!!) {
            @SuppressLint("ClickableViewAccessibility")
            override fun onTouchEvent(event: MotionEvent): Boolean = false
        }.apply {
            adapter = rvSkeletonAdapter
            setLayoutManager(LinearLayoutManager(context))
            setItemAnimator(null)
            clipToPadding = false
            alpha = 0f
            isInvisible = true
        }
    }
    private val rvSkeletonAdapter =
        WRecyclerViewAdapter(
            WeakReference(this),
            arrayOf(
                HEADER_CELL,
                SKELETON_HEADER_CELL,
                SKELETON_CELL,
                TABLET_ASSETS_SKELETON_CELL
            )
        ).apply {
            setHasStableIds(true)
        }

    val rvLayoutManager = object : LinearLayoutManagerAccurateOffset(context) {
        override fun canScrollVertically(): Boolean =
            !skeletonView.isVisible && dataSource?.phoneHeaderView?.isAnimating != true

        override fun onLayoutCompleted(state: RecyclerView.State) {
            super.onLayoutCompleted(state)
            updateCollapseGap()
        }
    }.apply {
        isSmoothScrollbarEnabled = true
    }

    private var ignoreScrolls = false

    private var scrollListener = object : RecyclerView.OnScrollListener() {
        override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
            super.onScrolled(recyclerView, dx, dy)
            val dataSource = dataSource ?: return
            if (ignoreScrolls || !isVisible) return
            val layoutManager =
                recyclerView.layoutManager as? LinearLayoutManagerAccurateOffset ?: return
            val firstVisibleItem = layoutManager.findFirstVisibleItemPosition()
            val computedOffset =
                if (firstVisibleItem < 2) recyclerView.computeVerticalScrollOffset() else LARGE_INT
            delegate?.updateScroll(computedOffset)
            // endSorting()
        }

        private var prevState = RecyclerView.SCROLL_STATE_IDLE
        override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) {
            super.onScrollStateChanged(recyclerView, newState)
            applyAssetAnimationsSuspended()
            val dataSource = dataSource ?: return
            if (newState == RecyclerView.SCROLL_STATE_DRAGGING &&
                prevState == RecyclerView.SCROLL_STATE_SETTLING
            ) {
                // Scrolling again, without going to idle => end previous scroll
                scrollEnded()
            }
            if (newState == RecyclerView.SCROLL_STATE_SETTLING ||
                newState == RecyclerView.SCROLL_STATE_IDLE
            ) {
                this@ActivityListView.recyclerView.setBounceBackSkipValue(0)
                dataSource.phoneHeaderView.isExpandAllowed = false
                ignoreScrolls =
                    dataSource.recyclerViewModeValue() == HomeHeaderView.Mode.Expanded &&
                    dataSource.phoneHeaderView.mode == HomeHeaderView.Mode.Collapsed &&
                    recyclerView.computeVerticalScrollOffset() <
                    dataSource.phoneHeaderView.diffPx
                if (newState == RecyclerView.SCROLL_STATE_IDLE) {
                    scrollEnded()
                } else {
                    // Usual fling should be stopped, if the header is collapsed partially.
                    if (dataSource.recyclerViewModeValue() == HomeHeaderView.Mode.Expanded &&
                        dataSource.phoneHeaderView.mode == HomeHeaderView.Mode.Collapsed &&
                        recyclerView.computeVerticalScrollOffset() <
                        dataSource.phoneHeaderView.diffPx
                    ) {
                        recyclerView.stopScroll()
                        scrollEnded()
                    }
                }
            }
            if (recyclerView.scrollState != RecyclerView.SCROLL_STATE_IDLE) {
                dataSource.heavyAnimationInProgress()
                if (recyclerView.computeVerticalScrollOffset() == 0) {
                    delegate?.pauseBlurViews()
                }
            } else {
                dataSource.executeWithLowPriority {
                    if (recyclerView.scrollState == RecyclerView.SCROLL_STATE_IDLE) {
                        dataSource.heavyAnimationDone()
                    }
                }
            }
            prevState = newState
        }
    }

    private val activitySectionBackgroundDecoration = ActivitySectionBackgroundDecoration(
        firstPosition = {
            recyclerViewNumberOfItems(recyclerView, HEADER_SECTION) +
                recyclerViewNumberOfItems(recyclerView, PROMOTIONS_SECTION) +
                recyclerViewNumberOfItems(recyclerView, MULTISIG_WARNING_SECTION) +
                recyclerViewNumberOfItems(recyclerView, OPERATIONS_SECTION) +
                recyclerViewNumberOfItems(recyclerView, ASSETS_SECTION) +
                recyclerViewNumberOfItems(recyclerView, ADDON_SECTION) +
                if (usesCardSections) {
                    0
                } else {
                    recyclerViewNumberOfItems(
                        recyclerView,
                        EMPTY_VIEW_SECTION
                    )
                }
        },
        rowCount = {
            recyclerViewNumberOfItems(recyclerView, TRANSACTION_SECTION) +
                if (usesCardSections) {
                    recyclerViewNumberOfItems(recyclerView, EMPTY_VIEW_SECTION)
                } else if (showingTransactions != null && activityLoader?.loadedAll != true) {
                    1
                } else {
                    0
                }
        }
    )

    private var isShowingRecyclerView = false
    private var contentShownCallback: (() -> Unit)? = null

    /**
     * Runs [callback] once the list has replaced its skeleton with cached content, or at once when
     * the content still depends on the network.
     */
    fun doOnCachedContentShown(callback: () -> Unit) {
        val accountId = showingAccountId
        val hasCachedContent = accountId != null && isGeneralDataAvailable &&
            WGlobalStorage.hasCachedActivities(accountId, null)
        if (isShowingRecyclerView || !hasCachedContent) {
            callback()
            return
        }
        contentShownCallback = callback
    }

    val recyclerView: WRecyclerView by lazy {
        WRecyclerView(context).apply {
            clipChildren = false
            clipToPadding = false
            adapter = rvAdapter
            setLayoutManager(rvLayoutManager)
            addItemDecoration(activitySectionBackgroundDecoration)
            addOnScrollListener(scrollListener)
            setOnOverScrollListener { isTouchActive, newState, suggestedOffset, velocity ->
                val dataSource = dataSource ?: return@setOnOverScrollListener
                if (showingTransactions == null || !isGeneralDataAvailable) {
                    return@setOnOverScrollListener
                }
                var offset = suggestedOffset
                if (
                    (
                    suggestedOffset > 0f &&
                        dataSource.phoneHeaderView.mode == HomeHeaderView.Mode.Expanded &&
                        dataSource.phoneHeaderView.mode == dataSource.recyclerViewModeValue()
                    )
                ) {
                    offset = 0f
                    recyclerView.removeOverScroll()
                }
                if (newState == IOverScrollState.STATE_IDLE) {
                    dataSource.heavyAnimationDone()
                } else {
                    dataSource.heavyAnimationInProgress()
                }
                val isGoingBack = newState == IOverScrollState.STATE_BOUNCE_BACK
                if (isGoingBack &&
                    dataSource.recyclerViewModeValue() != dataSource.phoneHeaderView.mode
                ) {
                    val prevOverscroll = recyclerView.getOverScrollOffset()
                    if (dataSource.phoneHeaderView.mode == HomeHeaderView.Mode.Expanded) {
                        recyclerView.getOverScrollOffset()
                        val newOffset =
                            if (!expandingProgrammatically) {
                                (
                                    dataSource.phoneHeaderView.diffPx -
                                        prevOverscroll
                                    ).toInt()
                            } else {
                                0
                            }
                        expandingProgrammatically = false
                        ignoreScrolls = true
                        updateCollapseGap()
                        recyclerView.scrollBy(0, newOffset)
                        recyclerView.post {
                            recyclerView.smoothScrollBy(
                                0,
                                -recyclerView.computeVerticalScrollOffset()
                            )
                        }
                    } else {
                        val newOffset =
                            (
                                dataSource.phoneHeaderView.collapsedHeight -
                                    dataSource.phoneHeaderView.expandedContentHeight -
                                    prevOverscroll
                                ).toInt()
                        ignoreScrolls = true
                        recyclerView.scrollBy(0, newOffset)
                        recyclerView.smoothScrollBy(0, -recyclerView.computeVerticalScrollOffset())
                    }
                    delegate?.headerModeChanged()
                    if (offset == 0f) {
                        ignoreScrolls = false
                    }
                    return@setOnOverScrollListener
                }
                if (offset == 0f) ignoreScrolls = false
                delegate?.updateScroll(
                    -offset.toInt() + recyclerView.computeVerticalScrollOffset(),
                    velocity,
                    isGoingBack
                )
                dataSource.phoneHeaderView.isExpandAllowed = isTouchActive
            }
            onFlingListener = object : RecyclerView.OnFlingListener() {
                override fun onFling(velocityX: Int, velocityY: Int): Boolean =
                    if (dataSource?.phoneHeaderView?.mode == HomeHeaderView.Mode.Expanded) {
                        adjustScrollingPosition()
                    } else {
                        false
                    }
            }
            descendantFocusability = FOCUS_BLOCK_DESCENDANTS
            setPadding(0, 0, 0, dataSource?.navigationController?.getSystemBars()?.bottom ?: 0)
            clipToPadding = false
            setItemAnimator(null)
        }
    }
    private val rvAdapter: WRecyclerViewAdapter by lazy {
        WRecyclerViewAdapter(
            WeakReference(this),
            arrayOf(
                HEADER_CELL,
                ACTIONS_CELL,
                MULTISIG_WARNING_CELL,
                OPERATIONS_CELL,
                ADDON_CELL,
                ASSETS_CELL,
                TRANSACTION_CELL,
                TRANSACTION_SMALL_CELL,
                TRANSACTION_SMALL_FIRST_IN_DAY_CELL,
                EMPTY_VIEW_CELL,
                BLACK_CELL,
                SKELETON_CELL,
                TOKENS_CELL,
                ACTIVITY_TITLE_CELL,
                SHOW_ALL_ACTIVITIES_CELL,
                PROMOTIONS_CELL,
                EXPLORE_CELL
            )
        ).apply {
            setHasStableIds(true)
        }
    }

    private val skeletonView = SkeletonView(context)

    private val infoBanners: List<ApiPromotion>
        get() = showingAccountId?.let { dataSource?.activityListInfoBanners(it) }.orEmpty()

    private var showsInfoBanners = false
    private val promotionStackView by lazy {
        InfoBannerStackView(context).apply {
            descriptionFormatter = { text ->
                MarkdownParser.parse(text, WColor.SecondaryText.color, null, detectsUrls = false)
            }
            bottomSpacing = ViewConstants.GAP.dp
            onTransitionFinished = {
                val shouldShow = infoBanners.isNotEmpty() || isPresenting
                if (showsInfoBanners != shouldShow) {
                    showsInfoBanners = shouldShow
                    reloadData()
                }
            }
        }
    }
    private val promotionsCell by lazy {
        WCell(
            context,
            ViewGroup.LayoutParams(
                LayoutParams.MATCH_PARENT,
                LayoutParams.WRAP_CONTENT
            )
        ).apply {
            clipChildren = false
            clipToPadding = false
            addView(
                promotionStackView,
                ViewGroup.LayoutParams(0, LayoutParams.WRAP_CONTENT)
            )
            setConstraints {
                toTop(promotionStackView)
                toStart(promotionStackView)
                toEnd(promotionStackView)
                toBottom(promotionStackView)
            }
        }
    }

    private fun configureInfoBanners(animated: Boolean = true) {
        val accountId = showingAccountId
        promotionStackView.onAction = { promotion ->
            if (accountId != null && accountId == showingAccountId) {
                delegate?.onInfoBannerAction(accountId, promotion)
            }
        }
        promotionStackView.onDismiss = { promotion ->
            if (accountId != null && accountId == showingAccountId) {
                delegate?.onInfoBannerDismiss(accountId, promotion)
            }
        }
        promotionStackView.configure(infoBanners, animated)
        showsInfoBanners = infoBanners.isNotEmpty() || promotionStackView.isPresenting
    }

    fun infoBannersUpdated() {
        val hadBanners = showsInfoBanners
        configureInfoBanners()
        if (hadBanners != showsInfoBanners) reloadData()
    }

    private var skeletonEmptyHeaderCell: WCell? = null
    val headerCell = HeaderSpaceCell(context)
    val actionsCell = WCell(context).apply {
        clipChildren = false
        clipToPadding = false
    }

    private val isWideLayout: Boolean
        get() = dataSource?.isWideHome == true

    private var tabletActionsView: TabletHeaderActionsView? = null

    // Ensure the tablet per-instance actions view exists, is mounted inside the actions placeholder
    // cell, and reflects the current account. Called when binding the actions cell on wide layout.
    private fun mountTabletActionsView() {
        val view = tabletActionsView ?: TabletHeaderActionsView(
            context,
            TabletHeaderActionsView.headerTabs(context, true),
            onClick = onClick@{ identifier ->
                if (skeletonVisible) return@onClick
                delegate?.onHeaderAction(HeaderActionsView.Identifier.valueOf(identifier.name))
            }
        ).also { tabletActionsView = it }
        if (view.parent !== actionsCell) {
            (view.parent as? android.view.ViewGroup)?.removeView(view)
            actionsCell.removeAllViews()
            actionsCell.addView(
                view,
                android.view.ViewGroup.LayoutParams(
                    LayoutParams.MATCH_PARENT,
                    LayoutParams.MATCH_PARENT
                )
            )
        }
        view.updateActions(AccountStore.accountById(showingAccountId))
        view.updateTheme()
        applyTabletActionsAlpha()
    }

    var tabletActionsAlpha = 1f
        set(value) {
            field = value
            applyTabletActionsAlpha()
        }

    private fun applyTabletActionsAlpha() {
        val isViewOnly = AccountStore.accountById(showingAccountId)?.isViewOnly == true
        tabletActionsView?.alpha = if (isViewOnly) 0f else tabletActionsAlpha
    }

    fun updateActionsView() {
        tabletActionsView?.updateActions(AccountStore.accountById(showingAccountId))
    }

    val stickyCells = setOf(headerCell, actionsCell)
    var assetsCell: IHomeAssetsCell? = null
    var tokensCell: HomeTokensCell? = null

    private val activityTitleCell: HeaderCell by lazy {
        HeaderCell(context, drawsBackground = false).apply {
            configure(
                LocaleController.getString("Activity"),
                titleColor = WColor.Tint,
                topRounding = HeaderCell.TopRounding.NORMAL
            )
        }
    }

    private val showAllActivitiesCellLazy = lazy {
        WCell(
            context,
            ViewGroup.LayoutParams(LayoutParams.MATCH_PARENT, SHOW_ALL_ROW_HEIGHT.dp)
        ).apply {
            val showAllView = ShowAllView(context, UIComponentsR.id.activity_menu_button).apply {
                configure(
                    icon = io.mywallet.app_air.icons.R.drawable.ic_show_all,
                    text = LocaleController.getString("Show All Actions")
                )
                setCounter(null)
                onTap = { openAllActivities() }
                onMenuTap = { anchorView -> presentActivitiesTopLimitMenu(anchorView) }
            }
            addView(showAllView, LayoutParams(LayoutParams.MATCH_PARENT, SHOW_ALL_ROW_HEIGHT.dp))
            setConstraints {
                toTop(showAllView)
                toCenterX(showAllView)
            }
        }
    }
    private val showAllActivitiesCell: WCell by showAllActivitiesCellLazy

    private val exploreCell: HomeExploreCell by lazy {
        HomeExploreCell(
            context,
            onMarketTap = { tabsVC?.switchToMarket() },
            onFuturesTap = { tabsVC?.switchToFutures() },
            onAddonTap = { tabId -> tabsVC?.switchToAddonTab(tabId) },
            onAppsTap = { tabsVC?.switchToExplore() }
        )
    }

    private val tabsVC: ITabsVC?
        get() = dataSource?.window?.topNavigationController?.viewControllers
            ?.firstOrNull() as? ITabsVC

    // The "Show All" row entered the card on the latest update (activities outgrew the card):
    // its next bind reveals it by growing from zero.
    private var pendingShowAllRowReveal = false
    private var showAllRowShown = false
    private var showAllRowRevealAnimation: SpringAnimation? = null

    private fun revealShowAllActivitiesRow() {
        val targetHeight = SHOW_ALL_ROW_HEIGHT.dp
        val content = showAllActivitiesCell.getChildAt(0)
        showAllRowRevealAnimation?.cancel()
        if (!WGlobalStorage.getAreAnimationsActive() || areAnimationsSuspendedByOwner) {
            resetShowAllActivitiesRow()
            return
        }
        val startHeight = 0f
        showAllActivitiesCell.updateLayoutParams { height = startHeight.toInt() }
        content?.alpha = 0f
        // Content fades in over the last 30% of the growth, mirroring the activity row reveal.
        val fadeStartHeight = 0.7f * targetHeight
        val fadeRange = targetHeight - fadeStartHeight
        showAllRowRevealAnimation = SpringAnimation(FloatValueHolder()).apply {
            setStartValue(startHeight)
            spring = SpringForce(targetHeight.toFloat()).apply {
                stiffness = 500f
                dampingRatio = SpringForce.DAMPING_RATIO_NO_BOUNCY
            }
            addUpdateListener { _, value, _ ->
                showAllActivitiesCell.updateLayoutParams { height = value.toInt() }
                content?.alpha = ((value - fadeStartHeight) / fadeRange).coerceIn(0f, 1f)
            }
            addEndListener { _, canceled, _, _ ->
                if (!canceled) resetShowAllActivitiesRow()
            }
        }
        showAllRowRevealAnimation?.start()
    }

    private fun resetShowAllActivitiesRow() {
        if (!showAllActivitiesCellLazy.isInitialized()) return
        val targetHeight = SHOW_ALL_ROW_HEIGHT.dp
        if (showAllActivitiesCell.layoutParams.height != targetHeight) {
            showAllActivitiesCell.updateLayoutParams { height = targetHeight }
        }
        showAllActivitiesCell.getChildAt(0)?.alpha = 1f
    }

    private fun updateActivityCardCellsTheme() {
        activityTitleCell.updateTheme()
        if (!showAllActivitiesCellLazy.isInitialized()) return
        (showAllActivitiesCell.getChildAt(0) as? ShowAllView)?.updateTheme()
    }

    private fun openAllActivities() {
        val dataSource = dataSource ?: return
        val accountId = showingAccountId ?: return
        val window = dataSource.window ?: return
        val navVC = WNavigationController(
            window,
            WNavigationController.PresentationConfig.PreferredFullScreen
        )
        navVC.setRoot(
            AllActivitiesVC(context, accountId) { transaction ->
                delegate?.onTransactionTap(accountId, transaction)
            }
        )
        window.present(navVC)
    }

    private fun presentActivitiesTopLimitMenu(anchorView: View) {
        val accountId = showingAccountId ?: return
        homeActivitiesLimit = WGlobalStorage.getHomeActivitiesTopLimit(accountId)
        val items = HOME_ACTIVITIES_TOP_LIMITS.map { option ->
            WMenuPopup.Item(
                WMenuPopup.Item.Config.SelectableItem(
                    title = LocaleController.getString("Top $option"),
                    subtitle = null,
                    isSelected = homeActivitiesLimit == option
                ),
                hasSeparator = false
            ) {
                setHomeActivitiesTopLimit(option)
            }.apply {
                testViewId = when (option) {
                    5 -> UIComponentsR.id.activity_menu_top_5
                    10 -> UIComponentsR.id.activity_menu_top_10
                    30 -> UIComponentsR.id.activity_menu_top_30
                    else -> null
                }
            }
        }
        WMenuPopup.present(
            anchorView,
            items,
            popupWidth = LayoutParams.WRAP_CONTENT,
            positioning = WMenuPopup.Positioning.ALIGNED,
            centerHorizontally = true,
            windowBackgroundStyle = WMenuPopup.BackgroundStyle.Cutout.fromView(
                anchorView,
                roundRadius = 16f.dp
            ),
            usePillShadow = true
        )
    }

    private fun setHomeActivitiesTopLimit(limit: Int) {
        val accountId = showingAccountId ?: return
        if (limit == homeActivitiesLimit) return
        val isReducing = limit < homeActivitiesLimit
        homeActivitiesLimit = limit
        WGlobalStorage.setHomeActivitiesTopLimit(accountId, limit)
        activityLoader?.setMinimumVisibleCount(if (usesCardSections) limit + 2 else 0)
        clearRemovingActivities()
        showAllRowShown = showsShowAllActivitiesRow
        oldDisplayedTransactions = showingTransactions?.take(displayedTransactionsCount)
        reloadData()
        if (isReducing) scrollAssetsCellToVisible(activityTitleCell)
    }

    // The shown account's operations in progress, of every kind
    private var operationCards = emptyList<OperationDisplayData>()
    private val operationsCarousel by lazy {
        OperationsCarouselView(
            context,
            onTap = { id -> dataSource?.let { OperationsRouter.open(it, id) } },
            onAction = { id -> dataSource?.let { OperationsRouter.performAction(it, id) } },
            // The list already pads its sections
            contentInset = { 0 }
        ).apply { id = generateViewId() }
    }
    private val operationsCell: WCell by lazy {
        WCell(
            context,
            ViewGroup.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)
        ).apply {
            addView(
                operationsCarousel,
                LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)
            )
            setConstraints {
                toTop(operationsCarousel, 16f)
                toCenterX(operationsCarousel)
                toBottom(operationsCarousel, ViewConstants.GAP.toFloat())
            }
        }
    }

    private val operationsObserver = object : WalletCore.EventObserver {
        override fun onWalletEvent(walletEvent: WalletEvent) {
            // Operations of a feature the backend turns off hide with it
            if (walletEvent == WalletEvent.OperationsUpdated ||
                walletEvent == WalletEvent.AddonsChanged ||
                walletEvent == WalletEvent.FuturesAvailabilityChanged
            ) {
                updateOperations()
            }
            // Rows name transfers to and from addons while they're on
            if (walletEvent == WalletEvent.ActivityNamesChanged ||
                walletEvent == WalletEvent.AddonsChanged
            ) {
                reloadTransactions()
            }
            if (addonSection?.refreshesOn(walletEvent) == true) updateAddonSection()
        }
    }

    // At most one addon shows a section on Home
    private val addonSection: AddonHomeSection? by lazy {
        UiAddon.all.firstNotNullOfOrNull {
            it.makeHomeSection(context) { dataSource as? WViewController }
        }
    }
    private var showsAddonSection = false
    private val addonCell: WCell by lazy {
        val view = addonSection!!.view
        if (view.id == NO_ID) view.id = generateViewId()
        WCell(
            context,
            ViewGroup.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)
        ).apply {
            addView(view, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
            setConstraints {
                toTop(view)
                toCenterX(view)
                toBottom(view, ViewConstants.GAP.toFloat())
            }
        }
    }

    // A section that comes or goes reloads the list; one that stays updates in place
    private fun updateAddonSection() {
        val shows = addonSection?.update(showingAccountId) == true
        if (shows != showsAddonSection) {
            showsAddonSection = shows
            reloadData()
        } else if (shows) {
            addonSection?.render()
        }
    }

    // A section that comes or goes reloads the list; one that stays updates its cards in place
    private fun updateOperations() {
        val cards = OperationsPresentation.makeCards(showingAccountId)
        val wasShown = operationCards.isNotEmpty()
        operationCards = cards
        if (wasShown != cards.isNotEmpty()) {
            rvAdapter.reloadData()
        } else if (wasShown) {
            operationsCarousel.configure(cards)
        }
    }

    private val showMultisigWarning: Boolean
        get() {
            val account = AccountStore.accountById(showingAccountId) ?: return false
            return account.isMultisig && !account.isViewOnly
        }
    private val multisigWarningCell: WCell by lazy {
        WCell(
            context,
            ViewGroup.LayoutParams(
                LayoutParams.MATCH_PARENT,
                LayoutParams.WRAP_CONTENT
            )
        ).apply {
            val banner = MultisigWalletWarningView(context)
            addView(
                banner,
                LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)
            )
            setConstraints {
                toTop(banner)
                toCenterX(banner)
                toBottom(banner, ViewConstants.GAP.toFloat())
            }
        }
    }

    // Owns the home assets ViewControllers so they survive a phone<->tablet cell swap (see
    // HomeAssetsVCPool). Created on first cell build; destroyed once in onDestroy. Per-ActivityListView
    // (prev/current/next each have their own account, hence their own pool).
    private var assetsVCPool: HomeAssetsVCPool? = null

    // On wide layout the assets are shown as side-by-side columns (HomeTabletAssetsCell); on phone
    // as a paged segmented control (HomePhoneAssetsCell). Both share the IHomeAssetsCell surface.
    private fun createAssetsCell(dataSource: T): IHomeAssetsCell {
        val window = dataSource.window!!
        val navigationController = dataSource.navigationController!!
        val pool = assetsVCPool ?: HomeAssetsVCPool(
            context,
            window,
            navigationController,
            showingAccountId ?: ""
        ).also { assetsVCPool = it }
        val heightChanged = {}
        val onAssetsShown = onAssetsShown@{
            if (showingAccountId == null) return@onAssetsShown
            assetsShown = true
            updateSkeletonState(animated = true)
        }
        val onReorderingRequested = { reordering: Boolean ->
            if (reordering) delegate?.startSorting() else delegate?.endSorting()
            Unit
        }
        val onForceEndReorderingRequested = {
            delegate?.endSorting()
            Unit
        }
        val onSelectionRequested = { selectedCount: Int, shouldShowTransferActions: Boolean ->
            delegate?.startSelectionMode(selectedCount, shouldShowTransferActions)
            Unit
        }
        val onSelectionChanged = {
                selectedCount: Int,
                animationMode: TitleAnimationMode?,
                isInSelectionMode: Boolean,
                shouldShowTransferActions: Boolean
            ->
            if (isInSelectionMode) {
                delegate?.updateSelectionMode(
                    selectedCount,
                    animationMode,
                    shouldShowTransferActions
                )
            } else {
                delegate?.endSelectionMode()
            }
            Unit
        }
        val onDetailsOpened = {
            delegate?.endSelectionMode()
            Unit
        }
        val cell: IHomeAssetsCell = if (isWideLayout) {
            HomeTabletAssetsCell(
                context,
                pool = pool,
                navigationController = navigationController,
                showingAccountId = showingAccountId ?: "",
                heightChanged = heightChanged,
                onAssetsShown = onAssetsShown,
                onReorderingRequested = onReorderingRequested,
                onSelectionRequested = onSelectionRequested,
                onSelectionChanged = onSelectionChanged,
                onDetailsOpened = onDetailsOpened,
                onHorizontalScroll = { delegate?.onTopItemHorizontalScroll() }
            )
        } else {
            HomePhoneAssetsCell(
                context,
                pool = pool,
                window = window,
                navigationController = navigationController,
                showingAccountId = showingAccountId ?: "",
                heightChanged = heightChanged,
                // With separate cards the tokens card decides; cached NFTs must not end the skeleton.
                onAssetsShown = if (usesCardSections) ({}) else onAssetsShown,
                onReorderingRequested = onReorderingRequested,
                onForceEndReorderingRequested = onForceEndReorderingRequested,
                onSelectionRequested = onSelectionRequested,
                onSelectionChanged = onSelectionChanged,
                onDetailsOpened = onDetailsOpened,
                excludeTokens = usesCardSections
            ).also { collectiblesCell ->
                if (usesCardSections) {
                    tokensCell = HomeTokensCell(
                        context,
                        pool = pool,
                        showingAccountId = showingAccountId ?: "",
                        collectiblesHost = collectiblesCell,
                        heightChanged = heightChanged,
                        onAssetsShown = onAssetsShown
                    ).apply {
                        onScrollToVisibleRequested = { scrollAssetsCellToVisible(this) }
                    }
                }
            }
        }
        cell.onScrollToVisibleRequested = { scrollAssetsCellToVisible() }
        cell.setAnimationsSuspended(areAssetAnimationsSuspended)
        return cell
    }

    init {
        WalletCore.registerObserver(operationsObserver)
        // Home loads the operations at launch, so it starts what keeps them running off screen
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            OperationsKeepAlive.start(context)
        }
        addView(recyclerView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(
            skeletonRecyclerView,
            LayoutParams(
                LayoutParams.MATCH_PARENT,
                LayoutParams.MATCH_PARENT
            )
        )
        addView(skeletonView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        insetsUpdated()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        updateSkeletonViews()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        val header = dataSource?.phoneHeaderView ?: return
        header.availableHeight = height
        if (header.mode == HomeHeaderView.Mode.Collapsed && recyclerView.hasOverScroll) {
            recyclerView.setMaxOverscrollOffset(
                if (header.canExpandForHeight) header.diffPx else 0f
            )
        }
    }

    override val isTinted = true
    override fun updateTheme() {
        rvAdapter.updateTheme()
        rvSkeletonAdapter.updateTheme()
        tokensCell?.updateTheme()
        recyclerView.invalidate()
        if (usesCardSections) updateActivityCardCellsTheme()
    }

    fun insetsUpdated() {
        val startInset = dataSource?.systemBarStartInset ?: 0
        val endInset = dataSource?.systemBarEndInset ?: 0
        baseBottomPadding = dataSource?.navigationController?.getSystemBars()?.bottom ?: 0
        recyclerView.setPaddingLocalized(
            ViewConstants.HORIZONTAL_PADDINGS.dp + additionalTabletPadding + startInset,
            recyclerView.paddingTop,
            ViewConstants.HORIZONTAL_PADDINGS.dp + endInset,
            baseBottomPadding + collapseGap
        )
        skeletonRecyclerView.setPaddingLocalized(
            ViewConstants.HORIZONTAL_PADDINGS.dp + additionalTabletPadding + startInset,
            skeletonRecyclerView.paddingTop,
            ViewConstants.HORIZONTAL_PADDINGS.dp + endInset,
            dataSource?.navigationController?.getSystemBars()?.bottom ?: 0
        )
    }

    // Bottom padding that lets short card content scroll far enough to collapse the header.
    private var baseBottomPadding = 0
    private var collapseGap = 0

    private fun updateCollapseGap() {
        val gap = if (usesCardSections) computeCollapseGap() else 0
        if (gap == collapseGap) return
        collapseGap = gap
        recyclerView.updatePadding(bottom = baseBottomPadding + collapseGap)
    }

    private fun computeCollapseGap(): Int {
        val dataSource = dataSource ?: return 0
        val itemCount = recyclerView.adapter?.itemCount ?: 0
        if (itemCount == 0 || recyclerView.height <= 0) return 0
        val lastBottom = rvLayoutManager.findViewByPosition(itemCount - 1)?.let { last ->
            rvLayoutManager.getDecoratedBottom(last)
        } ?: rvLayoutManager.estimateContentBottom(itemCount) ?: return 0
        // A collapsing empty card is measured as already gone, so the gap doesn't follow it.
        val removingEmptyCellHeight = if (removingEmptyCell) {
            recyclerView.children.firstOrNull { it is EmptyCell }?.height ?: 0
        } else {
            0
        }
        val contentBottom = lastBottom - removingEmptyCellHeight
        val currentOffset = recyclerView.computeVerticalScrollOffset()
        val contentTop = recyclerView.paddingTop - currentOffset
        val scrollable = contentBottom - contentTop +
            recyclerView.paddingTop + baseBottomPadding - recyclerView.height
        val header = dataSource.phoneHeaderView
        val collapseOffset = recyclerView.paddingTop +
            if (dataSource.recyclerViewModeValue() == HomeHeaderView.Mode.Expanded) {
                header.diffPx.roundToInt() + header.collapseExtraScrollPx
            } else if (header.mode == HomeHeaderView.Mode.Expanded) {
                header.diffPx.roundToInt()
            } else {
                0
            }
        return (max(collapseOffset, currentOffset) - scrollable).coerceAtLeast(0)
    }

    private fun updateHeaderCellHeight() {
        if (horizontalSwipeInProgress && headerCell.layoutParams.height >= 0) return
        val dataSource = dataSource ?: return
        val newHeight = dataSource.activityListViewHeaderHeight() + dataSource.swipeItemsOffset()
        if (newHeight == headerCell.layoutParams.height) return
        headerCell.updateLayoutParams {
            height = newHeight
        }
    }

    var showActions: Boolean = false
    fun updateActionsCell(): Boolean {
        val dataSource = dataSource ?: return false
        val shouldShowActions = dataSource.activityListReserveActionsCell()
        if (showActions != shouldShowActions) {
            reloadData()
            return true
        }
        return false
    }

    private fun updateSkeletonHeaderCellHeight() {
        if (horizontalSwipeInProgress &&
            (skeletonEmptyHeaderCell?.layoutParams?.height ?: -1) >= 0
        ) {
            return
        }
        val dataSource = dataSource ?: return
        val actionsHeight =
            if (dataSource.activityListReserveActionsCell()) {
                dataSource.activityListActionsCellHeight()
            } else {
                0
            }
        val newHeight = dataSource.activityListViewHeaderHeight() +
            dataSource.swipeItemsOffset() +
            actionsHeight
        if (newHeight == skeletonEmptyHeaderCell?.layoutParams?.height) return
        skeletonEmptyHeaderCell?.layoutParams = skeletonEmptyHeaderCell?.layoutParams?.apply {
            height = newHeight
        }
    }

    private fun updateSkeletonState(animated: Boolean) {
        if (isShowingRecyclerView) return // Already shown, no skeleton processes necessary.
        val animates = animated && !areAnimationsSuspendedByOwner

        val areActivitiesAvailable =
            !showingTransactions.isNullOrEmpty() || activityLoader?.loadedAll == true
        val assetsReady = assetsShown || dataSource?.activityListReserveAssetsCell() == false
        val shouldShowRecyclerView = isGeneralDataAvailable && areActivitiesAvailable && assetsReady
        val shouldFadeInRecyclerView =
            isInstantSwitchingAccount && shouldShowRecyclerView && !skeletonVisible

        val shouldHideSkeleton =
            skeletonAlphaFromLoadValue > 0 && (isInstantSwitchingAccount || shouldShowRecyclerView)
        val shouldShowSkeleton =
            !isInstantSwitchingAccount && !shouldShowRecyclerView

        when {
            shouldHideSkeleton -> hideSkeletons(animates)
            shouldShowSkeleton -> showSkeletons()
        }

        if (shouldShowRecyclerView) {
            isShowingRecyclerView = true
            reloadData()
            if (animates && shouldFadeInRecyclerView && alpha >= 0.1) {
                fadeInChildren()
            } else {
                setChildrenAlpha(1f)
            }
            contentShownCallback?.let {
                contentShownCallback = null
                it()
            }
        }
    }

    private fun updateSkeletonViews() {
        val skeletonViews = mutableListOf<View>()
        val skeletonViewsRadius = hashMapOf<Int, Float>()
        for (i in 1 until skeletonRecyclerView.childCount) {
            val child = skeletonRecyclerView.getChildAt(i)
            if (child is SkeletonContainer) {
                child.getChildViewMap().forEach {
                    skeletonViews.add(it.key)
                    skeletonViewsRadius[skeletonViews.lastIndex] = it.value
                }
            }
        }
        skeletonView.applyMask(skeletonViews, skeletonViewsRadius)
    }

    val skeletonVisible: Boolean
        get() {
            return skeletonAlphaFromLoadValue > 0 && hideSkeletonAnimation?.isRunning != true
        }

    private var skeletonsShownOnce = false
    private fun showSkeletons() {
        fun show() {
            if (!skeletonVisible) return
            applySkeletonAlpha()
        }
        hideSkeletonAnimation?.cancel()
        skeletonAlphaFromLoadValue = 1f
        if (!skeletonsShownOnce) {
            post {
                rvSkeletonAdapter.reloadData()
                post {
                    show()
                    skeletonsShownOnce = true
                }
            }
        } else {
            rvSkeletonAdapter.reloadData()
            show()
        }
    }

    private var hideSkeletonAnimation: ValueAnimator? = null
    private fun hideSkeletons(animated: Boolean) {
        if (skeletonAlphaFromLoadValue == 0f ||
            (animated && hideSkeletonAnimation?.isRunning == true)
        ) {
            return
        }
        if (!isVisible || !animated || alpha < 0.1) {
            hideSkeletonAnimation?.cancel()
            skeletonAlphaFromLoadValue = 0f
            applySkeletonAlpha()
        } else {
            hideSkeletonAnimation = ValueAnimator.ofFloat(skeletonAlphaFromLoadValue, 0f).apply {
                duration = AnimationConstants.QUICK_ANIMATION
                interpolator = DecelerateInterpolator()
                addUpdateListener { animation ->
                    skeletonAlphaFromLoadValue = animation.animatedValue as Float
                    applySkeletonAlpha()
                }
                start()
            }
        }
    }

    fun headerModeChanged() {
        val dataSource = dataSource ?: return
        updateHeaderHeights()
        skeletonRecyclerView.post {
            rvSkeletonAdapter.notifyItemChanged(0)
        }
        if (dataSource.phoneHeaderView.mode == HomeHeaderView.Mode.Collapsed) {
            recyclerView.setupOverScroll()
            recyclerView.setMaxOverscrollOffset(
                if (dataSource.phoneHeaderView.canExpandForHeight) {
                    dataSource.phoneHeaderView.diffPx
                } else {
                    0f
                }
            )
        } else if (isInvisible) {
            recyclerView.removeOverScroll()
        }
    }

    private fun applySkeletonAlpha() {
        val finalAlpha = skeletonAlphaFromLoadValue
        skeletonRecyclerView.alpha = finalAlpha
        skeletonView.alpha = finalAlpha

        if (finalAlpha > 0 && skeletonRecyclerView.isInvisible) {
            skeletonRecyclerView.isInvisible = false
            updateSkeletonViews()
            skeletonView.animate().cancel()
            skeletonView.startAnimating()
        } else if (finalAlpha == 0f && !skeletonRecyclerView.isInvisible) {
            if (skeletonView.isAnimating) {
                skeletonView.stopAnimating()
            } else {
                skeletonView.visibility = GONE
            }
            skeletonRecyclerView.visibility = INVISIBLE
        }
    }

    fun scrollEnded(overrideOffset: Int? = null) {
        val dataSource = dataSource ?: return
        if (dataSource.recyclerViewModeValue() != dataSource.phoneHeaderView.mode) {
            delegate?.headerModeChanged()
            if (rvLayoutManager.findFirstVisibleItemPosition() == 0 && !isWideLayout) {
                // Correct the scroll offset of the recycler view
                val correctionOffset = dataSource.phoneHeaderView.diffPx
                val scrollOffset = overrideOffset ?: recyclerView.computeVerticalScrollOffset()
                if (correctionOffset > scrollOffset) {
                    // Go to over-scroll
                    recyclerView.scrollBy(0, -correctionOffset.toInt())
                    if (scrollOffset != 0) {
                        recyclerView.comeBackFromOverScrollValue(
                            (correctionOffset - scrollOffset).toInt()
                        )
                    }
                } else if (usesCardSections) {
                    recyclerView.scrollBy(0, -correctionOffset.toInt())
                    val remainder = scrollOffset - correctionOffset.toInt()
                    if (remainder <= dataSource.phoneHeaderView.collapseExtraScrollPx) {
                        recyclerView.smoothScrollBy(0, -remainder)
                    } else {
                        adjustScrollingPosition()
                    }
                } else {
                    if (rvLayoutManager.findLastVisibleItemPosition() < rvAdapter.itemCount - 1) {
                        recyclerView.scrollBy(
                            0,
                            -correctionOffset.toInt()
                        )
                        adjustScrollingPosition()
                    }
                }
            }
        } else {
            adjustScrollingPosition()
            if (dataSource.phoneHeaderView.mode == HomeHeaderView.Mode.Expanded) {
                recyclerView.removeOverScroll()
            }
            updateCollapseGap()
        }
    }

    private fun adjustScrollingPosition(): Boolean {
        val dataSource = dataSource ?: return false
        if (dataSource.isWideHome) return false
        val scrollOffset = recyclerView.computeVerticalScrollOffset()
        when (dataSource.recyclerViewModeValue()) {
            HomeHeaderView.Mode.Expanded -> {
                if (scrollOffset > 0 &&
                    dataSource.phoneHeaderView.mode == HomeHeaderView.Mode.Expanded
                ) {
                    recyclerView.smoothScrollBy(0, -scrollOffset)
                    return true
                }
            }

            HomeHeaderView.Mode.Collapsed -> {
                if (scrollOffset in 0..92.dp) {
                    val canGoDown = recyclerView.canScrollVertically(1)
                    if (!canGoDown) return true
                    val adjustment =
                        if (!dataSource.activityListShouldSnapCollapsedHeader() ||
                            scrollOffset < 46.dp
                        ) {
                            -scrollOffset
                        } else {
                            92.dp - scrollOffset
                        }
                    if (adjustment != 0) {
                        recyclerView.smoothScrollBy(0, adjustment)
                        return true
                    }
                }
            }
        }
        return false
    }

    private var oldTransactions: Set<String>? = null
    private var oldTransactionsFirstDt: Date? = null

    // Activities rendered in the capped card before the latest update, in display order.
    private var oldDisplayedTransactions: List<MApiTransaction>? = null
    private var isApplyingUpdate = false

    // Off-screen lists defer data refreshes until they become visible again
    private var pendingTransactionsUpdate = false

    fun markTransactionsDirty() {
        pendingTransactionsUpdate = true
    }

    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        if (isVisible && pendingTransactionsUpdate) {
            transactionsUpdated(isUpdateEvent = false)
        }
    }

    private var hasHeldUpdateEvent = false

    fun transactionsUpdated(isUpdateEvent: Boolean) {
        // The first activities replace the skeleton at once; later refreshes wait for a reveal to end.
        if (!isShowingRecyclerView) {
            applyTransactionsUpdate(isUpdateEvent)
            return
        }
        hasHeldUpdateEvent = hasHeldUpdateEvent || isUpdateEvent
        RevealUpdates.runOrHold(this, this) {
            val isHeldUpdateEvent = hasHeldUpdateEvent
            hasHeldUpdateEvent = false
            applyTransactionsUpdate(isHeldUpdateEvent)
        }
    }

    private fun applyTransactionsUpdate(isUpdateEvent: Boolean) {
        if (showingAccountId == null || dataSource?.isDestroyed != false) return
        if (recyclerView.isComputingLayout) {
            recyclerView.post { transactionsUpdated(isUpdateEvent) }
            return
        }
        showingTransactions = activityLoader?.showingTransactions?.toList()
        pendingTransactionsUpdate = false
        updateSkeletonState(animated = true)
        if (usesCardSections) {
            val previouslyDisplayed = oldDisplayedTransactions
            if (isUpdateEvent && previouslyDisplayed != null) {
                queueRemovedActivities(previouslyDisplayed)
                if (previouslyDisplayed.isEmpty() && displayedTransactionsCount > 0) {
                    removingEmptyCell = true
                    removalFallbackHandler.postDelayed(
                        { finishRemovingEmptyCell() },
                        REMOVE_ANIMATION_FALLBACK_MS
                    )
                }
            }
            val showsRowNow = showsShowAllActivitiesRow
            pendingShowAllRowReveal = isUpdateEvent &&
                showsRowNow &&
                !showAllRowShown &&
                previouslyDisplayed != null
            showAllRowShown = showsRowNow
            oldDisplayedTransactions =
                showingTransactions?.take(displayedTransactionsCount)
        } else {
            clearRemovingActivities()
            pendingShowAllRowReveal = false
            showAllRowShown = false
            oldDisplayedTransactions = null
        }
        val shouldReloadActionsCellHeight = tabletActionsView?.isScrolling != true
        val shouldReloadAssetsCellHeight = assetsCell?.isDraggingCollectible != true
        val shouldShowActions = dataSource?.activityListReserveActionsCell()
        isApplyingUpdate = isUpdateEvent && oldTransactions != null
        if ((shouldReloadAssetsCellHeight && shouldReloadActionsCellHeight) ||
            showActions != shouldShowActions
        ) {
            reloadData()
        } else {
            reloadTransactions()
        }
        post {
            isApplyingUpdate = false
            showingTransactions?.let { showingTransactions ->
                oldTransactions =
                    showingTransactions.map { it.getStableId() }.toSet()
                oldTransactionsFirstDt = showingTransactions.firstOrNull()?.dt
            } ?: run {
                oldTransactions = null
                oldTransactionsFirstDt = null
            }
        }
    }

    internal fun reloadData() {
        if (recyclerView.isComputingLayout) {
            recyclerView.post { reloadData() }
            return
        }
        showActions = dataSource?.activityListReserveActionsCell() == true
        rvAdapter.reloadData()
    }

    private fun reloadTransactions() {
        val startInt =
            recyclerViewNumberOfItems(recyclerView, HEADER_SECTION) +
                recyclerViewNumberOfItems(recyclerView, PROMOTIONS_SECTION) +
                recyclerViewNumberOfItems(recyclerView, MULTISIG_WARNING_SECTION) +
                recyclerViewNumberOfItems(recyclerView, OPERATIONS_SECTION) +
                recyclerViewNumberOfItems(recyclerView, ASSETS_SECTION) +
                recyclerViewNumberOfItems(recyclerView, ADDON_SECTION)
        val count =
            recyclerViewNumberOfItems(recyclerView, TRANSACTION_SECTION) +
                recyclerViewNumberOfItems(recyclerView, EMPTY_VIEW_SECTION) +
                recyclerViewNumberOfItems(recyclerView, LOADING_SECTION)
        val trailingCount = recyclerViewNumberOfItems(recyclerView, EXPLORE_SECTION)
        if (rvAdapter.itemCount != startInt + count + trailingCount) {
            reloadData()
        } else if (count > 0) {
            rvAdapter.reloadRange(startInt, count)
        }
    }

    // RECYCLER VIEW ///////////////////////////////////////////////////////////////////////////////
    override fun recyclerViewNumberOfSections(rv: RecyclerView): Int = when (rv) {
        recyclerView -> {
            if (isShowingRecyclerView || isGeneralDataAvailable) SECTION_COUNT else 1
        }

        skeletonRecyclerView -> {
            2
        }

        else -> {
            0
        }
    }

    override fun recyclerViewNumberOfItems(rv: RecyclerView, section: Int): Int {
        when (rv) {
            recyclerView -> {
                return when (section) {
                    HEADER_SECTION -> {
                        if (showActions) 2 else 1
                    }

                    PROMOTIONS_SECTION -> if (showsInfoBanners) 1 else 0

                    MULTISIG_WARNING_SECTION -> if (showMultisigWarning) 1 else 0

                    OPERATIONS_SECTION -> if (operationCards.isEmpty()) 0 else 1

                    ADDON_SECTION -> if (showsAddonSection) 1 else 0

                    ASSETS_SECTION -> if (dataSource?.activityListReserveAssetsCell() ==
                        false
                    ) {
                        0
                    } else if (usesCardSections) {
                        if (showsCollectiblesCard) 4 else 2
                    } else {
                        2
                    }

                    TRANSACTION_SECTION -> if (usesCardSections) {
                        // Title row + capped activities + "Show All" row.
                        if (showingTransactions == null) {
                            0
                        } else {
                            1 + displayedTransactionsCount + removingTransactionsCount +
                                (if (showsShowAllActivitiesRow) 1 else 0)
                        }
                    } else {
                        showingTransactions?.size ?: 0
                    }

                    EMPTY_VIEW_SECTION -> {
                        if (showingTransactions?.isEmpty() == true || removingEmptyCell) {
                            1
                        } else {
                            0
                        }
                    }

                    LOADING_SECTION -> {
                        if (usesCardSections) 0 else 1
                    }

                    // Gap + card.
                    EXPLORE_SECTION -> if (usesCardSections && showingTransactions != null) 2 else 0

                    else -> throw Error()
                }
            }

            skeletonRecyclerView -> {
                return if (section == 0) 1 else 100
            }

            else -> {
                return 0
            }
        }
    }

    override fun recyclerViewCellType(rv: RecyclerView, indexPath: IndexPath): WCell.Type {
        when (rv) {
            recyclerView -> {
                return when (indexPath.section) {
                    HEADER_SECTION -> {
                        if (indexPath.row == 0) HEADER_CELL else ACTIONS_CELL
                    }

                    PROMOTIONS_SECTION -> PROMOTIONS_CELL

                    MULTISIG_WARNING_SECTION -> {
                        MULTISIG_WARNING_CELL
                    }

                    OPERATIONS_SECTION -> OPERATIONS_CELL

                    ADDON_SECTION -> ADDON_CELL

                    ASSETS_SECTION -> {
                        if (usesCardSections) {
                            when (indexPath.row) {
                                0 -> TOKENS_CELL
                                2 -> ASSETS_CELL
                                else -> BLACK_CELL
                            }
                        } else {
                            if (indexPath.row == 0) ASSETS_CELL else BLACK_CELL
                        }
                    }

                    EMPTY_VIEW_SECTION -> {
                        EMPTY_VIEW_CELL
                    }

                    LOADING_SECTION -> {
                        SKELETON_CELL
                    }

                    EXPLORE_SECTION -> if (indexPath.row == 0) BLACK_CELL else EXPLORE_CELL

                    else -> {
                        if (usesCardSections) {
                            if (indexPath.row == 0) return ACTIVITY_TITLE_CELL
                            if (isShowAllActivitiesRow(indexPath.row)) {
                                return SHOW_ALL_ACTIVITIES_CELL
                            }
                        }
                        val index = transactionIndex(indexPath.row)
                        val tx = activityAt(index)
                        tx?.let { transaction ->
                            val previousTransaction = showingTransactions?.getOrNull(index - 1)
                            if (transaction.isNft ||
                                (transaction as? MApiTransaction.Transaction)?.hasComment == true
                            ) {
                                TRANSACTION_CELL
                            } else if (!usesCardSections &&
                                (
                                    previousTransaction == null ||
                                        !transaction.dt.isSameDayAs(previousTransaction.dt)
                                    )
                            ) {
                                TRANSACTION_SMALL_FIRST_IN_DAY_CELL
                            } else {
                                TRANSACTION_SMALL_CELL
                            }
                        } ?: BLACK_CELL
                    }
                }
            }

            skeletonRecyclerView -> {
                return when (indexPath.section) {
                    HEADER_SECTION -> {
                        HEADER_CELL
                    }

                    else -> {
                        if (isWideLayout) {
                            when (indexPath.row) {
                                0 -> TABLET_ASSETS_SKELETON_CELL
                                1 -> SKELETON_HEADER_CELL
                                else -> SKELETON_CELL
                            }
                        } else if (usesCardSections) {
                            SKELETON_CELL
                        } else {
                            if (indexPath.row == 0) SKELETON_HEADER_CELL else SKELETON_CELL
                        }
                    }
                }
            }

            else -> {
                throw Error()
            }
        }
    }

    override fun recyclerViewCellView(rv: RecyclerView, cellType: WCell.Type): WCell {
        val dataSource = dataSource ?: throw Error()
        when (rv) {
            recyclerView -> {
                return when (cellType) {
                    HEADER_CELL -> {
                        headerCell
                    }

                    BLACK_CELL -> {
                        WCell(context)
                    }

                    ACTIONS_CELL -> {
                        actionsCell
                    }

                    PROMOTIONS_CELL -> promotionsCell

                    MULTISIG_WARNING_CELL -> {
                        multisigWarningCell
                    }

                    OPERATIONS_CELL -> operationsCell

                    ADDON_CELL -> addonCell

                    ASSETS_CELL -> {
                        (assetsCell ?: createAssetsCell(dataSource).also { assetsCell = it }).asCell
                    }

                    TOKENS_CELL -> {
                        if (assetsCell == null) assetsCell = createAssetsCell(dataSource)
                        checkNotNull(tokensCell) {
                            "createAssetsCell did not create the tokens cell"
                        }
                    }

                    ACTIVITY_TITLE_CELL -> {
                        activityTitleCell
                    }

                    SHOW_ALL_ACTIVITIES_CELL -> {
                        showAllActivitiesCell
                    }

                    EXPLORE_CELL -> {
                        exploreCell
                    }

                    TRANSACTION_CELL -> {
                        val cell = ActivityCell(
                            recyclerView,
                            withoutTagAndComment = false,
                            isFirstInDay = null,
                            drawsBackground = false
                        )
                        cell.showsInlineDate = usesCardSections
                        cell.allowNftMenu = true
                        cell.onTap = { transaction ->
                            showingAccountId?.let { delegate?.onTransactionTap(it, transaction) }
                        }
                        cell.onRemoved = { transaction ->
                            finishRemovingActivity(transaction.getStableId())
                        }
                        cell
                    }

                    TRANSACTION_SMALL_CELL -> {
                        val cell = ActivityCell(
                            recyclerView,
                            withoutTagAndComment = true,
                            isFirstInDay = false,
                            drawsBackground = false
                        )
                        cell.showsInlineDate = usesCardSections
                        cell.allowNftMenu = true
                        cell.onTap = { transaction ->
                            showingAccountId?.let { delegate?.onTransactionTap(it, transaction) }
                        }
                        cell.onRemoved = { transaction ->
                            finishRemovingActivity(transaction.getStableId())
                        }
                        cell
                    }

                    TRANSACTION_SMALL_FIRST_IN_DAY_CELL -> {
                        val cell = ActivityCell(
                            recyclerView,
                            withoutTagAndComment = true,
                            isFirstInDay = true,
                            drawsBackground = false
                        )
                        cell.allowNftMenu = true
                        cell.onTap = { transaction ->
                            showingAccountId?.let { delegate?.onTransactionTap(it, transaction) }
                        }
                        cell
                    }

                    EMPTY_VIEW_CELL -> {
                        EmptyCell(context)
                    }

                    SKELETON_CELL -> {
                        SkeletonCell(context, drawsBackground = false)
                    }

                    else -> {
                        throw Error()
                    }
                }
            }

            skeletonRecyclerView -> {
                return when (cellType) {
                    HEADER_CELL -> {
                        WCell(context).also { skeletonEmptyHeaderCell = it }
                    }

                    SKELETON_HEADER_CELL -> {
                        SkeletonHeaderCell(context)
                    }

                    TABLET_ASSETS_SKELETON_CELL -> {
                        HomeTabletAssetsSkeletonCell(context)
                    }

                    else -> {
                        SkeletonCell(context)
                    }
                }
            }

            else -> {
                throw Error()
            }
        }
    }

    override fun recyclerViewConfigureCell(
        rv: RecyclerView,
        cellHolder: WCell.Holder,
        indexPath: IndexPath
    ) {
        when (rv) {
            recyclerView -> {
                if (!usesCardSections &&
                    indexPath.section == TRANSACTION_SECTION &&
                    indexPath.row >= (showingTransactions?.size ?: 0) - 20
                ) {
                    activityLoader?.useBudgetTransactions()
                }

                when (indexPath.section) {
                    HEADER_SECTION -> {
                        when (indexPath.row) {
                            0 -> {
                                updateHeaderCellHeight()
                            }

                            1 -> {
                                cellHolder.cell.updateLayoutParams {
                                    height = dataSource?.activityListActionsCellHeight()
                                        ?: HeaderActionsView.HEIGHT.dp
                                }
                                if (isWideLayout) mountTabletActionsView()
                            }
                        }
                        (cellHolder.cell as? WThemedView)?.updateTheme()
                        return
                    }

                    PROMOTIONS_SECTION -> {
                        configureInfoBanners()
                        promotionStackView.updateTheme()
                    }

                    MULTISIG_WARNING_SECTION -> {
                        (cellHolder.cell.getChildAt(0) as? WThemedView)?.updateTheme()
                    }

                    OPERATIONS_SECTION -> operationsCarousel.configure(operationCards)

                    ADDON_SECTION -> {
                        addonSection?.render()
                        addonSection?.updateTheme()
                    }

                    ASSETS_SECTION -> {
                        val isCardCell =
                            indexPath.row == 0 || (usesCardSections && indexPath.row == 2)
                        if (isCardCell) {
                            cellHolder.cell.visibility =
                                if (showingTransactions == null) INVISIBLE else VISIBLE
                            if (cellHolder.cell === tokensCell) {
                                tokensCell?.configure(showingAccountId)
                            } else {
                                assetsCell?.configure(showingAccountId)
                            }
                        } else {
                            val layoutParams = cellHolder.cell.layoutParams
                            layoutParams.height = ViewConstants.GAP.dp
                            cellHolder.cell.layoutParams = layoutParams
                        }
                    }

                    TRANSACTION_SECTION -> {
                        val accountId = showingAccountId ?: return
                        val index = transactionIndex(indexPath.row)
                        val lastIndex = displayedTransactionsCount - 1
                        if (usesCardSections && cellHolder.cell !is ActivityCell) {
                            updateActivityCardCellsTheme()
                            if (showAllActivitiesCellLazy.isInitialized() &&
                                cellHolder.cell === showAllActivitiesCell
                            ) {
                                if (pendingShowAllRowReveal) {
                                    pendingShowAllRowReveal = false
                                    revealShowAllActivitiesRow()
                                } else if (showAllRowRevealAnimation?.isRunning != true) {
                                    resetShowAllActivitiesRow()
                                }
                            }
                        } else if (isRemovingActivityIndex(index)) {
                            (cellHolder.cell as ActivityCell).configure(
                                transaction = removingTransactions[
                                    index -
                                        displayedTransactionsCount
                                ],
                                accountId = accountId,
                                isMultichain = isShowingAccountMultichain,
                                positioning = ActivityCell.Positioning(
                                    isFirst = false,
                                    isFirstInDay = false,
                                    isLastInDay = true,
                                    isLast = false,
                                    isRemoving = true
                                )
                            )
                        } else if (index <= lastIndex) {
                            val transactionCell = cellHolder.cell as ActivityCell
                            val transaction = showingTransactions?.getOrNull(index) ?: return
                            val previousTransaction = showingTransactions?.getOrNull(index - 1)
                            val nextTransaction = showingTransactions?.getOrNull(index + 1)
                            val isFirstInDay = !usesCardSections &&
                                (
                                    previousTransaction == null ||
                                        !transaction.dt.isSameDayAs(previousTransaction.dt)
                                    )
                            transactionCell.configure(
                                transaction = transaction,
                                accountId = accountId,
                                isMultichain = isShowingAccountMultichain,
                                positioning = ActivityCell.Positioning(
                                    isFirst = index == 0 && !usesCardSections,
                                    isFirstInDay = isFirstInDay,
                                    isLastInDay =
                                        nextTransaction == null ||
                                            !transaction.dt.isSameDayAs(nextTransaction.dt),
                                    isLast =
                                        !usesCardSections &&
                                            index == lastIndex &&
                                            activityLoader?.loadedAll != false,
                                    isAdded = isApplyingUpdate &&
                                        oldTransactions?.contains(
                                            transaction.getStableId()
                                        ) == false,
                                    isAddedAsNewDay =
                                        isFirstInDay &&
                                            oldTransactionsFirstDt?.let {
                                                !transaction.dt.isSameDayAs(it)
                                            } != false,
                                    isHomeFirstActivityReveal = usesCardSections &&
                                        removingEmptyCell && index == 0
                                )
                            )
                        } else {
                            val layoutParams = cellHolder.cell.layoutParams
                            layoutParams.height =
                                if (activityLoader?.loadedAll != false) ViewConstants.GAP.dp else 0
                            cellHolder.cell.layoutParams = layoutParams
                        }
                    }

                    EMPTY_VIEW_SECTION -> {
                        (cellHolder.cell as EmptyCell).let { cell ->
                            cell.updateTheme()
                            if (usesCardSections) {
                                if (removingEmptyCell) {
                                    collapseEmptyCell(cell)
                                    return@let
                                }
                                emptyCellCollapseAnimation?.cancel()
                                cell.emptyView.alpha = 1f
                                cell.updateLayoutParams { height = EMPTY_CARD_HEIGHT.dp }
                            } else {
                                val systemBars = dataSource?.navigationController?.getSystemBars()
                                val occupiedHeight =
                                    (systemBars?.top ?: 0) +
                                        (systemBars?.bottom ?: 0) +
                                        75.dp + // TabBar
                                        HomeHeaderView.navDefaultHeight +
                                        ViewConstants.GAP.dp +
                                        (assetsCell?.asCell?.height ?: 0)
                                cell.layoutParams = cell.layoutParams.apply {
                                    height =
                                        ((dataSource?.view?.parent as? View)?.height ?: 0) -
                                        occupiedHeight
                                }
                            }
                        }
                    }

                    EXPLORE_SECTION -> {
                        if (cellHolder.cell === exploreCell) {
                            exploreCell.updateTheme()
                        } else {
                            cellHolder.cell.updateLayoutParams { height = ViewConstants.GAP.dp }
                        }
                    }

                    LOADING_SECTION -> {
                        (cellHolder.cell as SkeletonCell).apply {
                            configure(indexPath.row, false, isLast = true)
                            updateTheme()
                            visibility =
                                if (showingTransactions == null ||
                                    activityLoader?.loadedAll == true
                                ) {
                                    INVISIBLE
                                } else {
                                    VISIBLE
                                }
                        }
                    }
                }

                // Apply alpha to children outside header section
                cellHolder.cell.alpha = childrenAlpha
            }

            skeletonRecyclerView -> {
                if (indexPath.section == 0) {
                    updateSkeletonHeaderCellHeight()
                    return
                }
                when (cellHolder.cell) {
                    is SkeletonHeaderCell -> {
                        (cellHolder.cell as SkeletonHeaderCell).updateTheme()
                    }

                    is HomeTabletAssetsSkeletonCell -> {
                        (cellHolder.cell as HomeTabletAssetsSkeletonCell).updateTheme()
                    }

                    is SkeletonCell -> {
                        (cellHolder.cell as SkeletonCell).apply {
                            configure(
                                indexPath.row,
                                isFirst = usesCardSections && indexPath.row == 0,
                                isLast = false
                            )
                            updateTheme()
                        }
                    }

                    else -> {
                        (cellHolder.cell as? WThemedView)?.updateTheme()
                    }
                }
            }

            else -> {}
        }
    }

    override fun recyclerViewCellItemId(rv: RecyclerView, indexPath: IndexPath): String? {
        when (rv) {
            recyclerView -> {
                return when (indexPath.section) {
                    HEADER_SECTION -> {
                        "header"
                    }

                    PROMOTIONS_SECTION -> "home_promotions"

                    OPERATIONS_SECTION -> "home_operations"

                    ADDON_SECTION -> addonSection?.itemId

                    TRANSACTION_SECTION -> {
                        if (usesCardSections && indexPath.row == 0) return "activity_title"
                        val index = transactionIndex(indexPath.row)
                        if (index < displayedTransactionsCount) {
                            showingTransactions?.getOrNull(index)?.getStableId()
                        } else if (isRemovingActivityIndex(index)) {
                            activityAt(index)?.let { "removing_" + it.getStableId() }
                        } else if (isShowAllActivitiesRow(indexPath.row)) {
                            "activity_show_all"
                        } else {
                            null
                        }
                    }

                    else ->
                        null
                }
            }

            else -> {
                return "${indexPath.section}_${indexPath.row}"
            }
        }
    }

    override fun activityLoaderDataLoaded(isUpdateEvent: Boolean) {
        transactionsUpdated(isUpdateEvent)
    }

    override fun activityLoaderCacheNotFound() {
        updateSkeletonState(animated = true)
    }

    override fun activityLoaderLoadedAll() {
        if (usesCardSections) {
            showAllRowShown = showsShowAllActivitiesRow
            oldDisplayedTransactions = showingTransactions?.take(displayedTransactionsCount)
        }
        reloadData()
    }
}
