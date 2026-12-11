package io.mywallet.app_air.uiagent.viewControllers.news

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import io.mywallet.app_air.uiagent.agentV2.AgentTextLinks
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uiinappbrowser.CustomTabsBrowser
import io.mywallet.app_air.uiinappbrowser.InAppBrowserVC
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcontext.DeeplinkOpenSource
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.InAppBrowserConfig
import java.net.URI
import java.net.URL

/** Where a tapped Agent link opens */
internal enum class AgentLinkRoute {
    APP_SCREEN,
    TELEGRAM,
    EXTERNAL_SITE,
    CUSTOM_TAB,
    IN_APP_BROWSER,
    UNSUPPORTED
}

internal object AgentNewsSourceLinks {
    fun open(context: Context, window: WWindow?, url: String) {
        openRoute(context, window, url, newsSourceRoute(url))
    }

    /** Opens a link in an Agent answer */
    fun openAnswer(context: Context, window: WWindow?, url: String) {
        openRoute(context, window, url, answerRoute(url))
    }

    private fun openRoute(context: Context, window: WWindow?, url: String, route: AgentLinkRoute) {
        when (route) {
            AgentLinkRoute.UNSUPPORTED -> showUnsupportedLink(context)

            AgentLinkRoute.APP_SCREEN ->
                WalletCore.notifyEvent(WalletEvent.OpenUrl(url, source = DeeplinkOpenSource.AGENT))

            AgentLinkRoute.TELEGRAM -> openTelegram(context, window, url)

            AgentLinkRoute.EXTERNAL_SITE -> openExternalSite(context, window, url)

            AgentLinkRoute.CUSTOM_TAB -> CustomTabsBrowser.open(context, url)

            AgentLinkRoute.IN_APP_BROWSER -> openInAppBrowser(context, window, url)
        }
    }

    /** A news source: a screen of the app, Telegram, a page of X, an `http` page or an `https` page */
    fun newsSourceRoute(url: String): AgentLinkRoute = when {
        !isOpenable(url) -> AgentLinkRoute.UNSUPPORTED
        AgentTextLinks.isAppScreenLink(url) -> AgentLinkRoute.APP_SCREEN
        isTelegram(url) -> AgentLinkRoute.TELEGRAM
        AgentTextLinks.isExternalSiteLink(url) -> AgentLinkRoute.EXTERNAL_SITE
        url.startsWith("http:", ignoreCase = true) -> AgentLinkRoute.CUSTOM_TAB
        else -> AgentLinkRoute.IN_APP_BROWSER
    }

    /** A link in an answer: a screen of the app, Telegram, a page of X or an `https` page */
    fun answerRoute(url: String): AgentLinkRoute = when {
        !AgentTextLinks.isOpenable(url) -> AgentLinkRoute.UNSUPPORTED
        AgentTextLinks.isAppScreenLink(url) -> AgentLinkRoute.APP_SCREEN
        isTelegram(url) -> AgentLinkRoute.TELEGRAM
        AgentTextLinks.isExternalSiteLink(url) -> AgentLinkRoute.EXTERNAL_SITE
        else -> AgentLinkRoute.IN_APP_BROWSER
    }

    /**
     * Opens a Telegram link in Telegram. An `https` link that no app opens loads in the in-app browser; a `tg` link
     * shows "Unsupported link"
     */
    fun openTelegram(context: Context, window: WWindow?, url: String) {
        if (startView(context, window, url)) return
        if (url.startsWith("https:", ignoreCase = true)) {
            openInAppBrowserOrReport(context, window, url)
        } else {
            showUnsupportedLink(context)
        }
    }

    /**
     * Opens a link to X or its link shortener in the X app or the default browser, as the in-app browser stays blank
     * on X on iOS and these links behave the same on both platforms; loads it in the in-app browser when no app opens
     * it
     */
    fun openExternalSite(context: Context, window: WWindow?, url: String) {
        if (!startView(context, window, url)) openInAppBrowserOrReport(context, window, url)
    }

    private fun openInAppBrowserOrReport(context: Context, window: WWindow?, url: String) {
        if (window != null) openInAppBrowser(context, window, url) else showUnsupportedLink(context)
    }

    /** Opens `url` in the in-app browser; does nothing when the screen has no window */
    fun openInAppBrowser(context: Context, window: WWindow?, url: String) {
        val currentWindow = window ?: return
        val navigation = WNavigationController(currentWindow)
        navigation.setRoot(
            InAppBrowserVC(context, InAppBrowserConfig(url = url, injectDappConnect = false))
        )
        currentWindow.present(navigation)
    }

    /**
     * Starts an `ACTION_VIEW` of `url` with its scheme and host in lower case, as intent filters match them exactly,
     * from the app's context when the screen has no window. A web link is started as browsable
     */
    private fun startView(context: Context, window: WWindow?, url: String): Boolean {
        val parsed = Uri.parse(url).normalizeScheme()
        val authority = parsed.encodedAuthority
        val uri = if (parsed.isHierarchical && authority != null) {
            parsed.buildUpon().encodedAuthority(authority.lowercase()).build()
        } else {
            parsed
        }
        val intent = Intent(Intent.ACTION_VIEW, uri)
        if (uri.scheme == "http" ||
            uri.scheme == "https"
        ) {
            intent.addCategory(Intent.CATEGORY_BROWSABLE)
        }
        return try {
            if (window != null) {
                window.startActivity(intent)
            } else {
                if (context !is Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    fun isOpenable(url: String): Boolean {
        if (AgentTextLinks.isWebLink(url) || AgentTextLinks.isAppScreenLink(url)) return true
        if (url.any { it.isWhitespace() || it == '\\' || it.isISOControl() }) return false
        return runCatching {
            if (url.startsWith("http:", ignoreCase = true)) {
                val parsed = URL(url)
                !parsed.host.isNullOrEmpty() && parsed.userInfo == null
            } else {
                val parsed = URI(url)
                parsed.scheme.equals("tg", ignoreCase = true) &&
                    !parsed.host.isNullOrEmpty() && parsed.rawUserInfo == null
            }
        }.getOrDefault(false)
    }

    /** A `tg` link, or an `http` or `https` link to Telegram's web hosts, parsed as leniently as answer links are */
    fun isTelegram(url: String): Boolean = runCatching {
        if (url.startsWith("tg:", ignoreCase = true)) return@runCatching true
        val parsed = URL(url)
        (
            parsed.protocol.equals("https", ignoreCase = true) ||
                parsed.protocol.equals("http", ignoreCase = true)
            ) &&
            parsed.host.lowercase().removeSuffix(".") in
            setOf("t.me", "telegram.me", "telegram.dog")
    }.getOrDefault(false)

    fun showUnsupportedLink(context: Context) {
        Toast.makeText(
            context,
            LocaleController.getString("Unsupported link"),
            Toast.LENGTH_SHORT
        ).show()
    }
}
