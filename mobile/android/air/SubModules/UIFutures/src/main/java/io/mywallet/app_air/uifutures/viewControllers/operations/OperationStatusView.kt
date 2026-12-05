package io.mywallet.app_air.uifutures.viewControllers.operations

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.view.View
import android.view.animation.AccelerateDecelerateInterpolator
import android.view.animation.LinearInterpolator
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import kotlin.math.max
import kotlin.math.min

/**
 * A ring that fills with an operation's progress and turns while it runs. Once the operation ends or waits for the
 * user, a symbol takes the ring's place.
 */
@SuppressLint("ViewConstructor")
class OperationStatusView(context: Context, private val sizeDp: Int) : View(context) {
    private var phase: OperationDisplayData.Phase? = null
    private var shownProgress = MINIMUM_ARC
    private var symbolScale = 1f
    private var symbolAlpha = 0f
    private var ringAlpha = 1f

    // The symbol drawn, kept while it fades out as the ring returns
    private var symbolPhase: OperationDisplayData.Phase? = null
    private var progressAnimator: ValueAnimator? = null
    private var symbolAnimator: ValueAnimator? = null
    private var spinStartNanos = System.nanoTime()
    private val visibleRect = Rect()
    private val bounds = RectF()
    private val glyph = Path()

    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeWidth = max(2f, sizeDp / 9f).dp
    }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val glyphPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        color = android.graphics.Color.WHITE
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(sizeDp.dp, sizeDp.dp)
    }

    fun configure(phase: OperationDisplayData.Phase, progress: Double, animated: Boolean) {
        val previous = this.phase
        this.phase = phase
        val isRing = phase == OperationDisplayData.Phase.IN_PROGRESS
        val target = if (isRing) max(MINIMUM_ARC, progress.toFloat()) else 1f
        val isAnimated = animated && previous != null && isOperationMotionAllowed
        progressAnimator?.cancel()
        if (isAnimated && target != shownProgress) {
            progressAnimator = ValueAnimator.ofFloat(shownProgress, target).apply {
                duration = PROGRESS_MS
                interpolator = AccelerateDecelerateInterpolator()
                addUpdateListener {
                    shownProgress = it.animatedValue as Float
                    invalidate()
                }
                start()
            }
        } else {
            shownProgress = target
        }
        if (previous != phase) {
            symbolAnimator?.cancel()
            if (!isRing) symbolPhase = phase
            val fromRing = ringAlpha
            val toRing = if (isRing) 1f else 0f
            val fromSymbol = symbolAlpha
            if (isAnimated) {
                // As on iOS: the ring fades on its own, quicker than the symbol springs in or out
                val spring = SpringInterpolator(0.6)
                symbolAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
                    duration = SYMBOL_MS
                    interpolator = LinearInterpolator()
                    addUpdateListener {
                        val fraction = it.animatedFraction
                        ringAlpha = fromRing + (toRing - fromRing) *
                            min(1f, fraction * SYMBOL_MS / RING_FADE_MS)
                        val swing = spring.getInterpolation(fraction)
                        symbolScale = if (isRing) 1f - 0.6f * swing else 0.4f + 0.6f * swing
                        symbolAlpha = (fromSymbol + ((if (isRing) 0f else 1f) - fromSymbol) * swing)
                            .coerceIn(0f, 1f)
                        invalidate()
                    }
                    start()
                }
            } else {
                ringAlpha = toRing
                symbolScale = 1f
                symbolAlpha = if (isRing) 0f else 1f
            }
        }
        updateColors()
        invalidate()
    }

    fun updateColors() {
        // The symbol keeps its color as it fades out
        val colorPhase = if (phase == OperationDisplayData.Phase.IN_PROGRESS) phase else symbolPhase
        val color = when (colorPhase) {
            OperationDisplayData.Phase.COMPLETED -> WColor.Green.color
            OperationDisplayData.Phase.FAILED -> WColor.Error.color
            else -> WColor.Tint.color
        }
        fillPaint.color = color
        ringPaint.color = color
        invalidate()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        spinStartNanos = System.nanoTime()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val inset = ringPaint.strokeWidth / 2
        bounds.set(inset, inset, width - inset, height - inset)
        val isRing = phase == OperationDisplayData.Phase.IN_PROGRESS
        if (ringAlpha > 0f) {
            val baseColor = ringPaint.color
            ringPaint.color = baseColor.colorWithAlpha((51 * ringAlpha).toInt())
            canvas.drawArc(bounds, 0f, 360f, false, ringPaint)
            ringPaint.color = baseColor.colorWithAlpha((255 * ringAlpha).toInt())
            val turn = if (isRing && isOperationMotionAllowed) {
                ((System.nanoTime() - spinStartNanos) / 1e9f / SPIN_SECONDS) * 360f % 360f
            } else {
                0f
            }
            canvas.drawArc(bounds, -90f + turn, 360f * shownProgress, false, ringPaint)
            ringPaint.color = baseColor
        }
        if (symbolAlpha > 0f) {
            val layer = canvas.saveLayerAlpha(null, (255 * symbolAlpha).toInt())
            drawSymbol(canvas)
            canvas.restoreToCount(layer)
        }
        // The ring turns on the display's clock while it shows
        if (isRing && isOperationMotionAllowed && isAttachedToWindow && isShown) {
            if (getGlobalVisibleRect(visibleRect)) {
                postInvalidateOnAnimation()
            } else {
                postInvalidateDelayed(OFF_SCREEN_CHECK_MS)
            }
        }
    }

    private fun drawSymbol(canvas: Canvas) {
        val radius = width / 2f * symbolScale
        val cx = width / 2f
        val cy = height / 2f
        canvas.drawCircle(cx, cy, radius, fillPaint)
        val unit = radius / 10f
        glyphPaint.strokeWidth = 2f * unit
        glyph.reset()
        when (symbolPhase) {
            OperationDisplayData.Phase.COMPLETED -> {
                glyph.moveTo(cx - 4.2f * unit, cy + 0.2f * unit)
                glyph.lineTo(cx - 1.2f * unit, cy + 3.2f * unit)
                glyph.lineTo(cx + 4.4f * unit, cy - 3.2f * unit)
                canvas.drawPath(glyph, glyphPaint)
            }

            OperationDisplayData.Phase.FAILED -> {
                canvas.drawLine(
                    cx - 3.5f * unit,
                    cy - 3.5f * unit,
                    cx + 3.5f * unit,
                    cy + 3.5f * unit,
                    glyphPaint
                )
                canvas.drawLine(
                    cx + 3.5f * unit,
                    cy - 3.5f * unit,
                    cx - 3.5f * unit,
                    cy + 3.5f * unit,
                    glyphPaint
                )
            }

            else -> {
                canvas.drawLine(cx, cy - 4.5f * unit, cx, cy + 1f * unit, glyphPaint)
                canvas.drawPoint(cx, cy + 4.2f * unit, glyphPaint)
            }
        }
    }

    // Ending, unlike cancelling, leaves the ring and symbol as their phase has them, for a view that comes back
    override fun onDetachedFromWindow() {
        progressAnimator?.let { if (it.isRunning) it.end() }
        symbolAnimator?.let { if (it.isRunning) it.end() }
        super.onDetachedFromWindow()
    }

    private companion object {
        const val MINIMUM_ARC = 0.12f
        const val SPIN_SECONDS = 1.1f
        const val PROGRESS_MS = 350L
        const val SYMBOL_MS = 450L
        const val RING_FADE_MS = 250L
        const val OFF_SCREEN_CHECK_MS = 500L
    }
}
