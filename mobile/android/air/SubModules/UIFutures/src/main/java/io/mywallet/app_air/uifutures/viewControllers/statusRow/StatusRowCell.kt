package io.mywallet.app_air.uifutures.viewControllers.statusRow

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.ColorStateList
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.annotation.DrawableRes
import androidx.appcompat.widget.AppCompatImageView
import androidx.core.view.isGone
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.icons.R as IconsR
import io.mywallet.app_air.uicomponents.drawable.RoundProgressDrawable
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.setCardPadding
import io.mywallet.app_air.uifutures.viewControllers.operations.fadeOutSnapshot
import io.mywallet.app_air.uifutures.viewControllers.operations.isOperationMotionAllowed
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color

/** A row under a summary; mirrors iOS `StatusRowDisplayData` */
data class StatusRow(
    @DrawableRes val icon: Int,
    val title: String,
    val detail: String? = null,
    val isWarning: Boolean = false,
    /** Tapped, it does this; without one, a tap explains the row with [message] */
    val action: String? = null,
    val message: String? = null,
    val isBusy: Boolean = false
)

/** A limit on what the user can do, or the saved data shown in place of current data */
@SuppressLint("ViewConstructor")
class StatusRowView(context: Context, private val onTap: (StatusRow) -> Unit) :
    LinearLayout(context),
    WThemedView {

    private var status: StatusRow? = null
    private val ripple = WRippleDrawable.create(ViewConstants.BLOCK_RADIUS.dp)
    private val iconView = AppCompatImageView(context)
    private val titleLabel = WLabel(context).apply { setStyle(16f, WFont.Medium) }
    private val detailLabel = WLabel(context).apply {
        setStyle(14f)
        setSingleLine()
    }
    private val actionLabel = WLabel(context).apply {
        setStyle(16f)
        setSingleLine()
    }
    private val chevronView = AppCompatImageView(context).apply {
        setImageResource(IconsR.drawable.ic_menu_arrow_right)
    }
    private val progressDrawable = RoundProgressDrawable(10f.dp, 1f.dp)
    private val progressView = AppCompatImageView(context).apply {
        setImageDrawable(progressDrawable)
    }
    private val accessoryView = FrameLayout(context).apply {
        addView(actionLabel, FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.CENTER))
        addView(chevronView, FrameLayout.LayoutParams(24.dp, 24.dp, Gravity.CENTER))
        addView(progressView, FrameLayout.LayoutParams(24.dp, 24.dp, Gravity.CENTER))
    }
    init {
        id = generateViewId()
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = 48.dp
        setPadding(16.dp, 12.dp, 12.dp, 12.dp)
        background = ripple
        addView(iconView, LinearLayout.LayoutParams(24.dp, 24.dp))
        addView(
            LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                addView(titleLabel)
                addView(detailLabel)
            },
            LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f).apply {
                marginStart = 12.dp
                marginEnd = 8.dp
            }
        )
        addView(accessoryView, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        setOnClickListener { status?.takeIf { !it.isBusy }?.let(onTap) }
    }

    /** A status that changes in place cross-fades, as on iOS */
    fun configure(status: StatusRow) {
        val previous = this.status
        if (status == previous) return
        if (previous != null && isOperationMotionAllowed) fadeOutSnapshot(this, this)
        this.status = status
        iconView.setImageResource(status.icon)
        titleLabel.text = status.title
        detailLabel.text = status.detail
        detailLabel.isGone = status.detail == null
        actionLabel.text = status.action
        actionLabel.visibility =
            if (status.action != null && !status.isBusy) View.VISIBLE else View.INVISIBLE
        chevronView.isGone = status.action != null
        progressView.isGone = !status.isBusy
        contentDescription = listOfNotNull(status.title, status.detail, status.action)
            .joinToString(", ")
        updateTheme()
    }

    override fun updateTheme() {
        ripple.backgroundColor = WColor.Background.color
        ripple.rippleColor = WColor.BackgroundRipple.color
        val tone = if (status?.isWarning ==
            true
        ) {
            WColor.Orange.color
        } else {
            WColor.SecondaryText.color
        }
        iconView.imageTintList = ColorStateList.valueOf(tone)
        titleLabel.setTextColor(WColor.PrimaryText.color)
        detailLabel.setTextColor(WColor.SecondaryText.color)
        actionLabel.setTextColor(WColor.Tint.color)
        chevronView.imageTintList = ColorStateList.valueOf(WColor.SecondaryText.color)
        progressDrawable.color = WColor.Tint.color
    }
}

/** The status row under a home screen's summary */
@SuppressLint("ViewConstructor")
class StatusRowCell(context: Context, onTap: (StatusRow) -> Unit) :
    WCell(context, RecyclerView.LayoutParams(MATCH_PARENT, WRAP_CONTENT)),
    WThemedView {
    private val statusView = StatusRowView(context, onTap)

    init {
        addView(statusView, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        setConstraints { allEdges(statusView) }
    }

    fun configure(status: StatusRow) {
        setCardPadding(ViewConstants.GAP.dp)
        statusView.configure(status)
    }

    override fun updateTheme() {
        statusView.updateTheme()
    }
}
