package io.mywallet.app_air.walletcore.stores

import android.os.SystemClock
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.utils.MHistoryTimePeriod
import io.mywallet.app_air.walletcontext.cacheStorage.WCacheStorage
import io.mywallet.app_air.walletcontext.globalStorage.LegacyTokenReference
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.ensureMainThread
import io.mywallet.app_air.walletcore.TESTNET_TOKEN_IDS
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.moshi.ApiPriceHistoryBackfill
import io.mywallet.app_air.walletcore.moshi.ApiTokenWithPrice
import io.mywallet.app_air.walletcore.moshi.MApiMarketAssetsResponse
import io.mywallet.app_air.walletcore.moshi.MApiSwapAsset
import io.mywallet.app_air.walletcore.moshi.MApiTokenDetails
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.moshi.api.ApiTokenUpdateKind
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicReference
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

internal fun <T> mergeTokenUpdateMaps(
    current: Map<String, T>,
    incoming: Map<String, T>,
    presentTokenIds: Set<String>,
    kind: ApiTokenUpdateKind,
    removedTokenIds: Collection<String>,
    protectedTokenIds: Set<String> = emptySet(),
    isIncomplete: Boolean = false
): Map<String, T> {
    val result = current.toMutableMap()

    if (kind.isFull && !isIncomplete) {
        result.keys.removeAll { it !in presentTokenIds && it !in protectedTokenIds }
    }
    result.keys.removeAll { it in removedTokenIds && it !in protectedTokenIds }
    result.putAll(incoming)

    return result
}

object TokenStore : IStore {
    private const val MARKET_REFRESH_INTERVAL_MS = 5 * 60_000L
    private var marketAssetsRequest: ApiMethod.Tokens.FetchMarketAssets? = null
    private var marketAssetsRequestLangCode: String? = null
    private var lastMarketAssetsFetchedAt: Long? = null
    private var lastMarketAssetsLangCode: String? = null

    // Observable Flow
    data class Tokens(val tokens: Map<String, ApiTokenWithPrice>)

    private val _tokensFlow = MutableStateFlow<Tokens?>(null)
    fun setFlowValue(
        tokens: Tokens,
        kind: ApiTokenUpdateKind = ApiTokenUpdateKind.FULL,
        removedTokenIds: List<String> = emptyList(),
        isIncomplete: Boolean = false,
        unpricedTokenIds: Set<String> = emptySet()
    ) {
        val incoming = tokens.tokens.mapValues { (tokenId, incoming) ->
            if (kind.arePricesFresh && tokenId !in unpricedTokenIds) return@mapValues incoming
            val cached = this.tokens[tokenId]
            incoming.copy(
                priceUsd = cached?.priceUsd?.takeIf { it.isFinite() }
                    ?: incoming.priceUsd,
                percentChange24h = cached?.percentChange24hReal?.takeIf { it.isFinite() }
                    ?: incoming.percentChange24h
            )
        }
        val merged = mergeTokenUpdateMaps(
            current = _tokensFlow.value?.tokens.orEmpty(),
            incoming = incoming,
            presentTokenIds = incoming.keys,
            kind = kind,
            removedTokenIds = removedTokenIds,
            protectedTokenIds = DefaultTokens.tokens.keys,
            isIncomplete = isIncomplete
        )
        _tokensFlow.value = Tokens(merged)
    }

    val tokensFlow = _tokensFlow.asStateFlow()
    // ///

    fun loadFromCache() {
        TokenDetailsCacheHelper.loadFromCache()
        try {
            currencyRates = WGlobalStorage.getCurrencyRates()?.let { jsonObject ->
                jsonObject.keys().asSequence().associateWith { key -> jsonObject.getDouble(key) }
            }
        } catch (t: Throwable) {
            Logger.e(Logger.LogTag.AIR_APPLICATION, "TokenStore: bad currencyRates: ${t.message}")
            currencyRates = null
            WGlobalStorage.setCurrencyRates(null)
        }

        WCacheStorage.getTokens()?.let { tokensString ->
            try {
                val tokensJsonArray = JSONArray(tokensString)
                for (item in 0..<tokensJsonArray.length()) {
                    val token = MToken(tokensJsonArray.getJSONObject(item))
                    setToken(token.tokenId, token)
                }
                setSwapAssets(tokens.values.toList())
            } catch (t: Throwable) {
                Logger.e(
                    Logger.LogTag.AIR_APPLICATION,
                    "TokenStore: bad tokens cache: ${t.message}"
                )
                tokens.clear()
                setSwapAssets(null)
                WCacheStorage.setTokens(null)
            }
        }
        WCacheStorage.getSwapAssets()?.let { swapAssetsString ->
            try {
                val swapAssetsArray = JSONArray(swapAssetsString)
                val assetsArray = ArrayList<MToken>()
                for (item in 0..<swapAssetsArray.length()) {
                    assetsArray.add(MToken(swapAssetsArray.getJSONObject(item)))
                }
                if (assetsArray.isNotEmpty()) {
                    setSwapAssets(assetsArray)
                }
            } catch (t: Throwable) {
                Logger.e(
                    Logger.LogTag.AIR_APPLICATION,
                    "TokenStore: bad swapAssets cache: ${t.message}"
                )
                WCacheStorage.setSwapAssets(null)
            }
        }
        seedDefaultTokensIfRequired()
        BalanceStore.resetBalanceInBaseCurrency()
    }

    @Volatile
    var tokens = ConcurrentHashMap<String, MToken>()
        private set

    @Volatile
    var currencyRates: Map<String, Double>? = null
    val baseCurrencyRate: Double?
        get() {
            return currencyRates?.get(WalletCore.baseCurrency.currencyCode)
        }

    private val _swapAssetsFlow = MutableStateFlow<List<MApiSwapAsset>?>(null)
    val swapAssetsFlow = _swapAssetsFlow.asStateFlow()

    // Swap assets, as MToken to query, indexed by tokenId
    @Volatile
    private var swapAssetTokensByTokenId: Map<String, MToken>? = null

    @Volatile
    var swapAssets: List<MApiSwapAsset>? = null
        private set

    @Volatile
    var swapAssetsMap: Map<String, MApiSwapAsset>? = null
        private set

    @Volatile
    var isLoadingSwapAssets = false

    @Volatile
    var swapAssetsLoaded = false
        private set

    fun loadSwapAssets(
        ifNotLoading: Boolean = false,
        callback: ((Boolean, MBridgeError?) -> Unit)? = null
    ) {
        if (ifNotLoading && isLoadingSwapAssets) return
        isLoadingSwapAssets = true
        WalletCore.call(ApiMethod.Swap.SwapGetAssets()) { _, err ->
            isLoadingSwapAssets = false
            if (err != null) {
                callback?.invoke(false, err.parsed)
            } else {
                callback?.invoke(true, null)
            }
        }
    }

    fun setSwapAssets(tokens: List<MToken>?, isDefault: Boolean = false) {
        swapAssetTokensByTokenId = tokens?.associateBy { it.tokenId }
        swapAssets = tokens?.map { MApiSwapAsset.from(it) }
        swapAssetsMap = swapAssets?.associateBy { it.tokenId }
        _swapAssetsFlow.value = swapAssets
        if (!isDefault) {
            swapAssetsLoaded = !tokens.isNullOrEmpty()
        }
    }

    val loadedAllTokens: Boolean
        get() {
            return tokens.size > 6
        }

    fun getToken(tokenId: String?, searchMinterAddress: Boolean = false): MToken? {
        tokenId ?: return null
        tokens[tokenId]?.let { return it }
        swapAssetTokensByTokenId?.get(tokenId)?.let { return it }
        val key = LegacyTokenReference.resolve(tokenId)

        tokens[key]?.let { return it }
        val swapAssetsByTokenId = swapAssetTokensByTokenId ?: return null
        return swapAssetsByTokenId[key]
            ?: if (searchMinterAddress) {
                swapAssetsByTokenId.values.find {
                    it.tokenAddress == key
                }
            } else {
                null
            }
    }

    fun setToken(tokenId: String, token: MToken, arePricesFresh: Boolean = true) {
        mergeTokenPrices(token, tokens[tokenId], arePricesFresh)
        tokens[tokenId] = token
    }

    fun applyTokenUpdate(
        incomingTokens: Map<String, MToken>,
        presentTokenIds: Set<String>,
        kind: ApiTokenUpdateKind,
        removedTokenIds: List<String>,
        isIncomplete: Boolean,
        unpricedTokenIds: Set<String>
    ) {
        val current = tokens
        for ((tokenId, token) in incomingTokens) {
            mergeTokenPrices(
                token,
                current[tokenId],
                kind.arePricesFresh && tokenId !in unpricedTokenIds
            )
        }
        tokens = ConcurrentHashMap(
            mergeTokenUpdateMaps(
                current = current,
                incoming = incomingTokens,
                presentTokenIds = presentTokenIds,
                kind = kind,
                removedTokenIds = removedTokenIds,
                protectedTokenIds = DefaultTokens.tokens.keys,
                isIncomplete = isIncomplete
            )
        )
    }

    private fun mergeTokenPrices(token: MToken, cached: MToken?, arePricesFresh: Boolean) {
        if (cached == null) return
        if ((!arePricesFresh || !token.priceUsd.isFinite()) && cached.priceUsd.isFinite()) {
            token.priceUsd = cached.priceUsd
        }
        if ((!arePricesFresh || !token.percentChange24hReal.isFinite()) &&
            cached.percentChange24hReal.isFinite()
        ) {
            token.percentChange24hReal = cached.percentChange24hReal
            token.percentChange24h = cached.percentChange24h
        }
        if (token.precision == null) {
            token.precision = cached.precision
        }
    }

    fun onBridgeReady() {
        TokenDetailsCacheHelper.onBridgeReady()
        loadMarketAssets()
    }

    fun cachedTokenDetails(tokenId: String): MApiTokenDetails? =
        TokenDetailsCacheHelper.cachedTokenDetails(tokenId)

    suspend fun awaitCachedTokenDetails(accountId: String, tokenId: String): MApiTokenDetails? =
        TokenDetailsCacheHelper.awaitCachedTokenDetails(accountId, tokenId)

    suspend fun refreshTokenDetails(accountId: String, token: MToken): MApiTokenDetails? =
        TokenDetailsCacheHelper.refreshTokenDetails(accountId, token)

    fun removeTokenDetailsAccount(accountId: String) {
        TokenDetailsCacheHelper.removeAccount(accountId)
    }

    private fun seedDefaultTokensIfRequired() {
        if (tokens.isEmpty()) {
            for ((tokenId, token) in DefaultTokens.tokens) {
                tokens.putIfAbsent(tokenId, token)
            }
        }
        if (_tokensFlow.value == null && tokens.isNotEmpty()) {
            setFlowValue(Tokens(tokens.mapValues { it.value.toApiTokenWithPrice() }))
        }
        if (swapAssets.isNullOrEmpty() && DefaultTokens.tokens.isNotEmpty()) {
            setSwapAssets(
                DefaultTokens.tokens.values
                    .filter { it.tokenId !in TESTNET_TOKEN_IDS },
                isDefault = true
            )
        }
    }

    private fun MToken.toApiTokenWithPrice() = ApiTokenWithPrice(
        name = name,
        symbol = symbol,
        tokenId = tokenId,
        decimals = decimals,
        chain = chain,
        tokenAddress = tokenAddress,
        image = image,
        isPopular = isPopular,
        keywords = keywords,
        cmcSlug = cmcSlug,
        color = color,
        codeHash = codeHash,
        label = label,
        precision = precision,
        priceUsd = priceUsd,
        percentChange24h = percentChange24h
    )

    private val cacheScope =
        CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
    private const val CACHE_WRITE_DELAY_MS = 5000

    // Updates arrive in bursts (several per second after unlock); each write serializes every token
    // and rewrites the whole cache file, so a write waits briefly and persists the latest snapshot.
    private val pendingTokensCache = AtomicReference<List<MToken>?>()
    private val pendingSwapCache = AtomicReference<List<MToken>?>()

    // Hashes of the last written snapshots; only cacheScope uses them.
    private var writtenTokensHash: Long? = null
    private var writtenSwapHash: Long? = null

    private fun cacheHash(items: List<MToken>): Long =
        items.fold(items.size.toLong()) { hash, token -> hash * 31 + token.cacheHash() }

    fun updateSwapCache() {
        if (pendingSwapCache.getAndSet(
                ArrayList(swapAssetTokensByTokenId?.values ?: emptyList())
            ) !=
            null
        ) {
            return
        }
        cacheScope.launch {
            delay(CACHE_WRITE_DELAY_MS.milliseconds)
            val snapshot = pendingSwapCache.getAndSet(null) ?: return@launch
            try {
                val hash = cacheHash(snapshot)
                if (hash == writtenSwapHash && WCacheStorage.getSwapAssets() != null) return@launch
                val json = tokensToJsonString(snapshot)
                ensureActive()
                WCacheStorage.setSwapAssets(json)
                writtenSwapHash = hash
            } catch (t: OutOfMemoryError) {
                Logger.e(
                    Logger.LogTag.MEMORY,
                    "TokenStore: OOM serializing swap cache: ${t.message}"
                )
                WCacheStorage.setSwapAssets(null)
                writtenSwapHash = null
            }
        }
    }

    fun updateTokensCache() {
        if (pendingTokensCache.getAndSet(ArrayList(tokens.values)) != null) return
        cacheScope.launch {
            delay(CACHE_WRITE_DELAY_MS.milliseconds)
            val snapshot = pendingTokensCache.getAndSet(null) ?: return@launch
            try {
                val hash = cacheHash(snapshot)
                if (hash == writtenTokensHash && WCacheStorage.getTokens() != null) return@launch
                val json = tokensToJsonString(snapshot)
                ensureActive()
                WCacheStorage.setTokens(json)
                writtenTokensHash = hash
            } catch (t: OutOfMemoryError) {
                Logger.e(
                    Logger.LogTag.MEMORY,
                    "TokenStore: OOM serializing tokens cache: ${t.message}"
                )
                WCacheStorage.setTokens(null)
                writtenTokensHash = null
            }
        }
    }

    private fun tokensToJsonString(items: Iterable<MToken>): String {
        val sb = StringBuilder("[")
        var first = true
        for (token in items) {
            if (!first) sb.append(',')
            sb.append(token.toDictionary().toString())
            first = false
        }
        sb.append(']')
        return sb.toString()
    }

    fun clearLocalizedNames() {
        for (token in tokens.values) {
            token.localizedName = null
        }
        swapAssetTokensByTokenId?.values?.forEach { it.localizedName = null }
        updateTokensCache()
        updateSwapCache()
        WalletCore.notifyEvent(WalletEvent.TokensChanged)
    }

    fun updateCurrencyRates(update: ApiUpdate.ApiUpdateCurrencyRates) {
        val prevCurrencyRate = baseCurrencyRate
        currencyRates = update.rates
        WGlobalStorage.setCurrencyRates(update.rates)
        if (baseCurrencyRate != prevCurrencyRate) {
            WalletCore.notifyEvent(WalletEvent.TokensChanged)
        }
    }

    // Load price history from cache and update the price history instantly. The backfill comes with the loaded
    // series only, as the cached one is stored without it.
    fun loadPriceHistory(
        token: MToken,
        period: MHistoryTimePeriod,
        callback: (
            data: Array<Array<Double>>?,
            backfill: ApiPriceHistoryBackfill?,
            fromCache: Boolean,
            MBridgeError?
        ) -> Unit
    ) {
        val cachedData = WGlobalStorage.getPriceHistory(token.tokenId, period.value)
        if (cachedData != null && isPriceHistoryFresh(cachedData, period)) {
            callback(cachedData, null, true, null)
        }
        updatePriceHistory(token, period, callback)
    }

    private fun isPriceHistoryFresh(
        data: Array<Array<Double>>,
        period: MHistoryTimePeriod
    ): Boolean {
        val lastTimestamp = data.lastOrNull()?.firstOrNull() ?: return true
        val maxAgeHours = when (period) {
            MHistoryTimePeriod.DAY -> 3
            MHistoryTimePeriod.WEEK -> 24
            MHistoryTimePeriod.MONTH -> 4 * 24
            MHistoryTimePeriod.THREE_MONTHS -> 12 * 24
            MHistoryTimePeriod.YEAR, MHistoryTimePeriod.ALL -> 45 * 24
        }
        return System.currentTimeMillis() / 1000 - lastTimestamp <= maxAgeHours * 3600
    }

    // Update price history data for a specific token and time period
    private fun updatePriceHistory(
        token: MToken,
        period: MHistoryTimePeriod,
        callback: (
            data: Array<Array<Double>>?,
            backfill: ApiPriceHistoryBackfill?,
            fromCache: Boolean,
            MBridgeError?
        ) -> Unit
    ) {
        val baseCurrency = WalletCore.baseCurrency
        WalletCore.call(
            ApiMethod.Tokens.FetchPriceHistory(token, period, baseCurrency.currencyCode)
        ) { res, err ->
            if (WalletCore.baseCurrency != baseCurrency) return@call
            if (res == null || err != null) {
                callback(null, null, false, err?.parsed)
                return@call
            }
            val data = res.points.map { it.toTypedArray() }.toTypedArray()
            WGlobalStorage.setPriceHistory(token.tokenId, period.value, data)
            callback(data, res.backfill, false, null)
        }
    }

    fun loadMarketAssets() {
        ensureMainThread {
            if (!WalletCore.isBridgeReady) return@ensureMainThread
            val langCode = WGlobalStorage.getLangCode()
            if (marketAssetsRequest != null && marketAssetsRequestLangCode == langCode) {
                return@ensureMainThread
            }
            val now = SystemClock.elapsedRealtime()
            if (lastMarketAssetsLangCode == langCode &&
                lastMarketAssetsFetchedAt?.let { now - it < MARKET_REFRESH_INTERVAL_MS } == true
            ) {
                return@ensureMainThread
            }
            val request = ApiMethod.Tokens.FetchMarketAssets(langCode)
            val bridge = WalletCore.bridge
            marketAssetsRequest = request
            marketAssetsRequestLangCode = langCode
            WalletCore.call(request) { raw, res, err ->
                if (marketAssetsRequest !== request) return@call
                marketAssetsRequest = null
                marketAssetsRequestLangCode = null
                if (WalletCore.bridge !== bridge || err != null || res == null ||
                    WGlobalStorage.getLangCode() != langCode
                ) {
                    return@call
                }
                WCacheStorage.setMarketAssets(raw)
                lastMarketAssetsFetchedAt = SystemClock.elapsedRealtime()
                lastMarketAssetsLangCode = langCode
                WalletCore.notifyEvent(WalletEvent.MarketAssetsUpdated)
            }
        }
    }

    fun cachedMarketAssets(): MApiMarketAssetsResponse? =
        WCacheStorage.getMarketAssets()?.let { cached ->
            try {
                WalletCore.moshi.adapter(MApiMarketAssetsResponse::class.java).fromJson(cached)
            } catch (_: Exception) {
                WCacheStorage.setMarketAssets(null)
                null
            }
        }

    fun getTokenInfo(): JSONObject {
        val tokenInfo = JSONObject()
        for (token in tokens) {
            tokenInfo.put(token.key, token.value.toDictionary())
        }
        return tokenInfo
    }

    override fun wipeData() {
        clearCache()
    }

    override fun clearCache() {
        TokenDetailsCacheHelper.clear()
    }

    fun clearDownloadedData() {
        marketAssetsRequest = null
        marketAssetsRequestLangCode = null
        lastMarketAssetsFetchedAt = null
        lastMarketAssetsLangCode = null
        cacheScope.coroutineContext.cancelChildren()
        pendingTokensCache.set(null)
        pendingSwapCache.set(null)
        clearCache()
        tokens = ConcurrentHashMap()
        _tokensFlow.value = null
        currencyRates = null
        setSwapAssets(null)
        isLoadingSwapAssets = false
        seedDefaultTokensIfRequired()
    }
}
