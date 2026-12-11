package io.mywallet.app_air.uiagent.viewControllers.agent.cells

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Rect
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.core.view.doOnPreDraw
import androidx.core.view.updateLayoutParams
import androidx.dynamicanimation.animation.FloatValueHolder
import androidx.dynamicanimation.animation.SpringAnimation
import androidx.dynamicanimation.animation.SpringForce
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uiagent.agentV2.parseAgentV2Timestamp
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNewsFlightPart
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNewsFlightSource
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNewsPostContent
import io.mywallet.app_air.uiagent.viewControllers.agent.makeAgentBubbleFlightSnapshot
import io.mywallet.app_air.uiagent.viewControllers.news.AgentImagePinchZoom
import io.mywallet.app_air.uiagent.viewControllers.news.AgentNewsDigestPictures
import io.mywallet.app_air.uiagent.viewControllers.news.AgentNewsStreamCell
import io.mywallet.app_air.uiagent.viewControllers.news.AgentNewsStreamMetrics
import io.mywallet.app_air.uiagent.viewControllers.news.AgentNewsStreamPostView
import io.mywallet.app_air.uiagent.viewControllers.news.formatAgentNewsPostTime
import io.mywallet.app_air.uiagent.viewControllers.threadList.AgentThreadRowMetrics
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.viewControllers.mediaViewer.MediaViewerVC
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.frameAsPath
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.utils.Vec2i
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsDigestHeadline
import java.util.Date

/** A WRecyclerView takes multi-finger touches from its rows, so the list must leave this pinch to the row. */
internal fun isAgentPicturePinchStart(list: RecyclerView, event: MotionEvent): Boolean {
    if (event.actionMasked != MotionEvent.ACTION_POINTER_DOWN || event.pointerCount != 2) {
        return false
    }
    return when (val row = list.findChildViewUnder(event.getX(0), event.getY(0))) {
        is AgentNewsPostCell -> row.canStartPictureZoom(list, event)
        is AgentNewsStreamCell -> row.canStartPictureZoom(list, event)
        else -> false
    }
}

/**
 * The news or digest post a discussion starts with: the feed's post as its stream shows it, without
 * a bubble, as Threads opens a post. The discussion's avatar and the time head it, and the
 * headline, the body and the picture, or a digest's title, count and box of headlines, run under
 * them, lined up with the Agent's answers. A tap or a long press opens the post's menu, as on a
 * message; the picture keeps its own tap.
 */
@SuppressLint("ViewConstructor")
internal class AgentNewsPostCell(context: Context, textCache: AgentMessageTextCache) :
    WCell(context, LayoutParams(MATCH_PARENT, WRAP_CONTENT)),
    WThemedView,
    AgentNewsFlightSource {
    private val newsPostView = AgentNewsStreamPostView(context).apply {
        this.textCache = textCache
        isHeadedByAvatar = true
    }
    private var postId: String? = null
    private var postDate: Date? = null
    private var post: AgentNewsPostContent? = null
    private var insertAnimation: SpringAnimation? = null
    private var insertAnimationOnFinished: (() -> Unit)? = null
    private var isInsertAnimationPending = false
    private var insertAnimationTargetHeight = 0
    private var isRenderingEnabled = true
    private val menuTouch = AgentMenuTouch()
    private val imageZoom = AgentImagePinchZoom(
        newsPostView.pictureView,
        AgentNewsStreamMetrics.PICTURE_CORNER_RADIUS.dp.toFloat()
    )
    private var openSourceAction: Int? = null
    private var digestHeadlineActions = emptyList<Int>()
    private var digestPictureActions = emptyList<Int>()
    private var downX = 0f
    private var downY = 0f

    /** Whether a tap may open the menu now; the chat says no to a tap that stops its scroll */
    var canOpenMenuOnTap: () -> Boolean = { true }

    /** How the chat opens the menu, which may wait for the keyboard to go */
    var menuPresenter: AgentMenuPresenter? = null

    /** Rows where the menu leaves the post undimmed */
    var menuRows: AgentMenuRows = { getAgentListRows(this) }

    var onOpenSource: ((url: String) -> Unit)? = null

    /** A tap on a digest's headline, which opens its news item's discussion */
    var onDigestHeadlineClick: ((AgentV2NewsDigestHeadline) -> Unit)?
        get() = newsPostView.onHeadlineClick
        set(value) {
            newsPostView.onHeadlineClick = value
        }

    /** A tap on a digest's headline picture, which opens the digest's pictures in the media viewer */
    var onDigestPictureClick: ((AgentNewsDigestPictures) -> Unit)?
        get() = newsPostView.onDigestPictureClick
        set(value) {
            newsPostView.onDigestPictureClick = value
        }

    var onPopupVisibilityChanged: ((visible: Boolean) -> Unit)? = null

    var onCopied: (() -> Unit)? = null

    var onPictureTap: (() -> Unit)? = null
    var onSizeTransitionFrame: ((previousHeight: Int) -> Unit)? = null
    var onInsertAnimationStarted: ((targetHeight: Int) -> Unit)? = null
    var onInsertAnimationFinished: (() -> Unit)? = null
    internal val layoutTargetHeight: Int
        get() = insertAnimationTargetHeight.takeIf { it > 0 } ?: height

    /** The post as the chat shows it, where a post flown in from the feed lands */
    internal val postView: View get() = newsPostView

    val shownPostId: String? get() = postId

    init {
        id = UIComponentsR.id.agent_message_assistant
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        // A digest that starts with its headlines lights its first row up into the room above the post
        clipChildren = false
        addView(newsPostView, LayoutParams(0, WRAP_CONTENT))
        setConstraints {
            toTop(newsPostView, AgentNewsStreamMetrics.TOP_INSET.toFloat())
            toBottom(newsPostView, AgentNewsStreamMetrics.TOP_INSET.toFloat())
            toStart(newsPostView, HORIZONTAL_INSET)
            toEnd(newsPostView, HORIZONTAL_INSET)
        }
        newsPostView.onPicturesChanged = {
            val previousHeight = height
            updateDigestPictureActions()
            finishInsertAnimation()
            onSizeTransitionFrame?.invoke(previousHeight)
        }
        // A tap or a long press opens the post's menu, as in Telegram; the picture keeps its own
        setOnLongClickListener {
            requestMenu(menuTouch.take(this))
            true
        }
        setMessageMenuTapListener {
            val x = downX - newsPostView.left
            val y = downY - newsPostView.top
            if (newsPostView.isOnLoadedPicture(x, y)) {
                onPictureTap?.invoke()
            } else if (canOpenMenuOnTap()) {
                requestMenu(menuTouch.take(this))
            }
        }
        // TalkBack offers the post's menu as "More actions"
        ViewCompat.replaceAccessibilityAction(
            newsPostView,
            AccessibilityNodeInfoCompat.AccessibilityActionCompat.ACTION_LONG_CLICK,
            LocaleController.getString("More actions")
        ) { _, _ ->
            requestMenu(touch = null)
            true
        }
        updateTheme()
    }

    /**
     * The discussion's avatar of [avatarSeed] with [avatarEmoji], or with the default emoji without
     * one, heads the post
     */
    fun configure(
        id: String,
        date: Date,
        post: AgentNewsPostContent,
        avatarSeed: String,
        avatarEmoji: String?,
        animate: Boolean = false
    ) {
        val previousHeight = height
        val isSameMessage = postId == id
        val preservesHeight = isSameMessage && this.post != post
        if (!isSameMessage) {
            finishInsertAnimation()
            insertAnimationTargetHeight = 0
        }
        postId = id
        postDate = date
        this.post = post
        if (post.isDigest) {
            // The post is laid out as the digest's card is in the view of the feed it was opened from
            newsPostView.configureDigest(
                post.digestFeedView,
                post.digestHeadlines,
                formatTime(post)
            )
        } else {
            newsPostView.configure(
                id,
                post.headline,
                post.body,
                post.imageUrl,
                formatTime(post),
                avatarSeed,
                avatarEmoji
            )
        }
        // The discussion opens with the whole post
        newsPostView.setExpanded(true)
        updateOpenSourceAction()
        updateDigestHeadlineActions(post.digestHeadlines)
        val shouldAnimate = animate && WGlobalStorage.getAreAnimationsActive()
        isInsertAnimationPending = shouldAnimate
        if (shouldAnimate) {
            setInsertAppearance(alpha = 0f, scale = 0.8f)
            updateLayoutParams { height = 1 }
            scheduleInsertAnimation()
        } else {
            finishInsertAnimation()
            setInsertAppearance(alpha = 1f, scale = 1f)
            updateLayoutParams { height = WRAP_CONTENT }
            if (onInsertAnimationStarted != null) {
                notifyInsertAnimationStarted(measureExpandedHeight())
            }
            notifyInsertAnimationFinished()
        }
        if (preservesHeight) onSizeTransitionFrame?.invoke(previousHeight)
    }

    private fun formatTime(post: AgentNewsPostContent): String =
        parseAgentV2Timestamp(post.publishedAt)
            ?.let { formatAgentNewsPostTime(context, it) }
            .orEmpty()

    fun makePhotoSource(): MediaViewerVC.Source? = newsPostView.makePictureSource(menuRows())

    fun makeDigestPictureSource(headline: AgentV2NewsDigestHeadline): MediaViewerVC.Source? =
        newsPostView.makeDigestPictureSource(headline, menuRows())

    override fun updateTheme() {
        newsPostView.updateTheme()
    }

    // TalkBack opens the source from the post itself
    private fun updateOpenSourceAction() {
        openSourceAction?.let { ViewCompat.removeAccessibilityAction(newsPostView, it) }
        openSourceAction = post?.let(::agentNewsSourceUrl)?.let { url ->
            ViewCompat.addAccessibilityAction(
                newsPostView,
                LocaleController.getString("\$agent_news_open_source")
            ) { _, _ ->
                onOpenSource?.invoke(url)
                true
            }
        }
    }

    // TalkBack reads a digest's headlines in the post, so each opens from an action of the post
    private fun updateDigestHeadlineActions(headlines: List<AgentV2NewsDigestHeadline>) {
        digestHeadlineActions.forEach { ViewCompat.removeAccessibilityAction(newsPostView, it) }
        digestHeadlineActions = headlines.map { headline ->
            ViewCompat.addAccessibilityAction(newsPostView, headline.headline) { _, _ ->
                onDigestHeadlineClick?.invoke(headline)
                true
            }
        }
        updateDigestPictureActions()
    }

    // Each picture that shows opens from an action of the post, as its headline does
    private fun updateDigestPictureActions() {
        digestPictureActions.forEach { ViewCompat.removeAccessibilityAction(newsPostView, it) }
        digestPictureActions = newsPostView.buildDigestPictureActions().map { action ->
            ViewCompat.addAccessibilityAction(newsPostView, action.label) { _, _ ->
                action.open()
                true
            }
        }
    }

    fun canStartPictureZoom(origin: View, event: MotionEvent): Boolean =
        imageZoom.canStart(origin, event)

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (imageZoom.onTouchEvent(this, event) { super.dispatchTouchEvent(it) }) return true
        menuTouch.track(this, event)
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            downX = event.x
            downY = event.y
        }
        return super.dispatchTouchEvent(event)
    }

    private fun requestMenu(touch: Vec2i?) {
        val shownId = postId ?: return
        presentAgentMenu(
            menuPresenter,
            newsPostView,
            touch,
            isStillShown = { isAttachedToWindow && postId == shownId },
            open = ::showMenu
        )
    }

    /** Opens the post's menu from the finger at [touch], a window point, as Telegram does; null opens it at the post */
    private fun showMenu(touch: Vec2i?) {
        val post = post ?: return
        val actions = listOf(buildAgentMessageMenuHeader(context, postDate ?: Date())) +
            buildAgentNewsMenuItems(this, post, onOpenSource, onCopied)
        onPopupVisibilityChanged?.invoke(true)
        WMenuPopup.present(
            newsPostView,
            actions,
            positioning = WMenuPopup.Positioning.BELOW,
            backdropStyle = WMenuPopup.BackdropStyle.Dimmed,
            // The post lifts on its card, as a feed's post does under its menu
            windowBackgroundStyle = buildAgentMenuBackdrop(
                frameAsPath(
                    roundRadius = AgentThreadRowMetrics.CARD_RADIUS.dp,
                    horizontalOffset = -MENU_CARD_INSET.dp,
                    verticalOffset = 0f
                ),
                menuRows()
            ),
            onWillDismiss = { onPopupVisibilityChanged?.invoke(false) },
            placement = buildAgentMenuPlacement(this, newsPostView, touch)
        )
    }

    override fun makeFlightSnapshot(): Pair<Bitmap, Rect>? =
        makeAgentBubbleFlightSnapshot(newsPostView)

    override fun makeFlightParts(): List<AgentNewsFlightPart> = newsPostView.makeFlightParts()

    /** Whether the post's pictures came or failed since this was last asked */
    fun takePictureChange(): Boolean = newsPostView.takePictureChange()

    override fun setFlightSourceHidden(isHidden: Boolean) {
        newsPostView.alpha = if (isHidden) 0f else 1f
    }

    fun setRenderingActive(active: Boolean) {
        isRenderingEnabled = active
        updateRenderingAnimations()
    }

    private fun updateRenderingAnimations() {
        if (isRenderingEnabled && isAttachedToWindow) {
            insertAnimation?.start()
            scheduleInsertAnimation()
        } else {
            insertAnimation?.cancel()
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        updateRenderingAnimations()
    }

    override fun onDetachedFromWindow() {
        imageZoom.cancel()
        super.onDetachedFromWindow()
        isInsertAnimationPending = false
        finishInsertAnimation()
        setInsertAppearance(alpha = 1f, scale = 1f)
        updateLayoutParams { height = WRAP_CONTENT }
    }

    private fun setInsertAppearance(alpha: Float, scale: Float) {
        newsPostView.alpha = alpha
        newsPostView.scaleX = scale
        newsPostView.scaleY = scale
    }

    private fun notifyInsertAnimationStarted(targetHeight: Int) {
        val callback = onInsertAnimationStarted
        onInsertAnimationStarted = null
        callback?.invoke(targetHeight)
    }

    private fun notifyInsertAnimationFinished() {
        val callback = onInsertAnimationFinished
        onInsertAnimationFinished = null
        callback?.invoke()
    }

    private fun scheduleInsertAnimation() {
        if (!isInsertAnimationPending || !isRenderingEnabled || !isAttachedToWindow) return
        doOnPreDraw {
            if (isInsertAnimationPending && isRenderingEnabled) startInsertAnimation()
        }
    }

    private fun startInsertAnimation() {
        isInsertAnimationPending = false
        finishInsertAnimation()
        val targetHeight = measureExpandedHeight()
        insertAnimationTargetHeight = targetHeight
        notifyInsertAnimationStarted(targetHeight)
        insertAnimationOnFinished = onInsertAnimationFinished
        onInsertAnimationFinished = null
        val startHeight = (targetHeight * 0.3f).toInt().coerceAtLeast(1)
        updateLayoutParams { height = startHeight }
        insertAnimation = SpringAnimation(FloatValueHolder(startHeight.toFloat())).apply {
            setStartValue(startHeight.toFloat())
            spring = SpringForce(targetHeight.toFloat()).apply {
                stiffness = 500f
                dampingRatio = SpringForce.DAMPING_RATIO_NO_BOUNCY
            }
            addUpdateListener { _, value, _ ->
                val previousHeight = height
                updateLayoutParams { height = value.toInt() }
                val appearStart = targetHeight * 0.7f
                val fraction = ((value - appearStart) / (targetHeight - appearStart))
                    .coerceIn(0f, 1f)
                setInsertAppearance(fraction, 0.8f + 0.2f * fraction)
                onSizeTransitionFrame?.invoke(previousHeight)
            }
            addEndListener { _, canceled, _, _ ->
                if (!canceled) finishInsertAnimation()
            }
            start()
        }
    }

    private fun finishInsertAnimation() {
        val animation = insertAnimation ?: return
        insertAnimation = null
        animation.cancel()
        setInsertAppearance(alpha = 1f, scale = 1f)
        updateLayoutParams { height = WRAP_CONTENT }
        insertAnimationTargetHeight = 0
        val onFinished = insertAnimationOnFinished
        insertAnimationOnFinished = null
        onFinished?.invoke()
    }

    private fun measureExpandedHeight(): Int {
        measure(
            MeasureSpec.makeMeasureSpec((parent as? View)?.width ?: width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
        )
        return measuredHeight
    }

    private companion object {
        // In dp: at the margins of the Agent's answers under it
        const val HORIZONTAL_INSET = 16f

        // The card the post lifts on while its menu shows, as a feed's post does
        const val MENU_CARD_INSET = 4f
    }
}
