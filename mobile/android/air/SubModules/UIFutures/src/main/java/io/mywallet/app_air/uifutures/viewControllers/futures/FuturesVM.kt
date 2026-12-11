package io.mywallet.app_air.uifutures.viewControllers.futures

import io.mywallet.app_air.uifutures.viewControllers.futures.cells.forActivityCard
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.FuturesOnboarding
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.FuturesStoryMediaCache
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.FuturesWalletRestriction
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.PerpsRegionAccess
import io.mywallet.app_air.walletcore.moshi.MApiPerpsFill
import io.mywallet.app_air.walletcore.moshi.MApiPerpsListedAsset
import io.mywallet.app_air.walletcore.moshi.MApiPerpsMarketSection
import io.mywallet.app_air.walletcore.moshi.MApiPerpsNativePosition
import io.mywallet.app_air.walletcore.moshi.MApiPerpsOnboarding
import io.mywallet.app_air.walletcore.moshi.MApiPerpsSnapshot
import io.mywallet.app_air.walletcore.moshi.PERPS_LAYOUT_ROWS
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.OperationsStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import java.lang.ref.WeakReference

class FuturesVM(delegate: Delegate) : WalletCore.EventObserver {
    interface Delegate {
        fun futuresUpdated()
    }

    private val delegate = WeakReference(delegate)
    private var observingWalletCore = false

    var snapshot: MApiPerpsSnapshot? = null
        private set

    var positions: List<MApiPerpsNativePosition> = emptyList()
        private set

    var activities: List<MApiPerpsFill> = emptyList()
        private set

    var isLoading = false
        private set

    /** Why positions could not be loaded. */
    var positionsStatus: String? = null
        private set

    internal var walletRestriction: FuturesWalletRestriction? = null
        private set

    var isPositionsStatusRetryable = false
        private set

    /** Not refreshed since this account was shown. */
    var isStale = false
        private set

    var isLoadingActivities = false
        private set

    private var shownAccountId: String? = null
    private var hasFreshSnapshot = false

    /** More activities than the card shows; it ends with Show All. */
    var hasMoreActivities = false
        private set

    /** Default-book markets, the most traded first. */
    var markets: List<MApiPerpsListedAsset> = emptyList()
        private set

    var showsOnboarding = false
        private set

    /** What the user's region leaves, when it limits an account that could otherwise trade. */
    var regionAccess: PerpsRegionAccess? = null
        private set

    private var prefetchedOnboarding: MApiPerpsOnboarding? = null

    /** Backend Futures sections, or all [markets] in one group when the backend has none. */
    var marketGroups: List<MApiPerpsMarketSection> = emptyList()
        private set

    fun start() {
        if (observingWalletCore) return
        observingWalletCore = true
        WalletCore.registerObserver(this)
        rebuild()
        refresh()
    }

    fun stop() {
        if (!observingWalletCore) return
        observingWalletCore = false
        WalletCore.unregisterObserver(this)
        isShown = false
    }

    /** While shown, markets follow the SDK's catalogue refreshes. */
    var isShown = false
        set(value) {
            field = value
            if (value) PerpsStore.watch(this) else PerpsStore.unwatch(this)
        }

    fun refresh() {
        if (!observingWalletCore) return
        PerpsStore.refresh()
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.PerpsUpdated,
            WalletEvent.PerpsPricesUpdated,
            is WalletEvent.AccountChanged,
            WalletEvent.OperationsUpdated,
            WalletEvent.FuturesAvailabilityChanged -> rebuild()

            WalletEvent.PerpsAssetsUpdated -> if (isShown) PerpsStore.loadSnapshot(force = true)

            WalletEvent.SideGuttersChanged -> delegate.get()?.futuresUpdated()

            else -> {}
        }
    }

    private fun rebuild() {
        val accountId = AccountStore.activeAccountId
        // Futures orders that move funds show as operations
        accountId?.let(OperationsStore::load)
        isLoading = PerpsStore.isLoadingPositions(accountId)
        val (fills, hasMoreFills) =
            PerpsStore.fillsFor(accountId).orEmpty().forActivityCard(VISIBLE_ACTIVITIES)
        hasMoreActivities = hasMoreFills || PerpsStore.hasMoreFills(accountId)
        snapshot = PerpsStore.snapshotFor(accountId)
        val account = AccountStore.activeAccount
        walletRestriction = FuturesWalletRestriction.forAccount(account)
        val unsupportedKey = "PerpsUnsupportedAccount".takeIf { account?.isMainnet == false }
        val errorKey = PerpsStore.snapshotError(accountId)?.takeIf { snapshot == null }
        positionsStatus = (unsupportedKey ?: errorKey)?.let(LocaleController::getString)
        isPositionsStatusRetryable = unsupportedKey == null && errorKey != null
        if (accountId != shownAccountId) {
            shownAccountId = accountId
            hasFreshSnapshot = false
        }
        val isSnapshotStale = PerpsStore.isSnapshotStale(accountId)
        if (snapshot != null && !isSnapshotStale) hasFreshSnapshot = true
        isStale = isSnapshotStale && !hasFreshSnapshot
        regionAccess = ConfigStore.perpsRegionAccess.takeIf {
            it != PerpsRegionAccess.AVAILABLE && walletRestriction == null && unsupportedKey == null
        }
        // The onboarding invites a first trade, which the region doesn't allow
        showsOnboarding =
            walletRestriction == null && unsupportedKey == null && accountId != null &&
            regionAccess == null &&
            PerpsStore.onboarding?.stories?.isNotEmpty() == true &&
            PerpsStore.isNewToFutures(accountId) &&
            FuturesOnboarding.BANNER_ID !in WGlobalStorage.getDismissedHomeBannerIds(accountId)
        if (showsOnboarding) PerpsStore.onboarding?.let(::prefetchOnboarding)
        positions = snapshot?.openPositions.orEmpty()
        activities = fills
        isLoadingActivities = fills.isEmpty() && PerpsStore.isLoadingFills(accountId)
        markets = PerpsStore.assetsById.values
            .filter { it.dex.isEmpty() && it.isDelisted != true }
            .sortedByDescending { it.volume24h }
        val groups = PerpsStore.marketSections?.mapNotNull { section ->
            val sectionMarkets = section.assets
                .filter { it.isDelisted != true }
                .takeIf { it.isNotEmpty() }
                ?: return@mapNotNull null
            section.copy(assets = sectionMarkets)
        } ?: listOf(
            MApiPerpsMarketSection(
                id = ALL_MARKETS_GROUP_ID,
                title = LocaleController.getString("Futures Market"),
                layout = PERPS_LAYOUT_ROWS,
                mobileLimit = VISIBLE_MARKETS,
                assets = markets
            )
        ).filter { it.assets.isNotEmpty() }
        marketGroups = groups
        delegate.get()?.futuresUpdated()
    }

    fun dismissOnboarding() {
        val accountId = AccountStore.activeAccountId ?: return
        WGlobalStorage.dismissHomeBanner(accountId, FuturesOnboarding.BANNER_ID)
        rebuild()
    }

    private fun prefetchOnboarding(onboarding: MApiPerpsOnboarding) {
        if (prefetchedOnboarding == onboarding) return
        prefetchedOnboarding = onboarding
        FuturesStoryMediaCache.prefetch(
            ApplicationContextHolder.applicationContext,
            onboarding.stories
        ) { isComplete ->
            if (!isComplete && prefetchedOnboarding === onboarding) prefetchedOnboarding = null
        }
    }

    companion object {
        const val ALL_MARKETS_GROUP_ID = "app:allMarkets"

        private const val VISIBLE_ACTIVITIES = 5
        private const val VISIBLE_MARKETS = 10
    }
}
