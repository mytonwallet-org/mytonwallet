package io.mywallet.app_air.uisettings.viewControllers.mintCard.views

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.SweepGradient
import android.graphics.drawable.Drawable
import android.os.SystemClock
import io.mywallet.app_air.uicomponents.extensions.dp

/**
 * Two lights that run around the discount notice's border, after fading in. [isRunning] tells
 * whether to keep moving: the owner stops them while the notice is off screen or animations are
 * off, and they then stand still.
 */
class MintNoticeRingDrawable(private val isRunning: () -> Boolean) : Drawable() {

    var color: Int = Color.WHITE
        set(value) {
            if (field == value) return
            field = value
            shaderColor = null
            invalidateSelf()
        }

    private var startedAt = 0L
    private var shaderColor: Int? = null
    private var shaderSize = 0 to 0
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.5f.dp
    }
    private val rect = RectF()
    private val matrix = Matrix()

    /** Shows the lights, fading them in */
    fun start() {
        startedAt = SystemClock.uptimeMillis()
        invalidateSelf()
    }

    override fun draw(canvas: Canvas) {
        if (startedAt == 0L) return
        val width = bounds.width()
        val height = bounds.height()
        if (width == 0 || height == 0) return
        val cx = bounds.exactCenterX()
        val cy = bounds.exactCenterY()
        if (shaderColor != color || shaderSize != width to height) {
            val clear = Color.TRANSPARENT
            val light = color
            paint.shader = SweepGradient(
                cx,
                cy,
                intArrayOf(clear, light, clear, clear, light, clear, clear),
                floatArrayOf(0f, 40f / 360, 90f / 360, 180f / 360, 220f / 360, 270f / 360, 1f)
            )
            shaderColor = color
            shaderSize = width to height
        }
        val running = isRunning()
        val elapsed = SystemClock.uptimeMillis() - startedAt
        val fade = if (running) (elapsed.toFloat() / FADE_IN_DURATION).coerceIn(0f, 1f) else 1f
        matrix.setRotate(
            if (running) (elapsed % TURN_DURATION) * 360f / TURN_DURATION else 0f,
            cx,
            cy
        )
        paint.shader.setLocalMatrix(matrix)
        paint.alpha = (fade * 255).toInt()
        val inset = paint.strokeWidth / 2
        rect.set(
            bounds.left + inset,
            bounds.top + inset,
            bounds.right - inset,
            bounds.bottom - inset
        )
        val radius = minOf(CORNER_RADIUS.dp.toFloat(), rect.height() / 2)
        canvas.drawRoundRect(rect, radius, radius, paint)
        if (running) invalidateSelf()
    }

    override fun setAlpha(alpha: Int) = Unit

    override fun setColorFilter(colorFilter: ColorFilter?) = Unit

    @Deprecated("Deprecated in Java")
    override fun getOpacity() = PixelFormat.TRANSLUCENT

    private companion object {
        const val FADE_IN_DURATION = 800f
        const val TURN_DURATION = 3200L
        const val CORNER_RADIUS = 24 // the notice's own
    }
}
