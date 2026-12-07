package io.mywallet.app_air.uifutures.viewControllers.operations

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.text.TextUtils
import android.view.Gravity
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.widget.LinearLayout
import androidx.core.animation.doOnEnd
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.glass.GlassFlavor
import io.mywallet.app_air.uicomponents.glass.GlassProviders
import io.mywallet.app_air.uicomponents.glass.WGlassView
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * The capsule at the top of the window that follows one operation: its status ring, its title, and what is
 * happening now or, once it completes, what it was about. A swipe up puts it away; a tap opens what it follows.
 */
@SuppressLint("ViewConstructor")
class OperationToastView(
    context: Context,
    private val onTap: () -> Unit,
    private val onSwipeAway: () -> Unit,
    private val onDragChanged: (isDragging: Boolean) -> Unit
) : LinearLayout(context),
    WThemedView {
    private val statusView = OperationStatusView(context, 22)
    private val titleLabel = WLabel(context).apply {
        setStyle(15f, WFont.Medium)
        setSingleLine()
        ellipsize = TextUtils.TruncateAt.END
    }
    private val lineLabel = WLabel(context).apply {
        setStyle(13f)
        setSingleLine()
        ellipsize = TextUtils.TruncateAt.END
    }
    private val textColumn = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        // Wrapping, so a longer line widens the toast rather than shortening inside the old width
        addView(titleLabel, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
        addView(lineLabel, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
    }
    private var glassView: WGlassView? = null

    // While the size springs to fit new lines, the size it started from and how far it has come
    private var resizeAnimator: ValueAnimator? = null
    private var resizeFromWidth = 0
    private var resizeFromHeight = 0
    private var resizeFraction = 1f

    /** The widest the toast grows before its lines shorten */
    var maxWidth = Int.MAX_VALUE
    private var data: OperationDisplayData? = null
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private var downY = 0f
    private var isDragging = false
    private var velocityTracker: VelocityTracker? = null

    init {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(14.dp, VERTICAL_PADDING.dp, 20.dp, VERTICAL_PADDING.dp)
        addView(statusView, LayoutParams(22.dp, 22.dp))
        addView(
            textColumn,
            LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                marginStart = 10.dp
            }
        )
        isClickable = true
        updateTheme()
    }

    /**
     * The second line says what is happening, and once the operation completes, what it was about. Animated, as on
     * iOS, changed lines cross-fade and the toast springs to its new size.
     */
    fun configure(data: OperationDisplayData, animated: Boolean) {
        val previous = this.data
        if (data == previous) return
        this.data = data
        val line =
            if (data.phase == OperationDisplayData.Phase.COMPLETED) data.subtitle else data.status
        val isAnimated = animated && previous != null && isLaidOut && isOperationMotionAllowed
        val isTextChanged =
            titleLabel.text.toString() != data.title || lineLabel.text.toString() != line
        if (isAnimated && isTextChanged) {
            resizeFromCurrentSize()
            crossFadeText(this, titleLabel, data.title)
            crossFadeText(this, lineLabel, line)
        } else {
            titleLabel.text = data.title
            lineLabel.text = line
        }
        statusView.configure(data.phase, data.progress, isAnimated)
        contentDescription = listOf(data.title, line).joinToString(", ")
        updateTheme()
    }

    // Springs from the size shown now, which may be midway through an earlier change, to the one the lines need
    private fun resizeFromCurrentSize() {
        resizeFromWidth = width
        resizeFromHeight = height
        resizeFraction = 0f
        val running = resizeAnimator
        resizeAnimator = null
        running?.cancel()
        resizeAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = RESIZE_MS
            interpolator = SpringInterpolator(0.8)
            addUpdateListener {
                resizeFraction = it.animatedValue as Float
                requestLayout()
            }
            doOnEnd { animation ->
                if (resizeAnimator === animation) {
                    resizeAnimator = null
                    resizeFraction = 1f
                    requestLayout()
                }
            }
            start()
        }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val available = MeasureSpec.getSize(widthMeasureSpec)
        val width = if (MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.UNSPECIFIED) {
            maxWidth
        } else {
            minOf(available, maxWidth)
        }
        super.onMeasure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.AT_MOST), heightMeasureSpec)
        if (resizeAnimator == null) return
        // The lines are measured for the new size, and the toast's outline clips them on the way
        setMeasuredDimension(
            resizeFromWidth + ((measuredWidth - resizeFromWidth) * resizeFraction).roundToInt(),
            resizeFromHeight + ((measuredHeight - resizeFromHeight) * resizeFraction).roundToInt()
        )
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (glassView == null) {
            glassView = WGlassView.attachTo(
                this,
                CORNER_RADIUS.dp.toFloat(),
                GlassProviders.legacy(WColor.SearchFieldBackground, shadow = true),
                null,
                flavor = GlassFlavor.FROSTED
            ).apply { liquidGlass = false }
        }
    }

    // The glass is the toast's sibling, so it leaves with the toast; after the parent finishes removing the toast,
    // whose index the glass's removal would shift
    override fun onDetachedFromWindow() {
        resizeAnimator?.cancel()
        val glass = glassView
        glassView = null
        (glass?.parent as? ViewGroup)?.let { host -> host.post { host.removeView(glass) } }
        super.onDetachedFromWindow()
    }

    // Accessibility opens what the toast follows through here, as a tap does
    override fun performClick(): Boolean {
        super.performClick()
        onTap()
        return true
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downY = event.rawY
                isDragging = false
                velocityTracker = VelocityTracker.obtain().apply { addMovement(event) }
            }

            MotionEvent.ACTION_MOVE -> {
                velocityTracker?.addMovement(event)
                val delta = event.rawY - downY
                if (!isDragging && abs(delta) > touchSlop) {
                    isDragging = true
                    onDragChanged(true)
                }
                // Down only gives a little
                if (isDragging) translationY = if (delta < 0) delta else delta * 0.2f
            }

            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                velocityTracker?.addMovement(event)
                velocityTracker?.computeCurrentVelocity(1000)
                val velocity = velocityTracker?.yVelocity ?: 0f
                velocityTracker?.recycle()
                velocityTracker = null
                if (isDragging) {
                    isDragging = false
                    onDragChanged(false)
                    if (translationY < -SWIPE_DISTANCE.dp || velocity < -SWIPE_VELOCITY.dp) {
                        onSwipeAway()
                    } else {
                        animate().translationY(0f).setInterpolator(SpringInterpolator(0.75))
                            .setDuration(SETTLE_MS).start()
                    }
                } else if (event.actionMasked == MotionEvent.ACTION_UP) {
                    performClick()
                }
            }
        }
        return true
    }

    override fun updateTheme() {
        titleLabel.setTextColor(WColor.PrimaryText.color)
        lineLabel.setTextColor(WColor.SecondaryText.color)
        statusView.updateColors()
        setBackgroundColor(Color.TRANSPARENT, CORNER_RADIUS.dp.toFloat(), clipToBounds = true)
        glassView?.updateTheme()
    }

    companion object {
        const val VERTICAL_PADDING = 11
        const val CORNER_RADIUS = 30
        private const val SWIPE_DISTANCE = 24
        private const val SWIPE_VELOCITY = 400
        private const val RESIZE_MS = 400L
        private const val SETTLE_MS = 450L
    }
}
