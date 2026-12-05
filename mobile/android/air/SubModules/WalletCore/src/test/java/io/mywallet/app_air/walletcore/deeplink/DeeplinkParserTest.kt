package io.mywallet.app_air.walletcore.deeplink

import android.content.Intent
import io.mywallet.app_air.walletcore.helpers.ExplorerHelpers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DeeplinkParserTest {
    @Test
    fun buildsNewsShareLinksWithTheFeedLocale() {
        for ((locale, language) in listOf(
            "ru" to "ru",
            "en" to "en",
            "ru-RU" to "ru",
            "de" to "en"
        )) {
            val url = ExplorerHelpers.buildAgentNewsShareUrl(42, locale)
            assertEquals("https://my.tt/agent?news=42&lang=$language&utm_source=pulse_share", url)
        }
        assertEquals(
            "https://my.tt/agent?news=307&lang=en&utm_source=pulse_share",
            ExplorerHelpers.buildAgentNewsShareUrl(307, "en")
        )
    }

    @Test
    fun parsesAgentPushNewsAndDigestParametersAndFallsBackForInvalidValues() {
        val digestId = "ru:2026-11-08T18:00:00.000Z"
        assertEquals(
            Deeplink.Agent(null, newsEventId = 42),
            DeeplinkParser.parseAgentLink("42", null)
        )
        assertEquals(
            Deeplink.Agent(null, newsEventId = 307),
            DeeplinkParser.parseAgentLink("307", null)
        )
        assertEquals(
            Deeplink.Agent(null, digestId = digestId),
            DeeplinkParser.parseAgentLink(null, digestId)
        )
        for (news in listOf("", "abc", "-1", "0", "999999999999")) {
            assertEquals(Deeplink.Agent(null), DeeplinkParser.parseAgentLink(news, null))
        }
        for (digest in listOf("", " ", "x".repeat(65), "$digestId\n")) {
            assertEquals(Deeplink.Agent(null), DeeplinkParser.parseAgentLink(null, digest))
        }
        assertEquals(Deeplink.Agent(null), DeeplinkParser.parseAgentLink("42", digestId))
        assertEquals(Deeplink.Agent(null), DeeplinkParser.parseAgentLink(null, null))
    }

    @Test
    fun keepsPlusSignsOfTransactionHashes() {
        val hash = "bFpZrHm3NoYBgj66v+6Hrj7TW1hFEWY/26FYi/2UyCo="
        val splitAtSlashes = listOf("bFpZrHm3NoYBgj66v+6Hrj7TW1hFEWY", "26FYi", "2UyCo=")
        val encodedTwice = "bFpZrHm3NoYBgj66v%2B6Hrj7TW1hFEWY%2F26FYi%2F2UyCo%3D"
        assertEquals(hash, DeeplinkParser.parseTransactionId(listOf(hash)))
        assertEquals(hash, DeeplinkParser.parseTransactionId(splitAtSlashes))
        assertEquals(hash, DeeplinkParser.parseTransactionId(listOf(encodedTwice)))
        assertEquals("abc+def=", DeeplinkParser.parseTransactionId(listOf("abc+def%3D")))
        val base64Url = "bFpZrHm3NoYBgj66v-6Hrj7TW1hFEWY_26FYi_2UyCo="
        for (id in listOf(base64Url, "0x5f3a", "100%zz")) {
            assertEquals(id, DeeplinkParser.parseTransactionId(listOf(id)))
        }
    }

    @Test
    fun detectsWalletConnectSessionRequestIdentity() {
        assertTrue(
            DeeplinkParser.isWalletConnectSessionRequest(setOf("requestId", "sessionTopic"))
        )
        assertTrue(
            DeeplinkParser.isWalletConnectSessionRequest(setOf("topic", "wc_ev"))
        )
        assertTrue(
            DeeplinkParser.isWalletConnectSessionRequest(setOf("topic", "message"))
        )
    }

    @Test
    fun rejectsIncompleteWalletConnectSessionRequestIdentity() {
        assertFalse(DeeplinkParser.isWalletConnectSessionRequest(setOf("requestId")))
        assertFalse(DeeplinkParser.isWalletConnectSessionRequest(setOf("sessionTopic")))
        assertFalse(DeeplinkParser.isWalletConnectSessionRequest(setOf("topic")))
        assertFalse(DeeplinkParser.isWalletConnectSessionRequest(setOf("message")))
        assertFalse(DeeplinkParser.isWalletConnectSessionRequest(setOf("uri")))
    }

    @Test
    fun preservesReceiveChain() {
        assertEquals("tron", DeeplinkParser.receiveDeeplink("tron")?.chain)
        assertNull(DeeplinkParser.receiveDeeplink(""))
    }

    @Test
    fun recognizesMintCardCommands() {
        assertTrue(DeeplinkParser.mintCardDeeplink("nft-card") is Deeplink.MintCard)
        assertTrue(DeeplinkParser.mintCardDeeplink("mint") is Deeplink.MintCard)
        assertNull(DeeplinkParser.mintCardDeeplink("card"))
    }

    @Test
    fun parsesNotificationExtrasOnlyWhenAllowed() {
        val extras = mapOf("action" to "openUrl", "url" to "https://evil.example")

        assertNull(
            DeeplinkParser.parseLaunch(
                null,
                allowExtras = false,
                sdkInt = 30,
                getExtra = extras::get
            )
        )
        val deeplink =
            DeeplinkParser.parseLaunch(
                null,
                allowExtras = true,
                sdkInt = 30,
                getExtra = extras::get
            )
        assertEquals(
            "https://evil.example",
            (deeplink as? Deeplink.NotificationUrl)?.config?.url
        )
    }

    @Test
    fun opensTheChatOfAPushOfSupportsReply() {
        val extras = mapOf("type" to "agentSupportReply", "threadId" to "thread-1")

        assertEquals(
            Deeplink.Agent(accountAddress = null, threadId = "thread-1"),
            DeeplinkParser.parseLaunch(
                null,
                allowExtras = true,
                sdkInt = 30,
                getExtra = extras::get
            )
        )
        assertNull(
            DeeplinkParser.parseLaunch(null, allowExtras = true, sdkInt = 30) {
                if (it == "type") "agentSupportReply" else null
            }
        )
    }

    @Test
    fun injectsNotificationDappBridgeOnlyFromAndroid11() {
        val extras = mapOf("action" to "openUrl", "url" to "https://evil.example")
        fun config(sdkInt: Int) = (
            DeeplinkParser.parseLaunch(null, allowExtras = true, sdkInt, getExtra = extras::get)
                as Deeplink.NotificationUrl
            ).config

        assertFalse(config(24).injectDappConnect)
        assertFalse(config(29).injectDappConnect)
        assertTrue(config(30).injectDappConnect)
        assertTrue(config(36).injectDappConnect)
    }

    @Test
    fun parsesDataDeeplinkRegardlessOfExtrasTrust() {
        val dataDeeplink = Deeplink.Portfolio(accountAddress = null)
        val extras = mapOf("action" to "openUrl", "url" to "https://evil.example")

        for (allowExtras in listOf(false, true)) {
            assertEquals(
                dataDeeplink,
                DeeplinkParser.parseLaunch(
                    dataDeeplink,
                    allowExtras,
                    sdkInt = 30,
                    getExtra = extras::get
                )
            )
        }
    }

    @Test
    fun trustsOnlyOwnPackageReferrer() {
        val packageName = "org.mytonwallet.app"
        fun isOwn(referrer: String?) = LaunchSender.isOwnPackage({}, { referrer }, packageName)

        assertTrue(isOwn("android-app://$packageName"))
        assertFalse(isOwn("android-app://$packageName.evil"))
        assertFalse(isOwn("android-app://com.evil"))
        assertFalse(isOwn("https://$packageName"))
        assertFalse(isOwn(null))
    }

    @Test
    fun ignoresSenderSuppliedReferrerExtras() {
        val packageName = "org.mytonwallet.app"

        for (key in listOf(Intent.EXTRA_REFERRER, Intent.EXTRA_REFERRER_NAME)) {
            val extras = mutableMapOf(key to "android-app://$packageName")
            // Reads in the order of `Activity.getReferrer`: the extras, then the system's record
            val readReferrer = {
                extras[Intent.EXTRA_REFERRER]
                    ?: extras[Intent.EXTRA_REFERRER_NAME]
                    ?: "android-app://com.evil"
            }

            val isOwn = LaunchSender.isOwnPackage(
                removeExtra = { extras.remove(it) },
                readReferrer = readReferrer,
                packageName = packageName
            )

            assertFalse(key, isOwn)
        }
    }

    @Test
    fun stakeLinksResolveLegacyAssetIdsBeforeComparingThem() {
        val aliases = mapOf("toncoin" to "ton:native")
        val resolve = { id: String -> aliases[id] ?: id }
        assertEquals(
            Deeplink.Stake(null, tokenId = "ton:native", amount = "10"),
            DeeplinkParser.parseStakeLink("toncoin", null, "10", resolve)
        )
        assertEquals(
            Deeplink.Stake(null, tokenId = "ton:native"),
            DeeplinkParser.parseStakeLink("toncoin", "ton:native", null, resolve)
        )
        assertNull(DeeplinkParser.parseStakeLink("toncoin", "tron:native", null, resolve))
        assertNull(DeeplinkParser.parseStakeLink("", null, null, resolve))
        assertNull(DeeplinkParser.parseStakeLink(null, null, "10", resolve))
    }

    @Test
    fun stakeLinkParsedBeforeTheMigrationResolvesItsLegacyIdWhenHandled() {
        val beforeMigration = DeeplinkParser.parseStakeLink("toncoin", null, "10") { it }!!
        val aliases = mapOf("toncoin" to "ton:native")

        assertEquals("ton:native", beforeMigration.resolvedTokenId { aliases[it] ?: it })
    }

    @Test
    fun e2eScanResultLinkPassesItsDataInDebugBuildsFromOutsideTheAppOnly() {
        val data = "ton://transfer/UQAzNQFFJClTGi0KWNd1KMU1ro0vlNh6vGq3_BFuo3F6_h0l?amount=1"
        fun parse(text: String?, isDebug: Boolean, isUniversalLink: Boolean) =
            DeeplinkParser.parseE2EScanResultLink(text, isDebug, isUniversalLink)

        assertEquals(Deeplink.E2EScanResult(null, data), parse(data, true, false))
        assertNull(parse(data, isDebug = false, isUniversalLink = false))
        assertNull(parse(data, isDebug = true, isUniversalLink = true))
        assertNull(parse("", isDebug = true, isUniversalLink = false))
        assertNull(parse(null, isDebug = true, isUniversalLink = false))
    }
}
