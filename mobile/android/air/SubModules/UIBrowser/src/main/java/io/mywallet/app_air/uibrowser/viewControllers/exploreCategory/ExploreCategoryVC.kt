package io.mywallet.app_air.uibrowser.viewControllers.exploreCategory

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uibrowser.viewControllers.exploreCategory.cells.ExploreCategorySiteCell
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.helpers.LastItemPaddingDecoration
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WRecyclerView
import io.mywallet.app_air.uiinappbrowser.InAppBrowserVC
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.utils.IndexPath
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.InAppBrowserConfig
import io.mywallet.app_air.walletcore.models.MExploreCategory
import io.mywallet.app_air.walletcore.models.MExploreSite
import java.lang.ref.WeakReference

class ExploreCategoryVC(context: Context, val category: MExploreCategory) :
    WViewController(context),
    WRecyclerViewAdapter.WRecyclerViewDataSource,
    WalletCore.EventObserver {
    @Suppress("PropertyName")
    override val TAG = "ExploreCategory"

    companion object {
        val EXPLORE_SITE_CELL = WCell.Type(1)
    }

    override val shouldDisplayTopBar = true
    override val shouldDisplayBottomBar = true

    override var title = category.name

    // Explore keeps a category while any of its sites shows, so the sites the config restricts are left out here
    private var sites = category.sites.filter { it.canBeShown }

    private val rvAdapter =
        WRecyclerViewAdapter(
            WeakReference(this),
            arrayOf(EXPLORE_SITE_CELL)
        )

    private val scrollListener = object : RecyclerView.OnScrollListener() {
        override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) {
            super.onScrollStateChanged(recyclerView, newState)
            if (recyclerView.computeVerticalScrollOffset() == 0) updateBlurViews(recyclerView)
        }

        override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
            super.onScrolled(recyclerView, dx, dy)
            if (dx == 0 && dy == 0) return
            updateBlurViews(recyclerView)
        }
    }

    private val recyclerView: WRecyclerView by lazy {
        val rv = WRecyclerView(this)
        rv.adapter = rvAdapter
        val layoutManager = LinearLayoutManager(context)
        layoutManager.isSmoothScrollbarEnabled = true
        rv.layoutManager = layoutManager
        rv.setLayoutManager(layoutManager)
        rv.addItemDecoration(
            LastItemPaddingDecoration(
                navigationController?.getSystemBars()?.bottom ?: 0
            )
        )
        rv.addOnScrollListener(scrollListener)
        rv.clipToPadding = false
        rv
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        recyclerView.setPaddingLocalized(
            ViewConstants.HORIZONTAL_PADDINGS.dp + additionalTabletPadding + systemBarStartInset,
            navigationBar?.calculatedMinHeight ?: 0,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            0
        )
        recyclerView.removeItemDecorationAt(0)
        recyclerView.addItemDecoration(
            LastItemPaddingDecoration(
                navigationController?.bottomInset ?: 0
            )
        )
    }

    override fun setupViews() {
        super.setupViews()

        setupNavBar(true)

        view.addView(recyclerView, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        view.setConstraints {
            allEdges(recyclerView)
        }
        recyclerView.setPaddingLocalized(
            ViewConstants.HORIZONTAL_PADDINGS.dp + additionalTabletPadding + systemBarStartInset,
            navigationBar?.calculatedMinHeight ?: 0,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            0
        )

        updateTheme()
        WalletCore.registerObserver(this)
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        // A config update can restrict a site of this category or show one again
        if (walletEvent != WalletEvent.ConfigReceived) return
        sites = category.sites.filter { it.canBeShown }
        rvAdapter.reloadData()
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
    }

    private fun onSiteTap(app: MExploreSite) {
        val url = app.url
        if (url.isNullOrEmpty()) return
        val window = window ?: return
        if (app.isExternal ||
            (!url.startsWith("http://") && !url.startsWith("https://")) ||
            app.isTelegram
        ) {
            val intent = Intent(Intent.ACTION_VIEW)
            intent.setData(Uri.parse(url))
            try {
                window.startActivity(intent)
            } catch (_: Exception) {
            }
            return
        }
        InAppBrowserVC.open(
            window,
            InAppBrowserConfig(
                url = url,
                title = app.name,
                thumbnail = app.iconUrl,
                injectDappConnect = true,
                saveInVisitedHistory = true
            ),
            isKnownDapp = true
        )
    }

    override fun recyclerViewNumberOfSections(rv: RecyclerView): Int = 1

    override fun recyclerViewNumberOfItems(rv: RecyclerView, section: Int): Int = sites.size

    override fun recyclerViewCellType(rv: RecyclerView, indexPath: IndexPath): WCell.Type =
        EXPLORE_SITE_CELL

    override fun recyclerViewCellView(rv: RecyclerView, cellType: WCell.Type): WCell {
        val weakThis = WeakReference(this)
        return ExploreCategorySiteCell(context) {
            weakThis.get()?.onSiteTap(it)
        }
    }

    override fun recyclerViewConfigureCell(
        rv: RecyclerView,
        cellHolder: WCell.Holder,
        indexPath: IndexPath
    ) {
        (cellHolder.cell as ExploreCategorySiteCell).configure(
            sites[indexPath.row],
            indexPath.row == 0,
            indexPath.row == sites.size - 1
        )
    }

    override fun onDestroy() {
        super.onDestroy()
        WalletCore.unregisterObserver(this)
        recyclerView.removeOnScrollListener(scrollListener)
    }
}
