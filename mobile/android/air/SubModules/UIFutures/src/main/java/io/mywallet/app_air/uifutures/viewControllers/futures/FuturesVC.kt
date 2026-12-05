package io.mywallet.app_air.uifutures.viewControllers.futures

import android.annotation.SuppressLint
import android.content.Context
import android.view.Gravity
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.LinedCenteredTitleView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.helpers.SelectiveItemAnimator
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WRecyclerView
import io.mywallet.app_air.uicomponents.widgets.stories.StoriesPresentationSource
import io.mywallet.app_air.uifutures.FuturesScreen
import io.mywallet.app_air.uifutures.FuturesWalletPickerVC
import io.mywallet.app_air.uifutures.R
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesActivityCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesBalanceWithdrawalCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesMarketRowCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesOnboardingBannerCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesOperationStatusCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesPositionCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesPositionsSummaryCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesSectionHeaderCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesShowAllPositionsCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesTransferBannerCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesWalletBannerCell
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.pendingDepositAmount
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.setCardPadding
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.FuturesOnboarding
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.FuturesWalletRestriction
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.FuturesWithdrawalStatus
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.blocksBalanceWithdrawal
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.futuresCoin
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.marketSection
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.regionStatus
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.withdrawalStatus
import io.mywallet.app_air.uifutures.viewControllers.futuresActivity.presentAllFuturesActivities
import io.mywallet.app_air.uifutures.viewControllers.futuresActivity.presentFuturesActivity
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.futuresErrorText
import io.mywallet.app_air.uifutures.viewControllers.futuresMarkets.FuturesMarketsVC
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.FuturesOperationActions
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.FuturesOrderFeedback
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.isFeedbackFailure
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.presentFuturesOperation
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.showFuturesOperationAlert
import io.mywallet.app_air.uifutures.viewControllers.futuresPosition.FuturesPositionVC
import io.mywallet.app_air.uifutures.viewControllers.futuresPositions.FuturesPositionsVC
import io.mywallet.app_air.uifutures.viewControllers.operations.OperationDisplayAdapter
import io.mywallet.app_air.uifutures.viewControllers.operations.OperationDisplayData
import io.mywallet.app_air.uifutures.viewControllers.operations.OperationsPresentation
import io.mywallet.app_air.uifutures.viewControllers.operations.OperationsRouter
import io.mywallet.app_air.uifutures.viewControllers.operations.OperationsSectionCell
import io.mywallet.app_air.uifutures.viewControllers.statusRow.StatusRow
import io.mywallet.app_air.uifutures.viewControllers.statusRow.StatusRowCell
import io.mywallet.app_air.uimarket.viewControllers.market.MarketSection
import io.mywallet.app_air.uimarket.viewControllers.market.MarketToken
import io.mywallet.app_air.uimarket.viewControllers.market.cells.MarketGridSectionCell
import io.mywallet.app_air.uimarket.viewControllers.market.cells.MarketMoversSectionCell
import io.mywallet.app_air.uimarket.viewControllers.market.cells.SECTION_BOTTOM_SPACING
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.IndexPath
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.moshi.MApiPerpsBalanceWithdrawal
import io.mywallet.app_air.walletcore.moshi.MApiPerpsListedAsset
import io.mywallet.app_air.walletcore.moshi.MApiPerpsMarketSection
import io.mywallet.app_air.walletcore.moshi.MApiPerpsNativePosition
import io.mywallet.app_air.walletcore.moshi.MApiPerpsOperation
import io.mywallet.app_air.walletcore.moshi.PERPS_LAYOUT_GRID
import io.mywallet.app_air.walletcore.moshi.PERPS_LAYOUT_LARGE_HORIZONTAL
import io.mywallet.app_air.walletcore.moshi.PERPS_LAYOUT_ROWS
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.OperationsStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import java.lang.ref.WeakReference
import java.math.BigDecimal
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel

@SuppressLint("ViewConstructor")
class FuturesVC(context: Context) :
    WViewController(context),
    FuturesScreen,
    WRecyclerViewAdapter.WRecyclerViewDataSource,
    FuturesVM.Delegate {
    @Suppress("PropertyName")
    override val TAG = "Futures"

    override val shouldDisplayTopBar = true

    private val futuresVM by lazy { FuturesVM(this) }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var operationActions: FuturesOperationActions? = null

    private val rvAdapter = WRecyclerViewAdapter(
        WeakReference(this),
        arrayOf(
            SUMMARY_CELL,
            OPERATIONS_CELL,
            OPERATION_STATUS_CELL,
            TRANSFER_BANNER_CELL,
            WITHDRAWAL_BANNER_CELL,
            BALANCE_WITHDRAWAL_CELL,
            ONBOARDING_CELL,
            WALLET_BANNER_CELL,
            REGION_STATUS_CELL,
            POSITION_CELL,
            SHOW_ALL_POSITIONS_CELL,
            TITLE_CELL,
            MARKET_CELL,
            SHOW_ALL_MARKETS_CELL,
            MOVERS_CELL,
            GRID_CELL,
            MOVERS_HEADERLESS_CELL,
            SECTION_HEADER_CELL,
            ACTIVITY_CELL
        )
    ).apply {
        setHasStableIds(true)
    }

    private val scrollListener = object : RecyclerView.OnScrollListener() {
        override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) {
            super.onScrollStateChanged(recyclerView, newState)
            if (recyclerView.computeVerticalScrollOffset() == 0 ||
                !recyclerView.canScrollVertically(1)
            ) {
                updateBlurViews(recyclerView)
            }
        }

        override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
            super.onScrolled(recyclerView, dx, dy)
            if (dy != 0) updateBlurViews(recyclerView)
        }
    }
    private val recyclerView = WRecyclerView(this).apply {
        id = R.id.futures_home_content
        adapter = rvAdapter
        layoutManager = LinearLayoutManager(context)
        clipToPadding = false
        itemAnimator = SelectiveItemAnimator().apply {
            setAll(WGlobalStorage.getAreAnimationsActive())
        }
        addOnScrollListener(scrollListener)
    }

    override fun setupViews() {
        super.setupViews()
        setupNavBar(true)
        navigationBar?.setTitleGravity(Gravity.START)
        updateTopOverlay(animated = false)

        view.addView(recyclerView, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        view.setConstraints {
            allEdges(recyclerView)
        }

        futuresVM.start()
        updateTheme()
        insetsUpdated()
    }

    override fun onRootTopGradientModeChanged(enabled: Boolean) {
        rvAdapter.updateVisibleCells()
        updateTopOverlay(animated = false)
        if (isViewConfigured) insetsUpdated()
    }

    private fun updateTopOverlay(animated: Boolean) {
        setNavTitle(
            if (isRootTopGradientEnabled) "" else LocaleController.getString("Futures"),
            animated
        )
        // The titleless bar must not take the list's touches
        navigationBar?.isClickable = !isRootTopGradientEnabled
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        rvAdapter.updateTheme()
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        updateTopOverlay(animated = false)
        val top = (navigationController?.getSystemBars()?.top ?: 0) +
            if (isRootTopGradientEnabled) 0 else WNavigationBar.DEFAULT_HEIGHT.dp
        val bottom = if (isRootTopGradientEnabled) {
            navigationController?.getSystemBars()?.bottom ?: 0
        } else {
            navigationController?.bottomInset ?: 0
        }
        recyclerView.setPaddingLocalized(
            additionalTabletPadding + systemBarStartInset,
            top,
            systemBarEndInset,
            bottom
        )
    }

    override fun scrollToTop() {
        recyclerView.smoothScrollToPosition(0)
    }

    override fun viewWillAppear() {
        super.viewWillAppear()
        PerpsStore.expireWithdrawals(AccountStore.activeAccountId)
        futuresVM.isShown = true
        futuresVM.refresh()
    }

    override fun viewWillDisappear() {
        super.viewWillDisappear()
        futuresVM.isShown = false
    }

    override fun futuresUpdated() {
        reloadRows()
    }

    private fun reloadRows() {
        val oldRows = rows
        rows = buildRows()
        if (isOnboardingSwap(oldRows, rows)) {
            animateOnboardingSwap()
            rvAdapter.notifyItemChanged(0)
            // A payload rebinds without a crossfade
            rvAdapter.notifyItemRangeChanged(1, rows.size - 1, REBIND_PAYLOAD)
        } else {
            rvAdapter.reloadData()
        }
    }

    private fun animateOnboardingSwap() {
        val animator = recyclerView.itemAnimator as? SelectiveItemAnimator ?: return
        if (!WGlobalStorage.getAreAnimationsActive()) return
        animator.supportsChangeAnimations = true
        animator.changeDuration = AnimationConstants.QUICK_ANIMATION
        animator.moveDuration = AnimationConstants.QUICK_ANIMATION
        recyclerView.post {
            animator.isRunning {
                animator.supportsChangeAnimations = false
                animator.changeDuration = 0
                animator.moveDuration = AnimationConstants.VERY_VERY_QUICK_ANIMATION
            }
        }
    }

    private fun isOnboardingSwap(oldRows: List<Row>, newRows: List<Row>): Boolean {
        val oldFirst = oldRows.firstOrNull() ?: return false
        val newFirst = newRows.firstOrNull() ?: return false
        return (oldFirst == Row.Onboarding) != (newFirst == Row.Onboarding) &&
            oldRows.drop(1).map { it.id } == newRows.drop(1).map { it.id }
    }

    private val visiblePositions: List<MApiPerpsNativePosition>
        get() = futuresVM.positions.take(VISIBLE_POSITIONS)

    private sealed interface Row {
        val id: String
        val type: WCell.Type

        data object Summary : Row {
            override val id = "summary"
            override val type = SUMMARY_CELL
        }

        // Shares the summary's id so the swap crossfades
        data object Onboarding : Row {
            override val id = Summary.id
            override val type = ONBOARDING_CELL
        }

        data class WalletBanner(val restriction: FuturesWalletRestriction) : Row {
            override val id = "walletBanner"
            override val type = WALLET_BANNER_CELL
        }

        data class RegionStatus(val status: StatusRow) : Row {
            override val id = "regionStatus"
            override val type = REGION_STATUS_CELL
        }

        data class Operations(val operations: List<OperationDisplayData>) : Row {
            override val id = "operations"
            override val type = OPERATIONS_CELL
        }

        data class OperationStatus(val operation: MApiPerpsOperation) : Row {
            override val id = "operationStatus"
            override val type = OPERATION_STATUS_CELL
        }

        data class DepositBanner(val amount: BigDecimal) : Row {
            override val id = "addingBanner"
            override val type = TRANSFER_BANNER_CELL
        }

        /** Carries [status], which changes with time, so the row rebinds when it does. */
        data class WithdrawalBanner(
            val operation: MApiPerpsOperation,
            val status: FuturesWithdrawalStatus
        ) : Row {
            override val id = "withdrawalBanner"
            override val type = WITHDRAWAL_BANNER_CELL
        }

        /** [withdrawal] is absent when [balance] is too small to withdraw. */
        data class BalanceWithdrawal(
            val balance: String,
            val withdrawal: MApiPerpsBalanceWithdrawal?
        ) : Row {
            override val id = "balanceWithdrawal"
            override val type = BALANCE_WITHDRAWAL_CELL
        }

        data class Position(
            val position: MApiPerpsNativePosition,
            val isFirst: Boolean,
            val isLast: Boolean
        ) : Row {
            override val id = "position:${position.coin}"
            override val type = POSITION_CELL
        }

        data class ShowAllPositions(val count: Int) : Row {
            override val id = "showAllPositions"
            override val type = SHOW_ALL_POSITIONS_CELL
        }

        /** The lined title above the backend's sections. */
        data object MarketsTitle : Row {
            override val id = "marketsTitle"
            override val type = TITLE_CELL
        }

        data class SectionHeader(val group: MApiPerpsMarketSection) : Row {
            override val id = "sectionHeader:${group.id}"
            override val type = SECTION_HEADER_CELL
        }

        data class GroupTitle(val group: MApiPerpsMarketSection) : Row {
            override val id = "groupTitle:${group.id}"
            override val type = TITLE_CELL
        }

        data class Market(
            val group: MApiPerpsMarketSection,
            val market: MApiPerpsListedAsset,
            val isFirst: Boolean,
            val isLast: Boolean
        ) : Row {
            override val id = "market:${group.id}:${market.name}"
            override val type = MARKET_CELL
        }

        /** A section drawn as the Market screen's cards or grid, with its own header. */
        data class MarketSectionCard(
            val group: MApiPerpsMarketSection,
            override val type: WCell.Type
        ) : Row {
            override val id = "marketSection:${group.id}"
        }

        data class ShowAllMarkets(val group: MApiPerpsMarketSection) : Row {
            override val id = "showAllMarkets:${group.id}"
            override val type = SHOW_ALL_MARKETS_CELL
        }

        data object Activity : Row {
            override val id = "activity"
            override val type = ACTIVITY_CELL
        }
    }

    private var rows: List<Row> = listOf(Row.Summary)

    private fun buildRows(): List<Row> = buildList {
        val walletRestriction = futuresVM.walletRestriction
        when {
            walletRestriction != null -> add(Row.WalletBanner(walletRestriction))

            futuresVM.showsOnboarding -> add(Row.Onboarding)

            futuresVM.snapshot == null || futuresVM.positionsStatus != null ||
                futuresVM.snapshot?.unavailableDexs?.isNotEmpty() == true ||
                futuresVM.positions.isNotEmpty() -> add(Row.Summary)
        }
        futuresVM.regionAccess?.let { add(Row.RegionStatus(regionStatus(it))) }
        OperationsPresentation.makeCards(
            AccountStore.activeAccountId,
            OperationDisplayAdapter::isPerpsOrder
        )
            .takeIf { it.isNotEmpty() }?.let { add(Row.Operations(it)) }
        // An order the SDK records shows as an operation instead
        visibleOrderStatus()?.takeUnless(::isRecorded)?.let {
            val amount = it.pendingDepositAmount
            add(if (amount == null) Row.OperationStatus(it) else Row.DepositBanner(amount))
        }
        val withdrawal = PerpsStore.visibleWithdrawal(AccountStore.activeAccountId)
        // A recorded withdrawal shows as an operation, but still blocks another one
        val withdrawalStatus = withdrawal?.takeUnless(::isRecorded)?.withdrawalStatus()
        if (withdrawal != null && withdrawalStatus != null) {
            add(Row.WithdrawalBanner(withdrawal, withdrawalStatus))
        }
        val positions = visiblePositions
        val hasMorePositions = futuresVM.positions.size > positions.size
        positions.forEachIndexed { index, position ->
            add(
                Row.Position(
                    position,
                    isFirst = index == 0,
                    isLast = index == positions.lastIndex && !hasMorePositions
                )
            )
        }
        if (hasMorePositions) add(Row.ShowAllPositions(futuresVM.positions.size))
        if (withdrawal?.blocksBalanceWithdrawal != true) {
            val snapshot = futuresVM.snapshot
            val balanceWithdrawal = snapshot?.balanceWithdrawal
            (balanceWithdrawal?.balance ?: snapshot?.belowMinimumWithdrawalBalance)?.let {
                add(Row.BalanceWithdrawal(it, balanceWithdrawal))
            }
        }
        val groups = futuresVM.marketGroups
        if (groups.any { it.id != FuturesVM.ALL_MARKETS_GROUP_ID }) add(Row.MarketsTitle)
        for (group in groups) {
            when {
                group.id == FuturesVM.ALL_MARKETS_GROUP_ID -> addAllMarketsGroup(group)

                group.layout == PERPS_LAYOUT_LARGE_HORIZONTAL -> add(
                    Row.MarketSectionCard(
                        group,
                        if (group.title.isBlank()) MOVERS_HEADERLESS_CELL else MOVERS_CELL
                    )
                )

                group.layout == PERPS_LAYOUT_GRID -> add(Row.MarketSectionCard(group, GRID_CELL))

                else -> {
                    add(Row.SectionHeader(group))
                    val markets = group.visibleAssets
                    markets.forEachIndexed { index, market ->
                        add(
                            Row.Market(
                                group,
                                market,
                                isFirst = false,
                                isLast = index == markets.lastIndex
                            )
                        )
                    }
                }
            }
        }
        if (futuresVM.activities.isNotEmpty() || futuresVM.isLoadingActivities) add(Row.Activity)
    }

    /** Every market under a lined title, for a backend without sections. */
    private fun MutableList<Row>.addAllMarketsGroup(group: MApiPerpsMarketSection) {
        add(Row.GroupTitle(group))
        val markets = group.visibleAssets
        markets.forEachIndexed { index, market ->
            add(
                Row.Market(
                    group,
                    market,
                    isFirst = index == 0,
                    isLast = index == markets.lastIndex && !group.hasHiddenAssets
                )
            )
        }
        if (group.hasHiddenAssets) add(Row.ShowAllMarkets(group))
    }

    override fun recyclerViewNumberOfSections(rv: RecyclerView): Int = 1

    override fun recyclerViewNumberOfItems(rv: RecyclerView, section: Int): Int = rows.size

    override fun recyclerViewCellItemId(rv: RecyclerView, indexPath: IndexPath): String =
        rows[indexPath.row].id

    override fun recyclerViewCellType(rv: RecyclerView, indexPath: IndexPath): WCell.Type =
        rows[indexPath.row].type

    override fun recyclerViewCellView(rv: RecyclerView, cellType: WCell.Type): WCell =
        when (cellType) {
            SUMMARY_CELL -> FuturesPositionsSummaryCell(context)

            ONBOARDING_CELL -> FuturesOnboardingBannerCell(
                context,
                ::openOnboarding,
                futuresVM::dismissOnboarding
            )

            WALLET_BANNER_CELL -> FuturesWalletBannerCell(context, ::chooseTradingWallet)

            REGION_STATUS_CELL -> StatusRowCell(context) {
                showAlert(it.title, it.message.orEmpty())
            }.apply {
                id = io.mywallet.app_air.uifutures.R.id.futures_home_region_status
            }

            BALANCE_WITHDRAWAL_CELL -> FuturesBalanceWithdrawalCell(
                context,
                onWithdraw = {
                    AccountStore.activeAccountId?.let { operationActions(it).withdrawBalance() }
                },
                onBalanceHelp = { isWithdrawable ->
                    if (isWithdrawable) {
                        showAlert(
                            LocaleController.getString("Futures Balance"),
                            LocaleController.getString("PerpsBalanceHint")
                        )
                    } else {
                        showAlert(
                            LocaleController.getString("PerpsTooLittleToWithdraw"),
                            LocaleController.getString("PerpsTooLittleToWithdrawHelp")
                        )
                    }
                }
            )

            OPERATIONS_CELL -> OperationsSectionCell(
                context,
                onTap = { OperationsRouter.open(this, it) },
                onAction = { OperationsRouter.performAction(this, it) }
            )

            OPERATION_STATUS_CELL -> FuturesOperationStatusCell(context, ::presentVisibleOperation)

            TRANSFER_BANNER_CELL -> FuturesTransferBannerCell(context, ::presentVisibleOperation)

            WITHDRAWAL_BANNER_CELL -> FuturesTransferBannerCell(
                context,
                onSelect = { visibleWithdrawal()?.let(::presentOperation) },
                onRefresh = PerpsStore::refreshOperations,
                onClose = {
                    visibleWithdrawal()?.let { PerpsStore.dismissWithdrawal(it.accountId, it.id) }
                }
            )

            POSITION_CELL -> FuturesPositionCell(context, ::openPosition)

            SHOW_ALL_POSITIONS_CELL -> FuturesShowAllPositionsCell(
                context,
                LocaleController.getString("Show All Positions"),
                ::showAllPositions
            )

            SHOW_ALL_MARKETS_CELL -> FuturesShowAllPositionsCell(
                context,
                LocaleController.getString("Show All")
            ) {}

            MARKET_CELL -> FuturesMarketRowCell(context, ::openMarket)

            MOVERS_CELL -> MarketMoversSectionCell(context, ::showAllSection, ::openMarketToken)

            MOVERS_HEADERLESS_CELL -> MarketMoversSectionCell(
                context,
                ::showAllSection,
                ::openMarketToken,
                showsHeader = false
            )

            SECTION_HEADER_CELL -> FuturesSectionHeaderCell(context)

            GRID_CELL -> MarketGridSectionCell(context, ::showAllSection, ::openMarketToken)

            TITLE_CELL -> LinedCenteredTitleView(context).apply {
                configureText(WFont.Regular, WColor.SecondaryText, 16f)
                lineColor = WColor.SecondaryText
            }

            else -> FuturesActivityCell(context, ::presentFuturesActivity) {
                presentAllFuturesActivities(null)
            }
        }

    override fun recyclerViewConfigureCell(
        rv: RecyclerView,
        cellHolder: WCell.Holder,
        indexPath: IndexPath
    ) {
        val bottomSpacing = if (isRootTopGradientEnabled && indexPath.row == rows.lastIndex) {
            0
        } else {
            SECTION_BOTTOM_SPACING
        }
        val cell = cellHolder.cell
        when (val row = rows[indexPath.row]) {
            Row.Summary -> (cell as FuturesPositionsSummaryCell).configure(
                futuresVM.snapshot,
                futuresVM.isLoading,
                futuresVM.positionsStatus,
                isViewOnly = AccountStore.activeAccount?.isViewOnly == true,
                isStatusRetryable = futuresVM.isPositionsStatusRetryable,
                isStale = futuresVM.isStale
            )

            Row.Onboarding -> (cell as FuturesOnboardingBannerCell).configure()

            is Row.WalletBanner -> (cell as FuturesWalletBannerCell).configure(row.restriction)

            is Row.RegionStatus -> (cell as StatusRowCell).configure(row.status)

            is Row.Operations -> (cell as OperationsSectionCell).configure(row.operations)

            is Row.OperationStatus -> (cell as FuturesOperationStatusCell).configure(row.operation)

            is Row.DepositBanner -> (cell as FuturesTransferBannerCell).configureDeposit(row.amount)

            is Row.WithdrawalBanner ->
                (cell as FuturesTransferBannerCell).configureWithdrawal(row.operation)

            is Row.BalanceWithdrawal -> (cell as FuturesBalanceWithdrawalCell).configure(
                row.balance,
                row.withdrawal,
                canWithdraw = PerpsStore.canTrade(AccountStore.activeAccount),
                isPreparing = operationActions?.isBusy == true
            )

            is Row.Position -> (cell as FuturesPositionCell).configure(
                row.position,
                isFirst = row.isFirst,
                isLast = row.isLast,
                isStale = futuresVM.isStale
            )

            is Row.ShowAllPositions -> (cell as FuturesShowAllPositionsCell).configure(row.count)

            Row.MarketsTitle -> (cell as LinedCenteredTitleView).configure(
                LocaleController.getString("Futures Market"),
                11.dp,
                24.dp
            )

            is Row.SectionHeader -> (cell as FuturesSectionHeaderCell).configure(
                row.group.title,
                row.group.showsSeeAll
            ) { showAllMarkets(row.group) }

            is Row.GroupTitle ->
                (cell as LinedCenteredTitleView).configure(row.group.title, 11.dp, 24.dp)

            is Row.Market -> (cell as FuturesMarketRowCell).configure(
                row.market,
                isFirst = row.isFirst,
                isLast = row.isLast
            )

            is Row.MarketSectionCard -> {
                when (cell) {
                    is MarketMoversSectionCell -> cell.configure(row.group.marketSection)
                    is MarketGridSectionCell -> cell.configure(row.group.marketSection)
                    else -> {}
                }
                // Market insets these by its list padding
                cell.setCardPadding(cell.paddingBottom)
            }

            is Row.ShowAllMarkets -> (cell as FuturesShowAllPositionsCell).configure(
                row.group.assets.size
            ) { showAllMarkets(row.group) }

            Row.Activity ->
                (cell as FuturesActivityCell).configure(
                    futuresVM.activities,
                    bottomSpacing,
                    isLoading = futuresVM.isLoadingActivities,
                    showsAll = futuresVM.hasMoreActivities,
                    animatesChanges = WGlobalStorage.getAreAnimationsActive()
                )
        }
    }

    private fun isRecorded(operation: MApiPerpsOperation) =
        OperationsStore.operation(operation.id) != null

    private fun visibleOrderStatus(): MApiPerpsOperation? {
        val account = AccountStore.activeAccountId
        val feedback = FuturesOrderFeedback.get(window)
        val operation =
            PerpsStore.visibleOperationStatus(account) ?: return feedback?.failureFor(account)
        return operation.takeUnless { feedback?.hidesBanner(it) == true }
    }

    private fun visibleWithdrawal() = PerpsStore.visibleWithdrawal(AccountStore.activeAccountId)

    private fun presentVisibleOperation() {
        val operation = visibleOrderStatus() ?: return
        if (operation.isFeedbackFailure) {
            showAlert(
                FuturesOrderFeedback.label(operation, FuturesOrderFeedback.Stage.FAILURE),
                futuresErrorText(operation.error.orEmpty()),
                buttonPressed = { FuturesOrderFeedback.get(window)?.dismissFailure(operation) }
            )
            return
        }
        presentOperation(operation)
    }

    private fun presentOperation(operation: MApiPerpsOperation) {
        if (DEBUG_MODE) {
            presentFuturesOperation(operation)
            return
        }
        showFuturesOperationAlert(operation, operationActions(operation.accountId))
    }

    private fun operationActions(accountId: String) =
        operationActions?.takeIf { it.accountId == accountId }
            ?: FuturesOperationActions(this, accountId, scope, onBusyChanged = ::reloadRows)
                .also { operationActions = it }

    override fun onDestroy() {
        scope.cancel()
        futuresVM.stop()
        recyclerView.removeOnScrollListener(scrollListener)
        recyclerView.adapter = null
        recyclerView.layoutManager = null
        super.onDestroy()
    }

    private fun openOnboarding(source: StoriesPresentationSource) {
        val window = window ?: return
        FuturesOnboarding.makeStoriesView(window, PerpsStore.onboarding)
            .apply {
                presentationSource = source
                onPresented = { recyclerView.scrollToPosition(0) }
            }
            .present()
    }

    private fun chooseTradingWallet() {
        presentInNavigation(
            FuturesWalletPickerVC(context) { account ->
                WalletCore.ensureAccountActivated(account.accountId, onFailure = {}) {}
            }
        )
    }

    private fun showAllPositions() {
        presentInNavigation(FuturesPositionsVC(context))
    }

    private fun openPosition(position: MApiPerpsNativePosition) {
        val targetNavigationController =
            navigationController?.tabBarController?.mainNavigationController
                ?: navigationController
        targetNavigationController?.push(FuturesPositionVC(context, position.coin))
    }

    private fun showAllMarkets(group: MApiPerpsMarketSection) {
        presentInNavigation(
            FuturesMarketsVC(
                context,
                group.id,
                hasSearch = group.layout == PERPS_LAYOUT_ROWS
            )
        )
    }

    private fun showAllSection(section: MarketSection) {
        futuresVM.marketGroups.firstOrNull { it.id == section.section.id }?.let(::showAllMarkets)
    }

    private fun openMarketToken(token: MarketToken) {
        val coin = token.futuresCoin ?: return
        val targetNavigationController =
            navigationController?.tabBarController?.mainNavigationController
                ?: navigationController
        targetNavigationController?.push(FuturesPositionVC(context, coin))
    }

    private fun openMarket(market: MApiPerpsListedAsset) {
        val targetNavigationController =
            navigationController?.tabBarController?.mainNavigationController
                ?: navigationController
        targetNavigationController?.push(FuturesPositionVC(context, market.name))
    }

    private companion object {
        val SUMMARY_CELL = WCell.Type(1)
        val POSITION_CELL = WCell.Type(2)
        val SHOW_ALL_POSITIONS_CELL = WCell.Type(3)
        val TITLE_CELL = WCell.Type(4)
        val MARKET_CELL = WCell.Type(5)
        val SHOW_ALL_MARKETS_CELL = WCell.Type(6)
        val MOVERS_CELL = WCell.Type(7)
        val ACTIVITY_CELL = WCell.Type(8)
        val GRID_CELL = WCell.Type(9)
        val MOVERS_HEADERLESS_CELL = WCell.Type(10)
        val SECTION_HEADER_CELL = WCell.Type(11)
        val OPERATION_STATUS_CELL = WCell.Type(12)
        val BALANCE_WITHDRAWAL_CELL = WCell.Type(13)
        val ONBOARDING_CELL = WCell.Type(14)
        val WALLET_BANNER_CELL = WCell.Type(15)
        val TRANSFER_BANNER_CELL = WCell.Type(16)
        val REGION_STATUS_CELL = WCell.Type(17)
        val WITHDRAWAL_BANNER_CELL = WCell.Type(18)
        val OPERATIONS_CELL = WCell.Type(19)

        const val VISIBLE_POSITIONS = 5
        private const val REBIND_PAYLOAD = "rebind"
    }
}
