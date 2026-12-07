package io.mywallet.app_air.walletbasecontext.utils

import org.junit.Assert.assertEquals
import org.junit.Test

class AssetPrecisionTest {
    @Test
    fun pricePrecisionMatchesBackendThresholds() {
        assertEquals(0, AssetPrecision.pricePrecisionFromUsdPrice(0.0))
        assertEquals(0, AssetPrecision.pricePrecisionFromUsdPrice(0.0001))
        assertEquals(0, AssetPrecision.pricePrecisionFromUsdPrice(0.479))
        assertEquals(1, AssetPrecision.pricePrecisionFromUsdPrice(0.48))
        assertEquals(1, AssetPrecision.pricePrecisionFromUsdPrice(0.5))
        assertEquals(1, AssetPrecision.pricePrecisionFromUsdPrice(0.97))
        assertEquals(1, AssetPrecision.pricePrecisionFromUsdPrice(0.979))
        assertEquals(2, AssetPrecision.pricePrecisionFromUsdPrice(0.98))
        assertEquals(2, AssetPrecision.pricePrecisionFromUsdPrice(1.0))
        assertEquals(2, AssetPrecision.pricePrecisionFromUsdPrice(999.99))
        assertEquals(4, AssetPrecision.pricePrecisionFromUsdPrice(1000.0))
        assertEquals(4, AssetPrecision.pricePrecisionFromUsdPrice(95_000.0))
    }

    @Test
    fun amountPrecisionPrefersBackendField() {
        assertEquals(4, AssetPrecision.amountPrecision(4, 0.0001))
    }

    @Test
    fun amountPrecisionIgnoresOutOfRangeBackendField() {
        assertEquals(0, AssetPrecision.amountPrecision(0, 95_000.0))
        assertEquals(18, AssetPrecision.amountPrecision(18, null))
        assertEquals(2, AssetPrecision.amountPrecision(-1, 2.0))
        assertEquals(4, AssetPrecision.amountPrecision(19, 95_000.0))
        assertEquals(2, AssetPrecision.amountPrecision(19, null))
    }

    @Test
    fun amountPrecisionDerivesFromPrice() {
        assertEquals(4, AssetPrecision.amountPrecision(null, 95_000.0))
        assertEquals(2, AssetPrecision.amountPrecision(null, 2.0))
        assertEquals(0, AssetPrecision.amountPrecision(null, 0.0001))
    }

    @Test
    fun amountPrecisionFallsBackToTwo() {
        assertEquals(2, AssetPrecision.amountPrecision(null, null))
        assertEquals(2, AssetPrecision.amountPrecision(null, 0.0))
    }
}
