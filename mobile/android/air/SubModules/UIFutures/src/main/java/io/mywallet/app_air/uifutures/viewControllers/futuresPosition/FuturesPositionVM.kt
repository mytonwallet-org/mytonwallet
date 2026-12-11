package io.mywallet.app_air.uifutures.viewControllers.futuresPosition

import io.mywallet.app_air.uicomponents.widgets.chart.WLineChartAnnotations
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.forActivityCard
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.FuturesQuoteResult
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.PERPS_QUOTE_FAILED
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.prepareFuturesQuote
import io.mywallet.app_air.walletbasecontext.utils.MHistoryTimePeriod
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.moshi.MApiPerpsDraftRequest
import io.mywallet.app_air.walletcore.moshi.MApiPerpsFill
import io.mywallet.app_air.walletcore.moshi.MApiPerpsListedAsset
import io.mywallet.app_air.walletcore.moshi.MApiPerpsNativePosition
import io.mywallet.app_air.walletcore.moshi.PERPS_UNIT_CURRENCY
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.PerpsStore
import java.lang.ref.WeakReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

internal fun MApiPerpsNativePosition.closeDraft() = MApiPerpsDraftRequest(
    assetId = assetId,
    side = side,
    amount = "0",
    unit = PERPS_UNIT_CURRENCY,
    leverage = leverage,
    editing = true,
    close = true
)

class FuturesPositionVM(private val coin: String, accountId: String?, delegate: Delegate) :
    WalletCore.EventObserver {
    interface Delegate {
        fun positionUpdated()
        fun priceDataUpdated()
        fun chartAnnotationsUpdated()
    }

    private val delegate = WeakReference(delegate)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    /** The period whose chart was last requested; `null` until the asset is known. */
    private var historyPeriod: MHistoryTimePeriod? = null
    private var isDestroyed = false
    private var chartRefreshJob: Job? = null
    private var closeEstimateJob: Job? = null
    private var marketHistoryJob: Job? = null

    var accountId = accountId
        private set

    var asset: MApiPerpsListedAsset? = null
        private set

    /** The open position in this market, or `null` once the account's positions show there is none. */
    var position: MApiPerpsNativePosition? = null
        private set
    var activities: List<MApiPerpsFill> = emptyList()
        private set

    /** More activities of this market than the card shows; it ends with Show All. */
    var hasMoreActivities = false
        private set
    private var marketFills: List<MApiPerpsFill> = emptyList()

    private var marketHistory: List<MApiPerpsFill> = emptyList()

    var historyData: Array<Array<Double>>? = null
        private set

    val chartAnnotations: WLineChartAnnotations?
        get() = position?.let { position ->
            val accountFillIds = marketFills.mapTo(HashSet()) { it.identity }
            val fills = marketFills + marketHistory.filter { it.identity !in accountFillIds }
            buildPositionChartAnnotations(position, fills)
        }

    /** Remembered per account, as the token screen remembers its period. */
    var selectedPeriod: MHistoryTimePeriod = accountId
        ?.let(WGlobalStorage::currentFuturesPeriod)
        ?.let { value -> MHistoryTimePeriod.entries.find { it.value == value } }
        ?: MHistoryTimePeriod.DAY
        set(value) {
            if (field == value) return
            field = value
            accountId?.let {
                WGlobalStorage.setCurrentFuturesPeriod(it, value.value)
            }
            historyData = null
            delegate.get()?.priceDataUpdated()
            loadPriceHistory()
        }

    val displayName: String
        get() = asset?.displayName ?: asset?.symbol ?: coin

    val description: String?
        get() = asset?.description

    /** Stand-in token for the price chart, which shows its USD price. */
    val chartToken: MToken?
        get() {
            val asset = asset ?: return null
            val context = asset.context
            val markPrice = context?.markPx?.toDoubleOrNull() ?: return null
            val percentChange24h = context.percentChange24h ?: context.prevDayPx
                ?.toDoubleOrNull()
                ?.takeIf { it > 0 }
                ?.let { (markPrice / it - 1) * 100 }
            return MToken(
                JSONObject().apply {
                    put("tokenId", "$CHART_TOKEN_ID_PREFIX$coin")
                    put("symbol", asset.symbol)
                    put("name", displayName)
                    put("decimals", CHART_DECIMALS)
                    put("priceUsd", markPrice)
                    asset.image?.let { put("image", it) }
                    percentChange24h?.let { put("percentChange24h", it) }
                }
            )
        }

    fun start() {
        WalletCore.registerObserver(this)
        rebuild()
        refresh()
    }

    fun switchAccount(accountId: String) {
        if (this.accountId == accountId) return
        this.accountId = accountId
        position = null
        activities = emptyList()
        hasMoreActivities = false
        marketFills = emptyList()
        marketHistory = emptyList()
        marketHistoryJob?.cancel()
        marketHistoryJob = null
        rebuild()
    }

    fun onDestroy() {
        isDestroyed = true
        scope.cancel()
        WalletCore.unregisterObserver(this)
    }

    /** Quotes closing the whole position, for review. */
    fun prepareClose(onResult: (FuturesQuoteResult) -> Unit) {
        val position = position
        val asset = position?.asset?.id
        val accountId = accountId
        if (position == null || asset == null || accountId == null) {
            return onResult(FuturesQuoteResult(null, PERPS_QUOTE_FAILED))
        }
        closeEstimateJob?.cancel()
        closeEstimateJob = scope.launch {
            onResult(
                prepareFuturesQuote(accountId, position.closeDraft(), loadsFunding = false)
            )
        }
    }

    fun refresh() {
        PerpsStore.refresh()
        if (marketHistoryJob?.isActive != true) loadMarketHistory()
    }

    /** Keeps the mark price, P&L and liquidation live while the screen is shown. */
    fun startPolling() {
        PerpsStore.watch(this)
    }

    fun stopPolling() {
        PerpsStore.unwatch(this)
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.PerpsUpdated -> rebuild()

            // Prices arrive every second, so they redraw the screen without reading its history again
            WalletEvent.PerpsPricesUpdated -> {
                asset = PerpsStore.assetsByCoin[coin]
                delegate.get()?.positionUpdated()
            }

            WalletEvent.SideGuttersChanged -> delegate.get()?.positionUpdated()

            else -> {}
        }
    }

    private fun rebuild() {
        val asset = PerpsStore.assetsByCoin[coin]
        this.asset = asset
        PerpsStore.snapshotFor(accountId)?.let { snapshot ->
            position = snapshot.openPositions.firstOrNull { it.coin == coin }
        }
        marketFills = PerpsStore.fillsFor(accountId).orEmpty().filter { it.coin == coin }
        val (fills, hasMoreFills) = marketFills.forActivityCard(VISIBLE_ACTIVITIES)
        // Older account pages can hold more of this market's trades
        hasMoreActivities = hasMoreFills || PerpsStore.hasMoreFills(accountId)
        activities = fills
        delegate.get()?.positionUpdated()
        if (historyPeriod == null) loadPriceHistory()
        if (marketHistoryJob == null) loadMarketHistory()
    }

    private fun loadMarketHistory() {
        val accountId = accountId ?: return
        val assetId = position?.assetId ?: return
        marketHistoryJob?.cancel()
        marketHistoryJob = scope.launch {
            val fills = try {
                WalletCore.call(ApiMethod.Perps.GetAssetDetail(accountId, assetId)).history.fills
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                if (marketHistoryJob === coroutineContext[Job]) marketHistoryJob = null
                return@launch
            }
            if (accountId != this@FuturesPositionVM.accountId) return@launch
            marketHistory = fills
            delegate.get()?.chartAnnotationsUpdated()
        }
    }

    /** As TokenVM does: a network result schedules the next refresh, which skips the cache. */
    private fun loadPriceHistory(useCache: Boolean = true) {
        val asset = asset?.id ?: return
        val period = selectedPeriod
        historyPeriod = period
        PerpsStore.loadPriceHistory(asset, period) { data, isFromCache ->
            if (isDestroyed || period != selectedPeriod || asset != this.asset?.id) {
                return@loadPriceHistory
            }
            if (!useCache && isFromCache) return@loadPriceHistory
            if (!isFromCache) scheduleChartRefresh(period)
            data ?: return@loadPriceHistory
            historyData = data
            delegate.get()?.priceDataUpdated()
        }
    }

    private fun scheduleChartRefresh(period: MHistoryTimePeriod) {
        chartRefreshJob?.cancel()
        chartRefreshJob = scope.launch {
            delay(CHART_UPDATE_INTERVAL_MS)
            if (period == selectedPeriod) loadPriceHistory(useCache = false)
        }
    }

    private companion object {
        const val CHART_UPDATE_INTERVAL_MS = 15_000L
        const val CHART_TOKEN_ID_PREFIX = "perps:"
        const val CHART_DECIMALS = 9
        const val VISIBLE_ACTIVITIES = 5
    }
}
