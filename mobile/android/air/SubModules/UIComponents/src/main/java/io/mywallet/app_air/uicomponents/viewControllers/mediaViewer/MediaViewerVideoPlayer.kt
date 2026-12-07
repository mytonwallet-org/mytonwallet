package io.mywallet.app_air.uicomponents.viewControllers.mediaViewer

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.view.Gravity
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.SeekBar
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import java.util.Locale
import kotlin.math.min

/** A video that plays over its item's picture, the video's first frame; [onFailed] runs when it cannot play */
class MediaViewerVideo(val url: String, val onFailed: () -> Unit = {})

/** A video's length as a player shows it: 0:07, 12:30, 1:02:03 */
fun formatMediaViewerDuration(durationMs: Long): String {
    val totalSeconds = durationMs / 1000
    val hours = totalSeconds / 3600
    val minutes = totalSeconds / 60 % 60
    val seconds = totalSeconds % 60
    return if (hours > 0) {
        String.format(Locale.US, "%d:%02d:%02d", hours, minutes, seconds)
    } else {
        String.format(Locale.US, "%d:%02d", minutes, seconds)
    }
}

// Telegram's video bar: play or pause, the time played, the seek bar and the length on one 48 dp row
private const val CONTROLS_HEIGHT = 48
private const val BUTTON_PADDING = 12
private const val TIME_SIZE = 13f
private const val TIME_GAP = 4
private const val TRACK_ALPHA = 0x4D
private const val BAR_COLOR = 0x7F000000
private const val PROGRESS_INTERVAL_MS = 100L

/**
 * Plays the shown item's video on [surfaceView], which lies over its page, fitted with its own shape, and drives
 * [controls], the bar under it. The video streams its link by byte ranges, so it starts before it has loaded.
 */
internal class MediaViewerVideoPlayer(private val context: Context) {
    // The page's picture shows until the video draws its first frame. The video pauses once the app leaves the screen,
    // as on Home or a locked screen
    val surfaceView = object : TextureView(context) {
        override fun onWindowVisibilityChanged(visibility: Int) {
            super.onWindowVisibilityChanged(visibility)
            if (visibility != VISIBLE) pause()
        }
    }.apply {
        alpha = 0f
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        surfaceTextureListener = object : TextureView.SurfaceTextureListener {
            override fun onSurfaceTextureAvailable(
                texture: SurfaceTexture,
                width: Int,
                height: Int
            ) {
                val surface = Surface(texture)
                this@MediaViewerVideoPlayer.surface = surface
                // A surface made again, as after the view left its window, takes the player that is already there
                val player = player
                if (player != null) {
                    player.setSurface(surface)
                    fitVideo()
                } else {
                    prepare()
                }
            }

            override fun onSurfaceTextureSizeChanged(
                texture: SurfaceTexture,
                width: Int,
                height: Int
            ) {
                fitVideo()
            }

            override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
                player?.setSurface(null)
                surface?.release()
                surface = null
                return true
            }

            override fun onSurfaceTextureUpdated(texture: SurfaceTexture) {}
        }
    }

    private val playButton = ImageView(context).apply {
        scaleType = ImageView.ScaleType.FIT_CENTER
        setPadding(BUTTON_PADDING.dp, BUTTON_PADDING.dp, BUTTON_PADDING.dp, BUTTON_PADDING.dp)
        setOnClickListener { togglePlayback() }
    }
    private val timeLabel = makeTimeLabel()
    private val durationLabel = makeTimeLabel()
    private val seekBar = SeekBar(context).apply {
        val white = ColorStateList.valueOf(Color.WHITE)
        progressTintList = white
        thumbTintList = white
        progressBackgroundTintList = ColorStateList.valueOf(Color.argb(TRACK_ALPHA, 255, 255, 255))
        setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar, progress: Int, fromUser: Boolean) {
                if (!fromUser) return
                timeLabel.text = formatMediaViewerDuration(progress.toLong())
                seekTo(progress)
            }

            override fun onStartTrackingTouch(seekBar: SeekBar) {
                isSeeking = true
            }

            override fun onStopTrackingTouch(seekBar: SeekBar) {
                isSeeking = false
            }
        })
    }

    val controls = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setBackgroundColor(BAR_COLOR)
        addView(playButton, LinearLayout.LayoutParams(CONTROLS_HEIGHT.dp, CONTROLS_HEIGHT.dp))
        addView(timeLabel)
        addView(seekBar, LinearLayout.LayoutParams(0, CONTROLS_HEIGHT.dp, 1f))
        addView(
            durationLabel,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = (BUTTON_PADDING + TIME_GAP).dp }
        )
    }

    val controlsHeight get() = CONTROLS_HEIGHT.dp

    private var video: MediaViewerVideo? = null
    private var player: MediaPlayer? = null
    private var surface: Surface? = null
    private var isPrepared = false

    // A video paused before it is ready, as when the app leaves the screen while it loads, stays paused once it is
    private var isPlayRequested = false
    private var isSeeking = false
    private var videoWidth = 0
    private var videoHeight = 0

    private val progressUpdater = object : Runnable {
        override fun run() {
            updateProgress()
            if (isPlayerPlaying) controls.postDelayed(this, PROGRESS_INTERVAL_MS)
        }
    }

    init {
        updateControls()
    }

    /** Plays [video] from its start, in place of any other */
    fun play(video: MediaViewerVideo) {
        if (video === this.video) return
        stop()
        this.video = video
        isPlayRequested = true
        prepare()
    }

    fun pause() {
        isPlayRequested = false
        withPreparedPlayer { if (it.isPlaying) it.pause() }
        updateControls()
    }

    /** Releases the video, and its first frame shows again */
    fun stop() {
        video = null
        player?.release()
        player = null
        isPrepared = false
        videoWidth = 0
        videoHeight = 0
        surfaceView.alpha = 0f
        seekBar.progress = 0
        seekBar.max = 0
        updateControls()
    }

    private fun prepare() {
        val video = video ?: return
        val surface = surface ?: return
        if (player != null) return
        val player = MediaPlayer()
        this.player = player
        player.setSurface(surface)
        player.setOnVideoSizeChangedListener { _, width, height ->
            videoWidth = width
            videoHeight = height
            fitVideo()
        }
        player.setOnPreparedListener {
            isPrepared = true
            seekBar.max = it.duration.coerceAtLeast(0)
            if (isPlayRequested && surfaceView.windowVisibility == View.VISIBLE) it.start()
            updateControls()
        }
        player.setOnInfoListener { _, what, _ ->
            if (what == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START) surfaceView.alpha = 1f
            false
        }
        player.setOnCompletionListener { updateControls() }
        player.setOnErrorListener { _, _, _ ->
            stop()
            video.onFailed()
            true
        }
        try {
            player.setDataSource(context, Uri.parse(video.url))
            player.prepareAsync()
        } catch (_: Exception) {
            stop()
            video.onFailed()
        }
    }

    private fun togglePlayback() {
        // A video that has ended plays again from its start
        withPreparedPlayer { if (it.isPlaying) it.pause() else it.start() }
        updateControls()
    }

    private fun seekTo(positionMs: Int) {
        withPreparedPlayer {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                it.seekTo(positionMs.toLong(), MediaPlayer.SEEK_CLOSEST)
            } else {
                it.seekTo(positionMs)
            }
        }
    }

    // A player that fails throws on most calls until its error reaches the main thread, which then stops it
    private inline fun withPreparedPlayer(action: (MediaPlayer) -> Unit) {
        val player = player?.takeIf { isPrepared } ?: return
        try {
            action(player)
        } catch (_: IllegalStateException) {
        }
    }

    private val isPlayerPlaying: Boolean
        get() {
            var isPlaying = false
            withPreparedPlayer { isPlaying = it.isPlaying }
            return isPlaying
        }

    private fun updateControls() {
        val isPlaying = isPlayerPlaying
        playButton.setImageResource(if (isPlaying) R.drawable.ic_pause else R.drawable.ic_play)
        playButton.contentDescription =
            LocaleController.getString(if (isPlaying) "Pause" else "Play")
        playButton.isEnabled = isPrepared
        seekBar.isEnabled = isPrepared
        updateProgress()
        controls.removeCallbacks(progressUpdater)
        if (isPlaying) controls.postDelayed(progressUpdater, PROGRESS_INTERVAL_MS)
    }

    private fun updateProgress() {
        durationLabel.text = formatMediaViewerDuration(seekBar.max.toLong())
        if (isSeeking) return
        var position = 0
        withPreparedPlayer { position = it.currentPosition }
        seekBar.progress = position
        timeLabel.text = formatMediaViewerDuration(position.toLong())
    }

    // The texture stretches the video to its own shape, so a transform gives the video back its shape, fitted
    private fun fitVideo() {
        val width = surfaceView.width
        val height = surfaceView.height
        if (videoWidth <= 0 || videoHeight <= 0 || width == 0 || height == 0) return
        val scale = min(width / videoWidth.toFloat(), height / videoHeight.toFloat())
        surfaceView.setTransform(
            Matrix().apply {
                setScale(
                    videoWidth * scale / width,
                    videoHeight * scale / height,
                    width / 2f,
                    height / 2f
                )
            }
        )
    }

    private fun makeTimeLabel() = WLabel(context).apply {
        setStyle(TIME_SIZE, WFont.Medium)
        setTextColor(Color.WHITE)
        setPaddingRelative(TIME_GAP.dp, 0, TIME_GAP.dp, 0)
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
}
