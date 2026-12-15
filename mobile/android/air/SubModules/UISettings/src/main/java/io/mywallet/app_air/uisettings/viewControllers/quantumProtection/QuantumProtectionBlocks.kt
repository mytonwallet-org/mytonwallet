package io.mywallet.app_air.uisettings.viewControllers.quantumProtection

import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.appcompat.widget.AppCompatImageView
import io.mywallet.app_air.icons.R as Icons
import io.mywallet.app_air.uicomponents.commonViews.QuantumProtectionArticleLink
import io.mywallet.app_air.uicomponents.drawable.RoundProgressDrawable
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat

private const val CARD_MARGIN = 16
private const val ROW_PADDING = 16
private const val ROW_MIN_HEIGHT = 48
private const val FACT_ICON_WIDTH = 28
private const val FACT_SPACING = 14
private const val STEP_MARK_SIZE = 20
private const val STEP_SPACING = 24
private const val STEPS_PADDING_HORIZONTAL = 18
private const val STEPS_PADDING_VERTICAL = 20
private const val LEAD_BOTTOM_MARGIN = 14
private const val NOTES_MARGIN = 34
private const val NOTES_TOP_MARGIN = 24
private val FACTS = listOf(
    "\$qp_fact_once" to Icons.drawable.ic_quantum_fact_record,
    "\$qp_fact_same" to Icons.drawable.ic_quantum_fact_funds,
    "\$qp_fact_phrase" to Icons.drawable.ic_quantum_fact_phrase
)

internal enum class StepState { DONE, ACTIVE, WAITING }

/** The blocks the Quantum Readiness screen is assembled from, each in the colours of the theme at the time */
internal class QuantumProtectionBlocks(private val context: Context) {

    fun title(text: String): View = text(text, 28f, WColor.PrimaryText, WFont.Bold).apply {
        gravity = Gravity.CENTER
        setLineHeight(34f)
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { setMargins(24.dp, 0, 24.dp, 8.dp) }
    }

    fun lead(text: String): View = text(text, 16f, WColor.PrimaryText).apply {
        gravity = Gravity.CENTER
        setLineHeight(22f)
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply {
            setMargins(24.dp, 0, 24.dp, LEAD_BOTTOM_MARGIN.dp)
        }
    }

    fun card(vararg rows: View): View = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundColor(WColor.Background.color, ViewConstants.BLOCK_RADIUS.dp, true)
        rows.forEachIndexed { index, row ->
            if (index > 0) addView(divider())
            addView(row)
        }
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply {
            setMargins(CARD_MARGIN.dp, 16.dp, CARD_MARGIN.dp, 0)
        }
    }

    fun facts(): View = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(ROW_PADDING.dp, 18.dp, ROW_PADDING.dp, 18.dp)
        FACTS.forEachIndexed { index, (key, icon) ->
            addView(
                markedRow(
                    icon(icon, WColor.Tint, 24),
                    FACT_ICON_WIDTH,
                    tr(key),
                    WColor.PrimaryText
                ),
                LinearLayout.LayoutParams(-1, -2).apply {
                    if (index > 0) topMargin = FACT_SPACING.dp
                }
            )
        }
    }

    fun steps(vararg steps: Pair<String, StepState>): View = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(
            STEPS_PADDING_HORIZONTAL.dp,
            STEPS_PADDING_VERTICAL.dp,
            STEPS_PADDING_HORIZONTAL.dp,
            STEPS_PADDING_VERTICAL.dp
        )
        steps.forEachIndexed { index, (key, state) ->
            val mark = when (state) {
                StepState.DONE -> icon(Icons.drawable.ic_check, WColor.Green, 18)
                StepState.ACTIVE -> spinner()
                StepState.WAITING -> hollowMark()
            }
            val color = if (state == StepState.WAITING) WColor.SecondaryText else WColor.PrimaryText
            addView(
                markedRow(mark, STEP_MARK_SIZE, tr(key), color),
                LinearLayout.LayoutParams(-1, -2).apply {
                    if (index > 0) topMargin = STEP_SPACING.dp
                }
            )
        }
    }

    /** A label with its value at the trailing side; [note] stands under both */
    fun detailRow(
        label: String,
        value: CharSequence?,
        valueColor: WColor = WColor.SecondaryText,
        isBusy: Boolean = false,
        note: String? = null
    ): View = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(ROW_PADDING.dp, 13.dp, ROW_PADDING.dp, 13.dp)
        addView(
            LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                addView(text(label, 16f, WColor.PrimaryText), LinearLayout.LayoutParams(-2, -2))
                val trailing = if (isBusy) {
                    FrameLayout(context).apply {
                        addView(spinner(), FrameLayout.LayoutParams(18.dp, 18.dp, Gravity.END))
                    }
                } else {
                    text(value ?: "", 16f, valueColor).apply { gravity = Gravity.END }
                }
                addView(
                    trailing,
                    LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = 12.dp }
                )
            },
            LinearLayout.LayoutParams(-1, -2)
        )
        if (note != null) {
            addView(
                text(note, 13f, WColor.SecondaryText),
                LinearLayout.LayoutParams(-1, -2).apply { topMargin = 4.dp }
            )
        }
    }

    fun linkRow(label: String, iconRes: Int, onClick: () -> Unit): View = actionRow(onClick) {
        addView(text(label, 16f, WColor.PrimaryText), LinearLayout.LayoutParams(0, -2, 1f))
        addView(icon(iconRes, WColor.SecondaryText, 18).apply { alpha = 0.6f })
    }

    fun copyRow(label: String, value: String, onClick: () -> Unit): View = actionRow(onClick) {
        addView(text(label, 16f, WColor.PrimaryText), LinearLayout.LayoutParams(0, -2, 1f))
        addView(text(value, 16f, WColor.SecondaryText).apply { maxLines = 1 })
        addView(
            text(tr("Copy"), 13f, WColor.Tint),
            LinearLayout.LayoutParams(-2, -2).apply { marginStart = 12.dp }
        )
    }

    fun cardFootnote(text: String): View = text(text, 13f, WColor.SecondaryText).apply {
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply {
            setMargins(32.dp, 8.dp, 32.dp, 0)
        }
    }

    fun notes(onBlog: () -> Unit): View = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        addView(
            QuantumProtectionArticleLink(context, onBlog),
            LinearLayout.LayoutParams(-2, -2).apply { gravity = Gravity.CENTER_HORIZONTAL }
        )
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply {
            setMargins(NOTES_MARGIN.dp, NOTES_TOP_MARGIN.dp, NOTES_MARGIN.dp, 0)
        }
    }

    private fun actionRow(onClick: () -> Unit, fill: LinearLayout.() -> Unit): View =
        LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = ROW_MIN_HEIGHT.dp
            setPadding(ROW_PADDING.dp, 8.dp, ROW_PADDING.dp, 8.dp)
            background = WRippleDrawable.create(0f).apply {
                rippleColor = WColor.BackgroundRipple.color
            }
            fill()
            setOnClickListener { onClick() }
        }

    private fun markedRow(mark: View, markWidth: Int, text: String, color: WColor): View =
        LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.TOP
            addView(
                FrameLayout(context).apply {
                    val size = mark.layoutParams
                    addView(
                        mark,
                        FrameLayout.LayoutParams(size.width, size.height, Gravity.CENTER)
                    )
                },
                LinearLayout.LayoutParams(markWidth.dp, -2)
            )
            addView(
                text(text, 16f, color),
                LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = 12.dp }
            )
        }

    private fun divider(): View = View(context).apply {
        setBackgroundColor(WColor.Separator.color)
        layoutParams = LinearLayout.LayoutParams(-1, 1).apply {
            marginStart = ROW_PADDING.dp
        }
    }

    private fun icon(resId: Int, color: WColor, size: Int): View =
        AppCompatImageView(context).apply {
            setImageDrawable(
                context.getDrawableCompat(resId)?.mutate()?.apply { setTint(color.color) }
            )
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            layoutParams = LinearLayout.LayoutParams(size.dp, size.dp)
        }

    private fun spinner(): View = AppCompatImageView(context).apply {
        setImageDrawable(
            RoundProgressDrawable(16f, 2f).apply { color = WColor.SecondaryText.color }
        )
        setPadding(1.dp, 1.dp, 1.dp, 1.dp)
        layoutParams = LinearLayout.LayoutParams(18.dp, 18.dp)
    }

    private fun hollowMark(): View = View(context).apply {
        background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setStroke(2.dp, WColor.SecondaryText.color)
        }
        alpha = 0.6f
        layoutParams = LinearLayout.LayoutParams(14.dp, 14.dp)
    }

    private fun text(
        text: CharSequence,
        size: Float,
        color: WColor,
        font: WFont = WFont.Regular
    ): WLabel = WLabel(context).apply {
        this.text = text
        setStyle(size, font)
        setTextColor(color.color)
    }

    private fun tr(key: String) = LocaleController.getString(key)
}
