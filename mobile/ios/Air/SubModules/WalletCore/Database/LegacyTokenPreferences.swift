import Foundation
import GRDB
import OrderedCollections
import WalletContext

/// The catalog supplies the canonical token ID. Keep the full, chain-qualified address of a user selection until then.
func legacyTokenPreferenceAddress(chain: ApiChain, address: String) -> String {
    "legacy-address/" + chain.rawValue + ":" + (chain.isEvm ? address.lowercased() : address)
}

func legacyTokenPreferenceReference(for token: [String: Any]) -> String? {
    if let tokenId = token["tokenId"] as? String, tokenId.contains(":") { return tokenId }
    guard let rawChain = (token["chain"] ?? token["blockchain"]) as? String, let chain = ApiChain(rawValue: rawChain),
          let address = (token["tokenAddress"] ?? token["minterAddress"] ?? token["contract"]) as? String,
          !address.isEmpty else { return nil }
    return legacyTokenPreferenceAddress(chain: chain, address: address)
}

func mapTokenPreference(_ item: String, using resolve: (String) -> String?) -> String {
    if item.hasPrefix("staking-") {
        let id = String(item.dropFirst("staking-".count))
        return resolve(id).map { "staking-" + $0 } ?? item
    }
    return resolve(item) ?? item
}

extension MAccountAssetsAndActivityData {
    @MainActor init?(accountId: String, legacyStorage: GlobalStorage) {
        guard let settings = legacyStorage.getDict(key: "settings.byAccountId.\(accountId)") else { return nil }
        var data = MAssetsAndActivityData(dictionary: settings)
        let tokens = legacyStorage.getDict(key: "tokenInfo.bySlug")
        data.resolveLegacyTokenIds { slug in
            guard !slug.contains(":") else { return nil }
            let known = LegacyTokenReference.resolve(slug)
            if known != slug { return known }
            return (tokens?[slug] as? [String: Any]).flatMap(legacyTokenPreferenceReference)
        }
        self.init(accountId: accountId, data: data)
        if !hasData { return nil }
    }
}

/// Only user-owned selections survive cache invalidation. Re-running this transaction after an interruption is harmless.
func preserveLegacyTokenPreferences(_ db: Database) throws {
    let defaults = UserDefaults.standard
    let table = "account_assets_and_activity_data"
    let columns = ["alwaysHiddenItemIds", "importedTokenIds", "pinnedItemIds"]
    var selections: [(account: String, column: String, items: [String])] = []
    var legacyIds: Set<String> = []
    let pending = defaults.string(forKey: "tokenIdentityMigration.pending") ?? "[]"
    let pendingRows = try Row.fetchAll(db, sql: """
        SELECT json_extract(value, '$.path[2]') AS accountId, json_extract(value, '$.path[3]') AS rowId,
               json_extract(value, '$.path[4]') AS col, json_extract(value, '$.path[5]') AS idx,
               json_extract(value, '$.value') AS slug
        FROM json_each(CASE WHEN json_valid(?) THEN ? ELSE '[]' END)
        WHERE type = 'object' AND json_extract(value, '$.path[0]') = 'database' AND json_extract(value, '$.path[1]') = ?
          AND json_array_length(value, '$.path') = 6 AND json_type(value, '$.value') = 'text'
        ORDER BY CAST(idx AS INTEGER)
        """, arguments: [pending, pending, table])
    for row in try Row.fetchAll(db, sql: "SELECT rowid, accountId, \(columns.joined(separator: ", ")) FROM \(table)") {
        let account: String = row["accountId"]
        let rowId: Int64 = row["rowid"]
        for column in columns {
            guard let json: String = row[column], var items = try? JSONDecoder().decode([String].self, from: Data(json.utf8)) else { continue }
            for pendingRow in pendingRows where pendingRow["accountId"] as String? == account
                && pendingRow["rowId"] as String? == String(rowId) && pendingRow["col"] as String? == column {
                guard let slug: String = pendingRow["slug"], !items.contains(slug),
                      let index = Int(pendingRow["idx"] as String? ?? ""), index >= 0 else { continue }
                items.insert(slug, at: min(index, items.count))
            }
            let slugs = items.filter { !$0.contains(":") }
            guard !slugs.isEmpty else { continue }
            legacyIds.formUnion(slugs.map { $0.hasPrefix("staking-") ? String($0.dropFirst("staking-".count)) : $0 })
            selections.append((account, column, items))
        }
    }
    guard !selections.isEmpty else { return }

    var aliases: [String: String] = [:]
    for id in legacyIds {
        let resolved = LegacyTokenReference.resolve(id)
        if resolved != id { aliases[id] = resolved }
    }

    if aliases.count < legacyIds.count,
       let saved = defaults.dictionary(forKey: "tokenIdentityMigration.aliases") {
        for id in legacyIds where aliases[id] == nil {
            if let canonical = saved[id] as? String, canonical.contains(":") { aliases[id] = canonical }
        }
    }

    // Read metadata only for custom selections that still need an owner. History, prices and balances are disposable.
    if aliases.count < legacyIds.count, let data = defaults.data(forKey: "cache.tokens"),
       let tokens = (try? JSONSerialization.jsonObject(with: data)) as? [String: [String: Any]] {
        for id in legacyIds where aliases[id] == nil {
            aliases[id] = tokens[id].flatMap(legacyTokenPreferenceReference)
        }
    }
    if aliases.count < legacyIds.count {
        let assets: Any? = if let data = defaults.data(forKey: "cache.swapAssets") {
            try? JSONSerialization.jsonObject(with: data)
        } else {
            defaults.array(forKey: "cache.swapAssets")
        }
        var candidates: [String: Set<String>] = [:]
        for token in assets as? [[String: Any]] ?? [] {
            guard let slug = token["slug"] as? String, legacyIds.contains(slug), aliases[slug] == nil,
                  let id = legacyTokenPreferenceReference(for: token) else { continue }
            candidates[slug, default: []].insert(id)
        }
        for (slug, owners) in candidates where owners.count == 1 { aliases[slug] = owners.first }
    }

    for (account, column, items) in selections {
        let resolved = items.map { item in mapTokenPreference(item) { aliases[$0] } }
        let json = String(decoding: try JSONEncoder().encode(Array(OrderedSet(resolved))), as: UTF8.self)
        try db.execute(sql: "UPDATE \(table) SET \(column) = ? WHERE accountId = ?", arguments: [json, account])
    }
}
