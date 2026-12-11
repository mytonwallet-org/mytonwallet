package io.mywallet.app_air.walletcontext.globalStorage

import java.lang.reflect.Proxy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class HistoryEndReachedTest {
    private val written = mutableMapOf<String, Any?>()

    @Before
    fun initializeRecordingStorage() {
        val storage = Proxy.newProxyInstance(
            IGlobalStorageProvider::class.java.classLoader,
            arrayOf(IGlobalStorageProvider::class.java)
        ) { _, method, args ->
            when (method.name) {
                "contains" -> false

                "keysIn" -> emptyArray<String>()

                "set" -> {
                    when (val target = args?.firstOrNull()) {
                        is String -> written[target] = args[1]
                        is Map<*, *> -> written.putAll(target.mapKeys { it.key as String })
                    }
                    null
                }

                // An earlier version stored the token verdict here; it must no longer be read.
                "getBool" -> (args?.firstOrNull() as? String)?.let {
                    if (it.contains(".isHistoryEndReachedByTokenId.")) true else null
                }

                "getInt", "getString", "getDict", "getArray",
                "incrementDoNotSynchronize", "decrementDoNotSynchronize",
                "setEmptyObject", "setEmptyObjects", "remove" -> null

                else -> error("Unexpected wallet storage call: ${method.name}")
            }
        } as IGlobalStorageProvider
        WGlobalStorage.init(storage)
        WGlobalStorage.clearTokenHistoryEndReached()
        written.clear()
    }

    @Test
    fun ignoresATokenVerdictAnEarlierVersionStored() {
        assertFalse(WGlobalStorage.isHistoryEndReached("account", "ton:native"))
    }

    @Test
    fun keepsATokenVerdictOutOfTheStoredState() {
        WGlobalStorage.setIsHistoryEndReached("account", "ton:native", true)

        assertTrue(WGlobalStorage.isHistoryEndReached("account", "ton:native"))
        assertEquals(emptyMap<String, Any?>(), written)
    }

    @Test
    fun forgetsTokenVerdictsWhenTheCacheIsCleared() {
        WGlobalStorage.setIsHistoryEndReached("account", "ton:native", true)

        WGlobalStorage.clearDownloadedData()

        assertFalse(WGlobalStorage.isHistoryEndReached("account", "ton:native"))
    }

    @Test
    fun forgetsTheVerdictsOfARemovedAccount() {
        WGlobalStorage.setIsHistoryEndReached("account", "ton:native", true)
        WGlobalStorage.setIsHistoryEndReached("other", "ton:native", true)

        WGlobalStorage.clearTokenHistoryEndReached("account")

        assertFalse(WGlobalStorage.isHistoryEndReached("account", "ton:native"))
        assertTrue(WGlobalStorage.isHistoryEndReached("other", "ton:native"))
    }

    @Test
    fun keepsTheVerdictPerAccountAndToken() {
        WGlobalStorage.setIsHistoryEndReached("account", "ton:native", true)

        assertFalse(WGlobalStorage.isHistoryEndReached("other", "ton:native"))
        assertFalse(WGlobalStorage.isHistoryEndReached("account", "tron:native"))
    }

    @Test
    fun storesTheMainHistoryVerdict() {
        WGlobalStorage.setIsHistoryEndReached("account", null, true)

        assertEquals(
            mapOf("byAccountId.account.activities.isMainHistoryEndReached" to true),
            written
        )
    }
}
