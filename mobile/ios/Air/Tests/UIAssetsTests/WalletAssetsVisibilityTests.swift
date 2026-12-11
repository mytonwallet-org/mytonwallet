import Dependencies
import GRDB
import XCTest
@testable import UIAssets
@testable import WalletCore

@MainActor
final class WalletAssetsVisibilityTests: XCTestCase {
    func testHiddenCollectiblesHideTheSectionThoughACollectionIsPinned() async throws {
        let db = try DatabaseQueue()
        try makeMigrator().migrate(db)
        let store = _AccountStore(db: db)
        let accounts = ["shown", "hidden"].enumerated().map { index, name in
            MAccount(id: "\(30000 + index)-mainnet", title: "Visibility fixture", type: .view,
                     byChain: [.ton: .init(address: "visibility-fixture-\(name)")])
        }
        try await db.write { db in
            for account in accounts { try account.insert(db) }
            try db.execute(sql: "INSERT INTO asset_tabs (account_id, tabs) VALUES (?, ?)",
                           arguments: [accounts[1].id, "[\"tokens\",\"pinned-collection\"]"])
        }
        defer {
            for account in accounts { NftStore.walletCore(event: .accountDeleted(accountId: account.id)) }
        }
        for account in accounts {
            _ = try await store.accountForActivation(accountId: account.id)
            var nft = ApiNft.sample
            nft.address = "\(account.id)-pinned"
            nft.collectionAddress = "pinned-collection"
            nft.thumbnail = nil
            nft.image = nil
            NftStore.walletCore(event: .updateNfts(.init(accountId: account.id, nfts: [nft], chain: .ton)))
            for _ in 0..<100 where NftStore.getAccountNfts(accountId: account.id)?.count != 1 {
                try await Task.sleep(for: .milliseconds(10))
            }
            XCTAssertEqual(NftStore.getAccountNfts(accountId: account.id)?.count, 1)
        }
        let hiddenCollectiblesTabs = await WalletAssetsViewModel.prepareTabs(accountId: accounts[1].id, database: db)

        withDependencies {
            $0.accountStore = store
            $0[DomainsStore.self] = DomainsStore.liveValue
        } operation: {
            let controller = WalletAssetsVC(accountSource: .accountId(accounts[0].id))
            controller.loadViewIfNeeded()
            XCTAssertTrue(controller.hasVisibleContent)

            controller.switchAccountTo(accounts[1].id, preparedTabs: hiddenCollectiblesTabs)
            XCTAssertFalse(controller.hasVisibleContent)
        }
    }
}
