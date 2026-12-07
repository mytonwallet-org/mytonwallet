package io.mywallet.app_air.uiagent.viewControllers.agent

import io.mywallet.app_air.uiagent.agentV2.AgentV2Client
import io.mywallet.app_air.uiagent.agentV2.AgentV2OperationException
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import java.io.RandomAccessFile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val UPLOAD_NOT_FOUND = "support_upload_not_found"
private const val UPLOAD_INCOMPLETE = "support_upload_incomplete"

/** A chunked upload under way, which a retry continues with the chunks the server has not taken yet */
internal class AgentChunkedUpload(val uploadId: String, val chunkSize: Int, val chunkCount: Int) {
    val sentIndexes = mutableSetOf<Int>()
}

/** Why the files of a message to support did not upload, and whether sending it again may help */
internal enum class AgentSupportUploadFailureReason(val canRetry: Boolean) {
    TOO_LARGE(false),
    UNSUPPORTED(false),
    SUPPORT_CLOSED(false),
    CONNECTION(true),
    OTHER(true)
}

internal data class AgentSupportUploadFailure(
    val reason: AgentSupportUploadFailureReason,
    /** The kind of the file that failed, which tells the limit that it exceeds */
    val kind: AgentAttachmentKind
) {
    val canRetry: Boolean
        get() = reason.canRetry

    val text: String
        get() = LocaleController.getString(
            when (reason) {
                AgentSupportUploadFailureReason.TOO_LARGE -> if (kind ==
                    AgentAttachmentKind.VIDEO
                ) {
                    "\$agent_support_upload_video_too_large"
                } else {
                    "\$agent_support_upload_too_large"
                }

                AgentSupportUploadFailureReason.UNSUPPORTED -> "\$agent_support_upload_unsupported"

                AgentSupportUploadFailureReason.SUPPORT_CLOSED -> "\$agent_support_upload_closed"

                AgentSupportUploadFailureReason.CONNECTION -> "\$agent_support_upload_offline"

                AgentSupportUploadFailureReason.OTHER -> "\$agent_support_upload_failed"
            }
        )

    companion object {
        fun of(error: Throwable, kind: AgentAttachmentKind) = AgentSupportUploadFailure(
            when ((error as? AgentV2OperationException)?.error?.code) {
                "attachment_too_large" -> AgentSupportUploadFailureReason.TOO_LARGE

                "attachment_type_unsupported", "attachment_invalid" ->
                    AgentSupportUploadFailureReason.UNSUPPORTED

                "support_ticket_not_open", "attachments_not_allowed" ->
                    AgentSupportUploadFailureReason.SUPPORT_CLOSED

                "network_error", "provider_unavailable", "provider_timeout", "internal_error" ->
                    AgentSupportUploadFailureReason.CONNECTION

                else -> AgentSupportUploadFailureReason.OTHER
            },
            kind
        )
    }
}

/**
 * How the files of a message to support upload: each one's progress from 0 to 1 by its local id, null while it goes
 * at once, which tells nothing on its way; with a [failure] once they stopped
 */
internal data class AgentAttachmentUpload(
    val progress: Map<String, Float?>,
    val failure: AgentSupportUploadFailure? = null
)

/** How far [attachment] has uploaded, from 0 to 1, or null while it goes at once and [isUploading] */
internal fun getAgentAttachmentUploadProgress(
    attachment: AgentOutgoingAttachment,
    isUploading: Boolean
): Float? {
    if (attachment.attachmentId != null) return 1f
    val upload = attachment.chunkedUpload
    val byteSize = attachment.messageAttachment.byteSize
    return when {
        upload != null && byteSize > 0 ->
            upload.sentIndexes.sumOf { getChunkLength(upload, it, byteSize) }.toFloat() / byteSize

        isUploading && attachment.kind != AgentAttachmentKind.VIDEO -> null

        else -> 0f
    }
}

/**
 * Uploads [attachment] to the open support ticket of [threadId] and gives its id. A video goes a chunk at a time, so
 * neither the app nor the bridge ever holds the whole file, and [onProgress] learns of each chunk. A video's upload
 * is kept on it, so a call after a failure sends only the chunks the server has not taken; an upload the server no
 * longer knows, as one an hour old, starts again.
 */
internal suspend fun uploadAgentSupportAttachment(
    client: AgentV2Client,
    threadId: String,
    attachment: AgentOutgoingAttachment,
    onProgress: () -> Unit
): String {
    if (attachment.kind != AgentAttachmentKind.VIDEO) {
        return client.uploadSupportAttachment(threadId, attachment)
    }
    var hasRestarted = false
    var hasResent = false
    while (true) {
        val upload = attachment.chunkedUpload ?: client.beginSupportUpload(threadId, attachment)
            .let { AgentChunkedUpload(it.uploadId, it.chunkSize, it.chunkCount) }
            .also { attachment.chunkedUpload = it }
        try {
            sendMissingChunks(client, threadId, attachment, upload, onProgress)
            return client.completeSupportUpload(threadId, upload.uploadId)
        } catch (error: AgentV2OperationException) {
            when {
                error.error.code == UPLOAD_NOT_FOUND && !hasRestarted -> {
                    hasRestarted = true
                    attachment.chunkedUpload = null
                }

                // The server lacks a chunk this side counts as sent, so each goes again
                error.error.code == UPLOAD_INCOMPLETE && !hasResent -> {
                    hasResent = true
                    upload.sentIndexes.clear()
                }

                else -> throw error
            }
            onProgress()
        }
    }
}

private suspend fun sendMissingChunks(
    client: AgentV2Client,
    threadId: String,
    attachment: AgentOutgoingAttachment,
    upload: AgentChunkedUpload,
    onProgress: () -> Unit
) {
    val byteSize = attachment.messageAttachment.byteSize
    val buffer = ByteArray(upload.chunkSize)
    for (index in 0 until upload.chunkCount) {
        if (index in upload.sentIndexes) continue
        val length = getChunkLength(upload, index, byteSize).toInt()
        withContext(Dispatchers.IO) {
            RandomAccessFile(attachment.file, "r").use { input ->
                input.seek(index.toLong() * upload.chunkSize)
                input.readFully(buffer, 0, length)
            }
        }
        client.uploadSupportChunk(threadId, upload.uploadId, index, buffer, length)
        upload.sentIndexes += index
        onProgress()
    }
}

// Every chunk but the last is exactly the chunk size
private fun getChunkLength(upload: AgentChunkedUpload, index: Int, byteSize: Long): Long {
    val start = index.toLong() * upload.chunkSize
    return (byteSize - start).coerceIn(0L, upload.chunkSize.toLong())
}
