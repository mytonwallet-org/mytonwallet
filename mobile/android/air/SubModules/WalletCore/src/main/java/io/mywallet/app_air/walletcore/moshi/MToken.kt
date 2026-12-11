package io.mywallet.app_air.walletcore.moshi

import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.addons.CoreAddon
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.stores.TokenStore

interface IApiToken {
    val tokenId: String
    val decimals: Int
    val name: String?
    val localizedName: String?
        get() = null
    val displayName: String?
        get() = (if (WGlobalStorage.getUseLocalizedTokenNames()) localizedName else null) ?: name
    val symbol: String?
    val chain: String?
    val tokenAddress: String?
    val image: String?
    val isPopular: Boolean?
    val keywords: List<String>?
    val label: String?
        get() = null

    /** Backend/display fractional digits for the token amount; absent means derive or default. */
    val precision: Int?
        get() = null

    val amountPrecision: Int
        get() = io.mywallet.app_air.walletbasecontext.utils.AssetPrecision.amountPrecision(
            precision,
            null
        )

    val mBlockchain
        get() = chain?.let { MBlockchain.valueOfOrNull(it) }

    val nativeToken: MToken?
        get() {
            return TokenStore.getToken(mBlockchain?.nativeTokenId)
        }

    val isTON get() = tokenId == MBlockchain.ton.nativeTokenId
    val isJetton get() = !isTON && mBlockchain == MBlockchain.ton
    val isTonOrJetton get() = isTON || isJetton

    val isBlockchainNative get() = mBlockchain?.nativeTokenId == tokenId
    val isUsdt get() = symbol == "USDT" || symbol == "USD₮"
    val isRwaStock get() = keywords?.contains("rwa") == true

    /** An addon's own balance or position, which settles on a chain but isn't that chain's token to the viewer */
    val isAddonToken get() = CoreAddon.isAddonTokenId(tokenId)

    fun matchesSearch(search: String): Boolean {
        val keyword = search.trim().lowercase()
        if (keyword.isEmpty()) return true
        if (name?.lowercase()?.contains(keyword) == true) return true
        if (localizedName?.lowercase()?.contains(keyword) == true) return true
        if (symbol?.lowercase()?.contains(keyword) == true) return true
        if (label?.lowercase()?.contains(keyword) == true) return true
        if (chain?.lowercase()?.contains(keyword) == true) return true
        if (chain?.toSearchableChainTitle()?.contains(keyword) == true) return true
        if (tokenAddress?.lowercase()?.contains(keyword) == true) return true
        if (keywords?.any { it.lowercase().contains(keyword) } == true) return true
        return false
    }

    fun matchesSearchExactly(search: String): Boolean {
        val keyword = search.trim()
        if (keyword.isEmpty()) return false
        return name?.equals(keyword, ignoreCase = true) == true ||
            localizedName?.equals(keyword, ignoreCase = true) == true ||
            symbol?.equals(keyword, ignoreCase = true) == true ||
            tokenAddress?.equals(keyword, ignoreCase = true) == true
    }

    private fun String.toSearchableChainTitle(): String =
        replace('_', ' ').replace('-', ' ').lowercase()
}

@JsonClass(generateAdapter = true)
data class ApiTokenWithPrice(
    override val name: String?,
    override val localizedName: String? = null,
    override val symbol: String?,
    override val tokenId: String,
    override val decimals: Int,
    override val chain: String?,
    override val tokenAddress: String? = null,
    override val image: String? = null,
    override val isPopular: Boolean? = null,
    override val keywords: List<String>? = null,
    val cmcSlug: String? = null,
    val color: String? = null,
    val isGaslessEnabled: Boolean? = null,
    val isStarsEnabled: Boolean? = null,
    val isTiny: Boolean? = null,
    val customPayloadApiUrl: String? = null,
    val codeHash: String? = null,
    override val label: String? = null,
    override val precision: Int? = null,
    val priceUsd: Double?,
    val priceUsdForTrade: Double? = null,
    val percentChange24h: Double?
) : IApiToken {

    override val amountPrecision: Int
        get() = io.mywallet.app_air.walletbasecontext.utils.AssetPrecision.amountPrecision(
            precision,
            priceUsd
        )

    val price: Double?
        get() {
            return priceUsd?.let { priceUsd ->
                TokenStore.baseCurrencyRate?.let { baseCurrencyRate ->
                    priceUsd * baseCurrencyRate
                }
            }
        }
}
