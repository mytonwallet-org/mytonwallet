import Foundation
import WalletContext
import WalletCore

/// A chunked upload under way, which a retry continues with the chunks the server has not taken yet
@MainActor
final class AgentChunkedUpload {
    let uploadId: String
    let chunkSize: Int
    let chunkCount: Int
    var sentIndexes = Set<Int>()

    init(uploadId: String, chunkSize: Int, chunkCount: Int) {
        self.uploadId = uploadId
        self.chunkSize = chunkSize
        self.chunkCount = chunkCount
    }

    /// Every chunk but the last is exactly the chunk size
    func getChunkLength(at index: Int, byteSize: Int) -> Int {
        min(max(byteSize - index * chunkSize, 0), chunkSize)
    }
}

/// Why the files of a message to support did not upload, and whether sending it again may help
struct AgentSupportUploadFailure: Equatable, Sendable {
    enum Reason: Equatable, Sendable {
        case tooLarge
        case unsupported
        case supportClosed
        case connection
        case other
    }

    let reason: Reason
    /// The kind of the file that failed, which tells the limit it exceeds
    let kind: ApiAgentV2AttachmentKind

    init(reason: Reason, kind: ApiAgentV2AttachmentKind) {
        self.reason = reason
        self.kind = kind
    }

    /// The failure of an upload of a file of `kind` that threw `error`; an error with no server code never reached the
    /// server, which another try may
    init(error: Error, kind: ApiAgentV2AttachmentKind) {
        let reason: Reason
        if let error = error as? ApiAgentV2SupportUploadError {
            switch error.code {
            case "attachment_too_large": reason = .tooLarge
            case "attachment_type_unsupported", "attachment_invalid": reason = .unsupported
            case "support_ticket_not_open", "attachments_not_allowed": reason = .supportClosed
            case nil, "network_error", "provider_unavailable", "provider_timeout", "internal_error": reason = .connection
            default: reason = .other
            }
        } else {
            reason = .other
        }
        self.init(reason: reason, kind: kind)
    }

    var canRetry: Bool {
        switch reason {
        case .connection, .other: true
        case .tooLarge, .unsupported, .supportClosed: false
        }
    }

    var text: String {
        switch reason {
        case .tooLarge: lang(kind == .video ? "$agent_support_upload_video_too_large" : "$agent_support_upload_too_large")
        case .unsupported: lang("$agent_support_upload_unsupported")
        case .supportClosed: lang("$agent_support_upload_closed")
        case .connection: lang("$agent_support_upload_offline")
        case .other: lang("$agent_support_upload_failed")
        }
    }
}

/// How the files of a message to support upload: each one's progress from 0 to 1 by the id of its display attachment,
/// nil while it goes at once, which tells nothing on its way; with a `failure` once they stopped
struct AgentAttachmentUploadState: Equatable, Sendable {
    var progress: [String: Double?]
    var failure: AgentSupportUploadFailure?

    /// The files waiting to upload, none of them on its way yet
    init(waiting attachments: [AgentSupportAttachment]) {
        progress = Dictionary(uniqueKeysWithValues: attachments.map { ($0.id, Optional(0.0)) })
        failure = nil
    }

    init(progress: [String: Double?], failure: AgentSupportUploadFailure? = nil) {
        self.progress = progress
        self.failure = failure
    }
}

/// How far `attachment` has uploaded, from 0 to 1, or nil while it goes at once and `isUploading`
@MainActor
func getAgentAttachmentUploadProgress(_ attachment: AgentSupportOutgoingAttachment, isUploading: Bool) -> Double? {
    if attachment.attachmentId != nil { return 1 }
    if let upload = attachment.chunkedUpload, attachment.byteSize > 0 {
        let sent = upload.sentIndexes.reduce(0) { $0 + upload.getChunkLength(at: $1, byteSize: attachment.byteSize) }
        return Double(sent) / Double(attachment.byteSize)
    }
    return isUploading && attachment.kind != .video ? nil : 0
}

private let uploadNotFoundCode = "support_upload_not_found"
private let uploadIncompleteCode = "support_upload_incomplete"

/// Uploads `attachment` to the open support ticket of `threadId` and gives its id. A video goes a chunk at a time, so
/// neither the app nor the bridge ever holds the whole file, and `onProgress` learns of each chunk. A video's upload is
/// kept on it, so a call after a failure sends only the chunks the server has not taken; an upload the server no longer
/// knows, as one an hour old, starts again.
@MainActor
func uploadAgentSupportAttachment(
    client: AgentSupportUploadClient,
    threadId: String,
    attachment: AgentSupportOutgoingAttachment,
    onProgress: () -> Void
) async throws -> String {
    guard attachment.kind == .video else {
        let data = try await readAgentSupportFile(attachment.fileURL, offset: 0, length: attachment.byteSize)
        return try await client.uploadSupportAttachment(threadId: threadId, attachment: attachment, data: data)
    }
    var hasRestarted = false
    var hasResent = false
    while true {
        let upload: AgentChunkedUpload
        if let chunkedUpload = attachment.chunkedUpload {
            upload = chunkedUpload
        } else {
            let response = try await client.beginSupportUpload(threadId: threadId, attachment: attachment)
            upload = AgentChunkedUpload(uploadId: response.uploadId, chunkSize: response.chunkSize, chunkCount: response.chunkCount)
            attachment.chunkedUpload = upload
        }
        do {
            for index in 0..<upload.chunkCount where !upload.sentIndexes.contains(index) {
                try Task.checkCancellation()
                let data = try await readAgentSupportFile(
                    attachment.fileURL,
                    offset: index * upload.chunkSize,
                    length: upload.getChunkLength(at: index, byteSize: attachment.byteSize)
                )
                try await client.uploadSupportChunk(threadId: threadId, uploadId: upload.uploadId, index: index, data: data)
                upload.sentIndexes.insert(index)
                onProgress()
            }
            return try await client.completeSupportUpload(threadId: threadId, uploadId: upload.uploadId)
        } catch let error as ApiAgentV2SupportUploadError {
            if error.code == uploadNotFoundCode, !hasRestarted {
                hasRestarted = true
                attachment.chunkedUpload = nil
            } else if error.code == uploadIncompleteCode, !hasResent {
                // The server lacks a chunk this side counts as sent, so each goes again
                hasResent = true
                upload.sentIndexes.removeAll()
            } else {
                throw error
            }
            onProgress()
        }
    }
}

/// `length` bytes of the file at `url` from `offset`, read off the main thread
@concurrent private func readAgentSupportFile(_ url: URL, offset: Int, length: Int) async throws -> Data {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    try handle.seek(toOffset: UInt64(offset))
    let data = try handle.read(upToCount: length) ?? Data()
    guard data.count == length else { throw CocoaError(.fileReadCorruptFile) }
    return data
}
