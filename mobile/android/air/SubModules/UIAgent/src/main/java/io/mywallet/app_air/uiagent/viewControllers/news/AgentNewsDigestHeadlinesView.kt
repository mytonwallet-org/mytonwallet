package io.mywallet.app_air.uiagent.viewControllers.news

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.view.isGone
import androidx.core.view.isVisible
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentMessagesSkeletonView
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.image.Content
import io.mywallet.app_air.uicomponents.image.WCustomImageView
import io.mywallet.app_air.uicomponents.viewControllers.mediaViewer.MediaViewerVC
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsDigestHeadline

/**
 * A digest's top headlines, as its post in the feed and its post at the top of its discussion show
 * them: one row for each, led by a square as large as a post's avatar, with the headline beside it
 * at a post's text size. A row opens its news item's discussion.
 *
 * The square shows the headline's picture, a target of its own that opens the digest's pictures in the media viewer,
 * with the News feed's skeleton while it loads, or the News mark for a headline without one or whose picture fails.
 *
 * A row lights up under the finger past the view's sides as far as [setRowReach] says: across the
 * feed's row, as a post does.
 */
@SuppressLint("ViewConstructor")
internal class AgentNewsDigestHeadlinesView(context: Context) :
    LinearLayout(context),
    WThemedView {
    private val headlineRows = mutableListOf<HeadlineRow>()
    private val rows = AgentNewsDigestRows()

    // How far the rows reach past the view's sides, in px, and their light's corners
    private var reachStart = 0
    private var reachEnd = 0
    private var rowCornerRadius = 0f

    // The room kept after the first headline's text, in px
    private var firstHeadlineEndInset = 0

    /** A tap on a headline, which opens its news item's discussion */
    var onHeadlineClick: ((AgentV2NewsDigestHeadline) -> Unit)?
        get() = rows.onHeadlineClick
        set(value) {
            rows.onHeadlineClick = value
        }

    /** A tap on a headline's picture, which opens the digest's pictures in the media viewer */
    var onPictureClick: ((AgentNewsDigestPictures) -> Unit)?
        get() = rows.onPictureClick
        set(value) {
            rows.onPictureClick = value
        }

    /** A headline's picture came to show or failed, which changes the pictures TalkBack can open */
    var onPicturesChanged: (() -> Unit)? = null

    /** How far a row's content stands under the row's top, in px, its light reaching over it */
    val rowTopInset: Int get() = VERTICAL_INSET.dp

    /** The first headline's text while it shows, by which a digest without its title line shows its unread dot */
    val firstHeadlineLabel: WLabel?
        get() = headlineRows.firstOrNull()?.takeUnless { it.isGone }?.label

    /** The rows that show, each with its news item's event ID, in their order */
    val shownRows: List<Pair<Int, View>>
        get() = headlineRows.mapIndexedNotNull { index, row ->
            val headline = rows.headlines.getOrNull(index)
            if (headline == null || row.isGone) null else headline.eventId to row
        }

    init {
        id = generateViewId()
        orientation = VERTICAL
    }

    /**
     * The view is laid out [start] and [end] px past the headlines' sides, which the rows' light
     * reaches, with [cornerRadius] px corners
     */
    fun setRowReach(start: Int, end: Int, cornerRadius: Float) {
        if (start == reachStart && end == reachEnd && cornerRadius == rowCornerRadius) return
        reachStart = start
        reachEnd = end
        rowCornerRadius = cornerRadius
        headlineRows.forEach { it.setReach(start, end, cornerRadius) }
    }

    /**
     * Keeps [inset] px at the end of the first headline's lines, as a news item's headline keeps room
     * for its unread dot
     */
    fun setFirstHeadlineEndInset(inset: Int) {
        if (inset == firstHeadlineEndInset) return
        firstHeadlineEndInset = inset
        headlineRows.firstOrNull()?.setTextEndInset(inset)
    }

    // One row for each headline; the rows a shorter digest leaves over stay hidden for the next one
    fun configure(headlines: List<AgentV2NewsDigestHeadline>) {
        rows.update(headlines)
        while (headlineRows.size < headlines.size) {
            val index = headlineRows.size
            val row = HeadlineRow(context)
            row.setReach(reachStart, reachEnd, rowCornerRadius)
            if (index == 0) row.setTextEndInset(firstHeadlineEndInset)
            rows.bindRow(row, index)
            row.onPictureLoaded = { isLoaded -> onPictureLoaded(index, isLoaded) }
            headlineRows.add(row)
            addView(row, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
        headlineRows.forEachIndexed { index, row ->
            val headline = headlines.getOrNull(index)
            row.isGone = headline == null
            // A hidden row lets its picture go with its load, as `rows` keeps no state for it, so a
            // digest listing the row again loads its picture and learns whether it shows
            if (headline == null) {
                row.clearPicture()
                return@forEachIndexed
            }
            row.configure(headline)
            rows.updateRow(row, index)
        }
    }

    /** Where the media viewer opens from and closes to [headline]'s picture, while its row shows it */
    fun makePictureSource(
        headline: AgentV2NewsDigestHeadline,
        visibleRows: IntRange
    ): MediaViewerVC.Source? {
        val index = rows.headlines.indexOfFirst {
            it.eventId == headline.eventId && it.pictureUrl == headline.pictureUrl
        }
        if (index < 0 || !rows.isPictureTarget(index)) return null
        val row = headlineRows[index]
        val radius = THUMBNAIL_RADIUS.dp.toFloat()
        return MediaViewerVC.Source(
            row.thumbnail,
            radius,
            row.pictureAspectRatio,
            visibleRows,
            radius
        )
    }

    private fun onPictureLoaded(index: Int, isLoaded: Boolean) {
        if (index >= rows.headlines.size) return
        rows.setPictureLoaded(index, isLoaded)
        rows.updateRow(headlineRows[index], index)
        onPicturesChanged?.invoke()
    }

    /** TalkBack's actions that open the pictures that show, for a bubble that reads the headlines as its text */
    fun buildPictureActions(): List<AgentNewsDigestPictureAction> =
        rows.buildPictureActions(LocaleController.getString("Picture"))

    override fun updateTheme() {
        headlineRows.forEach(HeadlineRow::updateTheme)
    }

    /**
     * A headline with its square at the top, the headline centred on the square while shorter than
     * it, which lights up under the finger as the feed's posts do. The picture lies over the square
     * apart from the row's content, so a tap on it opens it and not the news item's discussion, and
     * lights the row up all the same.
     */
    @SuppressLint("ViewConstructor", "ClickableViewAccessibility")
    private class HeadlineRow(context: Context) :
        WView(context),
        WThemedView,
        AgentNewsDigestRowTargets {
        private val tileDrawable = GradientDrawable().apply {
            cornerRadius = THUMBNAIL_RADIUS.dp.toFloat()
        }
        private val newsMark = AgentNewsIconView(context)

        // The square's skeleton while its picture loads, which goes as the picture comes or fails
        private val skeleton = AgentMessagesSkeletonView(
            context,
            AgentMessagesSkeletonView.Style.PICTURE,
            THUMBNAIL_RADIUS.dp.toFloat()
        ).apply { isGone = true }
        private val tile = FrameLayout(context).apply {
            id = generateViewId()
            background = tileDrawable
            addView(skeleton, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(newsMark, FrameLayout.LayoutParams(NEWS_MARK.dp, NEWS_MARK.dp, Gravity.CENTER))
        }
        val thumbnail = WCustomImageView(context).apply {
            contentDescription = LocaleController.getString("Picture")
        }
        private var pictureUrl: String? = null
        private var ripple = WRippleDrawable.create(0f)
        var pictureAspectRatio: Float? = null
            private set
        var onPictureLoaded: ((isLoaded: Boolean) -> Unit)? = null
        val label = WLabel(context).apply {
            setStyle(HEADLINE_TEXT_SIZE)
            setLineHeight(HEADLINE_LINE_HEIGHT)
            isSingleLine = false
            maxLines = Int.MAX_VALUE
        }
        private val content = WView(context).apply {
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        }

        init {
            minimumHeight = MIN_HEIGHT.dp
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
            isFocusable = true
            isClickable = true
            background = ripple
            content.addView(tile, ConstraintLayout.LayoutParams(THUMBNAIL.dp, THUMBNAIL.dp))
            content.addView(label, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
            content.setConstraints {
                toStart(tile)
                toTop(tile)
                toStart(label, TEXT_START.toFloat())
                toEnd(label)
                toTop(label)
                toBottom(label)
            }
            addView(content, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
            addView(thumbnail, ConstraintLayout.LayoutParams(THUMBNAIL.dp, THUMBNAIL.dp))
            setConstraints {
                toStart(content)
                toEnd(content)
                toTop(content, VERTICAL_INSET.toFloat())
                toBottom(content, VERTICAL_INSET.toFloat())
                toStart(thumbnail)
                toTop(thumbnail, VERTICAL_INSET.toFloat())
            }
            // A press on the picture lights its row up, as one on the headline does
            thumbnail.setOnTouchListener { _, event ->
                if (thumbnail.isClickable) trackPicturePress(event)
                false
            }
            thumbnail.onFinalImageSet = { info ->
                pictureAspectRatio = info?.takeIf { it.width > 0 && it.height > 0 }
                    ?.let { it.width.toFloat() / it.height }
                onPictureLoaded?.invoke(true)
            }
            thumbnail.onFailure = { onPictureLoaded?.invoke(false) }
            updateTheme()
        }

        private fun trackPicturePress(event: MotionEvent) {
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    drawableHotspotChanged(thumbnail.left + event.x, thumbnail.top + event.y)
                    isPressed = true
                }

                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> isPressed = false
            }
        }

        // The headline's lines end [inset] px short of the row's content
        fun setTextEndInset(inset: Int) = label.setPaddingRelative(0, 0, inset, 0)

        // The row reaches [start] and [end] px past the headline's sides, its light with [cornerRadius] px corners
        fun setReach(start: Int, end: Int, cornerRadius: Float) {
            setPaddingRelative(start, 0, end, 0)
            ripple = WRippleDrawable.create(cornerRadius)
            background = ripple
            updateTheme()
        }

        // The same picture binds without loading again, so a row bound again for the same headline keeps it
        // By its square a headline shorter than it stands centred on it, and a longer one starts at its top, as the
        // row is as tall as the longer of the two
        fun configure(headline: AgentV2NewsDigestHeadline) {
            label.text = headline.headline
            contentDescription = headline.headline
            val url = headline.pictureUrl
            if (url == pictureUrl) return
            pictureUrl = url
            pictureAspectRatio = null
            if (url == null) {
                thumbnail.clear()
                return
            }
            // It fades in as it comes from the network, as the post's picture does
            thumbnail.hierarchy.fadeDuration = getAgentNewsPictureFadeDuration()
            thumbnail.set(
                Content(
                    Content.Image.Url(url),
                    rounding = Content.Rounding.Radius(THUMBNAIL_RADIUS.dp.toFloat()),
                    placeholder = Content.Placeholder.Color(WColor.Transparent),
                    decodeSize = THUMBNAIL.dp
                )
            )
        }

        // The picture hides as it goes, so the row showing again reports no failure of the empty
        // image for its next picture; `showLead` shows the picture again
        fun clearPicture() {
            if (pictureUrl == null) return
            pictureUrl = null
            pictureAspectRatio = null
            thumbnail.clear()
            thumbnail.isGone = true
        }

        override fun setOnRowClick(onClick: () -> Unit) {
            setOnClickListener { onClick() }
        }

        override fun setOnPictureClick(onClick: () -> Unit) {
            thumbnail.setOnClickListener { onClick() }
        }

        // The picture lies over its square while it loads, the skeleton showing through it, and once it shows; the News
        // mark stands for one that fails
        override fun showLead(
            lead: AgentNewsDigestLead,
            state: AgentNewsDigestPictureState,
            isPictureClickable: Boolean
        ) {
            skeleton.isVisible = lead == AgentNewsDigestLead.PICTURE &&
                state == AgentNewsDigestPictureState.LOADING
            thumbnail.isVisible = lead == AgentNewsDigestLead.PICTURE &&
                state != AgentNewsDigestPictureState.FAILED
            thumbnail.isClickable = isPictureClickable
            thumbnail.importantForAccessibility = if (isPictureClickable) {
                IMPORTANT_FOR_ACCESSIBILITY_YES
            } else {
                IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            newsMark.isVisible = lead == AgentNewsDigestLead.NEWS_MARK ||
                state == AgentNewsDigestPictureState.FAILED
        }

        override fun updateTheme() {
            tileDrawable.setColor(PICTURE_PLACEHOLDER.color)
            // The skeleton shimmers over the square's own fill
            skeleton.fillColor = PICTURE_PLACEHOLDER.color
            skeleton.updateTheme()
            label.setTextColor(WColor.PrimaryText)
            ripple.backgroundColor = Color.TRANSPARENT
            ripple.rippleColor = WColor.BackgroundRipple.color
            newsMark.updateTheme()
        }
    }

    private companion object {
        // A headline row: its square and its text as a post's avatar and text, the rows 12 dp apart, which their light
        // covers half of on either side
        const val MIN_HEIGHT = 52
        const val VERTICAL_INSET = 6
        const val HEADLINE_TEXT_SIZE = 15f
        const val HEADLINE_LINE_HEIGHT = 20f

        // A headline's picture or the News mark in its place, over the fill of a loading picture
        const val THUMBNAIL = AgentNewsStreamMetrics.AVATAR
        const val THUMBNAIL_RADIUS = 10
        const val NEWS_MARK = 20
        val PICTURE_PLACEHOLDER = WColor.BackgroundRipple

        // Where the headlines' text starts, where a post's text does
        const val TEXT_START = AgentNewsStreamMetrics.TEXT_START
    }
}
