package io.mywallet.app_air.uiagent.viewControllers.threadList

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.core.view.isVisible
import io.mywallet.app_air.uiagent.R
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentMarkDrawable
import io.mywallet.app_air.uicomponents.emoji.EmojiSpan
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.walletbasecontext.utils.gradientColors
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.WInterpolator
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * A chat's avatar: a circle in the gradient the thread's id picks, with the thread's emoji, or else the Agent mark
 * in white. The mark's silhouette, not its design box, is centered. A chat with support has the headset, and
 * Telegram's online marker while an operator is in it.
 */
@SuppressLint("ViewConstructor")
internal class AgentThreadAvatarView(context: Context, private val diameter: Int) :
    FrameLayout(context) {
    private val circleDrawable = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        orientation = GradientDrawable.Orientation.TOP_BOTTOM
    }
    private val emojiLabel = WLabel(context).apply {
        useCustomEmoji = true
        gravity = Gravity.CENTER
        includeFontPadding = false
        setTextSize(TypedValue.COMPLEX_UNIT_PX, diameter * EMOJI_SIZE_RATIO)
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val markView = View(context).apply {
        id = generateViewId()
        background = AgentMarkDrawable(Color.WHITE)
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val supportView = ImageView(context).apply {
        setImageResource(R.drawable.ic_agent_thread_support)
        scaleType = ImageView.ScaleType.FIT_CENTER
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        isVisible = false
    }
    private val cutoutPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        xfermode = PorterDuffXfermode(PorterDuff.Mode.CLEAR)
    }
    private val onlineDotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = ONLINE_COLOR }
    private var onlineAnimator: ValueAnimator? = null

    /** How far the online marker has grown in, from 0 to 1 */
    var onlineProgress = 0f
        private set(value) {
            field = value
            invalidate()
        }
    var isOnline = false
        private set

    init {
        id = generateViewId()
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        background = circleDrawable
        setWillNotDraw(false)
        addView(emojiLabel, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        val markSize = (diameter * MARK_SIZE_RATIO).roundToInt()
        addView(markView, LayoutParams(markSize, markSize, Gravity.CENTER))
        addView(supportView, LayoutParams(markSize, markSize, Gravity.CENTER))
    }

    var configuredSeed: String? = null
        private set
    private var shownEmoji: String? = null

    /** A chat with support: the headset, as Contact Support has it, on the chat's own gradient */
    fun configureSupport(seed: String) {
        circleDrawable.colors = seed.gradientColors
        configuredSeed = seed
        shownEmoji = null
        emojiLabel.animate().cancel()
        markView.animate().cancel()
        emojiLabel.text = null
        emojiLabel.isVisible = false
        markView.isVisible = false
        supportView.isVisible = true
    }

    /** Shows or hides Telegram's online marker, which grows in and out on 0.2 s with its ring cut out of the avatar */
    fun setOnline(isOnline: Boolean, isAnimated: Boolean) {
        if (isOnline == this.isOnline) return
        this.isOnline = isOnline
        onlineAnimator?.cancel()
        onlineAnimator = null
        val target = if (isOnline) 1f else 0f
        if (!isAnimated || !isAttachedToWindow || !WGlobalStorage.getAreAnimationsActive()) {
            onlineProgress = target
            return
        }
        onlineAnimator = ValueAnimator.ofFloat(onlineProgress, target).apply {
            duration = ONLINE_DURATION_MS
            interpolator = WInterpolator.easeInOut
            addUpdateListener { onlineProgress = it.animatedValue as Float }
            start()
        }
    }

    override fun draw(canvas: Canvas) {
        if (onlineProgress <= 0f) {
            super.draw(canvas)
            return
        }
        // The marker's center: on the avatar's edge at its bottom end corner, as Telegram's sits on its 60 pt avatar
        val radius = diameter / 2f
        val offset = radius * (1 + 1 / sqrt(2f))
        val centerX = if (layoutDirection == LAYOUT_DIRECTION_RTL) width - offset else offset
        val layer = canvas.saveLayer(0f, 0f, width.toFloat(), height.toFloat(), null)
        super.draw(canvas)
        canvas.drawCircle(centerX, offset, ONLINE_MARKER_RADIUS.dp * onlineProgress, cutoutPaint)
        canvas.restoreToCount(layer)
        canvas.drawCircle(centerX, offset, ONLINE_DOT_RADIUS.dp * onlineProgress, onlineDotPaint)
    }

    /** A chat that gets its emoji while shown, as a new one does once its title comes, swaps the mark for it */
    fun configure(seed: String, emoji: String?) {
        circleDrawable.colors = seed.gradientColors
        supportView.isVisible = false
        val newEmoji = emoji?.takeIf { it.isNotBlank() }
        val isArriving = seed == configuredSeed && shownEmoji == null && newEmoji != null &&
            isAttachedToWindow && WGlobalStorage.getAreAnimationsActive()
        configuredSeed = seed
        shownEmoji = newEmoji
        emojiLabel.animate().cancel()
        markView.animate().cancel()
        emojiLabel.text = newEmoji
        emojiLabel.isVisible = newEmoji != null
        if (isArriving) {
            emojiLabel.alpha = 0f
            emojiLabel.scaleX = EMOJI_ARRIVAL_SCALE
            emojiLabel.scaleY = EMOJI_ARRIVAL_SCALE
            emojiLabel.animate().alpha(1f).scaleX(1f).scaleY(1f)
                .setDuration(EMOJI_ARRIVAL_MS)
                .setInterpolator(WInterpolator.emphasizedDecelerate)
                .start()
            markView.animate().alpha(0f).setDuration(EMOJI_ARRIVAL_MS / 2)
                .withEndAction {
                    markView.isVisible = false
                    markView.alpha = 1f
                }
                .start()
            return
        }
        emojiLabel.alpha = 1f
        emojiLabel.scaleX = 1f
        emojiLabel.scaleY = 1f
        markView.alpha = 1f
        markView.isVisible = newEmoji == null
    }

    private companion object {
        // iOS's emoji across 26/60 of the diameter, as Telegram's 26 pt emoji in its 60 pt circle. Both draw Apple's
        // emoji image: iOS one font size across, the emoji span its own ratio of the text size.
        const val EMOJI_SIZE_RATIO = 26f / 60f / EmojiSpan.TEXT_SIZE_RATIO
        const val MARK_SIZE_RATIO = 0.6f
        const val EMOJI_ARRIVAL_SCALE = 0.6f
        const val EMOJI_ARRIVAL_MS = 250L

        // Telegram's online marker: a 10 pt dot in its online green, in a 2 pt ring
        const val ONLINE_MARKER_RADIUS = 7f
        const val ONLINE_DOT_RADIUS = 5f
        const val ONLINE_DURATION_MS = 200L
        const val ONLINE_COLOR = 0xFF4CC91F.toInt()
    }
}
