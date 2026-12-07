package io.mywallet.app_air.walletcore.models

import io.mywallet.app_air.walletcontext.models.MToolbarConfiguration
import io.mywallet.app_air.walletcontext.models.MToolbarItem
import io.mywallet.app_air.walletcontext.models.MToolbarItem.ACCOUNTS
import io.mywallet.app_air.walletcontext.models.MToolbarItem.ACTIONS
import io.mywallet.app_air.walletcontext.models.MToolbarItem.BUY
import io.mywallet.app_air.walletcontext.models.MToolbarItem.EARN
import io.mywallet.app_air.walletcontext.models.MToolbarItem.FUND
import io.mywallet.app_air.walletcontext.models.MToolbarItem.SCAN
import io.mywallet.app_air.walletcontext.models.MToolbarItem.SEARCH
import io.mywallet.app_air.walletcontext.models.MToolbarItem.SELL
import io.mywallet.app_air.walletcontext.models.MToolbarItem.SEND
import io.mywallet.app_air.walletcontext.models.MToolbarItem.TRADE
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

// Here rather than in WalletContext, whose unit tests have no JVM `org.json`
class MToolbarConfigurationTest {
    private val allItems =
        listOf(SEARCH, ACCOUNTS, SCAN, ACTIONS, BUY, FUND, TRADE, SELL, SEND, EARN)

    @Test
    fun withoutStoredArrangementShowsScanOnToolbarAndFourDefaultActionsUnderCard() {
        val configuration = MToolbarConfiguration.fromJson(null, isCardRowHidden = false)

        assertEquals(allItems, configuration.order)
        assertEquals(setOf(ACCOUNTS, BUY, FUND, TRADE, SELL, SEND, EARN), configuration.hiddenItems)
        assertEquals(listOf(FUND, SEND, TRADE, EARN), configuration.cardItems)
    }

    @Test
    fun withoutStoredArrangementHiddenLegacyRowLeavesCardEmpty() {
        val configuration = MToolbarConfiguration.fromJson(null, isCardRowHidden = true)

        assertEquals(emptyList<Any>(), configuration.cardItems)
    }

    @Test
    fun arrangementWithoutCardKeepsDefaultActionsThatAreNotOnToolbar() {
        // Stored before the card had its own list: Send was put on the toolbar
        val json = JSONObject()
            .put("order", JSONArray(listOf("search", "send", "scan", "actions")))
            .put("hidden", JSONArray(listOf("accounts", "buy", "fund", "trade", "sell", "earn")))

        val configuration = MToolbarConfiguration.fromJson(json, isCardRowHidden = false)

        assertEquals(listOf(FUND, TRADE, EARN), configuration.cardItems)
        assertEquals(listOf(SEARCH, SEND, SCAN, ACTIONS), configuration.order.take(4))
    }

    @Test
    fun arrangementWithoutCardAndHiddenLegacyRowLeavesCardEmpty() {
        val json = JSONObject()
            .put("order", JSONArray(listOf("search", "scan", "actions")))
            .put("hidden", JSONArray(listOf("accounts")))

        val configuration = MToolbarConfiguration.fromJson(json, isCardRowHidden = true)

        assertEquals(emptyList<Any>(), configuration.cardItems)
    }

    @Test
    fun repeatedUnknownAndNonActionItemsAreDropped() {
        val order = listOf("scan", "scan", "teleport", "search", "accounts", "actions") +
            listOf("buy", "fund", "trade", "sell", "send", "earn")
        val json = JSONObject()
            .put("order", JSONArray(order))
            .put("hidden", JSONArray(listOf("search", "actions", "accounts")))
            .put(
                "card",
                JSONArray(
                    listOf("earn", "earn", "search", "accounts", "buy", "sell", "fund", "send")
                )
            )

        val configuration = MToolbarConfiguration.fromJson(json, isCardRowHidden = false)

        // The order keeps each known item once
        assertEquals(
            listOf(SCAN, SEARCH, ACCOUNTS, ACTIONS, BUY, FUND, TRADE, SELL, SEND, EARN),
            configuration.order
        )
        // The search field and the actions button can't be hidden
        assertEquals(setOf(ACCOUNTS, EARN, BUY, SELL, FUND), configuration.hiddenItems)
        assertEquals(listOf(EARN, BUY, SELL, FUND), configuration.cardItems)
    }

    @Test
    fun storedArrangementReadsBackAsItWas() {
        val stored = MToolbarConfiguration.fromJson(null, isCardRowHidden = false)
            .withAdded(SEND)
            .withCardItem(SCAN, 0)
            .copy(isAccountsAtStart = true, isSearchCompact = true)

        val configuration = MToolbarConfiguration.fromJson(stored.toJson(), isCardRowHidden = true)

        assertEquals(stored, configuration)
        assertEquals(listOf(SCAN, FUND, TRADE, EARN), configuration.cardItems)
    }

    @Test
    fun aFullCardRefusesAnotherActionAndReordersItsOwn() {
        val full = MToolbarConfiguration.DEFAULT
        assertTrue(full.isCardFull)

        assertSame(full, full.withCardItem(BUY, 0))
        assertSame(full, full.withCardItem(SCAN, 2))
        assertTrue(full.isShown(SCAN))
        assertEquals(listOf(EARN, FUND, SEND, TRADE), full.withCardItem(EARN, 0).cardItems)
    }

    @Test
    fun aCardIndexOutsideTheRowIsClamped() {
        val full = MToolbarConfiguration.DEFAULT

        assertEquals(listOf(SEND, TRADE, EARN, FUND), full.withCardItem(FUND, 99).cardItems)
        assertEquals(listOf(SEND, FUND, TRADE, EARN), full.withCardItem(SEND, -5).cardItems)
        assertEquals(
            listOf(FUND, SEND, TRADE, BUY),
            full.withoutCardItem(EARN).withCardItem(BUY, 99).cardItems
        )
    }

    @Test
    fun onlyAnActionGoesUnderTheCard() {
        val configuration = MToolbarConfiguration.DEFAULT.withoutCardItem(EARN)

        for (item in listOf(SEARCH, ACCOUNTS, ACTIONS)) {
            assertSame(configuration, configuration.withCardItem(item, 0))
        }
    }

    @Test
    fun anActionPutUnderTheCardLeavesTheToolbar() {
        val configuration = MToolbarConfiguration.DEFAULT
            .withoutCardItem(EARN)
            .withCardItem(SCAN, 1)

        assertEquals(listOf(FUND, SCAN, SEND, TRADE), configuration.cardItems)
        assertFalse(configuration.isShown(SCAN))
    }

    @Test
    fun anActionShownOnTheToolbarLeavesTheCard() {
        val shown = MToolbarConfiguration.DEFAULT.withShown(SEND, true)
        assertEquals(listOf(FUND, TRADE, EARN), shown.cardItems)
        assertTrue(shown.isShown(SEND))
        assertFalse(shown.isCardFull)

        // Hiding a button doesn't put it under the card
        val hidden = shown.withShown(SEND, false)
        assertEquals(listOf(FUND, TRADE, EARN), hidden.cardItems)
        assertFalse(hidden.isShown(SEND))
    }

    @Test
    fun anAddedButtonGoesAfterTheFieldWhileTheActionsButtonEndsTheToolbar() {
        val configuration = MToolbarConfiguration.DEFAULT.withAdded(BUY)

        assertEquals(
            listOf(SEARCH, BUY, SCAN, ACTIONS),
            configuration.order.filter(configuration::isShown)
        )
        assertEquals(listOf(FUND, SEND, TRADE, EARN), configuration.cardItems)
    }

    @Test
    fun anAddedButtonComesOffTheCard() {
        val configuration = MToolbarConfiguration.DEFAULT.withAdded(SEND)

        assertEquals(
            listOf(SEARCH, SEND, SCAN, ACTIONS),
            configuration.order.filter(configuration::isShown)
        )
        assertEquals(listOf(FUND, TRADE, EARN), configuration.cardItems)
    }

    @Test
    fun anAddedButtonGoesLastWhileAnotherButtonEndsTheToolbar() {
        val order = listOf(ACTIONS, SEARCH) + MToolbarConfiguration.DEFAULT.order.filter {
            it != ACTIONS && it != SEARCH
        }
        val configuration = MToolbarConfiguration.DEFAULT.copy(order = order).withAdded(BUY)

        assertEquals(
            listOf(ACTIONS, SEARCH, SCAN, BUY),
            configuration.order.filter(configuration::isShown)
        )
    }

    @Test
    fun addingAFieldTheActionsButtonOrAShownButtonChangesNothing() {
        val configuration = MToolbarConfiguration.DEFAULT

        assertSame(configuration, configuration.withAdded(SEARCH))
        assertSame(configuration, configuration.withAdded(ACTIONS))
        assertSame(configuration, configuration.withAdded(SCAN))
    }

    @Test
    fun theAddedButtonIndexFollowsTheLastShownItem() {
        val all = { _: MToolbarItem -> true }

        assertEquals(0, MToolbarConfiguration.getAddedItemIndex(emptyList(), all))
        assertEquals(
            3,
            MToolbarConfiguration.getAddedItemIndex(listOf(SEARCH, SCAN, ACTIONS), {
                false
            })
        )
        assertEquals(1, MToolbarConfiguration.getAddedItemIndex(listOf(SEARCH, SCAN, ACTIONS), all))
        assertEquals(3, MToolbarConfiguration.getAddedItemIndex(listOf(ACTIONS, SEARCH, SCAN), all))
        // A compact field that ends the toolbar keeps doing so
        assertEquals(
            2,
            MToolbarConfiguration.getAddedItemIndex(
                listOf(SCAN, ACTIONS, SEARCH),
                all,
                isFieldCompact = true
            )
        )
        assertEquals(
            3,
            MToolbarConfiguration.getAddedItemIndex(
                listOf(SCAN, ACTIONS, SEARCH),
                all,
                isFieldCompact = false
            )
        )
        // Alone, it takes the button after it
        assertEquals(
            1,
            MToolbarConfiguration.getAddedItemIndex(listOf(SEARCH), all, isFieldCompact = true)
        )
    }

    @Test
    fun aCompactFieldAtTheEndKeepsItsPlaceWhenAButtonIsAdded() {
        val order = MToolbarConfiguration.getCompactFieldOrder(
            MToolbarConfiguration.DEFAULT.order,
            isAtStart = false
        )
        val configuration = MToolbarConfiguration.DEFAULT
            .copy(order = order, isSearchCompact = true)
            .withAdded(BUY)

        assertEquals(
            listOf(SCAN, ACTIONS, BUY, SEARCH),
            configuration.order.filter(configuration::isShown)
        )
    }

    @Test
    fun aStoredCardOutlivesTheLegacyRowSwitch() {
        val emptyCard = MToolbarConfiguration.DEFAULT.cardItems
            .fold(MToolbarConfiguration.DEFAULT) { result, item -> result.withoutCardItem(item) }
        val emptyJson = emptyCard.toJson()
        assertTrue(emptyJson.has("card"))
        assertEquals(
            emptyList<Any>(),
            MToolbarConfiguration.fromJson(emptyJson, isCardRowHidden = false).cardItems
        )

        val defaultJson = MToolbarConfiguration.DEFAULT.toJson()
        assertEquals(
            listOf(FUND, SEND, TRADE, EARN),
            MToolbarConfiguration.fromJson(defaultJson, isCardRowHidden = true).cardItems
        )
    }

    @Test
    fun aStoredCardWithMoreThanFourActionsKeepsTheFirstFour() {
        val json = MToolbarConfiguration.DEFAULT.toJson()
            .put("card", JSONArray(listOf("scan", "buy", "fund", "trade", "sell", "send")))

        val configuration = MToolbarConfiguration.fromJson(json, isCardRowHidden = false)

        assertEquals(listOf(SCAN, BUY, FUND, TRADE), configuration.cardItems)
        assertFalse(configuration.isShown(SCAN))
    }
}
