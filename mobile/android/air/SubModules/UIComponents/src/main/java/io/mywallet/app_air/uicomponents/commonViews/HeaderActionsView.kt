package io.mywallet.app_air.uicomponents.commonViews

import android.animation.ObjectAnimator
import android.animation.PropertyValuesHolder
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.drawable.Drawable
import android.os.Build
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.ViewTreeObserver
import android.view.animation.LinearInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.appcompat.widget.AppCompatImageView
import androidx.constraintlayout.widget.ConstraintSet
import androidx.core.graphics.toColorInt
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.sp
import io.mywallet.app_air.uicomponents.helpers.HapticType
import io.mywallet.app_air.uicomponents.helpers.Haptics
import io.mywallet.app_air.uicomponents.helpers.HomeToolbarActions
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.INavigationPopup
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WFrameLayout
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup.Positioning
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.requireDrawableCompat
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MToolbarItem
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.RestrictedFeature
import io.mywallet.app_air.walletcore.stores.StakingStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import io.mywallet.app_air.walletcore.tokenIdToStakingTokenId
import kotlin.math.abs
import kotlin.math.roundToInt

@SuppressLint("ViewConstructor")
class HeaderActionsView(
    context: Context,
    var tabs: List<Item>,
    var onClick: ((Identifier) -> Unit)?
) : WCell(context),
    WThemedView,
    IHeaderActionsView {

    private var actionViews = HashMap<Identifier, HeaderActionItem>()
    var tabsLocalized = if (LocaleController.isRTL) tabs.asReversed() else tabs

    private var itemViews = ArrayList<HeaderActionItem>()
    private var account: MAccount? = null

    /**
     * Buttons keep the width they have when this many share the row, so fewer stand centred rather than spread. Zero
     * spreads them over the row.
     */
    var layoutItemCount = 0
        set(value) {
            if (field == value) return
            field = value
            configureViews()
        }

    /**
     * Fewer buttons than [layoutItemCount], with the free place among them, grow up to the preferred width while
     * they fit, as in other rows of buttons
     */
    var shouldWidenFewerItems = false

    /**
     * A held button, for a drag to lift: its identifier, whether the hold also opened the button's menu, and where
     * the finger went down on screen. Returns whether the drag took the hold.
     */
    var onItemHold: ((Identifier, Boolean, Float, Float) -> Boolean)? = null

    /** The free place's index among the shown buttons in reading order, null for none */
    private var placeholderIndex: Int? = null
    private val placeholderView by lazy {
        HomeCardPlaceholderView(
            context,
            ICON_SIZE.dp,
            ICON_TOP.dp,
            13f,
            titleHeight = TITLE_HEIGHT.dp,
            titleGap = TITLE_GAP.dp
        ).apply {
            id = generateViewId()
        }
    }
    private var sendMenu: INavigationPopup? = null
    private var downX = 0f
    private var downY = 0f

    init {
        layoutParams = LayoutParams(MATCH_PARENT, HEIGHT.dp).apply {
            insetsUpdated()
        }
        layoutDirection = LAYOUT_DIRECTION_LTR
        clipChildren = false
        clipToPadding = false
    }

    override fun setupViews() {
        super.setupViews()

        configureViews()
    }

    fun resetTabs(tabs: List<Item>) {
        this.tabs = tabs
        tabsLocalized = if (LocaleController.isRTL) tabs.asReversed() else tabs
        configureViews()
    }

    private fun generateItems() {
        actionViews.clear()
        itemViews.clear()

        val arr = ArrayList<HeaderActionItem>()
        for (tab in tabsLocalized) {
            val tabItem = HeaderActionItem(context, tab)
            actionViews[tab.identifier] = tabItem
            arr.add(tabItem)
        }
        itemViews = arr
        updateTextSizes()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun configureViews() {
        removeAllViews()
        generateItems()
        itemViews.forEachIndexed { index, itemView ->
            val width = when {
                layoutItemCount > 0 -> getFixedItemWidth()
                itemViews.size == 1 -> MATCH_PARENT
                else -> 0
            }
            addView(itemView, LayoutParams(width, MATCH_PARENT))
            val identifier = tabsLocalized[index].identifier
            itemView.setOnClickListener {
                if (alpha > 0) {
                    onClick?.invoke(identifier)
                }
            }
            itemView.setOnTouchListener { _, event ->
                if (event.actionMasked == MotionEvent.ACTION_DOWN) {
                    downX = event.rawX
                    downY = event.rawY
                }
                false
            }
            // A drag takes only a touch, not an accessibility long click
            itemView.setOnLongClickListener {
                val opensMenu = identifier == Identifier.SEND
                if (alpha <= 0 || (!opensMenu && onItemHold == null)) {
                    return@setOnLongClickListener false
                }
                val isTouch = itemView.isPressed
                if (opensMenu) {
                    Haptics.play(this, HapticType.LIGHT_TAP)
                    presentSendSellMenu(itemView)
                }
                val isDragging = isTouch &&
                    onItemHold?.invoke(identifier, opensMenu, downX, downY) == true
                isDragging || opensMenu
            }
        }
        placeholderIndex?.let { addView(placeholderView, LayoutParams(0, MATCH_PARENT)) }
        applyChain(animated = false)
        // New buttons join a wiggle that is on
        if (isShaking) applyShake()

        insetsUpdated()
        updateTheme()
        this.account?.let { account ->
            updateActions(account)
        }
    }

    /** Keeps a free place at [index] among the shown buttons in reading order, ringed while [isTargeted]; null closes it */
    fun setPlaceholder(index: Int?, isTargeted: Boolean = false) {
        placeholderView.isTargeted = index != null && isTargeted
        if (index == placeholderIndex) return
        val wasShown = placeholderIndex != null
        placeholderIndex = index
        // The buttons make room for the place and close it up again; the place itself fades in where it stands
        val isAnimated = WGlobalStorage.getAreAnimationsActive() && isLaidOut &&
            itemViews.any { it.visibility != GONE }
        if (index != null && !wasShown) {
            placeholderView.animate().cancel()
            placeholderView.alpha = if (isAnimated) 0f else 1f
            addView(placeholderView, LayoutParams(0, MATCH_PARENT))
            if (isAnimated) {
                placeholderView.animate().alpha(1f)
                    .setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
            }
        } else if (index == null) {
            // A place that comes back starts whole unless it fades in again
            placeholderView.animate().cancel()
            placeholderView.alpha = 1f
            removeView(placeholderView)
        }
        // The free place takes the room of a button
        if (shouldWidenFewerItems) updateItemWidths()
        applyChain(
            animated = isAnimated,
            excludedView = placeholderView.takeIf { index != null && !wasShown }
        )
    }

    /** The place among the shown buttons, with a free place added, nearest to [screenX] */
    fun getInsertionIndex(screenX: Float): Int {
        val shown = itemViews.filter { it.visibility != GONE && it.id != placeholderView.id }
        val count = shown.size + 1
        val location = IntArray(2)
        getLocationOnScreen(location)
        val rowWidth = width - paddingLeft - paddingRight
        val itemWidth = getFixedItemWidth()
        val total = count * itemWidth + (count - 1) * ITEM_GAP.dp
        val start = location[0] + paddingLeft + (rowWidth - total) / 2f
        val position = (0 until count).minByOrNull { position ->
            abs(start + position * (itemWidth + ITEM_GAP.dp) + itemWidth / 2f - screenX)
        } ?: (count - 1)
        return if (LocaleController.isRTL) count - 1 - position else position
    }

    /**
     * What the row's buttons and its free place draw, on screen as they stand now: each button's circle and the text
     * of its title, and the place's outline and title
     */
    fun getSlotFrames(): List<RectF> {
        val location = IntArray(2)
        val frames = mutableListOf<RectF>()
        for (item in itemViews) {
            if (item.visibility != VISIBLE || item.alpha <= 0f) continue
            val circle = item.iconContainer
            circle.getLocationOnScreen(location)
            frames += RectF(
                location[0].toFloat(),
                location[1].toFloat(),
                location[0] + circle.width * circle.scaleX,
                location[1] + circle.height * circle.scaleY
            )
            val label = item.label
            val text = label.text.toString()
            val textWidth = label.paint.measureText(text).coerceAtMost(label.width.toFloat())
            label.getLocationOnScreen(location)
            val textLeft = location[0] + (label.width - textWidth) / 2
            frames +=
                getTitleHole(textLeft, location[1].toFloat(), textWidth, label.height.toFloat())
        }
        if (placeholderIndex != null && placeholderView.isAttachedToWindow) {
            placeholderView.getLocationOnScreen(location)
            val drawn = placeholderView.getDrawnFrames()
            frames += drawn[0].apply { offset(location[0].toFloat(), location[1].toFloat()) }
            drawn.getOrNull(1)?.let { title ->
                frames += getTitleHole(
                    location[0] + title.left,
                    location[1] + title.top,
                    title.width(),
                    title.height()
                )
            }
        }
        return frames
    }

    /** A title's bright place: a pill around its text, [textWidth] wide, in the title's box [height] tall at [top] */
    private fun getTitleHole(textLeft: Float, top: Float, textWidth: Float, height: Float) = RectF(
        textLeft - TITLE_HOLE_PADDING.dp,
        top - TITLE_HOLE_VERTICAL_PADDING.dp,
        textLeft + textWidth + TITLE_HOLE_PADDING.dp,
        top + height + TITLE_HOLE_VERTICAL_PADDING.dp
    )

    /** [identifier]'s button */
    fun getItemView(identifier: Identifier): View? = actionViews[identifier]

    /** The circle of [identifier]'s button on screen */
    fun getCircleFrame(identifier: Identifier): RectF? {
        val circle = actionViews[identifier]?.iconContainer ?: return null
        val location = IntArray(2)
        circle.getLocationOnScreen(location)
        return RectF(
            location[0].toFloat(),
            location[1].toFloat(),
            location[0] + circle.width * circle.scaleX,
            location[1] + circle.height * circle.scaleY
        )
    }

    fun dismissSendMenu() {
        sendMenu?.dismiss()
        sendMenu = null
    }

    private val shakeAnimators = mutableListOf<ObjectAnimator>()
    private var isShaking = false
    private val visibleRect = Rect()

    /** The wiggle runs only while the row is on screen, which the window checks again as it draws */
    private val shakeVisibilityListener = ViewTreeObserver.OnPreDrawListener {
        if (getIsShakeRunnable() != shakeAnimators.isNotEmpty()) applyShake()
        true
    }

    /** While a drag rearranges the places for buttons, the row's buttons wiggle with the toolbar's */
    fun setShaking(isShaking: Boolean) {
        if (isShaking == this.isShaking) return
        this.isShaking = isShaking
        viewTreeObserver.removeOnPreDrawListener(shakeVisibilityListener)
        // A detached row starts listening as it attaches
        if (isShaking && isAttachedToWindow) {
            viewTreeObserver.addOnPreDrawListener(shakeVisibilityListener)
        }
        applyShake()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (isShaking) viewTreeObserver.addOnPreDrawListener(shakeVisibilityListener)
    }

    override fun onDetachedFromWindow() {
        viewTreeObserver.removeOnPreDrawListener(shakeVisibilityListener)
        shakeAnimators.forEach { it.cancel() }
        shakeAnimators.clear()
        super.onDetachedFromWindow()
    }

    /** Whether the wiggle can run: it is on, animations are, and the row shows on screen */
    private fun getIsShakeRunnable(): Boolean =
        isShaking && WGlobalStorage.getAreAnimationsActive() &&
            // E2E runs turn animators off; the looping wiggle stops for them in debug builds
            (!DEBUG_MODE || areSystemAnimatorsEnabled) &&
            isAttachedToWindow && isShown && getGlobalVisibleRect(visibleRect)

    private val areSystemAnimatorsEnabled: Boolean
        get() = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || ValueAnimator.areAnimatorsEnabled()

    private fun applyShake() {
        shakeAnimators.forEach { it.cancel() }
        shakeAnimators.clear()
        itemViews.forEach { it.rotation = 0f }
        if (!getIsShakeRunnable()) return
        itemViews.forEachIndexed { index, itemView ->
            val rotation = PropertyValuesHolder.ofFloat(
                View.ROTATION,
                0f,
                -SHAKE_ANGLE / 2,
                SHAKE_ANGLE,
                -SHAKE_ANGLE / 2,
                SHAKE_ANGLE,
                0f
            )
            shakeAnimators += ObjectAnimator.ofPropertyValuesHolder(itemView, rotation).apply {
                duration = AnimationConstants.SLOW_ANIMATION
                repeatCount = ObjectAnimator.INFINITE
                interpolator = LinearInterpolator()
                start()
                currentPlayTime = duration * index / itemViews.size.coerceAtLeast(1)
            }
        }
    }

    /**
     * Chains the shown buttons and the free place across the row, in reading order, moving them there with
     * [animated], all but [excludedView]
     */
    private fun applyChain(animated: Boolean, excludedView: View? = null) {
        val chainStyle = if (layoutItemCount > 0) {
            ConstraintSet.CHAIN_PACKED
        } else {
            ConstraintSet.CHAIN_SPREAD
        }
        val shown = itemViews.filter { it.visibility != GONE }
        val chain: MutableList<View> = itemViews.toMutableList()
        placeholderIndex?.let { index ->
            // The views stand left to right; in RTL the reading order runs the other way
            val position = if (LocaleController.isRTL) shown.size - index else index
            val before = shown.getOrNull(position)
            chain.add(before?.let { chain.indexOf(it) } ?: chain.size, placeholderView)
            val isWide = shown.isEmpty()
            placeholderView.isWide = isWide
            val placeWidth = if (isWide) {
                width - paddingLeft - paddingRight
            } else {
                getFixedItemWidth()
            }
            if (placeholderView.layoutParams.width != placeWidth) {
                placeholderView.layoutParams =
                    placeholderView.layoutParams.apply { width = placeWidth }
            }
        }
        // The chain takes the gaps from the margins, which the set copies when it is made
        chain.forEachIndexed { index, view ->
            val margin = if (index == 0) 0 else ITEM_GAP.dp
            (view.layoutParams as? MarginLayoutParams)?.takeIf { it.leftMargin != margin }?.let {
                it.leftMargin = margin
                view.layoutParams = it
            }
        }
        val constraints = constraintSet().apply {
            chain.forEachIndexed { index, view ->
                toTop(view)
                toBottom(view)
                when (index) {
                    0 -> leftToLeft(view, this@HeaderActionsView)
                    else -> leftToRight(view, chain[index - 1])
                }
            }
            // A button alone stands in the middle of the row, as a chain of them does
            chain.lastOrNull()?.let { rightToRight(it, this@HeaderActionsView) }
            if (chain.size > 1) {
                createHorizontalChain(
                    ConstraintSet.PARENT_ID,
                    ConstraintSet.LEFT,
                    ConstraintSet.PARENT_ID,
                    ConstraintSet.RIGHT,
                    chain.map { it.id }.toIntArray(),
                    null,
                    chainStyle
                )
            }
        }
        if (animated) {
            constraints.layoutAnimated(excludedView = excludedView)
        } else {
            constraints.layout()
        }
    }

    private fun isSellAllowed(): Boolean = account?.supportsBuyWithCard == true &&
        !ConfigStore.isRestricted(RestrictedFeature.OFF_RAMP)

    private fun presentSendSellMenu(anchorView: View) {
        val items = mutableListOf<WMenuPopup.Item>()
        items.add(
            WMenuPopup.Item(
                R.drawable.ic_header_popup_menu_send_outline,
                LocaleController.getString("Send")
            ) {
                onClick?.invoke(Identifier.SEND)
            }.apply { testViewId = UIComponentsR.id.send_menu_send }
        )
        items.add(
            WMenuPopup.Item(
                R.drawable.ic_header_popup_menu_multisend_outline,
                LocaleController.getString("Multisend")
            ) {
                onClick?.invoke(Identifier.MULTISEND)
            }.apply { testViewId = UIComponentsR.id.send_menu_multisend }
        )
        if (isSellAllowed()) {
            items.add(
                WMenuPopup.Item(
                    R.drawable.ic_header_popup_menu_sell_outline,
                    LocaleController.getString("Sell")
                ) {
                    onClick?.invoke(Identifier.SELL)
                }.apply { testViewId = UIComponentsR.id.send_menu_sell }
            )
        }
        sendMenu = WMenuPopup.present(
            anchorView,
            items,
            positioning = Positioning.BELOW,
            backdropStyle = WMenuPopup.BackdropStyle.BlurDimmed,
            usePillShadow = true
        )
    }

    data class Item(val identifier: Identifier, val icon: Drawable, val title: String)

    enum class Identifier {
        BUY,
        RECEIVE,
        SEND,
        MULTISEND,
        SELL,
        EARN,
        SWAP,
        LOCK_APP,
        TOGGLE_SENSITIVE_DATA_PROTECTION,
        SCAN_QR,
        SCROLL_TO_TOP,
        DETAILS,
        REPEAT,
        SHARE,
        WALLET_SETTINGS,
        WALLET_MENU,
        EDIT,
        BACK;

        /** Stable resource id of the action row button, for UI automation */
        val testViewId: Int?
            get() = when (this) {
                RECEIVE -> UIComponentsR.id.header_action_fund
                SEND -> UIComponentsR.id.header_action_send
                SWAP -> UIComponentsR.id.header_action_swap
                EARN -> UIComponentsR.id.header_action_earn
                SELL -> UIComponentsR.id.header_action_sell
                BUY -> UIComponentsR.id.header_action_buy
                SCAN_QR -> UIComponentsR.id.header_action_scan
                DETAILS -> UIComponentsR.id.header_action_details
                REPEAT -> UIComponentsR.id.header_action_repeat
                SHARE -> UIComponentsR.id.header_action_share
                else -> null
            }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (layoutItemCount == 0 || w == oldw) return
        updateItemWidths()
        if (placeholderIndex != null) post { applyChain(animated = false) }
    }

    private fun updateItemWidths() {
        if (layoutItemCount == 0) return
        val width = getFixedItemWidth()
        itemViews.forEach { itemView ->
            if (itemView.layoutParams.width != width) {
                itemView.layoutParams = itemView.layoutParams.apply { this.width = width }
            }
        }
    }

    /** The width each button takes in a row of [layoutItemCount], before the view is measured a guess */
    private fun getFixedItemWidth(): Int {
        val rowWidth = if (width > 0) width - paddingLeft - paddingRight else return 0
        val fullWidth = getItemWidth(rowWidth, layoutItemCount)
        if (!shouldWidenFewerItems) return fullWidth
        val shownCount = itemViews.count { it.visibility != GONE }
        val placeCount = if (placeholderIndex != null) 1 else 0
        val count = (shownCount + placeCount).coerceIn(1, layoutItemCount)
        return getItemWidth(rowWidth, count).coerceAtMost(maxOf(fullWidth, PREFERRED_ITEM_WIDTH.dp))
    }

    private fun getItemWidth(rowWidth: Int, count: Int): Int =
        ((rowWidth - (count - 1) * ITEM_GAP.dp) / count).coerceAtLeast(0)

    override fun insetsUpdated() {
        val extraPadding = when (if (layoutItemCount > 0) layoutItemCount else itemViews.size) {
            2 -> 48f
            3 -> 32f
            4 -> 20f
            else -> 0f
        }
        setPadding(
            (17.5f - ViewConstants.HORIZONTAL_PADDINGS + extraPadding).dp.roundToInt(),
            paddingTop,
            (17.5f - ViewConstants.HORIZONTAL_PADDINGS + extraPadding).dp.roundToInt(),
            paddingBottom
        )
    }

    override val isTinted = true
    override fun updateTheme() {
        val iconBackgroundColor =
            if (ThemeManager.isDark) "#1F1F1F".toColorInt() else "#FCFCFD".toColorInt()
        val shadowColor =
            if (ThemeManager.isDark) "#40000000".toColorInt() else "#0F003C5D".toColorInt()
        val accentColor = WColor.Tint.color
        val accentShadowColor = (accentColor and 0x00FFFFFF) or 0x60000000
        val iconColor = WColor.Icon.color

        for (itemView in itemViews) {
            itemView.iconContainer.background =
                CircleShadowDrawable(iconBackgroundColor, shadowColor, accentShadowColor)

            itemView.iconView.setColorFilter(iconColor)
            itemView.label.setTextColor(iconColor)
        }
    }

    private class CircleShadowDrawable(
        private val circleColor: Int,
        private val normalShadowColor: Int,
        private val pressedShadowColor: Int
    ) : Drawable() {
        private var isPressed = false

        private val circlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = circleColor
        }
        private val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = Color.TRANSPARENT
        }

        override fun draw(canvas: Canvas) {
            val centerX = bounds.width() / 2f
            val centerY = bounds.height() / 2f
            val radius = minOf(bounds.width(), bounds.height()) / 2f

            val shadowColor = if (isPressed) pressedShadowColor else normalShadowColor
            shadowPaint.setShadowLayer(10f.dp, 0f, 3f.dp, shadowColor)
            canvas.drawCircle(centerX, centerY, radius, shadowPaint)
            canvas.drawCircle(centerX, centerY, radius, circlePaint)
        }

        override fun isStateful(): Boolean = true

        override fun onStateChange(state: IntArray): Boolean {
            val pressed = state.contains(android.R.attr.state_pressed)
            if (pressed != isPressed) {
                isPressed = pressed
                invalidateSelf()
                return true
            }
            return false
        }

        override fun setAlpha(alpha: Int) {
            circlePaint.alpha = alpha
        }

        override fun setColorFilter(colorFilter: android.graphics.ColorFilter?) {
            circlePaint.colorFilter = colorFilter
        }

        @Deprecated("Deprecated in Java")
        override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
    }

    fun updateTextSizes() {
        post {
            val labels = itemViews.map { it.label }
            var finalSize = 13f
            val minSize = 8f
            val step = 1f
            while (finalSize >= minSize) {
                val fitsAll = labels.all { label ->
                    label.paint.textSize = finalSize.sp
                    val textWidth = label.paint.measureText(label.text.toString())
                    // A label is as wide as its text; its button gives the room
                    val room = (label.parent as? View)?.width ?: 0
                    room == 0 || textWidth <= room - 8.dp
                }
                if (fitsAll) break
                finalSize -= step
            }
            labels.forEach { label ->
                label.setTextSize(TypedValue.COMPLEX_UNIT_SP, finalSize)
                label.requestLayout()
            }
        }
    }

    override var fadeInPercent: Float = 1f
        set(value) {
            if (field == value) return
            field = value
            val alphaValue = ((value - 0.4f) * 5 / 3).coerceAtLeast(0f)
            alpha = alphaValue
            itemViews.forEach {
                it.iconContainer.apply {
                    scaleX = alphaValue
                    scaleY = alphaValue
                }
            }
        }

    override fun onDestroy() {
        onClick = null
    }

    override fun updateActions(account: MAccount?, tokenId: String?) {
        this.account = account
        val isLpToken = TokenStore.getToken(tokenId)?.isLpToken == true
        setReceiveVisibility(account?.supportsReceiveScreen == true)
        setSendVisibility(account?.supportsSend == true)
        setEarnVisibility(account?.supportsEarn == true)
        setSwapVisibility(account?.supportsSwap == true && !isLpToken)
        updateEarnTitle(account, tokenId)
    }

    private fun updateEarnTitle(account: MAccount?, tokenId: String?) {
        val label = actionViews[Identifier.EARN]?.label ?: return
        val hasActiveStaking = account?.let { currentAccount ->
            val stakingTokenId = tokenId?.let { tokenIdToStakingTokenId(it) ?: it }
            StakingStore.getStakingState(currentAccount.accountId)?.let { stakingData ->
                if (stakingTokenId != null) {
                    stakingData.hasActiveStaking(stakingTokenId)
                } else {
                    stakingData.hasActiveStaking()
                }
            } ?: false
        } ?: false
        val title = LocaleController.getString(if (hasActiveStaking) "Earning" else "Earn")
        if (label.text == title) {
            return
        }
        label.text = title
        updateTextSizes()
    }

    private fun setReceiveVisibility(visible: Boolean) {
        actionViews[Identifier.RECEIVE]?.visibility = if (visible) VISIBLE else GONE
    }

    private fun setSendVisibility(visible: Boolean) {
        actionViews[Identifier.SEND]?.visibility = if (visible) VISIBLE else GONE
    }

    private fun setSwapVisibility(visible: Boolean) {
        actionViews[Identifier.SWAP]?.visibility = if (visible) VISIBLE else GONE
    }

    private fun setEarnVisibility(visible: Boolean) {
        actionViews[Identifier.EARN]?.visibility = if (visible) VISIBLE else GONE
    }

    private class HeaderActionItem(context: Context, item: Item) : WView(context) {
        val iconContainer: WFrameLayout = WFrameLayout(context).apply {
            pivotX = ICON_SIZE.dp / 2f
            pivotY = ICON_SIZE.dp.toFloat()
        }
        val iconView: AppCompatImageView = AppCompatImageView(context).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            setImageDrawable(item.icon)
        }
        val label: WLabel = WLabel(context).apply {
            gravity = Gravity.CENTER
            setSingleLine()
            setStyle(13f, WFont.Regular)
            text = item.title
        }

        init {
            // Set before `setConstraints`, which anchors children to the current id
            item.identifier.testViewId?.let { id = it }
            clipChildren = false
            clipToPadding = false

            iconContainer.addView(
                iconView,
                FrameLayout.LayoutParams(ICON_INNER_SIZE.dp, ICON_INNER_SIZE.dp, Gravity.CENTER)
            )
            addView(iconContainer, LayoutParams(ICON_SIZE.dp, ICON_SIZE.dp))
            // As wide as its text and centered under the icon, so it never shifts or gets cut as the button narrows
            // for a free place
            addView(label, LayoutParams(WRAP_CONTENT, TITLE_HEIGHT.dp))

            setConstraints {
                toCenterX(label)
                toBottom(label)
                toTop(iconContainer, ICON_TOP.toFloat())
                toCenterX(iconContainer)
                bottomToTop(iconContainer, label, TITLE_GAP.toFloat())
            }
        }
    }

    companion object {
        const val HEIGHT = 94
        private const val ICON_SIZE = 44
        private const val ICON_TOP = 14
        private const val ICON_INNER_SIZE = 30
        private const val ITEM_GAP = 11
        private const val PREFERRED_ITEM_WIDTH = 100

        private const val TITLE_HEIGHT = 20
        private const val TITLE_GAP = 12

        /** How far a title's bright place reaches past its text, while the screen around the row is dimmed */
        private const val TITLE_HOLE_PADDING = 8
        private const val TITLE_HOLE_VERTICAL_PADDING = 2

        /** The swing of a button either way while the places are rearranged, in degrees */
        private const val SHAKE_ANGLE = 1.2f

        fun headerTabs(context: Context, showEarn: Boolean): List<Item> =
            mutableListOf<Item>().apply {
                add(
                    Item(
                        Identifier.RECEIVE,
                        context.requireDrawableCompat(R.drawable.ic_card_fund),
                        LocaleController.getString("Fund")
                    )
                )
                add(
                    Item(
                        Identifier.SEND,
                        context.requireDrawableCompat(R.drawable.ic_card_send),
                        LocaleController.getString("Send")
                    )
                )
                add(
                    Item(
                        Identifier.SWAP,
                        context.requireDrawableCompat(R.drawable.ic_card_trade),
                        LocaleController.getString("Trade")
                    )
                )
                if (showEarn) {
                    add(
                        Item(
                            Identifier.EARN,
                            context.requireDrawableCompat(R.drawable.ic_card_earn),
                            LocaleController.getString("Earn")
                        )
                    )
                }
            }

        /** The buttons under the home card for [items], in order */
        fun cardTabs(context: Context, items: List<MToolbarItem>): List<Item> = items.map { item ->
            Item(
                HomeToolbarActions.getIdentifier(item),
                context.requireDrawableCompat(HomeToolbarActions.getCardIconRes(item)),
                HomeToolbarActions.getTitle(item)
            )
        }
    }
}
