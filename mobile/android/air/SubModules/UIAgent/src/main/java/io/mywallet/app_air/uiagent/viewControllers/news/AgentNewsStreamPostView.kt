package io.mywallet.app_air.uiagent.viewControllers.news

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.LinearGradient
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.drawable.Drawable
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
import android.view.ViewOutlineProvider
import androidx.core.graphics.ColorUtils
import androidx.core.graphics.createBitmap
import androidx.core.graphics.withTranslation
import androidx.core.view.isGone
import androidx.core.view.isVisible
import com.facebook.common.executors.UiThreadImmediateExecutorService
import com.facebook.datasource.BaseDataSubscriber
import com.facebook.datasource.DataSource
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.imagepipeline.request.ImageRequest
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
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsDigestHeadline
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * A news item or a digest as a post of the News feed, as Threads shows one, without a bubble: the
 * avatar of its topic at the leading side with the time under it, and beside it the headline, text
 * and picture, or a digest's title, count of news and box of headlines. The view is as large as the
 * post, without room around it.
 *
 * A post longer than ten lines, its headline's counted, ends at the last of them with "… Expand",
 * and a tap on Expand shows it whole.
 */
@SuppressLint("ViewConstructor")
internal class AgentNewsStreamPostView(context: Context) :
    ViewGroup(context),
    WThemedView {
    private val avatarView = AgentThreadAvatarView(context, AgentNewsStreamMetrics.AVATAR.dp)
    private val newsIcon = AgentNewsIconView(context)
    private val timeLabel = WLabel(context).apply {
        setStyle(TIME_TEXT_SIZE)
        setSingleLine()
        gravity = Gravity.CENTER
    }
    private val titleLabel = WLabel(context).apply {
        setStyle(TEXT_SIZE, WFont.Medium)
        setLineHeight(TITLE_LINE_HEIGHT)
        isSingleLine = false
        maxLines = Int.MAX_VALUE
    }
    private val unreadDot = AgentUnreadDotView(context).apply { isGone = true }
    private var titleGradientColors = DIGEST_TITLE_LIGHT
    private var metaGradientAlpha = DIGEST_META_ALPHA_LIGHT
    private val digestTitleLabel = WLabel(context).apply {
        setStyle(TEXT_SIZE, WFont.Medium)
        setLineHeight(TITLE_LINE_HEIGHT)
        isSingleLine = false
        maxLines = Int.MAX_VALUE
        // The gradient paints over an opaque color
        setTextColor(Color.BLACK)
        addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> updateDigestShaders() }
    }
    private val digestCountLabel = WLabel(context).apply {
        setStyle(TEXT_SIZE)
        isSingleLine = false
        maxLines = Int.MAX_VALUE
        setTextColor(Color.BLACK)
        addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> updateDigestShaders() }
    }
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
    private val digestBoxDrawable = AgentNewsDigestBoxDrawable()
    private val digestHeadlines = AgentNewsDigestHeadlinesView(context)
    private val digestBox = AgentNewsDigestBox(context, digestHeadlines).apply {
        background = digestBoxDrawable
        isGone = true
    }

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
     * The avatar and the time head the post, and the text takes its full width, as a discussion
     * opens with it, as Threads opens a post
     */
    var isHeadedByAvatar = false
        set(value) {
            if (field == value) return
            field = value
            timeLabel.setStyle(if (value) HEADED_TIME_TEXT_SIZE else TIME_TEXT_SIZE)
            timeLabel.gravity = if (value) Gravity.START else Gravity.CENTER
            bodyCutWidth = 0
            requestLayout()
        }

    private var isDigest = false
    private var isExpanded = false
    private var isUnread = false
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

    init {
        id = generateViewId()
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        isFocusable = true
        // The time, as wide as it reads, reaches past the avatar's sides, as on iOS
        clipChildren = false
        listOf(
            avatarView,
            newsIcon,
            timeLabel,
            titleLabel,
            unreadDot,
            digestTitleLabel,
            digestCountLabel,
            bodyLabel,
            pictureView,
            digestBox
        ).forEach { addView(it) }
        listOf(avatarView, newsIcon, timeLabel, titleLabel, digestTitleLabel, digestCountLabel)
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
        newsIcon.isVisible = false
        avatarView.isVisible = true
        val emoji = avatarEmoji?.takeIf(String::isNotBlank) ?: DEFAULT_NEWS_EMOJI
        avatarView.configure(avatarSeed, emoji)
        newsIcon.isDigest = false
        isDigest = false
        title = headline
        titleLabel.text = headline
        titleLabel.isGone = false
        digestTitleLabel.isGone = true
        digestCountLabel.isGone = true
        timeLabel.text = time
        bodyId = id
        bodyMarkdown = body
        renderBody()
        digestBox.isGone = true
        setPicture(pictureUrl)
        updateDescription()
        requestLayout()
    }

    /**
     * A digest: the News avatar, the digest's title and how many news it covers, the time, and its
     * top headlines in a box, which ends with [remainder], the line of the news the box leaves out
     */
    fun configureDigest(
        total: Int,
        headlines: List<AgentV2NewsDigestHeadline>,
        remainder: String?,
        time: String
    ) {
        newsIcon.isVisible = true
        newsIcon.isDigest = true
        avatarView.isVisible = false
        isDigest = true
        title = LocaleController.getString("\$agent_digest_title")
        titleLabel.isGone = true
        digestTitleLabel.text = title
        digestTitleLabel.isGone = false
        digestCountLabel.text = LocaleController.getPlural(total, "\$agent_digest_meta")
        digestCountLabel.isGone = false
        timeLabel.text = time
        bodyMarkdown = null
        renderBody()
        digestHeadlines.configure(headlines, remainder)
        digestBox.isGone = headlines.isEmpty()
        setPicture(null)
        updateDescription()
        requestLayout()
    }

    fun setUnread(isUnread: Boolean) {
        if (this.isUnread == isUnread) return
        this.isUnread = isUnread
        unreadDot.isVisible = isUnread
        // The dot narrows the headline, which can take another line
        bodyCutWidth = 0
        updateDescription()
        requestLayout()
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
     * a discussion's: the avatar, the time, the text, a digest's box and the picture, each with its
     * frame in the post
     */
    fun makeFlightParts(): List<AgentNewsFlightPart> {
        if (width <= 0 || height <= 0) return emptyList()
        val avatar = if (avatarView.isVisible) avatarView else newsIcon
        return listOfNotNull(
            makeFlightPart(AgentNewsFlightPart.Kind.AVATAR, avatar),
            makeFlightPart(AgentNewsFlightPart.Kind.TIME, timeLabel),
            makeContentFlightPart(),
            makeFlightPart(AgentNewsFlightPart.Kind.DIGEST_BOX, digestBox),
            makeFlightPart(
                AgentNewsFlightPart.Kind.PICTURE,
                pictureView,
                isPlaceholder = pictureAspectRatio == null
            )
        )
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

    // The headline, the unread dot, a digest's count and the body, across the text's column
    private fun makeContentFlightPart(): AgentNewsFlightPart? {
        val views = listOf(titleLabel, unreadDot, digestTitleLabel, digestCountLabel, bodyLabel)
            .filter { it.isVisible && it.width > 0 && it.height > 0 }
        if (views.isEmpty()) return null
        val textWidth = getTextWidth(width)
        val start = if (isHeadedByAvatar) 0 else AgentNewsStreamMetrics.TEXT_START.dp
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
        return AgentNewsFlightPart(AgentNewsFlightPart.Kind.CONTENT, bitmap, frame)
    }

    private fun View.contains(x: Float, y: Float): Boolean =
        x >= left && x < right && y >= top && y < bottom

    private fun updateDescription() {
        contentDescription = listOfNotNull(
            title,
            timeLabel.text?.toString(),
            if (isDigest) digestCountLabel.text?.toString() else fullBody?.toString(),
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

    private fun getTextWidth(postWidth: Int): Int =
        if (isHeadedByAvatar) postWidth else postWidth - AgentNewsStreamMetrics.TEXT_START.dp

    // Under the avatar heading a discussion's post, its text, as Threads opens a post
    private val contentTop: Int
        get() = if (isHeadedByAvatar) {
            AgentNewsStreamMetrics.AVATAR.dp + HEADER_TEXT_SPACING.dp
        } else {
            0
        }

    private fun getTitleWidth(textWidth: Int): Int =
        textWidth - if (isUnread) (UNREAD_DOT + TITLE_DOT_SPACING).dp else 0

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
        newsIcon.measure(exactAvatar, exactAvatar)
        val dotSize = MeasureSpec.makeMeasureSpec(UNREAD_DOT.dp, MeasureSpec.EXACTLY)
        unreadDot.measure(dotSize, dotSize)
        timeLabel.measure(
            if (isHeadedByAvatar) {
                MeasureSpec.makeMeasureSpec(
                    max(0, width - AgentNewsStreamMetrics.TEXT_START.dp),
                    MeasureSpec.AT_MOST
                )
            } else {
                MeasureSpec.UNSPECIFIED
            },
            MeasureSpec.UNSPECIFIED
        )
        val atMostText = MeasureSpec.makeMeasureSpec(textWidth, MeasureSpec.AT_MOST)
        val exactText = MeasureSpec.makeMeasureSpec(textWidth, MeasureSpec.EXACTLY)
        titleLabel.measure(
            MeasureSpec.makeMeasureSpec(getTitleWidth(textWidth), MeasureSpec.AT_MOST),
            MeasureSpec.UNSPECIFIED
        )
        digestTitleLabel.measure(
            MeasureSpec.makeMeasureSpec(getTitleWidth(textWidth), MeasureSpec.AT_MOST),
            MeasureSpec.UNSPECIFIED
        )
        digestCountLabel.measure(atMostText, MeasureSpec.UNSPECIFIED)
        bodyLabel.measure(exactText, MeasureSpec.UNSPECIFIED)
        val pictureHeight = (textWidth * AgentNewsStreamMetrics.PICTURE_ASPECT_RATIO).roundToInt()
        pictureView.measure(
            exactText,
            MeasureSpec.makeMeasureSpec(pictureHeight, MeasureSpec.EXACTLY)
        )
        digestBox.measure(exactText, MeasureSpec.UNSPECIFIED)
        val contentBottom = layoutContent(width, isMeasuring = true)
        val timeBottom = if (isHeadedByAvatar) {
            avatarSize
        } else {
            avatarSize + TIME_TOP_SPACING.dp + timeLabel.measuredHeight
        }
        setMeasuredDimension(width, max(contentBottom, timeBottom))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val width = r - l
        val avatarSize = AgentNewsStreamMetrics.AVATAR.dp
        place(avatarView, 0, 0, width)
        place(newsIcon, 0, 0, width)
        if (isHeadedByAvatar) {
            place(
                timeLabel,
                AgentNewsStreamMetrics.TEXT_START.dp,
                (avatarSize - timeLabel.measuredHeight) / 2,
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
     * Lays the text, the picture and the box out beside or under the avatar, and returns where they
     * end
     */
    private fun layoutContent(width: Int, isMeasuring: Boolean): Int {
        val start = if (isHeadedByAvatar) 0 else AgentNewsStreamMetrics.TEXT_START.dp
        var y = contentTop
        val titleView = if (isDigest) digestTitleLabel else titleLabel
        if (!isMeasuring) {
            place(titleView, start, y, width)
            place(
                unreadDot,
                start + titleView.measuredWidth + TITLE_DOT_SPACING.dp,
                getFirstLineMiddle(titleView) - unreadDot.measuredHeight / 2,
                width
            )
        }
        y += titleView.measuredHeight
        if (isDigest) {
            y += TITLE_COUNT_SPACING.dp
            if (!isMeasuring) place(digestCountLabel, start, y, width)
            y += digestCountLabel.measuredHeight
        }
        if (!bodyLabel.isGone) {
            y += getHeadlineBodySpacing(titleView)
            if (!isMeasuring) place(bodyLabel, start, y, width)
            y += bodyLabel.measuredHeight
        }
        for (view in listOf(pictureView, digestBox)) {
            if (view.isGone) continue
            y += AgentNewsStreamMetrics.PICTURE_SPACING.dp
            if (!isMeasuring) place(view, start, y, width)
            y += view.measuredHeight
        }
        return y
    }

    /** The middle of [label]'s first line's capitals, where the unread dot stands */
    private fun getFirstLineMiddle(label: WLabel): Int {
        val baseline = label.top + label.baseline
        return baseline - (label.paint.textSize * CAP_HEIGHT_RATIO / 2).roundToInt()
    }

    // Places [view] at [x], [y] from the leading side, mirrored in a right-to-left layout
    private fun place(view: View, x: Int, y: Int, width: Int) {
        val viewWidth = view.measuredWidth
        val left = if (LocaleController.isRTL) width - x - viewWidth else x
        view.layout(left, y, left + viewWidth, y + view.measuredHeight)
    }

    private fun updateDigestShaders() {
        applyTextGradient(digestTitleLabel, titleGradientColors)
        val alpha = (255 * metaGradientAlpha).toInt()
        val colors = IntArray(titleGradientColors.size) {
            ColorUtils.setAlphaComponent(titleGradientColors[it], alpha)
        }
        // Across the title, so the count takes the title's colours where the two lines overlap
        applyTextGradient(digestCountLabel, colors, widthSource = digestTitleLabel)
    }

    // The suggestions' gradient across the longest line of `widthSource`, the label's own by
    // default, from where the label's lines start
    private fun applyTextGradient(label: WLabel, colors: IntArray, widthSource: WLabel = label) {
        val layout = widthSource.layout ?: return
        val textWidth = (0 until layout.lineCount).maxOfOrNull { layout.getLineWidth(it) } ?: return
        if (textWidth <= 0f) return
        val start = if (LocaleController.isRTL) label.width.toFloat() else 0f
        val end = start + if (LocaleController.isRTL) -textWidth else textWidth
        label.paint.shader = LinearGradient(
            start,
            0f,
            end,
            0f,
            colors,
            DIGEST_TITLE_POSITIONS,
            Shader.TileMode.CLAMP
        )
        label.invalidate()
    }

    override fun updateTheme() {
        val isDark = ThemeManager.isDark
        timeLabel.setTextColor(WColor.SecondaryText)
        titleLabel.setTextColor(WColor.PrimaryText)
        bodyLabel.setTextColor(WColor.PrimaryText)
        titleGradientColors = if (isDark) DIGEST_TITLE_DARK else DIGEST_TITLE_LIGHT
        metaGradientAlpha = if (isDark) DIGEST_META_ALPHA_DARK else DIGEST_META_ALPHA_LIGHT
        updateDigestShaders()
        // The picture and the box are edged with the separator's hairline, so a picture as light or
        // as dark as the page keeps its shape
        pictureBorder.setStroke(HAIRLINE.dp, WColor.Separator.color)
        digestBoxDrawable.updateTheme()
        newsIcon.updateTheme()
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
        const val HEADER_TEXT_SPACING = 10
        const val UNREAD_DOT = 8
        const val TITLE_DOT_SPACING = 6
        const val TITLE_COUNT_SPACING = 2
        const val CAP_HEIGHT_RATIO = 0.7f
        const val ELLIPSIS = "…"
        const val MAX_WORD_CUT_LENGTH = 24

        // The room around a collapsed post's Expand that a tap on it takes, the rest of the post
        // opening its discussion
        const val EXPAND_TAP_OUTSET = 10

        // A point wide, as iOS 26 edges the picture and the box, where a pixel is barely seen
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
    const val DIGEST_BOX_CORNER_RADIUS = 16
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

/**
 * The box of a digest's headlines: the headlines from 12 dp in, the line of the news it leaves out
 * under them, and room under it as between the headlines
 */
@SuppressLint("ViewConstructor")
private class AgentNewsDigestBox(context: Context, private val headlines: View) :
    ViewGroup(context) {
    init {
        id = generateViewId()
        clipToOutline = true
        outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
                outline.setRoundRect(
                    0,
                    0,
                    view.width,
                    view.height,
                    AgentNewsStreamMetrics.DIGEST_BOX_CORNER_RADIUS.dp.toFloat()
                )
            }
        }
        addView(headlines)
    }

    // The headlines reach the box's trailing edge, as they reach a bubble's, so their arrows and
    // text end where they do in a bubble, near the edge, as on iOS
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        headlines.measure(
            MeasureSpec.makeMeasureSpec(max(0, width - SIDE.dp), MeasureSpec.EXACTLY),
            MeasureSpec.UNSPECIFIED
        )
        setMeasuredDimension(width, TOP.dp + headlines.measuredHeight + BOTTOM.dp)
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val start = if (layoutDirection == View.LAYOUT_DIRECTION_RTL) 0 else SIDE.dp
        headlines.layout(
            start,
            TOP.dp,
            start + headlines.measuredWidth,
            TOP.dp + headlines.measuredHeight
        )
    }

    private companion object {
        const val SIDE = 12
        const val TOP = 2
        const val BOTTOM = 12
    }
}

/**
 * The digest box's top in the look of the Agent's suggestions, as on iOS and the web: a light sheen
 * and the Agent's gradient, melting away toward the headlines, edged with the separator's hairline
 */
private class AgentNewsDigestBoxDrawable : Drawable() {
    private val sheenPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val fadePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN)
    }
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = BORDER_WIDTH.dp.toFloat()
    }
    private val rect = RectF()
    private var glowColors = DIGEST_GLOW_LIGHT

    fun updateTheme() {
        val isDark = ThemeManager.isDark
        glowColors = if (isDark) DIGEST_GLOW_DARK else DIGEST_GLOW_LIGHT
        sheenPaint.color = if (isDark) DIGEST_SHEEN_DARK else DIGEST_SHEEN_LIGHT
        borderPaint.color = WColor.Separator.color
        updateShaders()
        invalidateSelf()
    }

    override fun onBoundsChange(bounds: Rect) {
        super.onBoundsChange(bounds)
        updateShaders()
    }

    private fun updateShaders() {
        val width = bounds.width().toFloat()
        val height = DIGEST_GLOW_HEIGHT.dp.toFloat()
        // The colours run from the top left on screen, as on iOS and the web
        glowPaint.shader = LinearGradient(
            0f,
            0f,
            width,
            height,
            glowColors,
            DIGEST_GLOW_POSITIONS,
            Shader.TileMode.CLAMP
        )
        // Whole at the top, gone by the glow's end, eased so that it leaves no edge
        fadePaint.shader = LinearGradient(
            0f,
            0f,
            0f,
            height,
            intArrayOf(
                Color.BLACK,
                ColorUtils.setAlphaComponent(Color.BLACK, FADE_MIDDLE_ALPHA),
                0
            ),
            floatArrayOf(0f, FADE_MIDDLE, 1f),
            Shader.TileMode.CLAMP
        )
    }

    override fun draw(canvas: Canvas) {
        val radius = AgentNewsStreamMetrics.DIGEST_BOX_CORNER_RADIUS.dp.toFloat()
        val height = minOf(DIGEST_GLOW_HEIGHT.dp, bounds.height()).toFloat()
        canvas.save()
        canvas.translate(bounds.left.toFloat(), bounds.top.toFloat())
        val layer = canvas.saveLayer(0f, 0f, bounds.width().toFloat(), height, null)
        canvas.drawRect(0f, 0f, bounds.width().toFloat(), height, sheenPaint)
        canvas.drawRect(0f, 0f, bounds.width().toFloat(), height, glowPaint)
        canvas.drawRect(0f, 0f, bounds.width().toFloat(), height, fadePaint)
        canvas.restoreToCount(layer)
        val inset = borderPaint.strokeWidth / 2
        rect.set(inset, inset, bounds.width() - inset, bounds.height() - inset)
        canvas.drawRoundRect(rect, radius, radius, borderPaint)
        canvas.restore()
    }

    override fun setAlpha(alpha: Int) {
        sheenPaint.alpha = alpha
        glowPaint.alpha = alpha
        invalidateSelf()
    }

    override fun setColorFilter(colorFilter: ColorFilter?) = Unit

    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT

    private companion object {
        // As wide as the post's picture's edge
        const val BORDER_WIDTH = 1

        const val FADE_MIDDLE = 0.45f
        const val FADE_MIDDLE_ALPHA = 140
    }
}

// The digest's top in the look of the Agent's suggestions, as on iOS and the web: a light sheen and
// the Agent's gradient, and the title in the suggestions' gradient. Each pair is for the light
// theme, then the dark one.
private const val DIGEST_GLOW_HEIGHT = 150
private val DIGEST_GLOW_POSITIONS = floatArrayOf(0f, 0.48f, 1f)
private val DIGEST_GLOW_LIGHT = intArrayOf(0x1F0088FF, 0x2E00BEFF, 0x24B656FF)
private val DIGEST_GLOW_DARK = intArrayOf(0x2E0088FF, 0x3D00BEFF, 0x33B656FF)
private const val DIGEST_SHEEN_LIGHT = 0xB3FFFFFF.toInt()
private const val DIGEST_SHEEN_DARK = 0x00FFFFFF
private val DIGEST_TITLE_LIGHT =
    intArrayOf(0xFF005DAF.toInt(), 0xFF007BA5.toInt(), 0xFF7D2EBA.toInt())
private val DIGEST_TITLE_DARK =
    intArrayOf(0xFF6DADE6.toInt(), 0xFF5EB6D4.toInt(), 0xFFC48CEE.toInt())
private val DIGEST_TITLE_POSITIONS = floatArrayOf(0f, 0.4f, 1f)

// How much of the title's gradient the news count takes, as much contrast as the grey has
private const val DIGEST_META_ALPHA_LIGHT = 0.65f
private const val DIGEST_META_ALPHA_DARK = 0.9f
