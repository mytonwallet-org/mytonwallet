package io.mywallet.app_air.walletcontext.models

import org.json.JSONArray
import org.json.JSONObject

/**
 * Hidden items keep their place in [order]. An action stands in one place at most: on the toolbar or under the wallet
 * card.
 */
data class MToolbarConfiguration(
    val order: List<MToolbarItem>,
    val hiddenItems: Set<MToolbarItem>,
    val actionsOrder: List<MToolbarItem> = MToolbarItem.ACTION_ITEMS,
    /** The top bar side of the profile while it is off the toolbar */
    val isAccountsAtStart: Boolean = false,
    /** The actions under the wallet card, in order. The toolbar hides them. */
    val cardItems: List<MToolbarItem> = DEFAULT_CARD_ITEMS,
    /**
     * The search field is a circle at one end of the toolbar, however much room it has, and the buttons stand at the
     * other end
     */
    val isSearchCompact: Boolean = false
) {
    val isCardFull: Boolean
        get() = cardItems.size >= MAX_CARD_ITEM_COUNT

    fun isShown(item: MToolbarItem): Boolean = item !in hiddenItems

    /** Shows [item] on the toolbar, taking it from under the card, or hides it */
    fun withShown(item: MToolbarItem, isShown: Boolean): MToolbarConfiguration = if (isShown) {
        copy(hiddenItems = hiddenItems - item, cardItems = cardItems - item)
    } else {
        copy(hiddenItems = hiddenItems + item)
    }

    /** Shows [item] on the toolbar where an added button goes, taking it from under the card */
    fun withAdded(item: MToolbarItem): MToolbarConfiguration {
        if (!item.isHideable || isShown(item)) return this
        val others = order - item
        val index = getAddedItemIndex(others, ::isShown, isSearchCompact)
        val newOrder = others.toMutableList().apply { add(index, item) }
        return copy(order = newOrder).withShown(item, true)
    }

    /**
     * Puts [action] under the card at [index], taking it from the toolbar or from its place under the card. A full
     * card takes only an action already under it.
     */
    fun withCardItem(action: MToolbarItem, index: Int): MToolbarConfiguration {
        if (!action.isAction || (isCardFull && action !in cardItems)) return this
        val others = cardItems - action
        val items = others.toMutableList().apply { add(index.coerceIn(0, others.size), action) }
        return copy(hiddenItems = hiddenItems + action, cardItems = items)
    }

    fun withoutCardItem(action: MToolbarItem): MToolbarConfiguration =
        copy(cardItems = cardItems - action)

    fun toJson(): JSONObject = JSONObject().apply {
        put(ORDER_KEY, JSONArray(order.map { it.value }))
        put(HIDDEN_KEY, JSONArray(hiddenItems.map { it.value }))
        put(ACTIONS_ORDER_KEY, JSONArray(actionsOrder.map { it.value }))
        put(ACCOUNTS_AT_START_KEY, isAccountsAtStart)
        put(CARD_KEY, JSONArray(cardItems.map { it.value }))
        put(SEARCH_COMPACT_KEY, isSearchCompact)
    }

    companion object {
        private const val ORDER_KEY = "order"
        private const val HIDDEN_KEY = "hidden"
        private const val ACTIONS_ORDER_KEY = "actionsOrder"
        private const val ACCOUNTS_AT_START_KEY = "accountsAtStart"
        private const val CARD_KEY = "card"
        private const val SEARCH_COMPACT_KEY = "searchCompact"

        const val MAX_CARD_ITEM_COUNT = 4

        /**
         * Where a button put on the toolbar goes in [order]: just after the search field while the actions button
         * ends the toolbar, which it keeps doing, and else after the last button that [isShown]. A compact field that
         * ends the toolbar beside buttons keeps doing so.
         */
        fun getAddedItemIndex(
            order: List<MToolbarItem>,
            isShown: (MToolbarItem) -> Boolean,
            isFieldCompact: Boolean = false
        ): Int {
            val lastShown = order.lastOrNull(isShown) ?: return order.size
            val isCompactFieldLast = isFieldCompact && lastShown == MToolbarItem.SEARCH &&
                order.any { it != lastShown && isShown(it) }
            return when {
                lastShown == MToolbarItem.ACTIONS -> order.indexOf(MToolbarItem.SEARCH) + 1
                isCompactFieldLast -> order.indexOf(lastShown)
                else -> order.indexOf(lastShown) + 1
            }
        }

        /**
         * [order] with the field at the end of the toolbar [isAtStart], and every button at the other end, as a
         * compact field stands
         */
        fun getCompactFieldOrder(
            order: List<MToolbarItem>,
            isAtStart: Boolean
        ): List<MToolbarItem> {
            val field = listOf(MToolbarItem.SEARCH)
            val others = order - field.toSet()
            return if (isAtStart) field + others else others + field
        }

        val DEFAULT_CARD_ITEMS = listOf(
            MToolbarItem.FUND,
            MToolbarItem.SEND,
            MToolbarItem.TRADE,
            MToolbarItem.EARN
        )

        val DEFAULT = MToolbarConfiguration(
            order = MToolbarItem.entries,
            hiddenItems = MToolbarItem.entries.filter {
                it == MToolbarItem.ACCOUNTS || (it.isAction && it != MToolbarItem.SCAN)
            }.toSet()
        )

        /**
         * [isCardRowHidden] is the legacy switch for the whole row under the card. An arrangement without a card list
         * keeps that row: the default actions not on the toolbar, or none while the switch is on.
         */
        fun fromJson(json: JSONObject?, isCardRowHidden: Boolean): MToolbarConfiguration {
            json ?: return if (isCardRowHidden) DEFAULT.copy(cardItems = emptyList()) else DEFAULT
            val stored = readItems(json.optJSONArray(ORDER_KEY)).distinct()
            val missing = MToolbarItem.entries.filter { it !in stored }
            // New items take their default visibility
            val hiddenItems = readItems(json.optJSONArray(HIDDEN_KEY)).filter { it.isHideable } +
                missing.filter { it in DEFAULT.hiddenItems }
            val storedActions = readItems(json.optJSONArray(ACTIONS_ORDER_KEY))
                .filter { it.isAction }
                .distinct()
            val cardItems = when {
                json.has(CARD_KEY) -> readItems(json.optJSONArray(CARD_KEY))
                isCardRowHidden -> emptyList()
                else -> DEFAULT_CARD_ITEMS.filter { it in hiddenItems }
            }.filter { it.isAction }.distinct().take(MAX_CARD_ITEM_COUNT)
            return MToolbarConfiguration(
                order = stored + missing,
                hiddenItems = hiddenItems.toSet() + cardItems,
                actionsOrder = storedActions +
                    MToolbarItem.ACTION_ITEMS.filter { it !in storedActions },
                isAccountsAtStart = json.optBoolean(ACCOUNTS_AT_START_KEY, false),
                cardItems = cardItems,
                isSearchCompact = json.optBoolean(SEARCH_COMPACT_KEY, false)
            )
        }

        private fun readItems(array: JSONArray?): List<MToolbarItem> {
            array ?: return emptyList()
            return (0 until array.length()).mapNotNull {
                MToolbarItem.fromValue(array.optString(it))
            }
        }
    }
}
