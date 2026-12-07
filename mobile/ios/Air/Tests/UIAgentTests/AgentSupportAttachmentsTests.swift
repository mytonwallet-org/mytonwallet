import XCTest
@testable import UIAgent
import WalletContext
import WalletCore
import WalletResources

@MainActor
final class AgentSupportAttachmentsTests: XCTestCase {
    override class func setUp() {
        super.setUp()
        _ = WalletResourcesBundle.bundle.load()
    }

    /// A support message's files show with their signed links; one of a kind this app doesn't know is left out, and the
    /// message stays
    func testSupportMessagesBringTheirFiles() throws {
        let message = try decodeMessage([
            "id": "user-1", "threadId": "support-thread", "role": "user", "status": "complete",
            "content": ["kind": "markdown", "text": ""], "createdAt": "2026-10-02T00:00:00.000Z",
            "attachments": [
                [
                    "id": "11111111-1111-4111-8111-111111111111", "kind": "image", "mime": "image/jpeg",
                    "byteSize": 1200, "width": 800, "height": 600,
                    "url": "https://agent.example/api/v2/attachments/1?exp=1&sig=a", "urlExpiresAt": "2026-10-02T01:00:00.000Z",
                ],
                [
                    "id": "22222222-2222-4222-8222-222222222222", "kind": "video", "mime": "video/mp4",
                    "byteSize": 5_000_000, "durationMs": 12_500, "isRemoved": true,
                    "url": "https://agent.example/api/v2/attachments/2?exp=1&sig=b", "urlExpiresAt": "2026-10-02T01:00:00.000Z",
                ],
                [
                    "id": "33333333-3333-4333-8333-333333333333", "kind": "audio", "mime": "audio/mpeg",
                    "byteSize": 10, "url": "https://agent.example/3", "urlExpiresAt": "2026-10-02T01:00:00.000Z",
                ],
            ],
        ])

        let native = AgentV2NativeMessage(persisted: message)

        XCTAssertEqual(native.attachments.map(\.kind), [.image, .video])
        XCTAssertEqual(native.attachments.first?.url.absoluteString, "https://agent.example/api/v2/attachments/1?exp=1&sig=a")
        XCTAssertEqual(native.attachments.first?.width, 800)
        XCTAssertEqual(native.attachments.last?.durationMs, 12_500)
        // A file the server removed stays, marked as such
        XCTAssertEqual(native.attachments.map(\.isRemoved), [false, true])
    }

    /// Support's request for the app's logs names the operator who asked, and reads as a request in the chat
    func testLogsRequestIsASupportEvent() throws {
        let message = try decodeMessage([
            "id": "event-1", "threadId": "support-thread", "role": "event", "status": "complete",
            "code": "logs_requested", "author": ["operatorId": "alex", "name": "Alex"],
            "createdAt": "2026-10-02T00:00:00.000Z",
        ])

        let native = AgentV2NativeMessage(persisted: message)

        XCTAssertEqual(native.supportEvent, .logsRequested(ApiAgentV2OperatorAuthor(operatorId: "alex", name: "Alex")))
        XCTAssertEqual(native.text, lang("$agent_support_logs_requested"))
    }

    /// The request offers the logs until a message of the user's with logs after it is stored, waits while they are
    /// prepared or go, and hides once support no longer takes files
    func testLogsRequestOffersTheLogsUntilTheyAreStored() throws {
        let request = try AgentV2NativeMessage(persisted: decodeMessage([
            "id": "event-1", "threadId": "support-thread", "role": "event", "status": "complete",
            "code": "logs_requested", "author": ["operatorId": "alex", "name": "Alex"],
            "createdAt": "2026-10-02T00:00:00.000Z",
        ]))
        var localLogs = AgentV2NativeMessage(id: "local-ios-1", threadId: "support-thread", role: .user, text: "")
        localLogs.attachments = [AgentSupportAttachment(
            id: "local-1", kind: .logs, url: URL(fileURLWithPath: "/tmp/logs.zip"), fileName: "logs.zip", byteSize: 10
        )]
        var storedLogs = localLogs
        storedLogs.id = "user-2"

        func getState(_ messages: [AgentV2NativeMessage], canShare: Bool = true, isPreparing: Bool = false) -> AgentLogsRequestState {
            AgentSupportPresentation.getLogsRequestState(
                messages: messages,
                eventMessageID: request.id,
                canShare: canShare,
                isPreparing: isPreparing,
                isSending: { $0 == "local-ios-1" }
            )
        }

        XCTAssertEqual(getState([request]), .shareable)
        XCTAssertEqual(getState([request], isPreparing: true), .sharing)
        XCTAssertEqual(getState([request, localLogs]), .sharing)
        XCTAssertEqual(getState([request, storedLogs]), .shared)
        XCTAssertEqual(getState([storedLogs, request]), .shareable)
        XCTAssertEqual(getState([request, storedLogs], canShare: false), .hidden)
    }

    /// A shared file keeps the server's name without any folders in it, and logs without a name take the logs' name
    func testSharedFileTakesItsName() {
        func getName(_ fileName: String?) -> String {
            AgentSupportAttachment(
                id: "logs-1",
                kind: .logs,
                url: URL(string: "https://agent.example/logs")!,
                fileName: fileName,
                byteSize: 10
            ).shareFileName
        }
        let defaultName = "\(lang("$agent_support_logs_file")).zip"

        XCTAssertEqual(getName("mtw_logs_1.zip"), "mtw_logs_1.zip")
        XCTAssertEqual(getName("../../Documents/mtw_logs_1.zip"), "mtw_logs_1.zip")
        XCTAssertEqual(getName(nil), defaultName)
        XCTAssertEqual(getName(""), defaultName)
        XCTAssertEqual(getName(".."), defaultName)
        XCTAssertEqual(getName("/"), defaultName)
    }

    private func decodeMessage(_ json: [String: Any]) throws -> ApiAgentV2PersistedMessage {
        try JSONDecoder().decode(ApiAgentV2PersistedMessage.self, from: JSONSerialization.data(withJSONObject: json))
    }
}
