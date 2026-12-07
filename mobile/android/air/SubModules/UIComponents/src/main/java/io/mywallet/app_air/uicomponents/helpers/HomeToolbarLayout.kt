package io.mywallet.app_air.uicomponents.helpers

import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletcontext.models.MToolbarConfiguration
import io.mywallet.app_air.walletcontext.models.MToolbarItem

object HomeToolbarLayout {
    const val HEIGHT = 48
    private const val FIELD_GAP = 12

    /** The field's width below which the toolbar takes no more buttons: it can shrink to a circle with its icon */
    const val MIN_FIELD_WIDTH = HEIGHT

    /** The field's width below which it leaves out its hint and becomes a circle with its icon alone */
    const val MIN_LABELED_FIELD_WIDTH = 140

    val margin: Int
        get() = (ViewConstants.HORIZONTAL_PADDINGS + 6).dp

    /**
     * A free place for another button, standing among the buttons as one of them before [index] in the order, shown
     * by [visibility]. The layout writes its leading offset into [start].
     */
    class FreePlace(val index: Int, val visibility: Float) {
        var start = 0f
    }

    /**
     * The items of [order] that [isShown] shows, less the buttons that would leave the field less than its least width
     * in a row [width] wide, such as an arrangement made on a wider screen. The buttons last in order give way first;
     * the actions and accounts buttons always stay, as settings and the wallets are reached only through the latter.
     */
    fun getFittingItems(
        order: List<MToolbarItem>,
        isShown: (MToolbarItem) -> Boolean,
        width: Int,
        isFieldCompact: Boolean = false
    ): Set<MToolbarItem> {
        val items = order.filterTo(mutableSetOf(), isShown)
        if (width <= 0) return items
        val starts = FloatArray(MToolbarItem.entries.size)
        val visibility = { item: MToolbarItem -> if (item in items) 1f else 0f }
        val getRoom = {
            layout(
                order,
                width,
                visibility,
                starts,
                isMeasuring = true,
                isFieldCompact = isFieldCompact
            )
        }
        while (getRoom() < MIN_FIELD_WIDTH.dp) {
            items -= order.lastOrNull {
                it in items && it.isHideable && it != MToolbarItem.ACCOUNTS
            } ?: break
        }
        return items
    }

    /** Whether a toolbar row [width] wide holds [item] beside the field, which keeps its least width */
    fun canHold(configuration: MToolbarConfiguration, item: MToolbarItem, width: Int): Boolean {
        if (configuration.isShown(item)) return true
        val fieldWidth = layout(
            configuration.order,
            width,
            { if (it == item || configuration.isShown(it)) 1f else 0f },
            FloatArray(MToolbarItem.entries.size),
            isMeasuring = true
        )
        return fieldWidth >= MIN_FIELD_WIDTH.dp
    }

    /**
     * Writes leading offsets into [starts] by ordinal and returns the field's width. A field too narrow for its hint,
     * or [isFieldCompact], is a circle in its space, next to the buttons on its own side of the toolbar or in the
     * middle between them. [isMeasuring] returns the room the buttons leave instead, however little, to tell whether
     * they fit.
     */
    fun layout(
        order: List<MToolbarItem>,
        width: Int,
        visibility: (MToolbarItem) -> Float,
        starts: FloatArray,
        freePlace: FreePlace? = null,
        isMeasuring: Boolean = false,
        isFieldCompact: Boolean = false
    ): Float {
        val entries: List<MToolbarItem?> = if (freePlace == null) {
            order
        } else {
            order.toMutableList<MToolbarItem?>().apply {
                add(freePlace.index.coerceIn(0, order.size), null)
            }
        }
        val entryVisibility = { item: MToolbarItem? ->
            if (item == null) freePlace?.visibility ?: 0f else visibility(item)
        }
        val button = HEIGHT.dp.toFloat()
        var buttonsSpan = 0f
        var fieldGap = 0f
        for (index in entries.indices) {
            val item = entries[index]
            val gap = getGapAfter(entries, index, entryVisibility)
            if (item == MToolbarItem.SEARCH) {
                fieldGap = gap
            } else {
                buttonsSpan += (button + gap) * entryVisibility(item)
            }
        }
        val room = width - buttonsSpan - fieldGap
        if (isMeasuring) return room
        val spaceWidth = room.coerceAtLeast(button)
        val isCircle = isFieldCompact || spaceWidth < MIN_LABELED_FIELD_WIDTH.dp
        var start = 0f
        for (index in entries.indices) {
            val item = entries[index]
            if (item == null) {
                freePlace?.start = start
            } else {
                starts[item.ordinal] = start
            }
            start += if (item == MToolbarItem.SEARCH) {
                spaceWidth + fieldGap
            } else {
                (button + getGapAfter(entries, index, entryVisibility)) * entryVisibility(item)
            }
        }
        if (!isCircle) return spaceWidth
        val fieldIndex = entries.indexOf(MToolbarItem.SEARCH)
        if (fieldIndex >= 0) {
            val getShown = { from: Int, to: Int ->
                entries.subList(from, to).sumOf { entryVisibility(it).toDouble() }.toFloat()
                    .coerceAtMost(1f)
            }
            val before = getShown(0, fieldIndex)
            val after = getShown(fieldIndex + 1, entries.size)
            val alignment = if (before + after > 0f) before / (before + after) else 0f
            starts[MToolbarItem.SEARCH.ordinal] += (spaceWidth - button) * alignment
        }
        return button
    }

    /**
     * The gap to the next item, blended through the buttons after it by how far each is shown. Buttons share a
     * background, so only the field stands apart.
     */
    private fun getGapAfter(
        entries: List<MToolbarItem?>,
        index: Int,
        visibility: (MToolbarItem?) -> Float
    ): Float {
        var gap = 0f
        var weight = 1f
        for (next in index + 1 until entries.size) {
            val item = entries[next]
            val isBesideField = entries[index] == MToolbarItem.SEARCH || item == MToolbarItem.SEARCH
            val itemGap = if (isBesideField) FIELD_GAP.dp.toFloat() else 0f
            val isField = item == MToolbarItem.SEARCH
            val itemVisibility = if (isField) 1f else visibility(item).coerceIn(0f, 1f)
            gap += weight * itemVisibility * itemGap
            weight *= 1 - itemVisibility
            if (weight == 0f) break
        }
        return gap
    }
}
