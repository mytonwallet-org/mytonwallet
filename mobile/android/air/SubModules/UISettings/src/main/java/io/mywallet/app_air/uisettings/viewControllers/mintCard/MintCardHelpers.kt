package io.mywallet.app_air.uisettings.viewControllers.mintCard

import io.mywallet.app_air.walletbasecontext.utils.toBigInteger
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.MYCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.models.MCardInfo
import io.mywallet.app_air.walletcore.models.MCardsInfo
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.moshi.ApiPromotion
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.NftStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.math.BigInteger

object MintCardHelpers {

    private val REQUIRED_TON_FOR_FEE = BigInteger.valueOf(65_000_000L)

    val mycoin: MToken?
        get() = TokenStore.getToken(MYCOIN_TOKEN_ID)

    fun cardsInfo(accountId: String): MCardsInfo? =
        MCardsInfo.fromJson(WGlobalStorage.getCardsInfo(accountId))

    fun shouldOpenUpgrade(accountId: String): Boolean = cardsInfo(accountId) != null ||
        NftStore.isCardMinting(accountId) ||
        WGlobalStorage.getActivePromotion(accountId)
            ?.let { ApiPromotion.fromJson(it) }
            ?.cardOverlay
            ?.onClickAction == "openMintCardModal"

    fun mycoinBalance(accountId: String): BigInteger =
        BalanceStore.getBalances(accountId)?.get(MYCOIN_TOKEN_ID) ?: BigInteger.ZERO

    fun toncoinBalance(accountId: String): BigInteger =
        BalanceStore.getBalances(accountId)?.get(TONCOIN_TOKEN_ID) ?: BigInteger.ZERO

    fun priceAmount(cardInfo: MCardInfo, token: MToken): BigInteger? =
        cardInfo.price.toBigInteger(token.decimals)

    fun isEnoughMycoin(accountId: String, cardInfo: MCardInfo, token: MToken): Boolean {
        val amount = priceAmount(cardInfo, token) ?: return false
        return amount <= mycoinBalance(accountId)
    }

    fun isEnoughToncoin(accountId: String): Boolean =
        REQUIRED_TON_FOR_FEE <= toncoinBalance(accountId)
}
