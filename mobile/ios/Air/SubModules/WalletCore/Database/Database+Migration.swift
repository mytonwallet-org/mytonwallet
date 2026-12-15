
import Foundation
import GRDB

func makeMigrator() -> DatabaseMigrator {
    var migrator = DatabaseMigrator()
    migrator.registerMigration("v1") { db in
        try db.create(table: "accounts") { t in
            t.primaryKey("id", .text)
            t.column("type", .text).notNull()
            t.column("title", .text)
            t.column("addressByChain", .jsonText)
            t.column("ledger", .jsonText)
        }
        try db.create(table: "common") { t in
            t.primaryKey("id", .integer)
            t.column("switched_from_capacitor_dt", .datetime)
            t.column("current_account_id", .text)
                .references("accounts", column: "id", onDelete: .setNull)
        }
        try db.execute(sql: "INSERT INTO common (id) VALUES (0)")
    }
    migrator.registerMigration("v2") { db in
        try db.create(table: "asset_tabs") { t in
            t.primaryKey("account_id", .text)
                .references("accounts", column: "id", onDelete: .cascade)
            t.column("tabs", .jsonText)
            t.column("auto_telegram_gifts_hidden", .boolean)
        }
    }
    migrator.registerMigration("v3") { db in
        try db.create(table: "staking_info") { t in
            t.primaryKey("id", .integer)
            t.column("common_data", .jsonText)
        }
        try db.execute(sql: "INSERT INTO staking_info (id) VALUES (0)")
        try db.create(table: "account_staking") { t in
            t.primaryKey("accountId", .text)
                .references("accounts", column: "id", onDelete: .cascade)
            t.column("stateById", .jsonText)
            t.column("totalProfit", .jsonText)
            t.column("shouldUseNominators", .jsonText)
        }
    }
    migrator.registerMigration("v4") { db in
        try db.drop(table: "staking_info")
        try db.create(table: "account_activities") { t in
            t.primaryKey("accountId", .text)
                .references("accounts", column: "id", onDelete: .cascade)
            t.column("byId", .jsonText)
            t.column("idsMain", .jsonText)
            t.column("idsBySlug", .jsonText)
            t.column("newestActivitiesBySlug", .jsonText)
            t.column("isInitialLoadedByChain", .jsonText)
            t.column("localActivities", .jsonText)
            t.column("isHistoryEndReachedBySlug", .jsonText)
            t.column("isMainHistoryEndReached", .boolean)
        }
    }
    migrator.registerMigration("v5") { db in
        try db.execute(sql: "DELETE FROM account_activities")
        try db.alter(table: "account_activities") { t in
            t.drop(column: "localActivities")
            t.add(column: "localActivityIds", .jsonText)
            t.add(column: "pendingActivityIds", .jsonText)
        }
    }
    migrator.registerMigration("v6") { db in
        
        struct Old_MAccount: Codable, FetchableRecord, PersistableRecord {
            let id: String
            var type: String
            var title: String?
            var addressByChain: [String: String]
            var ledger: _Ledger?
            static let databaseTableName: String = "accounts"
        }
        struct New_MAccount: Codable, FetchableRecord, PersistableRecord {
            public let id: String
            public var title: String?
            public var type: String
            public var byChain: [String: _AccountChain]
            public var ledger: _Ledger?
            static let databaseTableName: String = "accounts"
        }
        struct _Ledger: Codable {
            var index: Int
            var driver: String
            var deviceId: String?
            var deviceName: String?
        }
        struct _AccountChain: Codable {
            var address: String
            var domain: String?
            var isMultisig: Bool?
        }
        
        let oldAccounts = try Old_MAccount.fetchAll(db)
        let newAccounts = oldAccounts.map { oldAccount in
            New_MAccount(
                id: oldAccount.id,
                title: oldAccount.title,
                type: oldAccount.type,
                byChain: Dictionary(uniqueKeysWithValues: oldAccount.addressByChain.map { chain, address in
                    (chain, _AccountChain(address: address))
                }),
                ledger: oldAccount.ledger
            )
        }
        try db.alter(table: "accounts") { t in
            t.drop(column: "addressByChain")
            t.add(column: "byChain", .jsonText).defaults(to: "{}").notNull()
        }
        for newAccount in newAccounts {
            try newAccount.update(db)
        }
    }
    migrator.registerMigration("v7") { db in
        // old
        struct Old_Account: Codable, FetchableRecord, PersistableRecord {
            let id: String
            var title: String?
            var type: String
            var byChain: [String: _AccountChain]
            var ledger: Old_Ledger?
            static let databaseTableName: String = "accounts"
        }
        struct Old_Ledger: Codable {
            var index: Int
            var driver: String?
            var deviceId: String?
            var deviceName: String?
        }
        // new
        struct New_Account: Codable, FetchableRecord, PersistableRecord {
            let id: String
            var title: String?
            var type: String
            var byChain: [String: _AccountChain]
            static let databaseTableName: String = "accounts"
        }
        // common
        struct _AccountChain: Codable {
            var address: String
            var domain: String?
            var isMultisig: Bool?
            var ledgerIndex: Int? // will always be nil before migration
        }
        let oldAccounts = try Old_Account.fetchAll(db)
        let newAccounts = oldAccounts.map { oldAccount in
            New_Account(
                id: oldAccount.id,
                title: oldAccount.title,
                type: oldAccount.type,
                byChain: Dictionary(uniqueKeysWithValues: oldAccount.byChain.map { chain, oldAccountChain in
                    var newAccountChain = oldAccountChain
                    if oldAccount.type == "hardware" && chain == "ton" && oldAccountChain.ledgerIndex == nil {
                        newAccountChain.ledgerIndex = oldAccount.ledger?.index
                    }
                    return (chain, newAccountChain)
                }),
            )
        }
        try db.alter(table: "accounts") { t in
            t.drop(column: "ledger")
        }
        for newAccount in newAccounts {
            try newAccount.update(db)
        }
    }
    migrator.registerMigration("v8") { db in
        try db.alter(table: "accounts") { t in
            t.add(column: "isTemporary", .boolean)
        }
    }
    migrator.registerMigration("v9") { db in
        try db.create(table: "account_balances") { t in
            t.column("accountId", .text)
                .notNull()
                .references("accounts", column: "id", onDelete: .cascade)
            t.column("chain", .text).notNull()
            t.column("balances", .jsonText).notNull()
            t.column("updatedAt", .datetime).notNull()
            t.primaryKey(["accountId", "chain"])
        }
        try db.create(table: "account_assets_and_activity_data") { t in
            t.primaryKey("accountId", .text)
                .references("accounts", column: "id", onDelete: .cascade)
            t.column("alwaysHiddenSlugs", .jsonText).notNull().defaults(to: "[]")
            t.column("importedSlugs", .jsonText).notNull().defaults(to: "[]")
            t.column("pinnedSlugs", .jsonText)
            t.column("didAutoPinStaking", .boolean).notNull().defaults(to: false)
        }
        try db.create(table: "one_time_migrations") { t in
            t.primaryKey("id", .text)
            t.column("executedAt", .datetime).notNull()
        }
    }
    migrator.registerMigration("v10") { db in
        try db.create(table: "account_settings") { t in
            t.primaryKey("accountId", .text)
                .references("accounts", column: "id", onDelete: .cascade)
            t.column("cardBackgroundNft", .jsonText)
            t.column("accentColorNft", .jsonText)
            t.column("accentColorIndex", .integer)
            t.column("isAllowSuspiciousActions", .boolean)
        }
        try db.create(table: "settings") { t in
            t.primaryKey("id", .integer)
            t.column("theme", .text).notNull().defaults(to: "system")
            t.column("areAnimationsDisabled", .boolean).notNull().defaults(to: false)
            t.column("isSeasonalThemingDisabled", .boolean).notNull().defaults(to: false)
            t.column("canPlaySounds", .boolean).notNull().defaults(to: true)
            t.column("areTinyTransfersHidden", .boolean).notNull().defaults(to: true)
            t.column("areTokensWithNoCostHidden", .boolean).notNull().defaults(to: true)
            t.column("authConfig", .jsonText)
            t.column("autolockValue", .text).notNull().defaults(to: "3")
            t.column("isSensitiveDataHidden", .boolean).notNull().defaults(to: false)
            t.column("selectedExplorerIds", .jsonText).notNull().defaults(to: "{}")
            t.column("isTokenChartExpanded", .boolean).notNull().defaults(to: false)
            t.column("pushNotifications", .jsonText)
            t.column("currentTokenPeriod", .text).notNull().defaults(to: "1D")
        }
        try db.execute(sql: "INSERT INTO settings (id) VALUES (0)")
        try db.create(table: "account_ordering") { t in
            t.primaryKey("id", .integer)
            t.column("orderedAccountIds", .jsonText).notNull().defaults(to: "[]")
        }
        try db.create(table: "account_saved_addresses") { t in
            t.primaryKey("accountId", .text)
                .references("accounts", column: "id", onDelete: .cascade)
            t.column("addresses", .jsonText).notNull().defaults(to: "[]")
        }
        try db.create(table: "account_domains") { t in
            t.primaryKey("accountId", .text)
                .references("accounts", column: "id", onDelete: .cascade)
            t.column("expirationByAddress", .jsonText).notNull().defaults(to: "{}")
            t.column("linkedAddressByAddress", .jsonText).notNull().defaults(to: "{}")
            t.column("nftsByAddress", .jsonText).notNull().defaults(to: "{}")
            t.column("orderedAddresses", .jsonText).notNull().defaults(to: "[]")
        }
    }
    migrator.registerMigration("v11") { db in
        try db.alter(table: "settings") { t in
            t.add(column: "walletTokensLimit", .integer)
                .notNull()
                .defaults(to: 5)
        }
    }
    migrator.registerMigration("v12") { db in
        try db.create(table: "agent_history_messages") { t in
            t.primaryKey("id", .text)
            t.column("sort_index", .integer).notNull()
            t.column("role", .text).notNull()
            t.column("text", .text).notNull()
            t.column("timestamp", .datetime).notNull()
            t.column("action_title", .text)
            t.column("action_url", .text)
            t.column("system_style_kind", .text)
            t.column("system_style_date", .text)
            t.column("system_style_time", .text)
        }
    }
    migrator.registerMigration("v13") { db in
        try db.alter(table: "settings") { t in
            t.add(column: "walletSettingsListLayout", .text)
            t.add(column: "walletSettingsCurrentFilter", .text)
            t.add(column: "walletSettingsFilterOrder", .jsonText).defaults(to: "[]").notNull()
        }
    }

    migrator.registerMigration("v14") { db in
        try db.alter(table: "settings") { t in
            t.add(column: "autolockValue_new", .text).notNull().defaults(to: "never")
        }
        try db.execute(sql: "UPDATE settings SET autolockValue_new = autolockValue")
        try db.alter(table: "settings") { t in
            t.drop(column: "autolockValue")
            t.rename(column: "autolockValue_new", to: "autolockValue")
        }
    }
    migrator.registerMigration("v15") { db in
        try db.create(table: "browser_history") { t in
            t.column("accountId", .text).notNull()
                .references("accounts", column: "id", onDelete: .cascade)
            t.column("tag", .text)
            t.column("url", .text).notNull()
            t.column("title", .text).notNull()
            t.column("favicon", .text).notNull().defaults(to: "")
            t.column("visitDate", .datetime).notNull()
            t.uniqueKey(["accountId", "url", "tag"])
        }

        try db.create(table: "recent_searches") { t in
            t.column("accountId", .text).notNull()
                .references("accounts", column: "id", onDelete: .cascade)
            t.column("tag", .text)
            t.column("text", .text).notNull()
            t.column("timestamp", .datetime).notNull()
            t.uniqueKey(["accountId", "text", "tag"])
        }
    }

    migrator.registerMigration("v16") { db in
        try db.alter(table: "account_assets_and_activity_data") { t in
            t.add(column: "ownedMtwCardAddresses", .jsonText)
                .notNull()
                .defaults(to: "[]")
        }
    }

    migrator.registerMigration("v17") { db in
        try db.alter(table: "account_settings") { t in
            t.add(column: "portfolioTimeRange", .text)
        }
    }
    migrator.registerMigration("v18") { db in
        try db.alter(table: "settings") { t in
            t.add(column: "appTabOrder", .jsonText).defaults(to: "[]").notNull()
        }
    }
    migrator.registerMigration("v19") { db in
        try db.alter(table: "account_assets_and_activity_data") { t in
            t.add(column: "chainDisplayConfiguration", .jsonText)
        }
    }
    migrator.registerMigration("v20") { db in
        try db.alter(table: "settings") { t in
            t.add(column: "useLocalizedTokenNames", .boolean)
                .notNull()
                .defaults(to: true)
        }
    }
    migrator.registerMigration("v21") { db in
        try db.alter(table: "accounts") { t in
            t.add(column: "secretState", .jsonText)
        }
    }
    migrator.registerMigration("v22") { db in
        try db.create(table: "account_hidden_nfts") { t in
            t.column("accountId", .text)
                .notNull()
                .references("accounts", column: "id", onDelete: .cascade)
            t.column("chain", .text).notNull()
            t.column("nftAddress", .text).notNull()
            t.primaryKey(["accountId", "chain", "nftAddress"])
        }
    }
    migrator.registerMigration("v23") { db in
        try db.alter(table: "settings") { t in
            t.add(column: "areUnverifiedNftsHidden", .boolean)
                .notNull()
                .defaults(to: true)
        }
    }
    migrator.registerMigration("v24") { db in
        try db.alter(table: "settings") { t in
            t.add(column: "isTokenInfoExpanded", .boolean)
                .notNull()
                .defaults(to: true)
        }
    }
    migrator.registerMigration("v26") { db in
        try db.alter(table: "settings") { t in
            t.add(column: "homeActivityLimit", .integer)
                .notNull()
                .defaults(to: 5)
        }
    }

    migrator.registerMigration("v27") { db in
        try db.alter(table: "settings") { t in
            t.add(column: "isAutoConfirmEnabled", .boolean).notNull().defaults(to: true)
        }
    }

    migrator.registerMigration("v28") { db in
        try db.alter(table: "settings") { t in
            t.add(column: "is3dCardDisabled", .boolean).notNull().defaults(to: false)
        }
    }

    migrator.registerMigration("v29") { db in
        try db.alter(table: "account_settings") { t in
            t.add(column: "dismissedHomeBannerIds", .jsonText)
        }
    }

    migrator.registerMigration("v30") { db in
        for (table, columns) in [
            ("account_activities", [
                ("idsBySlug", "idsByTokenId"),
                ("newestActivitiesBySlug", "newestActivitiesByTokenId"),
                ("isHistoryEndReachedBySlug", "isHistoryEndReachedByTokenId"),
            ]),
            ("account_assets_and_activity_data", [
                ("alwaysHiddenSlugs", "alwaysHiddenItemIds"),
                ("importedSlugs", "importedTokenIds"),
                ("pinnedSlugs", "pinnedItemIds"),
            ]),
        ] {
            for (old, new) in columns {
                try db.alter(table: table) { $0.rename(column: old, to: new) }
            }
        }
    }

    migrator.registerMigration("v31") { db in
        try db.alter(table: "settings") { t in
            t.add(column: "acceptedTermsVersions", .jsonText).defaults(to: "{}").notNull()
        }
    }

    migrator.registerMigration("v32") { db in
        // Saved token histories may end where an older SDK wrongly answered with nothing, so every token end flag is
        // re-learned from the network and empty lists are dropped to make their pages load on open
        let rows = try Row.fetchAll(db, sql: "SELECT accountId, idsByTokenId FROM account_activities")
        for row in rows {
            var ids = (row["idsByTokenId"] as String?)
                .flatMap { try? JSONDecoder().decode([String: [String]].self, from: Data($0.utf8)) } ?? [:]
            ids = ids.filter { !$0.value.isEmpty }
            try db.execute(
                sql: "UPDATE account_activities SET idsByTokenId = ?, isHistoryEndReachedByTokenId = '{}' WHERE accountId = ?",
                arguments: [String(decoding: try JSONEncoder().encode(ids), as: UTF8.self), row["accountId"] as String]
            )
        }
    }

    migrator.registerMigration("v33") { db in
        try db.alter(table: "account_settings") { t in
            t.add(column: "reserveKeyRegistration", .jsonText)
        }
    }

    return migrator
}
