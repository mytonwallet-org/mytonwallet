package io.mywallet.app_air.uiagent.viewControllers.news

import android.animation.ArgbEvaluator
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.ImageView
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.animation.doOnEnd
import androidx.core.graphics.ColorUtils
import androidx.core.view.isGone
import androidx.core.view.updateLayoutParams
import io.mywallet.app_air.uiagent.R
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.glass.GlassProviders
import io.mywallet.app_air.uicomponents.glass.WGlassView
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color

/**
 * The header of the News tab over its feed: the feed's pinned digests on a glass bar with the
 * switch to the digests at its end, once the feed has digests to pin, the same while it shows all
 * news and the digests alone. Without them the header collapses, so the feed's posts start right
 * under the tabs.
 */
@SuppressLint("ViewConstructor")
internal class AgentNewsHeaderView(context: Context) :
    WView(context),
    WThemedView {
    // The glass bar's shape, under the pinned digest
    private val barPlate = View(context).apply { id = generateViewId() }

    /** The digests as Telegram's pinned messages */
    val pinnedDigestBar = AgentNewsPinnedDigestBar(context).apply {
        id = generateViewId()
        trailingAccessoryWidth = (TOGGLE_SIZE + TOGGLE_INSET + TOGGLE_SPACING).dp
    }

    private val digestsToggle = AgentNewsBarButton(context).apply {
        contentDescription = LocaleController.getString("\$agent_news_view_digests")
    }
    private var barGlass: WGlassView? = null
    private var isPinnedBarAvailable = false
    private var isPinnedBarPlaceholder = false
    private var rowFadeAnimator: ValueAnimator? = null

    /** A tap on the switch, which turns the feed to the digests alone or back to all news */
    var onToggleDigests: (() -> Unit)? = null

    /**
     * The header collapsed or opened again, for the feed to move its posts' top with it: on the
     * screen with [isAnimated], as the row fades, and at once otherwise
     */
    var onCollapseChange: ((isAnimated: Boolean) -> Unit)? = null

    /** The header has no row to show, as when the feed has no digests to pin */
    var isCollapsed = true
        private set

    init {
        addView(barPlate, ConstraintLayout.LayoutParams(0, BAR_HEIGHT.dp))
        addView(pinnedDigestBar, ConstraintLayout.LayoutParams(0, BAR_HEIGHT.dp))
        addView(digestsToggle, ConstraintLayout.LayoutParams(TOGGLE_SIZE.dp, TOGGLE_SIZE.dp))
        setConstraints {
            toStart(barPlate, sideInset.toFloat())
            toEnd(barPlate, sideInset.toFloat())
            toCenterY(barPlate)
            startToStart(pinnedDigestBar, barPlate)
            endToEnd(pinnedDigestBar, barPlate)
            topToTop(pinnedDigestBar, barPlate)
            endToEnd(digestsToggle, barPlate, TOGGLE_INSET.toFloat())
            centerYToCenterY(digestsToggle, barPlate)
        }
        pinnedDigestBar.importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        digestsToggle.setOnClickListener { onToggleDigests?.invoke() }
        updateRow()
    }

    /** Puts the glass under the bar, blurring [root] */
    fun attachGlass(root: ViewGroup) {
        barGlass = WGlassView.attachTo(
            barPlate,
            BAR_HEIGHT.dp / 2f,
            GlassProviders.composer(WColor.SearchFieldBackground),
            root
        )
    }

    /** The header heads the feed's sheet, whose sides and top the bar stands as far from */
    var isOnSheet = false
        set(value) {
            if (field == value) return
            field = value
            setConstraints {
                toStart(barPlate, sideInset.toFloat())
                toEnd(barPlate, sideInset.toFloat())
            }
            updateLayoutParams { height = rowHeight }
        }

    private val sideInset: Int get() = if (isOnSheet) SHEET_INSET else SIDE_INSET
    private val verticalInset: Int get() = if (isOnSheet) SHEET_INSET else ROW_VERTICAL_INSET

    /** The header's height while it shows its row, which the feed's posts start under */
    val rowHeight: Int get() = BAR_HEIGHT.dp + 2 * verticalInset.dp

    /** Where the bar's top stands in the header */
    val barTop: Int get() = verticalInset.dp

    /** [isAnimated]: the switch's circle fades in or out, as the user switches */
    fun setDigestsSelected(isSelected: Boolean, isAnimated: Boolean = false) {
        if (digestsToggle.isSelected == isSelected) return
        digestsToggle.setSelected(isSelected, isAnimated)
        updateRow()
    }

    /**
     * The pinned digests show once the feed has digests, or as a placeholder ([isPlaceholder])
     * while it loads them, and otherwise the header collapses
     */
    fun setPinnedDigestsAvailable(isAvailable: Boolean, isPlaceholder: Boolean = false) {
        if (isPinnedBarAvailable == isAvailable && isPinnedBarPlaceholder == isPlaceholder) return
        isPinnedBarAvailable = isAvailable
        isPinnedBarPlaceholder = isPlaceholder
        updateRow()
    }

    /**
     * The pinned digests show once the feed has digests, or their placeholder while it loads them,
     * and otherwise the header collapses. On the screen the row fades out before it goes, and in as
     * it comes.
     */
    private fun updateRow() {
        val showsBar = isPinnedBarAvailable || digestsToggle.isSelected
        val isCollapseChanging = isCollapsed == showsBar
        isCollapsed = !showsBar
        val isAnimated = isCollapseChanging && isAttachedToWindow && canAgentNewsAnimate
        // A fade under way stops where it is, without its end
        val fade = rowFadeAnimator
        rowFadeAnimator = null
        fade?.cancel()
        if (isAnimated && !showsBar) {
            fadeRow(from = alpha, to = 0f) {
                updateRowViews()
                alpha = 1f
            }
        } else {
            updateRowViews()
            if (isAnimated) fadeRow(from = if (fade != null) alpha else 0f, to = 1f) else alpha = 1f
        }
        if (isCollapseChanging) onCollapseChange?.invoke(isAnimated)
    }

    private fun fadeRow(from: Float, to: Float, onEnd: () -> Unit = {}) {
        rowFadeAnimator = ValueAnimator.ofFloat(from, to).apply {
            duration = COLLAPSE_MS
            addUpdateListener { alpha = it.animatedValue as Float }
            doOnEnd {
                if (rowFadeAnimator !== it) return@doOnEnd
                rowFadeAnimator = null
                onEnd()
            }
            start()
        }
    }

    /**
     * The switch shows with the digests, and stays while the digests show, as the way back to the
     * news
     */
    private fun updateRowViews() {
        val showsBar = isPinnedBarAvailable || digestsToggle.isSelected
        barPlate.isGone = !isPinnedBarAvailable
        pinnedDigestBar.isGone = !isPinnedBarAvailable
        // The digests' placeholder has no digests to switch to yet
        digestsToggle.isGone = !showsBar || (isPinnedBarPlaceholder && !digestsToggle.isSelected)
        // The digests' skeletons take no taps
        pinnedDigestBar.isPlaceholder = isPinnedBarPlaceholder
        pinnedDigestBar.isEnabled = !isPinnedBarPlaceholder
        pinnedDigestBar.importantForAccessibility =
            if (isPinnedBarPlaceholder) {
                IMPORTANT_FOR_ACCESSIBILITY_NO
            } else {
                IMPORTANT_FOR_ACCESSIBILITY_YES
            }
    }

    override fun onDetachedFromWindow() {
        rowFadeAnimator?.end()
        super.onDetachedFromWindow()
    }

    override fun updateTheme() {
        pinnedDigestBar.updateTheme()
        barGlass?.updateTheme()
        digestsToggle.updateTheme()
    }

    companion object {
        /** How long the header takes to collapse or open, as its row fades */
        const val COLLAPSE_MS = 250L

        private const val BAR_HEIGHT = AgentNewsPinnedDigestBar.HEIGHT
        private const val ROW_VERTICAL_INSET = 4
        private const val SIDE_INSET = 16
        private const val SHEET_INSET = 8
        private const val TOGGLE_SIZE = 36
        private const val TOGGLE_INSET = 7

        // The text of the pinned digests ends this far before the switch
        private const val TOGGLE_SPACING = 4
    }
}

/**
 * A round button at the end of the header's bar, as Telegram's panel buttons: the switch to the
 * digests with a target, lit in the accent color while the feed shows the digests and without its
 * circle while it doesn't
 */
@SuppressLint("ViewConstructor")
internal class AgentNewsBarButton(context: Context) :
    ImageView(context),
    WThemedView {
    private val circle = GradientDrawable().apply { shape = GradientDrawable.OVAL }
    private val colors = ArgbEvaluator()
    private var selection = 0f
    private var selectionAnimator: ValueAnimator? = null

    init {
        id = generateViewId()
        background = circle
        scaleType = ScaleType.CENTER
        setImageResource(R.drawable.ic_agent_news_digests_toggle)
        isClickable = true
        isFocusable = true
        updateTheme()
    }

    fun setSelected(isSelected: Boolean, isAnimated: Boolean) {
        this.isSelected = isSelected
        selectionAnimator?.cancel()
        val target = if (isSelected) 1f else 0f
        if (!isAnimated) {
            selection = target
            updateTheme()
            return
        }
        selectionAnimator = ValueAnimator.ofFloat(selection, target).apply {
            duration = SELECTION_MS
            addUpdateListener {
                selection = it.animatedValue as Float
                updateTheme()
            }
            start()
        }
    }

    override fun setPressed(pressed: Boolean) {
        super.setPressed(pressed)
        alpha = if (pressed) PRESSED_ALPHA else 1f
    }

    override fun onDetachedFromWindow() {
        selectionAnimator?.end()
        super.onDetachedFromWindow()
    }

    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        info.className = android.widget.Button::class.java.name
        info.isSelected = isSelected
    }

    override fun updateTheme() {
        val tint = WColor.Tint.color
        // The circle fades in and out in the accent color, rather than through a grey
        val clearTint = ColorUtils.setAlphaComponent(tint, 0)
        circle.setColor(colors.evaluate(selection, clearTint, tint) as Int)
        setColorFilter(colors.evaluate(selection, tint, Color.WHITE) as Int)
    }

    private companion object {
        const val SELECTION_MS = 200L
        const val PRESSED_ALPHA = 0.6f
    }
}
