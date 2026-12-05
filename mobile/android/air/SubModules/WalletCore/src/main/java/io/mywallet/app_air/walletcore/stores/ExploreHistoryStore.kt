package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletcontext.cacheStorage.WCacheStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.models.MExploreHistory
import java.util.concurrent.Executors

object ExploreHistoryStore : IStore {

    const val RECENT_TOKENS_LIMIT = 9

    const val RECENT_FUTURES_MARKETS_LIMIT = 9

    private class AccountHistory(val accountId: String) {
        @Volatile
        var history: MExploreHistory? = null
    }

    private val adapter by lazy { WalletCore.moshi.adapter(MExploreHistory::class.java) }

    @Volatile
    private var accountHistory = AccountStore.activeAccountId?.let(::AccountHistory)
    private var cacheExecutor = Executors.newSingleThreadExecutor()

    fun historyFor(accountId: String?): MExploreHistory? =
        accountHistory?.takeIf { it.accountId == accountId }?.history

    fun loadBrowserHistory(accountId: String) {
        val account = AccountHistory(accountId)
        accountHistory = account
        cacheExecutor.execute {
            val json = WCacheStorage.getExploreHistory(accountId)
            account.history = json?.let(adapter::fromJson) ?: MExploreHistory()
        }
    }

    fun saveSearchHistory(text: String) {
        val account = accountHistory ?: return
        val history = account.history ?: return
        history.searchHistory.removeAll { it.title.lowercase() == text.lowercase() }
        history.searchHistory.add(0, MExploreHistory.HistoryItem(text, System.currentTimeMillis()))
        saveBrowserHistory(account.accountId, history)
    }

    fun saveSiteVisit(visitedSite: MExploreHistory.VisitedSite) {
        val account = accountHistory ?: return
        val history = account.history ?: return
        history.visitedSites.removeAll { it.url.lowercase() == visitedSite.url.lowercase() }
        history.visitedSites.add(0, visitedSite)
        saveBrowserHistory(account.accountId, history)
    }

    fun saveTokenVisit(accountId: String, tokenId: String) {
        val history = historyFor(accountId) ?: return
        if (!history.rememberOpenedToken(tokenId, RECENT_TOKENS_LIMIT)) return
        saveBrowserHistory(accountId, history)
    }

    fun saveFuturesMarketVisit(accountId: String, marketId: String) {
        val history = historyFor(accountId) ?: return
        if (!history.rememberOpenedFuturesMarket(marketId, RECENT_FUTURES_MARKETS_LIMIT)) return
        saveBrowserHistory(accountId, history)
    }

    fun clearSearchHistory() {
        val account = accountHistory ?: return
        val history = account.history ?: return
        if (history.searchHistory.isEmpty()) return
        history.searchHistory.clear()
        saveBrowserHistory(account.accountId, history)
    }

    private fun saveBrowserHistory(accountId: String, browserHistory: MExploreHistory) {
        val historySnapshot = browserHistory.copy(
            searchHistory = browserHistory.searchHistory.toMutableList(),
            visitedSites = browserHistory.visitedSites.toMutableList(),
            mutableRecentTokenIds = browserHistory.recentTokenIds().toMutableList(),
            mutableRecentFuturesMarketIds = browserHistory.recentFuturesMarketIds().toMutableList()
        )
        cacheExecutor.execute {
            WCacheStorage.setExploreHistory(accountId, adapter.toJson(historySnapshot))
        }
    }

    override fun wipeData() {
        clearCache()
    }

    override fun clearCache() {
        accountHistory = null
        cacheExecutor.shutdownNow()
        cacheExecutor = Executors.newSingleThreadExecutor()
    }
}
