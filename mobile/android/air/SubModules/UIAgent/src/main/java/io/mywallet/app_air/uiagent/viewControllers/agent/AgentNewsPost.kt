package io.mywallet.app_air.uiagent.viewControllers.agent

import io.mywallet.app_air.uiagent.agentV2.parseAgentV2Timestamp
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2FollowUp
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsDigestHeadline
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsFeedItem
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadDigestCard
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadNewsCard
import io.mywallet.app_air.walletcore.pushNotifications.AgentNewsFeedView
import java.util.Date

private const val DIGEST_HEADLINE_BULLET = "• "
internal const val DIGEST_HEADLINE_SEPARATOR = " · "

internal fun agentNewsPostBodyText(news: AgentV2ThreadNewsCard): String? =
    news.body?.takeIf { it.isNotBlank() } ?: news.excerpt?.takeIf { it.isNotBlank() }

/**
 * What a news post shows, at the top of a discussion or as a feed card: a news item's, or a daily digest's, whose text
 * is its title over its headlines, listed as on its card, without a picture or a source.
 */
internal data class AgentNewsPostContent(
    val headline: String,
    val body: String?,
    val imageUrl: String?,
    val sources: List<AgentV2NewsFeedItem.Source>?,
    val publishedAt: String,
    val isDigest: Boolean = false,
    val digestHeadlines: List<AgentV2NewsDigestHeadline> = emptyList(),
    /**
     * The view of the feed whose layout a digest's post takes, as the digest's card shows there: titled in All News,
     * starting with its headlines in Digests
     */
    val digestFeedView: AgentNewsFeedView = AgentNewsFeedView.All,
    val eventId: Int? = null,
    val locale: String? = null
) {
    constructor(news: AgentV2ThreadNewsCard, locale: String? = null) : this(
        headline = news.headline,
        body = agentNewsPostBodyText(news),
        imageUrl = news.imageUrl,
        sources = news.sources,
        publishedAt = news.publishedAt,
        eventId = news.eventId,
        locale = locale
    )

    constructor(
        digest: AgentV2ThreadDigestCard,
        feedView: AgentNewsFeedView = AgentNewsFeedView.All
    ) : this(
        headline = LocaleController.getString("\$agent_digest_title"),
        body = null,
        imageUrl = null,
        sources = null,
        publishedAt = digest.windowEnd,
        isDigest = true,
        digestHeadlines = digest.top,
        digestFeedView = feedView
    )

    /** The digest's headlines one per line, as the post's text is copied */
    val digestText: String?
        get() = digestHeadlines.joinToString("\n") { DIGEST_HEADLINE_BULLET + it.headline }
            .takeIf { it.isNotEmpty() }
}

internal fun AgentNewsChatRequest.newsPostCard() = AgentV2ThreadNewsCard(
    eventId = eventId,
    headline = headline,
    excerpt = excerpt,
    imageUrl = imageUrl,
    publishedAt = publishedAt.orEmpty(),
    body = body,
    sources = sources
)

/**
 * The chat's messages with its post first: the news item's, or a digest's, which stands where a news item's does with
 * the digest's card in place of the news, looking as the card does in [digestFeedView]. A preview of the news shows its
 * post until the thread loads, once it has what the post shows.
 */
internal fun agentNewsPostMessages(
    messages: List<AgentMessage>,
    historyCursor: String?,
    threadNews: AgentV2ThreadNewsCard?,
    request: AgentNewsChatRequest?,
    threadDigest: AgentV2ThreadDigestCard? = null,
    discussionFollowups: List<String>? = null,
    digestFeedView: AgentNewsFeedView = AgentNewsFeedView.All
): List<AgentTimelineItem.Message> {
    val news = threadNews?.let { keepFeedPicture(it, request) } ?: request?.takeIf {
        it.headline.isNotBlank() && it.publishedAt?.let(::parseAgentV2Timestamp) != null
    }?.newsPostCard()
    val digest = threadDigest.takeIf { news == null }
    val content = news?.let { card ->
        AgentNewsPostContent(card, request?.takeIf { it.eventId == card.eventId }?.locale)
    } ?: digest?.let { AgentNewsPostContent(it, digestFeedView) }
    val explicitPost = messages.firstOrNull { it.newsPost }
    if (content == null || (!historyCursor.isNullOrEmpty() && explicitPost == null)) {
        return messages.map { AgentTimelineItem.Message(it) }
    }
    val storedPost = explicitPost ?: threadNews?.let { card ->
        messages.firstOrNull {
            it.role == AgentMessageRole.USER
        }?.takeIf { it.sdkMessageId != null && it.text == card.headline }
    }
    val previewFollowups = if (digest != null) {
        discussionFollowups
    } else {
        request?.discussionNaming?.followups
    }
    val post = AgentMessage(
        id = news?.let { "news-post-${it.eventId}" } ?: "digest-post-${digest!!.id}",
        sdkMessageId = storedPost?.let { it.sdkMessageId ?: it.id },
        role = AgentMessageRole.ASSISTANT,
        text = "**${content.headline}**" +
            ((if (news != null) news.body else content.body)?.let { "\n\n$it" } ?: ""),
        followups = explicitPost?.followups ?: previewFollowups?.takeIf {
            storedPost == null && threadNews == null && request?.threadId == null
        }?.mapIndexed { index, text ->
            AgentV2FollowUp("discussion-preview-$index", "suggested_prompt", text)
        }.orEmpty(),
        date = parseAgentV2Timestamp(content.publishedAt) ?: Date(0),
        newsPost = true
    )
    return listOf(AgentTimelineItem.Message(post, content)) +
        messages.filterNot { it.id == storedPost?.id }.map { AgentTimelineItem.Message(it) }
}

/**
 * The thread's card of the news a chat was opened for from the feed, with the picture the feed showed: decoded already,
 * it stays through the card's flight into the chat and after, instead of loading again when the thread's card names it
 * otherwise or not at all.
 */
private fun keepFeedPicture(
    news: AgentV2ThreadNewsCard,
    request: AgentNewsChatRequest?
): AgentV2ThreadNewsCard {
    if (request == null || request.eventId != news.eventId) return news
    val imageUrl = request.imageUrl?.takeIf { it.isNotBlank() } ?: return news
    return if (imageUrl == news.imageUrl) news else news.copy(imageUrl = imageUrl)
}

internal fun agentNewsAllowsSubmission(
    request: AgentNewsChatRequest?,
    state: AgentVM.State
): Boolean = request == null || state == AgentVM.State.LOADING ||
    state == AgentVM.State.READY || state == AgentVM.State.RUNNING

/** A link follows the discussion's history back to the page that contains its post. */
internal class AgentLinkedNewsOpening(var isPending: Boolean) {
    private var requestedCursor: String? = null
    private var hasRetried = false

    fun onHistoryChanged(model: AgentVM) {
        if (!isPending || !model.hasHydratedMessages || model.isLoadingOlderMessages) return
        val cursor = model.historyCursor
        if (cursor == null) {
            isPending = false
            return
        }
        // A failed page keeps its cursor. Retry once without looping on a persistent error.
        val isRetry = requestedCursor == cursor
        if (isRetry && hasRetried) return
        hasRetried = isRetry
        requestedCursor = cursor
        model.loadOlderMessages()
    }
}

/**
 * The wait for a News post's suggestions. Placeholders stand in for them once they have taken [PLACEHOLDER_DELAY_MS],
 * fading in then, so suggestions that come sooner show without them; after [TIMEOUT_MS] the post shows none. The
 * wait starts when the chat first asks for it, and [cancel] ends it with the chat.
 */
internal class AgentNewsFollowupWait(
    private val postDelayed: (Runnable, Long) -> Unit,
    private val removeCallbacks: (Runnable) -> Unit,
    private val onChange: () -> Unit
) {
    private var timers: List<Runnable>? = null
    private var isLong = false

    var isExpired = false
        private set

    /** Starts the wait, unless it has, and tells whether placeholders stand in for the suggestions by now */
    fun arePlaceholdersDue(): Boolean {
        if (timers == null) start()
        return isLong && !isExpired
    }

    fun cancel() {
        timers?.forEach(removeCallbacks)
    }

    private fun start() {
        val placeholders = Runnable {
            isLong = true
            onChange()
        }
        val expiry = Runnable {
            isExpired = true
            onChange()
        }
        timers = listOf(placeholders, expiry)
        postDelayed(placeholders, PLACEHOLDER_DELAY_MS)
        postDelayed(expiry, TIMEOUT_MS)
    }

    companion object {
        const val PLACEHOLDER_DELAY_MS = 1_000L
        const val TIMEOUT_MS = 25_000L
    }
}
