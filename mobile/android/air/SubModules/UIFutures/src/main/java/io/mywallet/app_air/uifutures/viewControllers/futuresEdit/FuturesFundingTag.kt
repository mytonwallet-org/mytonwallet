package io.mywallet.app_air.uifutures.viewControllers.futuresEdit

import android.content.Context
import android.text.TextUtils
import android.view.Gravity
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color

internal class FuturesFundingTag(context: Context) : WLabel(context) {
    init {
        setStyle(11f, WFont.Medium)
        setSingleLine()
        ellipsize = TextUtils.TruncateAt.END
        // A centered single line keeps the previous text's width when the text shortens, so the end got cut off
        gravity = Gravity.START or Gravity.CENTER_VERTICAL
        setPaddingRelative(4.dp, 0, 4.dp, 0)
        setTextColor(WColor.SecondaryText)
    }

    override fun updateTheme() {
        super.updateTheme()
        setBackgroundColor(WColor.BadgeBackground.color, 4f.dp)
    }
}
