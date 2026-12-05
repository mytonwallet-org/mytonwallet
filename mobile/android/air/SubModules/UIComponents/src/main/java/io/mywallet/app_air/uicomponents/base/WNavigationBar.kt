package io.mywallet.app_air.uicomponents.base

import android.annotation.SuppressLint
import android.graphics.Color
import android.graphics.Rect
import android.graphics.Region
import android.os.Build
import android.text.TextUtils
import android.view.Gravity
import android.view.MotionEvent
import android.view.TouchDelegate
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.annotation.RequiresApi
import androidx.core.view.doOnLayout
import androidx.core.view.isGone
import androidx.core.view.isVisible
import androidx.core.view.setPadding
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.extensions.animateTintColor
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.getLtrBaselineSpacingOffset
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WImageButton
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.fadeIn
import io.mywallet.app_air.uicomponents.widgets.fadeOut
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import kotlin.math.max
import kotlin.math.roundToInt

@SuppressLint("ViewConstructor")
class WNavigationBar(
    private val viewController: WViewController,
    private val defaultHeight: Int = DEFAULT_HEIGHT,
    private val contentMarginTop: Int = 0,
    private val showsCollapsedSheetHeader: Boolean = false
) : WView(viewController.navigationController!!.context),
    WThemedView {

    companion object {
        const val DEFAULT_HEIGHT_THICK = 76
        const val DEFAULT_HEIGHT = 64
        const val DEFAULT_HEIGHT_THIN = 56
        const val DEFAULT_HEIGHT_TINY = 48
        private const val COLLAPSED_HEADER_TOP_INSET = 32
    }

    init {
        setBackgroundColor(Color.TRANSPARENT)
    }

    val navigationController: WNavigationController
        get() {
            return viewController.navigationController!!
        }

    private val systemTopInset: Int
        get() = navigationController.getSystemBars(viewController).top

    val topOffset: Int
        get() {
            if (keepsContentVisibleWhenCollapsed) {
                val inset = systemTopInset
                val extraInset = (COLLAPSED_HEADER_TOP_INSET.dp - inset).coerceAtLeast(0)
                return inset + (extraInset * (1f - expansionValue)).roundToInt()
            }
            return if (navigationController.isBottomSheet && !viewController.isExpandable) {
                0
            } else {
                systemTopInset
            }
        }

    internal val keepsContentVisibleWhenCollapsed: Boolean
        get() = showsCollapsedSheetHeader && navigationController.isBottomSheet

    private val collapsedSheetHandle = if (showsCollapsedSheetHeader) {
        View(context).apply {
            id = generateViewId()
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        }
    } else {
        null
    }

    private val titleStartPadding: Int
        get() = when {
            backButton.isVisible -> 64.dp
            keepsContentVisibleWhenCollapsed -> 16.dp
            else -> 20.dp
        }

    val calculatedMinHeight: Int
        get() = defaultHeight.dp + topOffset

    // The collapsed detent keeps the same height throughout the slide.
    val collapsedHeaderHeight: Int?
        get() = if (keepsContentVisibleWhenCollapsed) {
            defaultHeight.dp + maxOf(systemTopInset, COLLAPSED_HEADER_TOP_INSET.dp)
        } else {
            null
        }

    val titleLabel: WLabel by lazy {
        WLabel(context).apply {
            setStyle(22f, WFont.Medium)
            setSingleLine()
            ellipsize = TextUtils.TruncateAt.MARQUEE
            isSelected = true
            isHorizontalFadingEdgeEnabled = true
        }
    }

    val subtitleLabel: WLabel by lazy {
        WLabel(context).apply {
            setStyle(12f, WFont.Medium)
            maxLines = 1
            visibility = GONE
        }
    }

    private val titleLinearLayout: LinearLayout by lazy {
        LinearLayout(context).apply {
            id = generateViewId()
            orientation = LinearLayout.VERTICAL
            addView(titleLabel, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(subtitleLabel, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            doOnLayout {
                updateSubtitleVerticalOffset()
            }
        }
    }

    private fun updateSubtitleVerticalOffset() {
        subtitleLabel.translationY =
            titleLabel.paint.getLtrBaselineSpacingOffset(subtitleLabel.paint)
    }

    private val backButton: WImageButton by lazy {
        WImageButton(context).apply {
            id = UIComponentsR.id.nav_back
            setOnClickListener {
                navigationController.onBackPressed()
            }
            visibility = if (navigationController.isBackAllowed()) VISIBLE else GONE
            val arrowDrawable = context.getDrawableCompat(R.drawable.ic_nav_back)
            setImageDrawable(arrowDrawable)
            updateColors(currentTint ?: WColor.SecondaryText, WColor.BackgroundRipple)
        }
    }

    private val closeButton: WImageButton by lazy {
        WImageButton(context).apply {
            id = UIComponentsR.id.nav_close
            val closeDrawable = context.getDrawableCompat(R.drawable.ic_close)
            setImageDrawable(closeDrawable)
            updateColors(currentTint ?: WColor.SecondaryText, WColor.BackgroundRipple)
            setPadding(8.dp)
        }
    }

    private val contentView = object : WView(context) {
        private var buttonTouchBounds = emptyList<Pair<WImageButton, Rect>>()
        private var pendingButtonTouchBounds = emptyList<Pair<WImageButton, Rect>>()
        private var isTouchActive = false
        private var hoveredDelegate: TouchDelegate? = null

        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            super.onLayout(changed, l, t, r, b)
            pendingButtonTouchBounds = listOf(backButton, closeButton)
                .filter { it.parent === this }
                .map { button ->
                    val bounds = Rect()
                    button.getHitRect(bounds)
                    bounds.inset(
                        -((48.dp - bounds.width() + 1) / 2).coerceAtLeast(0),
                        -((48.dp - bounds.height() + 1) / 2).coerceAtLeast(0)
                    )
                    button to bounds
                }
            updateButtonTouchDelegate()
        }

        private fun updateButtonTouchDelegate() {
            if (isTouchActive || buttonTouchBounds == pendingButtonTouchBounds) return
            buttonTouchBounds = pendingButtonTouchBounds
            val delegates = buttonTouchBounds.map { (button, bounds) ->
                Triple(button, bounds, TouchDelegate(bounds, button))
            }
            touchDelegate = object : TouchDelegate(Rect(), backButton) {
                override fun onTouchEvent(event: MotionEvent): Boolean {
                    val action = event.actionMasked
                    if (action == MotionEvent.ACTION_DOWN) isTouchActive = true
                    val handled = delegates.any { (button, _, delegate) ->
                        button.parent != null && button.isVisible && button.isEnabled &&
                            delegate.onTouchEvent(event)
                    }
                    if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL ||
                        (action == MotionEvent.ACTION_DOWN && !handled)
                    ) {
                        isTouchActive = false
                        updateButtonTouchDelegate()
                    }
                    return handled
                }

                @RequiresApi(Build.VERSION_CODES.Q)
                override fun onTouchExplorationHoverEvent(event: MotionEvent): Boolean {
                    val target = when (event.actionMasked) {
                        MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_HOVER_MOVE ->
                            delegates.firstOrNull { (button, bounds, _) ->
                                button.parent != null && button.isVisible && button.isEnabled &&
                                    bounds.contains(event.x.toInt(), event.y.toInt())
                            }?.third

                        MotionEvent.ACTION_HOVER_EXIT -> null

                        else -> return false
                    }
                    var handled = false
                    if (hoveredDelegate !== target) {
                        hoveredDelegate?.let {
                            handled = dispatchHoverEvent(it, event, MotionEvent.ACTION_HOVER_EXIT)
                        }
                        hoveredDelegate = target
                        if (target != null && event.actionMasked == MotionEvent.ACTION_HOVER_MOVE) {
                            handled = dispatchHoverEvent(
                                target,
                                event,
                                MotionEvent.ACTION_HOVER_ENTER
                            ) || handled
                        }
                    }
                    return target?.let { dispatchHoverEvent(it, event, event.action) || handled }
                        ?: handled
                }

                @RequiresApi(Build.VERSION_CODES.Q)
                private fun dispatchHoverEvent(
                    delegate: TouchDelegate,
                    event: MotionEvent,
                    action: Int
                ): Boolean {
                    val delegateEvent = MotionEvent.obtain(event)
                    delegateEvent.action = action
                    return try {
                        delegate.onTouchExplorationHoverEvent(delegateEvent)
                    } finally {
                        delegateEvent.recycle()
                    }
                }

                @RequiresApi(Build.VERSION_CODES.Q)
                override fun getTouchDelegateInfo(): AccessibilityNodeInfo.TouchDelegateInfo =
                    AccessibilityNodeInfo.TouchDelegateInfo(
                        delegates.associate { (button, bounds, _) -> Region(bounds) to button }
                    )
            }
        }
    }.apply {
        minHeight = calculatedMinHeight
        addView(backButton, ViewGroup.LayoutParams(40.dp, 40.dp))
        addView(titleLinearLayout, LayoutParams(0, WRAP_CONTENT))

        setConstraints {
            toTopPx(titleLinearLayout, topOffset + contentMarginTop)
            toBottom(titleLinearLayout)
            toStartPx(
                titleLinearLayout,
                viewController.systemBarStartInset + viewController.additionalTabletPadding +
                    titleStartPadding
            )
            toEndPx(titleLinearLayout, viewController.systemBarEndInset + 20.dp)
            toTopPx(backButton, topOffset + contentMarginTop)
            toBottom(backButton)
            toStartPx(
                backButton,
                viewController.systemBarStartInset + viewController.additionalTabletPadding + 8.dp
            )
        }
    }

    override fun setupViews() {
        super.setupViews()

        minHeight = calculatedMinHeight

        addView(contentView)
        collapsedSheetHandle?.let { handle ->
            addView(handle, LayoutParams(32.dp, 4.dp))
            setConstraints {
                toTop(handle, 16f)
                toCenterX(handle)
            }
            updateCollapsedSheetPresentation()
        }
        setConstraints {
            toCenterX(contentView)
            toTop(contentView)
            toBottom(contentView)
        }
        setOnClickListener {
            navigationController.viewControllers.last().scrollToTop()
        }

        updateTheme()
    }

    override fun updateTheme() {
        titleLabel.setTextColor(WColor.PrimaryText.color)
        subtitleLabel.setTextColor(WColor.SecondaryText.color)
        collapsedSheetHandle?.setBackgroundColor(WColor.SecondaryText.color, 2f.dp)
    }

    fun insetsUpdated() {
        updateCollapsedSheetPresentation()
        val headerHeight = calculatedMinHeight
        if (showsCollapsedSheetHeader) contentView.minHeight = headerHeight
        minHeight = headerHeight + bottomViewHeight
        if (layoutParams != null && layoutParams.height != minHeight) {
            layoutParams = layoutParams.apply { height = minHeight }
        }
        val startInset = viewController.systemBarStartInset
        val endInset = viewController.systemBarEndInset
        contentView.setConstraints {
            toTopPx(titleLinearLayout, topOffset + contentMarginTop)
            toTopPx(backButton, topOffset + contentMarginTop)
            if (closeButton.parent != null) toTopPx(closeButton, topOffset)
            leadingView?.let { toTopPx(it, topOffset + contentMarginTop) }
            trailingView?.let { toTopPx(it, topOffset + contentMarginTop) }

            toStartPx(backButton, startInset + viewController.additionalTabletPadding + 8.dp)
            leadingView?.let {
                toStartPx(it, startInset + viewController.additionalTabletPadding + 8.dp)
            }
            if (titleGravity == Gravity.CENTER) {
                toCenterXPx(titleLinearLayout, centeredTitleMargin)
            } else if (leadingView == null) {
                toStartPx(
                    titleLinearLayout,
                    startInset + viewController.additionalTabletPadding +
                        titleStartPadding
                )
            }
            if (closeButton.parent != null) {
                toEndPx(closeButton, closeButtonEndMarginPx)
            } else if (trailingView == null && titleGravity != Gravity.CENTER) {
                toEndPx(titleLinearLayout, endInset + 20.dp)
            }
            trailingView?.let {
                if (closeButton.parent != null) {
                    endToStart(it, closeButton, 8f)
                } else {
                    toEndPx(it, endInset + 8.dp)
                }
            }
        }
    }

    private var oldTitle: String? = null

    fun setTitleContentVisible(visible: Boolean) {
        titleLinearLayout.isVisible = visible
    }

    fun setTitle(title: String, animated: Boolean) {
        if (oldTitle == title) return
        if (animated) {
            if (oldTitle.isNullOrEmpty()) {
                titleLabel.alpha = 0f
                titleLabel.fadeIn(AnimationConstants.VERY_QUICK_ANIMATION)
                titleLabel.text = title
            } else {
                titleLabel.fadeOut(AnimationConstants.VERY_QUICK_ANIMATION) {
                    titleLabel.fadeIn(AnimationConstants.VERY_QUICK_ANIMATION)
                    titleLabel.text = title
                }
            }
        } else {
            titleLabel.text = title
        }
        oldTitle = title
    }

    private var oldTitleView: View? = null
    fun setCenteredTitleView(titleView: View, animated: Boolean) {
        val container = (titleView.parent as? CenteredTitleContainer)
            ?.takeIf { it.navigationBar === this }
            ?: CenteredTitleContainer(this, titleView)
        setTitleView(container, animated)
    }

    fun setTitleView(titleView: View?, animated: Boolean) {
        if (oldTitleView == titleView) return

        val showNewView = {
            if (titleView != null) {
                titleLabel.visibility = GONE
                titleLinearLayout.addView(
                    titleView,
                    0,
                    LayoutParams(MATCH_PARENT, WRAP_CONTENT)
                )
                if (animated) {
                    titleView.alpha = 0f
                    titleView.fadeIn(AnimationConstants.VERY_QUICK_ANIMATION)
                }
            } else {
                titleLabel.visibility = VISIBLE
                if (animated) {
                    titleLabel.alpha = 0f
                    titleLabel.fadeIn(AnimationConstants.VERY_QUICK_ANIMATION)
                }
            }
            oldTitleView = titleView
        }

        oldTitleView?.let { oldView ->
            if (animated) {
                oldView.fadeOut(AnimationConstants.VERY_QUICK_ANIMATION) {
                    titleLinearLayout.removeView(oldView)
                    showNewView()
                }
            } else {
                titleLinearLayout.removeView(oldView)
                showNewView()
            }
        } ?: run {
            if (animated && titleLabel.isVisible && titleView != null) {
                titleLabel.fadeOut(AnimationConstants.VERY_QUICK_ANIMATION) {
                    showNewView()
                }
            } else {
                showNewView()
            }
        }
    }

    private class CenteredTitleContainer(val navigationBar: WNavigationBar, titleView: View) :
        FrameLayout(navigationBar.context) {
        private val ownLocation = IntArray(2)
        private val navigationBarLocation = IntArray(2)

        init {
            addView(titleView, LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.CENTER))
        }

        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            super.onLayout(changed, l, t, r, b)
            getLocationInWindow(ownLocation)
            navigationBar.getLocationInWindow(navigationBarLocation)
            val preferredOffset = navigationBarLocation[0] + navigationBar.width / 2f -
                ownLocation[0] - width / 2f
            val titleView = getChildAt(0)
            val maximumOffset = ((width - titleView.width) / 2f).coerceAtLeast(0f)
            titleView.translationX = preferredOffset.coerceIn(-maximumOffset, maximumOffset)
        }
    }

    private var oldSubtitle: String? = null
    fun setSubtitle(subtitle: String?, animated: Boolean) {
        if (oldSubtitle == subtitle) return
        if (animated) {
            when {
                subtitle.isNullOrEmpty() -> {
                    subtitleLabel.fadeOut(AnimationConstants.VERY_QUICK_ANIMATION) {
                        subtitleLabel.visibility = GONE
                        subtitleLabel.text = null
                        subtitleLabel.alpha = 1f
                    }
                }

                oldSubtitle.isNullOrEmpty() -> {
                    subtitleLabel.visibility = VISIBLE
                    subtitleLabel.alpha = 0f
                    subtitleLabel.fadeIn(AnimationConstants.VERY_QUICK_ANIMATION)
                    subtitleLabel.text = subtitle
                }

                else -> {
                    subtitleLabel.fadeOut(AnimationConstants.VERY_QUICK_ANIMATION) {
                        subtitleLabel.fadeIn(AnimationConstants.VERY_QUICK_ANIMATION)
                        subtitleLabel.text = subtitle
                    }
                }
            }
        } else {
            subtitleLabel.visibility = if (subtitle.isNullOrEmpty()) GONE else VISIBLE
            subtitleLabel.text = subtitle
        }
        updateSubtitleVerticalOffset()
        oldSubtitle = subtitle
    }

    fun addCloseButton(
        trailingMarginDp: Float? = null,
        onClose: () -> Unit = {
            navigationController.window.dismissLastNav()
        }
    ): Boolean {
        if (closeButton.parent != null || trailingView != null) return false

        contentView.addView(closeButton, LayoutParams(40.dp, 40.dp))
        closeButton.setOnClickListener {
            onClose()
        }
        closeButtonTrailingMarginDp = trailingMarginDp
        contentView.setConstraints {
            toTopPx(closeButton, topOffset)
            toBottom(closeButton)
            toEndPx(closeButton, closeButtonEndMarginPx)
            if (titleGravity != Gravity.CENTER) {
                endToStart(titleLinearLayout, closeButton, 4f)
            }
        }
        return true
    }

    private var closeButtonTrailingMarginDp: Float? = null
    private val closeButtonEndMarginPx: Int
        get() = viewController.systemBarEndInset +
            (closeButtonTrailingMarginDp ?: 8f).dp.roundToInt()

    fun removeCloseButton() {
        if (closeButton.parent == null) return
        contentView.removeView(closeButton)
        insetsUpdated()
    }

    private var leadingView: View? = null
    fun addLeadingView(
        leadingView: View,
        layoutParams: LayoutParams = LayoutParams(WRAP_CONTENT, WRAP_CONTENT)
    ) {
        this.leadingView = leadingView
        contentView.addView(leadingView, layoutParams)

        contentView.setConstraints {
            toTopPx(leadingView, topOffset + contentMarginTop)
            toBottom(leadingView)
            toStartPx(
                leadingView,
                viewController.systemBarStartInset + viewController.additionalTabletPadding + 8.dp
            )
            if (titleGravity != Gravity.CENTER) {
                startToEnd(titleLinearLayout, leadingView, 4f)
            }
        }
    }

    private var trailingView: View? = null
    fun addTrailingView(
        trailingView: View,
        layoutParams: LayoutParams = LayoutParams(WRAP_CONTENT, WRAP_CONTENT)
    ) {
        this.trailingView = trailingView
        contentView.addView(trailingView, layoutParams)

        contentView.setConstraints {
            toTopPx(trailingView, topOffset + contentMarginTop)
            toBottom(trailingView)
            if (closeButton.parent != null) {
                endToStart(trailingView, closeButton, 8f)
            } else {
                toEndPx(trailingView, viewController.systemBarEndInset + 8.dp)
            }
            if (titleGravity != Gravity.CENTER) {
                endToStart(titleLinearLayout, trailingView, 4f)
            }
        }
    }

    private var bottomViewHeight = 0
    fun addBottomView(bottomView: View, bottomViewHeight: Int) {
        this.bottomViewHeight = bottomViewHeight
        val newHeight = calculatedMinHeight + bottomViewHeight
        minHeight = newHeight
        layoutParams = layoutParams.apply {
            height = minHeight
        }
        contentView.clipToPadding = false
        contentView.setPadding(0, 0, 0, bottomViewHeight)
        contentView.addView(bottomView, LayoutParams(MATCH_PARENT, bottomViewHeight))
        contentView.setConstraints {
            toCenterX(bottomView)
            toBottomPx(bottomView, -bottomViewHeight)
        }
    }

    /**
     * Keeps a centered title clear of the back, close, leading and trailing views; otherwise it may
     * run under them. Measured after layout, with the same margin on both sides.
     */
    var keepsCenteredTitleClearOfSideViews = false
        set(value) {
            if (field == value) return
            field = value
            if (value) {
                contentView.addOnLayoutChangeListener(sideViewsLayoutListener)
            } else {
                contentView.removeOnLayoutChangeListener(sideViewsLayoutListener)
                sideViewsMargin = 0
            }
        }

    private var sideViewsMargin = 0

    private val centeredTitleMargin: Int
        get() = max((if (backButton.isVisible) 64 else 24).dp, sideViewsMargin)

    private val sideViewsLayoutListener = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
        val width = contentView.width
        if (width == 0) return@OnLayoutChangeListener
        val occupied = listOfNotNull(backButton, leadingView, trailingView, closeButton)
            .filter { it.parent === contentView && it.isVisible && it.width > 0 }
            .maxOfOrNull {
                val left = it.left + it.translationX
                val right = it.right + it.translationX
                if (left + right < width) right else width - left
            }
        val margin = occupied?.let { it.roundToInt() + 4.dp } ?: 0
        if (margin == sideViewsMargin) return@OnLayoutChangeListener
        sideViewsMargin = margin
        contentView.post {
            if (titleGravity == Gravity.CENTER) {
                contentView.setConstraints { toCenterXPx(titleLinearLayout, centeredTitleMargin) }
            }
        }
    }

    private var titleGravity: Int = Gravity.START
    fun setTitleGravity(gravity: Int) {
        titleGravity = gravity
        titleLabel.gravity = gravity
        subtitleLabel.gravity = gravity
        contentView.setConstraints {
            if (gravity == Gravity.CENTER) {
                toCenterXPx(titleLinearLayout, centeredTitleMargin)
            } else {
                toStartPx(
                    titleLinearLayout,
                    viewController.systemBarStartInset + viewController.additionalTabletPadding +
                        if (keepsContentVisibleWhenCollapsed) {
                            titleStartPadding
                        } else if (backButton.isVisible) {
                            64.dp
                        } else {
                            24.dp
                        }
                )
                toEndPx(titleLinearLayout, viewController.systemBarEndInset + 20.dp)
            }
        }
    }

    fun fadeOutActions() {
        if (!backButton.isGone) {
            backButton.isEnabled = false
            backButton.fadeOut {
                backButton.visibility = INVISIBLE
            }
        }
        trailingView?.fadeOut()
    }

    fun fadeInActions() {
        if (!backButton.isGone) {
            backButton.isEnabled = true
            backButton.visibility = VISIBLE
            backButton.fadeIn()
        }
        trailingView?.fadeIn()
    }

    var expansionValue: Float = 0f
        set(value) {
            val previousTopOffset = if (keepsContentVisibleWhenCollapsed) topOffset else null
            field = value
            val normalizedValue = (value - 0.8f) * 5
            translationZ = if (value < 1f && !keepsContentVisibleWhenCollapsed) -1f else 0f
            contentView.alpha = if (keepsContentVisibleWhenCollapsed) 1f else normalizedValue
            if (previousTopOffset != null && previousTopOffset != topOffset) {
                insetsUpdated()
            } else {
                updateCollapsedSheetPresentation()
            }
        }

    private fun updateCollapsedSheetPresentation() {
        val handle = collapsedSheetHandle ?: return
        val collapseProgress = if (keepsContentVisibleWhenCollapsed) 1f - expansionValue else 0f
        contentView.translationY = 4f.dp * collapseProgress
        handle.isVisible = collapseProgress > 0f
        handle.alpha = collapseProgress
    }

    var currentTint: WColor? = null
    private var currentTintColor: Int? = null
    private val currentTintColorValue: Int
        get() = currentTintColor ?: currentTint?.color ?: WColor.SecondaryText.color

    fun setTint(color: WColor, animated: Boolean) {
        if (!animated) {
            backButton.updateColors(color)
            (trailingView as? WImageButton)?.updateColors(color)
            currentTint = color
            currentTintColor = color.color
            return
        }
        backButton.drawable?.animateTintColor(
            currentTintColorValue,
            color.color
        )
        (trailingView as? WImageButton)?.drawable?.animateTintColor(
            currentTintColorValue,
            color.color
        )
        currentTint = color
        currentTintColor = color.color
    }

    fun setTintColor(color: Int, animated: Boolean) {
        if (!animated) {
            backButton.updateTintColor(color)
            (trailingView as? WImageButton)?.updateTintColor(color)
        } else {
            backButton.drawable?.animateTintColor(currentTintColorValue, color)
            (trailingView as? WImageButton)?.drawable?.animateTintColor(
                currentTintColorValue,
                color
            )
        }
        currentTint = null
        currentTintColor = color
    }

    fun setOnBackPressed(onBackPressed: OnClickListener) {
        backButton.setOnClickListener(onBackPressed)
    }
}
