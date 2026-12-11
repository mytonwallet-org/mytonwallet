package io.mywallet.app_air.uicomponents.base

import android.graphics.Bitmap
import android.net.Uri
import android.view.ViewGroup
import io.mywallet.app_air.uicomponents.widgets.WSearchEditText
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2EntryPoint
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadSummary

interface ITabsVC :
    ISearchOverlayHost,
    IChromeOverlapHost {
    val mainNavigationController: WNavigationController?
    val activeNavigationController: WNavigationController?
    val minimizedBlurRootView: ViewGroup? get() = null
    fun setSearchText(text: String)

    /** Selects the first tab in the user's order, returning false when it is already selected */
    fun switchToFirstTab(): Boolean

    /** Selects the Wallet tab, returning false when it is already selected */
    fun switchToWallet(): Boolean

    fun hideTabBar()
    fun showTabBar()

    val isOnHomeScreen: Boolean
    fun switchToExplore(targetUri: Uri? = null)
    fun switchToMarket()
    fun switchToFutures()
    suspend fun openAgentFuturesTrade(presenter: WViewController, url: String)

    /** Selects the addon tab [tabId], or opens its screen when the user hid the tab */
    fun switchToAddonTab(tabId: String)

    /**
     * Selects the News tab at its feed, opening the feed as a new visit at [digestId] when given.
     * Returns false when the user hid the tab.
     */
    fun switchToNews(digestId: String? = null): Boolean
    fun switchToAgent(
        prompt: String? = null,
        entryPoint: AgentV2EntryPoint = AgentV2EntryPoint(),
        thread: AgentV2ThreadSummary? = null
    ): Boolean

    /**
     * Asks over [presenter], as Settings, whether to call a support operator, and on Call selects the Agent tab, which
     * calls one. With the Agent tab hidden the chat list opens over [presenter] and calls one, as iOS does. Returns
     * whether it asks: not while the config leaves support out of the Agent. With [screenshot] it asks whether to report
     * a problem, the chat taking the screenshot into its field, and over a screen presented above the tabs the chat
     * list opens over [presenter] too, which stays.
     */
    fun switchToAgentSupportRequest(
        presenter: WViewController,
        onUnavailable: () -> Unit,
        screenshot: Bitmap? = null
    ): Boolean
    fun switchToSettings(pushVC: WViewController? = null, animated: Boolean = true)

    /** Whether [openAgentSearch] can open the global search over the Agent tab */
    val isAgentSearchSupported: Boolean get() = false

    /**
     * Opens the global search over the Agent tab, whose own bar gives way to the search field until [onClose].
     * Returns false when the search can't open now.
     */
    fun openAgentSearch(onClose: () -> Unit): Boolean = false
    fun navStackUpdated(nav: WNavigationController) {}

    /**
     * Stack that hosts the global search screen above the tab chrome, created on demand. Null when
     * the host has no such layer and search should be pushed into the active stack instead.
     */
    val searchOverlayNavigationController: WNavigationController? get() = null

    fun searchExplore(
        query: String?,
        focused: Boolean,
        targetNavigationController: WNavigationController
    ) {}

    fun submitExploreSearch(field: WSearchEditText) {}

    /** Leaves any open search for the own search of the addon tab [tabId], which lists every match of [query] */
    fun openAddonSearch(tabId: String, query: String) {}
}
