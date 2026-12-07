package io.mywallet.app_air.uisend.send

import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.moshi.ApiTokenWithPrice
import java.math.BigInteger
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class SellWithCardLauncherTest {
    private val ton = ApiTokenWithPrice(
        name = "Toncoin",
        symbol = "TON",
        tokenId = TONCOIN_TOKEN_ID,
        decimals = 9,
        chain = "ton",
        priceUsd = null,
        percentChange24h = null
    )

    @Test
    fun tonMaximumKeepsExactFullBalanceWithoutSdkConnection() = runBlocking {
        val balance = BigInteger("1234567890")

        assertEquals(balance, SellWithCardLauncher.maximumAmount("account-id", ton, balance))
    }

    @Test
    fun tonMaximumStillRespectsMoonpayCapWithoutSdkConnection() = runBlocking {
        assertEquals(
            BigInteger("2000000000000"),
            SellWithCardLauncher.maximumAmount("account-id", ton, BigInteger("2500000000000"))
        )
    }
}
