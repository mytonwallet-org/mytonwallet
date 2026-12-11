package io.mywallet.app_air.walletcore.moshi

import io.mywallet.app_air.walletcore.moshi.api.ApiTokenUpdateKind
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import org.junit.Assert.assertEquals
import org.junit.Test

class ApiUpdateTokensTest {
    @Test
    fun `decodes SDK entry price separately from market price`() {
        val json = """
            {
              "tokenId": "ton:test", "name": "Tether USD", "symbol": "USDT", "decimals": 6,
              "chain": "ton", "priceUsd": 0.999, "priceUsdForTrade": 1, "percentChange24h": 0
            }
        """.trimIndent()
        val typed =
            checkNotNull(MoshiBuilder.build().adapter(ApiTokenWithPrice::class.java).fromJson(json))

        assertEquals(0.999, typed.priceUsd)
        assertEquals(1.0, typed.priceUsdForTrade)
    }

    @Test
    fun `decodes partial kind and models removals`() {
        val kind =
            MoshiBuilder
                .build()
                .adapter(ApiTokenUpdateKind::class.java)
                .fromJson("\"partial\"")
        val update = ApiUpdate.ApiUpdateTokens(
            kind = checkNotNull(kind),
            tokens = emptyMap(),
            removedTokenIds = listOf("removed")
        )

        assertEquals(ApiTokenUpdateKind.PARTIAL, update.kind)
        assertEquals(listOf("removed"), update.removedTokenIds)
    }
}
