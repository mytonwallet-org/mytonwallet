package io.mywallet.app_air.uiagent.viewControllers.agent.views

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.os.Build
import android.view.Choreographer
import android.view.View
import android.view.animation.DecelerateInterpolator
import androidx.core.graphics.ColorUtils
import io.mywallet.app_air.uiagent.viewControllers.agent.agentIncomingBubbleColor
import io.mywallet.app_air.uiagent.viewControllers.news.AgentNewsStreamMetrics
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import kotlin.math.roundToInt

/**
 * Placeholders shown while a chat's messages load, after Telegram's chat loading placeholder: from
 * the bottom up, an answer and a question in turn, with a light band crossing them from the leading
 * side. An answer stands without a bubble, as the Agent's answers do, so its placeholder is its
 * text's lines between the sides' margins, as on iOS; only the user's questions keep their
 * bubbles. In the [Style.NEWS_POSTS] style, the News feed's posts stand in their place from the
 * top, as Threads shows its loading posts: an avatar, the headline's and the body's lines, a
 * picture in every other post, and Discuss under them. In the [Style.PICTURE] style, a picture's
 * square stands in its place while it loads, on [pictureCornerRadius] px corners.
 */
internal class AgentMessagesSkeletonView(
    context: Context,
    private val style: Style = Style.MESSAGES,
    private val pictureCornerRadius: Float = 0f
) : View(context),
    WThemedView {
    enum class Style { MESSAGES, NEWS_POSTS, PICTURE }
    data class Placeholder(val frame: RectF, val isOutgoing: Boolean)
    private val placeholders = mutableListOf<Placeholder>()

    fun placeholdersInWindow(): List<Placeholder> {
        val location = IntArray(2)
        getLocationInWindow(location)
        return placeholders.map {
            Placeholder(
                RectF(it.frame).apply {
                    offset(location[0].toFloat(), location[1].toFloat())
                },
                it.isOutgoing
            )
        }
    }

    private val shapes = Path()

    // The answers' lines alone, which stay as the questions' bubbles turn into the loaded ones
    private val answerShapes = Path()
    private var isShowingAnswersOnly = false
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val shimmerPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val shimmerMatrix = Matrix()
    private val interpolator = DecelerateInterpolator()
    private var shimmer: LinearGradient? = null
    private var startTimeNanos = 0L
    private var isFrameScheduled = false

    // A page of the tabs laid out beside the selected one still counts as visible
    private val onScreenTracker = AgentOnScreenTracker(this) { scheduleFrameIfNeeded() }
    private val isShownOnScreen: Boolean
        get() = onScreenTracker.isOnScreen

    private val frameCallback = Choreographer.FrameCallback {
        isFrameScheduled = false
        invalidate()
        scheduleFrameIfNeeded()
    }

    init {
        id = generateViewId()
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        contentDescription = LocaleController.getString("Loading...")
        updateTheme()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        buildShapes(w, h)
    }

    override fun setPadding(left: Int, top: Int, right: Int, bottom: Int) {
        val hasChanged = left != paddingLeft || top != paddingTop || right != paddingRight ||
            bottom != paddingBottom
        super.setPadding(left, top, right, bottom)
        if (hasChanged && width > 0) buildShapes(width, height)
    }

    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        onScreenTracker.setVisibilityAggregated(isVisible)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        onScreenTracker.attach()
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        onScreenTracker.detach()
        Choreographer.getInstance().removeFrameCallback(frameCallback)
        isFrameScheduled = false
    }

    /**
     * Leaves the answers' lines alone, which fade out as the loaded answers fade in: they have no
     * bubble to turn into, as the questions' placeholders do
     */
    fun showAnswersOnly() {
        isShowingAnswersOnly = true
        invalidate()
    }

    fun showAll() {
        if (!isShowingAnswersOnly) return
        isShowingAnswersOnly = false
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        val shapes = if (isShowingAnswersOnly) answerShapes else shapes
        canvas.drawPath(shapes, fillPaint)
        val shimmer = shimmer ?: return
        if (!isMoving) return
        val elapsed = (System.nanoTime() - startTimeNanos) / NANOS_PER_MS
        val cycle = (elapsed % SHIMMER_PERIOD_MS) / SHIMMER_PERIOD_MS
        val progress = interpolator.getInterpolation(cycle)
        val band = SHIMMER_BAND.dp.toFloat()
        val travel = -band + (width + band) * progress
        val offset = if (LocaleController.isRTL) width - travel - band else travel
        shimmerMatrix.setTranslate(offset, 0f)
        shimmer.setLocalMatrix(shimmerMatrix)
        canvas.save()
        canvas.clipPath(shapes)
        canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), shimmerPaint)
        canvas.restore()
    }

    /** The placeholders' fill, or an operator's bubbles' when null, which stand out from the chat */
    var fillColor: Int? = null
        set(value) {
            if (field == value) return
            field = value
            updateTheme()
        }

    override fun updateTheme() {
        fillPaint.color = fillColor ?: agentIncomingBubbleColor
        val peak = ColorUtils.setAlphaComponent(
            Color.WHITE,
            ((if (ThemeManager.isDark) DARK_PEAK else LIGHT_PEAK) * 255).roundToInt()
        )
        shimmer = LinearGradient(
            0f,
            0f,
            SHIMMER_BAND.dp.toFloat(),
            0f,
            intArrayOf(Color.TRANSPARENT, peak, Color.TRANSPARENT),
            floatArrayOf(0f, 0.5f, 1f),
            Shader.TileMode.CLAMP
        ).also { shimmerPaint.shader = it }
        invalidate()
    }

    private val isMoving: Boolean
        get() = isShownOnScreen && isAttachedToWindow && WGlobalStorage.getAreAnimationsActive() &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || ValueAnimator.areAnimatorsEnabled())

    private fun scheduleFrameIfNeeded() {
        if (!isMoving || isFrameScheduled) return
        if (startTimeNanos == 0L) startTimeNanos = System.nanoTime()
        isFrameScheduled = true
        Choreographer.getInstance().postFrameCallback(frameCallback)
    }

    // From the bottom up, the lowest an answer, with the real messages' insets
    private fun buildShapes(width: Int, height: Int) {
        shapes.rewind()
        answerShapes.rewind()
        placeholders.clear()
        if (style == Style.NEWS_POSTS) {
            buildPosts(width, height)
            return
        }
        if (style == Style.PICTURE) {
            val frame = RectF(0f, 0f, width.toFloat(), height.toFloat())
            shapes.addRoundRect(frame, pictureCornerRadius, pictureCornerRadius, Path.Direction.CW)
            invalidate()
            return
        }
        val columnWidth = width - 2 * SIDE_INSET.dp
        var bottom = height.toFloat()
        for (index in WIDTH_FRACTIONS.indices) {
            val isIncoming = index % 2 == 0
            if (isIncoming) {
                val top = bottom - HEIGHTS[index].dp
                val frame = RectF(
                    ANSWER_TEXT_INSET.dp.toFloat(),
                    top,
                    width - ANSWER_TEXT_INSET.dp.toFloat(),
                    bottom
                )
                bottom = top - GAP.dp
                if (frame.bottom < 0f || frame.width() <= 0f) continue
                placeholders.add(Placeholder(frame, false))
                addAnswerLines(frame)
                continue
            }
            val bubbleWidth =
                (columnWidth * WIDTH_FRACTIONS[index]).roundToInt() + AGENT_BUBBLE_TAIL_WIDTH.dp
            val bubbleHeight = HEIGHTS[index].dp
            val top = bottom - bubbleHeight
            if (top + bubbleHeight < 0f) break
            val drawable = AgentBubbleDrawable(isOutgoing = !isIncoming)
            drawable.setBounds(0, 0, bubbleWidth, bubbleHeight)
            val isOnLeft = isIncoming != LocaleController.isRTL
            val left = if (isOnLeft) {
                BUBBLE_EDGE_INSET.dp.toFloat()
            } else {
                width - BUBBLE_EDGE_INSET.dp - bubbleWidth.toFloat()
            }
            val outline = drawable.buildOutlinePath()
            placeholders.add(Placeholder(RectF(left, top, left + bubbleWidth, bottom), !isIncoming))
            outline.offset(left, top)
            shapes.addPath(outline)
            bottom = top - GAP.dp
        }
        invalidate()
    }

    // An answer's lines from the top of [frame], at its leading side, in paragraphs whose last line
    // is shorter
    private fun addAnswerLines(frame: RectF) {
        val lineHeight = ANSWER_LINE_HEIGHT.dp.toFloat()
        val pitch = ANSWER_LINE_PITCH.dp.toFloat()
        val lineOffset = (pitch - lineHeight) / 2
        var y = frame.top
        var lineIndex = 0
        while (y + lineOffset + lineHeight <= frame.bottom) {
            val fraction = ANSWER_LINE_WIDTHS[lineIndex % ANSWER_LINE_WIDTHS.size]
            val lineWidth = (frame.width() * fraction).roundToInt()
            val left = if (LocaleController.isRTL) frame.right - lineWidth else frame.left
            val line = RectF(left, y + lineOffset, left + lineWidth, y + lineOffset + lineHeight)
            shapes.addRoundRect(line, lineHeight / 2, lineHeight / 2, Path.Direction.CW)
            answerShapes.addRoundRect(line, lineHeight / 2, lineHeight / 2, Path.Direction.CW)
            lineIndex++
            y += pitch
            if (lineIndex % ANSWER_LINE_WIDTHS.size == 0) y += ANSWER_PARAGRAPH_SPACING.dp
        }
    }

    // The posts from the padding's top with the feed's insets: the avatar at the leading side, the
    // lines beside it, a picture in every other post, and Discuss under them
    private fun buildPosts(width: Int, height: Int) {
        val textStart =
            (AgentNewsStreamMetrics.LEADING_INSET + AgentNewsStreamMetrics.TEXT_START).dp
        val textWidth = width - textStart - AgentNewsStreamMetrics.TRAILING_INSET.dp
        if (textWidth <= 0) return
        val isRtl = LocaleController.isRTL
        val lineHeight = POST_LINE_HEIGHT.dp.toFloat()
        val pitch = POST_LINE_PITCH.dp.toFloat()
        val lineOffset = (pitch - lineHeight) / 2
        fun place(rect: RectF): RectF {
            if (isRtl) rect.set(width - rect.right, rect.top, width - rect.left, rect.bottom)
            return rect
        }
        fun addLine(top: Float, widthFraction: Float) {
            val rect = place(
                RectF(
                    textStart.toFloat(),
                    top,
                    textStart + (textWidth * widthFraction).roundToInt().toFloat(),
                    top + lineHeight
                )
            )
            shapes.addRoundRect(rect, lineHeight / 2, lineHeight / 2, Path.Direction.CW)
        }
        var y = paddingTop.toFloat()
        var index = 0
        while (y < height) {
            val top = y + AgentNewsStreamMetrics.TOP_INSET.dp
            val avatarSize = AgentNewsStreamMetrics.AVATAR.dp.toFloat()
            val avatarStart = AgentNewsStreamMetrics.LEADING_INSET.dp.toFloat()
            val avatar = place(RectF(avatarStart, top, avatarStart + avatarSize, top + avatarSize))
            shapes.addOval(avatar, Path.Direction.CW)
            var lineY = top
            for (fraction in POST_HEADLINE_WIDTHS) {
                addLine(lineY + lineOffset, fraction)
                lineY += pitch
            }
            lineY += POST_HEADLINE_BODY_SPACING.dp
            for (fraction in POST_BODY_WIDTHS) {
                addLine(lineY + lineOffset, fraction)
                lineY += pitch
            }
            if (index % 2 == 0) {
                val pictureTop = lineY + AgentNewsStreamMetrics.PICTURE_SPACING.dp
                val picture = place(
                    RectF(
                        textStart.toFloat(),
                        pictureTop,
                        (textStart + textWidth).toFloat(),
                        pictureTop + (textWidth * AgentNewsStreamMetrics.PICTURE_ASPECT_RATIO)
                            .roundToInt()
                    )
                )
                val radius = AgentNewsStreamMetrics.PICTURE_CORNER_RADIUS.dp.toFloat()
                shapes.addRoundRect(picture, radius, radius, Path.Direction.CW)
                lineY = picture.bottom
            }
            val pillTop = lineY + AgentNewsStreamMetrics.PICTURE_SPACING.dp
            val pill = place(
                RectF(
                    textStart.toFloat(),
                    pillTop,
                    (textStart + POST_PILL_WIDTH.dp).toFloat(),
                    pillTop + POST_PILL_HEIGHT.dp
                )
            )
            val pillRadius = POST_PILL_HEIGHT.dp / 2f
            shapes.addRoundRect(pill, pillRadius, pillRadius, Path.Direction.CW)
            val postBottom = pill.bottom + AgentNewsStreamMetrics.TOP_INSET.dp
            placeholders.add(Placeholder(RectF(0f, y, width.toFloat(), postBottom), false))
            y = postBottom
            index++
        }
        invalidate()
    }

    private companion object {
        // The posts' lines, as tall as a line's capitals and as far apart as the text's lines
        const val POST_LINE_HEIGHT = 12
        const val POST_LINE_PITCH = 20

        // As far as a post's paragraphs are apart: the empty line between them and the room of
        // about 3 dp under the lines on either side of it
        const val POST_HEADLINE_BODY_SPACING = AgentNewsStreamMetrics.PARAGRAPH_GAP + 2 * 3

        val POST_HEADLINE_WIDTHS = floatArrayOf(0.92f, 0.56f)
        val POST_BODY_WIDTHS = floatArrayOf(1f, 0.96f, 0.64f)
        const val POST_PILL_WIDTH = 96
        const val POST_PILL_HEIGHT = 32
        const val NANOS_PER_MS = 1_000_000f
        const val SHIMMER_PERIOD_MS = 1600f
        const val SHIMMER_BAND = 280
        const val LIGHT_PEAK = 0.7f
        const val DARK_PEAK = 0.14f
        const val SIDE_INSET = 10
        const val BUBBLE_EDGE_INSET = 10f
        const val GAP = 12

        // An answer's text between the sides' margins, its lines as tall as a line's capitals and
        // as far apart as its text's lines
        const val ANSWER_TEXT_INSET = 16
        const val ANSWER_LINE_HEIGHT = 12
        const val ANSWER_LINE_PITCH = 22
        const val ANSWER_PARAGRAPH_SPACING = 10
        val ANSWER_LINE_WIDTHS = floatArrayOf(1f, 0.94f, 0.98f, 0.66f)

        // The Agent's answers run several paragraphs and the user's questions a line or two, so the Agent's bubbles
        // are tall and wide and the user's short and narrow
        val WIDTH_FRACTIONS = floatArrayOf(
            0.86f,
            0.56f,
            0.92f,
            0.44f,
            0.80f,
            0.60f,
            0.86f,
            0.48f
        )
        val HEIGHTS = intArrayOf(248, 56, 216, 40, 264, 56, 232, 40)
    }
}
