package io.mywallet.app_air.walletcontext.globalStorage

import org.junit.Assert.assertEquals
import org.junit.Test

class AppTabOrderTest {
    private val known = setOf("wallet", "market", "futures", "news", "settings")

    @Test
    fun keepsAnUnknownTabAfterTheTabItFollowed() {
        val stored = listOf("wallet", "market", "futures", "addon", "news", "settings")
        val reordered = listOf("market", "wallet", "futures", "news", "settings")

        assertEquals(
            listOf("market", "wallet", "futures", "addon", "news", "settings"),
            keepingUnknownTabs(reordered, stored) { it in known }
        )
    }

    @Test
    fun keepsAnUnknownTabFirstWhenNothingPrecededIt() {
        assertEquals(
            listOf("addon", "wallet", "settings"),
            keepingUnknownTabs(
                listOf("wallet", "settings"),
                listOf("addon", "wallet", "settings")
            ) {
                it in
                    known
            }
        )
    }

    @Test
    fun dropsAKnownTabTheNewOrderHides() {
        assertEquals(
            listOf("wallet", "settings"),
            keepingUnknownTabs(listOf("wallet", "settings"), listOf("wallet", "news", "settings")) {
                it in
                    known
            }
        )
    }

    @Test
    fun takesTheNewOrderWithNothingStored() {
        assertEquals(listOf("wallet"), keepingUnknownTabs(listOf("wallet"), null) { it in known })
    }
}
