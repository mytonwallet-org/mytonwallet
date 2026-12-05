package io.mywallet.app_air.walletcore.moshi

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ApiTokenSearchTest {
    @Test
    fun matchesTokenLabel() {
        val token = testToken(label = "TRC-20")

        assertTrue(token.matchesSearch("trc"))
        assertTrue(token.matchesSearch("20"))
    }

    @Test
    fun matchesBlockchainTitle() {
        val token = testToken(chain = "bitcoin_cash", label = "BCH")

        assertTrue(token.matchesSearch("bitcoin cash"))
    }

    @Test
    fun matchesLocalizedNameInSwapAsset() {
        val token = MApiSwapAsset(
            name = "Tether USD",
            localizedName = "تتر",
            symbol = "USDT",
            chain = "ton",
            tokenId = "ton-usdt",
            decimals = 6
        )

        assertTrue(token.matchesSearch("تت"))
    }

    @Test
    fun keepsExistingNameSymbolAddressAndKeywordMatches() {
        val token = testToken(
            name = "Custom Coin",
            symbol = "CSTM",
            tokenAddress = "EQ_CUSTOM",
            keywords = listOf("alias")
        )

        assertTrue(token.matchesSearch("custom"))
        assertTrue(token.matchesSearch("cstm"))
        assertTrue(token.matchesSearch("eq_custom"))
        assertTrue(token.matchesSearch("alias"))
        assertFalse(token.matchesSearch("missing"))
    }

    @Test
    fun identifiesExactTokenMatches() {
        val token = testToken(
            name = "My Wallet Coin",
            symbol = "MY",
            tokenAddress = "EQ_MY"
        )

        assertTrue(token.matchesSearchExactly("my wallet coin"))
        assertTrue(token.matchesSearchExactly("my"))
        assertTrue(token.matchesSearchExactly("eq_my"))
        assertFalse(token.matchesSearchExactly("wallet"))
    }

    private fun testToken(
        name: String = "Tether USD",
        symbol: String = "USDT",
        chain: String = "tron",
        tokenAddress: String? = null,
        keywords: List<String>? = null,
        label: String? = null
    ) = ApiTokenWithPrice(
        name = name,
        symbol = symbol,
        tokenId = "$chain-${symbol.lowercase()}",
        decimals = 6,
        chain = chain,
        tokenAddress = tokenAddress,
        keywords = keywords,
        label = label,
        priceUsd = 1.0,
        percentChange24h = 0.0
    )
}
