package io.mywallet.app_air.walletcore

import android.content.Context
import android.net.ConnectivityManager
import android.net.ConnectivityManager.NetworkCallback
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import androidx.core.view.isVisible
import com.squareup.moshi.Moshi
import io.mywallet.app_air.walletbasecontext.WBaseStorage
import io.mywallet.app_air.walletbasecontext.logger.LogMessage
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.models.MBaseCurrency
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager.setDefaultAccentColor
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager.setNftAccentColor
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletbasecontext.utils.decodeUrlOrNull
import io.mywallet.app_air.walletbasecontext.utils.takeIfNotBlank
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcontext.cacheStorage.WCacheStorage
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcontext.secureStorage.WSecureStorage
import io.mywallet.app_air.walletcontext.utils.ensureMainThread
import io.mywallet.app_air.walletcore.addons.CoreAddon
import io.mywallet.app_air.walletcore.api.activateAccount
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MAssetsAndActivityData
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.models.blockchain.getStablecoinTokenIds
import io.mywallet.app_air.walletcore.moshi.MoshiBuilder
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ActivityStore
import io.mywallet.app_air.walletcore.stores.AddressStore
import io.mywallet.app_air.walletcore.stores.AgentMessageStore
import io.mywallet.app_air.walletcore.stores.AuthStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.DappsStore
import io.mywallet.app_air.walletcore.stores.ExploreHistoryStore
import io.mywallet.app_air.walletcore.stores.IStore
import io.mywallet.app_air.walletcore.stores.NftStore
import io.mywallet.app_air.walletcore.stores.OperationsStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import io.mywallet.app_air.walletcore.stores.PortfolioStore
import io.mywallet.app_air.walletcore.stores.StakingStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CopyOnWriteArraySet
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

val TESTNET_TOKEN_IDS = setOf(TON_USDT_TESTNET_TOKEN_ID, TRON_USDT_TESTNET_TOKEN_ID)

const val TON_CHAIN = "ton"

// Mirrors ALL_STAKING_POOLS in src/config.ts
val ALL_STAKING_POOLS = setOf(
    "EQD2_4d91M4TVbEBVyBF8J1UwpMJc361LKVCz6bBlffMW05o",
    "Ef8dgIOIRyCLU0NEvF8TD6Me3wrbrkS1z3Gpjk3ppd8m8-s_",
    "Ef-WMmizoLk4CvqTKs-mDrGJwW4fiH5zVd4SaHih7PObxP_0",
    "Ef9KkdMtAom9qYE64A_3ZA5sOP3OduRYPdavxGO3DH12fF5g",
    "Ef9-8keOeXR4Sn-ywrlFgxma4ubJvEFRW3jgP0ib16A-HCiG",
    "Ef84o4VJRnlp1wsqSHov1QttqSTQda2Z1vGK-b7EaPQoeJMx",
    "Ef_CbvHoa5imR1x_ESkUT_6NJQoONbSGp8MkrAu1xtM6NOxE",
    "Ef-j7wmnLdy54kZC0gtbVbCrdPA4cFLr3rxLOoDcpzR_SyBX",
    "EQC3roTiRRsoLzfYVK7yVVoIZjTEqAjQU3ju7aQ7HWTVL5o5",
    "EQChGuD1u0e7KUWHH5FaYh_ygcLXhsdG2nSHPXHW8qqnpZXW",
    "EQDQ5UUyPHrLcQJlPAczd_fjxn8SLrlNQwolBznxCdSlfQwr"
)

const val MFA_BOT_URL = "https://t.me/tgmfabot/auth"

fun buildMfaStartParam(id: String): String {
    val appPrefix = if (ApplicationContextHolder.isGramApp) "g" else "m"
    return "${appPrefix}_$id"
}

const val TONCOIN_TOKEN_ID = "ton:native"
const val MYCOIN_TOKEN_ID = "ton:EQCFVNlRb-NHHDQfv3Q9xvDXBLJlay855_xREsq5ZDX6KN-w"
const val USDE_TOKEN_ID = "ton:EQAIb6KmdfdDR7CN1GBqVJuP25iCnLKCvBlJ07Evuu2dzP5f"
const val STAKE_TOKEN_ID = "ton:EQCqC6EhRJ_tpWngKxL6dV0k6DSnRUrs9GSVkLbfdCqsj6TE"
const val STAKED_MYCOIN_TOKEN_ID = "ton:EQCbZVsfwQY_1eW8W6Uv60eWwoFYGOXXkkphdBFIk5Uizy7l"
const val STAKED_USDE_TOKEN_ID = "ton:EQDQ5UUyPHrLcQJlPAczd_fjxn8SLrlNQwolBznxCdSlfQwr"
const val TON_USDT_TOKEN_ID = "ton:EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"
const val TON_USDT_TESTNET_TOKEN_ID = "ton:EQD0GKBM8ZbryVk2aESmzfU6b9b_8era_IkvBSELujFZPnc4"
const val TRON_TOKEN_ID = "tron:native"
const val TRON_USDT_TOKEN_ID = "tron:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"
const val TRON_USDT_TESTNET_TOKEN_ID = "tron:TG3XXyExBkPp9nzdajDZsozEu4BkaSJozs"
const val SOLANA_TOKEN_ID = "solana:native"
const val SOLANA_USDT_TOKEN_ID = "solana:Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"
const val SOLANA_USDC_TOKEN_ID = "solana:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
const val BITCOIN_TOKEN_ID = "bitcoin:native"

fun isUtxoChain(chain: MBlockchain): Boolean = when (chain) {
    MBlockchain.bitcoin,
    MBlockchain.bitcoincash,
    MBlockchain.litecoin,
    MBlockchain.dogecoin,
    MBlockchain.zcash -> true

    else -> false
}

const val LITECOIN_TOKEN_ID = "litecoin:native"
const val BITCOINCASH_TOKEN_ID = "bitcoincash:native"
const val DOGECOIN_TOKEN_ID = "dogecoin:native"
const val ZCASH_TOKEN_ID = "zcash:native"
const val ETH_TOKEN_ID = "ethereum:native"
const val ETH_USDT_MAINNET_TOKEN_ID = "ethereum:0xdAC17F958D2ee523a2206206994597C13D831ec7"
const val ETH_USDC_MAINNET_TOKEN_ID = "ethereum:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"
const val ETH_BNB_MAINNET_TOKEN_ID = "ethereum:0xB8c77482e45F1F44dE1745F52C74426C631bDD52"
const val BASE_TOKEN_ID = "base:native"
const val BASE_USDT_MAINNET_TOKEN_ID = "base:0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2"
const val BASE_USDC_MAINNET_TOKEN_ID = "base:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
const val BNB_TOKEN_ID = "bnb:native"
const val BSC_USDT_MAINNET_TOKEN_ID = "bnb:0x55d398326f99059fF775485246999027B3197955"
const val POLYGON_TOKEN_ID = "polygon:native"
const val ARBITRUM_TOKEN_ID = "arbitrum:native"
const val OPTIMISM_TOKEN_ID = "optimism:native"
const val MONAD_TOKEN_ID = "monad:native"
const val AVALANCHE_TOKEN_ID = "avalanche:native"
const val AVALANCHE_USDT_MAINNET_TOKEN_ID = "avalanche:0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7"
const val HYPERLIQUID_TOKEN_ID = "hyperliquid:native"
const val HYPERLIQUID_USDC_MAINNET_TOKEN_ID =
    "hyperliquid:0xb88339CB7199b77E23DB6E890353E22632Ba630f"
const val ROBINHOOD_TOKEN_ID = "robinhood:native"
const val ARC_TOKEN_ID = "arc:native"
const val VIRTUAL_STAKING_POSITION_ID_PREFIX = "staking-"
const val TON_DNS_COLLECTION = "EQC3dNlesgVD8YbAazcauIrXBPfiVhMMr5YYk2in0Mtsz0Bz"
const val TELEGRAM_USERNAMES_COLLECTION = "EQCA14o1-VWhS2efqoh_9M1b_A9DtKTuoqfmkn83AbJzwnPi"
const val MW_CARDS_COLLECTION = "EQCQE2L9hfwx1V8sgmF9keraHx1rNK9VmgR1ctVvINBGykyM"
const val MW_CARDS_MINT_BASE_URL = "https://static.mytonwallet.org/mint-cards/"
const val MINT_CARD_ADDRESS = "EQBpst3ZWJ9Dqq5gE2YH-yPsFK_BqMOmgi7Z_qK6v7WbrPWv"
const val MINT_CARD_COMMENT = "Mint card"
const val MINT_CARD_REFUND_COMMENT = "Refund"

/** How long the wallet waits for the minted card or a refund after paying for a card */
const val MINT_CARD_PENDING_TIMEOUT_MS = 24 * 60 * 60 * 1_000L

/** How far the device clock may run ahead of the chain: a card stamped this much before the payment still counts */
const val MINT_CARD_CLOCK_TOLERANCE_MS = 5 * 60 * 1_000L

val STAKING_TOKEN_IDS = setOf(
    STAKE_TOKEN_ID,
    STAKED_MYCOIN_TOKEN_ID,
    STAKED_USDE_TOKEN_ID
)

fun tokenIdToStakingTokenId(tokenId: String): String? = when (tokenId) {
    TONCOIN_TOKEN_ID -> STAKE_TOKEN_ID
    MYCOIN_TOKEN_ID -> STAKED_MYCOIN_TOKEN_ID
    USDE_TOKEN_ID -> STAKED_USDE_TOKEN_ID
    else -> null
}

fun stakingTokenIdToTokenId(stakingTokenId: String): String? = when (stakingTokenId) {
    STAKE_TOKEN_ID, TONCOIN_TOKEN_ID -> TONCOIN_TOKEN_ID
    STAKED_MYCOIN_TOKEN_ID, MYCOIN_TOKEN_ID -> MYCOIN_TOKEN_ID
    STAKED_USDE_TOKEN_ID, USDE_TOKEN_ID -> USDE_TOKEN_ID
    else -> null
}

fun buildVirtualStakingTokenId(baseTokenId: String): String =
    "$VIRTUAL_STAKING_POSITION_ID_PREFIX$baseTokenId"

val POPULAR_WALLET_VERSIONS = listOf(
    "v3R1",
    "v3R2",
    "v4R2",
    "W5",
    "telegram"
)

val PRICELESS_TOKEN_HASHES = setOf(
    // FIVA SY tsTON
    // EQAxGi9Al7hamLAORroxGkvfap6knGyzI50ThkP3CLPLTtOZ
    "173e31eee054cb0c76f77edc7956bed766bf48a1f63bd062d87040dcd3df700f",
    // FIVA PT tsTON
    // EQAkxIRGXgs2vD2zjt334MBjD3mXg2GsyEZHfzuYX_trQkFL
    "5226dd4e6db9af26b24d5ca822bc4053b7e08152f923932abf25030c7e38bb42",
    // FIVA YT tsTON
    // EQAcy60qg22RCq87A_qgYK8hooEgjCZ44yxhdnKYdlWIfKXL
    "fea2c08a704e5192b7f37434927170440d445b87aab865c3ea2a68abe7168204",
    // FIVA LP tsTON
    // EQD3BjCjxuf8mu5kvxajVbe-Ila1ScZZlAi03oS7lMmAJjM3
    "e691cf9081a8aeb22ed4d94829f6626c9d822752e035800b5543c43f83d134b5",
    // FIVA SY eUSDT
    // EQDi9blCcyT-k8iMpFMYY0t7mHVyiCB50ZsRgyUECJDuGvIl
    "301ce25925830d713b326824e552e962925c4ff45b1e3ea21fc363a459a49b43",
    // FIVA PT eUSDT
    // EQBzVrYkYPHx8D_HPfQacm1xONa4XSRxl826vHkx_laP2HOe
    "02250f83fbb8624d859c2c045ac70ee2b3b959688c3d843aec773be9b36dbfc3",
    // FIVA YT eUSDT
    // EQCwUSc2qrY5rn9BfFBG9ARAHePTUvITDl97UD0zOreWzLru
    "dba3adb2c917db80fd71a6a68c1fc9e12976491a8309d5910f9722efc084ce4d",
    // FIVA LP eUSDT
    // EQBNlIZxIbQGQ78cXgG3VRcyl8A0kLn_6BM9kabiHHhWC4qY
    "7da9223b90984d6a144e71611a8d7c65a6298cad734faed79438dc0f7a8e53d1",
    // tsUSDe
    // EQDQ5UUyPHrLcQJlPAczd_fjxn8SLrlNQwolBznxCdSlfQwr
    "ddf80de336d580ab3c11d194f189c362e2ca1225cae224ea921deeaba7eca818"
)

val ALL_DEFAULT_TOKENS = mapOf(
    MBlockchainNetwork.MAINNET to MBlockchain.supportedChains.map { it.nativeTokenId } +
        getStablecoinTokenIds(MBlockchainNetwork.MAINNET),
    MBlockchainNetwork.TESTNET to MBlockchain.supportedChains.map { it.nativeTokenId } +
        getStablecoinTokenIds(MBlockchainNetwork.TESTNET)
)

private val CHAIN_DEFAULT_USDT_TOKEN_IDS: Map<MBlockchain, Map<MBlockchainNetwork, String>> = mapOf(
    MBlockchain.ton to mapOf(
        MBlockchainNetwork.MAINNET to TON_USDT_TOKEN_ID,
        MBlockchainNetwork.TESTNET to TON_USDT_TESTNET_TOKEN_ID
    ),
    MBlockchain.tron to mapOf(
        MBlockchainNetwork.MAINNET to TRON_USDT_TOKEN_ID,
        MBlockchainNetwork.TESTNET to TRON_USDT_TESTNET_TOKEN_ID
    ),
    MBlockchain.solana to mapOf(
        MBlockchainNetwork.MAINNET to SOLANA_USDT_TOKEN_ID
    ),
    MBlockchain.ethereum to mapOf(
        MBlockchainNetwork.MAINNET to ETH_USDT_MAINNET_TOKEN_ID,
        MBlockchainNetwork.TESTNET to ETH_USDT_MAINNET_TOKEN_ID
    ),
    MBlockchain.base to mapOf(
        MBlockchainNetwork.MAINNET to BASE_USDT_MAINNET_TOKEN_ID,
        MBlockchainNetwork.TESTNET to BASE_USDT_MAINNET_TOKEN_ID
    ),
    MBlockchain.bnb to mapOf(
        MBlockchainNetwork.MAINNET to BSC_USDT_MAINNET_TOKEN_ID,
        MBlockchainNetwork.TESTNET to BSC_USDT_MAINNET_TOKEN_ID
    ),
    MBlockchain.avalanche to mapOf(
        MBlockchainNetwork.MAINNET to AVALANCHE_USDT_MAINNET_TOKEN_ID,
        MBlockchainNetwork.TESTNET to AVALANCHE_USDT_MAINNET_TOKEN_ID
    )
)

private fun defaultTokenIdsForChain(chain: MBlockchain, network: MBlockchainNetwork): List<String> {
    val tokenIds = mutableListOf(chain.nativeTokenId)
    CHAIN_DEFAULT_USDT_TOKEN_IDS[chain]?.get(network)?.let { tokenIds.add(it) }
    return tokenIds
}

fun defaultShownTokenIds(account: MAccount): Set<String> {
    val network = account.network
    val supportedChains = MBlockchain.supportedChains.filter { account.isChainSupported(it.name) }
    if (ApplicationContextHolder.isGramApp && account.tonAddress != null) {
        return defaultTokenIdsForChain(MBlockchain.ton, network).toSet()
    }
    return if (supportedChains.size == 1) {
        defaultTokenIdsForChain(supportedChains.first(), network).toSet()
    } else {
        supportedChains.map { it.nativeTokenId }.toSet()
    }
}

const val DEFAULT_SWAP_VERSION = 3
const val MAX_PRICE_IMPACT_VALUE = 5.0

object WalletCore {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    val moshi: Moshi by lazy {
        MoshiBuilder.build()
    }

    val stores = listOf<IStore>(
        AccountStore, ActivityStore, AddressStore, AgentMessageStore, AuthStore, BalanceStore,
        ConfigStore, DappsStore, ExploreHistoryStore, NftStore, OperationsStore, PerpsStore,
        PortfolioStore, StakingStore, TokenStore
    ) + CoreAddon.all.flatMap { it.stores }

    var bridge: JSWebViewBridge? = null
        private set
    private var pendingBridge: JSWebViewBridge? = null
    private val pendingBridgeSetupCallbacks = mutableListOf<(Boolean) -> Unit>()

    internal var isResettingAccounts = false

    // A bridge that comes up with no wallets resets the SDK from its setup callbacks, and the reset
    // drops a wallet added before it ends
    internal val canAddAccounts: Boolean
        get() = isBridgeReady && pendingBridgeSetupCallbacks.isEmpty() && !isResettingAccounts

    var nextAccountId: String? = null
    var nextAccountIsPushedTemporary: Boolean? = null

    var baseCurrency = MBaseCurrency.valueOf(WGlobalStorage.getBaseCurrency())

    fun setBaseCurrency(newBaseCurrency: String, callback: (Boolean, MBridgeError?) -> Unit) {
        if (baseCurrency.currencyCode == newBaseCurrency) {
            callback(true, null)
            return
        }
        WGlobalStorage.clearPriceHistory()
        baseCurrency = MBaseCurrency.valueOf(newBaseCurrency)
        WGlobalStorage.setBaseCurrency(newBaseCurrency)
        WBaseStorage.setBaseCurrency(newBaseCurrency)
        scope.launch {
            BalanceStore.resetBalanceInBaseCurrency()
            withContext(Dispatchers.Main) {
                notifyEvent(WalletEvent.BaseCurrencyChanged)
                callback(true, null)
            }
        }
    }

    var bridgeUsers = 0
    fun incBridgeUsers() {
        bridgeUsers++
    }

    fun decBridgeUsers() {
        bridgeUsers--
        if (bridgeUsers == 0) destroyBridge()
    }
    // Events //////////////////////////////////////////////////////////////////////////////////////

    // Event observers
    interface EventObserver {
        fun onWalletEvent(walletEvent: WalletEvent)
    }

    private val eventObservers = CopyOnWriteArrayList<WeakReference<EventObserver>>()

    // Notify observers ////////////////////////////////////////////////////////////////////////////
    fun notifyEvent(walletEvent: WalletEvent) {
        ensureMainThread {
            for (ref in eventObservers) {
                val observer = ref.get()
                if (observer == null) {
                    eventObservers.remove(ref)
                } else {
                    observer.onWalletEvent(walletEvent)
                }
            }
        }
    }

    private var preloadedAccountId: String? = null

    // Makes the stored active account current before the SDK activates it, so screens built at
    // startup show its cached data; activating the same account then keeps what is loaded.
    fun preloadAccount(accountId: String) {
        val globalJSON = WGlobalStorage.getAccount(accountId) ?: return
        val account = try {
            MAccount(accountId, globalJSON)
        } catch (_: Exception) {
            return
        }
        val prevAccentColor = WColor.Tint.color
        updateAccentColor(accountId)
        if (WColor.Tint.color != prevAccentColor) {
            WalletContextManager.delegate?.get()?.themeChanged(animated = false)
        }
        AccountStore.activeAccount = account
        if (tokenCachesLoaded) loadAccountCaches(accountId)
        preloadedAccountId = accountId
    }

    private fun loadAccountCaches(accountId: String) {
        AccountStore.updateActiveAccount(accountId)
        AddressStore.loadFromCache(accountId)
        NftStore.loadCachedNfts(accountId)
        ExploreHistoryStore.loadBrowserHistory(accountId)
        AccountStore.updateAssetsAndActivityData(
            MAssetsAndActivityData(accountId),
            notify = false,
            saveToStorage = false
        )
    }

    fun notifyAccountChanged(activeAccount: MAccount, fromHome: Boolean) {
        val accountId = activeAccount.accountId
        if (nextAccountIsPushedTemporary == true) {
            WGlobalStorage.setTemporaryAccountId(accountId, true)
        } else {
            WGlobalStorage.setActiveAccountId(accountId, persistInstantly = !fromHome)
        }
        nextAccountIsPushedTemporary = null
        nextAccountId = null
        if (preloadedAccountId != accountId) loadAccountCaches(accountId)
        preloadedAccountId = null
        AccountStore.walletVersionsData = null
        DappsStore.refresh(accountId)
        // WalletContextManager.delegate?.protectedModeChanged()
        notifyEvent(
            WalletEvent.AccountChanged(
                accountId = accountId,
                fromHome = fromHome
            )
        )
    }

    fun updateAccentColor(accountId: String?) {
        accountId?.let {
            WGlobalStorage.getNftAccentColorIndex(accountId)?.let {
                setNftAccentColor(it)
                return
            }
        }
        setDefaultAccentColor()
    }

    // Register to observers / Unregister
    fun registerObserver(observer: EventObserver) {
        eventObservers.add(WeakReference(observer))
    }

    fun unregisterObserver(observer: EventObserver) {
        eventObservers.removeAll(eventObservers.filter { it.get() == observer })
    }

    // BRIDGE SETUP ////////////////////////////////////////////////////////////////////////////////
    fun setupBridge(
        context: Context,
        bridgeHostView: ViewGroup,
        forcedRecreation: Boolean,
        isOnAirApp: Boolean = true,
        onComplete: (Boolean) -> Unit
    ) {
        Logger.d(
            Logger.LogTag.JS_WEBVIEW_BRIDGE,
            "setupBridge: requested forced=$forcedRecreation activeBridgeId=${bridge?.id} pendingBridgeId=${pendingBridge?.id}"
        )

        val existingPendingBridge = pendingBridge
        if (!forcedRecreation && bridge == null &&
            existingPendingBridge != null && !existingPendingBridge.isRenderProcessGone
        ) {
            moveBridgeToHostIfNeeded(existingPendingBridge, bridgeHostView, isOnAirApp)
            pendingBridgeSetupCallbacks.add(onComplete)
            Logger.d(
                Logger.LogTag.JS_WEBVIEW_BRIDGE,
                "setupBridge: joined pending bridgeId=${existingPendingBridge.id} callbacks=${pendingBridgeSetupCallbacks.size}"
            )
            return
        }

        if (forcedRecreation || bridge == null) {
            existingPendingBridge?.let {
                pendingBridge = null
                completePendingBridgeSetup(false)
                disposeBridge(it)
                Logger.d(
                    Logger.LogTag.JS_WEBVIEW_BRIDGE,
                    "setupBridge: superseded pending bridgeId=${it.id}"
                )
            }

            val newBridge = JSWebViewBridge(context)
            newBridge.isVisible = false
            bridgeHostView.addView(newBridge)
            pendingBridge = newBridge
            pendingBridgeSetupCallbacks.add(onComplete)
            Logger.d(
                Logger.LogTag.JS_WEBVIEW_BRIDGE,
                "setupBridge: created pending bridgeId=${newBridge.id}"
            )
            newBridge.setupBridge bridgeReady@{
                if (pendingBridge !== newBridge) {
                    Logger.e(
                        Logger.LogTag.JS_WEBVIEW_BRIDGE,
                        "setupBridge: ignored stale ready bridgeId=${newBridge.id} pendingBridgeId=${pendingBridge?.id}"
                    )
                    disposeBridge(newBridge)
                    return@bridgeReady
                }
                if (newBridge.isRenderProcessGone) {
                    Logger.e(
                        Logger.LogTag.JS_WEBVIEW_BRIDGE,
                        "setupBridge: ignored ready from crashed bridgeId=${newBridge.id}"
                    )
                    pendingBridge = null
                    completePendingBridgeSetup(false)
                    disposeBridge(newBridge)
                    return@bridgeReady
                }

                val previousBridge = bridge
                val readyCallbackCount = pendingBridgeSetupCallbacks.size
                pendingBridge = null
                bridge = newBridge
                previousBridge?.let(::disposeActiveBridge)
                Logger.i(
                    Logger.LogTag.JS_WEBVIEW_BRIDGE,
                    "setupBridge: promoted bridgeId=${newBridge.id} previousBridgeId=${previousBridge?.id} callbacks=$readyCallbackCount"
                )
                CoroutineScope(Dispatchers.Main).launch {
                    try {
                        TokenIdentityMigration.run(context, newBridge)
                    } catch (error: Throwable) {
                        if (bridge !== newBridge) return@launch
                        bridge = null
                        disposeActiveBridge(newBridge)
                        Logger.e(
                            Logger.LogTag.AIR_APPLICATION,
                            "Token identity migration did not finish: ${error.stackTraceToString()}"
                        )
                        completePendingBridgeSetup(false)
                        return@launch
                    }
                    if (bridge !== newBridge) return@launch
                    if (!tokenCachesLoaded) {
                        ActivityStore.loadFromCache()
                        BalanceStore.loadFromCache()
                        TokenStore.loadFromCache()
                        preloadedAccountId?.let(::loadAccountCaches)
                        tokenCachesLoaded = true
                    }
                    TokenStore.onBridgeReady()
                    PerpsStore.onBridgeReady()
                    CoreAddon.all.forEach { it.onBridgeReady() }
                    OperationsStore.onBridgeReady()
                    setupWalletCore()
                    checkPendingBridgeTasks()
                    completePendingBridgeSetup(true)
                }
            }
        } else {
            bridge?.let { existingBridge ->
                moveBridgeToHostIfNeeded(existingBridge, bridgeHostView, isOnAirApp)
            }
            doOnBridgeReady {
                onComplete(true)
            }
        }
    }

    private fun moveBridgeToHostIfNeeded(
        bridge: JSWebViewBridge,
        bridgeHostView: ViewGroup,
        isOnAirApp: Boolean
    ) {
        if (bridge.parent != bridgeHostView && isOnAirApp) {
            (bridge.parent as? ViewGroup)?.removeView(bridge)
            bridgeHostView.addView(bridge)
        }
    }

    private fun disposeBridge(deadBridge: JSWebViewBridge) {
        deadBridge.dispose()
    }

    // The SDK stops with the bridge it ran in, and so does every operation it ran
    private fun disposeActiveBridge(activeBridge: JSWebViewBridge) {
        disposeBridge(activeBridge)
        notifyEvent(WalletEvent.BridgeDestroyed)
    }

    private fun completePendingBridgeSetup(isReady: Boolean) {
        val callbacks = pendingBridgeSetupCallbacks.toList()
        pendingBridgeSetupCallbacks.clear()
        callbacks.forEach { it(isReady) }
    }

    fun destroyBridge() {
        val activeBridge = bridge
        val loadingBridge = pendingBridge
        bridge = null
        pendingBridge = null
        completePendingBridgeSetup(false)
        // Called on the main thread, so the observers hear `BridgeDestroyed` before they are dropped
        activeBridge?.let(::disposeActiveBridge)
        if (loadingBridge !== activeBridge) loadingBridge?.let(::disposeBridge)
        observers.clear()
        eventObservers.clear()
    }

    val isBridgeReady: Boolean
        get() {
            return tokenCachesLoaded && bridge?.injected == true &&
                bridge?.isRenderProcessGone != true
        }

    fun onBridgeRenderProcessGone(goneBridge: JSWebViewBridge) {
        ensureMainThread {
            val role = when {
                bridge === goneBridge -> "active"
                pendingBridge === goneBridge -> "pending"
                else -> "stale"
            }
            Logger.e(
                Logger.LogTag.JS_WEBVIEW_BRIDGE,
                "onBridgeRenderProcessGone: bridgeId=${goneBridge.id} role=$role activeBridgeId=${bridge?.id} pendingBridgeId=${pendingBridge?.id}"
            )

            when (role) {
                "active" -> {
                    bridge = null
                    disposeActiveBridge(goneBridge)
                    if (pendingBridge != null) {
                        Logger.i(
                            Logger.LogTag.JS_WEBVIEW_BRIDGE,
                            "onBridgeRenderProcessGone: waiting for pending bridgeId=${pendingBridge?.id}"
                        )
                        return@ensureMainThread
                    }
                }

                "pending" -> {
                    pendingBridge = null
                    completePendingBridgeSetup(false)
                    disposeBridge(goneBridge)
                }

                else -> {
                    disposeBridge(goneBridge)
                    return@ensureMainThread
                }
            }

            val delegate = WalletContextManager.delegate?.get()
            if (delegate == null) {
                Logger.e(
                    Logger.LogTag.JS_WEBVIEW_BRIDGE,
                    "onBridgeRenderProcessGone: no delegate for bridgeId=${goneBridge.id}, bridge not recreated"
                )
                return@ensureMainThread
            }
            Logger.i(
                Logger.LogTag.JS_WEBVIEW_BRIDGE,
                "onBridgeRenderProcessGone: recreating after bridgeId=${goneBridge.id} role=$role"
            )
            delegate.recreateBridge()
        }
    }

    var pendingBridgeReady: MutableList<() -> Unit>? = null

    // Used to ensure sdk bridge is already ready
    fun doOnBridgeReady(callback: () -> Unit) {
        if (isBridgeReady) {
            callback()
            return
        }
        if (pendingBridgeReady == null) pendingBridgeReady = mutableListOf()
        pendingBridgeReady?.add(callback)
    }

    @Synchronized
    fun checkPendingBridgeTasks() {
        if (!isBridgeReady) return
        pendingBridgeReady?.forEach {
            it()
        }
        pendingBridgeReady = null
    }

    private var tokenCachesLoaded = false
    private var setupDone = false
    private fun setupWalletCore() {
        if (setupDone) return
        setupDone = true
        registerConnectionChanges()
        StakingStore.loadCachedStates()
    }

    private fun registerConnectionChanges() {
        val networkCallback: NetworkCallback = object : NetworkCallback() {
            override fun onAvailable(network: Network) {
                Handler(Looper.getMainLooper()).post {
                    notifyEvent(WalletEvent.NetworkConnected)
                }
            }

            override fun onLost(network: Network) {
                Handler(Looper.getMainLooper()).post {
                    notifyEvent(WalletEvent.NetworkDisconnected)
                }
            }
        }

        val connectivityManager =
            (bridge?.context ?: ApplicationContextHolder.applicationContext)
                .getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            connectivityManager.registerDefaultNetworkCallback(networkCallback)
        } else {
            val request = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build()
            connectivityManager.registerNetworkCallback(request, networkCallback)
        }

        // Now check the current state and notify observers
        if (eventObservers.isNotEmpty()) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val networkCapabilities =
                    connectivityManager.getNetworkCapabilities(connectivityManager.activeNetwork)
                if (networkCapabilities?.hasCapability(
                        NetworkCapabilities.NET_CAPABILITY_INTERNET
                    ) ==
                    true
                ) {
                    notifyEvent(WalletEvent.NetworkConnected)
                } else {
                    notifyEvent(WalletEvent.NetworkDisconnected)
                }
            } else {
                val activeNetworkInfo = connectivityManager.activeNetworkInfo
                if (activeNetworkInfo?.isConnected == true) {
                    notifyEvent(WalletEvent.NetworkConnected)
                } else {
                    notifyEvent(WalletEvent.NetworkDisconnected)
                }
            }
        }
    }

    fun isConnected(): Boolean {
        val connectivityManager =
            (bridge?.context ?: ApplicationContextHolder.applicationContext)
                .getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return false

        val networkCapabilities =
            connectivityManager.getNetworkCapabilities(connectivityManager.activeNetwork)
        return networkCapabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) ==
            true
    }

    fun getAllAccounts(): List<MAccount> {
        val allAccountsString = WSecureStorage.allAccounts()
        if (allAccountsString.isEmpty()) return emptyList()
        val accountIds = WGlobalStorage.accountIds()
        val accounts = ArrayList<MAccount>()
        for (accountId in accountIds) {
            try {
                val globalJSON = WGlobalStorage.getAccount(accountId) ?: continue
                val account = MAccount(
                    accountId = accountId,
                    globalJSON = globalJSON
                )
                accounts.add(account)
            } catch (_: Exception) {
            }
        }
        return accounts
    }

    suspend fun <T> call(method: ApiMethod<T>): T {
        val bridge = bridge ?: throw JSWebViewBridge.ApiError(
            methodName = method.name,
            raw = null,
            parsed = MBridgeError.Type.BRIDGE_INTERRUPTED
        )
        return bridge.callApiAsync(method.name, method.arguments, method.type)
    }

    fun <T> call(method: ApiMethod<T>, callback: (String?, T?, JSWebViewBridge.ApiError?) -> Unit) {
        bridge?.callApi(method.name, method.arguments, method.type, callback)
    }

    fun <T> call(method: ApiMethod<T>, callback: (T?, JSWebViewBridge.ApiError?) -> Unit) {
        call(method) { _, res, err -> callback.invoke(res, err) }
    }

    // Fire-and-forget TON Connect analytics event, called from the UI view controllers (single home for the
    // bridge call so the three UITonConnect screens do not each carry a copy of the helper).
    fun recordTonConnectEvent(eventName: String, promiseId: String) {
        call(ApiMethod.DApp.RecordTonConnectEvent(eventName, promiseId)) { _, _ -> }
    }

    /* This code allows to receive updates directly from the api bridge */

    private val observers =
        ConcurrentHashMap<Class<out ApiUpdate>, CopyOnWriteArraySet<UpdatesObserver>>()

    interface UpdatesObserver {
        fun onBridgeUpdate(update: ApiUpdate)
    }

    fun <T : ApiUpdate> subscribeToApiUpdates(type: Class<T>, observer: UpdatesObserver) {
        observers.getOrPut(type) { CopyOnWriteArraySet() }.add(observer)
    }

    fun <T : ApiUpdate> unsubscribeFromApiUpdates(type: Class<T>, observer: UpdatesObserver) {
        observers[type]?.remove(observer)
    }

    fun <T : ApiUpdate> notifyApiUpdate(update: T) {
        when (update) {
            is ApiUpdate.ApiUpdateDappConnectComplete,
            is ApiUpdate.ApiUpdateDapps -> DappsStore.refresh()

            is ApiUpdate.ApiUpdateDappDisconnect -> {
                DappsStore.refresh(update.accountId)
                notifyEvent(WalletEvent.DappDisconnect(update.accountId, update.url))
            }

            is ApiUpdate.ApiUpdateTokens -> {
                TokenStore.setFlowValue(
                    TokenStore.Tokens(update.tokens),
                    update.kind,
                    update.removedTokenIds.orEmpty(),
                    isIncomplete = update.isIncomplete == true,
                    unpricedTokenIds = update.unpricedTokenIds.orEmpty().toSet()
                )
            }

            is ApiUpdate.ApiUpdateUpdatingStatus -> {
                ensureMainThread {
                    val accountId = update.accountId ?: AccountStore.activeAccountId
                    if (accountId != null) {
                        when (update.kind) {
                            "activities" -> AccountStore.setUpdatingActivities(
                                accountId,
                                update.isUpdating == true
                            )

                            "balance" -> AccountStore.setUpdatingBalance(
                                accountId,
                                update.isUpdating == true
                            )
                        }
                        notifyEvent(WalletEvent.UpdatingStatusChanged)
                    }
                }
            }

            is ApiUpdate.ApiUpdateShowError -> {
                ensureMainThread {
                    WalletContextManager.delegate?.get()?.showError(update.error?.takeIfNotBlank())
                }
            }

            is ApiUpdate.ApiUpdateOpenUrl -> {
                val url = update.url.takeIfNotBlank()?.decodeUrlOrNull() ?: return
                ensureMainThread {
                    notifyEvent(WalletEvent.OpenUrl(url, update.isExternal == true))
                }
            }

            is ApiUpdate.ApiUpdateAccountConfig -> {
                val accountConfig = update.accountConfig ?: return
                ensureMainThread {
                    WGlobalStorage.setAccountConfig(update.accountId, accountConfig)
                    notifyEvent(WalletEvent.AccountConfigReceived)
                }
            }

            is ApiUpdate.ApiUpdateAccountBanners -> {
                ensureMainThread {
                    AccountStore.setBanners(
                        update.accountId,
                        update.homeBanners,
                        update.stakingBanners
                    )
                    notifyEvent(WalletEvent.AccountConfigReceived)
                }
            }

            is ApiUpdate.ApiUpdateStaking -> {
                StakingStore.setStakingState(update.accountId, update.toStakingData())
                ensureMainThread {
                    notifyEvent(WalletEvent.StakingDataUpdated)
                }
            }

            is ApiUpdate.ApiUpdateConfig -> {
                ConfigStore.init(update)
                ConfigStore.saveToCache()
                ConfigStore.applyTransportConfig(update)
                ensureMainThread {
                    notifyEvent(WalletEvent.ConfigReceived)
                }
            }

            is ApiUpdate.ApiUpdateNfts -> {
                val accountId = update.accountId
                val collectionAddress = update.collectionAddress.orEmpty()
                val shouldAppend = collectionAddress.isNotEmpty() || update.isFullLoading == true
                ensureMainThread {
                    NftStore.checkCardNftOwnership(accountId)
                }
                val nfts = update.nfts ?: return
                if (collectionAddress.isNotEmpty()) {
                    ensureMainThread {
                        notifyEvent(
                            WalletEvent.CollectionNftsReceived(accountId, collectionAddress, nfts)
                        )
                    }
                    return
                }
                if (AccountStore.activeAccountId != accountId) return
                // Only the active account keeps its NFTs, so only its networks can be read in full
                val chain = update.chain
                val isFullLoading = update.isFullLoading
                if (chain != null && isFullLoading != null) {
                    NftStore.recordFullLoad(
                        accountId,
                        chain,
                        isFullLoading,
                        update.streamedAddresses != null
                    )
                }
                ensureMainThread {
                    NftStore.setNfts(
                        update.chain,
                        nfts,
                        accountId = accountId,
                        notifyObservers = true,
                        isReorder = false,
                        shouldAppend = shouldAppend,
                        preserveExistingOnConflict = shouldAppend,
                        streamedAddresses = update.streamedAddresses?.toSet()
                    )
                }
            }

            is ApiUpdate.ApiUpdateNewActivities -> {
                if (AccountStore.activeAccountId != update.accountId) return
                val pendingActivities = update.pendingActivities
                pendingActivities?.takeIf { it.isNotEmpty() }?.let {
                    ensureMainThread {
                        notifyEvent(WalletEvent.ReceivedPendingActivities(update.accountId, it))
                    }
                }
                ActivityStore.newActivities(
                    context = bridge?.context ?: ApplicationContextHolder.applicationContext,
                    accountId = update.accountId,
                    newActivities = update.activities.orEmpty(),
                    pendingActivities = pendingActivities,
                    chain = update.chain
                )
            }

            is ApiUpdate.ApiUpdateNewLocalActivities -> {
                if (AccountStore.activeAccountId != update.accountId) return
                val localActivities = update.activities ?: return
                ActivityStore.receivedLocalTransactions(
                    update.accountId,
                    localActivities.toTypedArray()
                )
                notifyEvent(WalletEvent.NewLocalActivities(update.accountId, localActivities))
            }

            is ApiUpdate.ApiUpdateBalances -> {
                val balances = update.balances ?: return
                ensureMainThread {
                    BalanceStore.setBalances(update.accountId, balances, update.chain) {
                        if (AccountStore.activeAccountId != update.accountId) {
                            notifyEvent(WalletEvent.NotActiveAccountBalanceChanged)
                        } else {
                            notifyEvent(WalletEvent.BalanceChanged)
                        }
                    }
                }
            }

            is ApiUpdate.ApiUpdateAccountDomainData -> {
                if (AccountStore.activeAccountId != update.accountId) return
                val expirationByAddress = update.expirationByAddress?.let(::HashMap)
                val linkedAddressByAddress = update.linkedAddressByAddress?.let(::HashMap)
                ensureMainThread {
                    NftStore.setExpirationByAddress(update.accountId, expirationByAddress)
                    NftStore.setLinkedAddressByAddress(update.accountId, linkedAddressByAddress)
                    update.nfts?.takeIf { it.isNotEmpty() }?.let {
                        NftStore.addUnordered(update.accountId, it.values)
                    }
                    notifyEvent(WalletEvent.NftDomainDataUpdated)
                }
            }

            is ApiUpdate.ApiUpdateNftReceived -> {
                val nft = update.nft ?: return
                ensureMainThread {
                    NftStore.checkCardNftOwnership(update.accountId)
                    NftStore.applyIncomingMwCard(update.accountId, nft)
                    if (AccountStore.activeAccountId != update.accountId) {
                        return@ensureMainThread
                    }
                    NftStore.add(update.accountId, nft)
                }
            }

            is ApiUpdate.ApiUpdatePerpsAssets -> notifyEvent(WalletEvent.PerpsAssetsUpdated)

            is ApiUpdate.ApiUpdatePerpsPrices -> {
                ensureMainThread { PerpsStore.applyPrices(update.prices) }
            }

            is ApiUpdate.ApiUpdatePerpsOperationUpdated -> {
                ensureMainThread { PerpsStore.receiveOperationUpdate(update.operation) }
            }

            is ApiUpdate.ApiUpdateOperations -> {
                ensureMainThread { OperationsStore.receive(update) }
            }

            is ApiUpdate.ApiUpdateNftChanged -> {
                ensureMainThread {
                    NftStore.checkCardNftOwnership(update.accountId)
                    NftStore.applyChangedMwCard(update.accountId, update.nft)
                    NftStore.applyIncomingMwCard(update.accountId, update.nft)
                    if (AccountStore.activeAccountId != update.accountId) {
                        return@ensureMainThread
                    }
                    NftStore.add(update.accountId, update.nft)
                }
            }

            is ApiUpdate.ApiUpdateNftSent -> {
                ensureMainThread {
                    NftStore.checkCardNftOwnership(update.accountId)
                    NftStore.pruneOwnedMwCardAddress(update.accountId, update.nftAddress)
                    if (AccountStore.activeAccountId != update.accountId) {
                        return@ensureMainThread
                    }
                    NftStore.removeByAddress(update.accountId, update.nftAddress)
                }
            }

            is ApiUpdate.ApiUpdateInitialActivities -> {
                if (AccountStore.activeAccountId != update.accountId) return
                ActivityStore.initialActivities(
                    accountId = update.accountId,
                    chain = update.chain,
                    mainActivities = update.mainActivities,
                    byTokenId = update.byTokenId
                )
            }

            is ApiUpdate.ApiUpdateInitialAccountActivities -> {
                if (AccountStore.activeAccountId != update.accountId) return
                ActivityStore.initialAccountActivities(
                    context = bridge?.context ?: ApplicationContextHolder.applicationContext,
                    accountId = update.accountId,
                    activities = update.activities,
                    hasMore = update.hasMore,
                    pageChains = update.chains?.toSet()
                )
            }

            is ApiUpdate.ApiUpdateWalletVersions -> {
                if (AccountStore.activeAccountId != update.accountId) return
                update.currentVersion?.takeIf { it.isNotEmpty() }
                    ?.let { AccountStore.updateTonVersion(update.accountId, it) }
                AccountStore.walletVersionsData = update
                notifyEvent(WalletEvent.WalletVersionsChanged(update.accountId))
            }

            is ApiUpdate.ApiUpdateCurrencyRates -> {
                TokenStore.updateCurrencyRates(update)
                BalanceStore.resetBalanceInBaseCurrency()
            }

            is ApiUpdate.ApiUpdateUpdateAccount -> {
                AccountStore.updateAccountData(update)
            }

            else -> {}
        }

        val subscribers = observers[update::class.java] ?: return
        if (subscribers.isNotEmpty()) {
            ensureMainThread {
                subscribers.forEach { it.onBridgeUpdate(update) }
            }
        }
    }

    fun ensureAccountActivated(
        accountId: String,
        onFailure: (() -> Unit)? = null,
        onCompletion: (accountChanged: Boolean) -> Unit
    ) {
        if (AccountStore.activeAccountId == accountId) {
            onCompletion(false)
            return
        }
        WalletCore.activateAccount(
            accountId,
            notifySDK = true,
            onSkipped = onFailure
        ) { res, err ->
            if (res == null || err != null) {
                Logger.e(
                    Logger.LogTag.ACCOUNT,
                    LogMessage.Builder()
                        .append(
                            "activateAccount: Failed err=$err",
                            LogMessage.MessagePartPrivacy.PUBLIC
                        ).build()
                )
                if (onFailure != null) {
                    onFailure()
                } else if (err?.type != MBridgeError.Type.BRIDGE_INTERRUPTED) {
                    // Should not happen! Continuing with a half-switched account context is
                    // unsafe, so fail (same as switchToDisplayedAccountId).
                    throw Error("activateAccount failed: $err")
                }
            } else {
                onCompletion(true)
            }
        }
    }
}
