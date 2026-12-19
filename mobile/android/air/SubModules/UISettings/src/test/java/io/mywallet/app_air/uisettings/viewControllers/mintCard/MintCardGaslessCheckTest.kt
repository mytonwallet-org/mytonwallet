package io.mywallet.app_air.uisettings.viewControllers.mintCard

import io.mywallet.app_air.walletcore.TON_USDT_TOKEN_ID
import io.mywallet.app_air.walletcore.models.MCardInfo
import io.mywallet.app_air.walletcore.models.MintCardPayment
import io.mywallet.app_air.walletcore.models.MintCardPaymentToken
import io.mywallet.app_air.walletcore.moshi.ApiMwCardType
import io.mywallet.app_air.walletcore.moshi.ApiMwCardType.GOLD
import io.mywallet.app_air.walletcore.moshi.ApiMwCardType.STANDARD
import io.mywallet.app_air.walletcore.moshi.ApiTokenWithPrice
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// Catches a payment going ahead for a gasless check on STANDARD that ended after a swipe to
// another tier, after the screen began to close, or after a config update changed the price on the button
class MintCardGaslessCheckTest {
    private val checkedPayment = payment(price = 19.99)

    private fun isStandardCheckCurrent(
        boundType: ApiMwCardType = STANDARD,
        pageType: ApiMwCardType = STANDARD,
        isAccountActive: Boolean = true,
        isScreenShown: Boolean = true,
        currentPayment: MintCardPayment<*>? = payment(price = 19.99)
    ) = isGaslessCheckCurrent(
        STANDARD,
        boundType,
        pageType,
        isAccountActive,
        isScreenShown,
        checkedPayment,
        currentPayment
    )

    @Test
    fun swipeToAnotherTierDuringCheckDropsThePayment() {
        assertFalse(isStandardCheckCurrent(boundType = GOLD, pageType = GOLD))
        assertFalse(isStandardCheckCurrent(pageType = GOLD))
        assertFalse(isStandardCheckCurrent(boundType = GOLD))
    }

    @Test
    fun closingScreenDropsThePayment() {
        assertFalse(isStandardCheckCurrent(isScreenShown = false))
    }

    @Test
    fun sameTierAndAccountGoOn() {
        assertTrue(isStandardCheckCurrent())
        assertFalse(isStandardCheckCurrent(isAccountActive = false))
    }

    @Test
    fun configUpdateChangingThePriceOrEndingTheSaleDropsThePayment() {
        assertFalse(isStandardCheckCurrent(currentPayment = payment(price = 24.99)))
        assertFalse(isStandardCheckCurrent(currentPayment = null))
    }

    private fun payment(price: Double): MintCardPayment<ApiTokenWithPrice> = checkNotNull(
        MintCardPayment.resolve(
            MCardInfo(
                all = 10,
                notMinted = 5,
                price = price,
                paymentToken = MintCardPaymentToken.USDT
            ),
            ApiTokenWithPrice(
                name = "USD₮",
                symbol = "USD₮",
                tokenId = TON_USDT_TOKEN_ID,
                decimals = 6,
                chain = "ton",
                priceUsd = null,
                percentChange24h = null
            )
        )
    )
}
