package io.mywallet.app_air.uiinappbrowser.span

import android.text.style.URLSpan
import android.view.View
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uiinappbrowser.InAppBrowserVC
import io.mywallet.app_air.walletcore.models.InAppBrowserConfig

class InAppBrowserUrlSpan(url: String) : URLSpan(url) {
    override fun onClick(widget: View) {
        val context = widget.context
        val parentWindow = context as? WWindow
            ?: return super.onClick(widget)

        val inAppBrowserVC = InAppBrowserVC(
            context,
            InAppBrowserConfig(
                url = url,
                injectDappConnect = true
            )
        )
        val nav = WNavigationController(parentWindow)
        nav.setRoot(inAppBrowserVC)
        parentWindow.present(nav)
    }
}
