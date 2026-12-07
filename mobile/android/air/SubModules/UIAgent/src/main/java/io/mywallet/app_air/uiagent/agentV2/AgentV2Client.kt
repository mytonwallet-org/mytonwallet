package io.mywallet.app_air.uiagent.agentV2

import android.util.Base64
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentOutgoingAttachment
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.api.getAgentV2CachedMessages
import io.mywallet.app_air.walletcore.api.getAgentV2CachedThreads
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ActionPresentation
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2AnswerFeedbackResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2Attachment
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2CachedMessages
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2EntryPoint
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2FollowUpReference
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2HintsResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2MutationError
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2MutationResult
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ResolvedAction
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2RunResult
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportAttachmentUpload
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportReplyTime
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportUploadBegin
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportUploadBeginResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportUploadChunk
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportUploadCompletion
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadCreateResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadDeleteResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadDigestRequest
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadHydration
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadListItem
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadListResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadNewsRequest
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadUpdate
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2TranscriptionRequest
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2TranscriptionResponse
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONObject

interface AgentV2Client {
    /** The user's consent as the app last read or gave it, known at once: false until then */
    val isConsentKnownGiven: Boolean get() = false

    suspend fun consent(): Boolean
    suspend fun acceptConsent()
    suspend fun updateHostContext(context: JSONObject?)
    suspend fun setChatActive(isActive: Boolean)
    suspend fun getStarterHints(
        walletState: String?,
        host: JSONObject?,
        shouldListAll: Boolean = false
    ): AgentV2HintsResponse
    suspend fun supportHandoffStatus(): String? = null

    /** `available` while a chat that support has takes the user's files; null when unknown */
    suspend fun supportAttachmentsStatus(): String? = null

    /** Whether [text] holds a recovery phrase, which the SDK removes from a message before it goes */
    suspend fun hasSecretPhrase(text: String): Boolean = false

    /** Whether [text] holds a private key, which a message keeps, since a transaction hash is written the same way */
    suspend fun hasPrivateKey(text: String): Boolean = false

    /** When support replies, from the support team's shifts; null when unknown */
    suspend fun supportReplyTime(): AgentV2SupportReplyTime? = null

    /** The files of a message with new links, read alone */
    suspend fun messageAttachments(threadId: String, messageId: String): List<AgentV2Attachment> =
        emptyList()

    /**
     * Asks the SDK for support's live changes while a support chat shows, so its replies come without a poll. The call
     * waits for nothing, so a chat that goes away at once still lets go of the stream.
     */
    fun setSupportEventsRequested(consumerId: String, isRequested: Boolean) = Unit
    suspend fun problemReportAvailability(): Boolean

    /** Asks for the Agent's availability, which arrives as an `availabilityChanged` update */
    suspend fun loadAvailability() {}

    /** Asks for the user's quota, which arrives as a `userQuotaChanged` update */
    suspend fun loadUserQuota() {}

    suspend fun listThreads(
        cursor: String? = null,
        limit: Int? = null,
        query: String? = null
    ): AgentV2ThreadListResponse

    /** The device's copy of the first page of chats; null when there is none */
    suspend fun getCachedThreads(): List<AgentV2ThreadListItem>?
    suspend fun createThread(
        news: AgentV2ThreadNewsRequest? = null,
        digest: AgentV2ThreadDigestRequest? = null
    ): AgentV2ThreadCreateResponse
    suspend fun updateThread(threadId: String, update: AgentV2ThreadUpdate): AgentV2ThreadResponse
    suspend fun deleteThread(threadId: String): AgentV2ThreadDeleteResponse
    suspend fun messages(threadId: String, cursor: String?, limit: Int): AgentV2ThreadHydration

    /** The device's copy of the thread's latest messages; null when there is none */
    suspend fun getCachedMessages(threadId: String): AgentV2CachedMessages?

    /** Starts a run that the SDK reports under [clientRunId], which the caller chooses before the call */
    suspend fun startRun(
        clientRunId: String,
        threadId: String?,
        revision: Int,
        text: String,
        entryPoint: AgentV2EntryPoint? = null,
        followupOf: AgentV2FollowUpReference? = null,
        targetUserMessageId: String? = null,
        targetAssistantMessageId: String? = null,
        attachmentIds: List<String> = emptyList()
    ): AgentV2RunResult

    /**
     * Uploads [attachment], at most 2 MiB, to the open support ticket of [threadId] at once and gives its id. Like the
     * chunked upload's calls, it throws [AgentV2OperationException] with the server's code.
     */
    suspend fun uploadSupportAttachment(
        threadId: String,
        attachment: AgentOutgoingAttachment
    ): String

    /** Starts a chunked upload of [attachment] to the open support ticket of [threadId] */
    suspend fun beginSupportUpload(
        threadId: String,
        attachment: AgentOutgoingAttachment
    ): AgentV2SupportUploadBeginResponse

    /** Sends the first [length] bytes of [data] as the chunk [index] of the upload, replacing one sent before */
    suspend fun uploadSupportChunk(
        threadId: String,
        uploadId: String,
        index: Int,
        data: ByteArray,
        length: Int
    )

    /** Ends the upload once each of its chunks has arrived, and gives the file's id */
    suspend fun completeSupportUpload(threadId: String, uploadId: String): String

    /** Sends again a run that a limit stopped before it started; null when the SDK no longer holds it */
    suspend fun retryRun(clientRunId: String): AgentV2RunResult? = null
    suspend fun cancelRun(runId: String): AgentV2ThreadResponse

    /** Stops every run of [threadId] the SDK holds; the SDK cancels it on the server and reloads the thread */
    suspend fun stopRun(threadId: String)
    suspend fun clearThread(threadId: String, revision: Int): AgentV2ThreadResponse

    /** Closes the thread's open support request at the user's request */
    suspend fun closeSupport(threadId: String): AgentV2ThreadResponse

    /**
     * Rates the thread's latest closed support request; throws `support_rating_unavailable` once nothing is left to
     * rate, as after a reopening
     */
    suspend fun rateSupport(threadId: String, value: String): AgentV2ThreadResponse
    suspend fun reportProblem(threadId: String, messageId: String?, comment: String?)
    suspend fun transcribe(request: AgentV2TranscriptionRequest): AgentV2TranscriptionResponse
    suspend fun setMessageFeedback(
        threadId: String,
        messageId: String,
        feedback: String?
    ): AgentV2AnswerFeedbackResponse
    suspend fun actionPresentation(messageId: String, actionId: String): AgentV2ActionPresentation
    suspend fun resolveAction(messageId: String, actionId: String): AgentV2ResolvedAction
}

class LiveAgentV2Client : AgentV2Client {
    override val isConsentKnownGiven: Boolean get() = isConsentGiven

    override suspend fun consent() =
        WalletCore.call(ApiMethod.AgentV2.GetConsent()).also { isConsentGiven = it }

    override suspend fun acceptConsent() {
        WalletCore.call(ApiMethod.AgentV2.AcceptConsent())
        isConsentGiven = true
    }

    override suspend fun updateHostContext(context: JSONObject?) {
        // The context holds whole asset catalogs, which take long to serialize and quote for the SDK
        withContext(Dispatchers.Default) {
            callAgentV2Mutation(ApiMethod.AgentV2.UpdateHostContext(context))
        }
    }

    override suspend fun setChatActive(isActive: Boolean) {
        WalletCore.call(ApiMethod.AgentV2.SetChatActive(isActive))
    }

    override suspend fun getStarterHints(
        walletState: String?,
        host: JSONObject?,
        shouldListAll: Boolean
    ) = WalletCore.call(ApiMethod.AgentV2.GetStarterHints(walletState, host, shouldListAll))

    override suspend fun supportHandoffStatus() =
        WalletCore.call(ApiMethod.AgentV2.GetSupportHandoffStatus())

    override suspend fun supportAttachmentsStatus() =
        WalletCore.call(ApiMethod.AgentV2.GetSupportAttachmentsStatus())

    override suspend fun hasSecretPhrase(text: String) =
        WalletCore.call(ApiMethod.AgentV2.GetHasSecretPhrase(text))

    override suspend fun hasPrivateKey(text: String) =
        WalletCore.call(ApiMethod.AgentV2.GetHasPrivateKey(text))

    override suspend fun supportReplyTime() =
        WalletCore.call(ApiMethod.AgentV2.GetSupportReplyTime())

    override fun setSupportEventsRequested(consumerId: String, isRequested: Boolean) {
        WalletCore.call(ApiMethod.AgentV2.SetSupportEventsRequested(consumerId, isRequested)) {
                _,
                _
            ->
        }
    }

    override suspend fun problemReportAvailability() =
        WalletCore.call(ApiMethod.AgentV2.GetProblemReportAvailability())

    override suspend fun loadAvailability() {
        WalletCore.call(ApiMethod.AgentV2.GetAvailability())
    }

    override suspend fun loadUserQuota() {
        WalletCore.call(ApiMethod.AgentV2.GetUserQuota())
    }

    override suspend fun listThreads(
        cursor: String?,
        limit: Int?,
        query: String?
    ): AgentV2ThreadListResponse =
        callAgentV2Mutation(ApiMethod.AgentV2.ListThreads(cursor, limit, query))

    override suspend fun getCachedThreads() = WalletCore.getAgentV2CachedThreads()

    override suspend fun createThread(
        news: AgentV2ThreadNewsRequest?,
        digest: AgentV2ThreadDigestRequest?
    ): AgentV2ThreadCreateResponse =
        callAgentV2Mutation(ApiMethod.AgentV2.CreateThread(news, digest)).also {
            if (it.created) WalletCore.notifyEvent(WalletEvent.AgentThreadCreated)
        }

    override suspend fun updateThread(
        threadId: String,
        update: AgentV2ThreadUpdate
    ): AgentV2ThreadResponse = callAgentV2Mutation(ApiMethod.AgentV2.UpdateThread(threadId, update))

    override suspend fun deleteThread(threadId: String): AgentV2ThreadDeleteResponse =
        callAgentV2Mutation(ApiMethod.AgentV2.DeleteThread(threadId)).also {
            WalletCore.notifyEvent(WalletEvent.AgentThreadDeleted(it.threadId))
        }

    override suspend fun messages(
        threadId: String,
        cursor: String?,
        limit: Int
    ): AgentV2ThreadHydration =
        callAgentV2Mutation(ApiMethod.AgentV2.GetMessages(threadId, cursor, limit))

    override suspend fun messageAttachments(threadId: String, messageId: String) =
        WalletCore.call(ApiMethod.AgentV2.GetMessageAttachments(threadId, messageId))

    override suspend fun getCachedMessages(threadId: String) =
        WalletCore.getAgentV2CachedMessages(threadId)

    override suspend fun startRun(
        clientRunId: String,
        threadId: String?,
        revision: Int,
        text: String,
        entryPoint: AgentV2EntryPoint?,
        followupOf: AgentV2FollowUpReference?,
        targetUserMessageId: String?,
        targetAssistantMessageId: String?,
        attachmentIds: List<String>
    ) = callAgentV2Run(
        ApiMethod.AgentV2.StartRun(
            threadId,
            revision,
            text,
            entryPoint,
            followupOf,
            targetUserMessageId,
            targetAssistantMessageId,
            clientRunId,
            attachmentIds
        )
    )

    // The file, up to 2 MiB, takes long to encode and quote for the SDK
    override suspend fun uploadSupportAttachment(
        threadId: String,
        attachment: AgentOutgoingAttachment
    ): String = withContext(Dispatchers.Default) {
        val data = withContext(Dispatchers.IO) {
            Base64.encodeToString(attachment.file.readBytes(), Base64.NO_WRAP)
        }
        callAgentV2SupportUpload(
            ApiMethod.AgentV2.UploadSupportAttachment(
                AgentV2SupportAttachmentUpload(
                    threadId = threadId,
                    kind = attachment.kind.wireValue,
                    mime = attachment.mime,
                    fileName = attachment.fileName,
                    dataBase64 = data
                )
            )
        ).attachmentId
    }

    override suspend fun beginSupportUpload(
        threadId: String,
        attachment: AgentOutgoingAttachment
    ): AgentV2SupportUploadBeginResponse {
        val file = attachment.messageAttachment
        return callAgentV2SupportUpload(
            ApiMethod.AgentV2.BeginSupportUpload(
                AgentV2SupportUploadBegin(
                    threadId = threadId,
                    kind = attachment.kind.wireValue,
                    mime = attachment.mime,
                    fileName = attachment.fileName,
                    byteSize = file.byteSize,
                    width = file.width,
                    height = file.height,
                    durationMs = file.durationMs
                )
            )
        )
    }

    // A chunk, 8 MiB as the server sizes it, takes long to encode and quote for the SDK
    override suspend fun uploadSupportChunk(
        threadId: String,
        uploadId: String,
        index: Int,
        data: ByteArray,
        length: Int
    ) {
        withContext(Dispatchers.Default) {
            val encoded = Base64.encodeToString(data, 0, length, Base64.NO_WRAP)
            callAgentV2SupportUpload(
                ApiMethod.AgentV2.UploadSupportChunk(
                    AgentV2SupportUploadChunk(threadId, uploadId, index, encoded)
                )
            )
        }
    }

    override suspend fun completeSupportUpload(threadId: String, uploadId: String): String =
        callAgentV2SupportUpload(
            ApiMethod.AgentV2.CompleteSupportUpload(
                AgentV2SupportUploadCompletion(threadId, uploadId)
            )
        ).attachmentId

    override suspend fun retryRun(clientRunId: String) =
        callAgentV2Run(ApiMethod.AgentV2.RetryRun(clientRunId))

    override suspend fun cancelRun(runId: String) =
        WalletCore.call(ApiMethod.AgentV2.CancelRun(runId))

    override suspend fun stopRun(threadId: String) {
        WalletCore.call(ApiMethod.AgentV2.StopRun(threadId))
    }

    override suspend fun clearThread(threadId: String, revision: Int): AgentV2ThreadResponse =
        callAgentV2Mutation(ApiMethod.AgentV2.ClearThread(threadId, revision))

    override suspend fun closeSupport(threadId: String): AgentV2ThreadResponse =
        callAgentV2Mutation(ApiMethod.AgentV2.CloseSupport(threadId))

    override suspend fun rateSupport(threadId: String, value: String): AgentV2ThreadResponse =
        callAgentV2Mutation(ApiMethod.AgentV2.RateSupport(threadId, value))

    override suspend fun reportProblem(threadId: String, messageId: String?, comment: String?) {
        callAgentV2Mutation(ApiMethod.AgentV2.ReportProblem(threadId, messageId, comment))
    }

    override suspend fun transcribe(request: AgentV2TranscriptionRequest) =
        callAgentV2Mutation(ApiMethod.AgentV2.Transcribe(request))

    override suspend fun setMessageFeedback(
        threadId: String,
        messageId: String,
        feedback: String?
    ) = callAgentV2Mutation(ApiMethod.AgentV2.SetMessageFeedback(threadId, messageId, feedback))

    override suspend fun resolveAction(messageId: String, actionId: String) =
        WalletCore.call(ApiMethod.AgentV2.ResolveAction(messageId, actionId))

    override suspend fun actionPresentation(messageId: String, actionId: String) =
        WalletCore.call(ApiMethod.AgentV2.GetActionPresentation(messageId, actionId))

    companion object {
        // Shared by every chat and list, so that a chat opening knows the consent from its first frame
        @Volatile
        private var isConsentGiven = false

        // A reset of the accounts deletes the consent
        internal fun forgetKnownConsent() {
            isConsentGiven = false
        }
    }
}

private suspend fun <T> callAgentV2Run(method: ApiMethod<T>): T = try {
    WalletCore.call(method)
} catch (error: JSWebViewBridge.ApiError) {
    throw normalizeAgentV2RunError(error)
}

internal fun normalizeAgentV2RunError(error: JSWebViewBridge.ApiError): Throwable {
    val code = error.thrownCode
    if (code != "consent_required") return error
    return AgentV2OperationException(AgentV2MutationError(code, retryable = false), error)
}

private suspend fun <T> callAgentV2SupportUpload(method: ApiMethod<T>): T = try {
    WalletCore.call(method)
} catch (error: JSWebViewBridge.ApiError) {
    throw normalizeAgentV2SupportUploadError(error)
}

/** The server's error of a support upload; one without a code never reached the server, which another try may */
internal fun normalizeAgentV2SupportUploadError(
    error: JSWebViewBridge.ApiError
): AgentV2OperationException {
    val code = error.thrownCode
    return AgentV2OperationException(
        AgentV2MutationError(code ?: "network_error", retryable = code == null),
        error
    )
}

internal suspend fun <T> callAgentV2Mutation(method: ApiMethod<AgentV2MutationResult<T>>): T {
    val result = try {
        WalletCore.call(method)
    } catch (error: JSWebViewBridge.ApiError) {
        val mutationError = (error.parsedResult as? AgentV2MutationResult<*>)?.error ?: throw error
        throw AgentV2OperationException(mutationError, error)
    }
    result.error?.let { throw AgentV2OperationException(it) }
    return requireNotNull(result.value.takeIf { result.ok }) { "invalid_response" }
}

internal class AgentV2OperationException(
    val error: AgentV2MutationError,
    cause: Throwable? = null
) : Exception(error.code, cause)

internal fun getAgentV2HintWalletState(accountId: String?): String? {
    val balance = accountId?.let(BalanceStore::totalBalanceInBaseCurrency) ?: return null
    return if (balance > 0) "funded" else "empty"
}

internal suspend fun loadAgentV2StarterHints(
    getHints: suspend (String?, JSONObject?) -> AgentV2HintsResponse,
    makeSnapshot: suspend () -> AgentHostContextSnapshot
): AgentV2HintsResponse {
    val snapshot = try {
        makeSnapshot()
    } catch (error: CancellationException) {
        throw error
    } catch (_: Exception) {
        null
    }
    currentCoroutineContext().ensureActive()
    val accountId = AccountStore.activeAccountId
    return getHints(
        getAgentV2HintWalletState(accountId),
        snapshot?.takeIf { it.accountId == accountId }?.json
    )
}
