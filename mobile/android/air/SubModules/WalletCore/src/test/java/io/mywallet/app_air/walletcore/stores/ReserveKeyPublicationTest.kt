package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletcontext.globalStorage.IGlobalStorageProvider
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import java.lang.reflect.Proxy
import org.junit.Assert.assertEquals
import org.junit.Test

class ReserveKeyPublicationTest {
    @Test
    fun onlyTheLastCheckOfAnUnsentDraftCanConfirmADifferentBody() {
        val stored = mutableMapOf<String, Any?>()
        val storage = Proxy.newProxyInstance(
            IGlobalStorageProvider::class.java.classLoader,
            arrayOf(IGlobalStorageProvider::class.java)
        ) { _, method, args ->
            when (method.name) {
                "contains" -> false

                "keysIn" -> emptyArray<String>()

                "getDict" -> stored[args!![0] as String]

                "set" -> {
                    stored[args!![0] as String] = args[1]
                    null
                }

                else -> null
            }
        } as IGlobalStorageProvider
        WGlobalStorage.init(storage)

        with(WGlobalStorage) {
            rememberReserveKeyRegistration("id", "wallet", "indexed", null)
            rememberReserveKeyRegistration("id", "wallet", "legacy", "tx")
            rememberReserveKeyRegistration("id", "wallet", "legacy", "tx", "previous")
            rememberReserveKeyRegistration("id", "other", "legacy", "tx", "indexed")
            assertEquals(WGlobalStorage.ReserveKeyStatus.NOT_PREPARED, getReserveKeyStatus("id"))

            rememberReserveKeyRegistration("id", "wallet", "legacy", "tx", "indexed")
            assertEquals(WGlobalStorage.ReserveKeyStatus.READY, getReserveKeyStatus("id"))
            assertEquals("legacy", getReserveKeyRegistration("id")?.getString("bodyHash"))
            assertEquals("tx", getReserveKeyRegistration("id")?.getString("txHash"))

            rememberReserveKeyRegistration("sent", "wallet", "indexed", null)
            markReserveKeySubmitted("sent", "indexed")
            rememberReserveKeyRegistration("sent", "wallet", "legacy", "tx", "indexed")
            assertEquals(WGlobalStorage.ReserveKeyStatus.PENDING, getReserveKeyStatus("sent"))
        }
    }
}
