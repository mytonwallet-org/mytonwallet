package io.mywallet.app_air.uiassets.viewControllers.token

import android.content.Context
import io.mywallet.app_air.uiassets.viewControllers.token.helpers.buildTokenChartAnnotations
import io.mywallet.app_air.uicomponents.widgets.chart.WLineChartAnnotations
import io.mywallet.app_air.walletbasecontext.utils.MHistoryTimePeriod
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.helpers.ActivityLoader
import io.mywallet.app_air.walletcore.helpers.IActivityLoader
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.moshi.ApiPriceHistoryBackfill
import io.mywallet.app_air.walletcore.moshi.MApiTokenDetails
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class TokenVM(
    val context: Context,
    private val accountId: String,
    val token: MToken,
    private val supportsTokenChain: Boolean,
    val delegate: WeakReference<Delegate>
) : WalletCore.EventObserver,
    IActivityLoader.Delegate {

    sealed interface TokenInfoState {
        data object Loading : TokenInfoState
        data class Details(val info: MApiTokenDetails.TokenInfo) : TokenInfoState
        data object Fallback : TokenInfoState

        companion object {
            fun resolved(info: MApiTokenDetails.TokenInfo?): TokenInfoState =
                if (info?.hasPublicInformation == true) Details(info) else Fallback
        }
    }

    companion object {
        const val CHART_UPDATE_INTERVAL = 15_000L
        const val TOKEN_INFO_RETRY_INTERVAL = 5_000L
    }

    interface Delegate {
        fun dataUpdated(isUpdateEvent: Boolean)
        fun loadedAll()
        fun priceDataUpdated()
        fun tokenInfoUpdated()
        fun stateChanged()
        fun accountChanged()
        fun accountRemoved()
        fun cacheNotFound()
    }

    var selectedPeriod: MHistoryTimePeriod =
        MHistoryTimePeriod.entries
            .find { it.value == WGlobalStorage.currentTokenPeriod(accountId) }
            ?: MHistoryTimePeriod.DAY
        set(value) {
            field = value
            WGlobalStorage.setCurrentTokenPeriod(accountId, value.value)
            historyData = null
            backfill = null
            updateChartAnnotations()
            delegate.get()?.priceDataUpdated()
            loadPriceHistoryChart(value)
        }

    var historyData: Array<Array<Double>>? = null
        private set

    var backfill: ApiPriceHistoryBackfill? = null
    var activityLoader: IActivityLoader? = null
    val showingTransactions: List<MApiTransaction>?
        get() = if (supportsTokenChain) activityLoader?.showingTransactions else emptyList()
    var tokenInfoState: TokenInfoState = initialTokenInfoState()
        private set

    var chartAnnotations: WLineChartAnnotations? = null
        private set

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var tokenInfoJob: Job? = null

    init {
        WalletCore.registerObserver(this)
    }

    fun onDestroy() {
        scope.cancel()
        WalletCore.unregisterObserver(this)
    }

    fun refreshTransactions() {
        activityLoader?.clean()
        activityLoader = null
        if (supportsTokenChain) {
            activityLoader = ActivityLoader(
                context,
                accountId,
                token.tokenId,
                WeakReference(this)
            )
            activityLoader?.askForActivities()
        } else {
            delegate.get()?.dataUpdated(isUpdateEvent = false)
        }
        loadPriceHistoryChart(selectedPeriod)
        loadTokenInfo()
    }

    private fun initialTokenInfoState(): TokenInfoState =
        TokenStore.cachedTokenDetails(token.tokenId)?.let {
            TokenInfoState.resolved(it.tokenInfo)
        } ?: TokenInfoState.Loading

    private fun loadTokenInfo() {
        tokenInfoJob?.cancel()
        tokenInfoJob = scope.launch {
            val cachedDetails = TokenStore.awaitCachedTokenDetails(accountId, token.tokenId)
            cachedDetails?.let {
                withContext(Dispatchers.Main) {
                    setTokenInfoState(TokenInfoState.resolved(it.tokenInfo))
                }
            }
            while (isActive) {
                val state = try {
                    val refreshedDetails = TokenStore.refreshTokenDetails(accountId, token)
                    refreshedDetails?.let {
                        TokenInfoState.resolved(it.tokenInfo)
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Throwable) {
                    null
                }
                if (state != null) {
                    withContext(Dispatchers.Main) {
                        setTokenInfoState(state)
                    }
                    break
                }
                delay(TOKEN_INFO_RETRY_INTERVAL)
            }
        }
    }

    private fun setTokenInfoState(state: TokenInfoState) {
        if (tokenInfoState == state) return
        tokenInfoState = state
        delegate.get()?.tokenInfoUpdated()
    }

    private var chartRefreshJob: Job? = null
    private fun loadPriceHistoryChart(period: MHistoryTimePeriod, useCache: Boolean = true) {
        // LP tokens have no chart
        if (token.isLpToken) return
        TokenStore.loadPriceHistory(
            token,
            period
        ) { res, backfill, isFromCache, err ->
            if (period != selectedPeriod) return@loadPriceHistory
            if (!useCache && isFromCache) return@loadPriceHistory
            if (!isFromCache) scheduleChartRefresh(period)
            if (res == null || err != null) return@loadPriceHistory
            historyData = res
            this.backfill = backfill
            updateChartAnnotations()
            delegate.get()?.priceDataUpdated()
        }
    }

    private fun updateChartAnnotations() {
        val history = historyData
        val activities = showingTransactions
        chartAnnotations = if (history == null || activities == null) {
            null
        } else {
            buildTokenChartAnnotations(
                history,
                activities,
                TokenStore.getToken(token.tokenId) ?: token
            )
        }
    }

    private fun scheduleChartRefresh(period: MHistoryTimePeriod) {
        chartRefreshJob?.cancel()
        chartRefreshJob = scope.launch(Dispatchers.Main) {
            delay(CHART_UPDATE_INTERVAL.milliseconds)
            if (period == selectedPeriod) loadPriceHistoryChart(period, useCache = false)
        }
    }

    override fun activityLoaderDataLoaded(isUpdateEvent: Boolean) {
        updateChartAnnotations()
        delegate.get()?.dataUpdated(isUpdateEvent)
    }

    override fun activityLoaderCacheNotFound() {
        delegate.get()?.cacheNotFound()
    }

    override fun activityLoaderLoadedAll() {
        delegate.get()?.loadedAll()
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            // Rows name transfers to and from addons while they're on
            WalletEvent.HideTinyTransfersChanged,
            WalletEvent.ActivityNamesChanged,
            WalletEvent.AddonsChanged -> {
                updateChartAnnotations()
                delegate.get()?.dataUpdated(false)
            }

            WalletEvent.BalanceChanged -> {
                delegate.get()?.priceDataUpdated()
                delegate.get()?.dataUpdated(false)
            }

            WalletEvent.TokensChanged -> {
                updateChartAnnotations()
                delegate.get()?.priceDataUpdated()
                delegate.get()?.dataUpdated(false)
            }

            WalletEvent.BaseCurrencyChanged -> {
                historyData = null
                backfill = null
                updateChartAnnotations()
                delegate.get()?.priceDataUpdated()
                loadPriceHistoryChart(selectedPeriod)
                delegate.get()?.dataUpdated(false)
            }

            is WalletEvent.AccountChanged -> {
                delegate.get()?.accountChanged()
            }

            is WalletEvent.AccountRemoved -> {
                if (walletEvent.accountId == accountId) delegate.get()?.accountRemoved()
            }

            is WalletEvent.AccountSavedAddressesChanged -> {
                delegate.get()?.dataUpdated(false)
            }

            WalletEvent.NetworkDisconnected -> {
                delegate.get()?.stateChanged()
            }

            else -> {}
        }
    }
}
