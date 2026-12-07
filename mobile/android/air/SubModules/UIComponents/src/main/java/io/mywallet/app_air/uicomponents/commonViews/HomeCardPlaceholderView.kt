package io.mywallet.app_air.uicomponents.commonViews

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.RectF
import android.view.Gravity
import android.widget.FrameLayout
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha

/**
 * A free place for a button: a dashed circle with a plus, in the row of actions under the wallet card over Add, where
 * an action's circle and title stand, or a wide dashed place with the two side by side. With [noLabel] it is the
 * circle alone, as on the toolbar and the top bar, and with [noPlus] an empty outline, such as the search field's
 * place. A ring says a dragged button would drop here; the parent leaves room for it around the place.
 *
 * With a [titleHeight], the title stands in a box that tall at the bottom, and the circle in the middle of the room
 * between [circleTop] and [titleGap] above that box, as the row's buttons stand theirs.
 */
@SuppressLint("ViewConstructor")
class HomeCardPlaceholderView(
    context: Context,
    private val circleSize: Int,
    private val circleTop: Int,
    labelSize: Float,
    private val noLabel: Boolean = false,
    private val noPlus: Boolean = false,
    private val titleHeight: Int = 0,
    private val titleGap: Int = 0
) : FrameLayout(context),
    WThemedView {

    var isWide = false
        set(value) {
            if (field == value) return
            field = value
            requestLayout()
            invalidate()
        }

    /** How far the circle stands in from the view's bounds, such as on a shared background, clear of its edge */
    var circleInset = 0f
        set(value) {
            if (field == value) return
            field = value
            invalidate()
        }

    var isTargeted = false
        set(value) {
            if (field == value) return
            field = value
            animateRing(if (value) 1f else 0f)
        }

    /** Takes [isTargeted] at once, without the ring's animation, such as on a place that is only now showing up */
    fun setTargetedNow(isTargeted: Boolean) {
        this.isTargeted = isTargeted
        ringAnimator?.cancel()
        ringProgress = if (isTargeted) 1f else 0f
        invalidate()
    }

    private val label = WLabel(context).apply {
        setStyle(labelSize, WFont.Regular)
        gravity = Gravity.CENTER
        isSingleLine = true
        text = LocaleController.getString("Add")
    }
    private val outlinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.3f.dp
        pathEffect = DashPathEffect(floatArrayOf(4f.dp, 3.5f.dp), 0f)
    }
    private val plusPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.8f.dp
        strokeCap = Paint.Cap.ROUND
    }
    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2f.dp
    }
    private val rect = RectF()

    private val circleY: Int
        get() = if (titleHeight == 0) {
            circleTop
        } else {
            circleTop + (height - titleHeight - titleGap - circleTop - circleSize) / 2
        }

    /** The circle in the view's coordinates, without any ring or inset */
    private val circleFrame: RectF
        get() {
            val left = if (isWide) 0f else (width - circleSize) / 2f
            val right = if (isWide) width.toFloat() else left + circleSize
            return RectF(left, circleY.toFloat(), right, (circleY + circleSize).toFloat())
        }
    private var ringProgress = 0f
    private var ringAnimator: ValueAnimator? = null

    init {
        setWillNotDraw(false)
        clipChildren = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        if (!noLabel) {
            addView(
                label,
                LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT)
            )
        }
        updateTheme()
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        val width = right - left
        val height = bottom - top
        val labelWidth = label.measuredWidth.coerceAtMost(width)
        val labelHeight = label.measuredHeight
        if (isWide) {
            // The plus and the title side by side, in the middle of the place
            val plusWidth = PLUS_SIZE.dp + PLUS_GAP.dp
            val start = (width - plusWidth - labelWidth) / 2
            val labelLeft = if (LocaleController.isRTL) start else start + plusWidth
            val labelTop = circleY + (circleSize - labelHeight) / 2
            label.layout(labelLeft, labelTop, labelLeft + labelWidth, labelTop + labelHeight)
        } else {
            val labelLeft = (width - labelWidth) / 2
            val labelTop = if (titleHeight == 0) {
                height - labelHeight
            } else {
                height - titleHeight + (titleHeight - labelHeight) / 2
            }
            label.layout(labelLeft, labelTop, labelLeft + labelWidth, labelTop + labelHeight)
        }
    }

    /** What the place draws, in its own coordinates: its outline with any ring around it, and its title under a circle */
    fun getDrawnFrames(): List<RectF> {
        val outline = circleFrame
        val ring = (RING_OUTSET.dp + ringPaint.strokeWidth) * ringProgress
        outline.inset(circleInset - ring, circleInset - ring)
        if (noLabel || isWide || label.width == 0) return listOf(outline)
        val title = RectF(
            label.left.toFloat(),
            if (titleHeight == 0) label.top.toFloat() else (height - titleHeight).toFloat(),
            label.right.toFloat(),
            if (titleHeight == 0) label.bottom.toFloat() else height.toFloat()
        )
        return listOf(outline, title)
    }

    // Faded without a layer of its own, which would cut the ring off at the view's bounds
    override fun hasOverlappingRendering(): Boolean = false

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val inset = outlinePaint.strokeWidth / 2f
        val left = if (isWide) 0f else (width - circleSize) / 2f
        val right = if (isWide) width.toFloat() else left + circleSize
        val top = circleY
        rect.set(left + inset, top + inset, right - inset, top + circleSize - inset)
        rect.inset(circleInset, circleInset)
        val radius = circleSize / 2f - circleInset
        canvas.drawRoundRect(rect, radius, radius, outlinePaint)
        val plusCenterX = when {
            !isWide || noLabel -> width / 2f
            LocaleController.isRTL -> label.right + PLUS_GAP.dp + PLUS_SIZE.dp / 2f
            else -> label.left - PLUS_GAP.dp - PLUS_SIZE.dp / 2f
        }
        val plusCenterY = top + circleSize / 2f
        val arm = PLUS_SIZE.dp * PLUS_ARM
        if (!noPlus) {
            canvas.drawLine(
                plusCenterX - arm,
                plusCenterY,
                plusCenterX + arm,
                plusCenterY,
                plusPaint
            )
            canvas.drawLine(
                plusCenterX,
                plusCenterY - arm,
                plusCenterX,
                plusCenterY + arm,
                plusPaint
            )
        }
        if (ringProgress > 0f) {
            // The ring grows out of the outline, the same distance on a circle as on a wide place
            val outset = RING_OUTSET.dp * ringProgress
            rect.inset(-outset - inset, -outset - inset)
            ringPaint.alpha = (255 * ringProgress).toInt()
            canvas.drawRoundRect(rect, radius + outset, radius + outset, ringPaint)
        }
    }

    private fun animateRing(target: Float) {
        ringAnimator?.cancel()
        if (!WGlobalStorage.getAreAnimationsActive()) {
            ringProgress = target
            invalidate()
            return
        }
        ringAnimator = ValueAnimator.ofFloat(ringProgress, target).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            addUpdateListener {
                ringProgress = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    override fun updateTheme() {
        val color = WColor.SecondaryText.color
        outlinePaint.color = color.colorWithAlpha(OUTLINE_ALPHA)
        plusPaint.color = color
        ringPaint.color = WColor.Tint.color
        label.setTextColor(color)
        invalidate()
    }

    private companion object {
        const val PLUS_SIZE = 16

        /** How far the plus's arms reach from its middle, of its size */
        const val PLUS_ARM = 0.35f
        const val PLUS_GAP = 6
        const val RING_OUTSET = 3
        const val OUTLINE_ALPHA = 110
    }
}
