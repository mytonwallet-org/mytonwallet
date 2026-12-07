package io.mywallet.app_air.uibrowser.viewControllers.search.cells

import android.annotation.SuppressLint
import android.content.Context
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import androidx.appcompat.widget.AppCompatImageView
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingDp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat

/** A message in a card of its own, which tells why the query gets no more results */
@SuppressLint("ViewConstructor")
class SearchNoteCell(context: Context) :
    WCell(context, LayoutParams(MATCH_PARENT, WRAP_CONTENT)),
    WThemedView {

    private val icon = AppCompatImageView(context).apply {
        id = generateViewId()
        setImageDrawable(context.getDrawableCompat(R.drawable.ic_header_lock)?.mutate())
    }

    private val label = WLabel(context).apply {
        setStyle(adaptiveFontSize(), WFont.Regular)
        setTextColor(WColor.PrimaryText)
    }

    private var topRadius = 0f

    override fun setupViews() {
        super.setupViews()
        minHeight = 60.dp
        setPaddingDp(0, 12, 0, 12)
        addView(icon, LayoutParams(24.dp, 24.dp))
        addView(label, LayoutParams(0, WRAP_CONTENT))
        setConstraints {
            toStart(icon, 16f)
            toCenterY(icon)
            toStart(label, 56f)
            toEnd(label, 16f)
            toCenterY(label)
        }
        updateTheme()
    }

    fun configure(text: String, isFirst: Boolean) {
        label.text = text
        topRadius = if (isFirst) ViewConstants.TOOLBAR_RADIUS.dp else ViewConstants.BLOCK_RADIUS.dp
        updateTheme()
    }

    override fun updateTheme() {
        icon.drawable?.setTint(WColor.SecondaryText.color)
        label.updateTheme()
        setBackgroundColor(WColor.Background.color, topRadius, ViewConstants.BLOCK_RADIUS.dp)
    }
}
