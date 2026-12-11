package io.mywallet.app_air.walletcontext.cacheStorage

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import io.mywallet.app_air.walletcontext.addons.StorageAddon
import org.json.JSONObject
import org.json.JSONTokener

object WCacheStorage {
    private lateinit var sharedPreferences: SharedPreferences

    // A separate file keeps synchronous commits small
    private lateinit var perpsOperationsPreferences: SharedPreferences

    private const val CACHE_PREF_NAME = "airCache"
    private const val PERPS_OPERATIONS_PREF_NAME = "airPerpsOperations"
    private const val CACHE_PREF_TOKENS = "tokens"
    private const val CACHE_PREF_SWAP_ASSETS = "swapAssets"
    private const val CACHE_PREF_TOKEN_DETAILS = "tokenDetails"
    private const val CACHE_PREF_MARKET_ASSETS = "marketAssets"
    private const val CACHE_PREF_PERPS_ASSETS = "perpsAssets"
    private const val CACHE_PREF_PERPS_POSITIONS = "perpsPositions."
    private const val CACHE_PREF_PERPS_ACTIVITIES = "perpsActivities."

    private const val CACHE_PREF_STAKING_DATA = "stakingData."
    private const val CACHE_PREF_NFTS = "nfts."
    private const val CACHE_PREF_NFT_COLLECTIONS = "nftCollections."
    private const val CACHE_PREF_HAS_HIDDEN_NFT = "hasHiddenNFT."
    private const val CACHE_PREF_EXPLORE = "exploreHistory."
    private const val CACHE_PREF_PORTFOLIO = "portfolio."
    private const val CACHE_INITIAL_SCREEN = "initialScreen"
    private const val CACHE_AGENT_CLIENT_ID = "agentClientId"
    private const val CACHE_RESTRICTED_FEATURES = "restrictedFeatures"

    fun init(context: Context) {
        sharedPreferences = context.getSharedPreferences(CACHE_PREF_NAME, Context.MODE_PRIVATE)
        perpsOperationsPreferences =
            context.getSharedPreferences(PERPS_OPERATIONS_PREF_NAME, Context.MODE_PRIVATE)
    }

    fun tokenIdentitySnapshot(): JSONObject = JSONObject().apply {
        for ((key, value) in sharedPreferences.all) {
            if (value !is String) continue
            if (key in setOf("tokens", "swapAssets", "tokenDetails") ||
                key.startsWith("stakingData.") || key.startsWith("portfolio.") ||
                key.startsWith("exploreHistory.")
            ) {
                put(key, JSONTokener(value).nextValue())
            }
        }
    }

    fun saveTokenIdentitySnapshot(snapshot: JSONObject) {
        val editor = sharedPreferences.edit()
        for (key in snapshot.keys()) editor.putString(key, snapshot.get(key).toString())
        editor.remove(CACHE_PREF_MARKET_ASSETS)
        check(editor.commit()) { "Cannot persist token identity cache migration" }
    }

    fun getTokens(): String? = sharedPreferences.getString(CACHE_PREF_TOKENS, null)

    fun setTokens(value: String?) {
        if (value == null) {
            sharedPreferences.edit { remove(CACHE_PREF_TOKENS) }
            return
        }
        sharedPreferences.edit { putString(CACHE_PREF_TOKENS, value) }
    }

    fun getSwapAssets(): String? = sharedPreferences.getString(CACHE_PREF_SWAP_ASSETS, null)

    fun setSwapAssets(value: String?) {
        if (value == null) {
            sharedPreferences.edit { remove(CACHE_PREF_SWAP_ASSETS) }
            return
        }
        sharedPreferences.edit { putString(CACHE_PREF_SWAP_ASSETS, value) }
    }

    fun getTokenDetails(): String? = sharedPreferences.getString(CACHE_PREF_TOKEN_DETAILS, null)

    fun setTokenDetails(value: String?) {
        sharedPreferences.edit {
            value?.let {
                putString(CACHE_PREF_TOKEN_DETAILS, it)
            } ?: remove(CACHE_PREF_TOKEN_DETAILS)
        }
    }

    fun getMarketAssets(): String? = sharedPreferences.getString(CACHE_PREF_MARKET_ASSETS, null)

    fun setMarketAssets(value: String?) {
        sharedPreferences.edit {
            value?.let {
                putString(CACHE_PREF_MARKET_ASSETS, it)
            } ?: remove(CACHE_PREF_MARKET_ASSETS)
        }
    }

    fun getPerpsAssets(): String? = sharedPreferences.getString(CACHE_PREF_PERPS_ASSETS, null)

    fun setPerpsAssets(value: String?) {
        sharedPreferences.edit {
            value?.let { putString(CACHE_PREF_PERPS_ASSETS, it) } ?: remove(CACHE_PREF_PERPS_ASSETS)
        }
    }

    fun getPerpsPositions(accountId: String): String? =
        sharedPreferences.getString(CACHE_PREF_PERPS_POSITIONS + accountId, null)

    fun setPerpsPositions(accountId: String, value: String?) {
        sharedPreferences.edit {
            value?.let { putString(CACHE_PREF_PERPS_POSITIONS + accountId, it) }
                ?: remove(CACHE_PREF_PERPS_POSITIONS + accountId)
        }
    }

    fun getPerpsActivities(accountId: String): String? =
        sharedPreferences.getString(CACHE_PREF_PERPS_ACTIVITIES + accountId, null)

    fun setPerpsActivities(accountId: String, value: String?) {
        sharedPreferences.edit {
            value?.let { putString(CACHE_PREF_PERPS_ACTIVITIES + accountId, it) }
                ?: remove(CACHE_PREF_PERPS_ACTIVITIES + accountId)
        }
    }

    /** A string an addon caches under a key of its own, cleared as its [StorageAddon] lists */
    fun getAddonString(key: String): String? = sharedPreferences.getString(key, null)

    fun setAddonString(key: String, value: String?) {
        sharedPreferences.edit {
            value?.let { putString(key, it) } ?: remove(key)
        }
    }

    fun getAddonLong(key: String): Long? = sharedPreferences.getLong(key, 0L).takeIf { it > 0 }

    fun setAddonLong(key: String, value: Long?) {
        sharedPreferences.edit {
            value?.let { putLong(key, it) } ?: remove(key)
        }
    }

    fun getPerpsOperations(accountId: String): String? =
        perpsOperationsPreferences.getString(accountId, null)

    fun setPerpsOperations(accountId: String, value: String?) {
        perpsOperationsPreferences.edit(commit = true) {
            value?.let { putString(accountId, it) } ?: remove(accountId)
        }
    }

    fun getStakingData(accountId: String): String? =
        sharedPreferences.getString(CACHE_PREF_STAKING_DATA + accountId, null)

    fun setStakingData(accountId: String, value: String?) {
        if (value == null) {
            sharedPreferences.edit { remove(CACHE_PREF_STAKING_DATA + accountId) }
            return
        }
        sharedPreferences.edit { putString(CACHE_PREF_STAKING_DATA + accountId, value) }
    }

    fun getNfts(accountId: String): String? =
        sharedPreferences.getString(CACHE_PREF_NFTS + accountId, null)

    fun setNfts(accountId: String, value: String?) {
        sharedPreferences.edit {
            value?.let {
                putString(CACHE_PREF_NFTS + accountId, value)
            } ?: run {
                remove(CACHE_PREF_NFTS + accountId)
            }
        }
    }

    fun getHasHiddenNft(accountId: String): Boolean? {
        val key = CACHE_PREF_HAS_HIDDEN_NFT + accountId
        return if (sharedPreferences.contains(key)) {
            sharedPreferences.getBoolean(key, false)
        } else {
            null
        }
    }

    fun setHasHiddenNft(accountId: String, value: Boolean?) {
        sharedPreferences.edit {
            value?.let {
                putBoolean(CACHE_PREF_HAS_HIDDEN_NFT + accountId, value)
            } ?: run {
                remove(CACHE_PREF_HAS_HIDDEN_NFT + accountId)
            }
        }
    }

    fun getNftCollections(accountId: String): String? =
        sharedPreferences.getString(CACHE_PREF_NFT_COLLECTIONS + accountId, null)

    fun setNftCollections(accountId: String, value: String?) {
        sharedPreferences.edit {
            value?.let {
                putString(CACHE_PREF_NFT_COLLECTIONS + accountId, value)
            } ?: run {
                remove(CACHE_PREF_NFT_COLLECTIONS + accountId)
            }
        }
    }

    fun getExploreHistory(accountId: String): String? =
        sharedPreferences.getString(CACHE_PREF_EXPLORE + accountId, null)

    fun setExploreHistory(accountId: String, value: String?) {
        sharedPreferences.edit {
            value?.let {
                putString(CACHE_PREF_EXPLORE + accountId, value)
            } ?: run {
                remove(CACHE_PREF_EXPLORE + accountId)
            }
        }
    }

    fun getPortfolio(key: String): String? =
        sharedPreferences.getString(CACHE_PREF_PORTFOLIO + key, null)

    fun setPortfolio(key: String, value: String?) {
        sharedPreferences.edit {
            value?.let {
                putString(CACHE_PREF_PORTFOLIO + key, value)
            } ?: run {
                remove(CACHE_PREF_PORTFOLIO + key)
            }
        }
    }

    private fun removePortfolioByKeyPrefix(keyPrefix: String) {
        val fullPrefix = CACHE_PREF_PORTFOLIO + keyPrefix
        val toRemove = sharedPreferences.all.keys.filter { it.startsWith(fullPrefix) }
        if (toRemove.isEmpty()) return
        sharedPreferences.edit {
            toRemove.forEach { remove(it) }
        }
    }

    fun cleanPortfolio(accountId: String) {
        removePortfolioByKeyPrefix(PortfolioCacheKey.accountPrefix(accountId))
    }

    // Drops the prior cached entries for one chart of an account+period (all currencies/buckets);
    // called right before persisting a fresh response so each chart keeps a single entry.
    fun cleanPortfolioChart(accountId: String, methodName: String, periodValue: String) {
        removePortfolioByKeyPrefix(
            PortfolioCacheKey.chartPrefix(accountId, methodName, periodValue)
        )
    }

    enum class InitialScreen(val value: Int) {
        INTRO(0),
        HOME(1),
        LOCK(2)
    }

    private var cachedInitialScreen: InitialScreen? = null

    fun getInitialScreen(): InitialScreen? = cachedInitialScreen ?: run {
        val value = sharedPreferences.getInt(CACHE_INITIAL_SCREEN, InitialScreen.INTRO.value)
        InitialScreen.entries.firstOrNull { it.value == value }
            ?.also { cachedInitialScreen = it }
    }

    fun setInitialScreen(initialScreen: InitialScreen) {
        if (cachedInitialScreen == initialScreen) return

        cachedInitialScreen = initialScreen
        sharedPreferences.edit {
            putInt(CACHE_INITIAL_SCREEN, initialScreen.value)
        }
    }

    fun getAgentClientId(): String? = sharedPreferences.getString(CACHE_AGENT_CLIENT_ID, null)

    fun setAgentClientId(value: String?) {
        sharedPreferences.edit {
            value?.let {
                putString(CACHE_AGENT_CLIENT_ID, value)
            } ?: run {
                remove(CACHE_AGENT_CLIENT_ID)
            }
        }
    }

    /** The names of the features the last config restricted, for links that open before the next config */
    fun getRestrictedFeatures(): Set<String>? =
        sharedPreferences.getStringSet(CACHE_RESTRICTED_FEATURES, null)

    fun setRestrictedFeatures(value: Set<String>) {
        sharedPreferences.edit { putStringSet(CACHE_RESTRICTED_FEATURES, value) }
    }

    fun clearDownloadedData(): Boolean {
        val keys = setOf(
            CACHE_PREF_TOKENS,
            CACHE_PREF_SWAP_ASSETS,
            CACHE_PREF_TOKEN_DETAILS,
            CACHE_PREF_MARKET_ASSETS,
            CACHE_PREF_PERPS_ASSETS
        ) + StorageAddon.all.flatMap { it.downloadedCacheKeys }
        val prefixes = listOf(
            CACHE_PREF_STAKING_DATA,
            CACHE_PREF_NFTS,
            CACHE_PREF_NFT_COLLECTIONS,
            CACHE_PREF_HAS_HIDDEN_NFT,
            CACHE_PREF_PORTFOLIO,
            CACHE_PREF_PERPS_POSITIONS,
            CACHE_PREF_PERPS_ACTIVITIES
        ) + StorageAddon.all.flatMap { it.accountCachePrefixes }
        return removeKeys(keys, prefixes)
    }

    /** The downloaded data of [addon] alone */
    fun clearDownloadedData(addon: StorageAddon): Boolean =
        removeKeys(addon.downloadedCacheKeys, addon.accountCachePrefixes)

    private fun removeKeys(keys: Set<String>, prefixes: List<String>): Boolean =
        sharedPreferences.edit().apply {
            sharedPreferences.all.keys.forEach { key ->
                if (key in keys || prefixes.any { key.startsWith(it) }) remove(key)
            }
        }.commit()

    fun clean(accountIds: Array<String>) {
        for (accountId in accountIds) {
            clean(accountId)
        }
    }

    fun clean(accountId: String) {
        setNfts(accountId, null)
        setNftCollections(accountId, null)
        setHasHiddenNft(accountId, null)
        setStakingData(accountId, null)
        setExploreHistory(accountId, null)
        setPerpsPositions(accountId, null)
        setPerpsActivities(accountId, null)
        setPerpsOperations(accountId, null)
        // Account keys end in `.<accountId>`, so this also drops those of an addon this build lacks
        val suffix = ".$accountId"
        sharedPreferences.edit {
            sharedPreferences.all.keys.filter { it.endsWith(suffix) }.forEach { remove(it) }
        }
        cleanPortfolio(accountId)
    }
}
