package io.mywallet.uihome.tabs

import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.addons.UiAddon
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.globalStorage.keepingUnknownTabs
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.stores.ConfigStore

object AppTabsManager {

    data class AppTab(
        val id: String,
        val intId: Int,
        val iconRes: Int,
        val filledIconRes: Int,
        val labelKey: String,
        val isRequired: Boolean,
        // Stable resource id of the phone top tab, for UI automation
        val testViewId: Int? = null,
        val isEnabled: () -> Boolean = { true }
    ) {
        /** Whether the settings can hide the tab: the wallet, the market and the settings always show */
        val isHideable: Boolean
            get() = !isRequired && id != TAB_MARKET
    }

    const val ID_HOME = 1
    const val ID_AGENT = 2
    const val ID_EXPLORE = 3
    const val ID_SETTINGS = 4
    const val ID_PORTFOLIO = 5
    const val ID_MARKET = 6
    const val ID_FUTURES = 7
    const val ID_NEWS = 9

    const val TAB_WALLET = "wallet"
    const val TAB_MARKET = "market"
    const val TAB_NEWS = "news"
    const val TAB_FUTURES = "futures"
    const val TAB_AGENT = "agent"
    const val TAB_EXPLORE = "explore"
    const val TAB_SETTINGS = "settings"
    const val TAB_PORTFOLIO = "portfolio"

    private val sharedTabs = listOf(
        AppTab(
            TAB_WALLET,
            ID_HOME,
            R.drawable.ic_home_thin,
            R.drawable.ic_home_filled,
            "Wallet",
            isRequired = true,
            testViewId = UIComponentsR.id.tab_wallet
        ),
        AppTab(
            TAB_MARKET,
            ID_MARKET,
            R.drawable.ic_market_thin,
            R.drawable.ic_market_filled,
            "Market",
            isRequired = false,
            testViewId = UIComponentsR.id.tab_market
        ),
        AppTab(
            TAB_NEWS,
            ID_NEWS,
            R.drawable.ic_news_thin,
            R.drawable.ic_news_filled,
            "News",
            isRequired = false,
            testViewId = UIComponentsR.id.tab_news
        ),
        AppTab(
            TAB_FUTURES,
            ID_FUTURES,
            R.drawable.ic_futures_thin,
            R.drawable.ic_futures_filled,
            "Futures",
            isRequired = false,
            testViewId = UIComponentsR.id.tab_futures,
            isEnabled = { ConfigStore.isFuturesEnabled }
        ),
        AppTab(
            TAB_AGENT,
            ID_AGENT,
            R.drawable.ic_agent_thin,
            R.drawable.ic_agent_filled,
            "Agent",
            isRequired = false,
            testViewId = UIComponentsR.id.tab_agent
        ),
        AppTab(
            TAB_EXPLORE,
            ID_EXPLORE,
            R.drawable.ic_explore_thin,
            R.drawable.ic_explore_filled,
            "Apps",
            isRequired = false,
            testViewId = UIComponentsR.id.tab_explore
        ),
        AppTab(
            TAB_SETTINGS,
            ID_SETTINGS,
            R.drawable.ic_settings_thin,
            R.drawable.ic_settings_filled,
            "Settings",
            isRequired = true
        ),
        AppTab(
            TAB_PORTFOLIO,
            ID_PORTFOLIO,
            R.drawable.ic_portfolio_thin,
            R.drawable.ic_portfolio_filled,
            "Portfolio",
            isRequired = false,
            testViewId = UIComponentsR.id.tab_portfolio
        )
    )

    // An addon tab that reuses a shared tab's id would replace its screen stack, so it is left out
    val registeredTabs = sharedTabs + UiAddon.tabs.filter { tab ->
        sharedTabs.none { it.id == tab.id || it.intId == tab.intId }
    }.map {
        AppTab(
            it.id,
            it.intId,
            it.iconRes,
            it.filledIconRes,
            it.labelKey,
            isRequired = false,
            testViewId = it.testViewId,
            isEnabled = it.isEnabled
        )
    }

    val defaultTabIds: List<String> = UiAddon.tabs.fold(
        listOf(TAB_WALLET, TAB_MARKET, TAB_NEWS, TAB_FUTURES, TAB_AGENT, TAB_EXPLORE, TAB_SETTINGS)
    ) { ids, tab ->
        val precedingIndex = tab.precedingTabIds
            .firstNotNullOfOrNull { id -> ids.indexOf(id).takeIf { it >= 0 } } ?: ids.lastIndex
        ids.toMutableList().apply { add(precedingIndex + 1, tab.id) }
    }

    private val legacyDefaultTabIds = listOf(TAB_WALLET, TAB_AGENT, TAB_EXPLORE, TAB_SETTINGS)

    private var _orderedTabIds: List<String>? = null
    val orderedTabIds: List<String>
        get() = _orderedTabIds
            ?: validatedTabOrder(WGlobalStorage.getAppTabOrder()).also { _orderedTabIds = it }

    private var configuredTabs: List<AppTab>? = null
    private var visibleTabs: List<AppTab>? = null
    private var visibleTabsKey: List<Boolean>? = null

    // Tabs the backend turns off keep their place in the order, so they come back where they were
    val orderedTabs: List<AppTab>
        get() {
            val tabs =
                configuredTabs ?: orderedTabIds.mapNotNull(::tabFor).also { configuredTabs = it }
            val key = tabs.map { it.isEnabled() }
            if (key.all { it }) return tabs
            if (key == visibleTabsKey) visibleTabs?.let { return it }
            return tabs.filterIndexed { index, _ -> key[index] }.also {
                visibleTabs = it
                visibleTabsKey = key
            }
        }

    val isCustomized: Boolean
        get() = orderedTabIds != defaultTabIds

    fun tabFor(id: String): AppTab? = registeredTabs.firstOrNull { it.id == id }

    fun contains(intId: Int): Boolean = orderedTabs.any { it.intId == intId }

    fun setTabIds(ids: List<String>) {
        val validated = validatedTabOrder(ids)
        if (validated == orderedTabIds) return
        _orderedTabIds = validated
        configuredTabs = null
        visibleTabs = null
        WGlobalStorage.setAppTabOrder(
            keepingUnknownTabs(validated, WGlobalStorage.getAppTabOrder()) { tabFor(it) != null }
        )
        WalletCore.notifyEvent(WalletEvent.AppTabsChanged)
    }

    /**
     * Puts [ids] in their new order on the places they take, keeping every other tab where it is,
     * so a list that shows only some of the tabs can reorder them
     */
    fun reorderTabs(ids: List<String>) {
        val movedIds = ids.toSet()
        if (movedIds.size != ids.size || !orderedTabIds.containsAll(movedIds)) return
        val remainingIds = ArrayDeque(ids)
        setTabIds(orderedTabIds.map { if (it in movedIds) remainingIds.removeFirst() else it })
    }

    /**
     * Shows [ids], in that order, out of the tabs in [arrangeableIds], and hides the rest of those. The other tabs, such
     * as the settings, keep their places before the tabs they preceded, or at the end.
     */
    fun setShownTabs(ids: List<String>, arrangeableIds: Set<String>) {
        val current = orderedTabIds
        val newIds = ids.toMutableList()
        for (index in current.indices.reversed()) {
            val id = current[index]
            if (id in arrangeableIds) continue
            val next = current.subList(index + 1, current.size).firstOrNull { it in newIds }
            newIds.add(next?.let { newIds.indexOf(it) } ?: newIds.size, id)
        }
        setTabIds(newIds)
    }

    /**
     * The stored order's known tabs, each once. A tab that cannot be hidden comes back if the order leaves it out: the
     * wallet and the settings at the end, the market after the tab it follows in [defaultTabIds].
     */
    private fun validatedTabOrder(raw: List<String>?): List<String> {
        if (raw.isNullOrEmpty() || raw == legacyDefaultTabIds) return defaultTabIds
        val result = raw.filter { tabFor(it) != null }.distinct().toMutableList()
        registeredTabs.forEach { tab ->
            if (tab.isRequired && tab.id !in result) result.add(tab.id)
        }
        defaultTabIds.forEachIndexed { index, id ->
            if (tabFor(id)?.isHideable != false || id in result) return@forEachIndexed
            val previous = defaultTabIds.subList(0, index).lastOrNull { it in result }
            result.add(previous?.let { result.indexOf(it) + 1 } ?: 0, id)
        }
        return result
    }
}
