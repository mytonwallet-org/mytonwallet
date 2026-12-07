package io.mywallet.app_air.uiagent.viewControllers.news

import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Shader
import android.graphics.drawable.Drawable
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha

/**
 * The band over the News feed's top as the root tabs' gradient draws theirs: [color] see-through
 * down to [solidBottom], the top of the feed's sheet, and fading out by [fadeBottom], the header's
 * bottom, both of which move up as the header rises into the tabs' place
 */
internal class AgentNewsHeaderBandDrawable : Drawable() {
    private val paint = Paint()
    private var shaderKey: Triple<Int, Float, Float>? = null

    var color = 0
        set(value) {
            if (field == value) return
            field = value
            invalidateSelf()
        }

    var solidBottom = 0f
        set(value) {
            if (field == value) return
            field = value
            invalidateSelf()
        }

    var fadeBottom = 0f
        set(value) {
            if (field == value) return
            field = value
            invalidateSelf()
        }

    override fun draw(canvas: Canvas) {
        val solid = solidBottom.coerceAtMost(fadeBottom)
        if (fadeBottom <= 0f) return
        val key = Triple(color, solid, fadeBottom)
        if (shaderKey != key) {
            shaderKey = key
            val opaque = color.colorWithAlpha(BAND_ALPHA)
            paint.shader = LinearGradient(
                0f,
                solid,
                0f,
                fadeBottom,
                opaque,
                color.colorWithAlpha(0),
                Shader.TileMode.CLAMP
            )
        }
        val bounds = bounds
        canvas.drawRect(
            bounds.left.toFloat(),
            bounds.top.toFloat(),
            bounds.right.toFloat(),
            bounds.top + fadeBottom,
            paint
        )
    }

    override fun setAlpha(alpha: Int) {
        paint.alpha = alpha
        invalidateSelf()
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
        paint.colorFilter = colorFilter
        invalidateSelf()
    }

    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT

    private companion object {
        // The root tabs' gradient's, out of 255
        const val BAND_ALPHA = 204
    }
}
