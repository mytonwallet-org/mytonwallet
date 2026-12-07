package io.mywallet.app_air.uiagent.viewControllers.agent.views

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.os.Build
import android.view.Choreographer
import android.view.View
import android.view.animation.DecelerateInterpolator
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

// The ring is 2.5 dp thick, 3 dp inside the circle's edge, round a glyph 14 dp across
private const val RING_WIDTH = 2.5f
private const val RING_INSET = 3f
private const val GLYPH_SIZE = 14f
private const val GLYPH_WIDTH = 2f

// While its progress is unknown, a quarter of the ring turns once a second
private const val SPIN_SWEEP = 90f
private const val SPIN_PERIOD_MS = 1000f
private const val NANOS_PER_MS = 1_000_000f

// A ring always shows a sliver, so an upload that just started reads as one
private const val MIN_SWEEP = 8f
private const val PROGRESS_MS = 200L

// The retry arrow opens at the top: its arc leaves 60 degrees there, and its head is a third of the glyph
private const val RETRY_GAP = 60f
private const val RETRY_HEAD = 0.35f
private const val RETRY_WING = 45f

/**
 * A file's upload over its tile: a ring that fills as the file uploads, or turns while how far is unknown, round a
 * cross that cancels it; once the upload failed, an arrow that sends it again or a cross that drops it
 */
internal class AgentUploadProgressView(context: Context) : View(context) {
    enum class Mode { UPLOADING, RETRY, REMOVE }

    var mode = Mode.UPLOADING
        set(value) {
            if (field == value) return
            field = value
            invalidate()
            scheduleFrameIfNeeded()
        }

    /** From 0 to 1, or null while unknown */
    var progress: Float? = 0f
        private set
    private var shownProgress = 0f
    private var progressAnimator: ValueAnimator? = null

    var fillColor = 0
        set(value) {
            field = value
            fillPaint.color = value
            invalidate()
        }
    var strokeColor = 0
        set(value) {
            field = value
            ringPaint.color = value
            glyphPaint.color = value
            invalidate()
        }

    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeWidth = RING_WIDTH.dp
    }
    private val glyphPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        strokeWidth = GLYPH_WIDTH.dp
    }
    private val ringBounds = RectF()
    private val glyphBounds = RectF()
    private val glyphPath = Path()
    private var startTimeNanos = 0L
    private var isFrameScheduled = false

    // A row scrolled away, or a tab page laid out beside the selected one, keeps its ring still
    private val onScreenTracker = AgentOnScreenTracker(this) { scheduleFrameIfNeeded() }
    private val frameCallback = Choreographer.FrameCallback {
        isFrameScheduled = false
        invalidate()
        scheduleFrameIfNeeded()
    }

    private val isSpinning: Boolean
        get() = mode == Mode.UPLOADING && progress == null && onScreenTracker.isOnScreen &&
            isAttachedToWindow && WGlobalStorage.getAreAnimationsActive() &&
            (
                !DEBUG_MODE || Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
                    ValueAnimator.areAnimatorsEnabled()
                )

    /** Fills the ring to [value], from 0 to 1, or turns it while [value] is null */
    fun setProgress(value: Float?, isAnimated: Boolean) {
        if (progress == value) return
        progress = value
        progressAnimator?.cancel()
        progressAnimator = null
        if (value == null) {
            scheduleFrameIfNeeded()
            invalidate()
            return
        }
        if (!isAnimated || !isAttachedToWindow || !WGlobalStorage.getAreAnimationsActive()) {
            shownProgress = value
            invalidate()
            return
        }
        progressAnimator = ValueAnimator.ofFloat(shownProgress, value).apply {
            duration = PROGRESS_MS
            interpolator = DecelerateInterpolator()
            addUpdateListener {
                shownProgress = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        onScreenTracker.setVisibilityAggregated(isVisible)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        onScreenTracker.attach()
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        onScreenTracker.detach()
        Choreographer.getInstance().removeFrameCallback(frameCallback)
        isFrameScheduled = false
        progressAnimator?.end()
    }

    private fun scheduleFrameIfNeeded() {
        if (!isSpinning || isFrameScheduled) return
        if (startTimeNanos == 0L) startTimeNanos = System.nanoTime()
        isFrameScheduled = true
        Choreographer.getInstance().postFrameCallback(frameCallback)
    }

    override fun onDraw(canvas: Canvas) {
        val size = min(width, height).toFloat()
        val centerX = width / 2f
        val centerY = height / 2f
        canvas.drawCircle(centerX, centerY, size / 2, fillPaint)
        val ringRadius = size / 2 - RING_INSET.dp - RING_WIDTH.dp / 2
        ringBounds.set(
            centerX - ringRadius,
            centerY - ringRadius,
            centerX + ringRadius,
            centerY + ringRadius
        )
        if (mode == Mode.UPLOADING) drawRing(canvas)
        val glyphRadius = GLYPH_SIZE.dp / 2
        glyphBounds.set(
            centerX - glyphRadius,
            centerY - glyphRadius,
            centerX + glyphRadius,
            centerY + glyphRadius
        )
        if (mode == Mode.RETRY) drawRetry(canvas) else drawCross(canvas)
    }

    private fun drawRing(canvas: Canvas) {
        val value = progress
        if (value == null) {
            val elapsed =
                if (isSpinning) (System.nanoTime() - startTimeNanos) / NANOS_PER_MS else 0f
            val start = elapsed % SPIN_PERIOD_MS / SPIN_PERIOD_MS * 360f - 90f
            canvas.drawArc(ringBounds, start, SPIN_SWEEP, false, ringPaint)
            return
        }
        // The ring fills clockwise from the top, as a clock reads in either direction
        val sweep = (shownProgress.coerceIn(0f, 1f) * 360f).coerceAtLeast(MIN_SWEEP)
        canvas.drawArc(ringBounds, -90f, sweep, false, ringPaint)
    }

    private fun drawCross(canvas: Canvas) {
        canvas.drawLine(
            glyphBounds.left,
            glyphBounds.top,
            glyphBounds.right,
            glyphBounds.bottom,
            glyphPaint
        )
        canvas.drawLine(
            glyphBounds.right,
            glyphBounds.top,
            glyphBounds.left,
            glyphBounds.bottom,
            glyphPaint
        )
    }

    // An arc that turns clockwise and ends in an arrowhead at the top, mirrored for right-to-left
    private fun drawRetry(canvas: Canvas) {
        canvas.save()
        if (LocaleController.isRTL) {
            canvas.scale(
                -1f,
                1f,
                glyphBounds.centerX(),
                glyphBounds.centerY()
            )
        }
        canvas.drawArc(glyphBounds, -90f + RETRY_GAP / 2, 360f - RETRY_GAP, false, glyphPaint)
        // The head points along the arc's turn at its end, its wings 45 degrees to either side
        val end = Math.toRadians((-90f - RETRY_GAP / 2).toDouble())
        val radius = glyphBounds.width() / 2
        val tipX = glyphBounds.centerX() + radius * cos(end).toFloat()
        val tipY = glyphBounds.centerY() + radius * sin(end).toFloat()
        val head = GLYPH_SIZE.dp * RETRY_HEAD
        glyphPath.reset()
        for (wing in floatArrayOf(-RETRY_WING, RETRY_WING)) {
            val back = end + Math.PI / 2 + Math.PI + Math.toRadians(wing.toDouble())
            glyphPath.moveTo(
                tipX + head * cos(back).toFloat(),
                tipY + head * sin(back).toFloat()
            )
            glyphPath.lineTo(tipX, tipY)
        }
        canvas.drawPath(glyphPath, glyphPaint)
        canvas.restore()
    }
}
