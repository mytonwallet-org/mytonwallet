package io.mywallet.app_air.uicomponents.drawable

import android.animation.ValueAnimator
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.Paint.Style
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.SystemClock
import android.view.View
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.RevealUpdates
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import kotlin.math.min
import kotlin.math.roundToInt

class RoundProgressDrawable(
    private val sizeDp: Float = 16f,
    strokeWidthDp: Float = 3f,
    private val cycleDurationMs: Long = AnimationConstants.SLOW_ANIMATION
) : Drawable() {
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Style.STROKE
        strokeWidth = strokeWidthDp.dp
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
    }

    override fun getMinimumWidth(): Int = sizeDp.dp.roundToInt()

    override fun getMinimumHeight(): Int = sizeDp.dp.roundToInt()

    private var angle = 0f
    private var angle2 = 60f
    private var dir = 1
    private var lastFrameTime = 0L

    override fun draw(canvas: Canvas) {
        val t = SystemClock.uptimeMillis()
        val dt = min(t - lastFrameTime, 100)

        angle += (dt / cycleDurationMs.toFloat() * 360f) % 360f
        angle2 += (dt / cycleDurationMs.toFloat() * 180f * dir)
        if (angle2 >= 300) {
            angle2 = 300f
            dir = -1
        } else if (angle2 <= 60) {
            angle2 = 60f
            dir = 1
        }

        canvas.drawArc(left, top, right, bottom, angle, angle2, false, paint)
        lastFrameTime = t
        // With animations off in a debug build, as Maestro runs, the spinner stands still
        if (DEBUG_MODE && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !ValueAnimator.areAnimatorsEnabled()
        ) {
            return
        }
        var host = callback
        while (host is Drawable) host = host.callback
        if (host is View) {
            RevealUpdates.runOrHold(host, this) {
                invalidateSelf()
            }
        } else {
            invalidateSelf()
        }
    }

    override fun setAlpha(alpha: Int) {
        paint.alpha = alpha
    }

    override fun getAlpha(): Int = paint.alpha

    override fun setColorFilter(colorFilter: ColorFilter?) {
    }

    var color = 0
        set(value) {
            field = value
            paint.color = value
        }

    var strokeWidth = 0f
        set(value) {
            field = value
            paint.strokeWidth = value
        }

    private var left = 0f
    private var top = 0f
    private var right = 0f
    private var bottom = 0f

    private var cx = 0f
    private var cy = 0f
    private var r = 0f

    override fun setBounds(left: Int, top: Int, right: Int, bottom: Int) {
        super.setBounds(left, top, right, bottom)
        this.left = left.toFloat()
        this.top = top.toFloat()
        this.right = right.toFloat()
        this.bottom = bottom.toFloat()

        cx = (left + right) / 2f
        cy = (top + bottom) / 2f
        r = min(right - left, bottom - top) / 2f - strokeWidth - 1
    }

    override fun getOpacity(): Int = PixelFormat.UNKNOWN
}
