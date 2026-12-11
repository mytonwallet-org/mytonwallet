package io.mywallet.app_air.uibrowser.search

import io.mywallet.app_air.walletcore.models.MTokenBalance
import io.mywallet.app_air.walletcore.moshi.MApiPerpsListedAsset
import java.math.BigInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SearchBestMatchTest {
    private val engine = UniversalSearchEngine()

    private fun token(
        symbol: String,
        name: String,
        traits: Set<SearchTrait> = emptySet(),
        value: Double? = null
    ) = SearchDocument(
        id = "token:$symbol",
        kind = SearchEntityKind.TOKEN,
        fields = listOf(
            SearchField(symbol, SearchFieldKind.SYMBOL),
            SearchField(name, SearchFieldKind.TITLE)
        ),
        signals = SearchSignals(traits = traits, baseCurrencyValue = value),
        payload = SearchTarget.Token(MTokenBalance(symbol, BigInteger.ONE, null, null, null))
    )

    private fun market(symbol: String, displayName: String) = MApiPerpsListedAsset(
        id = symbol,
        index = 0,
        name = symbol,
        chain = "arbitrum",
        provider = "hyperliquid",
        symbol = symbol,
        displayName = displayName
    )

    private fun bestMatch(
        query: String,
        tokens: List<SearchDocument>,
        markets: List<MApiPerpsListedAsset>
    ): SearchTarget? {
        val searchQuery = UniversalSearchQuery(query)
        val tokenHits = engine.search(searchQuery, tokens.map(::IndexedSearchDocument))
        val futuresHits = FuturesSearch.match(searchQuery, "account", markets, emptySet())
        return SearchResultRanker.bestMatch(
            query,
            (tokenHits + futuresHits).sortedWith(searchHitOrder)
        )
    }

    @Test
    fun `a market gives the best match to a token matching the query as a word`() {
        val wrappedBtc = token("CBBTC", "Coinbase Wrapped BTC")

        val target = bestMatch("btc", listOf(wrappedBtc), listOf(market("BTC", "Bitcoin")))

        assertEquals(wrappedBtc.payload, target)
    }

    @Test
    fun `a market keeps the best match over a token matching only inside a word`() {
        val target = bestMatch(
            "nvidia",
            listOf(token("XNV", "XNVIDIA Token")),
            listOf(market("NVDA", "NVIDIA"))
        )

        assertEquals(SearchTarget.FuturesMarket("account", "NVDA"), target)
    }

    @Test
    fun `held tokens matching the query as a word lead the tokens section`() {
        val popular = setOf(SearchTrait.POPULAR, SearchTrait.HAS_MARKET_DATA)
        val heldPriced = setOf(SearchTrait.HELD, SearchTrait.HAS_MARKET_DATA)
        val hits = engine.search(
            UniversalSearchQuery("usdt"),
            listOf(
                token("USDT", "Tether USD", popular),
                token("USDC", "USD Coin", heldPriced, value = 900.0),
                token("USDT0", "USDT0", heldPriced, value = 581.5),
                token("USDTB", "USDtb", setOf(SearchTrait.HELD), value = 3.0)
            ).map(::IndexedSearchDocument)
        )

        val order = SearchResultRanker.orderTokenSection(hits).map { it.document.id }

        assertEquals(listOf("token:USDT0", "token:USDT", "token:USDTB", "token:USDC"), order)
    }

    @Test
    fun `a held token matching a query word only inside a word keeps its place`() {
        val hits = engine.search(
            UniversalSearchQuery("tether aut"),
            listOf(
                token("AUTX", "Tether Autumn", setOf(SearchTrait.POPULAR)),
                token(
                    "XAUT",
                    "Tether Gold",
                    setOf(SearchTrait.HELD, SearchTrait.HAS_MARKET_DATA),
                    value = 40.0
                )
            ).map(::IndexedSearchDocument)
        )

        val order = SearchResultRanker.orderTokenSection(hits).map { it.document.id }

        assertEquals(listOf("token:AUTX", "token:XAUT"), order)
    }

    @Test
    fun `the reserved best match outlasts the held tokens that lead the section`() {
        val unheld = MTokenBalance("USD", BigInteger.ZERO, null, null, null)
        val best = MTokenBalance("USDT", BigInteger.ZERO, null, null, null)
        val held = (1..9).map { MTokenBalance("USD$it", BigInteger.ONE, null, null, null) }

        val kept = SearchResultRanker.keepTokenCandidates(
            listOf(unheld, best) + held,
            reserved = best,
            leadsSection = { it.amountValue.signum() > 0 },
            limit = 9
        )

        assertEquals(
            listOf("USDT", "USD1", "USD2", "USD3", "USD4", "USD5", "USD6", "USD7", "USD8"),
            kept.map { it.token }
        )
    }

    @Test
    fun `the Agent takes a question nothing answers, unless it holds a secret`() {
        val phrase = "abandon ability able about above absent"

        assertEquals(SearchTarget.AskAgent, SearchResultRanker.bestMatch(phrase, emptyList()))
        assertNull(SearchResultRanker.bestMatch(phrase, emptyList(), hasSecret = true))
    }
}
