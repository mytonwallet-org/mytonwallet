package io.mywallet.app_air.uicomponents.widgets.clearSegmentedControl

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Region
import android.os.Build
import android.os.SystemClock
import android.view.GestureDetector
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.ViewTreeObserver
import android.view.animation.AccelerateDecelerateInterpolator
import android.widget.FrameLayout
import android.widget.TextView
import androidx.core.animation.doOnEnd
import androidx.core.graphics.ColorUtils
import androidx.core.graphics.withClip
import androidx.core.graphics.withSave
import androidx.core.view.doOnPreDraw
import androidx.dynamicanimation.animation.FloatValueHolder
import androidx.dynamicanimation.animation.SpringAnimation
import androidx.dynamicanimation.animation.SpringForce
import androidx.recyclerview.widget.ItemTouchHelper
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingDp
import io.mywallet.app_air.uicomponents.helpers.SpacesItemDecoration
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WRecyclerView
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.recyclerView.CustomItemTouchHelper
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.IndexPath
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import java.lang.ref.WeakReference
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.roundToInt
import me.vkryl.core.fromTo

// TODO: Refactor this class to improve performance and readability.
@SuppressLint("ViewConstructor")
class WClearSegmentedControl(
    context: Context,
    private val horizontalPaddingDp: Float = 11f,
    private val isTransparent: Boolean = false,
    private val thumbHeightDp: Float = THUMB_HEIGHT,
    private val showActiveTabArrow: Boolean = true,
    private val itemHorizontalPaddingDp: Int = ITEM_HORIZONTAL_PADDING,
    // Filled tabs that overflow narrow their padding down to this before they scroll
    private val minItemHorizontalPaddingDp: Int = MIN_ITEM_HORIZONTAL_PADDING,
    private val itemSpacingDp: Int = ITEM_SPACING
) : FrameLayout(context),
    WThemedView,
    WRecyclerViewAdapter.WRecyclerViewDataSource {
    data class Item(
        val title: String,
        // Called whenever user taps on remove icon
        val onRemove: ((v: View) -> Unit)?,
        // onClick, usually opens a popup menu
        var onClick: ((v: View) -> Unit)?,
        var arrowVisibility: Float? = null,
        var badge: String? = null,
        val color: Int? = null,
        // Stable resource id of the item view, for UI automation
        val testViewId: Int? = null
    )

    var horizontalFadingEdge: Boolean
        get() {
            return recyclerView.isHorizontalFadingEdgeEnabled
        }
        set(value) {
            // TODO:: Handle this
            // recyclerView.isHorizontalFadingEdgeEnabled = value
        }

    companion object {
        val ITEM_CELL = WCell.Type(2)
        private const val ANIMATION_DURATION = 200L
        const val THUMB_HEIGHT = 32f
        private const val ITEM_SPACING = 6
        private const val ITEM_HORIZONTAL_PADDING = 16
        private const val MIN_ITEM_HORIZONTAL_PADDING = 10
        private const val DRAG_ELEVATION = 8f
    }

    interface Delegate {
        fun onIndexChanged(to: Int, animated: Boolean)
        fun onItemMoved(from: Int, to: Int)
        fun enterReorderingMode()
    }

    var primaryTextColor = WColor.PrimaryText.color
    var secondaryTextColor = WColor.SecondaryText.color
    var primaryTextColorOverride: Int? = null
        set(value) {
            field = value
            primaryTextColor = value ?: defaultPrimaryTextColor()
            recyclerView.invalidate()
        }
    var fillAvailableWidth: Boolean = false
        set(value) {
            if (field == value) return
            field = value
            availableWidthForItems = if (value) width else 0
            rvAdapter.reloadData()
            requestLayout()
        }
    private var availableWidthForItems = 0

    /** Tabs that overflow scroll to keep the thumb centred, following it as it moves between tabs */
    var centersThumb = false
    private var currentPosition: Float = 0f
    private class ThumbCenterRequest(
        var position: Float,
        var shouldAnimate: Boolean,
        val observer: ViewTreeObserver
    )
    private var pendingThumbCenter: ThumbCenterRequest? = null
    class SelectionScroll internal constructor(internal val distance: Float) {
        internal var consumedDistance = 0
    }
    private var selectionScroll: SelectionScroll? = null
    private val thumbCenterPreDrawListener = ViewTreeObserver.OnPreDrawListener {
        completePendingThumbCenter()
        true
    }

    // Used to animate dragMode enter/exit animations
    private var dragModePresentationFraction: Float = 0f
    private var targetPosition: Float? = null
    private var lastPosition: Float = -1f
    private var items: MutableList<Item> = mutableListOf()
    private var selectedItem: Int = 0
    private var delegate: Delegate? = null
    var isDragAllowed: Boolean = false
    var onSelectedItemClick: ((View) -> Boolean)? = null
    var onLongPress: ((View) -> Boolean)? = null
        set(value) {
            field = value
            isLongClickable = value != null
            removeCallbacks(longPressRunnable)
        }
    private var longPressDownX = 0f
    private var longPressDownY = 0f
    private var isLongPressConsumed = false
    private val longPressSlop = ViewConfiguration.get(context).scaledTouchSlop
    private val longPressRunnable = Runnable {
        if (!isAttachedToWindow || !isEnabled || isInDragMode) return@Runnable
        if (performLongClick()) {
            isLongPressConsumed = true
            recyclerView.stopScroll()
            val now = SystemClock.uptimeMillis()
            val cancel = MotionEvent.obtain(now, now, MotionEvent.ACTION_CANCEL, 0f, 0f, 0)
            super.dispatchTouchEvent(cancel)
            cancel.recycle()
        }
    }

    override fun performLongClick(): Boolean {
        if (onLongPress?.invoke(this) == true) {
            performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            return true
        }
        return super.performLongClick()
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            cancelPendingThumbCenter()
            isLongPressConsumed = false
            longPressDownX = event.x
            longPressDownY = event.y
            removeCallbacks(longPressRunnable)
            if (onLongPress != null && isEnabled && !isInDragMode) {
                postDelayed(longPressRunnable, ViewConfiguration.getLongPressTimeout().toLong())
            }
        } else if (event.actionMasked == MotionEvent.ACTION_MOVE) {
            if (abs(event.x - longPressDownX) > longPressSlop ||
                abs(event.y - longPressDownY) > longPressSlop
            ) {
                removeCallbacks(longPressRunnable)
            }
        } else if (event.actionMasked == MotionEvent.ACTION_UP ||
            event.actionMasked == MotionEvent.ACTION_CANCEL ||
            event.actionMasked == MotionEvent.ACTION_POINTER_DOWN
        ) {
            removeCallbacks(longPressRunnable)
        }
        if (isLongPressConsumed) {
            if (event.actionMasked == MotionEvent.ACTION_UP ||
                event.actionMasked == MotionEvent.ACTION_CANCEL
            ) {
                isLongPressConsumed = false
            }
            return true
        }
        return super.dispatchTouchEvent(event)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (isInDragMode) startFrameInvalidation()
    }

    override fun onDetachedFromWindow() {
        cancelPendingThumbCenter()
        removeCallbacks(longPressRunnable)
        isLongPressConsumed = false
        stopFrameInvalidation()
        super.onDetachedFromWindow()
    }
    var isAnimatingDragMode: Boolean = false
    var isInDragMode: Boolean = false
        private set

    fun setDragMode(value: Boolean, animated: Boolean) {
        if (isInDragMode == value) return
        if (value && !isDragAllowed) return
        cancelPendingThumbCenter()
        isInDragMode = value
        isAnimatingDragMode = true
        configureDragMode(animated)
    }

    private val shouldRenderHoveringThumb: Boolean
        get() {
            return !isInDragMode || removingItem
        }

    var paintColor: Int? = null
        set(value) {
            field = value
            paint.color = paintColor ?: WColor.SecondaryBackground.color
        }

    private val rect = RectF()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val thumbPath = Path()
    private val fullRect = RectF()
    private val rvAdapter = WRecyclerViewAdapter(WeakReference(this), arrayOf(ITEM_CELL))

    private val positionHolder = FloatValueHolder(0f)
    private val springAnimation = SpringAnimation(positionHolder).apply {
        spring = SpringForce().apply {
            dampingRatio = SpringForce.DAMPING_RATIO_NO_BOUNCY
            stiffness = 500f
        }
        addUpdateListener { _, value, _ ->
            currentPosition = value
            updateThumbPositionInternal(
                currentPosition,
                ensureVisibleThumb = false,
                targetIndex = targetPosition?.toInt()
            )
        }
    }
    private val dragModeAnimator = ValueAnimator().apply {
        addUpdateListener { animation ->
            dragModePresentationFraction = animation.animatedValue as Float
            updateThumbPositionInternal(
                currentPosition,
                ensureVisibleThumb = false,
                targetIndex = targetPosition?.toInt()
            )
        }
        doOnEnd {
            isAnimatingDragMode = false
            updateThumbPositionInternal(
                currentPosition,
                ensureVisibleThumb = false,
                targetIndex = targetPosition?.toInt()
            )
        }
    }

    private var isDraggingItem = false
    private var invalidationRunnable: Runnable? = null
    private val frameInvalidationVisibleRect = Rect()
    private val frameInvalidationVisibilityListener = ViewTreeObserver.OnPreDrawListener {
        runFrameInvalidation()
        true
    }
    private val itemTouchHelper by lazy {
        CustomItemTouchHelper(object : CustomItemTouchHelper.SimpleCallback(
            ItemTouchHelper.LEFT or ItemTouchHelper.RIGHT,
            0
        ) {
            override fun onMove(
                recyclerView: RecyclerView,
                viewHolder: RecyclerView.ViewHolder,
                target: RecyclerView.ViewHolder
            ): Boolean {
                if (!isDragAllowed) return false

                val fromPosition = viewHolder.adapterPosition
                val toPosition = target.adapterPosition

                if (fromPosition == RecyclerView.NO_POSITION ||
                    toPosition == RecyclerView.NO_POSITION
                ) {
                    return false
                }

                moveItem(mapPosition(fromPosition), mapPosition(toPosition))
                return true
            }

            override fun onSwiped(viewHolder: RecyclerView.ViewHolder, direction: Int) {}

            override fun isLongPressDragEnabled(): Boolean = isDragAllowed && onLongPress == null

            override fun onSelectedChanged(viewHolder: RecyclerView.ViewHolder?, actionState: Int) {
                super.onSelectedChanged(viewHolder, actionState)
                when (actionState) {
                    ItemTouchHelper.ACTION_STATE_DRAG -> {
                        isDraggingItem = true
                        viewHolder?.itemView?.apply {
                            elevation = DRAG_ELEVATION.dp
                            alpha = 0.8f
                        }
                    }

                    ItemTouchHelper.ACTION_STATE_IDLE -> {
                        isDraggingItem = false
                        viewHolder?.itemView?.apply {
                            elevation = 0f
                            alpha = 1f
                        }
                    }
                }
            }

            override fun clearView(
                recyclerView: RecyclerView,
                viewHolder: RecyclerView.ViewHolder
            ) {
                super.clearView(recyclerView, viewHolder)
                viewHolder.itemView.apply {
                    elevation = 0f
                    alpha = 1f
                }
            }

            override fun canDropOver(
                recyclerView: RecyclerView,
                current: RecyclerView.ViewHolder,
                target: RecyclerView.ViewHolder
            ): Boolean = isDragAllowed && super.canDropOver(recyclerView, current, target)
        })
    }

    private val gestureDetector =
        GestureDetector(
            context,
            object : GestureDetector.SimpleOnGestureListener() {
                override fun onSingleTapUp(e: MotionEvent): Boolean {
                    val childView = recyclerView.findChildViewUnder(e.x, e.y)
                    if (childView != null) {
                        val position = recyclerView.getChildAdapterPosition(childView)
                        if (position != RecyclerView.NO_POSITION) {
                            handleCellClick(
                                mapPosition(position),
                                childView as WClearSegmentedControlItemView
                            )
                            return true
                        }
                    }
                    return false
                }
            }
        )

    private val recyclerViewTouchListener = object : RecyclerView.OnItemTouchListener {
        private var startedDrag = false
        private var touchDownX = 0f
        private var touchDownY = 0f
        private val mSwipeSlop = ViewConfiguration.get(context).scaledTouchSlop

        override fun onInterceptTouchEvent(rv: RecyclerView, e: MotionEvent): Boolean {
            when (e.action) {
                MotionEvent.ACTION_DOWN -> {
                    val child = rv.findChildViewUnder(e.x, e.y)

                    if (isInDragMode) {
                        val touchDownViewHolder = child?.let { rv.getChildViewHolder(child) }
                        if (touchDownViewHolder != null) {
                            itemTouchHelper.startDrag(touchDownViewHolder)
                            startedDrag = true
                        }
                        return false
                    }

                    startedDrag = false
                    touchDownX = e.x
                    touchDownY = e.y
                }

                MotionEvent.ACTION_MOVE -> {
                    if (startedDrag) {
                        return false
                    }

                    val dx = abs(e.x - touchDownX)
                    val dy = abs(e.y - touchDownY)
                    if (!startedDrag) {
                        if (dx > mSwipeSlop || dy > mSwipeSlop) {
                            startedDrag = true
                        }
                    }
                }

                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                }
            }

            val child = rv.findChildViewUnder(e.x, e.y)
            if (child != null) {
                gestureDetector.onTouchEvent(e)
            }
            return false
        }

        override fun onTouchEvent(rv: RecyclerView, e: MotionEvent) {
            itemTouchHelper.injectTouchEvent(e)
        }

        override fun onRequestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {}
    }

    private val recyclerView: WRecyclerView by lazy {
        createRecyclerView()
    }

    init {
        id = generateViewId()
        clipChildren = false
        clipToPadding = false
        addView(
            recyclerView,
            LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                gravity = Gravity.CENTER
            }
        )
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val measuredWidth = if (
            fillAvailableWidth &&
            View.MeasureSpec.getMode(widthMeasureSpec) != View.MeasureSpec.UNSPECIFIED
        ) {
            View.MeasureSpec.getSize(widthMeasureSpec)
        } else {
            0
        }
        availableWidthForItems = measuredWidth
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (w != oldw && oldw > 0) updateItemsTrailingViews()
    }

    private fun createRecyclerView() = object : WRecyclerView(context) {
        private var isDrawThumb: Boolean = false

        init {
            clipChildren = false
            clipToPadding = false
        }

        override fun dispatchDraw(canvas: Canvas) {
            if (!shouldRenderHoveringThumb) {
                super.dispatchDraw(canvas)
                return
            }
            isNestedScrollingEnabled = true
            drawOutOfThumb(canvas)
            drawThumbBackground(canvas)
            drawInThumb(canvas)
        }

        private fun drawOutOfThumb(canvas: Canvas) {
            isDrawThumb = false
            // A rect clip minus a rounded-rect clip stays on the GPU; one combined path does not.
            canvas.withClip(fullRect) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    clipOutPath(thumbPath)
                } else {
                    @Suppress("DEPRECATION")
                    clipPath(thumbPath, Region.Op.DIFFERENCE)
                }
                super.dispatchDraw(this)
            }
        }

        private fun drawThumbBackground(canvas: Canvas) {
            canvas.drawRoundRect(rect, thumbRadius, thumbRadius, paint)
        }

        private fun drawInThumb(canvas: Canvas) {
            isDrawThumb = shouldRenderHoveringThumb
            canvas.withClip(thumbPath) {
                super.dispatchDraw(this)
            }
        }

        override fun drawChild(canvas: Canvas, child: View?, drawingTime: Long): Boolean {
            if (!shouldRenderHoveringThumb) {
                return super.drawChild(canvas, child, drawingTime)
            }

            val itemView = child as? WClearSegmentedControlItemView
                ?: return super.drawChild(canvas, child, drawingTime)

            val position = getChildAdapterPosition(child)
            if (position == NO_POSITION || position >= items.size) {
                if (itemView.alpha < 1.0f || itemView.scaleX < 1.0f || itemView.scaleY < 1.0f) {
                    // View is being animated out, let it complete
                    return super.drawChild(canvas, itemView, drawingTime)
                }
                return false
            }

            val textView = itemView.textView
            val itemColor = items.getOrNull(mapPosition(position))?.color
            textView.setTextColor(
                if (isDrawThumb) (itemColor ?: primaryTextColor) else secondaryTextColor
            )
            textView.paint.typeface = WFont.Medium.typeface
            val frameResult = super.drawChild(canvas, itemView, drawingTime)

            drawChildText(canvas, itemView, textView)
            return frameResult
        }

        private fun drawChildText(
            canvas: Canvas,
            itemView: WClearSegmentedControlItemView,
            textView: TextView
        ) {
            canvas.withSave {
                textView.apply {
                    translate(
                        itemView.x + textView.x,
                        itemView.top + textView.top.toFloat()
                    )
                    val lineLeftOffset = textView.layout?.getLineLeft(0) ?: 0f
                    translate(
                        textView.compoundPaddingLeft.toFloat() - lineLeftOffset,
                        textView.extendedPaddingTop.toFloat()
                    )
                    if (itemView.scaleX != 1f || itemView.scaleY != 1f) {
                        scale(
                            itemView.scaleX,
                            itemView.scaleY,
                            -(2 * textView.width) * (1 - itemView.scaleX),
                            height / 2f
                        )
                    }
                    rotate(itemView.rotation, textView.width / 2f, textView.height / 2f)
                    textView.layout.draw(this@withSave)
                }
            }
        }

        override fun canScrollHorizontally(direction: Int): Boolean {
            if (isInDragMode) return false
            return super.canScrollHorizontally(direction)
        }
    }.apply {
        adapter = rvAdapter
        layoutDirection = LAYOUT_DIRECTION_LTR
        val layoutManager = LinearLayoutManager(context).apply {
            isSmoothScrollbarEnabled = true
            orientation = RecyclerView.HORIZONTAL
        }
        setLayoutManager(layoutManager)
        addItemDecoration(SpacesItemDecoration(itemSpacingDp.dp, 0))
        addOnItemTouchListener(recyclerViewTouchListener)
        setPaddingDp(horizontalPaddingDp, 0f, horizontalPaddingDp, 0f)
        clipToPadding = false
        overScrollMode = OVER_SCROLL_NEVER

        itemAnimator?.removeDuration = 0

        itemTouchHelper.attachToRecyclerView(this)
        itemTouchHelper.setBeforeLongPressListener {
            if (onLongPress == null) delegate?.enterReorderingMode()
        }
        itemTouchHelper.setExternalTouchListener(object : RecyclerView.OnItemTouchListener {
            override fun onInterceptTouchEvent(rv: RecyclerView, e: MotionEvent): Boolean = false

            override fun onTouchEvent(rv: RecyclerView, e: MotionEvent) {
                if (isInDragMode) {
                    val child = rv.findChildViewUnder(e.x, e.y)
                    if (child != null) {
                        val viewHolder = rv.getChildViewHolder(child)
                        (viewHolder.itemView as? WClearSegmentedControlItemView)?.let { itemView ->
                            val localX = e.x - child.left
                            val localY = e.y - child.top
                            val localEvent = MotionEvent.obtain(e).apply {
                                setLocation(localX, localY)
                            }
                            itemView.dispatchTouchEvent(localEvent)
                            localEvent.recycle()
                        }
                    }
                }
            }

            override fun onRequestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {}
        })
        addOnScrollListener(object : RecyclerView.OnScrollListener() {
            override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
                selectionScroll?.let { it.consumedDistance += dx }
                if (dx != 0 || dy != 0) {
                    rvAdapter.updateVisibleCells()
                }

                updateThumbPositionInternal(
                    position = currentPosition,
                    ensureVisibleThumb = false,
                    targetIndex = targetPosition?.toInt()
                )
            }
        })
    }

    fun setItems(items: List<Item>, selectedItem: Int, delegate: Delegate) {
        cancelPendingThumbCenter()
        this.items = items.toMutableList()
        this.items.forEach {
            it.arrowVisibility = null
        }
        this.selectedItem = selectedItem
        this.targetPosition = selectedItem.toFloat()
        this.delegate = delegate
        rvAdapter.reloadData()
        updateThumbPositionInternal(selectedItem.toFloat(), false, selectedItem)
    }

    fun updateItemsTrailingViews() {
        recyclerView.doOnPreDraw {
            updateThumbPosition(
                position = currentPosition,
                targetPosition = currentPosition.toInt(),
                animated = false,
                force = true,
                isAnimatingToPosition = false
            )
        }
    }

    var removingItem = false
    fun removeItem(index: Int, nextIndex: Int, onCompletion: () -> Unit) {
        cancelPendingThumbCenter()
        removingItem = true
        val viewHolder = recyclerView.findViewHolderForAdapterPosition(mapPosition(index)) ?: run {
            items.removeAt(index)
            rvAdapter.reloadData()
            if (index == selectedItem) {
                selectedItem = nextIndex
                updateThumbPosition(
                    selectedItem.toFloat(),
                    selectedItem,
                    animated = true,
                    force = false,
                    isAnimatingToPosition = true
                )
            }
            removingItem = false
            onCompletion()
            return
        }

        val itemView = viewHolder.itemView
        val originalWidth = itemView.width
        val cellView = itemView as? WClearSegmentedControlItemView
        val trailingImageView = cellView?.trailingImageView
        val originalTrailingAlpha = cellView?.arrowVisibility ?: 0f
        val hasVisibleTrailing = originalTrailingAlpha > 0f

        if (index == selectedItem) {
            selectedItem = nextIndex
            updateThumbPosition(
                selectedItem.toFloat(),
                nextIndex,
                animated = true,
                force = false,
                isAnimatingToPosition = true
            )
        }
        val animator = ValueAnimator.ofFloat(1f, 0f).apply {
            duration = ANIMATION_DURATION
            interpolator = AccelerateDecelerateInterpolator()
            addUpdateListener { animation ->
                val progress = animation.animatedValue as Float

                val animatedWidth = (originalWidth * progress).toInt()
                val layoutParams = itemView.layoutParams
                layoutParams.width = animatedWidth
                itemView.layoutParams = layoutParams

                itemView.alpha = progress

                if (hasVisibleTrailing) {
                    val alphaMult = max(0f, (progress - 0.8f) * 5f)
                    val arrowAlpha = originalTrailingAlpha * alphaMult
                    cellView?.arrowVisibility = arrowAlpha
                    trailingImageView?.scaleX = alphaMult
                    trailingImageView?.scaleY = alphaMult
                }

                itemView.apply {
                    scaleX = progress
                    scaleY = progress
                    pivotX = 0f
                    pivotY = height / 2f
                }
            }
        }

        animator.doOnEnd {
            val layoutParams = itemView.layoutParams
            layoutParams.width = WRAP_CONTENT
            itemView.layoutParams = layoutParams
            itemView.alpha = 1f
            itemView.apply {
                scaleX = 1f
                scaleY = 1f
            }
            trailingImageView?.apply {
                scaleX = 1f
                scaleY = 1f
            }
            cellView?.arrowVisibility = originalTrailingAlpha

            items.removeAt(index)
            selectedItem = nextIndex
            updateThumbPosition(
                nextIndex.toFloat(),
                nextIndex,
                animated = false,
                force = true,
                isAnimatingToPosition = true
            )
            rvAdapter.reloadData()
            removingItem = false
            onCompletion()
        }

        animator.start()
    }

    fun setBadge(index: Int, badge: String?) {
        if (!isValidIndex(index)) return
        items[index].badge = badge
        val cell = recyclerView.findViewHolderForAdapterPosition(mapPosition(index))?.itemView
            as? WClearSegmentedControlItemView
        cell?.setBadge(badge)
    }

    fun updateOnMenuPressed(index: Int, onMenuPressed: ((v: View) -> Unit)?) {
        if (!isEnabled) return
        if (isValidIndex(index)) {
            val hadMenu = items[index].onClick != null
            items[index].onClick = onMenuPressed
            if (hadMenu == (onMenuPressed != null)) return
            updateThumbPosition(
                position = currentPosition,
                targetPosition = currentPosition.toInt(),
                animated = false,
                force = true,
                isAnimatingToPosition = false
            )
            invalidate()
        }
    }

    fun moveItem(fromPosition: Int, toPosition: Int) {
        if (!isValidIndex(fromPosition) || !isValidIndex(toPosition) ||
            fromPosition == toPosition
        ) {
            return
        }

        cancelPendingThumbCenter()
        val item = items.removeAt(fromPosition)
        items.add(toPosition, item)

        selectedItem = when (selectedItem) {
            fromPosition -> toPosition

            in (minOf(fromPosition, toPosition)..maxOf(fromPosition, toPosition)) -> {
                if (fromPosition < toPosition && selectedItem > fromPosition) {
                    selectedItem - 1
                } else if (fromPosition > toPosition && selectedItem < fromPosition) {
                    selectedItem + 1
                } else {
                    selectedItem
                }
            }

            else -> selectedItem
        }

        rvAdapter.notifyItemMoved(mapPosition(fromPosition), mapPosition(toPosition))

        updateThumbPosition(
            selectedItem.toFloat(),
            targetPosition = selectedItem,
            animated = false,
            force = true,
            isAnimatingToPosition = false
        )

        delegate?.onItemMoved(fromPosition, toPosition)
    }

    private fun isValidIndex(index: Int) = index in 0 until items.size

    private fun mapPosition(index: Int): Int =
        if (LocaleController.isRTL && items.isNotEmpty()) items.size - 1 - index else index

    private fun mapPosition(position: Float): Float =
        if (LocaleController.isRTL && items.isNotEmpty()) (items.size - 1) - position else position

    override fun updateTheme() {
        primaryTextColor = primaryTextColorOverride ?: defaultPrimaryTextColor()
        secondaryTextColor =
            if (isTransparent) Color.WHITE.colorWithAlpha(153) else WColor.SecondaryText.color
        if (paintColor == null) {
            paint.color =
                if (isTransparent) {
                    Color.WHITE.colorWithAlpha(38)
                } else {
                    WColor.TrinaryBackground.color
                }
        }
        rvAdapter.reloadData()
        requestLayout()
    }

    private fun defaultPrimaryTextColor(): Int =
        if (isTransparent) Color.WHITE else WColor.PrimaryText.color

    private val titleMeasuringLabel by lazy {
        WLabel(context).apply { setStyle(adaptiveFontSize(), WFont.Medium) }
    }

    private val fillsAvailableWidth
        get() = fillAvailableWidth && availableWidthForItems > 0 && items.isNotEmpty()

    private fun availableItemsWidth() = availableWidthForItems -
        recyclerView.paddingStart -
        recyclerView.paddingEnd -
        items.size * itemSpacingDp.dp

    private fun itemTitleWidths() =
        items.map { ceil(titleMeasuringLabel.paint.measureText(it.title)).toInt() }

    // Filled tabs get equal widths when every title fits its share, otherwise natural widths
    // plus an equal share of the leftover space. When natural widths overflow, the horizontal
    // padding shrinks to make them fit; tabs scroll only if even the minimum padding overflows.
    private fun itemHorizontalPadding(): Int {
        if (!fillsAvailableWidth) return itemHorizontalPaddingDp.dp
        val fittingPadding =
            (availableItemsWidth() - itemTitleWidths().sum()) / (2 * items.size)
        return if (fittingPadding in
            minItemHorizontalPaddingDp.dp until itemHorizontalPaddingDp.dp
        ) {
            fittingPadding
        } else {
            itemHorizontalPaddingDp.dp
        }
    }

    private fun itemMinimumWidth(naturalWidth: Int): Int {
        if (!fillsAvailableWidth) return 0
        val availableWidth = availableItemsWidth()
        val naturalWidths = itemTitleWidths().map { it + 2 * itemHorizontalPaddingDp.dp }
        val equalWidth = availableWidth / items.size
        if (naturalWidths.all { it <= equalWidth }) return equalWidth
        val extraWidth = (availableWidth - naturalWidths.sum()) / items.size
        return if (extraWidth > 0) naturalWidth + extraWidth else 0
    }

    override fun recyclerViewNumberOfSections(rv: RecyclerView): Int = 1

    override fun recyclerViewNumberOfItems(rv: RecyclerView, section: Int): Int = items.size

    override fun recyclerViewCellType(rv: RecyclerView, indexPath: IndexPath): WCell.Type =
        ITEM_CELL

    override fun recyclerViewCellView(rv: RecyclerView, cellType: WCell.Type): WCell =
        WClearSegmentedControlItemView(context).apply {
            minimumWidthProvider = ::itemMinimumWidth
            horizontalPaddingProvider = ::itemHorizontalPadding
            layoutDirection =
                if (LocaleController.isRTL) LAYOUT_DIRECTION_RTL else LAYOUT_DIRECTION_LTR
        }

    override fun recyclerViewConfigureCell(
        rv: RecyclerView,
        cellHolder: WCell.Holder,
        indexPath: IndexPath
    ) {
        val logicalRow = mapPosition(indexPath.row)
        val item = items[logicalRow]
        val onRemove = items[logicalRow].onRemove
        val cell = cellHolder.cell as WClearSegmentedControlItemView
        val isSelected = selectedItem == logicalRow
        // Workaround to handle first appearance ui glitches
        if (item.arrowVisibility == null) {
            item.arrowVisibility =
                if (item.onClick != null &&
                    !isInDragMode &&
                    (
                        (showActiveTabArrow && !isAnimatingDragMode && isSelected) ||
                            item.onRemove != null
                        )
                ) {
                    1f
                } else {
                    0f
                }
        }
        cell.configure(
            item,
            isInDragMode,
            !shouldRenderHoveringThumb,
            isSelected = isSelected,
            paintColor = paintColor,
            onRemove = {
                onRemove?.invoke(cell)
            }
        )
        cell.setBadge(item.badge)
    }

    private fun handleCellClick(row: Int, cell: WClearSegmentedControlItemView) {
        if (isInDragMode || !isEnabled) return
        if (selectedItem == row) {
            if (onSelectedItemClick?.invoke(this) != true) items[row].onClick?.invoke(cell)
        } else {
            // Animation is controlled from view-pager scroll
            delegate?.onIndexChanged(row, true)
        }
    }

    fun beginSelectionScroll(index: Int): SelectionScroll? {
        cancelPendingThumbCenter()
        recyclerView.stopScroll()
        if (!isValidIndex(index) || recyclerView.isLayoutRequested ||
            recyclerView.hasPendingAdapterUpdates()
        ) {
            return null
        }
        val layoutManager = recyclerView.layoutManager as? LinearLayoutManager ?: return null
        val target = layoutManager.findViewByPosition(mapPosition(index)) ?: return null
        return SelectionScroll((target.left + target.right - recyclerView.width) / 2f).also {
            selectionScroll = it
        }
    }

    fun updateSelectionScroll(scroll: SelectionScroll, progress: Float) {
        if (selectionScroll !== scroll) return
        val distance = (scroll.distance * progress.coerceIn(0f, 1f)).roundToInt()
        recyclerView.scrollBy(distance - scroll.consumedDistance, 0)
    }

    fun finishSelectionScroll(scroll: SelectionScroll): Boolean {
        if (selectionScroll !== scroll) return false
        selectionScroll = null
        return true
    }

    fun updateThumbPosition(
        index: Int,
        offset: Float,
        targetIndex: Int?,
        force: Boolean,
        isAnimatingToPosition: Boolean,
        animateScroll: Boolean = true,
        shouldFollowThumb: Boolean = false,
        shouldAnimateCenter: Boolean = false
    ) {
        if (items.isEmpty() || !isValidIndex(index)) return
        selectedItem = index
        val clampedPosition = offset.coerceIn(0f, (items.size - 1).toFloat())
        updateThumbPosition(
            clampedPosition,
            targetPosition = targetIndex,
            animated = false,
            force = force,
            isAnimatingToPosition = isAnimatingToPosition,
            animateScroll = animateScroll,
            shouldFollowThumb = shouldFollowThumb,
            shouldAnimateCenter = shouldAnimateCenter
        )
    }

    fun updateThumbPosition(
        position: Float,
        targetPosition: Int?,
        animated: Boolean,
        force: Boolean,
        isAnimatingToPosition: Boolean,
        animateScroll: Boolean = true,
        shouldFollowThumb: Boolean = false,
        shouldAnimateCenter: Boolean = false
    ) {
        if (items.isEmpty()) return

        val clampedPosition = position.coerceIn(0f, (items.size - 1).toFloat())
        if (clampedPosition == lastPosition && !animated && !force) return

        springAnimation.cancel()

        if (animated) {
            this.targetPosition = targetPosition?.toFloat()
            startAnimation()
        } else {
            currentPosition = clampedPosition
            updateThumbPositionInternal(
                clampedPosition,
                ensureVisibleThumb = !isAnimatingToPosition || shouldFollowThumb,
                if (isAnimatingToPosition) targetPosition else null,
                animateScroll = animateScroll,
                shouldFollowThumb = shouldFollowThumb,
                shouldAnimateCenter = shouldAnimateCenter
            )
        }
        lastPosition = clampedPosition
    }

    private fun startAnimation() {
        positionHolder.value = currentPosition
        springAnimation.animateToFinalPosition(targetPosition ?: 0f)
    }

    private fun updateThumbPositionInternal(
        position: Float,
        ensureVisibleThumb: Boolean = true,
        targetIndex: Int?,
        animateScroll: Boolean = true,
        shouldFollowThumb: Boolean = false,
        shouldAnimateCenter: Boolean = false
    ) {
        if (items.isEmpty()) return
        val layoutManager = recyclerView.layoutManager as? LinearLayoutManager ?: return
        val (index, nextIndex, fraction) = calculatePositionParams(mapPosition(position))
        val visualTargetIndex = targetIndex?.let { mapPosition(it) }

        val color1 = items.getOrNull(mapPosition(index))?.color
        if (color1 != null) {
            val color2 = items.getOrNull(mapPosition(nextIndex))?.color ?: color1
            paint.color =
                ColorUtils.blendARGB(color1.colorWithAlpha(20), color2.colorWithAlpha(20), fraction)
        } else {
            paint.color = paintColor ?: WColor.TrinaryBackground.color
        }

        val (currentView, nextView) = getViews(layoutManager, index, nextIndex)

        if (ensureVisibleThumb && selectionScroll == null) {
            if ((centersThumb || shouldFollowThumb) && currentView != null &&
                !recyclerView.isLayoutRequested && !recyclerView.hasPendingAdapterUpdates()
            ) {
                cancelPendingThumbCenter()
                centerThumb(
                    currentView,
                    nextView.takeIf { index != nextIndex },
                    fraction,
                    shouldAnimateCenter
                )
            } else {
                ensureItemVisible(index, nextIndex, fraction, animateScroll)
                if (centersThumb || shouldFollowThumb) {
                    scheduleThumbCenter(position, animateScroll)
                }
            }
        }

        val thumbBounds = calculateThumbBounds(currentView, nextView, fraction, index, nextIndex)
        updatePaths(thumbBounds)
        updateItemArrowVisibility(index, nextIndex, fraction, visualTargetIndex)
        recyclerView.invalidate()
    }

    // The scroll stops at the tabs' ends, so the end tabs rest at the edges
    private fun centerThumb(
        currentView: View,
        nextView: View?,
        fraction: Float,
        shouldAnimate: Boolean = false
    ) {
        val currentCenter = (currentView.left + currentView.right) / 2f
        val center = nextView?.let {
            currentCenter + ((it.left + it.right) / 2f - currentCenter) * fraction
        } ?: currentCenter
        val delta = (center - recyclerView.width / 2f).roundToInt()
        if (delta == 0) return
        if (shouldAnimate && WGlobalStorage.getAreAnimationsActive()) {
            recyclerView.smoothScrollBy(delta, 0)
        } else {
            recyclerView.scrollBy(delta, 0)
        }
    }

    private fun scheduleThumbCenter(position: Float, shouldAnimate: Boolean) {
        pendingThumbCenter?.let {
            it.position = position
            it.shouldAnimate = shouldAnimate
            return
        }
        val observer = recyclerView.viewTreeObserver
        pendingThumbCenter = ThumbCenterRequest(position, shouldAnimate, observer)
        observer.addOnPreDrawListener(thumbCenterPreDrawListener)
    }

    private fun completePendingThumbCenter() {
        val request = pendingThumbCenter ?: return
        if (recyclerView.isLayoutRequested || recyclerView.hasPendingAdapterUpdates() ||
            recyclerView.scrollState != RecyclerView.SCROLL_STATE_IDLE
        ) {
            return
        }
        val layoutManager = recyclerView.layoutManager as? LinearLayoutManager ?: return
        val (index, nextIndex, fraction) = calculatePositionParams(mapPosition(request.position))
        val (currentView, nextView) = getViews(layoutManager, index, nextIndex)
        val view = currentView ?: nextView ?: return
        cancelPendingThumbCenter()
        centerThumb(
            view,
            nextView.takeIf { currentView != null && index != nextIndex },
            fraction,
            request.shouldAnimate
        )
        updateThumbPositionInternal(currentPosition, false, targetPosition?.toInt())
    }

    private fun cancelPendingThumbCenter() {
        selectionScroll = null
        val request = pendingThumbCenter ?: return
        pendingThumbCenter = null
        val observer = request.observer.takeIf { it.isAlive } ?: recyclerView.viewTreeObserver
        observer.removeOnPreDrawListener(thumbCenterPreDrawListener)
        if (request.shouldAnimate) recyclerView.stopScroll()
    }

    private fun ensureItemVisible(
        index: Int,
        nextIndex: Int,
        fraction: Float,
        animateScroll: Boolean = true
    ) {
        val layoutManager = recyclerView.layoutManager as? LinearLayoutManager ?: return

        val targetIndex = if (fraction < 0.5f) index else nextIndex

        val targetView = layoutManager.findViewByPosition(targetIndex)

        if (targetView == null) {
            if (animateScroll) {
                recyclerView.smoothScrollToPosition(targetIndex)
            } else {
                recyclerView.scrollToPosition(targetIndex)
            }
            return
        }

        val recyclerViewBounds = Rect()
        recyclerView.getGlobalVisibleRect(recyclerViewBounds)

        val itemBounds = Rect()
        targetView.getGlobalVisibleRect(itemBounds)

        val scrollX = recyclerView.scrollX
        val recyclerViewLeft = recyclerView.left
        val recyclerViewRight = recyclerView.right
        val itemLeft = targetView.left - 8.dp
        val itemRight = targetView.right + 8.dp

        val needsScrollLeft = itemLeft < recyclerViewLeft
        val needsScrollRight = itemRight > recyclerViewRight

        if (needsScrollLeft || needsScrollRight) {
            val targetScrollX = when {
                needsScrollLeft -> scrollX + itemLeft - recyclerViewLeft
                needsScrollRight -> scrollX + itemRight - recyclerViewRight
                else -> scrollX
            }

            if (animateScroll) {
                recyclerView.smoothScrollBy(targetScrollX - scrollX, 0)
            } else {
                recyclerView.scrollBy(targetScrollX - scrollX, 0)
            }
        }
    }

    private fun calculatePositionParams(position: Float): Triple<Int, Int, Float> {
        val index = position.toInt().coerceIn(0, items.size - 1)
        val nextIndex = (index + 1).coerceAtMost(items.size - 1)
        val fraction = position - index
        return Triple(index, nextIndex, fraction)
    }

    private fun getViews(
        layoutManager: LinearLayoutManager,
        index: Int,
        nextIndex: Int
    ): Pair<View?, View?> {
        val currentView = layoutManager.findViewByPosition(index)
        val nextView = layoutManager.findViewByPosition(nextIndex)
        return Pair(currentView, nextView)
    }

    private fun calculateThumbBounds(
        currentView: View?,
        nextView: View?,
        fraction: Float,
        index: Int,
        nextIndex: Int
    ): RectF {
        val scrollOffset = recyclerView.scrollX.toFloat()
        val w = calculateWidth(currentView, nextView, fraction, index, nextIndex)
        val h = thumbHeightDp.dp
        val x = (
            currentView?.let {
                calculateX(currentView, nextView, fraction, index, nextIndex, scrollOffset)
            } ?: ((nextView?.left ?: 0) - (w * (1 - fraction)))
            )
        val y = recyclerView.height / 2f - thumbRadius

        return RectF(x, y, x + w, y + h)
    }

    private fun calculateX(
        currentView: View,
        nextView: View?,
        fraction: Float,
        index: Int,
        nextIndex: Int,
        scrollOffset: Float
    ): Float = if (nextView != null && index != nextIndex) {
        currentView.left + (nextView.left - currentView.left) * fraction - scrollOffset
    } else {
        currentView.left.toFloat() + currentView.width * fraction - scrollOffset
    }

    private fun calculateWidth(
        currentView: View?,
        nextView: View?,
        fraction: Float,
        index: Int,
        nextIndex: Int
    ): Float = currentView?.let {
        if (nextView != null && index != nextIndex) {
            fromTo(currentView.width.toFloat(), nextView.width.toFloat(), fraction)
        } else {
            currentView.width.toFloat()
        }
    } ?: nextView?.width?.toFloat() ?: 0f

    private val thumbRadius: Float
        get() = thumbHeightDp.dp / 2f

    private fun updatePaths(bounds: RectF) {
        rect.set(bounds.left, bounds.top, bounds.right, bounds.bottom)

        thumbPath.reset()
        thumbPath.addRoundRect(rect, thumbRadius, thumbRadius, Path.Direction.CW)

        fullRect.set(0f, 0f, width.toFloat(), height.toFloat())
    }

    private fun updateItemArrowVisibility(
        index: Int,
        nextIndex: Int,
        fraction: Float,
        limitArrowToPosition: Int?
    ) {
        for (i in 0 until recyclerView.childCount) {
            val childView = recyclerView.getChildAt(i)
            val position = recyclerView.getChildAdapterPosition(childView)
            if (position >= 0 && position < items.size) {
                val itemView = childView as? WClearSegmentedControlItemView
                val item = itemView?.item
                val showingRemoveButton = isInDragMode || isAnimatingDragMode
                itemView?.setTrailingButton(
                    if (item?.onRemove != null &&
                        (
                            isInDragMode ||
                                (isAnimatingDragMode && selectedItem != mapPosition(position))
                            )
                    ) {
                        WClearSegmentedControlItemView.TrailingButton.Remove
                    } else {
                        WClearSegmentedControlItemView.TrailingButton.Arrow
                    }
                )
                var arrowVisibility = when {
                    item?.onClick == null -> 0f
                    !showActiveTabArrow -> 0f
                    position == index && fraction < 0.5f -> 1f - fraction * 2f
                    position == nextIndex && fraction >= 0.5f -> (fraction - 0.5f) * 2f
                    else -> 0f
                }
                if (showingRemoveButton) {
                    arrowVisibility = if (item?.onRemove != null) {
                        arrowVisibility.coerceAtLeast(dragModePresentationFraction)
                    } else {
                        max(
                            0f,
                            arrowVisibility - dragModePresentationFraction
                        ) // Reduce width animated
                    }
                }
                val shouldShowTrailingButton =
                    showingRemoveButton ||
                        limitArrowToPosition == null || limitArrowToPosition == position
                if (
                    shouldShowTrailingButton ||
                    arrowVisibility < (itemView?.arrowVisibility ?: 1f)
                ) {
                    itemView?.arrowVisibility = arrowVisibility
                    item?.arrowVisibility = arrowVisibility
                }
            }
        }
    }

    private fun configureDragMode(animated: Boolean) {
        if (isInDragMode) {
            startFrameInvalidation()
            dragModeAnimator.cancel()
            dragModeAnimator.apply {
                setFloatValues(dragModePresentationFraction, 1f)
                duration =
                    if (animated &&
                        WGlobalStorage.getAreAnimationsActive()
                    ) {
                        AnimationConstants.VERY_QUICK_ANIMATION
                    } else {
                        0
                    }
                interpolator = AccelerateDecelerateInterpolator()
                start()
            }
        } else {
            dragModeAnimator.apply {
                setFloatValues(dragModePresentationFraction, 0f)
                duration =
                    if (animated &&
                        WGlobalStorage.getAreAnimationsActive()
                    ) {
                        AnimationConstants.VERY_QUICK_ANIMATION
                    } else {
                        0
                    }
                interpolator = AccelerateDecelerateInterpolator()
                start()
            }
            stopFrameInvalidation()
        }
        // Do not use reloadData, to prevent losing touch event when going to drag mode.
        rvAdapter.updateVisibleCells()
        updateThumbPositionInternal(selectedItem.toFloat(), false, selectedItem)
    }

    // The items' shake animators turn the item views; the titles drawn for them follow on each frame
    private fun startFrameInvalidation() {
        stopFrameInvalidation()
        // A detached bar starts listening as it attaches
        if (isAttachedToWindow) {
            viewTreeObserver.addOnPreDrawListener(frameInvalidationVisibilityListener)
        }
        runFrameInvalidation()
    }

    private fun runFrameInvalidation() {
        if (invalidationRunnable != null || !getIsFrameInvalidationRunnable()) return
        invalidationRunnable = object : Runnable {
            override fun run() {
                if (getIsFrameInvalidationRunnable()) {
                    recyclerView.invalidate()
                    postOnAnimation(this)
                } else {
                    // The pre-draw listener starts it again once the bar shows
                    invalidationRunnable = null
                }
            }
        }.also(::postOnAnimation)
    }

    private fun stopFrameInvalidation() {
        viewTreeObserver.removeOnPreDrawListener(frameInvalidationVisibilityListener)
        invalidationRunnable?.let {
            removeCallbacks(it)
            invalidationRunnable = null
        }
    }

    /** Whether the titles redraw: the tabs are in drag mode, animations are on, and the bar shows on screen */
    private fun getIsFrameInvalidationRunnable(): Boolean = isInDragMode &&
        // E2E runs turn animators off; the looping redraw stops for them in debug builds
        (!DEBUG_MODE || areSystemAnimatorsEnabled) &&
        isAttachedToWindow && windowVisibility == VISIBLE && isShown &&
        getGlobalVisibleRect(frameInvalidationVisibleRect)

    private val areSystemAnimatorsEnabled: Boolean
        get() = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || ValueAnimator.areAnimatorsEnabled()
}
