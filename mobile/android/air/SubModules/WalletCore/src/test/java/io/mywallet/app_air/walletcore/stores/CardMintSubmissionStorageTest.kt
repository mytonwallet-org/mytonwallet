package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletcontext.globalStorage.IGlobalStorageProvider
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import java.lang.reflect.Proxy
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

// Catches Air and Classic keeping the earlier cards and refunds of a mint apart in the account state they share, so
// that switching between them within the mint's 24 hours lets an earlier refund end the new mint
class CardMintSubmissionStorageTest {
    private val written = mutableMapOf<String, Any?>()
    private val removed = mutableListOf<String>()

    // As Classic caches a pending mint
    private val classicAccountState = JSONObject(
        """{"cardMintSubmittedAt":1000000,"cardMintPriorResultIds":["refund","earlier-payment"]}"""
    )

    @Before
    fun initializeStorage() {
        val storage = Proxy.newProxyInstance(
            IGlobalStorageProvider::class.java.classLoader,
            arrayOf(IGlobalStorageProvider::class.java)
        ) { _, method, args ->
            when (method.name) {
                "contains" -> false

                "keysIn" -> emptyArray<String>()

                "getDict" -> classicAccountState.takeIf { args!![0] == "byAccountId.account" }

                "set" -> {
                    when (val target = args?.firstOrNull()) {
                        is String -> written[target] = args[1]
                        is Map<*, *> -> written.putAll(target.mapKeys { it.key as String })
                    }
                    null
                }

                "remove" -> {
                    (args?.firstOrNull() as? Array<*>)?.forEach { removed += it as String }
                    null
                }

                else -> null
            }
        } as IGlobalStorageProvider
        WGlobalStorage.init(storage)
        written.clear()
        removed.clear()
    }

    @Test
    fun readsAndWritesThePriorResultsAsClassicKeepsThem() {
        assertEquals(1_000_000L, WGlobalStorage.getCardMintSubmittedAt("account"))
        assertEquals(
            setOf("refund", "earlier-payment"),
            WGlobalStorage.getCardMintPriorResultIds("account")
        )

        WGlobalStorage.setCardMintSubmission("account", 2_000_000, listOf("card", "payment"))
        assertEquals(
            listOf("card", "payment"),
            (written["byAccountId.account.cardMintPriorResultIds"] as JSONArray).let { ids ->
                (0 until ids.length()).map(ids::getString)
            }
        )

        WGlobalStorage.setCardMintSubmission("account", null, emptyList())
        assertEquals(
            listOf(
                "byAccountId.account.cardMintSubmittedAt",
                "byAccountId.account.cardMintPriorResultIds"
            ),
            removed
        )
    }
}
