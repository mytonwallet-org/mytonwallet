package io.mywallet.app_air.uicomponents.helpers

import android.content.Context
import android.view.View
import androidx.core.view.updateLayoutParams
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcontext.models.MToolbarItem
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Places the toolbar buttons' glass backgrounds from the buttons' drawn bounds; neighbours blend into one shared
 * background as their gap closes. The host adds [views] back to front, anchored to the parent's left edge.
 *
 * A free place, [freePlaceView], and the room a dragged button keeps on the toolbar join their neighbours' shared
 * background as buttons do, growing into it as they show, but never get one of their own.
 *
 * A dropped button settling into the row joins its neighbours' background where it lands at once, as a place does,
 * so that the island holds together around it, while its own background comes down with it and fades into theirs.
 */
class HomeToolbarBackgrounds(
    context: Context,
    private val getButton: (MToolbarItem) -> View,
    private val freePlaceView: View? = null
) {
    private companion object {
        const val MERGE_DISTANCE = 8
        const val MERGED = 0.999f
    }

    private val itemCount = MToolbarItem.entries.size
    private val freePlace = itemCount
    private val slotPlace = itemCount + 1
    private val size = itemCount + 2

    private val forming = Array(size) { Slot(View(context)) }
    private val own = Array(itemCount) { Slot(View(context)) }
    private val merged = Array(size) { Slot(View(context)) }
    private val slots = listOf(forming, own, merged).flatMap { it.asList() }

    // A group's background is keyed by its first member, which can be a place
    private val groupOrdinals = MToolbarItem.entries.filter { it != MToolbarItem.SEARCH }
        .map { it.ordinal } + listOfNotNull(freePlace.takeIf { freePlaceView != null }, slotPlace)

    val views: List<View> = forming.pick(groupOrdinals) +
        own.pick(MToolbarItem.entries.filter { it != MToolbarItem.SEARCH }.map { it.ordinal }) +
        merged.pick(groupOrdinals)

    private fun Array<Slot>.pick(ordinals: List<Int>): List<View> = ordinals.map { this[it].view }

    private val sequence = IntArray(size)
    private val pairMerge = FloatArray(size)
    private val left = FloatArray(size)
    private val right = FloatArray(size)
    private val slotLeft = FloatArray(size)
    private val slotRight = FloatArray(size)
    private var count = 0

    /** The dragged button, standing where its room is */
    private var slotButton: View? = null

    /** How far the dragged button's room is open */
    private var slotVisibility = 0f

    /** The free place's room in the parent, when the host opens it apart from where the place shows */
    private var freePlaceRoom: ClosedFloatingPointRange<Float>? = null

    /** The ordinal of the dropped button settling into the row, or -1 */
    private var landing = -1

    /**
     * Returns whether a background was shown or hidden. The free place stands before the item at [freePlaceIndex] in
     * [order], or after them all, in [freePlaceRoom] when given, else in its view as far as it is shown. The dragged
     * [slotItem] keeps a room as far as [slotVisibility] opens it. [landingItem] is a dropped button settling into the
     * row.
     */
    fun sync(
        order: List<MToolbarItem>,
        liftedItem: MToolbarItem? = null,
        liftProgress: Float = 0f,
        freePlaceIndex: Int? = null,
        freePlaceRoom: ClosedFloatingPointRange<Float>? = null,
        slotItem: MToolbarItem? = null,
        slotVisibility: Float = 0f,
        landingItem: MToolbarItem? = null
    ): Boolean {
        count = 0
        landing = landingItem?.ordinal ?: -1
        slotButton = slotItem?.let(getButton)
        this.slotVisibility = slotVisibility
        this.freePlaceRoom = freePlaceRoom
        var isToolbarShown = false
        for (index in 0..order.size) {
            if (index == freePlaceIndex) addPlace(freePlace)
            val item = order.getOrNull(index) ?: break
            if (item == MToolbarItem.SEARCH) {
                sequence[count++] = SEARCH_BREAK
            } else if (item == slotItem) {
                addPlace(slotPlace)
            } else if (getButton(item).let { it.visibility != View.GONE && it.alpha > 0f }) {
                isToolbarShown = isToolbarShown || getButton(item).visibility == View.VISIBLE
                measure(item.ordinal)
                sequence[count++] = item.ordinal
            }
        }
        sortByPosition()
        // How far right the buttons so far reach, so that one covered by another keeps its neighbours together
        var reach = -Float.MAX_VALUE
        for (index in 0 until count - 1) {
            val first = sequence[index]
            reach = if (first == SEARCH_BREAK) -Float.MAX_VALUE else max(reach, slotRight[first])
            pairMerge[index] = getMerge(first, sequence[index + 1], reach, liftedItem, liftProgress)
        }
        for (slot in slots) slot.reset()
        placeOwn()
        placeGroups(isMerged = true)
        placeGroups(isMerged = false)
        var isToggled = false
        for (slot in slots) isToggled = slot.apply(isToolbarShown) || isToggled
        return isToggled
    }

    /** How far the free place has joined a neighbour's shared background, as of the last [sync] */
    fun getFreePlaceMerge(): Float = getPlaceMerge(freePlace)

    /** How far the dragged button's room has joined a neighbour's shared background, as of the last [sync] */
    fun getSlotMerge(): Float = getPlaceMerge(slotPlace)

    // Through the run of neighbours on either side up to a button: places side by side share no background
    private fun getPlaceMerge(ordinal: Int): Float {
        val index = (0 until count).firstOrNull { sequence[it] == ordinal } ?: return 0f
        return max(getPlaceMerge(index, -1), getPlaceMerge(index, 1))
    }

    private fun getPlaceMerge(index: Int, step: Int): Float {
        var merge = 1f
        var at = index
        while (true) {
            val pair = if (step < 0) at - 1 else at
            if (pair !in 0 until count - 1 || pairMerge[pair] <= 0f) return 0f
            merge = min(merge, pairMerge[pair])
            at += step
            if (!checkPlace(sequence[at])) return merge
        }
    }

    private fun addPlace(ordinal: Int) {
        val view = getView(ordinal) ?: return
        val room = freePlaceRoom?.takeIf { ordinal == freePlace }
        if (room != null) {
            if (room.endInclusive <= room.start) return
        } else {
            // A dropped button can already be gone while its room closes; it still stands where the room is
            val isGoneFreePlace = ordinal == freePlace && view.visibility == View.GONE
            if (isGoneFreePlace || getPlaceVisibility(ordinal) <= 0f) return
        }
        measure(ordinal)
        sequence[count++] = ordinal
    }

    private fun getView(ordinal: Int): View? = when (ordinal) {
        freePlace -> freePlaceView
        slotPlace -> slotButton
        else -> getButton(MToolbarItem.entries[ordinal])
    }

    private fun checkPlace(ordinal: Int): Boolean = ordinal == freePlace || ordinal == slotPlace

    /** How far a place shows: the free place as it fades in and out, the dragged button's room as it opens */
    private fun getPlaceVisibility(ordinal: Int): Float = when (ordinal) {
        freePlace -> freePlaceView?.alpha ?: 0f
        slotPlace -> slotVisibility
        else -> 1f
    }

    private fun measure(ordinal: Int) {
        val view = getView(ordinal) ?: return
        if (checkPlace(ordinal)) {
            val room = freePlaceRoom?.takeIf { ordinal == freePlace }
            // A place's room opens from its start, as the layout gives it room, and closes back to it
            val visibility = getPlaceVisibility(ordinal)
            val width = room?.let { it.endInclusive - it.start } ?: (view.width * visibility)
            val start = when {
                room != null -> room.start
                LocaleController.isRTL -> view.x + view.width - width
                else -> view.x
            }
            left[ordinal] = start
            right[ordinal] = start + width
            slotLeft[ordinal] = start
            slotRight[ordinal] = start + width
            return
        }
        val width = view.width * view.scaleX
        left[ordinal] = view.x + (view.width - width) / 2
        right[ordinal] = left[ordinal] + width
        slotLeft[ordinal] = view.x
        slotRight[ordinal] = view.x + view.width
    }

    /**
     * Orders the buttons and places on each side of the field as they stand, left to right, rather than as stored: a
     * button passing others on its way to its new place keeps the background whole
     */
    private fun sortByPosition() {
        for (index in 1 until count) {
            val ordinal = sequence[index]
            if (ordinal == SEARCH_BREAK) continue
            var at = index
            while (at > 0) {
                val previous = sequence[at - 1]
                if (previous == SEARCH_BREAK || slotLeft[previous] <= slotLeft[ordinal]) break
                sequence[at] = previous
                at--
            }
            sequence[at] = ordinal
        }
    }

    /**
     * How far [first] and [second], the next on its right, share a background, with the ones up to [first] reaching
     * right as far as [reach]
     */
    private fun getMerge(
        first: Int,
        second: Int,
        reach: Float,
        liftedItem: MToolbarItem?,
        liftProgress: Float
    ): Float {
        if (first == SEARCH_BREAK || second == SEARCH_BREAK) return 0f
        // Unscaled, so a fading button keeps its neighbours merged. Buttons trading places on a side cross each other
        // and leave a gap of up to a button beside them, which the background spans; one coming over from the other
        // side joins as it comes within a button.
        val bridge = min(getView(first)?.width ?: 0, getView(second)?.width ?: 0)
        // A button off the row stays apart, but for one settling into it
        val rise = if (first == landing || second == landing) 0f else getRise(first, second)
        val gap = max(slotLeft[second] - reach - bridge, rise).coerceAtLeast(0f)
        val closeness = (1 - gap / MERGE_DISTANCE.dp).coerceIn(0f, 1f)
        val isLifted = liftedItem?.ordinal == first || liftedItem?.ordinal == second
        return closeness * (1 - if (isLifted) liftProgress else 0f)
    }

    private fun getRise(first: Int, second: Int): Float =
        abs((getView(first)?.translationY ?: 0f) - (getView(second)?.translationY ?: 0f))

    private fun placeOwn() {
        for (index in 0 until count) {
            val ordinal = sequence[index]
            if (ordinal == SEARCH_BREAK || ordinal >= itemCount) continue
            val merge = max(getOwnMerge(index, index - 1), getOwnMerge(index, index + 1))
            if (merge >= MERGED) continue
            val button = getButton(MToolbarItem.entries[ordinal])
            own[ordinal].place(
                left[ordinal],
                right[ordinal],
                button.scaleY,
                button.translationY,
                alpha = button.alpha * (1 - merge * merge),
                rotation = button.rotation,
                isVisible = button.visibility == View.VISIBLE
            )
        }
    }

    /** How far the button at [index] has given its own background up to its neighbour at [neighbour] */
    private fun getOwnMerge(index: Int, neighbour: Int): Float {
        if (neighbour !in 0 until count) return 0f
        val merge = pairMerge[min(index, neighbour)]
        if (sequence[index] != landing) return merge
        // A button settling into the row keeps its own until it comes down to its neighbour's
        val other = sequence[neighbour]
        if (other == SEARCH_BREAK || checkPlace(other)) return 0f
        val closeness = (1 - getRise(sequence[index], other) / MERGE_DISTANCE.dp).coerceIn(0f, 1f)
        return merge * closeness
    }

    private fun placeGroups(isMerged: Boolean) {
        var start = 0
        while (start < count - 1) {
            if (!isGrouped(pairMerge[start], isMerged)) {
                start++
                continue
            }
            var end = start
            var minMerge = 1f
            while (end < count - 1 && isGrouped(pairMerge[end], isMerged)) {
                minMerge = min(minMerge, pairMerge[end])
                end++
            }
            val isForming = minMerge < MERGED
            if (isMerged || isForming) placeGroup(start, end, if (isMerged) 1f else minMerge)
            start = end
        }
    }

    private fun isGrouped(merge: Float, isMerged: Boolean): Boolean =
        if (isMerged) merge >= MERGED else merge > 0f

    private fun placeGroup(start: Int, end: Int, strength: Float) {
        var groupLeft = Float.MAX_VALUE
        var groupRight = -Float.MAX_VALUE
        var alpha = 0f
        var scale = 0f
        var translationY = 0f
        var isVisible = false
        var buttonCount = 0
        for (index in start..end) {
            val ordinal = sequence[index]
            // A button settling into the row holds its room there, wherever it shows on its way
            val isLanding = ordinal == landing
            groupLeft = min(groupLeft, if (isLanding) slotLeft[ordinal] else left[ordinal])
            groupRight = max(groupRight, if (isLanding) slotRight[ordinal] else right[ordinal])
            // The group takes its look from its buttons in the row; places only widen it
            if (checkPlace(ordinal) || isLanding) continue
            val button = getView(ordinal) ?: continue
            buttonCount++
            translationY += button.translationY
            alpha = max(alpha, button.alpha)
            scale = max(scale, button.scaleY)
            isVisible = isVisible || button.visibility == View.VISIBLE
        }
        // Places side by side with no button have nothing to share
        if (buttonCount == 0) return
        translationY /= buttonCount
        val groupSlots = if (strength >= MERGED) merged else forming
        groupSlots[sequence[start]].place(
            groupLeft,
            groupRight,
            scale,
            translationY,
            alpha * strength,
            rotation = 0f,
            isVisible = isVisible
        )
    }

    private class Slot(val view: View) {
        private var isShown = false
        private var left = 0f
        private var right = 0f
        private var scale = 1f
        private var alpha = 0f
        private var rotation = 0f
        private var translationY = 0f
        private var isVisible = false

        fun reset() {
            isShown = false
        }

        fun place(
            left: Float,
            right: Float,
            scale: Float,
            translationY: Float,
            alpha: Float,
            rotation: Float,
            isVisible: Boolean
        ) {
            isShown = true
            this.left = left
            this.right = right
            this.scale = scale
            this.translationY = translationY
            this.alpha = alpha
            this.rotation = rotation
            this.isVisible = isVisible
        }

        // Unused slots stay shown at no alpha: a glass shown again draws blank for a frame
        fun apply(isToolbarShown: Boolean): Boolean {
            if (!isShown || alpha <= 0f) {
                if (view.alpha != 0f) view.alpha = 0f
                val visibility = if (isToolbarShown) View.VISIBLE else View.GONE
                if (view.visibility == visibility) return false
                view.visibility = visibility
                return true
            }
            val width = if (scale > 0f) ((right - left) / scale).roundToInt() else 0
            if (view.layoutParams.width != width) {
                view.updateLayoutParams { this.width = width }
                // Resize now; the next layout would lag a frame
                view.layout(view.left, view.top, view.left + width, view.bottom)
            }
            view.scaleX = scale
            view.scaleY = scale
            view.translationX = left - width * (1 - scale) / 2 - view.left
            view.translationY = translationY
            view.rotation = rotation
            view.alpha = alpha
            val visibility = if (isVisible) View.VISIBLE else View.INVISIBLE
            if (view.visibility == visibility) return false
            view.visibility = visibility
            return true
        }
    }
}

private const val SEARCH_BREAK = -1
