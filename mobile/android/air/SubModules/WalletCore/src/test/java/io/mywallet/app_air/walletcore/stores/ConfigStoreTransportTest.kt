package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletcontext.globalStorage.IGlobalStorageProvider
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import java.lang.reflect.Proxy
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class ConfigStoreTransportTest {
    private val stored = mutableMapOf<String, Any?>()

    @Before
    fun initializeStorage() {
        val storage = Proxy.newProxyInstance(
            IGlobalStorageProvider::class.java.classLoader,
            arrayOf(IGlobalStorageProvider::class.java)
        ) { _, method, args ->
            when (method.name) {
                "contains" -> false

                "keysIn" -> emptyArray<String>()

                "set" -> {
                    stored[args!![0] as String] = args[1]
                    null
                }

                "getBool" -> stored[args!![0] as String] as? Boolean

                "remove" -> {
                    stored.remove(args!![0] as String)
                    null
                }

                else -> null
            }
        } as IGlobalStorageProvider
        WGlobalStorage.init(storage)
    }

    @Test
    fun keepsNoChoiceTheSdkCouldNotSwitchTo() = runBlocking {
        WGlobalStorage.setConfigIsTransportEnabled(true)

        val result = ConfigStore.setIsTransportEnabledOverride(false) {
            throw JSWebViewBridge.ApiError(
                "setIsTransportEnabled",
                null,
                MBridgeError.Type.BRIDGE_INTERRUPTED
            )
        }

        assertTrue(result.isFailure)
        assertNull(WGlobalStorage.getIsTransportEnabledOverride())
        assertEquals(true, ConfigStore.isTransportEnabled)
    }

    @Test
    fun keepsTheChoiceOnceTheSdkSwitched() = runBlocking {
        val switchedTo = mutableListOf<Boolean>()

        ConfigStore.setIsTransportEnabledOverride(true) { switchedTo.add(it) }

        assertEquals(listOf(true), switchedTo)
        assertEquals(true, WGlobalStorage.getIsTransportEnabledOverride())
    }

    @Test
    fun isOffUntilAConfigTurnsItOn() {
        assertEquals(false, ConfigStore.isTransportEnabled)
    }

    @Test
    fun keepsTheTransportOffWhenAConfigSaysNothingOfIt() {
        WGlobalStorage.setConfigIsTransportEnabled(false)
        val toldSdk = mutableListOf<Boolean>()

        ConfigStore.applyTransportConfig(ApiUpdate.ApiUpdateConfig()) { toldSdk.add(it) }

        assertEquals(false, ConfigStore.isTransportEnabled)
        assertEquals(false, WGlobalStorage.getConfigIsTransportEnabled())
        assertEquals(listOf(false), toldSdk)
    }
}
