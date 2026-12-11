package io.mywallet.app_air.uibrowser.viewControllers.search

import androidx.core.net.toUri
import androidx.core.view.isGone
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uiassets.viewControllers.tokens.cells.TokenCell
import io.mywallet.app_air.uibrowser.search.AppSearchEntry
import io.mywallet.app_air.uibrowser.search.SearchBrowseAccessory
import io.mywallet.app_air.uibrowser.search.SearchRelevanceBand
import io.mywallet.app_air.uibrowser.search.SearchResultRanker
import io.mywallet.app_air.uibrowser.search.SearchTarget
import io.mywallet.app_air.uibrowser.search.SearchTextNormalizer
import io.mywallet.app_air.uibrowser.search.SearchWebIntent
import io.mywallet.app_air.uibrowser.search.SearchWebsite
import io.mywallet.app_air.uibrowser.search.UniversalSearchHit
import io.mywallet.app_air.uibrowser.search.UniversalSearchQuery
import io.mywallet.app_air.uibrowser.search.chatsAccessory
import io.mywallet.app_air.uibrowser.search.recentOrTrendingAccessory
import io.mywallet.app_air.uibrowser.search.selectVisibleAgentThreads
import io.mywallet.app_air.uibrowser.search.selectsSuggestions
import io.mywallet.app_air.uibrowser.search.selectsTrending
import io.mywallet.app_air.uibrowser.viewControllers.explore.ExploreVM
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.CLEAR_ALL_BUTTON_TAG
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.GAP_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.RECENT_SEARCH_TITLE_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_ADDON_MATCH_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_AGENT_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_ALL_ADDON_MATCHES_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_APP_ITEM_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_BEST_AGENT_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_BEST_APP_ITEM_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_BEST_DAPP_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_BEST_FUTURES_MARKET_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_BEST_NFT_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_BEST_RESOLVING_DOMAIN_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_BEST_TOKEN_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_BEST_WALLET_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_BEST_WEBSITE_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_CHAT_HINT_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_COLLECTIBLE_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_DAPP_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_FUTURES_MARKET_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_GOOGLE_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_HISTORY_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_MATCH_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_NOTE_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_RECENT_CHAT_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_SEARCHED_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_SECTION_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_SELECTOR_TITLE_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_TITLE_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_TOKEN_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SEARCH_WALLET_CELL
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_ACTIONS
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_ADDON
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_AGENT
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_BEST_MATCH
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_CHATS
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_COLLECTIBLES
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_DAPPS
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_FUTURES
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_GOOGLE
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_MY_WALLETS
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_RECENT_QUERIES
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_SECRET_NOTE
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_SETTINGS
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_SITES
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_SUGGESTIONS
import io.mywallet.app_air.uibrowser.viewControllers.search.SearchVC.Companion.SECTION_TOKENS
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
import io.mywallet.app_air.uicomponents.addons.UiAddon
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter
import io.mywallet.app_air.uicomponents.commonViews.cells.HeaderCell
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toFuturesAmountString
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toPriceString
import io.mywallet.app_air.uiinappbrowser.InAppBrowserVC
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.utils.formatStartEndAddress
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.IndexPath
import io.mywallet.app_air.walletcore.deeplink.DeeplinkParser
import io.mywallet.app_air.walletcore.helpers.SearchSecret
import io.mywallet.app_air.walletcore.helpers.TokenNameHelper
import io.mywallet.app_air.walletcore.models.InAppBrowserConfig
import io.mywallet.app_air.walletcore.models.MExploreHistory
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.models.MTokenBalance
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.IDapp
import io.mywallet.app_air.walletcore.moshi.MApiPerpsListedAsset
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import org.json.JSONArray
import org.json.JSONObject

internal class SearchDataSource(private val searchVC: SearchVC) :
    WRecyclerViewAdapter.WRecyclerViewDataSource {

    enum class BestMatchResult {
        OPENED,
        PENDING,
        NOT_FOUND
    }

    private val context get() = searchVC.context
    private val searchResult get() = searchVC.searchResult
    private val searchQuery get() = searchVC.searchQuery
    private val rvAdapter get() = searchVC.rvAdapter

    fun sectionItemCounts(rv: RecyclerView): IntArray =
        IntArray(recyclerViewNumberOfSections(rv)) { section ->
            recyclerViewNumberOfItems(rv, section)
        }

    override fun recyclerViewCellView(rv: RecyclerView, cellType: WCell.Type): WCell =
        searchVC.createCell(cellType)

    private fun topRounding(indexPath: IndexPath): HeaderCell.TopRounding =
        if (rvAdapter.indexPathToPosition(indexPath) == 0) {
            HeaderCell.TopRounding.FIRST_ITEM
        } else {
            HeaderCell.TopRounding.NORMAL
        }

    private fun configureGapCell(
        rv: RecyclerView,
        cellHolder: WCell.Holder,
        indexPath: IndexPath
    ): Boolean {
        val cell = cellHolder.cell as? GapCell ?: return false
        val isLastVisibleSection = (indexPath.section + 1 until recyclerViewNumberOfSections(rv))
            .none { recyclerViewNumberOfItems(rv, it) > 0 }
        cell.configure(searchVC.usesGlobalSearchOverlay && isLastVisibleSection)
        return true
    }

    // Survive typing and clearing a query
    private var emptyTokenMode = SearchSelectorHeaderCell.Mode.RECENT
    private var emptyDappMode = SearchSelectorHeaderCell.Mode.RECENT
    private var prefersSuggestedChats: Boolean? = null

    private var isSearchQueryDeeplink = false

    /** The single promoted row; every "regular" list below excludes whatever it holds. */
    private var bestMatchTarget: SearchTarget? = null
    private var regularWalletMatches: List<ExploreVM.MyWalletMatch> = emptyList()
    private var regularTokenMatches: List<MTokenBalance> = emptyList()
    private var regularSiteMatches: List<MExploreHistory.VisitedSite> = emptyList()
    private var regularDappMatches: List<IDapp> = emptyList()
    private var regularFuturesMatches: List<SearchTarget.FuturesMarket> = emptyList()
    private var addonMatches: List<Any> = emptyList()
    private var regularCollectibleMatches: List<ExploreVM.CollectibleMatch> = emptyList()
    private var regularActionMatches: List<AppSearchEntry> = emptyList()
    private var regularSettingMatches: List<AppSearchEntry> = emptyList()

    /** The result the rows currently on screen were built from. */
    private var displayedResult: ExploreVM.SearchResult? = null
    private var resolvingDomain: String? = null

    private val hasSecret: Boolean
        get() = SearchSecret.canBeIn(searchQuery) && displayedResult?.hasSecret == true

    /**
     * Whether the Agent and Google are offered the typed text. One long enough to hold a secret first
     * waits for a result, which tells whether it does.
     */
    private val isQueryOutgoing: Boolean
        get() = searchQuery.isNotBlank() && !hasSecret &&
            (displayedResult != null || !SearchSecret.canBeIn(searchQuery))

    /**
     * Ranking normalizes every candidate's fields, and onSearchStateChanged runs again for state
     * that does not produce a new result (query keystrokes ahead of it), so the hits are reused
     * while the result instance is unchanged.
     */
    private var rankedHitsFor: ExploreVM.SearchResult? = null
    private var rankedHits: List<UniversalSearchHit> = emptyList()
    private var rankedTarget: SearchTarget? = null
    private var rankedWebsite: SearchWebsite? = null

    fun onSearchStateChanged() {
        val result = searchResult
        isSearchQueryDeeplink = searchQuery.takeIf { it.isNotBlank() }
            ?.let { DeeplinkParser.parse(it.toUri()) } != null

        // searchResult lags the field, so keep the previous query's rows until the new ones land
        // rather than blanking the list on every keystroke. An empty-query result is dropped
        // instead, since its suggestion lists belong to a different screen state. openBestMatch()
        // still waits for a result matching the current query, so a stale row is never opened.
        val freshResult = result?.takeIf { searchQuery.isNotEmpty() && it.keyword.isNotEmpty() }
        displayedResult = freshResult
        resolvingDomain = freshResult?.takeIf { result ->
            result.keyword == searchQuery &&
                result.isWalletInfoLookupPending &&
                MBlockchain.supportedChains.any { it.isValidDNS(result.keyword) }
        }?.keyword

        // One ranked list decides the promoted row, so relevance rather than entity category picks
        // it, and the keyboard action opens exactly the row that is shown as the best match.
        if (rankedHitsFor !== freshResult) {
            rankedHitsFor = freshResult
            rankedHits = freshResult?.let { SearchResultRanker.rank(it) }.orEmpty()
            // A link with a secret is no link to open
            val link = freshResult?.takeUnless { it.hasSecret }?.keyword
            val deeplink = link?.takeIf { DeeplinkParser.parse(it.toUri()) != null }
            val website = if (deeplink == null) {
                link?.let { SearchWebIntent.website(it) }
            } else {
                null
            }
            rankedWebsite = website
            rankedTarget = when {
                deeplink != null -> {
                    rankedHits = emptyList()
                    SearchTarget.Deeplink(deeplink)
                }

                website != null -> {
                    rankedHits =
                        rankedHits.filter { hit -> opensWebsite(hit.document.payload, website) }
                    rankedHits.firstOrNull()?.document?.payload as? SearchTarget
                        ?: SearchTarget.Website(website)
                }

                else -> freshResult?.let {
                    SearchResultRanker.bestMatch(it.keyword, rankedHits, it.hasSecret)
                }
            }
        }
        val target = rankedTarget
        val website = rankedWebsite
        bestMatchTarget = target

        regularWalletMatches = freshResult?.myWallets.orEmpty().let { matches ->
            val promoted = (target as? SearchTarget.OwnWallet)?.match
            if (promoted == null) matches else matches.filterNot { it == promoted }
        }
        regularTokenMatches = freshResult?.tokens.orEmpty().let { matches ->
            val promoted = (target as? SearchTarget.Token)?.tokenBalance
            val remaining =
                if (promoted == null) matches else matches.filterNot { it == promoted }
            // Follow the ranked order so a stronger name match outranks a larger balance; anything
            // the ranker did not score keeps its original position behind what it did.
            val rankedOrder = SearchResultRanker.orderTokenSection(rankedHits)
                .mapNotNull { (it.document.payload as? SearchTarget.Token)?.tokenBalance }
                .withIndex()
                .associate { (index, tokenBalance) -> tokenBalance to index }
            remaining.sortedBy { token -> rankedOrder[token] ?: Int.MAX_VALUE }
        }
        regularSiteMatches = freshResult?.recentVisitedSites.orEmpty().let { matches ->
            val promoted = (target as? SearchTarget.Site)?.site
            if (promoted == null) matches else matches.filterNot { it.url == promoted.url }
        }.filter { website == null || opensWebsite(SearchTarget.Site(it), website) }
        regularDappMatches = freshResult?.dapps.orEmpty().let { matches ->
            val promoted = (target as? SearchTarget.Dapp)?.dapp
            if (promoted == null) matches else matches.filterNot { it.url == promoted.url }
        }.filter { website == null || opensWebsite(SearchTarget.Dapp(it), website) }
        regularFuturesMatches = rankedHits.asSequence()
            .mapNotNull { it.document.payload as? SearchTarget.FuturesMarket }
            .filterNot { it == target }
            .take(SEARCH_FUTURES_RESULT_LIMIT)
            .toList()
        addonMatches = freshResult?.addonMatches.orEmpty()
            .takeUnless { website != null || target is SearchTarget.Deeplink }.orEmpty()
        if (website != null) {
            regularWalletMatches = emptyList()
            regularTokenMatches = emptyList()
            regularFuturesMatches = emptyList()
            regularCollectibleMatches = emptyList()
            regularActionMatches = emptyList()
            regularSettingMatches = emptyList()
            return
        }
        regularCollectibleMatches = freshResult?.collectibles.orEmpty().let { matches ->
            val promoted = (target as? SearchTarget.Collectible)?.match
            if (promoted == null) matches else matches.filterNot { it == promoted }
        }
        val promotedEntry = (target as? SearchTarget.App)?.entry
        regularActionMatches = freshResult?.actions.orEmpty()
            .filterNot { it.id == promotedEntry?.id }
        regularSettingMatches = freshResult?.settings.orEmpty()
            .filterNot { it.id == promotedEntry?.id }
    }

    private fun opensWebsite(payload: Any?, website: SearchWebsite): Boolean {
        val url = when (payload) {
            is SearchTarget.Site -> payload.site.url
            is SearchTarget.Dapp -> payload.dapp.url
            else -> null
        } ?: return false
        return SearchWebIntent.isSameDestination(website.url, url)
    }

    private val hasRecentTokenSuggestions: Boolean
        get() = !searchResult?.recentTokens.isNullOrEmpty()

    private val hasTrendingTokenSuggestions: Boolean
        get() = !searchResult?.trendingTokens.isNullOrEmpty()

    private val selectedEmptyTokenMode: SearchSelectorHeaderCell.Mode
        get() = recentOrTrendingMode(
            emptyTokenMode,
            hasRecentTokenSuggestions,
            hasTrendingTokenSuggestions
        )

    private val visibleTokenMatches: List<MTokenBalance>
        get() {
            val result = searchResult ?: return emptyList()
            // The recent/trending lists belong to the empty-query state only.
            if (searchQuery.isNotEmpty()) return regularTokenMatches
            return when (selectedEmptyTokenMode) {
                SearchSelectorHeaderCell.Mode.RECENT -> result.recentTokens.orEmpty()
                SearchSelectorHeaderCell.Mode.TRENDING -> result.trendingTokens.orEmpty()
                SearchSelectorHeaderCell.Mode.SUGGEST -> emptyList()
            }
        }

    private val hasRecentDappSuggestions: Boolean
        get() = !searchResult?.recentDapps.isNullOrEmpty()

    private val hasTrendingDappSuggestions: Boolean
        get() = !searchResult?.trendingDapps.isNullOrEmpty()

    private val selectedEmptyDappMode: SearchSelectorHeaderCell.Mode
        get() = recentOrTrendingMode(
            emptyDappMode,
            hasRecentDappSuggestions,
            hasTrendingDappSuggestions
        )

    private fun recentOrTrendingMode(
        preferred: SearchSelectorHeaderCell.Mode,
        hasRecent: Boolean,
        hasTrending: Boolean
    ): SearchSelectorHeaderCell.Mode {
        val prefersTrending = preferred == SearchSelectorHeaderCell.Mode.TRENDING
        return if (selectsTrending(prefersTrending, hasRecent, hasTrending)) {
            SearchSelectorHeaderCell.Mode.TRENDING
        } else {
            SearchSelectorHeaderCell.Mode.RECENT
        }
    }

    private fun accessoryText(
        accessory: SearchBrowseAccessory,
        alternativeMode: SearchSelectorHeaderCell.Mode
    ): String? = when (accessory) {
        SearchBrowseAccessory.RECENT_TEXT ->
            LocaleController.getString(SearchSelectorHeaderCell.Mode.RECENT.titleKey)

        SearchBrowseAccessory.ALTERNATIVE_TEXT ->
            LocaleController.getString(alternativeMode.titleKey)

        SearchBrowseAccessory.TOGGLE, SearchBrowseAccessory.NONE -> null
    }

    private fun selectEmptyMode(
        mode: SearchSelectorHeaderCell.Mode,
        selectedMode: () -> SearchSelectorHeaderCell.Mode,
        select: () -> Unit
    ) {
        if (searchQuery.isNotEmpty() || mode == selectedMode()) return
        searchVC.switchSectionMode(select)
    }

    private val visibleDappMatches: List<IDapp>
        get() {
            val result = searchResult ?: return emptyList()
            if (searchQuery.isNotEmpty()) return regularDappMatches
            return when (selectedEmptyDappMode) {
                SearchSelectorHeaderCell.Mode.RECENT -> result.recentDapps.orEmpty()
                SearchSelectorHeaderCell.Mode.TRENDING -> result.trendingDapps.orEmpty()
                SearchSelectorHeaderCell.Mode.SUGGEST -> emptyList()
            }
        }

    private val hasRecentFuturesMarkets: Boolean
        get() = !searchResult?.recentFuturesMarkets.isNullOrEmpty()

    private val hasTrendingFuturesMarkets: Boolean
        get() = !searchResult?.trendingFuturesMarkets.isNullOrEmpty()

    private val selectedEmptyFuturesMode: SearchSelectorHeaderCell.Mode
        get() = if (selectsTrending(
                WGlobalStorage.getPrefersTrendingFuturesSearch(),
                hasRecentFuturesMarkets,
                hasTrendingFuturesMarkets
            )
        ) {
            SearchSelectorHeaderCell.Mode.TRENDING
        } else {
            SearchSelectorHeaderCell.Mode.RECENT
        }

    private val visibleFuturesMarkets: List<SearchTarget.FuturesMarket>
        get() {
            if (searchQuery.isNotEmpty()) return regularFuturesMatches
            val result = searchResult ?: return emptyList()
            return when (selectedEmptyFuturesMode) {
                SearchSelectorHeaderCell.Mode.RECENT -> result.recentFuturesMarkets
                SearchSelectorHeaderCell.Mode.TRENDING -> result.trendingFuturesMarkets
                SearchSelectorHeaderCell.Mode.SUGGEST -> emptyList()
            }
        }

    private val visibleRecentChats
        get() = selectVisibleAgentThreads(
            searchResult?.keyword,
            searchQuery,
            searchResult?.recentChats.orEmpty()
        )

    private val visibleSuggestedChats
        get() = if (searchQuery.isEmpty()) {
            searchResult?.suggestedChats.orEmpty()
        } else {
            emptyList()
        }

    private val isBrowsingChats: Boolean
        get() = searchQuery.isEmpty() && searchResult?.keyword == searchQuery

    private val isShowingSuggestedChats: Boolean
        get() = isBrowsingChats && selectsSuggestions(
            prefersSuggestedChats,
            hasChats = visibleRecentChats.isNotEmpty(),
            hasSuggestions = visibleSuggestedChats.isNotEmpty()
        )

    private val selectedChatsMode: SearchSelectorHeaderCell.Mode
        get() = if (isShowingSuggestedChats) {
            SearchSelectorHeaderCell.Mode.SUGGEST
        } else {
            SearchSelectorHeaderCell.Mode.RECENT
        }

    fun openBestMatch(): BestMatchResult {
        val result = searchResult?.takeIf { it.keyword == searchQuery }
            ?: return BestMatchResult.PENDING

        // A resolving address lookup can still outrank everything found so far, so wait for it
        // rather than opening a weaker match that the promoted row is about to replace.
        if (result.isWalletInfoLookupPending) return BestMatchResult.PENDING

        when (val target = bestMatchTarget) {
            is SearchTarget.WalletInfo -> searchVC.openWalletInfo(target.match)

            is SearchTarget.OwnWallet -> searchVC.openOwnWallet(target.match)

            is SearchTarget.Site -> searchVC.openInAppBrowser(
                InAppBrowserConfig(
                    url = target.site.url,
                    injectDappConnect = true,
                    saveInVisitedHistory = true
                )
            )

            is SearchTarget.Token -> searchVC.openToken(target.tokenBalance)

            is SearchTarget.FuturesMarket -> {
                if (!searchVC.openFuturesMarket(target)) return BestMatchResult.NOT_FOUND
            }

            is SearchTarget.Dapp -> searchVC.openDapp(target.dapp)

            is SearchTarget.Collectible -> searchVC.openCollectible(target.match)

            is SearchTarget.App -> searchVC.openAppEntry(target.entry)

            is SearchTarget.Website -> searchVC.openWebsite(target.website.url)

            is SearchTarget.Deeplink -> searchVC.openDeeplink(target.link)

            SearchTarget.AskAgent -> searchVC.openAgent(searchQuery)

            null -> return BestMatchResult.NOT_FOUND
        }
        return BestMatchResult.OPENED
    }

    fun bestMatchAction(): SearchBestMatchAction? {
        val typed = searchQuery
        if (typed.isBlank() || resolvingDomain != null) return null
        return when (val target = bestMatchTarget) {
            is SearchTarget.Website -> SearchWebIntent.website(typed)?.let {
                SearchBestMatchAction(typed, LocaleController.getString("Open Website"))
            }

            is SearchTarget.Deeplink -> DeeplinkParser.parse(typed.toUri())?.let {
                SearchBestMatchAction(typed, LocaleController.getString("Open in App"))
            }

            SearchTarget.AskAgent ->
                SearchBestMatchAction(
                    typed,
                    LocaleController.getString("Ask Agent"),
                    isAgent = true
                )

            is SearchTarget.Token -> standardAction(
                typed,
                target.tokenBalance.token?.let { TokenStore.getToken(it) }?.displayName,
                "Open Token"
            )

            is SearchTarget.FuturesMarket -> {
                val asset = PerpsStore.assetsById[target.assetId]
                standardAction(typed, asset?.let(::futuresMarketTitle), "Open")
            }

            is SearchTarget.Dapp -> standardAction(typed, target.dapp.name, "Open App")

            is SearchTarget.OwnWallet -> standardAction(
                typed,
                target.match.account.name.takeIf { it.isNotEmpty() }
                    ?: target.match.address?.formatStartEndAddress(),
                "Open Wallet"
            )

            is SearchTarget.WalletInfo -> standardAction(
                typed,
                target.match.name?.takeIf { it.isNotEmpty() }
                    ?: target.match.address.formatStartEndAddress(),
                "Open Wallet"
            )

            is SearchTarget.Collectible -> when (val match = target.match) {
                is ExploreVM.CollectibleMatch.Nft ->
                    standardAction(typed, match.nft.name, "Open Collectible")

                is ExploreVM.CollectibleMatch.Collection ->
                    standardAction(typed, match.collection.name, "Open Collection")
            }

            is SearchTarget.App -> standardAction(typed, target.entry.title, "Open")

            is SearchTarget.Site -> siteAction(typed, target.site)

            null -> null
        }
    }

    private fun standardAction(
        typed: String,
        suggestion: String?,
        titleKey: String
    ): SearchBestMatchAction? {
        if (suggestion.isNullOrEmpty() || !SearchTextNormalizer.hasPrefix(suggestion, typed)) {
            return null
        }
        return SearchBestMatchAction(suggestion, LocaleController.getString(titleKey))
    }

    private fun siteAction(
        typed: String,
        site: MExploreHistory.VisitedSite
    ): SearchBestMatchAction? {
        val uri = site.url.toUri()
        val host = uri.host ?: return null
        val suggestion =
            if (SearchTextNormalizer.hasPrefix(host, typed)) host else "${uri.scheme}://$host"
        if (!SearchTextNormalizer.hasPrefix(suggestion, typed)) return null
        return SearchBestMatchAction(suggestion, site.title)
    }

    fun openBestLink() {
        when (val target = bestMatchTarget) {
            is SearchTarget.Website -> searchVC.openWebsite(target.website.url)
            is SearchTarget.Deeplink -> searchVC.openDeeplink(target.link)
            else -> Unit
        }
    }

    override fun recyclerViewNumberOfSections(rv: RecyclerView): Int = SECTION_SECRET_NOTE + 1

    override fun recyclerViewNumberOfItems(rv: RecyclerView, section: Int): Int = when (section) {
        SECTION_CHATS -> {
            if (isBrowsingChats || visibleRecentChats.isNotEmpty()) 3 else 0
        }

        SECTION_MY_WALLETS -> {
            if (regularWalletMatches.isEmpty()) {
                0
            } else {
                3
            }
        }

        SECTION_BEST_MATCH -> {
            if (bestMatchTarget == null && resolvingDomain == null) 0 else 2
        }

        SECTION_RECENT_QUERIES -> {
            if (searchQuery.isEmpty() && !searchResult?.recentSearches.isNullOrEmpty()) {
                3
            } else {
                0
            }
        }

        SECTION_SUGGESTIONS -> {
            if (rankedWebsite == null &&
                bestMatchTarget !is SearchTarget.Site &&
                bestMatchTarget !is SearchTarget.Deeplink &&
                !displayedResult?.recentSearches.isNullOrEmpty() &&
                displayedResult?.noResultsFound != true
            ) {
                3
            } else {
                0
            }
        }

        SECTION_DAPPS -> {
            if (visibleDappMatches.isEmpty()) 0 else 3
        }

        SECTION_FUTURES -> if (visibleFuturesMarkets.isEmpty()) 0 else 3

        // Under the matches, a row that searches all of the add-on for the query
        SECTION_ADDON -> when {
            addonMatches.isEmpty() -> 0
            hasSecret -> 3
            else -> 4
        }

        SECTION_TOKENS -> {
            if (visibleTokenMatches.isNotEmpty()) {
                3
            } else {
                0
            }
        }

        SECTION_COLLECTIBLES -> {
            if (regularCollectibleMatches.isEmpty()) 0 else 3
        }

        SECTION_ACTIONS -> {
            if (regularActionMatches.isEmpty()) 0 else 3
        }

        SECTION_SETTINGS -> {
            if (regularSettingMatches.isEmpty()) 0 else 3
        }

        SECTION_AGENT -> {
            if (!isQueryOutgoing || bestMatchTarget is SearchTarget.AskAgent) 0 else 3
        }

        SECTION_SITES -> {
            if (regularSiteMatches.isEmpty()) 0 else 3
        }

        SECTION_GOOGLE -> {
            if (!isQueryOutgoing || isSearchQueryDeeplink) 0 else 3
        }

        SECTION_SECRET_NOTE -> if (hasSecret) 2 else 0

        else -> throw IllegalStateException("Unexpected search section: $section")
    }

    override fun recyclerViewCellType(rv: RecyclerView, indexPath: IndexPath): WCell.Type {
        if (indexPath.row == 0) {
            return when (indexPath.section) {
                SECTION_BEST_MATCH -> bestMatchCellType()

                SECTION_SECRET_NOTE -> SEARCH_NOTE_CELL

                SECTION_RECENT_QUERIES -> {
                    RECENT_SEARCH_TITLE_CELL
                }

                SECTION_CHATS,
                SECTION_TOKENS -> {
                    SEARCH_SELECTOR_TITLE_CELL
                }

                SECTION_DAPPS,
                SECTION_FUTURES -> {
                    SEARCH_SELECTOR_TITLE_CELL
                }

                else -> {
                    SEARCH_TITLE_CELL
                }
            }
        }
        if (indexPath.row == recyclerViewNumberOfItems(rv, indexPath.section) - 1) {
            return GAP_CELL
        }

        return when (indexPath.section) {
            SECTION_ADDON ->
                if (indexPath.row == 1) SEARCH_SECTION_CELL else SEARCH_ALL_ADDON_MATCHES_CELL

            SECTION_AGENT -> SEARCH_AGENT_CELL

            SECTION_GOOGLE -> SEARCH_GOOGLE_CELL

            SECTION_MY_WALLETS,
            SECTION_CHATS,
            SECTION_RECENT_QUERIES,
            SECTION_SUGGESTIONS,
            SECTION_TOKENS,
            SECTION_COLLECTIBLES,
            SECTION_DAPPS,
            SECTION_FUTURES,
            SECTION_ACTIONS,
            SECTION_SETTINGS,
            SECTION_SITES -> SEARCH_SECTION_CELL

            else -> throw IllegalStateException(
                "Unexpected search section: ${indexPath.section}"
            )
        }
    }

    private fun bestMatchCellType(): WCell.Type {
        if (resolvingDomain != null) return SEARCH_BEST_RESOLVING_DOMAIN_CELL
        return when (bestMatchTarget) {
            is SearchTarget.WalletInfo, is SearchTarget.OwnWallet -> SEARCH_BEST_WALLET_CELL
            is SearchTarget.Site -> SEARCH_MATCH_CELL
            is SearchTarget.Token -> SEARCH_BEST_TOKEN_CELL
            is SearchTarget.FuturesMarket -> SEARCH_BEST_FUTURES_MARKET_CELL
            is SearchTarget.Dapp -> SEARCH_BEST_DAPP_CELL
            is SearchTarget.Collectible -> SEARCH_BEST_NFT_CELL
            is SearchTarget.App -> SEARCH_BEST_APP_ITEM_CELL
            is SearchTarget.Website, is SearchTarget.Deeplink -> SEARCH_BEST_WEBSITE_CELL
            SearchTarget.AskAgent -> SEARCH_BEST_AGENT_CELL
            null -> SEARCH_BEST_TOKEN_CELL
        }
    }

    override fun recyclerViewConfigureCell(
        rv: RecyclerView,
        cellHolder: WCell.Holder,
        indexPath: IndexPath
    ) {
        if (configureGapCell(rv, cellHolder, indexPath)) return

        when (indexPath.section) {
            SECTION_CHATS -> {
                val recentChats = visibleRecentChats
                val suggestedChats = visibleSuggestedChats
                val isBrowsing = isBrowsingChats
                val showsSuggestions = isShowingSuggestedChats
                val selectedMode = selectedChatsMode
                val animated = searchVC.isSwitchingSectionMode
                if (indexPath.row == 0) {
                    val accessory = if (isBrowsing) {
                        chatsAccessory(recentChats.isNotEmpty(), suggestedChats.isNotEmpty())
                    } else {
                        SearchBrowseAccessory.NONE
                    }
                    (cellHolder.cell as SearchSelectorHeaderCell).configure(
                        title = LocaleController.getString(
                            if (isBrowsing) "Chats" else "Recent Chats"
                        ),
                        showsSelector = accessory == SearchBrowseAccessory.TOGGLE,
                        selectedMode = selectedMode,
                        alternativeMode = SearchSelectorHeaderCell.Mode.SUGGEST,
                        topRounding = topRounding(indexPath),
                        accessoryText = accessoryText(
                            accessory,
                            SearchSelectorHeaderCell.Mode.SUGGEST
                        ),
                        animated = animated,
                        onModeSelected = { mode ->
                            val prefersSuggestions = mode == SearchSelectorHeaderCell.Mode.SUGGEST
                            selectEmptyMode(mode, { selectedChatsMode }) {
                                prefersSuggestedChats = prefersSuggestions
                            }
                        }
                    )
                } else if (showsSuggestions) {
                    (cellHolder.cell as SearchSectionCell).configure(
                        suggestedChats.size,
                        44.dp,
                        SEARCH_CHAT_HINT_CELL,
                        contentIdentity = suggestedChats.map { it.id },
                        maximumItemWidths = SearchChatHintCell.hintCellWidths(
                            context,
                            suggestedChats
                        ),
                        rowSpacing = 12.dp,
                        verticalPadding = 12.dp,
                        horizontalEndSpacing = SearchChatHintCell.SECTION_END_SPACING.dp,
                        animated = animated,
                        createCell = { searchVC.createCell(SEARCH_CHAT_HINT_CELL) },
                        configureCell = { cell, itemIndex, _ ->
                            (cell as SearchChatHintCell).configure(suggestedChats[itemIndex])
                        }
                    )
                } else if (recentChats.isEmpty()) {
                    (cellHolder.cell as SearchSectionCell).configure(
                        1,
                        60.dp,
                        SEARCH_RECENT_CHAT_CELL,
                        contentIdentity = START_CHAT_ROW,
                        animated = animated,
                        createCell = { searchVC.createCell(SEARCH_RECENT_CHAT_CELL) },
                        configureCell = { cell, _, isLastItem ->
                            (cell as SearchRecentChatCell).configureStart(isLastItem)
                        }
                    )
                } else {
                    (cellHolder.cell as SearchSectionCell).configure(
                        recentChats.size,
                        60.dp,
                        SEARCH_RECENT_CHAT_CELL,
                        contentIdentity = recentChats.map { it.thread.id },
                        animated = animated,
                        createCell = { searchVC.createCell(SEARCH_RECENT_CHAT_CELL) },
                        configureCell = { cell, itemIndex, isLastItem ->
                            (cell as SearchRecentChatCell).configure(
                                recentChats[itemIndex],
                                isLastItem
                            )
                        }
                    )
                }
            }

            SECTION_MY_WALLETS -> {
                if (indexPath.row == 0) {
                    configureSectionHeader(
                        cellHolder,
                        indexPath,
                        LocaleController.getString("Wallets")
                    )
                } else {
                    val wallets = regularWalletMatches
                    (cellHolder.cell as SearchSectionCell).configure(
                        wallets.size,
                        60.dp,
                        SEARCH_WALLET_CELL,
                        contentIdentity = wallets.map { it.account.accountId },
                        createCell = { searchVC.createCell(SEARCH_WALLET_CELL) },
                        configureCell = { cell, itemIndex, isLastItem ->
                            (cell as SearchWalletCell).configure(
                                wallets[itemIndex],
                                isLastItem,
                                hasOpaqueBackground = false
                            )
                        }
                    )
                }
            }

            // One promoted row, captioned by whatever kind the ranker put first.
            SECTION_BEST_MATCH -> {
                val bestMatchCell = cellHolder.cell as SearchBestMatchCell
                resolvingDomain?.let { domain ->
                    bestMatchCell.configure(LocaleController.getString("View Wallet"))
                    (bestMatchCell.contentCell as SearchResolvingDomainCell).configure(domain)
                    return
                }
                when (val target = bestMatchTarget) {
                    is SearchTarget.WalletInfo -> {
                        bestMatchCell.configure(LocaleController.getString("View Wallet"))
                        (bestMatchCell.contentCell as SearchWalletCell).configure(
                            target.match,
                            isLastItem = true,
                            hasOpaqueBackground = false
                        )
                    }

                    is SearchTarget.OwnWallet -> {
                        bestMatchCell.configure(LocaleController.getString("Wallet"))
                        (bestMatchCell.contentCell as SearchWalletCell).configure(
                            target.match,
                            isLastItem = true,
                            hasOpaqueBackground = false
                        )
                    }

                    is SearchTarget.Site -> {
                        bestMatchCell.configure(LocaleController.getString("Site"))
                        (bestMatchCell.contentCell as SearchHistoryCell).configure(
                            target.site,
                            isLastItem = true,
                            hasOpaqueBackground = false,
                            onTap = {
                                searchVC.openInAppBrowser(
                                    InAppBrowserConfig(
                                        url = target.site.url,
                                        injectDappConnect = true,
                                        saveInVisitedHistory = true
                                    )
                                )
                            }
                        )
                    }

                    is SearchTarget.Token -> {
                        val account = AccountStore.activeAccount ?: return
                        bestMatchCell.configure(LocaleController.getString("Token"))
                        (bestMatchCell.contentCell as TokenCell).configure(
                            account.accountId,
                            account.isMultichain,
                            target.tokenBalance,
                            isPinned = false,
                            isFirst = false,
                            isLast = true
                        )
                    }

                    is SearchTarget.FuturesMarket -> {
                        bestMatchCell.configure(LocaleController.getString("Futures"))
                        configureFuturesMarket(
                            bestMatchCell.contentCell as TokenCell,
                            target,
                            isLast = true
                        )
                    }

                    is SearchTarget.Dapp -> {
                        bestMatchCell.configure(LocaleController.getString("App"))
                        (bestMatchCell.contentCell as SearchDappCell).configure(
                            target.dapp,
                            isLastItem = true,
                            hasOpaqueBackground = false
                        )
                    }

                    is SearchTarget.Collectible -> {
                        bestMatchCell.configure(LocaleController.getString("Collectible"))
                        (bestMatchCell.contentCell as SearchCollectibleCell).configure(
                            target.match,
                            isLastItem = true,
                            hasOpaqueBackground = false
                        )
                    }

                    is SearchTarget.App -> {
                        bestMatchCell.configure(
                            LocaleController.getString(
                                if (target.entry.isAction) "Action" else "Settings"
                            )
                        )
                        (bestMatchCell.contentCell as SearchAppItemCell).configure(
                            target.entry,
                            isLastItem = true,
                            hasOpaqueBackground = false
                        )
                    }

                    is SearchTarget.Website -> {
                        bestMatchCell.configure(LocaleController.getString("Open Website"))
                        (bestMatchCell.contentCell as SearchItemCell).configure(
                            target.website.displayText,
                            isLastItem = true,
                            hasOpaqueBackground = false
                        )
                    }

                    is SearchTarget.Deeplink -> {
                        bestMatchCell.configure(LocaleController.getString("Open in App"))
                        (bestMatchCell.contentCell as SearchItemCell).configure(
                            target.link,
                            isLastItem = true,
                            hasOpaqueBackground = false
                        )
                    }

                    SearchTarget.AskAgent -> {
                        bestMatchCell.configure(LocaleController.getString("Ask Agent"))
                        (bestMatchCell.contentCell as SearchItemCell).configure(
                            searchQuery,
                            isLastItem = true,
                            hasOpaqueBackground = false
                        )
                    }

                    null -> return
                }
            }

            SECTION_RECENT_QUERIES -> {
                if (indexPath.row == 0) {
                    (cellHolder.cell as HeaderCell).apply {
                        findViewWithTag<WButton>(CLEAR_ALL_BUTTON_TAG).isGone = false
                    }
                    configureSectionHeader(
                        cellHolder,
                        indexPath,
                        LocaleController.getString("Recent Searches")
                    )
                } else {
                    val recentSearches = searchResult?.recentSearches.orEmpty()
                    (cellHolder.cell as SearchSectionCell).configure(
                        recentSearches.size,
                        50.dp,
                        SEARCH_SEARCHED_CELL,
                        contentIdentity = recentSearches.map { it.title },
                        createCell = { searchVC.createCell(SEARCH_SEARCHED_CELL) },
                        configureCell = { cell, itemIndex, isLastItem ->
                            (cell as SearchItemCell).configure(
                                recentSearches[itemIndex].title,
                                isLastItem,
                                hasOpaqueBackground = false
                            )
                        }
                    )
                }
            }

            SECTION_SUGGESTIONS -> {
                if (indexPath.row == 0) {
                    configureSectionHeader(
                        cellHolder,
                        indexPath,
                        LocaleController.getString("Recent Searches")
                    )
                } else {
                    val suggestions = displayedResult?.recentSearches.orEmpty()
                    (cellHolder.cell as SearchSectionCell).configure(
                        suggestions.size,
                        60.dp,
                        SEARCH_HISTORY_CELL,
                        contentIdentity = suggestions.map { it.title },
                        createCell = { searchVC.createCell(SEARCH_HISTORY_CELL) },
                        configureCell = { cell, itemIndex, isLastItem ->
                            val search = suggestions[itemIndex]
                            (cell as SearchHistoryCell).configure(
                                search,
                                isLastItem,
                                hasOpaqueBackground = false,
                                onTap = {
                                    searchVC.sendOut(search.title) {
                                        val (isValidUrl, uri) =
                                            InAppBrowserVC.convertToUri(search.title)
                                        searchVC.openInAppBrowser(
                                            InAppBrowserConfig(
                                                url = uri.toString(),
                                                injectDappConnect = true,
                                                saveInVisitedHistory = isValidUrl
                                            )
                                        )
                                    }
                                }
                            )
                        }
                    )
                }
            }

            SECTION_DAPPS -> {
                if (indexPath.row == 0) {
                    val accessory = if (searchQuery.isEmpty()) {
                        recentOrTrendingAccessory(
                            hasRecentDappSuggestions,
                            hasTrendingDappSuggestions
                        )
                    } else {
                        SearchBrowseAccessory.NONE
                    }
                    (cellHolder.cell as SearchSelectorHeaderCell).configure(
                        title = LocaleController.getString("Apps"),
                        showsSelector = accessory == SearchBrowseAccessory.TOGGLE,
                        selectedMode = selectedEmptyDappMode,
                        alternativeMode = SearchSelectorHeaderCell.Mode.TRENDING,
                        topRounding = topRounding(indexPath),
                        accessoryText = accessoryText(
                            accessory,
                            SearchSelectorHeaderCell.Mode.TRENDING
                        ),
                        animated = searchVC.isSwitchingSectionMode,
                        onModeSelected = { mode ->
                            selectEmptyMode(mode, { selectedEmptyDappMode }) {
                                emptyDappMode = mode
                            }
                        }
                    )
                } else {
                    val dapps = visibleDappMatches
                    (cellHolder.cell as SearchSectionCell).configure(
                        dapps.size,
                        60.dp,
                        SEARCH_DAPP_CELL,
                        contentIdentity = dapps.map { it.url ?: it.name.orEmpty() },
                        animated = searchVC.isSwitchingSectionMode,
                        createCell = { searchVC.createCell(SEARCH_DAPP_CELL) },
                        configureCell = { cell, itemIndex, isLastItem ->
                            (cell as SearchDappCell).configure(
                                dapps[itemIndex],
                                isLastItem,
                                hasOpaqueBackground = false
                            )
                        }
                    )
                }
            }

            SECTION_FUTURES -> {
                if (indexPath.row == 0) {
                    val accessory = if (searchQuery.isEmpty()) {
                        recentOrTrendingAccessory(
                            hasRecentFuturesMarkets,
                            hasTrendingFuturesMarkets
                        )
                    } else {
                        SearchBrowseAccessory.NONE
                    }
                    (cellHolder.cell as SearchSelectorHeaderCell).configure(
                        title = LocaleController.getString("Futures"),
                        showsSelector = accessory == SearchBrowseAccessory.TOGGLE,
                        selectedMode = selectedEmptyFuturesMode,
                        alternativeMode = SearchSelectorHeaderCell.Mode.TRENDING,
                        topRounding = topRounding(indexPath),
                        accessoryText = accessoryText(
                            accessory,
                            SearchSelectorHeaderCell.Mode.TRENDING
                        ),
                        animated = searchVC.isSwitchingSectionMode,
                        onModeSelected = { mode ->
                            selectEmptyMode(mode, { selectedEmptyFuturesMode }) {
                                WGlobalStorage.setPrefersTrendingFuturesSearch(
                                    mode == SearchSelectorHeaderCell.Mode.TRENDING
                                )
                            }
                        }
                    )
                } else {
                    val markets = visibleFuturesMarkets
                    (cellHolder.cell as SearchSectionCell).configure(
                        markets.size,
                        60.dp,
                        SEARCH_FUTURES_MARKET_CELL,
                        contentIdentity = markets,
                        animated = searchVC.isSwitchingSectionMode,
                        createCell = { searchVC.createCell(SEARCH_FUTURES_MARKET_CELL) },
                        configureCell = { cell, itemIndex, isLastItem ->
                            val target = markets[itemIndex]
                            configureFuturesMarket(cell as TokenCell, target, isLastItem)
                        }
                    )
                }
            }

            SECTION_ADDON -> {
                val rows = UiAddon.searchAddon?.searchRows ?: return
                when (indexPath.row) {
                    0 -> configureSectionHeader(
                        cellHolder,
                        indexPath,
                        LocaleController.getString(rows.titleKey)
                    )

                    1 -> {
                        val matches = addonMatches
                        (cellHolder.cell as SearchSectionCell).configure(
                            matches.size,
                            rows.rowHeight.dp,
                            SEARCH_ADDON_MATCH_CELL,
                            contentIdentity = matches.map(rows::identity),
                            bottomRadius = if (hasSecret) ViewConstants.BLOCK_RADIUS.dp else 0f,
                            createCell = { searchVC.createCell(SEARCH_ADDON_MATCH_CELL) },
                            configureCell = { cell, itemIndex, _ ->
                                rows.configureCell(cell, matches[itemIndex])
                            }
                        )
                    }

                    else -> (cellHolder.cell as SearchItemCell).configure(
                        LocaleController.getString(rows.showAllKey),
                        isLastItem = true
                    )
                }
            }

            SECTION_TOKENS -> {
                if (indexPath.row == 0) {
                    val accessory = if (searchQuery.isEmpty()) {
                        recentOrTrendingAccessory(
                            hasRecentTokenSuggestions,
                            hasTrendingTokenSuggestions
                        )
                    } else {
                        SearchBrowseAccessory.NONE
                    }
                    (cellHolder.cell as SearchSelectorHeaderCell).configure(
                        title = LocaleController.getString("Tokens and Stocks"),
                        showsSelector = accessory == SearchBrowseAccessory.TOGGLE,
                        selectedMode = selectedEmptyTokenMode,
                        alternativeMode = SearchSelectorHeaderCell.Mode.TRENDING,
                        topRounding = topRounding(indexPath),
                        accessoryText = accessoryText(
                            accessory,
                            SearchSelectorHeaderCell.Mode.TRENDING
                        ),
                        animated = searchVC.isSwitchingSectionMode,
                        onModeSelected = { mode ->
                            selectEmptyMode(mode, { selectedEmptyTokenMode }) {
                                emptyTokenMode = mode
                            }
                        }
                    )
                } else {
                    val account = AccountStore.activeAccount ?: return
                    val tokens = visibleTokenMatches
                    (cellHolder.cell as SearchSectionCell).configure(
                        tokens.size,
                        60.dp,
                        SEARCH_TOKEN_CELL,
                        contentIdentity = tokens.map { it.token },
                        animated = searchVC.isSwitchingSectionMode,
                        createCell = { searchVC.createCell(SEARCH_TOKEN_CELL) },
                        configureCell = { cell, itemIndex, isLastItem ->
                            (cell as TokenCell).configure(
                                account.accountId,
                                account.isMultichain,
                                tokens[itemIndex],
                                isPinned = false,
                                isFirst = false,
                                isLast = isLastItem
                            )
                        }
                    )
                }
            }

            SECTION_COLLECTIBLES -> {
                if (indexPath.row == 0) {
                    configureSectionHeader(
                        cellHolder,
                        indexPath,
                        LocaleController.getString("Collectibles")
                    )
                } else {
                    val collectibles = regularCollectibleMatches
                    (cellHolder.cell as SearchSectionCell).configure(
                        collectibles.size,
                        60.dp,
                        SEARCH_COLLECTIBLE_CELL,
                        contentIdentity = collectibles.map { match ->
                            when (match) {
                                is ExploreVM.CollectibleMatch.Nft -> "nft:${match.nft.address}"

                                is ExploreVM.CollectibleMatch.Collection ->
                                    "collection:${match.collection.address}"
                            }
                        },
                        createCell = { searchVC.createCell(SEARCH_COLLECTIBLE_CELL) },
                        configureCell = { cell, itemIndex, isLastItem ->
                            (cell as SearchCollectibleCell).configure(
                                collectibles[itemIndex],
                                isLastItem,
                                hasOpaqueBackground = false
                            )
                        }
                    )
                }
            }

            SECTION_ACTIONS -> configureAppEntrySection(
                cellHolder,
                indexPath,
                LocaleController.getString("Actions"),
                regularActionMatches
            )

            SECTION_SETTINGS -> configureAppEntrySection(
                cellHolder,
                indexPath,
                LocaleController.getString("Settings"),
                regularSettingMatches
            )

            SECTION_AGENT -> {
                if (indexPath.row == 0) {
                    configureSectionHeader(
                        cellHolder,
                        indexPath,
                        LocaleController.getString("Ask Agent")
                    )
                } else {
                    (cellHolder.cell as SearchItemCell).configure(
                        searchQuery,
                        isLastItem = true
                    )
                }
            }

            SECTION_SITES -> {
                if (indexPath.row == 0) {
                    configureSectionHeader(
                        cellHolder,
                        indexPath,
                        LocaleController.getString("Sites")
                    )
                } else {
                    val visitedSites = regularSiteMatches
                    (cellHolder.cell as SearchSectionCell).configure(
                        visitedSites.size,
                        60.dp,
                        SEARCH_HISTORY_CELL,
                        contentIdentity = visitedSites.map { it.url },
                        createCell = { searchVC.createCell(SEARCH_HISTORY_CELL) },
                        configureCell = { cell, itemIndex, isLastItem ->
                            val site = visitedSites[itemIndex]
                            (cell as SearchHistoryCell).configure(
                                site,
                                isLastItem,
                                hasOpaqueBackground = false,
                                onTap = {
                                    searchVC.openInAppBrowser(
                                        InAppBrowserConfig(
                                            url = site.url,
                                            injectDappConnect = true,
                                            saveInVisitedHistory = true
                                        )
                                    )
                                }
                            )
                        }
                    )
                }
            }

            SECTION_GOOGLE -> {
                if (indexPath.row == 0) {
                    configureSectionHeader(
                        cellHolder,
                        indexPath,
                        LocaleController.getString("Search in Google")
                    )
                } else {
                    (cellHolder.cell as SearchItemCell).configure(
                        searchQuery,
                        isLastItem = true
                    )
                }
            }

            SECTION_SECRET_NOTE -> (cellHolder.cell as SearchNoteCell).configure(
                LocaleController.getString("\$search_request_blocked_by_security_policy"),
                isFirst = topRounding(indexPath) == HeaderCell.TopRounding.FIRST_ITEM
            )
        }
    }

    private fun futuresMarketTitle(asset: MApiPerpsListedAsset): String {
        val name = asset.displayName ?: asset.symbol
        return if (asset.isRwaStock) TokenNameHelper.strippingRwaLabel(name, asset.label) else name
    }

    private fun configureFuturesMarket(
        cell: TokenCell,
        target: SearchTarget.FuturesMarket,
        isLast: Boolean
    ) {
        val asset = PerpsStore.assetsById[target.assetId]
        val values = searchResult?.futuresRows?.get(target.assetId)
        val position = values?.position
        val token = asset?.let {
            MToken(
                JSONObject().apply {
                    put("tokenId", "perps/${it.id}")
                    put("symbol", it.symbol)
                    put("name", it.displayName ?: it.symbol)
                    put("image", it.image)
                    if (it.isRwaStock) put("label", it.label)
                    it.keywords?.let { keywords -> put("keywords", JSONArray(keywords)) }
                }
            )
        }
        val amount = position?.let {
            val side = "${it.side.title} ${it.leverage}x"
            if (LocaleController.isRTL) "\u2068$side\u2069" else side
        } ?: asset?.symbol
        cell.configureMarketSearchResult(
            token = token,
            price = values?.markPrice?.takeIf { it.isFinite() }?.toPriceString()
                ?: "—".takeIf { asset != null },
            amount = amount,
            positionValue = position?.equity?.toDoubleOrNull()?.takeIf { it.isFinite() }
                ?.toFuturesAmountString() ?: "—".takeIf { position != null },
            isLast = isLast,
            onClick = if (asset == null) null else ({ searchVC.openFuturesMarket(target) })
        )
    }

    private fun configureAppEntrySection(
        cellHolder: WCell.Holder,
        indexPath: IndexPath,
        title: String,
        entries: List<AppSearchEntry>
    ) {
        if (indexPath.row == 0) {
            configureSectionHeader(cellHolder, indexPath, title)
        } else {
            (cellHolder.cell as SearchSectionCell).configure(
                entries.size,
                60.dp,
                SEARCH_APP_ITEM_CELL,
                contentIdentity = entries.map { it.id },
                createCell = { searchVC.createCell(SEARCH_APP_ITEM_CELL) },
                configureCell = { cell, itemIndex, isLastItem ->
                    (cell as SearchAppItemCell).configure(
                        entries[itemIndex],
                        isLastItem,
                        hasOpaqueBackground = false
                    )
                }
            )
        }
    }

    private fun configureSectionHeader(
        cellHolder: WCell.Holder,
        indexPath: IndexPath,
        title: String
    ) {
        (cellHolder.cell as HeaderCell).configure(
            title,
            titleColor = WColor.Tint,
            topRounding = topRounding(indexPath)
        )
    }

    private companion object {
        const val SEARCH_FUTURES_RESULT_LIMIT = 9
        const val START_CHAT_ROW = "start-chat"
    }
}
