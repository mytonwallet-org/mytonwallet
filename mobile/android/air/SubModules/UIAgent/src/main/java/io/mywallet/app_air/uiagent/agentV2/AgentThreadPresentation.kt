package io.mywallet.app_air.uiagent.agentV2

import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNewsChatRequest
import io.mywallet.app_air.uiagent.viewControllers.threadList.AgentThreadDateFormatting
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadDigestCard
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadListItem
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadSummary
import java.util.Date

private const val DIGEST_DISCUSSION_ICON = "🗓"

internal data class AgentChatHeader(val title: String, val icon: String?)

internal data class AgentThreadListTexts(val title: String, val preview: String?)

/**
 * Whether the user has written in the thread, by the SDK's `getIsAgentV2ThreadStarted`: a news or digest discussion
 * holds its post alone, one message, until then. The chat list leaves such discussions out, and Discuss offers to discuss them.
 */
internal fun isAgentV2ThreadStarted(thread: AgentV2ThreadSummary): Boolean =
    !thread.hasPost || thread.messageCount > 1

/** A chat with support goes by that name, without its emoji, unless the user named it */
internal fun isAgentSupportChatTitled(
    thread: AgentV2ThreadSummary,
    hasSupport: Boolean = false
): Boolean = (hasSupport || thread.support != null) && thread.hasCustomTitle != true

/** The title the chat has, or the support chat's name; null without either */
internal fun getAgentThreadOwnTitle(
    thread: AgentV2ThreadSummary,
    hasSupport: Boolean = false
): String? = if (isAgentSupportChatTitled(thread, hasSupport)) {
    LocaleController.getString("\$agent_support_chat_title")
} else {
    thread.title?.takeIf { it.isNotBlank() }
}

internal fun resolveAgentChatHeader(
    thread: AgentV2ThreadSummary?,
    firstMessage: String?,
    news: AgentNewsChatRequest?,
    digestId: String?,
    digestPreview: AgentV2ThreadDigestCard?,
    isDeferredDiscussion: Boolean,
    newChatTitle: String,
    hasSupport: Boolean = false,
    formatDigestTitle: (String) -> String?
): AgentChatHeader {
    val digestTitle = (thread?.digest ?: digestPreview)?.let {
        formatDigestTitle(it.windowEnd)
    }
    val headline = news?.headline
    val discussionNaming = news?.discussionNaming
    val isSupportTitled = thread != null && isAgentSupportChatTitled(thread, hasSupport)
    val title = if (thread != null && (thread.digest != null || isSupportTitled)) {
        resolveAgentThreadTitle(thread, firstMessage, newChatTitle, hasSupport) { digestTitle }
    } else if (thread?.title.isNullOrBlank() && digestTitle != null) {
        digestTitle
    } else if (thread == null && isDeferredDiscussion && discussionNaming != null) {
        discussionNaming.title
    } else if (!headline.isNullOrBlank() && thread?.title.isNullOrBlank()) {
        headline
    } else {
        thread?.let {
            resolveAgentThreadTitle(it, firstMessage, newChatTitle, hasSupport) { digestTitle }
        } ?: firstMessage.orEmpty()
    }
    val icon = when {
        isSupportTitled -> null
        thread != null -> thread.icon
        digestId != null -> DIGEST_DISCUSSION_ICON
        else -> discussionNaming?.icon ?: news?.icon
    }?.trim()?.takeIf { it.isNotEmpty() }
    return AgentChatHeader(title, icon)
}

internal fun resolveAgentThreadListTexts(
    item: AgentV2ThreadListItem,
    newChatTitle: String,
    formatDigestTitle: (String) -> String?
): AgentThreadListTexts {
    val thread = item.thread
    val title = getAgentThreadOwnTitle(thread)
        ?: thread.digest?.windowEnd?.let(formatDigestTitle)
    val preview = item.preview?.takeIf { it.isNotBlank() }
    return AgentThreadListTexts(
        title = title ?: preview ?: newChatTitle,
        preview = preview.takeIf { title != null }
    )
}

fun resolveAgentThreadTitle(
    thread: AgentV2ThreadSummary,
    firstMessage: String? = null,
    newChatTitle: String = LocaleController.getString("New Chat"),
    hasSupport: Boolean = false
): String = resolveAgentThreadTitle(
    thread,
    firstMessage,
    newChatTitle,
    hasSupport
) { thread.digest?.windowEnd?.let(::formatAgentDigestDiscussionTitle) }

private fun resolveAgentThreadTitle(
    thread: AgentV2ThreadSummary,
    firstMessage: String?,
    newChatTitle: String,
    hasSupport: Boolean,
    getDigestTitle: () -> String?
): String = getAgentThreadOwnTitle(thread, hasSupport)
    ?: getDigestTitle()
    ?: firstMessage?.trim()?.takeIf { it.isNotEmpty() }
    ?: newChatTitle

internal fun formatAgentDigestDiscussionTitle(windowEnd: String): String? {
    val date = parseAgentV2Timestamp(windowEnd) ?: return null
    val day = AgentThreadDateFormatting.formatDayText(
        date,
        Date(),
        LocaleController.activeLanguage.langCode
    )
    return LocaleController.getString("\$agent_digest_discussion_title").replace("%date%", day)
}

internal val AgentV2ThreadSummary.hasPost: Boolean
    get() = news != null || digest != null
