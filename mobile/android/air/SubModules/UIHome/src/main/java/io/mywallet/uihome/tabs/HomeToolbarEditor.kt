package io.mywallet.uihome.tabs

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.os.Build
import android.os.SystemClock
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.ViewOutlineProvider
import android.view.ViewTreeObserver
import android.view.Window
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.appcompat.widget.AppCompatImageView
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.animation.doOnEnd
import androidx.core.view.doOnLayout
import androidx.core.view.drawToBitmap
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.commonViews.HomeCardPlaceholderView
import io.mywallet.app_air.uicomponents.commonViews.toast.ToastManager
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.CubicBezierInterpolator
import io.mywallet.app_air.uicomponents.helpers.HapticType
import io.mywallet.app_air.uicomponents.helpers.Haptics
import io.mywallet.app_air.uicomponents.helpers.HomeToolbarActions
import io.mywallet.app_air.uicomponents.helpers.HomeToolbarLayout
import io.mywallet.app_air.uicomponents.helpers.PopupHelpers
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.requireDrawableCompat
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MToolbarItem
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.uihome.home.actions.HomeActionsSheetVC
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal class HomeToolbarEditor(private val context: Context, private val host: Host) :
    HomeActionsSheetVC.DragHost {

    interface Host : Surroundings {
        val window: WWindow?

        fun getToolbarFrame(): RectF?

        /** The toolbar's glass and places on screen as they stand now, which stay bright; empty while it is hidden */
        fun getToolbarHoles(): List<RectF>

        /** The toolbar's free place on screen, with how far it shows as it comes and goes */
        fun getToolbarPlaceHoles(): List<Pair<RectF, Float>>

        fun beginToolbarEdit(item: MToolbarItem)

        /**
         * The toolbar makes room for the dragged item nearest to [screenX], or for null closes its room. The field
         * goes to the end [compactFieldEnd] as a circle, `true` for the start, unless that is null.
         */
        fun moveToolbarEdit(screenX: Float?, compactFieldEnd: Boolean?): Boolean

        fun checkToolbarHold(item: MToolbarItem): Boolean

        /** Whether [item], lifted off the toolbar, keeps its room there while the finger is away, having nowhere else */
        fun checkToolbarRoomKept(item: MToolbarItem): Boolean

        /** The end of the toolbar the stored field stands at as a circle, `true` for the start; null for a field */
        fun getCompactFieldEnd(): Boolean?

        /** [isAtStart] is the top bar side for [Result.TOP], [cardIndex] the place for [Result.CARD] */
        fun endToolbarEdit(
            result: Result,
            drop: Drop? = null,
            isAtStart: Boolean = false,
            cardIndex: Int = 0
        )

        fun createToolbarIcon(item: MToolbarItem, scale: Float): View

        fun getToolbarIconSize(item: MToolbarItem): Int

        fun getToolbarButton(item: MToolbarItem): View

        /** Where the toolbar keeps the place of [item], on screen */
        fun getToolbarSlot(item: MToolbarItem): ToolbarSlot?
    }

    /**
     * The phone's top bar and the row under the wallet card, which also take the avatar and the actions. The tablet
     * layout has neither, and takes the defaults.
     */
    interface Surroundings {
        /** Null when the top bar is not shown */
        fun getTopAvatarFrame(isAtStart: Boolean): RectF? = null

        /** The top bar's tabs as they stand on screen; null when the top bar is not shown */
        fun getTopTabsFrame(): RectF? = null

        fun isTopAvatarAtStart(): Boolean = false

        fun setTopAvatarHeld(isHeld: Boolean) = Unit

        /**
         * While the avatar is dragged the top tabs leave room for it only at the end where a drop now would leave it,
         * [isAtStart], and none while it would go to the toolbar. With [isActive] false they show what is stored.
         */
        fun setTopAvatarDrag(isActive: Boolean, isAtStart: Boolean?) = Unit

        /** The row of actions under the wallet card, on screen; null while it is not shown */
        fun getCardRowFrame(): RectF? = null

        /** The place among the row's stored actions, less the dragged one, nearest to [screenX] */
        fun getCardRowIndex(screenX: Float): Int = 0

        /**
         * Shows [item] dragged: it leaves its place in the row, which keeps a free place for it at [index] among the
         * stored actions, ringed, or at its end for null. A null [item] ends the drag.
         */
        fun setCardRowDrag(item: MToolbarItem?, index: Int?) = Unit

        /** Counts every stored action, as the toolbar does */
        fun checkCardRowHold(item: MToolbarItem): Boolean = false

        /** Whether actions the account can't use hold places under the card, which the row then doesn't show */
        fun checkCardRowKept(): Boolean = false

        /** [item]'s button in the row, which shows once the copy dropped there has landed on its circle */
        fun getCardRowButton(item: MToolbarItem): View? = null

        /** The circle of [item]'s button in the row on screen */
        fun getCardRowCircleFrame(item: MToolbarItem): RectF? = null

        /** The row's buttons and its free place on screen as they stand now; empty while the row is not shown */
        fun getCardRowSlotFrames(): List<RectF> = emptyList()
    }

    /** [CARD] puts the item under the card at the index [endToolbarEdit] gets */
    enum class Result { ADD, REMOVE, CANCEL, TOP, CARD }

    /** Where a drop would leave the dragged item */
    private enum class Zone { TOOLBAR, CARD, NONE }

    class Drop(val x: Float, val y: Float, val scale: Float)

    /**
     * A place on the toolbar: its [frame] now, as the buttons make room, the [settledFrame] they make room for, and
     * whether it stands before the field
     */
    class ToolbarSlot(val frame: RectF, val settledFrame: RectF, val isBeforeField: Boolean)

    private class Session(
        val item: MToolbarItem,
        var sheet: HomeActionsSheetVC?,
        val isFromToolbar: Boolean,
        val frame: RectF? = null,
        val isFromTop: Boolean = false,
        val onLift: (() -> Unit)? = null,
        val isFromCard: Boolean = false,
        /** Only the top bar takes the avatar, as on the Agent tab, whose bar stands where the toolbar is */
        val isTopOnly: Boolean = false
    ) {
        var isPending = onLift != null
        var startX = 0f
        var startY = 0f
        var hasOffset = false
        var offsetX = 0f
        var offsetY = 0f
        var isOnToolbar = isFromToolbar || isFromTop || isFromCard
        var isInside = isFromToolbar
        var zone = if (isFromToolbar) Zone.TOOLBAR else Zone.NONE

        /** The place among the stored actions under the card where a drop would leave the item */
        var cardIndex: Int? = null
        var isTopAtStart = false

        /** The avatar can drop on the top bar */
        var canDropOnTopBar = false

        /** The top bar's end where a drop now would leave the avatar; null while it would go to the toolbar */
        var isTopDropAtStart: Boolean? = null

        /**
         * The end of the toolbar where the dragged field stands as a circle, `true` for its start; null while it is a
         * field among the buttons
         */
        var compactFieldEnd: Boolean? = null

        /** When the finger began to carry the copy by its middle, and by how much it held it off the middle then */
        var centeringStart = 0L
        var centeringOffsetX = 0f
        var centeringOffsetY = 0f

        fun holdFrom(downX: Float, downY: Float) {
            hasOffset = true
            offsetX = x - downX
            offsetY = y - downY
        }

        val isProfile: Boolean
            get() = item == MToolbarItem.ACCOUNTS
        var x = 0f
        var y = 0f
    }

    private var session: Session? = null
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private var overlay: Overlay? = null

    val isDragging: Boolean
        get() = session != null

    override fun startActionDrag(sheet: HomeActionsSheetVC, item: MToolbarItem): Boolean {
        if (session != null || overlay != null) return false
        val window = host.window ?: return false
        val frame = sheet.getActionCircleFrame(item) ?: return false
        val overlay = createOverlay(window) ?: return false
        Haptics.play(overlay, HapticType.DRAG)
        overlay.setupGhost(item, sheet, frame)
        overlay.showHint(sheet.screenTop)
        sheet.setDraggedAction(item)
        session = Session(item, sheet, isFromToolbar = false).also {
            it.x = frame.centerX()
            it.y = frame.centerY()
        }
        captureTouches(window)
        return true
    }

    /**
     * The copy keeps where the finger went down, at [downX], [downY] on screen, under the finger. With [onLift], the
     * drag waits for the finger to move from there.
     */
    fun startToolbarDrag(
        item: MToolbarItem,
        frame: RectF,
        downX: Float,
        downY: Float,
        onLift: (() -> Unit)? = null
    ): Boolean {
        if (session != null || overlay != null) return false
        val window = host.window ?: return false
        val session = Session(item, null, isFromToolbar = true, frame, onLift = onLift).also {
            it.x = frame.centerX()
            it.y = frame.centerY()
            it.startX = downX
            it.startY = downY
            // An injected drag's first move comes far along it, so the hold is taken where the finger went down
            it.holdFrom(downX, downY)
        }
        if (onLift == null && !liftToolbarItem(window, session)) return false
        this.session = session
        captureTouches(window)
        return true
    }

    /**
     * Lifts an action off the row under the card, from its circle at [frame]. With [onLift], the drag waits for the
     * finger to move from [downX], [downY].
     */
    fun startCardDrag(
        item: MToolbarItem,
        frame: RectF,
        cardIndex: Int,
        onLift: (() -> Unit)?,
        downX: Float,
        downY: Float
    ): Boolean {
        if (session != null || overlay != null) return false
        val window = host.window ?: return false
        val session = Session(
            item,
            null,
            isFromToolbar = false,
            frame,
            onLift = onLift,
            isFromCard = true
        ).also {
            it.x = frame.centerX()
            it.y = frame.centerY()
            it.startX = downX
            it.startY = downY
            it.zone = Zone.CARD
            // The row keeps the button's own place free, where a drop puts it back
            it.cardIndex = cardIndex
            it.holdFrom(downX, downY)
        }
        if (onLift == null && !liftToolbarItem(window, session)) return false
        this.session = session
        captureTouches(window)
        return true
    }

    /**
     * Waits for the finger to move from [downX], [downY], then calls [onLift]. With [isTopOnly] the avatar goes nowhere
     * but the top bar.
     */
    fun startTopDrag(
        frame: RectF,
        onLift: () -> Unit,
        downX: Float,
        downY: Float,
        isTopOnly: Boolean
    ): Boolean {
        if (session != null || overlay != null) return false
        val window = host.window ?: return false
        session = Session(
            MToolbarItem.ACCOUNTS,
            null,
            isFromToolbar = false,
            frame,
            isFromTop = true,
            onLift = onLift,
            isTopOnly = isTopOnly
        ).also {
            it.x = frame.centerX()
            it.y = frame.centerY()
            it.startX = downX
            it.startY = downY
            it.holdFrom(downX, downY)
            it.isTopAtStart = host.isTopAvatarAtStart()
        }
        captureTouches(window)
        return true
    }

    private var windowCallback: Window.Callback? = null

    // Takes the rest of the gesture by standing in for the window callback
    private fun captureTouches(activity: WWindow) {
        val window = activity.window
        val original = window.callback
        val now = SystemClock.uptimeMillis()
        val cancel = MotionEvent.obtain(now, now, MotionEvent.ACTION_CANCEL, 0f, 0f, 0)
        original.dispatchTouchEvent(cancel)
        cancel.recycle()
        windowCallback = original
        window.callback = object : Window.Callback by original {
            override fun dispatchTouchEvent(event: MotionEvent): Boolean {
                val action = event.actionMasked
                if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                    releaseTouches()
                }
                onTouch(event)
                return true
            }
        }
    }

    private fun releaseTouches() {
        val original = windowCallback ?: return
        windowCallback = null
        host.window?.window?.callback = original
    }

    private fun liftToolbarItem(window: WWindow, session: Session): Boolean {
        val frame = session.frame ?: return false
        val overlay = createOverlay(window) ?: return false
        Haptics.play(overlay, HapticType.DRAG)
        overlay.setupGhost(session.item, sheet = null, frame)
        if (session.item == MToolbarItem.SEARCH) session.compactFieldEnd = host.getCompactFieldEnd()
        if (!session.isTopOnly) host.beginToolbarEdit(session.item)
        if (session.item.isAction) host.setCardRowDrag(session.item, session.cardIndex)
        overlay.showDim(host.getToolbarFrame(), getBrightHoles(session), getPlaceHoles(session))
        if (session.isProfile && showTopPlace(overlay, session)) return true
        // Without the top bar there is nowhere to drop the avatar, and it goes back
        if (session.isTopOnly) return true
        if (session.item.isHideable) overlay.showHideTarget()
        return true
    }

    /**
     * The top bar keeps one place for the avatar while it is dragged, ringed while a drop would leave it there: at the
     * end it would drop at, or the one it last would have
     */
    private fun showTopPlace(overlay: Overlay, session: Session): Boolean {
        if (host.getTopAvatarFrame(session.isTopAtStart) == null) return false
        val isTopDropAtStart = if (session.isInside) null else session.isTopAtStart
        session.canDropOnTopBar = true
        session.isTopDropAtStart = isTopDropAtStart
        host.setTopAvatarHeld(true)
        host.setTopAvatarDrag(true, session.isTopAtStart)
        overlay.setTopPlace(session.isTopAtStart, isTargeted = isTopDropAtStart != null)
        return true
    }

    fun cancel() {
        val session = session
        this.session = null
        if (session != null) {
            releaseTouches()
            if (!session.isPending) {
                session.sheet?.setDraggedAction(null)
                if (session.isOnToolbar) host.endToolbarEdit(Result.CANCEL)
            }
        }
        host.setTopAvatarHeld(false)
        host.setTopAvatarDrag(false, null)
        overlay?.let { removeOverlay(it) }
    }

    private fun createOverlay(window: WWindow): Overlay? {
        val root = window.windowView
        if (!root.isAttachedToWindow) return null
        return Overlay(context).also {
            overlay = it
            root.addView(it, ConstraintLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
    }

    private fun removeOverlay(overlay: Overlay) {
        (overlay.parent as? ViewGroup)?.removeView(overlay)
        if (this.overlay === overlay) this.overlay = null
    }

    private fun onTouch(event: MotionEvent) {
        val session = session ?: return
        if (session.isPending && event.actionMasked == MotionEvent.ACTION_MOVE &&
            PopupHelpers.isDragSelecting && isVerticalMove(session, event.rawX, event.rawY)
        ) {
            handOffToMenu(event)
            return
        }
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE -> move(
                session,
                event.rawX,
                event.rawY
            )

            MotionEvent.ACTION_UP -> drop(session)

            MotionEvent.ACTION_CANCEL -> cancel()
        }
    }

    private fun isVerticalMove(session: Session, x: Float, y: Float): Boolean {
        val dx = x - session.startX
        val dy = y - session.startY
        return hypot(dx, dy) >= touchSlop && abs(dy) > abs(dx)
    }

    /**
     * The field turns into a circle at an end of the toolbar it is pushed past with the finger at [fingerX] near that
     * end, and back into a field as soon as the finger leads it away from there. The copy takes the shape it would
     * drop as.
     */
    private fun updateCompactField(session: Session, overlay: Overlay, fingerX: Float) {
        val toolbar = host.getToolbarFrame() ?: return
        val end = session.compactFieldEnd
        val isRtl = LocaleController.isRTL
        val getDistance = { isAtStart: Boolean ->
            if (isAtStart != isRtl) fingerX - toolbar.left else toolbar.right - fingerX
        }
        session.compactFieldEnd = if (end != null) {
            end.takeIf { getDistance(it) <= COMPACT_FIELD_EXIT_DISTANCE.dp }
        } else {
            val halfWidth = overlay.ghostScreenWidth / 2
            val push = COMPACT_FIELD_PUSH.dp
            val pushedEnd = when {
                session.x - halfWidth < toolbar.left - push -> !isRtl
                session.x + halfWidth > toolbar.right + push -> isRtl
                else -> null
            }
            pushedEnd?.takeIf { getDistance(it) < COMPACT_FIELD_ENTER_DISTANCE.dp }
        }
        val isCompact = session.compactFieldEnd != null
        if (isCompact == (end != null)) return
        val fieldWidth = host.getToolbarSlot(MToolbarItem.SEARCH)?.settledFrame?.width() ?: 0f
        overlay.reshapeFieldGhost(isCompact, fieldWidth)
        // The finger carries the new shape by its middle
        session.centeringStart = SystemClock.uptimeMillis()
        session.centeringOffsetX = session.offsetX
        session.centeringOffsetY = session.offsetY
    }

    private fun updateCentering(session: Session) {
        if (session.centeringStart == 0L) return
        val elapsed = SystemClock.uptimeMillis() - session.centeringStart
        val remaining = (1f - elapsed.toFloat() / CENTERING_DURATION).coerceAtLeast(0f)
        session.offsetX = session.centeringOffsetX * remaining
        session.offsetY = session.centeringOffsetY * remaining
        if (remaining == 0f) session.centeringStart = 0L
    }

    private fun handOffToMenu(event: MotionEvent) {
        val original = windowCallback
        session = null
        releaseTouches()
        original?.dispatchTouchEvent(event)
    }

    private fun move(session: Session, x: Float, y: Float) {
        if (session.isPending) {
            if (hypot(x - session.startX, y - session.startY) < touchSlop) return
            session.isPending = false
            session.onLift?.invoke()
            val window = host.window
            if (window == null || !liftToolbarItem(window, session)) {
                this.session = null
                return
            }
        }
        val overlay = overlay ?: return
        if (!session.hasOffset) {
            session.hasOffset = true
            session.offsetX = session.x - x
            session.offsetY = session.y - y
        }
        updateCentering(session)
        session.x = x + session.offsetX
        session.y = y + session.offsetY
        overlay.moveGhost(session.x, session.y)
        // The row under the card and the top bar's tabs can move with the drag, and their holes follow
        overlay.wakeBrightHoles()
        val sheet = session.sheet
        if (!session.isOnToolbar && sheet != null) {
            if (session.y < sheet.screenTop) {
                moveToToolbar(session, sheet)
            } else if (sheet.moveDraggedAction(session.x, session.y)) {
                Haptics.play(overlay, HapticType.SELECTION)
            }
            return
        }
        val zone = getZone(session)
        val isInside = zone == Zone.TOOLBAR
        val canHold = session.isFromToolbar || host.checkToolbarHold(session.item)
        if (session.item == MToolbarItem.SEARCH && isInside && canHold) {
            updateCompactField(session, overlay, x)
        }
        val compactFieldEnd = session.compactFieldEnd.takeIf { session.item == MToolbarItem.SEARCH }
        if (host.moveToolbarEdit(if (isInside && canHold) session.x else null, compactFieldEnd)) {
            Haptics.play(overlay, HapticType.SELECTION)
        }
        val cardIndex = if (zone == Zone.CARD && host.checkCardRowHold(session.item)) {
            host.getCardRowIndex(session.x)
        } else {
            null
        }
        if (cardIndex != session.cardIndex) {
            session.cardIndex = cardIndex
            host.setCardRowDrag(session.item, cardIndex)
            Haptics.play(overlay, HapticType.SELECTION)
        }
        // The room the field or the actions button keeps on the toolbar stays a place there, without the ring
        val isHeld = isInside && canHold
        overlay.setSlotTarget(
            session.item.takeIf { isHeld || host.checkToolbarRoomKept(it) },
            isTargeted = isHeld
        )
        if (session.canDropOnTopBar) {
            // The top bar keeps one place, at the end nearer the finger, while the toolbar does not take the avatar
            val isAtStart = (session.x < overlay.width / 2f) != LocaleController.isRTL
            val isTopDropAtStart = if (isInside && canHold) null else isAtStart
            session.isInside = isInside
            if (isTopDropAtStart != session.isTopDropAtStart) {
                session.isTopDropAtStart = isTopDropAtStart
                if (isTopDropAtStart != null) session.isTopAtStart = isTopDropAtStart
                host.setTopAvatarDrag(true, session.isTopAtStart)
                overlay.setTopPlace(session.isTopAtStart, isTargeted = isTopDropAtStart != null)
                Haptics.play(overlay, HapticType.SELECTION)
            }
            return
        }
        session.isInside = isInside
        if (zone != session.zone) {
            session.zone = zone
            if ((session.isFromToolbar || session.isFromCard) && session.item.isHideable) {
                overlay.highlightHideTarget(zone == Zone.NONE)
                Haptics.play(overlay, HapticType.SELECTION)
            }
        }
    }

    private fun moveToToolbar(session: Session, sheet: HomeActionsSheetVC) {
        val overlay = overlay ?: return
        val frame = host.getToolbarFrame()
        sheet.dismissForDrag()
        session.sheet = null
        if (frame == null) {
            cancel()
            return
        }
        session.isOnToolbar = true
        session.isInside = false
        animateOffset(session)
        host.beginToolbarEdit(session.item)
        host.setCardRowDrag(session.item, null)
        overlay.hideHint()
        overlay.showDim(frame, getBrightHoles(session), getPlaceHoles(session))
        overlay.morphGhostToToolbar()
    }

    private fun animateOffset(session: Session) {
        val fromX = session.offsetX
        val fromY = session.offsetY
        ValueAnimator.ofFloat(1f, 0f).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            addUpdateListener {
                val fraction = it.animatedValue as Float
                val x = session.x - session.offsetX
                val y = session.y - session.offsetY
                session.offsetX = fromX * fraction
                session.offsetY = fromY * fraction
                session.x = x + session.offsetX
                session.y = y + session.offsetY
                if (this@HomeToolbarEditor.session ===
                    session
                ) {
                    overlay?.moveGhost(session.x, session.y)
                }
            }
            start()
        }
    }

    private fun isInsideToolbar(x: Float, y: Float): Boolean {
        val frame = host.getToolbarFrame() ?: return false
        val margin = TOOLBAR_ZONE_MARGIN.dp
        return y >= frame.top - margin && y <= frame.bottom + margin
    }

    /** Where the toolbar and the row under the card are both near, the nearer one takes the item */
    private fun getZone(session: Session): Zone {
        val item = session.item
        val x = session.x
        val y = session.y
        val isNearToolbar = !session.isTopOnly && isInsideToolbar(x, y)
        val margin = CARD_ZONE_MARGIN.dp
        val card = host.getCardRowFrame()
            ?.takeIf { item.isAction && y >= it.top - margin && y <= it.bottom + margin }
        val toolbar = host.getToolbarFrame()
        return when {
            card == null -> if (isNearToolbar) Zone.TOOLBAR else Zone.NONE
            !isNearToolbar || toolbar == null -> Zone.CARD
            abs(y - toolbar.centerY()) < abs(y - card.centerY()) -> Zone.TOOLBAR
            else -> Zone.CARD
        }
    }

    /**
     * The toolbar's glass and places stay bright, in their own shapes, as do the row's buttons and its free place
     * while an action can drop there, and the top bar's tabs and free place while the avatar can drop there
     */
    private fun getBrightHoles(session: Session): () -> List<RectF> {
        val getToolbarHoles: () -> List<RectF> = if (session.isTopOnly) {
            { emptyList() }
        } else {
            host::getToolbarHoles
        }
        val getTopHoles = { listOfNotNull(host.getTopTabsFrame(), overlay?.topPlaceFrame) }
        return when {
            session.item.isAction -> {
                { getToolbarHoles() + host.getCardRowSlotFrames() }
            }

            session.item == MToolbarItem.ACCOUNTS -> {
                { getToolbarHoles() + getTopHoles() }
            }

            else -> getToolbarHoles
        }
    }

    /** The toolbar's places on their way in or out, only as bright as they show */
    private fun getPlaceHoles(session: Session): () -> List<Pair<RectF, Float>> =
        if (session.isTopOnly) {
            { emptyList() }
        } else {
            host::getToolbarPlaceHoles
        }

    private fun drop(session: Session) {
        this.session = null
        if (session.isPending) return
        val overlay = overlay ?: return
        val sheet = session.sheet
        if (!session.isOnToolbar) {
            val frame = sheet?.getActionCircleFrame(session.item)
            sheet?.saveOrder()
            overlay.hideHint()
            overlay.flyGhost(frame, isRemoved = false) {
                sheet?.setDraggedAction(null)
                removeOverlay(overlay)
            }
            return
        }
        val zone = getZone(session)
        val isInside = zone == Zone.TOOLBAR
        val canHold = session.isFromToolbar || host.checkToolbarHold(session.item)
        val cardIndex = session.cardIndex.takeIf { zone == Zone.CARD }
        val topFrame = host.getTopAvatarFrame(session.isTopAtStart)
            ?.takeIf { session.canDropOnTopBar && !(isInside && canHold) }
        val isCardRowRefused = zone == Zone.CARD && cardIndex == null && session.item.isAction
        if (isCardRowRefused && !session.isFromCard) showCardRowFull()
        when {
            topFrame != null -> {
                if (isInside) Haptics.play(overlay, HapticType.ERROR)
                host.endToolbarEdit(Result.TOP, isAtStart = session.isTopAtStart)
                overlay.finish(topFrame, isRemoved = false) {
                    host.setTopAvatarHeld(false)
                    removeOverlay(overlay)
                }
            }

            isInside && canHold -> {
                host.setTopAvatarHeld(false)
                host.endToolbarEdit(
                    Result.ADD,
                    Drop(session.x, session.y, overlay.toolbarScale)
                )
                settle(overlay, session.item)
                Haptics.play(overlay, HapticType.LIGHT_TAP)
            }

            cardIndex != null -> {
                host.endToolbarEdit(Result.CARD, cardIndex = cardIndex)
                landOnCardRow(overlay, session.item)
                Haptics.play(overlay, HapticType.LIGHT_TAP)
            }

            session.isFromCard && zone != Zone.NONE -> {
                // Neither place has room: the action goes back under the card
                host.endToolbarEdit(Result.CANCEL)
                Haptics.play(overlay, HapticType.ERROR)
                overlay.finish(session.frame, isRemoved = false) { removeOverlay(overlay) }
            }

            !session.isFromToolbar && (isInside || zone == Zone.CARD) -> {
                host.endToolbarEdit(Result.CANCEL)
                Haptics.play(overlay, HapticType.ERROR)
                overlay.finish(null, isRemoved = true) { removeOverlay(overlay) }
            }

            (session.isFromToolbar || session.isFromCard) && session.item.isHideable &&
                zone == Zone.NONE -> {
                host.endToolbarEdit(Result.REMOVE)
                Haptics.play(overlay, HapticType.LIGHT_TAP)
                overlay.finish(overlay.hideTargetFrame, isRemoved = true) { removeOverlay(overlay) }
            }

            session.isFromToolbar -> {
                // The actions button lands in its own place at the end, kept for it while away; the field goes back
                val result = if (session.item == MToolbarItem.ACTIONS) Result.ADD else Result.CANCEL
                host.endToolbarEdit(result, Drop(session.x, session.y, overlay.toolbarScale))
                settle(overlay, session.item)
            }

            else -> {
                host.endToolbarEdit(Result.CANCEL)
                overlay.finish(null, isRemoved = true) { removeOverlay(overlay) }
            }
        }
        // The top tabs settle into what was stored
        host.setTopAvatarDrag(false, null)
    }

    /** The copy settles onto its button, the field's capsule onto the field */
    private fun settle(overlay: Overlay, item: MToolbarItem) {
        // The copy shrinks into the ring's place and covers it, so that the two flow into one
        overlay.fadeSlotTargetUnderGhost()
        overlay.settleGhost(host.getToolbarButton(item))
        overlay.finish(null, isRemoved = false) { removeOverlay(overlay) }
    }

    /** Says why the row under the card took no action, also when the row shows fewer than it holds */
    private fun showCardRowFull() {
        val hint = if (host.checkCardRowKept()) {
            "\$card_actions_full_kept_hint"
        } else {
            "\$toolbar_full_hint"
        }
        ToastManager.show(
            ToastManager.Toast(
                text = LocaleController.getString("\$card_actions_full_title") + "\n" +
                    LocaleController.getString(hint)
            )
        )
    }

    /**
     * The copy settles onto the circle of the button the row has made for [item], which stays hidden until the copy
     * hands over to it, so that the two never show at once
     */
    private fun landOnCardRow(overlay: Overlay, item: MToolbarItem) {
        val button = host.getCardRowButton(item)
        if (button != null && WGlobalStorage.getAreAnimationsActive()) {
            button.alpha = 0f
            // The row lays its new buttons out on the next pass
            button.doOnLayout {
                overlay.settleGhost({ host.getCardRowCircleFrame(item) }) { button.alpha = it }
            }
        }
        overlay.finish(null, isRemoved = button == null) { removeOverlay(overlay) }
    }

    @SuppressLint("ViewConstructor")
    private inner class Overlay(context: Context) : FrameLayout(context) {
        private val dimPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val fadingPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val dimPath = Path()
        private val holePath = Path()
        private val landingPath = Path()
        private val placePath = Path()
        private val coveredPath = Path()
        private val buttonLocation = IntArray(2)
        var landingButton: View? = null
        private val landingFrame = RectF()
        private var dimAlpha = 0f

        /** The places to keep bright, read each frame as they move */
        private var brightHoles: (() -> List<RectF>)? = null

        /** The places to keep only as bright as they show, as they come and go */
        private var placeHoles: (() -> List<Pair<RectF, Float>>)? = null
        private var lastBrightHoles = emptyList<RectF>()

        /** How many frames in a row the holes stood still; a row about to move can stand still for a frame or two */
        private var stillHoleFrames = 0
        private var dimAnimator: ValueAnimator? = null
        private val origin = IntArray(2)

        private val ghostSize = SHEET_ICON_SIZE.dp

        /** The copy's width before its scale: the field's copy is a capsule of the field's width */
        private var ghostWidth = ghostSize.toFloat()
        private val ghost = FrameLayout(context)
        private val colorLayer = FrameLayout(context)
        private val plainLayer = FrameLayout(context)
        private var ghostScale = 1f
        private var ghostCenterX = 0f
        private var ghostCenterY = 0f

        /** What the lifted field showed, on its copy */
        private var fieldSnapshot: View? = null

        /** The field's copy as a circle, with the magnifier alone */
        private val fieldCircleLook = AppCompatImageView(context).apply {
            setImageResource(io.mywallet.app_air.icons.R.drawable.ic_search_22)
            setColorFilter(WColor.SecondaryText.color)
            alpha = 0f
        }

        /** The field's copy as a field, with the magnifier and the hint */
        private val fieldWideLook = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            alpha = 0f
        }
        private var fieldShapeAnimator: ValueAnimator? = null

        /** The copy's width on screen */
        val ghostScreenWidth: Float
            get() = ghostWidth * ghostScale

        private val hintLabel = WLabel(context).apply {
            setStyle(14f, WFont.Medium)
            gravity = Gravity.CENTER
            text = LocaleController.getString("Drag here to add to the toolbar")
            setTextColor(WColor.PrimaryText.color)
            setPadding(14.dp, 8.dp, 14.dp, 8.dp)
            setBackgroundColor(WColor.Background.color, 18f.dp)
            elevation = 4f.dp
            alpha = 0f
        }

        /** A button dropped here goes off the toolbar, hidden until it is added again */
        private val hideIcon = AppCompatImageView(context).apply {
            setImageDrawable(
                context.requireDrawableCompat(
                    io.mywallet.app_air.icons.R.drawable.ic_header_eye_hidden
                )
            )
            setColorFilter(WColor.Tint.color)
        }
        private val hideLabel = WLabel(context).apply {
            setStyle(17f, WFont.Medium)
            isSingleLine = true
            text = LocaleController.getString("Hide")
            setTextColor(WColor.Tint.color)
        }
        private val hideView = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(HIDE_PADDING.dp, 0, HIDE_PADDING.dp, 0)
            addView(hideIcon, LinearLayout.LayoutParams(HIDE_ICON_SIZE.dp, HIDE_ICON_SIZE.dp))
            addView(
                hideLabel,
                LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                    marginStart = HIDE_ICON_SPACING.dp
                }
            )
            elevation = 4f.dp
            alpha = 0f
        }

        /** The top bar's free place for the dragged avatar, at the end it would drop at or last would have */
        private val topPlace = HomeCardPlaceholderView(
            context,
            circleSize = TOP_TARGET_SIZE.dp,
            circleTop = 0,
            labelSize = 0f,
            noLabel = true
        ).apply {
            alpha = 0f
        }
        private var isTopPlaceAtStart: Boolean? = null

        /** The top bar's place where it stands on screen, while it is shown */
        val topPlaceFrame: RectF?
            get() {
                if (isTopPlaceAtStart == null || topPlace.width == 0) return null
                getLocationOnScreen(origin)
                val left = origin[0] + topPlace.translationX
                val top = origin[1] + topPlace.translationY
                return RectF(left, top, left + topPlace.width, top + topPlace.height)
            }

        /** Shows the top bar's place at the end [isAtStart], ringed while [isTargeted]; null hides it */
        fun setTopPlace(isAtStart: Boolean?, isTargeted: Boolean = true) {
            val wasShown = isTopPlaceAtStart != null
            // The ring comes and goes as on any other place a dragged button would drop at
            if (wasShown && isAtStart != null) topPlace.isTargeted = isTargeted
            if (isAtStart == isTopPlaceAtStart) return
            isTopPlaceAtStart = isAtStart
            val frame = isAtStart?.let(host::getTopAvatarFrame)
            if (frame == null) {
                topPlace.isTargeted = false
                topPlace.animate().alpha(0f)
                    .setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
                return
            }
            getLocationOnScreen(origin)
            topPlace.translationX = frame.left - origin[0]
            topPlace.translationY = frame.top - origin[1]
            if (!wasShown) topPlace.setTargetedNow(false)
            topPlace.isTargeted = isTargeted
            topPlace.animate().alpha(1f)
                .setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
        }

        /** The toolbar's place for the dragged item, a free place ringed as the row under the card rings its own */
        private val slotTarget = HomeCardPlaceholderView(
            context,
            circleSize = HomeToolbarLayout.HEIGHT.dp,
            circleTop = 0,
            labelSize = 0f,
            noLabel = true
        ).apply {
            alpha = 0f
            // As the toolbar's free place stands, which it takes over where the two trade places
            circleInset = HomeToolbar.TOOLBAR_PLACE_INSET.dp.toFloat()
        }

        /** The dragged field's place on the toolbar */
        private val fieldSlotTarget = HomeCardPlaceholderView(
            context,
            circleSize = HomeToolbarLayout.HEIGHT.dp,
            circleTop = 0,
            labelSize = 0f,
            noLabel = true,
            noPlus = true
        ).apply {
            alpha = 0f
            isWide = true
            isTargeted = true
        }
        private var slotItem: MToolbarItem? = null

        /** Whether the ring last stood before the field */
        private var isSlotBeforeField: Boolean? = null

        /** A ring coming up, or one that changed sides, stands where it is going rather than travel there */
        private var isSlotJumping = false

        private val slotView: HomeCardPlaceholderView
            get() = if (slotItem == MToolbarItem.SEARCH) fieldSlotTarget else slotTarget

        // Follows the place as the toolbar's buttons make room
        private val slotTracker = ViewTreeObserver.OnPreDrawListener {
            placeSlotTarget()
            true
        }

        /** Shows the free place on the toolbar where [item] would drop, ringed while [isTargeted]. Null hides it. */
        fun setSlotTarget(item: MToolbarItem?, isTargeted: Boolean = true) {
            if (item == slotItem) {
                if (item != null) slotView.isTargeted = isTargeted
                return
            }
            val wasShown = slotItem != null
            val previousView = slotView
            slotItem = item
            isSlotBeforeField = null
            isSlotJumping = false
            viewTreeObserver.removeOnPreDrawListener(slotTracker)
            // The ring comes and goes as on any other place a dragged button would drop at
            if (item == null) {
                previousView.isTargeted = false
                previousView.animate().alpha(0f)
                    .setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
                return
            }
            val view = slotView
            // As on iOS, a place coming up stands where the item settles while the buttons make room around it
            val isComingUp = !wasShown || view !== previousView
            isSlotJumping = isComingUp
            placeSlotTarget()
            viewTreeObserver.addOnPreDrawListener(slotTracker)
            if (isComingUp) view.setTargetedNow(false)
            view.isTargeted = isTargeted
            view.animate().alpha(1f).setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
        }

        /** The ring's place fades under the copy landing on it, gone before the copy lets the button show */
        fun fadeSlotTargetUnderGhost() {
            setSlotTarget(null)
            for (view in listOf(slotTarget, fieldSlotTarget)) {
                if (view.alpha == 0f) continue
                view.animate().alpha(0f)
                    .setDuration(AnimationConstants.VERY_QUICK_ANIMATION / 2)
                    .start()
            }
        }

        private fun placeSlotTarget() {
            val slot = slotItem?.let(host::getToolbarSlot) ?: return
            val view = slotView
            val lastSide = isSlotBeforeField
            isSlotBeforeField = slot.isBeforeField
            if (lastSide != null && lastSide != slot.isBeforeField) {
                isSlotJumping = true
                view.animate().cancel()
                view.alpha = 0f
                view.animate().alpha(1f)
                    .setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
            }
            if (isSlotJumping && slot.frame == slot.settledFrame) isSlotJumping = false
            val frame = if (isSlotJumping) slot.settledFrame else slot.frame
            getLocationOnScreen(origin)
            val width = frame.width().roundToInt()
            if (view.layoutParams.width != width) view.updateLayoutParams { this.width = width }
            view.translationX = frame.left - origin[0]
            view.translationY = frame.top - origin[1]
        }

        override fun onDetachedFromWindow() {
            viewTreeObserver.removeOnPreDrawListener(slotTracker)
            super.onDetachedFromWindow()
        }

        val hideTargetFrame: RectF
            get() {
                getLocationOnScreen(origin)
                val left = origin[0] + hideView.x
                val top = origin[1] + hideView.y
                return RectF(left, top, left + hideView.width, top + hideView.height)
            }

        init {
            id = generateViewId()
            setWillNotDraw(false)
            clipChildren = false
            addView(
                hintLabel,
                LayoutParams(
                    WRAP_CONTENT,
                    WRAP_CONTENT,
                    Gravity.TOP or Gravity.CENTER_HORIZONTAL
                )
            )
            addView(
                hideView,
                LayoutParams(WRAP_CONTENT, HIDE_HEIGHT.dp, Gravity.TOP or Gravity.CENTER_HORIZONTAL)
            )
            addView(
                topPlace,
                LayoutParams(TOP_TARGET_SIZE.dp, TOP_TARGET_SIZE.dp, Gravity.TOP or Gravity.LEFT)
            )
            for (target in listOf(slotTarget, fieldSlotTarget)) {
                addView(
                    target,
                    LayoutParams(
                        HomeToolbarLayout.HEIGHT.dp,
                        HomeToolbarLayout.HEIGHT.dp,
                        Gravity.TOP or Gravity.LEFT
                    )
                )
            }
            addView(ghost, LayoutParams(ghostSize, ghostSize, Gravity.TOP or Gravity.LEFT))
            ghost.addView(plainLayer, LayoutParams(MATCH_PARENT, MATCH_PARENT))
            ghost.addView(colorLayer, LayoutParams(MATCH_PARENT, MATCH_PARENT))
            ghost.elevation = 6f.dp
            ghost.outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(view: View, outline: Outline) {
                    outline.setRoundRect(0, 0, view.width, view.height, view.height / 2f)
                }
            }
            highlightHideTarget(false)
        }

        override fun onDraw(canvas: Canvas) {
            if (dimAlpha <= 0f) return
            getLocationOnScreen(origin)
            // Dark over either theme, as on iOS
            val alpha = if (ThemeManager.isDark) DARK_DIM_ALPHA else LIGHT_DIM_ALPHA
            dimPaint.color = Color.BLACK.colorWithAlpha((alpha * dimAlpha).toInt())
            dimPath.rewind()
            dimPath.addRect(0f, 0f, width.toFloat(), height.toFloat(), Path.Direction.CW)
            holePath.rewind()
            val fadingHoles = getFadingHoles()
            brightHoles?.let { getHoles ->
                val holes = getHoles()
                // Each hole is in the shape it uncovers: a circle, or a pill around the field, a title or the tabs
                for (it in holes) {
                    val radius = min(it.width(), it.height()) / 2
                    landingPath.rewind()
                    landingPath.addRoundRect(
                        it.left - origin[0],
                        it.top - origin[1],
                        it.right - origin[0],
                        it.bottom - origin[1],
                        radius,
                        radius,
                        Path.Direction.CW
                    )
                    holePath.op(landingPath, Path.Op.UNION)
                }
                // The holes follow the buttons, the row and the tabs while they move or a place fades
                stillHoleFrames = if (holes == lastBrightHoles) stillHoleFrames + 1 else 0
                lastBrightHoles = holes
                val isFading = (topPlaceFrame != null && topPlace.alpha < 1f) ||
                    fadingHoles.any { it.second < 1f }
                val isMoving = stillHoleFrames < STILL_HOLE_FRAMES || isFading
                if (isMoving &&
                    (!DEBUG_MODE || areSystemAnimatorsEnabled)
                ) {
                    postInvalidateOnAnimation()
                }
            }
            // Just the landing button's glass, as the copy over it is, so that no lighter ring shows around the two
            landingButton?.let { button ->
                button.getLocationOnScreen(buttonLocation)
                val left = (buttonLocation[0] - origin[0]).toFloat()
                val top = (buttonLocation[1] - origin[1]).toFloat()
                val height = button.height * button.scaleY
                landingPath.rewind()
                landingPath.addRoundRect(
                    left,
                    top,
                    left + button.width * button.scaleX,
                    top + height,
                    height / 2,
                    height / 2,
                    Path.Direction.CW
                )
                holePath.op(landingPath, Path.Op.UNION)
            }
            dimPath.op(holePath, Path.Op.DIFFERENCE)
            placePath.rewind()
            for ((frame, _) in fadingHoles) {
                setHoleShape(frame)
                placePath.op(landingPath, Path.Op.UNION)
            }
            dimPath.op(placePath, Path.Op.DIFFERENCE)
            canvas.drawPath(dimPath, dimPaint)
            drawFadingHoles(canvas, fadingHoles)
            drawFadingTopPlace(canvas)
        }

        /**
         * The free places on their way in or out, the toolbar's and the ring's, in this view, with how far each shows.
         * Two trading places where they stand show as much as both together.
         */
        private fun getFadingHoles(): List<Pair<RectF, Float>> {
            if (brightHoles == null) return emptyList()
            val holes = mutableListOf<Pair<RectF, Float>>()
            placeHoles?.invoke()?.forEach { (frame, visibility) ->
                frame.offset(-origin[0].toFloat(), -origin[1].toFloat())
                holes += frame to visibility
            }
            for (view in listOf(slotTarget, fieldSlotTarget)) {
                if (!view.isVisible || view.alpha <= 0f) continue
                val frame = RectF(view.x, view.y, view.x + view.width, view.y + view.height)
                val twin = holes.indexOfFirst { (other, _) ->
                    abs(other.left - frame.left) < 1f && abs(other.top - frame.top) < 1f &&
                        abs(other.width() - frame.width()) < 1f
                }
                if (twin >= 0) {
                    holes[twin] = holes[twin].first to min(1f, holes[twin].second + view.alpha)
                } else {
                    holes += frame to view.alpha
                }
            }
            return holes
        }

        private fun setHoleShape(frame: RectF) {
            val radius = min(frame.width(), frame.height()) / 2
            landingPath.rewind()
            landingPath.addRoundRect(frame, radius, radius, Path.Direction.CW)
        }

        /** Each place is only as bright as it shows, where nothing brighter covers it */
        private fun drawFadingHoles(canvas: Canvas, holes: List<Pair<RectF, Float>>) {
            coveredPath.set(holePath)
            fadingPaint.color = dimPaint.color
            for ((frame, visibility) in holes.sortedByDescending { it.second }) {
                setHoleShape(frame)
                if (visibility < 1f) {
                    placePath.set(landingPath)
                    placePath.op(coveredPath, Path.Op.DIFFERENCE)
                    fadingPaint.alpha = (dimPaint.alpha * (1 - visibility)).roundToInt()
                    canvas.drawPath(placePath, fadingPaint)
                }
                coveredPath.op(landingPath, Path.Op.UNION)
            }
        }

        /** The top bar's place on its way in or out is only as bright as it is shown */
        private fun drawFadingTopPlace(canvas: Canvas) {
            val frame = topPlaceFrame ?: return
            if (brightHoles == null || topPlace.alpha >= 1f) return
            fadingPaint.color = dimPaint.color
            fadingPaint.alpha = (dimPaint.alpha * (1 - topPlace.alpha)).roundToInt()
            val radius = min(frame.width(), frame.height()) / 2
            canvas.drawRoundRect(
                frame.left - origin[0],
                frame.top - origin[1],
                frame.right - origin[0],
                frame.bottom - origin[1],
                radius,
                radius,
                fadingPaint
            )
        }

        fun setupGhost(item: MToolbarItem, sheet: HomeActionsSheetVC?, frame: RectF) {
            if (sheet != null) {
                colorLayer.background = sheet.createActionDrawable(item)
                colorLayer.addView(
                    AppCompatImageView(context).apply {
                        setImageResource(HomeToolbarActions.getIconRes(item))
                        setColorFilter(Color.WHITE)
                    },
                    LayoutParams(SHEET_INNER_ICON_SIZE.dp, SHEET_INNER_ICON_SIZE.dp, Gravity.CENTER)
                )
            } else {
                colorLayer.alpha = 0f
            }
            plainLayer.setBackgroundColor(WColor.SearchFieldBackground.color, ghostSize / 2f)
            val baseScale = if (sheet != null) 1f else TOOLBAR_SCALE
            if (item == MToolbarItem.SEARCH) {
                // The field lifts as a capsule of its width, with what it shows
                ghostWidth = max(frame.width(), HomeToolbarLayout.HEIGHT.dp.toFloat()) / baseScale
                ghost.updateLayoutParams { width = ghostWidth.roundToInt() }
                val field = host.getToolbarButton(item)
                if (field.width > 0 && field.height > 0) {
                    val snapshot = AppCompatImageView(context).apply {
                        scaleType = ImageView.ScaleType.FIT_XY
                        setImageBitmap(field.drawToBitmap())
                    }
                    fieldSnapshot = snapshot
                    plainLayer.addView(snapshot, LayoutParams(MATCH_PARENT, MATCH_PARENT))
                }
                addFieldLooks(baseScale)
            } else {
                val iconScale = ghostSize.toFloat() / HomeToolbarLayout.HEIGHT.dp
                val iconSize = (host.getToolbarIconSize(item) * iconScale).dp
                plainLayer.addView(
                    host.createToolbarIcon(item, iconScale),
                    LayoutParams(iconSize.roundToInt(), iconSize.roundToInt(), Gravity.CENTER)
                )
            }
            ghostScale = baseScale
            applyGhostScale()
            moveGhost(frame.centerX(), frame.centerY())
            animateGhostScale(baseScale * LIFT_SCALE)
        }

        fun moveGhost(x: Float, y: Float) {
            ghostCenterX = x
            ghostCenterY = y
            getLocationOnScreen(origin)
            ghost.translationX = x - origin[0] - ghostWidth / 2
            ghost.translationY = y - origin[1] - ghostSize / 2f
        }

        /** The looks the field's copy takes as it turns into a circle and back, drawn at the copy's [baseScale] */
        private fun addFieldLooks(baseScale: Float) {
            val unit = 1 / baseScale
            val iconSize = (FIELD_ICON_SIZE.dp * unit).roundToInt()
            plainLayer.addView(fieldCircleLook, LayoutParams(iconSize, iconSize, Gravity.CENTER))
            fieldWideLook.setPaddingRelative((FIELD_PADDING.dp * unit).roundToInt(), 0, 0, 0)
            fieldWideLook.addView(
                AppCompatImageView(context).apply {
                    setImageResource(io.mywallet.app_air.icons.R.drawable.ic_search_22)
                    setColorFilter(WColor.SecondaryText.color)
                },
                LinearLayout.LayoutParams(iconSize, iconSize)
            )
            fieldWideLook.addView(
                WLabel(context).apply {
                    setStyle(FIELD_HINT_SIZE * unit)
                    text = LocaleController.getString("Search")
                    setTextColor(WColor.SecondaryText.color)
                    isSingleLine = true
                },
                LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                    marginStart = (FIELD_HINT_SPACING.dp * unit).roundToInt()
                }
            )
            plainLayer.addView(fieldWideLook, LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }

        /**
         * The field's copy turns into a circle, or back into a field [fieldScreenWidth] wide, about its middle, as the
         * field would drop
         */
        fun reshapeFieldGhost(isCompact: Boolean, fieldScreenWidth: Float) {
            fieldShapeAnimator?.cancel()
            val minWidth = ghostSize.toFloat()
            val baseScale = TOOLBAR_SCALE
            val fromWidth = ghostWidth
            val toWidth = if (isCompact) minWidth else max(fieldScreenWidth / baseScale, minWidth)
            val snapshot = fieldSnapshot
            val fromSnapshot = snapshot?.alpha ?: 0f
            val fromCircle = fieldCircleLook.alpha
            val fromWide = fieldWideLook.alpha
            val toCircle = if (isCompact) 1f else 0f
            val apply = { fraction: Float ->
                ghostWidth = fromWidth + (toWidth - fromWidth) * fraction
                ghost.updateLayoutParams { width = ghostWidth.roundToInt() }
                moveGhost(ghostCenterX, ghostCenterY)
                snapshot?.alpha = fromSnapshot * (1 - fraction)
                fieldCircleLook.alpha = fromCircle + (toCircle - fromCircle) * fraction
                fieldWideLook.alpha = fromWide + (1 - toCircle - fromWide) * fraction
            }
            if (!WGlobalStorage.getAreAnimationsActive()) {
                apply(1f)
                return
            }
            fieldShapeAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = AnimationConstants.VERY_QUICK_ANIMATION
                interpolator = CubicBezierInterpolator.EASE_BOTH
                addUpdateListener { apply(it.animatedValue as Float) }
                start()
            }
        }

        private val areSystemAnimatorsEnabled: Boolean
            get() = Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
                ValueAnimator.areAnimatorsEnabled()

        val toolbarScale: Float
            get() = ghostScale * ghostSize / HomeToolbarLayout.HEIGHT.dp

        // Covers the frames before the landing button's glass draws
        fun settleGhost(button: View) {
            landingButton = button
            val location = IntArray(2)
            settleGhost({
                button.getLocationOnScreen(location)
                landingFrame.apply {
                    set(
                        location[0].toFloat(),
                        location[1].toFloat(),
                        location[0] + button.width * button.scaleX,
                        location[1] + button.height * button.scaleY
                    )
                }
            })
        }

        /**
         * Settles the copy onto the frame [getFrame] gives as it moves, telling [reveal] how much of what is under the
         * copy shows as the copy hands over to it
         */
        fun settleGhost(getFrame: () -> RectF?, reveal: ((Float) -> Unit)? = null) {
            ghost.animate().cancel()
            ValueAnimator.ofFloat(1f, 0f).apply {
                duration = AnimationConstants.VERY_QUICK_ANIMATION
                interpolator = CubicBezierInterpolator.EASE_BOTH
                addUpdateListener {
                    getFrame()?.let { frame ->
                        ghostScale = frame.width() / ghostWidth
                        applyGhostScale()
                        moveGhost(frame.centerX(), frame.centerY())
                    }
                    // Whole until it has nearly taken the button's place, then it lets the button show
                    val ghostAlpha = min(1f, (it.animatedValue as Float) / GHOST_HANDOFF)
                    ghost.alpha = ghostAlpha
                    reveal?.invoke(1f - ghostAlpha)
                }
                doOnEnd { reveal?.invoke(1f) }
                start()
            }
        }

        fun morphGhostToToolbar() {
            animateGhostScale(TOOLBAR_SCALE * LIFT_SCALE)
            colorLayer.animate().alpha(
                0f
            ).setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
        }

        private fun applyGhostScale() {
            ghost.scaleX = ghostScale
            ghost.scaleY = ghostScale
        }

        private fun animateGhostScale(target: Float, onEnd: (() -> Unit)? = null) {
            val from = ghostScale
            ValueAnimator.ofFloat(0f, 1f).apply {
                duration = AnimationConstants.VERY_QUICK_ANIMATION
                interpolator = CubicBezierInterpolator.EASE_BOTH
                addUpdateListener {
                    ghostScale = from + (target - from) * (it.animatedValue as Float)
                    applyGhostScale()
                }
                onEnd?.let { doOnEnd { _ -> it() } }
                start()
            }
        }

        fun showHint(sheetTop: Float) {
            hintLabel.doOnLayout {
                getLocationOnScreen(origin)
                hintLabel.translationY = sheetTop - origin[1] - hintLabel.height - HINT_GAP.dp
                hintLabel.animate().alpha(1f)
                    .setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
            }
        }

        fun hideHint() {
            hintLabel.animate().alpha(
                0f
            ).setDuration(AnimationConstants.VERY_VERY_QUICK_ANIMATION).start()
        }

        fun wakeBrightHoles() {
            if (brightHoles == null) return
            stillHoleFrames = 0
            invalidate()
        }

        /**
         * Dims the screen around the places [brightHoles] gives, and less so around those [placeHoles] gives as they
         * show, with the hide target over the toolbar at [toolbar]
         */
        fun showDim(
            toolbar: RectF?,
            brightHoles: () -> List<RectF>,
            placeHoles: () -> List<Pair<RectF, Float>>
        ) {
            this.brightHoles = brightHoles
            this.placeHoles = placeHoles
            stillHoleFrames = 0
            if (toolbar != null) {
                getLocationOnScreen(origin)
                hideView.translationY =
                    toolbar.top - HOLE_PADDING.dp - origin[1] - HIDE_GAP.dp - HIDE_HEIGHT.dp
            }
            animateDim(1f)
        }

        private fun animateDim(target: Float) {
            dimAnimator?.cancel()
            val from = dimAlpha
            dimAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = AnimationConstants.VERY_QUICK_ANIMATION
                addUpdateListener {
                    dimAlpha = from + (target - from) * (it.animatedValue as Float)
                    invalidate()
                }
                start()
            }
        }

        fun showHideTarget() {
            hideView.scaleX = HIDE_HIDDEN_SCALE
            hideView.scaleY = HIDE_HIDDEN_SCALE
            hideView.animate().alpha(1f).scaleX(1f).scaleY(1f)
                .setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
        }

        fun highlightHideTarget(isHighlighted: Boolean) {
            hideView.setBackgroundColor(
                if (isHighlighted) WColor.Tint.color else WColor.Background.color,
                HIDE_HEIGHT.dp / 2f
            )
            val contentColor = if (isHighlighted) Color.WHITE else WColor.Tint.color
            hideIcon.setColorFilter(contentColor)
            hideLabel.setTextColor(contentColor)
            val scale = if (isHighlighted) HIDE_HIGHLIGHT_SCALE else 1f
            if (hideView.alpha > 0f) {
                hideView.animate().scaleX(scale).scaleY(scale)
                    .setDuration(AnimationConstants.VERY_VERY_QUICK_ANIMATION).start()
            }
        }

        fun finish(frame: RectF?, isRemoved: Boolean, onEnd: () -> Unit) {
            hideView.animate().alpha(
                0f
            ).setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
            topPlace.animate().alpha(
                0f
            ).setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
            setSlotTarget(null)
            animateDim(0f)
            flyGhost(frame, isRemoved, onEnd)
        }

        fun flyGhost(frame: RectF?, isRemoved: Boolean, onEnd: () -> Unit) {
            if (!WGlobalStorage.getAreAnimationsActive()) {
                onEnd()
                return
            }
            if (frame == null && !isRemoved) {
                postDelayed(onEnd, AnimationConstants.VERY_QUICK_ANIMATION)
                return
            }
            if (frame != null) {
                getLocationOnScreen(origin)
                ghost.animate()
                    .translationX(frame.centerX() - origin[0] - ghostWidth / 2)
                    .translationY(frame.centerY() - origin[1] - ghostSize / 2f)
                    .setDuration(AnimationConstants.VERY_QUICK_ANIMATION)
                    .setInterpolator(CubicBezierInterpolator.EASE_BOTH)
                    .start()
            }
            if (isRemoved) {
                ghost.animate().alpha(
                    0f
                ).setDuration(AnimationConstants.VERY_QUICK_ANIMATION).start()
            }
            val target = when {
                isRemoved -> ghostScale * REMOVED_SCALE
                frame != null -> max(frame.width(), 1f) / ghostWidth
                else -> ghostScale
            }
            animateGhostScale(target, onEnd)
        }
    }

    private companion object {
        const val SHEET_ICON_SIZE = 68
        const val SHEET_INNER_ICON_SIZE = 40
        val TOOLBAR_SCALE = HomeToolbarLayout.HEIGHT.toFloat() / SHEET_ICON_SIZE
        const val LIFT_SCALE = 1.12f

        /** How much of the copy's landing is left when it starts letting the button under it show */
        private const val GHOST_HANDOFF = 0.35f
        const val REMOVED_SCALE = 0.4f
        const val TOOLBAR_ZONE_MARGIN = 40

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
        const val FIELD_ICON_SIZE = 22
        const val FIELD_PADDING = 14
        const val FIELD_HINT_SPACING = 8
        const val FIELD_HINT_SIZE = 16f
        const val CARD_ZONE_MARGIN = 24
        const val HOLE_PADDING = 6
        const val HINT_GAP = 16
        const val HIDE_HEIGHT = 56
        const val HIDE_PADDING = 20
        const val HIDE_ICON_SIZE = 22
        const val HIDE_ICON_SPACING = 8
        const val TOP_TARGET_SIZE = 44
        const val HIDE_HIDDEN_SCALE = 0.6f
        const val STILL_HOLE_FRAMES = 3
        const val HIDE_GAP = 72
        const val HIDE_HIGHLIGHT_SCALE = 1.2f
        const val LIGHT_DIM_ALPHA = 51
        const val DARK_DIM_ALPHA = 115
    }
}
