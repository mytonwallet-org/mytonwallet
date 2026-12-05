import Foundation
import GRDB
import Testing
@testable import WalletCore

@Suite("Token history cache migration", .serialized)
struct TokenHistoryCacheMigrationTests {
    @Test
    func `saved token histories are asked from the network again after the update`() throws {
        let db = try DatabaseQueue()
        let migrator = makeMigrator()
        try migrator.migrate(db, upTo: "v31")
        let accountId = "0-mainnet"
        try db.write { db in
            try MAccount(id: accountId, title: "Wallet", type: .view,
                         byChain: ["ethereum": AccountChain(address: "0xwallet")]).insert(db)
            try db.execute(sql: """
                INSERT INTO account_activities (accountId, byId, idsMain, idsByTokenId, isHistoryEndReachedByTokenId, isMainHistoryEndReached)
                VALUES (?, '{}', '["main-1"]', '{"base:native":[],"toncoin":["ton-1"]}', '{"base:native":true,"toncoin":true}', 1)
                """, arguments: [accountId])
        }

        try migrator.migrate(db)

        let row = try #require(try db.read { db in
            try Row.fetchOne(db, sql: "SELECT idsMain, idsByTokenId, isHistoryEndReachedByTokenId, isMainHistoryEndReached FROM account_activities")
        })
        let ids = try JSONDecoder().decode([String: [String]].self, from: Data(try #require(row["idsByTokenId"] as String?).utf8))
        let isEndReached = try JSONDecoder().decode([String: Bool].self,
                                                    from: Data(try #require(row["isHistoryEndReachedByTokenId"] as String?).utf8))
        #expect(ids == ["toncoin": ["ton-1"]])
        #expect(isEndReached.isEmpty)
        #expect(row["idsMain"] as String? == "[\"main-1\"]")
        #expect(row["isMainHistoryEndReached"] as Bool? == true)
    }
}
