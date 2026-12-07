import Foundation

struct PerpsCachedChart: Codable, Sendable, Equatable {
    static let limit = 24
    static let pointLimit = 2_000

    var points: [[Double]]
    var fetchedAt: Date

    static func boundedPoints(_ points: [[Double]]) -> [[Double]] {
        guard points.count > pointLimit else { return points }
        return (0..<pointLimit).map { points[$0 * (points.count - 1) / (pointLimit - 1)] }
    }

    static func isValid(_ points: [[Double]]) -> Bool {
        points.allSatisfy { $0.count == 2 && $0.allSatisfy { $0.isFinite && $0 > 0 } }
    }

    /// The most recently read charts with valid points, each bounded to `pointLimit`.
    static func bounded(_ charts: [String: PerpsCachedChart]) -> [String: PerpsCachedChart] {
        Dictionary(uniqueKeysWithValues: charts
            .filter { isValid($0.value.points) }
            .sorted { $0.value.fetchedAt > $1.value.fetchedAt }
            .prefix(limit)
            .map { ($0.key, PerpsCachedChart(points: boundedPoints($0.value.points), fetchedAt: $0.value.fetchedAt)) })
    }
}

/// One account's positions and recent Activity.
struct PerpsCachedAccount: Codable, Sendable, Equatable {
    static let historyLimit = 200

    var snapshot: ApiPerpsAccountSnapshot?
    var fills: [ApiPerpsFill]?
    var historyFetchedAt: Date?
    var hasActivityHistory: Bool?

    func sanitized() -> Self? {
        var value = self
        if let fills {
            var seen = Set<String>()
            value.fills = Array(fills.filter { seen.insert($0.id).inserted }.prefix(Self.historyLimit))
        }
        return value.snapshot == nil && value.fills == nil && value.hasActivityHistory == nil ? nil : value
    }
}

/// The catalogue shared by all accounts, in the language it was read in.
struct PerpsCachedMarket: Codable, Sendable, Equatable {
    var langCode: String
    var market: ApiPerpsMarketSnapshot
    /// Descriptions read with asset details; the catalogue carries them only for featured assets.
    var descriptions: [String: String]
}

/// Persistent display data. Quotes and execution state are never restored from it.
/// Account data is loaded before the first layout; charts are read when an asset page first needs them.
struct PerpsReadCache: Sendable {
    static let accountsVersion = 1
    static let marketVersion = 1
    static let chartsVersion = 1

    let accounts: DisplayFileCache<[String: PerpsCachedAccount]>
    let market: DisplayFileCache<PerpsCachedMarket>
    let charts: DisplayFileCache<[String: PerpsCachedChart]>

    init(directory: URL) {
        accounts = .init(url: directory.appending(component: "accounts.json"), version: Self.accountsVersion)
        market = .init(url: directory.appending(component: "market.json"), version: Self.marketVersion)
        charts = .init(url: directory.appending(component: "charts.json"), version: Self.chartsVersion)
    }

    func flush() async {
        await accounts.flush()
        await market.flush()
        await charts.flush()
    }
}
