package org.mytonwallet.app_air.widgets.priceWidget

import org.junit.Assert.assertEquals
import org.junit.Test

class PriceWidgetConfigTest {
    @Test
    fun toncoinWidgetConfiguredBeforeTheMigrationIsRecognisedAsToncoin() {
        assertEquals("ton:native", PriceWidget.configTokenId("", "toncoin"))
        assertEquals("ton:native", PriceWidget.configTokenId("ton:native", ""))
        assertEquals("ton-eqcxe6mutq", PriceWidget.configTokenId("", "ton-eqcxe6mutq"))
    }
}
