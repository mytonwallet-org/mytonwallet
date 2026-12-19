package io.mywallet.uihome.home.views.header

import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.drawable.Drawable
import android.os.SystemClock

/**
 * The mint wand while a card is minting, as on web: [wand] with a small clock in its lower right
 * corner, its hands cut out of the dial and turning. [isRunning] tells whether the hands move: the
 * owner stops them while the card is off screen or animations are off, and they then stand
 * still, pointing up.
 */
class MintingWandDrawable(
    private val wand: Drawable,
    color: Int,
    private val isRunning: () -> Boolean
) : Drawable() {

    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color }
    private val dial = Path()
    private val hands = Path()
    private val hand = Path()
    private val handRect = RectF()
    private val matrix = Matrix()
    private val startedAt = SystemClock.uptimeMillis()

    init {
        wand.setTint(color)
    }

    override fun getIntrinsicWidth() = wand.intrinsicWidth

    override fun getIntrinsicHeight() = wand.intrinsicHeight

    override fun onBoundsChange(bounds: Rect) {
        wand.bounds = bounds
    }

    override fun draw(canvas: Canvas) {
        wand.draw(canvas)
        val size = bounds.width() * CLOCK_SIZE
        val right = bounds.left + bounds.width() * CLOCK_END
        val bottom = bounds.top + bounds.height() * CLOCK_END
        val unit = size / CLOCK_VIEWBOX
        val cx = right - size / 2
        val cy = bottom - size / 2
        val isMoving = isRunning()
        val elapsed = if (isMoving) SystemClock.uptimeMillis() - startedAt else 0L

        dial.rewind()
        dial.addCircle(cx, cy, size / 2, Path.Direction.CW)
        hands.rewind()
        addHand(cx, cy, unit, LONG_HAND_LENGTH, elapsed, LONG_HAND_TURN)
        addHand(cx, cy, unit, SHORT_HAND_LENGTH, elapsed, SHORT_HAND_TURN)
        dial.op(hands, Path.Op.DIFFERENCE)
        canvas.drawPath(dial, paint)
        if (isMoving) invalidateSelf()
    }

    /** A hand from the centre up, [length] long in the clock's 32-unit box, turned for [elapsed] */
    private fun addHand(
        cx: Float,
        cy: Float,
        unit: Float,
        length: Float,
        elapsed: Long,
        turnDuration: Long
    ) {
        val halfWidth = HAND_WIDTH / 2 * unit
        handRect.set(cx - halfWidth, cy - length * unit, cx + halfWidth, cy + halfWidth)
        hand.rewind()
        hand.addRoundRect(handRect, halfWidth, halfWidth, Path.Direction.CW)
        matrix.setRotate((elapsed % turnDuration) * 360f / turnDuration, cx, cy)
        hand.transform(matrix)
        hands.addPath(hand)
    }

    override fun setAlpha(alpha: Int) {
        wand.alpha = alpha
        paint.alpha = alpha
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
        wand.colorFilter = colorFilter
        paint.colorFilter = colorFilter
    }

    @Deprecated("Deprecated in Java")
    override fun getOpacity() = PixelFormat.TRANSLUCENT

    private companion object {
        // Web's clock: 1rem on a 1.75rem wand, its corner 0.125rem past the wand's
        const val CLOCK_SIZE = 16f / 28
        const val CLOCK_END = 30f / 28
        const val CLOCK_VIEWBOX = 32f
        const val HAND_WIDTH = 2.75f
        const val LONG_HAND_LENGTH = 16f - 7.5f
        const val SHORT_HAND_LENGTH = 16f - 10.625f
        const val LONG_HAND_TURN = 2_000L
        const val SHORT_HAND_TURN = 12_000L
    }
}
