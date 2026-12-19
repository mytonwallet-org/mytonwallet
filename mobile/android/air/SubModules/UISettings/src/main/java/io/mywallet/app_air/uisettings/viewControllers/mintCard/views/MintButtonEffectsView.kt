package io.mywallet.app_air.uisettings.viewControllers.mintCard.views

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.SystemClock
import android.text.TextPaint
import android.view.View
import android.view.animation.PathInterpolator
import androidx.core.graphics.ColorUtils
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.min

/**
 * The effects of the mint button. When the countdown changes units, such as "1d 00h 00m" into
 * "23:59:59", the time flips over character by character, as on a departure board, in the
 * button's text color. The button and its text keep their size.
 *
 * The view lies right under [button], in the same parent, and keeps the frames coming while the
 * time flips; [labelOverlay] goes into the button and draws the flipping text.
 */
@SuppressLint("ViewConstructor")
class MintButtonEffectsView(context: Context, private val button: WButton) : View(context) {

    // Debug builds run E2E with system animations off, where the effects stay still
    val areAnimationsOn
        get() = WGlobalStorage.getAreAnimationsActive() && (
            !DEBUG_MODE || Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
                ValueAnimator.areAnimatorsEnabled()
            )

    private var flip: Flip? = null
    private val flipPaint = TextPaint(Paint.ANTI_ALIAS_FLAG)

    init {
        isClickable = false
        isFocusable = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    /**
     * The countdown changed units: [before] and [after] are the words around the time, which
     * turns from [fromTime] into [toTime]. Returns false when the time does not flip, as in a
     * right-to-left language, where characters drawn one by one would lose the order of the
     * digits: the button then changes its text itself.
     */
    fun changeStage(
        before: String,
        after: String,
        fromTime: String,
        toTime: String,
        isRtl: Boolean
    ): Boolean {
        if (!areAnimationsOn || isRtl) return false
        flip = Flip(now(), before, after, fromTime, toTime)
        button.isLabelDrawn = false
        invalidateAll()
        return true
    }

    /** Stops a running flip at once, and the button draws its own text again */
    fun cancelFlip() {
        flip = null
        button.isLabelDrawn = true
        invalidateAll()
    }

    /** Keeps the time of a running flip current as the countdown ticks */
    fun updateFlipTime(time: String) {
        flip?.toTime = time
    }

    private fun now() = SystemClock.uptimeMillis()

    private fun invalidateAll() {
        invalidate()
        button.invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (flip == null || button.width == 0 || button.visibility != VISIBLE) return
        button.invalidate()
        postInvalidateOnAnimation()
    }

    /** Over the button: the text while it flips, the button drawing none of its own then */
    val labelOverlay: Drawable = object : Drawable() {
        override fun draw(canvas: Canvas) {
            val flip = flip ?: return
            val elapsed = (now() - flip.startedAt).toFloat()
            if (elapsed >= flipDuration(flip) || !areAnimationsOn) {
                this@MintButtonEffectsView.flip = null
                button.isLabelDrawn = true
                return
            }
            drawFlip(canvas, flip, elapsed)
        }

        override fun setAlpha(alpha: Int) = Unit

        override fun setColorFilter(colorFilter: ColorFilter?) = Unit

        @Deprecated("Deprecated in Java")
        override fun getOpacity() = PixelFormat.TRANSLUCENT
    }

    /** Until the words have slid and the last of the new characters has settled */
    private fun flipDuration(flip: Flip): Float = maxOf(
        SHIFT_DURATION,
        (flip.fromTime.length - 1) * FLIP_OUT_STAGGER + FLIP_OUT_DURATION,
        FLIP_IN_DELAY + (flip.toTime.length - 1) * FLIP_IN_STAGGER + FLIP_IN_TURN
    )

    /**
     * The words slide from where the old time centred them to where the new one does, the old
     * time's characters fold away one after another, and the new ones fold in a little behind
     * them, from left to right, all in the text color.
     */
    private fun drawFlip(canvas: Canvas, flip: Flip, elapsed: Float) {
        val paint = flipPaint
        paint.set(button.labelPaint)
        val lineColor = paint.color
        val baseline = button.labelBaseline
        val buttonWidth = button.width.toFloat()
        val beforeWidth = paint.measureText(flip.before)
        val fromWidth = paint.measureText(flip.fromTime)
        val toWidth = paint.measureText(flip.toTime)
        val afterWidth = paint.measureText(flip.after)
        val fromStart = (buttonWidth - beforeWidth - fromWidth - afterWidth) / 2
        val toStart = (buttonWidth - beforeWidth - toWidth - afterWidth) / 2
        val shift = SLIDE.getInterpolation(min(1f, elapsed / SHIFT_DURATION))
        val start = fromStart + (toStart - fromStart) * shift
        val timeEnd = fromStart + beforeWidth + fromWidth +
            (toStart + beforeWidth + toWidth - fromStart - beforeWidth - fromWidth) * shift

        paint.color = lineColor
        canvas.drawText(flip.before, start, baseline, paint)
        canvas.drawText(flip.after, timeEnd, baseline, paint)

        // The old time folds away over the new one from the same start, sliding with the words
        val timeStart = start + beforeWidth
        val textCenter = baseline + (paint.ascent() + paint.descent()) / 2
        drawCharacters(canvas, flip.fromTime, timeStart, baseline, textCenter) {
            val t = (elapsed - it * FLIP_OUT_STAGGER) / FLIP_OUT_DURATION
            when {
                t <= 0f -> 1f to lineColor

                t >= 1f -> 0f to lineColor

                else -> {
                    val fold = EASE_IN.getInterpolation(t)
                    cos(fold * FOLD_ANGLE) to ColorUtils.setAlphaComponent(
                        lineColor,
                        ((1f - fold) * Color.alpha(lineColor)).toInt()
                    )
                }
            }
        }
        drawCharacters(canvas, flip.toTime, timeStart, baseline, textCenter) {
            val t = elapsed - FLIP_IN_DELAY - it * FLIP_IN_STAGGER
            when {
                t <= 0f -> 0f to Color.TRANSPARENT

                t < FLIP_IN_TURN -> {
                    val turn = EASE_OUT.getInterpolation(t / FLIP_IN_TURN)
                    cos((1f - turn) * FOLD_ANGLE) to lineColor
                }

                else -> 1f to lineColor
            }
        }
    }

    /** Draws [text] character by character, each scaled vertically and colored by [style] of its index */
    private inline fun drawCharacters(
        canvas: Canvas,
        text: String,
        startX: Float,
        baseline: Float,
        centerY: Float,
        style: (Int) -> Pair<Float, Int>
    ) {
        var x = startX
        var index = 0
        var offset = 0
        while (offset < text.length) {
            val next = offset + Character.charCount(text.codePointAt(offset))
            val advance = flipPaint.measureText(text, offset, next)
            val (scaleY, color) = style(index)
            if (abs(scaleY) > 0.01f && Color.alpha(color) > 0) {
                canvas.save()
                canvas.scale(1f, scaleY, x + advance / 2, centerY)
                flipPaint.color = color
                canvas.drawText(text, offset, next, x, baseline, flipPaint)
                canvas.restore()
            }
            x += advance
            offset = next
            index++
        }
    }

    private class Flip(
        val startedAt: Long,
        val before: String,
        val after: String,
        val fromTime: String,
        var toTime: String
    )

    companion object {
        private const val SHIFT_DURATION = 650f
        private const val FLIP_OUT_DURATION = 120f
        private const val FLIP_OUT_STAGGER = 38f
        private const val FLIP_IN_DELAY = 160f
        private const val FLIP_IN_STAGGER = 50f
        private const val FLIP_IN_TURN = 80f

        /** Exactly edge-on, so a character waiting to turn in draws nothing */
        private const val FOLD_ANGLE = (PI / 2).toFloat()
        private val SLIDE = PathInterpolator(0.3f, 0f, 0.2f, 1f)
        private val EASE_IN = PathInterpolator(0.42f, 0f, 1f, 1f)
        private val EASE_OUT = PathInterpolator(0f, 0f, 0.58f, 1f)
    }
}
