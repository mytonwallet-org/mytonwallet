package io.mywallet.app_air.uisettings.viewControllers.appearance.views.toolbar

import android.animation.ObjectAnimator
import android.animation.PropertyValuesHolder
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Paint
import android.os.Build
import android.os.SystemClock
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewOutlineProvider
import android.view.ViewTreeObserver
import android.view.animation.LinearInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.appcompat.widget.AppCompatImageView
import androidx.core.animation.doOnEnd
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.core.view.isInvisible
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.commonViews.AccountIconView
import io.mywallet.app_air.uicomponents.commonViews.HomeCardPlaceholderView
import io.mywallet.app_air.uicomponents.commonViews.cells.HeaderCell
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.glass.GlassProviders
import io.mywallet.app_air.uicomponents.glass.WGlassView
import io.mywallet.app_air.uicomponents.helpers.AppTabsArrangement
import io.mywallet.app_air.uicomponents.helpers.CubicBezierInterpolator
import io.mywallet.app_air.uicomponents.helpers.HapticType
import io.mywallet.app_air.uicomponents.helpers.Haptics
import io.mywallet.app_air.uicomponents.helpers.HomeActionTiles
import io.mywallet.app_air.uicomponents.helpers.HomeToolbarActions
import io.mywallet.app_air.uicomponents.helpers.HomeToolbarBackgrounds
import io.mywallet.app_air.uicomponents.helpers.HomeToolbarLayout
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WFrameLayout
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.frameAsPath
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MToolbarConfiguration
import io.mywallet.app_air.walletcontext.models.MToolbarItem
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.app_air.walletcore.models.MAccount
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The home screen's places for buttons: the top bar with its tabs, the actions under the wallet card and the toolbar,
 * each under its caption, above the actions that stand in none of them. A tap on a button offers its other places,
 * its badge takes it away, and a held button drags to any place.
 */
class AppearanceToolbarPreviewView(context: Context) :
    WView(context),
    WThemedView {

    private companion object {
        const val AVATAR_ICON_SIZE = 40
        const val ICON_SIZE = 24
        const val PLUS_ICON_SIZE = 18
        const val SEARCH_ICON_SIZE = 22
        const val SEARCH_PADDING = 14
        const val SEARCH_HINT_MARGIN = 6

        /** The icon of a field that is a circle grows by this much to fill it, as on home */
        const val SEARCH_CIRCLE_ICON_SCALE = 1.2f
        const val HIDDEN_SCALE = 0.6f

        /** A copy let go off every place shrinks by this much as it fades */
        const val DISMISSED_SCALE = 0.8f

        /** How far something coming or going must show to count as shown, such as for a tap */
        const val SHOWN_THRESHOLD = 0.5f
        const val LIFT_SCALE = 1.12f
        const val SHAKE_ANGLE = 2f

        /** A button under the card swings as a whole with its title, so it swings less */
        const val CARD_SHAKE_FACTOR = 0.6f
        const val TOP_BAR_HEIGHT = 44
        const val TOP_BAR_SPACING = 10
        const val TOP_AVATAR_ICON_SIZE = 36
        const val TAB_WIDTH = 84
        const val TAB_INSET = 4
        const val TAB_SELECTION_INSET = 4
        const val TABS_LIFT_SCALE = 1.04f
        const val RESET_PADDING = 12
        const val RESET_GONE_SPACING = 12

        const val ROW_INSET = 12f
        const val TITLE_SPACING = 4f
        const val CAPTION_SPACING = 6f
        const val PLACE_SPACING = 14f
        const val CARD_ROW_HEIGHT = 68
        const val CARD_CIRCLE_TOP = 6
        const val CARD_CIRCLE_SIZE = 40
        const val CARD_ICON_SIZE = 26
        const val CARD_GAP = 11
        const val CARD_MAX_WIDTH = 84

        /** The width fewer buttons grow up to, as in other rows of buttons */
        const val CARD_PREFERRED_WIDTH = 100
        const val TILE_SIZE = 52
        const val TILE_ICON_SIZE = 30

        /**
         * The menus' glyphs stand centred where the menu's own 30 dp ones do, with a subtitle or
         * without it, and the toolbar's ones keep their own size and weight next to the arrows
         */
        const val MENU_ICON_SIZE = 30
        const val MENU_ICON_START = 16
        const val TILE_ROW_HEIGHT = 80
        const val TILE_ROW_GAP = 14
        const val TRAY_COLUMNS = 4
        const val BADGE_SIZE = 22

        /** How far a badge's centre stands in from the corner of the circle it sits on */
        const val BADGE_INSET = 4

        /** How far a place on a shared background stands in from its button's room, clear of the edge */
        const val PLACE_INSET_ON_GLASS = 5

        /**
         * How far past an end of the toolbar the field is pushed, with the finger how near that end, to turn into a
         * circle there
         */
        const val COMPACT_FIELD_PUSH = 16
        const val COMPACT_FIELD_ENTER_DISTANCE = 40

        /**
         * How far from the toolbar's end the finger takes the circle to turn back into a field, farther than it comes
         * in so that the shape does not flicker at the edge
         */
        const val COMPACT_FIELD_EXIT_DISTANCE = 72
        const val CENTERING_DURATION = 250L
        const val LABEL_HEIGHT = 16
        const val ZONE_MARGIN = 20
    }

    /** The arrangement changed and is stored */
    var onChanged: (() -> Unit)? = null

    /**
     * Shows the bottom bar alone, for the tablet layout, which has no top bar and keeps its own row under the card:
     * the actions under the phone's card wait in the tray, and the avatar stays off the bar
     */
    var isBarOnly = false
        set(value) {
            if (field == value) return
            field = value
            // Laid out in this mode as it attaches
            if (!configured) return
            applyBarOnly()
            update(animated = false)
        }

    private val titleLabel = HeaderCell(context).apply {
        configure(
            LocaleController.getString("Toolbars and Buttons"),
            titleColor = WColor.Tint,
            HeaderCell.TopRounding.NORMAL
        )
    }

    private val captions = listOf("Top Bar", "Under the Card", "Bottom Bar").map { key ->
        WLabel(context).apply {
            setStyle(13f)
            isSingleLine = true
            text = LocaleController.getString(key)
        }
    }

    // MARK: Toolbar

    private val searchIcon = AppCompatImageView(context).apply {
        setImageResource(io.mywallet.app_air.icons.R.drawable.ic_search_22)
    }

    private val searchHintLabel = WLabel(context).apply {
        setStyle(16f)
        isSingleLine = true
        text = LocaleController.getString("Search or Ask")
        setTextColor(WColor.SecondaryText)
    }

    private val searchPill = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPaddingRelative(SEARCH_PADDING.dp, 0, SEARCH_PADDING.dp, 0)
        addView(searchIcon, LinearLayout.LayoutParams(SEARCH_ICON_SIZE.dp, SEARCH_ICON_SIZE.dp))
        addView(
            searchHintLabel,
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = SEARCH_HINT_MARGIN.dp
            }
        )
    }

    private val accountIconView = AccountIconView(context, AccountIconView.Usage.ViewItem(14f.dp))
    private val accountsCircle = WFrameLayout(context).apply {
        addView(
            accountIconView,
            FrameLayout.LayoutParams(AVATAR_ICON_SIZE.dp, AVATAR_ICON_SIZE.dp, Gravity.CENTER)
        )
    }

    private val plusIcon = AppCompatImageView(context).apply {
        setImageResource(io.mywallet.app_air.icons.R.drawable.ic_toolbar_plus)
    }
    private val plusCircle = WFrameLayout(context).apply {
        addView(
            plusIcon,
            FrameLayout.LayoutParams(PLUS_ICON_SIZE.dp, PLUS_ICON_SIZE.dp, Gravity.CENTER)
        )
    }

    private val actionIcons = mutableListOf<AppCompatImageView>()
    private val actionCircles = MToolbarItem.ACTION_ITEMS.associateWith { item ->
        val icon = AppCompatImageView(context).apply {
            setImageResource(HomeToolbarActions.getToolbarIconRes(item))
        }
        actionIcons += icon
        WFrameLayout(context).apply {
            addView(icon, FrameLayout.LayoutParams(ICON_SIZE.dp, ICON_SIZE.dp, Gravity.CENTER))
        }
    }

    private val toolbarBadges = MToolbarItem.ACTION_ITEMS.associateWith { item ->
        BadgeView(context, isPlus = false).apply {
            setOnClickListener { commit(configuration.withShown(item, false)) }
        }
    }

    /** The free place where an added button would go, while another button fits */
    private val toolbarPlace = HomeCardPlaceholderView(
        context,
        circleSize = HomeToolbarLayout.HEIGHT.dp,
        circleTop = 0,
        labelSize = 0f,
        noLabel = true
    ).apply { alpha = 0f }

    /** The dragged button's place on the toolbar, ringed */
    private val toolbarSlotPlace = HomeCardPlaceholderView(
        context,
        circleSize = HomeToolbarLayout.HEIGHT.dp,
        circleTop = 0,
        labelSize = 0f,
        noLabel = true
    ).apply {
        alpha = 0f
    }

    /** The dragged field's place on the toolbar */
    private val fieldSlotPlace = HomeCardPlaceholderView(
        context,
        circleSize = HomeToolbarLayout.HEIGHT.dp,
        circleTop = 0,
        labelSize = 0f,
        noLabel = true,
        noPlus = true
    ).apply {
        alpha = 0f
        isWide = true
    }

    private val backgroundsSync = HomeToolbarBackgrounds(context, ::getItemView, toolbarPlace)
    private val backgroundsListener = ViewTreeObserver.OnPreDrawListener {
        // The dragged button keeps its room as far as the toolbar opens it
        val slotItem = drag?.item
        backgroundsSync.sync(
            order,
            freePlaceIndex = toolbarPlaceIndex,
            slotItem = slotItem,
            slotVisibility = slotItem?.let(visibility) ?: 0f
        )
        // A place on a shared background keeps clear of its edge
        toolbarPlace.circleInset = PLACE_INSET_ON_GLASS.dp * backgroundsSync.getFreePlaceMerge()
        toolbarSlotPlace.circleInset = PLACE_INSET_ON_GLASS.dp * backgroundsSync.getSlotMerge()
        true
    }

    private val toolbarRow = object : WFrameLayout(context) {
        override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
            super.onSizeChanged(w, h, oldw, oldh)
            // The width decides which buttons fit
            post {
                animateToolbarVisibility(animated = false)
                updateAccessibility()
            }
        }

        // The row speaks for its buttons, with actions that move them (`updateAccessibility`)
        override fun addChildrenForAccessibility(outChildren: ArrayList<View>) {}
    }.apply {
        id = generateViewId()
        clipChildren = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        // Anchored left; RTL mirrors the offsets
        val gravity = Gravity.TOP or Gravity.LEFT
        val height = HomeToolbarLayout.HEIGHT.dp
        for (background in backgroundsSync.views) {
            background.visibility = GONE
            addView(background, FrameLayout.LayoutParams(height, height, gravity))
        }
        // The places stand on the backgrounds, under the field and the buttons
        addView(toolbarPlace, FrameLayout.LayoutParams(height, height, gravity))
        addView(toolbarSlotPlace, FrameLayout.LayoutParams(height, height, gravity))
        addView(fieldSlotPlace, FrameLayout.LayoutParams(0, height, gravity))
        for (item in MToolbarItem.entries) {
            val width = if (item == MToolbarItem.SEARCH) 0 else height
            addView(getItemView(item), FrameLayout.LayoutParams(width, height, gravity))
        }
        for (badge in toolbarBadges.values) {
            addView(badge, FrameLayout.LayoutParams(BADGE_SIZE.dp, BADGE_SIZE.dp, gravity))
        }
    }

    // MARK: Top bar

    // The top bar as a still picture: the tabs the app shows, which share the bar while they fit and run off the far
    // end otherwise, as the real ones scroll, and the profile on its side while it is off the toolbar
    private var tabLabels = emptyList<WLabel>()
    private val tabSelection = View(context)
    private val tabsPill = WFrameLayout(context).apply {
        addView(
            tabSelection,
            FrameLayout.LayoutParams(
                TAB_WIDTH.dp,
                (TOP_BAR_HEIGHT - 2 * TAB_SELECTION_INSET).dp,
                Gravity.CENTER_VERTICAL or Gravity.LEFT
            )
        )
    }
    private val topAccountIconView =
        AccountIconView(context, AccountIconView.Usage.ViewItem(14f.dp))
    private val topAccountCircle = WFrameLayout(context).apply {
        addView(
            topAccountIconView,
            FrameLayout.LayoutParams(
                TOP_AVATAR_ICON_SIZE.dp,
                TOP_AVATAR_ICON_SIZE.dp,
                Gravity.CENTER
            )
        )
    }

    /** While the tabs are held, the ringed place they go down to */
    private val tabsPlace = HomeCardPlaceholderView(
        context,
        circleSize = TOP_BAR_HEIGHT.dp,
        circleTop = 0,
        labelSize = 0f,
        noLabel = true,
        noPlus = true
    ).apply {
        alpha = 0f
        isWide = true
    }

    /** The profile's free place on the top bar while it is on the toolbar, or where it would drop while dragged */
    private val topPlace = HomeCardPlaceholderView(
        context,
        circleSize = TOP_BAR_HEIGHT.dp,
        circleTop = 0,
        labelSize = 0f,
        noLabel = true
    ).apply { alpha = 0f }

    private val topRow = object : WFrameLayout(context) {
        override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
            super.onSizeChanged(w, h, oldw, oldh)
            post { applyTopLayout() }
        }

        override fun addChildrenForAccessibility(outChildren: ArrayList<View>) {}
    }.apply {
        id = generateViewId()
        clipChildren = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        val gravity = Gravity.TOP or Gravity.LEFT
        addView(tabsPlace, FrameLayout.LayoutParams(0, TOP_BAR_HEIGHT.dp, gravity))
        addView(tabsPill, FrameLayout.LayoutParams(0, TOP_BAR_HEIGHT.dp, gravity))
        addView(
            topAccountCircle,
            FrameLayout.LayoutParams(TOP_BAR_HEIGHT.dp, TOP_BAR_HEIGHT.dp, gravity)
        )
        addView(topPlace, FrameLayout.LayoutParams(TOP_BAR_HEIGHT.dp, TOP_BAR_HEIGHT.dp, gravity))
    }

    // MARK: Under the card

    private val cardButtons = MToolbarItem.ACTION_ITEMS.associateWith { CardButton(context, it) }
    private val cardPlaceholder = HomeCardPlaceholderView(
        context,
        circleSize = CARD_CIRCLE_SIZE.dp,
        circleTop = CARD_CIRCLE_TOP.dp,
        labelSize = 12f
    )
    private val cardRow = object : WFrameLayout(context) {
        override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
            super.onSizeChanged(w, h, oldw, oldh)
            post { layoutCardRow(animated = false) }
        }

        override fun addChildrenForAccessibility(outChildren: ArrayList<View>) {}
    }.apply {
        id = generateViewId()
        clipChildren = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        val gravity = Gravity.TOP or Gravity.LEFT
        cardButtons.values.forEach {
            it.alpha = 0f
            addView(it, FrameLayout.LayoutParams(0, CARD_ROW_HEIGHT.dp, gravity))
        }
        cardPlaceholder.alpha = 0f
        addView(cardPlaceholder, FrameLayout.LayoutParams(0, CARD_ROW_HEIGHT.dp, gravity))
    }

    // MARK: Not added

    /** Puts the buttons, the toolbar and the tabs back as the app has them, while they differ from that */
    private val resetLabel = WLabel(context).apply {
        setStyle(16f)
        isSingleLine = true
        text = LocaleController.getString("Reset")
        setPadding(0, RESET_PADDING.dp, 0, RESET_PADDING.dp)
        setOnClickListener {
            Haptics.play(this, HapticType.LIGHT_TAP)
            AppTabsArrangement.arranger?.resetTabs()
            commit(MToolbarConfiguration.DEFAULT)
        }
    }
    private val trayTitle = WLabel(context).apply {
        setStyle(16f, WFont.Medium)
        isSingleLine = true
        text = LocaleController.getString("Not Added")
    }
    private val trayTiles = MToolbarItem.ACTION_ITEMS.associateWith { TrayTile(context, it) }

    /** The tray's free place for a dragged action, ringed where a drop would leave it */
    private val trayPlace = HomeCardPlaceholderView(
        context,
        circleSize = TILE_SIZE.dp,
        circleTop = 0,
        labelSize = 0f,
        noLabel = true,
        noPlus = true
    ).apply { alpha = 0f }
    private val tray = object : WFrameLayout(context) {
        override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
            super.onSizeChanged(w, h, oldw, oldh)
            post { layoutTray(animated = false) }
        }
    }.apply {
        id = generateViewId()
        clipChildren = false
        val gravity = Gravity.TOP or Gravity.LEFT
        trayTiles.values.forEach {
            it.alpha = 0f
            addView(it, FrameLayout.LayoutParams(0, TILE_ROW_HEIGHT.dp, gravity))
        }
        addView(trayPlace, FrameLayout.LayoutParams(0, TILE_SIZE.dp, gravity))
    }

    private val glassViews = (
        listOf<View>(searchPill, tabsPill, topAccountCircle) + backgroundsSync.views
        ).associateWith {
        WGlassView.attachTo(
            it,
            HomeToolbarLayout.HEIGHT.dp / 2f,
            GlassProviders.pill(WColor.SearchFieldBackground),
            root = null
        )
    }

    /** The buttons under the card stand on the same glass as the bars */
    private val cardGlassViews = cardButtons.values.map {
        WGlassView.attachTo(
            it.circle,
            CARD_CIRCLE_SIZE.dp / 2f,
            GlassProviders.pill(WColor.SearchFieldBackground),
            root = null
        )
    }

    // MARK: State

    private var configuration = getShownConfiguration(WGlobalStorage.getToolbarConfiguration())
    private var order = configuration.order

    private var topStartRoom = getTopRoom(isAtStart = true)
    private var topEndRoom = getTopRoom(isAtStart = false)
    private var topAvatarShown = getTopAvatarShown()
    private var topAnimator: ValueAnimator? = null

    private val shownProgress = FloatArray(MToolbarItem.entries.size) {
        getShownProgress(MToolbarItem.entries[it])
    }

    /** How far the toolbar has made room for its free place, from 0 to 1 */
    private var toolbarPlaceProgress = 0f

    /** Where the free place stands among the toolbar's items while it shows */
    private var toolbarPlaceIndex: Int? = null

    /** Whether the dragged button's place stands before the field, the side it last showed on */
    private var isSlotBeforeField: Boolean? = null

    /** A place that changed sides comes up where it is going rather than cross the field */
    private var isSlotJumping = false
    private var slotAnimator: ValueAnimator? = null
    private var visibilityAnimator: ValueAnimator? = null
    private val visibility: (MToolbarItem) -> Float = { item ->
        if (item.isHideable) shownProgress[item.ordinal] else 1f
    }

    private val shownStarts = FloatArray(MToolbarItem.entries.size)
    private var shownFieldWidth = 0f
    private val targetStarts = FloatArray(MToolbarItem.entries.size)
    private val candidateStarts = FloatArray(MToolbarItem.entries.size)

    private val reflowFromStarts = FloatArray(MToolbarItem.entries.size)
    private var reflowFromFieldWidth = 0f
    private var reflowProgress = 1f
    private var reflowAnimator: ValueAnimator? = null

    private val shakeAnimators = mutableListOf<ObjectAnimator>()

    /** Where a held button stands, and what a tap on it means */
    private sealed class Target {
        abstract val item: MToolbarItem

        data class Card(override val item: MToolbarItem) : Target()
        data class Toolbar(override val item: MToolbarItem) : Target()
        data class Tray(override val item: MToolbarItem) : Target()
        data object TopAvatar : Target() {
            override val item = MToolbarItem.ACCOUNTS
        }
    }

    /** Where a drop would leave the dragged button */
    private enum class Place { TOP, CARD, TOOLBAR, TRAY, NONE }

    /** A free place, whose tap offers what can stand there */
    private enum class FreePlace { TOP, CARD, TOOLBAR }

    private class Drag(val target: Target) {
        val item = target.item
        var place = Place.NONE
        var cardIndex: Int? = null
        var isTopAtStart = false
        var offsetX = 0f
        var offsetY = 0f

        /**
         * The end of the toolbar where the dragged field stands as a circle, `true` for its start; null while it is a
         * field among the buttons
         */
        var compactFieldEnd: Boolean? = null

        /** When the finger began to carry the copy by its middle, and by how much it held it off the middle then */
        var centeringStart = 0L
        var centeringOffsetX = 0f
        var centeringOffsetY = 0f
    }

    /** The toolbar's field is a circle at one of its ends, as stored or as the dragged field would drop */
    private val isFieldCompact: Boolean
        get() {
            val drag = drag
            if (drag?.item == MToolbarItem.SEARCH) return drag.compactFieldEnd != null
            return configuration.isSearchCompact
        }

    private var account: MAccount? = null
    private var pressed: Target? = null
    private var pressedPlace: FreePlace? = null
    private var drag: Drag? = null
    private var ghost: Ghost? = null

    /** The button a dropped copy is landing on, which stays out of sight until it has */
    private var landingItem: MToolbarItem? = null
    private var downX = 0f
    private var downY = 0f
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private val startDrag = Runnable { beginDrag() }

    /** The tabs are under the finger: a tap opens their menu, and a hold lifts them */
    private var isTabsPressed = false

    /** Where the finger began holding the tabs, and where the tabs stood then; null while they are not held */
    private var tabsDragX: Float? = null
    private var tabsDragY = 0f
    private var tabsDragStartLeft = 0f

    /** Where the held tabs stand, under the finger */
    private var tabsDragLeft: Float? = null

    /** How far the put-down tabs still are from their place, on their way there */
    private var tabsDragOffset = 0f

    /** The end of the top bar the profile goes to as the held tabs move to the other one */
    private var isTabsDragAccountAtStart: Boolean? = null
    private val startTabsDrag = Runnable { beginTabsDrag() }

    override fun setupViews() {
        super.setupViews()

        clipChildren = false
        addView(titleLabel)
        captions.forEach { addView(it, LayoutParams(0, LayoutParams.WRAP_CONTENT)) }
        addView(topRow, LayoutParams(0, TOP_BAR_HEIGHT.dp))
        addView(cardRow, LayoutParams(0, CARD_ROW_HEIGHT.dp))
        addView(toolbarRow, LayoutParams(0, HomeToolbarLayout.HEIGHT.dp))
        addView(trayTitle, LayoutParams(0, LayoutParams.WRAP_CONTENT))
        addView(tray, LayoutParams(0, getTrayHeight()))
        addView(resetLabel, LayoutParams(0, LayoutParams.WRAP_CONTENT))

        val (topCaption, cardCaption, toolbarCaption) = captions
        setConstraints {
            toTop(titleLabel)
            toStart(titleLabel)
            topToBottom(topCaption, titleLabel, TITLE_SPACING)
            toCenterX(topCaption, ROW_INSET + 4)
            topToBottom(topRow, topCaption, CAPTION_SPACING)
            toCenterX(topRow, ROW_INSET)
            topToBottom(cardCaption, topRow, PLACE_SPACING)
            toCenterX(cardCaption, ROW_INSET + 4)
            topToBottom(cardRow, cardCaption, CAPTION_SPACING - CARD_CIRCLE_TOP)
            toCenterX(cardRow, ROW_INSET)
            topToBottom(toolbarCaption, cardRow, PLACE_SPACING)
            toCenterX(toolbarCaption, ROW_INSET + 4)
            topToBottom(toolbarRow, toolbarCaption, CAPTION_SPACING)
            toCenterX(toolbarRow, ROW_INSET)
            topToBottom(trayTitle, toolbarRow, 24f)
            toCenterX(trayTitle, 20f)
            topToBottom(tray, trayTitle, 12f)
            toCenterX(tray, ROW_INSET)
            topToBottom(resetLabel, tray)
            toCenterX(resetLabel, 20f)
            toBottom(resetLabel)
        }
        if (isBarOnly) {
            applyBarOnly()
            // The arrangement was read before this mode was set
            update(animated = false)
        }
        updateResetRow()

        updateTheme()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        toolbarRow.viewTreeObserver.addOnPreDrawListener(backgroundsListener)
        updateTabTitles()
    }

    private fun updateResetRow() {
        val areTabsCustomized = AppTabsArrangement.arranger?.areTabsCustomized == true
        val isShown = WGlobalStorage.getToolbarConfiguration() != MToolbarConfiguration.DEFAULT ||
            areTabsCustomized
        resetLabel.isVisible = isShown
        setPadding(paddingLeft, paddingTop, paddingRight, if (isShown) 0 else RESET_GONE_SPACING.dp)
    }

    /** Shows the tabs the app shows now, and whether resetting has them to restore */
    fun updateTabs() {
        updateTabTitles()
        updateResetRow()
    }

    /** Shows the titles of the tabs the app shows, in order */
    private fun updateTabTitles() {
        val titles = AppTabsArrangement.arranger?.shownTabTitles ?: return
        if (titles == tabLabels.map { it.text.toString() }) return
        tabLabels.forEach { tabsPill.removeView(it) }
        tabLabels = titles.mapIndexed { index, title ->
            WLabel(context).apply {
                setStyle(15f, WFont.Medium)
                gravity = Gravity.CENTER
                isSingleLine = true
                text = title
                setTextColor(if (index == 0) WColor.Tint.color else WColor.SecondaryText.color)
                tabsPill.addView(
                    this,
                    FrameLayout.LayoutParams(
                        TAB_WIDTH.dp,
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        Gravity.LEFT
                    )
                )
            }
        }
        applyTopLayout()
    }

    override fun onDetachedFromWindow() {
        toolbarRow.viewTreeObserver.removeOnPreDrawListener(backgroundsListener)
        cancelPress()
        finishDrag(animated = false)
        super.onDetachedFromWindow()
    }

    fun configure(account: MAccount?) {
        this.account = account
        account?.let {
            accountIconView.config(it)
            topAccountIconView.config(it)
        }
    }

    /** Shows the stored arrangement */
    fun update(animated: Boolean) {
        if (drag != null) return
        configuration = getShownConfiguration(WGlobalStorage.getToolbarConfiguration())
        updateTabTitles()
        updateResetRow()
        val isAnimated = animated && isAttachedToWindow && WGlobalStorage.getAreAnimationsActive()
        updateTopBar(isAnimated)
        if (configuration.order != order) {
            snapshotReflow()
            order = configuration.order
            if (isAnimated) startReflow() else reflowProgress = 1f
        }
        animateToolbarVisibility(isAnimated)
        layoutCardRow(isAnimated)
        layoutTray(isAnimated)
        updateAccessibility()
    }

    /** The arrangement as shown: the bar alone keeps the actions under the card in the tray, and has no avatar */
    private fun getShownConfiguration(stored: MToolbarConfiguration): MToolbarConfiguration =
        if (isBarOnly) {
            stored.withShown(
                MToolbarItem.ACCOUNTS,
                false
            ).copy(cardItems = emptyList())
        } else {
            stored
        }

    /** [shown], an arrangement as shown, with what the bar alone leaves out kept as stored */
    private fun getStoredConfiguration(shown: MToolbarConfiguration): MToolbarConfiguration {
        if (!isBarOnly || shown == MToolbarConfiguration.DEFAULT) return shown
        val stored = WGlobalStorage.getToolbarConfiguration()
        return shown.copy(cardItems = stored.cardItems.filter { !shown.isShown(it) })
            .withShown(MToolbarItem.ACCOUNTS, stored.isShown(MToolbarItem.ACCOUNTS))
    }

    private fun applyBarOnly() {
        val (topCaption, cardCaption, toolbarCaption) = captions
        listOf(topCaption, topRow, cardCaption, cardRow).forEach { it.isVisible = !isBarOnly }
        setConstraints {
            if (isBarOnly) {
                topToBottom(toolbarCaption, titleLabel, TITLE_SPACING)
            } else {
                topToBottom(toolbarCaption, cardRow, PLACE_SPACING)
            }
        }
    }

    private fun commit(shownConfiguration: MToolbarConfiguration) {
        val newConfiguration = getStoredConfiguration(shownConfiguration)
        if (newConfiguration == WGlobalStorage.getToolbarConfiguration()) {
            update(animated = true)
            return
        }
        WGlobalStorage.setToolbarConfiguration(newConfiguration)
        update(animated = true)
        onChanged?.invoke()
    }

    // MARK: - Top bar

    private fun updateTopBar(animated: Boolean) {
        topAnimator?.cancel()
        topAnimator = null
        val toStart = getTopRoom(isAtStart = true)
        val toEnd = getTopRoom(isAtStart = false)
        val toShown = getTopAvatarShown()
        if (!animated) {
            topStartRoom = toStart
            topEndRoom = toEnd
            topAvatarShown = toShown
            applyTopLayout()
            return
        }
        val fromStart = topStartRoom
        val fromEnd = topEndRoom
        val fromShown = topAvatarShown
        topAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            interpolator = CubicBezierInterpolator.EASE_BOTH
            addUpdateListener {
                val fraction = it.animatedValue as Float
                topStartRoom = fromStart + (toStart - fromStart) * fraction
                topEndRoom = fromEnd + (toEnd - fromEnd) * fraction
                topAvatarShown = fromShown + (toShown - fromShown) * fraction
                applyTopLayout()
            }
            start()
        }
    }

    /** 1 at the end of the top bar where the tabs leave room for the profile or its free place */
    private fun getTopRoom(isAtStart: Boolean): Float =
        if (getTopPlaceSide() == isAtStart) 1f else 0f

    /**
     * The end of the top bar kept for the profile: its side, or while it is dragged the end a drop would leave it,
     * the one it left while that is the toolbar. Only the profile stands on the top bar, so its free place and room
     * step aside while anything else is dragged: null.
     */
    private fun getTopPlaceSide(): Boolean? {
        val drag = drag
        val isOnToolbar = configuration.isShown(MToolbarItem.ACCOUNTS)
        val side = isTabsDragAccountAtStart ?: configuration.isAccountsAtStart
        // As the toolbar's, the top bar's free place stands at the trailing end
        return when {
            drag?.item == MToolbarItem.ACCOUNTS && drag.place == Place.TOP -> drag.isTopAtStart
            drag?.item == MToolbarItem.ACCOUNTS -> if (isOnToolbar) false else side
            !isOnToolbar -> side
            drag == null -> false
            else -> null
        }
    }

    private fun getTopAvatarShown(): Float {
        if (drag?.item == MToolbarItem.ACCOUNTS) return 0f
        return if (configuration.isShown(MToolbarItem.ACCOUNTS)) 0f else 1f
    }

    private fun applyTopLayout() {
        val width = topRow.width
        if (width == 0) return
        val isRtl = LocaleController.isRTL
        val reserve = (TOP_BAR_HEIGHT + TOP_BAR_SPACING).dp
        val leftRoom = if (isRtl) topEndRoom else topStartRoom
        val rightRoom = if (isRtl) topStartRoom else topEndRoom
        val tabsWidth = (width - reserve * (leftRoom + rightRoom)).roundToInt()
        tabsPill.translationX = reserve * leftRoom
        if (tabsPill.layoutParams.width != tabsWidth) {
            tabsPill.updateLayoutParams { this.width = tabsWidth }
        }
        tabsPlace.translationX = tabsPill.translationX
        if (tabsPlace.layoutParams.width != tabsWidth) {
            tabsPlace.updateLayoutParams { this.width = tabsWidth }
        }
        val room = tabsWidth - 2 * TAB_INSET.dp
        val count = tabLabels.size
        val tabWidth = if (count > 0 && count * TAB_WIDTH.dp <= room) room / count else TAB_WIDTH.dp
        for (view in tabLabels + tabSelection) {
            if (view.layoutParams.width == tabWidth) continue
            view.updateLayoutParams { this.width = tabWidth }
        }
        tabLabels.forEachIndexed { index, label ->
            val start = TAB_INSET.dp + index * tabWidth
            label.translationX = (if (isRtl) tabsWidth - start - tabWidth else start).toFloat()
        }
        tabSelection.translationX = tabLabels.firstOrNull()?.translationX ?: TAB_INSET.dp.toFloat()
        tabsPill.translationX = tabsDragLeft ?: (tabsPill.translationX + tabsDragOffset)
        // The profile goes along with the room the tabs leave it, from one end to the other
        val startShare = if (topStartRoom + topEndRoom > 0f) {
            topStartRoom / (topStartRoom + topEndRoom)
        } else if (configuration.isAccountsAtStart) {
            1f
        } else {
            0f
        }
        val startLeft = getTopAvatarLeft(isAtStart = true).toFloat()
        val endLeft = getTopAvatarLeft(isAtStart = false).toFloat()
        topAccountCircle.translationX = endLeft + (startLeft - endLeft) * startShare
        // The free place shows where the profile is not: off the top bar, or dragged
        val placeSide = getTopPlaceSide()
        val showsPlace = placeSide != null && topAvatarShown == 0f
        if (placeSide != null) topPlace.translationX = getTopAvatarLeft(placeSide).toFloat()
        topPlace.alpha = if (showsPlace) 1f else 0f
        topPlace.isTargeted = drag?.item == MToolbarItem.ACCOUNTS && drag?.place == Place.TOP
        val scale = HIDDEN_SCALE + (1 - HIDDEN_SCALE) * topAvatarShown
        topAccountCircle.alpha = if (landingItem == MToolbarItem.ACCOUNTS) 0f else topAvatarShown
        topAccountCircle.scaleX = scale
        topAccountCircle.scaleY = scale
        topAccountCircle.isInvisible = topAvatarShown == 0f
    }

    private fun getTopAvatarLeft(isAtStart: Boolean): Int =
        if (isAtStart != LocaleController.isRTL) 0 else topRow.width - TOP_BAR_HEIGHT.dp

    // MARK: - Toolbar

    private fun getShownProgress(item: MToolbarItem): Float {
        val drag = drag
        if (drag != null && drag.item == item && item.isHideable) {
            return if (drag.place == Place.TOOLBAR) 1f else 0f
        }
        return if (item in getFittingItems()) 1f else 0f
    }

    /** The shown items the row has room for: an arrangement made on a wider screen leaves out its last buttons */
    private fun getFittingItems(): Set<MToolbarItem> = HomeToolbarLayout.getFittingItems(
        configuration.order,
        configuration::isShown,
        toolbarFitWidth,
        configuration.isSearchCompact
    )

    /**
     * The width that decides what the toolbar holds: on a phone, Home's toolbar row, as the picture's row is narrower
     * by its insets and would leave out buttons that Home shows. A row the narrower picture overruns stays within its
     * inset. The bar alone stands in a tablet's panel that the picture cannot measure, and takes the picture's row.
     */
    private val toolbarFitWidth: Int
        get() {
            if (isBarOnly) return toolbarRow.width
            val windowWidth = rootView.width.takeIf { it > 0 } ?: return toolbarRow.width
            return windowWidth - 2 * HomeToolbarLayout.margin
        }

    private fun animateToolbarVisibility(animated: Boolean) {
        val targets = FloatArray(shownProgress.size) { getShownProgress(MToolbarItem.entries[it]) }
        val placeTarget = if (checkToolbarPlace()) 1f else 0f
        visibilityAnimator?.cancel()
        visibilityAnimator = null
        if (!animated) {
            targets.copyInto(shownProgress)
            toolbarPlaceProgress = placeTarget
            applyLayout()
            return
        }
        val from = shownProgress.copyOf()
        val placeFrom = toolbarPlaceProgress
        visibilityAnimator = createAnimator { fraction ->
            for (index in shownProgress.indices) {
                shownProgress[index] = from[index] + (targets[index] - from[index]) * fraction
            }
            toolbarPlaceProgress = placeFrom + (placeTarget - placeFrom) * fraction
        }
    }

    /**
     * The toolbar keeps a free place where an added button would go while another button fits: at rest, and while a
     * dragged button would go elsewhere
     */
    private fun checkToolbarPlace(): Boolean {
        val drag = drag
        if (drag != null && (drag.place == Place.TOOLBAR || !drag.item.isHideable)) return false
        // At rest it offers what the toolbar does not show yet, and has nothing to offer once everything is there
        if (drag == null && getToolbarCandidates().isEmpty()) return false
        if (toolbarRow.width == 0) return false
        val width = toolbarFitWidth
        val isShown = { item: MToolbarItem -> item != drag?.item && configuration.isShown(item) }
        val fieldWidth = HomeToolbarLayout.layout(
            configuration.order,
            width,
            { if (isShown(it)) 1f else 0f },
            candidateStarts,
            HomeToolbarLayout.FreePlace(
                MToolbarConfiguration.getAddedItemIndex(
                    configuration.order,
                    isShown,
                    configuration.isSearchCompact
                ),
                1f
            ),
            isMeasuring = true
        )
        return fieldWidth >= HomeToolbarLayout.MIN_FIELD_WIDTH.dp
    }

    private fun getItemView(item: MToolbarItem): View = when (item) {
        MToolbarItem.SEARCH -> searchPill
        MToolbarItem.ACCOUNTS -> accountsCircle
        MToolbarItem.ACTIONS -> plusCircle
        else -> actionCircles.getValue(item)
    }

    private fun getItemWidth(item: MToolbarItem, fieldWidth: Float): Float =
        if (item == MToolbarItem.SEARCH) fieldWidth else HomeToolbarLayout.HEIGHT.dp.toFloat()

    private fun createAnimator(onFraction: (Float) -> Unit): ValueAnimator =
        ValueAnimator.ofFloat(0f, 1f).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            interpolator = CubicBezierInterpolator.EASE_BOTH
            addUpdateListener {
                onFraction(it.animatedValue as Float)
                applyLayout()
            }
            start()
        }

    private fun applyLayout() {
        val width = toolbarRow.width
        if (width == 0) return
        // The free place stands among the buttons where an added button would go
        val freePlace = HomeToolbarLayout.FreePlace(
            MToolbarConfiguration.getAddedItemIndex(
                order,
                { getShownProgress(it) > SHOWN_THRESHOLD },
                isFieldCompact
            ),
            toolbarPlaceProgress
        )
        val targetFieldWidth = HomeToolbarLayout.layout(
            order,
            width,
            visibility,
            targetStarts,
            freePlace,
            isFieldCompact = isFieldCompact
        )
        shownFieldWidth =
            reflowFromFieldWidth + (targetFieldWidth - reflowFromFieldWidth) * reflowProgress
        for (item in MToolbarItem.entries) {
            val index = item.ordinal
            shownStarts[index] = reflowFromStarts[index] +
                (targetStarts[index] - reflowFromStarts[index]) * reflowProgress
        }
        val fieldWidth = shownFieldWidth.roundToInt()
        if (searchPill.layoutParams.width != fieldWidth) {
            searchPill.updateLayoutParams { this.width = fieldWidth }
        }
        updateSearchHint(fieldWidth)
        for (item in MToolbarItem.entries) {
            placeItem(item, width)
        }
        val size = HomeToolbarLayout.HEIGHT.dp
        toolbarPlace.translationX =
            if (LocaleController.isRTL) width - freePlace.start - size else freePlace.start
        val placeScale = HIDDEN_SCALE + (1 - HIDDEN_SCALE) * toolbarPlaceProgress
        toolbarPlace.alpha = toolbarPlaceProgress
        toolbarPlace.scaleX = placeScale
        toolbarPlace.scaleY = placeScale
        toolbarPlace.isInvisible = toolbarPlaceProgress == 0f
        toolbarPlaceIndex = freePlace.index.takeIf { toolbarPlaceProgress > 0f }
        placeSlot(width)
    }

    /**
     * The dragged button's place on the toolbar shows where a drop would leave it. A place that changes sides of the
     * field leaves and comes up at its new place rather than cross the field.
     */
    private fun placeSlot(rowWidth: Int) {
        val drag = drag
        val item = drag?.item?.takeIf { drag.place == Place.TOOLBAR }
        val slot = if (item == MToolbarItem.SEARCH) fieldSlotPlace else toolbarSlotPlace
        val other = if (slot === fieldSlotPlace) toolbarSlotPlace else fieldSlotPlace
        other.alpha = 0f
        other.setTargetedNow(false)
        if (item == null) {
            hideSlot(slot)
            isSlotBeforeField = null
            finishSlotJump()
            return
        }
        val view = getItemView(item)
        if (item == MToolbarItem.SEARCH) {
            if (slot.layoutParams.width != view.layoutParams.width) {
                slot.updateLayoutParams { width = view.layoutParams.width }
            }
            slot.translationX = view.translationX
            showSlot(slot)
            return
        }
        val isBeforeField = order.indexOf(item) < order.indexOf(MToolbarItem.SEARCH)
        val lastSide = isSlotBeforeField
        isSlotBeforeField = isBeforeField
        if (lastSide != null && lastSide != isBeforeField) startSlotJump()
        if (isSlotJumping && reflowProgress >= 1f && slotAnimator == null) isSlotJumping = false
        if (isSlotJumping) {
            val start = targetStarts[item.ordinal]
            val size = HomeToolbarLayout.HEIGHT.dp
            slot.translationX = if (LocaleController.isRTL) rowWidth - start - size else start
        } else {
            slot.translationX = view.translationX
            showSlot(slot)
        }
    }

    /** The ring comes as on any other place a dragged button would drop at */
    private fun showSlot(slot: HomeCardPlaceholderView) {
        if (slot.alpha == 0f) slot.setTargetedNow(false)
        slot.animate().cancel()
        slot.alpha = 1f
        slot.isTargeted = true
    }

    /** The ring goes as on any other place a dragged button would drop at, and the place with it */
    private fun hideSlot(slot: HomeCardPlaceholderView) {
        if (!slot.isTargeted) return
        slot.isTargeted = false
        if (!WGlobalStorage.getAreAnimationsActive()) {
            slot.alpha = 0f
            return
        }
        slot.animate().alpha(0f).setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
    }

    private fun startSlotJump() {
        slotAnimator?.cancel()
        isSlotJumping = true
        toolbarSlotPlace.alpha = 0f
        if (!WGlobalStorage.getAreAnimationsActive()) {
            toolbarSlotPlace.alpha = 1f
            slotAnimator = null
            return
        }
        slotAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            addUpdateListener { toolbarSlotPlace.alpha = it.animatedValue as Float }
            doOnEnd { if (slotAnimator === this) slotAnimator = null }
            start()
        }
    }

    private fun finishSlotJump() {
        slotAnimator?.cancel()
        slotAnimator = null
        isSlotJumping = false
    }

    private fun updateSearchHint(fieldWidth: Int) {
        val fullHint = LocaleController.getString("Search or Ask")
        val labelWidth =
            fieldWidth - (2 * SEARCH_PADDING + SEARCH_ICON_SIZE + SEARCH_HINT_MARGIN).dp
        // A field squeezed between many buttons shows its icon alone
        val hint = when {
            fieldWidth < HomeToolbarLayout.MIN_LABELED_FIELD_WIDTH.dp -> ""
            searchHintLabel.paint.measureText(fullHint) <= labelWidth -> fullHint
            else -> LocaleController.getString("Search")
        }
        if (searchHintLabel.text != hint) searchHintLabel.text = hint
        // The icon moves to the middle of the circle the field shrinks to, and grows
        val circleRoom = (HomeToolbarLayout.MIN_LABELED_FIELD_WIDTH - HomeToolbarLayout.HEIGHT).dp
        val circleProgress = (
            (HomeToolbarLayout.MIN_LABELED_FIELD_WIDTH.dp - fieldWidth) /
                circleRoom.toFloat()
            ).coerceIn(0f, 1f)
        val iconShift =
            (fieldWidth / 2f - (SEARCH_PADDING + SEARCH_ICON_SIZE / 2f).dp) * circleProgress
        val iconScale = 1 + (SEARCH_CIRCLE_ICON_SCALE - 1) * circleProgress
        searchIcon.translationX = if (LocaleController.isRTL) -iconShift else iconShift
        searchIcon.scaleX = iconScale
        searchIcon.scaleY = iconScale
    }

    private fun placeItem(item: MToolbarItem, rowWidth: Int) {
        val view = getItemView(item)
        val start = shownStarts[item.ordinal]
        view.translationX = if (LocaleController.isRTL) {
            rowWidth - start - getItemWidth(item, shownFieldWidth)
        } else {
            start
        }
        val progress = visibility(item)
        val scale = HIDDEN_SCALE + (1 - HIDDEN_SCALE) * progress
        view.scaleX = scale
        view.scaleY = scale
        // The dragged button's place stays empty under its copy, and so does a dropped one's until its copy lands
        view.alpha = if (item == drag?.item || item == landingItem) 0f else progress
        view.isInvisible = view.alpha == 0f
        toolbarBadges[item]?.let { badge ->
            // At the leading corner, as every badge of the picture
            val buttonSize = HomeToolbarLayout.HEIGHT.dp
            val corner = if (LocaleController.isRTL) buttonSize else 0
            badge.translationX = view.translationX + corner - BADGE_SIZE.dp / 2f +
                if (LocaleController.isRTL) -BADGE_INSET.dp else BADGE_INSET.dp
            badge.translationY = -BADGE_SIZE.dp / 2f + BADGE_INSET.dp
            // A dropped button's badge comes with it once its copy has landed
            val isBadgeShown = drag == null && item != landingItem && configuration.isShown(item)
            badge.alpha = if (isBadgeShown) progress else 0f
            badge.isVisible = badge.alpha > 0f
        }
    }

    /**
     * The order placing [item]'s center closest to [center], in the toolbar's coordinates. A compact field keeps its
     * end of the toolbar while a button moves.
     */
    private fun findOrder(item: MToolbarItem, center: Float): List<MToolbarItem> {
        val bestOrder = findNearestOrder(item, center)
        if (item == MToolbarItem.SEARCH || !configuration.isSearchCompact) return bestOrder
        val isShown = { other: MToolbarItem -> other == item || configuration.isShown(other) }
        val isAtStart = order.firstOrNull(isShown) == MToolbarItem.SEARCH
        return MToolbarConfiguration.getCompactFieldOrder(bestOrder, isAtStart)
    }

    private fun findNearestOrder(item: MToolbarItem, center: Float): List<MToolbarItem> {
        val width = toolbarRow.width
        val others = order - item
        // A tie keeps the current order, so a hidden item does not move unseen
        var bestOrder = order
        var bestDistance = getDistance(order, item, width, center)
        for (index in 0..others.size) {
            val candidate = others.toMutableList().apply { add(index, item) }
            val distance = getDistance(candidate, item, width, center)
            if (distance < bestDistance) {
                bestDistance = distance
                bestOrder = candidate
            }
        }
        return bestOrder
    }

    private fun getDistance(
        candidate: List<MToolbarItem>,
        item: MToolbarItem,
        width: Int,
        center: Float
    ): Float {
        val fieldWidth = HomeToolbarLayout.layout(
            candidate,
            width,
            { if (it == item) 1f else visibility(it) },
            candidateStarts
        )
        val start = candidateStarts[item.ordinal]
        val itemCenter = start + getItemWidth(item, fieldWidth) / 2
        val leftCenter = if (LocaleController.isRTL) width - itemCenter else itemCenter
        return abs(leftCenter - center)
    }

    private fun startShake() {
        stopShake()
        // E2E runs turn animators off; the looping wiggle stops for them in debug builds
        val isLoopAllowed = !DEBUG_MODE || areSystemAnimatorsEnabled
        if (!WGlobalStorage.getAreAnimationsActive() || !isLoopAllowed) return
        // The actions under the card shake with the toolbar's buttons
        for (item in configuration.cardItems) {
            if (item == drag?.item) continue
            shake(cardButtons.getValue(item), SHAKE_ANGLE * CARD_SHAKE_FACTOR, item.ordinal)
        }
        for (item in MToolbarItem.entries) {
            if (item == drag?.item || visibility(item) == 0f) continue
            val view = getItemView(item)
            // Smaller angle for the wide field
            val angle = SHAKE_ANGLE * HomeToolbarLayout.HEIGHT.dp / view.width.coerceAtLeast(1)
            shake(view, angle, item.ordinal)
        }
    }

    /** Neighbouring views swing out of step by their [phase] */
    private fun shake(view: View, angle: Float, phase: Int) {
        val rotation = PropertyValuesHolder.ofFloat(
            View.ROTATION,
            0f,
            -angle / 2,
            angle,
            -angle / 2,
            angle,
            0f
        )
        shakeAnimators += ObjectAnimator.ofPropertyValuesHolder(view, rotation).apply {
            duration = AnimationConstants.SLOW_ANIMATION
            repeatCount = ObjectAnimator.INFINITE
            interpolator = LinearInterpolator()
            start()
            currentPlayTime = duration * phase / MToolbarItem.entries.size
        }
    }

    private val areSystemAnimatorsEnabled: Boolean
        get() = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || ValueAnimator.areAnimatorsEnabled()

    private fun stopShake() {
        shakeAnimators.forEach { it.cancel() }
        shakeAnimators.clear()
        for (item in MToolbarItem.entries) getItemView(item).rotation = 0f
        cardButtons.values.forEach { it.rotation = 0f }
    }

    private fun snapshotReflow() {
        shownStarts.copyInto(reflowFromStarts)
        reflowFromFieldWidth = shownFieldWidth
        reflowAnimator?.cancel()
        reflowAnimator = null
        reflowProgress = 0f
    }

    private fun startReflow() {
        if (!WGlobalStorage.getAreAnimationsActive()) {
            reflowProgress = 1f
            applyLayout()
            return
        }
        reflowAnimator = createAnimator { reflowProgress = it }
    }

    /** Whether the toolbar, as wide as Home's, has room for [item], as for its free place */
    private fun checkToolbarHold(item: MToolbarItem): Boolean {
        if (toolbarRow.width == 0) return false
        return HomeToolbarLayout.canHold(configuration, item, toolbarFitWidth)
    }

    // MARK: - Under the card

    /** The actions the row shows, less a dragged one */
    private fun getCardItems(): List<MToolbarItem> =
        configuration.cardItems - listOfNotNull(drag?.item)

    /** The row's free place, where a dragged action would drop or at the end, while the row has room */
    private fun getCardPlaceIndex(items: List<MToolbarItem>): Int? {
        if (items.size >= MToolbarConfiguration.MAX_CARD_ITEM_COUNT) return null
        // Only an action stands under the card, so the place steps aside while anything else is dragged
        if (drag?.item?.isAction == false) return null
        return drag?.cardIndex ?: items.size
    }

    /**
     * The width of a place in a row of [count]. As in other rows of buttons, fewer places grow up to the preferred
     * width while they fit.
     */
    private fun getCardCellWidth(count: Int = MToolbarConfiguration.MAX_CARD_ITEM_COUNT): Int {
        val slotCount = count.coerceIn(1, MToolbarConfiguration.MAX_CARD_ITEM_COUNT)
        val fullCount = MToolbarConfiguration.MAX_CARD_ITEM_COUNT
        val fullWidth = (cardRow.width - (fullCount - 1) * CARD_GAP.dp) / fullCount
        val width = (cardRow.width - (slotCount - 1) * CARD_GAP.dp) / slotCount
        return width.coerceIn(
            0,
            maxOf(fullWidth.coerceAtMost(CARD_MAX_WIDTH.dp), CARD_PREFERRED_WIDTH.dp)
        )
    }

    /** The left edges of [count] places in a row, in reading order */
    private fun getCardSlotLefts(count: Int): List<Float> {
        val cellWidth = getCardCellWidth(count)
        val total = count * cellWidth + (count - 1).coerceAtLeast(0) * CARD_GAP.dp
        val start = (cardRow.width - total) / 2f
        return (0 until count).map { index ->
            val position = if (LocaleController.isRTL) count - 1 - index else index
            start + position * (cellWidth + CARD_GAP.dp)
        }
    }

    private fun layoutCardRow(animated: Boolean) {
        if (cardRow.width == 0) return
        val items = getCardItems()
        val placeIndex = getCardPlaceIndex(items)
        val slots: MutableList<View> = items.map { cardButtons.getValue(it) }.toMutableList()
        placeIndex?.let { slots.add(it.coerceAtMost(slots.size), cardPlaceholder) }
        val cellWidth = getCardCellWidth(slots.size)
        val lefts = getCardSlotLefts(slots.size)
        for ((item, button) in cardButtons) {
            if (button.layoutParams.width != cellWidth) {
                button.updateLayoutParams { width = cellWidth }
            }
            button.badge.isVisible = drag == null
            if (item !in items) {
                fade(button, 0f, animated)
                continue
            }
            move(button, lefts[slots.indexOf(button)], animated)
            if (item == landingItem) {
                button.animate().cancel()
                button.alpha = 0f
            }
        }
        val isWide = items.isEmpty()
        // The place fades out in the form it has and comes back in the other
        if (animated && placeIndex != null && cardPlaceholder.alpha > 0f &&
            cardPlaceholder.isWide != isWide
        ) {
            cardPlaceholder.animate().cancel()
            cardPlaceholder.animate()
                .alpha(0f)
                .setDuration(AnimationConstants.SUPER_QUICK_ANIMATION)
                .withEndAction {
                    layoutCardPlace(items, placeIndex, slots, lefts, cellWidth, animated = false)
                    cardPlaceholder.alpha = 0f
                    cardPlaceholder.animate()
                        .alpha(1f)
                        .setDuration(AnimationConstants.SUPER_QUICK_ANIMATION)
                        .start()
                }
                .start()
            return
        }
        layoutCardPlace(items, placeIndex, slots, lefts, cellWidth, animated)
    }

    private fun layoutCardPlace(
        items: List<MToolbarItem>,
        placeIndex: Int?,
        slots: List<View>,
        lefts: List<Float>,
        cellWidth: Int,
        animated: Boolean
    ) {
        val isWide = items.isEmpty()
        cardPlaceholder.isWide = isWide
        cardPlaceholder.isTargeted = drag?.cardIndex != null
        val count = MToolbarConfiguration.MAX_CARD_ITEM_COUNT
        val fullCellWidth = getCardCellWidth()
        val placeWidth = if (isWide) {
            count * fullCellWidth + (count - 1) * CARD_GAP.dp
        } else {
            cellWidth
        }
        if (cardPlaceholder.layoutParams.width != placeWidth) {
            cardPlaceholder.updateLayoutParams { width = placeWidth }
        }
        if (placeIndex == null) {
            fade(cardPlaceholder, 0f, animated)
        } else {
            val left = if (isWide) {
                (cardRow.width - placeWidth) / 2f
            } else {
                lefts[slots.indexOf(cardPlaceholder)]
            }
            move(cardPlaceholder, left, animated)
        }
    }

    /** Slides a shown view to [left], or brings a hidden one up there */
    private fun move(view: View, left: Float, animated: Boolean) {
        view.animate().cancel()
        if (!animated || view.alpha == 0f) {
            view.translationX = left
            fade(view, 1f, animated)
            return
        }
        view.animate()
            .translationX(left)
            .alpha(1f)
            .setDuration(AnimationConstants.VERY_QUICK_ANIMATION)
            .setInterpolator(CubicBezierInterpolator.EASE_BOTH)
            .start()
    }

    private fun fade(view: View, alpha: Float, animated: Boolean) {
        if (!animated) {
            view.animate().cancel()
            view.alpha = alpha
            return
        }
        view.animate()
            .alpha(alpha)
            .setDuration(AnimationConstants.VERY_QUICK_ANIMATION)
            .start()
    }

    // MARK: - Not added

    /** The actions in no place; a dragged one only while a drop would leave it here */
    private fun getTrayItems(): List<MToolbarItem> {
        val drag = drag
        return configuration.actionsOrder.filter { item ->
            if (drag != null && drag.item == item) {
                drag.place == Place.TRAY
            } else {
                !configuration.isShown(item) && item !in configuration.cardItems
            }
        }
    }

    /** The tray shows while it has actions, or a dragged action could drop here */
    private val isTrayShown: Boolean
        get() = getTrayItems().isNotEmpty() || drag?.item?.isAction == true

    /**
     * The tray's places in their fixed order: its actions, and while an action is dragged the place it would take
     * here, wherever a drop now would leave it
     */
    private fun getTraySlotItems(): List<MToolbarItem> {
        val items = getTrayItems()
        val draggedItem = drag?.item?.takeIf { it.isAction } ?: return items
        return configuration.actionsOrder.filter { it == draggedItem || it in items }
    }

    private fun getTraySlotCount(): Int = getTraySlotItems().size

    private fun getTrayHeight(): Int {
        if (!isTrayShown) return 0
        val count = getTraySlotCount().coerceAtLeast(1)
        val rows = (count + TRAY_COLUMNS - 1) / TRAY_COLUMNS
        return rows * TILE_ROW_HEIGHT.dp + (rows - 1) * TILE_ROW_GAP.dp
    }

    private fun layoutTray(animated: Boolean) {
        // A hidden tray keeps its margins under the toolbar, at no height
        trayTitle.isVisible = isTrayShown
        val height = getTrayHeight()
        if (tray.layoutParams.height != height) tray.updateLayoutParams { this.height = height }
        val width = tray.width
        if (width == 0) return
        val items = getTraySlotItems()
        val slotCount = items.size
        val columnWidth = width / TRAY_COLUMNS
        for ((item, tile) in trayTiles) {
            if (tile.layoutParams.width != columnWidth) {
                tile.updateLayoutParams { this.width = columnWidth }
            }
            val index = items.indexOf(item)
            if (index < 0) {
                fade(tile, 0f, animated)
                continue
            }
            tile.translationY = getTraySlotTop(index)
            move(tile, getTraySlotLeft(index, slotCount, columnWidth), animated)
            if (item == drag?.item || item == landingItem) {
                tile.animate().cancel()
                tile.alpha = 0f
            }
        }
        layoutTrayPlace(items, slotCount, columnWidth, animated)
    }

    /** The free place stands in the dragged action's place, ringed while a drop now would leave it there */
    private fun layoutTrayPlace(
        items: List<MToolbarItem>,
        slotCount: Int,
        columnWidth: Int,
        animated: Boolean
    ) {
        val drag = drag
        if (drag == null || !drag.item.isAction) {
            fade(trayPlace, 0f, animated)
            return
        }
        if (trayPlace.layoutParams.width != columnWidth) {
            trayPlace.updateLayoutParams { this.width = columnWidth }
        }
        val isTargeted = drag.place == Place.TRAY
        val index = items.indexOf(drag.item).coerceAtLeast(0)
        trayPlace.translationY = getTraySlotTop(index)
        trayPlace.isTargeted = isTargeted
        move(trayPlace, getTraySlotLeft(index, slotCount, columnWidth), animated)
    }

    private fun getTraySlotTop(index: Int): Float =
        (index / TRAY_COLUMNS * (TILE_ROW_HEIGHT + TILE_ROW_GAP)).dp.toFloat()

    /** A short last row stands centred */
    private fun getTraySlotLeft(index: Int, count: Int, columnWidth: Int): Float {
        val row = index / TRAY_COLUMNS
        val rowCount = min(TRAY_COLUMNS, count - row * TRAY_COLUMNS)
        val rowStart = (TRAY_COLUMNS - rowCount) * columnWidth / 2f
        val column = index % TRAY_COLUMNS
        val position = if (LocaleController.isRTL) rowCount - 1 - column else column
        return rowStart + position * columnWidth
    }

    // MARK: - Touches

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                if (drag != null) return true
                downX = event.x
                downY = event.y
                if (checkTabsHit(event.x, event.y)) {
                    isTabsPressed = true
                    postDelayed(startTabsDrag, ViewConfiguration.getLongPressTimeout().toLong())
                    return true
                }
                val target = findTarget(event.x, event.y)
                if (target == null) {
                    pressedPlace = findFreePlace(event.x, event.y) ?: return false
                    return true
                }
                pressed = target
                postDelayed(startDrag, ViewConfiguration.getLongPressTimeout().toLong())
                return true
            }

            MotionEvent.ACTION_MOVE -> {
                if (tabsDragX != null) {
                    moveTabsDrag(event.x, event.y)
                    return true
                }
                if (isTabsPressed && hypot(event.x - downX, event.y - downY) > touchSlop) {
                    cancelPress()
                    return true
                }
                if (drag == null) {
                    val isPressed = pressed != null || pressedPlace != null
                    if (isPressed && hypot(event.x - downX, event.y - downY) > touchSlop) {
                        cancelPress()
                    }
                    return pressed != null || pressedPlace != null
                }
                moveDrag(event.x, event.y)
                return true
            }

            MotionEvent.ACTION_UP -> {
                val target = pressed
                val place = pressedPlace
                val isTabsTap = isTabsPressed && tabsDragX == null
                cancelPress()
                if (tabsDragX != null) {
                    endTabsDrag()
                } else if (isTabsTap) {
                    showTabsMenu()
                } else if (drag != null) {
                    drop()
                } else if (target != null) {
                    showMenu(target)
                } else if (place != null) {
                    showPlaceMenu(place)
                }
                return true
            }

            MotionEvent.ACTION_CANCEL -> {
                cancelPress()
                endTabsDrag()
                finishDrag(animated = true)
                return true
            }
        }
        return true
    }

    private fun cancelPress() {
        removeCallbacks(startDrag)
        removeCallbacks(startTabsDrag)
        pressed = null
        pressedPlace = null
        isTabsPressed = false
    }

    // MARK: - Tabs

    private fun checkTabsHit(x: Float, y: Float): Boolean {
        if (isBarOnly) return false
        val left = topRow.left + tabsPill.translationX
        val top = topRow.top + tabsPill.translationY
        return x >= left && x <= left + tabsPill.width && y >= top && y <= top + tabsPill.height
    }

    /** The tabs grow into the menu that reorders them and shows or hides them, as a hold on them does on home */
    private fun showTabsMenu() {
        val arranger = AppTabsArrangement.arranger ?: return
        Haptics.play(this, HapticType.SELECTION)
        arranger.presentMenu(tabsPill) {
            updateTabTitles()
            updateResetRow()
        }
    }

    private fun beginTabsDrag() {
        if (!isTabsPressed) return
        isTabsPressed = false
        tabsDragX = downX
        tabsDragY = downY
        tabsDragStartLeft = tabsPill.translationX
        // Over the rows below, where the finger can take them
        topRow.translationZ = 1f
        parent?.requestDisallowInterceptTouchEvent(true)
        Haptics.play(this, HapticType.DRAG)
        tabsPill.animate().scaleX(TABS_LIFT_SCALE).scaleY(TABS_LIFT_SCALE)
            .setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
        showTabsPlace(isShown = true)
    }

    private fun showTabsPlace(isShown: Boolean) {
        val alpha = if (isShown) 1f else 0f
        tabsPlace.animate().cancel()
        // The ring comes and goes as on any other place a held item would drop at
        if (isShown && tabsPlace.alpha == 0f) tabsPlace.setTargetedNow(false)
        tabsPlace.isTargeted = isShown
        if (!WGlobalStorage.getAreAnimationsActive()) {
            tabsPlace.alpha = alpha
            return
        }
        tabsPlace.animate().alpha(alpha)
            .setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
    }

    /**
     * The held tabs follow the finger wherever it goes, and past the top bar's middle they take the other end, which
     * the profile leaves
     */
    private fun moveTabsDrag(x: Float, y: Float) {
        val startX = tabsDragX ?: return
        val isOnTop = !configuration.isShown(MToolbarItem.ACCOUNTS)
        val left = tabsDragStartLeft + x - startX
        tabsDragLeft = left
        tabsPill.translationY = y - tabsDragY
        if (isOnTop) {
            val isOnLeft = left + tabsPill.width / 2f < topRow.width / 2f
            // Tabs on the left leave the profile the right end
            val side = isOnLeft == LocaleController.isRTL
            if (side != (isTabsDragAccountAtStart ?: configuration.isAccountsAtStart)) {
                isTabsDragAccountAtStart = side
                Haptics.play(this, HapticType.SELECTION)
                updateTopBar(animated = WGlobalStorage.getAreAnimationsActive())
            }
        }
        applyTopLayout()
    }

    /** Where the tabs stand while the profile is at the end [isProfileAtStart] */
    private fun getTabsRestLeft(isProfileAtStart: Boolean): Float {
        val isProfileOnLeft = isProfileAtStart != LocaleController.isRTL
        return if (isProfileOnLeft) (TOP_BAR_HEIGHT + TOP_BAR_SPACING).dp.toFloat() else 0f
    }

    private fun endTabsDrag() {
        if (tabsDragX == null) return
        val side = isTabsDragAccountAtStart
        val left = tabsDragLeft ?: tabsPill.translationX
        tabsDragX = null
        tabsDragLeft = null
        isTabsDragAccountAtStart = null
        tabsPill.animate().scaleX(1f).scaleY(1f)
            .setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
        showTabsPlace(isShown = false)
        if (side != null && side != configuration.isAccountsAtStart) {
            commit(configuration.copy(isAccountsAtStart = side))
        }
        // The tabs go from under the finger to their place
        val fromOffset = left - getTabsRestLeft(getTopPlaceSide() ?: false)
        val fromY = tabsPill.translationY
        ValueAnimator.ofFloat(1f, 0f).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            interpolator = CubicBezierInterpolator.EASE_BOTH
            addUpdateListener {
                val progress = it.animatedValue as Float
                tabsDragOffset = fromOffset * progress
                tabsPill.translationY = fromY * progress
                applyTopLayout()
            }
            doOnEnd { topRow.translationZ = 0f }
            start()
        }
    }

    private fun findFreePlace(x: Float, y: Float): FreePlace? {
        fun View.isHit(parent: View): Boolean {
            val left = parent.left + translationX
            val top = parent.top + translationY
            return alpha > SHOWN_THRESHOLD && x >= left && x <= left + width && y >= top &&
                y <= top + height
        }
        return when {
            !isBarOnly && topPlace.isHit(topRow) -> FreePlace.TOP
            !isBarOnly && cardPlaceholder.isHit(cardRow) -> FreePlace.CARD
            toolbarPlace.isHit(toolbarRow) -> FreePlace.TOOLBAR
            else -> null
        }
    }

    private fun findTarget(x: Float, y: Float): Target? {
        fun View.contains(x: Float, y: Float, parent: View): Boolean {
            val left = parent.left + translationX
            val top = parent.top + translationY
            return alpha > SHOWN_THRESHOLD && x >= left && x <= left + width && y >= top &&
                y <= top + height
        }

        val isTopShown = !isBarOnly && topAvatarShown > SHOWN_THRESHOLD
        if (isTopShown && topAccountCircle.contains(x, y, topRow)) {
            return Target.TopAvatar
        }
        cardButtons.entries.firstOrNull { (item, button) ->
            item in configuration.cardItems && button.contains(x, y, cardRow)
        }?.let { return Target.Card(it.key) }
        if (y >= toolbarRow.top && y <= toolbarRow.bottom) {
            val rowX = x - toolbarRow.left
            MToolbarItem.entries.firstOrNull { item ->
                val view = getItemView(item)
                visibility(item) > SHOWN_THRESHOLD && rowX >= view.x && rowX <= view.x + view.width
            }?.let { return Target.Toolbar(it) }
        }
        return trayTiles.entries.firstOrNull { (_, tile) -> tile.contains(x, y, tray) }
            ?.let { Target.Tray(it.key) }
    }

    // MARK: - Dragging

    private fun beginDrag() {
        val target = pressed ?: return
        pressed = null
        parent?.requestDisallowInterceptTouchEvent(true)
        Haptics.play(this, HapticType.DRAG)
        val drag = Drag(target)
        drag.place = when (target) {
            is Target.Card -> Place.CARD
            is Target.Toolbar -> Place.TOOLBAR
            is Target.Tray -> Place.TRAY
            Target.TopAvatar -> Place.TOP
        }
        drag.isTopAtStart = configuration.isAccountsAtStart
        if (target.item == MToolbarItem.SEARCH && configuration.isSearchCompact) {
            drag.compactFieldEnd =
                configuration.order.firstOrNull(configuration::isShown) == MToolbarItem.SEARCH
        }
        if (target is Target.Card) {
            drag.cardIndex = configuration.cardItems.indexOf(target.item)
        }
        val center = getTargetCenter(target)
        drag.offsetX = center[0] - downX
        drag.offsetY = center[1] - downY
        val ghost = Ghost(context, target.item, getItemView(MToolbarItem.SEARCH).width)
        addView(ghost, LayoutParams(ghost.ghostWidth, HomeToolbarLayout.HEIGHT.dp))
        ghost.moveTo(center[0], center[1])
        // The copy starts as the button it leaves looks there, and turns into the toolbar's glass as it lifts
        val (size, look) = getTargetLook(target)
        ghost.setLook(look, animated = false)
        ghost.scaleX = size / HomeToolbarLayout.HEIGHT.dp
        ghost.scaleY = ghost.scaleX
        ghost.setLook(Look.PLAIN, animated = true)
        ghost.animate()
            .scaleX(LIFT_SCALE)
            .scaleY(LIFT_SCALE)
            .setDuration(AnimationConstants.VERY_QUICK_ANIMATION)
            .start()
        this.ghost = ghost
        this.drag = drag
        snapshotReflow()
        showDrag(drag)
        startReflow()
        startShake()
    }

    /** The middle of [target]'s circle, in this view's coordinates */
    private fun getTargetCenter(target: Target): FloatArray = when (target) {
        is Target.Card -> {
            val button = cardButtons.getValue(target.item)
            floatArrayOf(
                cardRow.left + button.translationX + button.width / 2f,
                cardRow.top + (CARD_CIRCLE_TOP + CARD_CIRCLE_SIZE / 2f).dp
            )
        }

        is Target.Toolbar -> {
            val view = getItemView(target.item)
            floatArrayOf(
                toolbarRow.left + view.x + view.width / 2f,
                toolbarRow.top + view.height / 2f
            )
        }

        is Target.Tray -> {
            val tile = trayTiles.getValue(target.item)
            floatArrayOf(
                tray.left + tile.translationX + tile.width / 2f,
                tray.top + tile.translationY + TILE_SIZE.dp / 2f
            )
        }

        Target.TopAvatar -> floatArrayOf(
            topRow.left + topAccountCircle.translationX + TOP_BAR_HEIGHT.dp / 2f,
            topRow.top + TOP_BAR_HEIGHT.dp / 2f
        )
    }

    /** The width of [target]'s circle and how it looks there */
    private fun getTargetLook(target: Target): Pair<Float, Look> = when (target) {
        is Target.Card -> CARD_CIRCLE_SIZE.dp.toFloat() to Look.CARD
        is Target.Tray -> TILE_SIZE.dp.toFloat() to Look.TILE
        is Target.Toolbar -> HomeToolbarLayout.HEIGHT.dp.toFloat() to Look.PLAIN
        Target.TopAvatar -> TOP_BAR_HEIGHT.dp.toFloat() to Look.PLAIN
    }

    /** What the dragged copy looks like: the toolbar's glass, a button under the card, or a tile in the tray */
    private enum class Look { PLAIN, CARD, TILE }

    /**
     * The dragged copy of a button, as wide as the toolbar's button or the field. Its looks lie over each other, and
     * it turns from one into another as it lifts off a place or lands on one.
     */
    @SuppressLint("ViewConstructor")
    private inner class Ghost(context: Context, val item: MToolbarItem, fieldWidth: Int) :
        WFrameLayout(context) {
        var ghostWidth = if (item == MToolbarItem.SEARCH) {
            fieldWidth.coerceAtLeast(HomeToolbarLayout.HEIGHT.dp)
        } else {
            HomeToolbarLayout.HEIGHT.dp
        }
            private set
        private var centerX = 0f
        private var centerY = 0f
        private var fieldHint: View? = null
        private var shapeAnimator: ValueAnimator? = null
        private val plainLayer = FrameLayout(context)
        private val cardLayer = FrameLayout(context)
        private val tileLayer = FrameLayout(context)
        private val layers = mapOf(
            Look.PLAIN to plainLayer,
            Look.CARD to cardLayer,
            Look.TILE to tileLayer
        )

        init {
            id = generateViewId()
            val height = HomeToolbarLayout.HEIGHT.dp
            plainLayer.setBackgroundColor(WColor.SearchFieldBackground.color, height / 2f)
            plainLayer.addView(createPlainContent(), createPlainContentParams())
            addView(plainLayer, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            if (item.isAction) {
                // A circle's icon keeps its size there once the copy takes the circle's size
                val cardIconSize =
                    CARD_ICON_SIZE * HomeToolbarLayout.HEIGHT / CARD_CIRCLE_SIZE.toFloat()
                cardLayer.setBackgroundColor(WColor.SearchFieldBackground.color, height / 2f)
                cardLayer.addView(
                    AppCompatImageView(context).apply {
                        setImageResource(HomeToolbarActions.getCardIconRes(item))
                        setColorFilter(WColor.Icon.color)
                    },
                    LayoutParams(
                        cardIconSize.dp.roundToInt(),
                        cardIconSize.dp.roundToInt(),
                        Gravity.CENTER
                    )
                )
                val tileIconSize = TILE_ICON_SIZE * HomeToolbarLayout.HEIGHT / TILE_SIZE.toFloat()
                tileLayer.background = HomeActionTiles.createDrawable(item)
                tileLayer.addView(
                    AppCompatImageView(context).apply {
                        setImageResource(HomeToolbarActions.getIconRes(item))
                        setColorFilter(Color.WHITE)
                    },
                    LayoutParams(
                        tileIconSize.dp.roundToInt(),
                        tileIconSize.dp.roundToInt(),
                        Gravity.CENTER
                    )
                )
                for (layer in listOf(cardLayer, tileLayer)) {
                    layer.alpha = 0f
                    addView(
                        layer,
                        LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
                    )
                }
            }
            elevation = 8f.dp
            outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(view: View, outline: Outline) {
                    outline.setRoundRect(0, 0, view.width, view.height, view.height / 2f)
                }
            }
        }

        private fun createPlainContent(): View = when (item) {
            MToolbarItem.ACCOUNTS -> AccountIconView(
                context,
                AccountIconView.Usage.ViewItem(14f.dp)
            ).apply { account?.let { config(it) } }

            MToolbarItem.SEARCH -> LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPaddingRelative(SEARCH_PADDING.dp, 0, SEARCH_PADDING.dp, 0)
                addView(
                    AppCompatImageView(context).apply {
                        setImageResource(io.mywallet.app_air.icons.R.drawable.ic_search_22)
                        setColorFilter(WColor.SecondaryText.color)
                    },
                    LinearLayout.LayoutParams(SEARCH_ICON_SIZE.dp, SEARCH_ICON_SIZE.dp)
                )
                val hint = WLabel(context).apply {
                    setStyle(16f)
                    isSingleLine = true
                    text = searchHintLabel.text
                    setTextColor(WColor.SecondaryText)
                    // A circle shows the magnifier alone
                    if (isFieldCompact) alpha = 0f
                }
                fieldHint = hint
                addView(
                    hint,
                    LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                        marginStart = SEARCH_HINT_MARGIN.dp
                    }
                )
            }

            MToolbarItem.ACTIONS -> AppCompatImageView(context).apply {
                setImageResource(io.mywallet.app_air.icons.R.drawable.ic_toolbar_plus)
                setColorFilter(WColor.SecondaryText.color)
            }

            else -> AppCompatImageView(context).apply {
                setImageResource(HomeToolbarActions.getToolbarIconRes(item))
                setColorFilter(WColor.SecondaryText.color)
            }
        }

        private fun createPlainContentParams(): LayoutParams {
            if (item == MToolbarItem.SEARCH) {
                return LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
            }
            val size = if (item == MToolbarItem.ACCOUNTS) AVATAR_ICON_SIZE else ICON_SIZE
            return LayoutParams(size.dp, size.dp, Gravity.CENTER)
        }

        fun moveTo(centerX: Float, centerY: Float) {
            this.centerX = centerX
            this.centerY = centerY
            translationX = centerX - ghostWidth / 2f
            translationY = centerY - HomeToolbarLayout.HEIGHT.dp / 2f
        }

        /** The field's copy turns into a circle, or back into a field [fieldWidth] wide, about its middle */
        fun reshapeField(isCompact: Boolean, fieldWidth: Float) {
            shapeAnimator?.cancel()
            val circle = HomeToolbarLayout.HEIGHT.dp
            val fromWidth = ghostWidth
            val toWidth = if (isCompact) circle else fieldWidth.roundToInt().coerceAtLeast(circle)
            val hint = fieldHint
            val fromHint = hint?.alpha ?: 0f
            val toHint = if (isCompact) 0f else 1f
            val apply = { fraction: Float ->
                ghostWidth = (fromWidth + (toWidth - fromWidth) * fraction).roundToInt()
                updateLayoutParams { width = ghostWidth }
                moveTo(centerX, centerY)
                hint?.alpha = fromHint + (toHint - fromHint) * fraction
            }
            if (!WGlobalStorage.getAreAnimationsActive()) {
                apply(1f)
                return
            }
            shapeAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = AnimationConstants.VERY_QUICK_ANIMATION
                interpolator = CubicBezierInterpolator.EASE_BOTH
                addUpdateListener { apply(it.animatedValue as Float) }
                start()
            }
        }

        /** Crossfades into [look], which the action's copy has; another item keeps its glass */
        fun setLook(look: Look, animated: Boolean) {
            val shownLook = if (item.isAction) look else Look.PLAIN
            for ((layerLook, layer) in layers) {
                val alpha = if (layerLook == shownLook) 1f else 0f
                if (animated) {
                    layer.animate().alpha(
                        alpha
                    ).setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
                } else {
                    layer.animate().cancel()
                    layer.alpha = alpha
                }
            }
        }
    }

    private fun moveDrag(x: Float, y: Float) {
        val drag = drag ?: return
        val ghost = ghost ?: return
        updateCentering(drag)
        val centerX = x + drag.offsetX
        val centerY = y + drag.offsetY
        ghost.moveTo(centerX, centerY)
        val place = getPlace(drag.item, centerX, centerY)
        val cardIndex = if (place == Place.CARD) getCardIndex(centerX) else null
        val isTopAtStart = (centerX < width / 2f) != LocaleController.isRTL
        var hasChanged = false
        if (place != drag.place || cardIndex != drag.cardIndex) {
            drag.place = place
            drag.cardIndex = cardIndex
            hasChanged = true
            showDrag(drag)
        }
        if (place == Place.TOP && isTopAtStart != drag.isTopAtStart) {
            drag.isTopAtStart = isTopAtStart
            hasChanged = true
            updateTopBar(animated = WGlobalStorage.getAreAnimationsActive())
        }
        if (place == Place.TOOLBAR) {
            val wasCompact = drag.compactFieldEnd != null
            if (drag.item == MToolbarItem.SEARCH) updateCompactField(drag, ghost, x, centerX)
            val compactFieldEnd = drag.compactFieldEnd
            val newOrder = if (drag.item == MToolbarItem.SEARCH && compactFieldEnd != null) {
                MToolbarConfiguration.getCompactFieldOrder(order, compactFieldEnd)
            } else {
                findOrder(drag.item, centerX - toolbarRow.left)
            }
            val isCompactChanged = (compactFieldEnd != null) != wasCompact
            if (newOrder != order || isCompactChanged) {
                snapshotReflow()
                order = newOrder
                startReflow()
                hasChanged = true
            }
            if (isCompactChanged) {
                ghost.reshapeField(isCompact = compactFieldEnd != null, getSettledFieldWidth())
            }
        }
        if (hasChanged) Haptics.play(this, HapticType.SELECTION)
    }

    /**
     * The field turns into a circle at an end of the toolbar it is pushed past with the finger at [fingerX] near that
     * end, and back into a field as soon as the finger leads it away from there
     */
    private fun updateCompactField(drag: Drag, ghost: Ghost, fingerX: Float, centerX: Float) {
        val end = drag.compactFieldEnd
        val isRtl = LocaleController.isRTL
        val left = toolbarRow.left.toFloat()
        val right = toolbarRow.right.toFloat()
        val getDistance = { isAtStart: Boolean ->
            if (isAtStart != isRtl) fingerX - left else right - fingerX
        }
        drag.compactFieldEnd = if (end != null) {
            end.takeIf { getDistance(it) <= COMPACT_FIELD_EXIT_DISTANCE.dp }
        } else {
            val halfWidth = ghost.ghostWidth * ghost.scaleX / 2
            val push = COMPACT_FIELD_PUSH.dp
            val pushedEnd = when {
                centerX - halfWidth < left - push -> !isRtl
                centerX + halfWidth > right + push -> isRtl
                else -> null
            }
            pushedEnd?.takeIf { getDistance(it) < COMPACT_FIELD_ENTER_DISTANCE.dp }
        }
        if ((drag.compactFieldEnd != null) == (end != null)) return
        // The finger carries the new shape by its middle
        drag.centeringStart = SystemClock.uptimeMillis()
        drag.centeringOffsetX = drag.offsetX
        drag.centeringOffsetY = drag.offsetY
    }

    private fun updateCentering(drag: Drag) {
        if (drag.centeringStart == 0L) return
        val elapsed = SystemClock.uptimeMillis() - drag.centeringStart
        val remaining = (1f - elapsed.toFloat() / CENTERING_DURATION).coerceAtLeast(0f)
        drag.offsetX = drag.centeringOffsetX * remaining
        drag.offsetY = drag.centeringOffsetY * remaining
        if (remaining == 0f) drag.centeringStart = 0L
    }

    /** The field's width once the toolbar has made room for it as a drop now would leave it */
    private fun getSettledFieldWidth(): Float {
        val width = toolbarRow.width
        if (width == 0) return 0f
        return HomeToolbarLayout.layout(
            order,
            width,
            { if (it == MToolbarItem.SEARCH) 1f else visibility(it) },
            candidateStarts,
            isFieldCompact = isFieldCompact
        )
    }

    /** Shows each place as a drop now would leave it */
    private fun showDrag(drag: Drag) {
        updateTopBar(animated = WGlobalStorage.getAreAnimationsActive())
        animateToolbarVisibility(animated = WGlobalStorage.getAreAnimationsActive())
        layoutCardRow(animated = true)
        layoutTray(animated = true)
        if (drag.place != Place.TOOLBAR && drag.item.isHideable) {
            snapshotReflow()
            order = configuration.order
            startReflow()
        }
    }

    /** Where [item] would drop for a copy centred at [x], [y]. A place with no room for it takes nothing. */
    private fun getPlace(item: MToolbarItem, x: Float, y: Float): Place {
        val margin = ZONE_MARGIN.dp
        val isOnToolbar = y >= toolbarRow.top - margin && y <= toolbarRow.bottom + margin
        if (!item.isHideable) return Place.TOOLBAR
        if (isOnToolbar) {
            val canHold = configuration.isShown(item) || checkToolbarHold(item)
            return if (canHold) Place.TOOLBAR else Place.NONE
        }
        if (item == MToolbarItem.ACCOUNTS) return Place.TOP
        val isOnCard = !isBarOnly && y >= cardRow.top - margin && y <= cardRow.bottom + margin
        if (isOnCard) {
            val canHold = !configuration.isCardFull || item in configuration.cardItems
            return if (canHold) Place.CARD else Place.NONE
        }
        return Place.TRAY
    }

    /** The place among the row's other actions nearest to [x], in this view's coordinates */
    private fun getCardIndex(x: Float): Int {
        val count = getCardItems().size + 1
        val cellWidth = getCardCellWidth(count)
        val lefts = getCardSlotLefts(count)
        val rowX = x - cardRow.left
        return lefts.indices.minByOrNull { abs(lefts[it] + cellWidth / 2f - rowX) } ?: (count - 1)
    }

    private fun drop() {
        val drag = drag ?: return
        val item = drag.item
        val newConfiguration = when (drag.place) {
            Place.TOOLBAR -> configuration.withShown(item, true).copy(
                order = order,
                isSearchCompact = isFieldCompact
            )

            Place.CARD -> configuration.withCardItem(
                item,
                drag.cardIndex ?: configuration.cardItems.size
            )

            Place.TRAY -> configuration.withShown(item, false).withoutCardItem(item)

            Place.TOP -> configuration.withShown(MToolbarItem.ACCOUNTS, false)
                .copy(isAccountsAtStart = drag.isTopAtStart)

            Place.NONE -> {
                Haptics.play(this, HapticType.ERROR)
                configuration
            }
        }
        val landing = getLanding(drag)
        val ghost = ghost
        if (landing != null && ghost != null && WGlobalStorage.getAreAnimationsActive()) {
            this.ghost = null
            landingItem = item
            land(ghost, landing)
        }
        finishDrag(animated = true, showsStored = false)
        if (drag.place != Place.NONE) Haptics.play(this, HapticType.LIGHT_TAP)
        commit(newConfiguration)
    }

    /** Where the copy lands: its centre and width, in this view's coordinates, and the look it takes there */
    private class Landing(val centerX: Float, val centerY: Float, val width: Float, val look: Look)

    /** The place a drop of [drag] leaves the button at, as the places show it under the copy now */
    private fun getLanding(drag: Drag): Landing? = when (drag.place) {
        Place.TOOLBAR -> {
            val view = getItemView(drag.item)
            val width = view.layoutParams.width.takeIf { drag.item == MToolbarItem.SEARCH }
                ?: HomeToolbarLayout.HEIGHT.dp
            Landing(
                toolbarRow.left + view.translationX + width / 2f,
                toolbarRow.top + HomeToolbarLayout.HEIGHT.dp / 2f,
                width.toFloat(),
                Look.PLAIN
            )
        }

        Place.CARD -> Landing(
            cardRow.left + cardPlaceholder.translationX + cardPlaceholder.width / 2f,
            cardRow.top + (CARD_CIRCLE_TOP + CARD_CIRCLE_SIZE / 2f).dp,
            CARD_CIRCLE_SIZE.dp.toFloat(),
            Look.CARD
        ).takeIf { !cardPlaceholder.isWide }

        Place.TRAY -> Landing(
            tray.left + trayPlace.translationX + trayPlace.width / 2f,
            tray.top + trayPlace.translationY + TILE_SIZE.dp / 2f,
            TILE_SIZE.dp.toFloat(),
            Look.TILE
        )

        Place.TOP -> Landing(
            topRow.left + topPlace.translationX + TOP_BAR_HEIGHT.dp / 2f,
            topRow.top + TOP_BAR_HEIGHT.dp / 2f,
            TOP_BAR_HEIGHT.dp.toFloat(),
            Look.PLAIN
        )

        Place.NONE -> null
    }

    /** The copy takes the place's size and look, and the button shows once it has landed */
    private fun land(ghost: Ghost, landing: Landing) {
        ghost.setLook(landing.look, animated = true)
        val scale = landing.width / ghost.ghostWidth
        ghost.animate()
            .translationX(landing.centerX - ghost.ghostWidth / 2f)
            .translationY(landing.centerY - HomeToolbarLayout.HEIGHT.dp / 2f)
            .scaleX(scale)
            .scaleY(if (ghost.item == MToolbarItem.SEARCH) 1f else scale)
            .setDuration(AnimationConstants.VERY_QUICK_ANIMATION)
            .setInterpolator(CubicBezierInterpolator.EASE_BOTH)
            .withEndAction {
                removeView(ghost)
                if (landingItem == ghost.item) {
                    landingItem = null
                    showLandedItem(ghost.item)
                }
            }
            .start()
    }

    /** The landed button shows in its place at once, under where its copy just was */
    private fun showLandedItem(item: MToolbarItem) {
        applyLayout()
        applyTopLayout()
        val view = when (item) {
            in configuration.cardItems -> cardButtons[item]
            in getTrayItems() -> trayTiles[item]
            else -> null
        }
        view?.animate()?.cancel()
        view?.alpha = 1f
    }

    /** With [showsStored], the places settle into the stored arrangement; a drop stores a new one instead */
    private fun finishDrag(animated: Boolean, showsStored: Boolean = true) {
        drag ?: return
        drag = null
        stopShake()
        ghost?.let { ghost ->
            this.ghost = null
            if (!animated || !WGlobalStorage.getAreAnimationsActive()) {
                removeView(ghost)
                return@let
            }
            ghost.animate()
                .alpha(0f)
                .scaleX(DISMISSED_SCALE)
                .scaleY(DISMISSED_SCALE)
                .setDuration(AnimationConstants.VERY_QUICK_ANIMATION)
                .withEndAction { removeView(ghost) }
                .start()
        }
        if (showsStored) update(animated)
    }

    // MARK: - Menus

    private fun showMenu(target: Target) {
        val item = target.item
        val (anchor, items) = when (target) {
            is Target.Card -> cardButtons.getValue(item).circle to listOf(
                makeAddItem(item),
                makeHideItem { commit(configuration.withoutCardItem(item)) }
            )

            is Target.Toolbar -> when {
                item == MToolbarItem.ACCOUNTS -> accountsCircle to makeAccountItems()

                item.isAction -> getItemView(item) to listOfNotNull(
                    makePutUnderCardItem(item).takeIf { !isBarOnly },
                    makeHideItem { commit(configuration.withShown(item, false)) }
                )

                else -> return
            }

            is Target.Tray -> {
                val canPutUnderCard = !isBarOnly && !configuration.isCardFull
                val canAdd = checkToolbarHold(item)
                if (canPutUnderCard != canAdd) {
                    Haptics.play(this, HapticType.LIGHT_TAP)
                    commit(
                        if (canPutUnderCard) {
                            configuration.withCardItem(item, configuration.cardItems.size)
                        } else {
                            configuration.withAdded(item)
                        }
                    )
                    return
                }
                trayTiles.getValue(item).circle to listOfNotNull(
                    makePutUnderCardItem(item).takeIf { !isBarOnly },
                    makeAddItem(item)
                )
            }

            Target.TopAvatar -> topAccountCircle to makeAccountItems()
        }
        // The menu's backdrop shows the button cut to its own shape, which a badge on its corner would stick out of
        val badge = when (target) {
            is Target.Card -> cardButtons.getValue(item).badge
            is Target.Toolbar -> toolbarBadges[item]
            is Target.Tray -> trayTiles.getValue(item).badge
            Target.TopAvatar -> null
        }
        badge?.isAside = true
        Haptics.play(this, HapticType.SELECTION)
        WMenuPopup.present(
            anchor,
            items,
            positioning = WMenuPopup.Positioning.BELOW,
            // A button near the bottom of the screen keeps clear of the menu, which opens above it
            aboveFallbackYOffset = 0,
            // Every held button is round, and the backdrop shows it so
            windowBackgroundStyle = WMenuPopup.BackgroundStyle.Cutout.fromView(
                anchor,
                roundRadius = anchor.height / 2f
            ),
            backdropStyle = WMenuPopup.BackdropStyle.BlurDimmed,
            usePillShadow = true,
            onDidDismiss = { badge?.isAside = false }
        )
    }

    /** What the toolbar's free place offers: the actions it does not show, those on no place first, and the profile */
    private fun getToolbarCandidates(): List<MToolbarItem> =
        configuration.actionsOrder.filter { !configuration.isShown(it) }
            .sortedBy { it in configuration.cardItems } +
            listOfNotNull(MToolbarItem.ACCOUNTS.takeIf { !isBarOnly && !configuration.isShown(it) })

    /** A free place offers what can stand there and stands elsewhere: the actions on no place first */
    private fun showPlaceMenu(place: FreePlace) {
        val actions = configuration.actionsOrder
        val (anchor, items) = when (place) {
            FreePlace.TOP -> {
                Haptics.play(this, HapticType.LIGHT_TAP)
                moveAccountsToTop(false)
                return
            }

            FreePlace.CARD -> {
                val candidates = actions.filter { it !in configuration.cardItems }
                    .sortedBy { configuration.isShown(it) }
                cardPlaceholder to candidates.map { item ->
                    makeMenuItem(
                        HomeToolbarActions.getToolbarIconRes(item),
                        HomeToolbarActions.getTitle(item),
                        iconSize = ICON_SIZE,
                        subtitle = LocaleController.getString("Bottom Bar")
                            .takeIf { configuration.isShown(item) }
                    ) { commit(configuration.withCardItem(item, configuration.cardItems.size)) }
                }
            }

            FreePlace.TOOLBAR -> {
                val candidates = getToolbarCandidates().filter { it.isAction }
                val actionItems = candidates.map { item ->
                    makeMenuItem(
                        HomeToolbarActions.getToolbarIconRes(item),
                        HomeToolbarActions.getTitle(item),
                        iconSize = ICON_SIZE,
                        subtitle = LocaleController.getString("Under the Card")
                            .takeIf { item in configuration.cardItems }
                    ) { commit(configuration.withAdded(item)) }
                }
                // The avatar opens Settings, so the menu names it so, with a gear drawn as the
                // actions' glyphs are
                val accountItem = makeMenuItem(
                    io.mywallet.app_air.icons.R.drawable.ic_toolbar_settings,
                    LocaleController.getString("Settings"),
                    subtitle = LocaleController.getString("Top Bar"),
                    iconSize = ICON_SIZE
                ) { commit(configuration.withAdded(MToolbarItem.ACCOUNTS)) }
                val accountItems = if (MToolbarItem.ACCOUNTS in getToolbarCandidates()) {
                    listOf(accountItem)
                } else {
                    emptyList()
                }
                toolbarPlace to actionItems + accountItems
            }
        }
        Haptics.play(this, HapticType.SELECTION)
        WMenuPopup.present(
            anchor,
            items,
            positioning = WMenuPopup.Positioning.BELOW,
            windowBackgroundStyle = if (anchor === cardPlaceholder && cardPlaceholder.isWide) {
                val outline = cardPlaceholder.getDrawnFrames().first()
                WMenuPopup.BackgroundStyle.Cutout(
                    anchor.frameAsPath(
                        roundRadius = outline.height() / 2,
                        leftOffset = -outline.left,
                        topOffset = -outline.top,
                        rightOffset = outline.right - anchor.width,
                        bottomOffset = outline.bottom - anchor.height
                    )
                )
            } else {
                WMenuPopup.BackgroundStyle.Cutout.fromView(anchor, roundRadius = 16f.dp)
            },
            backdropStyle = WMenuPopup.BackdropStyle.BlurDimmed,
            usePillShadow = true
        )
    }

    private fun makeMenuItem(
        iconRes: Int,
        title: String,
        isEnabled: Boolean = true,
        subtitle: String? = null,
        iconSize: Int = MENU_ICON_SIZE,
        onTap: () -> Unit
    ): WMenuPopup.Item = WMenuPopup.Item(
        config = WMenuPopup.Item.Config.Item(
            icon = WMenuPopup.Item.Config.Icon(
                iconRes,
                tintColor = WColor.SecondaryText,
                iconSize = iconSize.dp,
                iconMargin = (MENU_ICON_START + (MENU_ICON_SIZE - iconSize) / 2f).dp.roundToInt()
            ),
            title = title,
            titleColor = if (isEnabled) null else WColor.SecondaryText.color,
            subtitle = if (isEnabled) subtitle else LocaleController.getString("No Room")
        ),
        onTap = {
            if (isEnabled) onTap() else Haptics.play(this, HapticType.ERROR)
        }
    )

    private fun makePutUnderCardItem(item: MToolbarItem): WMenuPopup.Item = makeMenuItem(
        io.mywallet.app_air.icons.R.drawable.ic_arrow_up_thin_30,
        LocaleController.getString("\$put_under_card"),
        isEnabled = !configuration.isCardFull
    ) { commit(configuration.withCardItem(item, configuration.cardItems.size)) }

    private fun makeAddItem(item: MToolbarItem): WMenuPopup.Item = makeMenuItem(
        io.mywallet.app_air.icons.R.drawable.ic_arrow_down_thin_30,
        LocaleController.getString("To the Bottom Bar"),
        isEnabled = checkToolbarHold(item)
    ) { commit(configuration.withAdded(item)) }

    /** The button goes off its place to the tray, as the drag target of the same name does */
    private fun makeHideItem(onTap: () -> Unit): WMenuPopup.Item = makeMenuItem(
        io.mywallet.app_air.icons.R.drawable.ic_eye_hidden_thin_30,
        LocaleController.getString("Hide"),
        onTap = onTap
    )

    /** The places the avatar can go to, but the one it stands at */
    private fun makeAccountItems(): List<WMenuPopup.Item> {
        val isLeftStart = !LocaleController.isRTL
        val isOnToolbar = configuration.isShown(MToolbarItem.ACCOUNTS)
        val topSide = configuration.isAccountsAtStart.takeIf { !isOnToolbar }
        return listOfNotNull(
            makeMenuItem(
                io.mywallet.app_air.icons.R.drawable.ic_arrow_left_thin_30,
                LocaleController.getString("On the Left")
            ) { moveAccountsToTop(isAtStart = isLeftStart) }.takeIf { topSide != isLeftStart },
            makeMenuItem(
                io.mywallet.app_air.icons.R.drawable.ic_arrow_right_thin_30,
                LocaleController.getString("On the Right")
            ) { moveAccountsToTop(isAtStart = !isLeftStart) }.takeIf { topSide != !isLeftStart },
            makeMenuItem(
                io.mywallet.app_air.icons.R.drawable.ic_arrow_down_thin_30,
                LocaleController.getString("To the Bottom Bar"),
                isEnabled = checkToolbarHold(MToolbarItem.ACCOUNTS)
            ) { commit(configuration.withAdded(MToolbarItem.ACCOUNTS)) }.takeIf { !isOnToolbar }
        )
    }

    private fun moveAccountsToTop(isAtStart: Boolean) {
        commit(
            configuration.withShown(MToolbarItem.ACCOUNTS, false)
                .copy(isAccountsAtStart = isAtStart)
        )
    }

    // MARK: - Accessibility

    private val accessibilityActionIds = mutableMapOf<View, List<Int>>()

    /** Actions for the screen reader, named as they read out */
    private class AccessibilityActions {
        val items = mutableListOf<Pair<String, () -> Unit>>()

        fun add(label: String, perform: () -> Unit) {
            items += label to perform
        }
    }

    /**
     * What a drag or a tap does, as actions of the rows and the tray's tiles: each row reads out
     * its buttons, and the screen reader moves them through its actions
     */
    private fun updateAccessibility() {
        val hide = LocaleController.getString("Hide")
        val underCard = LocaleController.getString("\$put_under_card")
        val toToolbar = LocaleController.getString("To the Bottom Bar")
        val canPutUnderCard = !isBarOnly && !configuration.isCardFull
        val toolbarActions = configuration.order.filter { it.isAction && configuration.isShown(it) }
        val isAccountOnToolbar = configuration.isShown(MToolbarItem.ACCOUNTS)

        cardRow.contentDescription = describeRow("Under the Card", configuration.cardItems)
        setAccessibilityActions(cardRow) {
            for (item in configuration.cardItems) {
                val title = HomeToolbarActions.getTitle(item)
                add("$hide: $title") { commit(configuration.withoutCardItem(item)) }
                if (checkToolbarHold(item)) {
                    add("$toToolbar: $title") { commit(configuration.withAdded(item)) }
                }
            }
        }

        toolbarRow.contentDescription = describeRow("Bottom Bar", toolbarActions)
        setAccessibilityActions(toolbarRow) {
            for (item in toolbarActions) {
                val title = HomeToolbarActions.getTitle(item)
                add("$hide: $title") { commit(configuration.withShown(item, false)) }
                if (canPutUnderCard) {
                    add("$underCard: $title") { putUnderCard(item) }
                }
            }
            if (isAccountOnToolbar) addAccountActions()
        }

        topRow.contentDescription = LocaleController.getString("Top Bar")
        setAccessibilityActions(topRow) {
            if (!isAccountOnToolbar) addAccountActions()
            add(LocaleController.getString("Tabs")) { showTabsMenu() }
        }

        for ((item, tile) in trayTiles) {
            // A tap on a tile is the preview's own, so the screen reader's goes there too
            ViewCompat.replaceAccessibilityAction(
                tile,
                AccessibilityNodeInfoCompat.AccessibilityActionCompat.ACTION_CLICK,
                null
            ) { _, _ ->
                showMenu(Target.Tray(item))
                true
            }
            setAccessibilityActions(tile) {
                if (canPutUnderCard) add(underCard) { putUnderCard(item) }
                if (checkToolbarHold(item)) {
                    add(toToolbar) { commit(configuration.withAdded(item)) }
                }
            }
        }
    }

    private fun putUnderCard(item: MToolbarItem) {
        commit(configuration.withCardItem(item, configuration.cardItems.size))
    }

    private fun describeRow(titleKey: String, items: List<MToolbarItem>): String =
        listOf(LocaleController.getString(titleKey))
            .plus(items.map(HomeToolbarActions::getTitle))
            .joinToString(", ")

    /** The places the avatar can go to, but the one it stands at, named as its menu names it */
    private fun AccessibilityActions.addAccountActions() {
        val title = LocaleController.getString("Settings")
        val isLeftStart = !LocaleController.isRTL
        val isOnToolbar = configuration.isShown(MToolbarItem.ACCOUNTS)
        val topSide = configuration.isAccountsAtStart.takeIf { !isOnToolbar }
        if (topSide != isLeftStart) {
            add("$title: ${LocaleController.getString("On the Left")}") {
                moveAccountsToTop(isAtStart = isLeftStart)
            }
        }
        if (topSide != !isLeftStart) {
            add("$title: ${LocaleController.getString("On the Right")}") {
                moveAccountsToTop(isAtStart = !isLeftStart)
            }
        }
        if (!isOnToolbar && checkToolbarHold(MToolbarItem.ACCOUNTS)) {
            add("$title: ${LocaleController.getString("To the Bottom Bar")}") {
                commit(configuration.withAdded(MToolbarItem.ACCOUNTS))
            }
        }
    }

    private fun setAccessibilityActions(view: View, build: AccessibilityActions.() -> Unit) {
        accessibilityActionIds.remove(view)?.forEach {
            ViewCompat.removeAccessibilityAction(view, it)
        }
        val actions = AccessibilityActions().apply(build).items
        accessibilityActionIds[view] = actions.map { (label, perform) ->
            ViewCompat.addAccessibilityAction(view, label) { _, _ ->
                perform()
                true
            }
        }
    }

    // MARK: - Theme

    override val isTinted = true
    override fun updateTheme() {
        setBackgroundColor(WColor.Background.color, ViewConstants.BLOCK_RADIUS.dp)
        for (item in MToolbarItem.entries) {
            getItemView(item).setBackgroundColor(
                Color.TRANSPARENT,
                HomeToolbarLayout.HEIGHT.dp / 2f,
                clipToBounds = true
            )
        }
        for (view in listOf(tabsPill, topAccountCircle)) {
            view.setBackgroundColor(Color.TRANSPARENT, TOP_BAR_HEIGHT.dp / 2f, clipToBounds = true)
        }
        tabSelection.setBackgroundColor(
            WColor.Tint.color.colorWithAlpha(31),
            (TOP_BAR_HEIGHT - 2 * TAB_SELECTION_INSET).dp / 2f
        )
        tabLabels.forEachIndexed { index, label ->
            label.setTextColor(if (index == 0) WColor.Tint.color else WColor.SecondaryText.color)
        }
        captions.forEach { it.setTextColor(WColor.SecondaryText.color) }
        trayTitle.setTextColor(WColor.PrimaryText.color)
        resetLabel.setTextColor(WColor.Tint.color)
        trayPlace.updateTheme()
        topPlace.updateTheme()
        tabsPlace.updateTheme()
        toolbarPlace.updateTheme()
        toolbarSlotPlace.updateTheme()
        fieldSlotPlace.updateTheme()
        topAccountIconView.updateTheme()
        glassViews.values.forEach { it.updateTheme() }
        cardGlassViews.forEach { it.updateTheme() }
        val iconColor = WColor.SecondaryText.color
        searchIcon.setColorFilter(iconColor)
        plusIcon.setColorFilter(iconColor)
        actionIcons.forEach { it.setColorFilter(iconColor) }
        accountIconView.updateTheme()
        cardButtons.values.forEach { it.updateTheme() }
        cardPlaceholder.updateTheme()
        trayTiles.values.forEach { it.updateTheme() }
        toolbarBadges.values.forEach { it.updateTheme() }
    }

    // MARK: - Views

    /** Sets a badge's centre in from the top trailing corner of a circle [circleSize] wide, [circleTop] down */
    private fun createBadgeParams(circleSize: Int, circleTop: Int): FrameLayout.LayoutParams =
        FrameLayout.LayoutParams(
            BADGE_SIZE.dp,
            BADGE_SIZE.dp,
            Gravity.TOP or Gravity.CENTER_HORIZONTAL
        ).apply {
            // At the circle's leading corner
            val offset = (circleSize / 2 - BADGE_INSET).dp
            leftMargin = if (LocaleController.isRTL) offset else -offset
            topMargin = (circleTop + BADGE_INSET).dp - BADGE_SIZE.dp / 2
        }

    /** An action as the row under the card shows it, with a badge that takes it away */
    @SuppressLint("ViewConstructor")
    private inner class CardButton(context: Context, item: MToolbarItem) :
        FrameLayout(context),
        WThemedView {
        val circle = FrameLayout(context)
        private val icon = AppCompatImageView(context).apply {
            setImageResource(HomeToolbarActions.getCardIconRes(item))
        }
        private val label = WLabel(context).apply {
            setStyle(12f)
            gravity = Gravity.CENTER
            isSingleLine = true
            text = HomeToolbarActions.getTitle(item)
        }
        val badge = BadgeView(context, isPlus = false).apply {
            setOnClickListener { commit(configuration.withoutCardItem(item)) }
        }

        init {
            clipChildren = false
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
            circle.addView(
                icon,
                LayoutParams(CARD_ICON_SIZE.dp, CARD_ICON_SIZE.dp, Gravity.CENTER)
            )
            addView(
                circle,
                LayoutParams(CARD_CIRCLE_SIZE.dp, CARD_CIRCLE_SIZE.dp, Gravity.CENTER_HORIZONTAL)
                    .apply { topMargin = CARD_CIRCLE_TOP.dp }
            )
            addView(label, LayoutParams(LayoutParams.MATCH_PARENT, LABEL_HEIGHT.dp, Gravity.BOTTOM))
            addView(badge, createBadgeParams(CARD_CIRCLE_SIZE, CARD_CIRCLE_TOP))
        }

        override fun updateTheme() {
            circle.setBackgroundColor(
                Color.TRANSPARENT,
                CARD_CIRCLE_SIZE.dp / 2f,
                clipToBounds = true
            )
            icon.setColorFilter(WColor.Icon.color)
            label.setTextColor(WColor.PrimaryText.color)
            badge.updateTheme()
        }
    }

    /** An action in the tray: its colored circle from the actions menu with a plus on the corner, over its title */
    @SuppressLint("ViewConstructor")
    private inner class TrayTile(context: Context, item: MToolbarItem) :
        FrameLayout(context),
        WThemedView {
        val circle = FrameLayout(context).apply {
            background = HomeActionTiles.createDrawable(item)
        }
        private val icon = AppCompatImageView(context).apply {
            setImageResource(HomeToolbarActions.getIconRes(item))
            setColorFilter(Color.WHITE)
        }
        private val label = WLabel(context).apply {
            setStyle(12f)
            gravity = Gravity.CENTER
            isSingleLine = true
            text = HomeToolbarActions.getTitle(item)
        }
        val badge = BadgeView(context, isPlus = true)

        init {
            clipChildren = false
            contentDescription = HomeToolbarActions.getTitle(item)
            circle.addView(icon, LayoutParams(TILE_ICON_SIZE.dp, TILE_ICON_SIZE.dp, Gravity.CENTER))
            addView(circle, LayoutParams(TILE_SIZE.dp, TILE_SIZE.dp, Gravity.CENTER_HORIZONTAL))
            addView(label, LayoutParams(LayoutParams.MATCH_PARENT, LABEL_HEIGHT.dp, Gravity.BOTTOM))
            addView(badge, createBadgeParams(TILE_SIZE, circleTop = 0))
        }

        // Faded without a layer of its own, which would cut the badge off at the tile's bounds
        override fun hasOverlappingRendering(): Boolean = false

        override fun updateTheme() {
            label.setTextColor(WColor.PrimaryText.color)
            badge.updateTheme()
        }
    }
}

/** A small round badge on a button's corner, with a minus that takes the button away or a plus that places it */
@SuppressLint("ViewConstructor")
private class BadgeView(context: Context, private val isPlus: Boolean) :
    View(context),
    WThemedView {
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val glyphPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = GLYPH_STROKE.dp
        strokeCap = Paint.Cap.ROUND
    }
    private var fillColor = 0

    /** Fades away while its button's menu is open, and back after */
    var isAside = false
        set(value) {
            if (field == value) return
            field = value
            animateShown(if (value) 0f else 1f)
        }
    private var shown = 1f
    private var shownAnimator: ValueAnimator? = null

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        if (!isPlus) contentDescription = LocaleController.getString("Hide")
        updateTheme()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (shown <= 0f) return
        // The badge stands on what it covers with no outline, a little inside its touch area
        val radius = min(width, height) / 2f - EDGE_INSET.dp
        val centerX = width / 2f
        val centerY = height / 2f
        fillPaint.color = fillColor
        fillPaint.alpha = (fillPaint.alpha * shown).roundToInt()
        glyphPaint.color = Color.WHITE
        glyphPaint.alpha = (255 * shown).roundToInt()
        canvas.drawCircle(centerX, centerY, radius, fillPaint)
        val arm = radius * GLYPH_ARM
        canvas.drawLine(centerX - arm, centerY, centerX + arm, centerY, glyphPaint)
        if (isPlus) canvas.drawLine(centerX, centerY - arm, centerX, centerY + arm, glyphPaint)
    }

    override fun updateTheme() {
        // A plus, which places, is green; a minus, which takes away, is gray
        fillColor = if (isPlus) WColor.Green.color else WColor.SecondaryText.color
        invalidate()
    }

    private fun animateShown(target: Float) {
        shownAnimator?.cancel()
        if (!WGlobalStorage.getAreAnimationsActive()) {
            shown = target
            invalidate()
            return
        }
        shownAnimator = ValueAnimator.ofFloat(shown, target).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            addUpdateListener {
                shown = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    private companion object {
        const val EDGE_INSET = 2f
        const val GLYPH_STROKE = 1.6f

        /** How far the glyph's arms reach from the middle, of the badge's radius */
        const val GLYPH_ARM = 0.4f
    }
}
