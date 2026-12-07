package io.mywallet.app_air.uiagent.viewControllers.agent.views

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.FrameLayout
import androidx.core.view.isVisible
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.AgentMessageCell
import io.mywallet.app_air.uiagent.viewControllers.agent.getAgentChatPersonGradient
import io.mywallet.app_air.uicomponents.commonViews.generateAbbreviation
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.image.Content
import io.mywallet.app_air.uicomponents.image.WCustomImageView
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2OperatorAuthor

// In dp, Telegram's `chatMessageAvatarHeaderSize` and `chatMessageAvatarHeaderInset`
internal const val AGENT_OPERATOR_AVATAR_SIZE = 34
private const val AVATAR_INSET = 7

/**
 * How much further from the side an operator's bubbles stand, past their avatar: with the 10 dp the tails keep from the
 * side, a tail's tip stands 4 dp from the avatar, as on the web
 */
internal const val AGENT_OPERATOR_AVATAR_COLUMN = AVATAR_INSET + AGENT_OPERATOR_AVATAR_SIZE + 4 - 10

/**
 * An operator's message in its cell, for their avatar beside it: its run's ends, its bubble's edges in px, and how far
 * it has faded in as it comes
 */
internal class AgentOperatorAvatarPlace(
    val author: AgentV2OperatorAuthor,
    val isRunStart: Boolean,
    val isRunEnd: Boolean,
    val bubbleTop: Int,
    val bubbleBottom: Int,
    val alpha: Float
)

/**
 * The operators' avatars beside their messages, as Telegram's beside a member's in a group, over the chat's list: one
 * for each run of an operator's messages, level with the run's last bubble, kept above the field while the run goes on
 * below it, and never above the run's first bubble. It lies over the list, in its coordinates.
 */
@SuppressLint("ViewConstructor")
internal class AgentOperatorAvatarsLayer(
    context: Context,
    /** The last message of the run of the list's row at `position` */
    private val getRunLastId: (position: Int) -> String?
) : FrameLayout(context) {
    private class Run(var author: AgentV2OperatorAuthor, val left: Float) {
        var firstBubbleTop: Float? = null
        var lastBubbleBottom: Float? = null

        // A new run's avatar fades in with its first message, as on iOS and the web
        var alpha = 1f
    }

    private val avatars = mutableMapOf<String, AgentOperatorAvatarView>()

    init {
        // The chat's container lays it out with a constraint set, which needs every child's id
        id = generateViewId()
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    }

    /** Places the avatars of the runs on [list]'s screen, as the list draws, its rows moving or not */
    fun update(list: RecyclerView) {
        val size = AGENT_OPERATOR_AVATAR_SIZE.dp
        val runs = mutableMapOf<String, Run>()
        for (index in 0 until list.childCount) {
            val child = list.getChildAt(index)
            val place = (child as? AgentMessageCell)?.operatorAvatarPlace ?: continue
            val position = list.getChildAdapterPosition(child)
            if (position == RecyclerView.NO_POSITION) continue
            val lastId = getRunLastId(position) ?: continue
            val top = child.top + child.translationY
            val run = runs.getOrPut(lastId) {
                val left = if (list.layoutDirection == View.LAYOUT_DIRECTION_RTL) {
                    child.right - (AVATAR_INSET + AGENT_OPERATOR_AVATAR_SIZE).dp
                } else {
                    child.left + AVATAR_INSET.dp
                }
                Run(place.author, left + child.translationX)
            }
            if (place.isRunStart) {
                run.firstBubbleTop = top + place.bubbleTop
                run.alpha = place.alpha
            }
            if (place.isRunEnd) {
                run.author = place.author
                run.lastBubbleBottom = top + place.bubbleBottom
            }
        }
        val visibleBottom = (list.height - list.paddingBottom).toFloat()
        // The avatars of runs no longer on screen, or that a new message goes on with
        val spareAvatars = avatars.keys.filter { it !in runs }
            .mapNotNull { avatars.remove(it) }
            .toMutableList()
        for ((lastId, run) in runs) {
            val avatar = avatars.getOrPut(lastId) {
                // A run that goes on keeps its operator's avatar, whose photo a new one would load again
                val spare = spareAvatars.find { it.author == run.author }
                if (spare != null) {
                    spareAvatars.remove(spare)
                    spare
                } else {
                    // From the left edge in RTL too, as `translationX` is the run's absolute left
                    AgentOperatorAvatarView(context).also {
                        addView(it, LayoutParams(size, size, Gravity.TOP or Gravity.LEFT))
                    }
                }
            }
            avatar.configure(run.author)
            val bottom = minOf(run.lastBubbleBottom ?: Float.MAX_VALUE, visibleBottom)
            avatar.translationX = run.left
            avatar.translationY = maxOf(run.firstBubbleTop ?: -Float.MAX_VALUE, bottom - size)
            avatar.alpha = run.alpha
        }
        spareAvatars.forEach(::removeView)
    }
}

/** Has [layer] place its avatars each time the list draws, as its rows scroll or move */
internal class AgentOperatorAvatarsDecoration(private val layer: AgentOperatorAvatarsLayer) :
    RecyclerView.ItemDecoration() {
    override fun onDrawOver(c: Canvas, parent: RecyclerView, state: RecyclerView.State) {
        layer.update(parent)
    }
}

/** An operator's avatar: their photo, or their initials on a gradient other than the agent's blue */
@SuppressLint("ViewConstructor")
private class AgentOperatorAvatarView(context: Context) : FrameLayout(context) {
    private val circle = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        orientation = GradientDrawable.Orientation.TOP_BOTTOM
    }

    // In the wallet avatar's font, at Telegram's 16 for this avatar
    private val initialsLabel = WLabel(context).apply {
        setStyle(16f, WFont.Balance)
        gravity = Gravity.CENTER
        isSingleLine = true
        setTextColor(WHITE)
    }

    // Without a photo that loads, the initials show. While the photo loads the avatar shows nothing, so the initials
    // don't flash before it, and the photo fades in as it comes.
    private var failedPhotoUrl: String? = null
    private var photoUrl: String? = null
    private val photo = WCustomImageView(context).apply {
        defaultRounding = Content.Rounding.Round
        onFailure = {
            failedPhotoUrl = photoUrl
            isVisible = false
            setInitialsVisible(true)
        }
    }
    var author: AgentV2OperatorAuthor? = null
        private set

    init {
        background = circle
        addView(initialsLabel, LayoutParams(MATCH_PARENT, MATCH_PARENT))
        addView(photo, LayoutParams(MATCH_PARENT, MATCH_PARENT))
    }

    private fun setInitialsVisible(isVisible: Boolean) {
        background = if (isVisible) circle else null
        initialsLabel.isVisible = isVisible
    }

    fun configure(author: AgentV2OperatorAuthor) {
        if (author == this.author) return
        this.author = author
        circle.colors = getAgentChatPersonGradient(author.name)
        initialsLabel.text = generateAbbreviation(author.name, "")
        val url = author.avatarUrl?.takeIf { it.isNotBlank() }
        photoUrl = url
        when (url) {
            null -> {
                photo.clear()
                photo.isVisible = false
                setInitialsVisible(true)
            }

            failedPhotoUrl -> {
                photo.isVisible = false
                setInitialsVisible(true)
            }

            else -> {
                photo.isVisible = true
                setInitialsVisible(false)
                photo.set(
                    Content(
                        Content.Image.Url(url),
                        rounding = Content.Rounding.Round,
                        placeholder = Content.Placeholder.Color(WColor.Transparent),
                        decodeSize = AGENT_OPERATOR_AVATAR_SIZE.dp
                    )
                )
            }
        }
    }

    private companion object {
        const val WHITE = 0xFFFFFFFF.toInt()
    }
}
