package io.mywallet.app_air.uicomponents.commonViews

import android.annotation.SuppressLint
import android.content.Context
import android.util.TypedValue
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.CheckBox
import androidx.appcompat.widget.AppCompatImageView
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.drawable.CheckboxDrawable
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color

@SuppressLint("ViewConstructor")
class CheckboxItemView(
    context: Context,
    val isEnabledInitially: Boolean,
    val horizontalGapDp: Float = 16f,
    val labelGapDp: Float = 16f
) : WView(context),
    WThemedView {

    private val ripple = WRippleDrawable.create(ViewConstants.BLOCK_RADIUS.dp)

    companion object {
        const val DISABLED_ALPHA_VALUE = 0.4f
    }

    private val checkboxDrawable = CheckboxDrawable {
        invalidate()
    }

    private val imageView = AppCompatImageView(context).apply {
        id = generateViewId()
        setImageDrawable(checkboxDrawable)
    }

    private val label = WLabel(context).apply {
        setStyle(adaptiveFontSize())
        setLineHeight(TypedValue.COMPLEX_UNIT_SP, 24f)
        setTextColor(WColor.PrimaryText)
    }

    init {
        id = generateViewId()
        alpha = if (isEnabledInitially) 1f else DISABLED_ALPHA_VALUE
        isEnabled = isEnabledInitially
        background = ripple
    }

    override fun setupViews() {
        super.setupViews()

        addView(imageView, LayoutParams(22.dp, 22.dp))
        addView(label, LayoutParams(0, WRAP_CONTENT))
        setConstraints {
            toStart(imageView, horizontalGapDp)
            toCenterY(imageView)
            toCenterY(label, 12f)
            startToEnd(label, imageView, labelGapDp)
            toEnd(label, horizontalGapDp)
        }

        updateTheme()
    }

    override fun updateTheme() {
        ripple.backgroundColor = WColor.Background.color
        ripple.rippleColor = WColor.BackgroundRipple.color

        checkboxDrawable.checkedColor = WColor.Tint.color
        checkboxDrawable.uncheckedColor = WColor.SecondaryText.color
    }

    // The box is a drawable, so accessibility services learn that this is a checkbox and its
    // state only from here
    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        info.className = CheckBox::class.java.name
        info.isCheckable = true
        info.isChecked = isChecked
    }

    fun setText(text: CharSequence) {
        label.text = text
    }

    fun setTextSize(textSize: Float) {
        label.textSize = textSize
    }

    var isChecked: Boolean = false
        set(value) {
            field = value
            checkboxDrawable.setChecked(value, true)
        }

    var isBoxEnabled: Boolean = isEnabledInitially
        set(value) {
            field = value
            isEnabled = value
            animate()
                .alpha(if (value) 1f else DISABLED_ALPHA_VALUE)
                .setDuration(AnimationConstants.VERY_QUICK_ANIMATION)
                .start()
            if (!value) isChecked = false
        }
}
