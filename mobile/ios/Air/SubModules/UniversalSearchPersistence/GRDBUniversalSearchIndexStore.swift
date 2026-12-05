import Foundation
import GRDB
import OSLog
import UniversalSearchCore

private let persistenceLog = Logger(
    subsystem: "io.mywallet.air",
    category: "UniversalSearchPersistence"
)

/// Opens its database on first use, off the caller's thread. The database is a rebuildable cache: a file written in
/// another format, or one that fails to open, is deleted and created anew.
public actor GRDBUniversalSearchIndexStore: UniversalSearchIndexStore {
    private struct LoadedSnapshots {
        let snapshots: [UniversalSearchSourceSnapshot]
        let removedCorruptRows: Bool
    }

    public static let defaultDatabaseURL = URL.applicationSupportDirectory
        .appendingPathComponent("air", isDirectory: true)
        .appendingPathComponent("search", isDirectory: true)
        .appendingPathComponent("UniversalSearch.sqlite", isDirectory: false)

    /// Stored in `user_version`. Bump it whenever the schema, the payload encoding or `SearchTextNormalizer` changes.
    private static let formatVersion = 5
    /// A source keeps its snapshots of this many scopes, the ones it was used in most recently. Every account has its
    /// own scope, and a snapshot of the token catalog takes megabytes.
    private static let maxScopesPerSource = 4

    private let databaseURL: URL
    private var database: DatabasePool?

    public init(databaseURL: URL = GRDBUniversalSearchIndexStore.defaultDatabaseURL) {
        self.databaseURL = databaseURL
    }

    public func snapshots(
        forScopeKeys scopeKeys: Set<String>
    ) async throws -> [UniversalSearchSourceSnapshot] {
        guard !scopeKeys.isEmpty else { return [] }
        return try await openedDatabase().write { db in
            var snapshots: [UniversalSearchSourceSnapshot] = []
            let useOrder = try Self.nextUseOrder(db)
            for scopeKey in scopeKeys.sorted() {
                try db.execute(
                    sql: "UPDATE search_source_snapshots SET use_order = ? WHERE scope_key = ?",
                    arguments: [useOrder, scopeKey]
                )
                let loaded = try Self.loadSnapshots(db, scopeKey: scopeKey)
                if loaded.removedCorruptRows {
                    try Self.synchronizeMaterializedDocuments(scopeKey: scopeKey, db: db)
                }
                snapshots.append(contentsOf: loaded.snapshots)
            }
            return snapshots
        }
    }

    public func replace(
        _ snapshot: UniversalSearchSourceSnapshot,
        scopeKey: String
    ) async throws {
        let payload = try Self.encode(snapshot)
        try await openedDatabase().write { db in
            let existing: Data? = try Data.fetchOne(
                db,
                sql: """
                    SELECT payload FROM search_source_snapshots
                    WHERE scope_key = ? AND source_id = ?
                    """,
                arguments: [scopeKey, snapshot.sourceID.rawValue]
            )
            try db.execute(
                sql: """
                    INSERT INTO search_source_snapshots (scope_key, source_id, payload, use_order)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT (scope_key, source_id)
                    DO UPDATE SET payload = excluded.payload, use_order = excluded.use_order
                    """,
                arguments: [scopeKey, snapshot.sourceID.rawValue, payload, try Self.nextUseOrder(db)]
            )
            if existing != payload {
                try Self.synchronizeMaterializedDocuments(scopeKey: scopeKey, db: db)
            }
            try Self.removeLeastRecentlyUsedScopes(sourceID: snapshot.sourceID, db: db)
        }
    }

    public func removeSnapshot(
        sourceID: SearchSourceID,
        scopeKey: String
    ) async throws {
        try await openedDatabase().write { db in
            try Self.removeSnapshot(sourceID: sourceID, scopeKey: scopeKey, db: db)
        }
    }

    public func candidateEntityIDs(
        for query: UniversalSearchQuery,
        scopeKeys: Set<String>,
        limit: Int
    ) async throws -> [SearchEntityID] {
        guard !query.isEmpty, limit > 0, !scopeKeys.isEmpty else { return [] }
        let orderedScopeKeys = scopeKeys.sorted()
        let scopeKeyPlaceholders = orderedScopeKeys.map { _ in "?" }.joined(separator: ", ")
        return try await openedDatabase().read { db in
            var result: [SearchEntityID] = []
            var seen = Set<SearchEntityID>()

            let exactIDs = try String.fetchAll(
                db,
                sql: """
                    SELECT document.entity_id
                    FROM search_exact_identifiers identifier
                    JOIN search_documents document ON document.id = identifier.document_id
                    WHERE document.scope_key IN (\(scopeKeyPlaceholders))
                        AND identifier.normalized_value = ?
                    ORDER BY document.retrieval_priority DESC, document.entity_id
                    LIMIT ?
                    """,
                arguments: StatementArguments(
                    orderedScopeKeys + [query.normalizedIdentifier, String(limit)]
                )
            )
            for rawID in exactIDs {
                let id = SearchEntityID(rawID)
                if seen.insert(id).inserted {
                    result.append(id)
                }
            }

            guard !query.requiresExactIdentifierMatch,
                  result.count < limit,
                  let ftsQuery = Self.ftsQuery(for: query) else {
                return result
            }

            let textIDs = try String.fetchAll(
                db,
                sql: """
                    SELECT document.entity_id
                    FROM search_documents_fts
                    JOIN search_documents document ON document.id = search_documents_fts.rowid
                    WHERE search_documents_fts MATCH ?
                        AND document.scope_key IN (\(scopeKeyPlaceholders))
                    ORDER BY bm25(search_documents_fts, 10.0, 10.0, 6.0, 4.0, 3.0, 1.0),
                             document.retrieval_priority DESC,
                             document.entity_id
                    LIMIT ?
                    """,
                arguments: StatementArguments([ftsQuery] + orderedScopeKeys + [String(limit)])
            )
            for rawID in textIDs where result.count < limit {
                let id = SearchEntityID(rawID)
                if seen.insert(id).inserted {
                    result.append(id)
                }
            }
            return result
        }
    }

    private func openedDatabase() throws -> DatabasePool {
        if let database {
            return database
        }
        let database = try Self.openDatabase(at: databaseURL)
        self.database = database
        return database
    }

    private static func openDatabase(at databaseURL: URL) throws -> DatabasePool {
        var directoryURL = databaseURL.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: directoryURL, withIntermediateDirectories: true)
        var resourceValues = URLResourceValues()
        resourceValues.isExcludedFromBackup = true
        try? directoryURL.setResourceValues(resourceValues)

        do {
            if let database = try openDatabaseInCurrentFormat(at: databaseURL) {
                return database
            }
        } catch {
            persistenceLog.error(
                "Discarding unreadable search index error=\(String(describing: error), privacy: .public)"
            )
        }
        try removeDatabaseFiles(at: databaseURL)
        let database = try makeDatabasePool(at: databaseURL)
        try database.write { db in
            try createSchema(db)
        }
        return database
    }

    /// Returns `nil` when there is no database file or it was written in another format
    private static func openDatabaseInCurrentFormat(at databaseURL: URL) throws -> DatabasePool? {
        guard FileManager.default.fileExists(atPath: databaseURL.path(percentEncoded: false)) else { return nil }
        let database = try makeDatabasePool(at: databaseURL)
        let storedFormatVersion = try database.read { db in
            try Int.fetchOne(db, sql: "PRAGMA user_version")
        }
        guard storedFormatVersion == formatVersion else {
            try database.close()
            return nil
        }
        return database
    }

    private static func makeDatabasePool(at databaseURL: URL) throws -> DatabasePool {
        var configuration = Configuration()
        configuration.foreignKeysEnabled = true
        configuration.label = "UniversalSearch"
        return try DatabasePool(
            path: databaseURL.path(percentEncoded: false),
            configuration: configuration
        )
    }

    private static func removeDatabaseFiles(at databaseURL: URL) throws {
        let fileManager = FileManager.default
        for url in [
            databaseURL,
            URL(filePath: databaseURL.path(percentEncoded: false) + "-wal"),
            URL(filePath: databaseURL.path(percentEncoded: false) + "-shm"),
        ] where fileManager.fileExists(atPath: url.path(percentEncoded: false)) {
            try fileManager.removeItem(at: url)
        }
    }

    private static func createSchema(_ db: Database) throws {
        try db.create(table: "search_source_snapshots") { table in
            table.column("scope_key", .text).notNull()
            table.column("source_id", .text).notNull()
            table.column("payload", .blob).notNull()
            table.column("use_order", .integer).notNull()
            table.primaryKey(["scope_key", "source_id"])
        }
        try db.create(table: "search_documents") { table in
            table.autoIncrementedPrimaryKey("id")
            table.column("scope_key", .text).notNull().indexed()
            table.column("entity_id", .text).notNull()
            table.column("kind", .text).notNull()
            table.column("retrieval_priority", .integer).notNull()
            table.column("payload", .blob).notNull()
            table.uniqueKey(["scope_key", "entity_id"])
        }
        try db.create(table: "search_exact_identifiers") { table in
            table.column("document_id", .integer)
                .notNull()
                .references("search_documents", onDelete: .cascade)
            table.column("kind", .text).notNull()
            table.column("normalized_value", .text).notNull().indexed()
            table.primaryKey(["document_id", "kind", "normalized_value"])
        }
        try db.execute(sql: """
            CREATE VIRTUAL TABLE search_documents_fts USING fts5(
                title,
                symbol,
                aliases,
                url,
                keywords,
                description,
                tokenize = 'unicode61 remove_diacritics 2',
                prefix = '2 3'
            )
            """)
        try db.execute(sql: "PRAGMA user_version = \(formatVersion)")
    }

    private static func nextUseOrder(_ db: Database) throws -> Int64 {
        try Int64.fetchOne(db, sql: "SELECT coalesce(max(use_order), 0) + 1 FROM search_source_snapshots") ?? 1
    }

    private static func removeLeastRecentlyUsedScopes(sourceID: SearchSourceID, db: Database) throws {
        let scopeKeys = try String.fetchAll(
            db,
            sql: """
                SELECT scope_key FROM search_source_snapshots
                WHERE source_id = ?
                ORDER BY use_order DESC
                LIMIT -1 OFFSET ?
                """,
            arguments: [sourceID.rawValue, maxScopesPerSource]
        )
        for scopeKey in scopeKeys {
            try removeSnapshot(sourceID: sourceID, scopeKey: scopeKey, db: db)
        }
    }

    private static func removeSnapshot(sourceID: SearchSourceID, scopeKey: String, db: Database) throws {
        try db.execute(
            sql: """
                DELETE FROM search_source_snapshots
                WHERE scope_key = ? AND source_id = ?
                """,
            arguments: [scopeKey, sourceID.rawValue]
        )
        guard db.changesCount > 0 else { return }
        try synchronizeMaterializedDocuments(scopeKey: scopeKey, db: db)
    }

    private static func loadSnapshots(
        _ db: Database,
        scopeKey: String
    ) throws -> LoadedSnapshots {
        let rows = try Row.fetchAll(
            db,
            sql: """
                SELECT source_id, payload FROM search_source_snapshots
                WHERE scope_key = ? ORDER BY source_id
                """,
            arguments: [scopeKey]
        )
        var snapshots: [UniversalSearchSourceSnapshot] = []
        var corruptSourceIDs: [String] = []
        for row in rows {
            let sourceID: String = row["source_id"]
            let payload: Data = row["payload"]
            do {
                snapshots.append(try decode(UniversalSearchSourceSnapshot.self, from: payload))
            } catch {
                persistenceLog.error(
                    "Discarding corrupt search snapshot source=\(sourceID, privacy: .public) error=\(String(describing: error), privacy: .public)"
                )
                corruptSourceIDs.append(sourceID)
            }
        }
        for sourceID in corruptSourceIDs {
            try db.execute(
                sql: "DELETE FROM search_source_snapshots WHERE scope_key = ? AND source_id = ?",
                arguments: [scopeKey, sourceID]
            )
        }
        return LoadedSnapshots(
            snapshots: snapshots,
            removedCorruptRows: !corruptSourceIDs.isEmpty
        )
    }

    /// Brings the searchable rows of a scope in line with the snapshots stored for it, rewriting only the documents
    /// that changed
    private static func synchronizeMaterializedDocuments(scopeKey: String, db: Database) throws {
        let documents = UniversalSearchCorpus(snapshots: try loadSnapshots(db, scopeKey: scopeKey).snapshots)
            .documents()
        let existingRows = try Row.fetchAll(
            db,
            sql: """
                SELECT id, entity_id, payload FROM search_documents
                WHERE scope_key = ?
                """,
            arguments: [scopeKey]
        )
        let existingByEntityID = Dictionary(
            uniqueKeysWithValues: existingRows.map { row in
                let entityID: String = row["entity_id"]
                return (entityID, ExistingDocument(
                    rowID: row["id"],
                    payload: row["payload"]
                ))
            }
        )
        let incomingEntityIDs = Set(documents.map { $0.id.rawValue })

        for (entityID, existing) in existingByEntityID
            where !incomingEntityIDs.contains(entityID) {
            try deleteMaterializedDocument(rowID: existing.rowID, db: db)
        }

        for document in documents {
            let payload = try encode(document)
            if let existing = existingByEntityID[document.id.rawValue] {
                guard existing.payload != payload else { continue }
                try updateMaterializedDocument(
                    document,
                    payload: payload,
                    rowID: existing.rowID,
                    db: db
                )
            } else {
                try insertMaterializedDocument(
                    document,
                    payload: payload,
                    scopeKey: scopeKey,
                    db: db
                )
            }
        }
    }

    private static func insertMaterializedDocument(
        _ document: SearchDocument,
        payload: Data,
        scopeKey: String,
        db: Database
    ) throws {
        let prepared = PreparedDocument(document)
        try db.execute(
            sql: """
                INSERT INTO search_documents (
                    scope_key, entity_id, kind, retrieval_priority, payload
                ) VALUES (?, ?, ?, ?, ?)
                """,
            arguments: [
                scopeKey,
                document.id.rawValue,
                document.kind.rawValue,
                prepared.retrievalPriority,
                payload,
            ]
        )
        try writeAuxiliaryIndex(
            prepared,
            documentID: db.lastInsertedRowID,
            db: db
        )
    }

    private static func updateMaterializedDocument(
        _ document: SearchDocument,
        payload: Data,
        rowID: Int64,
        db: Database
    ) throws {
        let prepared = PreparedDocument(document)
        try db.execute(
            sql: """
                UPDATE search_documents
                SET kind = ?, retrieval_priority = ?, payload = ?
                WHERE id = ?
                """,
            arguments: [
                document.kind.rawValue,
                prepared.retrievalPriority,
                payload,
                rowID,
            ]
        )
        try db.execute(
            sql: "DELETE FROM search_exact_identifiers WHERE document_id = ?",
            arguments: [rowID]
        )
        try db.execute(
            sql: "DELETE FROM search_documents_fts WHERE rowid = ?",
            arguments: [rowID]
        )
        try writeAuxiliaryIndex(prepared, documentID: rowID, db: db)
    }

    private static func deleteMaterializedDocument(
        rowID: Int64,
        db: Database
    ) throws {
        try db.execute(
            sql: "DELETE FROM search_documents_fts WHERE rowid = ?",
            arguments: [rowID]
        )
        try db.execute(
            sql: "DELETE FROM search_documents WHERE id = ?",
            arguments: [rowID]
        )
    }

    private static func writeAuxiliaryIndex(
        _ prepared: PreparedDocument,
        documentID: Int64,
        db: Database
    ) throws {
        for identifier in prepared.exactIdentifiers {
            try db.execute(
                sql: """
                    INSERT OR IGNORE INTO search_exact_identifiers (
                        document_id, kind, normalized_value
                    ) VALUES (?, ?, ?)
                    """,
                arguments: [documentID, identifier.kind.rawValue, identifier.value]
            )
        }
        try db.execute(
            sql: """
                INSERT INTO search_documents_fts (
                    rowid, title, symbol, aliases, url, keywords, description
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
            arguments: [
                documentID,
                prepared.title,
                prepared.symbol,
                prepared.aliases,
                prepared.url,
                prepared.keywords,
                prepared.description,
            ]
        )
    }

    private static func ftsQuery(for query: UniversalSearchQuery) -> String? {
        let alternatives = Set(query.normalizedText.terms.flatMap(\.alternatives))
            .filter { !$0.isEmpty }
            .sorted()
        guard !alternatives.isEmpty else { return nil }
        return alternatives
            .map { "\"\($0.replacingOccurrences(of: "\"", with: "\"\""))\"*" }
            .joined(separator: " OR ")
    }

    private static func encode<T: Encodable>(_ value: T) throws -> Data {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .millisecondsSince1970
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(value)
    }

    private static func decode<T: Decodable>(_ type: T.Type, from data: Data) throws -> T {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        return try decoder.decode(type, from: data)
    }
}

private struct ExistingDocument {
    let rowID: Int64
    let payload: Data
}

private struct PreparedDocument {
    struct ExactIdentifier: Hashable {
        let kind: SearchFieldKind
        let value: String
    }

    let title: String
    let symbol: String
    let aliases: String
    let url: String
    let keywords: String
    let description: String
    let exactIdentifiers: Set<ExactIdentifier>
    let retrievalPriority: Int

    init(_ document: SearchDocument) {
        var values: [SearchFieldKind: [String]] = [:]
        var exactIdentifiers = Set<ExactIdentifier>()

        for field in document.fields where !field.value.isEmpty {
            if field.matchPolicy == .exact
                || [.identifier, .address, .domain].contains(field.kind) {
                let normalized = SearchTextNormalizer.normalizeIdentifier(field.value)
                if !normalized.isEmpty {
                    exactIdentifiers.insert(.init(kind: field.kind, value: normalized))
                }
            }
            guard field.matchPolicy == .text else { continue }
            let alternatives = SearchTextNormalizer.normalize(field.value).phraseAlternatives
            values[field.kind, default: []].append(contentsOf: alternatives)
        }

        self.title = Self.joined(values[.title])
        self.symbol = Self.joined(values[.symbol])
        self.aliases = Self.joined(values[.alias])
        self.url = Self.joined(values[.url])
        self.keywords = Self.joined(
            (values[.keyword] ?? []) + (values[.identifier] ?? [])
        )
        self.description = Self.joined(values[.description])
        self.exactIdentifiers = exactIdentifiers
        self.retrievalPriority = Self.retrievalPriority(for: document.signals.traits)
    }

    private static func joined(_ values: [String]?) -> String {
        Array(Set(values ?? [])).sorted().joined(separator: " ")
    }

    private static func retrievalPriority(for traits: SearchTraits) -> Int {
        var result = 0
        if traits.contains(.verified) { result += 1_000 }
        if traits.contains(.curated) { result += 800 }
        if traits.contains(.connected) { result += 700 }
        if traits.contains(.held) { result += 600 }
        if traits.contains(.owned) { result += 500 }
        if traits.contains(.popular) { result += 400 }
        if traits.contains(.fromHistory) { result += 300 }
        if traits.contains(.hasMarketData) { result += 200 }
        return result
    }
}
