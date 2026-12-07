package io.mywallet.app_air.uiagent.viewControllers.agent

import io.mywallet.app_air.walletbasecontext.theme.ThemeManager
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.WColorGradients
import io.mywallet.app_air.walletbasecontext.theme.color

/**
 * The chat's background. Cards and placeholders stand out from it as on iOS: lighter in the dark
 * theme, where the chat takes the darker secondary background, and darker in the light one.
 */
internal val agentChatBackgroundColor: Int
    get() = if (ThemeManager.isDark) WColor.SecondaryBackground.color else WColor.Background.color

/** The fill of an operator's bubbles, cards and placeholders, the other color of the chat's pair */
internal val agentIncomingBubbleColor: Int
    get() = if (ThemeManager.isDark) WColor.Background.color else WColor.SecondaryBackground.color

/** The plate of a line about support in the chat */
internal val agentSupportPlateColor: Int
    get() = withAlpha(WColor.SecondaryText.color, SUPPORT_PLATE_ALPHA)

// The avatars' blue, which the agent's name always takes and no other avatar in its chats does
private const val AGENT_AVATAR_GRADIENT_INDEX = 4

/**
 * The avatar gradient of a person in the agent's chats, as a support operator, while their photo is missing: one of the
 * avatars' other gradients by the sum of the name's code points, the same as on iOS and the web
 */
internal fun getAgentChatPersonGradient(name: String): IntArray =
    WColorGradients[getAgentChatPersonGradientIndex(name)]

// Telegram's name colors, each of the avatars' gradient at its place: a name in a bubble takes its avatar's
private val AGENT_NAME_COLORS = intArrayOf(
    0xFFCC5049.toInt(),
    0xFFD67722.toInt(),
    0xFF40A920.toInt(),
    0xFF309EBA.toInt(),
    0xFF368AD1.toInt(),
    0xFF955CDB.toInt(),
    0xFFC7508B.toInt()
)

/** The agent's name in a bubble, in the avatars' blue */
internal val agentNameColor: Int
    get() = AGENT_NAME_COLORS[AGENT_AVATAR_GRADIENT_INDEX]

/** The name of a person in the agent's chats in a bubble, in the color of their avatar */
internal fun getAgentChatPersonNameColor(name: String): Int =
    AGENT_NAME_COLORS[getAgentChatPersonGradientIndex(name)]

private fun getAgentChatPersonGradientIndex(name: String): Int {
    val indexes = WColorGradients.indices.filter { it != AGENT_AVATAR_GRADIENT_INDEX }
    return indexes[name.codePoints().sum() % indexes.size]
}

/**
 * The reaction cloud: the message menu's own colour in the light theme, and in the dark one, where the menu's colour is
 * the answer's and shadows hardly show, a grey lighter than the answer it rides over
 */
internal val agentReactionFillColor: Int
    get() = if (ThemeManager.isDark) WColor.TrinaryBackground.color else WColor.Background.color

/** The circle behind an answer's reaction in the cloud: one neutral shade over the cloud for every reaction */
internal val agentReactionSelectionColor: Int
    get() = if (ThemeManager.isDark) {
        withAlpha(WHITE, REACTION_SELECTION_DARK_ALPHA)
    } else {
        withAlpha(BLACK, REACTION_SELECTION_LIGHT_ALPHA)
    }

/** Code in answers takes the accent, the color links take */
internal val agentCodeColor: Int
    get() = WColor.Tint.color

/** A table's header row over the bubble: darker by black in the light theme and lighter by white in the dark one */
internal val agentTableHeaderColor: Int
    get() = makeAgentTableColors(ThemeManager.isDark).header

/** The lines around and between a table's cells, over the bubble */
internal val agentTableBorderColor: Int
    get() = makeAgentTableColors(ThemeManager.isDark).border

internal data class AgentTableColors(val header: Int, val border: Int)

/** Telegram's grey table over an incoming bubble, as shades of black in the light theme and of white in the dark one */
internal fun makeAgentTableColors(isDark: Boolean): AgentTableColors {
    val shade = if (isDark) WHITE else BLACK
    return AgentTableColors(
        header = withAlpha(shade, TABLE_HEADER_ALPHA),
        border = withAlpha(shade, TABLE_BORDER_ALPHA)
    )
}

/** A code block's colors for the [accent] in the light or the dark theme, as Telegram draws its blue ones */
internal data class AgentCodeBlockColors(
    val background: Int,
    val bar: Int,
    val header: Int,
    val title: Int,
    val copyIcon: Int,
    val code: Int
) {
    companion object {
        fun make(accent: Int, isDark: Boolean) = AgentCodeBlockColors(
            background = if (isDark) {
                withAlpha(BLACK, CODE_DARK_BACKGROUND_ALPHA)
            } else {
                withAlpha(accent, CODE_BACKGROUND_ALPHA)
            },
            bar = withAlpha(accent, CODE_BAR_ALPHA),
            header = withAlpha(accent, CODE_HEADER_ALPHA),
            title = accent,
            copyIcon = withAlpha(accent, CODE_COPY_ICON_ALPHA),
            code = accent
        )
    }
}

private fun withAlpha(color: Int, alpha: Int): Int = (color and 0x00FFFFFF) or (alpha shl 24)

private const val BLACK = 0xFF000000.toInt()
private const val WHITE = 0xFFFFFFFF.toInt()

// About 12 % of 255
private const val SUPPORT_PLATE_ALPHA = 31

// About 5 % and 12 % of 255
private const val TABLE_HEADER_ALPHA = 13
private const val TABLE_BORDER_ALPHA = 31

// About 8 % and 12 % of 255
private const val REACTION_SELECTION_LIGHT_ALPHA = 20
private const val REACTION_SELECTION_DARK_ALPHA = 31

// 12 %, 75 %, 90 %, 30 % and 60 % of 255
private const val CODE_BACKGROUND_ALPHA = 31
private const val CODE_DARK_BACKGROUND_ALPHA = 191
private const val CODE_BAR_ALPHA = 230
private const val CODE_HEADER_ALPHA = 77
private const val CODE_COPY_ICON_ALPHA = 153
