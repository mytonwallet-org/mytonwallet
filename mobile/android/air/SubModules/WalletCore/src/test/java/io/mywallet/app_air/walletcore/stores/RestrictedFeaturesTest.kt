package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletbasecontext.models.MBaseCurrency
import io.mywallet.app_air.walletcore.moshi.MoshiBuilder
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RestrictedFeaturesTest {
    @After
    fun resetConfig() {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig())
    }

    @Test
    fun listHidesEachFeatureByItsNameAndIgnoresTheOldFlag() {
        ConfigStore.init(
            ApiUpdate.ApiUpdateConfig(
                isLimited = true,
                restrictedFeatures = listOf("dexSwap", "offRamp")
            )
        )

        assertEquals(
            setOf(RestrictedFeature.DEX_SWAP, RestrictedFeature.OFF_RAMP),
            RestrictedFeature.entries.filter(ConfigStore::isRestricted).toSet()
        )
    }

    @Test
    fun withoutAListTheLimitedFlagHidesEveryFeature() {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(isLimited = true))

        assertEquals(
            RestrictedFeature.entries.toSet(),
            RestrictedFeature.entries.filter(ConfigStore::isRestricted).toSet()
        )
        assertTrue(ConfigStore.shouldRestrictSwaps)
        assertTrue(ConfigStore.shouldRestrictOnRamp)
    }

    @Test
    fun withoutAListTheSwapAndOnRampFlagDecidesSwapsAndBuying() {
        ConfigStore.init(
            ApiUpdate.ApiUpdateConfig(isLimited = true, isSwapAndOnRampLimited = false)
        )
        assertEquals(
            setOf(
                RestrictedFeature.OFF_RAMP,
                RestrictedFeature.NFT_PURCHASE,
                RestrictedFeature.EXPLORE_SITES
            ),
            RestrictedFeature.entries.filter(ConfigStore::isRestricted).toSet()
        )

        ConfigStore.init(
            ApiUpdate.ApiUpdateConfig(isLimited = false, isSwapAndOnRampLimited = true)
        )
        assertEquals(
            setOf(
                RestrictedFeature.DEX_SWAP,
                RestrictedFeature.CROSS_CHAIN_SWAP,
                RestrictedFeature.CEX_SWAP,
                RestrictedFeature.CARD_ON_RAMP,
                RestrictedFeature.RUB_ON_RAMP
            ),
            RestrictedFeature.entries.filter(ConfigStore::isRestricted).toSet()
        )
    }

    @Test
    fun swapAndOnRampFlagOfAnotherTypeReadsAsAbsent() {
        val adapter = MoshiBuilder.build().adapter(ApiUpdate.ApiUpdateConfig::class.java)
        ConfigStore.init(
            adapter.fromJson("""{"isLimited": true, "isSwapAndOnRampLimited": "no"}""")!!
        )

        assertTrue(ConfigStore.isRestricted(RestrictedFeature.DEX_SWAP))
    }

    @Test
    fun swapEntryStaysWhileAnyKindOfSwapIsOpen() {
        ConfigStore.init(
            ApiUpdate.ApiUpdateConfig(restrictedFeatures = listOf("dexSwap", "cexSwap"))
        )
        assertFalse(ConfigStore.shouldRestrictSwaps)

        ConfigStore.init(
            ApiUpdate.ApiUpdateConfig(
                restrictedFeatures = listOf("dexSwap", "crossChainSwap", "cexSwap")
            )
        )
        assertTrue(ConfigStore.shouldRestrictSwaps)
    }

    @Test
    fun buyEntryStaysWhileCardOrRublesAreOpen() {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(restrictedFeatures = listOf("cardOnRamp")))
        assertFalse(ConfigStore.shouldRestrictOnRamp)
        assertEquals(listOf(MBaseCurrency.RUB), OnRampCurrencyPolicy.supportedCurrencies("ton"))

        ConfigStore.init(ApiUpdate.ApiUpdateConfig(restrictedFeatures = listOf("rubOnRamp")))
        assertFalse(ConfigStore.shouldRestrictOnRamp)
        assertEquals(
            listOf(MBaseCurrency.USD, MBaseCurrency.EUR),
            OnRampCurrencyPolicy.supportedCurrencies("ton")
        )

        ConfigStore.init(
            ApiUpdate.ApiUpdateConfig(restrictedFeatures = listOf("cardOnRamp", "rubOnRamp"))
        )
        assertTrue(ConfigStore.shouldRestrictOnRamp)
        assertEquals(emptyList<MBaseCurrency>(), OnRampCurrencyPolicy.supportedCurrencies("ton"))
    }

    @Test
    fun unknownNamesAreIgnored() {
        ConfigStore.init(
            ApiUpdate.ApiUpdateConfig(restrictedFeatures = listOf("teleport", "nftPurchase"))
        )

        assertEquals(
            listOf(RestrictedFeature.NFT_PURCHASE),
            RestrictedFeature.entries.filter(ConfigStore::isRestricted)
        )
    }

    @Test
    fun listOfAnotherTypeReadsAsAbsent() {
        val adapter = MoshiBuilder.build().adapter(ApiUpdate.ApiUpdateConfig::class.java)
        for (list in listOf("\"dexSwap\"", "[1, \"dexSwap\"]", "{\"dexSwap\": true}")) {
            ConfigStore.init(
                adapter.fromJson(
                    """{"isLimited": true, "isSwapAndOnRampLimited": false, "restrictedFeatures": $list}"""
                )!!
            )

            assertTrue(list, ConfigStore.isRestricted(RestrictedFeature.EXPLORE_SITES))
            assertFalse(list, ConfigStore.isRestricted(RestrictedFeature.DEX_SWAP))
        }
    }
}
