package io.mywallet.app_air.uifutures.viewControllers.futures.helpers

import org.junit.Assert.assertEquals
import org.junit.Test

class FuturesFormattingTest {

    @Test
    fun amountBelowOneDollarKeepsItsCents() {
        assertEquals("\$0.42", 0.42.toFuturesAmountString())
    }

    @Test
    fun amountFromOneDollarRoundsHalfUpToWholeDollars() {
        assertEquals("\$12", 11.68.toFuturesAmountString())
        assertEquals("\$11", 11.49.toFuturesAmountString())
        assertEquals("\$12", 11.5.toFuturesAmountString())
        assertEquals("-\$166", (-165.69).toFuturesAmountString())
    }

    @Test
    fun paymentKeepsItsCentsWhileEstimateRoundsToWholeUsdc() {
        assertEquals("11.91 USDC", 11.9123.toUsdcString("USDC", isEstimated = false))
        assertEquals("12 USDC", 11.9123.toUsdcString("USDC", isEstimated = true))
        assertEquals("0.42 USDC", 0.42.toUsdcString("USDC", isEstimated = true))
    }
}
