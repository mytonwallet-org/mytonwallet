package io.mywallet.app_air.uiagent.viewControllers.agent.views

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.media.MediaMetadataRetriever
import android.text.TextUtils
import android.text.format.Formatter
import android.util.LruCache
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewOutlineProvider
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import io.mywallet.app_air.uiagent.R
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentAttachmentKind
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentAttachmentUpload
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentMessageAttachment
import io.mywallet.app_air.uiagent.viewControllers.agent.readPosterFrame
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.image.Content
import io.mywallet.app_air.uicomponents.image.WCustomImageView
import io.mywallet.app_air.uicomponents.viewControllers.mediaViewer.MediaViewerVC
import io.mywallet.app_air.uicomponents.viewControllers.mediaViewer.formatMediaViewerDuration
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.addRippleEffect
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// The pictures stand 2 dp apart, in a grid at most 260 dp wide with rounded outer corners
private const val GRID_GAP = 2
private const val GRID_MAX_WIDTH = 260
private const val GRID_CORNER_RADIUS = 14f

// A single picture keeps its shape between these aspect ratios, and is 4:3 while its size is unknown
private const val MIN_ASPECT_RATIO = 0.8f
private const val MAX_ASPECT_RATIO = 2f
private const val DEFAULT_ASPECT_RATIO = 4f / 3f

// A video shows a play button in a 44 dp circle, and its length in a pill at its bottom start corner
private const val PLAY_SIZE = 44
private const val PLAY_ICON_PADDING = 10
private const val PLAY_FILL = 0x66000000
private const val DURATION_SIZE = 12f
private const val DURATION_INSET = 6
private const val REMOVED_TEXT_SIZE = 13f
private const val REMOVED_PADDING = 8
private const val REMOVED_FILL_ALPHA = 20
private const val DURATION_PADDING_HORIZONTAL = 6
private const val DURATION_PADDING_VERTICAL = 2
private const val DURATION_RADIUS = 9f
private const val DURATION_FILL = 0x66000000

// A file on its way shows its upload in a 44 dp circle, over a tile or in place of a file's icon
private const val UPLOAD_SIZE = 44
private const val UPLOAD_FILL = 0x66000000
private const val PERCENT = 100

// The first frames of the videos that came from support, read from their links
private const val POSTER_CACHE_SIZE = 12
private const val POSTER_PARALLEL_READS = 2
private const val POSTER_LINK_CHECK_TIMEOUT_MS = 10_000

// A file is a row: its icon in a 40 dp circle, and its name over its size
private const val FILE_ROW_HEIGHT = 48
private const val FILE_ICON_SIZE = 40
private const val FILE_TEXT_GAP = 10
private const val FILE_GAP = 4
private const val FILE_NAME_SIZE = 15f
private const val FILE_SIZE_SIZE = 13f
private const val FILE_ICON_FILL_ALPHA = 41

// A tap on a file row ripples within its bounds, rounded as the bubble's content is
private const val FILE_RIPPLE_ALPHA = 0x1F
private const val FILE_RIPPLE_RADIUS = 8
private const val FILE_SIZE_ALPHA = 179

/** The pictures, videos and files of a message to or from support, as its bubble shows them above its text */
@SuppressLint("ViewConstructor")
internal class AgentMessageAttachmentsView(context: Context) : LinearLayout(context) {
    /** A tap on a picture, a video or a file of the message, such as a log archive */
    var onOpenAttachment: ((AgentMessageAttachment) -> Unit)? = null

    /** A tap on the cross of a file on its way, or of one that failed and cannot go again */
    var onCancelUpload: (() -> Unit)? = null

    /** A tap on a file that failed to upload and can go again */
    var onRetryUpload: (() -> Unit)? = null

    private var upload: AgentAttachmentUpload? = null
    private val fileRowViews = mutableListOf<FileRow>()
    private var files: List<AgentMessageAttachment> = emptyList()
    private var isOutgoingMessage = false

    private val grid = MediaGrid(context) { index ->
        if (upload?.failure?.canRetry == true) {
            onRetryUpload?.invoke()
        } else {
            media.getOrNull(index)?.let { onOpenAttachment?.invoke(it) }
        }
    }
    private val fileRows = LinearLayout(context).apply {
        id = generateViewId()
        orientation = VERTICAL
    }
    private var media: List<AgentMessageAttachment> = emptyList()

    /** The width of the pictures' and videos' grid, 0 without them */
    val gridWidth: Int
        get() = if (media.isEmpty()) 0 else grid.gridWidth

    init {
        id = generateViewId()
        orientation = VERTICAL
        addView(grid, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
        addView(fileRows, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
    }

    /** Shows [attachments] at most [maxWidth] px wide, and gives the height they take */
    fun configure(
        attachments: List<AgentMessageAttachment>,
        maxWidth: Int,
        isOutgoing: Boolean
    ): Int {
        media = attachments.filter { it.isMedia }
        val files = attachments.filter { !it.isMedia }
        this.files = files
        isOutgoingMessage = isOutgoing
        val gridHeight = grid.configure(media, minOf(maxWidth, GRID_MAX_WIDTH.dp))
        grid.visibility = if (media.isEmpty()) GONE else VISIBLE
        fileRows.removeAllViews()
        fileRowViews.clear()
        for ((index, file) in files.withIndex()) {
            val row = makeFileRow(file, maxWidth, isOutgoing)
            fileRowViews += row
            fileRows.addView(
                row.view,
                LayoutParams(LayoutParams.WRAP_CONTENT, FILE_ROW_HEIGHT.dp).apply {
                    topMargin = if (index > 0 || media.isNotEmpty()) FILE_GAP.dp else 0
                }
            )
        }
        fileRows.visibility = if (files.isEmpty()) GONE else VISIBLE
        applyUpload(isAnimated = false)
        val filesHeight = if (files.isEmpty()) {
            0
        } else {
            files.size * FILE_ROW_HEIGHT.dp +
                (files.size - if (media.isEmpty()) 1 else 0) * FILE_GAP.dp
        }
        return gridHeight + filesHeight
    }

    /** Shows how the files upload, or why they failed, on each of them; null for files that need nothing */
    fun setUpload(upload: AgentAttachmentUpload?) {
        val wasShown = this.upload != null
        this.upload = upload
        applyUpload(isAnimated = wasShown && upload != null)
    }

    private fun applyUpload(isAnimated: Boolean) {
        val upload = upload
        val mode = when {
            upload == null -> null
            upload.failure == null -> AgentUploadProgressView.Mode.UPLOADING
            upload.failure.canRetry -> AgentUploadProgressView.Mode.RETRY
            else -> AgentUploadProgressView.Mode.REMOVE
        }
        for ((index, attachment) in media.withIndex()) {
            grid.tiles.getOrNull(index)?.setUpload(
                mode,
                upload?.getProgress(attachment.id),
                isAnimated
            )
        }
        for ((index, row) in fileRowViews.withIndex()) {
            val file = files.getOrNull(index) ?: continue
            row.setUpload(mode, upload?.getProgress(file.id), isAnimated)
        }
    }

    // A file not listed has not started
    private fun AgentAttachmentUpload.getProgress(id: String) = if (id in
        progress
    ) {
        progress[id]
    } else {
        0f
    }

    private fun onUploadTap(mode: AgentUploadProgressView.Mode) {
        if (mode == AgentUploadProgressView.Mode.RETRY) {
            onRetryUpload?.invoke()
        } else {
            onCancelUpload?.invoke()
        }
    }

    /** Where the picture or video [attachmentId] flies to the viewer from: its whole tile, which hides meanwhile */
    fun makeImageSource(attachmentId: String, visibleRows: IntRange): MediaViewerVC.Source? {
        val index = media.indexOfFirst { it.id == attachmentId }
        val attachment = media.getOrNull(index) ?: return null
        val tile = grid.tiles.getOrNull(index)?.takeIf { it.isShown } ?: return null
        val radius = if (media.size == 1) GRID_CORNER_RADIUS.dp else 0f
        return MediaViewerVC.Source(
            tile,
            radius,
            attachment.aspectRatio,
            visibleRows,
            bottomCornerRadius = radius
        )
    }

    // A file's icon and its size, which give way to its upload's ring and percentage while it goes
    private inner class FileRow(
        val view: View,
        private val icon: View,
        private val size: WLabel,
        private val sizeText: String,
        private val uploadView: AgentUploadProgressView
    ) {
        // A row shows its upload while one is on its way or failed, whose control takes the tap
        val isUploadShown get() = uploadView.visibility != GONE

        fun setUpload(mode: AgentUploadProgressView.Mode?, progress: Float?, isAnimated: Boolean) {
            uploadView.visibility = if (mode == null) GONE else VISIBLE
            icon.visibility = if (mode == null) VISIBLE else INVISIBLE
            if (mode != null) {
                uploadView.mode = mode
                uploadView.setProgress(progress, isAnimated)
                uploadView.contentDescription = getUploadActionText(mode)
            }
            size.text = if (mode == AgentUploadProgressView.Mode.UPLOADING && progress != null) {
                formatUploadPercent(progress)
            } else {
                sizeText
            }
        }
    }

    private fun makeFileRow(
        file: AgentMessageAttachment,
        maxWidth: Int,
        isOutgoing: Boolean
    ): FileRow {
        val textColor = if (isOutgoing) WColor.TextOnTint.color else WColor.PrimaryText.color
        val accentColor = if (isOutgoing) WColor.TextOnTint.color else WColor.Tint.color
        val icon = ImageView(context).apply {
            id = generateViewId()
            scaleType = ImageView.ScaleType.CENTER
            setImageResource(R.drawable.ic_agent_file)
            setColorFilter(accentColor)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(accentColor.colorWithAlpha(FILE_ICON_FILL_ALPHA))
            }
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val uploadView = AgentUploadProgressView(context).apply {
            id = generateViewId()
            fillColor = accentColor.colorWithAlpha(FILE_ICON_FILL_ALPHA)
            strokeColor = accentColor
            visibility = GONE
            setOnClickListener { onUploadTap(mode) }
        }
        val iconSlot = FrameLayout(context).apply {
            id = generateViewId()
            addView(icon, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(uploadView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
        val textMaxWidth = (maxWidth - (FILE_ICON_SIZE + FILE_TEXT_GAP).dp).coerceAtLeast(1)
        val name = WLabel(context).apply {
            setStyle(FILE_NAME_SIZE, WFont.Medium)
            isSingleLine = true
            ellipsize = TextUtils.TruncateAt.MIDDLE
            setMaxWidth(textMaxWidth)
            setTextColor(textColor)
            text = file.fileName ?: LocaleController.getString("\$agent_support_logs_file")
        }
        val sizeText = if (file.isRemoved) {
            LocaleController.getString("\$agent_support_attachment_removed")
        } else {
            Formatter.formatShortFileSize(context, file.byteSize)
        }
        val size = WLabel(context).apply {
            setStyle(FILE_SIZE_SIZE)
            isSingleLine = true
            setMaxWidth(textMaxWidth)
            setTextColor(textColor.colorWithAlpha(FILE_SIZE_ALPHA))
            text = sizeText
        }
        val texts = LinearLayout(context).apply {
            id = generateViewId()
            orientation = VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            addView(name)
            addView(size)
        }
        val row = LinearLayout(context).apply {
            id = generateViewId()
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
            contentDescription = "${name.text}, $sizeText"
            addView(iconSlot, LayoutParams(FILE_ICON_SIZE.dp, FILE_ICON_SIZE.dp))
            addView(
                texts,
                LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                    marginStart = FILE_TEXT_GAP.dp
                }
            )
        }
        val fileRow = FileRow(row, icon, size, sizeText, uploadView)
        if (!file.isRemoved) {
            row.addRippleEffect(
                textColor.colorWithAlpha(FILE_RIPPLE_ALPHA),
                FILE_RIPPLE_RADIUS.dp.toFloat()
            )
            row.setOnClickListener {
                if (!fileRow.isUploadShown) onOpenAttachment?.invoke(file)
            }
        }
        return fileRow
    }

    // The pictures and videos as Telegram groups an album: one keeps its shape, two stand side by side, three put the
    // first over the other two, and four make a square
    private inner class MediaGrid(context: Context, private val onOpen: (Int) -> Unit) :
        ViewGroup(context) {
        val tiles = mutableListOf<MediaTile>()
        private var frames: List<Rect> = emptyList()
        var gridWidth = 0
            private set
        private var gridHeight = 0

        init {
            id = generateViewId()
            outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(view: View, outline: Outline) {
                    outline.setRoundRect(0, 0, view.width, view.height, GRID_CORNER_RADIUS.dp)
                }
            }
            clipToOutline = true
        }

        fun configure(media: List<AgentMessageAttachment>, width: Int): Int {
            while (tiles.size < media.size) {
                val index = tiles.size
                val tile = MediaTile(context, ::onUploadTap).apply {
                    setOnClickListener { onOpen(index) }
                }
                tiles += tile
                addView(tile)
            }
            for ((index, tile) in tiles.withIndex()) {
                val attachment = media.getOrNull(index)
                tile.visibility = if (attachment == null) GONE else VISIBLE
                if (attachment != null) tile.configure(attachment, isOutgoingMessage)
            }
            gridWidth = width
            frames = getAgentImageGridFrames(
                media.size,
                width,
                GRID_GAP.dp,
                media.singleOrNull()?.aspectRatio ?: DEFAULT_ASPECT_RATIO
            )
            gridHeight = frames.maxOfOrNull { it.bottom } ?: 0
            requestLayout()
            return gridHeight
        }

        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            for ((index, frame) in frames.withIndex()) {
                tiles[index].measure(
                    MeasureSpec.makeMeasureSpec(frame.width(), MeasureSpec.EXACTLY),
                    MeasureSpec.makeMeasureSpec(frame.height(), MeasureSpec.EXACTLY)
                )
            }
            setMeasuredDimension(gridWidth, gridHeight)
        }

        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            val isRtl = layoutDirection == LAYOUT_DIRECTION_RTL
            for ((index, frame) in frames.withIndex()) {
                val left = if (isRtl) gridWidth - frame.right else frame.left
                tiles[index].layout(left, frame.top, left + frame.width(), frame.bottom)
            }
        }
    }
}

/** A picture, or a video's first frame under a play button and its length */
@SuppressLint("ViewConstructor")
private class MediaTile(
    context: Context,
    private val onUploadTap: (AgentUploadProgressView.Mode) -> Unit
) : FrameLayout(context) {
    private val image = WCustomImageView(context).apply { id = generateViewId() }

    // A remote video's first frame, which [AgentVideoPosters] reads from its link
    private val poster = ImageView(context).apply {
        id = generateViewId()
        scaleType = ImageView.ScaleType.CENTER_CROP
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val play = ImageView(context).apply {
        id = generateViewId()
        scaleType = ImageView.ScaleType.FIT_CENTER
        setImageResource(io.mywallet.app_air.icons.R.drawable.ic_play)
        setColorFilter(Color.WHITE)
        setPaddingRelative(
            PLAY_ICON_PADDING.dp,
            PLAY_ICON_PADDING.dp,
            PLAY_ICON_PADDING.dp,
            PLAY_ICON_PADDING.dp
        )
        background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(PLAY_FILL)
        }
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val duration = WLabel(context).apply {
        setStyle(DURATION_SIZE, WFont.Medium)
        setTextColor(Color.WHITE)
        setPaddingRelative(
            DURATION_PADDING_HORIZONTAL.dp,
            DURATION_PADDING_VERTICAL.dp,
            DURATION_PADDING_HORIZONTAL.dp,
            DURATION_PADDING_VERTICAL.dp
        )
        background = GradientDrawable().apply {
            cornerRadius = DURATION_RADIUS.dp
            setColor(DURATION_FILL)
        }
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val uploadView = AgentUploadProgressView(context).apply {
        id = generateViewId()
        fillColor = UPLOAD_FILL
        strokeColor = Color.WHITE
        visibility = GONE
        setOnClickListener { onUploadTap(mode) }
    }

    // A file the server removed shows only this, in its tile's place
    private val removedLabel = WLabel(context).apply {
        setStyle(REMOVED_TEXT_SIZE, WFont.Medium)
        gravity = Gravity.CENTER
        setPaddingRelative(REMOVED_PADDING.dp, 0, REMOVED_PADDING.dp, 0)
        text = LocaleController.getString("\$agent_support_attachment_removed")
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        visibility = GONE
    }
    private var isRemoved = false
    private var durationText: String? = null
    private var shownImageUrl: String? = null
    private var posterId: String? = null
    private var posterLink: String? = null
    private var posterJob: Job? = null

    init {
        id = generateViewId()
        isClickable = true
        isFocusable = true
        addView(image, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(poster, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(play, LayoutParams(PLAY_SIZE.dp, PLAY_SIZE.dp, Gravity.CENTER))
        addView(uploadView, LayoutParams(UPLOAD_SIZE.dp, UPLOAD_SIZE.dp, Gravity.CENTER))
        addView(
            removedLabel,
            LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER)
        )
        addView(
            duration,
            LayoutParams(
                LayoutParams.WRAP_CONTENT,
                LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM or Gravity.START
            ).apply {
                marginStart = DURATION_INSET.dp
                bottomMargin = DURATION_INSET.dp
            }
        )
    }

    fun configure(attachment: AgentMessageAttachment, isOutgoing: Boolean) {
        val isVideo = attachment.kind == AgentAttachmentKind.VIDEO
        val durationText = attachment.durationMs?.takeIf {
            isVideo
        }?.let(::formatMediaViewerDuration)
        this.isVideo = isVideo
        this.durationText = durationText
        isRemoved = attachment.isRemoved
        isClickable = !isRemoved
        removedLabel.visibility = if (isRemoved) VISIBLE else GONE
        if (isRemoved) {
            // In the bubble's own colours, over a faint fill that keeps the tile's shape
            val textColor = if (isOutgoing) WColor.TextOnTint.color else WColor.PrimaryText.color
            removedLabel.setTextColor(textColor.colorWithAlpha(FILE_SIZE_ALPHA))
            setBackgroundColor(textColor.colorWithAlpha(REMOVED_FILL_ALPHA))
        } else {
            background = null
        }
        applyBadges()
        contentDescription = if (isRemoved) {
            removedLabel.text
        } else if (isVideo) {
            listOfNotNull(
                LocaleController.getString("\$agent_support_video"),
                durationText
            ).joinToString(", ")
        } else {
            LocaleController.getString("Picture")
        }
        // A video the user sends shows its own first frame; one from support, the frame read from its link. A removed
        // file shows neither.
        val imageUrl = when {
            isRemoved -> null
            isVideo -> attachment.posterUrl
            else -> attachment.url
        }
        if (imageUrl != shownImageUrl) {
            shownImageUrl = imageUrl
            image.set(
                Content(
                    imageUrl?.let { Content.Image.Url(it) } ?: Content.Image.Empty,
                    rounding = Content.Rounding.Radius(0f),
                    placeholder = Content.Placeholder.Color(WColor.BackgroundRipple)
                )
            )
        }
        bindPoster(attachment.takeIf { isVideo && !isRemoved && it.posterUrl == null })
    }

    private var isVideo = false
    private var uploadMode: AgentUploadProgressView.Mode? = null
    private var uploadProgress: Float? = null

    /** The upload's ring takes the play button's place, and its percentage the length's */
    fun setUpload(mode: AgentUploadProgressView.Mode?, progress: Float?, isAnimated: Boolean) {
        uploadMode = mode
        uploadProgress = progress
        if (mode != null) {
            uploadView.mode = mode
            uploadView.setProgress(progress, isAnimated)
            uploadView.contentDescription = getUploadActionText(mode)
        }
        applyBadges()
    }

    private fun applyBadges() {
        val mode = uploadMode
        uploadView.visibility = if (mode == null) GONE else VISIBLE
        play.visibility = if (isVideo && mode == null && !isRemoved) VISIBLE else GONE
        val progress = uploadProgress
        val text = if (mode == AgentUploadProgressView.Mode.UPLOADING && progress != null) {
            formatUploadPercent(progress)
        } else {
            durationText
        }
        duration.visibility = if (text == null || isRemoved) GONE else VISIBLE
        duration.text = text
    }

    // A history load renews the links of the videos, so a link the saved history held may have expired: the video's
    // new link reads its frame again, while a frame already shown stays
    private fun bindPoster(video: AgentMessageAttachment?) {
        if (video?.id == posterId && video?.url == posterLink) return
        posterJob?.cancel()
        posterJob = null
        if (video?.id != posterId) poster.setImageBitmap(null)
        posterId = video?.id
        posterLink = video?.url
        if (video == null) return
        AgentVideoPosters.get(video.id)?.let {
            poster.setImageBitmap(it)
            return
        }
        posterJob =
            AgentVideoPosters.load(video.id, video.url) { frame -> poster.setImageBitmap(frame) }
    }
}

/**
 * The first frames of the videos that came from support, read off the main thread from their links, which serve
 * byte ranges, so only the start of a video loads. A frame that could not be read is read again the next time.
 */
internal object AgentVideoPosters {
    private val frames = LruCache<String, Bitmap>(POSTER_CACHE_SIZE)

    // By link, not by video: a read of an expired link does not stand for the read of the video's new one
    private val reads = HashMap<String, Deferred<Bitmap?>>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val readDispatcher = Dispatchers.IO.limitedParallelism(POSTER_PARALLEL_READS)

    fun get(id: String): Bitmap? = frames.get(id)

    /** Shows the frame of the video [id] through [onLoaded] once it is read, unless the returned job is cancelled */
    fun load(id: String, url: String, onLoaded: (Bitmap) -> Unit): Job {
        val read = reads.getOrPut(url) {
            scope.async {
                val frame = withContext(readDispatcher) { readFrame(url) }
                reads.remove(url)
                frame?.also { frames.put(id, it) }
            }
        }
        return scope.launch { read.await()?.let(onLoaded) }
    }

    private fun readFrame(url: String): Bitmap? {
        val retriever = MediaMetadataRetriever()
        return try {
            if (!isReadable(url)) return null
            retriever.setDataSource(url, emptyMap())
            readPosterFrame(retriever)
        } catch (_: Exception) {
            null
        } finally {
            retriever.release()
        }
    }

    // The retriever takes half a minute to give up on a link the server refuses, as an expired one, holding one of
    // the reads meanwhile, so a request for the video's first byte checks the link first
    private fun isReadable(url: String): Boolean {
        val connection = URL(url).openConnection() as HttpURLConnection
        return try {
            connection.connectTimeout = POSTER_LINK_CHECK_TIMEOUT_MS
            connection.readTimeout = POSTER_LINK_CHECK_TIMEOUT_MS
            connection.setRequestProperty("Range", "bytes=0-0")
            connection.responseCode in
                HttpURLConnection.HTTP_OK until HttpURLConnection.HTTP_MULT_CHOICE
        } catch (_: IOException) {
            false
        } finally {
            connection.disconnect()
        }
    }
}

private fun formatUploadPercent(progress: Float) =
    String.format(Locale.getDefault(), "%d%%", (progress.coerceIn(0f, 1f) * PERCENT).toInt())

private fun getUploadActionText(mode: AgentUploadProgressView.Mode) = LocaleController.getString(
    when (mode) {
        AgentUploadProgressView.Mode.UPLOADING -> "\$agent_support_upload_cancel"
        AgentUploadProgressView.Mode.RETRY -> "Retry"
        AgentUploadProgressView.Mode.REMOVE -> "Remove"
    }
)

internal val AgentMessageAttachment.aspectRatio: Float?
    get() {
        val width = width ?: return null
        val height = height?.takeIf { it > 0 } ?: return null
        return width.toFloat() / height
    }

/** The frames of [count] pictures, one to four, in a grid [width] px wide, a single one shaped by [aspectRatio] */
private fun getAgentImageGridFrames(
    count: Int,
    width: Int,
    gap: Int,
    aspectRatio: Float
): List<Rect> {
    val half = (width - gap) / 2
    val secondStart = half + gap
    return when (count) {
        0 -> emptyList()

        1 -> listOf(
            Rect(
                0,
                0,
                width,
                (width / aspectRatio.coerceIn(MIN_ASPECT_RATIO, MAX_ASPECT_RATIO)).roundToInt()
            )
        )

        2 -> listOf(Rect(0, 0, half, half), Rect(secondStart, 0, width, half))

        3 -> listOf(
            Rect(0, 0, width, half),
            Rect(0, secondStart, half, secondStart + half),
            Rect(secondStart, secondStart, width, secondStart + half)
        )

        else -> listOf(
            Rect(0, 0, half, half),
            Rect(secondStart, 0, width, half),
            Rect(0, secondStart, half, secondStart + half),
            Rect(secondStart, secondStart, width, secondStart + half)
        )
    }
}
