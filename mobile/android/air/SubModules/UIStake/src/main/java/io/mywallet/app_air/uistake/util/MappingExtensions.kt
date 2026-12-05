package io.mywallet.app_air.uistake.util

import io.mywallet.app_air.uistake.earn.models.EarnItem
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcore.STAKED_USDE_TOKEN_ID
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.USDE_TOKEN_ID
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.moshi.MStakeHistoryItem
import java.math.BigInteger
import java.math.RoundingMode

fun MStakeHistoryItem.toViewItem(): EarnItem = let {
    val amount = CoinUtils.fromDecimal(profit, 9) ?: BigInteger.ZERO
    EarnItem.Profit(
        id = "$timestamp|$profit",
        timestamp = timestamp,
        amount = CoinUtils.fromDecimal(profit, 9) ?: BigInteger.ZERO,
        formattedAmount = amount.toString(
            9,
            "",
            amount.balanceDecimalsCount(TONCOIN_TOKEN_ID, 9),
            false,
            true,
            RoundingMode.DOWN
        ),
        profit = profit
    )
}

private fun tokenDecimals(tokenId: String): Int = when (tokenId) {
    USDE_TOKEN_ID, STAKED_USDE_TOKEN_ID -> 6
    else -> 9
}

fun MApiTransaction.toViewItem(tokenId: String, stakedTokenId: String): EarnItem = let {
    if (this !is MApiTransaction.Transaction) {
        throw Exception()
    }
    val amountAbs = amount.abs()
    val decimals = tokenDecimals(tokenId)
    val formattedAmount = amountAbs.toString(
        decimals,
        "",
        amountAbs.balanceDecimalsCount(tokenId, decimals),
        showPositiveSign = false,
        forceCurrencyToRight = true,
        rounding = RoundingMode.DOWN
    )
    when {
        this.tokenId == tokenId && type == ApiTransactionType.UNSTAKE -> EarnItem.Unstaked(
            id,
            timestamp,
            amountAbs,
            formattedAmount
        )

        this.tokenId == stakedTokenId && isIncoming && type != ApiTransactionType.MINT ->
            EarnItem.Staked(
                id,
                timestamp,
                amountAbs,
                formattedAmount
            )

        (this.tokenId == tokenId || this.tokenId == stakedTokenId) &&
            type == ApiTransactionType.STAKE ->
            EarnItem.Staked(
                id,
                timestamp,
                amountAbs,
                formattedAmount
            )

        this.tokenId == tokenId && type == ApiTransactionType.UNSTAKE_REQUEST ->
            EarnItem.UnstakeRequest(
                id,
                timestamp,
                amountAbs,
                formattedAmount
            )

        else -> EarnItem.None(id, timestamp, amountAbs, formattedAmount)
    }
}
