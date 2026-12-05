package io.mywallet.app_air.uistake.earn

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.animation.DecelerateInterpolator
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.constraintlayout.widget.ConstraintLayout.LayoutParams.MATCH_CONSTRAINT
import androidx.core.view.contains
import androidx.core.view.doOnNextLayout
import androidx.core.view.isGone
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import androidx.core.widget.TextViewCompat
import androidx.lifecycle.ViewModelProvider
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.R
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter.WRecyclerViewDataSource
import io.mywallet.app_air.uicomponents.base.WViewControllerWithModelStore
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.SkeletonView
import io.mywallet.app_air.uicomponents.commonViews.cells.SkeletonCell
import io.mywallet.app_air.uicomponents.commonViews.cells.SkeletonContainer
import io.mywallet.app_air.uicomponents.commonViews.cells.SkeletonHeaderCell
import io.mywallet.app_air.uicomponents.extensions.collectFlow
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.glass.GlassProviders
import io.mywallet.app_air.uicomponents.glass.WGlassView
import io.mywallet.app_air.uicomponents.helpers.LinearLayoutManagerAccurateOffset
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.widgets.WAnimationView
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WCounterLabel
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WRecyclerView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.fadeIn
import io.mywallet.app_air.uicomponents.widgets.fadeOut
import io.mywallet.app_air.uicomponents.widgets.sensitiveDataContainer.WSensitiveDataContainer
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uistake.earn.cells.EarnHistoryHeaderCell
import io.mywallet.app_air.uistake.earn.cells.EarnItemCell
import io.mywallet.app_air.uistake.earn.cells.EarnSpaceCell
import io.mywallet.app_air.uistake.earn.models.EarnItem
import io.mywallet.app_air.uistake.earn.views.EarnHeaderView
import io.mywallet.app_air.uistake.helpers.ClaimRewardsHelper
import io.mywallet.app_air.uistake.helpers.StakingMessageHelpers
import io.mywallet.app_air.uistake.staking.StakingVC
import io.mywallet.app_air.uistake.staking.StakingViewModel
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcontext.utils.IndexPath
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.app_air.walletcore.MYCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.USDE_TOKEN_ID
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.moshi.StakingState
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import java.math.BigInteger
import java.math.RoundingMode

@SuppressLint("ClickableViewAccessibility")
class EarnVC(
    context: Context,
    val tokenId: String,
    private var onScroll: ((rv: RecyclerView) -> Unit)?
) : WViewControllerWithModelStore(context),
    WRecyclerViewDataSource {
    @Suppress("PropertyName")
    override val TAG = "Earn"

    override val displayedAccount =
        DisplayedAccount(AccountStore.activeAccountId, AccountStore.isPushedTemporary)

    override val shouldDisplayTopBar = false
    override val shouldDisplayBottomBar: Boolean
        get() = !isInCenteredWindow

    companion object {
        val HEADER_CELL = WCell.Type(1)
        val ITEMS_CELL = WCell.Type(2)

        val SKELETON_HEADER_CELL = WCell.Type(3)
        val SKELETON_CELL = WCell.Type(4)

        val HISTORY_HEADER_CELL = WCell.Type(5)
    }

    private val viewModelFactory = EarnViewModelFactory(tokenId)
    private val earnViewModelLazy = lazy {
        ViewModelProvider(
            window!!,
            viewModelFactory
        )[EarnViewModel.alias(tokenId), EarnViewModel::class.java]
    }
    private val earnViewModel by earnViewModelLazy

    override var title: String?
        get() = when (tokenId) {
            TONCOIN_TOKEN_ID -> "GRAM"
            MYCOIN_TOKEN_ID -> "MY"
            USDE_TOKEN_ID -> "USDe"
            else -> ""
        }
        set(_) {}

    override val isSwipeBackAllowed: Boolean = false

    private var skeletonDataSource: WRecyclerViewDataSource? = object : WRecyclerViewDataSource {
        override fun recyclerViewNumberOfSections(rv: RecyclerView): Int = 2

        override fun recyclerViewNumberOfItems(rv: RecyclerView, section: Int): Int =
            if (section == 0) 1 else 100

        override fun recyclerViewCellType(rv: RecyclerView, indexPath: IndexPath): WCell.Type =
            when (indexPath.section) {
                0 -> {
                    HEADER_CELL
                }

                else -> {
                    if (indexPath.row == 0) SKELETON_HEADER_CELL else SKELETON_CELL
                }
            }

        override fun recyclerViewCellView(rv: RecyclerView, cellType: WCell.Type): WCell =
            when (cellType) {
                HEADER_CELL -> {
                    EarnSpaceCell(context, isTransparent = true)
                }

                SKELETON_HEADER_CELL -> {
                    SkeletonHeaderCell(context, 48.dp)
                }

                else -> {
                    SkeletonCell(context)
                }
            }

        override fun recyclerViewConfigureCell(
            rv: RecyclerView,
            cellHolder: WCell.Holder,
            indexPath: IndexPath
        ) {
            when (cellHolder.cell) {
                is EarnSpaceCell -> {
                    configureHeaderCell(cellHolder)
                }

                is SkeletonHeaderCell -> {
                    (cellHolder.cell as SkeletonHeaderCell).updateTheme()
                }

                is SkeletonCell -> {
                    (cellHolder.cell as SkeletonCell).apply {
                        configure(indexPath.row, isFirst = false, isLast = false)
                        updateTheme()
                    }
                }
            }
        }
    }

    private val rvSkeletonAdapter =
        WRecyclerViewAdapter(
            WeakReference(skeletonDataSource),
            arrayOf(HEADER_CELL, SKELETON_HEADER_CELL, SKELETON_CELL)
        )

    private val skeletonRecyclerView: WRecyclerView by lazy {
        val rv = object : WRecyclerView(this) {
            override fun onTouchEvent(event: MotionEvent): Boolean = false
        }
        rv.adapter = rvSkeletonAdapter
        rv.setLayoutManager(LinearLayoutManager(context))
        rv.setItemAnimator(null)
        rv.visibility = View.GONE
        rv.setPadding(
            ViewConstants.HORIZONTAL_PADDINGS.dp,
            0,
            ViewConstants.HORIZONTAL_PADDINGS.dp,
            0
        )
        rv
    }

    private val skeletonView = SkeletonView(context)

    private val rvAdapter =
        WRecyclerViewAdapter(
            WeakReference(this),
            arrayOf(HEADER_CELL, HISTORY_HEADER_CELL, ITEMS_CELL)
        ).apply {
            setHasStableIds(true)
        }

    private val noItemView: WView by lazy {
        val wView = WView(context)
        wView.visibility = View.GONE
        wView.apply {
            addView(
                animationView,
                ConstraintLayout.LayoutParams(124.dp, 124.dp)
            )
            addView(
                noItemLabel,
                ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, WRAP_CONTENT)
            )
            addView(
                notItemButton,
                ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, 50.dp)
            )

            setConstraints {
                toCenterX(animationView)
                topToBottom(noItemLabel, animationView, 12f)
                toCenterX(noItemLabel, 40f)

                topToBottom(notItemButton, noItemLabel, 8f)
                toCenterX(notItemButton, 40f)
            }
        }
        wView.post {
            wView.setConstraints {
                toTopPx(
                    animationView,
                    (
                        view.height - headerView.measuredHeight -
                            (navigationController?.bottomInset ?: 0) - 250.dp
                        ) / 2
                )
            }
        }
        wView
    }

    private val animationView: WAnimationView by lazy {
        val v = WAnimationView(context)
        v.alpha = 0f
        v
    }

    private val noItemLabel: WLabel by lazy {
        val label = WLabel(context)
        label.setStyle(adaptiveFontSize(), WFont.Medium)
        label.textAlignment = View.TEXT_ALIGNMENT_CENTER
        label.text =
            LocaleController.getString("Earn up to %apy% per year from your tokens")
        label
    }

    private val notItemButton: WButton by lazy {
        val label = WButton(context, WButton.Type.SECONDARY)
        label.id = R.id.earn_how_it_works
        label.textAlignment = View.TEXT_ALIGNMENT_CENTER
        label.text =
            LocaleController.getString("How does it work?")
        label.setOnClickListener { onNoItemButtonClicked() }
        label
    }

    private val scrollListener = object : RecyclerView.OnScrollListener() {
        override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
            super.onScrolled(recyclerView, dx, dy)
            if (dx == 0 && dy == 0) return
            updateBlurViews(recyclerView)
            onScroll?.invoke(recyclerView)

            val layoutManager =
                recyclerView.layoutManager as? LinearLayoutManagerAccurateOffset ?: return
            val firstVisibleItem = layoutManager.findFirstVisibleItemPosition() == 0
            if (dy > 3 && !firstVisibleItem) {
                hideRewards()
            } else if (dy < -3 || firstVisibleItem) {
                showRewards()
            }
        }

        override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) {
            super.onScrollStateChanged(recyclerView, newState)
            if (recyclerView.scrollState != RecyclerView.SCROLL_STATE_IDLE) {
                updateBlurViews(recyclerView)
                onScroll?.invoke(recyclerView)
            }
        }
    }

    private val recyclerView: WRecyclerView by lazy {
        val rv = WRecyclerView(this)
        rv.adapter = rvAdapter
        val layoutManager = LinearLayoutManagerAccurateOffset(context)
        layoutManager.isSmoothScrollbarEnabled = true
        rv.setLayoutManager(layoutManager)
        rv.setItemAnimator(null)
        rv.clipToPadding = false
        rv.addOnScrollListener(scrollListener)
        var initialY = 0f
        rv.setOnTouchListener { _: View?, event: MotionEvent ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialY = event.y
                }
            }
            if (event.action == MotionEvent.ACTION_MOVE) {
                if (!rv.canScrollVertically(-1) && (event.y - initialY) > 10) {
                    rv.requestDisallowInterceptTouchEvent(true)
                } else if (!rv.canScrollVertically(1) && (event.y - initialY) < -10) {
                    rv.requestDisallowInterceptTouchEvent(true)
                }
            }
            false
        }
        rv
    }

    private var headerCell: EarnSpaceCell? = null

    private val headerView: EarnHeaderView by lazy {
        val v = EarnHeaderView(
            WeakReference(this),
            onAddStakeClick = {
                if (earnViewModel.canAddStake) {
                    val nav = navigationController
                    nav?.push(
                        StakingVC(
                            context,
                            tokenId,
                            StakingViewModel.Mode.STAKE
                        )
                    )
                }
            },
            onUnstakeClick = {
                val stakingState = AccountStore.stakingData?.stakingState(tokenId)
                if (stakingState?.isUnstakeRequestAmountUnlocked == true) {
                    claimRewardsPressed()
                } else {
                    navigationController?.push(
                        StakingVC(
                            context,
                            tokenId,
                            StakingViewModel.Mode.UNSTAKE
                        )
                    )
                }
            },
            onUnlockTimeReached = {
                earnViewModel.refreshViewState()
            }
        )
        v.gravity = Gravity.CENTER_HORIZONTAL or Gravity.BOTTOM
        v
    }

    private val headerHeight: Int
        get() {
            return 298.dp + (navigationController?.getSystemBars()?.top ?: 0)
        }

    private val rewardLabel: WSensitiveDataContainer<WCounterLabel> by lazy {
        WSensitiveDataContainer(
            WCounterLabel(context).apply {
                id = View.generateViewId()
                setStyle(adaptiveFontSize())
                setGradientColor(
                    arrayOf(
                        WColor.EarnGradientLeft,
                        WColor.EarnGradientRight
                    )
                )
            },
            maskConfig = WSensitiveDataContainer.MaskConfig(
                10,
                2,
                Gravity.START or Gravity.CENTER_VERTICAL
            )
        )
    }
    val claimButton = WLabel(context).apply {
        text =
            LocaleController.getString("Claim")
        setOnClickListener {
            claimRewardsPressed()
        }
        isGone = AccountStore.activeAccount?.accountType == MAccount.AccountType.VIEW
        setTextColor(WColor.Tint)
        isTinted = true
        setPadding(12.dp, 0, 12.dp, 0)
        gravity = Gravity.CENTER
    }
    private var claimRewardGlass: WGlassView? = null
    private val claimRewardView: WView by lazy {
        WView(context).apply {
            val titleLabel = WLabel(context).apply {
                text =
                    LocaleController.getString("Accumulated Rewards")
                setStyle(adaptiveFontSize(), WFont.Medium)
                setTextColor(WColor.PrimaryText)
                setSingleLine()
                TextViewCompat.setAutoSizeTextTypeUniformWithConfiguration(
                    this,
                    12,
                    16,
                    3,
                    TypedValue.COMPLEX_UNIT_SP
                )
            }
            addView(titleLabel, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
            addView(rewardLabel)
            addView(claimButton, ConstraintLayout.LayoutParams(WRAP_CONTENT, 30.dp))
            setConstraints {
                toTop(titleLabel, 8f)
                toStart(titleLabel, 20f)
                endToStart(titleLabel, claimButton, 8f)
                topToBottom(rewardLabel, titleLabel, 8f)
                toStart(rewardLabel, 20f)
                toBottom(rewardLabel, 8f)
                toEnd(claimButton, 12f)
                toCenterY(claimButton)
            }
        }
    }

    override fun setupViews() {
        super.setupViews()

        view.addView(
            recyclerView,
            ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, MATCH_CONSTRAINT)
        )

        view.addView(
            skeletonRecyclerView,
            ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, MATCH_CONSTRAINT)
        )

        view.addView(skeletonView)

        view.addView(
            noItemView,
            ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, MATCH_CONSTRAINT)
        )
        recyclerView.setPadding(
            ViewConstants.HORIZONTAL_PADDINGS.dp,
            0,
            ViewConstants.HORIZONTAL_PADDINGS.dp,
            (navigationController?.bottomInset ?: 0)
        )
        view.addView(claimRewardView, ConstraintLayout.LayoutParams(0, 58.dp))
        claimRewardGlass = WGlassView.attachTo(
            claimRewardView,
            ViewConstants.BLOCK_RADIUS.dp,
            GlassProviders.shadowOnly(),
            root = null
        )
        view.setConstraints {
            allEdges(recyclerView)
            allEdges(skeletonRecyclerView)
            allEdges(skeletonView)

            toTopPx(noItemView, headerHeight)
            toCenterX(noItemView, ViewConstants.HORIZONTAL_PADDINGS.toFloat())
            toBottom(noItemView)

            toBottomPx(
                claimRewardView,
                16.dp + (navigationController?.bottomInset ?: 0)
            )
            toCenterX(claimRewardView, 2 * ViewConstants.HORIZONTAL_PADDINGS + 12f)
        }
        navigationBar?.bringToFront()

        updateView(earnViewModel.viewStateValue())

        updateTheme()

        setupObservers()

        earnViewModel.loadOrRefreshStakingData()
    }

    private var lastListState: HistoryListState? = null
    private var previousHistoryItems: List<EarnItem> = emptyList()
    private var newlyInsertedItemIds: List<String> = emptyList()
    private var replacedItemId: String? = null
    private var boundTotalProfit: String? = null

    private fun updateItems(newItems: List<EarnItem>) {
        val previousHistoryItems = previousHistoryItems
        val previousIds = previousHistoryItems.map { it.id }.toHashSet()
        newlyInsertedItemIds =
            if (previousIds.isEmpty()) {
                emptyList()
            } else {
                newItems.mapNotNull {
                    if (it.id !in
                        previousIds
                    ) {
                        it.id
                    } else {
                        null
                    }
                }
            }
        this.previousHistoryItems = newItems.toList()
        if (previousIds.isEmpty()) {
            rvAdapter.reloadData()
        } else {
            rvAdapter.applyChanges(
                previousHistoryItems,
                newItems,
                2,
                true
            )
        }
        if (newlyInsertedItemIds.isNotEmpty()) {
            recyclerView.post {
                newlyInsertedItemIds = emptyList()
                replacedItemId = null
            }
        }
    }

    private fun updateView(viewState: EarnViewState) {
        // balance
        headerView.apply {
            setStakingBalance(
                viewState.stakingBalance ?: "0",
                earnViewModel.token?.symbol ?: "",
                viewState.stakingBalanceIsLarge
            )
            setSubtitle(AccountStore.stakingData?.stakingState(tokenId))
            changeAddStakeButtonEnable(viewState.enableAddStakeButton)
            changeUnstakeButtonEnable(viewState.canUnstake)
            changeUnstakeButtonVisibility(viewState.showUnstakeButton)
        }

        // list
        when (viewState.historyListState) {
            is HistoryListState.InitialState -> {
                if (viewState.stakingBalance == null) {
                    headerView.hideInnerViews()
                } else {
                    headerView.showInnerViews(
                        viewState.showAddStakeButton,
                        viewState.showUnstakeButton,
                        viewState.showBiggerUnstakeButton
                    )
                }
                recyclerView.overScrollMode = RecyclerView.OVER_SCROLL_NEVER
                noItemView.visibility = View.GONE
                showSkeletonViews(viewState.stakingBalance == null)

                rvAdapter.reloadData()
            }

            is HistoryListState.NoItem -> {
                headerView.showInnerViews(
                    viewState.showAddStakeButton,
                    viewState.showUnstakeButton,
                    viewState.showBiggerUnstakeButton
                )
                recyclerView.overScrollMode = RecyclerView.OVER_SCROLL_NEVER
                noItemView.visibility = View.VISIBLE
                updateSkeletonState()

                noItemLabel.text = LocaleController.getStringWithKeyValues(
                    "Earn up to %apy% per year from your tokens",
                    listOf("%apy%" to "${earnViewModel.apy}%")
                )

                animationView.play(R.raw.animation_gem, false, onStart = {
                    startedNow()
                })
                Handler(Looper.getMainLooper()).postDelayed({
                    startedNow()
                }, 3000)

                rvAdapter.reloadData()
            }

            is HistoryListState.HasItem -> {
                headerView.showInnerViews(
                    viewState.showAddStakeButton,
                    viewState.showUnstakeButton,
                    viewState.showBiggerUnstakeButton
                )
                recyclerView.overScrollMode = RecyclerView.OVER_SCROLL_ALWAYS
                noItemView.visibility = View.GONE
                updateItems(viewState.historyListState.historyItems)
                // `applyChanges` never rebinds the header that shows `totalProfit`
                if (viewState.totalProfit != boundTotalProfit) {
                    boundTotalProfit = viewState.totalProfit
                    rvAdapter.notifyItemChanged(rvAdapter.indexPathToPosition(IndexPath(1, 0)))
                }
                if (recyclerView.isLayoutRequested) {
                    recyclerView.doOnNextLayout {
                        if (lastListState is HistoryListState.HasItem) updateSkeletonState()
                    }
                } else {
                    updateSkeletonState()
                }
            }
        }
        lastListState = viewState.historyListState

        val shouldShowUnclaimedReward =
            tokenId != USDE_TOKEN_ID &&
                viewState.unclaimedReward != null &&
                viewState.unclaimedReward > BigInteger.ZERO
        if (shouldShowUnclaimedReward) {
            if (!claimRewardView.isVisible) {
                claimRewardView.visibility = View.VISIBLE
                claimRewardView.fadeIn()
                claimRewardView.animate().setUpdateListener {
                }
            }
            rewardLabel.contentView.setAmount(
                TokenStore.getToken(tokenId)?.let { token ->
                    viewState.unclaimedReward.toString(
                        decimals = token.decimals,
                        currency = token.symbol,
                        currencyDecimals = viewState.unclaimedReward.balanceDecimalsCount(token),
                        showPositiveSign = false,
                        forceCurrencyToRight = true,
                        rounding = RoundingMode.DOWN
                    )
                } ?: ""
            )
            recyclerView.setPaddingRelative(
                ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset,
                0,
                ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
                86.dp + (navigationController?.bottomInset ?: 0)
            )
        } else {
            claimRewardView.visibility = View.GONE
            recyclerView.setPaddingRelative(
                ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset,
                0,
                ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
                (navigationController?.bottomInset ?: 0)
            )
        }
    }

    var startedAnimation = false
        private set

    private fun startedNow() {
        if (startedAnimation) return
        startedAnimation = true
        animationView.fadeIn()
    }

    override fun updateTheme() {
        super.updateTheme()

        recyclerView.setBackgroundColor(WColor.SecondaryBackground.color)
        rvAdapter.reloadData()
        headerView.updateTheme()

        noItemView.setBackgroundColor(WColor.Background.color, ViewConstants.BLOCK_RADIUS.dp, 0f)
        noItemLabel.setTextColor(WColor.PrimaryText.color)

        claimRewardView.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.BLOCK_RADIUS.dp
        )
        claimButton.setBackgroundColor(WColor.Tint.color.colorWithAlpha(25), 15f.dp)
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        val bottomInset = navigationController?.bottomInset ?: 0
        recyclerView.setPaddingRelative(
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset,
            0,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            (if (claimRewardView.isVisible) 86.dp else 0) + bottomInset
        )
        skeletonRecyclerView.setPaddingRelative(
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset,
            0,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            0
        )
        headerView.insetsUpdated()
        if (headerView.layoutParams != null && headerView.layoutParams.height != headerHeight) {
            headerView.updateLayoutParams { height = headerHeight }
            rvAdapter.notifyItemChanged(0)
        }
        (headerView.parent as? WCell)?.setConstraints {
            toCenterX(headerView)
        }
        view.setConstraints {
            toBottomPx(claimRewardView, 16.dp + bottomInset)
            toCenterX(claimRewardView, 2 * ViewConstants.HORIZONTAL_PADDINGS + 12f)
        }
    }

    override fun scrollToTop() {
        super.scrollToTop()
        recyclerView.layoutManager?.smoothScrollToPosition(recyclerView, null, 0)
    }

    override fun recyclerViewNumberOfSections(rv: RecyclerView): Int = 3

    override fun recyclerViewNumberOfItems(rv: RecyclerView, section: Int): Int = when (section) {
        0 -> 1
        1 -> if (earnViewModel.getHistoryItems().isNotEmpty()) 1 else 0
        else -> earnViewModel.getHistoryItems().size
    }

    override fun recyclerViewCellType(rv: RecyclerView, indexPath: IndexPath): WCell.Type =
        when (indexPath.section) {
            0 -> HEADER_CELL
            1 -> HISTORY_HEADER_CELL
            else -> ITEMS_CELL
        }

    override fun recyclerViewCellView(rv: RecyclerView, cellType: WCell.Type): WCell =
        when (cellType) {
            HEADER_CELL -> {
                getHeaderCell()
            }

            HISTORY_HEADER_CELL -> {
                EarnHistoryHeaderCell(context)
            }

            ITEMS_CELL -> {
                EarnItemCell(context).apply {
                    onTap = { item ->
                        if (item is EarnItem.ProfitGroup) {
                            replacedItemId = item.profitItems.lastOrNull()?.id
                            earnViewModel.unmergeGroup(item.id)
                        }
                    }
                }
            }

            else -> {
                throw Error()
            }
        }

    private fun getHeaderCell(): EarnSpaceCell {
        headerCell?.takeIf { it.contains(headerView) }?.let { return it }
        val cell = EarnSpaceCell(context)
        headerCell = cell
        cell.addView(
            headerView,
            ViewGroup.LayoutParams(
                MATCH_PARENT,
                headerHeight
            )
        )
        cell.setConstraints {
            toCenterX(headerView, -ViewConstants.HORIZONTAL_PADDINGS.toFloat())
        }
        return cell
    }

    override fun recyclerViewConfigureCell(
        rv: RecyclerView,
        cellHolder: WCell.Holder,
        indexPath: IndexPath
    ) {
        when (indexPath.section) {
            0 -> {
                configureHeaderCell(cellHolder)

                return
            }

            1 -> {
                (cellHolder.cell as EarnHistoryHeaderCell).configure(
                    earnViewModel.getTotalProfitFormatted()
                )

                return
            }

            else -> {
                val item = earnViewModel.getHistoryItems()[indexPath.row]
                val cell = (cellHolder.cell as EarnItemCell)
                val insertedIds = newlyInsertedItemIds
                val insertIndex = insertedIds.indexOf(item.id)
                if (insertIndex > recyclerView.height / EarnItemCell.ITEM_HEIGHT.dp) {
                    cell.layoutParams.height = 0
                } else {
                    cell.configure(
                        item,
                        earnViewModel.token?.symbol ?: "",
                        indexPath.row == earnViewModel.getHistoryItems().size - 1,
                        isAdded = insertIndex >= 0,
                        isReplaced = item.id == replacedItemId,
                        animationDelay = if (insertIndex >= 0) insertIndex * 50L else 0L
                    )
                }

                checkShouldLoadMoreItems(item.timestamp)

                return
            }
        }
    }

    private fun configureHeaderCell(cellHolder: WCell.Holder) {
        val cellLayoutParams = RecyclerView.LayoutParams(MATCH_PARENT, 0)
        (cellHolder.cell as EarnSpaceCell).updateTheme()

        val newHeight = headerHeight
        cellLayoutParams.height = newHeight
        cellHolder.cell.layoutParams = cellLayoutParams
    }

    override fun recyclerViewCellItemId(rv: RecyclerView, indexPath: IndexPath): String? =
        when (indexPath.section) {
            1 -> "history_header"
            2 -> earnViewModel.getHistoryItems()[indexPath.row].id
            else -> super.recyclerViewCellItemId(rv, indexPath)
        }

    private fun checkShouldLoadMoreItems(timestampOfShowingItem: Long) {
        with(earnViewModel) {
            if (lastStakingHistoryItem?.let { timestampOfShowingItem <= it.timestamp } == true) {
                loadMoreStakingHistoryItems()
            }
            if (lastStakedActivityTimestamp?.let { timestampOfShowingItem <= it } == true) {
                loadMoreStakeActivityItems()
            }
            if (lastUnstakedActivityTimestamp?.let { timestampOfShowingItem <= it } == true) {
                loadMoreUnstakeActivityItem()
            }
        }
    }

    private fun setupObservers() {
        collectFlow(earnViewModel.viewState) { viewState ->
            updateView(viewState)
        }
    }

    private fun onNoItemButtonClicked() {
        window?.topViewController?.showAlert(
            title = LocaleController.getString(
                "How does it work?"
            ),
            text = StakingMessageHelpers.whyStakingIsSafeDescription(earnViewModel.tokenId)
                ?: return,
            button = LocaleController.getString(
                "OK"
            ),
            preferPrimary = false,
            allowLinkInText = true
        )
    }

    private fun updateSkeletonViews(showHeaderSkeleton: Boolean) {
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
        if (showHeaderSkeleton) {
            headerView.getChildViewMap().forEach {
                skeletonViews.add(it.key)
                skeletonViewsRadius[skeletonViews.lastIndex] = it.value
            }
        }
        skeletonView.applyMask(skeletonViews, skeletonViewsRadius)
    }

    private var isSkeletonShown = false
    private var isHeaderSkeletonShown = false

    private fun showSkeletonViews(showHeaderSkeleton: Boolean) {
        if (isSkeletonShown) {
            if (isHeaderSkeletonShown != showHeaderSkeleton) {
                isHeaderSkeletonShown = showHeaderSkeleton
                view.post {
                    if (isSkeletonShown) updateSkeletonViews(isHeaderSkeletonShown)
                }
            }
            return
        }
        isSkeletonShown = true
        isHeaderSkeletonShown = showHeaderSkeleton
        skeletonRecyclerView.animate().cancel()
        skeletonRecyclerView.visibility = View.VISIBLE
        rvSkeletonAdapter.reloadData()
        view.post {
            if (!isSkeletonShown) return@post
            updateSkeletonViews(isHeaderSkeletonShown)
            skeletonRecyclerView.alpha = 1f
            skeletonView.startAnimating()
        }
    }

    private fun updateSkeletonState() {
        if (isSkeletonShown) {
            isSkeletonShown = false
            skeletonRecyclerView.fadeOut {
                skeletonView.stopAnimating()
            }
        }
    }

    override fun onDestroy() {
        if (earnViewModelLazy.isInitialized()) {
            earnViewModel.clearExpandedGroups()
        }
        super.onDestroy()
        onScroll = null
        recyclerView.adapter = null
        skeletonRecyclerView.adapter = null
        recyclerView.removeAllViews()
        skeletonRecyclerView.removeAllViews()
        recyclerView.setOnTouchListener(null)
        recyclerView.removeOnScrollListener(scrollListener)
        headerView.onDestroy()
        notItemButton.setOnClickListener(null)
    }

    private var visibilityFraction = 1f
    private var visibilityTarget = 1f
    private var activeVisibilityValueAnimator: ValueAnimator? = null

    private fun showRewards() {
        if (visibilityTarget == 1f) return
        activeVisibilityValueAnimator?.cancel()
        activeVisibilityValueAnimator = ValueAnimator.ofFloat(visibilityFraction, 1f).apply {
            duration =
                (AnimationConstants.VERY_QUICK_ANIMATION * (1f - visibilityFraction)).toLong()
            interpolator = DecelerateInterpolator()
            addUpdateListener {
                visibilityFraction = animatedValue as Float
                claimRewardView.alpha = visibilityFraction
                claimRewardView.translationY = 16.dp * (1 - visibilityFraction)
            }
            visibilityTarget = 1f
            start()
        }
    }

    private fun hideRewards() {
        if (visibilityTarget == 0f) return
        activeVisibilityValueAnimator?.cancel()
        activeVisibilityValueAnimator = ValueAnimator.ofFloat(visibilityFraction, 0f).apply {
            duration =
                (AnimationConstants.VERY_QUICK_ANIMATION * visibilityFraction).toLong()
            interpolator = DecelerateInterpolator()
            addUpdateListener {
                visibilityFraction = animatedValue as Float
                claimRewardView.alpha = visibilityFraction
                claimRewardView.translationY = 16.dp * (1 - visibilityFraction)
            }
            visibilityTarget = 0f
            start()
        }
    }

    private fun claimRewardsPressed() {
        Logger.d(Logger.LogTag.STAKING, "claimRewardsPressed: tokenId=$tokenId")
        val stakingState = AccountStore.stakingData?.stakingState(tokenId) ?: return
        val isEthena = stakingState is StakingState.Ethena
        ClaimRewardsHelper.presentClaimRewards(
            viewController = this,
            tokenId = tokenId,
            stakingState = stakingState,
            amountToClaim = earnViewModel.amountToClaim ?: stakingState.amountToClaim,
            onClaimed = {
                if (!isEthena) {
                    claimRewardView.visibility = View.GONE
                }
            },
            onError = { error ->
                showError(error)
            }
        )
    }
}
