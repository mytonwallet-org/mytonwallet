package io.mywallet.app_air.walletcore.models

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

@JsonClass(generateAdapter = true)
data class MExploreHistory(
    val searchHistory: MutableList<HistoryItem> = mutableListOf(),
    val visitedSites: MutableList<VisitedSite> = mutableListOf(),
    @Json(name = "recentTokenIds")
    internal val mutableRecentTokenIds: MutableList<String> = mutableListOf(),
    @Json(name = "recentFuturesMarketIds")
    internal val mutableRecentFuturesMarketIds: MutableList<String> = mutableListOf()
) {
    fun recentTokenIds(): List<String> = mutableRecentTokenIds.toList()

    fun recentFuturesMarketIds(): List<String> = mutableRecentFuturesMarketIds.toList()

    fun rememberOpenedToken(tokenId: String, limit: Int): Boolean =
        mutableRecentTokenIds.rememberOpened(tokenId, limit)

    fun rememberOpenedFuturesMarket(marketId: String, limit: Int): Boolean =
        mutableRecentFuturesMarketIds.rememberOpened(marketId, limit)

    private fun MutableList<String>.rememberOpened(id: String, limit: Int): Boolean {
        if (id.isBlank() || limit <= 0) return false
        val previous = toList()
        removeAll { it == id }
        add(0, id)
        while (size > limit) {
            removeAt(lastIndex)
        }
        return this != previous
    }

    @JsonClass(generateAdapter = true)
    data class HistoryItem(val title: String, val visitDate: Long?)

    @JsonClass(generateAdapter = true)
    data class VisitedSite(
        val favicon: String,
        val title: String,
        val url: String,
        val visitDate: Long
    )
}
