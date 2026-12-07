package io.mywallet.app_air.uiagent.viewControllers.news

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.PorterDuff
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.core.view.isGone
import androidx.core.view.updateLayoutParams
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentMarkDrawable
import io.mywallet.app_air.uiagent.viewControllers.threadList.AgentThreadAvatarView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsFeedItem
import kotlin.math.roundToInt

/**
 * Discuss on a pill under a feed's post, which opens the post's discussion: the Agent's mark and
 * Discuss in a quiet grey, or the discussion's avatar and Continue Discussion in the accent color
 * once the user has written there. The pill shrinks a little and dims its content while pressed.
 */
@SuppressLint("ViewConstructor")
internal class AgentNewsDiscussStrip(context: Context) :
    FrameLayout(context),
    WThemedView {
    private val pillBackground = GradientDrawable().apply { cornerRadius = PILL_HEIGHT.dp / 2f }
    private val markDrawable = AgentMarkDrawable(WColor.PrimaryText.color)
    private val markView = ImageView(context).apply {
        id = generateViewId()
        setImageDrawable(markDrawable)
        scaleType = ImageView.ScaleType.FIT_CENTER
    }
    private val avatarView = AgentThreadAvatarView(context, AVATAR.dp).apply { isGone = true }
    private val icon = FrameLayout(context).apply {
        id = generateViewId()
        addView(markView, LayoutParams(MARK.dp, MARK.dp, Gravity.CENTER))
        addView(avatarView, LayoutParams(AVATAR.dp, AVATAR.dp, Gravity.CENTER))
    }
    private val label = WLabel(context).apply {
        setStyle(TEXT_SIZE, WFont.Medium)
        setSingleLine()
    }
    private val content = LinearLayout(context).apply {
        id = generateViewId()
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        addView(icon, LinearLayout.LayoutParams(AVATAR.dp, AVATAR.dp))
        addView(
            label,
            LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                marginStart = ICON_SPACING.dp
            }
        )
    }

    /** The pill itself, which takes the taps and which TalkBack reads */
    val button = FrameLayout(context).apply {
        id = generateViewId()
        background = pillBackground
        minimumHeight = PILL_HEIGHT.dp
        setPaddingRelative(
            PADDING_START.dp,
            PADDING_VERTICAL.dp,
            PADDING_END.dp,
            PADDING_VERTICAL.dp
        )
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        isFocusable = true
        isClickable = true
        addView(content, LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.CENTER_VERTICAL))
    }
    private var isContinued = false

    var onClick: (() -> Unit)? = null

    init {
        id = generateViewId()
        addView(button, LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.START))
        button.setOnClickListener { onClick?.invoke() }
        button.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> setPressedLook(true)
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> setPressedLook(false)
            }
            false
        }
        updateTheme()
    }

    fun configure(item: AgentV2NewsFeedItem, isDiscussionStarted: Boolean) {
        val discussion = item.discussion?.takeIf { isDiscussionStarted }
        if (discussion == null) {
            configureDiscuss(item.headline)
            return
        }
        configure(
            LocaleController.getString("\$agent_news_continue_discussion"),
            LocaleController.getString("\$agent_news_continue_discussion_accessibility")
                .replace("%headline%", item.headline),
            discussion
        )
    }

    /** Discuss what [subject] names, with the Agent's mark: a news item's headline, or a digest's title */
    fun configureDiscuss(subject: String) = configure(
        LocaleController.getString("\$agent_news_discuss"),
        "${LocaleController.getString("\$agent_news_discuss")}, $subject",
        discussion = null
    )

    // A discussion the user has written in shows its thread's avatar, the same as in the thread list
    private fun configure(
        title: String,
        contentDescription: String,
        discussion: AgentV2NewsFeedItem.Discussion?
    ) {
        label.text = title
        button.contentDescription = contentDescription
        markView.isGone = discussion != null
        avatarView.isGone = discussion == null
        // The mark is narrower than the avatar, so its slot is too, and the title starts as close to it
        icon.updateLayoutParams<LinearLayout.LayoutParams> {
            width = if (discussion == null) (AVATAR - 2 * MARK_SIDE_TRIM).dp else AVATAR.dp
        }
        discussion?.let { avatarView.configure(it.threadId, it.icon?.takeIf(String::isNotBlank)) }
        isContinued = discussion != null
        updateTheme()
    }

    // The content dims at once under the finger and brightens back, as Telegram's comments button
    // does, and the pill shrinks a little and springs back
    private fun setPressedLook(isPressed: Boolean) {
        content.animate().cancel()
        button.animate().cancel()
        val scale = if (isPressed) PRESSED_SCALE else 1f
        if (isPressed) {
            content.alpha = PRESSED_ALPHA
            button.animate().scaleX(scale).scaleY(scale).setDuration(PRESS_MS).start()
            return
        }
        content.animate().alpha(1f).setDuration(RELEASE_MS).start()
        button.animate().scaleX(scale).scaleY(scale).setDuration(RELEASE_MS).start()
    }

    override fun updateTheme() {
        val tint = WColor.Tint.color
        val contentColor = if (isContinued) {
            tint
        } else {
            WColor.PrimaryText.color.colorWithAlpha(CONTENT_ALPHA)
        }
        pillBackground.setColor(
            when {
                isContinued -> tint.colorWithAlpha(CONTINUED_PILL_ALPHA)
                ThemeManager.isDark -> DARK_PILL_COLOR
                else -> LIGHT_PILL_COLOR
            }
        )
        label.setTextColor(contentColor)
        // In the title's very color, its softness included, rather than over the mark's own color
        markView.setColorFilter(contentColor, PorterDuff.Mode.SRC_IN)
    }

    private companion object {
        const val PILL_HEIGHT = 32
        const val PADDING_START = 10
        const val PADDING_END = 14
        const val PADDING_VERTICAL = 6
        const val AVATAR = 20

        // The Agent's mark, as tall as on iOS, where it is drawn in its 18 pt design box. It is
        // taller than it is wide, so its slot is narrower than the avatar's by this much on each side.
        const val MARK = 14
        const val MARK_SIDE_TRIM = 2
        const val ICON_SPACING = 6
        const val TEXT_SIZE = 14f
        const val PRESSED_SCALE = 0.94f
        const val PRESSED_ALPHA = 0.4f
        const val PRESS_MS = 120L
        const val RELEASE_MS = 200L

        // A quiet shade over the page: white at 8% in the dark theme and black at 5% in the light
        // one
        const val DARK_PILL_COLOR = 0x14FFFFFF
        const val LIGHT_PILL_COLOR = 0x0D000000

        // Out of 255: the content a little softer than the text, and Continue's pill a tint of the
        // accent color
        val CONTENT_ALPHA = (0.75f * 255).roundToInt()
        val CONTINUED_PILL_ALPHA = (0.1f * 255).roundToInt()
    }
}
