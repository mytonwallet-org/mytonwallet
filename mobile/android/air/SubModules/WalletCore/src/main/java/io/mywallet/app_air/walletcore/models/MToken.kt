package io.mywallet.app_air.walletcore.models

import io.mywallet.app_air.walletbasecontext.utils.AssetPrecision
import io.mywallet.app_air.walletbasecontext.utils.doubleAbsRepresentation
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcontext.utils.WEquatable
import io.mywallet.app_air.walletcore.PRICELESS_TOKEN_HASHES
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.TRON_USDT_TOKEN_ID
import io.mywallet.app_air.walletcore.USDE_TOKEN_ID
import io.mywallet.app_air.walletcore.defaultShownTokenIds
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.IApiToken
import io.mywallet.app_air.walletcore.stakingTokenIdToTokenId
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import io.mywallet.app_air.walletcore.tokenIdToStakingTokenId
import java.math.BigDecimal
import java.math.BigInteger
import java.math.RoundingMode
import java.util.Objects
import org.json.JSONObject

val DIESEL_TOKENS = arrayOf(
    "EQAvlWFDxGF2lXm67y4yzC17wYKD9A0guwPkMs1gOsM__NOT", // NOT
    "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs", // USDT
    "EQCvxJy4eG8hyHBFsZ7eePxrRsUQSFE_jpptRAYBmcG_DOGS", // DOGS
    "EQD-cvR0Nz6XAyRBvbhz-abTrRC6sI5tvHvvpeQraV9UAAD7", // CATI
    "EQAJ8uWd7EBqsmpSWaRdf_I-8R8-XHwh3gsNKhy-UrdrPcUo" // HAMSTER
)

class MToken internal constructor(json: TokenFields) :
    IApiToken,
    WEquatable<MToken> {

    constructor(json: JSONObject) : this(JsonObjectTokenFields(json))

    companion object {
        private val EARN_AVAILABLE_TOKEN_IDS = setOf(TONCOIN_TOKEN_ID, USDE_TOKEN_ID)

        internal fun isEarnAvailableTokenId(tokenId: String): Boolean =
            EARN_AVAILABLE_TOKEN_IDS.contains(tokenId)
    }

    override val decimals: Int = json.optInt("decimals")
    override val tokenId: String = json.optString("tokenId")
    override val symbol: String = json.optString("symbol")
    override var name: String = json.optString("name")
    override var localizedName: String? = json.optString("localizedName").ifBlank { null }
    override var image: String = json.optString("image")
    override val tokenAddress: String? =
        json.optString("minterAddress")
            .ifBlank { json.optString("tokenAddress") }
            .ifBlank { null }
    override val isPopular: Boolean = json.optBoolean("isPopular")
    override val chain: String = json.optString("chain").ifBlank { json.optString("blockchain") }
    val codeHash: String? = json.optString("codeHash")
    override val label: String? = json.optString("label").ifBlank { null }

    var percentChange24hReal: Double = json.optDouble("percentChange24h")
    var percentChange24h: Double =
        if (percentChange24hReal.isFinite()) {
            BigDecimal(percentChange24hReal).setScale(
                2,
                RoundingMode.HALF_UP
            ).toDouble()
        } else {
            percentChange24hReal
        }
    var priceUsd: Double = json.optDouble("priceUsd")
    var priceUsdForTrade: Double? = json.optDouble("priceUsdForTrade").takeIf { it.isFinite() }
    override var precision: Int? = json.optNullableInt("precision")
    val isFromBackend: Boolean = json.optBoolean("isFromBackend")
    val type: String = json.optString("type")

    /** Fractional digits for displaying this token amount (`0` / `2` / `4`). */
    override val amountPrecision: Int
        get() = AssetPrecision.amountPrecision(
            precision,
            priceUsd.takeIf { it.isFinite() }
        )
    override val keywords: List<String>? = json.optStrings("keywords")
    val cmcSlug: String? = json.optString("cmcSlug").ifBlank { null }
    var color: String? = json.optString("color").ifBlank { null }
    val isGaslessEnabled: Boolean = json.optBoolean("isGaslessEnabled")
    val isStarsEnabled: Boolean = json.optBoolean("isStarsEnabled")
    val isTiny: Boolean = json.optBoolean("isTiny")
    val customPayloadApiUrl: String? = json.optString("customPayloadApiUrl").ifBlank { null }

    override val mBlockchain = MBlockchain.valueOfOrNull(chain)
    override val isUsdt: Boolean
        get() {
            return symbol == "USDT" || symbol == "USD₮"
        }
    val isTon: Boolean
        get() {
            return tokenId == TONCOIN_TOKEN_ID
        }

    val isLpToken: Boolean
        get() {
            return type == "lp_token"
        }

    init {
        // TODO:: Remove this temporary fix for usdt on trc20 after image added to back-end services.
        if (tokenId == TRON_USDT_TOKEN_ID) {
            image =
                "https://cache.tonapi.io/imgproxy/T3PB4s7oprNVaJkwqbGg54nexKE0zzKhcrPv8jcWYzU/rs:fill:200:200:1/g:no/aHR0cHM6Ly90ZXRoZXIudG8vaW1hZ2VzL2xvZ29DaXJjbGUucG5n.webp"
        }
    }

    fun toDictionary(): JSONObject {
        val dict = JSONObject().apply {
            put("decimals", decimals)
            put("tokenId", tokenId)
            put("symbol", symbol)
            put("name", name)
            put("localizedName", localizedName)
            put("image", image)
            put("tokenAddress", tokenAddress)
            if (percentChange24hReal.isFinite()) put("percentChange24h", percentChange24hReal)
            if (priceUsd.isFinite()) put("priceUsd", priceUsd)
            priceUsdForTrade?.let { put("priceUsdForTrade", it) }
            precision?.let { put("precision", it) }
            put("isPopular", isPopular)
            put("chain", chain)
            put("isFromBackend", isFromBackend)
            put("type", type)
            put("keywords", keywords)
            put("cmcSlug", cmcSlug)
            put("color", color)
            put("isGaslessEnabled", isGaslessEnabled)
            put("isStarsEnabled", isStarsEnabled)
            put("isTiny", isTiny)
            put("customPayloadApiUrl", customPayloadApiUrl)
            put("codeHash", codeHash)
            put("label", label)
        }
        return dict
    }

    // Hash of the values toDictionary writes; keep both in sync.
    // Doubles add their raw bits so a change in one of them always changes the hash.
    fun cacheHash(): Long {
        val hash = Objects.hash(
            decimals, tokenId, symbol, name, localizedName, image, tokenAddress, isPopular, chain,
            isFromBackend, type, keywords, cmcSlug, color, isGaslessEnabled, isStarsEnabled,
            isTiny, customPayloadApiUrl, codeHash, label, precision, priceUsdForTrade
        ).toLong()
        return (hash * 31 + percentChange24hReal.toRawBits()) * 31 + priceUsd.toRawBits()
    }

    fun isHidden(
        account: MAccount? = null,
        assetsAndActivityData: MAssetsAndActivityData? = null
    ): Boolean {
        val account = account ?: AccountStore.activeAccount ?: return true
        val assetsAndActivityData = assetsAndActivityData ?: AccountStore.assetsAndActivityData
        val shouldHide = assetsAndActivityData.hiddenTokens.contains(tokenId)
        if (shouldHide) {
            return true
        }
        val isVisibleToken = assetsAndActivityData.visibleTokens.contains(tokenId)
        if (isVisibleToken) {
            return false
        }
        if (defaultShownTokenIds(account).contains(tokenId) && account.isNew) return false
        if (PRICELESS_TOKEN_HASHES.contains(codeHash) &&
            (
                BalanceStore.getBalances(account.accountId)?.get(tokenId)
                    ?: BigInteger.ZERO
                ) > BigInteger.ZERO
        ) {
            return false
        }
        if (WGlobalStorage.getAreNoCostTokensHidden()) {
            val tokenBalance =
                (BalanceStore.getBalances(account.accountId)?.get(tokenId) ?: BigInteger.ZERO)
            return priceUsd * tokenBalance.doubleAbsRepresentation(decimals) < 0.01
        }
        return false
    }

    val price: Double?
        get() {
            return TokenStore.baseCurrencyRate?.let { baseCurrencyRate ->
                priceUsd * baseCurrencyRate
            }
        }

    val isOnChain: Boolean
        get() {
            return AccountStore.activeAccount?.isChainSupported(chain) == true
        }

    fun explorerUrl(network: MBlockchainNetwork): String? {
        if (tokenAddress.isNullOrEmpty() && cmcSlug != null) {
            return "https://coinmarketcap.com/currencies/$cmcSlug/"
        }

        val tokenAddress = tokenAddress ?: return null
        return MBlockchain.valueOfOrNull(chain)?.tokenExplorer()?.tokenUrl(network, tokenAddress)
    }

    val isEarnAvailable: Boolean
        get() {
            return isEarnAvailableTokenId(tokenId)
        }

    val stakingTokenId: String? = tokenIdToStakingTokenId(tokenId)

    val unstakedTokenId: String? = stakingTokenIdToTokenId(tokenId)

    override fun isSame(comparing: WEquatable<*>): Boolean =
        comparing is MToken && tokenId == comparing.tokenId

    override fun isChanged(comparing: WEquatable<*>): Boolean = true
}
