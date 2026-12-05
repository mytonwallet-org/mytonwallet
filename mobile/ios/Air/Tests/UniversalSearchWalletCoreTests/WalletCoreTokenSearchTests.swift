import Foundation
import Testing
import UniversalSearchCore
import UniversalSearchWalletCore
import WalletCore
import WalletCoreTypes

@Suite("Shared token search")
struct WalletCoreTokenSearchTests {
    private let ethereumUSDT = token("ethereum-usdt", name: "Tether", symbol: "USDT", chain: .ethereum)
    private let tonUSDT = token("ton-usdt", name: "Tether", symbol: "USDT", chain: .ton)
    private let ether = token("ethereum", name: "Ethereum", symbol: "ETH", chain: .ethereum)

    @Test(arguments: ["usdt ethereum", "ethereum usdt", "usdt eth"])
    func `chain terms complete a token match without promoting chain-only results`(query: String) throws {
        let documents = WalletCoreTokenSearchDocuments.documents(
            tokens: [ether, tonUSDT, ethereumUSDT],
            balances: [MTokenBalance(tokenId: tonUSDT.tokenId, balance: 100, isStaking: false)],
            trackedTokenIds: []
        )
        let hits = UniversalSearchEngine().search(query, in: documents)

        #expect(hits.first?.id == WalletCoreTokenSearchDocuments.entityID(tokenId: ethereumUSDT.tokenId))
        let hit = try #require(hits.first)
        #expect(hit.match.matchedTermCount == 2)
        #expect(hit.match.totalTermCount == 2)
        #expect(hit.match.wordMatchCount == 2)
        #expect(hit.match.fieldKind == .symbol)
    }

    @Test(arguments: ["eth", "ethereum"])
    func `chain-only token matches stay weak`(query: String) throws {
        let chainOnly = token("ethereum-usdc", name: "USD Coin", symbol: "USDC", chain: .ethereum)
        let documents = WalletCoreTokenSearchDocuments.documents(
            tokens: [chainOnly, ether],
            balances: [MTokenBalance(tokenId: chainOnly.tokenId, balance: 100, isStaking: false)],
            trackedTokenIds: [chainOnly.tokenId]
        )
        let hits = UniversalSearchEngine().search(query, in: documents)

        #expect(hits.map(\.id) == [ether, chainOnly].map { WalletCoreTokenSearchDocuments.entityID(tokenId: $0.tokenId) })
        #expect(hits.last?.rank.relevanceBand == .weak)
    }

    @Test(arguments: ["eth", "usdt", "usdt eth", "ethereum usdt", "tethr"])
    func `picker and universal search produce the same token order`(query: String) {
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let store = WalletCoreSearchInteractionStore(userDefaults: defaults, storageKey: "test")
        let tokens = [ether, tonUSDT, ethereumUSDT]
        let balances = [MTokenBalance(tokenId: tonUSDT.tokenId, balance: 1, isStaking: false)]
        let account = MAccount(
            id: "wallet", title: "Wallet", type: .mnemonic,
            byChain: [.ton: AccountChain(address: "EQ-test"), .ethereum: AccountChain(address: "0x-test")]
        )
        let documents = WalletCoreTokenSearchSource.documents(input: .init(
            account: account, tokens: tokens, balances: balances, trackedTokenIds: [ether.tokenId]
        ))
        var search = WalletCoreTokenSearch(interactionStore: store)
        search.update(accountID: account.id, tokens: tokens, balances: balances, trackedTokenIds: [ether.tokenId])

        let expected = UniversalSearchEngine().search(query, in: documents).compactMap {
            $0.document.attributeValue(for: WalletCoreSearchAttributeKey.tokenId)
        }
        #expect(!expected.isEmpty)
        #expect(search.search(query) == expected)
    }

    @Test
    func `picker candidates include crosschain assets and deduplicate wallet and catalog entries`() {
        var search = WalletCoreTokenSearch()
        search.update(accountID: "ton-only", tokens: [ether, ether, tonUSDT], balances: [], trackedTokenIds: [])

        #expect(search.search("ethereum") == [ether.tokenId])
        #expect(search.search("").isEmpty)
        #expect(search.search("  ").isEmpty)
    }

    @Test
    func `updates remove ineligible tokens and refresh held-token ranking`() {
        var search = WalletCoreTokenSearch()
        search.update(accountID: "test", tokens: [tonUSDT, ethereumUSDT], balances: [], trackedTokenIds: [])
        #expect(search.search("usdt").first == ethereumUSDT.tokenId)

        search.update(
            accountID: "test", tokens: [tonUSDT, ethereumUSDT],
            balances: [MTokenBalance(tokenId: tonUSDT.tokenId, balance: 1, isStaking: false)], trackedTokenIds: []
        )
        #expect(search.search("usdt").first == tonUSDT.tokenId)

        search.update(accountID: "test", tokens: [ethereumUSDT], balances: [], trackedTokenIds: [])
        #expect(search.search("usdt") == [ethereumUSDT.tokenId])
    }

    @Test
    func `picker selections share account-scoped search history`() {
        let suiteName = UUID().uuidString
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }
        let store = WalletCoreSearchInteractionStore(userDefaults: defaults, storageKey: "test")
        var search = WalletCoreTokenSearch(interactionStore: store)
        search.recordSelection(tokenId: tonUSDT.tokenId, accountID: "first")
        search.update(accountID: "first", tokens: [ether, tonUSDT, ethereumUSDT], balances: [], trackedTokenIds: [])
        #expect(search.search("usdt").first == tonUSDT.tokenId)
        #expect(store.records(scopeID: "first").first?.entityID == WalletCoreTokenSearchDocuments.entityID(tokenId: tonUSDT.tokenId))

        search.update(accountID: "second", tokens: [ether, tonUSDT, ethereumUSDT], balances: [], trackedTokenIds: [])
        #expect(search.search("usdt").first == ethereumUSDT.tokenId)
    }

    @Test
    func `search history drops legacy token selections and keeps current selections`() {
        let suiteName = UUID().uuidString
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }
        let records = """
        [
            {"entityID":"token:ton-usdt-legacy","lastSelectedAt":1,"selectionCount":1},
            {"entityID":"token:ton:native","lastSelectedAt":2,"selectionCount":1},
            {"entityID":"collectible:nft","lastSelectedAt":3,"selectionCount":1}
        ]
        """
        defaults.set(Data(records.utf8), forKey: "test.Zmlyc3Q")

        let store = WalletCoreSearchInteractionStore(userDefaults: defaults, storageKey: "test")
        #expect(Set(store.records(scopeID: "first").map(\.entityID)) == [
            SearchEntityID("token:ton:native"), SearchEntityID("collectible:nft"),
        ])
    }

    @Test
    func `full contract addresses match exactly`() {
        let address = "0x1234567890123456789012345678901234567890"
        var addressedToken = ethereumUSDT
        addressedToken.tokenAddress = address
        var search = WalletCoreTokenSearch()
        search.update(accountID: "test", tokens: [addressedToken, ether], balances: [], trackedTokenIds: [])

        #expect(search.search(address) == [addressedToken.tokenId])
        #expect(search.search(String(address.dropLast())).isEmpty)
    }
}

private func token(_ tokenId: String, name: String, symbol: String, chain: ApiChain) -> ApiToken {
    ApiToken(tokenId: tokenId, name: name, symbol: symbol, decimals: 6, chain: chain)
}
