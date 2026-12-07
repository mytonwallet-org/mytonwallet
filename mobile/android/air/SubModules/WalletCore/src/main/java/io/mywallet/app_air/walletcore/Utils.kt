package io.mywallet.app_air.walletcore

import io.mywallet.app_air.walletbasecontext.utils.smartDecimalsCount
import io.mywallet.app_air.walletbasecontext.utils.toBigInteger
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcore.moshi.IApiToken
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.math.BigInteger
import java.math.RoundingMode

fun BigInteger.toAmountString(token: IApiToken): String = this.toString(
    currency = token.symbol ?: "",
    decimals = token.decimals,
    currencyDecimals = this.smartDecimalsCount(token.decimals),
    showPositiveSign = false,
    rounding = RoundingMode.DOWN
)

fun BigInteger.balanceDecimalsCount(token: IApiToken): Int =
    smartDecimalsCount(token.decimals, token.amountPrecision)

fun Double.balanceDecimalsCount(token: IApiToken): Int =
    (toBigInteger(token.decimals) ?: BigInteger.ZERO).balanceDecimalsCount(token)

fun BigInteger.balanceDecimalsCount(tokenId: String, decimals: Int): Int =
    smartDecimalsCount(decimals, TokenStore.getToken(tokenId)?.amountPrecision)
