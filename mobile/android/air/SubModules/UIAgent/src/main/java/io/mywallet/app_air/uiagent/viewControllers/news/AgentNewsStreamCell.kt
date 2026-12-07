package io.mywallet.app_air.uiagent.viewControllers.news

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.core.view.isGone
import androidx.core.view.isInvisible
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uiagent.agentV2.parseAgentV2Timestamp
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNewsFlightPart
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNewsFlightSource
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNewsPostContent
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.AgentMenuRows
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.AgentMenuTouch
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.AgentMessageTextCache
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.AgentNewsMenuSource
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.agentNewsMenuSources
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.buildAgentMenuBackdrop
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.buildAgentMenuPlacement
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.buildAgentMessageMenuHeader
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.buildAgentNewsMenuItems
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.buildAgentNewsShareText
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.formatAgentChatTime
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.getAgentListRows
import io.mywallet.app_air.uiagent.viewControllers.agent.makeAgentBubbleFlightSnapshot
import io.mywallet.app_air.uiagent.viewControllers.threadList.AgentThreadDateFormatting
import io.mywallet.app_air.uiagent.viewControllers.threadList.AgentThreadRowMetrics
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.viewControllers.mediaViewer.MediaViewerVC
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.frameAsPath
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.Vec2i
import io.mywallet.app_air.walletcontext.helpers.ShareHelpers
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsDigestHeadline
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsFeedDigest
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsFeedItem
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadDigestCard
import java.util.Date
import kotlin.math.roundToInt

/**
 * What colors the avatar of a news item's post: its discussion's thread, or the news item before it
 * is discussed
 */
internal fun makeAgentNewsAvatarSeed(threadId: String?, eventId: Int): String =
    threadId ?: "news-$eventId"

/**
 * A news item or a digest of the News feed as a row of the stream, as Threads shows them: the post,
 * Discuss and the post's sources and Share under it, and a hairline under the row, without a
 * bubble. A long press on the row opens the post's menu, with the row lifted on its card; its
 * buttons keep their own taps.
 */
@SuppressLint("ViewConstructor")
internal class AgentNewsStreamCell(context: Context, textCache: AgentMessageTextCache) :
    WCell(context, LayoutParams(MATCH_PARENT, WRAP_CONTENT)),
    WThemedView,
    AgentNewsFlightSource {
    // The list binds its cells again after the theme changes, rather than theming them as it
    // themes the views around it, so a cell themes itself as it is bound. Declared before `init`,
    // which themes the cell first.
    private var appliedIsDark: Boolean? = null
    private var appliedTint: Int? = null

    val postView = AgentNewsStreamPostView(context).apply { this.textCache = textCache }

    // A tap anywhere on the post opens its discussion, so the whole row lights up under the finger,
    // as Twitter's posts do
    private val rowRipple = WRippleDrawable.create(0f)
    val discussStrip = AgentNewsDiscussStrip(context)
    private val sourcesIcon = ImageView(context).apply {
        setImageResource(R.drawable.ic_link)
        scaleType = ImageView.ScaleType.FIT_CENTER
    }
    private val sourcesCount = WLabel(context).apply {
        setStyle(ACTION_TEXT_SIZE, WFont.Medium)
        setSingleLine()
    }
    private val sourcesButton = LinearLayout(context).apply {
        id = generateViewId()
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        background = WRippleDrawable.create(ACTION_SIZE.dp / 2f)
        setPadding(ACTION_PADDING.dp, ACTION_PADDING.dp, ACTION_PADDING.dp, ACTION_PADDING.dp)
        isClickable = true
        isFocusable = true
        contentDescription = LocaleController.getString("\$agent_news_sources")
        addView(sourcesIcon, LinearLayout.LayoutParams(ACTION_ICON.dp, ACTION_ICON.dp))
        addView(
            sourcesCount,
            LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                marginStart = ACTION_COUNT_SPACING.dp
            }
        )
    }
    private val shareButton = ImageView(context).apply {
        id = generateViewId()
        setImageResource(R.drawable.ic_share)
        scaleType = ImageView.ScaleType.FIT_CENTER
        background = WRippleDrawable.create(ACTION_SIZE.dp / 2f)
        setPadding(ACTION_PADDING.dp, ACTION_PADDING.dp, ACTION_PADDING.dp, ACTION_PADDING.dp)
        isClickable = true
        isFocusable = true
        contentDescription = LocaleController.getString("Share")
    }
    private val actions = LinearLayout(context).apply {
        id = generateViewId()
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        addView(sourcesButton, LinearLayout.LayoutParams(WRAP_CONTENT, ACTION_SIZE.dp))
        addView(
            shareButton,
            LinearLayout.LayoutParams(ACTION_SIZE.dp, ACTION_SIZE.dp).apply {
                marginStart = ACTION_SPACING.dp
            }
        )
    }
    private val separator = View(context).apply { id = generateViewId() }
    private val pictureZoom = AgentImagePinchZoom(
        postView.pictureView,
        AgentNewsStreamMetrics.PICTURE_CORNER_RADIUS.dp.toFloat()
    )
    private val menuTouch = AgentMenuTouch()
    private var downX = 0f
    private var downY = 0f
    private var post: AgentNewsPostContent? = null
    private var postDate: Date? = null
    private var sources = emptyList<AgentNewsMenuSource>()
    private var expandAction: Int? = null
    private var digestPictureActions = emptyList<Int>()

    /** Rows where the menu leaves the row undimmed */
    var menuRows: AgentMenuRows = { getAgentListRows(this) }
    var onPopupVisibilityChanged: ((visible: Boolean) -> Unit)? = null
    var onCopied: (() -> Unit)? = null
    var onOpenSource: ((url: String) -> Unit)? = null

    /** A tap on the loaded picture */
    var onPictureTap: (() -> Unit)? = null

    /** A tap on a collapsed post's Expand, which then shows whole */
    var onExpand: (() -> Unit)? = null

    /** A tap on a digest's headline, which opens its news item's discussion */
    var onHeadlineClick: ((AgentV2NewsDigestHeadline) -> Unit)?
        get() = postView.onHeadlineClick
        set(value) {
            postView.onHeadlineClick = value
        }

    /**
     * A tap on a digest headline's picture, which opens the digest's pictures in the media viewer
     */
    var onDigestPictureClick: ((AgentNewsDigestPictures) -> Unit)?
        get() = postView.onDigestPictureClick
        set(value) {
            postView.onDigestPictureClick = value
        }

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        addView(postView, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
        addView(discussStrip, ConstraintLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(actions, ConstraintLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(separator, ConstraintLayout.LayoutParams(0, 1))
        setConstraints {
            toTop(postView, AgentNewsStreamMetrics.TOP_INSET.toFloat())
            toStart(postView, AgentNewsStreamMetrics.LEADING_INSET.toFloat())
            toEnd(postView, AgentNewsStreamMetrics.TRAILING_INSET.toFloat())
            // Discuss's pill stands at the text's leading edge, as far under the post as above the
            // hairline
            topToBottom(discussStrip, postView, PILL_SPACING.toFloat())
            toStart(discussStrip, PILL_START.toFloat())
            centerYToCenterY(actions, discussStrip)
            toEnd(actions, ACTIONS_END.toFloat())
            topToBottom(separator, discussStrip, PILL_SPACING.toFloat())
            toStart(separator, SEPARATOR_INSET.toFloat())
            toEnd(separator, SEPARATOR_INSET.toFloat())
            toBottom(separator)
        }
        postView.onPicturesChanged = ::updateDigestPictureActions
        postView.onCollapseChanged = ::updateExpandAction
        setOnLongClickListener {
            showMenu(menuTouch.take(this))
            true
        }
        background = rowRipple
        setOnClickListener { onRowClick() }
        sourcesButton.setOnClickListener { showSourcesMenu() }
        shareButton.setOnClickListener { share() }
        // TalkBack offers the post's menu as "More actions"
        ViewCompat.replaceAccessibilityAction(
            postView,
            AccessibilityNodeInfoCompat.AccessibilityActionCompat.ACTION_LONG_CLICK,
            LocaleController.getString("More actions")
        ) { _, _ ->
            showMenu(touch = null)
            true
        }
        updateTheme()
    }

    /**
     * A news item: its discussion's avatar, which the news names before it is discussed, its
     * headline and time, body and picture, and Discuss, its sources and Share.
     * [isDiscussionStarted]: the user has written in the item's discussion, which only then is
     * continued.
     */
    fun configure(
        item: AgentV2NewsFeedItem,
        post: AgentNewsPostContent,
        isDiscussionStarted: Boolean
    ) {
        updateThemeIfChanged()
        val date = parseAgentV2Timestamp(item.deliveredAt)
        this.post = post
        postDate = date
        postView.configure(
            "news-${item.eventId}",
            item.headline,
            item.body,
            item.imageUrl,
            date?.let { formatAgentChatTime(context, it) }.orEmpty(),
            makeAgentNewsAvatarSeed(item.discussion?.threadId, item.eventId),
            item.discussion?.icon ?: item.discussionNaming?.icon
        )
        discussStrip.configure(item, isDiscussionStarted)
        sources = agentNewsMenuSources(post)
        sourcesButton.isGone = sources.isEmpty()
        sourcesCount.text = sources.size.toString()
        shareButton.isGone = buildAgentNewsShareText(post) == null
        updateDigestPictureActions()
    }

    /**
     * A digest: the News avatar and the digest's title, how many news it covers, its top headlines
     * in a box, and Discuss. In the digests view the box's last line only counts the rest; in all
     * news the rest are below it.
     */
    fun configure(digest: AgentV2NewsFeedDigest, isInDigestsView: Boolean) {
        updateThemeIfChanged()
        val date = parseAgentV2Timestamp(digest.deliveredAt)
        post = AgentNewsPostContent(
            AgentV2ThreadDigestCard(digest.id, digest.deliveredAt, digest.total, digest.top)
        )
        postDate = date
        val remainder = (digest.total - digest.top.size).takeIf { it > 0 }?.let {
            LocaleController.getPlural(
                it,
                if (isInDigestsView) "\$agent_digest_more_count" else "\$agent_digest_more_below"
            )
        }
        postView.configureDigest(
            digest.total,
            digest.top,
            remainder,
            date?.let { formatAgentChatTime(context, it) }.orEmpty()
        )
        discussStrip.configureDiscuss(LocaleController.getString("\$agent_digest_title"))
        sources = emptyList()
        sourcesButton.isGone = true
        shareButton.isGone = true
        updateDigestPictureActions()
    }

    fun setUnread(isUnread: Boolean) = postView.setUnread(isUnread)

    fun setExpanded(isExpanded: Boolean) = postView.setExpanded(isExpanded)

    /** A row a day's line or the "caught up" line follows leaves its hairline to it */
    fun setSeparatorHidden(isHidden: Boolean) {
        separator.isInvisible = isHidden
    }

    fun makePictureSource(): MediaViewerVC.Source? = postView.makePictureSource(menuRows())

    fun makeDigestPictureSource(headline: AgentV2NewsDigestHeadline): MediaViewerVC.Source? =
        postView.makeDigestPictureSource(headline, menuRows())

    fun canStartPictureZoom(origin: View, event: MotionEvent): Boolean =
        pictureZoom.canStart(origin, event)

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (pictureZoom.onTouchEvent(this, event) { super.dispatchTouchEvent(it) }) return true
        menuTouch.track(this, event)
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            downX = event.x
            downY = event.y
        }
        return super.dispatchTouchEvent(event)
    }

    override fun onDetachedFromWindow() {
        pictureZoom.cancel()
        super.onDetachedFromWindow()
    }

    /**
     * A tap anywhere on the post opens its discussion, as Threads opens a post. The loaded picture
     * opens in the media viewer and a collapsed post's Expand shows the post whole; the buttons and
     * a digest's headlines take their own taps.
     */
    private fun onRowClick() {
        val x = downX - postView.left
        val y = downY - postView.top
        when {
            postView.isOnLoadedPicture(x, y) -> onPictureTap?.invoke()
            postView.isOnExpand(x, y) -> onExpand?.invoke()
            else -> discussStrip.onClick?.invoke()
        }
    }

    private fun showMenu(touch: Vec2i?) {
        val post = post ?: return
        val actions = listOf(buildAgentMessageMenuHeader(context, postDate ?: Date())) +
            buildAgentNewsMenuItems(this, post, onOpenSource, onCopied)
        onPopupVisibilityChanged?.invoke(true)
        WMenuPopup.present(
            postView,
            actions,
            positioning = WMenuPopup.Positioning.BELOW,
            backdropStyle = WMenuPopup.BackdropStyle.Dimmed,
            // The row lifts on a card as wide as the feed, as a chat's row does under its menu
            windowBackgroundStyle = buildAgentMenuBackdrop(
                frameAsPath(roundRadius = AgentThreadRowMetrics.CARD_RADIUS.dp),
                menuRows()
            ),
            onWillDismiss = { onPopupVisibilityChanged?.invoke(false) },
            placement = buildAgentMenuPlacement(this, postView, touch)
        )
    }

    // The post's sources, each opening its link, out of the button
    private fun showSourcesMenu() {
        if (sources.isEmpty()) return
        WMenuPopup.present(
            sourcesButton,
            sources.map { source ->
                WMenuPopup.Item(null, source.name) { onOpenSource?.invoke(source.url) }
            },
            positioning = WMenuPopup.Positioning.BELOW,
            isAlignedToEnd = true,
            windowBackgroundStyle = WMenuPopup.BackgroundStyle.Transparent
        )
    }

    private fun share() {
        val post = post ?: return
        val text = buildAgentNewsShareText(post) ?: return
        ShareHelpers.shareText(context, text, post.headline)
    }

    // TalkBack expands a collapsed post from an action of the post
    private fun updateExpandAction() {
        expandAction?.let { ViewCompat.removeAccessibilityAction(postView, it) }
        expandAction = if (postView.isCollapsed) {
            ViewCompat.addAccessibilityAction(postView, LocaleController.getString("Expand")) {
                    _,
                    _
                ->
                onExpand?.invoke()
                true
            }
        } else {
            null
        }
    }

    // Each picture of a digest's headlines that shows opens from an action of the post, as its
    // headline does
    private fun updateDigestPictureActions() {
        digestPictureActions.forEach { ViewCompat.removeAccessibilityAction(postView, it) }
        digestPictureActions = postView.buildDigestPictureActions().map { action ->
            ViewCompat.addAccessibilityAction(postView, action.label) { _, _ ->
                action.open()
                true
            }
        }
    }

    override fun makeFlightSnapshot(): Pair<Bitmap, Rect>? = makeAgentBubbleFlightSnapshot(postView)

    override fun makeFlightParts(): List<AgentNewsFlightPart> = postView.makeFlightParts()

    override fun setFlightSourceHidden(isHidden: Boolean) {
        postView.alpha = if (isHidden) 0f else 1f
    }

    private fun updateThemeIfChanged() {
        if (appliedIsDark != ThemeManager.isDark || appliedTint != WColor.Tint.color) updateTheme()
    }

    override fun updateTheme() {
        appliedIsDark = ThemeManager.isDark
        appliedTint = WColor.Tint.color
        postView.updateTheme()
        discussStrip.updateTheme()
        val secondary = WColor.SecondaryText.color
        sourcesIcon.setColorFilter(secondary)
        sourcesCount.setTextColor(secondary)
        shareButton.setColorFilter(secondary)
        listOf(sourcesButton.background, shareButton.background).forEach {
            (it as? WRippleDrawable)?.rippleColor = WColor.BackgroundRipple.color
        }
        rowRipple.backgroundColor = Color.TRANSPARENT
        rowRipple.rippleColor = WColor.BackgroundRipple.color
        separator.setBackgroundColor(WColor.Separator.color)
    }

    private companion object {
        // Discuss's pill stands at the text's leading edge, 12 dp under the post and over the
        // hairline
        val PILL_START = AgentNewsStreamMetrics.LEADING_INSET + AgentNewsStreamMetrics.TEXT_START
        const val PILL_SPACING = 12

        // The actions' icons, as small as the time, with room around them for a finger
        const val ACTION_ICON = 20
        const val ACTION_PADDING = 8
        const val ACTION_SIZE = ACTION_ICON + 2 * ACTION_PADDING
        const val ACTION_SPACING = 4
        const val ACTION_COUNT_SPACING = 4
        const val ACTION_TEXT_SIZE = 13f
        const val ACTIONS_END = 8

        // The hairlines between the posts stand as far from both sides as the text from the
        // trailing one
        const val SEPARATOR_INSET = AgentNewsStreamMetrics.TRAILING_INSET
    }
}

/**
 * A day of the feed's posts in the middle of the hairline between them, which it splits in two;
 * also the line under the posts that came since the user last read the feed. The newest day's row,
 * over the first post, keeps no room and shows nothing, the capsule pinned under the header telling
 * the day.
 */
@SuppressLint("ViewConstructor")
internal class AgentNewsStreamDayCell(context: Context) :
    WCell(context, LayoutParams(MATCH_PARENT, WRAP_CONTENT)),
    WThemedView {
    // Bound again after the theme changes, as the post cells are. Declared before `init`, which
    // themes the cell first.
    private var appliedIsDark: Boolean? = null
    private var appliedTint: Int? = null

    private val titleLabel = WLabel(context).apply {
        setStyle(TITLE_TEXT_SIZE, WFont.Medium)
        setSingleLine()
        gravity = Gravity.CENTER
    }
    private val leadingLine = View(context).apply { id = generateViewId() }
    private val trailingLine = View(context).apply { id = generateViewId() }
    private val titleLocation = IntArray(2)
    private var isCollapsed = false

    init {
        addView(leadingLine, ConstraintLayout.LayoutParams(0, 1))
        addView(titleLabel, ConstraintLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(trailingLine, ConstraintLayout.LayoutParams(0, 1))
        setConstraints {
            toTop(titleLabel, VERTICAL_INSET.toFloat())
            toBottom(titleLabel, VERTICAL_INSET.toFloat())
            toCenterX(titleLabel)
            toStart(leadingLine, SIDE_INSET.toFloat())
            endToStart(leadingLine, titleLabel, TITLE_SPACING.toFloat())
            centerYToCenterY(leadingLine, titleLabel)
            startToEnd(trailingLine, titleLabel, TITLE_SPACING.toFloat())
            toEnd(trailingLine, SIDE_INSET.toFloat())
            centerYToCenterY(trailingLine, titleLabel)
        }
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        ViewCompat.setAccessibilityHeading(this, true)
        titleLabel.importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        updateTheme()
    }

    /**
     * A day, as the capsule pinned under the header writes it; [isCollapsed]: the newest day's row
     */
    fun configure(date: Date, isCollapsed: Boolean) {
        configure(
            AgentThreadDateFormatting.formatDayText(
                date,
                Date(),
                today = LocaleController.getString("Today"),
                yesterday = LocaleController.getString("Yesterday"),
                langCode = LocaleController.activeLanguage.langCode
            ),
            isCollapsed
        )
    }

    /** The line under the posts that came since the user last read the feed */
    fun configureCaughtUp() =
        configure(LocaleController.getString("\$agent_news_all_caught_up"), false)

    private fun configure(title: String, isCollapsed: Boolean) {
        if (appliedIsDark != ThemeManager.isDark || appliedTint != WColor.Tint.color) updateTheme()
        this.isCollapsed = isCollapsed
        titleLabel.text = title
        contentDescription = title.takeUnless { isCollapsed }
        importantForAccessibility = if (isCollapsed) {
            IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        } else {
            IMPORTANT_FOR_ACCESSIBILITY_YES
        }
        listOf(titleLabel, leadingLine, trailingLine).forEach { it.isInvisible = isCollapsed }
        layoutParams = layoutParams?.apply { height = if (isCollapsed) 0 else WRAP_CONTENT }
        setTitleHidden(false)
    }

    /** The day gives way to the capsule pinned under the header while that shows it */
    fun setTitleHidden(isHidden: Boolean) {
        if (!isCollapsed) titleLabel.alpha = if (isHidden) 0f else 1f
    }

    /** Where the title's top shows on screen, for the pinned capsule to take its place */
    fun getTitleScreenTop(): Int {
        if (isCollapsed) {
            getLocationOnScreen(titleLocation)
            return titleLocation[1]
        }
        titleLabel.getLocationOnScreen(titleLocation)
        return titleLocation[1] - (CAPSULE_OVERHANG.dp).roundToInt()
    }

    override fun updateTheme() {
        appliedIsDark = ThemeManager.isDark
        appliedTint = WColor.Tint.color
        titleLabel.setTextColor(WColor.SecondaryText)
        leadingLine.setBackgroundColor(WColor.Separator.color)
        trailingLine.setBackgroundColor(WColor.Separator.color)
    }

    private companion object {
        const val TITLE_TEXT_SIZE = 13f
        const val VERTICAL_INSET = 8
        const val TITLE_SPACING = 10
        const val SIDE_INSET = AgentNewsStreamMetrics.TRAILING_INSET

        // The pinned capsule's text stands this far inside its capsule's top
        const val CAPSULE_OVERHANG = 4f
    }
}
