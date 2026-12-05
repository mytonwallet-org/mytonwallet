import Foundation
import Testing
import ZIPFoundation
@testable import WalletCore

@Suite("Agent V2 support uploads")
struct AgentV2SupportUploadTests {
    /// The bridge passes the SDK's error with its own properties, where the server's code is
    @Test
    func thrownErrorGivesTheServersCode() {
        let thrown = """
        {"message":"Attachment is too large.","name":"AgentV2HttpError","stack":"","additionalData":\
        {"status":413,"code":"attachment_too_large","retryable":false}}
        """
        #expect(getAgentV2ThrownCode(thrown) == "attachment_too_large")
        #expect(getAgentV2ThrownCode(#"{"message":"Load failed","name":"TypeError","additionalData":{}}"#) == nil)
        #expect(getAgentV2ThrownCode(nil) == nil)
    }

    /// Over its limit, the logs archive drops the oldest whole lines of the app's own logs, keeping the newest
    @Test
    func logsArchiveKeepsTheNewestLinesWithinItsLimit() throws {
        let directory = FileManager.default.temporaryDirectory.appending(component: "logs-test-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        // Random hex compresses poorly, so the archive is about as large as the logs
        let lines = (0..<4000).map { index in
            "\(index)\t" + (0..<8).map { _ in String(UInt64.random(in: 0...UInt64.max), radix: 16) }.joined()
        }
        let nativeLogsURL = directory.appending(component: "native.tsv")
        try Data(lines.joined(separator: "\n").appending("\n").utf8).write(to: nativeLogsURL)
        let maxByteSize = 64 * 1024

        let archiveURL = try SupportDiagnosticsArchive.create(
            nativeLogsURL: nativeLogsURL,
            diagnosticsData: Data("{}\n".utf8),
            sdkLogsData: Data("[]\n".utf8),
            sdkLogsError: nil,
            maxByteSize: maxByteSize,
            destinationDirectory: directory
        )

        let size = try #require(try archiveURL.resourceValues(forKeys: [.fileSizeKey]).fileSize)
        #expect(size <= maxByteSize)
        let archive = try Archive(url: archiveURL, accessMode: .read)
        let entry = try #require(archive[SupportDiagnosticsArchive.nativeLogsFilename])
        var kept = Data()
        _ = try archive.extract(entry) { kept.append($0) }
        let keptLines = try #require(String(data: kept, encoding: .utf8)).split(separator: "\n").map(String.init)
        #expect(!keptLines.isEmpty)
        #expect(keptLines.count < lines.count)
        #expect(keptLines == Array(lines.suffix(keptLines.count)))
    }

    /// Once none of the app's own logs are left, the archive drops the oldest entries of the SDK's logs to fit, which
    /// stay a JSON array
    @Test
    func logsArchiveTrimsTheSDKLogsOnceTheAppsOwnAreGone() throws {
        let directory = FileManager.default.temporaryDirectory.appending(component: "logs-test-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let messages = (0..<4000).map { index in
            "sdk-\(index) " + (0..<8).map { _ in String(UInt64.random(in: 0...UInt64.max), radix: 16) }.joined()
        }
        let nativeLogsURL = directory.appending(component: "native.tsv")
        try Data("native\n".utf8).write(to: nativeLogsURL)
        let maxByteSize = 64 * 1024

        let archiveURL = try SupportDiagnosticsArchive.create(
            nativeLogsURL: nativeLogsURL,
            diagnosticsData: Data("{}\n".utf8),
            sdkLogsData: try SupportDiagnosticsArchive.encodeSDKLogs(messages.map { ["message": $0] }),
            sdkLogsError: nil,
            maxByteSize: maxByteSize,
            destinationDirectory: directory
        )

        let size = try #require(try archiveURL.resourceValues(forKeys: [.fileSizeKey]).fileSize)
        #expect(size <= maxByteSize)
        let archive = try Archive(url: archiveURL, accessMode: .read)
        let entry = try #require(archive[SupportDiagnosticsArchive.sdkLogsFilename])
        var kept = Data()
        _ = try archive.extract(entry) { kept.append($0) }
        let entries = try #require(try JSONSerialization.jsonObject(with: kept) as? [[String: String]])
        let keptMessages = entries.compactMap { $0["message"] }
        #expect(!keptMessages.isEmpty)
        #expect(keptMessages.count < messages.count)
        #expect(keptMessages == Array(messages.suffix(keptMessages.count)))
    }
}
