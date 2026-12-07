package io.mywallet.app_air.uicomponents.helpers

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import io.mywallet.app_air.uicomponents.extensions.GradientDrawables
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.walletcontext.models.MToolbarItem
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha

/** An action's colored circle, as the actions menu draws it, at any size */
object HomeActionTiles {
    private const val RING_WIDTH = 1
    private const val RING_TOP_ALPHA = 13
    private const val RING_BOTTOM_ALPHA = 26

    fun createDrawable(item: MToolbarItem): Drawable =
        LayerDrawable(arrayOf(getBackground(item), RingDrawable()))

    private fun getBackground(item: MToolbarItem): GradientDrawable = when (item) {
        MToolbarItem.BUY -> GradientDrawables.orangeDrawable
        MToolbarItem.FUND -> GradientDrawables.greenDrawable
        MToolbarItem.TRADE -> GradientDrawables.violetDrawable
        MToolbarItem.SELL -> GradientDrawables.redDrawable
        MToolbarItem.SEND -> GradientDrawables.blueDrawable
        MToolbarItem.EARN -> GradientDrawables.purpleDrawable
        else -> GradientDrawables.grayDrawable
    }.apply { shape = GradientDrawable.OVAL }

    /** A thin edge that darkens toward the bottom */
    private class RingDrawable : Drawable() {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = RING_WIDTH.dp.toFloat()
        }
        private val oval = RectF()

        override fun onBoundsChange(bounds: Rect) {
            val inset = paint.strokeWidth / 2f
            oval.set(
                bounds.left + inset,
                bounds.top + inset,
                bounds.right - inset,
                bounds.bottom - inset
            )
            paint.shader = LinearGradient(
                0f,
                oval.top,
                0f,
                oval.bottom,
                Color.BLACK.colorWithAlpha(RING_TOP_ALPHA),
                Color.BLACK.colorWithAlpha(RING_BOTTOM_ALPHA),
                Shader.TileMode.CLAMP
            )
        }

        override fun draw(canvas: Canvas) {
            canvas.drawOval(oval, paint)
        }

        override fun setAlpha(alpha: Int) {
            paint.alpha = alpha
        }

        override fun setColorFilter(colorFilter: ColorFilter?) {
            paint.colorFilter = colorFilter
        }

        @Deprecated("Deprecated in Java")
        override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
    }
}
