package io.mywallet.app_air.uibrowser.search

import io.mywallet.app_air.walletcore.models.MTokenBalance
import io.mywallet.app_air.walletcore.moshi.MApiPerpsListedAsset
import java.math.BigInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SearchBestMatchTest {
    private val engine = UniversalSearchEngine()

    private fun token(symbol: String, name: String) = SearchDocument(
        id = "token:$symbol",
        kind = SearchEntityKind.TOKEN,
        fields = listOf(
            SearchField(symbol, SearchFieldKind.SYMBOL),
            SearchField(name, SearchFieldKind.TITLE)
        ),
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
    fun `the Agent takes a question nothing answers, unless it holds a secret`() {
        val phrase = "abandon ability able about above absent"

        assertEquals(SearchTarget.AskAgent, SearchResultRanker.bestMatch(phrase, emptyList()))
        assertNull(SearchResultRanker.bestMatch(phrase, emptyList(), hasSecret = true))
    }
}
