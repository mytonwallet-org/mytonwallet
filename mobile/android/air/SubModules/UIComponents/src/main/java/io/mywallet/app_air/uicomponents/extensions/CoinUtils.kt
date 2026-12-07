package io.mywallet.app_air.uicomponents.extensions

import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcore.moshi.IApiToken
import java.math.BigDecimal
import java.math.BigInteger

fun CoinUtils.toBigInteger(value: String?, token: IApiToken?): BigInteger? = token?.let {
    fromDecimal(value, it.decimals)
}

fun CoinUtils.toBigDecimal(value: String?, token: IApiToken?): BigDecimal? = token?.let {
    fromDecimal(value, it.decimals)?.toBigDecimal(it.decimals)
}
