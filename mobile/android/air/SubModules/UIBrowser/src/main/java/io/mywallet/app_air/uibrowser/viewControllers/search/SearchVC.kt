package io.mywallet.app_air.uibrowser.viewControllers.search

import android.content.Context
import android.content.Intent
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.net.toUri
import androidx.core.view.setPadding
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uiagent.search.AgentThreadSearchResult
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentHint
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNavigation
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentVC
import io.mywallet.app_air.uiassets.viewControllers.assets.AssetsVC
import io.mywallet.app_air.uiassets.viewControllers.nft.NftVC
import io.mywallet.app_air.uiassets.viewControllers.token.TokenVC
import io.mywallet.app_air.uiassets.viewControllers.tokens.TokensVC
import io.mywallet.app_air.uiassets.viewControllers.tokens.cells.TokenCell
import io.mywallet.app_air.uibrowser.search.AppSearchEntry
import io.mywallet.app_air.uibrowser.search.FuturesSearch
import io.mywallet.app_air.uibrowser.search.SearchTarget
import io.mywallet.app_air.uibrowser.viewControllers.explore.ExploreVM
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.GapCell
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.SearchAppItemCell
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.SearchBestMatchCell
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.SearchChatHintCell
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.SearchCollectibleCell
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.SearchDappCell
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.SearchHistoryCell
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.SearchItemCell
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.SearchNoteCell
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.SearchRecentChatCell
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.SearchResolvingDomainCell
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.SearchSectionCell
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.SearchSelectorHeaderCell
import io.mywallet.app_air.uibrowser.viewControllers.search.cells.SearchWalletCell
import io.mywallet.app_air.uicomponents.addons.AddonSearchRows
import io.mywallet.app_air.uicomponents.addons.UiAddon
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.commonViews.cells.HeaderCell
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WImageButton
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WRecyclerView
import io.mywallet.app_air.uifutures.viewControllers.futuresPosition.FuturesPositionVC
import io.mywallet.app_air.uiinappbrowser.InAppBrowserVC
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletcontext.DeeplinkOpenSource
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.api.activateAccount
import io.mywallet.app_air.walletcore.helpers.SearchSecret
import io.mywallet.app_air.walletcore.models.InAppBrowserConfig
import io.mywallet.app_air.walletcore.models.MExploreSite
import io.mywallet.app_air.walletcore.models.MTokenBalance
import io.mywallet.app_air.walletcore.moshi.IDapp
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2EntryPoint
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ExploreHistoryStore
import io.mywallet.app_air.walletcore.stores.NftStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import java.net.URLEncoder
import kotlinx.coroutines.launch

data class SearchBestMatchAction(
    val suggestion: String,
    val title: String,
    val isAgent: Boolean = false
)

enum class SearchBestMatchOutcome {
    OPENED,
    NOT_FOUND,
    IGNORED
}

class SearchVC(
    context: Context,
    internal val usesGlobalSearchOverlay: Boolean = false,
    private val onDestroyed: ((SearchVC) -> Unit)? = null
) : WViewController(context) {
    @Suppress("PropertyName")
    override val TAG = "Search"

    override val isSwipeBackAllowed = false

    companion object {
        val RECENT_SEARCH_TITLE_CELL = WCell.Type(1)
        val SEARCH_TITLE_CELL = WCell.Type(2)
        val SEARCH_SEARCHED_CELL = WCell.Type(3)
        val SEARCH_HISTORY_CELL = WCell.Type(4)
        val SEARCH_DAPP_CELL = WCell.Type(5)
        val SEARCH_MATCH_CELL = WCell.Type(6)
        val GAP_CELL = WCell.Type(7)
        val SEARCH_WALLET_CELL = WCell.Type(8)
        val SEARCH_SECTION_CELL = WCell.Type(9)
        val SEARCH_COLLECTIBLE_CELL = WCell.Type(10)
        val SEARCH_TOKEN_CELL = WCell.Type(11)
        val SEARCH_AGENT_CELL = WCell.Type(12)
        val SEARCH_GOOGLE_CELL = WCell.Type(13)
        val SEARCH_BEST_TOKEN_CELL = WCell.Type(14)
        val SEARCH_BEST_WALLET_CELL = WCell.Type(15)
        val SEARCH_SELECTOR_TITLE_CELL = WCell.Type(16)
        val SEARCH_CHAT_HINT_CELL = WCell.Type(17)
        val SEARCH_RECENT_CHAT_CELL = WCell.Type(18)
        val SEARCH_BEST_DAPP_CELL = WCell.Type(19)
        val SEARCH_BEST_NFT_CELL = WCell.Type(20)
        val SEARCH_APP_ITEM_CELL = WCell.Type(21)
        val SEARCH_BEST_APP_ITEM_CELL = WCell.Type(22)
        val SEARCH_BEST_AGENT_CELL = WCell.Type(23)
        val SEARCH_BEST_WEBSITE_CELL = WCell.Type(24)
        val SEARCH_BEST_RESOLVING_DOMAIN_CELL = WCell.Type(25)
        val SEARCH_FUTURES_MARKET_CELL = WCell.Type(26)
        val SEARCH_BEST_FUTURES_MARKET_CELL = WCell.Type(27)
        val SEARCH_ADDON_MATCH_CELL = WCell.Type(28)
        val SEARCH_ALL_ADDON_MATCHES_CELL = WCell.Type(29)
        val SEARCH_NOTE_CELL = WCell.Type(30)

        const val SECTION_CHATS = 0

        const val SECTION_BEST_MATCH = 1
        const val SECTION_RECENT_QUERIES = 2
        const val SECTION_TOKENS = 3
        const val SECTION_COLLECTIBLES = 4
        const val SECTION_DAPPS = 5
        const val SECTION_FUTURES = 6
        const val SECTION_ADDON = 7
        const val SECTION_MY_WALLETS = 8
        const val SECTION_ACTIONS = 9
        const val SECTION_SETTINGS = 10
        const val SECTION_SITES = 11
        const val SECTION_SUGGESTIONS = 12
        const val SECTION_AGENT = 13
        const val SECTION_GOOGLE = 14
        const val SECTION_SECRET_NOTE = 15

        const val CLEAR_ALL_BUTTON_TAG = "clearAll"
    }

    override var title: String?
        get() = LocaleController.getString("Search")
        set(_) {
        }

    override val shouldDisplayTopBar = true
    override val shouldDisplayBottomBar: Boolean
        get() {
            return window?.isWideLayout == true
        }

    private val searchDataSource: SearchDataSource = SearchDataSource(this)

    internal val rvAdapter =
        WRecyclerViewAdapter(
            WeakReference<WRecyclerViewAdapter.WRecyclerViewDataSource>(searchDataSource),
            arrayOf(
                RECENT_SEARCH_TITLE_CELL,
                SEARCH_TITLE_CELL,
                SEARCH_SEARCHED_CELL,
                SEARCH_HISTORY_CELL,
                SEARCH_DAPP_CELL,
                SEARCH_MATCH_CELL,
                SEARCH_WALLET_CELL,
                SEARCH_SECTION_CELL,
                SEARCH_COLLECTIBLE_CELL,
                SEARCH_TOKEN_CELL,
                SEARCH_AGENT_CELL,
                SEARCH_GOOGLE_CELL,
                SEARCH_BEST_TOKEN_CELL,
                SEARCH_BEST_WALLET_CELL,
                SEARCH_BEST_DAPP_CELL,
                SEARCH_BEST_NFT_CELL,
                SEARCH_APP_ITEM_CELL,
                SEARCH_BEST_APP_ITEM_CELL,
                SEARCH_BEST_AGENT_CELL,
                SEARCH_BEST_WEBSITE_CELL,
                SEARCH_BEST_RESOLVING_DOMAIN_CELL,
                SEARCH_BEST_FUTURES_MARKET_CELL,
                SEARCH_ALL_ADDON_MATCHES_CELL,
                SEARCH_NOTE_CELL,
                SEARCH_SELECTOR_TITLE_CELL,
                SEARCH_CHAT_HINT_CELL,
                SEARCH_RECENT_CHAT_CELL,
                GAP_CELL
            )
        )

    private val recyclerView: WRecyclerView by lazy {
        val rv = WRecyclerView(this)
        rv.adapter = rvAdapter
        rv.layoutManager = LinearLayoutManager(context, RecyclerView.VERTICAL, false)
        rv.addOnScrollListener(object : RecyclerView.OnScrollListener() {
            override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) {
                super.onScrollStateChanged(recyclerView, newState)
                if (recyclerView.computeVerticalScrollOffset() == 0) updateBlurViews(recyclerView)
            }

            override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
                super.onScrolled(recyclerView, dx, dy)
                if (dx == 0 && dy == 0) return
                updateBlurViews(recyclerView)
            }
        })
        rv.clipToPadding = false
        rv
    }

    override fun setupViews() {
        super.setupViews()

        setupNavBar(
            true,
            navigationBarHeight,
            navigationController?.searchOverlayHost?.searchNavigationBarContentMarginTop ?: 0
        )

        if (usesGlobalSearchOverlay && !isRootTopGradientEnabled) {
            navigationBar?.addLeadingView(
                WImageButton(context).apply {
                    setPadding(8.dp)
                    setImageDrawable(context.getDrawableCompat(R.drawable.ic_nav_back))
                    updateColors(WColor.SecondaryText, WColor.BackgroundRipple)
                    setOnClickListener {
                        navigationController?.searchOverlayHost?.clearSearchFocus()
                    }
                },
                ConstraintLayout.LayoutParams(40.dp, 40.dp)
            )
        }

        view.addView(recyclerView, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        view.setConstraints {
            allEdges(recyclerView)
        }

        updateTheme()
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
    }

    override fun insetsUpdated() {
        super.insetsUpdated()

        recyclerView.setPaddingRelative(
            ViewConstants.HORIZONTAL_PADDINGS.dp + additionalTabletPadding + systemBarStartInset,
            (navigationController?.getSystemBars()?.top ?: 0) +
                if (isRootTopGradientEnabled) 0 else navigationBarHeight.dp,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            if (usesGlobalSearchOverlay && shouldDisplayBottomBar) {
                // Clears the wide-layout bottom fade.
                (navigationController?.bottomInset ?: 0) +
                    if (isRootTopGradientEnabled) ViewConstants.GAP.dp else 0
            } else if (usesGlobalSearchOverlay) {
                // The overlay stack sits outside the tab container, so its own bottomInset would
                // miss the keyboard and the floating search field. Ask the host for the same
                // reserved height the tab stacks get.
                navigationController?.searchOverlayHost?.getBottomNavigationHeight()
                    ?: navigationController?.getSystemBars()?.bottom
                    ?: 0
            } else {
                ((navigationController?.bottomInset ?: 0) - 16.dp).coerceAtLeast(0)
            }
        )
    }

    private val navigationBarHeight: Int
        get() = navigationController?.searchOverlayHost?.searchNavigationBarHeight
            ?: WNavigationBar.DEFAULT_HEIGHT

    var keepKeyboardOpenOnDismiss = false
    override val shouldHideKeyboardOnDisappear: Boolean
        get() = !keepKeyboardOpenOnDismiss

    override fun onDestroy() {
        pendingBestMatchRequest = null
        super.onDestroy()
        navigationController?.let {
            (it.searchOverlayHost ?: it.tabBarController)?.clearSearchFocus()
        }
        onDestroyed?.invoke(this)
    }

    internal var searchResult: ExploreVM.SearchResult? = null
    internal var searchQuery = ""

    private data class PendingBestMatchRequest(
        val query: String,
        val onResolved: (SearchBestMatchOutcome) -> Unit
    )

    private var pendingBestMatchRequest: PendingBestMatchRequest? = null

    var onBestMatchActionChanged: ((query: String, action: SearchBestMatchAction?) -> Unit)? = null
    private var lastBestMatchAction: Pair<String, SearchBestMatchAction?>? = null

    fun updateSearchQuery(query: String) {
        if (query != searchQuery) pendingBestMatchRequest = null
        applyStateChange {
            searchQuery = query
        }
    }

    fun updateSearchResult(searchResult: ExploreVM.SearchResult?) {
        applyStateChange {
            this.searchResult = searchResult
        }
        resolvePendingBestMatch()
    }

    private fun applyStateChange(mutate: () -> Unit) {
        val previousSectionItemCounts = sectionItemCounts()
        val previousCellTypes = cellTypes(previousSectionItemCounts)
        mutate()
        searchDataSource.onSearchStateChanged()
        notifyBestMatchAction()
        val currentSectionItemCounts = sectionItemCounts()
        // updateVisibleCells() rebinds through the adapter's cached section layout, which only
        // reloadData() rebuilds, so it is safe only while that layout is unchanged.
        val layoutUnchanged = previousSectionItemCounts.contentEquals(currentSectionItemCounts) &&
            previousCellTypes.contentEquals(cellTypes(currentSectionItemCounts))
        if (layoutUnchanged) {
            rvAdapter.updateVisibleCells()
        } else {
            rvAdapter.reloadData()
        }
    }

    internal var isSwitchingSectionMode = false
        private set

    /** A switch that changes the rows' layout reloads them instead. */
    internal fun switchSectionMode(mutate: () -> Unit) {
        val previousSectionItemCounts = sectionItemCounts()
        val previousCellTypes = cellTypes(previousSectionItemCounts)
        mutate()
        val currentSectionItemCounts = sectionItemCounts()
        val layoutUnchanged = previousSectionItemCounts.contentEquals(currentSectionItemCounts) &&
            previousCellTypes.contentEquals(cellTypes(currentSectionItemCounts))
        if (!layoutUnchanged) {
            rvAdapter.reloadData()
            return
        }
        isSwitchingSectionMode = true
        try {
            rvAdapter.updateVisibleCells()
        } finally {
            isSwitchingSectionMode = false
        }
    }

    private fun notifyBestMatchAction() {
        // Follows the displayed best match, which lags the query like the rows do.
        val action = searchDataSource.bestMatchAction()
        val current = searchQuery to action
        if (current == lastBestMatchAction) return
        lastBestMatchAction = current
        onBestMatchActionChanged?.invoke(searchQuery, action)
    }

    private fun sectionItemCounts(): IntArray = searchDataSource.sectionItemCounts(recyclerView)

    /**
     * Cell types tagged with the section they belong to. Two sections can use the same cell type
     * (both selector headers, for example), so an untagged sequence can compare equal while rows
     * actually moved between sections, and the in-place update path would then rebind a holder of
     * the wrong type.
     */
    private fun cellTypes(sectionItemCounts: IntArray): IntArray = buildList {
        sectionItemCounts.forEachIndexed { section, itemCount ->
            repeat(itemCount) { row ->
                add(section)
                add(
                    searchDataSource.recyclerViewCellType(
                        recyclerView,
                        io.mywallet.app_air.walletcontext.utils.IndexPath(section, row)
                    ).value
                )
            }
        }
    }.toIntArray()

    fun openBestMatch(onResolved: (SearchBestMatchOutcome) -> Unit) {
        pendingBestMatchRequest = null
        resolveBestMatch(PendingBestMatchRequest(searchQuery, onResolved))
    }

    private fun resolvePendingBestMatch() {
        pendingBestMatchRequest?.let(::resolveBestMatch)
    }

    private fun resolveBestMatch(request: PendingBestMatchRequest) {
        if (request.query != searchQuery) {
            pendingBestMatchRequest = null
            return
        }
        if (searchResult?.keyword == searchQuery &&
            searchResult?.isWalletInfoLookupPending == true
        ) {
            pendingBestMatchRequest = null
            request.onResolved(SearchBestMatchOutcome.IGNORED)
            return
        }
        when (searchDataSource.openBestMatch()) {
            SearchDataSource.BestMatchResult.OPENED -> {
                pendingBestMatchRequest = null
                request.onResolved(SearchBestMatchOutcome.OPENED)
            }

            SearchDataSource.BestMatchResult.NOT_FOUND -> {
                pendingBestMatchRequest = null
                request.onResolved(SearchBestMatchOutcome.NOT_FOUND)
            }

            SearchDataSource.BestMatchResult.PENDING -> {
                pendingBestMatchRequest = request
            }
        }
    }

    internal fun openAppEntry(entry: AppSearchEntry) {
        if (!entry.isAvailable()) return
        WalletContextManager.delegate?.get()
            ?.handleDeeplink(entry.deeplink, DeeplinkOpenSource.INTERNAL_UI)
    }

    internal fun openDapp(app: IDapp) {
        val url = app.url
        val webUrl = url?.takeIf {
            it.startsWith("http://") || it.startsWith("https://")
        }
        if (webUrl == null || app !is MExploreSite || app.isExternal || app.isTelegram) {
            val intent = Intent(Intent.ACTION_VIEW)
            intent.setData(url?.toUri())
            try {
                window?.startActivity(intent)
            } catch (_: Exception) {
            }
            return
        }
        openInAppBrowser(
            InAppBrowserConfig(
                url = webUrl,
                title = app.name,
                thumbnail = app.iconUrl,
                injectDappConnect = true,
                saveInVisitedHistory = true
            )
        )
    }

    internal fun openOwnWallet(match: ExploreVM.MyWalletMatch) {
        val accountId = match.account.accountId
        if (accountId == io.mywallet.app_air.walletcore.stores.AccountStore.activeAccountId) {
            returnToWalletHome()
            return
        }
        WalletCore.activateAccount(
            accountId,
            notifySDK = true,
            willPopTemporaryPushedWallets = true
        ) { res, err ->
            if (res == null || err != null) return@activateAccount
            WalletCore.notifyEvent(
                WalletEvent.AccountChangedInApp(persistedAccountsModified = false)
            )
            returnToWalletHome()
        }
    }

    private fun returnToWalletHome() {
        val navigationController = navigationController ?: return
        navigationController.tabBarController?.switchToWallet()
        if (navigationController.searchOverlayHost?.searchResultNavigationController == null) {
            navigationController.popToRoot(false)
            return
        }
        window?.dismissToRoot()
        navigationController.tabBarController?.mainNavigationController?.popToRoot(false)
    }

    internal fun openWalletInfo(match: ExploreVM.WalletInfoMatch) {
        navigationController?.popToRoot(false)
        WalletContextManager.delegate?.get()?.openASingleWallet(
            match.network,
            mapOf(match.chain.name to match.inputAddressOrDomain),
            null
        )
    }

    // The search stack itself is torn down once the search loses focus, so results never go there.
    private val resultNavigationController: WNavigationController?
        get() = navigationController?.searchOverlayHost?.searchResultNavigationController
            ?: navigationController?.tabBarController?.mainNavigationController
            ?: navigationController

    // Switching to the Agent tab pops the main stack, so a chat opened from a host screen's search
    // (the token screen) is pushed onto that screen's stack instead, and Back returns to it.
    private val hostResultNavigationController: WNavigationController?
        get() = navigationController?.searchOverlayHost?.searchResultNavigationController
            ?.takeIf { window?.isWideLayout != true }

    internal fun openCollectible(match: ExploreVM.CollectibleMatch) {
        val accountId = AccountStore.activeAccountId ?: return
        when (match) {
            is ExploreVM.CollectibleMatch.Nft -> {
                val visibleNfts = NftStore.nftData
                    ?.takeIf { it.accountId == accountId }
                    ?.cachedNfts
                    ?.filterNot { NftStore.shouldHide(accountId, it) }
                    ?.takeIf { nfts -> nfts.any { it.address == match.nft.address } }
                    ?: listOf(match.nft)
                resultNavigationController?.push(
                    NftVC(context, accountId, match.nft, visibleNfts)
                )
            }

            is ExploreVM.CollectibleMatch.Collection -> {
                resultNavigationController?.push(
                    AssetsVC(
                        context,
                        accountId,
                        AssetsVC.ViewMode.COMPLETE,
                        collectionMode = AssetsVC.CollectionMode.SingleCollection(
                            match.collection
                        ),
                        isShowingSingleCollection = true
                    )
                )
            }
        }
    }

    internal fun openToken(tokenBalance: MTokenBalance) {
        val account = AccountStore.activeAccount ?: return
        val token = TokenStore.getToken(tokenBalance.token) ?: return
        searchResult?.takeIf { it.keyword.isEmpty() }?.let { result ->
            updateSearchResult(
                result.copy(
                    recentTokens = (
                        listOf(tokenBalance) +
                            result.recentTokens.orEmpty()
                                .filterNot { it.token == tokenBalance.token }
                        ).take(ExploreHistoryStore.RECENT_TOKENS_LIMIT)
                )
            )
        }
        resultNavigationController?.push(TokenVC(context, account, token))
    }

    internal fun openFuturesMarket(target: SearchTarget.FuturesMarket): Boolean {
        val account = AccountStore.activeAccount ?: return false
        if (account.accountId != target.accountId || !FuturesSearch.canRead(account)) return false
        val asset = PerpsStore.assetsById[target.assetId] ?: return false
        val navigation = resultNavigationController ?: return false
        ExploreHistoryStore.saveFuturesMarketVisit(target.accountId, target.assetId)
        searchResult?.takeIf { it.keyword.isEmpty() }?.let { result ->
            updateSearchResult(
                result.copy(
                    recentFuturesMarkets = (
                        listOf(target) + result.recentFuturesMarkets.filterNot { it == target }
                        ).take(ExploreHistoryStore.RECENT_FUTURES_MARKETS_LIMIT)
                )
            )
        }
        navigation.push(FuturesPositionVC(context, asset.name))
        return true
    }

    private fun showAllAddonMatches(tabId: String) {
        navigationController?.tabBarController?.openAddonSearch(tabId, searchQuery)
    }

    // Its cells exist only while an addon has matches to show
    private val searchAddonRows: AddonSearchRows
        get() = UiAddon.searchAddon?.searchRows ?: error("No addon search rows")

    internal fun openAgent(prompt: String) {
        openAgent(prompt, AgentV2EntryPoint())
    }

    private fun openAgent(hint: AgentHint) {
        if (hint.isSupportRequest) {
            val presenter = resultNavigationController?.viewControllers?.lastOrNull() ?: return
            AgentNavigation.openSupportRequest(presenter) { presenter.showError(null) }
            return
        }
        val entryPoint = AgentV2EntryPoint(
            kind = "emptyState",
            surface = "agentTab",
            hintId = hint.id,
            catalogVersion = hint.catalogVersion
        )
        openAgent(hint.prompt, entryPoint)
    }

    private fun openAgent(prompt: String, entryPoint: AgentV2EntryPoint) {
        hostResultNavigationController?.let {
            it.push(AgentNavigation.newChatViewController(context, prompt, entryPoint))
            return
        }
        openInAgentTab { navigationController ->
            AgentNavigation.openNewChat(
                context,
                navigationController,
                prompt,
                entryPoint,
                fallbackNavigationController = resultNavigationController
            )
        }
    }

    private fun openRecentChat(result: AgentThreadSearchResult) {
        hostResultNavigationController?.let {
            it.push(AgentVC(context, result.thread))
            return
        }
        openInAgentTab { navigationController ->
            AgentNavigation.openThread(
                context,
                navigationController,
                result.thread,
                fallbackNavigationController = resultNavigationController
            )
        }
    }

    private fun openInAgentTab(open: (WNavigationController) -> Boolean) {
        val navigationController = navigationController ?: return
        if (!open(navigationController)) return
        (navigationController.searchOverlayHost ?: navigationController.tabBarController)
            ?.clearSearchFocus()
        navigationController.tabBarController?.searchExplore(
            query = null,
            focused = false,
            targetNavigationController = navigationController
        )
        if (usesGlobalSearchOverlay) {
            navigationController.searchOverlayHost?.hideSearchOverlay()
        }
    }

    /**
     * Runs [open], which takes [text] out of the app, unless the text may hold a secret. The rows of
     * the last result stay while the next one loads, so a tap can come before the text is checked.
     * A search saved by an older version may hold a secret too.
     */
    internal fun sendOut(text: String, open: () -> Unit) {
        window?.lifecycleScope?.launch {
            if (!SearchSecret.isIn(text)) open()
        }
    }

    private fun openSearchedQuery(query: String) {
        if (WalletContextManager.delegate?.get()
                ?.handleDeeplink(query, DeeplinkOpenSource.SEARCH) == true
        ) {
            return
        }
        val (isValidUrl, uri) = InAppBrowserVC.convertToUri(query)
        openInAppBrowser(
            InAppBrowserConfig(
                url = uri.toString(),
                injectDappConnect = true,
                saveInVisitedHistory = isValidUrl
            )
        )
        if (!isValidUrl) ExploreHistoryStore.saveSearchHistory(query)
    }

    private fun searchInGoogle(keyword: String) {
        val url = InAppBrowserVC.GOOGLE_SEARCH_URL + URLEncoder.encode(keyword, "UTF-8")
        openInAppBrowser(
            InAppBrowserConfig(
                url = url,
                injectDappConnect = true,
                saveInVisitedHistory = false
            )
        )
        ExploreHistoryStore.saveSearchHistory(keyword)
    }

    internal fun openDeeplink(link: String) {
        WalletContextManager.delegate?.get()?.handleDeeplink(link, DeeplinkOpenSource.SEARCH)
    }

    internal fun openWebsite(url: String) {
        openInAppBrowser(
            InAppBrowserConfig(
                url = url,
                injectDappConnect = true,
                saveInVisitedHistory = true
            )
        )
    }

    /** A page saved by an older version may have a recovery phrase in its link, which then stays closed */
    internal fun openInAppBrowser(config: InAppBrowserConfig) {
        // Opening the best match closes the search, which may happen before the link is checked
        val window = window ?: return
        window.lifecycleScope.launch {
            if (SearchSecret.isIn(config.url)) return@launch
            val nav = WNavigationController(window)
            nav.setRoot(InAppBrowserVC(context, config))
            window.present(nav)
        }
    }

    internal fun createCell(cellType: WCell.Type): WCell = when (cellType) {
        SEARCH_MATCH_CELL -> SearchBestMatchCell(context, SearchHistoryCell(context))

        SEARCH_SECTION_CELL -> SearchSectionCell(context)

        SEARCH_CHAT_HINT_CELL ->
            SearchChatHintCell(context, onTap = { hint -> openAgent(hint) })

        SEARCH_RECENT_CHAT_CELL ->
            SearchRecentChatCell(context, onTap = ::openRecentChat, onStart = { openAgent("") })

        SEARCH_COLLECTIBLE_CELL -> SearchCollectibleCell(context, onTap = { match ->
            openCollectible(match)
        })

        SEARCH_TOKEN_CELL -> TokenCell(context, TokensVC.Mode.HOME, compact = true).apply {
            onTap = { tokenBalance -> openToken(tokenBalance) }
        }

        SEARCH_FUTURES_MARKET_CELL -> TokenCell(context, TokensVC.Mode.HOME, compact = true)

        SEARCH_BEST_FUTURES_MARKET_CELL -> SearchBestMatchCell(
            context,
            createCell(SEARCH_FUTURES_MARKET_CELL)
        )

        SEARCH_ADDON_MATCH_CELL -> searchAddonRows.makeCell(context) { match ->
            resultNavigationController?.let { searchAddonRows.open(match, this, it) }
        }

        SEARCH_ALL_ADDON_MATCHES_CELL -> SearchItemCell(
            context,
            iconRes = searchAddonRows.showAllIconRes,
            iconColor = WColor.PrimaryText,
            onTap = { showAllAddonMatches(searchAddonRows.tabId) }
        )

        SEARCH_AGENT_CELL -> SearchItemCell(
            context,
            iconRes = io.mywallet.app_air.icons.R.drawable.ic_agent_search,
            iconColor = WColor.PrimaryText,
            onTap = { prompt -> sendOut(prompt) { openAgent(prompt) } }
        )

        SEARCH_GOOGLE_CELL -> SearchItemCell(
            context,
            iconColor = WColor.PrimaryText,
            onTap = { keyword -> sendOut(keyword) { searchInGoogle(keyword) } }
        )

        SEARCH_BEST_TOKEN_CELL -> SearchBestMatchCell(
            context,
            TokenCell(context, TokensVC.Mode.HOME, compact = true).apply {
                onTap = { tokenBalance -> openToken(tokenBalance) }
            }
        )

        SEARCH_BEST_WALLET_CELL -> SearchBestMatchCell(
            context,
            SearchWalletCell(
                context,
                onTapOwnWallet = { match -> openOwnWallet(match) },
                onTapWalletInfo = { match -> openWalletInfo(match) }
            )
        )

        SEARCH_BEST_RESOLVING_DOMAIN_CELL -> SearchBestMatchCell(
            context,
            SearchResolvingDomainCell(context)
        )

        SEARCH_BEST_DAPP_CELL -> SearchBestMatchCell(
            context,
            SearchDappCell(context, onTap = ::openDapp)
        )

        SEARCH_BEST_NFT_CELL -> SearchBestMatchCell(
            context,
            SearchCollectibleCell(context, onTap = { match -> openCollectible(match) })
        )

        SEARCH_APP_ITEM_CELL -> SearchAppItemCell(context, onTap = ::openAppEntry)

        SEARCH_BEST_APP_ITEM_CELL -> SearchBestMatchCell(
            context,
            SearchAppItemCell(context, onTap = ::openAppEntry)
        )

        SEARCH_BEST_AGENT_CELL -> SearchBestMatchCell(
            context,
            SearchItemCell(
                context,
                iconRes = R.drawable.ic_agent_search,
                iconColor = WColor.PrimaryText,
                onTap = { prompt -> sendOut(prompt) { openAgent(prompt) } }
            )
        )

        SEARCH_BEST_WEBSITE_CELL -> SearchBestMatchCell(
            context,
            SearchItemCell(
                context,
                iconRes = R.drawable.ic_explore,
                iconColor = WColor.PrimaryText,
                onTap = { searchDataSource.openBestLink() }
            )
        )

        SEARCH_SELECTOR_TITLE_CELL -> SearchSelectorHeaderCell(context)

        else -> createSharedCell(cellType)
    }

    private fun createSharedCell(cellType: WCell.Type): WCell = when (cellType) {
        GAP_CELL -> GapCell(context)

        SEARCH_WALLET_CELL -> SearchWalletCell(
            context,
            onTapOwnWallet = { match -> openOwnWallet(match) },
            onTapWalletInfo = { match -> openWalletInfo(match) }
        )

        RECENT_SEARCH_TITLE_CELL -> {
            HeaderCell(context).apply {
                titleLabel.setStyle(14f, WFont.Medium)
                val clearAllButton = object : WLabel(context) {
                    private val ripple = WRippleDrawable.create(20f.dp)

                    init {
                        background = ripple
                    }

                    override fun updateTheme() {
                        super.updateTheme()
                        ripple.rippleColor = WColor.TintRipple.color
                    }
                }.apply {
                    text = LocaleController.getString("Clear All")
                    setStyle(14f, WFont.Regular)
                    setTextColor(WColor.Tint)
                    setPadding(12.dp, 4.dp, 12.dp, 4.dp)
                    setOnClickListener {
                        ExploreHistoryStore.clearSearchHistory()
                        searchResult?.let { result ->
                            updateSearchResult(result.copy(recentSearches = emptyList()))
                        }
                    }
                    tag = CLEAR_ALL_BUTTON_TAG
                    updateTheme()
                }
                addView(clearAllButton)
                setConstraints {
                    toEnd(clearAllButton, 8f)
                    centerYToCenterY(clearAllButton, titleLabel)
                }
            }
        }

        SEARCH_TITLE_CELL -> HeaderCell(context)

        SEARCH_SEARCHED_CELL -> SearchItemCell(context, onTap = { history ->
            sendOut(history) { openSearchedQuery(history) }
        })

        SEARCH_DAPP_CELL -> SearchDappCell(context, onTap = ::openDapp)

        SEARCH_NOTE_CELL -> SearchNoteCell(context)

        SEARCH_HISTORY_CELL -> SearchHistoryCell(context)

        else -> throw IllegalStateException("Unexpected search cell type: $cellType")
    }
}
