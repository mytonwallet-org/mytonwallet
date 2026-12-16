package io.mywallet.app_air.uicomponents.quantumOrb

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Rect
import android.graphics.SurfaceTexture
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import android.view.TextureView
import android.view.ViewConfiguration
import android.view.ViewTreeObserver
import android.widget.FrameLayout
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.abs
import kotlin.math.roundToInt

private const val EDGE_SWIPE_MARGIN = 24

/** With animations off or too slow for the device it shows a still orb and takes no touches. */
@SuppressLint("ViewConstructor", "ClickableViewAccessibility")
class WQuantumOrbView(context: Context) : FrameLayout(context) {
    private val density = resources.displayMetrics.density
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private val visibleRect = Rect()
    private var renderer: QuantumOrbRenderer? = null
    private var isAggregatedVisible = false
    private var isPlaying = false
    private var isAnimating = false
    private var pointerId = MotionEvent.INVALID_POINTER_ID
    private var downX = 0f
    private var downY = 0f
    private var isGestureOwned = false
    private var isInterceptBlocked = false
    private val windowLocation = IntArray(2)

    @Volatile private var hasFailed = false

    // Both coordinates in one value, so the main thread never mixes two frames
    private val sphereShift = AtomicLong()
    private val isSphereShiftPosted = AtomicBoolean()
    private val mainHandler = Handler(Looper.getMainLooper())

    // Never removed from the queue: a dropped post would leave the flag set and stop the updates
    private val applySphereShift = Runnable {
        isSphereShiftPosted.set(false)
        val shift = sphereShift.get()
        onSphereMove?.invoke((shift shr 32).toInt(), shift.toInt())
    }

    private val simulation = QuantumOrbSimulation(::reportSphereMove)

    var stage = QuantumOrbStage.BEFORE
        set(value) {
            if (field == value) return
            field = value
            simulation.setStage(value)
            renderer?.invalidate()
        }

    var isDark = false
        set(value) {
            if (field == value) return
            field = value
            simulation.setDark(value)
            renderer?.invalidate()
        }

    /** Where the orb centre sits, in pixels from the top of the view. */
    var orbCenterY = 0
        set(value) {
            if (field == value) return
            field = value
            updateLayout()
        }

    /** Gets the shift of the sphere from its resting place, in pixels, on the main thread. */
    var onSphereMove: ((x: Int, y: Int) -> Unit)? = null

    /** Heights in pixels over which the scene fades out at the top and bottom edges. */
    fun setEdgeFade(top: Int, bottom: Int) {
        fadeTop = top
        fadeBottom = bottom
        updateLayout()
    }

    private var fadeTop = 0
    private var fadeBottom = 0

    private val textureView = TextureView(context).apply {
        id = generateViewId()
        isOpaque = false
        surfaceTextureListener = object : TextureView.SurfaceTextureListener {
            override fun onSurfaceTextureAvailable(
                surface: SurfaceTexture,
                width: Int,
                height: Int
            ) {
                hasFailed = false
                renderer = QuantumOrbRenderer(context.assets, surface, simulation, density) {
                    hasFailed = true
                }
                isPlaying = false
                isAnimating = false
                updateLayout()
                updatePlayback()
            }

            override fun onSurfaceTextureSizeChanged(
                surface: SurfaceTexture,
                width: Int,
                height: Int
            ) = updateLayout()

            // The render thread releases the surface once its EGL surface is gone
            override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
                cancelTouch()
                renderer?.stop()
                renderer = null
                return false
            }

            override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit
        }
    }

    // Scrolling moves the view off screen without changing its visibility
    private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
        updatePlayback()
        true
    }

    init {
        id = generateViewId()
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        addView(textureView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        viewTreeObserver.addOnPreDrawListener(preDrawListener)
        updatePlayback()
    }

    override fun onDetachedFromWindow() {
        viewTreeObserver.removeOnPreDrawListener(preDrawListener)
        cancelTouch()
        updatePlayback()
        super.onDetachedFromWindow()
    }

    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        isAggregatedVisible = isVisible
        updatePlayback()
    }

    private fun updateLayout() {
        if (textureView.width <= 0 || textureView.height <= 0) return
        renderer?.setLayout(
            textureView.width,
            textureView.height,
            orbCenterY.toFloat(),
            fadeTop.toFloat(),
            fadeBottom.toFloat()
        )
    }

    private fun updatePlayback() {
        val current = renderer ?: return
        val isOnScreen = isAttachedToWindow && isAggregatedVisible &&
            getGlobalVisibleRect(visibleRect)
        val canAnimate = WGlobalStorage.getAreAnimationsActive() &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || ValueAnimator.areAnimatorsEnabled())
        if (isOnScreen == isPlaying && canAnimate == isAnimating) return
        isPlaying = isOnScreen
        isAnimating = canAnimate
        if (!isOnScreen || !canAnimate) cancelTouch()
        current.setPlayback(isOnScreen, canAnimate)
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                val current = renderer
                if (current == null || hasFailed || !isPlaying || !isAnimating) return false
                if (current.isTooSlow) return false
                // A touch this close to a side of the window belongs to the navigation's back swipe
                val isOnSphere = simulation.isOnSphere(sceneX(event.x), sceneY(event.y))
                if (!isOnSphere && isAtWindowSide(event.x)) return false
                pointerId = event.getPointerId(0)
                downX = event.x
                downY = event.y
                // A press on the sphere is a grab from the start; elsewhere a scroll may still win
                isGestureOwned =
                    simulation.pointerDown(sceneX(event.x), sceneY(event.y), event.eventTime)
                setInterceptBlocked(true)
            }

            MotionEvent.ACTION_MOVE -> {
                val index = event.findPointerIndex(pointerId)
                if (index < 0) return false
                // An orb that went still mid-gesture hands the rest of it back to the scroll
                if (renderer?.isTooSlow != false) {
                    cancelTouch()
                    return false
                }
                val x = event.getX(index)
                val y = event.getY(index)
                val dx = abs(x - downX)
                val dy = abs(y - downY)
                if (!isGestureOwned && (dx > touchSlop || dy > touchSlop)) {
                    if (dx > dy) isGestureOwned = true else setInterceptBlocked(false)
                }
                simulation.pointerMove(sceneX(x), sceneY(y), event.eventTime, isGestureOwned)
            }

            MotionEvent.ACTION_UP -> {
                if (pointerId == MotionEvent.INVALID_POINTER_ID) return false
                simulation.pointerUp(sceneX(event.x), sceneY(event.y), event.eventTime)
                releaseTouch()
            }

            MotionEvent.ACTION_POINTER_UP ->
                if (event.getPointerId(event.actionIndex) == pointerId) cancelTouch()

            MotionEvent.ACTION_CANCEL -> cancelTouch()
        }
        return true
    }

    // Rounded to pixels, so the frames of a sphere at rest post nothing
    private fun reportSphereMove(x: Float, y: Float) {
        val shift = ((x * density).roundToInt().toLong() shl 32) or
            ((y * density).roundToInt().toLong() and 0xFFFFFFFFL)
        if (sphereShift.getAndSet(shift) == shift) return
        if (isSphereShiftPosted.compareAndSet(false, true)) mainHandler.post(applySphereShift)
    }

    private fun sceneX(x: Float) = (x - width / 2f) / density

    private fun sceneY(y: Float) = (y - orbCenterY) / density

    private fun cancelTouch() {
        if (pointerId == MotionEvent.INVALID_POINTER_ID) return
        simulation.pointerCancel()
        releaseTouch()
    }

    private fun releaseTouch() {
        pointerId = MotionEvent.INVALID_POINTER_ID
        setInterceptBlocked(false)
        isGestureOwned = false
    }

    // Held from the first touch: the screen takes a sideways drag for its back swipe before the orb can claim it
    private fun setInterceptBlocked(value: Boolean) {
        if (isInterceptBlocked == value) return
        isInterceptBlocked = value
        parent?.requestDisallowInterceptTouchEvent(value)
    }

    private fun isAtWindowSide(x: Float): Boolean {
        getLocationInWindow(windowLocation)
        val windowX = windowLocation[0] + x
        val margin = EDGE_SWIPE_MARGIN * density
        return windowX < margin || windowX > rootView.width - margin
    }
}
