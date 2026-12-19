package io.mywallet.app_air.uicomponents.commonViews.cardMotion

import android.content.Context
import android.graphics.Canvas
import android.graphics.Matrix
import android.view.MotionEvent
import io.mywallet.app_air.uicomponents.widgets.WView

/** Projects the live subtree while mapping child hit testing back to its plane. */
class CardPressSurfaceView(context: Context) : WView(context) {
    private val projection = Matrix()
    private val inverse = Matrix()
    private val touchInverse = Matrix()
    private val values = FloatArray(9)

    init {
        // ViewGroup can bypass draw() for a container without its own background.
        setWillNotDraw(false)
    }

    internal fun updatePose(motion: CardPressMotion) {
        motion.writeProjection(
            width,
            height,
            resources.displayMetrics.density,
            values,
            width - paddingLeft - paddingRight
        )
        projection.setValues(values)
        projection.invert(inverse)
        invalidate()
    }

    override fun draw(canvas: Canvas) {
        val save = canvas.save()
        canvas.concat(projection)
        super.draw(canvas)
        canvas.restoreToCount(save)
    }

    fun mapHostPoint(x: Float, y: Float, out: FloatArray) {
        out[0] = x
        out[1] = y
        inverse.mapPoints(out)
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        // A touch keeps the pose it went down on, as on iOS: the press tilts the card under a still finger, which
        // would otherwise slide off a control near the corners, past its touch slop, and lose the tap
        if (event.actionMasked == MotionEvent.ACTION_DOWN) touchInverse.set(inverse)
        if (touchInverse.isIdentity) return super.dispatchTouchEvent(event)
        val mapped = MotionEvent.obtain(event)
        return try {
            mapped.transform(touchInverse)
            super.dispatchTouchEvent(mapped)
        } finally {
            mapped.recycle()
        }
    }
}
