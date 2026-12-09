package io.mywallet.app_air.uicomponents.base

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.graphics.Canvas
import android.graphics.Color
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import androidx.coordinatorlayout.widget.CoordinatorLayout
import androidx.core.animation.doOnEnd
import androidx.core.graphics.Insets
import androidx.core.view.isGone
import androidx.core.view.updateLayoutParams
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.drawable.TabletEdgeFadeDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.glass.GlassCaptureHost
import io.mywallet.app_air.uicomponents.helpers.PopupHelpers
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.hideKeyboard
import io.mywallet.app_air.uicomponents.widgets.lockView
import io.mywallet.app_air.uicomponents.widgets.material.bottomSheetBehavior.BottomSheetBehavior
import io.mywallet.app_air.uicomponents.widgets.material.bottomSheetBehavior.BottomSheetBehavior.BottomSheetCallback
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.WInterpolator
import java.lang.ref.WeakReference
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

@SuppressLint("ViewConstructor", "ClickableViewAccessibility")
open class WNavigationController(
    val window: WWindow,
    val presentationConfig: PresentationConfig = PresentationConfig()
) : CoordinatorLayout(window),
    WThemedView,
    GlassCaptureHost {

    override fun glassDrawChild(canvas: Canvas, child: View, drawingTime: Long): Boolean =
        drawChild(canvas, child, drawingTime)
    enum class PresentationStyle {
        // Covers the whole screen; screens beneath are detached while shown.
        ForceFullScreen,

        // Floating window on Tablets
        PreferredFullScreen,

        // Slides up from the bottom over a dimmed backdrop, sized to its content.
        BottomSheet,

        // Partial cover kept above a still-live screen (no dim, not a sheet, doesn't detach below).
        Overlay
    }

    data class PresentationConfig(
        val style: PresentationStyle = PresentationStyle.ForceFullScreen,
        val aboveKeyboard: Boolean = false,
        val floatingSheetInset: Int = 0
    ) {
        companion object {
            val PreferredFullScreen = PresentationConfig(PresentationStyle.PreferredFullScreen)
        }
    }

    // On wide (tablet) layout, BottomSheet and PreferredFullScreen are shown as a centered floating
    // window above the previous screens instead of a sheet / full screen. The exception is a window
    // too short for a centered window, where they fall back to full screen (see isShortWideWindow).
    private val isWideLayout: Boolean get() = window.isWideLayout
    val isShortWideWindow: Boolean
        get() {
            if (!isWideLayout) return false
            val windowHeight = window.windowView.height
            return windowHeight in 1..<WWindow.CENTERED_WINDOW_MIN_HEIGHT_DP.dp
        }

    open val centeredWindowWidth: Int? = null

    // Content height for a centered window of the given width; null keeps the default height.
    fun centeredWindowHeight(width: Int): Int? {
        val view = viewControllers.firstOrNull()
            ?.takeIf { it.wrapsContentInCenteredWindow }
            ?.view?.takeIf { it.configured }
            ?: return null
        view.measure(
            MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
        )
        return view.measuredHeight
    }

    // A centered window shorter than this falls back to full screen.
    open val centeredWindowMinHeight: Int? = null

    open val isCenteredWindow: Boolean
        get() {
            if (!isWideLayout) return false
            if (isShortWideWindow) return false
            val minHeight = centeredWindowMinHeight
            if (minHeight != null && window.windowView.height > 0 &&
                window.centeredWindowHeight < minHeight
            ) {
                return false
            }
            return presentationConfig.style == PresentationStyle.BottomSheet ||
                presentationConfig.style == PresentationStyle.PreferredFullScreen
        }

    // Effective presentation flags (resolve PresentationStyle against the current layout).
    // A centered window keeps the previous screen mounted behind it (not over-full-screen) and is
    // not a bottom sheet.
    val overFullScreen: Boolean
        get() = !isCenteredWindow && (
            presentationConfig.style == PresentationStyle.ForceFullScreen ||
                presentationConfig.style == PresentationStyle.PreferredFullScreen ||
                (isShortWideWindow && presentationConfig.style == PresentationStyle.BottomSheet)
            )
    val isBottomSheet: Boolean
        get() = !isCenteredWindow && !isShortWideWindow &&
            presentationConfig.style == PresentationStyle.BottomSheet

    val floatingSheetInset: Int
        get() = if (isBottomSheet) presentationConfig.floatingSheetInset else 0

    val floatingSheetBottomGap: Int
        get() {
            val inset = floatingSheetInset
            return if (inset > 0) inset + (window.systemBars?.bottom ?: 0) else 0
        }

    init {
        id = generateViewId()
    }

    var tabBarController: ITabsVC? = null
    var searchOverlayHost: ISearchOverlayHost? = null
    var additionalRootTopInset: Int = 0
        set(value) {
            if (field == value) return
            field = value
            viewControllers.firstOrNull()?.refreshRootTopOverlayMode()
            insetsUpdated()
        }

    // Room the root screen keeps above the bottom bar for what floats over it, such as Home's banners
    var additionalRootBottomInset: Int = 0
        set(value) {
            if (field == value) return
            field = value
            insetsUpdated()
        }

    // The root keeps the room while it shows, also under a screen that leaves it
    private val rootBottomInset: Int
        get() = if (viewControllers.size == 1 ||
            viewControllers.firstOrNull()?.isDisappeared == false
        ) {
            additionalRootBottomInset
        } else {
            0
        }
    private var keyboardAnimationInProgress = false

    var viewControllers: ArrayList<WViewController> = arrayListOf()
    private val darkView: WView by lazy {
        val v = WView(context)
        if (tabBarController != null) {
            v.background = TabletEdgeFadeDrawable()
        } else {
            v.setBackgroundColor(Color.BLACK)
        }
        // block touches on dark overlay
        v.setOnTouchListener { _, _ ->
            overFullScreen
        }
        v
    }
    private val touchBlockerView: View = View(context).apply {
        isClickable = true
        isFocusable = true
        setOnTouchListener { _, _ -> true }
        isGone = true
        translationZ = Float.MAX_VALUE
    }

    init {
        addView(touchBlockerView, LayoutParams(MATCH_PARENT, MATCH_PARENT))
    }

    private var configured = false
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (configured) {
            isDismissed = false
            return
        }
        configured = true
        setupViews()
    }

    var isDismissed = false
    fun willBeDismissed() {
        viewWillDisappear()
        lockView()
        hideKeyboard()
        isDismissed = true
    }

    fun setupViews() {
        if (viewControllers.isNotEmpty()) viewControllers.last().view.bringToFront()
        insetsUpdated()
    }

    fun getSystemBars(): Insets {
        if (isCenteredWindow) return Insets.of(0, 0, 0, 0)
        val floatingInset = floatingSheetInset
        return Insets.of(
            ((window.systemBars?.left ?: 0) - floatingInset).coerceAtLeast(0),
            (window.systemBars?.top ?: 0) +
                if (viewControllers.size == 1) additionalRootTopInset else 0,
            ((window.systemBars?.right ?: 0) - floatingInset).coerceAtLeast(0),
            max(
                (searchOverlayHost ?: tabBarController)?.getBottomNavigationHeight()
                    ?: if (floatingInset > 0) 0 else (window.systemBars?.bottom ?: 0),
                window.minimizedBrowserInset(this)
            ) + rootBottomInset
        )
    }

    /**
     * The system bars [viewController] lays out under. A root that keeps its inset when covered keeps
     * [additionalRootTopInset] while screens are pushed over it, so it stays still under them.
     */
    fun getSystemBars(viewController: WViewController): Insets {
        val bars = getSystemBars()
        val isCoveredRoot = viewControllers.size > 1 && viewControllers.first() === viewController
        if (!isCoveredRoot || !viewController.shouldKeepRootInsetWhenCovered) return bars
        return Insets.of(bars.left, bars.top + additionalRootTopInset, bars.right, bars.bottom)
    }

    internal fun usesRootTopGradient(viewController: WViewController): Boolean =
        additionalRootTopInset > 0 && viewControllers.firstOrNull() === viewController

    fun refreshRootTopOverlay() {
        viewControllers.firstOrNull()?.refreshRootTopOverlayMode()
    }

    val bottomInset: Int
        get() {
            if (isCenteredWindow) return 0
            val baseInset = max(
                (searchOverlayHost ?: tabBarController)?.getBottomNavigationHeight()
                    ?: if (floatingSheetInset > 0) 0 else (window.systemBars?.bottom ?: 0),
                window.minimizedBrowserInset(this)
            )
            val gradientInset =
                if (baseInset > 0 && WGlobalStorage.isGradientNavigationBarActive()) {
                    ViewConstants.ADDITIONAL_GRADIENT_HEIGHT.dp.roundToInt()
                } else {
                    0
                }
            return gradientInset + baseInset + rootBottomInset
        }

    val imeInsetBottom: Int
        get() {
            val imeBottom = window.imeInsets?.bottom ?: 0
            if (!isCenteredWindow || imeBottom <= 0) return imeBottom
            val windowHeight = window.windowView.height
            if (windowHeight <= 0) return imeBottom
            val gapBelowWindow = windowHeight - (y.toInt() + height)
            return (window.systemBars?.bottom ?: 0) + max(0, imeBottom - gapBelowWindow)
        }

    fun insetsUpdated() {
        viewControllers.lastOrNull()?.apply {
            if (isViewConfigured) insetsUpdated()
            if (isDisappeared && viewControllers.size > 1) {
                viewControllers[viewControllers.size - 2].let {
                    if (it.isViewConfigured) it.insetsUpdated()
                }
            }
        }
        updateHalfExpandedRatio()
        handleAboveKeyboardVisibility()
    }

    var prevBottomMargin = 0
    private fun handleAboveKeyboardVisibility() {
        if (!presentationConfig.aboveKeyboard) return
        val imeBottom = window.imeInsets?.bottom ?: 0
        val keyboardHeight = if (isCenteredWindow) {
            val windowHeight = window.windowView.height
            if (windowHeight <= 0 || imeBottom <= 0) {
                0
            } else {
                val windowBottom = top + height
                val keyboardTop = windowHeight - imeBottom
                windowBottom - keyboardTop
            }
        } else {
            imeBottom - getSystemBars().bottom
        }
        val newBottomMargin = max(keyboardHeight, 0)
        val diff = newBottomMargin - prevBottomMargin
        if (diff != 0) {
            prevBottomMargin = newBottomMargin
            keyboardAnimationInProgress = true
            val startY = translationY
            val endY = startY - diff.toFloat()
            val animator = ValueAnimator.ofFloat(startY, endY)
            animator.duration = AnimationConstants.VERY_VERY_QUICK_ANIMATION

            animator.addUpdateListener { valueAnimator ->
                val currentY = valueAnimator.animatedValue as Float
                translationY = currentY
                viewControllers.lastOrNull()?.keyboardAnimationFrameRendered()
            }

            animator.doOnEnd {
                keyboardAnimationInProgress = false
            }

            animator.start()
        }
    }

    fun onBottomSheetHeightChanged() {
        if (!isBottomSheet || isBottomSheetHeightAnimating || layoutParams == null) {
            return
        }
        val topVC = viewControllers.lastOrNull() ?: return
        val newNavHeight = topVC.getModalHalfExpandedHeight() ?: return
        val windowHeight = window.windowView.height.takeIf { it > 0 } ?: return
        updateLayoutParams { height = newNavHeight }
        this.y = (windowHeight - newNavHeight - floatingSheetBottomGap).toFloat()
        topVC.view.requestLayout()
    }

    // Re-establish the resting bottom-sheet layout + behaviour. Used when a centered window becomes a
    // bottom sheet on a layout change (rotation tablet->phone): the nav still has the centered
    // window's fixed width / no behaviour, so reset to full width and re-attach BottomSheetBehavior.
    fun applyBottomSheetLayout() {
        val topVC = viewControllers.lastOrNull() ?: return
        val windowHeight = window.windowView.height.takeIf { it > 0 } ?: return
        val floatingInset = floatingSheetInset
        translationX = 0f
        x = floatingInset.toFloat()
        val shouldPresentFullScreen = topVC.isExpandable
        val navHeight = if (shouldPresentFullScreen) {
            MATCH_PARENT
        } else {
            (topVC.getModalHalfExpandedHeight() ?: layoutParams?.height ?: MATCH_PARENT)
        }
        updateLayoutParams {
            width = floatingSheetWidth(window.windowView.width)
            height = navHeight
        }
        y = if (navHeight == MATCH_PARENT) {
            0f
        } else {
            (windowHeight - navHeight - floatingSheetBottomGap).toFloat()
        }
        setupBottomSheetBehaviour(topVC, restoreExpanded = true)
    }

    fun floatingSheetWidth(windowWidth: Int): Int {
        val floatingInset = floatingSheetInset
        return if (floatingInset > 0 && windowWidth > 0) {
            windowWidth - 2 * floatingInset
        } else {
            MATCH_PARENT
        }
    }

    // Set root view controller right after init
    fun setRoot(viewController: WViewController) {
        if (viewControllers.isNotEmpty()) return
        viewController.navigationController = this
        addViewController(viewController)
        viewController.refreshRootTopOverlayMode()
        addView(viewController.view, LayoutParams(MATCH_PARENT, MATCH_PARENT))
        if (isBottomSheet) {
            // Presented as modal. Should setup bottom sheet behaviour.
            if (viewController.isExpandable) {
                viewController.view.post {
                    setupBottomSheetBehaviour(viewController)
                }
            } else {
                setupBottomSheetBehaviour(viewController)
            }
        }
    }

    /**
     * Replace the single root view controller in place, destroying the previous stack. Intended
     * for swapping tab-container view controllers (e.g. phone <-> tablet tabs) that own their own content
     * and don't rely on this nav's back stack.
     */
    fun replaceRoot(viewController: WViewController) {
        viewControllers.forEach {
            it.viewWillDisappear()
            if (it.view.parent == this) removeView(it.view)
            it.onDestroy()
        }
        viewControllers.clear()
        setRoot(viewController)
        if (!isDisappeared) {
            viewController.viewWillAppear()
            viewController.viewDidAppear()
        }
    }

    var isDisappeared = true
        private set

    fun viewWillAppear() {
        Logger.d(Logger.LogTag.SCREEN, "NavWillAppear: hash=${hashCode()}")
        if (isDisappeared) {
            isDisappeared = false
            unblockTouches()
        }
        viewControllers.lastOrNull()?.viewWillAppear()
    }

    fun viewWillDisappear() {
        Logger.d(Logger.LogTag.SCREEN, "NavWillDisappear: hash=${hashCode()}")
        isDisappeared = true
        viewControllers.lastOrNull()?.viewWillDisappear()
    }

    fun viewDidAppear() {
        viewControllers.lastOrNull()?.apply {
            if (isDisappeared) viewWillAppear()
            viewDidAppear()
        }
    }

    fun viewDidEnterForeground() {
        viewControllers.lastOrNull()?.viewDidEnterForeground()
    }

    override fun updateTheme() {
        viewControllers.forEach {
            it.notifyThemeChanged()
        }
    }

    // Called whenever we want to add a view controller to the stack and present it
    private var isTransitionAnimating = false
    private var isBottomSheetHeightAnimating = false
    fun push(
        viewController: WViewController,
        animated: Boolean = true,
        onCompletion: (() -> Unit)? = null
    ) {
        val hidingVC = viewControllers.lastOrNull() ?: return
        PopupHelpers.dismissAllPopups()
        hidingVC.apply {
            isEnabled = false
        }
        hidingVC.viewWillDisappear()
        viewController.navigationController = this
        addViewController(viewController)
        addView(viewController.view, LayoutParams(MATCH_PARENT, MATCH_PARENT))
        var pendingHeightAnimation: ValueAnimator? = null
        if (isBottomSheet) {
            if (hidingVC.isExpandable) {
                throw Exception("Pushing on an expandable bottom-sheet is not supported.")
            }
            if (viewController.isExpandable) {
                throw Exception("Pushing expandable bottom-sheet is not supported.")
            }
            if (viewController.getModalHalfExpandedHeight() == null) {
                throw Exception("Pushing expandable bottom-sheet is not supported.")
            }
            // Presented as modal. Should setup bottom sheet behaviour.
            viewController.getModalHalfExpandedHeight()?.let { newVCHeight ->
                val hidingVCHeight =
                    hidingVC.getModalHalfExpandedHeight() ?: hidingVC.view.measuredHeight
                val startTranslationY = translationY
                if (!WGlobalStorage.getAreAnimationsActive()) {
                    translationY = startTranslationY + (hidingVCHeight - newVCHeight)
                    updateLayoutParams { height = newVCHeight }
                    setupBottomSheetBehaviour(viewController)
                } else {
                    isBottomSheetHeightAnimating = true
                    pendingHeightAnimation = ValueAnimator.ofFloat(0f, 1f).apply {
                        duration = AnimationConstants.NAV_PUSH
                        interpolator = WInterpolator.emphasized
                        addUpdateListener { animator ->
                            val fraction = animator.animatedValue as Float
                            val heightDelta = newVCHeight - hidingVCHeight
                            val currentHeight =
                                (hidingVCHeight + heightDelta * fraction).roundToInt()
                            updateLayoutParams { height = currentHeight }
                            translationY = startTranslationY + (hidingVCHeight - currentHeight)
                        }
                        doOnEnd {
                            isBottomSheetHeightAnimating = false
                            updateLayoutParams { height = newVCHeight }
                            setupBottomSheetBehaviour(viewController)
                            onBottomSheetHeightChanged()
                        }
                    }
                }
            }
        }
        viewController.viewWillAppear()
        fun onEnd() {
            removeView(hidingVC.view)
            hidingVC.view.visibility = GONE
            viewController.view.alpha = 1f
            onCompletion?.invoke()
            viewController.viewDidAppear()
        }
        if (animated && WGlobalStorage.getAreAnimationsActive()) {
            blockTouches()
            viewController.view.visibility = INVISIBLE
            viewController.view.alpha = 0f
            viewController.view.translationX = 48f * LocaleController.rtlMultiplier

            // Set before animate(), which can run the whole animation before the post below
            isTransitionAnimating = true
            WGlobalStorage.incDoNotSynchronize()
            var ended = false
            val animation = viewController.view.animate()
                .alpha(1f)
                .translationX(0f)
                .setDuration(AnimationConstants.NAV_PUSH)
                .setInterpolator(WInterpolator.emphasized)
                .setListener(object : AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: Animator) {
                        if (ended) return
                        ended = true
                        isTransitionAnimating = false
                        WGlobalStorage.decDoNotSynchronize()
                        unblockTouches()
                        onEnd()
                    }
                })
            viewController.view.post {
                viewController.view.y = 0f
                viewController.view.visibility = VISIBLE
                animation.start()
                pendingHeightAnimation?.start()
            }
        } else {
            onEnd()
        }
    }

    private fun stackUpdated() {
        tabBarController?.navStackUpdated(this)
        window.navigationStackChanged()
    }

    // Called whenever a view controller in going to be presented on the nav controller
    private fun addViewController(viewController: WViewController) {
        viewControllers.add(viewController)
        setupSwipeGestureOn(viewController)
        stackUpdated()
    }

    /**
     * Detach every view controller above the root WITHOUT destroying them, leaving only the root
     * shown. Returns the detached controllers (root-first order) so they can be re-adopted by
     * another navigation controller — used to keep full-screen pushes alive across a phone<->tablet
     * container swap. The caller is responsible for re-hosting or destroying the returned VCs.
     */
    fun detachAboveRoot(): List<WViewController> {
        if (viewControllers.size <= 1) return emptyList()
        val detached = viewControllers.drop(1).toList()
        detached.forEach {
            it.viewWillDisappear()
            if (it.view.parent == this) removeView(it.view)
            it.swipeTouchListener = null
        }
        val root = viewControllers.first()
        viewControllers = arrayListOf(root)
        root.view.visibility = VISIBLE
        if (!isDisappeared) root.viewWillAppear()
        return detached
    }

    /**
     * Detach the complete stack without destroying its view controllers so another navigation
     * controller can adopt it.
     */
    fun detachAll(): List<WViewController> {
        if (viewControllers.isEmpty()) return emptyList()
        val detached = viewControllers.toList()
        detached.forEach {
            it.viewWillDisappear()
            if (it.view.parent == this) removeView(it.view)
            it.swipeTouchListener = null
        }
        viewControllers.clear()
        return detached
    }

    /**
     * Re-host controllers previously obtained from [detachAboveRoot] on top of this nav's root,
     * preserving their order. No appearance animation: the last one ends up visible, the rest stay
     * in the back stack with their views detached (mirroring a settled push stack).
     */
    fun adoptAboveRoot(adopted: List<WViewController>) {
        if (adopted.isEmpty()) return
        val root = viewControllers.firstOrNull() ?: run {
            // Nothing to stack onto: adopt the first as the root instead of dropping the
            // whole list, which would strand detached, parentless view controllers.
            val adoptedRoot = adopted.first()
            val aboveRoot = adopted.drop(1)
            setRoot(adoptedRoot)
            if (aboveRoot.isEmpty()) {
                if (!isDisappeared) {
                    adoptedRoot.viewWillAppear()
                    adoptedRoot.viewDidAppear()
                }
            } else {
                adoptAboveRoot(aboveRoot)
            }
            return
        }
        root.viewWillDisappear()
        if (root.view.parent == this) removeView(root.view)
        adopted.forEachIndexed { index, vc ->
            vc.navigationController = this
            addViewController(vc)
            if (index == adopted.lastIndex) {
                addView(vc.view, LayoutParams(MATCH_PARENT, MATCH_PARENT))
                if (!isDisappeared) {
                    vc.viewWillAppear()
                    vc.insetsUpdated()
                    vc.viewDidAppear()
                }
            }
        }
    }

    // Detach any bottom-sheet behaviour (used when a sheet becomes a centered window / full screen).
    fun clearBottomSheetBehaviour() {
        (bottomSheetBehaviorHolder?.view?.layoutParams as? LayoutParams)?.behavior = null
        bottomSheetBehaviorHolder = null
    }

    // Setup bottom sheet behaviour
    private var bottomSheetBehaviorHolder: WViewController? = null
    private fun halfExpandedRatio(viewController: WViewController): Float? {
        val calcHalfExpandedHeight = viewController.getModalHalfExpandedHeight() ?: return null
        if (height == 0) return null
        val contentHeight = calcHalfExpandedHeight.toFloat() + getSystemBars().bottom
        return min(0.9f, contentHeight / height)
    }

    // The half-expanded height includes the bottom inset, which changes while the sheet is up, and the content, which
    // can change too.
    fun updateHalfExpandedRatio() {
        if (!isBottomSheet) return
        val viewController = bottomSheetBehaviorHolder ?: return
        if (!viewController.isExpandable) return
        val behavior = (viewController.view.layoutParams as? LayoutParams)?.behavior
            as? BottomSheetBehavior<*> ?: return
        val ratio = halfExpandedRatio(viewController) ?: return
        if (abs(ratio - behavior.halfExpandedRatio) < 0.0001f) return
        behavior.halfExpandedRatio = ratio
        if (behavior.state == BottomSheetBehavior.STATE_HALF_EXPANDED) {
            viewController.view.requestLayout()
        }
    }

    private fun setupBottomSheetBehaviour(
        viewController: WViewController,
        restoreExpanded: Boolean = false
    ) {
        val wasFullyExpanded = restoreExpanded && viewController.isModalFullyExpanded
        (bottomSheetBehaviorHolder?.view?.layoutParams as? LayoutParams)?.behavior = null
        bottomSheetBehaviorHolder = viewController
        (viewController.view.layoutParams as LayoutParams).behavior =
            BottomSheetBehavior<View>(context)
        val bottomSheetBehavior = BottomSheetBehavior.from<View>(viewController.view)
        // A floating sheet collapses past this nav, down to the window's bottom edge.
        val floatingGap = floatingSheetBottomGap
        bottomSheetBehavior.setBottomOverflow(floatingGap)
        val isExpandable = viewController.isExpandable
        if (isExpandable) {
            halfExpandedRatio(viewController)?.let { ratio ->
                bottomSheetBehavior.isFitToContents = false
                bottomSheetBehavior.halfExpandedRatio = ratio
                viewController.onModalSlide(0, 0f)
            }
        }
        bottomSheetBehavior.addBottomSheetCallback(object : BottomSheetCallback() {
            override fun onStateChanged(bottomSheet: View, newState: Int) {
                when (newState) {
                    BottomSheetBehavior.STATE_EXPANDED -> {}

                    BottomSheetBehavior.STATE_COLLAPSED -> {
                        window.dismissLastNav()
                    }

                    BottomSheetBehavior.STATE_DRAGGING -> {}

                    BottomSheetBehavior.STATE_SETTLING -> {}

                    BottomSheetBehavior.STATE_HIDDEN -> {}

                    else -> {}
                }
            }

            override fun onSlide(bottomSheet: View, slideOffset: Float) {
                if (isExpandable) {
                    val halfExpandedRatio = bottomSheetBehavior.halfExpandedRatio
                    window.activeOverlay?.alpha =
                        1 - ((halfExpandedRatio - slideOffset) / (1 - halfExpandedRatio))
                            .coerceIn(0f, 1f)
                    val offset = (slideOffset - halfExpandedRatio) * height
                    val progress = ((slideOffset - halfExpandedRatio) / (1 - halfExpandedRatio))
                        .coerceIn(0f, 1f)
                    viewController.onModalSlide(offset.roundToInt(), progress)
                } else {
                    window.activeOverlay?.alpha = slideOffset
                    viewController.onModalSlide(bottomSheet.top, slideOffset)
                }
            }
        })
        bottomSheetBehavior.setState(
            if (isExpandable && !wasFullyExpanded) {
                BottomSheetBehavior.STATE_HALF_EXPANDED
            } else {
                BottomSheetBehavior.STATE_EXPANDED
            }
        )
        if (wasFullyExpanded) {
            viewController.onModalSlide(0, 1f)
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupSwipeGestureOn(viewController: WViewController) {
        if (viewControllers.size < 2) return
        viewController.swipeTouchListener = SwipeTouchListener(
            WeakReference(viewController),
            WeakReference(this),
            WeakReference(viewControllers[viewControllers.size - 2].view),
            WeakReference(darkView)
        ) {
            // Dismissed
            val removingVC = viewControllers.lastOrNull()
            removeView(removingVC?.view)
            viewControllers.remove(removingVC)
            removingVC?.onDestroy()
            viewControllers.lastOrNull()?.view?.apply {
                isEnabled = true
                bringToFront()
                viewDidAppear()
            }
            stackUpdated()
        }
    }

    private val isKeyboardOpen: Boolean
        get() {
            return (window.imeInsets?.bottom ?: 0) > 0
        }

    fun pop(
        animated: Boolean = true,
        isBackPress: Boolean = false,
        onCompletion: (() -> Unit)? = null
    ) {
        if (viewControllers.lastOrNull()?.swipeTouchListener?.isPopInProgress == true) {
            // Pop is already in progress
            return
        }
        if (viewControllers.size == 1) {
            if (window.isAnimating) return
            if (tabBarController?.switchToFirstTab() == true) return
            window.dismissLastNav(
                onCompletion = onCompletion,
                minimizeIfNothingToDismiss = isBackPress
            )
            return
        }
        if (isBottomSheet && isKeyboardOpen) {
            hideKeyboard()
            return
        }
        if (viewControllers.size >= 2) {
            viewControllers[viewControllers.size - 2].apply {
                isEnabled = true
                viewWillAppear()
            }
        }
        if (viewControllers.lastOrNull()?.swipeTouchListener != null) {
            viewControllers.lastOrNull()?.swipeTouchListener?.triggerPop(
                animated,
                onCompletion = onCompletion
            )
            updateHeightOnPop()
        }
        // else ??
    }

    fun updateHeightOnPop() {
        if (isBottomSheet) {
            val topVC = viewControllers.lastOrNull() ?: return
            val prevVC = viewControllers.getOrNull(viewControllers.size - 2) ?: return
            val topVCHeight = topVC.getModalHalfExpandedHeight() ?: topVC.view.measuredHeight
            val prevVCHeight = prevVC.getModalHalfExpandedHeight() ?: prevVC.view.measuredHeight
            val startTranslationY = translationY
            if (!WGlobalStorage.getAreAnimationsActive()) {
                translationY = startTranslationY + (topVCHeight - prevVCHeight)
                updateLayoutParams { height = prevVCHeight }
                setupBottomSheetBehaviour(prevVC)
            } else {
                ValueAnimator.ofFloat(0f, 1f).apply {
                    duration = AnimationConstants.NAV_POP
                    interpolator = WInterpolator.emphasized
                    addUpdateListener { animator ->
                        val fraction = animator.animatedValue as Float
                        val currentHeight =
                            (topVCHeight + (prevVCHeight - topVCHeight) * fraction).roundToInt()
                        updateLayoutParams { height = currentHeight }
                        translationY = startTranslationY + (topVCHeight - currentHeight)
                    }
                    doOnEnd {
                        updateLayoutParams { height = prevVCHeight }
                        setupBottomSheetBehaviour(prevVC)
                    }
                    start()
                }
            }
        }
    }

    fun popToRoot(animated: Boolean = true, onCompletion: (() -> Unit)? = null) {
        if (viewControllers.size <= 1) {
            onCompletion?.invoke()
            return
        }
        removePrevViewControllers(keptFirstViewControllers = 1)
        pop(animated = animated, onCompletion = onCompletion)
    }

    fun removePrevViewControllerOnly() {
        if (viewControllers.size < 2) return
        val removingVC = viewControllers[viewControllers.size - 2]
        removingVC.viewWillDisappear()
        removeView(removingVC.view)
        removingVC.onDestroy()
        viewControllers.removeAt(viewControllers.size - 2)
        if (viewControllers.size >= 2) {
            viewControllers.lastOrNull()?.swipeTouchListener?.behindView =
                WeakReference(viewControllers[viewControllers.size - 2].view)
        } else {
            viewControllers.lastOrNull()?.swipeTouchListener = null
        }
    }

    fun removePrevViewControllers(keptFirstViewControllers: Int = 0) {
        for (i in keptFirstViewControllers..<viewControllers.size - 1) {
            val removingVC = viewControllers[i]
            removingVC.viewWillDisappear()
            removeView(removingVC.view)
            removingVC.onDestroy()
        }
        viewControllers =
            ArrayList(viewControllers.take(keptFirstViewControllers) + viewControllers.takeLast(1))
        if (keptFirstViewControllers > 0) {
            viewControllers[keptFirstViewControllers].swipeTouchListener?.behindView =
                WeakReference(viewControllers[keptFirstViewControllers - 1].view)
        }
        stackUpdated()
    }

    fun removeViewController(removingVC: WViewController) {
        if (viewControllers.lastOrNull() == removingVC) {
            pop()
        } else {
            removingVC.viewWillDisappear()
            if (removingVC.view.parent == this) removeView(removingVC.view)
            removingVC.onDestroy()
            val index = viewControllers.indexOf(removingVC)
            if (index > 0) {
                viewControllers.getOrNull(index + 1)?.swipeTouchListener?.behindView =
                    WeakReference(viewControllers[index - 1].view)
            }
            viewControllers.remove(removingVC)
            stackUpdated()
        }
    }

    // Return FALSE if consumed the back event.
    fun onBackPressed(): Boolean {
        if (isTransitionAnimating || keyboardAnimationInProgress) return false
        if (viewControllers.lastOrNull()?.view?.isEnabled == false) return false
        if (viewControllers.lastOrNull()?.isLockedScreen == true) {
            window.moveTaskToBack(true)
            return false
        }
        if (viewControllers.lastOrNull()?.isBackAllowed == false) {
            if (window.isAnimating) return false
            if (tabBarController?.switchToFirstTab() == true) return false
            if (window.dismissLastNav(minimizeIfNothingToDismiss = true)) {
                viewControllers.lastOrNull()?.viewWillDisappear()
                return false
            }
            return true
        }
        if (viewControllers.lastOrNull()?.onBackPressed() == false) return false
        pop(isBackPress = true)
        return false
    }

    // Return true if navigation controller allows back
    fun isBackAllowed(): Boolean = viewControllers.size > 1 && viewControllers.last().isBackAllowed

    fun scrollToTop() {
        viewControllers.last().scrollToTop()
    }

    open fun onDestroy() {
        viewControllers.forEach { it.onDestroy() }
        viewControllers.clear()
    }

    fun blockTouches() {
        touchBlockerView.isGone = false
    }

    fun unblockTouches() {
        touchBlockerView.isGone = true
    }

    val isSwipingBack: Boolean
        get() {
            return viewControllers.lastOrNull()?.swipeTouchListener?.isSwiping == true
        }

    fun onScreenRecordStateChanged(isRecording: Boolean) {
        viewControllers.forEach {
            it.onScreenRecordStateChanged(isRecording)
        }
    }
}
