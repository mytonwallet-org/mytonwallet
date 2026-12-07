package io.mywallet.app_air.uicomponents.helpers

import io.mywallet.app_air.walletcontext.models.MToolbarConfiguration
import io.mywallet.app_air.walletcontext.models.MToolbarItem
import io.mywallet.app_air.walletcontext.models.MToolbarItem.ACCOUNTS
import io.mywallet.app_air.walletcontext.models.MToolbarItem.ACTIONS
import io.mywallet.app_air.walletcontext.models.MToolbarItem.BUY
import io.mywallet.app_air.walletcontext.models.MToolbarItem.FUND
import io.mywallet.app_air.walletcontext.models.MToolbarItem.SCAN
import io.mywallet.app_air.walletcontext.models.MToolbarItem.SEARCH
import io.mywallet.app_air.walletcontext.models.MToolbarItem.SEND
import io.mywallet.app_air.walletcontext.models.MToolbarItem.TRADE
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// Mirrors HomeToolbarLayoutTests on iOS. A unit test has a density of 1, so a dp is a pixel: a button is 48 wide and
// the field stands 12 from its neighbours.
class HomeToolbarLayoutTest {
    private val starts = FloatArray(MToolbarItem.entries.size)

    @Test
    fun aNarrowToolbarLeavesOutTheButtonsLastInOrder() {
        val order = listOf(ACCOUNTS, FUND, SEARCH, TRADE, SCAN, ACTIONS)
        fun getFittingItems(width: Int) =
            order.filter { it in HomeToolbarLayout.getFittingItems(order, { true }, width) }

        // Five buttons take 240, and the field's two gaps 24
        assertEquals(order, getFittingItems(240 + 24 + 48))
        assertEquals(listOf(ACCOUNTS, FUND, SEARCH, TRADE, ACTIONS), getFittingItems(240 + 24 + 47))
        // The accounts and actions buttons stay when nothing else does
        assertEquals(listOf(ACCOUNTS, SEARCH, ACTIONS), getFittingItems(100))
        // Before the toolbar is measured it keeps every shown item
        assertEquals(order, getFittingItems(0))
    }

    @Test
    fun theToolbarRefusesAButtonThatWouldSqueezeTheField() {
        val configuration = listOf(ACCOUNTS, BUY, FUND).fold(MToolbarConfiguration.DEFAULT) {
                result,
                item
            ->
            result.withShown(item, true)
        }

        // Six buttons after the field take 288, its gap 12, and the field keeps a button's width
        assertTrue(HomeToolbarLayout.canHold(configuration, SEND, 300 + 48))
        assertFalse(HomeToolbarLayout.canHold(configuration, SEND, 299 + 48))
        // A button already shown always fits
        assertTrue(HomeToolbarLayout.canHold(configuration, FUND, 100))
    }

    @Test
    fun aFieldTooNarrowForItsHintIsACircleNextToItsButtons() {
        val width = 300
        // The buttons and the gap take 204, which leaves the field 96, short of its hint
        val fieldWidth = layout(listOf(SEARCH, BUY, FUND, SCAN, ACTIONS), width)
        assertEquals(48f, fieldWidth)
        assertEquals(0f, starts[SEARCH.ordinal])
        assertEquals(96f + 12f, starts[BUY.ordinal])

        layout(listOf(BUY, FUND, SCAN, ACTIONS, SEARCH), width)
        assertEquals(width - 48f, starts[SEARCH.ordinal])

        assertEquals(width - 48f - 12f, layout(listOf(SEARCH, ACTIONS), width))
        assertEquals(width - 48f, starts[ACTIONS.ordinal])
    }

    @Test
    fun aCompactFieldIsACircleHoweverMuchRoomItHas() {
        val fieldWidth = HomeToolbarLayout.layout(
            listOf(SCAN, ACTIONS, SEARCH),
            400,
            { 1f },
            starts,
            isFieldCompact = true
        )

        assertEquals(48f, fieldWidth)
        assertEquals(400f - 48f, starts[SEARCH.ordinal])
    }

    @Test
    fun aFieldWithNoButtonsBesideItTakesTheWholeToolbar() {
        assertEquals(300f, layout(listOf(SEARCH), 300))
    }

    @Test
    fun theFreePlaceTakesAButtonsRoomWhereAnAddedButtonGoes() {
        val order = listOf(SEARCH, SCAN, ACTIONS)
        val index = MToolbarConfiguration.getAddedItemIndex(order, { true })
        assertEquals(1, index)
        val freePlace = HomeToolbarLayout.FreePlace(index, 1f)

        val fieldWidth = HomeToolbarLayout.layout(order, 400, { 1f }, starts, freePlace)
        val withButton = FloatArray(MToolbarItem.entries.size)
        val withButtonFieldWidth =
            HomeToolbarLayout.layout(listOf(SEARCH, BUY, SCAN, ACTIONS), 400, { 1f }, withButton)

        assertEquals(withButtonFieldWidth, fieldWidth)
        assertEquals(withButton[BUY.ordinal], freePlace.start)
        assertEquals(withButton[SCAN.ordinal], starts[SCAN.ordinal])
    }

    @Test
    fun aHiddenFreePlaceLeavesTheLayoutAsItWas() {
        val order = listOf(SEARCH, SCAN, ACTIONS)
        val withoutFreePlace = layout(order, 400)
        val scanStart = starts[SCAN.ordinal]

        val fieldWidth =
            HomeToolbarLayout.layout(order, 400, { 1f }, starts, HomeToolbarLayout.FreePlace(1, 0f))

        assertEquals(withoutFreePlace, fieldWidth)
        assertEquals(scanStart, starts[SCAN.ordinal])
    }

    private fun layout(order: List<MToolbarItem>, width: Int): Float =
        HomeToolbarLayout.layout(order, width, { 1f }, starts)
}
