package io.mywallet.app_air.uiagent.viewControllers.news

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Outline
import android.graphics.drawable.GradientDrawable
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.ViewOutlineProvider
import android.view.ViewTreeObserver
import android.widget.FrameLayout
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.constraintlayout.widget.ConstraintLayout.LayoutParams.MATCH_CONSTRAINT
import androidx.core.animation.doOnEnd
import androidx.core.view.doOnNextLayout
import androidx.core.view.isGone
import androidx.core.view.isInvisible
import androidx.core.view.setPadding
import androidx.core.view.updateLayoutParams
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uiagent.agentV2.LiveAgentV2Client
import io.mywallet.app_air.uiagent.agentV2.isAgentV2ThreadStarted
import io.mywallet.app_air.uiagent.agentV2.parseAgentV2Timestamp
import io.mywallet.app_air.uiagent.viewControllers.agent.AGENT_COMPOSER_FIELD_TOP
import io.mywallet.app_air.uiagent.viewControllers.agent.AGENT_SCROLL_BUTTON_END
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentMessage
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentMessageRole
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNavigation
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNewsChatRequest
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNewsFlightSource
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNewsPostContent
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentRecyclerAnimationScrollHelper
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentSession
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentVC
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentVM
import io.mywallet.app_air.uiagent.viewControllers.agent.DIGEST_HEADLINE_SEPARATOR
import io.mywallet.app_air.uiagent.viewControllers.agent.MarkdownParser
import io.mywallet.app_air.uiagent.viewControllers.agent.agentChatBackgroundColor
import io.mywallet.app_air.uiagent.viewControllers.agent.agentFieldLine
import io.mywallet.app_air.uiagent.viewControllers.agent.agentHeaderBottom
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.AgentDateHeaderCell
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.AgentMessageTextCache
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.AgentSystemMessageCell
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.isAgentPicturePinchStart
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AGENT_HISTORY_LOAD_THRESHOLD
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentBulletin
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentLoadErrorView
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentMessagesSkeletonView
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentPreDrawBinding
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentScrollToBottomButton
import io.mywallet.app_air.uiagent.viewControllers.news.AgentNewsPinnedDigestBar.Transition
import io.mywallet.app_air.uiagent.viewControllers.threadList.AgentThreadDateFormatting
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.drawable.StickyBottomGradientDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.getLocationInWindow
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.glass.GlassProviders
import io.mywallet.app_air.uicomponents.glass.WGlassView
import io.mywallet.app_air.uicomponents.viewControllers.mediaViewer.MediaViewerVC
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WRecyclerView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.y
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.WInterpolator
import io.mywallet.app_air.walletcontext.utils.IndexPath
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsDigestHeadline
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsFeedDigest
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsFeedItem
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadListItem
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadNewsCard
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadSummary
import io.mywallet.app_air.walletcore.pushNotifications.AgentNewsFeedView
import io.mywallet.app_air.walletcore.pushNotifications.AgentNewsNotificationSettings
import java.lang.ref.WeakReference
import java.util.Date
import java.util.TimeZone
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * The News tab: News's feed of posts, newest first, as Threads shows them, under a header of its
 * pinned digests and the switch to the digests alone. Older news load below. A day's line splits
 * the hairline between the posts and hands over to the day's capsule pinned under the header; the
 * posts that came since the user last read the feed show a dot, and the "caught up" line stands
 * under them. The feed opens at the newest news, or at [requestedDigestId] once it comes, and on
 * all news each time. Back on the tab after a long while in another tab or app, it opens as a new
 * visit. A hidden tab's feed is pushed over another screen, with a back button.
 */
@SuppressLint("ViewConstructor")
class AgentNewsFeedVC(context: Context, requestedDigestId: String? = null) :
    WViewController(context),
    WRecyclerViewAdapter.WRecyclerViewDataSource,
    WalletCore.EventObserver {
    @Suppress("PropertyName")
    override val TAG = "AgentNewsFeed"
    override val ignoreSideGuttering = true

    private sealed interface Row {
        val id: String

        /**
         * [isCollapsed]: the newest day, whose line the capsule pinned under the header stands in
         * for
         */
        data class Day(val timestamp: Long, val isCollapsed: Boolean) : Row {
            override val id = "day-$timestamp"
        }

        data object CaughtUp : Row {
            override val id = "caught-up"
        }

        data class News(
            val item: AgentV2NewsFeedItem,
            val isUnread: Boolean,
            val isFollowedByDivider: Boolean
        ) : Row {
            override val id = "news-${item.eventId}"
        }

        data class Digest(
            val digest: AgentV2NewsFeedDigest,
            val isUnread: Boolean,
            val isFollowedByDivider: Boolean
        ) : Row {
            override val id = "digest-${digest.id}"
        }

        data class Failure(val text: String) : Row {
            override val id = "failure"
        }
    }

    private data class Anchor(val id: String, val offset: Int)

    /** Where a view's rows stood as the feed switched away from it: at the newest, or at a post */
    private sealed interface ViewPosition {
        data object Newest : ViewPosition
        data class At(val anchor: Anchor) : ViewPosition
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var model = makeModel(requestedDigestId)

    private var rows = emptyList<Row>()
        set(value) {
            field = value
            dayRowPositions = findDayRowPositions(value)
        }

    // The position of the day line each row comes under, or -1
    private var dayRowPositions = IntArray(0)
    private var hasInitialScroll = false

    // Where the other view's rows stood, kept while the feed is open, so a switch back returns there
    private val viewPositions = mutableMapOf<AgentNewsFeedView, ViewPosition>()

    // The view the feed last started its rows for, which a reset of that same view starts again
    private var resetView = model.view
    private var isVisible = false

    // When the user left the tab for another tab or app, rather than for a chat over it, which
    // decides whether the feed opens as a new visit when the tab shows again
    private var leftAt: Long? = null
    private var isChatPushed = false
    private val chatGate = AgentNewsChatGate()
    private var discussionSession: AgentVM? = null
    private var flightSourceCell: WeakReference<AgentNewsFlightSource>? = null
    private var wasLoadingMore = false
    private var isScrollButtonPlacePending = false
    private var scrollButtonPlaceRetries = 0
    private var placedScrollButtonEnd = -1
    private var placedScrollButtonBottom = -1
    private var isUserScrolling = false

    /**
     * The tabs over the feed, which rise away as its posts scroll down and come back as they
     * scroll up, as on iOS; the header rises into their place
     */
    var chromeHost: AgentNewsChromeHost? = null
        set(value) {
            if (field === value) return
            field = value
            chromeAnimator?.cancel()
            chromeProgress = 0f
            applyChromeProgress(0f)
            if (isViewConfigured) insetsUpdated()
        }

    // How far the tabs have gone as the finger takes them, how far they are drawn gone, and how far
    // the header has risen into their place
    private var chromeProgress = 0f
    private var shownChromeProgress = 0f
    private var headerLift = 0f

    /** How far the header shows its row, from collapsed (0) to open (1), as the posts' top follows */
    private var headerExpansion = 0f
    private var headerExpansionAnimator: ValueAnimator? = null
    private var chromeAnimator: ValueAnimator? = null
    private var isDraggingList = false
    private var lastScrollDy = 0

    // The column beside the feed where a post's discussion opens on a wide screen, as on an iPad,
    // how far it has slid in, and where it is going
    private var discussionColumn: AgentNewsDiscussionColumn? = null
    private var discussionColumnProgress = 0f

    // The column's share of the screen that the user's drag of its edge chose, which it keeps as the
    // screen resizes and when it opens again; null keeps its own width
    private var discussionColumnShare: Float? = null
    private var isDiscussionColumnOpen = false
    private var discussionColumnAnimator: ValueAnimator? = null

    // How far the column of the posts stands from the feed's sides, on a wide screen
    private var columnInset = 0

    // The long posts the user expanded, which show whole
    private val expandedEventIds = mutableSetOf<Int>()

    // The user's chats, which tell the feed which of its discussions the user has written in
    private val threadsClient = LiveAgentV2Client()
    private var knownThreads = emptyMap<String, AgentV2ThreadSummary>()
    private var threadsJob: Job? = null
    private val rvAdapter =
        WRecyclerViewAdapter(
            WeakReference(this),
            arrayOf(DAY_CELL, POST_CELL, FAILURE_CELL)
        )
    private val layoutManager = LinearLayoutManager(context)
    private val recyclerView = object : WRecyclerView(this) {
        override fun onInterceptTouchEvent(e: MotionEvent): Boolean =
            !isAgentPicturePinchStart(this, e) && super.onInterceptTouchEvent(e)
    }.apply {
        adapter = rvAdapter
        layoutManager = this@AgentNewsFeedVC.layoutManager
        clipToPadding = false
        itemAnimator = null
        addOnScrollListener(object : RecyclerView.OnScrollListener() {
            override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) {
                // As the finger lets go, the tabs settle the way they are closer to, or a fling goes
                if (newState != RecyclerView.SCROLL_STATE_DRAGGING && isDraggingList) {
                    isDraggingList = false
                    settleChrome(isFling = newState == RecyclerView.SCROLL_STATE_SETTLING)
                }
                when (newState) {
                    RecyclerView.SCROLL_STATE_DRAGGING -> {
                        isDraggingList = true
                        isUserScrolling = true
                        isPinnedDigestFollowingScroll = true
                        // The user's own scroll is never taken over by the scroll to the requested digest
                        model.stopSeekingRequestedDigest()
                        loadOlderNearEnd()
                    }

                    RecyclerView.SCROLL_STATE_IDLE -> {
                        isUserScrolling = false
                        updateFloatingDay()
                    }
                }
            }

            override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
                if (dy != 0) lastScrollDy = dy
                updateChromeProgress(dy)
                // Older news are below
                if (isUserScrolling && dy > 0) loadOlderNearEnd()
                if (isPinnedDigestFollowingScroll) updatePinnedDigestForScrollPosition()
            }
        })
    }

    // Telegram's jump to a row away from the screen, for the newest news and for a pinned digest
    private val jumpScroll = AgentRecyclerAnimationScrollHelper(recyclerView)

    private var hasStoppedScroll = false
    private val scrollStopper = object : RecyclerView.SimpleOnItemTouchListener() {
        override fun onInterceptTouchEvent(rv: RecyclerView, e: MotionEvent): Boolean {
            if (e.actionMasked == MotionEvent.ACTION_DOWN) hasStoppedScroll = jumpScroll.stop()
            return false
        }
    }
    private var isPopupVisible = false
    private val loadErrorView = AgentLoadErrorView(context).apply {
        onRetry = {
            retriedError = text
            model.refresh()
        }
    }

    // The failure Retry was tapped on, shown with its Retry dimmed until the feed has loaded again
    private var retriedError: String? = null

    private val contentContainer = WView(context)

    // Under the root's tabs the feed is a sheet as the other tabs' blocks, the page's color over it
    // and its top rounded at the header's top, which rises with the header
    private var sheetTop = 0
    private val sheetOutline = object : ViewOutlineProvider() {
        override fun getOutline(view: View, outline: Outline) {
            val radius = ViewConstants.BLOCK_RADIUS.dp
            outline.setRoundRect(
                0,
                sheetTop,
                view.width,
                view.height + radius.roundToInt(),
                radius
            )
        }
    }

    // The band under the header in the feed's color, under which the posts fade as they scroll up:
    // as the root tabs' gradient, from the sheet's top to the header's bottom, where the root's
    // tabs have one
    private val headerBand = AgentNewsHeaderBandDrawable()
    private val headerBackdrop = View(context).apply {
        id = View.generateViewId()
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    // The fade over the system navigation buttons alone, as a tab's own under them: the toolbar
    // has folded into its circle, which needs none
    private var bottomGradientDrawable: StickyBottomGradientDrawable? = null
    private val bottomGradientView = View(context).apply {
        id = View.generateViewId()
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        isGone = true
    }
    private val headerFadeDrawable = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, null)
    private val headerFade = View(context).apply {
        id = View.generateViewId()
        background = headerFadeDrawable
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val header = AgentNewsHeaderView(context)
    private val pinnedDigestBar get() = header.pinnedDigestBar

    // Placeholder posts until the first page comes
    private val skeleton = AgentMessagesSkeletonView(
        context,
        AgentMessagesSkeletonView.Style.NEWS_POSTS
    ).apply { isGone = true }
    private var isSkeletonShown = false
    private val copyBulletin = AgentBulletin()
    private val textCache = AgentMessageTextCache()
    private val scrollButton = AgentScrollToBottomButton(context).apply {
        isPointingUp = true
        setOnClickListener { scrollToNewest() }
    }
    private var scrollButtonGlass: WGlassView? = null

    // The digests as Telegram's pinned messages, in the header: the feed's digests, the oldest
    // first, the one the bar shows, and whether the bar follows the scroll, which it stops doing
    // while a tap on it takes the feed there
    private var pinnedDigests = emptyList<AgentV2NewsFeedDigest>()
    private var pinnedDigestRows = IntArray(0)
    private var pinnedDigestIndex: Int? = null
    private var isPinnedDigestFollowingScroll = true
    private val scrollButtonUpdater = ViewTreeObserver.OnPreDrawListener {
        updateScrollButton(isAnimated = true)
        markVisibleDigestsReached()
        true
    }
    private var scrollButtonBinding: AgentPreDrawBinding? = null

    // The day of the posts under the header, pinned there while they scroll under it
    private val floatingDay =
        AgentDateHeaderCell(context, isDayCapsule = true, isFloating = true).apply {
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            alpha = 0f
            isInvisible = true
        }
    private var floatingDayTimestamp: Long? = null
    private var isFloatingDayShown = false
    private var isFloatingDayHiding = false
    private var stuckDayTimestamp: Long? = null
    private val floatingDayUpdater = ViewTreeObserver.OnPreDrawListener {
        updateFloatingDay()
        true
    }
    private var floatingDayBinding: AgentPreDrawBinding? = null

    override fun setupViews() {
        super.setupViews()
        // On the tab the header heads the screen; pushed for a hidden tab, the bar under it only
        // goes back
        setupNavBar(!isRootTopGradientEnabled)
        setNavTitle(LocaleController.getString("News"), animated = false)
        view.addView(contentContainer, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        contentContainer.apply {
            clipChildren = false
            clipToPadding = false
            // Under the posts, so they come in over it as it fades
            addView(skeleton, ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, 0))
            addView(recyclerView, ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, 0))
            addView(headerBackdrop, ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, 0))
            addView(bottomGradientView, ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, 0))
            addView(headerFade, ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, HEADER_FADE.dp))
            addView(floatingDay, ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, WRAP_CONTENT))
            addView(header, ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, header.rowHeight))
            addView(loadErrorView, ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, WRAP_CONTENT))
            addView(
                scrollButton,
                ConstraintLayout.LayoutParams(
                    AgentScrollToBottomButton.SIZE.dp,
                    AgentScrollToBottomButton.SIZE.dp
                )
            )
            setConstraints {
                allEdges(recyclerView)
                toStart(header)
                toEnd(header)
                toStart(headerBackdrop)
                toEnd(headerBackdrop)
                toTop(headerBackdrop)
                toStart(bottomGradientView)
                toEnd(bottomGradientView)
                toBottom(bottomGradientView)
                toStart(headerFade)
                toEnd(headerFade)
                topToBottom(headerFade, headerBackdrop)
                toStart(floatingDay)
                toEnd(floatingDay)
                toStart(skeleton)
                toEnd(skeleton)
                toTop(skeleton)
                toBottom(skeleton)
                toStart(loadErrorView, LOAD_ERROR_SIDE_INSET)
                toEnd(loadErrorView, LOAD_ERROR_SIDE_INSET)
                toCenterY(loadErrorView)
                toEnd(scrollButton, AGENT_SCROLL_BUTTON_END.toFloat())
            }
        }
        // A wide screen keeps the posts to a column, whose sides still scroll the list
        contentContainer.addOnLayoutChangeListener { _, left, _, right, _, _, _, _, _ ->
            val inset = max(0, (right - left - COLUMN_MAX_WIDTH.dp) / 2)
            if (inset != columnInset) contentContainer.post { setColumnInset(inset) }
        }
        header.attachGlass(recyclerView)
        header.onCollapseChange = ::updateHeaderExpansion
        header.onToggleDigests = {
            setView(
                if (model.view == AgentNewsFeedView.Digests) {
                    AgentNewsFeedView.All
                } else {
                    AgentNewsFeedView.Digests
                }
            )
        }
        pinnedDigestBar.setOnClickListener { goToPinnedDigest() }
        scrollButtonGlass = WGlassView.attachTo(
            scrollButton,
            AgentScrollToBottomButton.SIZE.dp / 2f,
            GlassProviders.composer(WColor.SearchFieldBackground),
            recyclerView
        )
        scrollButtonBinding = AgentPreDrawBinding(recyclerView, scrollButtonUpdater)
        floatingDay.setupBlurWith(recyclerView)
        floatingDayBinding = AgentPreDrawBinding(recyclerView, floatingDayUpdater)
        recyclerView.addOnItemTouchListener(scrollStopper)
        installModel()
        WalletCore.registerObserver(this)
        observeNewsSettings()
        updateFeed()
        updateTheme()
        insetsUpdated()
    }

    override fun onRootTopGradientModeChanged(enabled: Boolean) {
        setupNavBar(!enabled)
        setNavTitle(LocaleController.getString("News"), animated = false)
        if (isViewConfigured) insetsUpdated()
    }

    /** Opens the digest a notification asked for, as a new visit at it */
    fun openDigest(id: String) {
        // The digest's visit is the new one, which coming back to the tab doesn't replace
        leftAt = null
        startVisit(requestedDigestId = id)
    }

    private fun makeModel(requestedDigestId: String?) = AgentNewsFeedModel(
        scope,
        requestedDigestId = requestedDigestId,
        initialView = AgentNewsFeedView.All
    )

    private fun installModel() {
        model.onChange = ::updateFeed
        model.onReset = {
            val leftView = resetView.takeIf { it != model.view && rows.isNotEmpty() }
            if (resetView == model.view) {
                // The view's own rows start again
                viewPositions.remove(model.view)
            } else if (leftView != null && hasInitialScroll) {
                viewPositions[leftView] = if (isNearNewest()) {
                    ViewPosition.Newest
                } else {
                    visibleAnchor()?.let { ViewPosition.At(it) } ?: ViewPosition.Newest
                }
            }
            resetView = model.view
            hasInitialScroll = false
            wasLoadingMore = false
            isPinnedDigestFollowingScroll = true
            // The tabs come back with the feed starting over
            expandChrome()
        }
    }

    /**
     * Starts the feed again on a new model, as a new visit at the newest news or at
     * [requestedDigestId]
     */
    private fun startVisit(requestedDigestId: String?) {
        model.cancel()
        model.onChange = null
        model.onReset = null
        model = makeModel(requestedDigestId)
        resetView = model.view
        installModel()
        viewPositions.clear()
        expandedEventIds.clear()
        pinnedDigests = emptyList()
        pinnedDigestIndex = null
        hasInitialScroll = false
        wasLoadingMore = false
        isPinnedDigestFollowingScroll = true
        jumpScroll.finish()
        rows = emptyList()
        rvAdapter.reloadData()
        expandChrome()
        updateFeed()
        if (isVisible) model.refresh()
    }

    /**
     * Shows all news or the digests alone, where that view's rows stood when the feed last left it
     */
    private fun setView(view: AgentNewsFeedView) {
        if (model.view == view) return
        jumpScroll.finish()
        model.setView(view, shouldDeferRefresh = !isVisible)
    }

    /** A new digest time brings that time's digests when the feed is visible */
    private fun observeNewsSettings() {
        scope.launch {
            val settings = AgentNewsNotificationSettings.shared
            settings.state
                .map(::makeAgentNewsFeedSettingsKey)
                .distinctUntilChanged()
                .collect { if (isVisible) model.refresh() }
        }
    }

    override fun viewWillAppear() {
        super.viewWillAppear()
        discussionColumn?.navigation?.viewWillAppear()
        isVisible = true
        isChatPushed = false
        // The screen may have lost the room for the column while another tab showed. A screen
        // still popping off the tabs keeps it until News has appeared.
        if (isDiscussionColumnOpen) view.post { updateDiscussionColumnRoom() }
        chatGate.release()
        restoreFlightSource()
        openNewVisitIfAwayLong()
        refreshThreads()
        // Coming back from a discussion, its post may now continue it
        rvAdapter.updateVisibleCells()
        model.refresh()
    }

    override fun viewWillDisappear() {
        isVisible = false
        // The tabs settle at once rather than going on moving over the screen taking the feed's place
        chromeAnimator?.end()
        jumpScroll.finish()
        model.cancel()
        // Another tab or screen took the place of the feed, rather than a chat it pushed
        if (!isChatPushed) leftAt = SystemClock.elapsedRealtime()
        discussionColumn?.navigation?.viewWillDisappear()
        super.viewWillDisappear()
    }

    override fun viewDidAppear() {
        super.viewDidAppear()
        discussionColumn?.navigation?.viewDidAppear()
        // The screen may have lost the room for the column while another tab or a pushed screen
        // showed, and it moves the discussion once the screens have settled over it
        if (isDiscussionColumnOpen) view.post { updateDiscussionColumnRoom() }
    }

    // Back takes back what the column's discussion opened, then closes the column
    override fun onBackPressed(): Boolean {
        val column = discussionColumn?.takeIf { isDiscussionColumnOpen }
            ?: return super.onBackPressed()
        val navigation = column.navigation
        if (navigation.viewControllers.size > 1) return navigation.onBackPressed()
        if (navigation.viewControllers.lastOrNull()?.onBackPressed() == false) return false
        closeDiscussion()
        return false
    }

    override fun onSizeChanged(w: Int, h: Int, oldW: Int, oldH: Int) {
        super.onSizeChanged(w, h, oldW, oldH)
        if (w == oldW || discussionColumn == null || !isDiscussionColumnOpen) return
        // Out of the layout pass that found the room gone, or the column's width changed
        view.post { updateDiscussionColumnRoom() }
    }

    override fun onDestroy() {
        WalletCore.unregisterObserver(this)
        jumpScroll.finish()
        scrollButtonBinding?.release()
        scrollButtonBinding = null
        floatingDayBinding?.release()
        floatingDayBinding = null
        // Ended first, as its last frame can move the floating day
        chromeAnimator?.end()
        headerExpansionAnimator?.end()
        floatingDay.animate().cancel()
        skeleton.animate().cancel()
        recyclerView.animate().cancel()
        releaseDiscussion()
        cancelDiscussionColumnAnimator()
        discussionColumn?.destroy()
        discussionColumn = null
        copyBulletin.dismiss()
        scope.cancel()
        super.onDestroy()
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.AppForeground -> if (isVisible) {
                openNewVisitIfAwayLong()
                model.refresh()
            }

            WalletEvent.AppBackground -> if (isVisible) leftAt = SystemClock.elapsedRealtime()

            is WalletEvent.AgentThreadDeleted -> {
                model.removeDiscussion(walletEvent.threadId)
                if (discussionSession?.currentThread?.id == walletEvent.threadId) {
                    releaseDiscussion()
                }
            }

            is WalletEvent.AccountWillChange -> {
                releaseDiscussion()
                // As the chats pushed over the feed are popped, the column's discussion goes
                closeDiscussion()
            }

            else -> Unit
        }
    }

    /** A tap on the current tab goes to the newest news */
    override fun scrollToTop() {
        scrollToNewest()
    }

    /** Brings the tabs back, as another tab takes the screen or a chat opens over the feed */
    fun expandChrome() {
        setChromeProgress(0f, isSettling = true)
    }

    // The tabs follow the user's finger, and come back whenever the list reaches its newest
    private fun updateChromeProgress(dy: Int) {
        if (!hasInitialScroll) return
        if (isNearNewest()) {
            setChromeProgress(0f, isSettling = true)
            return
        }
        if (!isDraggingList) return
        val travel = getChromeTravel().takeIf { it > 0 } ?: return
        val progress = (chromeProgress + dy.toFloat() / travel).coerceIn(0f, 1f)
        // A quick swipe would take the tabs away in a frame or two, so they go on the spring
        setChromeProgress(progress, isSettling = abs(progress - chromeProgress) > CHROME_STEP_LIMIT)
    }

    // They stay while the list goes to its newest
    private fun settleChrome(isFling: Boolean) {
        if (!hasInitialScroll) return
        val isHidden = when {
            isNearNewest() -> false
            isFling -> lastScrollDy > 0
            else -> chromeProgress > 0.5f
        }
        setChromeProgress(if (isHidden) 1f else 0f, isSettling = true)
    }

    private fun setChromeProgress(progress: Float, isSettling: Boolean) {
        if (progress == chromeProgress) return
        chromeProgress = progress
        chromeAnimator?.cancel()
        chromeAnimator = null
        if (!isSettling || !canAgentNewsAnimate || !isVisible) {
            applyChromeProgress(progress)
            return
        }
        chromeAnimator = ValueAnimator.ofFloat(shownChromeProgress, progress).apply {
            duration = CHROME_SETTLE_MS
            interpolator = WInterpolator.smooth
            addUpdateListener { applyChromeProgress(it.animatedValue as Float) }
            doOnEnd { if (chromeAnimator === it) chromeAnimator = null }
            start()
        }
    }

    private fun applyChromeProgress(progress: Float) {
        shownChromeProgress = progress
        val host = chromeHost
        val applied = host?.setNewsChromeProgress(progress) ?: 0f
        setHeaderLift(getChromeTravel() * applied)
    }

    /** The root tabs' gradient stands over the feed's top, carried down to the header's bottom */
    private val isHeaderBandShown: Boolean
        get() = isRootTopGradientEnabled && WGlobalStorage.isGradientNavigationBarActive()

    // As the root tabs' gradient: see-through at the sheet's top, and fading out to the header's
    // bottom, where it rises with the header. Without it the band is the feed's color.
    private fun updateHeaderBand(height: Int = headerBackdrop.layoutParams?.height ?: 0) {
        val isShown = isHeaderBandShown
        // The root's own gradient over the tabs would darken the band where they overlap
        topReversedCornerView?.isInvisible = isShown
        headerFade.isGone = isShown
        // The page's color shows around the sheet, which stands in from the sides as the other
        // tabs' blocks do, and at the column's sides in a wide window
        val isInset = isSheetShown
        view.setBackgroundColor(if (isInset) WColor.SecondaryBackground.color else feedColor)
        if (feedColor != appliedFeedColor) applyFeedColors()
        if (isInset) {
            view.setPaddingLocalized(
                ViewConstants.HORIZONTAL_PADDINGS.dp,
                0,
                ViewConstants.HORIZONTAL_PADDINGS.dp,
                0
            )
        } else {
            view.setPadding(0)
        }
        updateSheet()
        if (!isShown) {
            headerBackdrop.background = null
            headerBackdrop.setBackgroundColor(feedColor)
            return
        }
        headerBackdrop.translationY = 0f
        headerBand.solidBottom = sheetTop.toFloat()
        headerBand.fadeBottom = height - headerLift
        if (headerBackdrop.background !== headerBand) headerBackdrop.background = headerBand
    }

    // Elsewhere the bar of a pushed feed, or of the tablet's column, rounds the feed's top
    private fun updateSheet() {
        val isShown = isHeaderBandShown
        val top = if (isShown) max(0, (getHeaderTop() - headerLift).roundToInt()) else 0
        if (contentContainer.clipToOutline != isShown) {
            contentContainer.outlineProvider =
                if (isShown) sheetOutline else ViewOutlineProvider.BACKGROUND
            contentContainer.clipToOutline = isShown
        }
        if (top != sheetTop) {
            sheetTop = top
            contentContainer.invalidateOutline()
        }
    }

    // The root's gradient gives way to the feed's own in the page's color behind the system
    // navigation buttons alone: it starts at their top edge and ends at their bottom one
    private fun updateBottomGradient() {
        val isShown = chromeHost != null && WGlobalStorage.isGradientNavigationBarActive()
        bottomGradientView.isGone = !isShown
        if (!isShown) return
        val inset = navigationController?.window?.systemBars?.bottom ?: 0
        bottomGradientView.updateLayoutParams { height = inset }
        bottomGradientDrawable?.setStops(floatArrayOf(0f, 1f, 1f))
    }

    /**
     * The button stands in the toolbar's row, at its trailing end, where the toolbar's buttons fold
     * away into the search circle, or in a chat's microphone's place without a toolbar
     */
    private fun placeScrollButton(bottom: Int = bottomEdge()) {
        val size = AgentScrollToBottomButton.SIZE.dp
        val host = chromeHost
        val frame = host?.newsToolbarTrailingFrame
        // Until the toolbar and the feed are laid out the toolbar's row isn't known, so the button
        // takes its place there once they are, rather than standing over the toolbar meanwhile, for
        // a few frames at most
        if (host != null && (frame == null || !contentContainer.isLaidOut)) {
            val canRetry = scrollButtonPlaceRetries < SCROLL_BUTTON_PLACE_RETRIES
            if (!isScrollButtonPlacePending && canRetry) {
                isScrollButtonPlacePending = true
                scrollButtonPlaceRetries++
                contentContainer.post {
                    isScrollButtonPlacePending = false
                    if (chromeHost === host) placeScrollButton()
                }
            }
            return
        }
        scrollButtonPlaceRetries = 0
        var end = AGENT_SCROLL_BUTTON_END.dp
        var bottomMargin = bottom + agentFieldLine().dp
        if (host != null && frame != null) {
            // Across from the screen's trailing edge rather than the window's, as the tabs' pages
            // slide sideways
            end = host.newsToolbarTrailingCenterInset - size / 2
            val top = IntArray(2).also(contentContainer::getLocationInWindow)[1]
            bottomMargin = top + contentContainer.height - frame.centerY() - size / 2
        }
        if (end == placedScrollButtonEnd && bottomMargin == placedScrollButtonBottom) return
        placedScrollButtonEnd = end
        placedScrollButtonBottom = bottomMargin
        contentContainer.setConstraints {
            toEndPx(scrollButton, end)
            toBottomPx(scrollButton, bottomMargin)
        }
    }

    // How far the header's bar rises to stand where the tabs stand, its top on theirs
    private fun getChromeTravel(): Int {
        val tabsTop = chromeHost?.newsTabsTopInWindow ?: return 0
        if (!contentContainer.isLaidOut) return 0
        val containerTop = IntArray(2).also(contentContainer::getLocationInWindow)[1]
        return max(0, containerTop + getHeaderTop() + header.barTop - tabsTop)
    }

    // The header, the band under it and the pinned day rise into the tabs' place as they go
    private fun setHeaderLift(lift: Float) {
        if (headerLift == lift) return
        headerLift = lift
        header.translationY = -lift
        if (isHeaderBandShown) {
            updateSheet()
            headerBand.solidBottom = sheetTop.toFloat()
            headerBand.fadeBottom = headerBackdrop.height - lift
        } else {
            headerBackdrop.translationY = -lift
        }
        headerFade.translationY = -lift
        if (isFloatingDayShown) updateFloatingDay()
    }

    private fun openNewVisitIfAwayLong() {
        val leftAt = leftAt ?: return
        this.leftAt = null
        if (SystemClock.elapsedRealtime() - leftAt < NEW_VISIT_AWAY_MS) return
        startVisit(requestedDigestId = null)
    }

    /**
     * The chats load each time the tab shows, so a discussion the user wrote in elsewhere opens
     * with its messages
     */
    private fun refreshThreads() {
        if (threadsJob?.isActive == true) return
        threadsJob = scope.launch {
            if (knownThreads.isEmpty()) {
                runCatching { threadsClient.getCachedThreads() }.getOrNull()?.let(::learnThreads)
            }
            try {
                learnThreads(threadsClient.listThreads(limit = THREADS_PAGE_SIZE).threads)
            } catch (error: CancellationException) {
                throw error
            } catch (_: Throwable) {
                // The posts keep what the feed already knew of their discussions
            }
        }
    }

    private fun learnThreads(items: List<AgentV2ThreadListItem>) {
        knownThreads = items.associate { it.thread.id to it.thread }
        // A post whose discussion the user has written in continues it
        rvAdapter.updateVisibleCells()
    }

    /** The user has written in the post's discussion */
    private fun isDiscussionStarted(item: AgentV2NewsFeedItem): Boolean =
        item.discussion?.threadId?.let(::findStartedThread) != null

    /** A discussion's thread once the user has written in it */
    private fun findStartedThread(threadId: String): AgentV2ThreadSummary? {
        AgentSession.findLoadedModel(threadId)?.takeIf { it.isThreadStarted }
            ?.let { return it.currentThread }
        return knownThreads[threadId]?.takeIf(::isAgentV2ThreadStarted)
    }

    private fun openPhoto(item: AgentV2NewsFeedItem) {
        val window = window ?: return
        val photos = rows.mapNotNull { row ->
            (row as? Row.News)?.item?.takeIf { !it.imageUrl.isNullOrBlank() }
        }
        val startIndex = photos.indexOfFirst { it.eventId == item.eventId }
        if (startIndex < 0) return
        val items = photos.map {
            agentNewsMediaViewerItem(window, it.imageUrl!!, it.toNewsPost(model.locale))
        }
        MediaViewerVC.present(window, items, startIndex) { index ->
            val position = findNewsRow(photos[index].eventId)
            (layoutManager.findViewByPosition(position) as? AgentNewsStreamCell)
                ?.makePictureSource()
        }
    }

    private fun openDigestPictures(
        digest: AgentV2NewsFeedDigest,
        pictures: AgentNewsDigestPictures
    ) {
        val window = window ?: return
        val date = parseAgentV2Timestamp(digest.deliveredAt)
        val items = pictures.headlines.map { agentNewsDigestMediaViewerItem(window, it, date) }
        MediaViewerVC.present(window, items, pictures.index) { index ->
            (layoutManager.findViewByPosition(findDigestRow(digest.id)) as? AgentNewsStreamCell)
                ?.makeDigestPictureSource(pictures.headlines[index])
        }
    }

    private fun openDiscussion(item: AgentV2NewsFeedItem) =
        chatGate.open { open(AgentNewsChatTarget.FeedNews(item)) }

    private fun openDigestHeadline(headline: AgentV2NewsDigestHeadline) =
        chatGate.open { open(resolveAgentDigestHeadlineTarget(headline, model.items)) }

    // The discussion's post is laid out as the digest's card is in the view it is opened from
    private fun openDigestDiscussion(digest: AgentV2NewsFeedDigest) {
        val feedView = model.view
        chatGate.open {
            open(resolveAgentDigestDiscussionTarget(digest, feedView, ::findStartedThread))
        }
    }

    /**
     * Shows the chat in the column beside the feed while the feed has room for one, as on an iPad's
     * wide screen; otherwise pushes it over the feed, so Back returns to it, and over the tabs and
     * their toolbar on the tab. Returns whether a pushed chat holds the feed's taps until the feed
     * shows again: false when it can't open, and for a chat beside the feed, which stays, so a tap
     * on another post opens that one in the column.
     */
    private fun open(target: AgentNewsChatTarget): Boolean {
        val (chat, flightRow) = makeChat(target) ?: return false
        if (hasRoomForDiscussionColumn()) {
            showDiscussionBeside(chat)
            return false
        }
        val navigation = navigationController?.tabBarController?.mainNavigationController
            ?: navigationController
            ?: return false
        isChatPushed = true
        expandChrome()
        flightRow?.let { prepareFlight(it, chat) }
        navigation.push(chat)
        return true
    }

    /**
     * The feed has room for a discussion beside it as its navigation's root on a wide screen, as an
     * iPad's split view column
     */
    private fun hasRoomForDiscussionColumn(): Boolean = window?.isWideLayout == true &&
        navigationController?.viewControllers?.firstOrNull() === this &&
        view.width >= DISCUSSION_COLUMN_MIN_SCREEN_WIDTH.dp

    // The column's width beside the feed on a screen as wide as the feed's view
    private fun getDiscussionColumnWidth(): Int = agentNewsDiscussionColumnWidth(
        view.width,
        discussionColumnShare,
        view.resources.displayMetrics.density
    )

    /**
     * Resizes the open column to the width the user's drag of its edge proposes, as far as the column
     * and the feed keep their room, and keeps its share of the screen for later
     */
    private fun resizeDiscussionColumn(proposedWidth: Int) {
        val column = discussionColumn?.takeIf { isDiscussionColumnOpen } ?: return
        val width =
            agentNewsDiscussionColumnWidth(
                view.width,
                proposedWidth,
                view.resources.displayMetrics.density
            )
        discussionColumnShare = width.toFloat() / view.width
        column.updateLayoutParams { this.width = width }
        updateFeedMargins()
    }

    // How much of the feed's side the column takes as it slides in
    private fun getDiscussionColumnInset(): Int =
        (getDiscussionColumnWidth() * discussionColumnProgress).roundToInt()

    /**
     * Opens [chat] in the column beside the feed, in place of the discussion the column held, which
     * cross-fades into it; a closed column slides in from the feed's end as the feed narrows beside
     * it. The post doesn't fly there.
     */
    private fun showDiscussionBeside(chat: WViewController) {
        discussionColumn?.takeIf { isDiscussionColumnOpen }?.let {
            it.show(chat)
            return
        }
        val window = window ?: return
        // A closing column is replaced, so its closing doesn't take the new discussion with it
        removeDiscussionColumn()
        val column = AgentNewsDiscussionColumn(context, window).apply {
            onClose = { closeDiscussion() }
            onResize = { resizeDiscussionColumn(it) }
        }
        view.addView(column, ConstraintLayout.LayoutParams(getDiscussionColumnWidth(), 0))
        view.setConstraints {
            toTop(column)
            toBottom(column)
            toEnd(column)
        }
        discussionColumn = column
        column.show(chat)
        setDiscussionColumnOpen(true)
    }

    /** Closes the column beside the feed, which gives the feed its room back */
    private fun closeDiscussion() {
        if (!isDiscussionColumnOpen) return
        setDiscussionColumnOpen(false)
    }

    // The column slides in from the feed's end as the feed narrows beside it, or out as it widens
    private fun setDiscussionColumnOpen(isOpen: Boolean) {
        isDiscussionColumnOpen = isOpen
        cancelDiscussionColumnAnimator()
        val target = if (isOpen) 1f else 0f
        if (!canAgentNewsAnimate || !view.isAttachedToWindow) {
            applyDiscussionColumnProgress(target)
            if (!isOpen) removeDiscussionColumn()
            return
        }
        discussionColumnAnimator = ValueAnimator.ofFloat(discussionColumnProgress, target).apply {
            duration = DISCUSSION_COLUMN_SLIDE_MS
            interpolator = WInterpolator.emphasized
            addUpdateListener { applyDiscussionColumnProgress(it.animatedValue as Float) }
            doOnEnd {
                if (discussionColumnAnimator !== it) return@doOnEnd
                discussionColumnAnimator = null
                if (!isOpen) removeDiscussionColumn()
            }
            start()
        }
    }

    private fun applyDiscussionColumnProgress(progress: Float) {
        discussionColumnProgress = progress
        val column = discussionColumn ?: return
        val width = getDiscussionColumnWidth()
        column.translationX = width * (1 - progress) * LocaleController.rtlMultiplier
        updateFeedMargins()
    }

    // Let go of before it is cancelled, as cancelling ends it, so its end leaves the column as it is
    private fun cancelDiscussionColumnAnimator() {
        val animator = discussionColumnAnimator
        discussionColumnAnimator = null
        animator?.cancel()
    }

    private fun removeDiscussionColumn() {
        cancelDiscussionColumnAnimator()
        val column = discussionColumn ?: return
        discussionColumn = null
        isDiscussionColumnOpen = false
        discussionColumnProgress = 0f
        column.destroy()
        view.removeView(column)
        updateFeedMargins()
    }

    /**
     * Without room for the column, its discussion goes over the feed, as on a narrow screen, where
     * Back returns to the feed; with room, the column takes its width on the feed's new width
     */
    private fun updateDiscussionColumnRoom() {
        val column = discussionColumn?.takeIf { isDiscussionColumnOpen } ?: return
        if (hasRoomForDiscussionColumn()) {
            column.updateLayoutParams { width = getDiscussionColumnWidth() }
            updateFeedMargins()
            return
        }
        // A page laid out off screen, as the tabs keep theirs, keeps the column until it shows
        // rather than pushing the discussion over the tab on screen
        if (!isVisible) return
        val navigation = navigationController?.tabBarController?.mainNavigationController
            ?: navigationController
        // A screen over the tabs, or one popping off them, keeps the column until it is gone,
        // since the stack would take the discussion for the screen it pops
        if ((navigation?.viewControllers?.size ?: 0) > 1) return
        val chats = column.takeViewControllers()
        cancelDiscussionColumnAnimator()
        removeDiscussionColumn()
        if (navigation == null) {
            chats.forEach(WViewController::onDestroy)
            return
        }
        isChatPushed = true
        navigation.adoptAboveRoot(chats)
    }

    /**
     * The chat [target] opens, and the row of the post that flies into its post as it is pushed: a
     * discussion the user hasn't written in yet starts with the news or the digest as the Agent's
     * post, also when its thread was made on an earlier visit
     */
    private fun makeChat(target: AgentNewsChatTarget): Pair<AgentVC, Int?>? = when (target) {
        is AgentNewsChatTarget.FeedNews -> makeNewsDiscussion(target.item)?.let { chat ->
            chat to findNewsRow(target.item.eventId).takeUnless { isDiscussionStarted(target.item) }
        }

        is AgentNewsChatTarget.News -> model.locale?.let { locale ->
            val eventId = target.headline.eventId
            AgentNavigation.makeNewsChat(
                context,
                AgentNewsChatRequest(eventId, locale, target.headline.headline),
                onThreadCreated = { thread ->
                    learnDiscussion(thread) { model.markDiscussion(eventId, it) }
                },
                onThreadMissing = ::forgetDiscussion
            ) to null
        }

        is AgentNewsChatTarget.Discussion ->
            AgentVC(context, target.thread, digestFeedView = target.feedView) to null

        is AgentNewsChatTarget.Digest -> AgentNavigation.makeDigestChat(
            context,
            target.id,
            target.preview,
            discussionFollowups = target.discussionFollowups,
            shouldDeferCreation = target.shouldDeferCreation,
            feedView = target.feedView,
            onThreadCreated = { thread ->
                learnDiscussion(thread) { model.markDiscussion(target.id, it) }
            },
            onThreadMissing = ::forgetDiscussion
        ) to findDigestRow(target.id)
    }

    private fun makeNewsDiscussion(item: AgentV2NewsFeedItem): AgentVC? {
        val locale = model.locale ?: return null
        val news = AgentNewsChatRequest(
            item.eventId,
            locale,
            item.headline,
            item.discussion?.icon,
            item.discussion?.threadId,
            excerpt = MarkdownParser.parse(
                item.body,
                codeColor = WColor.SecondaryBackground.color,
                linkColor = null,
                detectsUrls = false
            ).toString(),
            imageUrl = item.imageUrl,
            publishedAt = item.deliveredAt,
            body = item.body,
            sources = item.sources,
            discussionNaming = item.discussionNaming,
            shouldDeferCreation = item.discussion == null,
            messageCount = item.discussion?.threadId?.let(::findStartedThread)?.messageCount ?: 0
        )
        return AgentNavigation.makeNewsChat(
            context,
            news,
            onThreadCreated = { thread ->
                learnDiscussion(thread) { model.markDiscussion(item.eventId, it) }
            },
            onThreadMissing = ::forgetDiscussion
        )
    }

    private fun findNewsRow(eventId: Int): Int =
        rows.indexOfFirst { it is Row.News && it.item.eventId == eventId }

    private fun findDigestRow(id: String): Int =
        rows.indexOfFirst { it is Row.Digest && it.digest.id == id }

    /** Flies the post at [position] into the post of [chat] */
    private fun prepareFlight(position: Int, chat: AgentVC) {
        // The flight runs on its own clock, which stops with the system's animations, as in tests
        if (!canAgentNewsAnimate) return
        val cell = layoutManager.findViewByPosition(position) as? AgentNewsFlightSource ?: return
        val root = view.rootView as? ViewGroup ?: return
        val (snapshot, frame) = cell.makeFlightSnapshot() ?: return
        val headerBottom = IntArray(2).also(view::getLocationInWindow)[1] +
            getFeedTop(getHeaderTop()) - headerLift.roundToInt()
        chat.onNewsPostArrivalFinished = ::restoreFlightSource
        val parts = cell.makeFlightParts()
        if (!chat.prepareNewsPostArrival(snapshot, frame, parts, root, headerBottom)) {
            chat.onNewsPostArrivalFinished = null
            return
        }
        cell.setFlightSourceHidden(true)
        flightSourceCell = WeakReference(cell)
    }

    private fun restoreFlightSource() {
        flightSourceCell?.get()?.setFlightSourceHidden(false)
        flightSourceCell = null
    }

    // A discussion's first message can create its thread after the chat and the feed are gone
    private fun learnDiscussion(
        thread: AgentV2ThreadSummary,
        markDiscussion: (AgentV2ThreadSummary) -> Unit
    ) {
        if (isDestroyed) return
        retainDiscussion(thread)
        markDiscussion(thread)
    }

    private fun retainDiscussion(thread: AgentV2ThreadSummary) {
        val previous = discussionSession
        // A model being deleted has left the session, and the thread may have a new one
        if (previous != null && AgentSession.findLoadedModel(thread.id) === previous) return
        discussionSession = AgentSession.acquire(thread)
        previous?.let(AgentSession::release)
    }

    private fun forgetDiscussion(threadId: String) {
        if (discussionSession?.currentThread?.id == threadId) releaseDiscussion()
        model.removeDiscussion(threadId)
    }

    private fun releaseDiscussion() {
        val previous = discussionSession
        discussionSession = null
        previous?.let(AgentSession::release)
    }

    override fun updateTheme() {
        super.updateTheme()
        discussionColumn?.updateTheme()
        applyFeedColors()
        updateHeaderBand()
        header.updateTheme()
        loadErrorView.updateTheme()
        skeleton.updateTheme()
        scrollButton.updateTheme()
        scrollButtonGlass?.updateTheme()
        floatingDay.updateTheme()
        rvAdapter.updateTheme()
    }

    /**
     * The sheet under the root's tabs, and the column of a wide window, take a block's color on the
     * page, as the other tabs' blocks, and their placeholders the page's, in the dark theme too;
     * elsewhere the feed takes the chat's colors
     */
    private val isSheetShown: Boolean
        get() = isHeaderBandShown || window?.isWideLayout == true

    private val feedColor: Int
        get() = if (isSheetShown) WColor.Background.color else agentChatBackgroundColor

    private var appliedFeedColor: Int? = null

    private fun applyFeedColors() {
        val page = feedColor
        appliedFeedColor = page
        contentContainer.setBackgroundColor(page)
        headerBand.color = page
        headerFadeDrawable.colors = intArrayOf(page, page.colorWithAlpha(0))
        bottomGradientDrawable = StickyBottomGradientDrawable(
            intArrayOf(
                page.colorWithAlpha(0),
                page.colorWithAlpha(BOTTOM_FADE_ALPHA),
                page.colorWithAlpha(BOTTOM_FADE_ALPHA)
            )
        )
        bottomGradientView.background = bottomGradientDrawable
        updateBottomGradient()
        val placeholder = if (isSheetShown) WColor.SecondaryBackground.color else null
        skeleton.fillColor = placeholder
        pinnedDigestBar.skeletonColor = placeholder
    }

    /**
     * Where the header stands: under the root's tabs on the tab, at the sheet's top, or without the
     * sheet its bar's top, where the other tabs' first block starts; or under the bar of a pushed
     * feed
     */
    private fun getHeaderTop(): Int {
        if (!isRootTopGradientEnabled) return agentHeaderBottom()
        val top = navigationController?.getSystemBars()?.top ?: 0
        return if (isHeaderBandShown) top else top - header.barTop
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        val bottom = bottomEdge()
        updateFeedMargins()
        discussionColumn?.navigation?.insetsUpdated()
        updateFeedTop(bottom)
        updateBottomGradient()
        placeScrollButton(bottom)
        topReversedCornerView?.setSideInsets(
            systemBarStartInset.toFloat(),
            systemBarEndInset.toFloat()
        )
    }

    /**
     * The posts' top follows the header as it collapses or opens, on the screen as its row fades.
     * Posts resting at their newest stay there, under the header, rather than keep their place.
     */
    private fun updateHeaderExpansion(isAnimated: Boolean) {
        val target = if (header.isCollapsed) 0f else 1f
        val animator = headerExpansionAnimator
        headerExpansionAnimator = null
        animator?.cancel()
        var keepsNewest = hasInitialScroll && rows.isNotEmpty() && isNearNewest()
        if (!isAnimated || !view.isLaidOut) {
            applyHeaderExpansion(target, keepsNewest)
            return
        }
        headerExpansionAnimator = ValueAnimator.ofFloat(headerExpansion, target).apply {
            duration = AgentNewsHeaderView.COLLAPSE_MS
            interpolator = WInterpolator.smooth
            addUpdateListener {
                // The user's own scroll takes over for the rest of it
                if (recyclerView.scrollState != RecyclerView.SCROLL_STATE_IDLE) keepsNewest = false
                applyHeaderExpansion(it.animatedValue as Float, keepsNewest)
            }
            doOnEnd { if (headerExpansionAnimator === it) headerExpansionAnimator = null }
            start()
        }
    }

    private fun applyHeaderExpansion(expansion: Float, keepsNewest: Boolean) {
        if (headerExpansion == expansion) return
        headerExpansion = expansion
        updateFeedTop()
        if (keepsNewest && recyclerView.scrollState == RecyclerView.SCROLL_STATE_IDLE) {
            layoutManager.scrollToPositionWithOffset(0, 0)
        }
    }

    // The posts start under the header, which covers their top as a chat's header covers its
    // messages
    private fun updateFeedTop(bottom: Int = bottomEdge()) {
        header.isOnSheet = isSheetShown
        val headerTop = getHeaderTop()
        val top = getFeedTop(headerTop)
        recyclerView.setPadding(columnInset, top, columnInset, bottom + AGENT_COMPOSER_FIELD_TOP.dp)
        skeleton.setPadding(0, top, 0, 0)
        headerBackdrop.updateLayoutParams { height = top }
        updateHeaderBand(top)
        contentContainer.setConstraints {
            toTopPx(header, headerTop)
            toTopPx(floatingDay, top + FLOATING_DAY_SPACING.dp)
        }
    }

    /**
     * Where the posts start: under the header's row while it shows, and once it collapses where its
     * bar would start, as the other tabs' first block under the tabs, or right under a pushed feed's
     * bar
     */
    private fun getFeedTop(headerTop: Int): Int {
        val collapsedTop = if (isRootTopGradientEnabled) headerTop + header.barTop else headerTop
        val openTop = headerTop + header.rowHeight
        return collapsedTop + ((openTop - collapsedTop) * headerExpansion).roundToInt()
    }

    // The feed ends where the discussion's column begins
    private fun updateFeedMargins() {
        val start = additionalTabletPadding + systemBarStartInset
        val end = systemBarEndInset + getDiscussionColumnInset()
        contentContainer.updateLayoutParams<ViewGroup.MarginLayoutParams> {
            leftMargin = if (LocaleController.isRTL) end else start
            rightMargin = if (LocaleController.isRTL) start else end
        }
        // The posts' column takes the feed's new width in the same layout, so the column sliding in
        // beside the feed doesn't leave them a frame behind
        if (view.width > 0) {
            val width = view.width - view.paddingLeft - view.paddingRight - start - end
            setColumnInset(max(0, (width - COLUMN_MAX_WIDTH.dp) / 2))
        }
    }

    /** The posts, their skeletons and the header stand in a column [inset] from the feed's sides */
    private fun setColumnInset(inset: Int) {
        if (inset == columnInset) return
        columnInset = inset
        recyclerView.setPadding(inset, recyclerView.paddingTop, inset, recyclerView.paddingBottom)
        contentContainer.setConstraints {
            toStartPx(header, inset)
            toEndPx(header, inset)
            toStartPx(skeleton, inset)
            toEndPx(skeleton, inset)
        }
    }

    // The header's band keeps the feed's top in the page's color at every scroll position
    override fun updateBlurViews(recyclerView: RecyclerView) {
        topReversedCornerView?.setBlurAlpha(1f)
    }

    private fun bottomEdge(): Int = navigationController?.getSystemBars()?.bottom ?: 0

    private fun updateFeed() {
        header.setDigestsSelected(
            model.view == AgentNewsFeedView.Digests,
            isAnimated = isVisible && canAgentNewsAnimate
        )
        applyRows()
        updatePinnedDigests()
    }

    private fun applyRows() {
        val finishedPagination = wasLoadingMore
        wasLoadingMore = model.isLoadingMore
        if (!model.isLoading) retriedError = null
        updateSkeleton()
        val error = model.error?.takeIf { model.entries.isEmpty() }
        val retried = retriedError?.takeIf { model.entries.isEmpty() }
        if (error != null) {
            loadErrorView.setError(agentNewsErrorText(error))
        } else if (retried != null) {
            loadErrorView.setError(retried)
            loadErrorView.isRetrying = true
        } else {
            val emptyKey = if (model.view == AgentNewsFeedView.Digests) {
                "\$agent_news_digests_empty"
            } else {
                "\$agent_news_empty"
            }
            loadErrorView.setMessage(LocaleController.getString(emptyKey).takeIf { model.isEmpty })
        }
        val newRows = buildRows()
        val requestedDigestIndex = findRequestedDigestRow(newRows)
        if (newRows == rows && hasInitialScroll && requestedDigestIndex < 0) return
        jumpScroll.finish()
        val anchor = visibleAnchor()
        // Newer news come in above the posts on screen, which the feed shows when it is at its
        // newest
        val stickToNewest = hasInitialScroll && !finishedPagination && isNearNewest()
        rows = newRows
        rvAdapter.reloadData()
        if (requestedDigestIndex >= 0) {
            // Once, to the digest the feed was opened for, as its post comes into the feed
            hasInitialScroll = true
            layoutManager.scrollToPositionWithOffset(requestedDigestIndex, 0)
            recyclerView.doOnNextLayout {
                if (!isVisible || !model.isSeekingRequestedDigest || !model.hasRequestedDigest) {
                    return@doOnNextLayout
                }
                model.stopSeekingRequestedDigest()
                model.markDigestReached(model.requestedDigestId!!)
            }
        } else if (!hasInitialScroll && rows.isNotEmpty()) {
            recyclerView.doOnNextLayout {
                if (rows.isNotEmpty()) hasInitialScroll = true
            }
            // A view switched back to returns where it was, and otherwise opens at the newest
            val position = viewPositions.remove(model.view)
            val viewAnchor = (position as? ViewPosition.At)?.anchor
            val anchorIndex = viewAnchor?.let { rows.indexOfFirst { row -> row.id == it.id } } ?: -1
            if (viewAnchor != null && anchorIndex >= 0) {
                layoutManager.scrollToPositionWithOffset(anchorIndex, viewAnchor.offset)
            } else {
                layoutManager.scrollToPositionWithOffset(0, 0)
            }
        } else if (stickToNewest) {
            layoutManager.scrollToPositionWithOffset(0, 0)
        } else {
            restore(anchor)
        }
    }

    /**
     * The rows newest first, as the posts go: the failure line on top, then the newest day first,
     * each day's line over its posts, newest first, and the "caught up" line under the posts that
     * came after it. The posts from there up came since the user last read the feed.
     */
    private fun buildRows(): List<Row> {
        val entries = model.entries
        val days = mutableListOf<Pair<Long, MutableList<Row>>>()
        var isUnread = false
        entries.forEach { entry ->
            val date = parseAgentV2Timestamp(entry.deliveredAt) ?: Date(0)
            val day = AgentThreadDateFormatting.startOfDay(date, TimeZone.getDefault())
            if (days.lastOrNull()?.first != day) days.add(day to mutableListOf())
            val dayRows = days.last().second
            when (entry) {
                is AgentNewsFeedEntry.News -> {
                    if (entry.item.eventId == model.unreadEventId) {
                        dayRows.add(Row.CaughtUp)
                        isUnread = true
                    }
                    dayRows.add(Row.News(entry.item, isUnread, isFollowedByDivider = false))
                }

                is AgentNewsFeedEntry.Digest -> {
                    if (entry.digest.id == model.unreadDigestId) {
                        dayRows.add(Row.CaughtUp)
                        isUnread = true
                    }
                    dayRows.add(Row.Digest(entry.digest, isUnread, isFollowedByDivider = false))
                }
            }
        }
        val newestFirst = buildList {
            if (entries.isNotEmpty()) {
                model.refreshError?.let { add(Row.Failure(agentNewsErrorText(it))) }
            }
            days.asReversed().forEachIndexed { index, (day, dayRows) ->
                add(Row.Day(day, isCollapsed = index == 0))
                addAll(dayRows.asReversed())
            }
        }
        // A post that a day's line or the "caught up" line follows leaves its hairline to it
        return newestFirst.mapIndexed { index, row ->
            val next = newestFirst.getOrNull(index + 1)
            val isFollowed = next is Row.Day || next == Row.CaughtUp
            when (row) {
                is Row.News -> row.copy(isFollowedByDivider = isFollowed)
                is Row.Digest -> row.copy(isFollowedByDivider = isFollowed)
                else -> row
            }
        }
    }

    /**
     * The header's bar shows once the feed has a digest, or holds their skeletons while the first
     * page loads and while older pages may bring one, and goes with the last one, collapsing the
     * header. It keeps the digest it shows as pages load, and
     * otherwise shows the nearest one above the posts on screen, the same while the feed shows the
     * digests alone.
     */
    private fun updatePinnedDigests() {
        val previousId = pinnedDigestIndex?.let { pinnedDigests.getOrNull(it)?.id }
        val digests = model.entries.mapNotNull { (it as? AgentNewsFeedEntry.Digest)?.digest }
        // A view switched to before its first page keeps the digests shown, so the header's bar
        // doesn't blink away while the page loads
        if (digests.isEmpty() && !model.hasLoaded && pinnedDigests.isNotEmpty()) return
        pinnedDigests = digests
        pinnedDigestRows = pinnedDigests.map { digest -> findDigestRow(digest.id) }.toIntArray()
        if (pinnedDigests.isEmpty()) {
            pinnedDigestIndex = null
            // Until the first page loads, the bar stands in the digests' place with their skeletons,
            // and while older pages may still bring a digest, so the header doesn't collapse and open
            // again. Retry keeps its failure on screen, with the header collapsed under it.
            val isFirstPageLoading = model.entries.isEmpty() && model.error == null &&
                !model.hasLoaded && retriedError == null
            val isLoading = isFirstPageLoading || model.isLookingForDigests
            header.setPinnedDigestsAvailable(isLoading, isPlaceholder = isLoading)
            return
        }
        val index = previousId?.let { id -> pinnedDigests.indexOfFirst { it.id == id } }
            ?.takeIf { it >= 0 } ?: getPinnedDigestIndexForScrollPosition()
        showPinnedDigest(index, transition = null)
        header.setPinnedDigestsAvailable(true)
        // Rows put in where the feed opens lay out there on the next layout, before they are drawn: the bar takes the
        // digest above them then, rather than the one above the rows they replace
        if (!hasInitialScroll && previousId == null) {
            recyclerView.doOnNextLayout {
                if (pinnedDigestIndex == null || pinnedDigests.isEmpty()) return@doOnNextLayout
                showPinnedDigest(getPinnedDigestIndexForScrollPosition(), transition = null)
            }
        }
    }

    private fun updatePinnedDigestForScrollPosition() {
        val current = pinnedDigestIndex ?: return
        val index = getPinnedDigestIndexForScrollPosition()
        if (index == current) return
        // The rows the feed opens at are laid out for the first time: the bar shows their digest at once
        showPinnedDigest(
            index,
            when {
                !hasInitialScroll -> null
                index < current -> Transition.OLDER
                else -> Transition.NEWER
            }
        )
    }

    /**
     * The nearest digest above the posts under the header, as Telegram shows the pinned message
     * above them, or the newest of all when none is above
     */
    private fun getPinnedDigestIndexForScrollPosition(): Int {
        val lastIndex = pinnedDigests.lastIndex
        val first = layoutManager.findFirstVisibleItemPosition()
        if (first == RecyclerView.NO_POSITION) return lastIndex
        val topRow = (first..layoutManager.findLastVisibleItemPosition()).firstOrNull { position ->
            (layoutManager.findViewByPosition(position)?.bottom ?: 0) > recyclerView.paddingTop
        } ?: return lastIndex
        val index = pinnedDigestRows.indexOfFirst { it in 0 until topRow }
        return if (index >= 0) index else lastIndex
    }

    /**
     * The bar's stripe and its text's slide follow the posts: the newest digest is the stripe's
     * first segment and comes from above, as the posts go newest first
     */
    private fun showPinnedDigest(index: Int, transition: Transition?) {
        pinnedDigestIndex = index
        val digest = pinnedDigests[index]
        pinnedDigestBar.setContent(
            AgentNewsPinnedDigestBar.Content(
                // The digest's day, as "November 10"
                title = AgentThreadDateFormatting.formatDayText(
                    parseAgentV2Timestamp(digest.deliveredAt) ?: Date(0),
                    Date(),
                    LocaleController.activeLanguage.langCode
                ),
                text = digest.top.joinToString(DIGEST_HEADLINE_SEPARATOR) { it.headline },
                index = pinnedDigests.lastIndex - index,
                count = pinnedDigests.size
            ),
            when (transition) {
                Transition.NEWER -> Transition.OLDER
                Transition.OLDER -> Transition.NEWER
                null -> null
            }
        )
    }

    /**
     * Goes to the digest the bar shows, as a tap on Telegram's pinned message does, and the bar
     * moves on to the one before it, and from the oldest back to the newest
     */
    private fun goToPinnedDigest() {
        val index = pinnedDigestIndex ?: return
        scrollToDigest(index)
        val previous = if (index == 0) pinnedDigests.lastIndex else index - 1
        showPinnedDigest(
            previous,
            if (previous < index) {
                Transition.OLDER
            } else {
                Transition.NEWER
            }
        )
    }

    /**
     * Takes the feed to the digest at [index], as a tap on Telegram's pinned message does in
     * `scrollToMessageId`: a digest laid out scrolls to the header, another lays out there at once,
     * the rows on screen sliding out as its rows slide in
     */
    private fun scrollToDigest(index: Int) {
        val row = pinnedDigestRows.getOrNull(index)?.takeIf { it >= 0 } ?: return
        model.stopSeekingRequestedDigest()
        isPinnedDigestFollowingScroll = false
        recyclerView.stopScroll()
        jumpScroll.finish()
        val canAnimate = canAgentNewsAnimate
        val view = layoutManager.findViewByPosition(row)
        if (view != null) {
            val scrollY = view.top - recyclerView.paddingTop
            if (scrollY != 0 && canAnimate) {
                recyclerView.smoothScrollBy(0, scrollY)
            } else if (scrollY != 0) {
                recyclerView.scrollBy(0, scrollY)
            }
            return
        }
        val jump = { layoutManager.scrollToPositionWithOffset(row, 0) }
        val first = layoutManager.findFirstVisibleItemPosition()
        when {
            !canAnimate || first == RecyclerView.NO_POSITION -> jump()
            row < first -> jumpScroll.scrollUp(jump)
            else -> jumpScroll.scrollDown(jump)
        }
    }

    /** The row of the digest the feed was opened for while the feed seeks it, or -1 */
    private fun findRequestedDigestRow(rows: List<Row>): Int {
        if (!model.isSeekingRequestedDigest) return -1
        val id = model.requestedDigestId ?: return -1
        return rows.indexOfFirst { it is Row.Digest && it.digest.id == id }
    }

    /** The posts come in over the skeleton as it fades out under them */
    private fun updateSkeleton() {
        val hasEntries = model.entries.isNotEmpty()
        val shouldShow = model.isLoading && !hasEntries && model.error == null &&
            !model.hasLoaded && retriedError == null
        if (shouldShow == isSkeletonShown) return
        isSkeletonShown = shouldShow
        skeleton.animate().cancel()
        recyclerView.animate().cancel()
        if (shouldShow) {
            skeleton.alpha = 1f
            skeleton.isGone = false
            recyclerView.alpha = 0f
            return
        }
        if (!hasEntries || !isVisible || !WGlobalStorage.getAreAnimationsActive()) {
            skeleton.isGone = true
            recyclerView.alpha = 1f
            return
        }
        skeleton.animate().alpha(0f).setDuration(SKELETON_FADE_OUT_MS)
            .withEndAction { skeleton.isGone = true }
            .start()
        recyclerView.animate().alpha(1f).setDuration(POSTS_FADE_IN_MS).start()
    }

    /** Older news load once the rows on screen are a few rows from the feed's oldest */
    private fun loadOlderNearEnd() {
        if (hasInitialScroll && isVisible &&
            layoutManager.findLastVisibleItemPosition() >=
            rows.size - 1 - AGENT_HISTORY_LOAD_THRESHOLD
        ) {
            model.loadMore()
        }
    }

    private fun markVisibleDigestsReached() {
        if (!isVisible || !hasInitialScroll) return
        val top = recyclerView.paddingTop
        val bottom = recyclerView.height - recyclerView.paddingBottom
        for (index in 0 until recyclerView.childCount) {
            val child = recyclerView.getChildAt(index)
            if (child.bottom <= top || child.top >= bottom) continue
            val position = recyclerView.getChildAdapterPosition(child)
            val row = rows.getOrNull(position) as? Row.Digest ?: continue
            model.markDigestReached(row.digest.id)
        }
    }

    /**
     * Pins the day of the posts under the header there once its own line has scrolled under it,
     * hiding that line, and lets the next day's line push it away, as Telegram's date does in a
     * chat. It shows only while the user scrolls, and goes half a second after the scroll stops.
     */
    private fun updateFloatingDay() {
        val listTop = recyclerView.paddingTop - headerLift.roundToInt()
        var topPosition = RecyclerView.NO_POSITION
        for (index in 0 until recyclerView.childCount) {
            val child = recyclerView.getChildAt(index)
            val position = recyclerView.getChildAdapterPosition(child)
            if (position == RecyclerView.NO_POSITION || child.bottom <= listTop) continue
            if (topPosition == RecyclerView.NO_POSITION || position < topPosition) {
                topPosition = position
            }
        }
        val dayPosition = dayRowPositions.getOrElse(topPosition) { -1 }
        val day = rows.getOrNull(dayPosition) as? Row.Day
        val dayView = layoutManager.findViewByPosition(dayPosition) as? AgentNewsStreamDayCell
        // The capsules are compared where they show on screen, so the pinned one takes the place of
        // the day's own line, and gives it back, without moving it. The pinned one's place leaves
        // out the push it is given here.
        val pinnedCapsuleTop = floatingDay.getCapsuleScreenTop() -
            floatingDay.translationY.roundToInt() - headerLift.roundToInt()
        val dayTitleTop = dayView?.getTitleScreenTop()
        val isStuck = day != null && (dayTitleTop == null || dayTitleTop < pinnedCapsuleTop)
        var nextDayTitleTop: Int? = null
        for (index in 0 until recyclerView.childCount) {
            val child = recyclerView.getChildAt(index) as? AgentNewsStreamDayCell ?: continue
            val position = recyclerView.getChildAdapterPosition(child)
            child.setTitleHidden(isStuck && position == dayPosition && isFloatingDayShown)
            val titleTop = child.getTitleScreenTop()
            if (position > dayPosition && titleTop < (nextDayTitleTop ?: Int.MAX_VALUE)) {
                nextDayTitleTop = titleTop
            }
        }
        val hasDayBeenStuck = day != null && stuckDayTimestamp == day.timestamp
        stuckDayTimestamp = day?.timestamp?.takeIf { isStuck }
        if (day == null || !isStuck) {
            hideFloatingDay(isAnimated = false)
            return
        }
        if (floatingDayTimestamp != day.timestamp) {
            floatingDayTimestamp = day.timestamp
            floatingDay.configure(Date(day.timestamp))
            // The layout pass of this frame is over, so the capsule takes the new day's width before it is drawn
            floatingDay.measure(
                View.MeasureSpec.makeMeasureSpec(floatingDay.width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(floatingDay.height, View.MeasureSpec.EXACTLY)
            )
            floatingDay.apply { layout(left, top, right, bottom) }
        }
        val push = nextDayTitleTop
            ?.let { (it - pinnedCapsuleTop - floatingDay.capsuleRowHeight).coerceAtMost(0) }
            ?.toFloat()
            ?: 0f
        floatingDay.translationY = push - headerLift
        if (isUserScrolling) {
            // Where the day's own line has just gone under the header, the pinned one takes its
            // place in the same frame, so the day never blinks out; it fades in only when it comes
            // back after going at rest
            showFloatingDay(isAnimated = hasDayBeenStuck)
        } else {
            hideFloatingDay(isAnimated = true)
        }
    }

    private fun showFloatingDay(isAnimated: Boolean) {
        if (isFloatingDayShown && !isFloatingDayHiding) return
        isFloatingDayShown = true
        isFloatingDayHiding = false
        floatingDay.animate().cancel()
        floatingDay.isInvisible = false
        if (isAnimated && WGlobalStorage.getAreAnimationsActive()) {
            floatingDay.animate().alpha(1f).setStartDelay(0).setDuration(FLOATING_DAY_FADE_MS)
                .start()
        } else {
            floatingDay.alpha = 1f
        }
    }

    private fun hideFloatingDay(isAnimated: Boolean) {
        if (!isFloatingDayShown) return
        val shouldFade = isAnimated && WGlobalStorage.getAreAnimationsActive()
        if (shouldFade && isFloatingDayHiding) return
        floatingDay.animate().cancel()
        if (!shouldFade) {
            isFloatingDayShown = false
            isFloatingDayHiding = false
            floatingDay.alpha = 0f
            floatingDay.isInvisible = true
            return
        }
        isFloatingDayHiding = true
        floatingDay.animate().alpha(0f).setStartDelay(FLOATING_DAY_HIDE_DELAY_MS)
            .setDuration(FLOATING_DAY_FADE_MS)
            .withEndAction {
                isFloatingDayShown = false
                isFloatingDayHiding = false
                floatingDay.isInvisible = true
            }
            .start()
    }

    private fun findDayRowPositions(rows: List<Row>): IntArray {
        var dayPosition = -1
        return IntArray(rows.size) { position ->
            if (rows[position] is Row.Day) dayPosition = position
            dayPosition
        }
    }

    private fun visibleAnchor(): Anchor? {
        val first = layoutManager.findFirstVisibleItemPosition()
        val last = layoutManager.findLastVisibleItemPosition()
        if (first == RecyclerView.NO_POSITION) return null
        for (position in first..last) {
            // The feed keeps its posts in place rather than its day lines
            val row = rows.getOrNull(position)?.takeIf { it is Row.News || it is Row.Digest }
                ?: continue
            val child = layoutManager.findViewByPosition(position) ?: continue
            return Anchor(row.id, child.top - recyclerView.paddingTop)
        }
        return null
    }

    private fun restore(anchor: Anchor?) {
        if (anchor == null) return
        val position = rows.indexOfFirst { it.id == anchor.id }
        if (position >= 0) layoutManager.scrollToPositionWithOffset(position, anchor.offset)
    }

    // How far the newest row lies above the part of the list that shows
    private fun measureNewestRowOverhang(): Int {
        if (rows.isEmpty()) return 0
        val first = layoutManager.findViewByPosition(0) ?: return Int.MAX_VALUE
        return recyclerView.paddingTop - first.top
    }

    private fun isNearNewest(): Boolean = measureNewestRowOverhang() <= NEAR_NEWEST.dp

    private fun updateScrollButton(isAnimated: Boolean) {
        val shouldShow = hasInitialScroll && rows.isNotEmpty() && !isPopupVisible && !isNearNewest()
        scrollButton.setShown(shouldShow, isAnimated && isVisible)
    }

    /** The toolbar's row moved, as the keyboard or a banner under it came or went */
    fun onNewsToolbarMoved() {
        // A feed out of sight takes its place as it comes back, rather than on every frame of the
        // keyboard on another tab
        if (isViewConfigured && isVisible && chromeHost != null) placeScrollButton()
    }

    private fun scrollToNewest() {
        // A scroll the user asks for is never taken over by the scroll to the requested digest
        model.stopSeekingRequestedDigest()
        if (rows.isEmpty()) return
        recyclerView.stopScroll()
        // A jump to a pinned digest still sliding ends where it is, so the jump to the newest isn't
        // dropped
        jumpScroll.finish()
        // The bar follows the list again, and shows the digest of the newest as the jump lays them
        // out, before the rows slide there, as Telegram's panel does
        isPinnedDigestFollowingScroll = true
        if (!canAgentNewsAnimate) {
            layoutManager.scrollToPositionWithOffset(0, 0)
            return
        }
        jumpScroll.scrollUp { layoutManager.scrollToPositionWithOffset(0, 0) }
    }

    private fun setPopupVisible(visible: Boolean) {
        isPopupVisible = visible
        if (visible) jumpScroll.finish()
        recyclerView.suppressLayout(visible)
        updateScrollButton(isAnimated = true)
    }

    private fun getMenuRows(): IntRange {
        val top = header.getLocationInWindow().y + getFeedTop(getHeaderTop()) - getHeaderTop()
        return top until view.rootView.height - (navigationController?.getSystemBars()?.bottom ?: 0)
    }

    private fun showCopyBulletin() {
        copyBulletin.showCopied(
            view,
            recyclerView,
            LocaleController.getString("\$agent_message_copied")
        ) { bottomEdge() + AGENT_COMPOSER_FIELD_TOP.dp }
    }

    override fun recyclerViewNumberOfSections(rv: RecyclerView) = 1

    override fun recyclerViewNumberOfItems(rv: RecyclerView, section: Int) = rows.size

    override fun recyclerViewCellType(rv: RecyclerView, indexPath: IndexPath) =
        when (rows[indexPath.row]) {
            is Row.News, is Row.Digest -> POST_CELL
            is Row.Day, Row.CaughtUp -> DAY_CELL
            is Row.Failure -> FAILURE_CELL
        }

    override fun recyclerViewCellItemId(rv: RecyclerView, indexPath: IndexPath) =
        rows[indexPath.row].id

    override fun recyclerViewCellView(rv: RecyclerView, cellType: WCell.Type): WCell =
        when (cellType) {
            POST_CELL -> AgentNewsStreamCell(context, textCache)
            FAILURE_CELL -> AgentSystemMessageCell(context)
            else -> AgentNewsStreamDayCell(context)
        }

    override fun recyclerViewConfigureCell(
        rv: RecyclerView,
        cellHolder: WCell.Holder,
        indexPath: IndexPath
    ) {
        when (val row = rows[indexPath.row]) {
            is Row.News -> (cellHolder.cell as AgentNewsStreamCell).apply {
                val item = row.item
                configure(item, item.toNewsPost(model.locale), isDiscussionStarted(item))
                setUnread(row.isUnread)
                setSeparatorHidden(row.isFollowedByDivider)
                setExpanded(item.eventId in expandedEventIds)
                configureActions(this)
                discussStrip.onClick = { openDiscussion(item) }
                onPictureTap = { openPhoto(item) }
                onExpand = {
                    expandedEventIds.add(item.eventId)
                    setExpanded(true)
                }
                onHeadlineClick = null
                onDigestPictureClick = null
            }

            is Row.Digest -> (cellHolder.cell as AgentNewsStreamCell).apply {
                val digest = row.digest
                configure(digest, model.view)
                setUnread(row.isUnread)
                setSeparatorHidden(row.isFollowedByDivider)
                setExpanded(false)
                configureActions(this)
                discussStrip.onClick = { openDigestDiscussion(digest) }
                onPictureTap = null
                onExpand = null
                onHeadlineClick = ::openDigestHeadline
                onDigestPictureClick = { openDigestPictures(digest, it) }
            }

            is Row.Day -> (cellHolder.cell as AgentNewsStreamDayCell).apply {
                configure(Date(row.timestamp), row.isCollapsed)
                setTitleHidden(row.timestamp == stuckDayTimestamp && isFloatingDayShown)
            }

            Row.CaughtUp -> (cellHolder.cell as AgentNewsStreamDayCell).configureCaughtUp()

            is Row.Failure -> (cellHolder.cell as AgentSystemMessageCell).configure(
                AgentMessage(
                    id = row.id,
                    role = AgentMessageRole.SYSTEM,
                    text = row.text,
                    isFailure = true
                ),
                onRetry = { model.refresh() }
            )
        }
    }

    private fun configureActions(cell: AgentNewsStreamCell) {
        cell.onOpenSource = { url -> AgentNewsSourceLinks.open(context, window, url) }
        cell.onCopied = ::showCopyBulletin
        cell.onPopupVisibilityChanged = ::setPopupVisible
        cell.menuRows = ::getMenuRows
    }

    private companion object {
        val DAY_CELL = WCell.Type(1)
        val POST_CELL = WCell.Type(2)
        val FAILURE_CELL = WCell.Type(3)

        const val LOAD_ERROR_SIDE_INSET = 32f

        // In dp: the column of the posts on a wide screen, as wide as a chat's on iOS
        const val COLUMN_MAX_WIDTH = 660

        // Frames the scroll button waits for the toolbar's first layout
        const val SCROLL_BUTTON_PLACE_RETRIES = 10

        const val NEAR_NEWEST = 60

        // Under the header the posts fade over this much
        const val HEADER_FADE = 12

        const val FLOATING_DAY_SPACING = 4

        // Telegram's floating date fades in and out in 150 ms, out half a second after the scroll stops
        const val FLOATING_DAY_FADE_MS = 150L
        const val FLOATING_DAY_HIDE_DELAY_MS = 500L

        // As a chat's messages come out of their skeleton
        const val SKELETON_FADE_OUT_MS = 150L
        const val POSTS_FADE_IN_MS = 220L

        // Back on the tab after this long in another tab or app, the feed opens as a new visit; a
        // shorter look away keeps the reader's place, as Telegram keeps a chat's
        const val NEW_VISIT_AWAY_MS = 15 * 60 * 1000L

        // The most of the tabs' way they follow the finger in one scroll; a quicker move takes them
        // there on the spring, which settles in this long
        const val CHROME_STEP_LIMIT = 0.25f
        const val CHROME_SETTLE_MS = 400L

        // As the Agent list's fade under its bar
        const val BOTTOM_FADE_ALPHA = 229

        // In dp: the feed is this wide at least for a discussion's column beside it, as an iPad's
        // split view column
        const val DISCUSSION_COLUMN_MIN_SCREEN_WIDTH = 800
        const val DISCUSSION_COLUMN_SLIDE_MS = 350L
        const val THREADS_PAGE_SIZE = 30
    }
}

internal fun AgentV2NewsFeedItem.toNewsPost(locale: String?) = AgentNewsPostContent(
    AgentV2ThreadNewsCard(
        eventId = eventId,
        headline = headline,
        imageUrl = imageUrl,
        publishedAt = deliveredAt,
        body = body,
        sources = sources
    ),
    locale
)
