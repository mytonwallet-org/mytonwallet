import Foundation
import Dependencies
import GRDB
import OrderedCollections
import Testing
import WalletContext
@testable import WalletCore

@Suite("NFTs moved by activities")
struct NftActivityMovesTests {
    private let accountId = UUID().uuidString

    @Test @MainActor
    func `an NFT received and then sent in one batch ends up not owned, whatever order the batch lists them in`() async throws {
        let store = try await makeStore(gallery: [nft("sent")])
        defer { WalletCoreData.remove(observer: store) }

        moveNfts(store, try [
            transfer("2", nft: nft("both"), timestamp: 2_000, isIncoming: false),
            transfer("1", nft: nft("both"), timestamp: 1_000, isIncoming: true),
            transfer("3", nft: nft("received"), timestamp: 3_000, isIncoming: true),
            transfer("4", nft: nft("sent"), timestamp: 4_000, isIncoming: false),
        ])

        #expect(addresses(in: store) == ["received"])
    }

    @Test @MainActor
    func `a sale removes a listed NFT, a plain transfer leaves it, and a purchase shows the NFT bought`() async throws {
        let store = try await makeStore(gallery: [nft("listed-sent", isOnSale: true), nft("listed-sold", isOnSale: true)])
        defer { WalletCoreData.remove(observer: store) }

        // The direction of `nftTrade` is the one of the payment
        moveNfts(store, try [
            transfer("1", nft: nft("listed-sent", isOnSale: true), timestamp: 1_000, isIncoming: false),
            transfer("2", nft: nft("listed-sold", isOnSale: true), timestamp: 2_000, isIncoming: true, type: "nftTrade"),
            transfer("3", nft: nft("bought", isHidden: true), timestamp: 3_000, isIncoming: false, type: "nftTrade"),
        ])

        #expect(addresses(in: store) == ["bought", "listed-sent"])
        #expect(store.getAccountShownNfts(accountId: accountId).map { Array($0.keys) } == ["bought", "listed-sent"])
    }

    @Test @MainActor
    func `auctions change only the sale state, and domain records and unconfirmed transfers move nothing`() async throws {
        let store = try await makeStore(gallery: [
            nft("auctioned"), nft("withdrawn", isOnSale: true), nft("domain"), nft("failed"),
        ])
        defer { WalletCoreData.remove(observer: store) }

        moveNfts(store, try [
            transfer("1", nft: nft("auctioned"), timestamp: 1_000, isIncoming: false, type: "nftAuctionStart"),
            transfer("2", nft: nft("withdrawn"), timestamp: 2_000, isIncoming: true, type: "nftAuctionCancel"),
            transfer("3", nft: nft("domain"), timestamp: 3_000, isIncoming: false, type: "dnsRenew"),
            transfer("4", nft: nft("failed"), timestamp: 4_000, isIncoming: false, status: "failed"),
            transfer("5", nft: nft("pending"), timestamp: 5_000, isIncoming: true, status: "pendingTrusted"),
        ])

        #expect(addresses(in: store) == ["auctioned", "withdrawn", "domain", "failed"])
        #expect(store.getNft(accountId: accountId, nftId: "auctioned")?.nft.isOnSale == true)
        #expect(store.getNft(accountId: accountId, nftId: "withdrawn")?.nft.isOnSale == false)
    }

    @Test @MainActor
    func `an NFT held already that Zerion reports keeps its gallery data and takes the spam verdict`() async throws {
        var held = nft("held", isHidden: false)
        held.name = "Gallery name"
        held.image = "https://example.com/held.png"
        let store = try await makeStore(gallery: [held])
        defer { WalletCoreData.remove(observer: store) }
        var reported = nft("held", isHidden: true)
        reported.spamInfo = ApiNftSpamInfo(provider: "zerion", isSpam: true)

        moveNfts(store, try [transfer("1", nft: reported, timestamp: 1_000, isIncoming: true)])

        let stored = try #require(store.getNft(accountId: accountId, nftId: "held")?.nft)
        #expect(stored.name == "Gallery name")
        #expect(stored.image == "https://example.com/held.png")
        #expect(stored.isHidden == true)
        #expect(stored.spamInfo == ApiNftSpamInfo(provider: "zerion", isSpam: true))
    }

    // MARK: - Fixtures

    private func makeStore(gallery: [ApiNft]) async throws -> _NftStore {
        let db = try DatabaseQueue()
        try makeMigrator().migrate(db)
        try await db.write { [accountId] db in
            try MAccount(id: accountId, title: nil, type: .view, byChain: [ApiChain: AccountChain]()).insert(db)
        }
        let store = _NftStore(cacheUrl: URL.temporaryDirectory.appending(path: "\(UUID().uuidString).json"))
        await store.use(db: db, accountIds: [accountId])
        store._nfts.withLock {
            $0[accountId] = OrderedDictionary(uniqueKeysWithValues: gallery.map {
                ($0.id, DisplayNft(nft: $0, isHiddenByUser: false))
            })
        }
        return store
    }

    /// Runs the moves as the updates queue does, with settings of its own for the check of the card background
    @MainActor private func moveNfts(_ store: _NftStore, _ activities: [ApiActivity]) {
        withDependencies {
            $0[AccountSettingsStore.self] = AccountSettingsStore()
        } operation: {
            store.moveNfts(accountId: accountId, activities: activities)
        }
    }

    private func addresses(in store: _NftStore) -> [String]? {
        store.getAccountNfts(accountId: accountId).map { $0.values.map(\.nft.address) }
    }

    private func nft(_ address: String, isOnSale: Bool = false, isHidden: Bool? = nil) -> ApiNft {
        ApiNft(chain: .ton, address: address, isOnSale: isOnSale, isHidden: isHidden)
    }

    private func transfer(
        _ id: String,
        nft: ApiNft,
        timestamp: Int64,
        isIncoming: Bool,
        type: String? = nil,
        status: String = "completed"
    ) throws -> ApiActivity {
        let nftJson = String(decoding: try JSONEncoder().encode(nft), as: UTF8.self)
        let typeJson = type.map { #","type":"\#($0)""# } ?? ""
        return try JSONDecoder().decode(ApiActivity.self, from: Data("""
        {"kind":"transaction","id":"\(id)","timestamp":\(timestamp),"amount":"0","fromAddress":"from",
         "toAddress":"to","fee":"0","tokenId":"ton:native","isIncoming":\(isIncoming),"status":"\(status)",
         "nft":\(nftJson)\(typeJson)}
        """.utf8))
    }
}
