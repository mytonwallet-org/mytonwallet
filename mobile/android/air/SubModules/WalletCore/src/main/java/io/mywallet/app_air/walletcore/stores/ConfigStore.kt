package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletbasecontext.models.MBaseCurrency
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.PerpsRegionAccess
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

    fun init(config: ApiUpdate.ApiUpdateConfig) {
        isCopyStorageEnabled = config.isCopyStorageEnabled
        supportAccountsCount = config.supportAccountsCount
        if (isFuturesEnabled != (config.isFuturesEnabled == true)) {
            isFuturesEnabled = config.isFuturesEnabled == true
            WalletCore.notifyEvent(WalletEvent.FuturesAvailabilityChanged)
        }
        isAgentSupportEnabled = config.isAgentSupportEnabled
        agentSupportEntryPoints = config.agentSupportEntryPoints
        isLimited = config.isLimited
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

    override fun wipeData() {
    }

    override fun clearCache() {
    }
}
