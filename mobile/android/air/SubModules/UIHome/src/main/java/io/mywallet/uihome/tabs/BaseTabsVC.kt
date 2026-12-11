package io.mywallet.uihome.tabs

import android.content.Context
import android.content.Intent
import android.view.ViewGroup
import androidx.core.net.toUri
import androidx.core.view.doOnPreDraw
import androidx.core.view.isVisible
import androidx.lifecycle.lifecycleScope
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentVC
import io.mywallet.app_air.uiagent.viewControllers.news.AgentNewsFeedVC
import io.mywallet.app_air.uiagent.viewControllers.threadList.AgentThreadListVC
import io.mywallet.app_air.uiassets.viewControllers.CollectionsMenuHelpers
import io.mywallet.app_air.uiassets.viewControllers.assets.AssetsVC
import io.mywallet.app_air.uiassets.viewControllers.assets.AssetsVC.CollectionMode
import io.mywallet.app_air.uiassets.viewControllers.nft.NftVC
import io.mywallet.app_air.uiassets.viewControllers.token.TokenVC
import io.mywallet.app_air.uibrowser.viewControllers.explore.ExploreVC
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchBestMatchOutcome
import io.mywallet.app_air.uicomponents.addons.AddonSearchController
import io.mywallet.app_air.uicomponents.addons.AddonTab
import io.mywallet.app_air.uicomponents.addons.UiAddon
import io.mywallet.app_air.uicomponents.base.ITabsVC
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WNavigationController.PresentationConfig
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.extensions.startActivityCatching
import io.mywallet.app_air.uicomponents.helpers.AppTabsArrangement
import io.mywallet.app_air.uicomponents.widgets.WSearchEditText
import io.mywallet.app_air.uicomponents.widgets.hideKeyboard
import io.mywallet.app_air.uifutures.FuturesScreen
import io.mywallet.app_air.uifutures.openAgentFuturesTrade
import io.mywallet.app_air.uifutures.viewControllers.futures.FuturesVC
import io.mywallet.app_air.uifutures.viewControllers.futuresActivity.presentWalletFuturesActivity
import io.mywallet.app_air.uiinappbrowser.InAppBrowserVC
import io.mywallet.app_air.uimarket.viewControllers.market.MarketVC
import io.mywallet.app_air.uiportfolio.viewControllers.portfolio.PortfolioVC
import io.mywallet.app_air.uireceive.ReceiveBackgroundCache
import io.mywallet.app_air.uisettings.viewControllers.settings.SettingsVC
import io.mywallet.app_air.uitransaction.viewControllers.transaction.TransactionVC
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.utils.toUriOrNull
import io.mywallet.app_air.walletcontext.DeeplinkOpenSource
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.helpers.SearchSecret
import io.mywallet.app_air.walletcore.helpers.SubprojectHelpers
import io.mywallet.app_air.walletcore.models.InAppBrowserConfig
import io.mywallet.app_air.walletcore.models.MScreenMode
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2EntryPoint
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadSummary
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ActivityStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.ExploreHistoryStore
import io.mywallet.app_air.walletcore.stores.NftStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import io.mywallet.uihome.home.HomeVC
import io.mywallet.uihome.home.promotion.PromotionVC
import io.mywallet.uihome.tabs.views.HomeSearchField
import kotlinx.coroutines.launch

internal fun routeOpenUrlDeeplink(
    event: WalletEvent.OpenUrl,
    handleDeeplink: (String, DeeplinkOpenSource) -> Boolean
): Boolean = handleDeeplink(event.url, event.source)

/**
 * Shared base for the two tab containers (phone [TabsVC] and tablet TabletTabsVC). Owns the
 * per-tab navigation stacks and the shared [WalletEvent] routing, and
 * supports transferring the live stacks between containers on a layout swap so each tab's back stack
 * survives. Container-specific chrome (top tabs, minimize, blur, search, mounting) is left to the
 * subclasses via the [ITabsVC] members they implement.
 */
abstract class BaseTabsVC(context: Context) :
    WViewController(context),
    ITabsVC {

    init {
        // The appearance settings show and arrange the tabs through the tabs' menu, in either container
        AppTabsArrangement.arranger = AppTabsMenu
    }

    override val shouldDisplayBottomBar: Boolean
        get() {
            return !WGlobalStorage.isGradientNavigationBarActive()
        }

    // Per-tab navigation stacks ///////////////////////////////////////////////////////////////////
    protected val stackNavigationControllers = HashMap<Int, WNavigationController>()
    protected var cachedExploreVC: ExploreVC? = null
    private var ownsStacks = true

    /** The currently selected tab id (backed differently per container). */
    protected abstract var currentTabId: Int

    protected abstract val toolbarSearchField: HomeSearchField

    /** Hook so a subclass can wire up the Explore VC (search field) once it's created. */
    protected open fun onExploreCreated(exploreVC: ExploreVC) {}

    protected open fun rootTopInsetForTab(id: Int): Int = 0

    protected open fun rootBottomInsetForTab(id: Int): Int = 0

    // Whether Home's banners float above this container's toolbar instead of showing in the Wallet list
    internal open val floatsHomePromotions: Boolean
        get() = false

    private fun configureNavigationStack(id: Int, nav: WNavigationController) {
        nav.tabBarController = this
        nav.additionalRootTopInset = rootTopInsetForTab(id)
        nav.additionalRootBottomInset = rootBottomInsetForTab(id)
    }

    // Every mounted stack, not only the shown one, so a page paged to is already clear of what floats
    protected fun updateRootBottomInsets() {
        stackNavigationControllers.forEach { (id, nav) ->
            nav.additionalRootBottomInset = rootBottomInsetForTab(id)
        }
    }

    /** Detach the live stacks from this container's view tree (called before a transfer). */
    protected abstract fun detachMountedStacks()

    protected fun getNavigationStack(id: Int): WNavigationController {
        stackNavigationControllers[id]?.let { return it }
        val nav = WNavigationController(window!!)
        configureNavigationStack(id, nav)
        nav.setRoot(
            when (id) {
                AppTabsManager.ID_HOME -> HomeVC(context, MScreenMode.Default).also {
                    if (areHomeAnimationsSuspended) it.setAnimationsSuspended(true)
                }

                AppTabsManager.ID_MARKET -> MarketVC(context)

                AppTabsManager.ID_NEWS -> AgentNewsFeedVC(context)

                AppTabsManager.ID_FUTURES -> FuturesVC(context)

                AppTabsManager.ID_AGENT -> AgentThreadListVC(context)

                AppTabsManager.ID_EXPLORE -> ExploreVC(context).also {
                    cachedExploreVC = it
                    onExploreCreated(it)
                }

                AppTabsManager.ID_SETTINGS -> SettingsVC(context)

                AppTabsManager.ID_PORTFOLIO -> PortfolioVC(context)

                else -> UiAddon.tabFor(id)?.makeRoot?.invoke(context) ?: throw Error()
            }
        )
        stackNavigationControllers[id] = nav
        return nav
    }

    // A screen of a feature the backend has turned off
    private fun isDisabledScreen(screen: WViewController) =
        (!ConfigStore.isFuturesEnabled && screen is FuturesScreen) ||
            UiAddon.tabs.any { !it.isEnabled() && it.ownsScreen(screen) }

    /** Closes the screens of features the backend has turned off, with whatever they presented */
    protected fun closeDisabledScreens() {
        // The lock screen is presented over every sheet, so closing what follows a sheet waits for unlock
        window?.doOnWalletReady(::closeDisabledScreensNow)
    }

    private fun closeDisabledScreensNow() {
        val window = window ?: return
        if (addonSearch?.tab?.isEnabled?.invoke() == false) {
            toolbarSearchField.restoreText("")
            closeSearch()
        }
        val navs = window.navigationControllers.toList()
        val first = navs.indexOfFirst { nav ->
            nav.viewControllers.firstOrNull()?.let(::isDisabledScreen) == true
        }
        if (first >= 0) {
            navs.subList(first, navs.size).asReversed().forEach { window.dismissNav(it, false) }
        }
        val activeStacks = listOfNotNull(mainNavigationController, activeNavigationController)
        for (nav in (stackNavigationControllers.values + activeStacks).distinct()) {
            val index = nav.viewControllers.indexOfFirst(::isDisabledScreen)
            if (index > 0) {
                nav.removePrevViewControllers(keptFirstViewControllers = index)
                nav.pop(animated = false)
            }
        }
    }

    protected fun navForOrNull(id: Int): WNavigationController? = stackNavigationControllers[id]

    /** Hosts the open search above the tab chrome but below the search field. */
    protected var searchOverlayNav: WNavigationController? = null

    /**
     * Attaches the layer on first use. It stays transparent until [revealSearchOverlay], so a caller
     * that ends up not pushing anything leaves the chrome untouched.
     */
    override val searchOverlayNavigationController: WNavigationController?
        get() {
            searchOverlayNav?.let { return it }
            val window = window ?: return null
            return WNavigationController(window).also(::mountSearchOverlay)
        }

    private fun mountSearchOverlay(nav: WNavigationController) {
        nav.tabBarController = this
        nav.searchOverlayHost = this
        nav.alpha = 0f
        searchOverlayNav = nav
        addSearchOverlay(nav)
        nav.insetsUpdated()
    }

    protected abstract fun addSearchOverlay(nav: WNavigationController)

    class OpenAddonSearch(val tab: AddonTab, val controller: AddonSearchController)

    // An addon tab's own search, while the toolbar's field has it open
    private var addonSearch: OpenAddonSearch? = null

    /** An open search keeps the field's focus once the keyboard closes */
    protected val isSearchOpen: Boolean
        get() = isAddonSearchOpen ||
            cachedExploreVC?.shouldKeepSearchActiveOnKeyboardDismiss == true

    // An addon tab with a search of its own searches itself, and others everything, as the search was opened
    private val searchedAddonTab: AddonTab?
        get() = addonSearch?.tab ?: UiAddon.tabFor(currentTabId)
            ?.takeIf { it.search != null && !isSearchOpen }

    /** Call once the selected tab changes, as the toolbar's field follows it */
    protected fun updateSearchScope() {
        toolbarSearchField.scopeHintKey = searchedAddonTab?.search?.hintKey
    }

    /** Searches by the toolbar's field, or closes the search once it is neither focused nor filled */
    protected fun updateSearch(query: String?, focused: Boolean) {
        val addonTab = searchedAddonTab
        if (addonTab == null) {
            searchExplore(query, focused, searchOverlayNavigationController ?: return)
        } else if (!query.isNullOrEmpty() || focused) {
            searchAddon(addonTab, query.orEmpty())
        } else if (!isSearchCovered) {
            closeAddonSearch()
        }
    }

    /**
     * Whether another screen covers the toolbar, such as one opened from a search. An addon tab's search stays open
     * under it, though the field loses its focus, to show the same matches once that screen closes.
     */
    protected open val isSearchCovered: Boolean
        get() = isDisappearing || isDisappeared

    // The field loses its focus before this counts as disappeared
    private var isDisappearing = false

    override fun viewWillDisappear() {
        isDisappearing = true
        super.viewWillDisappear()
        isDisappearing = false
    }

    override fun viewWillAppear() {
        super.viewWillAppear()
        if (!isAddonSearchOpen) return
        // The view is back in the window by then, where the field can take the focus the search had
        view.post {
            if (isAddonSearchOpen && !isSearchCovered) {
                toolbarSearchField.editText.requestFocus()
            }
        }
    }

    protected val isAddonSearchOpen: Boolean
        get() = addonSearch != null

    protected fun closeAddonSearch() {
        if (addonSearch == null) return
        addonSearch = null
        hideSearchOverlay()
        updateSearchScope()
    }

    private fun searchAddon(tab: AddonTab, query: String) {
        addonSearch?.takeIf { it.tab === tab }?.let {
            it.controller.updateQuery(query)
            return
        }
        val makeController = tab.search?.makeController ?: return
        val navigation = searchOverlayNavigationController ?: return
        val search = makeController(context)
        addonSearch = OpenAddonSearch(tab, search)
        // setRoot() skips the appearance callbacks that push() drives
        navigation.setRoot(search.screen)
        search.screen.viewWillAppear()
        search.screen.viewDidAppear()
        search.updateQuery(query)
        revealSearchOverlay()
        updateSearchScope()
    }

    protected fun submitSearch(field: WSearchEditText) {
        // An addon tab's search lists every match, with no best one to open
        if (searchedAddonTab != null) {
            field.hideKeyboard(clearFocus = false)
        } else {
            submitExploreSearch(field)
        }
    }

    override fun openAddonSearch(tabId: String, query: String) {
        val tab = UiAddon.tabFor(tabId)?.takeIf { it.isEnabled() && it.search != null } ?: return
        closeSearch()
        mainNavigationController?.popToRoot(false)
        window?.dismissToRoot()
        // With the tab hidden its search opens over the wallet
        if (AppTabsManager.contains(tab.intId)) {
            switchToAddonTab(tabId)
        } else {
            switchToWallet()
        }
        searchAddon(tab, query)
        toolbarSearchField.setSearchText(query)
        toolbarSearchField.editText.hideKeyboard(clearFocus = false)
    }

    private fun closeSearch() {
        closeAddonSearch()
        clearSearchFocus()
        updateSearch(null, focused = false)
    }

    override fun searchExplore(
        query: String?,
        focused: Boolean,
        targetNavigationController: WNavigationController
    ) {
        if (cachedExploreVC == null) getNavigationStack(AppTabsManager.ID_EXPLORE)
        cachedExploreVC?.search(query, focused, targetNavigationController, isGlobalSearch = true)
    }

    override fun submitExploreSearch(field: WSearchEditText) {
        val submittedText = field.typedText()
        if (submittedText.isBlank()) {
            field.clearFocus()
            field.hideKeyboard()
            return
        }
        window?.lifecycleScope?.launch {
            val hasSecret = SearchSecret.isIn(submittedText)
            if (field.typedText() != submittedText) return@launch
            if (hasSecret) {
                field.hideKeyboard(clearFocus = false)
            } else {
                openSubmittedSearch(field, submittedText)
            }
        }
    }

    private fun openSubmittedSearch(field: WSearchEditText, submittedText: String) {
        if (WalletContextManager.delegate?.get()
                ?.handleDeeplink(submittedText, DeeplinkOpenSource.SEARCH) == true
        ) {
            field.setText("")
            field.clearFocus()
            field.hideKeyboard()
            return
        }
        val onBestMatchResolved: (SearchBestMatchOutcome) -> Unit = { outcome ->
            if (outcome == SearchBestMatchOutcome.IGNORED) {
                field.hideKeyboard(clearFocus = false)
            } else if (outcome == SearchBestMatchOutcome.OPENED) {
                field.setText("")
                field.clearFocus()
                field.hideKeyboard()
            } else {
                val (isValidUrl, uri) = InAppBrowserVC.convertToUri(submittedText)
                if (!isValidUrl) {
                    ExploreHistoryStore.saveSearchHistory(submittedText)
                }
                val config = InAppBrowserConfig(
                    url = uri.toString(),
                    injectDappConnect = true,
                    saveInVisitedHistory = isValidUrl
                )
                val inAppBrowserVC = InAppBrowserVC(
                    context,
                    config
                )
                window?.let { window ->
                    val nav = WNavigationController(window)
                    nav.setRoot(inAppBrowserVC)
                    window.present(nav, onCompletion = {
                        field.setText("")
                    })
                }
                field.clearFocus()
                field.hideKeyboard()
            }
        }
        if (cachedExploreVC?.openBestSearchMatch(onBestMatchResolved) == true) return
        onBestMatchResolved(SearchBestMatchOutcome.NOT_FOUND)
    }

    /** Creates the Home stack ahead of its first layout; it stays detached until the tabs show it. */
    fun prepareHomeStack() {
        if (window == null) return
        getNavigationStack(AppTabsManager.ID_HOME)
    }

    protected fun WNavigationController.popToRootUnlessDisplaying(accountId: String?) {
        val displayedAccountIds = viewControllers.map { it.displayedAccount?.accountId }
        val isDisplaying = accountId != null && displayedAccountIds.lastOrNull() == accountId &&
            displayedAccountIds.all { it == null || it == accountId }
        if (!isDisplaying) popToRoot(false)
    }

    protected fun detachNavigationStack(id: Int): List<WViewController> {
        val nav = stackNavigationControllers.remove(id) ?: return emptyList()
        (nav.parent as? ViewGroup)?.removeView(nav)
        nav.tabBarController = null
        val detached = nav.detachAll()
        nav.onDestroy()
        return detached
    }

    protected fun replaceNavigationStack(id: Int, stack: List<WViewController>) {
        if (stack.isEmpty()) return
        val nav = stackNavigationControllers[id] ?: WNavigationController(window!!).also {
            configureNavigationStack(id, it)
            stackNavigationControllers[id] = it
        }
        nav.replaceRoot(stack.first())
        nav.adoptAboveRoot(stack.drop(1))
    }

    fun doOnHomeInitialContentRendered(callback: () -> Unit): Boolean {
        if (mainNavigationController?.viewControllers?.size != 1) return false
        initialHomeVC()?.let {
            it.doOnInitialContentRendered(callback)
            return true
        }
        view.doOnPreDraw {
            initialHomeVC()?.doOnInitialContentRendered(callback) ?: callback()
        }
        return true
    }

    private var areHomeAnimationsSuspended = false

    fun setHomeAnimationsSuspended(suspended: Boolean) {
        areHomeAnimationsSuspended = suspended
        initialHomeVC()?.setAnimationsSuspended(suspended)
    }

    private fun initialHomeVC(): HomeVC? =
        activeNavigationController?.viewControllers?.singleOrNull() as? HomeVC

    override suspend fun openAgentFuturesTrade(presenter: WViewController, url: String) {
        presenter.openAgentFuturesTrade(url)
    }

    protected fun openAgentChat(
        prompt: String?,
        entryPoint: AgentV2EntryPoint,
        thread: AgentV2ThreadSummary?
    ) {
        val navigationController = getNavigationStack(AppTabsManager.ID_AGENT)
        navigationController.popToRoot(false) {
            if (thread != null) {
                navigationController.push(
                    AgentVC(context, thread)
                )
            } else if (prompt != null) {
                (navigationController.viewControllers.firstOrNull() as? AgentThreadListVC)
                    ?.openNewChat(prompt, entryPoint)
            }
        }
    }

    /** Takes the News tab back to its feed, which opens as a new visit at [digestId] if given */
    protected fun openNewsFeed(digestId: String?) {
        val navigationController = getNavigationStack(AppTabsManager.ID_NEWS)
        navigationController.popToRoot(false) {
            if (digestId == null) return@popToRoot
            (navigationController.viewControllers.firstOrNull() as? AgentNewsFeedVC)
                ?.openDigest(digestId)
        }
    }

    /** Opens the Agent's chat list over [over], for a hidden Agent tab, and calls a support operator from it */
    protected fun openAgentSupportRequest(over: WViewController) {
        val navigation = over.navigationController ?: return
        val list = AgentThreadListVC(context)
        navigation.push(list)
        list.requestSupportWhenReady()
    }

    /** Asks in the Agent tab's chat list whether to call a support operator, once its stack is back at the list */
    protected fun openAgentSupportRequest() {
        val navigationController = getNavigationStack(AppTabsManager.ID_AGENT)
        navigationController.popToRoot(false) {
            (navigationController.viewControllers.firstOrNull() as? AgentThreadListVC)
                ?.requestSupportWhenReady()
        }
    }

    protected val navStacks: Collection<WNavigationController>
        get() = stackNavigationControllers.values

    // Layout swap transfer ////////////////////////////////////////////////////////////////////////
    class TabStacksTransfer(
        val stacks: HashMap<Int, WNavigationController>,
        val exploreVC: ExploreVC?,
        val selectedItemId: Int,
        // Full-screen VCs pushed over the main navigation controller (above the tab container),
        // detached but not destroyed so they survive the container swap.
        val pushedOverMain: List<WViewController>,
        // Current Explore search query, so it survives a phone <-> tablet swap.
        val searchText: String,
        // An addon tab's open search, whose screen goes on with its matches and scroll
        val addonSearch: OpenAddonSearch?
    )

    protected open fun exportSearchText(): String = ""

    protected open fun restoreSearchText(text: String) {}

    protected open fun selectedTabForExport(selectedItemId: Int): Int = selectedItemId

    /**
     * The full-screen VCs currently pushed over this container's main navigation controller, above
     * the tab content. Detached (not destroyed) so the new container can re-host them. Each container
     * resolves its own main nav (phone: the window root nav; tablet: the content-panel nav).
     */
    protected open fun exportPushedOverMain(): List<WViewController> = emptyList()

    /** Re-host VCs returned by [exportPushedOverMain] onto this container's main nav after setup. */
    protected open fun adoptPushedOverMain(pushed: List<WViewController>) {}

    private var pendingPushedOverMain: List<WViewController> = emptyList()

    /** Detach the stacks from this container and hand them to the other one (resize swap). */
    fun exportStacks(): TabStacksTransfer {
        val selected = selectedTabForExport(currentTabId)
        val pushedOverMain = exportPushedOverMain()
        detachMountedStacks()
        for (nav in stackNavigationControllers.values) {
            (nav.parent as? ViewGroup)?.removeView(nav)
            nav.tabBarController = null
        }
        val searchText = exportSearchText()
        val addonSearch = detachAddonSearch()
        ownsStacks = false
        return TabStacksTransfer(
            HashMap(stackNavigationControllers),
            cachedExploreVC,
            selected,
            pushedOverMain,
            searchText,
            addonSearch
        )
    }

    private fun detachAddonSearch(): OpenAddonSearch? {
        val search = addonSearch ?: return null
        addonSearch = null
        searchOverlayNav?.let { nav ->
            (nav.parent as? ViewGroup)?.removeView(nav)
            nav.searchOverlayHost = null
            nav.tabBarController = null
        }
        searchOverlayNav = null
        return search
    }

    /** Adopt stacks built by the other container before this VC's views are set up (resize swap). */
    fun adoptStacksBeforeSetup(transfer: TabStacksTransfer) {
        destroyStacks()
        stackNavigationControllers.putAll(transfer.stacks)
        cachedExploreVC = transfer.exploreVC
        cachedExploreVC?.let { onExploreCreated(it) }
        for ((id, nav) in stackNavigationControllers) {
            configureNavigationStack(id, nav)
        }
        ownsStacks = true
        currentTabId = transfer.selectedItemId
        pendingPushedOverMain = transfer.pushedOverMain
        pendingSearchText = transfer.searchText
        pendingAddonSearch = transfer.addonSearch
    }

    private var pendingSearchText: String = ""
    private var pendingAddonSearch: OpenAddonSearch? = null

    protected fun adoptPendingSearch() {
        val search = pendingAddonSearch
        val nav = search?.controller?.screen?.navigationController
        pendingAddonSearch = null
        if (nav != null) {
            addonSearch = search
            mountSearchOverlay(nav)
            nav.isVisible = true
            revealSearchOverlay()
            updateSearchScope()
        }
        val text = pendingSearchText
        pendingSearchText = ""
        restoreSearchText(text)
    }

    /** Re-host the pushed-over-main VCs once this container's views/main nav exist. */
    protected fun adoptPendingPushedOverMain() {
        adoptPushedOverMain(takePendingPushedOverMain())
    }

    protected fun takePendingPushedOverMain(): List<WViewController> {
        val pushed = pendingPushedOverMain
        pendingPushedOverMain = emptyList()
        val firstDisabled = pushed.indexOfFirst(::isDisabledScreen)
        if (firstDisabled >= 0) {
            pushed.subList(firstDisabled, pushed.size).asReversed().forEach { it.onDestroy() }
            return pushed.take(firstDisabled)
        }
        return pushed
    }

    protected fun destroyStacks() {
        stackNavigationControllers.values.forEach {
            it.tabBarController = null
            it.onDestroy()
        }
        stackNavigationControllers.clear()
    }

    override fun onDestroy() {
        super.onDestroy()
        if (ownsStacks) destroyStacks()
        cachedExploreVC = null
    }

    // Shared receive-background precache //////////////////////////////////////////////////////////
    protected fun precacheReceiveBackground() {
        WalletCore.doOnBridgeReady {
            val prioritized = AccountStore.activeAccount?.sortedChains()?.mapNotNull { entry ->
                MBlockchain.supportedChains.find { it.name == entry.key }
            } ?: emptyList()
            ReceiveBackgroundCache.precache(window?.systemBars?.top ?: 0, prioritized)
        }
    }

    // Shared WalletEvent routing //////////////////////////////////////////////////////////////////
    private fun openUrl(config: InAppBrowserConfig) {
        val window = window ?: return
        val browserVC = InAppBrowserVC(context, config)
        val nav = WNavigationController(window)
        nav.setRoot(browserVC)
        window.present(nav)
    }

    private fun canOpenExternally(url: String): Boolean {
        val scheme = url.toUriOrNull()?.scheme?.lowercase() ?: return false
        return scheme in setOf("geo", "mailto", "market", "tg")
    }

    /** Routes the events common to both containers. Returns true if handled. */
    protected fun routeWalletEvent(walletEvent: WalletEvent): Boolean {
        val window = window ?: return false
        when (walletEvent) {
            is WalletEvent.OpenUrl -> {
                val url = walletEvent.url
                if (walletEvent.isExternal) {
                    context.startActivityCatching(Intent(Intent.ACTION_VIEW, url.toUri()))
                } else if (!routeOpenUrlDeeplink(walletEvent) { deeplink, source ->
                        WalletContextManager.delegate?.get()?.handleDeeplink(
                            deeplink,
                            source
                        ) == true
                    }
                ) {
                    if (canOpenExternally(url)) {
                        context.startActivityCatching(Intent(Intent.ACTION_VIEW, url.toUri()))
                    } else if (url.lowercase().startsWith("https://")) {
                        val resolved = if (SubprojectHelpers.isSubproject(url)) {
                            SubprojectHelpers.appendSubprojectContext(url)
                        } else {
                            url
                        }
                        openUrl(InAppBrowserConfig(resolved, injectDappConnect = true))
                    } else {
                        Logger.w(Logger.LogTag.AIR_APPLICATION, "OpenUrl: unsupported link = $url")
                    }
                }
                return true
            }

            is WalletEvent.OpenUrlWithConfig -> {
                walletEvent.config?.let { openUrl(it) }
                return true
            }

            is WalletEvent.ShowPromotion -> {
                val nav = WNavigationController(
                    window,
                    PresentationConfig(style = WNavigationController.PresentationStyle.BottomSheet)
                )
                nav.setRoot(PromotionVC(context, walletEvent.promotion))
                window.present(nav)
                return true
            }

            is WalletEvent.OpenActivity -> {
                // A perps operation is a trade, and Futures shows its receipt. A row with no receipt opens the
                // transfer hidden under it, as the transaction details know no perps operation.
                val shownActivity = when (val activity = walletEvent.activity) {
                    is MApiTransaction.Perps -> {
                        val isShown = presentWalletFuturesActivity(walletEvent.accountId, activity)
                        if (isShown) return true
                        val transferIds = activity.extra?.reconciliation?.hiddenSourceActionIds
                        transferIds?.firstNotNullOfOrNull {
                            ActivityStore.getTransaction(walletEvent.accountId, it)
                        } ?: return true
                    }

                    else -> activity
                }
                shownActivity.let { activity ->
                    val nav = WNavigationController(
                        window,
                        PresentationConfig(
                            style = WNavigationController.PresentationStyle.BottomSheet
                        )
                    )
                    nav.setRoot(
                        TransactionVC(
                            context,
                            walletEvent.accountId,
                            activity,
                            titleOverride = walletEvent.titleOverride,
                            estimatedUnstakePayoutAt = walletEvent.estimatedUnstakePayoutAt,
                            isUnstakeResult = walletEvent.isUnstakeResult
                        )
                    )
                    window.present(nav)
                }
                return true
            }

            is WalletEvent.OpenToken -> {
                val account = AccountStore.activeAccount ?: return true
                val token = TokenStore.getToken(walletEvent.tokenId) ?: return true
                if (window.topViewController !== this &&
                    window.topNavigationController?.isBottomSheet == true
                ) {
                    window.dismissLastNav { routeWalletEvent(walletEvent) }
                    return true
                }
                val navigationController = if (window.topViewController === this) {
                    mainNavigationController
                } else {
                    window.topNavigationController
                } ?: return true
                val topViewController = navigationController.viewControllers.lastOrNull()
                if (topViewController is TokenVC &&
                    topViewController.token.tokenId == token.tokenId &&
                    topViewController.displayedAccount.accountId == account.accountId
                ) {
                    return true
                }
                navigationController.push(
                    TokenVC(
                        context,
                        account,
                        token
                    )
                )
                return true
            }

            is WalletEvent.OpenNft -> {
                val nft = NftStore.getCachedNft(walletEvent.accountId, walletEvent.nft.address)
                    ?: walletEvent.nft
                val nav = WNavigationController(window)
                nav.setRoot(NftVC(context, walletEvent.accountId, nft, listOf(nft)))
                window.present(nav)
                return true
            }

            is WalletEvent.OpenNftCollection -> {
                val navigationController = mainNavigationController ?: return true
                CollectionsMenuHelpers.openCollection(
                    walletEvent.accountId,
                    walletEvent.nft,
                    navigationController
                )
                return true
            }

            is WalletEvent.OpenNftList -> {
                if (walletEvent.nfts.isEmpty()) return true
                val assetsVC = AssetsVC(
                    context,
                    walletEvent.accountId,
                    AssetsVC.ViewMode.COMPLETE,
                    collectionMode = CollectionMode.ReadOnly(walletEvent.name, walletEvent.nfts),
                    isShowingSingleCollection = true
                )
                (
                    window.navigationControllers.lastOrNull()
                        ?: getNavigationStack(AppTabsManager.ID_HOME)
                    ).push(assetsVC)
                return true
            }

            else -> return false
        }
    }
}
