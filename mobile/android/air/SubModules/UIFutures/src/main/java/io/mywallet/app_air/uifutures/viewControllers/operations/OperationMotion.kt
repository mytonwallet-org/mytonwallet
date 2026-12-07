package io.mywallet.app_air.uifutures.viewControllers.operations

import android.animation.ValueAnimator
import android.graphics.drawable.BitmapDrawable
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.animation.Interpolator
import android.widget.TextView
import androidx.core.animation.doOnEnd
import androidx.core.view.drawToBitmap
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Whether the operations' views move: the app's animations setting, and debug builds hold still while system
 * animations are off, as Maestro runs them
 */
val isOperationMotionAllowed: Boolean
    get() = WGlobalStorage.getAreAnimationsActive() && (
        !DEBUG_MODE || Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            ValueAnimator.areAnimatorsEnabled()
        )

/**
 * A spring that comes to rest by the end of the animation, as UIKit's springs given a duration do, so the views move
 * as on iOS. A [damping] below 1 overshoots: by about 1.5% at 0.8, 5% at 0.7 and 10% at 0.6.
 */
class SpringInterpolator(private val damping: Double) : Interpolator {
    init {
        require(damping > 0 && damping < 1)
    }

    // The swing's envelope falls to a thousandth by the end
    private val decay = ln(1000.0)
    private val frequency = decay / damping * sqrt(1 - damping * damping)

    override fun getInterpolation(input: Float): Float {
        if (input >= 1f) return 1f
        val t = input.toDouble()
        val swing = cos(frequency * t) + decay / frequency * sin(frequency * t)
        return (1 - exp(-decay * t) * swing).toFloat()
    }
}

private const val CROSS_FADE_MS = 250L

/**
 * Fades [view]'s current look out over whatever it changes to next, from a snapshot in [host]'s overlay, as iOS
 * cross-dissolves a view. [host] holds the view, so the snapshot stays where the view was.
 */
fun fadeOutSnapshot(host: ViewGroup, view: View) {
    if (!view.isLaidOut || view.width <= 0 || view.height <= 0) return
    // A view can be its own host
    var left = if (view === host) 0 else view.left
    var top = if (view === host) 0 else view.top
    var parent = if (view === host) null else view.parent as? View
    while (parent != null && parent !== host) {
        left += parent.left
        top += parent.top
        parent = parent.parent as? View
    }
    val snapshot = BitmapDrawable(view.resources, view.drawToBitmap())
    snapshot.setBounds(left, top, left + view.width, top + view.height)
    host.overlay.add(snapshot)
    ValueAnimator.ofInt(255, 0).apply {
        duration = CROSS_FADE_MS
        addUpdateListener { snapshot.alpha = it.animatedValue as Int }
        doOnEnd { host.overlay.remove(snapshot) }
        start()
    }
}

/** Sets [label]'s text, fading the old text out as the new one fades in */
fun crossFadeText(host: ViewGroup, label: TextView, text: String) {
    if (label.text.toString() == text) return
    fadeOutSnapshot(host, label)
    label.text = text
    label.alpha = 0f
    label.animate().alpha(1f).setDuration(CROSS_FADE_MS).start()
}
