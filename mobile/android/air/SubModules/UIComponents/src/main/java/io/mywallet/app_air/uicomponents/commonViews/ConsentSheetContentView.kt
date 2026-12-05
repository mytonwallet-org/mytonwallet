package io.mywallet.app_air.uicomponents.commonViews

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import androidx.core.view.updateLayoutParams
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.widgets.WButton

open class ConsentSheetContentView(context: Context) : LinearLayout(context) {
    protected val actionButtonMargin = 16.dp
    protected val actionButton = WButton(context, WButton.Type.PRIMARY)
    private val scrollView = ScrollView(context).apply {
        id = generateViewId()
        isVerticalScrollBarEnabled = false
        overScrollMode = OVER_SCROLL_NEVER
    }

    var maxContentHeight = 0
        set(value) {
            if (field == value) return
            field = value
            requestLayout()
        }

    init {
        id = generateViewId()
        orientation = VERTICAL
        addView(scrollView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, 1f))
        addView(
            actionButton,
            LayoutParams(LayoutParams.MATCH_PARENT, BUTTON_HEIGHT.dp).apply {
                val margin = actionButtonMargin
                setMargins(margin, margin, margin, margin)
            }
        )
    }

    protected fun setBody(body: View) {
        scrollView.addView(
            body,
            ViewGroup.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)
        )
    }

    fun setBottomInset(bottom: Int) {
        actionButton.updateLayoutParams<LayoutParams> { bottomMargin = actionButtonMargin + bottom }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val limit = maxContentHeight
        if (limit <= 0) {
            super.onMeasure(widthMeasureSpec, heightMeasureSpec)
            return
        }
        val available = if (MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.UNSPECIFIED) {
            limit
        } else {
            minOf(limit, MeasureSpec.getSize(heightMeasureSpec))
        }
        super.onMeasure(
            widthMeasureSpec,
            MeasureSpec.makeMeasureSpec(available, MeasureSpec.AT_MOST)
        )
    }

    private companion object {
        const val BUTTON_HEIGHT = 50
    }
}
