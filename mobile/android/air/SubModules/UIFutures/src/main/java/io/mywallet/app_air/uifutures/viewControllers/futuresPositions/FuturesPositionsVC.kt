package io.mywallet.app_air.uifutures.viewControllers.futuresPositions

import android.annotation.SuppressLint
import android.content.Context
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WRecyclerView
import io.mywallet.app_air.uifutures.FuturesScreen
import io.mywallet.app_air.uifutures.viewControllers.futures.FuturesVM
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.FuturesPositionCell
import io.mywallet.app_air.uifutures.viewControllers.futuresPosition.FuturesPositionVC
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.utils.IndexPath
import io.mywallet.app_air.walletcore.moshi.MApiPerpsNativePosition
import java.lang.ref.WeakReference

@SuppressLint("ViewConstructor")
class FuturesPositionsVC(context: Context) :
    WViewController(context),
    FuturesScreen,
    WRecyclerViewAdapter.WRecyclerViewDataSource,
    FuturesVM.Delegate {
    @Suppress("PropertyName")
    override val TAG = "FuturesPositions"

    override val shouldDisplayBottomBar = true

    private val futuresVM = FuturesVM(this)

    private val rvAdapter = WRecyclerViewAdapter(
        WeakReference(this),
        arrayOf(POSITION_CELL)
    ).apply {
        setHasStableIds(true)
    }

    private val scrollListener = object : RecyclerView.OnScrollListener() {
        override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
            super.onScrolled(recyclerView, dx, dy)
            if (dy != 0) updateBlurViews(recyclerView)
        }
    }

    private val recyclerView by lazy {
        WRecyclerView(this).apply {
            adapter = rvAdapter
            layoutManager = LinearLayoutManager(context)
            clipToPadding = false
            itemAnimator = null
            addOnScrollListener(scrollListener)
        }
    }

    override fun setupViews() {
        super.setupViews()
        setupNavBar(true)
        navigationBar?.addCloseButton()
        setNavTitle(LocaleController.getString("Open Positions"))
        view.addView(recyclerView, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        view.setConstraints {
            allEdges(recyclerView)
        }
        futuresVM.start()
        updateTheme()
        insetsUpdated()
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        rvAdapter.updateTheme()
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        recyclerView.setPaddingLocalized(
            systemBarStartInset,
            (navigationController?.getSystemBars()?.top ?: 0) + WNavigationBar.DEFAULT_HEIGHT.dp,
            systemBarEndInset,
            navigationController?.getSystemBars()?.bottom ?: 0
        )
    }

    override fun viewWillAppear() {
        super.viewWillAppear()
        futuresVM.isShown = true
        futuresVM.refresh()
    }

    override fun viewWillDisappear() {
        super.viewWillDisappear()
        futuresVM.isShown = false
    }

    override fun futuresUpdated() {
        rvAdapter.reloadData()
    }

    private fun openPosition(position: MApiPerpsNativePosition) {
        navigationController?.push(FuturesPositionVC(context, position.coin))
    }

    override fun recyclerViewNumberOfSections(rv: RecyclerView): Int = 1

    override fun recyclerViewNumberOfItems(rv: RecyclerView, section: Int): Int =
        futuresVM.positions.size

    override fun recyclerViewCellItemId(rv: RecyclerView, indexPath: IndexPath): String =
        futuresVM.positions[indexPath.row].coin

    override fun recyclerViewCellType(rv: RecyclerView, indexPath: IndexPath): WCell.Type =
        POSITION_CELL

    override fun recyclerViewCellView(rv: RecyclerView, cellType: WCell.Type): WCell =
        FuturesPositionCell(context, ::openPosition)

    override fun recyclerViewConfigureCell(
        rv: RecyclerView,
        cellHolder: WCell.Holder,
        indexPath: IndexPath
    ) {
        (cellHolder.cell as FuturesPositionCell).configure(
            futuresVM.positions[indexPath.row],
            isFirst = indexPath.row == 0,
            isLast = indexPath.row == futuresVM.positions.lastIndex,
            isStale = futuresVM.isStale
        )
    }

    override fun onDestroy() {
        futuresVM.stop()
        recyclerView.removeOnScrollListener(scrollListener)
        recyclerView.adapter = null
        super.onDestroy()
    }

    private companion object {
        val POSITION_CELL = WCell.Type(1)
    }
}
