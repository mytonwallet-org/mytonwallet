package io.mywallet.app_air.uiagent.viewControllers.agent.cells

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.text.TextUtils
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.core.content.ContextCompat
import androidx.core.view.isVisible
import io.mywallet.app_air.icons.R as IconsR
import io.mywallet.app_air.uiagent.agentV2.AGENT_LOGS_REQUESTED
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentAnswerFeedback
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentLogsRequestState
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentMessage
import io.mywallet.app_air.uiagent.viewControllers.agent.agentIncomingBubbleColor
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color

// In dp, as `AgentDateHeaderCell` stands
private const val LINE_TOP = 8f
private const val LINE_BOTTOM = 8f
private const val LINE_SIDE = 40f

private const val TEXT_SIZE = 14f
private const val LINE_HEIGHT = 20f

// The card of a request for logs: as wide as a bubble at most, its text 14 dp inside, its button under the text
private const val CARD_SIDE = 24f
private const val CARD_MAX_WIDTH = 340
private const val CARD_RADIUS = 18f
private const val CARD_PADDING = 14
private const val CARD_TITLE_SIZE = 16f
private const val CARD_TITLE_LINE_HEIGHT = 21f
private const val CARD_TEXT_GAP = 4
private const val CARD_BUTTON_GAP = 12
private const val BUTTON_TEXT_SIZE = 16f
private const val BUTTON_LINE_HEIGHT = 20f
private const val BUTTON_RADIUS = 10f
private const val BUTTON_FILL_ALPHA = 0x1A
private const val BUTTON_RIPPLE_ALPHA = 0x33
private const val DISABLED_BUTTON_ALPHA = 0.5f

// The rating of a closed request: a card under its line, its question over a thumb up and a thumb down
private const val RATING_GAP = 4f
private const val RATING_PADDING = 12
private const val RATING_TITLE_SIZE = 15f
private const val RATING_BUTTONS_GAP = 8
private const val RATING_BUTTON_WIDTH = 44
private const val RATING_BUTTON_HEIGHT = 36
private const val RATING_ICON_PADDING = 7

/**
 * A line in the middle of the chat about its handover to support, as a date line looks: the text in the day's weight
 * and the text's own colour. Support's request for the app's logs is a card instead, which offers to share them.
 */
@SuppressLint("ViewConstructor")
internal class AgentSupportEventCell(context: Context) :
    WCell(context, LayoutParams(MATCH_PARENT, WRAP_CONTENT)),
    WThemedView {
    private val textLabel = WLabel(context).apply {
        id = generateViewId()
        setStyle(TEXT_SIZE, WFont.Medium)
        setLineHeight(LINE_HEIGHT)
        isSingleLine = false
        maxLines = TEXT_MAX_LINES
        ellipsize = TextUtils.TruncateAt.END
        textAlignment = TEXT_ALIGNMENT_CENTER
    }

    private val cardTitle = WLabel(context).apply {
        id = generateViewId()
        setStyle(CARD_TITLE_SIZE, WFont.Medium)
        setLineHeight(CARD_TITLE_LINE_HEIGHT)
        isSingleLine = false
    }
    private val cardText = WLabel(context).apply {
        id = generateViewId()
        setStyle(TEXT_SIZE)
        setLineHeight(LINE_HEIGHT)
        isSingleLine = false
        text = LocaleController.getString("\$agent_support_logs_explanation")
    }
    private val shareButton = WLabel(context).apply {
        id = UIComponentsR.id.agent_logs_share
        setStyle(BUTTON_TEXT_SIZE, WFont.Medium)
        setLineHeight(BUTTON_LINE_HEIGHT)
        gravity = Gravity.CENTER
        setPadding(16.dp, 10.dp, 16.dp, 10.dp)
        text = LocaleController.getString("\$agent_support_logs_share")
        isClickable = true
        isFocusable = true
        setOnClickListener { if (isEnabled) onShareLogs?.invoke() }
    }
    private val card = LinearLayout(context).apply {
        id = generateViewId()
        orientation = LinearLayout.VERTICAL
        setPadding(CARD_PADDING.dp, CARD_PADDING.dp, CARD_PADDING.dp, CARD_PADDING.dp)
        addView(cardTitle, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        addView(
            cardText,
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                topMargin = CARD_TEXT_GAP.dp
            }
        )
        addView(
            shareButton,
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                topMargin = CARD_BUTTON_GAP.dp
            }
        )
    }

    private val ratingTitle = WLabel(context).apply {
        id = generateViewId()
        setStyle(RATING_TITLE_SIZE, WFont.Medium)
        setLineHeight(LINE_HEIGHT)
        isSingleLine = false
        textAlignment = TEXT_ALIGNMENT_CENTER
    }
    private val likeButton = createRatingButton(AgentAnswerFeedback.LIKE)
    private val dislikeButton = createRatingButton(AgentAnswerFeedback.DISLIKE)
    private val ratingCard = LinearLayout(context).apply {
        id = generateViewId()
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        setPadding(RATING_PADDING.dp, RATING_PADDING.dp, RATING_PADDING.dp, RATING_PADDING.dp)
        addView(ratingTitle, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        addView(
            LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                addView(
                    likeButton,
                    LinearLayout.LayoutParams(RATING_BUTTON_WIDTH.dp, RATING_BUTTON_HEIGHT.dp)
                )
                addView(
                    dislikeButton,
                    LinearLayout.LayoutParams(
                        RATING_BUTTON_WIDTH.dp,
                        RATING_BUTTON_HEIGHT.dp
                    ).apply {
                        marginStart = RATING_BUTTONS_GAP.dp
                    }
                )
            },
            LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                topMargin = RATING_BUTTONS_GAP.dp
            }
        )
    }

    private var onShareLogs: (() -> Unit)? = null
    private var rating: AgentAnswerFeedback? = null
    private var onRate: ((AgentAnswerFeedback) -> Unit)? = null

    /** The message this cell shows */
    var messageId: String? = null
        private set

    init {
        addView(textLabel, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(card, LayoutParams(0, WRAP_CONTENT))
        addView(ratingCard, LayoutParams(0, WRAP_CONTENT))
        ratingCard.isVisible = false
        setConstraints {
            constrainedWidth(textLabel.id, true)
            toTop(textLabel, LINE_TOP)
            toBottom(textLabel, LINE_BOTTOM)
            toCenterX(textLabel, LINE_SIDE)
            // The line stays at the top while the rating under it makes the cell taller
            setVerticalBias(textLabel.id, 0f)
            constrainMaxWidth(ratingCard.id, CARD_MAX_WIDTH.dp)
            topToBottom(ratingCard, textLabel, RATING_GAP)
            toBottom(ratingCard, LINE_BOTTOM)
            toCenterX(ratingCard, CARD_SIDE)
            constrainMaxWidth(card.id, CARD_MAX_WIDTH.dp)
            toTop(card, LINE_TOP)
            toBottom(card, LINE_BOTTOM)
            toCenterX(card, CARD_SIDE)
        }
        updateTheme()
    }

    /**
     * Shows [message]; a request for logs shows its card, which offers to share them as [logsRequestState] tells,
     * through [onShareLogs]. The closing of a request asks for its rating under its line while [onRate] is given.
     */
    fun configure(
        message: AgentMessage,
        logsRequestState: AgentLogsRequestState = AgentLogsRequestState.HIDDEN,
        onShareLogs: (() -> Unit)? = null,
        rating: AgentAnswerFeedback? = null,
        onRate: ((AgentAnswerFeedback) -> Unit)? = null
    ) {
        messageId = message.id
        val isLogsRequest = message.supportEvent?.code == AGENT_LOGS_REQUESTED
        textLabel.isVisible = !isLogsRequest
        card.isVisible = isLogsRequest
        this.onRate = onRate
        ratingCard.isVisible = onRate != null && !isLogsRequest
        setRating(rating)
        if (isLogsRequest) {
            cardTitle.text = message.text
            setLogsRequestState(logsRequestState)
            this.onShareLogs = onShareLogs
        } else {
            textLabel.text = message.text
            this.onShareLogs = null
        }
    }

    /** Hides the button once the logs are shared, and keeps it from a second tap while they are on their way */
    fun setLogsRequestState(state: AgentLogsRequestState) {
        shareButton.isVisible = state != AgentLogsRequestState.HIDDEN
        shareButton.text = LocaleController.getString(
            if (state ==
                AgentLogsRequestState.SHARED
            ) {
                "\$agent_support_logs_shared"
            } else {
                "\$agent_support_logs_share"
            }
        )
        shareButton.isEnabled = state == AgentLogsRequestState.SHAREABLE
        shareButton.alpha = if (shareButton.isEnabled) 1f else DISABLED_BUTTON_ALPHA
    }

    private fun setRating(value: AgentAnswerFeedback?) {
        rating = value
        ratingTitle.text = LocaleController.getString(
            if (value == null) "\$agent_support_rating_title" else "\$agent_support_rating_thanks"
        )
        updateRatingButtons()
    }

    private fun createRatingButton(value: AgentAnswerFeedback) = ImageView(context).apply {
        id = generateViewId()
        setImageDrawable(
            ContextCompat.getDrawable(
                context,
                if (value == AgentAnswerFeedback.LIKE) {
                    IconsR.drawable.ic_thumb_up_filled_30
                } else {
                    IconsR.drawable.ic_thumb_down_filled_30
                }
            )
        )
        scaleType = ImageView.ScaleType.FIT_CENTER
        setPadding(
            RATING_ICON_PADDING.dp,
            RATING_ICON_PADDING.dp,
            RATING_ICON_PADDING.dp,
            RATING_ICON_PADDING.dp
        )
        contentDescription = LocaleController.getString(
            if (value == AgentAnswerFeedback.LIKE) "Like" else "Dislike"
        )
        isClickable = true
        isFocusable = true
        setOnClickListener { onRate?.invoke(value) }
    }

    private fun updateRatingButtons() {
        val accentColor = WColor.Tint.color
        listOf(likeButton to AgentAnswerFeedback.LIKE, dislikeButton to AgentAnswerFeedback.DISLIKE)
            .forEach { (button, value) ->
                val isSelected = rating == value
                button.isSelected = isSelected
                button.setColorFilter(if (isSelected) accentColor else WColor.SecondaryText.color)
                button.background = WRippleDrawable.create(BUTTON_RADIUS.dp).apply {
                    backgroundColor = if (isSelected) {
                        (accentColor and 0x00FFFFFF) or (BUTTON_FILL_ALPHA shl 24)
                    } else {
                        WColor.SecondaryBackground.color
                    }
                    rippleColor = (accentColor and 0x00FFFFFF) or (BUTTON_RIPPLE_ALPHA shl 24)
                }
            }
    }

    override fun updateTheme() {
        // The line reads in the dates' secondary text colour
        textLabel.setTextColor(WColor.SecondaryText.color)
        ratingCard.background = GradientDrawable().apply {
            cornerRadius = CARD_RADIUS.dp
            setColor(agentIncomingBubbleColor)
        }
        ratingTitle.setTextColor(WColor.PrimaryText.color)
        updateRatingButtons()
        card.background = GradientDrawable().apply {
            cornerRadius = CARD_RADIUS.dp
            setColor(agentIncomingBubbleColor)
        }
        cardTitle.setTextColor(WColor.PrimaryText.color)
        cardText.setTextColor(WColor.SecondaryText.color)
        val accentColor = WColor.Tint.color
        shareButton.setTextColor(accentColor)
        shareButton.background = WRippleDrawable.create(BUTTON_RADIUS.dp).apply {
            backgroundColor = (accentColor and 0x00FFFFFF) or (BUTTON_FILL_ALPHA shl 24)
            rippleColor = (accentColor and 0x00FFFFFF) or (BUTTON_RIPPLE_ALPHA shl 24)
        }
    }

    private companion object {
        const val TEXT_MAX_LINES = 4
    }
}
