package io.mywallet.app_air.uiagent.viewControllers.agent

import android.os.Looper
import io.mywallet.app_air.uiagent.agentV2.AgentActionAvailability
import io.mywallet.app_air.uiagent.agentV2.AgentTextLinks
import io.mywallet.app_air.uiagent.agentV2.AgentV2AuthorityBinding
import io.mywallet.app_air.uiagent.agentV2.AgentV2ChatActivity
import io.mywallet.app_air.uiagent.agentV2.AgentV2Client
import io.mywallet.app_air.uiagent.agentV2.AgentV2HostContextProvider
import io.mywallet.app_air.uiagent.agentV2.AgentV2OperationException
import io.mywallet.app_air.uiagent.agentV2.LiveAgentV2Client
import io.mywallet.app_air.uiagent.agentV2.agentV2ErrorText
import io.mywallet.app_air.uiagent.agentV2.agentV2InputLimitText
import io.mywallet.app_air.uiagent.agentV2.agentV2LoadErrorText
import io.mywallet.app_air.uiagent.agentV2.agentV2QuotaResetAt
import io.mywallet.app_air.uiagent.agentV2.agentV2SemanticText
import io.mywallet.app_air.uiagent.agentV2.buildAgentActionUrl
import io.mywallet.app_air.uiagent.agentV2.getAgentAnalyzingRequestText
import io.mywallet.app_air.uiagent.agentV2.getAgentSupportRequestText
import io.mywallet.app_air.uiagent.agentV2.getAgentV2RunActivityText
import io.mywallet.app_air.uiagent.agentV2.getAgentWritingAnswerText
import io.mywallet.app_air.uiagent.agentV2.hasPost
import io.mywallet.app_air.uiagent.agentV2.hasVisibleFailure
import io.mywallet.app_air.uiagent.agentV2.isAgentV2ThreadStarted
import io.mywallet.app_air.uiagent.agentV2.loadAgentV2StarterHints
import io.mywallet.app_air.uiagent.agentV2.localizedAgentV2Hint
import io.mywallet.app_air.uiagent.agentV2.mapAgentV2Attachment
import io.mywallet.app_air.uiagent.agentV2.mapAgentV2Message
import io.mywallet.app_air.uiagent.agentV2.parseAgentV2Timestamp
import io.mywallet.app_air.uiagent.agentV2.requiresAgentV2ThreadResync
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AGENT_STOPPED_ANSWER_DURATION_MS
import io.mywallet.app_air.uiagent.viewControllers.agent.views.isAgentStoppedAnswerAnimated
import io.mywallet.app_air.uiagent.viewControllers.threadList.AgentThreadReadState
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcontext.DeeplinkOpenSource
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.api.loadExploreSites
import io.mywallet.app_air.walletcore.models.MExploreSite
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2Action
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2Availability
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2CachedMessages
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2EntryPoint
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2FollowUp
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2FollowUpReference
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2PersistedMessage
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ResolvedAction
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2RunResult
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportRequestSource
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadHydration
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadListItem
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadSummary
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2TranscriptionRequest
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2Update
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2UserQuota
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.AgentSupportEntryPoint
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import java.util.Date
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.math.max
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine

private const val CAPACITY_EXHAUSTED = "capacity_exhausted"

class AgentVM internal constructor(
    initialScrollPosition: ScrollPosition? = null,
    private val client: AgentV2Client = LiveAgentV2Client(),
    initialThread: AgentV2ThreadSummary,
    initialMessages: List<AgentMessage> = emptyList(),
    private var initialOpeningEntryPoint: AgentV2EntryPoint? = null,
    private val canShowCachedMessages: Boolean = false,
    private val cachedHistories: AgentCachedHistories = AgentSession.cachedHistories,
    private val scope: CoroutineScope,
    contextProvider: AgentV2HostContextProvider? = null,
    private val now: () -> Long = System::currentTimeMillis,
    // How long the row of an answer stopped before it showed stays, with the top stopping, before it goes
    private val stoppedAnswerDurationMs: () -> Long = { 0L },
    private val waitForSupportPoll: suspend (intervalMs: Long) -> Unit = { delay(it) },
    initialOpeningFollowupText: String? = null,
    initialOpeningAuthority: AgentV2AuthorityBinding? = null
) : WalletCore.UpdatesObserver,
    WalletCore.EventObserver {
    internal constructor(
        initialScrollPosition: ScrollPosition? = null,
        client: AgentV2Client = LiveAgentV2Client(),
        initialThread: AgentV2ThreadSummary,
        initialMessages: List<AgentMessage> = emptyList(),
        initialOpeningEntryPoint: AgentV2EntryPoint? = null,
        canShowCachedMessages: Boolean = false,
        initialOpeningFollowupText: String? = null,
        initialOpeningAuthority: AgentV2AuthorityBinding? = null
    ) : this(
        initialScrollPosition,
        client,
        initialThread,
        initialMessages,
        initialOpeningEntryPoint,
        canShowCachedMessages,
        AgentSession.cachedHistories,
        CoroutineScope(SupervisorJob() + Dispatchers.Main),
        stoppedAnswerDurationMs = {
            if (isAgentStoppedAnswerAnimated) AGENT_STOPPED_ANSWER_DURATION_MS else 0L
        },
        initialOpeningFollowupText = initialOpeningFollowupText,
        initialOpeningAuthority = initialOpeningAuthority
    )

    // A rating that settles while the clear hides the timeline updates [fallbackMessages]
    private class ClearIntent(
        var fallbackMessages: List<AgentMessage>,
        val fallbackScrollPosition: ScrollPosition?,
        /**
         * The messages whose files failed to upload, also the one whose upload fails while the chat clears, whose files
         * stay until the server has cleared the chat
         */
        val failedUploads: MutableMap<String, AgentFailedUpload> = LinkedHashMap(),
        /**
         * The files of the messages a wallet switch failed, by message id. Their bubbles come back if the clear fails,
         * so their files too stay until the server has cleared the chat
         */
        val failedQueueAttachments: Map<String, List<AgentOutgoingAttachment>> = emptyMap()
    ) {
        var chatOpening: AgentPromptQueue.Prompt? = null
            private set

        fun reopenChat(
            messages: List<AgentMessage>,
            entryPoint: AgentV2EntryPoint,
            followupText: String?,
            authority: AgentV2AuthorityBinding?
        ): Boolean {
            if (chatOpening != null) return false
            chatOpening = AgentPromptQueue.Prompt(messages, entryPoint, followupText, authority)
            return true
        }
    }

    interface Delegate {
        fun onStateChanged(state: State)
        fun onMessageAdded(message: AgentMessage, animated: Boolean = true)
        fun onMessageRemoved(messageId: String)
        fun onMessagesLoaded(messages: List<AgentMessage>)
        fun onMessagesRefreshed(messages: List<AgentMessage>) {}
        fun onMessagesTruncated(removedMessages: List<AgentMessage>)
        fun onMessagesPrepended(messages: List<AgentMessage>)
        fun onStreamingUpdate(messageId: String)
        fun onStreamingFinished(messageId: String)
        fun onFollowupsChanged(messageId: String, animated: Boolean = false)
        fun onOutgoingMessageFailed(messageId: String)
        fun onPendingMessageActivated(messageId: String)
        fun onActionUnavailable(reason: String? = null)
        fun onOpenDapp(site: MExploreSite)
        fun onError()
        fun onHintsUpdated(hints: List<AgentHint>)
        fun onThreadChanged(thread: AgentV2ThreadSummary)

        /** A limit started or stopped blocking new questions ([AgentVM.isInputBlockedByLimit]) */
        fun onInputLimitChanged() {}

        /** The chat started or stopped offering problem reports ([AgentVM.canReportProblem]) */
        fun onProblemReportAvailabilityChanged() {}

        /** The chat can or can no longer call support ([AgentVM.canRequestSupport]) */
        fun onSupportRequestAvailabilityChanged() {}

        /** The rating of the latest closed request, or whether the chat asks for it, changed ([AgentVM.supportRating]) */
        fun onSupportRatingChanged() {}

        /**
         * The user can or can no longer attach files ([AgentVM.canAttachToSupport]), or the logs the chat prepares for
         * support changed ([AgentVM.getSupportLogsRequestState])
         */
        fun onSupportAttachmentsChanged() {}

        /** The files of [messageId] uploaded further, stopped or failed ([AgentVM.getAttachmentUpload]) */
        fun onAttachmentUploadChanged(messageId: String) {}

        fun onOlderMessagesLoadingChanged() {}

        /** [onAllowed] tells whether the chat took the message */
        fun onMessageConsentRequired(
            text: String,
            onAllowed: () -> Boolean,
            onDeclined: () -> Unit,
            isDraft: Boolean
        ) {}
    }

    enum class State {
        LOADING,
        CONSENT_REQUIRED,
        ACCEPTING_CONSENT,
        READY,
        RUNNING,
        CLEARING,
        ERROR
    }

    sealed interface SupportState {
        data object None : SupportState
        data object Waiting : SupportState
        data class Operator(val name: String?) : SupportState
        data object Closed : SupportState
    }

    sealed interface ScrollAnchor {
        data object Bottom : ScrollAnchor
        data class Message(val messageId: String) : ScrollAnchor
        data object Hints : ScrollAnchor
    }

    data class ScrollPosition(
        val anchor: ScrollAnchor,
        val offset: Int = 0,
        val pinnedMessageId: String? = null,
        val pinnedBottomPadding: Int = 0
    )

    private val delegates = mutableListOf<WeakReference<Delegate>>()
    private val activeDelegates = mutableListOf<WeakReference<Delegate>>()
    private val hostContextProvider =
        contextProvider ?: AgentV2HostContextProvider(client, scope)

    // Its own scope lets the inactive state reach the SDK after onDestroy cancels [scope].
    private val chatActivity = AgentV2ChatActivity(
        CoroutineScope(scope.coroutineContext + SupervisorJob()),
        AgentSession.chatActivityGroup,
        client::setChatActive
    )

    private val actionAvailability = AgentActionAvailability(client::actionPresentation)
    private val pendingMessages = mutableListOf<AgentPendingMessage>()

    // The message whose files upload now, and the file on its way
    private var uploadingMessage: AgentPendingMessage? = null
    private var addingMessage: AgentPendingMessage? = null
    private var uploadingAttachment: AgentOutgoingAttachment? = null

    // Messages whose files failed to upload, which stay in the chat until sent again or dropped, by their ids
    private val failedUploads = LinkedHashMap<String, AgentFailedUpload>()

    // The files of messages that uploaded, by the messages' ids, which their bubbles show until the history's copies of
    // the messages take their place
    private val uploadedAttachments = mutableMapOf<String, List<AgentOutgoingAttachment>>()
    private var consentRequiredMessage: AgentPendingMessage? = null
    private var consentRequiredMessageIndex = 0
    private val _messages = initialMessages.toMutableList()
    private var initialOpeningMessageId = initialMessages
        .firstOrNull { it.role == AgentMessageRole.USER }?.id
    private var openingSupportAuthority = initialOpeningEntryPoint?.takeIf {
        AgentV2EntryPoint.isSupportRequest(it) &&
            it.source == AgentV2SupportRequestSource.MENU.value
    }?.let { hostContextProvider.captureMessageAuthority() }
    private val initialOpeningPrompts = AgentPromptQueue().apply {
        if (initialOpeningEntryPoint != null) {
            initialMessages.firstOrNull { it.role == AgentMessageRole.USER }?.let {
                enqueue(
                    initialMessages,
                    checkNotNull(initialOpeningEntryPoint),
                    initialOpeningFollowupText,
                    initialOpeningAuthority
                )
            }
        }
    }
    private var initialAssistantMessageId = initialMessages
        .firstOrNull { it.role == AgentMessageRole.ASSISTANT }?.id
    private var availableHints = emptyList<AgentHint>()
    private var hasLoadedHints = false
    private var isSupportHandoffAllowed = false

    // Whether the server takes the user's files while support has the chat, as its check last answered
    private var supportAttachmentsStatus: String? = null
    private var supportAttachmentsJob: Job? = null
    private var isPreparingSupportLogs = false
    private var areStarterHintsShown = false
    private var followupsAndHintsNotificationJob: Job? = null
    private var startupJob: Job? = null
    private var hintsJob: Job? = null
    private var operationJob: Job? = null
    private var actionJob: Job? = null
    private var historyJob: Job? = null
    private var supportThreadsJob: Job? = null

    // The SDK's copy of the history being read while the history loads
    private var cacheReadJob: Job? = null
    private var refreshJob: Job? = null
    private var supportRefreshJob: Job? = null
    private var supportPollingJob: Job? = null
    private var supportChangeJob: Job? = null

    // While a support chat shows, the SDK's support stream brings each change at once; the poll stays as a fallback
    // that runs less often while the stream is open
    private val supportEventsConsumerId = UUID.randomUUID().toString()
    private var isFollowingSupportEvents = false
    private var isSupportStreamOpen = false
    private var isInBackground = false
    private var shouldRefreshSupportHistory = false

    // A history refresh failed, so the chat reads its history again as it shows or the app returns, even after support
    // closes and polling stops; only a merged history clears it
    private var hasFailedSupportRefresh = false
    private var cancellationJob: Job? = null
    private var hostContextRecoveryJob: Job? = null
    private var deletionHoldCount = 0
    private val isDeletingChat: Boolean get() = deletionHoldCount > 0
    private var availability: AgentV2Availability? = null
    private var userQuota: AgentV2UserQuota? = null
    private var limitRetry: AgentLimitRetry? = null
    private var limitExpiryJob: Job? = null

    // Questions queued for the wallet the user switched from, which Retry queues again for the current one
    private var failedQueue: AgentFailedQueue? = null
    private val problemReportJobs = mutableSetOf<Job>()

    // The rating requests of each answer that have not all settled yet, by its server id: history
    // restored after a failed clear keeps it, while presentation ids change
    private val feedbackRequests = mutableMapOf<String, FeedbackRequests>()

    // The answers stopped in this chat as they were shown, by server id: the server may keep less of one than showed
    private val stoppedAnswers = mutableMapOf<String, AgentMessage>()
    private var problemReportAvailabilityJob: Job? = null

    // Whether the server takes problem reports, as its check last answered; null until it has
    private var problemReportAvailability: Boolean? = null
    private var thread: AgentV2ThreadSummary = initialThread

    // The thread's message count as of the history the chat holds. A support chat takes a summary without history, from
    // the list or a thread update, at once and its newest messages only with the next history refresh, so the summary
    // may count replies that haven't loaded.
    private var historyMessageCount = initialThread.messageCount
    internal var historyCursor: String? = null
        private set
    private var hasLoadedHistoryMessages = false

    // Until stored messages load, the chat's counts can't be compared with the thread's
    internal var hasHydratedMessages = false
        private set
    private val loadedHistoryMessageIds = mutableSetOf<String>()

    // The messages that are the device's copy of the history, shown until the history loads
    private var cachedMessageIds = emptySet<String>()
    private val seenHistoryCursors = mutableSetOf<String>()
    private var revision = initialThread.revision
    private var clearIntent: ClearIntent? = null
    private var currentAccountId = AccountStore.activeAccountId
    private var activeRun: AgentActiveRun? = null

    // The answer stopped before it showed, whose row stays a moment, and the job that takes it away
    private var stoppingAnswer: Pair<String, Job>? = null

    // The queued question a stop sent: the same Stop button stays under the finger, so a repeated tap doesn't stop
    // it before its run reports itself
    private var runStartedByStop: AgentActiveRun? = null
    internal var onSessionIdle: (() -> Unit)? = null

    val messages: List<AgentMessage> get() = _messages
    val currentThread: AgentV2ThreadSummary get() = thread
    internal var loadedOperatorMessageAt: String? = null
        private set
    val supportState: SupportState
        get() = when (thread.support?.state) {
            "waiting" -> SupportState.Waiting

            "operator" -> SupportState.Operator(
                _messages.lastOrNull {
                    it.operator != null || it.supportEvent?.code == "operator_joined"
                }?.let { it.operator?.name ?: it.supportEvent?.operatorName }
            )

            "closed" -> SupportState.Closed

            // A chat that sends Contact Support's request waits for an operator from its first frame, until its thread
            // says how support stands, unless the request fails
            null -> if (isSendingSupportRequest) SupportState.Waiting else SupportState.None

            else -> SupportState.None
        }

    private val isSendingSupportRequest: Boolean
        get() = activeRun?.isSupportRequest == true || initialOpeningPrompts.hasSupportRequest ||
            pendingMessages.any { AgentV2EntryPoint.isSupportRequest(it.entryPoint) }

    private val isMessageConsentRequired: Boolean
        get() = hasConsent == false && !isChatWithSupport

    internal val isChatWithSupport: Boolean
        get() = thread.support?.state == "waiting" || thread.support?.state == "operator"

    /** A message to support, which a support request or a chat that support has sends, runs no answer of the agent */
    internal val isActiveRunForSupport: Boolean
        get() = activeRun?.isSupportRequest == true || isChatWithSupport

    /** The user can attach files to a message: support has the chat and the server takes them */
    val canAttachToSupport: Boolean
        get() = isChatWithSupport && supportAttachmentsStatus == "available"

    /** Settled messages, including unloaded older ones; null until stored messages load. */
    internal val seenMessageCount: Int?
        get() = if (hasHydratedMessages) unloadedMessageCount + settledMessages().size else null

    /** Whether the chat holds the messages its thread counts, so that it can tell which of them are unseen */
    internal val hasLoadedNewestMessages: Boolean
        get() = hasHydratedMessages && thread.messageCount <= historyMessageCount

    /**
     * Null until the newest messages load; the first loaded message when the seen ones go past the loaded pages.
     */
    internal fun findFirstUnseenMessageId(seenMessageCount: Int): String? {
        if (!hasLoadedNewestMessages) return null
        return settledMessages().getOrNull(max(0, seenMessageCount - unloadedMessageCount))?.id
    }

    private fun settledMessages(): List<AgentMessage> =
        _messages.filter { it.sdkMessageId != null && !it.isStreaming && it.supportEvent == null }

    // Messages on older pages that haven't loaded
    private val unloadedMessageCount: Int
        get() = max(
            0,
            historyMessageCount -
                _messages.count { it.sdkMessageId != null && it.supportEvent == null }
        )

    /**
     * The status the chat shows while it answers: that it is writing while the answer streams, else the step the
     * Agent is on, or that it is analyzing the question; null when it isn't answering, as a message to support gets
     * no answer from it
     */
    internal val answeringText: String?
        get() {
            if (state != State.RUNNING || isActiveRunForSupport) return null
            val last = _messages.lastOrNull { it.role != AgentMessageRole.SYSTEM }
            val answer = last?.takeIf { it.role == AgentMessageRole.ASSISTANT && it.isStreaming }
            return when {
                answer?.hasText == true -> getAgentWritingAnswerText()
                else -> answer?.activityText ?: getAgentAnalyzingRequestText()
            }
        }
    internal val hasUnsentOpening: Boolean get() = initialOpeningPrompts.isNotEmpty

    /**
     * Whether the server has sent answer links in this session. From then on an answer carries its links and keeps
     * bare domains as text; before, an answer may come from a server that sends its URLs as text.
     */
    var publishesAnswerLinks = false
        private set
    var scrollPosition: ScrollPosition? = initialScrollPosition
        private set
    private val canShowStarterHints: Boolean
        get() = !isChatWithSupport && state == State.READY && clearIntent == null &&
            _messages.isEmpty() && !thread.hasPost

    val visibleHints: List<AgentHint>
        get() = if (canShowStarterHints) {
            // Contact Support follows the server's hints once they have loaded or failed to
            if (hasLoadedHints && isSupportRequestVisible &&
                isAgentSupportEntryPointVisible(AgentSupportEntryPoint.AGENT_STARTER_HINT)
            ) {
                appendAgentSupportHint(availableHints)
            } else {
                availableHints
            }
        } else {
            emptyList()
        }
    val canSendFollowup: Boolean
        get() = !isChatWithSupport && clearIntent == null && cachedMessageIds.isEmpty() &&
            pendingMessages.isEmpty() && canSendNow() && !isInputBlockedByLimit

    /**
     * No question can be sent while the Agent's capacity is exhausted, the user's quota is used up, or a question a
     * limit held back waits for it, until the limit resets
     */
    val isInputBlockedByLimit: Boolean
        get() = isBlockedByLimit(limitRetry)

    /** Whether a limit blocks new questions while [retry] is the question a limit held back */
    private fun isBlockedByLimit(retry: AgentLimitRetry?): Boolean =
        getInputLimitCode(retry) != null

    /** The error code of the limit that blocks new questions while [retry] is the question a limit held back */
    private fun getInputLimitCode(retry: AgentLimitRetry?): String? {
        val now = now()
        if ((rateLimitResetAt ?: 0L) > now) return "rate_limited"
        // Operator replies cost no quota or capacity on the server, so only a rate limit's wait holds a message back
        if (isChatWithSupport) {
            return "rate_limited".takeIf {
                retry?.isRateLimit == true && (retry.resetAt ?: 0L) > now
            }
        }
        // A question the quota held back waits for its own reset rather than the quota's
        val quota = userQuota.takeIf { retry?.isRateLimit != false }
        getAgentInputLimitCode(availability, quota, now)?.let { return it }
        if (retry == null || (retry.resetAt ?: 0L) <= now) return null
        return if (retry.isRateLimit) "rate_limited" else "user_quota_exhausted"
    }

    /** What the limit that blocks new questions says; the daily quota says the time it resets at */
    val inputLimitText: String?
        get() = getInputLimitCode(limitRetry)?.let { code ->
            val quotaResetAt = limitRetry?.takeIf { !it.isRateLimit }?.resetAt
                ?: userQuota?.let(::agentV2QuotaResetAt)
            agentV2InputLimitText(code, quotaResetAt)
        }

    /** The failure of a question the limit that blocks new questions stopped reads as the limit does */
    fun isInputLimitFailure(message: AgentMessage): Boolean = message.isFailure &&
        getInputLimitCode(limitRetry)?.let { agentV2ErrorText(it) } == message.text

    // A rate limit holds back every request until it resets, a support request too
    private val isRateLimitWaiting: Boolean
        get() = limitRetry?.let { it.isRateLimit && (it.resetAt ?: 0L) > now() } == true ||
            (rateLimitResetAt ?: 0L) > now()

    // When the rate limit that stopped a support request resets; the request itself isn't held for Retry
    private var rateLimitResetAt: Long? = null

    /** Whether the chat offers to call a support operator: not while support has it */
    val isSupportRequestVisible: Boolean
        get() = isAgentSupportVisible && isSupportHandoffAllowed && !isChatWithSupport
    private var isSupportFeatureVisible = isAgentSupportVisible
    private var isStarterHintSupportVisible =
        isAgentSupportEntryPointVisible(AgentSupportEntryPoint.AGENT_STARTER_HINT)

    /**
     * Whether a support request can go now. The server skips the daily quota and the Agent's capacity for it, so
     * neither holds it back.
     */
    val canRequestSupport: Boolean
        get() = !hasUnsentOpening && canStartSupportRequest

    private val canStartSupportRequest: Boolean
        get() = isSupportRequestVisible && clearIntent == null &&
            !isLoadingOlderMessages && !isRateLimitWaiting && canSendNow()

    /** Whether Contact Support from the menu or starter hints can go: once the server's chats have loaded */
    val canRequestSupportInChat: Boolean
        get() = canRequestSupport && supportThreads != null

    // The server's chats choose which chat Contact Support opens; null until read
    private var supportThreads: List<AgentV2ThreadListItem>? = null

    // The questions and failures of failed support requests
    private val failedSupportRequestIds = mutableSetOf<String>()

    /**
     * Of the timeline's rows, given by their message ids or null for other rows, the one whose failure offers Retry: the
     * last message, above any failed support requests after it, which offer none
     */
    internal fun findFailureRetryRowIndex(messageIds: List<String?>): Int? =
        messageIds.indexOfLast { it != null && it !in failedSupportRequestIds }.takeIf { it >= 0 }

    /**
     * Retry can send the question a limit held back, which it can once the limit resets. It goes before the questions
     * queued after it.
     */
    private val canRetryLimit: Boolean
        get() {
            if (isChatWithSupport) return false
            val retry = limitRetry ?: return false
            if (retry.expiresAt <= now()) return false
            val authority = hostContextProvider.captureMessageAuthority() ?: return false
            if (authority.accountId != retry.authority.accountId) return false
            return !isInputBlockedByLimit && clearIntent == null && canSendNow()
        }

    /** Retry can queue again the questions a wallet switch failed, while their failure stays in the chat */
    private val canRetryFailedQueue: Boolean
        get() {
            val failed = failedQueue ?: return false
            return clearIntent == null && !isDeletingChat &&
                _messages.any { it.id == failed.failureMessageId }
        }

    /**
     * What Retry under the chat's latest failure does now, if anything: start the chat again after its startup
     * failed, send the question a limit held back, or queue again the questions a wallet switch failed. None shows
     * while a limit blocks sending.
     */
    val failureRetry: (() -> Unit)?
        get() = when {
            isInputBlockedByLimit -> null
            state == State.ERROR -> ::retry
            canRetryLimit -> ::retryLimit
            canRetryFailedQueue -> ::retryFailedQueue
            else -> null
        }

    /**
     * With the user's consent, the chat offers problem reports from the start, before its history loads or the server's
     * check answers: reports count as taken until the check says otherwise
     */
    val canReportProblem: Boolean
        get() = isConsentGiven && problemReportAvailability != false && cachedMessageIds.isEmpty()

    // While the chat reads the consent, the consent the client already knows is given
    private val isConsentGiven: Boolean
        get() = hasConsent ?: client.isConsentKnownGiven
    var state = State.LOADING
        private set

    /** Whether the user has written in the thread, a question sent here counting at once */
    val isThreadStarted: Boolean
        get() = isAgentV2ThreadStarted(thread) || _messages.any { it.role == AgentMessageRole.USER }

    /** Whether the user has allowed the Agent, once the chat has read it; a news discussion loads without it */
    var hasConsent: Boolean? = null
        private set
    internal var startupErrorCode: String? = null
        private set

    /** A left chat stays loaded while it has work under way, such as questions it queued that a limit holds */
    internal val shouldRetainSession: Boolean
        get() = isDeletingChat || (
            state == State.RUNNING ||
                state == State.CLEARING ||
                clearIntent != null ||
                consentRequiredMessage != null ||
                operationJob?.isActive == true ||
                historyJob?.isActive == true ||
                hostContextRecoveryJob?.isActive == true ||
                (state == State.READY && pendingMessages.isNotEmpty()) ||
                (
                    initialOpeningPrompts.isNotEmpty &&
                        (startupJob?.isActive == true || state == State.READY)
                    ) ||
                problemReportJobs.isNotEmpty()
            )

    /** A chat closed lately stays loaded while it is ready to show, or answering */
    internal val canStayLoaded: Boolean
        get() = !isDeletingChat && (state == State.READY || state == State.RUNNING)

    init {
        hostContextProvider.isRunActive = { operationJob?.isActive == true }
        hostContextProvider.onAuthorityContextInvalidated = ::invalidateWalletAuthority
        hostContextProvider.onAuthorityContextPublished = {
            enqueueInitialOpeningPrompt()
            sendNextPending()
            notifyFollowupsAndHints()
        }
        hostContextProvider.onMessageAuthorityChanged = {
            bindQueueToMessageAuthority()
            enqueueInitialOpeningPrompt()
            notifyFollowupsAndHints()
            notifySessionIdle()
        }
        WalletCore.subscribeToApiUpdates(ApiUpdate.ApiUpdateAgentV2::class.java, this)
        WalletCore.registerObserver(this)
        // The copy held in memory shows in the chat's first frame, without waiting for the SDK
        if (canReadCachedMessages()) cachedHistories.get(thread.id)?.let(::applyCachedMessages)
        start()
    }

    fun attach(delegate: Delegate) {
        if (liveDelegates(delegates).none { it === delegate }) {
            delegates.add(WeakReference(delegate))
        }
        delegate.onMessagesLoaded(_messages.toList())
        delegate.onThreadChanged(thread)
        delegate.onHintsUpdated(visibleHints)
        delegate.onStateChanged(state)
        consentRequiredMessage?.let { notifyMessageConsentRequired(delegate, it) }
    }

    fun detach(delegate: Delegate) {
        removeDelegate(delegates, delegate)
        setActive(delegate, false)
    }

    fun setActive(delegate: Delegate, active: Boolean) {
        val wasActive = liveDelegates(activeDelegates).isNotEmpty()
        val wasVisible = isSupportChatVisible
        removeDelegate(activeDelegates, delegate)
        if (active) {
            activeDelegates.add(WeakReference(delegate))
            retry()
            refreshProblemReportAvailability()
            consentRequiredMessage?.let { notifyMessageConsentRequired(delegate, it) }
        }
        val isActive = liveDelegates(activeDelegates).isNotEmpty()
        if (!wasActive && isActive) {
            loadSupportThreads()
            loadSupportAttachmentsStatus()
        }
        chatActivity.setVisible(isActive)
        if (isActive) notifyHints() else updateStarterHintsVisibility()
        if (!wasVisible && isSupportChatVisible && (isChatWithSupport || hasFailedSupportRefresh)) {
            shouldRefreshSupportHistory = true
        }
        updateSupportPolling()
    }

    fun retry() {
        if (state != State.ERROR || startupJob?.isActive == true) return
        if (supportThreads == null && supportThreadsJob?.isActive != true) loadSupportThreads()
        start()
    }

    /**
     * A chat kept loaded and opened again from a newer [summary] of its thread loads its newest messages again, in
     * place, as iOS's does; a question sent meanwhile cancels the refresh, and a failed one keeps what shows
     */
    internal fun refreshThreadIfNeeded(summary: AgentV2ThreadSummary) {
        if (summary.id != thread.id || isDeletingChat) return
        if (isChatWithSupport || summary.support != thread.support) {
            if (summary.revision >= currentRevision() &&
                (summary.support != thread.support || summary.revision > currentRevision())
            ) {
                val hasSupportChanged = summary.support != thread.support
                bindThread(summary)
                if (!hasSupportChanged) requestSupportHistoryRefresh()
            }
            return
        }
        if (isDeletingChat || state != State.READY || summary.id != thread.id ||
            summary.revision <= currentRevision() || clearIntent != null ||
            operationJob?.isActive == true || historyJob?.isActive == true ||
            refreshJob?.isActive == true
        ) {
            return
        }
        refreshJob = scope.launch {
            try {
                hydrate(isKeptChatRefresh = true)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
            } finally {
                if (refreshJob === currentCoroutineContext().job) refreshJob = null
                updateSupportPolling()
                notifySessionIdle()
            }
        }
    }

    private val isSupportChatVisible: Boolean
        get() = !isInBackground && liveDelegates(activeDelegates).isNotEmpty()

    private fun canRefreshSupportHistory(): Boolean =
        isSupportChatVisible && hasHydratedMessages && state == State.READY &&
            clearIntent == null && !isDeletingChat && historyJob == null &&
            operationJob?.isActive != true && startupJob?.isActive != true

    private fun requestSupportHistoryRefresh() {
        shouldRefreshSupportHistory = true
        updateSupportPolling()
    }

    private fun updateSupportPolling() {
        followSupportEvents(isSupportChatVisible && isChatWithSupport)
        if (!canRefreshSupportHistory() || !isChatWithSupport) {
            supportPollingJob?.cancel()
            supportPollingJob = null
        } else if (supportPollingJob == null) {
            supportPollingJob = scope.launch {
                while (true) {
                    waitForSupportPoll(
                        if (isSupportStreamOpen) {
                            SUPPORT_STREAM_POLLING_INTERVAL_MS
                        } else {
                            SUPPORT_POLLING_INTERVAL_MS
                        }
                    )
                    requestSupportHistoryRefresh()
                }
            }
        }
        if (!isSupportChatVisible && thread.support != null && state != State.RUNNING) {
            if (supportRefreshJob?.isActive == true) shouldRefreshSupportHistory = true
            supportRefreshJob?.cancel()
        }
        if (shouldRefreshSupportHistory && canRefreshSupportHistory() &&
            refreshJob?.isActive != true
        ) {
            shouldRefreshSupportHistory = false
            startLatestSupportRefresh()
        }
    }

    private fun followSupportEvents(shouldFollow: Boolean) {
        if (shouldFollow == isFollowingSupportEvents) return
        isFollowingSupportEvents = shouldFollow
        // A chat that follows again learns the stream's state from its request
        if (!shouldFollow) setSupportStreamOpen(false)
        requestSupportEvents(shouldFollow)
    }

    // The poll's wait depends on the stream's state, so a change of the state starts the wait again
    private fun setSupportStreamOpen(isOpen: Boolean) {
        if (isOpen == isSupportStreamOpen) return
        isSupportStreamOpen = isOpen
        supportPollingJob?.cancel()
        supportPollingJob = null
    }

    private fun requestSupportEvents(isRequested: Boolean) {
        try {
            client.setSupportEventsRequested(supportEventsConsumerId, isRequested)
        } catch (_: Throwable) {
            // The poll still brings the changes
        }
    }

    private fun startLatestSupportRefresh() {
        refreshJob?.cancel()
        val threadId = thread.id
        val startingSupport = thread.support
        val request = scope.launch(start = CoroutineStart.LAZY) {
            val owner = currentCoroutineContext().job
            var hasMerged = false
            try {
                val pages = mutableListOf<AgentV2ThreadHydration>()
                val cursors = mutableSetOf<String>()
                val knownIds = _messages.mapNotNullTo(mutableSetOf()) {
                    it.sdkMessageId?.takeIf(loadedHistoryMessageIds::contains)
                }
                var cursor: String? = null
                do {
                    val page = client.messages(threadId, cursor, MESSAGE_PAGE_SIZE)
                    currentCoroutineContext().ensureActive()
                    check(page.thread.id == threadId) { "Unexpected Agent thread" }
                    if (refreshJob !== owner) return@launch
                    pages.add(page)
                    if (page.messages.any { it.id in knownIds }) break
                    cursor = page.nextCursor
                    check(cursor == null || cursors.add(cursor)) { "Repeated Agent message cursor" }
                } while (cursor != null && pages.size < MAX_SUPPORT_REFRESH_PAGES)

                val newest = pages.first()

                // The chat may have moved on while the pages loaded, and again while they were read
                fun isStale() = refreshJob !== owner || thread.id != threadId ||
                    clearIntent != null || isDeletingChat ||
                    newest.thread.revision < currentRevision() ||
                    (
                        newest.thread.revision == currentRevision() &&
                            thread.support != startingSupport &&
                            newest.thread.support != thread.support
                        ) ||
                    !canRefreshSupportHistory()
                if (isStale()) return@launch
                val pageMessages =
                    withStoppedAnswers(nativeMessages(pages.asReversed().flatMap { it.messages }))
                currentCoroutineContext().ensureActive()
                if (isStale()) return@launch
                val merged = withPendingFeedback(mergeSupportAgentMessages(_messages, pageMessages))
                bindThread(newest.thread, isLatestHistory = true, hasHistory = true)
                cachedHistories.storeLoadedPage(
                    newest.thread,
                    newest.messages,
                    hasOlder = newest.nextCursor != null
                )
                _messages.clear()
                _messages.addAll(merged)
                releaseSentAttachments()
                pageMessages.mapNotNullTo(loadedHistoryMessageIds) { it.sdkMessageId }
                hasLoadedHistoryMessages = hasAgentThreadHistory(newest.thread, merged)
                loadedOperatorMessageAt = newest.thread.support?.lastOperatorMessageAt
                hasFailedSupportRefresh = false
                notifyDelegates { it.onMessagesRefreshed(_messages.toList()) }
                notifyHints()
                hasMerged = true
            } catch (e: CancellationException) {
                if (refreshJob === owner) shouldRefreshSupportHistory = true
                throw e
            } catch (_: Throwable) {
                hasFailedSupportRefresh = true
            } finally {
                if (supportRefreshJob === owner) supportRefreshJob = null
                if (refreshJob === owner) {
                    refreshJob = null
                    if (hasMerged || shouldRefreshSupportHistory) updateSupportPolling()
                }
            }
        }
        refreshJob = request
        supportRefreshJob = request
        request.start()
    }

    fun updateScrollPosition(delegate: Delegate, position: ScrollPosition) {
        if (liveDelegates(activeDelegates).none { it === delegate }) return
        scrollPosition = position.copy(
            anchor = when (val anchor = position.anchor) {
                is ScrollAnchor.Message -> ScrollAnchor.Message(
                    canonicalMessageId(anchor.messageId)
                )

                else -> anchor
            },
            pinnedMessageId = position.pinnedMessageId?.let(::canonicalMessageId)
        )
    }

    fun clearChat() {
        if (clearIntent != null) return
        val clearAction = agentClearAction(
            state,
            operationInFlight = operationJob?.isActive == true
        )
        if (clearAction == AgentClearAction.IGNORE) return

        initialOpeningEntryPoint = null
        initialOpeningPrompts.clear()
        initialAssistantMessageId = null
        limitRetry?.let(::restoreUserQuotaFailureText)
        limitRetry = null
        clearIntent = ClearIntent(
            fallbackMessages = safeAgentClearFallback(
                _messages.filterNot { message ->
                    message.id in cachedMessageIds ||
                        pendingMessages.any { it.assistantMessageId == message.id }
                },
                pendingMessages.map { it.message }
            ),
            fallbackScrollPosition = scrollPosition,
            failedUploads = LinkedHashMap(failedUploads),
            failedQueueAttachments = failedQueue?.messages.orEmpty()
                .associate { it.message.id to it.attachments }
        )
        failedUploads.clear()
        cancelHostContextRecovery()
        cancelPendingAction()
        cachedMessageIds = emptySet()
        clearPresentation()
        setState(State.CLEARING)
        when (clearAction) {
            AgentClearAction.CANCEL_RUN -> requestRunCancellation()
            AgentClearAction.START -> launchPendingClear()
            AgentClearAction.QUEUE -> Unit
            AgentClearAction.IGNORE -> Unit
        }
    }

    internal fun deleteChat(onFailure: (Throwable) -> Unit, onSuccess: () -> Unit) {
        if (isDeletingChat) return
        holdQueueForDeletion()
        val threadId = thread.id
        val deletionScope = CoroutineScope(scope.coroutineContext + SupervisorJob())
        deletionScope.launch {
            try {
                client.deleteThread(threadId)
                cachedHistories.remove(threadId)
                onSuccess()
                onDestroy()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                resumeQueueAfterFailedDeletion()
                onFailure(error)
            } finally {
                deletionScope.cancel()
            }
        }
    }

    internal fun holdQueueForDeletion() {
        deletionHoldCount++
    }

    internal fun resumeQueueAfterFailedDeletion() {
        deletionHoldCount--
        if (isDeletingChat) return
        sendNextPending()
        notifySessionIdle()
    }

    internal fun reopenOpeningAfterClear(
        messages: List<AgentMessage>,
        entryPoint: AgentV2EntryPoint,
        followupText: String? = null,
        authority: AgentV2AuthorityBinding? = null
    ) {
        if (messages.isEmpty()) return
        val intent = clearIntent ?: return
        if (!intent.reopenChat(messages, entryPoint, followupText, authority)) return
        _messages.addAll(messages)
        notifyLoaded()
    }

    internal fun acceptOpening(
        messages: List<AgentMessage>,
        entryPoint: AgentV2EntryPoint,
        followupText: String? = null,
        authority: AgentV2AuthorityBinding? = null
    ) {
        if (isDeletingChat || messages.isEmpty()) return
        val isMenuSupportRequest = AgentV2EntryPoint.isSupportRequest(entryPoint) &&
            entryPoint.source == AgentV2SupportRequestSource.MENU.value
        if (isMenuSupportRequest && !canRequestSupport) return
        if (clearIntent != null) {
            reopenOpeningAfterClear(messages, entryPoint, followupText, authority)
            return
        }
        val user = messages.first { it.role == AgentMessageRole.USER }
        if (_messages.any { it.id == user.id }) return
        if (isMenuSupportRequest) {
            openingSupportAuthority = hostContextProvider.captureMessageAuthority()
        }
        _messages.addAll(messages)
        initialOpeningPrompts.enqueue(messages, entryPoint, followupText, authority)
        notifyLoaded()
        sendNextPending()
    }

    private fun launchPendingClear() {
        val currentThread = thread
        val intent = clearIntent ?: return
        if (operationJob?.isActive == true) return
        refreshJob?.cancel()
        resetActiveRunState()
        setState(State.CLEARING)
        operationJob = scope.launch {
            var hasFailed = false
            try {
                val response = clearAgentThreadWithConflictRetry(
                    clear = {
                        client.clearThread(currentThread.id, currentRevision())
                    },
                    refreshRevision = {
                        refreshThreadRevisionForClear(currentThread.id)
                    }
                )
                check(response.thread.id == currentThread.id) { "Unexpected Agent thread" }
                hasLoadedHistoryMessages = false
                bindThread(response.thread)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                hasFailed = true
            } finally {
                if (operationJob === currentCoroutineContext().job) operationJob = null
                notifyFollowupsAndHints()
            }

            if (!hasFailed) {
                cachedHistories.remove(currentThread.id)
                intent.failedUploads.values.forEach { failed ->
                    failed.pendingMessage.attachments.forEach(AgentSupportAttachmentFiles::delete)
                }
                intent.failedQueueAttachments.values.flatten().forEach(
                    AgentSupportAttachmentFiles::delete
                )
                // The sent messages whose files waited for the history's copies left with the chat
                uploadedAttachments.values.flatten().forEach(AgentSupportAttachmentFiles::delete)
                uploadedAttachments.clear()
                clearIntent = null
                intent.chatOpening?.let { (messages, entryPoint, followupText, authority) ->
                    val user = messages.first { it.role == AgentMessageRole.USER }
                    initialOpeningMessageId = user.id
                    initialAssistantMessageId = messages
                        .firstOrNull { it.role == AgentMessageRole.ASSISTANT }?.id
                    initialOpeningEntryPoint = entryPoint
                    initialOpeningPrompts.enqueue(messages, entryPoint, followupText, authority)
                    _messages.clear()
                    _messages.addAll(messages)
                    notifyLoaded()
                }
                setState(State.READY)
                enqueueInitialOpeningPrompt()
                sendNextPending()
            } else {
                finishClearFailure()
            }
            notifySessionIdle()
        }
    }

    // The limits arrive as updates
    private fun loadLimits(): Job = scope.launch {
        try {
            client.loadAvailability()
            client.loadUserQuota()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            // Without them, questions go out and the server tells about any limit
        }
    }

    // Lets the screen block or unblock the composer, and again when the nearest limit resets
    private fun onLimitsChanged() {
        limitExpiryJob?.cancel()
        val now = now()
        limitRetry?.takeIf { !it.isRateLimit && (it.resetAt ?: Long.MAX_VALUE) <= now }
            ?.let(::restoreUserQuotaFailureText)
        if (limitRetry?.expiresAt?.let { it <= now } == true) limitRetry = null
        notifyDelegates { it.onInputLimitChanged() }
        notifyFollowupsAndHints()
        // The queue a limit held goes on once it resets, after the question it held back
        if (state == State.READY && pendingMessages.isNotEmpty() && !isInputBlockedByLimit) {
            sendNextPending()
        }
        val nextReset = listOfNotNull(
            availability?.resetAt,
            rateLimitResetAt,
            userQuota?.resetAt?.let(::parseAgentV2Timestamp)?.time,
            limitRetry?.resetAt,
            limitRetry?.expiresAt
        ).filter { it > now }.minOrNull() ?: return
        limitExpiryJob = scope.launch {
            delay(nextReset - now)
            limitExpiryJob = null
            onLimitsChanged()
        }
    }

    /** Asks whether the server takes problem reports */
    private fun refreshProblemReportAvailability(): Job {
        problemReportAvailabilityJob?.cancel()
        return scope.launch {
            // The SDK answers once the user has allowed the Agent, as the menu offers the report
            if (!isConsentGiven) return@launch
            val isAvailable = try {
                client.problemReportAvailability()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                false
            }
            val couldReport = canReportProblem
            problemReportAvailability = isAvailable
            if (canReportProblem != couldReport) {
                notifyDelegates { it.onProblemReportAvailabilityChanged() }
            }
        }.also { problemReportAvailabilityJob = it }
    }

    /** Whether the server takes problem reports, asking it while its check hasn't answered */
    private suspend fun awaitProblemReportAvailability(): Boolean {
        repeat(PROBLEM_REPORT_CHECK_ATTEMPTS) {
            problemReportAvailability?.let { return it }
            // The check under way, or a new one when that ended without an answer
            val availabilityCheck = problemReportAvailabilityJob?.takeIf { it.isActive }
                ?: refreshProblemReportAvailability()
            availabilityCheck.join()
        }
        return problemReportAvailability ?: false
    }

    // The user's consent decides whether the chat offers problem reports
    private fun updateConsent(isAllowed: Boolean) {
        val couldReport = canReportProblem
        val couldRequestSupport = canRequestSupport
        hasConsent = isAllowed
        if (canReportProblem != couldReport) {
            notifyDelegates { it.onProblemReportAvailabilityChanged() }
        }
        if (canRequestSupport != couldRequestSupport) {
            notifyDelegates { it.onSupportRequestAvailabilityChanged() }
        }
    }

    /**
     * Reports the answer shown as [presentationId], or the whole conversation when it is null. A report sent before the
     * server's check has answered waits for it, and fails when the server takes no reports.
     */
    fun reportProblem(presentationId: String?, comment: String?, onResult: (Boolean) -> Unit) {
        val threadId = thread.id
        val messageId = presentationId?.let { resolveAgentReportMessageId(_messages, it) }
        if (presentationId != null && messageId == null) {
            onResult(false)
            return
        }
        // The session outlives the screen until the report settles; see `shouldRetainSession`.
        // The job is tracked before it starts, so its own removal can never come first.
        val job = scope.launch(start = CoroutineStart.LAZY) {
            val isSent = try {
                if (awaitProblemReportAvailability()) {
                    client.reportProblem(threadId, messageId, comment)
                    true
                } else {
                    false
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                // A server that has switched reports off refuses them, and asking again takes the entry points away
                refreshProblemReportAvailability().join()
                false
            } finally {
                problemReportJobs.remove(currentCoroutineContext().job)
            }
            onResult(isSent)
            notifySessionIdle()
        }
        problemReportJobs += job
        job.start()
    }

    /**
     * Sets the rating of the complete answer shown as [presentationId], or withdraws it when [feedback] is null.
     * The rating shows at once; [onSaved] runs once the server keeps it, and a failed save shows the rating the server
     * keeps again and calls [onFailure]. Neither runs for a rating that a later one replaced.
     */
    fun rateMessage(
        presentationId: String,
        feedback: AgentAnswerFeedback?,
        onSaved: () -> Unit,
        onFailure: () -> Unit
    ) {
        val threadId = thread.id
        val message = _messages.firstOrNull { it.matchesMessageId(presentationId) } ?: return
        val messageId = message.sdkMessageId ?: return
        if (!message.isComplete || message.newsPost) return
        val request = FeedbackRequest(feedback)
        val requests = feedbackRequests.getOrPut(messageId) {
            FeedbackRequests(latest = request, saved = message.feedback)
        }
        requests.latest = request
        applyFeedback(messageId, feedback)
        scope.launch {
            val isSaved = try {
                requests.saved = AgentAnswerFeedback.fromWireValue(
                    client.setMessageFeedback(threadId, messageId, feedback?.wireValue).feedback
                )
                true
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                false
            }
            if (requests.latest !== request) return@launch
            feedbackRequests.remove(messageId)
            applyFeedback(messageId, requests.saved)
            if (!isSaved) {
                onFailure()
            } else if (requests.saved == feedback) {
                onSaved()
            }
        }
    }

    /** Support has the chat, so the user can close its request with [closeSupport] */
    val canCloseSupport: Boolean get() = isChatWithSupport

    /** Closes the chat's open support request; [onFailure] runs when the server did not take it */
    fun closeSupport(onFailure: () -> Unit) {
        val threadId = thread.id
        scope.launch {
            val response = try {
                client.closeSupport(threadId)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                null
            }
            if (response == null) onFailure() else bindThread(response.thread)
        }
    }

    /**
     * The line of the closing of the chat's latest request, which asks for its rating with [rateSupport] while the
     * request stays closed, until the server has nothing to rate any more. A closing followed by a request belongs to
     * an earlier one, as while the history has yet to bring the closing of a reopened request.
     */
    val supportRatingMessageId: String?
        get() {
            if (thread.support?.state != "closed") return null
            return _messages.lastOrNull { it.supportEvent?.code in SUPPORT_LIFECYCLE_EVENT_CODES }
                ?.takeIf { it.supportEvent?.code == "support_closed" }?.id
                ?.takeUnless { it == unratableSupportCloseId || isCachedMessage(it) }
        }

    /** The rating of the latest closed request: the one being sent, or the server's */
    val supportRating: AgentAnswerFeedback?
        get() = supportRatingRequest?.value
            ?: AgentAnswerFeedback.fromWireValue(thread.support?.rating)

    private var supportRatingRequest: SupportRatingRequest? = null
    private var unratableSupportCloseId: String? = null

    /**
     * Rates the latest closed request, which shows at once; [onFailure] runs when the server did not take it. The
     * rating is dropped once the server has nothing to rate any more, as after the request reopened.
     */
    fun rateSupport(value: AgentAnswerFeedback, onFailure: () -> Unit) {
        val closeMessageId = supportRatingMessageId ?: return
        val threadId = thread.id
        val request = SupportRatingRequest(value)
        supportRatingRequest = request
        notifyDelegates { it.onSupportRatingChanged() }
        scope.launch {
            var isUnavailable = false
            val response = try {
                client.rateSupport(threadId, value.wireValue)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                isUnavailable =
                    (e as? AgentV2OperationException)?.error?.code ==
                    AGENT_SUPPORT_RATING_UNAVAILABLE
                null
            }
            if (supportRatingRequest !== request) return@launch
            supportRatingRequest = null
            response?.let { bindThread(it.thread) }
            if (isUnavailable) {
                unratableSupportCloseId = closeMessageId
                requestSupportHistoryRefresh()
            }
            notifyDelegates { it.onSupportRatingChanged() }
            if (response == null && !isUnavailable) onFailure()
        }
    }

    private class SupportRatingRequest(val value: AgentAnswerFeedback)

    /**
     * The rating requests of one answer: [latest] settles the rating, and the SDK sends an answer's requests in
     * order, so it settles last. [saved] is the rating the server keeps after the requests settled so far.
     */
    private class FeedbackRequests(var latest: FeedbackRequest, var saved: AgentAnswerFeedback?)

    private class FeedbackRequest(val feedback: AgentAnswerFeedback?)

    /**
     * The server's [messages] with each stopped answer as it showed while the server holds less of its text, and with
     * the server's answer once it holds as much
     */
    private fun withStoppedAnswers(messages: List<AgentMessage>): List<AgentMessage> {
        val awaitingAdmissionIds = activeRun?.takeUnless { it.isEditAdmitted }
            ?.replacedStoppedAnswerIds.orEmpty()
        return messages.map { message ->
            val sdkMessageId = message.sdkMessageId?.takeUnless(awaitingAdmissionIds::contains)
                ?: return@map message
            val stopped = stoppedAnswers[sdkMessageId] ?: return@map message
            if (message.text.trim().length >= stopped.text.trim().length) {
                stoppedAnswers.remove(sdkMessageId)
                message
            } else {
                stopped.copy(id = message.id)
            }
        }
    }

    /**
     * An older [page] with each stopped answer it lacks after its question, the page's last user message no later than
     * the answer. An answer [newerMessages] hold, or whose question they hold, stays out; one whose question is on an
     * older page waits for it.
     */
    private fun withLeftOutStoppedAnswers(
        page: List<AgentMessage>,
        newerMessages: List<AgentMessage>
    ): List<AgentMessage> = stoppedAnswers.entries.sortedBy { it.value.date }
        .fold(page) { messages, (sdkMessageId, stopped) ->
            fun isQuestion(message: AgentMessage) =
                message.role == AgentMessageRole.USER && !message.date.after(stopped.date)
            if (messages.any { it.matchesMessageId(sdkMessageId) } ||
                newerMessages.any { it.matchesMessageId(sdkMessageId) || isQuestion(it) }
            ) {
                return@fold messages
            }
            val question = messages.indexOfLast(::isQuestion)
            if (question < 0) {
                messages
            } else {
                messages.take(question + 1) + stopped + messages.drop(question + 1)
            }
        }

    /** History carries the rating the server keeps; a rating still being saved shows over it */
    private fun withPendingFeedback(messages: List<AgentMessage>) = messages.map { message ->
        val requests = message.sdkMessageId?.let(feedbackRequests::get)
        requests?.let { message.copy(feedback = it.latest.feedback) } ?: message
    }

    /**
     * Reads the history back to the message [presentationId] for its files' new links, which the chat then shows;
     * [onRefreshed] gets them, or null when the read failed or found the message without them
     */
    fun refreshAttachments(
        presentationId: String,
        onRefreshed: (List<AgentMessageAttachment>?) -> Unit
    ) {
        val threadId = thread.id
        val messageId = _messages.firstOrNull { it.matchesMessageId(presentationId) }?.sdkMessageId
            ?: return onRefreshed(null)
        scope.launch {
            // The message's files alone, however far back it is
            val attachments = try {
                client.messageAttachments(threadId, messageId).mapNotNull(::mapAgentV2Attachment)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                return@launch onRefreshed(null)
            }
            val message = _messages.firstOrNull { it.matchesMessageId(presentationId) }
            if (message == null || thread.id != threadId ||
                attachments.map { it.id } != message.attachments.map { it.id }
            ) {
                return@launch onRefreshed(null)
            }
            replaceMessage(message.copy(attachments = attachments))
            notifyDelegates { it.onStreamingUpdate(message.id) }
            onRefreshed(attachments)
        }
    }

    /**
     * Shows [feedback] on the answer with the server id [messageId], also in the history that a
     * failed clear restores
     */
    private fun applyFeedback(messageId: String, feedback: AgentAnswerFeedback?) {
        clearIntent?.let { intent ->
            intent.fallbackMessages = intent.fallbackMessages.map { message ->
                val isRated = message.sdkMessageId == messageId
                if (isRated) message.copy(feedback = feedback) else message
            }
        }
        val message = _messages.firstOrNull { it.matchesMessageId(messageId) } ?: return
        if (message.feedback == feedback) return
        replaceMessage(message.copy(feedback = feedback))
        notifyDelegates { it.onStreamingUpdate(message.id) }
    }

    /** [attachments] go to support, which takes them with empty [text] too, while [canAttachToSupport] */
    fun sendMessage(
        text: String,
        entryPoint: AgentV2EntryPoint = AgentV2EntryPoint(),
        attachments: List<AgentOutgoingAttachment> = emptyList()
    ): Boolean {
        if (isDeletingChat || hasUnsentOpening || isInputBlockedByLimit) return false
        if (attachments.isNotEmpty() && !canAttachToSupport) return false
        val normalized = normalizeAgentMessageText(text)
        if (normalized.isEmpty() && attachments.isEmpty()) return false
        val authority = hostContextProvider.captureMessageAuthority() ?: return false
        val shouldSendNow = canSendNow()
        val canRecoverHostContext = hostContextProvider.canRecoverAuthorityContext()
        if (
            !shouldAcceptAgentMessage(
                state,
                shouldSendNow,
                canRecoverHostContext,
                clearIntent != null
            )
        ) {
            return false
        }
        if (isMessageConsentRequired && !AgentV2EntryPoint.isSupportRequest(entryPoint)) {
            notifyDelegates {
                it.onMessageConsentRequired(normalized, {
                    sendMessage(text, entryPoint)
                }, {}, isDraft = true)
            }
            return false
        }
        acceptMessage(
            normalized,
            entryPoint.takeUnless {
                thread.hasPost
            },
            null,
            authority,
            shouldSendNow,
            attachments
        )
        return true
    }

    /**
     * Sends the app's logs, which [prepareArchive] makes, to support as a message of the archive alone; [onFailure]
     * learns that the archive could not be made or sent
     */
    fun shareSupportLogs(
        prepareArchive: suspend () -> AgentOutgoingAttachment,
        onFailure: () -> Unit
    ) {
        if (isPreparingSupportLogs || !canAttachToSupport) return
        // The logs go for the wallet they were shared under only, as a queued message does
        val authority = hostContextProvider.captureMessageAuthority() ?: return
        isPreparingSupportLogs = true
        notifyDelegates { it.onSupportAttachmentsChanged() }
        scope.launch {
            val archive = try {
                prepareArchive()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                null
            } finally {
                isPreparingSupportLogs = false
            }
            when {
                archive == null -> onFailure()

                // Support stopped taking files, or the wallet changed, while the logs were prepared, so nothing holds
                // them
                !hostContextProvider.isMessageAuthorityCurrent(authority) ||
                    !sendMessage("", attachments = listOf(archive)) -> {
                    AgentSupportAttachmentFiles.delete(archive)
                    onFailure()
                }
            }
            notifyDelegates { it.onSupportAttachmentsChanged() }
        }
    }

    /** How the files of [messageId] upload, or why they failed; null for a message with none on their way */
    internal fun getAttachmentUpload(messageId: String): AgentAttachmentUpload? {
        failedUploads[messageId]?.let { failed ->
            return AgentAttachmentUpload(
                getUploadProgress(failed.pendingMessage.attachments),
                failed.failure
            )
        }
        // A message waiting to upload, queued or still preparing its run, shows its files as uploading from the start
        val message = uploadingMessage?.takeIf { it.message.id == messageId }
            ?: activeRun?.pendingMessage?.takeIf { it.message.id == messageId }
            ?: pendingMessages.firstOrNull { it.message.id == messageId }
            ?: addingMessage?.takeIf { it.message.id == messageId }
            ?: return null
        if (message.attachments.all { it.attachmentId != null }) return null
        return AgentAttachmentUpload(getUploadProgress(message.attachments))
    }

    private fun getUploadProgress(attachments: List<AgentOutgoingAttachment>) =
        attachments.associate { attachment ->
            attachment.messageAttachment.id to getAgentAttachmentUploadProgress(
                attachment,
                isUploading = attachment === uploadingAttachment
            )
        }

    /**
     * Drops the message [messageId] whose files upload or failed to: its upload stops, and its bubble and its files
     * go. The server forgets an upload left unfinished by itself.
     */
    fun discardAttachmentMessage(messageId: String) {
        val failed = failedUploads.remove(messageId)
        if (failed != null) {
            removeMessage(messageId)
            failed.pendingMessage.attachments.forEach(AgentSupportAttachmentFiles::delete)
            return
        }
        // A message queued behind another leaves the queue before it starts
        val queued = pendingMessages.firstOrNull { it.message.id == messageId }
        if (queued != null) {
            pendingMessages.remove(queued)
            removeMessage(messageId)
            queued.attachments.forEach(AgentSupportAttachmentFiles::delete)
            return
        }
        // The message on its way, uploading or still preparing its run; once its files have all uploaded, it is sent
        val run = activeRun?.takeIf { it.pendingMessage?.message?.id == messageId } ?: return
        val message = checkNotNull(run.pendingMessage)
        if (message.attachments.all { it.attachmentId != null }) return
        operationJob?.cancel()
        operationJob = null
        finishAttachmentUpload(message)
        removeUnboundAssistantPlaceholder()
        resetActiveRunState()
        removeMessage(run.inputPresentationId)
        message.attachments.forEach(AgentSupportAttachmentFiles::delete)
        setState(State.READY)
        notifyFollowupsAndHints()
        sendNextPending()
        notifySessionIdle()
    }

    /**
     * Sends again the message [messageId] whose files failed to upload, as the same message: files that uploaded keep
     * their ids, and a video goes on from the chunks the server has. False when it cannot go again.
     */
    fun retryAttachmentMessage(messageId: String): Boolean {
        val failed = failedUploads[messageId]?.takeIf { it.failure.canRetry } ?: return false
        val authority = hostContextProvider.captureMessageAuthority()?.takeIf {
            it.accountId == failed.pendingMessage.authority.accountId
        } ?: return false
        failedUploads.remove(messageId)
        val pendingMessage = failed.pendingMessage.copy(authority = authority)
        notifyDelegates { it.onAttachmentUploadChanged(messageId) }
        if (canSendNow()) {
            sendNow(pendingMessage)
        } else {
            pendingMessages.add(pendingMessage)
            when (state) {
                State.ERROR -> retry()
                State.READY -> sendNextPending()
                else -> Unit
            }
        }
        return true
    }

    /** How the request for logs of [eventMessageId] offers to share them */
    fun getSupportLogsRequestState(eventMessageId: String): AgentLogsRequestState =
        getAgentLogsRequestState(
            _messages,
            eventMessageId,
            canShare = canAttachToSupport,
            isPreparing = isPreparingSupportLogs,
            isSending = { messageId ->
                activeRun?.inputPresentationId == messageId ||
                    pendingMessages.any { it.message.id == messageId }
            }
        )

    // The server's capabilities are cached by the SDK, so each activation asks again cheaply
    private fun loadSupportAttachmentsStatus() {
        if (supportAttachmentsJob?.isActive == true) return
        supportAttachmentsJob = scope.launch {
            val status = try {
                client.supportAttachmentsStatus()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                // A check that failed, as over a bridge error, keeps the status and the files picked for it
                return@launch
            }
            if (status == supportAttachmentsStatus) return@launch
            supportAttachmentsStatus = status
            notifyDelegates { it.onSupportAttachmentsChanged() }
        }
    }

    /**
     * Sends the support request message, which the server hands to an operator without the model. A question a limit
     * holds back for Retry stays held, and the request itself is never held for Retry.
     */
    fun requestSupport(source: AgentV2SupportRequestSource): Boolean {
        if (!canRequestSupport) return false
        val authority = hostContextProvider.captureMessageAuthority() ?: return false
        acceptMessage(
            getAgentSupportRequestText(),
            AgentV2EntryPoint.supportRequest(source),
            null,
            authority,
            shouldSendNow = true
        )
        return true
    }

    /**
     * Contact Support from the menu or starter hints hands [open] the most recently active chat that support
     * has, from the server's chats, or else calls support here. A list that fails to load drops the request.
     */
    fun requestSupportInChat(
        source: AgentV2SupportRequestSource,
        open: (AgentV2ThreadSummary) -> Unit
    ) {
        if (!canRequestSupportInChat) return
        val supportThread = findAgentSupportThread(supportThreads!!)?.takeIf { it.id != thread.id }
        if (supportThread != null) {
            open(supportThread)
        } else {
            requestSupport(source)
        }
    }

    // Reads the server's chats for Contact Support, which stays disabled until they load
    private fun loadSupportThreads() {
        supportThreadsJob?.cancel()
        supportThreads = null
        if (!isAgentSupportVisible || isChatWithSupport) return
        supportThreadsJob = scope.launch {
            val wasVisible = isSupportRequestVisible
            isSupportHandoffAllowed = checkAgentSupportHandoff(client::supportHandoffStatus)
            if (wasVisible != isSupportRequestVisible) {
                notifyHints()
                notifyDelegates { it.onSupportRequestAvailabilityChanged() }
            }
            if (!isSupportRequestVisible) return@launch
            supportThreads = try {
                client.listThreads().threads
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                return@launch
            }
            notifyDelegates { it.onSupportRequestAvailabilityChanged() }
        }
    }

    /**
     * Stops the answer the chat is waiting for and frees the chat at once: the text shown so far stays, without a
     * rating or suggestions, and the next queued question goes. The SDK cancels the run on the server itself.
     */
    fun stopAnswer() {
        if (state != State.RUNNING || clearIntent != null || isDeletingChat) return
        val run = activeRun ?: return
        if (run === runStartedByStop && run.runId == null) return
        val threadId = thread.id
        // Reaches the SDK before the next queued question starts its run
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            try {
                client.stopRun(threadId)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                Unit
            }
        }
        val job = operationJob
        operationJob = null
        job?.cancel()
        keepStoppedAnswer(run)
        resetActiveRunState()
        setState(State.READY)
        sendNextPending()
        runStartedByStop = activeRun
        if (state == State.READY) {
            scope.launch { hostContextProvider.flushDeferredDynamicUpdate() }
        }
        notifySessionIdle()
    }

    /** Whether the question shown as [messageId] waits in the queue, as behind a regeneration */
    internal fun isMessageQueued(messageId: String): Boolean =
        pendingMessages.any { it.message.id == messageId }

    fun canEditMessage(messageId: String): Boolean = canSendFollowup &&
        _messages.any {
            it.matchesMessageId(messageId) && it.role == AgentMessageRole.USER &&
                it.sdkMessageId != null && !it.newsPost
        }

    fun canRegenerateMessage(messageId: String): Boolean =
        !isMessageConsentRequired && canSendFollowup &&
            _messages.any {
                it.matchesMessageId(messageId) && it.role == AgentMessageRole.ASSISTANT &&
                    it.sdkMessageId != null && !it.isStreaming && !it.newsPost
            }

    fun regenerateMessage(messageId: String): Boolean {
        if (!canRegenerateMessage(messageId)) return false
        val message = _messages.first { it.matchesMessageId(messageId) }
        val authority = hostContextProvider.captureMessageAuthority() ?: return false
        historyJob?.cancel()
        historyJob = null
        sendNow(
            AgentPendingMessage(
                message,
                null,
                authority,
                targetAssistantMessageId = message.sdkMessageId,
                replacedStoppedAnswerIds = findStoppedAnswerIdsFrom(messageId)
            )
        )
        return true
    }

    // An answer asked again, or one after an edited question, is no longer the answer the user stopped
    private fun findStoppedAnswerIdsFrom(messageId: String): Set<String> {
        val index = _messages.indexOfFirst { it.matchesMessageId(messageId) }
        if (index < 0) return emptySet()
        return _messages.drop(index)
            .mapNotNull { it.sdkMessageId }
            .filter(stoppedAnswers::containsKey)
            .toSet()
    }

    fun editMessage(messageId: String, text: String): Boolean {
        val normalized = text.trim()
        if (normalized.isEmpty() || !canEditMessage(messageId)) return false
        val message = _messages.first { it.matchesMessageId(messageId) }
        if (normalized == message.text.trim()) return true
        if (isMessageConsentRequired) {
            notifyDelegates {
                it.onMessageConsentRequired(normalized, {
                    editMessage(messageId, text)
                }, {}, isDraft = true)
            }
            return false
        }
        val authority = hostContextProvider.captureMessageAuthority() ?: return false
        val prefix = agentMessagesBeforeEdit(_messages, messageId) ?: return false
        val fallbackMessages = _messages.toList()
        historyJob?.cancel()
        historyJob = null
        val replacedStoppedAnswerIds = findStoppedAnswerIdsFrom(messageId)
        val editedMessage = message.copy(
            id = "local-${UUID.randomUUID()}",
            text = normalized,
            date = Date()
        )
        _messages.clear()
        _messages.addAll(prefix)
        notifyDelegates { it.onMessagesTruncated(fallbackMessages.drop(prefix.size)) }
        _messages.add(editedMessage)
        notifyDelegates { it.onMessageAdded(editedMessage) }
        sendNow(
            AgentPendingMessage(
                editedMessage,
                null,
                authority,
                targetUserMessageId = message.sdkMessageId,
                editFallbackMessages = fallbackMessages,
                replacedStoppedAnswerIds = replacedStoppedAnswerIds
            )
        )
        return true
    }

    fun visibleFollowups(messageId: String): List<AgentV2FollowUp> = _messages
        .findFollowupOwner()
        ?.takeIf {
            !isChatWithSupport && it.matchesMessageId(messageId) &&
                (!it.newsPost || state == State.READY)
        }
        ?.followups
        .orEmpty()

    fun sendFollowup(messageId: String, followupId: String): Boolean {
        if (!canSendFollowup) return false
        val message = _messages.findFollowupOwner()
            ?.takeIf { it.matchesMessageId(messageId) && !it.isStreaming }
            ?: return false
        val sdkMessageId = message.sdkMessageId ?: return false
        val followup = message.followups.firstOrNull { it.id == followupId } ?: return false
        val authority = hostContextProvider.captureMessageAuthority() ?: return false
        acceptMessage(
            followup.text,
            null,
            AgentV2FollowUpReference(sdkMessageId, followup.id),
            authority,
            shouldSendNow = true
        )
        return true
    }

    private fun acceptMessage(
        text: String,
        entryPoint: AgentV2EntryPoint?,
        followupOf: AgentV2FollowUpReference?,
        authority: AgentV2AuthorityBinding,
        shouldSendNow: Boolean,
        attachments: List<AgentOutgoingAttachment> = emptyList()
    ) {
        val previousFollowupOwner = _messages.findFollowupOwner()
        val localMessage = AgentMessage(
            id = "local-${UUID.randomUUID()}",
            role = AgentMessageRole.USER,
            text = text,
            attachments = attachments.map { it.messageAttachment }
        )
        _messages.add(localMessage)
        previousFollowupOwner?.takeIf { it.followups.isNotEmpty() }?.let { message ->
            notifyDelegates { it.onFollowupsChanged(message.id) }
        }
        val pendingMessage = AgentPendingMessage(
            localMessage,
            entryPoint,
            authority,
            followupOf,
            attachments = attachments
        )
        // The screen finds a question queued (`isMessageQueued`) as it shows
        if (!shouldSendNow) pendingMessages.add(pendingMessage)
        // A message sent at once starts on its way only after its bubble shows, whose files wait to upload meanwhile
        addingMessage = pendingMessage
        notifyDelegates { it.onMessageAdded(localMessage) }
        addingMessage = null
        if (!shouldSendNow) {
            when (state) {
                State.ERROR -> retry()
                State.READY -> sendNextPending()
                else -> Unit
            }
            notifyHints()
            return
        }
        sendNow(pendingMessage)
        notifyHints()
    }

    fun hintEntryPoint(hint: AgentHint) = AgentV2EntryPoint(
        kind = "emptyState",
        surface = "agentTab",
        hintId = hint.id,
        catalogVersion = hint.catalogVersion
    )

    /** Reads the consent again, which the user may have given elsewhere since the chat read it; a failed read is none */
    internal suspend fun readConsent(): Boolean = try {
        client.consent()
    } catch (error: CancellationException) {
        throw error
    } catch (_: Throwable) {
        false
    }

    /**
     * The user allowed the Agent, in the consent sheet or elsewhere, as [readConsent] found. A news discussion loaded
     * before consent only learns it, as it is stored already; a chat waiting for consent stores it and loads.
     */
    fun acceptConsent() {
        if (state != State.CONSENT_REQUIRED) {
            if (state != State.ACCEPTING_CONSENT && hasConsent != true) {
                updateConsent(true)
                chatActivity.setConsentAccepted(true)
                refreshProblemReportAvailability()
                loadLimits()
            }
            return
        }
        if (startupJob?.isActive == true) return
        setState(State.ACCEPTING_CONSENT)
        startupJob = scope.launch {
            try {
                client.acceptConsent()
                updateConsent(true)
                initializeConversation()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                setState(State.CONSENT_REQUIRED)
                notifyErrorEvent()
            } finally {
                startupJob = null
            }
        }
    }

    fun performAction(messageId: String, actionId: String) {
        if (state != State.READY || operationJob?.isActive == true || actionJob?.isActive == true) {
            return
        }
        val authority = hostContextProvider.captureActionAuthority()
        if (authority == null) {
            notifyActionUnavailable()
            return
        }
        val sdkMessageId = _messages.firstOrNull { it.matchesMessageId(messageId) }
            ?.sdkMessageId
            ?: messageId
        actionJob = scope.launch {
            try {
                val action = client.resolveAction(sdkMessageId, actionId)
                currentCoroutineContext().ensureActive()
                if (hostContextProvider.isActionAuthorityCurrent(authority)) {
                    openResolvedAction(action, authority)
                } else {
                    notifyActionUnavailable()
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                notifyActionUnavailable()
            } finally {
                if (actionJob === currentCoroutineContext().job) actionJob = null
                notifyFollowupsAndHints()
            }
        }
        notifyFollowupsAndHints()
    }

    val isLoadingOlderMessages: Boolean get() = historyJob?.isActive == true

    fun loadOlderMessages() {
        if (activeRun?.editedMessage != null || activeRun?.regenerationTargetId != null) return
        // The history's cursor comes before the history replaces the device's copy
        if (historyJob?.isActive == true || cachedMessageIds.isNotEmpty()) return
        val currentThread = thread
        val cursor = historyCursor ?: return
        if (thread.support != null) {
            if (refreshJob?.isActive == true) shouldRefreshSupportHistory = true
            refreshJob?.cancel()
            refreshJob = null
        }
        val job = scope.launch(start = CoroutineStart.LAZY) {
            val owner = currentCoroutineContext().job
            try {
                val hydration = client.messages(currentThread.id, cursor, MESSAGE_PAGE_SIZE)
                currentCoroutineContext().ensureActive()
                if (historyJob !== owner) return@launch
                check(hydration.thread.id == currentThread.id) { "Unexpected Agent thread" }
                val nextCursor = hydration.nextCursor
                check(nextCursor == null || seenHistoryCursors.add(nextCursor)) {
                    "Repeated Agent message cursor"
                }
                hasLoadedHistoryMessages = hasLoadedHistoryMessages || hasAgentThreadHistory(
                    hydration.thread,
                    emptyList(),
                    hydration.messages
                )
                if (hydration.thread.revision > currentRevision() ||
                    thread.support == currentThread.support ||
                    hydration.thread.support == thread.support
                ) {
                    bindThread(hydration.thread)
                }
                if (historyJob !== owner) return@launch
                historyCursor = nextCursor

                val existingIds = _messages.mapTo(mutableSetOf()) {
                    it.sdkMessageId ?: it.id
                }
                val pageMessages = withLeftOutStoppedAnswers(
                    withStoppedAnswers(nativeMessages(hydration.messages)),
                    _messages
                )
                val olderMessages = pageMessages.filter { message ->
                    val sdkMessageId = message.sdkMessageId ?: message.id
                    existingIds.add(sdkMessageId)
                }
                currentCoroutineContext().ensureActive()
                if (historyJob !== owner) return@launch
                if (olderMessages.isNotEmpty()) {
                    _messages.addAll(0, olderMessages)
                    if (consentRequiredMessage !=
                        null
                    ) {
                        consentRequiredMessageIndex += olderMessages.size
                    }
                    pageMessages.mapNotNullTo(loadedHistoryMessageIds) { it.sdkMessageId }
                    notifyPrepended()
                } else if (thread.hasPost && nextCursor == null) {
                    notifyLoaded()
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                if (historyJob === owner) notifyErrorEvent()
            } finally {
                if (historyJob === owner) historyJob = null
                updateSupportPolling()
                notifyDelegates { it.onOlderMessagesLoadingChanged() }
                notifySessionIdle()
            }
        }
        historyJob = job
        updateSupportPolling()
        job.start()
        notifyDelegates { it.onOlderMessagesLoadingChanged() }
    }

    internal suspend fun transcribeAudio(audio: String) = client.transcribe(
        AgentV2TranscriptionRequest(audio = audio, lang = LocaleController.activeLanguage.langCode)
    )

    override fun onBridgeUpdate(update: ApiUpdate) {
        val agentUpdate = (update as? ApiUpdate.ApiUpdateAgentV2)?.update ?: return
        if (Looper.myLooper() == Looper.getMainLooper()) {
            handle(agentUpdate)
        } else {
            scope.launch { handle(agentUpdate) }
        }
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.ConfigReceived -> {
                val isVisible = isAgentSupportVisible
                val isStarterHintVisible =
                    isAgentSupportEntryPointVisible(AgentSupportEntryPoint.AGENT_STARTER_HINT)
                val isAvailabilityChanged = isSupportFeatureVisible != isVisible
                // Support that stays open elsewhere can still leave the starter suggestions or come to them; support
                // that opens shows its hint once the handoff check allows it
                val hasStarterHintChanged = isStarterHintSupportVisible != isStarterHintVisible
                isStarterHintSupportVisible = isStarterHintVisible
                if (isAvailabilityChanged) {
                    isSupportFeatureVisible = isVisible
                    isSupportHandoffAllowed = false
                    loadSupportThreads()
                }
                val isHidden = isAvailabilityChanged && !isVisible
                if (isHidden || (hasStarterHintChanged && !isAvailabilityChanged)) notifyHints()
                if (isHidden) notifyDelegates { it.onSupportRequestAvailabilityChanged() }
            }

            is WalletEvent.AccountWillChange,
            is WalletEvent.AccountChanged,
            is WalletEvent.AccountChangedInApp,
            WalletEvent.AccountChangeAborted,
            is WalletEvent.AccountRemoved,
            WalletEvent.AddNewWalletCompletion,
            is WalletEvent.ByChainUpdated,
            is WalletEvent.TemporaryAccountSaved -> openingSupportAuthority = null

            WalletEvent.AppBackground -> {
                isInBackground = true
                chatActivity.setInBackground(true)
                updateSupportPolling()
            }

            WalletEvent.AppForeground -> {
                isInBackground = false
                chatActivity.setInBackground(false)
                if (isChatWithSupport || hasFailedSupportRefresh) shouldRefreshSupportHistory = true
                updateSupportPolling()
            }

            // The copy belongs to the previous wallet's Agent identity; the reset handles the loaded messages
            WalletEvent.AccountsReset -> {
                openingSupportAuthority = null
                dropInitialMenuSupportRequest()
                cacheReadJob?.cancel()
                cacheReadJob = null
                discardCachedMessages()
                initialOpeningPrompts.clear()
                dropConsentRequiredMessage()
                failPendingMessages()
                notifySessionIdle()
            }

            else -> Unit
        }
    }

    fun onDestroy() {
        initialOpeningPrompts.clear()
        deleteQueuedAttachments()
        pendingMessages.clear()
        uploadedAttachments.values.flatten().forEach(AgentSupportAttachmentFiles::delete)
        uploadedAttachments.clear()
        // The message on its way, whose upload the scope's end stops
        activeRun?.pendingMessage?.attachments?.forEach(AgentSupportAttachmentFiles::delete)
        clearIntent?.failedUploads?.values?.forEach { failed ->
            failed.pendingMessage.attachments.forEach(AgentSupportAttachmentFiles::delete)
        }
        clearIntent?.failedQueueAttachments?.values?.flatten()?.forEach(
            AgentSupportAttachmentFiles::delete
        )
        dropFailedUploads()
        dropConsentRequiredMessage()
        failedQueue = null
        supportPollingJob?.cancel()
        refreshJob?.cancel()
        followSupportEvents(false)
        resetActiveRunState()
        WalletCore.unsubscribeFromApiUpdates(ApiUpdate.ApiUpdateAgentV2::class.java, this)
        WalletCore.unregisterObserver(this)
        chatActivity.stop()
        cancelPendingAction()
        historyJob?.cancel()
        historyJob = null
        cancelHostContextRecovery()
        hostContextProvider.stop()
        scope.cancel()
        delegates.clear()
        activeDelegates.clear()
    }

    private fun start() {
        if (isDeletingChat || startupJob?.isActive == true) return
        startupErrorCode = null
        limitRetry?.let(::restoreUserQuotaFailureText)
        limitRetry = null
        actionAvailability.invalidate()
        setState(State.LOADING)
        startupJob = scope.launch {
            try {
                // The sheet may have stored the consent while this read it. The history needs no consent, so a failed
                // read loads it as without consent; what goes to the Agent reads the consent again.
                updateConsent(readConsent() || hasConsent == true)
                if (hasConsent != true && clearIntent != null) {
                    chatActivity.setConsentAccepted(false)
                    cachedHistories.clear()
                    discardCachedMessages()
                    restoreQueuedClearWithoutConsent()
                    setState(State.CONSENT_REQUIRED)
                } else {
                    initializeConversation()
                }
            } catch (e: CancellationException) {
                throw e
            } catch (error: Throwable) {
                failStartup(error)
            } finally {
                startupJob = null
                updateSupportPolling()
                notifySessionIdle()
            }
        }
    }

    private suspend fun initializeConversation() {
        chatActivity.setConsentAccepted(hasConsent == true)
        check(hostContextProvider.start()) { "Host context is unavailable" }
        hydrate()
        if (hasConsent == true) {
            refreshProblemReportAvailability()
            val limitsRequest = loadLimits()
            if (thread.hasPost && hasUnsentOpening) limitsRequest.join()
        }
        if (clearIntent != null) {
            launchPendingClear()
            return
        }
        if (AgentV2EntryPoint.isSupportRequest(initialOpeningEntryPoint)) {
            isSupportHandoffAllowed = isAgentSupportVisible &&
                checkAgentSupportHandoff(client::supportHandoffStatus)
        }
        setState(State.READY)
        enqueueInitialOpeningPrompt()
        sendNextPending()
        notifySessionIdle()
    }

    /**
     * Loads the thread's newest page. A kept chat refreshing takes that page as its history, so older pages load again
     * by scrolling; other loads merge it into the messages shown.
     */
    private suspend fun hydrate(isKeptChatRefresh: Boolean = false) {
        val startingSupport = thread.support
        val loadMessages: suspend (String) -> AgentV2ThreadHydration = { threadId ->
            client.messages(threadId, null, MESSAGE_PAGE_SIZE)
        }
        val threadId = thread.id
        val cacheJob = if (canReadCachedMessages() && canApplyCachedMessages()) {
            scope.launch { showCachedMessages(threadId) }.also { cacheReadJob = it }
        } else {
            null
        }
        val hydration = try {
            if (initialOpeningEntryPoint != null && !thread.hasPost) {
                hydrateAgentOpeningThread(thread, loadMessages)
            } else {
                hydrateAgentThread(thread, loadMessages)
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            if ((error as? AgentV2OperationException)?.error?.code == AGENT_THREAD_NOT_FOUND) {
                cachedHistories.remove(threadId)
                discardCachedMessages()
            } else {
                showCachedMessagesAfterFailure(threadId, cacheJob)
            }
            throw error
        } finally {
            // Any end of the history request makes the device's copy outdated
            cacheJob?.cancel()
            if (cacheReadJob === cacheJob) cacheReadJob = null
        }
        historyJob?.cancel()
        historyJob = null
        hasLoadedHistoryMessages = hasAgentThreadHistory(
            hydration.thread,
            emptyList(),
            hydration.messages
        )
        if (initialOpeningEntryPoint != null && hasLoadedHistoryMessages && !thread.hasPost) {
            initialOpeningEntryPoint = null
            initialOpeningPrompts.clear()
            _messages.removeAll {
                it.id == initialOpeningMessageId || it.id == initialAssistantMessageId
            }
            initialAssistantMessageId = null
        }
        if (hydration.thread.revision > currentRevision() || thread.support == startingSupport ||
            hydration.thread.support == thread.support
        ) {
            bindThread(hydration.thread, isLatestHistory = true, hasHistory = true)
        }
        historyCursor = hydration.nextCursor
        seenHistoryCursors.clear()
        hydration.nextCursor?.let(seenHistoryCursors::add)
        if (clearIntent != null) return
        cachedHistories.storeLoadedPage(
            hydration.thread,
            hydration.messages,
            hasOlder = hydration.nextCursor != null
        )
        val hydratedMessages = withStoppedAnswers(nativeMessages(hydration.messages))
        val shownMessages = _messages.filterNot { it.id in cachedMessageIds }
        val reconciledMessages = withPendingFeedback(
            if (isKeptChatRefresh) {
                // The questions still queued, and those a wallet switch failed with their failure, stay last
                val trailing = trailingMessages()
                val trailingIds = trailing.mapTo(mutableSetOf()) { it.id }
                refreshAgentMessages(
                    shownMessages.filterNot { it.id in trailingIds },
                    hydratedMessages,
                    stoppedAnswers.keys
                ) + trailing
            } else {
                reconcileAgentMessages(shownMessages, hydratedMessages)
            }
        )
        _messages.clear()
        _messages.addAll(reconciledMessages)
        releaseSentAttachments()
        cachedMessageIds = emptySet()
        loadedHistoryMessageIds.clear()
        hydratedMessages.mapNotNullTo(loadedHistoryMessageIds) { it.sdkMessageId }
        loadedOperatorMessageAt = hydration.thread.support?.lastOperatorMessageAt
        if (hydration.thread.revision >= currentRevision() &&
            hydration.thread.support == thread.support
        ) {
            shouldRefreshSupportHistory = false
            hasFailedSupportRefresh = false
        }
        hasHydratedMessages = true
        if (_messages.isEmpty()) scrollPosition = ScrollPosition(ScrollAnchor.Bottom)
        notifyLoaded()
    }

    /** Shows the SDK's copy of the thread's latest messages while its history loads, in a chat that shows nothing yet */
    private suspend fun showCachedMessages(threadId: String) {
        val cached = try {
            client.getCachedMessages(threadId)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            null
        }
        currentCoroutineContext().ensureActive()
        if (cached != null && canApplyCachedMessages()) applyCachedMessages(cached)
    }

    private fun canReadCachedMessages() = canShowCachedMessages &&
        initialOpeningEntryPoint == null && !thread.hasPost && thread.messageCount > 0

    /**
     * A chat its history failed to load, as without a network, shows the device's copy of the history under the
     * failure: the copy read while the history loaded, or one read now in a chat that shows no copy while it loads,
     * whose unread messages the copy can't place but which shows the copy rather than nothing
     */
    private suspend fun showCachedMessagesAfterFailure(threadId: String, cacheJob: Job?) {
        if (cacheJob != null) {
            cacheJob.join()
        } else if (initialOpeningEntryPoint == null && !thread.hasPost && thread.messageCount > 0 &&
            canApplyCachedMessages()
        ) {
            showCachedMessages(threadId)
        }
    }

    /**
     * The copy offers nothing to act on: its actions and suggestions show inactive, its actions load no presentations,
     * and its messages come without rating and without a cursor to load older ones
     */
    private fun applyCachedMessages(cached: AgentV2CachedMessages) {
        if (cached.thread.id != thread.id || cached.thread.hasPost) return
        val messages = cached.messages.mapNotNull { message ->
            mapAgentV2Message(message)?.copy(isComplete = false)
        }
        if (messages.isEmpty()) return
        if (messages.any { it.links.isNotEmpty() }) publishesAnswerLinks = true
        _messages.addAll(messages)
        cachedMessageIds = messages.mapTo(mutableSetOf()) { it.id }
        notifyLoaded()
    }

    /** Whether the message belongs to the device's copy of the history, whose actions and suggestions are inactive */
    internal fun isCachedMessage(messageId: String) = messageId in cachedMessageIds

    private fun canApplyCachedMessages() = !isDeletingChat && clearIntent == null &&
        !hasHydratedMessages && activeRun == null && _messages.isEmpty()

    private fun discardCachedMessages() {
        if (cachedMessageIds.isEmpty()) return
        _messages.removeAll { it.id in cachedMessageIds }
        cachedMessageIds = emptySet()
        notifyLoaded()
    }

    private fun enqueueInitialOpeningPrompt() {
        if (isDeletingChat || (state != State.READY && state != State.RUNNING) ||
            clearIntent != null
        ) {
            return
        }
        var hasDroppedSupportRequest = false
        initialOpeningPrompts.submit(
            { messages, entryPoint, followupText, openingAuthority ->
                val message = messages.first { it.role == AgentMessageRole.USER }
                val assistant = messages.firstOrNull { it.role == AgentMessageRole.ASSISTANT }
                if (AgentV2EntryPoint.isSupportRequest(entryPoint) &&
                    (
                        entryPoint.source == AgentV2SupportRequestSource.MENU.value ||
                            !isSupportRequestVisible
                        )
                ) {
                    initialOpeningEntryPoint = null
                    val authority = openingSupportAuthority
                    openingSupportAuthority = null
                    if (!canStartSupportRequest || authority == null ||
                        !hostContextProvider.isMessageAuthorityCurrent(authority) ||
                        (
                            openingAuthority != null &&
                                openingAuthority.accountId != authority.accountId
                            )
                    ) {
                        _messages.removeAll { it.id == message.id }
                        initialOpeningMessageId = null
                        hasDroppedSupportRequest = true
                        return@submit true
                    }
                    sendNow(AgentPendingMessage(message, entryPoint, authority, null))
                    return@submit true
                }
                val authority = hostContextProvider.captureMessageAuthority()
                    ?: return@submit false
                val post = _messages.firstOrNull { it.newsPost }
                val followup = post?.followups?.firstOrNull { it.text == followupText }
                val followupOf = post?.sdkMessageId?.let { messageId ->
                    followup?.let { AgentV2FollowUpReference(messageId, it.id) }
                }
                initialOpeningEntryPoint = null
                val pendingMessage = AgentPendingMessage(
                    message,
                    entryPoint.takeUnless { thread.hasPost },
                    authority,
                    followupOf,
                    assistantMessageId = assistant?.id
                )
                if (openingAuthority != null && openingAuthority.accountId != authority.accountId) {
                    failQueuedMessages(listOf(pendingMessage))
                } else {
                    pendingMessages.add(pendingMessage)
                }
                true
            },
            state
        )
        if (hasDroppedSupportRequest) notifyLoaded()
    }

    private suspend fun loadHints() {
        val response = try {
            loadAgentV2StarterHints(
                client::getStarterHints,
                hostContextProvider::makeSnapshot
            )
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            null
        }
        currentCoroutineContext().ensureActive()
        availableHints = response?.items?.mapNotNull { hint ->
            localizedAgentV2Hint(hint.id)?.copy(catalogVersion = response.catalogVersion)
        }.orEmpty()
        hasLoadedHints = true
        notifyHints()
    }

    private suspend fun failStartup(error: Throwable) {
        if (clearIntent != null) {
            finishClearFailure(canReturnToReady = false)
            return
        }
        dropInitialMenuSupportRequest()
        startupErrorCode = (error as? AgentV2OperationException)?.error?.code
        val text = when (startupErrorCode) {
            "client_update_required", "device_token_missing", "device_token_invalid",
            "device_token_expired", "profile_id_invalid", "profile_deleted", "network_error",
            "invalid_event" -> agentV2LoadErrorText(startupErrorCode)

            else -> LocaleController.getString("Failed to load chat")
        }
        hideCachedFollowups()
        appendUnavailable(text = text)
        setState(State.ERROR)
    }

    private fun dropInitialMenuSupportRequest() {
        if (!AgentV2EntryPoint.isSupportRequest(initialOpeningEntryPoint) ||
            initialOpeningEntryPoint?.source != AgentV2SupportRequestSource.MENU.value
        ) {
            return
        }
        val messageId = initialOpeningMessageId
        initialOpeningMessageId = null
        initialOpeningEntryPoint = null
        openingSupportAuthority = null
        if (messageId != null) {
            initialOpeningPrompts.removeMessage(messageId)
            removeMessage(messageId)
        }
    }

    /** Under the failure, the device's copy shows no suggestions, which return with the history Retry loads */
    private fun hideCachedFollowups() {
        if (_messages.none { it.id in cachedMessageIds && it.followups.isNotEmpty() }) return
        _messages.forEachIndexed { index, message ->
            if (message.id !in cachedMessageIds) return@forEachIndexed
            _messages[index] = message.copy(followups = emptyList())
        }
        notifyLoaded()
    }

    private fun sendNow(
        pendingMessage: AgentPendingMessage,
        hasRenewedAttachments: Boolean = false
    ) {
        val localMessage = pendingMessage.message
        if (!hostContextProvider.isMessageAuthorityCurrent(pendingMessage.authority)) {
            notifyPendingMessageFailed(pendingMessage)
            sendNextPending()
            return
        }
        val currentThread = thread
        if (!canSendNow()) {
            pendingMessages.add(0, pendingMessage)
            requestHostContextRecovery()
            return
        }

        val isSupportRequest = AgentV2EntryPoint.isSupportRequest(pendingMessage.entryPoint)
        if (isMessageConsentRequired && !isSupportRequest) {
            requestMessageConsent(pendingMessage)
            return
        }
        val run = AgentActiveRun(
            UUID.randomUUID().toString(),
            localMessage.id,
            pendingMessage.authority,
            isSupportRequest = isSupportRequest,
            pendingMessage = pendingMessage,
            editedMessage = localMessage.takeIf { pendingMessage.targetUserMessageId != null },
            editFallbackMessages = pendingMessage.editFallbackMessages,
            regenerationTargetId = pendingMessage.targetAssistantMessageId,
            replacedStoppedAnswerIds = pendingMessage.replacedStoppedAnswerIds,
            hasRenewedAttachments = hasRenewedAttachments
        )
        removeStoppingAnswer()
        activeRun = run
        if (run.regenerationTargetId == null) {
            run.assistantPresentationId = pendingMessage.assistantMessageId
                ?.takeIf { id -> _messages.any { it.id == id } }
                ?: addAssistantPlaceholderUnlessForSupport(isSupportRequest)
            initialAssistantMessageId = null
        }
        // A new question takes the place of one a limit held back, and of questions a wallet switch failed; a support
        // request leaves them
        if (!isSupportRequest) {
            limitRetry?.let(::restoreUserQuotaFailureText)
            limitRetry = null
            failedQueue = null
        }
        setState(State.RUNNING)
        launchRun(run) {
            if (isDeletingChat) {
                removeUnboundAssistantPlaceholder()
                pendingMessages.add(0, pendingMessage)
                resetActiveRunState()
                setState(State.READY)
                return@launchRun null
            }
            val attachmentIds = uploadAttachments(run, currentThread.id, pendingMessage)
                ?: return@launchRun null
            if (activeRun !== run) return@launchRun null
            // A video takes long to upload, and the wallet may have changed meanwhile: the message then waits with its
            // uploaded files as a failure, which Retry sends once its wallet is back, or the cross removes
            if (attachmentIds.isNotEmpty() &&
                !hostContextProvider.isMessageAuthorityCurrent(run.authority)
            ) {
                run.uploadFailure = AgentSupportUploadFailure(
                    AgentSupportUploadFailureReason.OTHER,
                    pendingMessage.attachments.first().kind
                )
                return@launchRun null
            }
            client.startRun(
                clientRunId = run.clientRunId,
                threadId = currentThread.id,
                revision = currentRevision(),
                text = localMessage.text,
                entryPoint = pendingMessage.entryPoint,
                followupOf = pendingMessage.followupOf,
                targetUserMessageId = pendingMessage.targetUserMessageId,
                targetAssistantMessageId = pendingMessage.targetAssistantMessageId,
                attachmentIds = attachmentIds
            )
        }
    }

    /**
     * The ids of the files of [pendingMessage], which a message sent again uploaded before; null when one failed, which
     * [run] then holds
     */
    private suspend fun uploadAttachments(
        run: AgentActiveRun,
        threadId: String,
        pendingMessage: AgentPendingMessage
    ): List<String>? {
        if (pendingMessage.attachments.isEmpty()) return emptyList()
        val messageId = pendingMessage.message.id
        uploadingMessage = pendingMessage
        notifyDelegates { it.onAttachmentUploadChanged(messageId) }
        var attachment = pendingMessage.attachments.first()
        return try {
            pendingMessage.attachments.map { next ->
                attachment = next
                uploadingAttachment = next
                notifyDelegates { it.onAttachmentUploadChanged(messageId) }
                next.attachmentId ?: uploadAgentSupportAttachment(client, threadId, next) {
                    notifyDelegates { it.onAttachmentUploadChanged(messageId) }
                }.also { next.attachmentId = it }
            }.also { uploadedAttachments[messageId] = pendingMessage.attachments }
        } catch (e: CancellationException) {
            throw e
        } catch (error: Throwable) {
            run.uploadFailure = AgentSupportUploadFailure.of(error, attachment.kind)
            null
        } finally {
            finishAttachmentUpload(pendingMessage)
        }
    }

    // The device's copies of sent files go once their bubbles show the history's copies of the files instead
    private fun releaseSentAttachments() {
        uploadedAttachments.entries.removeAll { (messageId, attachments) ->
            val message = _messages.firstOrNull { it.id == messageId }
            val isReplaced = message != null && attachments.none { attachment ->
                message.attachments.any { it.id == attachment.messageAttachment.id }
            }
            if (isReplaced) attachments.forEach(AgentSupportAttachmentFiles::delete)
            isReplaced
        }
    }

    private fun finishAttachmentUpload(pendingMessage: AgentPendingMessage) {
        if (uploadingMessage !== pendingMessage) return
        uploadingMessage = null
        uploadingAttachment = null
        notifyDelegates { it.onAttachmentUploadChanged(pendingMessage.message.id) }
    }

    // The message stays with its files and why they failed, instead of the chat's failure line, until sent again
    private fun holdFailedUpload(run: AgentActiveRun, failure: AgentSupportUploadFailure) {
        val pendingMessage = checkNotNull(run.pendingMessage)
        val messageId = pendingMessage.message.id
        failedUploads[messageId] = AgentFailedUpload(pendingMessage, failure)
        removeUnboundAssistantPlaceholder()
        resetActiveRunState()
        notifyPendingMessageFailed(pendingMessage)
        notifyDelegates { it.onAttachmentUploadChanged(messageId) }
        setState(State.READY)
        sendNextPending()
        notifySessionIdle()
    }

    private fun requestMessageConsent(pending: AgentPendingMessage) {
        consentRequiredMessage = pending
        consentRequiredMessageIndex = _messages.indexOfFirst { it.id == pending.message.id }
            .takeIf { it >= 0 } ?: _messages.size
        removeMessage(pending.message.id)
        notifyDelegates { notifyMessageConsentRequired(it, pending) }
    }

    private fun notifyMessageConsentRequired(delegate: Delegate, pending: AgentPendingMessage) {
        delegate.onMessageConsentRequired(
            // Declined, the message and the questions queued behind it go back to the field in the order they were sent
            (listOf(pending) + pendingMessages).joinToString("\n") { it.message.text },
            onAllowed = {
                if (consentRequiredMessage === pending) {
                    consentRequiredMessage = null
                    _messages.add(
                        consentRequiredMessageIndex.coerceAtMost(_messages.size),
                        pending.message
                    )
                    notifyDelegates { it.onMessageAdded(pending.message) }
                    sendNow(pending)
                }
                true
            },
            // The message leaves the chat for the field, as one the user has not sent yet, with the questions queued
            // behind it, which would only ask again
            onDeclined = {
                if (consentRequiredMessage === pending) {
                    dropConsentRequiredMessage()
                    val queuedMessages = pendingMessages.toList()
                    pendingMessages.clear()
                    queuedMessages.forEach { message ->
                        message.attachments.forEach(AgentSupportAttachmentFiles::delete)
                        removeMessage(message.message.id)
                    }
                    notifySessionIdle()
                }
            },
            isDraft = false
        )
    }

    /** Sends again the question a limit held back, as the same run, once the limit has reset */
    fun retryLimit() {
        val retry = limitRetry ?: return
        if (!canRetryLimit) return
        val authority = hostContextProvider.captureMessageAuthority() ?: return
        val inputPresentationId = retry.inputPresentationId ?: return
        limitRetry = null
        retry.failureMessageId?.let(::removeMessage)
        if (isMessageConsentRequired) {
            requestMessageConsent(checkNotNull(retry.pendingMessage).copy(authority = authority))
            return
        }
        val run = AgentActiveRun(
            retry.clientRunId,
            inputPresentationId,
            authority,
            pendingMessage = retry.pendingMessage?.copy(authority = authority),
            editedMessage = retry.editedMessage,
            editFallbackMessages = retry.editFallbackMessages,
            regenerationTargetId = retry.regenerationTargetId,
            replacedStoppedAnswerIds = retry.replacedStoppedAnswerIds
        )
        // The failed edit restored server history, so its local question needs the canonical replacement
        run.shouldResyncThread = run.editedMessage != null
        removeStoppingAnswer()
        activeRun = run
        if (run.regenerationTargetId == null) {
            run.assistantPresentationId =
                addAssistantPlaceholderUnlessForSupport(isSupportRequest = false)
        }
        setState(State.RUNNING)
        // Without the held run, the question fails as a plain failure
        launchRun(run) { client.retryRun(retry.clientRunId) }
    }

    /**
     * Queues again, for the current wallet, the questions that failed when the user switched wallets. They go after
     * the answer being produced, before the questions queued since.
     */
    fun retryFailedQueue() {
        val failed = failedQueue ?: return
        if (!canRetryFailedQueue) return
        val authority = hostContextProvider.captureMessageAuthority() ?: return
        failedQueue = null
        removeMessage(failed.failureMessageId)
        pendingMessages.addAll(0, failed.messages.map { it.copy(authority = authority) })
        when (state) {
            State.ERROR -> retry()
            State.READY -> sendNextPending()
            else -> Unit
        }
        notifyHints()
    }

    /** Follows [run], which [start] starts, and shows how it ends */
    private fun launchRun(run: AgentActiveRun, start: suspend () -> AgentV2RunResult?) {
        refreshJob?.cancel()
        val threadId = thread.id
        operationJob = scope.launch {
            var hasFailed = false
            try {
                check(hostContextProvider.flushPendingUpdateBeforeRun()) {
                    "agent_host_context_update_failed"
                }
                if (activeRun !== run) return@launch
                check(hostContextProvider.isMessageAuthorityCurrent(run.authority)) {
                    "agent_wallet_authority_changed"
                }
                currentCoroutineContext().ensureActive()
                val result = start()
                if (activeRun !== run) return@launch
                if (result != null && run.bind(result.clientRunId, result.runId)) {
                    if (result.runId != null) admitRun(run)
                    if (run.regenerationTargetId == null) {
                        bindInputSdkId(run.inputPresentationId, result.inputMessageId)
                    }
                    requestRunCancellation()
                    hasFailed = run.hasFailed || result.hasVisibleFailure
                } else {
                    hasFailed = true
                }
            } catch (e: CancellationException) {
                throw e
            } catch (error: Throwable) {
                hasFailed = true
                run.failureCode = (error as? AgentV2OperationException)?.error?.code
            } finally {
                if (operationJob === currentCoroutineContext().job) {
                    operationJob = null
                    notifyFollowupsAndHints()
                }
            }

            if (activeRun !== run) return@launch
            if (run.failureCode == "consent_required" && clearIntent == null) {
                removeUnboundAssistantPlaceholder()
                val isAllowed = readConsent()
                if (activeRun !== run) return@launch
                resetActiveRunState()
                setState(State.READY)
                val pending = checkNotNull(run.pendingMessage)
                if (isAllowed) {
                    acceptConsent()
                    sendNow(pending)
                } else {
                    updateConsent(false)
                    val fallback = run.editFallbackMessages
                    when {
                        // The answer asked again stays, as Regenerate asks nothing without the consent
                        run.regenerationTargetId != null -> Unit

                        // The edit gives the original history back, and the sheet asks for it as one being typed
                        fallback != null -> {
                            val trailing = trailingMessages()
                            _messages.clear()
                            _messages.addAll(fallback + trailing)
                            notifyLoaded()
                            val messageId = checkNotNull(pending.targetUserMessageId)
                            val text = pending.message.text
                            notifyDelegates {
                                it.onMessageConsentRequired(text, {
                                    editMessage(messageId, text)
                                }, {}, isDraft = true)
                            }
                        }

                        else -> requestMessageConsent(pending)
                    }
                }
                return@launch
            }
            // The server drops a file that no message took within an hour and refuses a run that names it: the files
            // upload again, once per send, and the message goes with their new ids while the device still has each
            val resentMessage = run.pendingMessage?.takeIf { message ->
                run.failureCode == "attachment_invalid" && !run.hasRenewedAttachments &&
                    clearIntent == null && message.attachments.isNotEmpty() &&
                    message.attachments.all { it.file.isFile }
            }
            if (resentMessage != null) {
                for (attachment in resentMessage.attachments) {
                    attachment.attachmentId = null
                    attachment.chunkedUpload = null
                }
                removeUnboundAssistantPlaceholder()
                resetActiveRunState()
                setState(State.READY)
                sendNow(resentMessage, hasRenewedAttachments = true)
                return@launch
            }
            if (hasFailed) {
                removeEmptyAssistantPlaceholder()
            } else if (!run.hasStartedAssistant) {
                removeUnboundAssistantPlaceholder()
            }
            finalizeStreamingMessages()
            if (activeRun !== run) return@launch
            clearIntent?.let { intent ->
                val pendingMessage = run.pendingMessage
                val failure = run.uploadFailure
                if (pendingMessage != null && failure != null) {
                    intent.failedUploads[pendingMessage.message.id] =
                        AgentFailedUpload(pendingMessage, failure)
                }
            }
            if (continuePendingClearAfterRun(run)) return@launch
            run.uploadFailure?.let { failure ->
                holdFailedUpload(run, failure)
                return@launch
            }
            if (hasFailed || (!run.hasStartedAssistant && !run.hasDeliveredToSupport)) {
                notifyDelegates { it.onOutgoingMessageFailed(run.inputPresentationId) }
            }
            val failure = if (hasFailed) {
                val resetAt = run.limitRetry?.resetAt?.takeIf { it > now() }
                appendUnavailable(
                    run.failureCode,
                    agentV2ErrorText(run.failureCode, resetAt?.let(::Date))
                )
            } else {
                null
            }
            if (run.isSupportRequest && failure != null) {
                failedSupportRequestIds += listOf(run.inputPresentationId, failure.id)
            }
            run.limitRetry?.takeIf { hasFailed }?.let { retry ->
                val heldRetry = retry.copy(
                    inputPresentationId = run.inputPresentationId,
                    failureMessageId = failure?.id,
                    editedMessage = run.editedMessage,
                    editFallbackMessages = run.editFallbackMessages,
                    regenerationTargetId = run.regenerationTargetId,
                    replacedStoppedAnswerIds = run.replacedStoppedAnswerIds,
                    pendingMessage = run.pendingMessage
                )
                limitRetry = heldRetry.copy(isHoldingQueue = isBlockedByLimit(heldRetry))
                onLimitsChanged()
            }
            if (hasFailed && (
                    run.failureCode == AGENT_THREAD_REVISION_CONFLICT ||
                        run.editedMessage != null ||
                        (run.regenerationTargetId != null && run.isEditAdmitted)
                    )
            ) {
                run.shouldResyncThread = true
            }
            if (hasFailed && !run.isEditAdmitted) run.replacedStoppedAnswerIds = emptySet()
            val didRecoverThread = !run.shouldResyncThread || resyncThread(run, failure)
            if (activeRun !== run) return@launch
            if (continuePendingClearAfterRun(run)) return@launch
            if (!didRecoverThread) {
                resetActiveRunState()
                appendUnavailable()
                setState(State.ERROR)
                notifySessionIdle()
                return@launch
            }
            val didFlushHostContext = hostContextProvider.flushDeferredDynamicUpdate()
            if (activeRun !== run) return@launch
            if (continuePendingClearAfterRun(run)) return@launch
            if (!didFlushHostContext) {
                resetActiveRunState()
                appendUnavailable()
                setState(State.ERROR)
                notifySessionIdle()
                return@launch
            }
            resetActiveRunState()
            setState(State.READY)
            sendNextPending()
            notifySessionIdle()
        }
    }

    private fun sendNextPending() {
        enqueueInitialOpeningPrompt()
        // A question a limit held back goes by itself, ahead of the queue behind it, once it resets
        val isQueueHeld = limitRetry?.isHoldingQueue == true
        // A limit holds the queue, rather than each question meeting it again. While the wallet's
        // authority is published again, the queue waits for `bindQueueToMessageAuthority`.
        val message = pendingMessages.firstOrNull()?.takeIf {
            !isQueueHeld && canSendNow() && !isPendingBlockedByLimit(it) &&
                hostContextProvider.isMessageAuthorityCurrent(it.authority)
        }
        if (message != null) {
            pendingMessages.removeAt(0)
            notifyDelegates { it.onPendingMessageActivated(message.message.id) }
            sendNow(message)
        } else if (isQueueHeld && pendingMessages.isNotEmpty() && canRetryLimit) {
            retryLimit()
        } else if (!isInputBlockedByLimit) {
            requestHostContextRecovery()
        }
    }

    // The daily quota and the Agent's capacity don't hold back a support request, as the server skips them for it
    private fun isPendingBlockedByLimit(pendingMessage: AgentPendingMessage) =
        if (AgentV2EntryPoint.isSupportRequest(pendingMessage.entryPoint)) {
            isRateLimitWaiting
        } else {
            isInputBlockedByLimit
        }

    // The queue waits out a wallet change under way, which decides it once it ends
    private fun requestHostContextRecovery() {
        if (
            state != State.READY ||
            pendingMessages.isEmpty() ||
            hostContextRecoveryJob?.isActive == true ||
            !hostContextProvider.canRecoverAuthorityContext() ||
            hostContextProvider.captureMessageAuthority() == null
        ) {
            return
        }
        hostContextRecoveryJob = scope.launch {
            val didRecover = try {
                hostContextProvider.recoverAuthorityContext()
            } catch (e: CancellationException) {
                throw e
            } finally {
                if (hostContextRecoveryJob === currentCoroutineContext().job) {
                    hostContextRecoveryJob = null
                }
            }
            if (state != State.READY || pendingMessages.isEmpty()) {
                notifySessionIdle()
                return@launch
            }
            when {
                didRecover && hasCurrentAuthority() -> sendNextPending()

                hostContextProvider.captureMessageAuthority() == null -> Unit

                else -> {
                    failPendingMessages()
                    appendUnavailable()
                    setState(State.ERROR)
                }
            }
            notifySessionIdle()
        }
    }

    private fun canSendNow() =
        !isDeletingChat && consentRequiredMessage == null && state == State.READY &&
            operationJob?.isActive != true &&
            actionJob?.isActive != true &&
            hasCurrentAuthority()

    private fun hasCurrentAuthority() = hostContextProvider.captureActionAuthority() != null

    private fun bindActiveRun(clientRunId: String, runId: String?, threadId: String?): Boolean {
        if (!hasActiveRunOperation()) return false
        val currentThreadId = thread.id
        if (threadId != null && threadId != currentThreadId) return false
        return activeRun?.bind(clientRunId, runId) == true
    }

    private fun matchesActiveRun(clientRunId: String, runId: String, threadId: String): Boolean =
        hasActiveRunOperation() &&
            thread.id == threadId &&
            activeRun?.matches(clientRunId, runId) == true

    private fun hasActiveRunOperation() = activeRun?.inputPresentationId != null &&
        operationJob?.isActive == true &&
        (state == State.RUNNING || state == State.CLEARING)

    private suspend fun continuePendingClearAfterRun(run: AgentActiveRun): Boolean {
        if (clearIntent == null) return false
        cancellationJob?.join()
        if (activeRun !== run) return true
        resetActiveRunState()
        launchPendingClear()
        notifySessionIdle()
        return true
    }

    private fun handle(update: AgentV2Update) {
        val currentThreadId = thread.id
        when (update) {
            is AgentV2Update.RunStarted -> {
                if (!bindActiveRun(update.clientRunId, update.runId, update.threadId)) return
                revision = update.threadRevision
                activeRun?.let { run ->
                    // The SDK requires `run_start` before all other sequenced stream events
                    run.hasReceivedStreamEvent = true
                    admitRun(run)
                    if (run.regenerationTargetId == null) {
                        bindInputSdkId(run.inputPresentationId, update.inputMessageId)
                    }
                }
                requestRunCancellation()
            }

            is AgentV2Update.MessageStarted -> {
                if (
                    !matchesActiveRun(update.clientRunId, update.runId, update.threadId) ||
                    update.contentKind !in setOf("markdown", "semantic") ||
                    clearIntent != null
                ) {
                    return
                }
                activeRun?.hasStartedAssistant = true
                val message = ensureAssistantMessage(update.messageId)
                replaceMessage(
                    message.copy(isAwaitingSemanticContent = update.contentKind == "semantic")
                )
            }

            is AgentV2Update.TextDelta -> {
                if (
                    !matchesActiveRun(update.clientRunId, update.runId, update.threadId) ||
                    clearIntent != null
                ) {
                    return
                }
                activeRun?.hasStartedAssistant = true
                val message = ensureAssistantMessage(update.messageId)
                val text = message.text + update.delta
                replaceMessage(message.copy(text = text))
                notifyDelegates { it.onStreamingUpdate(message.id) }
            }

            is AgentV2Update.AnswerTablesChanged -> {
                if (!matchesActiveRun(update.clientRunId, update.runId, update.threadId) ||
                    clearIntent != null
                ) {
                    return
                }
                val message = ensureAssistantMessage(update.messageId)
                replaceMessage(
                    message.copy(
                        answerTables = update.tables,
                        tableReferences = update.tableReferences
                    )
                )
                notifyDelegates { it.onStreamingUpdate(message.id) }
            }

            is AgentV2Update.AnswerLinkAdded -> {
                if (!matchesActiveRun(update.clientRunId, update.runId, update.threadId) ||
                    clearIntent != null
                ) {
                    return
                }
                // The link arrives before the text that carries its label
                publishesAnswerLinks = true
                val message = ensureAssistantMessage(update.messageId)
                replaceMessage(message.copy(links = message.links + update.link))
                notifyDelegates { it.onStreamingUpdate(message.id) }
            }

            is AgentV2Update.MessageContentEnded -> {
                if (
                    !matchesActiveRun(update.clientRunId, update.runId, update.threadId) ||
                    clearIntent != null
                ) {
                    return
                }
                finishMessageContent(update.messageId, shouldWaitForSemanticContent = true)
            }

            is AgentV2Update.MessageCompleted -> {
                if (
                    !matchesActiveRun(update.clientRunId, update.runId, update.threadId) ||
                    clearIntent != null
                ) {
                    return
                }
                if (update.finishReason == "delivered_to_support") {
                    activeRun?.let { run ->
                        run.hasDeliveredToSupport = true
                        bindInputSdkId(run.inputPresentationId, update.messageId)
                    }
                    removeUnboundAssistantPlaceholder()
                    finishMessageContent(update.messageId)
                    return
                }
                finishMessageContent(update.messageId)
                // An answer the agent finished without a client tool is still stored as complete
                if (update.finishReason == "complete" ||
                    update.finishReason == "tool_unavailable"
                ) {
                    val message = updateMessage(update.messageId) { it.copy(isComplete = true) }
                    message?.let {
                        notifyDelegates { delegate -> delegate.onStreamingUpdate(it.id) }
                    }
                }
            }

            is AgentV2Update.FollowupsAvailable -> {
                if (
                    !matchesActiveRun(update.clientRunId, update.runId, update.threadId) ||
                    clearIntent != null
                ) {
                    return
                }
                activeRun?.hasStartedAssistant = true
                val message = ensureAssistantMessage(update.messageId)
                if (message.followups == update.items) return
                replaceMessage(message.copy(followups = update.items))
                val shouldAnimate = message.followups.isEmpty() &&
                    visibleFollowups(message.id).isNotEmpty()
                notifyDelegates { it.onFollowupsChanged(message.id, shouldAnimate) }
                notifyHints()
            }

            is AgentV2Update.ActionAvailable -> {
                if (
                    !matchesActiveRun(update.clientRunId, update.runId, update.threadId) ||
                    clearIntent != null
                ) {
                    return
                }
                val authority = hostContextProvider.captureActionAuthority() ?: return
                scope.launch {
                    if (availableActions(update.messageId, listOf(update.action), authority)
                            .isNotEmpty()
                    ) {
                        addAvailableAction(update)
                    }
                }
            }

            is AgentV2Update.SemanticContentAvailable -> {
                if (
                    !matchesActiveRun(update.clientRunId, update.runId, update.threadId) ||
                    clearIntent != null
                ) {
                    return
                }
                activeRun?.hasStartedAssistant = true
                val message = ensureAssistantMessage(update.messageId)
                val text = agentV2SemanticText(update.content)
                replaceMessage(message.copy(text = text, isAwaitingSemanticContent = false))
                notifyDelegates { it.onStreamingUpdate(message.id) }
            }

            is AgentV2Update.RunFailed -> {
                if (!bindActiveRun(update.clientRunId, update.runId, update.threadId)) return
                val run = activeRun ?: return
                if (run.hasStartedAssistant) finalizeStreamingMessages()
                run.hasFailed = true
                run.failureCode = update.code
                run.limitRetry = update.takeUnless { run.isSupportRequest }
                    ?.toLimitRetry(run.hasReceivedStreamEvent, now(), run.authority)
                update.resetAt?.takeIf { run.isSupportRequest && update.code == "rate_limited" }
                    ?.let { resetAt ->
                        rateLimitResetAt = maxOf(rateLimitResetAt ?: 0L, resetAt)
                        onLimitsChanged()
                    }
                run.shouldResyncThread = run.shouldResyncThread ||
                    requiresAgentV2ThreadResync(update.code)
            }

            is AgentV2Update.RunCancelled -> {
                if (!matchesActiveRun(update.clientRunId, update.runId, update.threadId)) return
                if (activeRun?.hasStartedAssistant == true) finalizeStreamingMessages()
            }

            is AgentV2Update.WalletAuthorityChanged -> {
                if (update.threadId != null && update.threadId != currentThreadId) return
                invalidateAuthorityBoundActions()
                // The SDK forgets the held question when this thread changes, and keeps it while
                // the wallet it was asked for stays
                if (update.threadId != null) dropLimitRetry()
                appendAccountChangeMarker()
            }

            is AgentV2Update.ThreadChanged -> {
                if (update.threadId == currentThreadId && update.thread.id == currentThreadId) {
                    bindThread(update.thread)
                }
            }

            is AgentV2Update.RuntimeReady -> {
                chatActivity.onRuntimeReady()
                // A new SDK runtime starts with no stream asked for, so a chat still following support asks again
                if (isFollowingSupportEvents) {
                    setSupportStreamOpen(false)
                    updateSupportPolling()
                    requestSupportEvents(true)
                }
            }

            is AgentV2Update.SupportChanged -> {
                if (update.threadId != currentThreadId) return
                // One operator action can change the chat several times in a row, which one history read shows
                supportChangeJob?.cancel()
                supportChangeJob = scope.launch {
                    delay(SUPPORT_CHANGE_DEBOUNCE_MS)
                    if (thread.id == update.threadId) requestSupportHistoryRefresh()
                }
            }

            is AgentV2Update.SupportEventsState -> {
                if (!isFollowingSupportEvents || update.isOpen == isSupportStreamOpen) return
                setSupportStreamOpen(update.isOpen)
                // The stream does not replay what changed before it opened, so the chat reads its history once
                if (update.isOpen) requestSupportHistoryRefresh() else updateSupportPolling()
            }

            is AgentV2Update.RunActivityChanged -> {
                if (!matchesActiveRun(update.clientRunId, update.runId, update.threadId) ||
                    update.event.runId != update.runId ||
                    clearIntent != null
                ) {
                    return
                }
                val text = getAgentV2RunActivityText(update.event) ?: return
                val presentationId = activeRun?.assistantPresentationId ?: return
                val message = _messages.firstOrNull { it.matchesMessageId(presentationId) }
                    ?.takeIf { it.isStreaming && it.activityText != text }
                    ?: return
                replaceMessage(message.copy(activityText = text))
                notifyDelegates { it.onStreamingUpdate(message.id) }
            }

            is AgentV2Update.AvailabilityChanged -> {
                availability = update.availability
                onLimitsChanged()
            }

            is AgentV2Update.UserQuotaChanged -> {
                userQuota = update.quota
                onLimitsChanged()
            }

            is AgentV2Update.ToolActivityChanged,
            is AgentV2Update.WalletContextChanged -> Unit
        }
    }

    private fun admitRun(run: AgentActiveRun) {
        if (run.isEditAdmitted) return
        run.isEditAdmitted = true
        run.replacedStoppedAnswerIds.forEach(stoppedAnswers::remove)
        run.inputPresentationId?.let { id ->
            val message = _messages.firstOrNull { it.id == id }
            if (message?.role == AgentMessageRole.USER && message.isStreaming) {
                replaceMessage(message.copy(isStreaming = false))
                notifyDelegates { it.onStreamingUpdate(id) }
            }
        }
        if (run.isSupportRequest) requeueHeldQuestion()
        val targetId = run.regenerationTargetId ?: return
        val retained = agentMessagesBeforeRegeneration(
            _messages,
            targetId,
            pendingMessages.map { it.message }
        ) ?: return
        for (removed in _messages.filterNot { it in retained }.asReversed()) {
            _messages.remove(removed)
            notifyDelegates { it.onMessageRemoved(removed.id) }
        }
        run.assistantPresentationId = addAssistantPlaceholder()
    }

    /**
     * The SDK forgets the question a limit held back once a support request is admitted. The question goes to the
     * queue, after the request, and is asked again once the chat can send it; an edit or a regeneration is dropped.
     */
    private fun requeueHeldQuestion() {
        val retry = limitRetry ?: return
        limitRetry = null
        val message = _messages.firstOrNull { it.id == retry.inputPresentationId }
            ?.takeIf { retry.editedMessage == null && retry.regenerationTargetId == null }
        if (message != null) {
            retry.failureMessageId?.let(::removeMessage)
            removeMessage(message.id)
            _messages.add(message)
            pendingMessages.add(0, AgentPendingMessage(message, null, retry.authority))
            notifyDelegates { it.onMessageAdded(message) }
        } else {
            restoreUserQuotaFailureText(retry)
        }
        onLimitsChanged()
    }

    private fun ensureAssistantMessage(messageId: String): AgentMessage =
        findOrAddAssistantMessage(messageId).also { activeRun?.answerMessageIds?.add(it.id) }

    private fun findOrAddAssistantMessage(messageId: String): AgentMessage {
        _messages.firstOrNull { it.matchesMessageId(messageId) }?.let { return it }
        activeRun?.assistantPresentationId?.let { presentationId ->
            updateMessage(presentationId) { message ->
                message.copy(sdkMessageId = messageId)
            }?.let { return it }
        }
        val message = AgentMessage(
            id = messageId,
            sdkMessageId = messageId,
            role = AgentMessageRole.ASSISTANT,
            text = "",
            isStreaming = true
        )
        val index = activeRunOutputInsertionIndex(
            _messages,
            activeRun?.inputPresentationId,
            trailingMessages()
        )
        _messages.add(index, message)
        notifyDelegates { it.onMessageAdded(message) }
        return message
    }

    /**
     * The answer's placeholder, which shows the Agent thinking. A message to support, which a support
     * request or a chat that support has sends, gets no answer from the Agent and so none.
     */
    private fun addAssistantPlaceholderUnlessForSupport(isSupportRequest: Boolean): String? =
        if (isSupportRequest || isChatWithSupport) null else addAssistantPlaceholder()

    private fun addAssistantPlaceholder(): String {
        val message = AgentMessage(
            id = "local-${UUID.randomUUID()}",
            role = AgentMessageRole.ASSISTANT,
            text = "",
            isStreaming = true
        )
        val index = activeRunOutputInsertionIndex(
            _messages,
            activeRun?.inputPresentationId,
            trailingMessages()
        )
        _messages.add(index, message)
        notifyDelegates { it.onMessageAdded(message) }
        return message.id
    }

    private fun removeMessage(id: String) {
        val index = _messages.indexOfFirst { it.id == id }
        if (index < 0) return
        _messages.removeAt(index)
        notifyDelegates { it.onMessageRemoved(id) }
    }

    private fun removeUnboundAssistantPlaceholder() {
        val presentationId = activeRun?.assistantPresentationId ?: return
        val index = _messages.indexOfFirst { message ->
            message.id == presentationId && message.sdkMessageId == null
        }
        if (index < 0) return
        activeRun?.assistantPresentationId = null
        val message = _messages.removeAt(index)
        notifyDelegates { it.onMessageRemoved(message.id) }
        notifyHints()
    }

    private fun removeEmptyAssistantPlaceholder() {
        val presentationId = activeRun?.assistantPresentationId ?: return
        val index = _messages.indexOfFirst { message ->
            message.id == presentationId &&
                message.role == AgentMessageRole.ASSISTANT &&
                !message.hasText &&
                message.deeplinks.isEmpty() &&
                message.followups.isEmpty()
        }
        if (index < 0) return
        activeRun?.assistantPresentationId = null
        val message = _messages.removeAt(index)
        notifyDelegates { it.onMessageRemoved(message.id) }
        notifyHints()
    }

    private suspend fun nativeMessages(
        messages: List<AgentV2PersistedMessage>
    ): List<AgentMessage> {
        val authority = hostContextProvider.captureActionAuthority()
        val actionContext = actionAvailability.context
        val mapped = messages.mapNotNull { message ->
            val actions = availableActions(message.id, message.actions.orEmpty(), authority)
            // A stopped answer the server saved empty keeps its place, which `withStoppedAnswers` fills with its text
            mapAgentV2Message(message, actions)
                ?: stoppedAnswers[message.id]?.copy(
                    id = message.id,
                    sdkMessageId = message.id,
                    text = ""
                )
        }
        if (mapped.any { it.links.isNotEmpty() }) publishesAnswerLinks = true
        return if (actionContext === actionAvailability.context &&
            (authority == null || hostContextProvider.isActionAuthorityCurrent(authority))
        ) {
            mapped
        } else {
            mapped.map { it.copy(deeplinks = emptyList()) }
        }
    }

    private suspend fun availableActions(
        messageId: String,
        actions: List<AgentV2Action>,
        authority: AgentV2AuthorityBinding?
    ): List<AgentV2Action> {
        if (authority == null || !hostContextProvider.isActionAuthorityCurrent(authority)) {
            return emptyList()
        }
        val available = actionAvailability.filterAvailable(messageId, actions)
        return available.takeIf { hostContextProvider.isActionAuthorityCurrent(authority) }
            .orEmpty()
    }

    private fun addAvailableAction(update: AgentV2Update.ActionAvailable) {
        if (update.threadId != thread.id || clearIntent != null) return
        val message = updateMessage(update.messageId) { message ->
            val action = AgentDeeplink(
                title = update.action.title,
                actionId = update.action.id
            )
            message.copy(
                deeplinks = message.deeplinks.filterNot {
                    it.actionId == update.action.id
                } + action
            )
        }
        message?.let { updated ->
            notifyDelegates { it.onStreamingUpdate(updated.id) }
        }
    }

    private suspend fun openResolvedAction(
        action: AgentV2ResolvedAction,
        authority: AgentV2AuthorityBinding
    ) {
        if (action is AgentV2ResolvedAction.OpenDapp) {
            val delegate = liveDelegates(activeDelegates).lastOrNull() ?: return
            val site = suspendCancellableCoroutine<MExploreSite?> { continuation ->
                WalletCore.loadExploreSites { _, sites, _ ->
                    if (continuation.isActive) {
                        continuation.resume(
                            sites?.firstOrNull {
                                it.url == action.url &&
                                    it.canBeShown
                            }
                        )
                    }
                }
            }
            currentCoroutineContext().ensureActive()
            if (!hostContextProvider.isActionAuthorityCurrent(authority) ||
                delegate !in liveDelegates(activeDelegates)
            ) {
                return
            }
            if (site != null) delegate.onOpenDapp(site) else notifyActionUnavailable()
            return
        }
        if (action is AgentV2ResolvedAction.Inactive) {
            notifyActionUnavailable(action.reason)
            return
        }
        if (action is AgentV2ResolvedAction.OpenSwap &&
            listOfNotNull(action.tokenInId, action.tokenOutId).any {
                TokenStore.swapAssetsMap?.containsKey(it) != true
            }
        ) {
            notifyActionUnavailable()
            return
        }
        val url = buildAgentActionUrl(action)
        url?.let {
            WalletCore.notifyEvent(
                WalletEvent.OpenUrl(it, source = DeeplinkOpenSource.AGENT)
            )
        } ?: notifyActionUnavailable()
    }

    /** [hasHistory]: the thread comes with the newest messages, which the chat now holds */
    private fun bindThread(
        nextThread: AgentV2ThreadSummary,
        isLatestHistory: Boolean = false,
        hasHistory: Boolean = false
    ) {
        if (thread.id != nextThread.id) return
        if ((thread.support != null || nextThread.support != null) &&
            nextThread.revision < currentRevision()
        ) {
            return
        }
        val nextNews = nextThread.news
        val updatedThread = nextThread.copy(
            news = nextNews?.copy(
                body = nextNews.body ?: thread.news?.body,
                sources = nextNews.sources ?: thread.news?.sources
            ) ?: thread.news
        )
        val hasChanged = thread != updatedThread
        // A rating changes nothing of the chat's support but the line that asks for it
        val hasSupportChanged =
            thread.support?.copy(rating = null) != updatedThread.support?.copy(rating = null)
        // A failed final read leaves the replies of a closed support chat to load
        val isSupportSummary = !hasHistory && (
            isChatWithSupport || hasFailedSupportRefresh ||
                updatedThread.support?.state.let { it == "waiting" || it == "operator" }
            )
        historyMessageCount = if (isSupportSummary) {
            // A summary confirms only the messages the chat holds
            minOf(
                updatedThread.messageCount,
                unloadedMessageCount +
                    _messages.count { it.sdkMessageId != null && it.supportEvent == null }
            )
        } else {
            updatedThread.messageCount
        }
        val wasChatWithSupport = isChatWithSupport
        thread = updatedThread
        revision = updatedThread.revision
        if (wasChatWithSupport && !isChatWithSupport) loadSupportThreads()
        if (hasSupportChanged) notifyFollowupsAndHints()
        // The quota and capacity hold back no message while support has the chat
        if (isChatWithSupport != wasChatWithSupport) onLimitsChanged()
        if (hasChanged) notifyDelegates { it.onThreadChanged(updatedThread) }
        if (hasSupportChanged && !isLatestHistory) {
            requestSupportHistoryRefresh()
        } else {
            updateSupportPolling()
        }
    }

    /** Replaces the history with the server's; the [failure] shown for an edit or a regeneration stays after it */
    private suspend fun resyncThread(run: AgentActiveRun, failure: AgentMessage? = null): Boolean {
        val history = fetchCanonicalHistory()
        if (activeRun !== run) return false
        if (history == null) {
            if (!run.isEditAdmitted && clearIntent == null) {
                run.editFallbackMessages?.let { fallback ->
                    val trailing = trailingMessages()
                    _messages.clear()
                    _messages.addAll(fallback + trailing)
                    notifyLoaded()
                }
            }
            return false
        }
        applyCanonicalHistoryPosition(history)
        val historyMessages = withStoppedAnswers(history.messages)
        val reconciledMessages = withPendingFeedback(
            if (run.editedMessage != null || run.regenerationTargetId != null) {
                val existingBySdkId = _messages.associateBy { it.sdkMessageId ?: it.id }
                val keepLiveLinks =
                    failure == null && hostContextProvider.isMessageAuthorityCurrent(run.authority)
                historyMessages.map { message ->
                    val existing =
                        existingBySdkId[message.sdkMessageId ?: message.id] ?: return@map message
                    // The live answer can end with a form link that history keeps only as text.
                    val linkEnd = existing.links.lastOrNull()?.let { it.textOffset + it.textLength }
                    val keepLink = keepLiveLinks && existing.id in run.answerMessageIds &&
                        existing.isComplete && existing.text == message.text &&
                        linkEnd == message.text.length &&
                        existing.links.dropLast(1) == message.links
                    message.copy(
                        id = existing.id,
                        links = if (keepLink) existing.links else message.links
                    )
                } + listOfNotNull(failure) + trailingMessages()
            } else {
                reconcileAgentMessages(_messages, historyMessages)
            }
        )
        if (clearIntent == null && reconciledMessages != _messages) {
            _messages.clear()
            _messages.addAll(reconciledMessages)
            releaseSentAttachments()
            notifyLoaded()
        }
        return true
    }

    private suspend fun refreshThreadRevisionForClear(threadId: String): Boolean {
        val refreshedThread = client.messages(threadId, null, 1).thread
        if (refreshedThread.id != threadId) return false
        bindThread(refreshedThread)
        return true
    }

    private suspend fun finishClearFailure(canReturnToReady: Boolean = true) {
        val intent = clearIntent ?: return
        val canonicalMessages = restoreCanonicalHistory()
        restoreClearPresentation(
            intent,
            agentHistoryAfterClearFailure(canonicalMessages, intent.fallbackMessages)
        )
        appendUnavailable()
        val nextState = if (canReturnToReady && canonicalMessages != null) {
            State.READY
        } else {
            State.ERROR
        }
        setState(nextState)
    }

    private fun restoreQueuedClearWithoutConsent() {
        val intent = clearIntent ?: return
        restoreClearPresentation(intent, intent.fallbackMessages)
    }

    private fun restoreClearPresentation(intent: ClearIntent, messages: List<AgentMessage>) {
        failedUploads.putAll(intent.failedUploads)
        // The bubbles of a wallet switch's failed messages come back, so the chat holds their files until it closes
        uploadedAttachments.putAll(intent.failedQueueAttachments)
        _messages.clear()
        _messages.addAll(withPendingFeedback(messages))
        scrollPosition = intent.fallbackScrollPosition
        clearIntent = null
        notifyLoaded()
    }

    private suspend fun restoreCanonicalHistory(): List<AgentMessage>? {
        val history = fetchCanonicalHistory() ?: return null
        applyCanonicalHistoryPosition(history)
        return history.messages
    }

    private data class CanonicalHistory(
        val thread: AgentV2ThreadSummary,
        val messages: List<AgentMessage>,
        val hasMessages: Boolean,
        val loadedOperatorMessageAt: String?
    )

    private suspend fun fetchCanonicalHistory(): CanonicalHistory? {
        val threadId = thread.id
        return try {
            val pages = mutableListOf<List<AgentV2PersistedMessage>>()
            var loadedOperatorMessageAt: String? = null
            val cursors = mutableSetOf<String>()
            var cursor: String? = null
            var hydration: AgentV2ThreadHydration
            do {
                hydration = client.messages(threadId, cursor, MESSAGE_PAGE_SIZE)
                check(hydration.thread.id == threadId) { "Unexpected Agent thread" }
                if (pages.isEmpty()) {
                    loadedOperatorMessageAt =
                        hydration.thread.support?.lastOperatorMessageAt
                }
                pages.add(hydration.messages)
                cursor = hydration.nextCursor
                check(cursor == null || cursors.add(cursor)) { "Repeated Agent message cursor" }
            } while (cursor != null)
            val messages = pages.asReversed().flatten()
            cachedHistories.storeLoadedPage(hydration.thread, messages, hasOlder = false)
            CanonicalHistory(
                hydration.thread,
                nativeMessages(messages),
                hasAgentThreadHistory(hydration.thread, emptyList(), messages),
                loadedOperatorMessageAt
            )
        } catch (e: CancellationException) {
            throw e
        } catch (e: AgentV2OperationException) {
            if (e.error.code == AGENT_THREAD_NOT_FOUND) cachedHistories.remove(threadId)
            null
        } catch (_: Throwable) {
            null
        }
    }

    private fun applyCanonicalHistoryPosition(history: CanonicalHistory) {
        historyJob?.cancel()
        historyJob = null
        hasLoadedHistoryMessages = history.hasMessages
        loadedHistoryMessageIds.clear()
        history.messages.mapNotNullTo(loadedHistoryMessageIds) { it.sdkMessageId }
        loadedOperatorMessageAt = history.loadedOperatorMessageAt
        bindThread(history.thread, hasHistory = true)
        historyCursor = null
        seenHistoryCursors.clear()
    }

    private fun currentRevision() = maxOf(revision, thread.revision)

    private fun updateMessage(
        messageId: String,
        update: (AgentMessage) -> AgentMessage
    ): AgentMessage? {
        val index = _messages.indexOfFirst { it.matchesMessageId(messageId) }
        if (index < 0) return null
        return update(_messages[index]).also { _messages[index] = it }
    }

    private fun replaceMessage(message: AgentMessage) {
        updateMessage(message.id) { message }
    }

    private fun bindInputSdkId(presentationId: String?, sdkMessageId: String?) {
        if (presentationId == null || sdkMessageId == null) return
        updateMessage(presentationId) { message ->
            message.copy(sdkMessageId = sdkMessageId)
        }
    }

    private fun canonicalMessageId(messageId: String) = _messages
        .firstOrNull { it.matchesMessageId(messageId) }
        ?.sdkMessageId
        ?: messageId

    private fun finishMessageContent(
        messageId: String,
        shouldWaitForSemanticContent: Boolean = false
    ) {
        val message = _messages.firstOrNull { it.matchesMessageId(messageId) } ?: return
        if (!message.isStreaming ||
            (shouldWaitForSemanticContent && message.isAwaitingSemanticContent)
        ) {
            return
        }
        replaceMessage(message.copy(isStreaming = false, isAwaitingSemanticContent = false))
        notifyDelegates { it.onStreamingFinished(message.id) }
    }

    private fun finalizeStreamingMessages() {
        for (index in _messages.indices) {
            val current = _messages[index]
            if (current.isStreaming && !initialOpeningPrompts.containsMessage(current.id) &&
                pendingMessages.none {
                    it.message.id == current.id || it.assistantMessageId == current.id
                }
            ) {
                val message = _messages[index].copy(
                    isStreaming = false,
                    isAwaitingSemanticContent = false
                )
                _messages[index] = message
                notifyDelegates { it.onStreamingFinished(message.id) }
            }
        }
    }

    /**
     * Keeps what [run] has shown as a finished answer, and drops its answers that show nothing. A question the run
     * didn't answer gives its place back, as a failed one does, so an edit or a regeneration shows the rows it hid.
     */
    private fun keepStoppedAnswer(run: AgentActiveRun) {
        val fallback = run.editFallbackMessages
        if (fallback != null && !run.isEditAdmitted) {
            val trailing = trailingMessages()
            _messages.clear()
            _messages.addAll(fallback + trailing)
            notifyLoaded()
        } else {
            for (message in _messages.toList()) {
                if (message.role != AgentMessageRole.ASSISTANT ||
                    (!message.isStreaming && message.id !in run.answerMessageIds) ||
                    initialOpeningPrompts.containsMessage(message.id) ||
                    pendingMessages.any { it.assistantMessageId == message.id }
                ) {
                    continue
                }
                keepStoppedAnswerMessage(message)
            }
            finalizeStreamingMessages()
        }
        if (!run.hasStartedAssistant) {
            notifyDelegates { it.onOutgoingMessageFailed(run.inputPresentationId) }
        }
    }

    private fun keepStoppedAnswerMessage(message: AgentMessage) {
        if (!message.hasText && message.answerTables.isEmpty() && message.deeplinks.isEmpty()) {
            // The Agent's indicator takes the Stop before it goes, unless a queued question takes its place at once
            val keepsIndicator = message.isStreaming && pendingMessages.isEmpty()
            val durationMs = if (keepsIndicator) stoppedAnswerDurationMs() else 0L
            if (durationMs > 0) {
                showStoppingAnswer(message, durationMs)
            } else {
                removeMessage(message.id)
            }
            return
        }
        val shown = message.copy(
            isStreaming = false,
            isAwaitingSemanticContent = false,
            activityText = null,
            followups = emptyList(),
            isComplete = false
        )
        replaceMessage(shown)
        message.sdkMessageId?.takeIf { message.hasText }?.let { stoppedAnswers[it] = shown }
        notifyDelegates {
            if (message.isStreaming) {
                it.onStreamingFinished(message.id)
            } else {
                it.onStreamingUpdate(message.id)
            }
            if (message.followups.isNotEmpty()) it.onFollowupsChanged(message.id)
        }
    }

    private fun showStoppingAnswer(message: AgentMessage, durationMs: Long) {
        removeStoppingAnswer()
        replaceMessage(
            message.copy(
                isStreaming = false,
                isAwaitingSemanticContent = false,
                isStopping = true,
                followups = emptyList(),
                isComplete = false
            )
        )
        notifyDelegates { it.onStreamingFinished(message.id) }
        val job = scope.launch {
            delay(durationMs)
            stoppingAnswer = null
            removeStoppingAnswerMessage(message.id)
        }
        stoppingAnswer = message.id to job
    }

    /** The row of an answer stopped a moment ago goes at once as the next question starts its run */
    private fun removeStoppingAnswer() {
        val (messageId, job) = stoppingAnswer ?: return
        stoppingAnswer = null
        job.cancel()
        removeStoppingAnswerMessage(messageId)
    }

    // A reload in the meantime may have put the server's messages in its place
    private fun removeStoppingAnswerMessage(messageId: String) {
        if (_messages.any { it.id == messageId && it.isStopping }) removeMessage(messageId)
    }

    private fun resetActiveRunState() {
        activeRun = null
    }

    // The queue and the question a limit held back wait until the authority is published again, as
    // the wallet may stay the same; `bindQueueToMessageAuthority` then decides them
    private fun invalidateWalletAuthority() {
        invalidateAuthorityBoundActions()
        notifyFollowupsAndHints()
        notifySessionIdle()
    }

    /**
     * Puts the queue under the wallet's message authority once it is published: a question asked
     * for the same wallet waits on under the new authority, and one asked for another wallet fails.
     * The question a limit held back for another wallet loses its Retry, as the SDK sends it only
     * for its own.
     */
    private fun bindQueueToMessageAuthority() {
        val authority = hostContextProvider.captureMessageAuthority() ?: return
        val otherWalletMessages = mutableListOf<AgentPendingMessage>()
        bindAgentPendingMessages(pendingMessages, authority, otherWalletMessages::add)
        failQueuedMessages(otherWalletMessages)
        val retry = limitRetry
        if (retry != null && retry.authority.accountId != authority.accountId) dropLimitRetry()
    }

    private fun dropLimitRetry() {
        if (limitRetry == null) return
        restoreUserQuotaFailureText(limitRetry!!)
        limitRetry = null
        onLimitsChanged()
    }

    private fun restoreUserQuotaFailureText(retry: AgentLimitRetry) {
        if (retry.isRateLimit || retry.resetAt == null) return
        val failureMessageId = retry.failureMessageId ?: return
        val text = agentV2ErrorText("user_quota_exhausted")
        val message = _messages.firstOrNull { it.id == failureMessageId && it.text != text }
            ?: return
        replaceMessage(message.copy(text = text))
        notifyDelegates { it.onMessagesRefreshed(_messages.toList()) }
    }

    private fun invalidateAuthorityBoundActions() {
        cancelPendingAction()
        for (index in _messages.indices) {
            val message = _messages[index]
            val deeplinks = message.deeplinks.filter { it.actionId == null }
            val links = message.links.filterNot { AgentTextLinks.isFuturesTradeLink(it.url) }
            if (deeplinks.size == message.deeplinks.size &&
                links.size == message.links.size
            ) {
                continue
            }
            _messages[index] = message.copy(deeplinks = deeplinks, links = links)
            notifyDelegates { it.onStreamingUpdate(message.id) }
        }
    }

    private fun cancelPendingAction() {
        actionAvailability.invalidate()
        actionJob?.cancel()
        actionJob = null
        notifyFollowupsAndHints()
    }

    private fun cancelHostContextRecovery() {
        hostContextRecoveryJob?.cancel()
        hostContextRecoveryJob = null
    }

    private fun failPendingMessages() {
        val failedMessages = pendingMessages.toList()
        pendingMessages.clear()
        failedMessages.forEach(::notifyPendingMessageFailed)
    }

    /**
     * Questions that could not be sent keep their bubbles, with one failure after them. Retry queues them again for
     * the current wallet, after the answer being produced.
     */
    private fun failQueuedMessages(messages: List<AgentPendingMessage>) {
        if (messages.isEmpty()) return
        messages.forEach(::notifyPendingMessageFailed)
        val previous = failedQueue
        previous?.let { removeMessage(it.failureMessageId) }
        val failedMessages = previous?.messages.orEmpty() + messages
        val lastIndex = _messages.indexOfLast { message ->
            failedMessages.any { it.message.id == message.id }
        }
        val failure = AgentMessage(
            role = AgentMessageRole.SYSTEM,
            text = agentV2ErrorText(null),
            isFailure = true
        )
        _messages.add(if (lastIndex >= 0) lastIndex + 1 else _messages.size, failure)
        failedQueue = AgentFailedQueue(failedMessages, failure.id)
        notifyDelegates { it.onMessageAdded(failure) }
        notifyErrorEvent()
    }

    // What comes last in the chat, after the answer being produced: the questions a wallet switch failed, with their
    // failure, and the questions still queued
    private fun trailingMessages(): List<AgentMessage> {
        val queuedMessages =
            failedUploads.values.map { it.pendingMessage.message } +
                pendingMessages.map { it.message }
        val failed = failedQueue ?: return queuedMessages
        val failure = _messages.firstOrNull { it.id == failed.failureMessageId }
        return failed.messages.map { it.message } + listOfNotNull(failure) + queuedMessages
    }

    // The files of the questions queued and of those a wallet switch failed, which leave the chat with them
    private fun deleteQueuedAttachments() {
        (pendingMessages + failedQueue?.messages.orEmpty()).forEach { message ->
            message.attachments.forEach(AgentSupportAttachmentFiles::delete)
        }
    }

    // The message waiting for the Agent consent left the chat when the sheet asked, so its files go with it
    private fun dropConsentRequiredMessage() {
        val message = consentRequiredMessage ?: return
        consentRequiredMessage = null
        uploadedAttachments.remove(message.message.id)
        message.attachments.forEach(AgentSupportAttachmentFiles::delete)
    }

    private fun dropFailedUploads() {
        failedUploads.values.forEach { failed ->
            failed.pendingMessage.attachments.forEach(AgentSupportAttachmentFiles::delete)
        }
        failedUploads.clear()
    }

    private fun notifyPendingMessageFailed(pendingMessage: AgentPendingMessage) {
        pendingMessage.assistantMessageId?.let { messageId ->
            val index = _messages.indexOfFirst { it.id == messageId && it.sdkMessageId == null }
            if (index >= 0) {
                _messages.removeAt(index)
                notifyDelegates { it.onMessageRemoved(messageId) }
            }
        }
        finishMessageContent(pendingMessage.message.id)
        notifyDelegates { it.onOutgoingMessageFailed(pendingMessage.message.id) }
    }

    private fun requestRunCancellation() {
        if (clearIntent == null || cancellationJob?.isActive == true) return
        val run = activeRun ?: return
        val runId = run.runId ?: return
        cancellationJob = scope.launch {
            try {
                val response = client.cancelRun(runId)
                if (activeRun === run) bindThread(response.thread)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                Unit
            } finally {
                if (cancellationJob === currentCoroutineContext().job) cancellationJob = null
            }
        }
    }

    /** Shows the failure after the active run's output and returns the row that shows it */
    private fun appendUnavailable(
        code: String? = null,
        text: String = agentV2ErrorText(code)
    ): AgentMessage {
        val index = activeRunOutputInsertionIndex(
            _messages,
            activeRun?.inputPresentationId,
            trailingMessages()
        )
        val previousMessage = _messages.getOrNull(index - 1)
        val isShown = previousMessage?.role == AgentMessageRole.SYSTEM &&
            previousMessage.text == text
        val failure = if (isShown && previousMessage != null) {
            previousMessage
        } else {
            val message =
                AgentMessage(role = AgentMessageRole.SYSTEM, text = text, isFailure = true)
            _messages.add(index, message)
            notifyDelegates { it.onMessageAdded(message) }
            message
        }
        notifyErrorEvent()
        return failure
    }

    private fun setState(nextState: State) {
        if (state == nextState) return
        if (state == State.RUNNING && nextState == State.READY && isChatWithSupport) {
            shouldRefreshSupportHistory = true
        }
        state = nextState
        notifyDelegates { it.onStateChanged(nextState) }
        notifyFollowupsAndHints()
        updateSupportPolling()
    }

    private fun notifyFollowupsAndHints() {
        if (followupsAndHintsNotificationJob != null) return
        followupsAndHintsNotificationJob = scope.launch {
            followupsAndHintsNotificationJob = null
            _messages.findFollowupOwner()?.takeIf { it.followups.isNotEmpty() }?.let { message ->
                notifyDelegates { it.onFollowupsChanged(message.id) }
            }
            notifyHints()
        }
    }

    private fun notifyLoaded() {
        notifyDelegates { it.onMessagesLoaded(_messages.toList()) }
        notifyHints()
    }

    private fun notifyPrepended() {
        notifyDelegates { it.onMessagesPrepended(_messages.toList()) }
    }

    private fun notifyHints() {
        updateStarterHintsVisibility()
        notifyDelegates { it.onHintsUpdated(visibleHints) }
    }

    private fun updateStarterHintsVisibility() {
        val shouldShow = canShowStarterHints && liveDelegates(activeDelegates).isNotEmpty()
        if (shouldShow == areStarterHintsShown) return
        areStarterHintsShown = shouldShow
        hintsJob?.cancel()
        hintsJob = null
        availableHints = emptyList()
        hasLoadedHints = false
        if (shouldShow) hintsJob = scope.launch { loadHints() }
    }

    private fun notifyErrorEvent() {
        notifyDelegates { it.onError() }
    }

    private fun notifyActionUnavailable(reason: String? = null) {
        notifyDelegates { it.onActionUnavailable(reason) }
    }

    private fun notifySessionIdle() {
        if (!shouldRetainSession) onSessionIdle?.invoke()
    }

    private fun clearPresentation() {
        historyJob?.cancel()
        historyJob = null
        historyCursor = null
        seenHistoryCursors.clear()
        // Queued messages leave with the chat; a wallet switch's failed ones wait in the clear intent
        pendingMessages.forEach { it.attachments.forEach(AgentSupportAttachmentFiles::delete) }
        pendingMessages.clear()
        dropFailedUploads()
        failedQueue = null
        _messages.clear()
        scrollPosition = ScrollPosition(ScrollAnchor.Bottom)
        notifyLoaded()
    }

    private fun appendAccountChangeMarker() {
        if (_messages.isEmpty()) return
        val nextAccountId = AccountStore.activeAccountId ?: return
        if (nextAccountId == currentAccountId) return
        currentAccountId = nextAccountId
        val accountName = AccountStore.accountById(nextAccountId)
            ?.name
            ?.takeIf { it.isNotEmpty() }
            ?: "Account"
        val text = LocaleController.getStringWithKeyValues(
            "Switched to %account%",
            listOf("%account%" to accountName)
        )
        val message = AgentMessage(role = AgentMessageRole.SYSTEM, text = text)
        val currentActiveInputId = activeRun?.inputPresentationId?.takeIf {
            activeRun?.authority?.let(hostContextProvider::isMessageAuthorityCurrent) == true
        }
        val insertionIndex = accountChangeMarkerInsertionIndex(
            _messages,
            currentActiveInputId,
            trailingMessages()
        )
        _messages.add(insertionIndex, message)
        val animated = liveDelegates(activeDelegates).isNotEmpty()
        notifyDelegates { it.onMessageAdded(message, animated) }
    }

    private fun liveDelegates(references: MutableList<WeakReference<Delegate>>): List<Delegate> {
        val result = mutableListOf<Delegate>()
        val iterator = references.iterator()
        while (iterator.hasNext()) {
            val delegate = iterator.next().get()
            if (delegate == null) {
                iterator.remove()
            } else {
                result.add(delegate)
            }
        }
        return result
    }

    private fun removeDelegate(
        references: MutableList<WeakReference<Delegate>>,
        delegate: Delegate
    ) {
        references.removeAll { reference ->
            val current = reference.get()
            current == null || current === delegate
        }
    }

    private inline fun notifyDelegates(callback: (Delegate) -> Unit) {
        liveDelegates(delegates).forEach(callback)
    }

    private companion object {
        const val MESSAGE_PAGE_SIZE = 100
        const val PROBLEM_REPORT_CHECK_ATTEMPTS = 3
    }
}

internal fun normalizeAgentMessageText(text: String): String = text.trim()

internal fun getAgentInputLimitCode(
    availability: AgentV2Availability?,
    userQuota: AgentV2UserQuota?,
    now: Long
): String? {
    val capacity = availability?.takeIf { it.state == CAPACITY_EXHAUSTED }
    if ((capacity?.resetAt ?: 0L) > now) return "agent_capacity_exhausted"
    val quota = userQuota?.takeIf { it.remaining == 0 }
    return "user_quota_exhausted".takeIf {
        (quota?.resetAt?.let(::parseAgentV2Timestamp)?.time ?: 0L) > now
    }
}

internal data class AgentPendingMessage(
    val message: AgentMessage,
    val entryPoint: AgentV2EntryPoint?,
    val authority: AgentV2AuthorityBinding,
    val followupOf: AgentV2FollowUpReference? = null,
    val targetUserMessageId: String? = null,
    val targetAssistantMessageId: String? = null,
    val editFallbackMessages: List<AgentMessage>? = null,
    val assistantMessageId: String? = null,
    val replacedStoppedAnswerIds: Set<String> = emptySet(),
    val attachments: List<AgentOutgoingAttachment> = emptyList()
)

private class AgentFailedUpload(
    val pendingMessage: AgentPendingMessage,
    val failure: AgentSupportUploadFailure
)

/** Questions queued for a previous wallet, which show as failed sends, with [failureMessageId] after them */
private data class AgentFailedQueue(
    val messages: List<AgentPendingMessage>,
    val failureMessageId: String
)

/**
 * Binds the queued questions asked for the wallet of [authority] to it, and takes out those asked
 * for another wallet, which [onOtherWallet] gets
 */
private fun bindAgentPendingMessages(
    pendingMessages: MutableList<AgentPendingMessage>,
    authority: AgentV2AuthorityBinding,
    onOtherWallet: (AgentPendingMessage) -> Unit
) {
    val iterator = pendingMessages.listIterator()
    while (iterator.hasNext()) {
        val pendingMessage = iterator.next()
        when {
            pendingMessage.authority === authority -> Unit

            pendingMessage.authority.accountId == authority.accountId ->
                iterator.set(pendingMessage.copy(authority = authority))

            else -> {
                iterator.remove()
                onOtherWallet(pendingMessage)
            }
        }
    }
}

private enum class AgentClearAction {
    IGNORE,
    QUEUE,
    START,
    CANCEL_RUN
}

private fun agentClearAction(state: AgentVM.State, operationInFlight: Boolean) = when (state) {
    AgentVM.State.LOADING,
    AgentVM.State.ACCEPTING_CONSENT -> AgentClearAction.QUEUE

    AgentVM.State.READY,
    AgentVM.State.ERROR -> if (!operationInFlight) {
        AgentClearAction.START
    } else {
        AgentClearAction.QUEUE
    }

    AgentVM.State.RUNNING -> AgentClearAction.CANCEL_RUN

    AgentVM.State.CONSENT_REQUIRED,
    AgentVM.State.CLEARING -> AgentClearAction.IGNORE
}

/** The server id of a reported message; a message the server has not bound yet has none */
internal fun resolveAgentReportMessageId(
    messages: List<AgentMessage>,
    presentationId: String
): String? = messages.firstOrNull { it.matchesMessageId(presentationId) }?.sdkMessageId

private fun shouldAcceptAgentMessage(
    state: AgentVM.State,
    canSendNow: Boolean,
    canRecoverHostContext: Boolean = false,
    hasClearIntent: Boolean = false
): Boolean {
    if (hasClearIntent) return false
    if (canSendNow) return true
    return when (state) {
        AgentVM.State.LOADING,
        AgentVM.State.CONSENT_REQUIRED,
        AgentVM.State.ACCEPTING_CONSENT,
        AgentVM.State.RUNNING,
        AgentVM.State.ERROR -> true

        AgentVM.State.READY -> canRecoverHostContext

        AgentVM.State.CLEARING -> false
    }
}

private suspend fun <T> clearAgentThreadWithConflictRetry(
    clear: suspend () -> T,
    refreshRevision: suspend () -> Boolean
): T {
    var didRetry = false
    while (true) {
        try {
            return clear()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            if (
                didRetry ||
                e.message != AGENT_THREAD_REVISION_CONFLICT ||
                !refreshRevision()
            ) {
                throw e
            }
            didRetry = true
        }
    }
}

private fun agentHistoryAfterClearFailure(
    canonicalMessages: List<AgentMessage>?,
    fallbackMessages: List<AgentMessage>
) = canonicalMessages ?: fallbackMessages

private fun safeAgentClearFallback(
    messages: List<AgentMessage>,
    pendingMessages: List<AgentMessage>
) = messages
    .filterNot { message ->
        pendingMessages.any { pendingMessage ->
            message === pendingMessage ||
                message.matchesMessageId(pendingMessage.id) ||
                pendingMessage.matchesMessageId(message.id) ||
                message.sdkMessageId?.let(pendingMessage::matchesMessageId) == true ||
                pendingMessage.sdkMessageId?.let(message::matchesMessageId) == true
        }
    }
    .map { message ->
        if (message.isStreaming) message.copy(isStreaming = false) else message
    }

/**
 * Where the active run's output goes: after its input, before the questions queued after it. A
 * regeneration's input is the answer it replaces, which its admission takes out, and its output
 * then goes before the queue.
 */
private fun activeRunOutputInsertionIndex(
    messages: List<AgentMessage>,
    activeInputMessageId: String?,
    pendingMessages: List<AgentMessage>
): Int {
    val activeIndex = activeInputMessageId?.let { messageId ->
        messages.indexOfFirst { it.matchesMessageId(messageId) }
    } ?: return messages.size
    return pendingMessages.firstNotNullOfOrNull { pendingMessage ->
        messages.indexOfFirst { it.matchesMessageId(pendingMessage.id) }
            .takeIf { it > activeIndex }
    } ?: messages.size
}

private fun accountChangeMarkerInsertionIndex(
    messages: List<AgentMessage>,
    activeInputMessageId: String?,
    pendingMessages: List<AgentMessage>
): Int = messages.indexOfFirst { message ->
    activeInputMessageId?.let(message::matchesMessageId) == true ||
        pendingMessages.any { pendingMessage ->
            message === pendingMessage ||
                message.matchesMessageId(pendingMessage.id) ||
                pendingMessage.matchesMessageId(message.id)
        }
}.takeIf { it >= 0 } ?: messages.size

private fun reconcileAgentMessages(
    existingMessages: List<AgentMessage>,
    canonicalMessages: List<AgentMessage>
): List<AgentMessage> {
    val canonicalIds = canonicalMessages.map { it.sdkMessageId ?: it.id }.toSet()
    val reconciled = canonicalMessages.map { canonicalMessage ->
        val sdkMessageId = canonicalMessage.sdkMessageId ?: canonicalMessage.id
        val existingMessage = existingMessages.firstOrNull {
            it.matchesMessageId(sdkMessageId)
        }
        if (existingMessage == null) {
            canonicalMessage
        } else {
            canonicalMessage.copy(id = existingMessage.id, sdkMessageId = sdkMessageId)
        }
    }
    return reconciled + existingMessages.filter { message ->
        message.sdkMessageId == null || message.sdkMessageId !in canonicalIds
    }
}

/**
 * The server's newest page as a kept chat's history after a refresh. Of the messages shown that the page lacks, only
 * those not stored yet and the stopped answers newer than the page's oldest message stay, each in its place by time;
 * older stopped answers wait for their page.
 */
private fun refreshAgentMessages(
    existingMessages: List<AgentMessage>,
    pageMessages: List<AgentMessage>,
    stoppedAnswerIds: Set<String>
): List<AgentMessage> {
    val page = reconcileAgentMessages(existingMessages, pageMessages).take(pageMessages.size)
    val pageIds = page.mapNotNull { it.sdkMessageId }.toSet()
    val oldestDate = page.minOfOrNull { it.date }
    val keptMessages = existingMessages.filter { message ->
        val sdkMessageId = message.sdkMessageId ?: return@filter true
        sdkMessageId !in pageIds && sdkMessageId in stoppedAnswerIds &&
            oldestDate != null && message.date > oldestDate
    }
    return keptMessages.fold(page) { messages, kept ->
        val index = messages.indexOfLast { !it.date.after(kept.date) } + 1
        messages.take(index) + kept + messages.drop(index)
    }
}

private const val AGENT_THREAD_REVISION_CONFLICT = "thread_revision_conflict"
private const val AGENT_THREAD_NOT_FOUND = "thread_not_found"
private const val AGENT_SUPPORT_RATING_UNAVAILABLE = "support_rating_unavailable"

// The events that begin and end a support request
private val SUPPORT_LIFECYCLE_EVENT_CODES = setOf("support_requested", "support_closed")
private const val SUPPORT_POLLING_INTERVAL_MS = 15_000L
private const val SUPPORT_STREAM_POLLING_INTERVAL_MS = 60_000L
private const val SUPPORT_CHANGE_DEBOUNCE_MS = 150L
private const val MAX_SUPPORT_REFRESH_PAGES = 10

private fun mergeSupportAgentMessages(
    existingMessages: List<AgentMessage>,
    pageMessages: List<AgentMessage>
): List<AgentMessage> {
    val merged = existingMessages.toMutableList()
    var followingMessageId: String? = null
    for (message in pageMessages.asReversed()) {
        val sourceId = message.sdkMessageId ?: message.id
        val index = merged.indexOfFirst { it.matchesMessageId(sourceId) }
        if (index >= 0) {
            merged[index] = message.copy(id = merged[index].id)
            followingMessageId = merged[index].id
            continue
        }
        val followingIndex = followingMessageId?.let { id -> merged.indexOfFirst { it.id == id } }
        val insertionIndex = followingIndex ?: merged.indexOfFirst {
            it.sdkMessageId == null && it.date.after(message.date)
        }.takeIf { it >= 0 } ?: merged.size
        merged.add(insertionIndex, message)
        followingMessageId = message.id
    }
    return merged
}

internal fun hasAgentThreadHistory(
    thread: AgentV2ThreadSummary,
    messages: List<AgentMessage>,
    historyMessages: List<AgentV2PersistedMessage> = emptyList()
): Boolean = thread.messageCount > 0 || historyMessages.isNotEmpty() || messages.any {
    it.role == AgentMessageRole.USER || it.sdkMessageId != null
}

/**
 * A thread opened by its id shows its cached messages unless it is unread, also without a first unread message, as
 * after an answer the summary doesn't count yet: an unread chat opens by its loaded history
 */
internal fun canShowAgentCachedMessages(
    thread: AgentV2ThreadSummary,
    hasOpening: Boolean,
    readState: AgentThreadReadState
) = !hasOpening && !readState.isUnread(thread)

/**
 * A News discussion the user has written in loads as an existing chat, also when an opening found it: its post alone
 * would have its messages push in under it
 */
internal fun isAgentNewsOpeningLoadingAsChat(
    news: AgentNewsChatRequest?,
    thread: AgentV2ThreadSummary
) = news != null && thread.messageCount > 1

/** A chat of a thread with messages shows their placeholder while it has none to show and loads */
internal fun shouldShowAgentMessagesSkeleton(model: AgentVM, hasOpening: Boolean) = !hasOpening &&
    model.state == AgentVM.State.LOADING && model.messages.isEmpty() &&
    model.currentThread.messageCount > 0

internal suspend fun hydrateAgentThread(
    thread: AgentV2ThreadSummary,
    loadMessages: suspend (String) -> AgentV2ThreadHydration
): AgentV2ThreadHydration = loadMessages(thread.id).also { hydration ->
    check(hydration.thread.id == thread.id) { "Unexpected Agent thread" }
}

internal fun agentMessagesBeforeRegeneration(
    messages: List<AgentMessage>,
    messageId: String,
    pendingMessages: List<AgentMessage> = emptyList()
): List<AgentMessage>? {
    val index = messages.indexOfFirst { it.matchesMessageId(messageId) }
    if (index < 0 || messages[index].role != AgentMessageRole.ASSISTANT) return null
    return messages.take(index) + pendingMessages
}

internal fun agentMessagesBeforeEdit(
    messages: List<AgentMessage>,
    messageId: String
): List<AgentMessage>? {
    val index = messages.indexOfFirst { it.matchesMessageId(messageId) }
    if (index < 0 || messages[index].role != AgentMessageRole.USER) return null
    return messages.take(index)
}
