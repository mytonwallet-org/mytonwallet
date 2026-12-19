package io.mywallet.app_air.uisettings.viewControllers.mintCard

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.Rect
import android.graphics.text.LineBreaker
import android.os.Handler
import android.os.Looper
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextPaint
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.accessibility.AccessibilityNodeInfo
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Toast
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.constraintlayout.widget.ConstraintLayout.LayoutParams.MATCH_CONSTRAINT
import androidx.core.animation.doOnEnd
import androidx.core.view.doOnLayout
import androidx.core.view.isGone
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import androidx.core.widget.NestedScrollView
import androidx.recyclerview.widget.RecyclerView
import androidx.viewpager2.widget.ViewPager2
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.ledger.screens.ledgerConnect.LedgerConnectVC
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.ReversedCornerViewUpsideDown
import io.mywallet.app_air.uicomponents.commonViews.toast.ToastManager
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingDp
import io.mywallet.app_air.uicomponents.extensions.setupSpringFling
import io.mywallet.app_air.uicomponents.extensions.springToItem
import io.mywallet.app_air.uicomponents.glass.GlassFlavor
import io.mywallet.app_air.uicomponents.glass.GlassProviders
import io.mywallet.app_air.uicomponents.glass.WGlassView
import io.mywallet.app_air.uicomponents.helpers.DieselAuthorizationHelpers
import io.mywallet.app_air.uicomponents.helpers.HapticType
import io.mywallet.app_air.uicomponents.helpers.Haptics
import io.mywallet.app_air.uicomponents.helpers.spans.WForegroundColorSpan
import io.mywallet.app_air.uicomponents.image.Content
import io.mywallet.app_air.uicomponents.viewControllers.MfaActionConfirmVC
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WImageButton
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.passcode.headers.PasscodeHeaderSendView
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uipasscode.ProtectedActionAuth
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeConfirmVC
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeViewState
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.views.PasscodeScreenView
import io.mywallet.app_air.uisettings.viewControllers.mintCard.views.MintButtonEffectsView
import io.mywallet.app_air.uisettings.viewControllers.mintCard.views.MintCardDotsView
import io.mywallet.app_air.uisettings.viewControllers.mintCard.views.MintCardInfoView
import io.mywallet.app_air.uisettings.viewControllers.mintCard.views.MintCardPosterView
import io.mywallet.app_air.uisettings.viewControllers.mintCard.views.MintCardProsView
import io.mywallet.app_air.uisettings.viewControllers.mintCard.views.MintNoticeRingDrawable
import io.mywallet.app_air.uiswap.screens.swap.SwapVC
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletbasecontext.utils.withLocalizedNumbers
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.DevicePerformanceClassifier
import io.mywallet.app_air.walletcontext.utils.lerpColor
import io.mywallet.app_air.walletcore.MINT_CARD_ADDRESS
import io.mywallet.app_air.walletcore.MINT_CARD_COMMENT
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.MCardInfo
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.models.MintCardGaslessStep
import io.mywallet.app_air.walletcore.models.MintCardPayment
import io.mywallet.app_air.walletcore.models.MintCountdown
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiMwCardType
import io.mywallet.app_air.walletcore.moshi.ApiTransferPayload
import io.mywallet.app_air.walletcore.moshi.MApiCheckTransactionDraftOptions
import io.mywallet.app_air.walletcore.moshi.MApiCheckTransactionDraftResult
import io.mywallet.app_air.walletcore.moshi.MApiSubmitTransferOptions
import io.mywallet.app_air.walletcore.moshi.MApiSwapAsset
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ActivityStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.EnvironmentStore
import io.mywallet.app_air.walletcore.stores.NftStore
import io.mywallet.app_air.walletcore.stores.RestrictedFeature
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import java.math.BigInteger
import kotlin.math.pow
import kotlin.math.roundToInt

@SuppressLint("ViewConstructor")
class MintCardVC(context: Context, accountId: String? = AccountStore.activeAccountId) :
    WViewController(context),
    WalletCore.EventObserver {
    @Suppress("PropertyName")
    override val TAG = "MintCard"

    override val displayedAccount =
        DisplayedAccount(
            accountId,
            accountId == AccountStore.activeAccountId && AccountStore.isPushedTemporary
        )

    override val shouldDisplayTopBar = false
    override val shouldDisplayBottomBar = false
    override val isSwipeBackAllowed = false

    private val countdownHandler = Handler(Looper.getMainLooper())
    private val countdownTick = Runnable { bindButton(boundButtonIndex) }

    /** The account that sent a top-up swap, and until when its tokens may still be on their way */
    private var awaitedSwap: Pair<String, Long>? = null

    // Lets the button go once the wait runs out, even if the swapped tokens never arrive
    private val awaitedSwapEnd = Runnable {
        awaitedSwap = null
        bindButton(boundButtonIndex)
    }

    // The start instant the config was already re-requested for, so a countdown at zero asks once and not every bind
    private var checkedMintStartsAtMillis: Long? = null

    private val orderedTypes = MintCardTypeInfo.ordered
    private var sideStartInset = 0
    private var sideEndInset = 0
    private val allowSoldOutUpgrade: Boolean
        get() = (DEBUG_MODE || EnvironmentStore.isBeta) &&
            WGlobalStorage.getAllowSoldOutMintCardUpgrade()
    private val initialPage = Int.MAX_VALUE / 2 - (Int.MAX_VALUE / 2) % orderedTypes.size
    private var dragStartPage = initialPage

    private fun cardIndex(page: Int): Int = page % orderedTypes.size

    private var cardsInfo = MintCardHelpers.cardsInfo(displayedAccount.accountId ?: "")

    private val viewPager = ViewPager2(context).apply {
        id = View.generateViewId()
    }

    private fun freeViewPagerVerticalDrags() {
        (viewPager.getChildAt(0) as? RecyclerView)?.apply {
            isNestedScrollingEnabled = false
            addOnItemTouchListener(
                object : RecyclerView.OnItemTouchListener {
                    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
                    private var downX = 0f
                    private var downY = 0f
                    private var isTap = false

                    override fun onInterceptTouchEvent(rv: RecyclerView, e: MotionEvent): Boolean {
                        when (e.actionMasked) {
                            MotionEvent.ACTION_DOWN -> {
                                downX = e.x
                                downY = e.y
                                isTap = true
                            }

                            MotionEvent.ACTION_MOVE -> {
                                if (kotlin.math.abs(e.x - downX) > touchSlop ||
                                    kotlin.math.abs(e.y - downY) > touchSlop
                                ) {
                                    isTap = false
                                }
                            }

                            MotionEvent.ACTION_UP -> {
                                val shouldSettle = isTap &&
                                    rv.scrollState == RecyclerView.SCROLL_STATE_IDLE
                                isTap = false
                                if (shouldSettle) {
                                    rv.post {
                                        if (scrollOffset > 0f) {
                                            val nearestPage = scrollPosition +
                                                if (scrollOffset >= 0.5f) 1 else 0
                                            viewPager.springToItem(nearestPage)
                                        }
                                    }
                                }
                            }

                            MotionEvent.ACTION_CANCEL -> isTap = false
                        }
                        return false
                    }

                    override fun onTouchEvent(rv: RecyclerView, e: MotionEvent) {}
                    override fun onRequestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {}
                }
            )
        }
    }

    private val dotsView = MintCardDotsView(context, orderedTypes.size).apply {
        id = View.generateViewId()
    }

    private val cardInfoViews = Array(2) { MintCardInfoView(context) }
    private val cardInfoOverlay = FrameLayout(context).apply {
        setPaddingRelative(16.dp, 0, 16.dp, 0)
        cardInfoViews.forEach { infoView ->
            addView(
                infoView,
                FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                    gravity = android.view.Gravity.BOTTOM
                }
            )
        }
        cardInfoViews[1].alpha = 0f
    }

    private val leftArrow = WImageButton(context).apply {
        setImageResource(R.drawable.ic_arrow_left_sharp)
        layoutDirection = View.LAYOUT_DIRECTION_LTR
        scaleType = ImageView.ScaleType.CENTER
        imageAlpha = 191
        updateColors(WColor.White, WColor.BackgroundRipple)
        setOnClickListener { navigateCard(-1) }
    }

    private val rightArrow = WImageButton(context).apply {
        setImageResource(R.drawable.ic_arrow_left_sharp)
        layoutDirection = View.LAYOUT_DIRECTION_LTR
        rotation = 180f
        scaleType = ImageView.ScaleType.CENTER
        imageAlpha = 191
        updateColors(WColor.White, WColor.BackgroundRipple)
        setOnClickListener { navigateCard(1) }
    }

    private fun navigateCard(physicalDirection: Int) {
        val pageOffset = if (pagerHost.layoutDirection == View.LAYOUT_DIRECTION_RTL) {
            -physicalDirection
        } else {
            physicalDirection
        }
        val target = viewPager.currentItem + pageOffset
        if (target in 0 until slideAdapter.itemCount) {
            viewPager.springToItem(target)
        }
    }

    private fun updateArrowDescriptions(layoutDirection: Int) {
        if (layoutDirection == View.LAYOUT_DIRECTION_RTL) {
            leftArrow.contentDescription = LocaleController.getString("Next")
            rightArrow.contentDescription = LocaleController.getString("Previous")
        } else {
            leftArrow.contentDescription = LocaleController.getString("Previous")
            rightArrow.contentDescription = LocaleController.getString("Next")
        }
    }

    private val pagerHost: android.widget.FrameLayout =
        object : android.widget.FrameLayout(context) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val w = MeasureSpec.getSize(widthMeasureSpec)
                super.onMeasure(
                    widthMeasureSpec,
                    MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY)
                )
            }

            override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
                super.onLayout(changed, left, top, right, bottom)
                val controlsTop = (width * 164f / 402f).roundToInt() - leftArrow.measuredHeight / 2
                val inset = 12.dp
                val leftInset = if (LocaleController.isRTL) sideEndInset else sideStartInset
                val rightInset = if (LocaleController.isRTL) sideStartInset else sideEndInset
                leftArrow.layout(
                    inset + leftInset,
                    controlsTop,
                    inset + leftInset + leftArrow.measuredWidth,
                    controlsTop + leftArrow.measuredHeight
                )
                rightArrow.layout(
                    width - inset - rightInset - rightArrow.measuredWidth,
                    controlsTop,
                    width - inset - rightInset,
                    controlsTop + rightArrow.measuredHeight
                )
            }

            override fun onRtlPropertiesChanged(layoutDirection: Int) {
                super.onRtlPropertiesChanged(layoutDirection)
                updateArrowDescriptions(layoutDirection)
            }
        }.apply {
            id = View.generateViewId()
            addView(viewPager, android.widget.FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(cardInfoOverlay, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(
                dotsView,
                android.widget.FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                    gravity = android.view.Gravity.BOTTOM or android.view.Gravity.CENTER_HORIZONTAL
                    bottomMargin = 112.dp
                }
            )
            addView(leftArrow, android.widget.FrameLayout.LayoutParams(44.dp, 72.dp))
            addView(rightArrow, android.widget.FrameLayout.LayoutParams(44.dp, 72.dp))
            updateArrowDescriptions(layoutDirection)
        }

    private val contentContainer = LinearLayout(context).apply {
        id = View.generateViewId()
        orientation = LinearLayout.VERTICAL
    }

    private val prosView = MintCardProsView(context).apply {
        id = View.generateViewId()
    }

    private val upgradeButton = WButton(context).apply {
        id = View.generateViewId()
        shouldCrossfadeText = true
        accessibilityDelegate = object : View.AccessibilityDelegate() {
            override fun onInitializeAccessibilityNodeInfo(
                host: View,
                info: AccessibilityNodeInfo
            ) {
                super.onInitializeAccessibilityNodeInfo(host, info)
                info.isEnabled = host.isEnabled && host.isClickable
            }
        }
        setOnClickListener {
            onUpgradePressed(orderedTypes[boundButtonIndex])
        }
    }

    private val discountNoticeLabel = WLabel(context).apply {
        id = View.generateViewId()
        setStyle(13f)
        setLineHeight(TypedValue.COMPLEX_UNIT_SP, 18f)
        setPaddingDp(12, 8, 12, 8)
        setTextColor(WColor.SecondaryText)
        gravity = Gravity.CENTER
        breakStrategy = LineBreaker.BREAK_STRATEGY_BALANCED
        isGone = true
        addOnLayoutChangeListener { _, _, top, _, bottom, _, oldTop, _, oldBottom ->
            if (bottom - top != oldBottom - oldTop) updateScrollBottomPadding()
        }
    }

    private var discountNoticeGlass: WGlassView? = null

    private val buttonEffects = MintButtonEffectsView(context, upgradeButton).apply {
        id = View.generateViewId()
    }

    private val buttonTextSize = upgradeButton.textSize
    private val countdownPaint = TextPaint()

    /** The time the countdown last showed, for the old side of a flip */
    private var shownCountdownTime: String? = null

    /** Whether the notice has risen in, which it does once */
    private var hasNoticeRisen = false

    private var noticeCountUp: ValueAnimator? = null
    private var noticeCountUpText: String? = null

    private val noticeVisibleRect = Rect()
    private val noticeRing = MintNoticeRingDrawable {
        buttonEffects.areAnimationsOn && discountNoticeLabel.isShown &&
            discountNoticeLabel.getGlobalVisibleRect(noticeVisibleRect)
    }

    private var contentSize = 0 to 0

    private val bottomSection = LinearLayout(context).apply {
        id = View.generateViewId()
        orientation = LinearLayout.VERTICAL
    }

    // Routes gestures at dispatch level (which reliably receives every event). A horizontal drag —
    // anywhere in the scroll view — is forwarded as a native touch stream to the pager's
    // RecyclerView, so the pager handles it with its own drag + spring-fling physics. Vertical
    // drags fall through to the scroll view.
    @SuppressLint("ClickableViewAccessibility")
    private val scrollView: NestedScrollView = object : NestedScrollView(context) {
        private val touchSlop = android.view.ViewConfiguration.get(context).scaledTouchSlop
        private var downX = 0f
        private var downY = 0f
        private var forwarding = false
        private var decided = false
        private val pagerBounds = Rect()

        private fun forwardToPager(ev: android.view.MotionEvent, action: Int) {
            val rv = pagerRecyclerView ?: return
            val copy = android.view.MotionEvent.obtain(ev)
            copy.action = action
            pagerBounds.set(0, 0, rv.width, rv.height)
            offsetDescendantRectToMyCoords(rv, pagerBounds)
            copy.offsetLocation(-pagerBounds.left.toFloat(), -pagerBounds.top.toFloat())
            rv.dispatchTouchEvent(copy)
            copy.recycle()
        }

        override fun dispatchTouchEvent(ev: android.view.MotionEvent): Boolean {
            when (ev.actionMasked) {
                android.view.MotionEvent.ACTION_DOWN -> {
                    dragStartPage = viewPager.currentItem
                    downX = ev.x
                    downY = ev.y
                    forwarding = false
                    decided = false
                }

                android.view.MotionEvent.ACTION_MOVE -> {
                    if (!decided) {
                        val dx = kotlin.math.abs(ev.x - downX)
                        val dy = kotlin.math.abs(ev.y - downY)
                        if (dx > touchSlop || dy > touchSlop) {
                            decided = true
                            forwarding = dx > dy
                            if (forwarding) {
                                // Cancel whoever started handling this gesture in the scroll tree.
                                val cancel = android.view.MotionEvent.obtain(ev)
                                cancel.action = android.view.MotionEvent.ACTION_CANCEL
                                super.dispatchTouchEvent(cancel)
                                cancel.recycle()
                                // Start a fresh native gesture on the pager.
                                forwardToPager(ev, android.view.MotionEvent.ACTION_DOWN)
                            }
                        }
                    }
                    if (forwarding) {
                        forwardToPager(ev, android.view.MotionEvent.ACTION_MOVE)
                        return true
                    }
                }

                android.view.MotionEvent.ACTION_UP,
                android.view.MotionEvent.ACTION_CANCEL -> {
                    if (forwarding) {
                        forwardToPager(ev, ev.actionMasked)
                        forwarding = false
                        decided = false
                        return true
                    }
                    decided = false
                }
            }
            return super.dispatchTouchEvent(ev)
        }
    }.apply {
        id = View.generateViewId()
        isVerticalScrollBarEnabled = false
        overScrollMode = NestedScrollView.OVER_SCROLL_NEVER
    }

    private val bottomReversedCorner = ReversedCornerViewUpsideDown(context, scrollView)

    private val closeButton = WImageButton(context).apply {
        id = View.generateViewId()
        setImageDrawable(context.getDrawableCompat(R.drawable.ic_close))
        updateColors(WColor.White, WColor.BackgroundRipple)
        setPaddingDp(8, 8, 8, 8)
        setOnClickListener { window?.dismissLastNav() }
    }

    private val slideAdapter = SlideAdapter()

    override fun setupViews() {
        super.setupViews()

        viewPager.adapter = slideAdapter
        viewPager.setCurrentItem(initialPage, false)
        viewPager.offscreenPageLimit = if (DevicePerformanceClassifier.isHighClass) 4 else 2
        freeViewPagerVerticalDrags()
        viewPager.setupSpringFling { target ->
            target.coerceIn(
                (dragStartPage - 1).coerceAtLeast(0),
                (dragStartPage + 1).coerceAtMost(slideAdapter.itemCount - 1)
            )
        }
        cardInfoViews.forEach { it.setupBlur(viewPager) }
        viewPager.registerOnPageChangeCallback(object : ViewPager2.OnPageChangeCallback() {
            override fun onPageScrollStateChanged(state: Int) {
                val isIdle = state == ViewPager2.SCROLL_STATE_IDLE
                leftArrow.isEnabled = isIdle
                rightArrow.isEnabled = isIdle
                if (isIdle) dragStartPage = viewPager.currentItem
            }

            override fun onPageScrolled(
                position: Int,
                positionOffset: Float,
                positionOffsetPixels: Int
            ) {
                applyScrollProgress(position, positionOffset)
                dotsView.setPosition(cardIndex(position) + positionOffset)
                val distanceFromCard = minOf(positionOffset, 1f - positionOffset)
                val arrowsAlpha = (1f - distanceFromCard / ARROW_FADE_DISTANCE).coerceIn(0f, 1f)
                leftArrow.alpha = arrowsAlpha
                rightArrow.alpha = arrowsAlpha
                updateVideoPlaybackForVisibility()
            }

            override fun onPageSelected(position: Int) {
                updateVideoPlaybackForVisibility()
            }
        })

        bottomSection.addView(
            prosView,
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                topMargin = 20.dp
                bottomMargin = PROS_BOTTOM_MARGIN_DP.dp
                leftMargin = 24.dp
                rightMargin = 24.dp
            }
        )

        contentContainer.addView(
            pagerHost,
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
        )
        contentContainer.addView(
            bottomSection,
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
        )
        scrollView.clipToPadding = false
        scrollView.addView(
            contentContainer,
            FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.CENTER_HORIZONTAL)
        )
        contentContainer.addOnLayoutChangeListener {
                _,
                left,
                top,
                right,
                bottom,
                oldLeft,
                oldTop,
                oldRight,
                oldBottom
            ->
            if (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop) {
                scrollView.post { fitContentAboveButton() }
            }
        }

        view.addView(scrollView, ConstraintLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        view.addView(
            bottomReversedCorner,
            ConstraintLayout.LayoutParams(MATCH_PARENT, MATCH_CONSTRAINT)
        )
        // The effects keep the frames of a flip coming, the button drawing the flipping text
        view.addView(buttonEffects, ConstraintLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        view.addView(upgradeButton, ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, 50.dp))
        upgradeButton.labelOverlay = buttonEffects.labelOverlay
        view.addView(
            discountNoticeLabel,
            ConstraintLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                constrainedWidth = true
            }
        )
        discountNoticeGlass = WGlassView.attachTo(
            discountNoticeLabel,
            24f.dp,
            GlassProviders.legacy(WColor.SearchFieldBackground, shadow = true),
            view,
            flavor = GlassFlavor.FROSTED
        ).apply {
            liquidGlass = false
        }
        view.addView(closeButton, ConstraintLayout.LayoutParams(40.dp, 40.dp))

        view.setConstraints {
            toStart(upgradeButton, 16f)
            toEnd(upgradeButton, 16f)
            bottomToTop(discountNoticeLabel, upgradeButton, DISCOUNT_NOTICE_GAP_DP.toFloat())

            topToTop(
                bottomReversedCorner,
                upgradeButton,
                -ViewConstants.GAP - ViewConstants.BLOCK_RADIUS
            )
            toBottom(bottomReversedCorner)
        }

        bindFixedContent(0)
        updateDiscountNotice()
        updateTheme()

        // Prefetch every card's video so all tabs play instantly (and offline).
        MintCardVideoCache.precache(context, orderedTypes.map { it.type })
        WalletCore.registerObserver(this)
    }

    override fun viewWillAppear() {
        super.viewWillAppear()
        if (navigationController?.isSwipingBack == true) return
        window?.forceStatusBarLight = true
    }

    override fun viewDidAppear() {
        super.viewDidAppear()
        window?.forceStatusBarLight = true
    }

    override fun viewDidEnterForeground() {
        super.viewDidEnterForeground()
        window?.forceStatusBarLight = true
        bindButton(boundButtonIndex)
        updateDiscountNotice()
    }

    override fun viewWillDisappear() {
        countdownHandler.removeCallbacks(countdownTick)
        super.viewWillDisappear()
        window?.forceStatusBarLight = null
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.ConfigReceived -> {
                if (ConfigStore.isRestricted(RestrictedFeature.NFT_PURCHASE)) closeAsRestricted()
            }

            WalletEvent.AccountConfigReceived,
            WalletEvent.TokensChanged -> {
                cardsInfo = MintCardHelpers.cardsInfo(displayedAccount.accountId ?: "")
                updateDiscountNotice()
                updateCardInfoViews(scrollPosition, scrollOffset, force = true)
                bindButton(boundButtonIndex)
            }

            is WalletEvent.AccountWillChange,
            is WalletEvent.AccountChangedInApp,
            WalletEvent.AccountChangeAborted,
            // Ends the wait for a top-up swap as soon as its tokens arrive
            WalletEvent.BalanceChanged -> bindButton(boundButtonIndex)

            else -> {}
        }
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        val bottom = navigationController?.bottomInset ?: 0
        val top = navigationController?.getSystemBars()?.top ?: 0
        sideStartInset = systemBarStartInset
        sideEndInset = systemBarEndInset
        pagerHost.requestLayout()
        bottomSection.setPaddingRelative(sideStartInset, 0, sideEndInset, 0)
        cardInfoOverlay.setPaddingRelative(
            16.dp + sideStartInset,
            0,
            16.dp + sideEndInset,
            0
        )
        view.setConstraints {
            toBottomPx(upgradeButton, BUTTON_GAP_DP.dp + bottom)
            toTopPx(closeButton, top + 8.dp)
            toEndPx(closeButton, 8.dp + systemBarEndInset)
        }
        updateColumnSides()
        updateScrollBottomPadding()
        bottomReversedCorner.setSideInsets(
            systemBarStartInset.toFloat(),
            systemBarEndInset.toFloat()
        )
    }

    /**
     * The notice of the shown tier, gone on a tier without one, so no room is kept for it. Where it
     * covers the advantages, they scroll from under it: see `fitContentAboveButton`.
     */
    private fun updateDiscountNotice() {
        val info = orderedTypes[boundButtonIndex]
        val discount = discountOf(info.type)
        val text = discount?.let { noticeText(info, it) }
        // A count-up shows the tier it started on, so the notice of another tier ends it
        if (noticeCountUp?.isStarted == true && text != noticeCountUpText) {
            noticeCountUp?.cancel()
        }
        if (text != null && noticeCountUp?.isStarted != true &&
            discountNoticeLabel.text.toString() != text
        ) {
            discountNoticeLabel.text = text
        }
        noticeRing.color = MintCardTypeInfo.glowColor(info.type)
        val isShown = discount != null
        discountNoticeGlass?.isVisible = isShown
        if (discountNoticeLabel.isVisible == isShown) return
        if (discount != null && !hasNoticeRisen) {
            hasNoticeRisen = true
            riseNotice(info, discount)
        }
        discountNoticeLabel.isVisible = isShown
        view.setConstraints {
            topToTop(
                bottomReversedCorner,
                if (isShown) discountNoticeLabel else upgradeButton,
                -ViewConstants.GAP - ViewConstants.BLOCK_RADIUS
            )
        }
        updateScrollBottomPadding()
    }

    /**
     * The notice rises in once, slowing into place without overshooting it, counts its percent up
     * from zero, and then lights run around its border
     */
    private fun riseNotice(info: MintCardTypeInfo, discount: MCardInfo.Discount) {
        discountNoticeLabel.foreground = noticeRing
        if (!buttonEffects.areAnimationsOn) {
            noticeRing.start()
            return
        }
        // Keeps the width of the full text while the number grows, so the notice does not resize
        val fullText = noticeText(info, discount)
        discountNoticeLabel.text = fullText
        discountNoticeLabel.post {
            if (noticeCountUp?.isStarted == true) {
                discountNoticeLabel.minWidth = discountNoticeLabel.width
            }
        }
        discountNoticeLabel.translationY = NOTICE_RISE_DP.dp.toFloat()
        discountNoticeLabel.scaleX = NOTICE_RISE_SCALE
        discountNoticeLabel.scaleY = NOTICE_RISE_SCALE
        discountNoticeLabel.alpha = 0f
        discountNoticeLabel.animate()
            .translationY(0f).scaleX(1f).scaleY(1f).alpha(1f)
            .setDuration(NOTICE_RISE_DURATION)
            .setInterpolator(DecelerateInterpolator(2.5f))
            .withEndAction { noticeRing.start() }
            .start()
        noticeCountUp?.cancel()
        noticeCountUpText = fullText
        noticeCountUp = ValueAnimator.ofInt(0, discount.percent).apply {
            startDelay = NOTICE_COUNT_UP_DELAY
            duration = NOTICE_COUNT_UP_DURATION
            interpolator = DecelerateInterpolator(1.5f)
            addUpdateListener {
                discountNoticeLabel.text = noticeText(info, discount, it.animatedValue as Int)
            }
            doOnEnd {
                discountNoticeLabel.text = fullText
                discountNoticeLabel.minWidth = 0
            }
            discountNoticeLabel.text = noticeText(info, discount, 0)
            start()
        }
    }

    private fun discountOf(type: ApiMwCardType) = cardsInfo?.get(type)
        ?.takeUnless { it.isSoldOut && !allowSoldOutUpgrade }
        ?.discount

    private fun noticeText(
        info: MintCardTypeInfo,
        discount: MCardInfo.Discount,
        shownPercent: Int = discount.percent
    ): String {
        val key = if (discount.isApplied) {
            "Congrats! Your first %card% comes at %percent% off."
        } else {
            "Most active users get %percent% off their first %card%. Trade or stake to qualify for next time!"
        }
        return LocaleController.getString(key)
            .replace("%card%", LocaleController.getString(info.displayNameKey))
            .replace("%percent%", "${shownPercent.withLocalizedNumbers}%")
    }

    /** The button with the gaps around it and the bottom inset, without the notice */
    private var buttonFooterHeight = 0

    private fun updateScrollBottomPadding() {
        val bottom = navigationController?.bottomInset ?: 0
        val noticeHeight = if (discountNoticeLabel.isGone) {
            0
        } else {
            discountNoticeLabel.height + DISCOUNT_NOTICE_GAP_DP.dp
        }
        buttonFooterHeight = BUTTON_GAP_DP.dp + BUTTON_HEIGHT_DP.dp + BUTTON_GAP_DP.dp + bottom
        scrollView.setPaddingRelative(0, 0, 0, buttonFooterHeight + noticeHeight)
        scrollView.post { fitContentAboveButton() }
    }

    /**
     * Keeps the advantages at the web's spacing, with any room left under them, and tightens them
     * on a short screen. The notice is left out of the fit, so the advantages stand at the same
     * place on every tier, with a notice or without; where it covers them, they scroll from under
     * it.
     */
    private fun fitContentAboveButton() {
        val viewportHeight = scrollView.height
        if (viewportHeight == 0) return
        // The cards are as tall as the column is wide, so a wide, short screen, such as an unfolded
        // phone, narrows the column until the cards, the advantages and the button fit its height
        val belowCards = buttonFooterHeight + bottomSection.height - prosView.spacingDelta -
            PROS_BOTTOM_MARGIN_DP.dp - PROS_SPACING_SHARES * MAX_PROS_TIGHTENING_DP.dp
        val columnWidth = minOf(
            scrollView.width,
            MAX_COLUMN_WIDTH_DP.dp,
            maxOf(MIN_COLUMN_WIDTH_DP.dp, viewportHeight - belowCards)
        )
        val layoutWidth = if (columnWidth < scrollView.width) columnWidth else MATCH_PARENT
        if (contentContainer.layoutParams.width != layoutWidth) {
            contentContainer.updateLayoutParams<FrameLayout.LayoutParams> { width = layoutWidth }
            updateColumnSides()
            return
        }
        val contentAtBaseSpacing = contentContainer.height - prosView.spacingDelta
        val free = viewportHeight - buttonFooterHeight -
            (contentAtBaseSpacing - PROS_BOTTOM_MARGIN_DP.dp)
        prosView.spacing = (free / PROS_SPACING_SHARES)
            .coerceIn(-MAX_PROS_TIGHTENING_DP.dp, 0)
    }

    /** The button and the notice line up with the column of cards */
    private fun updateColumnSides() {
        val columnWidth = contentContainer.layoutParams.width
        val margin = if (columnWidth > 0) (scrollView.width - columnWidth) / 2 else 0
        view.setConstraints {
            toStartPx(upgradeButton, 16.dp + maxOf(systemBarStartInset, margin))
            toEndPx(upgradeButton, 16.dp + maxOf(systemBarEndInset, margin))
            toStartPx(discountNoticeLabel, 16.dp + maxOf(systemBarStartInset, margin))
            toEndPx(discountNoticeLabel, 16.dp + maxOf(systemBarEndInset, margin))
        }
    }

    override fun onDestroy() {
        countdownHandler.removeCallbacks(countdownTick)
        countdownHandler.removeCallbacks(awaitedSwapEnd)
        super.onDestroy()
        Handler(Looper.getMainLooper()).post {
            releaseAllVideos()
        }
    }

    private fun releaseAllVideos() {
        val rv = pagerRecyclerView ?: return
        for (i in 0 until rv.childCount) {
            ((rv.getChildAt(i)) as? MintCardPosterView)?.releaseVideo()
        }
    }

    private var boundButtonIndex = 0
    private var boundPayment: MintCardPayment<MToken>? = null

    /** The tier the button's text was last bound to, to crossfade the text on a change of tier */
    private var buttonTextIndex: Int? = null

    /** The page and the units the countdown last showed, to animate only a change of units */
    private var countdownStage: Pair<Int, MintCountdown.Stage>? = null
    private var scrollPosition = initialPage
    private var scrollOffset = 0f
    private var cardInfoPage = Int.MIN_VALUE

    private fun updateCardInfoViews(position: Int, offset: Float, force: Boolean = false) {
        if (force || cardInfoPage != position) {
            for (i in cardInfoViews.indices) {
                val info = orderedTypes[cardIndex(position + i)]
                cardInfoViews[i].configure(
                    LocaleController.getString(info.displayNameKey),
                    cardsInfo?.get(info.type)
                )
            }
            cardInfoPage = position
        }
        cardInfoViews[0].alpha = 1f - offset
        cardInfoViews[1].alpha = offset
        val visibleIndex = if (offset < 0.5f) 0 else 1
        cardInfoViews.forEachIndexed { index, infoView ->
            infoView.importantForAccessibility = if (index == visibleIndex) {
                View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
            } else {
                View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            }
        }
    }

    private fun applyScrollProgress(position: Int, offset: Float) {
        scrollPosition = position
        scrollOffset = offset
        updateCardInfoViews(position, offset)
        val fromType = orderedTypes[cardIndex(position)].type
        val toType = orderedTypes[cardIndex(position + 1)].type

        val accent = lerpColor(
            MintCardTypeInfo.accentColor(fromType),
            MintCardTypeInfo.accentColor(toType),
            offset
        )
        prosView.setAccentColor(accent)

        val bottomColor = lerpColor(
            bottomSectionBaseColor(fromType),
            bottomSectionBaseColor(toType),
            offset
        )
        applyBaseColor(bottomColor)

        prosView.setBlackProgress(
            lerpFloat(blackProgress(fromType), blackProgress(toType), offset)
        )

        val targetIndex = cardIndex(position + if (offset > 0.5f) 1 else 0)
        if (targetIndex != boundButtonIndex) {
            boundButtonIndex = targetIndex
            // A flip still running would show the previous card's countdown over this card's button
            buttonEffects.cancelFlip()
            shownCountdownTime = null
            prosView.setStandardCard(orderedTypes[targetIndex].type == ApiMwCardType.STANDARD)
            bindButton(targetIndex)
            updateDiscountNotice()
        }
        updateButtonTint()
    }

    private fun updateButtonTint() {
        val cardInfo = cardsInfo?.get(orderedTypes[boundButtonIndex].type)
        if (cardInfo?.mintStartsAtMillis != null) {
            upgradeButton.customTint = Color.rgb(142, 142, 147)
            upgradeButton.customTextColor = Color.WHITE
            return
        }
        val fromType = orderedTypes[cardIndex(scrollPosition)].type
        val toType = orderedTypes[cardIndex(scrollPosition + 1)].type
        upgradeButton.customTint = lerpColor(
            MintCardTypeInfo.accentColor(fromType),
            MintCardTypeInfo.accentColor(toType),
            scrollOffset
        )
        upgradeButton.customTextColor = lerpColor(
            buttonTextColor(fromType),
            buttonTextColor(toType),
            scrollOffset
        )
    }

    private fun bottomSectionBaseColor(type: ApiMwCardType): Int =
        if (type == ApiMwCardType.BLACK) Color.BLACK else WColor.SecondaryBackground.color

    private fun buttonTextColor(type: ApiMwCardType): Int =
        if (type == ApiMwCardType.BLACK) Color.BLACK else WColor.TextOnTint.color

    private fun applyBaseColor(color: Int) {
        view.setBackgroundColor(color)
        bottomSection.setBackgroundColor(color)
        bottomReversedCorner.setBlurOverlayColor(color)
    }

    private fun blackProgress(type: ApiMwCardType): Float =
        if (type == ApiMwCardType.BLACK) 1f else 0f

    private fun lerpFloat(a: Float, b: Float, t: Float): Float = a + (b - a) * t

    private fun bindFixedContent(position: Int) {
        val info = orderedTypes[position]
        prosView.setStandardCard(info.type == ApiMwCardType.STANDARD)
        val accent = MintCardTypeInfo.accentColor(info.type)
        prosView.setAccentColor(accent)
        upgradeButton.customTint = accent
        upgradeButton.customTextColor = buttonTextColor(info.type)
        applyBaseColor(bottomSectionBaseColor(info.type))
        prosView.setBlackProgress(blackProgress(info.type))
        boundButtonIndex = position
        bindButton(position)
    }

    /** The countdown's effect: the time flips over when it changes units */
    private fun playCountdownEffects(isStageChanged: Boolean, time: String): Boolean {
        val fromTime = shownCountdownTime
        shownCountdownTime = time
        buttonEffects.updateFlipTime(time)
        val isFlipped = isStageChanged && fromTime != null && run {
            val template = LocaleController.getString("Mint starts in %time%")
            val at = template.indexOf("%time%")
            at >= 0 && buttonEffects.changeStage(
                before = template.substring(0, at),
                after = template.substring(at + "%time%".length),
                fromTime = fromTime,
                toTime = time,
                isRtl = LocaleController.isRTL
            )
        }
        return isFlipped
    }

    /**
     * One size for the whole countdown, so that it stays on one line and keeps its size as its
     * units change: the button's own, or smaller where the longest of its forms would not fit
     */
    private fun countdownTextSize(): Float {
        val available = upgradeButton.width - 2 * COUNTDOWN_TEXT_INSET_DP.dp
        if (available <= 0) return buttonTextSize
        countdownPaint.set(upgradeButton.labelPaint)
        countdownPaint.textSize = buttonTextSize
        val template = LocaleController.getString("Mint starts in %time%")
        val widest = COUNTDOWN_WIDEST_FORMS.maxOf {
            countdownPaint.measureText(
                template.replace("%time%", MintCardHelpers.formatCountdown(it))
            )
        }
        return if (widest <= available) buttonTextSize else buttonTextSize * available / widest
    }

    private fun bindButton(position: Int) {
        countdownHandler.removeCallbacks(countdownTick)
        val isTierChanged = buttonTextIndex.let { it != null && it != position }
        buttonTextIndex = position
        if (cardsInfo?.get(orderedTypes[position].type)?.mintStartsAtMillis == null) {
            countdownStage = null
            upgradeButton.hasTabularDigits = false
            upgradeButton.textSize = buttonTextSize
        }
        val info = orderedTypes[position]
        val cardInfo = cardsInfo?.get(info.type)
        val accountId = displayedAccount.accountId
        boundPayment = null
        val price = cardInfo?.price
        val startsAt = cardInfo?.mintStartsAtMillis
        var isSwapAwaited = false
        upgradeButton.isClickable = startsAt == null
        if (cardsInfo == null) {
            upgradeButton.isGone = false
            upgradeButton.setText(LocaleController.getString("Coming soon"))
            upgradeButton.isEnabled = false
        } else if (startsAt != null) {
            val nowMillis = System.currentTimeMillis()
            val countdown = MintCountdown.between(nowMillis, startsAt)
            val time = MintCardHelpers.formatCountdown(countdown)
            // The time flips into its next units, such as "1d 00h 00m" into "23:59:59", and
            // otherwise changes in place, its digits of one width
            val previousStage = countdownStage
            val isStageChanged = previousStage != null &&
                previousStage.first == position &&
                previousStage.second != countdown.stage
            countdownStage = position to countdown.stage
            // On a change of units the effects flip the time over themselves; where they cannot,
            // and on a change of tier, the button crossfades its text
            val isFlipped =
                playCountdownEffects(isStageChanged, time)
            upgradeButton.isGone = false
            upgradeButton.hasTabularDigits = true
            upgradeButton.textSize = countdownTextSize()
            // Laid out only after the first bind, the button learns its width then
            upgradeButton.doOnLayout {
                if (countdownStage != null) upgradeButton.textSize = countdownTextSize()
            }
            upgradeButton.setText(
                LocaleController.getString("Mint starts in %time%").replace("%time%", time),
                isAnimated = isTierChanged || (isStageChanged && !isFlipped)
            )
            upgradeButton.isEnabled = true
            if (!isDisappeared && startsAt > nowMillis) {
                countdownHandler.postDelayed(countdownTick, 1000)
            } else if (!isDisappeared) {
                requestConfigAtMintStart(startsAt)
            }
        } else if (cardInfo?.isSoldOut == true && !allowSoldOutUpgrade) {
            upgradeButton.isGone = false
            // The sold-out text is shown once, in the availability line
            upgradeButton.setText(LocaleController.getString("Unavailable"))
            upgradeButton.isEnabled = false
        } else if (price != null && price > 0.0) {
            upgradeButton.isGone = false
            // The label and the transfer use one resolver over the same `cardsInfo`, and every
            // change of it rebinds the button: with auto-confirm the label is all the user sees
            // of the amount and token before the money leaves
            val payment = MintCardHelpers.payment(cardInfo)
            boundPayment = payment
            if (payment == null) {
                upgradeButton.setText(LocaleController.getString("Unavailable"))
                upgradeButton.isEnabled = false
            } else {
                upgradeButton.setText(
                    LocaleController.getString("Upgrade for %amount% %currency%")
                        .replace("%amount%", "\u200E${payment.priceText}\u200F")
                        .replace("%currency%", "")
                )
                upgradeButton.isEnabled =
                    isDisplayedAccountActive(accountId) &&
                    (cardInfo.isAvailable || allowSoldOutUpgrade)
                isSwapAwaited =
                    accountId != null && isAwaitingSwap(accountId, payment)
            }
        } else {
            upgradeButton.isGone = true
        }
        // While the swapped tokens are on their way, a press would open another swap
        upgradeButton.isLoading = isSwapAwaited || isAutoConfirmSubmitting || isCheckingGasless
        updateButtonTint()
    }

    /**
     * At the start the backend opens the sale, and the screen learns it only from a fresh account config. Without
     * asking for one it would show a countdown at zero until the next scheduled poll.
     */
    private fun requestConfigAtMintStart(startsAt: Long) {
        if (checkedMintStartsAtMillis == startsAt) return
        // The SDK polls the config of the active account only
        if (!isDisplayedAccountActive(displayedAccount.accountId)) return
        checkedMintStartsAtMillis = startsAt
        WalletCore.call(ApiMethod.Other.PollAccountConfigAtMintStart()) { _, _ -> }
    }

    private fun isDisplayedAccountActive(accountId: String?): Boolean = accountId != null &&
        WalletCore.nextAccountId == null &&
        AccountStore.activeAccountId == accountId

    private val pagerRecyclerView: RecyclerView?
        get() = viewPager.getChildAt(0) as? RecyclerView

    private fun updateVideoPlaybackForVisibility() {
        val rv = pagerRecyclerView ?: return
        val pagerWidth = rv.width
        if (pagerWidth <= 0) return
        for (i in 0 until rv.childCount) {
            val poster = rv.getChildAt(i) as? MintCardPosterView ?: continue
            val fullyOffscreen = poster.right <= 0 || poster.left >= pagerWidth
            if (fullyOffscreen) {
                poster.stopVideo()
                poster.prepareVideo()
            } else {
                poster.playVideo()
            }
        }
    }

    override fun updateTheme() {
        super.updateTheme()
        cardInfoPage = Int.MIN_VALUE
        discountNoticeGlass?.updateTheme()
        applyScrollProgress(viewPager.currentItem, 0f)
    }

    private inner class SlideAdapter : RecyclerView.Adapter<SlideAdapter.SlideHolder>() {

        inner class SlideHolder(val poster: MintCardPosterView) :
            RecyclerView.ViewHolder(poster)

        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): SlideHolder {
            val poster = MintCardPosterView(parent.context).apply {
                layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT)
            }
            return SlideHolder(poster)
        }

        override fun onBindViewHolder(holder: SlideHolder, position: Int) {
            val info = orderedTypes[cardIndex(position)]
            holder.poster.configure(info.type)
        }

        override fun onViewAttachedToWindow(holder: SlideHolder) {
            if (holder.bindingAdapterPosition == viewPager.currentItem) {
                holder.poster.playVideo()
            } else {
                holder.poster.prepareVideo()
            }
        }

        override fun onViewDetachedFromWindow(holder: SlideHolder) {
            holder.poster.stopVideo()
        }

        override fun onViewRecycled(holder: SlideHolder) {
            holder.poster.releaseVideo()
        }

        override fun getItemCount(): Int = Int.MAX_VALUE
    }

    private fun onUpgradePressed(info: MintCardTypeInfo) {
        // A config update may restrict minting while this screen is open
        if (ConfigStore.isRestricted(RestrictedFeature.NFT_PURCHASE)) return
        val accountId = displayedAccount.accountId ?: return
        val account = AccountStore.accountById(accountId) ?: return
        if (!isDisplayedAccountActive(accountId)) return
        if (account.isViewOnly) {
            showAlert(
                LocaleController.getString("Error"),
                LocaleController.getString("Read-only account")
            )
            return
        }
        val cardInfo = cardsInfo?.get(info.type) ?: return
        if (cardInfo.mintStartsAtMillis != null) return
        if (!cardInfo.isAvailable && !allowSoldOutUpgrade) return
        val payment = boundPayment ?: return
        val balance = MintCardHelpers.balance(accountId, payment.token.tokenId)
        if (balance < payment.amount) {
            if (isAwaitingSwap(accountId, payment)) return
            if (payment.tokenAddress == null || !account.supportsSwap) {
                showAlert(
                    LocaleController.getString("Insufficient Balance"),
                    LocaleController.getString("Please top up your %token% balance.")
                        .replace("%token%", payment.token.symbol)
                )
                return
            }
            startSwapForShortfall(accountId, payment)
            return
        }
        if (MintCardHelpers.balance(accountId, TONCOIN_TOKEN_ID) >= payment.requiredTonBalance) {
            startMinting(account, info, payment)
            return
        }

        // A Ledger cannot sign a W5 gasless transfer, so a hardware account never goes this way
        if (payment.tokenAddress != null &&
            WGlobalStorage.getAccountConfigIsMintGaslessEnabled(accountId) &&
            !account.isHardware
        ) {
            upgradeGaslessly(account, info, payment)
            return
        }
        showInsufficientFee()
    }

    /** A fee in the payment token with every significant digit, such as "0.03 USD₮" */
    private fun feeText(fee: BigInteger, token: MToken): String {
        val amountText = fee.toString(
            decimals = token.decimals,
            currency = "",
            currencyDecimals = token.decimals,
            showPositiveSign = false
        )
        return "$amountText ${token.symbol}"
    }

    private fun showInsufficientFee() {
        val tonSymbol = TokenStore.getToken(TONCOIN_TOKEN_ID)?.symbol ?: "GRAM"
        showAlert(
            LocaleController.getString("Insufficient Fee"),
            LocaleController.getString("Please top up your %token% balance.")
                .replace("%token%", tonSymbol)
        )
    }

    /** The SDK is checking whether the fee can go in the payment token, so a second press waits for it */
    private var isCheckingGasless = false

    /** The wallet holds the payment but too little TON for the fee: asks the SDK whether the fee can go in the token */
    private fun upgradeGaslessly(
        account: MAccount,
        info: MintCardTypeInfo,
        payment: MintCardPayment<MToken>
    ) {
        if (isCheckingGasless) return
        isCheckingGasless = true
        bindButton(boundButtonIndex)
        WalletCore.call(
            ApiMethod.Transfer.CheckTransactionDraft(
                MBlockchain.ton,
                MApiCheckTransactionDraftOptions(
                    accountId = account.accountId,
                    toAddress = MINT_CARD_ADDRESS,
                    amount = payment.amount,
                    tokenAddress = payment.tokenAddress,
                    stateInit = null,
                    allowGasless = true,
                    payload = ApiTransferPayload.Comment(MINT_CARD_COMMENT)
                )
            )
        ) { result, error ->
            isCheckingGasless = false
            if (isDestroyed) return@call
            // A swipe meanwhile may show a tier awaiting its swap, whose spinner stays on
            bindButton(boundButtonIndex)
            val isCurrent = isGaslessCheckCurrent(
                checkedType = info.type,
                boundType = orderedTypes[boundButtonIndex].type,
                pageType = orderedTypes[cardIndex(viewPager.currentItem)].type,
                isAccountActive = isDisplayedAccountActive(account.accountId),
                // Closing sets isDisappeared before its animation and isDestroyed only after it
                isScreenShown = !isDisappeared && !isDestroyed,
                checkedPayment = payment,
                currentPayment = cardsInfo?.get(info.type)
                    ?.takeIf {
                        it.mintStartsAtMillis == null &&
                            (it.isAvailable || allowSoldOutUpgrade)
                    }
                    ?.let(MintCardHelpers::payment)
            )
            if (!isCurrent) return@call
            // The bridge reports a short balance as an error that still carries the draft
            val draft = result ?: (error?.parsedResult as? MApiCheckTransactionDraftResult)
            if (draft == null) {
                showError(error?.parsed)
                return@call
            }
            onGaslessDraft(account, info, payment, MintCardGaslessStep.from(draft))
        }
    }

    private fun onGaslessDraft(
        account: MAccount,
        info: MintCardTypeInfo,
        payment: MintCardPayment<MToken>,
        step: MintCardGaslessStep
    ) {
        when (step) {
            is MintCardGaslessStep.SubmitGasless -> startMinting(account, info, payment, step)

            MintCardGaslessStep.Submit -> startMinting(account, info, payment)

            MintCardGaslessStep.AuthorizeDiesel -> DieselAuthorizationHelpers.authorizeDiesel(
                context
            )

            MintCardGaslessStep.AwaitingPreviousDiesel -> showAlert(
                LocaleController.getString("Awaiting Previous Fee"),
                LocaleController.getString("\$mint_card_awaiting_previous_fee")
            )

            is MintCardGaslessStep.InsufficientForGaslessFee -> showAlert(
                LocaleController.getString("Insufficient Balance"),
                step.fee?.let {
                    LocaleController.getString("\$mint_card_insufficient_for_gasless_fee")
                        .replace("%fee%", feeText(it, payment.token))
                } ?: LocaleController.getString("Please top up your %token% balance.")
                    .replace("%token%", payment.token.symbol)
            )

            MintCardGaslessStep.InsufficientFee -> showInsufficientFee()

            is MintCardGaslessStep.Error -> showAlert(
                LocaleController.getString("Error"),
                step.error.toErrorDialogMessage ?: LocaleController.getString("Unexpected error")
            )
        }
    }

    private fun isAwaitingSwap(accountId: String, payment: MintCardPayment<MToken>): Boolean {
        // Every tier still short of its token waits, so another tier cannot open a second swap meanwhile
        val (awaitedAccountId, awaitedUntil) = awaitedSwap ?: return false
        return awaitedAccountId == accountId &&
            System.currentTimeMillis() < awaitedUntil &&
            payment.tokenAddress != null &&
            MintCardHelpers.balance(accountId, payment.token.tokenId) < payment.amount
    }

    private fun onTopUpSwapSent(accountId: String) {
        // The screen may have closed meanwhile, as restricted for one, and a delayed end would keep it alive
        if (isDestroyed) return
        countdownHandler.removeCallbacks(awaitedSwapEnd)
        awaitedSwap = accountId to System.currentTimeMillis() + SWAP_WAIT_MILLIS
        countdownHandler.postDelayed(awaitedSwapEnd, SWAP_WAIT_MILLIS)
        bindButton(boundButtonIndex)
    }

    // The swap opens over this screen, so leaving it returns the user to the same tier
    private fun startSwapForShortfall(accountId: String, payment: MintCardPayment<MToken>) {
        val token = payment.token
        val missingWithReserve =
            payment.swapAmountOut(MintCardHelpers.balance(accountId, token.tokenId))
        val amountOut = missingWithReserve.toDouble() / 10.0.pow(token.decimals.toDouble())

        val swapVC = SwapVC(
            context,
            defaultSendingToken = TokenStore.getToken(TONCOIN_TOKEN_ID)?.let {
                MApiSwapAsset.from(it)
            },
            defaultReceivingToken = MApiSwapAsset.from(token),
            amountOut = if (amountOut > 0) amountOut else null,
            isAccountSwitchable = false,
            notice = LocaleController.getString("\$mint_card_top_up_token")
                .replace("%token%", token.symbol),
            onSwapSent = { onTopUpSwapSent(accountId) }
        )

        val win = window ?: return
        win.present(WNavigationController(win).apply { setRoot(swapVC) })
    }

    private fun headerView(info: MintCardTypeInfo, payment: MintCardPayment<MToken>): View {
        val maximumHeight =
            ((window?.windowView?.height ?: 0) * PasscodeScreenView.TOP_HEADER_MAX_HEIGHT_RATIO)
                .roundToInt()
        return PasscodeHeaderSendView(
            WeakReference(this),
            maximumHeight
        ).apply {
            val cardName = SpannableStringBuilder(LocaleController.getString(info.displayNameKey))
                .apply {
                    setSpan(
                        WForegroundColorSpan(WColor.SecondaryText),
                        0,
                        length,
                        Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                    )
                }
            config(
                Content.of(payment.token, AccountStore.activeAccount?.isMultichain == true),
                payment.priceText,
                cardName
            )
        }
    }

    private fun buildTransferOptions(
        type: ApiMwCardType,
        payment: MintCardPayment<MToken>,
        enclaveToken: String,
        gasless: MintCardGaslessStep.SubmitGasless? = null
    ): MApiSubmitTransferOptions? {
        val accountId = displayedAccount.accountId ?: return null
        return payment.transferOptions(accountId, type, enclaveToken, gasless)
    }

    private var flowNav: WNavigationController? = null
    private var isAutoConfirmSubmitting = false

    private fun presentFlow(rootVC: WViewController) {
        val win = window ?: return
        val nav = WNavigationController(win)
        nav.setRoot(rootVC)
        flowNav = nav
        win.present(nav)
    }

    private fun startMinting(
        account: MAccount,
        info: MintCardTypeInfo,
        payment: MintCardPayment<MToken>,
        gasless: MintCardGaslessStep.SubmitGasless? = null
    ) {
        if (account.isHardware) {
            mintWithHardware(account, info, payment)
        } else {
            mintWithPassword(info, payment, gasless)
        }
    }

    private fun mintWithPassword(
        info: MintCardTypeInfo,
        payment: MintCardPayment<MToken>,
        gasless: MintCardGaslessStep.SubmitGasless?
    ) {
        val isHandled = ProtectedActionAuth.confirm(
            onConfirmed = { token ->
                flowNav = null
                isAutoConfirmSubmitting = true
                view.lockView()
                bindButton(boundButtonIndex)
                submitMintWithToken(info.type, payment, token, gasless)
            },
            onPasscodeRequired = { showPasscodeMint(info, payment, gasless) }
        )
        // Without the bridge nothing confirms, so the button is left ready for another press
        if (!isHandled) {
            stopAutoConfirmProgress()
            bindButton(boundButtonIndex)
        }
    }

    private fun showPasscodeMint(
        info: MintCardTypeInfo,
        payment: MintCardPayment<MToken>,
        gasless: MintCardGaslessStep.SubmitGasless?
    ) {
        lateinit var passcodeConfirmVC: PasscodeConfirmVC
        passcodeConfirmVC = PasscodeConfirmVC(
            context,
            PasscodeViewState.CustomHeader(
                headerView(info, payment),
                LocaleController.getString("Confirm Upgrading"),
                showNavbarTitle = false
            ),
            task = { enclaveToken ->
                // The passcode is checked asynchronously, so the sheet may be closing by now: it is
                // marked dismissed before its close animation and destroyed only after it. A sheet
                // only covered by another screen goes on: dropping the confirmed passcode there would
                // leave the sheet locked.
                val isSheetClosing = passcodeConfirmVC.isDestroyed ||
                    passcodeConfirmVC.navigationController?.isDismissed != false
                if (isDestroyed || isSheetClosing) return@PasscodeConfirmVC
                submitMintWithToken(info.type, payment, enclaveToken, gasless)
            }
        )
        presentFlow(passcodeConfirmVC)
    }

    private fun submitMintWithToken(
        type: ApiMwCardType,
        payment: MintCardPayment<MToken>,
        token: String,
        gasless: MintCardGaslessStep.SubmitGasless?
    ) {
        // Minting may close while the passcode or biometric prompt is open
        if (ConfigStore.isRestricted(RestrictedFeature.NFT_PURCHASE)) {
            closeAsRestricted()
            return
        }
        val options = buildTransferOptions(type, payment, token, gasless)
        if (options == null) {
            showMintSubmissionError(MBridgeError.Type.UNEXPECTED_ERROR)
            return
        }
        submitMint(options)
    }

    private fun mintWithHardware(
        account: MAccount,
        info: MintCardTypeInfo,
        payment: MintCardPayment<MToken>
    ) {
        val tonAddress = account.tonAddress ?: return
        val options = buildTransferOptions(info.type, payment, "") ?: run {
            showError(null)
            return
        }
        // The Ledger flow signs and sends in one call, so the snapshot and its time are taken
        // before it starts
        val snapshot = ActivityStore.snapshotCardMint(account.accountId)
        val ledgerConnectVC = LedgerConnectVC(
            context,
            LedgerConnectVC.Mode.ConnectToSubmitTransfer(
                tonAddress,
                signData = LedgerConnectVC.SignData.SignTransfer(
                    accountId = account.accountId,
                    transferOptions = options,
                    tokenId = payment.token.tokenId
                ),
                onDone = {
                    onMintSucceeded(snapshot)
                }
            ),
            headerView = headerView(info, payment)
        )
        presentFlow(ledgerConnectVC)
    }

    private fun submitMint(options: MApiSubmitTransferOptions) {
        // Taken before sending, so that the minted card can never look older than the payment
        // for it, nor be taken for the card of an earlier one when it comes before the callback
        val snapshot = ActivityStore.snapshotCardMint(options.accountId)
        WalletCore.call(
            ApiMethod.Transfer.SubmitTransfer(MBlockchain.ton, options)
        ) { res, err ->
            if (err != null || res == null || res.error != null) {
                if (!isDestroyed) {
                    showMintSubmissionError(
                        err?.parsed ?: MBridgeError.fromErrorName(res?.error)
                            ?: MBridgeError.Type.UNEXPECTED_ERROR
                    )
                }
                return@call
            }
            val mfaHash = res.mfaRequestHash
            if (mfaHash != null) {
                if (isDestroyed) return@call
                stopAutoConfirmProgress()
                val mfaVC = MfaActionConfirmVC(
                    context,
                    requestHash = mfaHash,
                    onFinishOverride = {
                        onMintSucceeded(snapshot)
                    }
                )
                val nav = flowNav
                if (nav != null) {
                    nav.push(mfaVC, onCompletion = {
                        nav.removePrevViewControllerOnly()
                    })
                } else {
                    presentFlow(mfaVC)
                }
                return@call
            }
            if (res.activityId.isNullOrBlank()) {
                showMintSubmissionError(MBridgeError.Type.UNEXPECTED_ERROR)
                return@call
            }
            onMintSucceeded(snapshot)
        }
    }

    /** Minting closed while this screen was open: the screen goes, with a passcode or Ledger confirmation it awaits */
    private fun closeAsRestricted() {
        stopAutoConfirmProgress()
        val win = window ?: return
        val flow = flowNav
        flowNav = null
        if (flow != null && win.navigationControllers.contains(flow)) {
            win.dismissNav(navigationController, animated = false)
            win.dismissNav(flow)
        } else {
            win.dismissNav(navigationController)
        }
    }

    private fun stopAutoConfirmProgress() {
        if (!isAutoConfirmSubmitting) return
        isAutoConfirmSubmitting = false
        view.unlockView()
        bindButton(boundButtonIndex)
    }

    private fun showMintSubmissionError(error: MBridgeError) {
        stopAutoConfirmProgress()
        val passcodeVC = flowNav?.viewControllers?.lastOrNull() as? PasscodeConfirmVC
        if (passcodeVC != null) {
            passcodeVC.restartAuth()
            passcodeVC.showError(error)
        } else {
            showError(error)
        }
    }

    private fun onMintSucceeded(snapshot: ActivityStore.CardMintSnapshot) {
        NftStore.setCardMinting(snapshot.accountId, true)
        ActivityStore.markCardMintSubmitted(snapshot)
        Haptics.play(view, HapticType.SUCCESS)
        val message = LocaleController.getString("\$mint_card_result").replace("**", "")
        val showToast = {
            ToastManager.show(
                ToastManager.Toast(
                    iconResId = R.drawable.ic_check,
                    text = message,
                    isLarge = true
                ),
                onUndelivered = { Toast.makeText(context, message, Toast.LENGTH_LONG).show() }
            )
        }
        val win = window
        if (win != null && win.navigationControllers.lastOrNull() === flowNav) {
            win.dismissNav(navigationController, animated = false)
            win.dismissLastNav(onCompletion = showToast)
        } else if (win != null && win.navigationControllers.lastOrNull() === navigationController) {
            win.dismissLastNav(onCompletion = showToast)
        } else {
            // Left open under another screen; a closing one stays locked, so that a press cannot pay twice
            stopAutoConfirmProgress()
            showToast()
        }
    }

    companion object {
        private const val ARROW_FADE_DISTANCE = 0.07f
        private const val BUTTON_HEIGHT_DP = 50

        /** The least room the countdown leaves at each end of the button */
        private const val COUNTDOWN_TEXT_INSET_DP = 16

        // The longest time in each form of the countdown, every number at two digits
        private val COUNTDOWN_WIDEST_FORMS = listOf(
            MintCountdown(years = 88, months = 88, days = 0, hours = 0, minutes = 0, seconds = 0),
            MintCountdown(years = 0, months = 88, days = 88, hours = 0, minutes = 0, seconds = 0),
            MintCountdown(years = 0, months = 0, days = 88, hours = 88, minutes = 88, seconds = 0),
            MintCountdown(years = 0, months = 0, days = 0, hours = 88, minutes = 88, seconds = 88)
        )
        private const val BUTTON_GAP_DP = 16 // gap above and below the pinned button
        private const val DISCOUNT_NOTICE_GAP_DP = 8
        private const val PROS_SPACING_SHARES = 3 // above each of the three rows
        private const val MAX_PROS_TIGHTENING_DP = 20

        /** How long the button waits for the tokens of a sent top-up swap */
        private const val SWAP_WAIT_MILLIS = 60_000L

        // No more than the gap: the notice draws over the button, so a longer rise would cover it
        private const val NOTICE_RISE_DP = DISCOUNT_NOTICE_GAP_DP
        private const val NOTICE_RISE_SCALE = 0.96f
        private const val NOTICE_RISE_DURATION = 700L
        private const val NOTICE_COUNT_UP_DELAY = 300L
        private const val NOTICE_COUNT_UP_DURATION = 700L
        private const val MAX_COLUMN_WIDTH_DP = 500 // as wide as the window on a tablet
        private const val MIN_COLUMN_WIDTH_DP = 320
        private const val PROS_BOTTOM_MARGIN_DP = 20

        fun present(
            navigationController: WNavigationController,
            accountId: String? = AccountStore.activeAccountId
        ) {
            // The card entry points and the mint link all end here, so a link cannot open what the buttons hide
            if (ConfigStore.isRestricted(RestrictedFeature.NFT_PURCHASE)) return
            if (navigationController.window.topViewController is MintCardVC) return
            val nav = object : WNavigationController(
                navigationController.window,
                PresentationConfig.PreferredFullScreen
            ) {
                override val centeredWindowWidth: Int = 500.dp
            }
            nav.setRoot(MintCardVC(navigationController.context, accountId))
            navigationController.window.present(nav)
        }
    }
}
