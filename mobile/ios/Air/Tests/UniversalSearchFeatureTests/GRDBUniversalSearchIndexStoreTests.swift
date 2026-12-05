import Foundation
import GRDB
import Testing
import UniversalSearchCore
import UniversalSearchPersistence

@Suite("Universal Search index store")
struct GRDBUniversalSearchIndexStoreTests {
    private static let tokens = SearchSourceID("wallet-core:tokens")
    private static let wallets = SearchSourceID("wallet-core:wallets")

    @Test
    func `creating the store leaves the disk untouched`() throws {
        let directory = TemporaryDirectory()

        _ = GRDBUniversalSearchIndexStore(databaseURL: directory.databaseURL)

        #expect(!FileManager.default.fileExists(atPath: directory.databaseURL.path(percentEncoded: false)))
    }

    @Test
    func `a database written in another format is replaced by an empty one`() async throws {
        let directory = TemporaryDirectory()
        try FileManager.default.createDirectory(at: directory.url, withIntermediateDirectories: true)
        let foreignDatabase = try DatabaseQueue(path: directory.databaseURL.path(percentEncoded: false))
        try await foreignDatabase.write { db in
            try db.execute(sql: """
                CREATE TABLE search_documents (payload BLOB);
                WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 64)
                INSERT INTO search_documents SELECT randomblob(65536) FROM n;
                """)
        }
        try foreignDatabase.close()
        let foreignSize = directory.databaseSize
        let store = GRDBUniversalSearchIndexStore(databaseURL: directory.databaseURL)

        let snapshots = try await store.snapshots(forScopeKeys: ["account-a"])

        #expect(snapshots.isEmpty)
        #expect(directory.databaseSize < foreignSize / 4)
    }

    @Test
    func `snapshots of 300 accounts keep the file as small as of a few`() async throws {
        let directory = TemporaryDirectory()
        let store = GRDBUniversalSearchIndexStore(databaseURL: directory.databaseURL)
        let snapshot = Self.snapshot(source: Self.tokens, documentCount: 300)
        var sizeAfterTenAccounts = 0

        for account in 1...300 {
            try await store.replace(snapshot, scopeKey: "account-\(account)")
            if account == 10 {
                sizeAfterTenAccounts = directory.databaseSize
            }
        }

        #expect(directory.databaseSize < sizeAfterTenAccounts * 2)
    }

    @Test
    func `a source keeps the snapshots of its four most recently used scopes`() async throws {
        let directory = TemporaryDirectory()
        let store = GRDBUniversalSearchIndexStore(databaseURL: directory.databaseURL)
        let snapshot = Self.snapshot(source: Self.tokens, documentCount: 3)
        for scopeKey in ["account-a", "account-b", "account-c", "account-d"] {
            try await store.replace(snapshot, scopeKey: scopeKey)
        }

        _ = try await store.snapshots(forScopeKeys: ["account-a"])
        try await store.replace(snapshot, scopeKey: "account-e")

        #expect(try await store.snapshots(forScopeKeys: ["account-b"]).isEmpty)
        #expect(try await store.candidateEntityIDs(
            for: UniversalSearchQuery("Token"),
            scopeKeys: ["account-b"],
            limit: 10
        ).isEmpty)
        #expect(try await store.snapshots(
            forScopeKeys: ["account-a", "account-c", "account-d", "account-e"]
        ).count == 4)
    }

    @Test
    func `scopes of other sources do not displace a source's snapshot`() async throws {
        let directory = TemporaryDirectory()
        let store = GRDBUniversalSearchIndexStore(databaseURL: directory.databaseURL)
        try await store.replace(Self.snapshot(source: Self.wallets, documentCount: 3), scopeKey: "mainnet")

        for account in 1...10 {
            try await store.replace(Self.snapshot(source: Self.tokens, documentCount: 3), scopeKey: "account-\(account)")
        }

        #expect(try await store.snapshots(forScopeKeys: ["mainnet"]).map(\.sourceID) == [Self.wallets])
    }

    private static func snapshot(source: SearchSourceID, documentCount: Int) -> UniversalSearchSourceSnapshot {
        UniversalSearchSourceSnapshot(
            sourceID: source,
            generatedAt: Date(timeIntervalSince1970: 0),
            documents: (1...documentCount).map { index in
                SearchDocument(
                    id: SearchEntityID("\(source.rawValue):\(index)"),
                    kind: .token,
                    fields: [
                        SearchField("Token \(index)", kind: .title),
                        SearchField("TKN\(index)", kind: .symbol),
                        SearchField("ton-token-\(index)", kind: .identifier, matchPolicy: .exact),
                    ]
                )
            }
        )
    }
}

private final class TemporaryDirectory {
    let url: URL

    init() {
        url = FileManager.default.temporaryDirectory
            .appendingPathComponent("UniversalSearchStoreTests-\(UUID().uuidString)", isDirectory: true)
            .appendingPathComponent("search", isDirectory: true)
    }

    deinit {
        try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
    }

    var databaseURL: URL {
        url.appendingPathComponent("UniversalSearch.sqlite", isDirectory: false)
    }

    /// The database file with its write-ahead log, where recent writes live until a checkpoint
    var databaseSize: Int {
        ["", "-wal"].reduce(0) { total, suffix in
            let path = databaseURL.path(percentEncoded: false) + suffix
            let size = (try? FileManager.default.attributesOfItem(atPath: path)[.size] as? Int) ?? 0
            return total + size
        }
    }
}
