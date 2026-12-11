package io.mywallet.app_air.uiagent.viewControllers.news

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AgentNewsSourceLinksTest {
    @Test
    fun rejectsWalletActionsAndUnsafeSourceUrls() {
        listOf(
            "mtw://transfer?address=UQ123&amount=100",
            "mtw://futures/open/hyperliquid%3Ahl%3AETH?side=short",
            "ton://transfer/UQ123?amount=100",
            "mtw://swap?from=TON&to=USDT",
            "javascript:transfer()",
            "https://user:password@news.example/story",
            "http://user:password@news.example/story",
            "http:///transfer?address=UQ123",
            "https://news.example\\@wallet.example/transfer"
        ).forEach { assertFalse(it, AgentNewsSourceLinks.isOpenable(it)) }

        assertTrue(AgentNewsSourceLinks.isOpenable("https://news.example/story"))
        assertTrue(AgentNewsSourceLinks.isOpenable("http://news.example/story"))
        assertTrue(AgentNewsSourceLinks.isOpenable("tg://resolve?domain=mypulse"))
    }

    @Test
    fun opensPagesOfXInTheSystem() {
        listOf(
            "https://redirect.x.com/",
            "https://x.com/ton_blockchain/status/123?s=20",
            "https://X.COM/ton_blockchain/status/123",
            "https://x.com./ton_blockchain/status/123",
            "https://twitter.com/ton_blockchain/status/123",
            "https://t.co/abc123"
        ).forEach {
            assertEquals(it, AgentLinkRoute.EXTERNAL_SITE, AgentNewsSourceLinks.answerRoute(it))
            assertEquals(it, AgentLinkRoute.EXTERNAL_SITE, AgentNewsSourceLinks.newsSourceRoute(it))
        }
        assertEquals(
            AgentLinkRoute.EXTERNAL_SITE,
            AgentNewsSourceLinks.newsSourceRoute(
                "http://mobile.twitter.com/ton_blockchain/status/123"
            )
        )

        listOf(
            "https://notx.com/article",
            "https://x.com.example.com/article",
            "https://twitter.com.example.com/article",
            "https://example.com/article?source=https://x.com"
        ).forEach {
            assertEquals(it, AgentLinkRoute.IN_APP_BROWSER, AgentNewsSourceLinks.answerRoute(it))
            assertEquals(
                it,
                AgentLinkRoute.IN_APP_BROWSER,
                AgentNewsSourceLinks.newsSourceRoute(it)
            )
        }
        assertEquals(
            AgentLinkRoute.CUSTOM_TAB,
            AgentNewsSourceLinks.newsSourceRoute("http://news.example/story")
        )
        assertEquals(
            AgentLinkRoute.UNSUPPORTED,
            AgentNewsSourceLinks.answerRoute("ftp://x.com/article")
        )
        assertEquals(
            AgentLinkRoute.UNSUPPORTED,
            AgentNewsSourceLinks.newsSourceRoute("twitter://status?id=123")
        )
    }

    @Test
    fun opensTelegramFromAnswersAndSources() {
        assertEquals(
            AgentLinkRoute.TELEGRAM,
            AgentNewsSourceLinks.answerRoute("https://t.me/mywallet")
        )
        assertEquals(
            AgentLinkRoute.TELEGRAM,
            AgentNewsSourceLinks.newsSourceRoute("https://t.me/mywallet")
        )
        assertEquals(
            AgentLinkRoute.TELEGRAM,
            AgentNewsSourceLinks.newsSourceRoute("tg://resolve?domain=mypulse")
        )
        assertEquals(
            AgentLinkRoute.TELEGRAM,
            AgentNewsSourceLinks.answerRoute(
                "https://t.me/share/url?url=https://mywallet.io&text=a|b"
            )
        )
        assertEquals(
            AgentLinkRoute.IN_APP_BROWSER,
            AgentNewsSourceLinks.answerRoute("https://t.me.example.com/mywallet")
        )
        assertEquals(
            AgentLinkRoute.UNSUPPORTED,
            AgentNewsSourceLinks.newsSourceRoute("javascript:transfer()")
        )
    }
}
