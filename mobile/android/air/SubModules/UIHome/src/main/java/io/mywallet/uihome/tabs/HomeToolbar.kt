package io.mywallet.uihome.tabs

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Color
import android.graphics.RectF
import android.os.Build
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.animation.LinearInterpolator
import android.widget.FrameLayout
import androidx.appcompat.widget.AppCompatImageView
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.animation.doOnEnd
import androidx.core.view.children
import androidx.core.view.isInvisible
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WNavigationController.PresentationConfig
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.commonViews.AccountIconView
import io.mywallet.app_air.uicomponents.commonViews.HomeCardPlaceholderView
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setConstraints
import io.mywallet.app_air.uicomponents.glass.GlassProviders
import io.mywallet.app_air.uicomponents.glass.WGlassView
import io.mywallet.app_air.uicomponents.helpers.CubicBezierInterpolator
import io.mywallet.app_air.uicomponents.helpers.HomeToolbarActions
import io.mywallet.app_air.uicomponents.helpers.HomeToolbarBackgrounds
import io.mywallet.app_air.uicomponents.helpers.HomeToolbarLayout
import io.mywallet.app_air.uicomponents.widgets.WConstraintSet
import io.mywallet.app_air.uicomponents.widgets.WFrameLayout
import io.mywallet.app_air.uicomponents.widgets.WSearchEditText
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MToolbarConfiguration
import io.mywallet.app_air.walletcontext.models.MToolbarItem
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.uihome.home.HomeVC
import io.mywallet.uihome.home.actions.HomeActionsSheetVC
import io.mywallet.uihome.tabs.views.HomeSearchField
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The home toolbar: the search field and the buttons the user arranged beside it, on glass that joins neighbours,
 * with their rearranging by drag and the "+" button's actions sheet. The phone's and the tablet's tabs host it on
 * their bottom line; the phone also gives it the avatar's button, and the top bar and the row under the card that a
 * dragged button can go to.
 */
internal class HomeToolbar(
    private val context: Context,
    val searchView: HomeSearchField,
    /** The phone's avatar button; the tablet layout keeps the settings in its side panel, and none on the toolbar */
    private val accountsButton: View?,
    private val host: Host,
    private val surroundings: HomeToolbarEditor.Surroundings
) {
    interface Host {
        val window: WWindow?

        /** The wallet's home screen, which performs the buttons' actions */
        val homeVC: HomeVC?

        /** Whether the toolbar shows now */
        val isShown: Boolean

        /** The toolbar's row on screen, between its margins; the buttons stand from its start */
        fun getRowFrame(): RectF

        /** How far the row stands in from the start of the toolbar's parent */
        val rowStartInset: Int

        /** Whether a hold may lift a button now; the toolbar itself waits while the field has focus */
        fun canStartDrag(): Boolean

        /** Lays the toolbar out with [layout] and gives it its look for the frame */
        fun updateToolbar()

        /** The shown buttons changed */
        fun onButtonsChanged()

        fun clearSearchFocus()
    }

    private val searchEditText: WSearchEditText
        get() = searchView.editText

    var searchGlass: WGlassView? = null
        private set

    private var parent: ConstraintLayout? = null

    private val rowWidth: Int
        get() = host.getRowFrame().width().toInt()

    private val toolbarButtonItems = MToolbarItem.entries - MToolbarItem.SEARCH

    // Where the toolbar has no avatar, its place in the layout stays empty
    private val absentButton = View(context).apply {
        id = View.generateViewId()
        visibility = View.GONE
    }

    /** While a button is dragged elsewhere, the free place where a button added to the toolbar would go */
    private val toolbarFreePlace = HomeCardPlaceholderView(
        context,
        circleSize = SEARCH_HEIGHT.dp,
        circleTop = 0,
        labelSize = 0f,
        noLabel = true
    ).apply {
        alpha = 0f
        visibility = View.INVISIBLE
        // Clear of the edge of the glass it shares or, standing alone, of the bright hole in the dim around it
        circleInset = TOOLBAR_PLACE_INSET.dp.toFloat()
    }
    private var toolbarFreePlaceIndex: Int? = null

    /** Whether the free place is to show; the buttons' reflow opens and closes its room, and fades it */
    private var toolbarFreePlaceTarget = 0f
    private var toolbarReflowFreePlaceVisibility = 0f

    /** Where the free place's room starts, among the buttons as they move */
    private var toolbarFreePlaceStart = 0f
    private var toolbarReflowFreePlaceStart: Float? = null

    /** Where the free place's room starts once the buttons settle */
    private var toolbarFreePlaceSettledStart = 0f

    /** Where the free place last stood */
    private var toolbarFreePlaceDrawnStart = 0f

    private val toolbarBackgroundsSync =
        HomeToolbarBackgrounds(context, ::getToolbarView, toolbarFreePlace)
    private val toolbarBackgroundGlasses = mutableListOf<WGlassView>()
    private val toolbarBackgroundsListener = ViewTreeObserver.OnPreDrawListener {
        if (getToolbarSlotVisibility() == 0f) closingToolbarItem = null
        val isToggled = toolbarBackgroundsSync.sync(
            toolbarOrder,
            freePlaceIndex = toolbarFreePlaceIndex?.takeIf { getToolbarFreePlaceVisibility() > 0f },
            freePlaceRoom = getToolbarFreePlaceRoom(),
            // The dragged button's room stays in the shared glass, under its ring, as far as it is open
            slotItem = editedToolbarItem ?: closingToolbarItem,
            slotVisibility = getToolbarSlotVisibility(),
            landingItem = landingToolbarItem
        )
        // The glass root already updated this frame
        if (isToggled) toolbarBackgroundGlasses.firstOrNull()?.syncRootNow()
        true
    }

    /** The "+" button's icon, which turns into an "X" that closes the search while the field has focus */
    val actionsIcon by lazy {
        AppCompatImageView(context).apply {
            setImageResource(getToolbarIconRes(MToolbarItem.ACTIONS))
            setColorFilter(WColor.SecondaryText.color)
        }
    }
    private val actionsButtonRipple by lazy {
        WRippleDrawable.create(SEARCH_HEIGHT.dp / 2f).apply {
            rippleColor = WColor.BackgroundRipple.color
        }
    }

    /** Opens the actions sheet, or closes the search while the field has focus */
    val actionsButton by lazy {
        WFrameLayout(context).apply {
            id = UIComponentsR.id.home_more_actions_button
            alpha = 0f
            visibility = View.INVISIBLE
            isClickable = true
            contentDescription = LocaleController.getString("More actions")
            setBackgroundColor(Color.TRANSPARENT, SEARCH_HEIGHT.dp / 2f, clipToBounds = true)
            addView(
                actionsIcon,
                FrameLayout.LayoutParams(ACTIONS_ICON_SIZE.dp, ACTIONS_ICON_SIZE.dp, Gravity.CENTER)
            )
            foreground = actionsButtonRipple
            setOnClickListener {
                if (searchEditText.hasFocus()) {
                    searchEditText.setText("")
                    host.clearSearchFocus()
                } else {
                    presentActionsSheet()
                }
            }
            setOnTouchListener(::recordButtonDown)
            setOnLongClickListener { startToolbarItemDrag(MToolbarItem.ACTIONS) }
        }
    }

    private val toolbarScanIcon by lazy {
        AppCompatImageView(context).apply {
            setImageResource(getToolbarIconRes(MToolbarItem.SCAN))
            setColorFilter(WColor.SecondaryText.color)
        }
    }
    private val toolbarScanRipple by lazy {
        WRippleDrawable.create(SEARCH_HEIGHT.dp / 2f)
    }
    private val toolbarScanButton by lazy {
        WFrameLayout(context).apply {
            id = UIComponentsR.id.home_toolbar_scan_button
            visibility = View.GONE
            isClickable = true
            contentDescription = LocaleController.getString("Scan QR")
            setBackgroundColor(Color.TRANSPARENT, SEARCH_HEIGHT.dp / 2f, clipToBounds = true)
            addView(
                toolbarScanIcon,
                FrameLayout.LayoutParams(
                    TOOLBAR_ACTION_ICON_SIZE.dp,
                    TOOLBAR_ACTION_ICON_SIZE.dp,
                    Gravity.CENTER
                )
            )
            foreground = toolbarScanRipple
            setOnClickListener { performToolbarAction(MToolbarItem.SCAN) }
            setOnTouchListener(::recordButtonDown)
            setOnLongClickListener { startToolbarItemDrag(MToolbarItem.SCAN) }
        }
    }

    private val toolbarActionIcons = mutableListOf<AppCompatImageView>()
    private val toolbarActionItemButtons by lazy {
        MToolbarItem.ACTION_ITEMS.filter { it != MToolbarItem.SCAN }
            .associateWith(::createToolbarActionButton)
    }

    private fun createToolbarActionButton(item: MToolbarItem): View {
        val icon = AppCompatImageView(context).apply {
            setImageResource(getToolbarIconRes(item))
            setColorFilter(WColor.SecondaryText.color)
        }
        toolbarActionIcons += icon
        return WFrameLayout(context).apply {
            id = getToolbarActionButtonId(item)
            visibility = View.GONE
            isClickable = true
            contentDescription = HomeToolbarActions.getTitle(item)
            setBackgroundColor(Color.TRANSPARENT, SEARCH_HEIGHT.dp / 2f, clipToBounds = true)
            addView(
                icon,
                FrameLayout.LayoutParams(
                    getToolbarIconSize(item).dp,
                    getToolbarIconSize(item).dp,
                    Gravity.CENTER
                )
            )
            foreground = WRippleDrawable.create(SEARCH_HEIGHT.dp / 2f)
            setOnClickListener { performToolbarAction(item) }
            setOnTouchListener(::recordButtonDown)
            setOnLongClickListener { startToolbarItemDrag(item) }
        }
    }

    private fun getToolbarActionButtonId(item: MToolbarItem): Int = when (item) {
        MToolbarItem.BUY -> UIComponentsR.id.home_toolbar_buy_button
        MToolbarItem.FUND -> UIComponentsR.id.home_toolbar_fund_button
        MToolbarItem.TRADE -> UIComponentsR.id.home_toolbar_trade_button
        MToolbarItem.SELL -> UIComponentsR.id.home_toolbar_sell_button
        MToolbarItem.SEND -> UIComponentsR.id.home_toolbar_send_button
        MToolbarItem.EARN -> UIComponentsR.id.home_toolbar_earn_button
        else -> error("No toolbar button id for $item")
    }

    private fun getToolbarIconRes(item: MToolbarItem): Int = when (item) {
        MToolbarItem.ACTIONS -> io.mywallet.app_air.icons.R.drawable.ic_toolbar_plus
        else -> HomeToolbarActions.getToolbarIconRes(item)
    }

    private fun getToolbarIconSize(item: MToolbarItem): Int = when (item) {
        MToolbarItem.ACTIONS -> ACTIONS_ICON_SIZE
        MToolbarItem.ACCOUNTS -> AVATAR_ICON_SIZE
        else -> TOOLBAR_ACTION_ICON_SIZE
    }

    private fun performToolbarAction(item: MToolbarItem) {
        if (!HomeToolbarActions.isAvailable(item, toolbarAccount)) return
        val homeVC = host.homeVC ?: return
        host.clearSearchFocus()
        homeVC.onHeaderAction(HomeToolbarActions.getIdentifier(item))
    }

    private val toolbarHideableItems = MToolbarItem.entries.filter { it.isHideable }

    /** The buttons the user can take off the toolbar, in [MToolbarItem] order */
    val buttons by lazy { toolbarHideableItems.map(::getToolbarView) }

    private var toolbarConfiguration =
        getShownConfiguration(WGlobalStorage.getToolbarConfiguration())

    /** The stored arrangement, less the avatar where the toolbar has no button for it */
    val configuration: MToolbarConfiguration
        get() = toolbarConfiguration
    private val toolbarStarts = FloatArray(MToolbarItem.entries.size)

    /** Where the items stand with the field labeled, which a focused compact field opens toward */
    private val toolbarOpenStarts = FloatArray(MToolbarItem.entries.size)
    private var toolbarFocus = 0f
    private val toolbarVisibility: (MToolbarItem) -> Float = { item ->
        when {
            item == editedToolbarItem -> toolbarEditGap

            item.isHideable ->
                getToolbarButtonVisibility(getToolbarView(item)) * toolbarFades[item.ordinal]

            else -> 1f
        }
    }

    private fun getToolbarButtonVisibility(button: View): Float =
        if (button.visibility == View.GONE) 0f else 1 - toolbarFocus

    private val toolbarFades = FloatArray(MToolbarItem.entries.size) { 1f }
    private var toolbarFadeAnimator: ValueAnimator? = null

    private val toolbarAccount: MAccount?
        get() = WalletCore.nextAccountId?.takeIf { it != AccountStore.activeAccountId }
            ?.let(AccountStore::accountById) ?: AccountStore.activeAccount

    private val toolbarFadingOut = mutableSetOf<MToolbarItem>()

    /**
     * The shown items the row has room for, which the wallet can use: an arrangement made on a wider screen, such as a
     * foldable's open one, leaves out its last buttons
     */
    private var fittingItems = emptySet<MToolbarItem>()

    /** Returns whether the buttons that fit changed */
    private fun updateFittingItems(width: Int = rowWidth): Boolean {
        val items = HomeToolbarLayout.getFittingItems(
            toolbarConfiguration.order,
            {
                toolbarConfiguration.isShown(it) &&
                    (!it.isAction || HomeToolbarActions.isAvailable(it, toolbarAccount))
            },
            width,
            toolbarConfiguration.isSearchCompact
        )
        if (items == fittingItems) return false
        fittingItems = items
        return true
    }

    private fun isToolbarItemShown(item: MToolbarItem): Boolean = item in fittingItems

    /** Shows the buttons the active wallet can use, fading them in and out */
    fun updateAvailability() {
        updateFittingItems()
        val wasShown = toolbarHideableItems.filter {
            getToolbarView(it).isVisible && it !in toolbarFadingOut
        }
        if (!searchView.isShown || !WGlobalStorage.getAreAnimationsActive()) {
            finishToolbarFade()
            return
        }
        val isShown = toolbarHideableItems.filter(::isToolbarItemShown)
        val hidden = wasShown - isShown.toSet()
        val shown = isShown - wasShown.toSet()
        if (hidden.isEmpty() && shown.isEmpty()) return
        toolbarFadingOut += hidden
        toolbarFadingOut -= shown.toSet()
        shown.forEach { if (!getToolbarView(it).isVisible) toolbarFades[it.ordinal] = 0f }
        showChrome()
        toolbarFadeAnimator?.run {
            removeAllListeners()
            cancel()
        }
        val from = toolbarFades.copyOf()
        toolbarFadeAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            interpolator = CubicBezierInterpolator.EASE_BOTH
            addUpdateListener {
                val fraction = it.animatedValue as Float
                for (item in toolbarHideableItems) {
                    val target = if (item in toolbarFadingOut) 0f else 1f
                    toolbarFades[item.ordinal] =
                        from[item.ordinal] + (target - from[item.ordinal]) * fraction
                }
                host.updateToolbar()
            }
            doOnEnd { finishToolbarFade() }
            start()
        }
    }

    private fun finishToolbarFade() {
        toolbarFadeAnimator?.run {
            removeAllListeners()
            cancel()
        }
        toolbarFadeAnimator = null
        toolbarFadingOut.clear()
        toolbarFades.fill(1f)
        showChrome()
    }

    private fun getToolbarView(item: MToolbarItem): View = when (item) {
        MToolbarItem.SEARCH -> searchView
        MToolbarItem.ACCOUNTS -> accountsButton ?: absentButton
        MToolbarItem.SCAN -> toolbarScanButton
        MToolbarItem.ACTIONS -> actionsButton
        else -> toolbarActionItemButtons.getValue(item)
    }

    /** Lays the toolbar out for the field's [collapse] into the circle at its leading edge and the search [focus] */
    fun layout(collapse: Float, focus: Float) {
        val width = rowWidth
        if (width <= 0) return
        // A new width, as the screen turns or a foldable opens, can hold more buttons or fewer
        if (updateFittingItems(width)) parent?.post { showChrome() }
        toolbarFocus = focus
        val freePlace = getToolbarFreePlace()
        var fieldWidth = HomeToolbarLayout.layout(
            toolbarOrder,
            width,
            toolbarVisibility,
            toolbarStarts,
            freePlace,
            isFieldCompact = isToolbarFieldCompact
        )
        if (isToolbarFieldCompact && focus > 0f) {
            // A focused compact field opens out of its circle into the room the buttons leave
            val openWidth =
                HomeToolbarLayout.layout(toolbarOrder, width, toolbarVisibility, toolbarOpenStarts)
            for (index in toolbarStarts.indices) {
                toolbarStarts[index] += (toolbarOpenStarts[index] - toolbarStarts[index]) * focus
            }
            fieldWidth += (openWidth - fieldWidth) * focus
        }
        val reflow = toolbarReflowProgress
        val crossingItem = editedToolbarItem?.takeIf { isToolbarSlotCrossing() }
        val crossingTarget = crossingItem?.let { toolbarStarts[it.ordinal] } ?: 0f
        if (reflow < 1f) {
            for (index in toolbarStarts.indices) {
                toolbarStarts[index] = toolbarReflowStarts[index] +
                    (toolbarStarts[index] - toolbarReflowStarts[index]) * reflow
            }
            fieldWidth = toolbarReflowFieldWidth + (fieldWidth - toolbarReflowFieldWidth) * reflow
        }
        toolbarFieldWidth = fieldWidth
        val direction = if (LocaleController.isRTL) -1 else 1
        if (crossingItem != null) {
            // A room changing sides of the field closes on the old side and opens on the new one, at its far edge
            val isLeaving = reflow < 0.5f
            val start = if (isLeaving) toolbarReflowStarts[crossingItem.ordinal] else crossingTarget
            val isAfterField = start > toolbarStarts[MToolbarItem.SEARCH.ordinal]
            val closed = SEARCH_HEIGHT.dp * (1 - abs(1 - 2 * reflow))
            toolbarStarts[crossingItem.ordinal] =
                if ((direction == 1) == isAfterField) start + direction * closed else start
        }
        for (item in MToolbarItem.entries) {
            if (item == MToolbarItem.SEARCH) continue
            getToolbarView(item).translationX = direction * toolbarStarts[item.ordinal]
        }
        if (freePlace != null) {
            // The free place's room moves along with the buttons as they make room
            val start = freePlace.start
            toolbarFreePlaceSettledStart = start
            val from = toolbarReflowFreePlaceStart ?: start
            toolbarFreePlaceStart = from + (start - from) * reflow
        }
        placeToolbarFreePlace(direction)
        // Collapses into the Agent circle at the leading edge
        val circle = SEARCH_HEIGHT.dp
        val searchWidth = (fieldWidth + (circle - fieldWidth) * collapse).roundToInt()
            .coerceAtLeast(circle)
        if (searchView.layoutParams.width != searchWidth) {
            searchView.updateLayoutParams { this.width = searchWidth }
        }
        searchView.translationX =
            direction * toolbarStarts[MToolbarItem.SEARCH.ordinal] * (1 - collapse)
    }

    private val toolbarOrder: List<MToolbarItem>
        get() = toolbarEditOrder ?: toolbarConfiguration.order

    /** How far the dragged button's room is open as the buttons make room for it or close it */
    private fun getToolbarSlotVisibility(): Float {
        val progress = toolbarReflowProgress
        val visibility = toolbarReflowEditGap + (toolbarEditGap - toolbarReflowEditGap) * progress
        return if (isToolbarSlotCrossing()) visibility * abs(1 - 2 * progress) else visibility
    }

    private fun checkToolbarSlotBeforeField(item: MToolbarItem): Boolean =
        toolbarOrder.indexOf(item) < toolbarOrder.indexOf(MToolbarItem.SEARCH)

    /** Whether the dragged button's room is changing sides of the field, closing on one and opening on the other */
    private fun isToolbarSlotCrossing(): Boolean {
        val item = editedToolbarItem ?: return false
        val wasBeforeField = toolbarReflowSlotBeforeField ?: return false
        return item != MToolbarItem.SEARCH && toolbarReflowProgress < 1f &&
            toolbarReflowEditGap > 0f && toolbarEditGap > 0f &&
            wasBeforeField != checkToolbarSlotBeforeField(item)
    }

    /** The free place as the buttons settle around it; their reflow takes them there */
    private fun getToolbarFreePlace(): HomeToolbarLayout.FreePlace? = toolbarFreePlaceIndex?.let {
        HomeToolbarLayout.FreePlace(it, toolbarFreePlaceTarget * (1 - toolbarFocus))
    }

    /** How far the free place is open as the buttons make room for it or close it */
    private fun getToolbarFreePlaceVisibility(): Float {
        val from = toolbarReflowFreePlaceVisibility
        return (from + (toolbarFreePlaceTarget - from) * toolbarReflowProgress) * (1 - toolbarFocus)
    }

    /** The free place's room in the toolbar's coordinates, opening from its start as the buttons make room */
    private fun getToolbarFreePlaceRoom(): ClosedFloatingPointRange<Float> {
        val width = toolbarFreePlace.width * getToolbarFreePlaceVisibility()
        val left = if (LocaleController.isRTL) {
            toolbarFreePlace.left + toolbarFreePlace.width - toolbarFreePlaceStart - width
        } else {
            toolbarFreePlace.left + toolbarFreePlaceStart
        }
        return left..left + width
    }

    // As on iOS, it comes up where it settles and goes where it stands, fading as its room opens and closes, and
    // moves on with the buttons only while it shows whole
    private fun placeToolbarFreePlace(direction: Int) {
        val visibility = getToolbarFreePlaceVisibility()
        toolbarFreePlace.isInvisible = toolbarFreePlaceIndex == null || visibility == 0f
        if (toolbarFreePlace.isInvisible) return
        val start = getToolbarSharedPlaceStart() ?: when {
            toolbarFreePlaceTarget == 0f -> toolbarFreePlaceDrawnStart
            toolbarReflowFreePlaceVisibility < 1f -> toolbarFreePlaceSettledStart
            else -> toolbarFreePlaceStart
        }
        toolbarFreePlaceDrawnStart = start
        toolbarFreePlace.translationX = direction * start
        toolbarFreePlace.translationY = searchView.translationY
        toolbarFreePlace.alpha = visibility
    }

    /**
     * Where the free place and the dragged button's ring stand while the one closes as the other opens beside it: in
     * the middle of the room the two share, so that they trade places where they stand. Null while they don't touch.
     */
    private fun getToolbarSharedPlaceStart(): Float? {
        val item = editedToolbarItem ?: return null
        if (toolbarFreePlaceIndex == null || item == MToolbarItem.SEARCH) return null
        val width = SEARCH_HEIGHT.dp.toFloat()
        val freePlaceWidth = width * getToolbarFreePlaceVisibility()
        val slotWidth = width * getToolbarSlotVisibility()
        if (freePlaceWidth <= 0f || slotWidth <= 0f) return null
        val freePlaceStart = toolbarFreePlaceStart
        val slotStart = toolbarStarts[item.ordinal]
        val isTouching = abs(freePlaceStart + freePlaceWidth - slotStart) < 1f ||
            abs(slotStart + slotWidth - freePlaceStart) < 1f
        if (!isTouching) return null
        return min(freePlaceStart, slotStart) + (freePlaceWidth + slotWidth - width) / 2
    }

    /**
     * While a dragged button would go elsewhere, the toolbar keeps a free place where an added button goes, as long
     * as one more fits
     */
    private fun updateToolbarFreePlace() {
        val item = editedToolbarItem
        val isShown = item != null && item.isHideable && toolbarEditGap == 0f &&
            checkToolbarFreePlace(item)
        if (item != null && isShown) {
            // Where an added button goes, as the buttons stand without the dragged one
            val order = toolbarOrder
            val index = MToolbarConfiguration.getAddedItemIndex(
                order,
                { it != item && toolbarConfiguration.isShown(it) },
                isToolbarFieldCompact
            )
            toolbarFreePlaceIndex = index
            // A place coming up opens its room where it would be among the buttons as they stand now, and moves on
            // with them; it shows where it settles
            val isComingUp = toolbarReflowFreePlaceVisibility == 0f
            if (isComingUp) toolbarReflowFreePlaceStart = getToolbarInsertionStart(index)
        }
        toolbarFreePlaceTarget = if (isShown) 1f else 0f
    }

    /** Where something put before the item at [index] in the toolbar's order stands now, or after them all */
    private fun getToolbarInsertionStart(index: Int): Float {
        val order = toolbarOrder
        order.getOrNull(index)?.let { return toolbarStarts[it.ordinal] }
        val last = order.lastOrNull() ?: return 0f
        val isField = last == MToolbarItem.SEARCH
        val width = if (isField) toolbarFieldWidth else SEARCH_HEIGHT.dp.toFloat()
        return toolbarStarts[last.ordinal] + width * toolbarVisibility(last)
    }

    /** Whether one more button fits on the toolbar beside its buttons but [item], with a free place for it */
    private fun checkToolbarFreePlace(item: MToolbarItem): Boolean {
        val isShown = { other: MToolbarItem ->
            other != item && toolbarConfiguration.isShown(other)
        }
        val room = HomeToolbarLayout.layout(
            toolbarConfiguration.order,
            rowWidth,
            { if (isShown(it)) 1f else 0f },
            toolbarCandidateStarts,
            HomeToolbarLayout.FreePlace(
                MToolbarConfiguration.getAddedItemIndex(
                    toolbarConfiguration.order,
                    isShown,
                    toolbarConfiguration.isSearchCompact
                ),
                1f
            ),
            isMeasuring = true
        )
        return room >= HomeToolbarLayout.MIN_FIELD_WIDTH.dp
    }

    private var editedToolbarItem: MToolbarItem? = null
    private val editedToolbarView: View?
        get() = editedToolbarItem?.let(::getToolbarView)

    private var landingToolbarItem: MToolbarItem? = null
    private val landingToolbarView: View?
        get() = landingToolbarItem?.let(::getToolbarView)
    private var toolbarLandingAnimator: ValueAnimator? = null
    private var toolbarEditOrder: List<MToolbarItem>? = null

    /** Whether the dragged field would drop as a circle at an end of the toolbar; null keeps it as stored */
    private var toolbarEditFieldCompact: Boolean? = null

    private val isToolbarFieldCompact: Boolean
        get() = toolbarEditFieldCompact ?: toolbarConfiguration.isSearchCompact
    private var toolbarEditGap = 0f

    /**
     * Whether the dragged button, lifted off the toolbar, keeps a room there while the finger is elsewhere: the field
     * and the actions button have nowhere else to go
     */
    private var isToolbarRoomKept = false

    /** How far the dragged button's room was open as the buttons began to make room */
    private var toolbarReflowEditGap = 0f

    /** Which side of the field the dragged button's room was on as the buttons began to make room */
    private var toolbarReflowSlotBeforeField: Boolean? = null

    /** A button dropped off the toolbar, whose room is closing */
    private var closingToolbarItem: MToolbarItem? = null
    private var toolbarFieldWidth = 0f
    private val toolbarReflowStarts = FloatArray(MToolbarItem.entries.size)
    private var toolbarReflowFieldWidth = 0f
    private var toolbarReflowProgress = 1f
    private var toolbarReflowAnimator: ValueAnimator? = null
    private val toolbarShakeAnimators = mutableListOf<ValueAnimator>()
    private val toolbarCandidateStarts = FloatArray(MToolbarItem.entries.size)

    val editor by lazy { HomeToolbarEditor(context, editorHost) }

    /** The toolbar button the finger last went down on, and where on screen */
    private var downButton: View? = null
    private var buttonDownX = 0f
    private var buttonDownY = 0f

    private fun recordButtonDown(view: View, event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            downButton = view
            buttonDownX = event.rawX
            buttonDownY = event.rawY
        }
        return false
    }

    // Not for an accessibility long click
    private fun startToolbarItemDrag(item: MToolbarItem): Boolean {
        val button = getToolbarView(item)
        val frame = getScreenFrame(button)
        // Another finger may have gone down on another button since
        val isDownHere = downButton === button
        val isStarted = button.isPressed && canStartDrag() &&
            editor.startToolbarDrag(
                item,
                frame,
                downX = if (isDownHere) buttonDownX else frame.centerX(),
                downY = if (isDownHere) buttonDownY else frame.centerY()
            )
        // Debug builds log each attempt and the state it depends on, for an E2E drag that lifted nothing
        if (DEBUG_MODE) {
            Logger.d(
                Logger.LogTag.HomeVM,
                "toolbarDrag: item=$item started=$isStarted pressed=${button.isPressed} " +
                    "searchFocused=${searchEditText.hasFocus()} hostAllows=${host.canStartDrag()}"
            )
        }
        return isStarted
    }

    private fun storeToolbarConfiguration(configuration: MToolbarConfiguration) {
        if (configuration == WGlobalStorage.getToolbarConfiguration()) return
        WGlobalStorage.setToolbarConfiguration(configuration)
        toolbarConfiguration = getShownConfiguration(configuration)
        WalletCore.notifyEvent(WalletEvent.ToolbarSettingsChanged)
    }

    /** [view]'s bounds on screen as drawn, scaled about its pivot */
    private fun getDrawnScreenFrame(view: View): RectF {
        val frame = getScreenFrame(view)
        frame.right = frame.left + view.width * view.scaleX
        frame.bottom = frame.top + view.height * view.scaleY
        return frame
    }

    /** Lays out [order] into the candidate starts and returns the field's width there */
    private fun layoutToolbarCandidate(order: List<MToolbarItem>, item: MToolbarItem): Float =
        HomeToolbarLayout.layout(
            order,
            rowWidth,
            { if (it == item) 1f else toolbarVisibility(it) },
            toolbarCandidateStarts,
            isFieldCompact = item != MToolbarItem.SEARCH && isToolbarFieldCompact
        )

    /** [order] with a compact field kept at its end of the toolbar, where a button moving about leaves it */
    private fun keepCompactField(
        order: List<MToolbarItem>,
        item: MToolbarItem
    ): List<MToolbarItem> {
        if (item == MToolbarItem.SEARCH || !isToolbarFieldCompact) return order
        val isShown = { other: MToolbarItem ->
            other == item || toolbarConfiguration.isShown(other)
        }
        val isAtStart = toolbarOrder.firstOrNull(isShown) == MToolbarItem.SEARCH
        return MToolbarConfiguration.getCompactFieldOrder(order, isAtStart)
    }

    private fun getToolbarScreenX(start: Float, width: Float): Float {
        val row = host.getRowFrame()
        return if (LocaleController.isRTL) row.right - start - width else row.left + start
    }

    private fun getToolbarStart(screenX: Float, width: Float): Float {
        val row = host.getRowFrame()
        return if (LocaleController.isRTL) row.right - width - screenX else screenX - row.left
    }

    private fun landToolbarItem(item: MToolbarItem, drop: HomeToolbarEditor.Drop) {
        toolbarLandingAnimator?.cancel()
        val button = getToolbarView(item)
        val isField = item == MToolbarItem.SEARCH
        val width = if (isField) toolbarFieldWidth else SEARCH_HEIGHT.dp.toFloat()
        toolbarReflowStarts[item.ordinal] = getToolbarStart(drop.x - width / 2, width)
        val offset = drop.y - getScreenFrame(searchView).centerY()
        // The field is the line itself, so the line is read once
        val lineY = searchView.translationY
        fun apply(fraction: Float) {
            val scale = drop.scale + (1 - drop.scale) * fraction
            button.scaleX = scale
            button.scaleY = scale
            button.translationY = lineY + offset * (1 - fraction)
        }
        if (!WGlobalStorage.getAreAnimationsActive()) return
        landingToolbarItem = item
        apply(0f)
        toolbarLandingAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            interpolator = CubicBezierInterpolator.EASE_BOTH
            addUpdateListener { apply(it.animatedValue as Float) }
            doOnEnd {
                apply(1f)
                if (landingToolbarItem == item) landingToolbarItem = null
                host.updateToolbar()
            }
            start()
        }
    }

    private fun findToolbarOrder(
        item: MToolbarItem,
        order: List<MToolbarItem>,
        screenX: Float
    ): List<MToolbarItem> {
        val others = order - item
        var bestOrder = order
        var bestDistance = Float.MAX_VALUE
        for (index in 0..others.size) {
            val candidate = others.toMutableList().apply { add(index, item) }
            val fieldWidth = layoutToolbarCandidate(candidate, item)
            val width = if (item == MToolbarItem.SEARCH) fieldWidth else SEARCH_HEIGHT.dp.toFloat()
            val center =
                getToolbarScreenX(toolbarCandidateStarts[item.ordinal], width) + width / 2
            val distance = abs(center - screenX)
            if (distance < bestDistance || (distance == bestDistance && candidate == order)) {
                bestDistance = distance
                bestOrder = candidate
            }
        }
        return bestOrder
    }

    private fun snapshotToolbarReflow() {
        toolbarReflowAnimator?.cancel()
        toolbarReflowAnimator = null
        toolbarStarts.copyInto(toolbarReflowStarts)
        toolbarReflowFieldWidth = toolbarFieldWidth
        toolbarReflowEditGap = getToolbarSlotVisibility()
        toolbarReflowSlotBeforeField = editedToolbarItem?.let(::checkToolbarSlotBeforeField)
        val freePlaceVisibility = getToolbarFreePlaceVisibility()
        toolbarReflowFreePlaceVisibility = freePlaceVisibility
        toolbarReflowFreePlaceStart = toolbarFreePlaceStart.takeIf { freePlaceVisibility > 0f }
        toolbarReflowProgress = 0f
    }

    private fun startToolbarReflow() {
        if (!WGlobalStorage.getAreAnimationsActive()) {
            toolbarReflowProgress = 1f
            host.updateToolbar()
            return
        }
        toolbarReflowAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            interpolator = CubicBezierInterpolator.EASE_BOTH
            addUpdateListener {
                toolbarReflowProgress = it.animatedValue as Float
                host.updateToolbar()
            }
            start()
        }
    }

    private val areSystemAnimatorsEnabled: Boolean
        get() = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || ValueAnimator.areAnimatorsEnabled()

    // Rotating the buttons themselves blanks the glass every frame
    private fun startToolbarShake() {
        stopToolbarShake()
        // E2E runs turn animators off; the looping wiggle stops for them in debug builds
        val isLoopAllowed = !DEBUG_MODE || areSystemAnimatorsEnabled
        if (!WGlobalStorage.getAreAnimationsActive() || !isLoopAllowed) return
        var phase = 0
        for (item in MToolbarItem.entries) {
            val button = getToolbarView(item) as? ViewGroup ?: continue
            if (item == editedToolbarItem || !button.isVisible) continue
            val angle = TOOLBAR_SHAKE_ANGLE * SEARCH_HEIGHT.dp / button.width.coerceAtLeast(1)
            toolbarShakeAnimators += ValueAnimator.ofFloat(
                0f,
                -angle / 2,
                angle / 2,
                -angle / 2,
                angle / 2,
                0f
            ).apply {
                duration = AnimationConstants.SLOW_ANIMATION
                repeatCount = ValueAnimator.INFINITE
                interpolator = LinearInterpolator()
                addUpdateListener { animator ->
                    val rotation = animator.animatedValue as Float
                    button.children.forEach { it.rotation = rotation }
                }
                start()
                currentPlayTime = duration * phase++ / 3
            }
        }
    }

    private fun stopToolbarShake() {
        toolbarShakeAnimators.forEach { it.cancel() }
        toolbarShakeAnimators.clear()
        for (item in MToolbarItem.entries) {
            (getToolbarView(item) as? ViewGroup)?.children?.forEach { it.rotation = 0f }
        }
    }

    private val editorHost = object :
        HomeToolbarEditor.Host,
        HomeToolbarEditor.Surroundings by surroundings {
        override val window: WWindow?
            get() = host.window

        override fun getToolbarFrame(): RectF? {
            if (!searchView.isShown) return null
            val frame = getScreenFrame(searchView)
            val row = host.getRowFrame()
            frame.left = row.left
            frame.right = row.right
            return frame
        }

        override fun getToolbarHoles(): List<RectF> {
            if (!searchView.isShown) return emptyList()
            val views = toolbarBackgroundsSync.views + searchView
            return views.filter { it.isVisible && it.alpha > 0f }.map(::getDrawnScreenFrame)
        }

        override fun getToolbarPlaceHoles(): List<Pair<RectF, Float>> {
            val place = toolbarFreePlace
            if (!searchView.isShown || !place.isVisible || place.alpha <= 0f) return emptyList()
            return listOf(getDrawnScreenFrame(place) to place.alpha)
        }

        override fun beginToolbarEdit(item: MToolbarItem) {
            host.clearSearchFocus()
            snapshotToolbarReflow()
            closingToolbarItem = null
            editedToolbarItem = item
            toolbarEditOrder = toolbarConfiguration.order
            toolbarEditFieldCompact = null
            toolbarEditGap = if (getToolbarView(item).isVisible) 1f else 0f
            // A button lifted off the toolbar starts with its whole room
            toolbarReflowEditGap = toolbarEditGap
            isToolbarRoomKept = toolbarEditGap > 0f && !item.isHideable
            showChrome()
            updateToolbarFreePlace()
            startToolbarReflow()
            startToolbarShake()
        }

        override fun moveToolbarEdit(screenX: Float?, compactFieldEnd: Boolean?): Boolean {
            val item = editedToolbarItem ?: return false
            val order = toolbarEditOrder ?: return false
            val isField = item == MToolbarItem.SEARCH
            val newOrder = when {
                // Away from the toolbar, the actions button's room goes back to its own place, at the end
                screenX == null && item == MToolbarItem.ACTIONS ->
                    keepCompactField(order - item + item, item)

                screenX == null -> order

                isField && compactFieldEnd != null ->
                    MToolbarConfiguration.getCompactFieldOrder(order, compactFieldEnd)

                else -> keepCompactField(findToolbarOrder(item, order, screenX), item)
            }
            val fieldCompact = if (isField && screenX != null) {
                compactFieldEnd != null
            } else {
                toolbarEditFieldCompact
            }
            val gap = if (screenX != null || isToolbarRoomKept) 1f else 0f
            val isSame = newOrder == order && gap == toolbarEditGap
            if (isSame && fieldCompact == toolbarEditFieldCompact) return false
            snapshotToolbarReflow()
            toolbarEditOrder = newOrder
            toolbarEditFieldCompact = fieldCompact
            toolbarEditGap = gap
            updateToolbarFreePlace()
            startToolbarReflow()
            return true
        }

        override fun checkToolbarRoomKept(item: MToolbarItem): Boolean =
            item == editedToolbarItem && isToolbarRoomKept

        override fun checkToolbarHold(item: MToolbarItem): Boolean =
            HomeToolbarLayout.canHold(toolbarConfiguration, item, rowWidth)

        override fun getCompactFieldEnd(): Boolean? {
            val configuration = toolbarConfiguration
            if (!configuration.isSearchCompact) return null
            return configuration.order.firstOrNull(configuration::isShown) == MToolbarItem.SEARCH
        }

        override fun endToolbarEdit(
            result: HomeToolbarEditor.Result,
            drop: HomeToolbarEditor.Drop?,
            isAtStart: Boolean,
            cardIndex: Int
        ) {
            val configuration = WGlobalStorage.getToolbarConfiguration()
            val item = editedToolbarItem ?: run {
                // The avatar dragged along the top bar alone, as on the Agent tab, only changes sides
                if (result == HomeToolbarEditor.Result.TOP) {
                    storeToolbarConfiguration(configuration.copy(isAccountsAtStart = isAtStart))
                }
                return
            }
            val order = toolbarEditOrder ?: toolbarConfiguration.order
            stopToolbarShake()
            val newConfiguration = when (result) {
                HomeToolbarEditor.Result.ADD -> configuration.copy(
                    order = order,
                    isSearchCompact = toolbarEditFieldCompact ?: configuration.isSearchCompact
                ).withShown(item, true)

                HomeToolbarEditor.Result.REMOVE ->
                    configuration.withShown(item, false).withoutCardItem(item)

                HomeToolbarEditor.Result.CANCEL -> configuration

                HomeToolbarEditor.Result.TOP ->
                    configuration.withShown(item, false).copy(isAccountsAtStart = isAtStart)

                HomeToolbarEditor.Result.CARD -> configuration.withCardItem(item, cardIndex)
            }
            snapshotToolbarReflow()
            editedToolbarItem = null
            isToolbarRoomKept = false
            toolbarEditOrder = null
            toolbarEditFieldCompact = null
            // A button that leaves the toolbar closes its room in the shared glass as the others close up
            closingToolbarItem = item.takeIf { !newConfiguration.isShown(it) }
            toolbarEditGap = 0f
            if (drop != null && newConfiguration.isShown(item)) landToolbarItem(item, drop)
            storeToolbarConfiguration(newConfiguration)
            // The row under the card settles into what was stored
            surroundings.setCardRowDrag(null, null)
            showChrome()
            updateToolbarFreePlace()
            startToolbarReflow()
        }

        override fun createToolbarIcon(item: MToolbarItem, scale: Float): View =
            if (item == MToolbarItem.ACCOUNTS) {
                AccountIconView(context, AccountIconView.Usage.ViewItem(14f.dp * scale)).apply {
                    AccountStore.activeAccount?.let { config(it) }
                }
            } else {
                AppCompatImageView(context).apply {
                    setImageResource(getToolbarIconRes(item))
                    setColorFilter(WColor.SecondaryText.color)
                }
            }

        override fun getToolbarIconSize(item: MToolbarItem): Int =
            this@HomeToolbar.getToolbarIconSize(item)

        override fun getToolbarButton(item: MToolbarItem): View = getToolbarView(item)

        override fun getToolbarSlot(item: MToolbarItem): HomeToolbarEditor.ToolbarSlot? {
            val toolbar = getToolbarFrame() ?: return null
            val isField = item == MToolbarItem.SEARCH
            val start = getToolbarSharedPlaceStart()?.takeIf { item == editedToolbarItem }
                ?: toolbarStarts[item.ordinal]
            val frame = getToolbarSlotFrame(
                toolbar,
                start,
                if (isField) toolbarFieldWidth else SEARCH_HEIGHT.dp.toFloat()
            )
            // Where the buttons are making room for it
            val settledFieldWidth = HomeToolbarLayout.layout(
                toolbarOrder,
                rowWidth,
                toolbarVisibility,
                toolbarCandidateStarts,
                getToolbarFreePlace(),
                isFieldCompact = isToolbarFieldCompact
            )
            val settledFrame = getToolbarSlotFrame(
                toolbar,
                toolbarCandidateStarts[item.ordinal],
                if (isField) settledFieldWidth else SEARCH_HEIGHT.dp.toFloat()
            )
            val isBeforeField = checkToolbarSlotBeforeField(item)
            return HomeToolbarEditor.ToolbarSlot(frame, settledFrame, isBeforeField)
        }

        private fun getToolbarSlotFrame(toolbar: RectF, start: Float, width: Float): RectF {
            val left = if (LocaleController.isRTL) {
                toolbar.right - width - start
            } else {
                toolbar.left + start
            }
            return RectF(left, toolbar.top, left + width, toolbar.top + SEARCH_HEIGHT.dp)
        }
    }

    /** Turns the "+" into an "X" as the field takes focus, and back */
    fun onSearchFocusChanged() {
        val fraction = searchView.focusProgress
        actionsButton.contentDescription = LocaleController.getString(
            if (searchEditText.hasFocus()) "Close" else "More actions"
        )
        actionsIcon.rotation = 45f * fraction
        actionsIcon.setColorFilter(WColor.SecondaryText.color)
        host.updateToolbar()
    }

    private fun presentActionsSheet() {
        val window = host.window ?: return
        val homeVC = host.homeVC ?: return
        host.clearSearchFocus()
        val nav = WNavigationController(
            window,
            PresentationConfig(
                style = WNavigationController.PresentationStyle.BottomSheet,
                floatingSheetInset = ACTIONS_SHEET_INSET.dp
            )
        )
        nav.setRoot(
            HomeActionsSheetVC(
                context,
                onAction = { identifier -> homeVC.onHeaderAction(identifier) },
                dragHost = editor
            )
        )
        window.present(
            nav,
            WWindow.PresentAnimation.ExpandFrom(
                actionsButton,
                cornerRadius = SEARCH_HEIGHT.dp / 2f,
                fillColor = WColor.SearchFieldBackground.color
            )
        )
    }

    /** The field and the buttons, which fade while something overlaps the toolbar */
    val views: List<View>
        get() = MToolbarItem.entries.map(::getToolbarView)

    /** The glass under the buttons, which the host's blur keeps in step */
    val glasses: List<WGlassView>
        get() = toolbarBackgroundGlasses

    /** While a button is dragged */
    val isEditing: Boolean
        get() = editedToolbarItem != null

    /** A dragged or settling button keeps its alpha and scale */
    fun checkHeld(view: View): Boolean = view === editedToolbarView || view === landingToolbarView

    /** How far the button at [index] in [buttons] has faded in */
    fun getButtonFade(index: Int): Float = toolbarFades[toolbarHideableItems[index].ordinal]

    private fun getShownConfiguration(configuration: MToolbarConfiguration): MToolbarConfiguration {
        if (accountsButton != null) return configuration
        return configuration.withShown(MToolbarItem.ACCOUNTS, false)
    }

    private fun canStartDrag(): Boolean = !searchEditText.hasFocus() && host.canStartDrag()

    init {
        // A hold on the field lifts it to rearrange the toolbar, as a hold on a button does
        searchView.onHold = { downX, downY ->
            if (canStartDrag()) {
                editor.startToolbarDrag(
                    MToolbarItem.SEARCH,
                    getScreenFrame(searchView),
                    downX = downX,
                    downY = downY
                )
            }
        }
    }

    /** Adds the toolbar to [parent], each piece on its bottom edge at the row's start, on glass over [glassRoot] */
    fun install(parent: ConstraintLayout, glassRoot: ViewGroup) {
        this.parent = parent
        parent.addView(
            searchView,
            ConstraintLayout.LayoutParams(SEARCH_HEIGHT.dp, SEARCH_HEIGHT.dp)
        )
        searchGlass = WGlassView.attachTo(
            searchView,
            24f.dp,
            GlassProviders.pill(WColor.SearchFieldBackground),
            root = glassRoot
        )
        for (background in toolbarBackgroundsSync.views) {
            background.id = View.generateViewId()
            background.visibility = View.GONE
            parent.addView(
                background,
                ConstraintLayout.LayoutParams(SEARCH_HEIGHT.dp, SEARCH_HEIGHT.dp)
            )
            toolbarBackgroundGlasses += WGlassView.attachTo(
                background,
                SEARCH_HEIGHT.dp / 2f,
                GlassProviders.pill(WColor.SearchFieldBackground),
                root = glassRoot
            )
        }
        // On the backgrounds, under the buttons
        toolbarFreePlace.id = View.generateViewId()
        parent.addView(
            toolbarFreePlace,
            ConstraintLayout.LayoutParams(SEARCH_HEIGHT.dp, SEARCH_HEIGHT.dp)
        )
        for (item in toolbarButtonItems) {
            parent.addView(
                getToolbarView(item),
                ConstraintLayout.LayoutParams(SEARCH_HEIGHT.dp, SEARCH_HEIGHT.dp)
            )
        }
        parent.viewTreeObserver.addOnPreDrawListener(toolbarBackgroundsListener)
        parent.setConstraints {
            for (item in MToolbarItem.entries) toBottom(getToolbarView(item))
            toBottom(toolbarFreePlace)
            anchorToRowStart()
            // Synced in absolute x, so anchored left
            for (background in toolbarBackgroundsSync.views) {
                toLeft(background)
                toBottom(background)
            }
        }
    }

    private fun WConstraintSet.anchorToRowStart() {
        val inset = host.rowStartInset
        for (item in MToolbarItem.entries) toStartPx(getToolbarView(item), inset)
        toStartPx(toolbarFreePlace, inset)
    }

    /** The side gutters moved both ends of the row */
    fun onSideGuttersChanged() {
        parent?.setConstraints { anchorToRowStart() }
        showChrome()
    }

    /** Puts the toolbar's pieces on its line, [translationY] from their bottom edge */
    fun setLine(translationY: Float) {
        searchView.translationY = translationY
        actionsButton.translationY = translationY
        buttons.forEach { it.translationY = translationY }
    }

    /** Brings the toolbar over what its parent shows, in its own order */
    fun bringToFront() {
        searchGlass?.bringToFront()
        searchView.bringToFront()
        toolbarBackgroundsSync.views.forEachIndexed { index, background ->
            toolbarBackgroundGlasses.getOrNull(index)?.bringToFront()
            background.bringToFront()
        }
        toolbarFreePlace.bringToFront()
        for (item in toolbarButtonItems) getToolbarView(item).bringToFront()
    }

    /** Takes the stored arrangement, which a drop or the settings changed */
    fun onSettingsChanged() {
        // A drop saves settings too; its settle continues
        if (editor.isDragging) editor.cancel()
        toolbarConfiguration = getShownConfiguration(WGlobalStorage.getToolbarConfiguration())
        showChrome()
    }

    fun updateTheme() {
        onSearchFocusChanged()
        toolbarBackgroundGlasses.forEach { it.updateTheme() }
        toolbarFreePlace.updateTheme()
        actionsButtonRipple.rippleColor = WColor.BackgroundRipple.color
        toolbarScanRipple.rippleColor = WColor.BackgroundRipple.color
        toolbarScanIcon.setColorFilter(WColor.SecondaryText.color)
        toolbarActionIcons.forEach { it.setColorFilter(WColor.SecondaryText.color) }
        toolbarActionItemButtons.values.forEach {
            (it.foreground as? WRippleDrawable)?.rippleColor = WColor.BackgroundRipple.color
        }
    }

    fun destroy() {
        editor.cancel()
        parent?.viewTreeObserver?.removeOnPreDrawListener(toolbarBackgroundsListener)
    }

    /** Shows the field and the buttons while the host shows the toolbar; the dragged one leaves its place to its ring */
    fun showChrome() {
        updateFittingItems()
        val shouldShow = host.isShown
        // The dragged field leaves its place to the dashed one
        searchView.alpha = if (editedToolbarItem == MToolbarItem.SEARCH) 0f else 1f
        searchView.isVisible = shouldShow
        actionsButton.alpha = if (editedToolbarItem == MToolbarItem.ACTIONS) 0f else 1f
        actionsButton.isVisible = shouldShow
        for (item in toolbarHideableItems) {
            val button = getToolbarView(item)
            if (item == editedToolbarItem) {
                button.alpha = 0f
                button.isInvisible = true
                continue
            }
            button.alpha = 1f
            button.isVisible = shouldShow && (isToolbarItemShown(item) || item in toolbarFadingOut)
        }
        host.updateToolbar()
        host.onButtonsChanged()
    }

    companion object {
        private const val SEARCH_HEIGHT = HomeToolbarLayout.HEIGHT
        private const val ACTIONS_ICON_SIZE = 18
        internal const val AVATAR_ICON_SIZE = 40
        private const val TOOLBAR_ACTION_ICON_SIZE = 24
        private const val TOOLBAR_SHAKE_ANGLE = 4f

        /** How far the free place, and the ring's place on the toolbar, stand in from their button's room */
        const val TOOLBAR_PLACE_INSET = 5

        private const val ACTIONS_SHEET_INSET = 8

        internal fun getScreenFrame(view: View): RectF {
            val location = IntArray(2)
            view.getLocationOnScreen(location)
            return RectF(
                location[0].toFloat(),
                location[1].toFloat(),
                location[0] + view.width.toFloat(),
                location[1] + view.height.toFloat()
            )
        }
    }
}
