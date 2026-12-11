package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletbasecontext.models.MBaseCurrency
import io.mywallet.app_air.walletcontext.cacheStorage.WCacheStorage
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.ensureMainThread
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.PerpsRegionAccess
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate

/** The places that open in-app support where the backend config lists them, and support in Telegram elsewhere */
object AgentSupportEntryPoint {
    const val SETTINGS = "settings"
    const val AGENT_CHAT_MENU = "agentChatMenu"
    const val AGENT_STARTER_HINT = "agentStarterHint"
    const val AGENT_CHAT_LIST_HINT = "agentChatListHint"
    const val AGENT_CHAT_LIST_HEADSET = "agentChatListHeadset"
}

object ConfigStore : IStore {
    enum class SeasonalTheme(val value: String) {
        NEW_YEAR("newYear"),
        VALENTINE("valentine");

        companion object {
            fun fromString(value: String?): SeasonalTheme? =
                entries.firstOrNull { it.value == value }
        }
    }

    var isCopyStorageEnabled: Boolean? = null
        private set
    var supportAccountsCount: Double? = null
        private set
    var isFuturesEnabled = false
        private set

    /**
     * Whether Futures is known to be off: the backend config has come and says so. Until it comes nothing is known,
     * and the wallet lists a perps operation as its row meanwhile.
     */
    var isFuturesDisabled = false
        private set

    var isAgentSupportEnabled: Boolean? = null
        private set

    /** The entry points that open in-app support; every other one opens support in Telegram */
    var agentSupportEntryPoints: List<String>? = null
        private set

    /** In-app support opens from one entry point at least */
    val isAgentSupportAvailable: Boolean
        get() = agentSupportEntryPoints?.isNotEmpty() ?: (isAgentSupportEnabled == true)

    /** In-app support opens from [entryPoint]; a config from before the list opens it from all or none */
    fun isAgentSupportEntryPointEnabled(entryPoint: String): Boolean =
        agentSupportEntryPoints?.contains(entryPoint) ?: (isAgentSupportEnabled == true)
    var isLimited: Boolean? = null
        private set
    var countryCode: String? = null
        private set
    var isAppUpdateRequired: Boolean? = null
        private set
    var swapVersion: Int? = null
        private set
    var seasonalTheme: SeasonalTheme? = null
        private set
    var allowedOnOffRampCurrencies: List<MBaseCurrency>? = null
        private set

    private var isSwapAndOnRampLimited: Boolean? = null

    // Null when the backend sends no list, or a value that is not a list of names
    private var restrictedFeatures: Set<RestrictedFeature>? = null

    private var configPerpsRegionAccess = PerpsRegionAccess.AVAILABLE

    @Volatile
    var seasonalThemeOverride: SeasonalTheme? = null

    fun getEffectiveSeasonalTheme(): SeasonalTheme? = seasonalThemeOverride ?: seasonalTheme

    /** Shows a region's Futures limits anywhere. The backend still answers by the real region. */
    var perpsRegionAccessOverride: PerpsRegionAccess? = null
        set(value) {
            val oldAccess = perpsRegionAccess
            field = value
            if (perpsRegionAccess != oldAccess) WalletCore.notifyEvent(WalletEvent.PerpsUpdated)
        }

    val perpsRegionAccess: PerpsRegionAccess
        get() = perpsRegionAccessOverride ?: configPerpsRegionAccess

    /**
     * Whether the SDK loads the account data through the backend transport: what the developer chose, else what the
     * backend config said last, which is off until a config turns it on. The app tells the SDK when it starts and with
     * every config, so the SDK starts with what the config said in the previous run.
     */
    val isTransportEnabled: Boolean
        get() = WGlobalStorage.getIsTransportEnabledOverride()
            ?: WGlobalStorage.getConfigIsTransportEnabled()
            ?: false

    /**
     * Switches the SDK to the source the developer chose, and keeps the choice from then on, whatever the backend config
     * says later. The choice is kept only once the SDK runs on that source: one it did not take would stop what the
     * wallet reads. Fails, and changes nothing, when the SDK does not switch.
     */
    suspend fun setIsTransportEnabledOverride(
        isEnabled: Boolean,
        switchSdk: suspend (
            Boolean
        ) -> Unit = { WalletCore.call(ApiMethod.Other.SetIsTransportEnabled(it)) }
    ): Result<Unit> {
        try {
            switchSdk(isEnabled)
        } catch (error: JSWebViewBridge.ApiError) {
            return Result.failure(error)
        }

        val wasTransportEnabled = isTransportEnabled
        WGlobalStorage.setIsTransportEnabledOverride(isEnabled)
        removeTransportActivitiesIfTurnedOff(wasTransportEnabled)
        return Result.success(Unit)
    }

    /**
     * Keeps what the config says of the backend transport for the next start of the SDK, and tells the SDK what is in
     * use. Only a config that says so turns it on: one without the field (a backend that predates it, or one rolled
     * back to such) turns it off, and that is kept as any other answer. Sent with every config and not only when it
     * changes: an SDK that restarted since holds the value it was started with, and the call does nothing in an SDK
     * that holds this one. The config comes on the thread of the bridge, and a call to the SDK goes through the
     * WebView, which takes calls on the main thread only.
     */
    fun applyTransportConfig(
        config: ApiUpdate.ApiUpdateConfig,
        switchSdk: (Boolean) -> Unit = { isEnabled ->
            ensureMainThread {
                WalletCore.call(ApiMethod.Other.SetIsTransportEnabled(isEnabled)) { _, _ -> }
            }
        }
    ) {
        val wasTransportEnabled = isTransportEnabled
        WGlobalStorage.setConfigIsTransportEnabled(config.isTransportEnabled == true)
        removeTransportActivitiesIfTurnedOff(wasTransportEnabled)
        switchSdk(isTransportEnabled)
    }

    /** Forgets the rows that nothing follows once the transport is off */
    private fun removeTransportActivitiesIfTurnedOff(wasTransportEnabled: Boolean) {
        if (wasTransportEnabled && !isTransportEnabled) ActivityStore.removeTransportActivities()
    }

    fun init(config: ApiUpdate.ApiUpdateConfig) {
        isCopyStorageEnabled = config.isCopyStorageEnabled
        supportAccountsCount = config.supportAccountsCount
        isFuturesDisabled = config.isFuturesEnabled != true
        if (isFuturesEnabled != (config.isFuturesEnabled == true)) {
            isFuturesEnabled = config.isFuturesEnabled == true
            WalletCore.notifyEvent(WalletEvent.FuturesAvailabilityChanged)
        }
        isAgentSupportEnabled = config.isAgentSupportEnabled
        agentSupportEntryPoints = config.agentSupportEntryPoints
        isLimited = config.isLimited
        isSwapAndOnRampLimited = config.isSwapAndOnRampLimited as? Boolean
        countryCode = config.countryCode
        isAppUpdateRequired = config.isAppUpdateRequired
        swapVersion = config.swapVersion
        // Resolved to currencies at ingest rather than kept as strings, so no later comparison can
        // disagree on case or spelling. Anything that is not a known currency code drops out
        allowedOnOffRampCurrencies =
            config.allowedOnOffRampCurrencies
                ?.mapNotNull { code ->
                    val currencyCode = code.uppercase()
                    MBaseCurrency.entries.firstOrNull { it.currencyCode == currencyCode }
                }
                ?.distinct()
        restrictedFeatures = (config.restrictedFeatures as? List<*>)
            ?.takeIf { names -> names.all { it is String } }
            ?.mapNotNullTo(mutableSetOf()) { name ->
                RestrictedFeature.entries.firstOrNull { it.value == name }
            }
        val oldPerpsRegionAccess = perpsRegionAccess
        configPerpsRegionAccess = PerpsRegionAccess.fromValue(config.perpsRegionAccess)
        if (perpsRegionAccess != oldPerpsRegionAccess) {
            WalletCore.notifyEvent(WalletEvent.PerpsUpdated)
        }

        // Seasonal Theme
        val oldEffectiveSeasonalTheme = getEffectiveSeasonalTheme()
        seasonalTheme = SeasonalTheme.fromString(config.seasonalTheme)
        if (getEffectiveSeasonalTheme() != oldEffectiveSeasonalTheme) {
            WalletCore.notifyEvent(WalletEvent.SeasonalThemeChanged)
        }
    }

    /** Restores what the last config restricted, so nothing it hid opens before this run's first config */
    fun loadFromCache() {
        restrictedFeatures =
            WCacheStorage.getRestrictedFeatures()?.mapNotNullTo(mutableSetOf()) { name ->
                RestrictedFeature.entries.firstOrNull { it.value == name }
            }
    }

    /** Keeps what this config restricts, the older flags resolved to features, for [loadFromCache] */
    fun saveToCache() {
        val names = RestrictedFeature.entries.filter(::isRestricted).map { it.value }.toSet()
        // Unchanged on most config updates, so the shared cache file is not rewritten for nothing
        val cachedNames = WCacheStorage.getRestrictedFeatures()
        if (names != cachedNames) WCacheStorage.setRestrictedFeatures(names)
    }

    fun isRestricted(feature: RestrictedFeature): Boolean =
        restrictedFeatures?.contains(feature) ?: when (feature) {
            // A backend that sends no list is described by its two older flags
            RestrictedFeature.DEX_SWAP,
            RestrictedFeature.CROSS_CHAIN_SWAP,
            RestrictedFeature.CEX_SWAP,
            RestrictedFeature.CARD_ON_RAMP,
            RestrictedFeature.RUB_ON_RAMP -> (isSwapAndOnRampLimited ?: isLimited) == true

            RestrictedFeature.OFF_RAMP,
            RestrictedFeature.NFT_PURCHASE,
            RestrictedFeature.EXPLORE_SITES -> isLimited == true
        }

    /** The swap entry stays while any kind of swap is open: the backend refuses the closed kinds per route */
    val shouldRestrictSwaps: Boolean
        get() = isRestricted(RestrictedFeature.DEX_SWAP) &&
            isRestricted(RestrictedFeature.CROSS_CHAIN_SWAP) &&
            isRestricted(RestrictedFeature.CEX_SWAP)

    /** The buy entry stays while cards or rubles are open */
    val shouldRestrictOnRamp: Boolean
        get() = isRestricted(RestrictedFeature.CARD_ON_RAMP) &&
            isRestricted(RestrictedFeature.RUB_ON_RAMP)

    override fun wipeData() {
    }

    override fun clearCache() {
    }
}
