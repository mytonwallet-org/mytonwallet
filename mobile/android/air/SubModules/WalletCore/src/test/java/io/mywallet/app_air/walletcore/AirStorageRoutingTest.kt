package io.mywallet.app_air.walletcore

import org.junit.Assert.assertEquals
import org.junit.Test

class AirStorageRoutingTest {
    @Test
    fun walletKeysUseSecureStorage() {
        val keys = listOf(
            "accounts",
            "stateVersion",
            "currentAccountId",
            "installMetadata",
            "installAttribution",
            "langCode",
            "dapps",
            "dappMethods:lastAccountId",
            "windowId",
            "windowState",
            "isTonProxyEnabled",
            "isDeeplinkHookEnabled",
            "sseLastEventId",
            "sseDelivery"
        )

        keys.forEach {
            assertEquals(it, AirStorageRoute.SECURE, AirStorageRouting.routeOf(it))
        }
    }

    @Test
    fun sdkOnlyKeysUseSdkStorage() {
        listOf("agentMessages", "agentConversationId", "headlessBalanceSnapshots").forEach {
            assertEquals(it, AirStorageRoute.SDK, AirStorageRouting.routeOf(it))
        }
    }

    @Test
    fun clientIdentityKeysUseInstallationStorage() {
        listOf("clientId", "referrer").forEach {
            assertEquals(it, AirStorageRoute.INSTALLATION, AirStorageRouting.routeOf(it))
        }
    }

    @Test
    fun supportPushKeysOfTheNextIdentityUseInstallationStorage() {
        listOf("agentV2SupportPushToken", "agentV2SupportPushRegisteredToken").forEach {
            assertEquals(it, AirStorageRoute.INSTALLATION, AirStorageRouting.routeOf(it))
        }
        // A wallet clear removes this one, so the next identity registers the token again
        assertEquals(
            AirStorageRoute.SECURE,
            AirStorageRouting.routeOf("agentV2SupportPushConfirmedToken")
        )
    }

    @Test
    fun unknownKeysUseSecureStorage() {
        assertEquals(AirStorageRoute.SECURE, AirStorageRouting.routeOf("futureStorageKey"))
    }
}
