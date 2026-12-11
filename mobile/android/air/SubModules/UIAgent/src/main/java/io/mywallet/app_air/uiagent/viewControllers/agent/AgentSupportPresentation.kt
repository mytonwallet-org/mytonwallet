package io.mywallet.app_air.uiagent.viewControllers.agent

import android.text.Spannable
import android.text.SpannableStringBuilder
import io.mywallet.app_air.uiagent.agentV2.AgentV2Client
import io.mywallet.app_air.uiagent.agentV2.LiveAgentV2Client
import io.mywallet.app_air.uiagent.agentV2.isAgentSupportHandoffDeclared
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.formatAgentChatTime
import io.mywallet.app_air.uiagent.viewControllers.threadList.agentThreadActivityDate
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.helpers.spans.WClickableSpan
import io.mywallet.app_air.walletbasecontext.R as BaseR
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.InAppBrowserConfig
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportReplyTime
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportRequestSource
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadListItem
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadSummary
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadSupport
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.AgentSupportEntryPoint
import io.mywallet.app_air.walletcore.stores.ConfigStore
import java.util.Calendar
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** Contact Support, which ends the starter suggestions; the client offers it, never the server's catalog */
internal const val AGENT_SUPPORT_HINT_ID = "client.supportRequest"
private const val MAX_AGENT_STARTER_HINTS = 5

/** In-app support opens from one entry point at least, so the chats follow support and take its requests */
internal val isAgentSupportVisible: Boolean
    get() = isAgentSupportHandoffDeclared && ConfigStore.isAgentSupportAvailable

/** In-app support opens from [entryPoint] */
internal fun isAgentSupportEntryPointVisible(entryPoint: String): Boolean =
    isAgentSupportHandoffDeclared && ConfigStore.isAgentSupportEntryPointEnabled(entryPoint)

/** A completed check without a status uses the wallet configuration for older servers. */
internal suspend fun checkAgentSupportHandoff(getStatus: suspend () -> String?): Boolean {
    val status = try {
        getStatus()
    } catch (error: CancellationException) {
        throw error
    } catch (_: Throwable) {
        return false
    }
    currentCoroutineContext().ensureActive()
    return status != "disabled"
}

// Telegram's window for merging a sender's messages
private const val AGENT_MESSAGE_RUN_INTERVAL_MS = 10 * 60 * 1000L

/**
 * Joins the messages in a row of one author, the user's or one operator's, each within ten minutes
 * of the one before and on its day, into runs, as Telegram merges them. Only messages next to each
 * other in the timeline join: a date, a line about support or a failure between them ends a run.
 */
internal fun MutableList<AgentTimelineItem>.joinAgentMessageRuns() {
    for (index in 0 until size - 1) {
        val previous = this[index] as? AgentTimelineItem.Message ?: continue
        val next = this[index + 1] as? AgentTimelineItem.Message ?: continue
        val author = previous.message.getRunAuthor() ?: continue
        if (author != next.message.getRunAuthor()) continue
        val interval = next.message.date.time - previous.message.date.time
        if (interval !in 0 until AGENT_MESSAGE_RUN_INTERVAL_MS) continue
        if (!isSameDay(previous.message.date, next.message.date)) continue
        this[index] = previous.copy(isContinuedInRun = true)
        this[index + 1] = next.copy(isContinuingRun = true)
    }
}

private fun AgentMessage.getRunAuthor(): String? = when {
    supportEvent != null -> null
    role == AgentMessageRole.USER -> "user"
    role == AgentMessageRole.OPERATOR -> "operator:${operator?.operatorId}"
    else -> null
}

private fun isSameDay(first: Date, second: Date): Boolean {
    val firstDay = Calendar.getInstance().apply { time = first }
    val secondDay = Calendar.getInstance().apply { time = second }
    return firstDay.get(Calendar.YEAR) == secondDay.get(Calendar.YEAR) &&
        firstDay.get(Calendar.DAY_OF_YEAR) == secondDay.get(Calendar.DAY_OF_YEAR)
}

/** An operator has joined the chat, so its answers name their authors */
internal fun List<AgentMessage>.hasSupportOperatorJoined(): Boolean =
    any { it.operator != null || it.supportEvent?.code == "operator_joined" }

/**
 * The agent's answers that name it: the first after another author's or after a line about support, as Telegram names
 * a member at the start of their messages, the user's messages in between changing nothing. An operator names
 * themselves at the start of each run of theirs instead, as [nameAgentOperatorRuns] marks.
 */
internal fun getAgentAuthorHeadIds(messages: List<AgentMessage>): Set<String> {
    val headIds = mutableSetOf<String>()
    var previousAuthor: String? = null
    for (message in messages) {
        val author = when {
            message.supportEvent != null -> null
            message.role == AgentMessageRole.OPERATOR -> "operator"
            message.role == AgentMessageRole.ASSISTANT -> "agent"
            else -> continue
        }
        if (author == "agent" && previousAuthor != "agent") headIds.add(message.id)
        previousAuthor = author
    }
    return headIds
}

/** An operator names themselves at the start of each run of theirs, as operators may take turns */
internal fun MutableList<AgentTimelineItem>.nameAgentOperatorRuns() {
    for (index in indices) {
        val item = this[index] as? AgentTimelineItem.Message ?: continue
        if (item.message.role != AgentMessageRole.OPERATOR || item.isContinuingRun) continue
        this[index] = item.copy(hasAuthor = true)
    }
}

/**
 * The line under the chat's title while support has the chat, which names support itself: the operator, or the wait
 * for one
 */
internal fun getAgentSupportSubtitle(state: AgentVM.SupportState): String? = when (state) {
    AgentVM.SupportState.Waiting -> LocaleController.getString("\$agent_support_waiting")
    is AgentVM.SupportState.Operator -> state.name
    AgentVM.SupportState.None, AgentVM.SupportState.Closed -> null
}

/** The composer's placeholder, which tells that a message goes to support while support has the chat */
internal fun getAgentComposerPlaceholder(isChatWithSupport: Boolean): String =
    LocaleController.getString(
        if (isChatWithSupport) "\$agent_support_placeholder" else "Ask anything"
    )

/** Support has the chat: it waits for an operator or an operator is in it */
internal fun isAgentSupportActive(support: AgentV2ThreadSupport?): Boolean =
    support?.state == "operator" || support?.state == "waiting"

/** How a request of support for the app's logs offers to share them */
enum class AgentLogsRequestState {
    /** Support can no longer take them */
    HIDDEN,
    SHAREABLE,

    /** Being prepared or sent */
    SHARING,

    /** Sent already: the button stays, done, so the card keeps its height as the logs land under it */
    SHARED
}

/**
 * A request for logs of [eventMessageId] among [messages] reads as shared once a message of the user's after it with
 * logs is stored, and waits while one is being prepared or sent ([isSending] of its id); a message that failed offers
 * it again
 */
internal fun getAgentLogsRequestState(
    messages: List<AgentMessage>,
    eventMessageId: String,
    canShare: Boolean,
    isPreparing: Boolean,
    isSending: (messageId: String) -> Boolean
): AgentLogsRequestState {
    if (!canShare) return AgentLogsRequestState.HIDDEN
    val index = messages.indexOfFirst { it.id == eventMessageId }
    val sharedLogs = messages.subList(index + 1, messages.size).filter { message ->
        message.role == AgentMessageRole.USER &&
            message.attachments.any { it.kind == AgentAttachmentKind.LOGS }
    }
    return when {
        sharedLogs.any { it.sdkMessageId != null } -> AgentLogsRequestState.SHARED
        isPreparing || sharedLogs.any { isSending(it.id) } -> AgentLogsRequestState.SHARING
        else -> AgentLogsRequestState.SHAREABLE
    }
}

/** Reserves the last starter hint for Contact Support. */
internal fun appendAgentSupportHint(hints: List<AgentHint>): List<AgentHint> =
    hints.take(MAX_AGENT_STARTER_HINTS - 1) + makeAgentSupportHint()

internal fun makeAgentSupportHint(): AgentHint {
    val title = LocaleController.getString("\$agent_support_contact")
    return AgentHint(id = AGENT_SUPPORT_HINT_ID, title = title, subtitle = title, prompt = title)
}

/** The most recently active chat that support has, which Contact Support opens in place of a new chat */
internal fun findAgentSupportThread(items: List<AgentV2ThreadListItem>): AgentV2ThreadSummary? =
    items
        .map { it.thread }
        .filter { isAgentSupportActive(it.support) }
        .maxByOrNull(::agentThreadActivityDate)

/**
 * Asks before a chat goes to a support operator, who sees the wallet's addresses only with the user's consent and a
 * wallet. Call runs [onConfirm], which sends nothing once support can no longer be called; Cancel sends nothing.
 * [isSeparateChat] is a request from outside a chat, as the chat list's, which the operator answers in the chat
 * support has or a new one.
 */
internal class AgentSupportRequestConfirmation(
    hasConsent: Boolean,
    isSeparateChat: Boolean = false,
    /** A shake's problem report */
    private val isProblemReport: Boolean = false,
    /** The report's screenshot goes into the chat's field, as the sheet tells, where support takes files */
    private val isScreenshotAttached: Boolean = isProblemReport,
    /** The sheet closes without Call, by Cancel, Back or a tap beside it */
    private val onCancel: () -> Unit = {},
    /** The config's entry point the request opens from; without one, any entry point keeps the sheet */
    private val entryPoint: String? = null,
    private val onConfirm: () -> Unit
) : WalletCore.EventObserver {
    // A config can take the sheet's own entry point away while the sheet asks, others left on
    private val isAvailable: Boolean
        get() = entryPoint?.let(::isAgentSupportEntryPointVisible) ?: isAgentSupportVisible

    private var dismiss: (() -> Unit)? = null

    private var replyTimeJob: Job? = null

    /** When support replies, told under the question; read before the sheet shows */
    var replyTime: AgentV2SupportReplyTime? = null

    fun close() {
        replyTimeJob?.cancel()
        dismiss?.invoke()
    }

    val text: String
        get() = listOfNotNull(
            questionText,
            replyTime?.let(::formatAgentSupportReplyTime)
        ).joinToString("\n\n")

    private val questionText: String = LocaleController.getString(
        when {
            !hasConsent || AccountStore.activeAccountId == null ->
                if (isSeparateChat) {
                    "\$agent_support_confirm_separate_chat_text_no_wallet"
                } else {
                    "\$agent_support_confirm_text_no_wallet"
                }

            isSeparateChat -> "\$agent_support_confirm_separate_chat_text"

            else -> "\$agent_support_confirm_text"
        }
    ).let { text ->
        if (isScreenshotAttached) {
            "$text ${LocaleController.getString("\$agent_support_report_screenshot")}"
        } else {
            text
        }
    }

    /** Shows the sheet over [viewController] once it has read when support replies, which takes a moment at most */
    fun present(viewController: WViewController) {
        if (viewController.isDisappeared || viewController.window == null) return
        replyTimeJob?.cancel()
        replyTimeJob = CoroutineScope(Dispatchers.Main.immediate).launch {
            replyTime = loadAgentSupportReplyTime()
            if (viewController.isDisappeared || viewController.window == null) return@launch
            show(viewController)
        }
    }

    private fun show(viewController: WViewController) {
        var isConfirmed = false
        present { title, text, action, onAction, cancel, onSecondaryAction, onDismiss ->
            val dialog = viewController.showAlert(
                title,
                SpannableStringBuilder(text).insert(
                    questionText.length,
                    makePrivacyPolicyLink(viewController)
                ),
                button = action,
                buttonPressed = {
                    isConfirmed = true
                    onAction()
                },
                secondaryButton = cancel,
                secondaryButtonPressed = onSecondaryAction,
                allowLinkInText = true
            )
            dialog.setOnDismissListener {
                onDismiss()
                if (!isConfirmed) onCancel()
            }
            dialog::dismiss
        }
    }

    /** Learn more, which ends the question and opens the privacy policy */
    private fun makePrivacyPolicyLink(viewController: WViewController) =
        SpannableStringBuilder(" ").apply {
            val start = length
            append(LocaleController.getString("Learn more"))
            setSpan(
                WClickableSpan(
                    viewController.context.getString(BaseR.string.app_privacy_policy_url)
                ) { url ->
                    WalletCore.notifyEvent(
                        WalletEvent.OpenUrlWithConfig(
                            InAppBrowserConfig(
                                url,
                                injectDappConnect = false,
                                injectDarkModeStyles = true,
                                title = LocaleController.getString("Privacy Policy")
                            )
                        )
                    )
                },
                start,
                length,
                Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
            )
        }

    /** Shows the sheet through [showAlert]: Call confirms, and Cancel only closes the sheet */
    internal fun present(
        showAlert: (
            title: String,
            text: String,
            action: String,
            onAction: () -> Unit,
            cancel: String,
            onCancel: (() -> Unit)?,
            onDismiss: () -> Unit
        ) -> (() -> Unit)
    ) {
        if (!isAvailable) return
        val titleKey = if (isProblemReport) {
            "\$agent_support_report_title"
        } else {
            "\$agent_support_confirm_title"
        }
        val actionKey = if (isProblemReport) {
            "\$agent_support_report_action"
        } else {
            "\$agent_support_confirm_action"
        }
        dismiss = showAlert(
            LocaleController.getString(titleKey),
            text,
            LocaleController.getString(actionKey),
            { if (isAvailable) onConfirm() },
            LocaleController.getString("Cancel"),
            null,
            {
                dismiss = null
                WalletCore.unregisterObserver(this)
            }
        )
        WalletCore.registerObserver(this)
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        if (walletEvent == WalletEvent.ConfigReceived && !isAvailable) {
            dismiss?.invoke()
        }
    }
}

/** When support replies, as the sheet that calls an operator tells it; nothing for a reply time it cannot tell */
internal fun formatAgentSupportReplyTime(replyTime: AgentV2SupportReplyTime): String? {
    val minutes = replyTime.replyMinutes
    val backAt = replyTime.backAt
    return when {
        replyTime.isOnShift && minutes != null -> LocaleController.getStringWithKeyValues(
            "\$agent_support_reply_minutes",
            listOf("%minutes%" to minutes.toString())
        )

        !replyTime.isOnShift && backAt != null -> LocaleController.getStringWithKeyValues(
            "\$agent_support_back_at",
            listOf(
                "%time%" to
                    formatAgentChatTime(ApplicationContextHolder.applicationContext, Date(backAt))
            )
        )

        else -> null
    }
}

// The SDK reads these from the capabilities it keeps, so the sheet waits no longer than this for a server it must ask
private const val SUPPORT_REPLY_TIME_WAIT_MS = 500L

/** Whether support takes files, so a problem report's screenshot can go with it; false when the SDK can't tell soon */
internal suspend fun loadIsAgentSupportAttachmentAvailable(client: AgentV2Client): Boolean = try {
    withTimeoutOrNull(SUPPORT_REPLY_TIME_WAIT_MS) { client.supportAttachmentsStatus() } ==
        "available"
} catch (error: CancellationException) {
    throw error
} catch (_: Throwable) {
    false
}

private suspend fun loadAgentSupportReplyTime(): AgentV2SupportReplyTime? = try {
    withTimeoutOrNull(SUPPORT_REPLY_TIME_WAIT_MS) { LiveAgentV2Client().supportReplyTime() }
} catch (error: CancellationException) {
    throw error
} catch (_: Throwable) {
    null
}

/** The config's entry point each of the chat's support entry points opens from, by the id UI automation finds it by */
internal fun getAgentSupportEntryPoint(entryPointId: Int): String = when (entryPointId) {
    UIComponentsR.id.agent_menu_support -> AgentSupportEntryPoint.AGENT_CHAT_MENU
    UIComponentsR.id.agent_support_hint -> AgentSupportEntryPoint.AGENT_STARTER_HINT
    else -> error("Unknown support entry point $entryPointId")
}

/** The source each of the chat's support entry points sends, by the id UI automation finds the entry point by */
internal fun getAgentSupportRequestSource(entryPointId: Int): AgentV2SupportRequestSource =
    when (entryPointId) {
        UIComponentsR.id.agent_menu_support -> AgentV2SupportRequestSource.MENU
        UIComponentsR.id.agent_support_hint -> AgentV2SupportRequestSource.STARTER_HINT
        else -> error("Unknown support entry point $entryPointId")
    }

/** What a message to support may give away, which the user confirms before it goes */
internal enum class AgentSupportMessageWarning { SECRET_PHRASE, PRIVATE_KEY, MEDIA }

/** The user is warned about pictures and videos sent to support once per app session */
private var isSupportMediaWarningConfirmed = false

/**
 * Sends a message to support once the user confirms what may give their wallet away to whoever poses as support: a
 * recovery phrase in its text, which the SDK removes before the message goes, a private key, which it keeps, since a
 * transaction hash is written the same way, and pictures or videos, which may show a phrase. [findSecrets] tells which
 * of the first two the text holds. A draft edited while it was checked is checked again, so the message that goes is
 * the one the user last wrote. A check that fails sends nothing and calls [onCheckFailed], as the key it may have missed
 * would go unwarned.
 */
internal class AgentSupportMessageGate(
    private val scope: CoroutineScope,
    private val findSecrets: suspend (String) -> List<AgentSupportMessageWarning>,
    private val draft: () -> String,
    private val hasMedia: () -> Boolean,
    private val warn: (AgentSupportMessageWarning, onConfirmed: () -> Unit) -> Unit,
    private val onCheckFailed: () -> Unit
) {
    private var isChecking = false

    /** Calls [onSend] with the text to send, unless the chat it was written in has gone by then, as [isCurrent] tells */
    fun send(text: String, isCurrent: () -> Boolean, onSend: (String) -> Unit) {
        if (isChecking) return
        isChecking = true
        scope.launch {
            val secrets = if (text.isEmpty()) {
                emptyList()
            } else {
                try {
                    findSecrets(text)
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Throwable) {
                    null
                }
            }
            isChecking = false
            if (!isCurrent()) return@launch
            if (secrets == null) {
                onCheckFailed()
                return@launch
            }
            val latestDraft = draft().trim()
            if (latestDraft != text) {
                send(latestDraft, isCurrent, onSend)
                return@launch
            }
            val confirmMedia = {
                if (!isSupportMediaWarningConfirmed && hasMedia()) {
                    warn(AgentSupportMessageWarning.MEDIA) {
                        isSupportMediaWarningConfirmed = true
                        onSend(text)
                    }
                } else {
                    onSend(text)
                }
            }
            fun confirmSecrets(remaining: List<AgentSupportMessageWarning>) {
                val secret = remaining.firstOrNull() ?: return confirmMedia()
                warn(secret) { confirmSecrets(remaining.drop(1)) }
            }
            confirmSecrets(secrets)
        }
    }
}
