package io.mywallet.app_air.uiagent.viewControllers.news

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.text.Layout
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.StaticLayout
import android.text.TextPaint
import android.text.style.ForegroundColorSpan
import android.text.style.LineHeightSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import androidx.core.graphics.createBitmap
import androidx.core.graphics.withTranslation
import androidx.core.view.isGone
import androidx.core.view.isVisible
import com.facebook.common.executors.UiThreadImmediateExecutorService
import com.facebook.datasource.BaseDataSubscriber
import com.facebook.datasource.DataSource
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.imagepipeline.request.ImageRequest
import io.mywallet.app_air.uiagent.R
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNewsFlightPart
import io.mywallet.app_air.uiagent.viewControllers.agent.MarkdownParser
import io.mywallet.app_air.uiagent.viewControllers.agent.agentCodeColor
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.AgentMessageTextCache
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentUnreadDotView
import io.mywallet.app_air.uiagent.viewControllers.threadList.AgentThreadAvatarView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.image.Content
import io.mywallet.app_air.uicomponents.image.WCustomImageView
import io.mywallet.app_air.uicomponents.viewControllers.mediaViewer.MediaViewerVC
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsDigestHeadline
import io.mywallet.app_air.walletcore.pushNotifications.AgentNewsFeedView
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * A news item or a digest as a post of the News feed, as Threads shows one, without a bubble: a news
 * item with the avatar of its topic at the leading side, the time under it, and beside it the
 * headline, text and picture; a digest with its headlines, each led by its news item's picture in
 * the avatar's column, under the digests' target in the avatar's place and its title beside it in
 * the suggestions' gradient, without a time, a line that Digests leaves out. A discussion starts
 * with it: a news item headed, as Telegram heads a channel's post, by a small avatar, "News" and
 * the time at the header's end, with the text across the post's width under them; a digest laid
 * out as in the view of the feed it was opened from. The view is as large as the post, without
 * room around it.
 *
 * A post longer than ten lines, its headline's counted, ends at the last of them with "… Expand",
 * and a tap on Expand shows it whole.
 */
@SuppressLint("ViewConstructor")
internal class AgentNewsStreamPostView(context: Context) :
    ViewGroup(context),
    WThemedView {
    private val avatarView = AgentThreadAvatarView(context, AgentNewsStreamMetrics.AVATAR.dp)

    // The small avatar heading a discussion's post
    private val headerAvatarView = AgentThreadAvatarView(context, HEADER_AVATAR.dp)
    private val timeLabel = WLabel(context).apply {
        setStyle(TIME_TEXT_SIZE)
        setSingleLine()
        gravity = Gravity.CENTER
    }

    // "News" in the accent color between the avatar and the time heading a discussion's post
    private val authorLabel = WLabel(context).apply {
        setStyle(TEXT_SIZE, WFont.Medium)
        setSingleLine()
        isGone = true
    }
    private val titleLabel = WLabel(context).apply {
        setStyle(TEXT_SIZE, WFont.Medium)
        setLineHeight(TITLE_LINE_HEIGHT)
        isSingleLine = false
        maxLines = Int.MAX_VALUE
        addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> updateTitleGradient() }
    }
    private val unreadDot = AgentUnreadDotView(context).apply { isGone = true }

    // The digests' target in the avatar's place, on no fill of its own
    private val digestMark = AgentNewsDigestMarkView(context)
    private val bodyLabel = WLabel(context).apply {
        setStyle(TEXT_SIZE)
        setLineHeight(BODY_LINE_HEIGHT)
        isSingleLine = false
        maxLines = Int.MAX_VALUE
        ellipsize = null
    }
    private val pictureBorder = GradientDrawable().apply {
        cornerRadius = AgentNewsStreamMetrics.PICTURE_CORNER_RADIUS.dp.toFloat()
    }

    /** The news item's picture, which shows once it loads and gives way when it fails */
    val pictureView = WCustomImageView(context).apply {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        contentDescription = LocaleController.getString("Picture")
        foreground = pictureBorder
        isGone = true
    }

    // A digest's headlines, which reach past the post's sides as far as their light does
    private val digestHeadlines = AgentNewsDigestHeadlinesView(context).apply { isGone = true }

    /** A tap on a digest's headline, which opens its news item's discussion */
    var onHeadlineClick: ((AgentV2NewsDigestHeadline) -> Unit)?
        get() = digestHeadlines.onHeadlineClick
        set(value) {
            digestHeadlines.onHeadlineClick = value
        }

    /**
     * A tap on a digest headline's picture, which opens the digest's pictures in the media viewer
     */
    var onDigestPictureClick: ((AgentNewsDigestPictures) -> Unit)?
        get() = digestHeadlines.onPictureClick
        set(value) {
            digestHeadlines.onPictureClick = value
        }

    /**
     * The picture of a news item or a digest's headline loaded or failed, which can change the
     * post's height
     */
    var onPicturesChanged: (() -> Unit)? = null

    // A picture came or failed since the post's parts were last taken for a flight
    private var hasPictureChange = false

    /** The post ended at its last line shown with Expand, or came to show whole */
    var onCollapseChanged: (() -> Unit)? = null

    var textCache: AgentMessageTextCache? = null

    /** The post ends at its last line shown with Expand */
    var isCollapsed = false
        private set(value) {
            if (field == value) return
            field = value
            onCollapseChanged?.invoke()
        }

    /**
     * A small avatar, "News" and the time head the post, and the text takes its full width, as a
     * discussion opens with it
     */
    var isHeadedByAvatar = false
        set(value) {
            if (field == value) return
            field = value
            timeLabel.setStyle(if (value) HEADED_TIME_TEXT_SIZE else TIME_TEXT_SIZE)
            timeLabel.gravity = if (value) Gravity.START else Gravity.CENTER
            updateHeaderVisibility()
            updateDigestReach()
            bodyCutWidth = 0
            requestLayout()
        }

    private var isDigest = false

    // The headline's line, or a digest's target and title, which Digests leaves out
    private var hasTitleLine = true
    private var isExpanded = false
    private var isUnread = false

    // What TalkBack reads first: the headline, or a digest's title or else its headlines
    private var title = ""
    private var bodyId = ""
    private var bodyMarkdown: String? = null
    private var fullBody: CharSequence? = null

    // What the body was last rendered from, and the width it was last cut at, so that it is parsed
    // and cut again only when one of them changes
    private var renderedBody: Triple<String?, Int, Float>? = null
    private var bodyCutWidth = 0
    private var pictureUrl: String? = null
    private var isPictureFailed = false

    // The load of the picture that failed before, tried again out of sight
    private var pictureRetry: DataSource<Void?>? = null
    private var pictureAspectRatio: Float? = null
    private val firstHeadlineFrame = Rect()

    init {
        id = generateViewId()
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        isFocusable = true
        // The time, as wide as it reads, reaches past the avatar's sides, as on iOS
        clipChildren = false
        listOf(
            avatarView,
            headerAvatarView,
            timeLabel,
            authorLabel,
            titleLabel,
            bodyLabel,
            pictureView,
            digestMark,
            digestHeadlines,
            // Over the light of the digest's first headline, which it can stand beside
            unreadDot
        ).forEach { addView(it) }
        listOf(avatarView, headerAvatarView, timeLabel, authorLabel, titleLabel)
            .forEach { it.importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }
        bodyLabel.importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        pictureView.onFinalImageSet = { info ->
            hasPictureChange = true
            pictureAspectRatio = info?.takeIf { it.width > 0 && it.height > 0 }
                ?.let { it.width.toFloat() / it.height }
            pictureUrl?.let(failedPictureUrls::remove)
            if (isPictureFailed) {
                isPictureFailed = false
                pictureView.isGone = false
                onPicturesChanged?.invoke()
            }
        }
        pictureView.onFailure = {
            hasPictureChange = true
            pictureUrl?.let(::rememberFailedPicture)
            if (!pictureView.isGone) {
                isPictureFailed = true
                pictureView.isGone = true
                onPicturesChanged?.invoke()
            }
        }
        digestHeadlines.onPicturesChanged = {
            hasPictureChange = true
            onPicturesChanged?.invoke()
        }
        updateHeaderVisibility()
        updateDigestReach()
        updateTheme()
    }

    /**
     * A news item: the avatar of [avatarSeed] with [avatarEmoji], or with the default emoji when the
     * news names none, the headline and time, the body and the picture
     */
    fun configure(
        id: String,
        headline: String,
        body: String?,
        pictureUrl: String?,
        time: String,
        avatarSeed: String,
        avatarEmoji: String?
    ) {
        val emoji = avatarEmoji?.takeIf(String::isNotBlank) ?: DEFAULT_NEWS_EMOJI
        avatarView.configure(avatarSeed, emoji)
        headerAvatarView.configure(avatarSeed, emoji)
        isDigest = false
        hasTitleLine = true
        updateHeaderVisibility()
        title = headline
        titleLabel.text = headline
        timeLabel.text = time
        authorLabel.text = LocaleController.getString("News")
        bodyId = id
        bodyMarkdown = body
        renderBody()
        setPicture(pictureUrl)
        updateDescription()
        requestLayout()
    }

    /**
     * A digest as [view] of the feed shows it, with the time and its top headlines, which end the
     * post: All News titles it with the digests' title, and Digests starts it with them
     */
    fun configureDigest(
        view: AgentNewsFeedView,
        headlines: List<AgentV2NewsDigestHeadline>,
        time: String
    ) {
        isDigest = true
        hasTitleLine = view == AgentNewsFeedView.All
        updateHeaderVisibility()
        val digestTitle = LocaleController.getString("\$agent_digest_title")
        title = if (hasTitleLine) digestTitle else headlines.joinToString(", ") { it.headline }
        titleLabel.text = digestTitle
        timeLabel.text = time
        bodyMarkdown = null
        renderBody()
        digestHeadlines.configure(headlines)
        setPicture(null)
        updateDescription()
        requestLayout()
    }

    // The digest's headlines reach past the feed's post to the row's sides, as a post's light does,
    // and stay within a discussion's post, their light on rounded corners
    private val digestReachStart: Int
        get() = if (isHeadedByAvatar) 0 else AgentNewsStreamMetrics.LEADING_INSET.dp
    private val digestReachEnd: Int
        get() = if (isHeadedByAvatar) 0 else AgentNewsStreamMetrics.TRAILING_INSET.dp

    private fun updateDigestReach() {
        val radius = if (isHeadedByAvatar) DISCUSSION_ROW_CORNER_RADIUS.dp.toFloat() else 0f
        digestHeadlines.setRowReach(digestReachStart, digestReachEnd, radius)
    }

    fun setUnread(isUnread: Boolean) {
        if (this.isUnread == isUnread) return
        this.isUnread = isUnread
        updateUnreadDots()
        // The dot narrows the headline, which can take another line
        bodyCutWidth = 0
        updateDescription()
        requestLayout()
    }

    // The avatar, or a digest's target, and the time beside the text in the feed, or over it with
    // "News" in a discussion
    private fun updateHeaderVisibility() {
        avatarView.isVisible = !isDigest && !isHeadedByAvatar
        headerAvatarView.isVisible = !isDigest && isHeadedByAvatar
        digestMark.isVisible = isDigest && hasTitleLine
        titleLabel.isVisible = hasTitleLine
        digestHeadlines.isVisible = isDigest
        authorLabel.isVisible = isHeadedByAvatar && !isDigest
        timeLabel.isVisible = !isDigest
        updateUnreadDots()
        updateTitleGradient()
    }

    // The dot at the post's trailing edge, by a news item's headline or a digest's title, or by the
    // first headline of a digest without its title line, which keeps room for it as a headline does
    private fun updateUnreadDots() {
        unreadDot.isVisible = isUnread
        digestHeadlines.setFirstHeadlineEndInset(
            if (isUnread && !hasTitleLine) UNREAD_DOT_ROOM.dp else 0
        )
    }

    /** [isExpanded]: the post shows whole, rather than ending at its last line shown with Expand */
    fun setExpanded(isExpanded: Boolean) {
        if (this.isExpanded == isExpanded) return
        this.isExpanded = isExpanded
        bodyCutWidth = 0
        requestLayout()
    }

    /** Where the media viewer opens from and closes to the picture, once it shows */
    fun makePictureSource(visibleRows: IntRange): MediaViewerVC.Source? {
        if (pictureView.isGone || !pictureView.isImageShown) return null
        val radius = AgentNewsStreamMetrics.PICTURE_CORNER_RADIUS.dp.toFloat()
        return MediaViewerVC.Source(pictureView, radius, pictureAspectRatio, visibleRows, radius)
    }

    fun makeDigestPictureSource(
        headline: AgentV2NewsDigestHeadline,
        visibleRows: IntRange
    ): MediaViewerVC.Source? = digestHeadlines.makePictureSource(headline, visibleRows)

    /** TalkBack's actions that open the digest's pictures that show */
    fun buildDigestPictureActions(): List<AgentNewsDigestPictureAction> =
        digestHeadlines.buildPictureActions()

    /**
     * Whether a picture came or failed since this was last asked, so a card flying into the post
     * takes its parts' pictures again as they come
     */
    fun takePictureChange(): Boolean = hasPictureChange.also { hasPictureChange = false }

    /** Whether [x], [y] in the post fall on its loaded picture */
    fun isOnLoadedPicture(x: Float, y: Float): Boolean =
        !pictureView.isGone && pictureView.isImageShown && pictureView.contains(x, y)

    /** Whether [x], [y] in the post fall on a collapsed post's Expand, or a finger's width off */
    fun isOnExpand(x: Float, y: Float): Boolean {
        if (!isCollapsed) return false
        val layout = bodyLabel.layout ?: return false
        val textLength = bodyLabel.text?.length ?: return false
        val expandLength = LocaleController.getString("Expand").length
        if (textLength < expandLength) return false
        val path = Path()
        layout.getSelectionPath(textLength - expandLength, textLength, path)
        val bounds = RectF()
        path.computeBounds(bounds, true)
        bounds.offset(
            (bodyLabel.left + bodyLabel.totalPaddingLeft).toFloat(),
            (bodyLabel.top + bodyLabel.totalPaddingTop).toFloat()
        )
        val outset = EXPAND_TAP_OUTSET.dp.toFloat()
        bounds.inset(-outset, -outset)
        return bounds.contains(x, y)
    }

    /**
     * Pictures of the post's parts that fly on their own between the feed's layout of the post and
     * a discussion's: the avatar or a digest's target, the time, "News", the text, a digest's
     * headlines one by one and its footer, and the picture, each with its frame in the post
     */
    fun makeFlightParts(): List<AgentNewsFlightPart> {
        if (width <= 0 || height <= 0) return emptyList()
        val avatar = when {
            isDigest -> digestMark
            headerAvatarView.isVisible -> headerAvatarView
            else -> avatarView
        }
        val parts = listOfNotNull(
            makeFlightPart(AgentNewsFlightPart.Kind.Avatar, avatar),
            makeFlightPart(AgentNewsFlightPart.Kind.Time, timeLabel),
            makeFlightPart(AgentNewsFlightPart.Kind.Author, authorLabel),
            makeContentFlightPart(),
            makeFlightPart(
                AgentNewsFlightPart.Kind.Picture,
                pictureView,
                isPlaceholder = pictureAspectRatio == null
            )
        )
        return if (isDigest) parts + makeDigestFlightParts() else parts
    }

    // Each headline that shows
    private fun makeDigestFlightParts(): List<AgentNewsFlightPart> =
        digestHeadlines.shownRows.mapNotNull { (eventId, row) ->
            makeDigestFlightPart(AgentNewsFlightPart.Kind.DigestRow(eventId), row)
        }

    /**
     * A picture of [view], a digest's headline or footer, across the post's width, with its frame in
     * the post. Past the post's sides the digest holds only its light, and within them it lays its
     * headlines out alike in the feed and a discussion.
     */
    private fun makeDigestFlightPart(
        kind: AgentNewsFlightPart.Kind,
        view: View
    ): AgentNewsFlightPart? {
        if (view.width <= 0 || view.height <= 0) return null
        val frame = Rect(0, 0, view.width, view.height)
        offsetDescendantRectToMyCoords(view, frame)
        val left = max(frame.left, 0)
        val right = min(frame.right, width)
        if (right <= left) return null
        val bitmap = createBitmap(right - left, frame.height())
        Canvas(bitmap).withTranslation((frame.left - left).toFloat(), 0f) { view.draw(this) }
        val partFrame = RectF(
            left.toFloat(),
            frame.top.toFloat(),
            right.toFloat(),
            frame.bottom.toFloat()
        )
        return AgentNewsFlightPart(kind, bitmap, partFrame)
    }

    private fun makeFlightPart(
        kind: AgentNewsFlightPart.Kind,
        view: View,
        isPlaceholder: Boolean = false
    ): AgentNewsFlightPart? {
        if (!view.isVisible || view.width <= 0 || view.height <= 0) return null
        val bitmap = createBitmap(view.width, view.height)
        view.draw(Canvas(bitmap))
        val frame = RectF(
            view.left.toFloat(),
            view.top.toFloat(),
            view.right.toFloat(),
            view.bottom.toFloat()
        )
        return AgentNewsFlightPart(kind, bitmap, frame, isPlaceholder)
    }

    // The headline, the unread dot and the body, across the text's column. A digest without its
    // title line has none of them: its dot stands by its first headline and stays out of the flight,
    // as the discussion's post shows none.
    private fun makeContentFlightPart(): AgentNewsFlightPart? {
        val views = listOfNotNull(titleLabel, unreadDot.takeIf { hasTitleLine }, bodyLabel)
            .filter { it.isVisible && it.width > 0 && it.height > 0 }
        if (views.isEmpty()) return null
        val textWidth = getTextWidth(width)
        val start = getTextStart()
        val left = if (LocaleController.isRTL) width - start - textWidth else start
        val top = views.minOf { it.top }
        val bottom = views.maxOf { it.bottom }
        if (textWidth <= 0 || bottom <= top) return null
        val bitmap = createBitmap(textWidth, bottom - top)
        val canvas = Canvas(bitmap)
        for (view in views) {
            canvas.withTranslation((view.left - left).toFloat(), (view.top - top).toFloat()) {
                view.draw(this)
            }
        }
        val frame = RectF(
            left.toFloat(),
            top.toFloat(),
            (left + textWidth).toFloat(),
            bottom.toFloat()
        )
        return AgentNewsFlightPart(AgentNewsFlightPart.Kind.Content, bitmap, frame)
    }

    private fun View.contains(x: Float, y: Float): Boolean =
        x >= left && x < right && y >= top && y < bottom

    private fun updateDescription() {
        contentDescription = listOfNotNull(
            title,
            timeLabel.text?.toString()?.takeUnless { isDigest },
            fullBody?.toString()?.takeUnless { isDigest },
            LocaleController.getString("Unread").takeIf { isUnread }
        ).filter { it.isNotEmpty() }.joinToString(", ")
    }

    /**
     * Shows the picture once it loads, fading it in as it comes from the network; one that fails
     * gives way, and the post its height
     */
    private fun setPicture(url: String?) {
        val nextUrl = url?.takeIf(String::isNotBlank)
        if (nextUrl != pictureUrl) {
            cancelPictureRetry()
            // A feed reloaded binds its posts to other rows, where a picture that failed would show
            // its place again until it fails once more
            isPictureFailed = nextUrl in failedPictureUrls
            pictureAspectRatio = null
            if (nextUrl == null) {
                pictureView.clear()
            } else {
                pictureView.hierarchy.fadeDuration = getAgentNewsPictureFadeDuration()
                pictureView.set(
                    Content(
                        Content.Image.Url(nextUrl),
                        rounding = Content.Rounding.Radius(
                            AgentNewsStreamMetrics.PICTURE_CORNER_RADIUS.dp.toFloat()
                        ),
                        placeholder = Content.Placeholder.Color(PICTURE_PLACEHOLDER)
                    )
                )
            }
        }
        pictureUrl = nextUrl
        pictureView.isGone = nextUrl == null || isPictureFailed
        // A hidden view loads nothing, so a picture that failed is tried again out of sight each
        // time its post binds on screen, and shows once it comes
        if (isPictureFailed && nextUrl != null && pictureRetry == null && isAttachedToWindow) {
            retryFailedPicture(nextUrl)
        }
    }

    private fun retryFailedPicture(url: String) {
        val retry = Fresco.getImagePipeline()
            .prefetchToBitmapCache(ImageRequest.fromUri(Uri.parse(url)), null)
        pictureRetry = retry
        retry.subscribe(
            object : BaseDataSubscriber<Void?>() {
                override fun onNewResultImpl(dataSource: DataSource<Void?>) {
                    if (!dataSource.isFinished) return
                    failedPictureUrls.remove(url)
                    finishPictureRetry(dataSource, isLoaded = true)
                }

                override fun onFailureImpl(dataSource: DataSource<Void?>) {
                    finishPictureRetry(dataSource, isLoaded = false)
                }
            },
            UiThreadImmediateExecutorService.getInstance()
        )
    }

    // The view shown again takes the picture from the cache, and its loaded picture gives the post
    // its height
    private fun finishPictureRetry(retry: DataSource<Void?>, isLoaded: Boolean) {
        if (pictureRetry !== retry) return
        pictureRetry = null
        if (isLoaded && isPictureFailed) pictureView.isGone = false
    }

    private fun cancelPictureRetry() {
        pictureRetry?.close()
        pictureRetry = null
    }

    // A row bound before it shows, or attached again without a bind, tries its failed picture
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        val url = pictureUrl
        if (isPictureFailed && url != null && pictureRetry == null) retryFailedPicture(url)
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        cancelPictureRetry()
    }

    private fun renderBody() {
        val markdown = bodyMarkdown
        val codeColor = agentCodeColor
        val rendered = Triple(markdown, codeColor, bodyLabel.textSize)
        if (rendered == renderedBody) return
        renderedBody = rendered
        bodyCutWidth = 0
        if (markdown.isNullOrBlank()) {
            fullBody = null
            bodyLabel.text = null
            bodyLabel.isGone = true
            isCollapsed = false
            return
        }
        val parse = {
            MarkdownParser.parse(
                markdown,
                codeColor = codeColor,
                linkColor = null,
                detectsUrls = false,
                textSize = bodyLabel.textSize
            )
        }
        val key = AgentMessageTextCache.TextKey(
            bodyId,
            markdown,
            codeColor,
            linkColor = null,
            detectsUrls = false,
            textSize = bodyLabel.textSize
        )
        fullBody = spaceParagraphs(textCache?.getText(key, parse) ?: parse())
        bodyLabel.text = fullBody
        bodyLabel.isGone = false
    }

    /**
     * The empty line between the body's paragraphs, shorter than a line, as Threads separates them
     */
    private fun spaceParagraphs(text: CharSequence): CharSequence {
        val spaced = SpannableStringBuilder(text)
        val gap = AgentNewsStreamMetrics.PARAGRAPH_GAP.dp
        for (index in spaced.indices) {
            if (spaced[index] != '\n' || index == 0 || spaced[index - 1] != '\n') continue
            spaced.setSpan(
                AgentNewsParagraphGapSpan(gap),
                index,
                index + 1,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
        }
        return spaced
    }

    /**
     * A post longer than ten lines, its headline's counted, ends at the last of them with "…
     * Expand"
     */
    private fun updateBodyCut(textWidth: Int) {
        val body = fullBody ?: return
        if (textWidth <= 0 || textWidth == bodyCutWidth) return
        bodyCutWidth = textWidth
        if (isExpanded) {
            isCollapsed = false
            bodyLabel.text = body
            return
        }
        val titleLines =
            countLines(titleLabel.text ?: "", titleLabel.paint, getTitleWidth(textWidth))
        val bodyLines = max(1, AgentNewsStreamMetrics.COLLAPSED_LINE_COUNT - titleLines)
        val cut = cutBody(body, textWidth, bodyLines)
        isCollapsed = cut != null
        bodyLabel.text = cut ?: body
    }

    // `body` cut at a word to end with "… Expand" within `maxLines` lines, or null when it fits
    // whole
    private fun cutBody(body: CharSequence, width: Int, maxLines: Int): CharSequence? {
        val paint = bodyLabel.paint
        if (countLines(body, paint, width) <= maxLines) return null
        val suffix = makeExpandSuffix()
        fun make(length: Int): CharSequence {
            var end = length
            while (end > 0 && body[end - 1].isWhitespace()) end--
            return SpannableStringBuilder(body.subSequence(0, end)).append(suffix)
        }
        var low = 0
        var high = body.length
        while (low < high) {
            val middle = (low + high + 1) / 2
            if (countLines(make(middle), paint, width) <=
                maxLines
            ) {
                low = middle
            } else {
                high = middle - 1
            }
        }
        // Back to the word's start, unless the word is longer than a line's part
        val wordStart = (low - 1 downTo 0).firstOrNull { body[it].isWhitespace() }?.plus(1)
        val length = wordStart?.takeIf { low - it < MAX_WORD_CUT_LENGTH } ?: low
        return make(length)
    }

    // "… Expand" at the end of a collapsed post, Expand in the accent color
    private fun makeExpandSuffix(): CharSequence {
        val expand = LocaleController.getString("Expand")
        return SpannableStringBuilder("$ELLIPSIS ").apply {
            append(expand)
            setSpan(
                ForegroundColorSpan(WColor.Tint.color),
                length - expand.length,
                length,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
        }
    }

    private fun countLines(text: CharSequence, paint: TextPaint, width: Int): Int {
        if (text.isEmpty() || width <= 0) return 0
        return StaticLayout.Builder.obtain(text, 0, text.length, paint, width)
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setIncludePad(false)
            .build()
            .lineCount
    }

    // A discussion's news item takes the post's width, and the feed's text and a digest's title start
    // past the avatar
    private fun getTextStart(): Int =
        if (isHeadedByAvatar && !isDigest) 0 else AgentNewsStreamMetrics.TEXT_START.dp

    private fun getTextWidth(postWidth: Int): Int = postWidth - getTextStart()

    // Beside a digest's target, its title in the target's middle; under the header of a discussion's
    // news item, its text; at the top, a digest without its title line
    private val contentTop: Int
        get() = when {
            !hasTitleLine -> 0
            isDigest -> max(0, (DIGEST_TARGET.dp - titleLabel.measuredHeight) / 2)
            isHeadedByAvatar -> HEADER_AVATAR.dp + HEADER_TEXT_SPACING.dp
            else -> 0
        }

    private fun getTitleWidth(textWidth: Int): Int =
        textWidth - if (isUnread) UNREAD_DOT_ROOM.dp else 0

    /**
     * As far as the body's paragraphs are apart: the empty line between them and the spacing under
     * the lines on either side of it, less the room the fonts keep over the body and under the
     * headline
     */
    private fun getHeadlineBodySpacing(titleView: WLabel): Int {
        val body = bodyLabel.paint.fontMetricsInt
        val title = titleView.paint.fontMetricsInt
        val fontPadding = (body.ascent - body.top) + (title.bottom - title.descent)
        val lineSpacing = (2 * bodyLabel.lineSpacingExtra).roundToInt()
        return max(0, AgentNewsStreamMetrics.PARAGRAPH_GAP.dp + lineSpacing - fontPadding)
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        val textWidth = max(0, getTextWidth(width))
        updateBodyCut(textWidth)
        val avatarSize = AgentNewsStreamMetrics.AVATAR.dp
        val exactAvatar = MeasureSpec.makeMeasureSpec(avatarSize, MeasureSpec.EXACTLY)
        avatarView.measure(exactAvatar, exactAvatar)
        val exactHeaderAvatar = MeasureSpec.makeMeasureSpec(HEADER_AVATAR.dp, MeasureSpec.EXACTLY)
        headerAvatarView.measure(exactHeaderAvatar, exactHeaderAvatar)
        val dotSize = MeasureSpec.makeMeasureSpec(UNREAD_DOT.dp, MeasureSpec.EXACTLY)
        unreadDot.measure(dotSize, dotSize)
        timeLabel.measure(MeasureSpec.UNSPECIFIED, MeasureSpec.UNSPECIFIED)
        // "News" gives way to the time at the header's end
        authorLabel.measure(
            MeasureSpec.makeMeasureSpec(
                max(
                    0,
                    width - HEADER_TEXT_START.dp - HEADER_TIME_SPACING.dp - timeLabel.measuredWidth
                ),
                MeasureSpec.AT_MOST
            ),
            MeasureSpec.UNSPECIFIED
        )
        val exactText = MeasureSpec.makeMeasureSpec(textWidth, MeasureSpec.EXACTLY)
        titleLabel.measure(
            MeasureSpec.makeMeasureSpec(getTitleWidth(textWidth), MeasureSpec.AT_MOST),
            MeasureSpec.UNSPECIFIED
        )
        bodyLabel.measure(exactText, MeasureSpec.UNSPECIFIED)
        val pictureHeight = (textWidth * AgentNewsStreamMetrics.PICTURE_ASPECT_RATIO).roundToInt()
        pictureView.measure(
            exactText,
            MeasureSpec.makeMeasureSpec(pictureHeight, MeasureSpec.EXACTLY)
        )
        val markSize = MeasureSpec.makeMeasureSpec(DIGEST_TARGET.dp, MeasureSpec.EXACTLY)
        digestMark.measure(markSize, markSize)
        digestHeadlines.measure(
            MeasureSpec.makeMeasureSpec(
                width + digestReachStart + digestReachEnd,
                MeasureSpec.EXACTLY
            ),
            MeasureSpec.UNSPECIFIED
        )
        val contentBottom = layoutContent(width, isMeasuring = true)
        val timeBottom = when {
            isDigest -> 0
            isHeadedByAvatar -> HEADER_AVATAR.dp
            else -> avatarSize + TIME_TOP_SPACING.dp + timeLabel.measuredHeight
        }
        setMeasuredDimension(width, max(contentBottom, timeBottom))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val width = r - l
        val avatarSize = AgentNewsStreamMetrics.AVATAR.dp
        place(avatarView, 0, 0, width)
        place(headerAvatarView, 0, 0, width)
        // The target stands in the middle of the avatar's column, in the feed and a discussion alike
        place(digestMark, (avatarSize - digestMark.measuredWidth) / 2, 0, width)
        if (isHeadedByAvatar) {
            val headerAvatarSize = HEADER_AVATAR.dp
            place(
                authorLabel,
                HEADER_TEXT_START.dp,
                (headerAvatarSize - authorLabel.measuredHeight) / 2,
                width
            )
            place(
                timeLabel,
                width - timeLabel.measuredWidth,
                (headerAvatarSize - timeLabel.measuredHeight) / 2,
                width
            )
        } else {
            place(
                timeLabel,
                (avatarSize - timeLabel.measuredWidth) / 2,
                avatarSize + TIME_TOP_SPACING.dp,
                width
            )
        }
        layoutContent(width, isMeasuring = false)
    }

    /**
     * Lays the text and the picture out beside or under the avatar, and a digest's headlines under
     * the text and the time, and returns where they end
     */
    private fun layoutContent(width: Int, isMeasuring: Boolean): Int {
        val start = getTextStart()
        var y = contentTop
        if (hasTitleLine) {
            if (!isMeasuring) {
                place(titleLabel, start, y, width)
                placeUnreadDot(getFirstLineMiddle(titleLabel, titleLabel.top), width)
            }
            y += titleLabel.measuredHeight
        }
        if (!bodyLabel.isGone) {
            y += getHeadlineBodySpacing(titleLabel)
            if (!isMeasuring) place(bodyLabel, start, y, width)
            y += bodyLabel.measuredHeight
        }
        if (!pictureView.isGone) {
            y += AgentNewsStreamMetrics.PICTURE_SPACING.dp
            if (!isMeasuring) place(pictureView, start, y, width)
            y += pictureView.measuredHeight
        }
        if (isDigest) {
            // Without its title line, the first row's picture and headline start where a post's avatar
            // and headline do, the row's light reaching into the room above the post
            y = if (hasTitleLine) {
                max(y, DIGEST_TARGET.dp) + DIGEST_HEADLINES_SPACING.dp
            } else {
                y - digestHeadlines.rowTopInset
            }
            // The headlines' squares stand in the avatar's column, their light reaching past the post
            if (!isMeasuring) {
                place(digestHeadlines, -digestReachStart, y, width)
                if (!hasTitleLine && unreadDot.isVisible) placeUnreadDotByFirstHeadline(width)
            }
            y += digestHeadlines.measuredHeight
        }
        return y
    }

    // By the first headline's first line
    private fun placeUnreadDotByFirstHeadline(width: Int) {
        val label = digestHeadlines.firstHeadlineLabel ?: return
        firstHeadlineFrame.set(0, 0, label.width, label.height)
        offsetDescendantRectToMyCoords(label, firstHeadlineFrame)
        placeUnreadDot(getFirstLineMiddle(label, firstHeadlineFrame.top), width)
    }

    // At the post's trailing edge, as on iOS, in the middle of the line it marks
    private fun placeUnreadDot(lineMiddle: Int, width: Int) {
        place(
            unreadDot,
            width - unreadDot.measuredWidth,
            lineMiddle - unreadDot.measuredHeight / 2,
            width
        )
    }

    /** The middle of [label]'s first line's capitals, where the unread dot stands, [top] px down the post */
    private fun getFirstLineMiddle(label: WLabel, top: Int): Int {
        val baseline = top + label.baseline
        return baseline - (label.paint.textSize * CAP_HEIGHT_RATIO / 2).roundToInt()
    }

    // Places [view] at [x], [y] from the leading side, mirrored in a right-to-left layout
    private fun place(view: View, x: Int, y: Int, width: Int) {
        val viewWidth = view.measuredWidth
        val left = if (LocaleController.isRTL) width - x - viewWidth else x
        view.layout(left, y, left + viewWidth, y + view.measuredHeight)
    }

    // A digest's title in the suggestions' gradient, across its longest line from where its lines
    // start
    private fun updateTitleGradient() {
        val layout = titleLabel.layout
        val textWidth = layout?.let { (0 until it.lineCount).maxOfOrNull(it::getLineWidth) } ?: 0f
        val shader = if (isDigest && textWidth > 0f) {
            val start = if (LocaleController.isRTL) titleLabel.width.toFloat() else 0f
            val end = start + if (LocaleController.isRTL) -textWidth else textWidth
            LinearGradient(
                start,
                0f,
                end,
                0f,
                if (ThemeManager.isDark) DIGEST_TITLE_DARK else DIGEST_TITLE_LIGHT,
                DIGEST_TITLE_POSITIONS,
                Shader.TileMode.CLAMP
            )
        } else {
            null
        }
        if (shader == null && titleLabel.paint.shader == null) return
        titleLabel.paint.shader = shader
        titleLabel.invalidate()
    }

    override fun updateTheme() {
        val isDark = ThemeManager.isDark
        timeLabel.setTextColor(WColor.SecondaryText)
        titleLabel.setTextColor(WColor.PrimaryText)
        bodyLabel.setTextColor(WColor.PrimaryText)
        authorLabel.setTextColor(WColor.Tint)
        digestMark.setGradientColors(if (isDark) DIGEST_TITLE_DARK else DIGEST_TITLE_LIGHT)
        updateTitleGradient()
        // The picture is edged with the separator's hairline, so a picture as light or as dark as the
        // page keeps its shape
        pictureBorder.setStroke(HAIRLINE.dp, WColor.Separator.color)
        digestHeadlines.updateTheme()
        // The Expand of a collapsed post takes the accent color of the theme
        bodyCutWidth = 0
        renderBody()
        requestLayout()
    }

    private companion object {
        // A news item the backend names no emoji for shows this one on its colors, as the other
        // news show theirs
        const val DEFAULT_NEWS_EMOJI = "📰"
        const val TEXT_SIZE = 15f
        const val TITLE_LINE_HEIGHT = 20f
        const val BODY_LINE_HEIGHT = 21f
        const val TIME_TEXT_SIZE = 12f
        const val HEADED_TIME_TEXT_SIZE = 15f
        const val TIME_TOP_SPACING = 8

        // A discussion's news item is headed, as Telegram heads a channel's post, by a small
        // avatar, "News" after it and the time at the header's end, with its text under them
        const val HEADER_AVATAR = 22

        // "News" in the accent color, closer to the small avatar than the feed's text is to its
        // avatar
        const val HEADER_AVATAR_SPACING = 8
        const val HEADER_TEXT_START = HEADER_AVATAR + HEADER_AVATAR_SPACING
        const val HEADER_TIME_SPACING = 10
        const val HEADER_TEXT_SPACING = 10
        const val UNREAD_DOT = 8
        const val TITLE_DOT_SPACING = 6
        const val UNREAD_DOT_ROOM = UNREAD_DOT + TITLE_DOT_SPACING

        // A digest's target in the avatar's place, smaller than the avatar, as it has no round fill,
        // and its headlines under it and its title as far as they stand apart
        const val DIGEST_TARGET = 24
        const val DIGEST_HEADLINES_SPACING = 6

        // A discussion's digest lights its headlines on rounded corners
        const val DISCUSSION_ROW_CORNER_RADIUS = 10
        const val CAP_HEIGHT_RATIO = 0.7f
        const val ELLIPSIS = "…"
        const val MAX_WORD_CUT_LENGTH = 24

        // The room around a collapsed post's Expand that a tap on it takes, the rest of the post
        // opening its discussion
        const val EXPAND_TAP_OUTSET = 10

        // A point wide, as iOS 26 edges the picture, where a pixel is barely seen
        const val HAIRLINE = 1
        val PICTURE_PLACEHOLDER = WColor.BackgroundRipple

        // Pictures whose last load failed, which bind without showing their place and are tried
        // again out of sight until one loads. Only the latest are kept, so a long session doesn't
        // collect them without end.
        const val MAX_FAILED_PICTURE_URLS = 100
        val failedPictureUrls = LinkedHashSet<String>()

        fun rememberFailedPicture(url: String) {
            if (failedPictureUrls.add(url) && failedPictureUrls.size > MAX_FAILED_PICTURE_URLS) {
                failedPictureUrls.remove(failedPictureUrls.first())
            }
        }
    }
}

/** The post's layout, the same on every platform: Threads's insets, avatar and spacing */
internal object AgentNewsStreamMetrics {
    const val LEADING_INSET = 12
    const val TRAILING_INSET = 16
    const val AVATAR = 40
    const val AVATAR_TEXT_SPACING = 10

    /** Where the text starts in the post, past the avatar */
    const val TEXT_START = AVATAR + AVATAR_TEXT_SPACING
    const val TOP_INSET = 12
    const val COLLAPSED_LINE_COUNT = 10

    /**
     * The empty line between the body's paragraphs, shorter than a line, as Threads separates them
     */
    const val PARAGRAPH_GAP = 6

    const val PICTURE_SPACING = 10

    /** Pictures fade in as they come from the network, and show at once from the memory cache */
    const val PICTURE_FADE_MS = 200

    const val PICTURE_CORNER_RADIUS = 12
    const val PICTURE_ASPECT_RATIO = 9f / 16f
}

/** How long a picture of the feed or a discussion fades in for, none while animations are off */
internal fun getAgentNewsPictureFadeDuration(): Int =
    if (canAgentNewsAnimate) AgentNewsStreamMetrics.PICTURE_FADE_MS else 0

/** Sets the empty line between two paragraphs to [height] px, however tall the text's lines are */
private class AgentNewsParagraphGapSpan(private val height: Int) : LineHeightSpan {
    override fun chooseHeight(
        text: CharSequence,
        start: Int,
        end: Int,
        spanstartv: Int,
        lineHeight: Int,
        fm: Paint.FontMetricsInt
    ) {
        fm.top = fm.bottom - height
        fm.ascent = fm.descent - height
    }
}

/** The digests' target in the suggestions' gradient, on no fill of its own */
private class AgentNewsDigestMarkView(context: Context) : View(context) {
    private val target = context.getDrawableCompat(R.drawable.ic_agent_news_digests)?.mutate()
    private val gradientPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_IN)
    }
    private var colors = DIGEST_TITLE_LIGHT

    init {
        id = generateViewId()
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun setGradientColors(colors: IntArray) {
        if (this.colors.contentEquals(colors)) return
        this.colors = colors
        updateShader()
        invalidate()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        updateShader()
    }

    // The colours run from the top left on screen, as on iOS and the web
    private fun updateShader() {
        gradientPaint.shader = LinearGradient(
            0f,
            0f,
            width.toFloat(),
            height.toFloat(),
            colors,
            DIGEST_TITLE_POSITIONS,
            Shader.TileMode.CLAMP
        )
    }

    // The target as a shape the gradient fills
    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val target = target ?: return
        val layer = canvas.saveLayer(0f, 0f, width.toFloat(), height.toFloat(), null)
        target.setBounds(0, 0, width, height)
        target.draw(canvas)
        canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), gradientPaint)
        canvas.restoreToCount(layer)
    }
}

// The digests' target in the suggestions' gradient, for the light theme, then the dark one
private val DIGEST_TITLE_LIGHT =
    intArrayOf(0xFF005DAF.toInt(), 0xFF007BA5.toInt(), 0xFF7D2EBA.toInt())
private val DIGEST_TITLE_DARK =
    intArrayOf(0xFF6DADE6.toInt(), 0xFF5EB6D4.toInt(), 0xFFC48CEE.toInt())
private val DIGEST_TITLE_POSITIONS = floatArrayOf(0f, 0.4f, 1f)
