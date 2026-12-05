package io.mywallet.app_air.uifutures.viewControllers.futuresOperation

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Rect
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.ViewTreeObserver
import android.view.animation.LinearInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.core.view.updateLayoutParams
import androidx.transition.ChangeBounds
import androidx.transition.Fade
import androidx.transition.TransitionManager
import androidx.transition.TransitionSet
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uifutures.R
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color

internal class FuturesOrderToastView(context: Context) : FrameLayout(context) {
    private var content = ToastContent(context)
    private var spins = false
    private var spinner: ObjectAnimator? = null
    private val visibleRect = Rect()
    private val drawListener = ViewTreeObserver.OnDrawListener {
        if (spins && (spinner != null) != isOnScreen()) post(::updateSpinner)
    }

    init {
        id = generateViewId()
        minimumHeight = 48.dp
        elevation = 10.dp.toFloat()
        setBackgroundColor(WColor.Background.color, 28f.dp, clipToBounds = false)
        addView(content, LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.CENTER))
    }

    fun bind(text: String, stage: FuturesOrderFeedback.Stage) {
        val sceneRoot = parent as? ViewGroup
        if (spins && stage == FuturesOrderFeedback.Stage.SUCCESS && sceneRoot != null &&
            isLaidOut && animatesOrderFeedback()
        ) {
            val outgoing = content
            val incoming = ToastContent(context)
            val contentTransition = TransitionSet()
                .setOrdering(TransitionSet.ORDERING_SEQUENTIAL)
                .addTransition(Fade(Fade.OUT).addTarget(outgoing))
                .addTransition(Fade(Fade.IN).addTarget(incoming))
                .setDuration(AnimationConstants.VERY_VERY_QUICK_ANIMATION)
            val transition = TransitionSet()
                .addTransition(
                    ChangeBounds().addTarget(this).setDuration(AnimationConstants.QUICK_ANIMATION)
                )
                .addTransition(contentTransition)
            TransitionManager.beginDelayedTransition(sceneRoot, transition)
            removeView(outgoing)
            addView(incoming, LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.CENTER))
            content = incoming
        } else {
            animate().cancel()
            alpha = 1f
            scaleX = 1f
            scaleY = 1f
            translationY = 0f
        }
        updateText(text)
        val (resource, color) = when (stage) {
            FuturesOrderFeedback.Stage.PROGRESS ->
                R.drawable.ic_futures_order_progress to
                    WColor.Tint

            FuturesOrderFeedback.Stage.SUCCESS ->
                R.drawable.ic_futures_order_success to
                    WColor.Green

            FuturesOrderFeedback.Stage.FAILURE ->
                R.drawable.ic_futures_order_failure to
                    WColor.Orange
        }
        content.icon.setImageResource(resource)
        content.icon.setColorFilter(color.color)
        spins = stage == FuturesOrderFeedback.Stage.PROGRESS
        content.setPaddingLocalized(
            (if (spins) 14 else 16).dp,
            10.dp,
            (if (spins) 24 else 16).dp,
            10.dp
        )
        val iconSize = (if (spins) 23 else 20).dp
        content.icon.updateLayoutParams<LinearLayout.LayoutParams> {
            width = iconSize
            height = iconSize
        }
        content.label.updateLayoutParams<LinearLayout.LayoutParams> {
            marginStart = (if (spins) 6 else 10).dp
        }
        updateSpinner()
    }

    fun updateText(text: String) {
        val label = content.label
        if (label.text.toString() != text) label.text = text
    }

    fun playEntrance() {
        if (!animatesOrderFeedback()) return
        alpha = 0f
        scaleX = 0.9f
        scaleY = 0.9f
        translationY = -10f.dp
        animate().alpha(1f).scaleX(1f).scaleY(1f).translationY(0f)
            .setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
    }

    fun playExit(onFinished: () -> Unit) {
        spins = false
        updateSpinner()
        if (!animatesOrderFeedback()) {
            onFinished()
            return
        }
        animate().alpha(
            0f
        ).translationY(-8f.dp).setDuration(AnimationConstants.VERY_QUICK_ANIMATION)
            .withEndAction(onFinished).start()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        viewTreeObserver.addOnDrawListener(drawListener)
        updateSpinner()
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        updateSpinner()
    }

    override fun onDetachedFromWindow() {
        viewTreeObserver.removeOnDrawListener(drawListener)
        spinner?.cancel()
        spinner = null
        animate().cancel()
        super.onDetachedFromWindow()
    }

    private fun updateSpinner() {
        val icon = content.icon
        if (!spins || !animatesOrderFeedback() || !isOnScreen()) {
            spinner?.cancel()
            spinner = null
            icon.rotation = 0f
            return
        }
        if (spinner != null) return
        spinner = ObjectAnimator.ofFloat(icon, View.ROTATION, 0f, 360f).apply {
            duration = 900
            interpolator = LinearInterpolator()
            repeatCount = ValueAnimator.INFINITE
            start()
        }
    }

    // A window that stays visible can still clip the toast off screen
    private fun isOnScreen(): Boolean = isAttachedToWindow && windowVisibility == View.VISIBLE &&
        getGlobalVisibleRect(visibleRect)

    private class ToastContent(context: Context) : LinearLayout(context) {
        val icon = ImageView(context)
        val label = WLabel(context).apply {
            setStyle(16f)
            setTextColor(WColor.PrimaryText)
            accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
        }

        init {
            gravity = Gravity.CENTER_VERTICAL
            orientation = HORIZONTAL
            addView(icon, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
            addView(label, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        }
    }
}
