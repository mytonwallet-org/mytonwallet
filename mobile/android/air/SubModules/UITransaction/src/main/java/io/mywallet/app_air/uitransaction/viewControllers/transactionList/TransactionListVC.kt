@file:Suppress("ktlint:standard:backing-property-naming")

package io.mywallet.app_air.uitransaction.viewControllers.transactionList

import android.content.Context
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.commonViews.cells.activity.ActivityCell
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WRecyclerView
import io.mywallet.app_air.uitransaction.viewControllers.transaction.TransactionVC
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.IndexPath
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import java.lang.ref.WeakReference

class TransactionListVC(
    context: Context,
    private val accountId: String,
    private val transactions: List<MApiTransaction>
) : WViewController(context),
    WRecyclerViewAdapter.WRecyclerViewDataSource,
    WalletCore.EventObserver {
    @Suppress("PropertyName")
    override val TAG = "Transaction"

    override val shouldDisplayBottomBar = true

    // TODO:: Should this be determined based on accountId here?
    private var isShowingAccountMultichain = WGlobalStorage.isMultichain(accountId)

    companion object {
        val TRANSACTION_CELL = WCell.Type(1)
    }

    private val rvAdapter =
        WRecyclerViewAdapter(WeakReference(this), arrayOf(TRANSACTION_CELL)).apply {
            setHasStableIds(true)
        }

    private val recyclerView: WRecyclerView by lazy {
        val rv = WRecyclerView(this)
        rv.adapter = rvAdapter
        val layoutManager = LinearLayoutManager(context)
        layoutManager.isSmoothScrollbarEnabled = true
        rv.setLayoutManager(layoutManager)
        rv.setItemAnimator(null)
        rv.setPadding(
            0,
            (navigationController?.getSystemBars()?.top ?: 0) +
                WNavigationBar.DEFAULT_HEIGHT.dp,
            0,
            navigationController?.getSystemBars()?.bottom ?: 0
        )
        rv.clipToPadding = false
        rv.addOnScrollListener(object : RecyclerView.OnScrollListener() {
            override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
                super.onScrolled(recyclerView, dx, dy)
                if (dx == 0 && dy == 0) return
                updateBlurViews(recyclerView)
            }

            override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) {
                super.onScrollStateChanged(recyclerView, newState)
                if (recyclerView.scrollState != RecyclerView.SCROLL_STATE_IDLE) {
                    updateBlurViews(recyclerView)
                }
            }
        })
        rv
    }

    override fun setupViews() {
        super.setupViews()

        setNavTitle(LocaleController.getString("Transfer Info"))
        setupNavBar(true)
        if (navigationController?.viewControllers?.size == 1) {
            navigationBar?.addCloseButton()
        }

        view.addView(recyclerView, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        view.setConstraints {
            allEdges(recyclerView)
        }

        WalletCore.registerObserver(this)

        updateTheme()
    }

    override fun insetsUpdated() {
        super.insetsUpdated()

        recyclerView.setPaddingRelative(
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset,
            (navigationController?.getSystemBars()?.top ?: 0) +
                WNavigationBar.DEFAULT_HEIGHT.dp,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            navigationController?.getSystemBars()?.bottom ?: 0
        )
    }

    private var _isDarkThemeApplied: Boolean? = null
    override fun updateTheme() {
        super.updateTheme()

        val darkModeChanged = ThemeManager.isDark != _isDarkThemeApplied
        if (!darkModeChanged) return
        _isDarkThemeApplied = ThemeManager.isDark

        view.setBackgroundColor(WColor.SecondaryBackground.color)
        rvAdapter.reloadData()
    }

    private fun onTransactionTap(transaction: MApiTransaction) {
        if (transaction is MApiTransaction.Perps) {
            WalletCore.notifyEvent(WalletEvent.OpenActivity(accountId, transaction))
            return
        }
        navigationController?.push(
            TransactionVC(
                context,
                accountId,
                transaction,
                isInBottomSheet = false
            )
        )
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.BaseCurrencyChanged,
            WalletEvent.TokensChanged,
            WalletEvent.AccountSavedAddressesChanged,
            is WalletEvent.ByChainUpdated -> {
                rvAdapter.reloadData()
            }

            else -> {}
        }
    }

    override fun recyclerViewNumberOfSections(rv: RecyclerView): Int = 1

    override fun recyclerViewNumberOfItems(rv: RecyclerView, section: Int): Int = transactions.size

    override fun recyclerViewCellType(rv: RecyclerView, indexPath: IndexPath): WCell.Type =
        TRANSACTION_CELL

    override fun recyclerViewCellView(rv: RecyclerView, cellType: WCell.Type): WCell =
        ActivityCell(recyclerView, withoutTagAndComment = false, isFirstInDay = null).apply {
            onTap = {
                onTransactionTap(it)
            }
        }

    override fun recyclerViewConfigureCell(
        rv: RecyclerView,
        cellHolder: WCell.Holder,
        indexPath: IndexPath
    ) {
        (cellHolder.cell as ActivityCell).configure(
            transaction = transactions[indexPath.row],
            accountId = accountId,
            isMultichain = isShowingAccountMultichain,
            positioning = ActivityCell.Positioning(
                isFirst = indexPath.row == 0,
                isFirstInDay = false,
                isLastInDay = false,
                isLast = indexPath.row == transactions.size - 1
            )
        )
    }

    override fun recyclerViewCellItemId(rv: RecyclerView, indexPath: IndexPath): String? =
        transactions[indexPath.row].id
}
