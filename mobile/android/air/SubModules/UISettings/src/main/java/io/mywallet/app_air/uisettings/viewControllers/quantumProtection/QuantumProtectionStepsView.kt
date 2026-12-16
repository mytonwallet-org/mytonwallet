package io.mywallet.app_air.uisettings.viewControllers.quantumProtection

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.view.Gravity
import android.view.View
import android.view.animation.OvershootInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import io.mywallet.app_air.icons.R as Icons
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color

private const val STEP_MARK_SIZE = 20
private const val STEP_SPACING = 24
private const val STEPS_PADDING_HORIZONTAL = 18
private const val STEPS_PADDING_VERTICAL = 20
private const val HOLLOW_MARK_ALPHA = 0.6f

// A step that follows a finished one changes once the check of that one is on its way
private const val NEXT_STEP_DELAY_MS = 200L
private const val MARK_IN_MS = 250L
private const val CHECK_IN_MS = 300L
private const val MARK_OUT_MS = 150L
private const val LABEL_OUT_MS = 120L

/** The steps of an attempt. [update] plays a change of a step out; a new list is shown as it is. */
@SuppressLint("ViewConstructor")
internal class QuantumProtectionStepsView(
    context: Context,
    private val blocks: QuantumProtectionBlocks,
    steps: List<Pair<String, StepState>>
) : LinearLayout(context) {
    private val rows = steps.map(::Row)

    init {
        orientation = VERTICAL
        setPadding(
            STEPS_PADDING_HORIZONTAL.dp,
            STEPS_PADDING_VERTICAL.dp,
            STEPS_PADDING_HORIZONTAL.dp,
            STEPS_PADDING_VERTICAL.dp
        )
        rows.forEachIndexed { index, row ->
            addView(
                row.view,
                LayoutParams(-1, -2).apply { if (index > 0) topMargin = STEP_SPACING.dp }
            )
        }
    }

    fun update(steps: List<Pair<String, StepState>>) {
        steps.forEachIndexed { index, step ->
            val isAfterDone = index > 0 && steps[index - 1].second == StepState.DONE
            rows.getOrNull(index)?.show(step, if (isAfterDone) NEXT_STEP_DELAY_MS else 0L)
        }
    }

    private inner class Row(private var step: Pair<String, StepState>) {
        private val check = blocks.icon(Icons.drawable.ic_check, WColor.Green, 18)
        private val spinner = blocks.spinner()
        private val hollow = blocks.hollowMark()
        private val label = blocks.text(tr(step.first), 16f, labelColor(step.second))
        private var colorChange: ValueAnimator? = null

        val view = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.TOP
            addView(
                FrameLayout(context).apply {
                    addView(hollow, markParams(hollow, Gravity.TOP or Gravity.CENTER_HORIZONTAL))
                    addView(spinner, markParams(spinner, Gravity.CENTER))
                    addView(check, markParams(check, Gravity.CENTER))
                },
                LayoutParams(STEP_MARK_SIZE.dp, -2)
            )
            addView(label, LayoutParams(0, -2, 1f).apply { marginStart = 12.dp })
        }

        init {
            listOf(hollow, spinner, check).forEach { it.visibility = View.INVISIBLE }
            markOf(step.second).visibility = View.VISIBLE
        }

        fun show(next: Pair<String, StepState>, delay: Long) {
            if (next == step) return
            settle()
            val previous = step
            step = next
            if (next.second != previous.second) {
                hide(markOf(previous.second), delay)
                reveal(markOf(next.second), delay)
            }
            val color = labelColor(next.second).color
            if (next.first != previous.first) {
                label.animate().alpha(0f).setStartDelay(delay).setDuration(LABEL_OUT_MS)
                    .withEndAction {
                        label.text = tr(next.first)
                        label.setTextColor(color)
                        label.animate().alpha(1f).setStartDelay(0).setDuration(MARK_IN_MS)
                    }
            } else if (next.second != previous.second) {
                colorChange = ValueAnimator.ofArgb(label.currentTextColor, color).apply {
                    startDelay = delay
                    duration = MARK_IN_MS
                    addUpdateListener { label.setTextColor(it.animatedValue as Int) }
                    start()
                }
            }
        }

        // A change that comes before the last one has played out starts from the state that one led to
        private fun settle() {
            colorChange?.cancel()
            colorChange = null
            label.animate().cancel()
            label.alpha = 1f
            label.text = tr(step.first)
            label.setTextColor(labelColor(step.second).color)
            listOf(hollow, spinner, check).forEach {
                it.animate().cancel()
                it.scaleX = 1f
                it.scaleY = 1f
                it.alpha = if (it === hollow) HOLLOW_MARK_ALPHA else 1f
                it.visibility = if (it === markOf(step.second)) View.VISIBLE else View.INVISIBLE
            }
        }

        private fun reveal(mark: View, delay: Long) {
            val scale = if (mark === check) 0.4f else 0.6f
            val alpha = mark.alpha
            mark.visibility = View.VISIBLE
            mark.alpha = 0f
            mark.scaleX = scale
            mark.scaleY = scale
            mark.animate().alpha(alpha).scaleX(1f).scaleY(1f)
                .setStartDelay(delay)
                .setDuration(if (mark === check) CHECK_IN_MS else MARK_IN_MS)
                .setInterpolator(if (mark === check) OvershootInterpolator() else null)
                .withEndAction(null)
        }

        private fun hide(mark: View, delay: Long) {
            val alpha = mark.alpha
            mark.animate().alpha(0f)
                .setStartDelay(delay)
                .setDuration(MARK_OUT_MS)
                .setInterpolator(null)
                .withEndAction {
                    mark.visibility = View.INVISIBLE
                    mark.alpha = alpha
                }
        }

        private fun markOf(state: StepState) = when (state) {
            StepState.DONE -> check
            StepState.ACTIVE -> spinner
            StepState.WAITING -> hollow
        }

        private fun markParams(mark: View, gravity: Int) =
            FrameLayout.LayoutParams(mark.layoutParams.width, mark.layoutParams.height, gravity)

        private fun labelColor(state: StepState) =
            if (state == StepState.WAITING) WColor.SecondaryText else WColor.PrimaryText
    }

    private fun tr(key: String) = LocaleController.getString(key)
}
