package io.mywallet.app_air.uicomponents.commonViews.cells.activity

import android.content.Context
import io.mywallet.app_air.uicomponents.R
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.exactly
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import java.util.Date

class ActivityDateLabel(context: Context, private val drawsBackground: Boolean = true) :
    WLabel(context) {

    init {
        id = R.id.activity_date_header
        setStyle(14f, WFont.Medium)
        setOnClickListener { }
        setPadding(20.dp, 16.dp, 20.dp, 0)
    }

    private var isFirst = false
    fun configure(dt: Date, isFirst: Boolean) {
        this.isFirst = isFirst
        setUserFriendlyDate(dt)
    }

    override fun updateTheme() {
        super.updateTheme()

        setTextColor(WColor.Tint.color)

        if (drawsBackground) {
            setBackgroundColor(
                WColor.Background.color,
                if (isFirst) ViewConstants.BLOCK_RADIUS.dp else 0f,
                0f
            )
        }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        super.onMeasure(widthMeasureSpec, 40.dp.exactly)
    }
}
