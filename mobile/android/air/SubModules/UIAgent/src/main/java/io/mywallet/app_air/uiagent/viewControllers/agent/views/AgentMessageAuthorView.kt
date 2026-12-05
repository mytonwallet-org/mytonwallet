package io.mywallet.app_air.uiagent.viewControllers.agent.views

import android.annotation.SuppressLint
import android.content.Context
import android.text.TextUtils
import android.view.Gravity
import io.mywallet.app_air.uiagent.viewControllers.agent.agentNameColor
import io.mywallet.app_air.uiagent.viewControllers.agent.getAgentChatPersonNameColor
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2OperatorAuthor

// In dp, Telegram's: the name 8 under the bubble's top on a 17 line, and the text 2 under it
internal const val AGENT_MESSAGE_AUTHOR_TOP = 8
private const val NAME_HEIGHT = 17

/** How far under the bubble's top the text starts under the author, in dp */
internal const val AGENT_MESSAGE_AUTHOR_TEXT_TOP = AGENT_MESSAGE_AUTHOR_TOP + NAME_HEIGHT + 2

/**
 * The head of an answer's bubble once an operator has joined the chat, as Telegram names a member at the start of their
 * messages in a group: the operator's name in their avatar's color, or the agent's in its blue, so that the user tells
 * the two apart. The operator's avatar stands beside their messages instead, as [AgentOperatorAvatarsLayer] places it.
 */
@SuppressLint("ViewConstructor")
internal class AgentMessageAuthorView(context: Context) : WLabel(context) {
    private var operator: AgentV2OperatorAuthor? = null

    init {
        id = generateViewId()
        // Telegram's name: medium, 14 by the 17 text
        setStyle(14f, WFont.Medium)
        isSingleLine = true
        ellipsize = TextUtils.TruncateAt.END
        includeFontPadding = false
        gravity = Gravity.CENTER_VERTICAL or Gravity.START
        height = NAME_HEIGHT.dp
    }

    /** Names the [operator] who wrote the answer; without one, the answer is the agent's */
    fun configure(operator: AgentV2OperatorAuthor?) {
        this.operator = operator
        text = operator?.name ?: LocaleController.getString("Agent")
        updateTheme()
    }

    override fun updateTheme() {
        setTextColor(operator?.let { getAgentChatPersonNameColor(it.name) } ?: agentNameColor)
    }
}
