package io.mywallet.app_air.uifutures.viewControllers.operations

import android.annotation.SuppressLint
import android.content.Context
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants

/** The In Progress carousel of a home screen, under its summary */
@SuppressLint("ViewConstructor")
class OperationsSectionCell(context: Context, onTap: (String) -> Unit, onAction: (String) -> Unit) :
    WCell(context, RecyclerView.LayoutParams(MATCH_PARENT, WRAP_CONTENT)),
    WThemedView {
    private val carousel = OperationsCarouselView(context, onTap, onAction).apply {
        id = generateViewId()
    }

    init {
        addView(carousel, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        setConstraints { allEdges(carousel) }
        setPadding(0, 4.dp, 0, ViewConstants.GAP.dp)
    }

    fun configure(operations: List<OperationDisplayData>) {
        carousel.configure(operations)
    }

    override fun updateTheme() {
        carousel.updateTheme()
    }
}
