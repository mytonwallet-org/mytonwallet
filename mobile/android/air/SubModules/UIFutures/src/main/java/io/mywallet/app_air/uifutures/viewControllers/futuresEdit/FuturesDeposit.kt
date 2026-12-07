package io.mywallet.app_air.uifutures.viewControllers.futuresEdit

import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.MApiPerpsDepositAsset
import io.mywallet.app_air.walletcore.moshi.PERPS_PAYMENT_TOKEN_ID
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.math.BigDecimal
import java.math.BigInteger

/** The wallet token a deposit-asset id names, when this wallet lists it. */
internal fun MApiPerpsDepositAsset.walletToken(): MToken? {
    TokenStore.getToken(tokenId)?.let { return it }
    val chain =
        MBlockchain.entries.firstOrNull { it.name.equals(blockchain, ignoreCase = true) }
            ?: return null
    val parts = tokenId.split(":", limit = 2)
    if (parts.size == 2 && parts[1] == "native") return TokenStore.getToken(chain.nativeTokenId)
    val address = contract ?: parts.getOrNull(1) ?: return null
    return TokenStore.getToken(address, searchMinterAddress = true)
        ?.takeIf { it.chain.equals(chain.name, ignoreCase = true) }
}

/** Arbitrum USDC is already the wallet row of the payment menu. */
internal fun MApiPerpsDepositAsset.isArbitrumUsdc(): Boolean = tokenId == PERPS_PAYMENT_TOKEN_ID

/** Decimal balance of the origin token, or zero when the wallet lists it and holds none. */
internal fun MApiPerpsDepositAsset.balance(accountId: String?): BigDecimal? {
    val token = walletToken() ?: return null
    val units = BalanceStore.getBalances(accountId)?.get(token.tokenId) ?: BigInteger.ZERO
    return BigDecimal(units, token.decimals)
}

/** Dollar value used to sort the payment menu. The wallet price wins over the catalogue price. */
internal fun MApiPerpsDepositAsset.valueUsd(accountId: String?): BigDecimal {
    val holding = balance(accountId) ?: BigDecimal.ZERO
    val listed = walletToken()?.priceUsd ?: 0.0
    val price = if (listed > 0) listed else priceUsd
    if (price <= 0) return BigDecimal.ZERO
    return holding.multiply(BigDecimal.valueOf(price))
}
