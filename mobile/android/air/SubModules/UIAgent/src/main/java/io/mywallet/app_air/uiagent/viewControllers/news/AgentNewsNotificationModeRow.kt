package io.mywallet.app_air.uiagent.viewControllers.news

import android.annotation.SuppressLint
import android.content.Context
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.core.view.isGone
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat

/** A notification choice: the app's radio, which takes the choice once tapped, its title and its hint */
@SuppressLint("ViewConstructor")
internal class AgentNewsNotificationModeRow(context: Context, title: String) :
    WView(context),
    WThemedView {
    private val ripple = WRippleDrawable.create(0f)
    private val radioView = ImageView(context).apply {
        id = generateViewId()
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val titleLabel = WLabel(context).apply {
        setStyle(adaptiveFontSize(), WFont.Medium)
        text = title
    }
    private val hintLabel = WLabel(context).apply {
        setStyle(FOOTNOTE_TEXT_SIZE)
        setLineHeight(FOOTNOTE_LINE_HEIGHT)
        setPadding(0, MODE_HINT_GAP.dp, 0, 0)
    }

    // The title alone, or over its hint, in the middle of the row
    private val textColumn = LinearLayout(context).apply {
        id = generateViewId()
        orientation = LinearLayout.VERTICAL
        addView(titleLabel, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        addView(hintLabel, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    }

    init {
        // `ConstraintLayout` measures with its own minimum height, not the view's
        minHeight = ROW_HEIGHT.dp
        background = ripple
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        isFocusable = true
        addView(radioView, LayoutParams(RADIO_BOX.dp, RADIO_BOX.dp))
        addView(textColumn, LayoutParams(0, WRAP_CONTENT))
        setConstraints {
            toStart(radioView, RADIO_START.toFloat())
            toCenterY(radioView)
            toStart(textColumn, MODE_TEXT_START.toFloat())
            toEnd(textColumn, ROW_INSET.toFloat())
            toCenterY(textColumn, MODE_TEXT_TOP.toFloat())
        }
        updateTheme()
    }

    fun configure(hint: String?, isSelected: Boolean) {
        // TalkBack reads the current choice as selected
        this.isSelected = isSelected
        hintLabel.text = hint
        hintLabel.isGone = hint == null
        contentDescription = listOfNotNull(titleLabel.text, hint).joinToString(", ")
        updateRadio()
    }

    override fun updateTheme() {
        ripple.backgroundColor = WColor.Background.color
        ripple.rippleColor = WColor.SecondaryBackground.color
        titleLabel.setTextColor(WColor.PrimaryText)
        hintLabel.setTextColor(WColor.SecondaryText)
        updateRadio()
    }

    private fun updateRadio() {
        radioView.setImageDrawable(
            context.getDrawableCompat(
                if (isSelected) R.drawable.ic_radio_fill else R.drawable.ic_radio
            )?.apply {
                setTint(if (isSelected) WColor.Tint.color else WColor.Separator.color)
            }
        )
    }
}

// In dp and sp: a row as the app's selection rows show one, the radio in a 40 dp box 12 dp in and the text 64 dp in,
// over a footnote-sized hint
private const val ROW_HEIGHT = 50
private const val ROW_INSET = 20
private const val RADIO_BOX = 40
private const val RADIO_START = 12
private const val MODE_TEXT_START = 64
private const val MODE_TEXT_TOP = 10
private const val MODE_HINT_GAP = 2
private const val FOOTNOTE_TEXT_SIZE = 13f
private const val FOOTNOTE_LINE_HEIGHT = 18f
