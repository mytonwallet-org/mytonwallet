import Foundation
import Testing
import UIUniversalSearch
import UniversalSearchCore
import UniversalSearchWalletCore
import WalletCore
@testable import UniversalSearchFeature

/// A query with a private key or a part of a recovery phrase stays on the device
@MainActor
@Suite("Universal Search queries with a secret")
struct UniversalSearchSecretTests {
    private static let words = "abandon ability able about above absent"
    private static let noteSectionID = "secret-note"

    @Test(arguments: [words, "https://example.com/?q=\(words.replacing(" ", with: "%20"))", String(repeating: "0123456789abcdef", count: 4)])
    func `a query with a secret asks no source and offers nothing that sends it`(query: String) async throws {
        let source = RecordingSource()
        let (session, results) = try await search(query, hasSecret: true, source: source)
        defer { session.stop() }

        #expect(results.sections.map(\.id) == [Self.noteSectionID])
        #expect(results.selectPreselectedItem() == false)
        // The sources start right after the results show
        try await Task.sleep(for: .milliseconds(100))
        #expect(await source.queries.isEmpty)
    }

    @Test
    func `a query without a secret asks the sources and offers the agent and Google`() async throws {
        let source = RecordingSource()
        let (session, results) = try await search(Self.words, hasSecret: false, source: source)
        defer { session.stop() }

        #expect(results.sections.map(\.id) == ["ask-agent", "search-google"])
        try await waitUntil { await source.queries == [Self.words] }
    }

    @Test
    func `results on the device still show for a query with a secret`() throws {
        let wallet = SearchDocument(id: SearchEntityID("wallet:words"), kind: .wallet, fields: [.init(Self.words, kind: .title)])
        let presenter = UniversalSearchResultsPresenter { document, _ in
            UniversalSearchResolvedResult(
                item: UniversalSearchItem(id: document.id.rawValue, content: .chat(UniversalSearchChatResult(title: "", subtitle: ""))),
                route: .settings(.appearance)
            )
        }
        let query = UniversalSearchQuery(Self.words)
        let hits = UniversalSearchEngine().search(query, in: [wallet])
        let presentation = presenter.presentation(
            for: UniversalSearchResultSnapshot(
                query: query, hits: hits, totalHitCount: hits.count,
                corpusRevision: 1, rankingPolicyVersion: "test", generatedAt: Date()
            ),
            context: UniversalSearchContext(scopeID: "account", network: "mainnet", localeIdentifier: "en"),
            hasSecret: true
        )

        #expect(presentation.sections.map(\.id) == ["top-hit", Self.noteSectionID])
        #expect(presentation.preselectedItemID == wallet.id.rawValue)
    }

    @Test(arguments: [true, false])
    func `a search saved with a secret is not sent again`(hasSecret: Bool) async throws {
        let saved = SearchEntityID("history:saved")
        let presenter = UniversalSearchResultsPresenter { document, _ in
            UniversalSearchResolvedResult(
                item: UniversalSearchItem(id: document.id.rawValue, content: .recentSearch(UniversalSearchHistoryResult(title: Self.words, subtitle: ""))),
                route: .google(query: Self.words)
            )
        }
        let source = RecordingSource(documents: [SearchDocument(id: saved, kind: .webSearchHistory, fields: [.init(Self.words, kind: .title)])])
        // The typed start of the saved phrase is no secret itself
        let (session, results) = try await search("abandon", source: source, presenter: presenter) { $0 == Self.words && hasSecret }
        defer { session.stop() }
        var openedQueries: [String] = []
        session.onSelectRoute = { route in
            if case .google(let query) = route { openedQueries.append(query) }
        }
        try await waitUntil { results.sections.flatMap(\.items).contains { $0.id == saved.rawValue } }

        #expect(results.selectPreselectedItem())
        try await Task.sleep(for: .milliseconds(100))
        #expect(openedQueries == (hasSecret ? [] : [Self.words]))
    }

    private func search(
        _ query: String, hasSecret: Bool, source: RecordingSource
    ) async throws -> (UniversalSearchFeatureSession, UniversalSearchViewController) {
        try await search(query, source: source) { _ in hasSecret }
    }

    private func search(
        _ query: String, source: RecordingSource, presenter: UniversalSearchResultsPresenter? = nil,
        secretCheck: @escaping @Sendable (String) async -> Bool
    ) async throws -> (UniversalSearchFeatureSession, UniversalSearchViewController) {
        let coordinator = UniversalSearchCoordinator(sources: [])
        try await coordinator.refresh(context: WalletCoreUniversalSearchFactory.currentContext())
        let screen = UniversalSearchScreenViewController()
        screen.loadViewIfNeeded()
        let results = try #require(screen.children.first as? UniversalSearchViewController)
        let session = UniversalSearchFeatureSession(
            screen: screen, coordinator: coordinator, presenter: presenter, querySources: [source], secretCheck: secretCheck
        )
        session.start(initialQuery: query)
        try await waitUntil { !results.sections.isEmpty }
        return (session, results)
    }

    private func waitUntil(_ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(2)
        while !(await condition()), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
        #expect(await condition())
    }
}

private actor RecordingSource: UniversalSearchQuerySource {
    nonisolated let sourceID = SearchSourceID("test:recording")
    private let documents: [SearchDocument]
    private(set) var queries: [String] = []

    init(documents: [SearchDocument] = []) { self.documents = documents }

    nonisolated func snapshots(
        for query: UniversalSearchQuery,
        context: UniversalSearchContext
    ) -> AsyncThrowingStream<UniversalSearchSourceSnapshot, Error> {
        AsyncThrowingStream { continuation in
            Task {
                await record(query.text)
                if !documents.isEmpty {
                    continuation.yield(UniversalSearchSourceSnapshot(sourceID: sourceID, generatedAt: Date(), documents: documents))
                }
                continuation.finish()
            }
        }
    }

    private func record(_ query: String) { queries.append(query) }
}
