package io.mywallet.app_air.uiinappbrowser

import android.net.Uri
import androidx.core.net.toUri
import io.mywallet.app_air.walletcontext.DeeplinkOpenSource
import io.mywallet.app_air.walletcontext.helpers.InAppBrowserDeeplinkHelpers
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchainExplorer
import java.net.URI

internal fun inAppBrowserTabMatchesUrl(
    currentUrl: String,
    requestedUrl: String,
    isKnownDapp: Boolean
): Boolean {
    val current = currentUrl.toUri().buildUpon().fragment(null).build()
    val requested = requestedUrl.toUri().buildUpon().fragment(null).build()
    if (current == requested) return true
    if (!isKnownDapp || !current.isWebUrl || !requested.isWebUrl ||
        MBlockchainExplorer.isExplorerUrl(requested)
    ) {
        return false
    }
    return current.scheme.equals(requested.scheme, ignoreCase = true) &&
        current.host.equals(requested.host, ignoreCase = true) &&
        current.port == requested.port
}

private val Uri.isWebUrl get() = scheme?.lowercase().let { it == "http" || it == "https" }

internal enum class InAppBrowserUrlRoutingDecision {
    ALLOW_WEB_VIEW,
    CONSUME,
    OPEN_DIAL_INTENT,
    OPEN_SMS_INTENT,
    OPEN_SYSTEM_VIEW_INTENT,

    /** An `intent:` link, which opens its app or, without one, its `browser_fallback_url` */
    OPEN_INTENT_URI,

    /** A supported app link that the web view cannot show */
    OPEN_APP_INTENT;

    companion object {
        fun resolve(
            url: String,
            mayOpenApp: Boolean,
            handleDeeplink: (String, DeeplinkOpenSource) -> Boolean
        ): InAppBrowserUrlRoutingDecision {
            val scheme = extractUrlScheme(url) ?: return ALLOW_WEB_VIEW

            val appRouting = if (scheme == "intent") OPEN_INTENT_URI else externalAppRouting(scheme)
            if (appRouting != null) return if (mayOpenApp) appRouting else CONSUME

            return when (scheme) {
                "http" -> CONSUME
                "https" -> ALLOW_WEB_VIEW
                else -> resolveCustomSchemeRouting(url, handleDeeplink)
            }
        }

        private fun externalAppRouting(scheme: String?): InAppBrowserUrlRoutingDecision? =
            when (scheme) {
                "tel" -> OPEN_DIAL_INTENT
                "sms" -> OPEN_SMS_INTENT
                "geo", "mailto", "market", "tg" -> OPEN_SYSTEM_VIEW_INTENT
                "twitter" -> OPEN_APP_INTENT
                else -> null
            }

        fun allowsIntentTarget(scheme: String?, packageName: String?): Boolean =
            externalAppRouting(scheme?.lowercase()) != null ||
                (scheme.equals("https", ignoreCase = true) && packageName == "com.twitter.android")

        private fun resolveCustomSchemeRouting(
            url: String,
            handleDeeplink: (String, DeeplinkOpenSource) -> Boolean
        ): InAppBrowserUrlRoutingDecision {
            if (InAppBrowserDeeplinkHelpers.checkIsInAppBrowserOfframpSelfDeeplink(url)) {
                return CONSUME
            }

            val isHandled = handleDeeplink(url, DeeplinkOpenSource.IN_APP_BROWSER)
            if (isHandled) {
                return CONSUME
            }

            val scheme = extractUrlScheme(url)
            return if (scheme in webViewDocumentSchemes) ALLOW_WEB_VIEW else CONSUME
        }

        /** The documents a page may show without a server */
        private val webViewDocumentSchemes = setOf("about", "data", "blob", "javascript", "file")

        fun intentBrowserFallbackUrl(fallback: String?): String? {
            if (fallback == null) return null
            val uri = runCatching { URI(fallback) }.getOrNull() ?: return null
            return fallback.takeIf {
                uri.scheme.equals("https", ignoreCase = true) && !uri.host.isNullOrEmpty() &&
                    uri.rawUserInfo == null
            }
        }

        private fun extractUrlScheme(url: String): String? {
            val schemeEndIndex = url.indexOf(':')
            if (schemeEndIndex <= 0) {
                return null
            }

            return url.substring(0, schemeEndIndex).lowercase()
        }
    }
}
