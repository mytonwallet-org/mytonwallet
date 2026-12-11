package io.mywallet.uihome.tabs

import android.animation.ValueAnimator
import android.os.Build
import android.view.Choreographer
import android.view.View
import androidx.core.view.isInvisible
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.uihome.tabs.views.HomeSearchField
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.pow

/**
 * The root toolbar turning into the Agent chat list's question bar as paging commits to the Agent tab, and back.
 *
 * The search field shrinks into a search circle at its leading edge, the "+" button shrinks away where the bar's
 * microphone appears, and the list's field grows in beside the circle; all of them swell mid-way. The circle stays
 * at its leading anchor while it fades under a chat or a question being written, as the list's field widens over it.
 * While the list's field records, recognizes or holds a draft, the circle slides off past the leading edge instead,
 * as Telegram's attach button does.
 *
 * On News the toolbar folds into the same search circle, without the list's bar, as on iOS: News's scroll button
 * stands at the row's other end, where the "+" folds away.
 *
 * At rest it gives the toolbar its look as the field takes focus and buttons fade in or out, which is all the tablet's
 * toolbar, with no Agent bar to turn into and no circle, takes from it.
 */
internal class AgentRootBarMorph(
    private val searchView: HomeSearchField,
    private val actionsButton: View,
    private val actionsIcon: View,
    private val toolbarButtons: List<View>,
    /** Dragged or settling buttons keep their alpha and scale */
    private val checkHeld: (View) -> Boolean,
    private val getButtonFade: (Int) -> Float,
    private val circleButton: View?,
    /** Lays the toolbar out for the field's [collapse] into the circle and the search [focus] */
    private val layoutToolbar: (collapse: Float, focus: Float) -> Unit,
    /** How far the toolbar has folded into the circle, and how far the list's bar has grown beside it */
    private val onProgress: (toolbar: Float, bar: Float) -> Unit,
    private val applyTextAlpha: (Float) -> Unit,
    /** Called when the springs come to rest, when the toolbar may hide or show */
    private val onSettled: () -> Unit
) {
    private val paging = Spring()

    // The list's bar beside the circle, which News's circle goes without
    private val bar = Spring()
    private val away = Spring()
    private val dissolve = Spring()
    private val slide = Spring()
    private val springs = arrayOf(paging, bar, away, dissolve, slide)
    private var lastFrameNanos = 0L
    private var isRunning = false

    // The springs run on their own clock, so a debug build with the system's animations off, as in
    // E2E, settles them at once
    private val canAnimate: Boolean
        get() = WGlobalStorage.getAreAnimationsActive() &&
            (
                !DEBUG_MODE ||
                    Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
                    ValueAnimator.areAnimatorsEnabled()
                )

    /** Whether the toolbar is now the list's bar, or on its way */
    val isEngaged: Boolean
        get() = paging.value > 0f || paging.target > 0f

    /** The toolbar stays on screen for the bar: on the Agent tab, unless a chat has sent it away */
    val shouldKeepToolbar: Boolean
        get() = isEngaged && !(away.target == 1f && away.isSettled)

    /**
     * The search circle takes taps on its way into and at the list's bar, while no chat covers the list, no question
     * is written and the bar's field is not in use; the toolbar's own field then takes none
     */
    val isCircleInteractive: Boolean
        get() = paging.target == 1f && away.target == 0f && dissolve.target == 0f &&
            slide.target == 0f

    private val frameCallback = object : Choreographer.FrameCallback {
        override fun doFrame(frameTimeNanos: Long) {
            val deltaSeconds = if (lastFrameNanos == 0L) {
                1 / 60f
            } else {
                ((frameTimeNanos - lastFrameNanos) / 1_000_000_000f).coerceIn(0f, MAX_FRAME)
            }
            lastFrameNanos = frameTimeNanos
            var isMoving = false
            for (spring in springs) {
                if (spring.step(deltaSeconds)) isMoving = true
            }
            apply()
            if (isMoving) {
                Choreographer.getInstance().postFrameCallback(this)
            } else {
                isRunning = false
                lastFrameNanos = 0L
                onSettled()
            }
        }
    }

    /**
     * [isAgent] when paging has committed to the Agent tab with its list on top, [isCircleOnly] when it has committed
     * to a page that keeps only the search circle, [isCovered] while a chat is over the list, [isComposing] while a
     * question is written in the list's bar, [isSearchAway] while the bar's field records, recognizes or holds a draft
     */
    fun setTargets(
        isAgent: Boolean,
        isCircleOnly: Boolean,
        isCovered: Boolean,
        isComposing: Boolean,
        isSearchAway: Boolean,
        isAnimated: Boolean
    ) {
        paging.target = if (isAgent || isCircleOnly) 1f else 0f
        // Between the Agent tab and News the circle stays, and the list's bar grows out of it or folds back into it
        bar.target = if (isAgent) 1f else 0f
        away.target = if (isAgent && isCovered) 1f else 0f
        dissolve.target = if (isAgent && isComposing && !isCovered) 1f else 0f
        // It stays away under a chat and on the other tabs, where the toolbar's progress undoes it
        slide.target = if (isSearchAway) 1f else 0f
        val shouldAnimate = isAnimated && canAnimate && searchView.isAttachedToWindow
        if (!shouldAnimate) {
            for (spring in springs) spring.jump()
            stop()
            apply()
            onSettled()
            return
        }
        if (!isRunning && springs.any { !it.isSettled }) {
            isRunning = true
            lastFrameNanos = 0L
            Choreographer.getInstance().postFrameCallback(frameCallback)
        }
    }

    fun stop() {
        if (!isRunning) return
        isRunning = false
        lastFrameNanos = 0L
        Choreographer.getInstance().removeFrameCallback(frameCallback)
    }

    /** Lays the pieces out for the progress shown now */
    fun apply() {
        if (searchView.layoutParams == null) return
        val progress = paging.value
        val clamped = progress.clampToUnit()
        val swell = (1 + SWELL * 4 * progress * (1 - progress)).coerceIn(0.9f, 1.2f)
        // The field shrinks into the circle ahead of its leading edge, so they part in the second half
        val collapse = 1 - (1 - clamped).pow(COLLAPSE_POWER)
        val focus = searchView.focusProgress
        layoutToolbar(collapse, focus)
        // The placeholder is gone before the field gets narrower than it
        val textFade = 1 - (clamped / TEXT_FADE_END).clampToUnit()
        applyTextAlpha(textFade * textFade)
        // The circle keeps its anchor through navigation and interrupted transitions.
        val awayValue = away.value.clampToUnit()
        val dissolveValue = dissolve.value.clampToUnit()
        // The circle slides away only as far as the toolbar has become the list's bar
        val slideValue = slide.value.clampToUnit() * clamped
        val circleScale = 1 + (DISSOLVE_SCALE - 1) * dissolveValue
        // Sliding away, the circle clears the leading edge from where `layoutToolbar` has put it
        val isRtl = searchView.layoutDirection == View.LAYOUT_DIRECTION_RTL
        val slideTravel = if (isRtl) {
            ((searchView.parent as? View)?.width ?: 0) - searchView.left
        } else {
            -searchView.right
        }
        searchView.translationX += slideTravel * slideValue
        searchView.scaleX = swell * circleScale
        searchView.scaleY = swell * circleScale
        searchView.alpha = (1 - dissolveValue) * (1 - awayValue) * (1 - slideValue)
        // The plus shrinks away and turns over the first third, where the bar's microphone appears
        val fold = (clamped / PLUS_FOLD_END).clampToUnit()
        actionsIcon.scaleX = 1 - (1 - PLUS_MIN_SCALE) * fold
        actionsIcon.scaleY = actionsIcon.scaleX
        actionsIcon.alpha = 1 - fold
        actionsIcon.rotation = (45f * maxOf(clamped, focus))
        val buttonsAlpha = 1 - smoothstep(PLUS_FOLD_END, BUTTON_GONE, clamped)
        if (!checkHeld(actionsButton)) {
            actionsButton.scaleX = swell
            actionsButton.scaleY = swell
            actionsButton.alpha = buttonsAlpha
        }
        actionsButton.isClickable = clamped < 0.5f
        val buttonScale = swell * (1 - (1 - FOCUSED_BUTTON_SCALE) * focus)
        for ((index, button) in toolbarButtons.withIndex()) {
            if (checkHeld(button)) continue
            val fade = getButtonFade(index)
            val scale = buttonScale * (FADED_BUTTON_SCALE + (1 - FADED_BUTTON_SCALE) * fade)
            button.scaleX = scale
            button.scaleY = scale
            button.alpha = buttonsAlpha * (1 - focus) * fade
            button.isClickable = actionsButton.isClickable && focus < 0.5f
        }
        // Bound for the list's bar, the toolbar's own field and button take no touches and are not read out
        val isBound = paging.target == 1f
        // Until the list's field appears where the toolbar's still is, a tap there does nothing at all
        searchView.touchMode = when {
            !isBound -> HomeSearchField.TouchMode.FIELD
            paging.value < FIELD_APPEARS -> HomeSearchField.TouchMode.SWALLOW
            else -> HomeSearchField.TouchMode.PASS_THROUGH
        }
        val accessibility = if (isBound) {
            View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        } else {
            View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        }
        searchView.importantForAccessibility = accessibility
        actionsButton.importantForAccessibility = accessibility
        toolbarButtons.forEach { it.importantForAccessibility = accessibility }
        if (searchView.visibility != View.GONE) {
            val isSlidAway = slide.target == 1f && slide.isSettled && isBound && paging.isSettled
            searchView.isInvisible = (dissolve.target == 1f && dissolve.isSettled) || isSlidAway
        }
        val shouldHideButtons = isBound && clamped >= 1f && paging.isSettled
        if (actionsButton.visibility != View.GONE && !checkHeld(actionsButton)) {
            actionsButton.isInvisible = shouldHideButtons
        }
        for (button in toolbarButtons) {
            if (button.visibility == View.GONE || checkHeld(button)) continue
            button.isInvisible = shouldHideButtons || focus >= 1f
        }
        circleButton?.isInvisible = !isCircleInteractive
        onProgress(progress, minOf(progress, bar.value))
    }

    // A critically damped or bouncy spring toward its target, integrated per frame
    private class Spring {
        var value = 0f
        var velocity = 0f
        var target = 0f

        val isSettled: Boolean
            get() = abs(target - value) < SETTLE && abs(velocity) < SETTLE

        fun jump() {
            value = target
            velocity = 0f
        }

        /** Returns whether it still moves */
        fun step(deltaSeconds: Float): Boolean {
            if (isSettled) {
                jump()
                return false
            }
            val substep = deltaSeconds / SUBSTEPS
            repeat(SUBSTEPS) {
                val force = STIFFNESS * (target - value) - DAMPING * velocity
                velocity += force * substep
                value += velocity * substep
            }
            return true
        }
    }

    private companion object {
        const val FADED_BUTTON_SCALE = 0.6f

        // The glass transition spring: response 0.416 s, damping 0.75
        val OMEGA = 2 * PI.toFloat() / 0.416f
        val STIFFNESS = OMEGA * OMEGA
        val DAMPING = 2 * 0.75f * OMEGA
        const val SUBSTEPS = 4
        const val MAX_FRAME = 1 / 30f
        const val SETTLE = 0.001f

        const val SWELL = 0.2f
        const val COLLAPSE_POWER = 3.5f
        const val TEXT_FADE_END = 0.2f
        const val PLUS_FOLD_END = 0.35f
        const val PLUS_MIN_SCALE = 0.2f
        const val BUTTON_GONE = 0.7f
        const val FOCUSED_BUTTON_SCALE = 0.6f
        const val DISSOLVE_SCALE = 1.2f

        // Where the list's field starts to appear (the list's `BAR_APPEAR_START`)
        const val FIELD_APPEARS = 0.45f

        fun smoothstep(start: Float, end: Float, value: Float): Float {
            val fraction = ((value - start) / (end - start)).clampToUnit()
            return fraction * fraction * (3 - 2 * fraction)
        }

        fun Float.clampToUnit(): Float = when {
            this < 0f -> 0f
            this > 1f -> 1f
            else -> this
        }
    }
}
