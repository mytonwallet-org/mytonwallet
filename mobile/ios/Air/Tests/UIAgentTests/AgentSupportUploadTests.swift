import XCTest
@testable import UIAgent
import WalletContext
import WalletCore
import WalletResources

@MainActor
final class AgentSupportUploadTests: XCTestCase {
    /// Ten bytes go as chunks of 4, 4 and 2
    private static let videoBytes = Data((0..<10).map { UInt8($0) })

    private var fileURL: URL!

    override class func setUp() {
        super.setUp()
        _ = WalletResourcesBundle.bundle.load()
    }

    override func setUpWithError() throws {
        fileURL = FileManager.default.temporaryDirectory.appending(component: "support-upload-\(UUID().uuidString).mp4")
        try Self.videoBytes.write(to: fileURL)
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: fileURL)
        super.tearDown()
    }

    /// A video that failed midway goes on with the chunks the server has not taken, as the same upload
    func testVideoRetrySendsOnlyTheChunksTheServerLacks() async throws {
        let client = UploadClient()
        let video = makeVideo()
        client.chunkErrors = [1: ApiAgentV2SupportUploadError(code: nil)]

        await XCTAssertThrowsErrorAsync(try await self.upload(video, with: client))
        XCTAssertEqual(client.sentChunks.map(\.index), [0, 1])
        XCTAssertEqual(getAgentAttachmentUploadProgress(video, isUploading: false), 0.4)

        let attachmentId = try await upload(video, with: client)

        XCTAssertEqual(attachmentId, "attachment-upload-1")
        XCTAssertEqual(client.beginCount, 1)
        XCTAssertEqual(client.sentChunks.map(\.index), [0, 1, 1, 2])
        XCTAssertEqual(client.sentChunks.map(\.uploadId), Array(repeating: "upload-1", count: 4))
        XCTAssertEqual(client.sentChunks.last?.data, Data([8, 9]))
        XCTAssertEqual(client.completedUploadIds, ["upload-1"])
    }

    /// An upload the server no longer knows, as one an hour old, starts again with every chunk
    func testExpiredUploadStartsAgain() async throws {
        let client = UploadClient()
        let video = makeVideo()
        client.chunkErrors = [1: ApiAgentV2SupportUploadError(code: nil)]
        await XCTAssertThrowsErrorAsync(try await self.upload(video, with: client))
        client.chunkErrors = [1: ApiAgentV2SupportUploadError(code: "support_upload_not_found")]

        let attachmentId = try await upload(video, with: client)

        XCTAssertEqual(attachmentId, "attachment-upload-2")
        XCTAssertEqual(client.beginCount, 2)
        XCTAssertEqual(
            client.sentChunks.filter { $0.uploadId == "upload-2" }.map(\.index),
            [0, 1, 2]
        )
    }

    /// The server lacks a chunk this side counts as sent: every chunk goes again, once
    func testIncompleteUploadSendsEveryChunkAgain() async throws {
        let client = UploadClient()
        let video = makeVideo()
        client.completionErrors = [ApiAgentV2SupportUploadError(code: "support_upload_incomplete")]

        let attachmentId = try await upload(video, with: client)

        XCTAssertEqual(attachmentId, "attachment-upload-1")
        XCTAssertEqual(client.sentChunks.map(\.index), [0, 1, 2, 0, 1, 2])
        XCTAssertEqual(client.completedUploadIds, ["upload-1", "upload-1"])
    }

    /// The failures the server names say why, and whether sending again may help
    func testFailureReasonsFollowTheServersCodes() {
        let cases: [(String?, ApiAgentV2AttachmentKind, AgentSupportUploadFailure.Reason, Bool, String)] = [
            ("attachment_too_large", .image, .tooLarge, false, "$agent_support_upload_too_large"),
            ("attachment_too_large", .video, .tooLarge, false, "$agent_support_upload_video_too_large"),
            ("attachment_type_unsupported", .image, .unsupported, false, "$agent_support_upload_unsupported"),
            ("attachment_invalid", .image, .unsupported, false, "$agent_support_upload_unsupported"),
            ("support_ticket_not_open", .logs, .supportClosed, false, "$agent_support_upload_closed"),
            ("attachments_not_allowed", .image, .supportClosed, false, "$agent_support_upload_closed"),
            (nil, .image, .connection, true, "$agent_support_upload_offline"),
            ("network_error", .video, .connection, true, "$agent_support_upload_offline"),
            ("provider_timeout", .video, .connection, true, "$agent_support_upload_offline"),
            ("rate_limited", .image, .other, true, "$agent_support_upload_failed"),
        ]
        for (code, kind, reason, canRetry, textKey) in cases {
            let failure = AgentSupportUploadFailure(error: ApiAgentV2SupportUploadError(code: code), kind: kind)
            XCTAssertEqual(failure.reason, reason, "\(code ?? "nil")")
            XCTAssertEqual(failure.canRetry, canRetry, "\(code ?? "nil")")
            XCTAssertEqual(failure.text, lang(textKey), "\(code ?? "nil")")
        }
        XCTAssertEqual(AgentSupportUploadFailure(error: CocoaError(.fileReadNoSuchFile), kind: .image).reason, .other)
    }

    private func makeVideo() -> AgentSupportOutgoingAttachment {
        AgentSupportOutgoingAttachment(
            kind: .video,
            mime: "video/mp4",
            fileName: fileURL.lastPathComponent,
            fileURL: fileURL,
            byteSize: Self.videoBytes.count
        )
    }

    private func upload(_ attachment: AgentSupportOutgoingAttachment, with client: UploadClient) async throws -> String {
        try await uploadAgentSupportAttachment(client: client, threadId: "support-thread", attachment: attachment) {}
    }
}

@MainActor
private final class UploadClient: AgentSupportUploadClient {
    struct Chunk {
        let uploadId: String
        let index: Int
        let data: Data
    }

    private(set) var beginCount = 0
    private(set) var sentChunks: [Chunk] = []
    private(set) var completedUploadIds: [String] = []
    /// Each fails the next chunk of its index, once
    var chunkErrors: [Int: Error] = [:]
    var completionErrors: [Error] = []

    func uploadSupportAttachment(
        threadId: String,
        attachment: AgentSupportOutgoingAttachment,
        data: Data
    ) async throws -> String {
        "attachment"
    }

    func beginSupportUpload(
        threadId: String,
        attachment: AgentSupportOutgoingAttachment
    ) async throws -> ApiAgentV2SupportUploadBeginResponse {
        beginCount += 1
        let chunkSize = 4
        return ApiAgentV2SupportUploadBeginResponse(
            uploadId: "upload-\(beginCount)",
            chunkSize: chunkSize,
            chunkCount: (attachment.byteSize + chunkSize - 1) / chunkSize
        )
    }

    func uploadSupportChunk(threadId: String, uploadId: String, index: Int, data: Data) async throws {
        sentChunks.append(Chunk(uploadId: uploadId, index: index, data: data))
        if let error = chunkErrors.removeValue(forKey: index) { throw error }
    }

    func completeSupportUpload(threadId: String, uploadId: String) async throws -> String {
        completedUploadIds.append(uploadId)
        if !completionErrors.isEmpty { throw completionErrors.removeFirst() }
        return "attachment-\(uploadId)"
    }
}

private func XCTAssertThrowsErrorAsync<T>(
    _ expression: @autoclosure () async throws -> T,
    file: StaticString = #filePath,
    line: UInt = #line
) async {
    do {
        _ = try await expression()
        XCTFail("Expected an error", file: file, line: line)
    } catch {}
}
