package io.mywallet.app_air.uiinappbrowser

import io.mywallet.app_air.walletcontext.DeeplinkOpenSource
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class InAppBrowserUrlRoutingContractTest {
    @Test
    fun browserWalletOfframpDeeplinksAreConsumedBeforeDelegate() {
        val handledSources = mutableListOf<String>()

        val mwDecision =
            resolveRouting("mtw://offramp?depositWalletAddress=UQAddress") { _, source ->
                handledSources.add(source.toString())
                false
            }
        val gramDecision =
            resolveRouting("gramwallet://offramp?depositWalletAddress=UQAddress") { _, source ->
                handledSources.add(source.toString())
                false
            }

        assertEquals("CONSUME", mwDecision)
        assertEquals("CONSUME", gramDecision)
        assertEquals(emptyList<String>(), handledSources)
    }

    @Test
    fun browserCustomSchemeDeeplinksCarryInAppBrowserSource() {
        val handled = mutableListOf<Pair<String, String>>()
        val url = "ton://transfer/UQAddress?amount=1"

        val decision = resolveRouting(url) { deeplink, source ->
            handled.add(deeplink to source.toString())
            true
        }

        assertEquals("CONSUME", decision)
        assertEquals(listOf(url to "IN_APP_BROWSER"), handled)
    }

    @Test
    fun browserHttpIsConsumedAndHttpsStaysInWebView() {
        val httpDecision = resolveRouting("http://example.com") { _, _ ->
            throw AssertionError("Http navigation should not route as a deeplink")
        }
        val httpsDecision = resolveRouting("https://example.com") { _, _ ->
            throw AssertionError("Https navigation should not route as a deeplink")
        }

        assertEquals("CONSUME", httpDecision)
        assertEquals("ALLOW_WEB_VIEW", httpsDecision)
    }

    @Test
    fun browserSystemSchemesStaySystemIntentDecisions() {
        assertEquals(
            "OPEN_DIAL_INTENT",
            resolveRouting("tel:+123") { _, _ -> false }
        )
        assertEquals(
            "OPEN_SMS_INTENT",
            resolveRouting("sms:+123?body=test") { _, _ -> false }
        )
        assertEquals(
            "OPEN_SYSTEM_VIEW_INTENT",
            resolveRouting("mailto:test@example.com") { _, _ -> false }
        )
        assertEquals(
            "OPEN_SYSTEM_VIEW_INTENT",
            resolveRouting("geo:0,0") { _, _ -> false }
        )
    }

    @Test
    fun browserIntentLinksOpenTheirAppOrFallBackToHttpsOnly() {
        val url = "intent://x.com/i/status/1#Intent;scheme=https;package=com.twitter.android;" +
            "S.browser_fallback_url=https%3A%2F%2Fx.com%2Fi%2Fstatus%2F1;end"

        assertEquals("OPEN_INTENT_URI", resolveRouting(url) { _, _ -> false })
        assertEquals(
            true,
            InAppBrowserUrlRoutingDecision.allowsIntentTarget("https", "com.twitter.android")
        )
        assertEquals(false, InAppBrowserUrlRoutingDecision.allowsIntentTarget("https", "other.app"))
        assertEquals(
            false,
            InAppBrowserUrlRoutingDecision.allowsIntentTarget("content", "com.twitter.android")
        )
        val fallback = "https://x.com/i/status/1"
        assertEquals(fallback, InAppBrowserUrlRoutingDecision.intentBrowserFallbackUrl(fallback))
        listOf(
            null,
            "http://x.com",
            "javascript:alert(1)",
            "mtw://transfer",
            "https://user@x.com"
        ).forEach {
            assertNull(InAppBrowserUrlRoutingDecision.intentBrowserFallbackUrl(it))
        }
    }

    @Test
    fun browserOpensOnlySupportedAppLinksFromANativeNavigation() {
        assertEquals("OPEN_APP_INTENT", resolveRouting("twitter://status?id=1") { _, _ -> false })
        assertEquals("CONSUME", resolveRouting("x-safari-https://x.com") { _, _ -> false })
        listOf("twitter://status?id=1", "intent://x.com", "tg://resolve", "tel:123").forEach {
            assertEquals("CONSUME", resolveRouting(it, mayOpenApp = false) { _, _ -> false })
        }
        listOf("about:blank", "data:text/html,hi", "blob:https://example.com/1").forEach {
            assertEquals(it, "ALLOW_WEB_VIEW", resolveRouting(it) { _, _ -> false })
        }
    }

    private fun resolveRouting(
        url: String,
        mayOpenApp: Boolean = true,
        handleDeeplink: (String, DeeplinkOpenSource) -> Boolean
    ): String = InAppBrowserUrlRoutingDecision.resolve(url, mayOpenApp, handleDeeplink).toString()
}
