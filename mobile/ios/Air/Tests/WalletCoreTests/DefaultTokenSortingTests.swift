import Testing
import WalletCore
import WalletContext

@Suite("Default Token Sorting")
struct DefaultTokenSortingTests {
    @Test
    func `empty multichain wallet keeps all native tokens in default order`() {
        let account = makeAccount(chains: ApiChain.allCases)
        let defaultTokenIds = ApiToken.defaultTokenIds(forNetwork: .mainnet, account: account)
        let tokenBalances = defaultTokenIds.reversed().map {
            MTokenBalance(tokenId: $0, balance: 0, isStaking: false)
        }

        let sorted = MTokenBalance.sortedForBalanceData(
            tokenBalances: tokenBalances,
            balances: [:],
            defaultTokenIds: defaultTokenIds,
            importedTokenIds: []
        )

        #expect(sorted.map(\.tokenId) == Array(defaultTokenIds))
    }

    @Test
    func `empty ton wallet keeps ton before usdt`() {
        let account = makeAccount(chains: [.ton])
        let defaultTokenIds = ApiToken.defaultTokenIds(forNetwork: .mainnet, account: account)
        let tokenBalances = [
            MTokenBalance(tokenId: TON_USDT_TOKEN_ID, balance: 0, isStaking: false),
            MTokenBalance(tokenId: TONCOIN_TOKEN_ID, balance: 0, isStaking: false),
        ]

        let sorted = MTokenBalance.sortedForBalanceData(
            tokenBalances: tokenBalances,
            balances: [:],
            defaultTokenIds: defaultTokenIds,
            importedTokenIds: []
        )

        #expect(sorted.map(\.tokenId) == [TONCOIN_TOKEN_ID, TON_USDT_TOKEN_ID])
    }

    @Test
    func `empty wallet keeps default tokens before extra zero balance tokens`() {
        let account = makeAccount(chains: [.ton, .ethereum, .solana])
        let defaultTokenIds = ApiToken.defaultTokenIds(forNetwork: .mainnet, account: account)
        let tokenBalances = [
            MTokenBalance(tokenId: MYCOIN_TOKEN_ID, balance: 0, isStaking: false),
            MTokenBalance(tokenId: SOLANA_TOKEN_ID, balance: 0, isStaking: false),
            MTokenBalance(tokenId: ETH_TOKEN_ID, balance: 0, isStaking: false),
            MTokenBalance(tokenId: TONCOIN_TOKEN_ID, balance: 0, isStaking: false),
        ]

        let sorted = MTokenBalance.sortedForBalanceData(
            tokenBalances: tokenBalances,
            balances: [:],
            defaultTokenIds: defaultTokenIds,
            importedTokenIds: []
        )

        #expect(sorted.map(\.tokenId) == [ETH_TOKEN_ID, SOLANA_TOKEN_ID, TONCOIN_TOKEN_ID, MYCOIN_TOKEN_ID])
    }

    @Test(arguments: [false, true])
    func `empty wallet keeps a default token before its staking whatever their input order`(stakingFirst: Bool) {
        let account = makeAccount(chains: [.ton])
        let defaultTokenIds = ApiToken.defaultTokenIds(forNetwork: .mainnet, account: account)
        let token = MTokenBalance(tokenId: TONCOIN_TOKEN_ID, balance: 0, isStaking: false)
        let staking = MTokenBalance(tokenId: TONCOIN_TOKEN_ID, balance: 1_000_000_000, isStaking: true)

        let sorted = MTokenBalance.sortedForBalanceData(
            tokenBalances: stakingFirst ? [staking, token] : [token, staking],
            balances: [:],
            defaultTokenIds: defaultTokenIds,
            importedTokenIds: []
        )

        #expect(sorted == [token, staking])
    }

    @Test(arguments: [false, true])
    func `funded wallet keeps a default token before its staking of equal value whatever their input order`(stakingFirst: Bool) {
        let account = makeAccount(chains: [.ton])
        let defaultTokenIds = ApiToken.defaultTokenIds(forNetwork: .mainnet, account: account)
        let token = MTokenBalance(tokenId: TONCOIN_TOKEN_ID, balance: 1_000_000_000, isStaking: false)
        let staking = MTokenBalance(tokenId: TONCOIN_TOKEN_ID, balance: 1_000_000_000, isStaking: true)

        let sorted = MTokenBalance.sortedForBalanceData(
            tokenBalances: stakingFirst ? [staking, token] : [token, staking],
            balances: [TONCOIN_TOKEN_ID: 1_000_000_000],
            defaultTokenIds: defaultTokenIds,
            importedTokenIds: []
        )

        #expect(sorted == [token, staking])
    }

    @Test
    func `shared presentation puts pinned tokens before higher value tokens`() {
        let account = makeAccount(chains: [.ton])
        let tokenBalances = [
            MTokenBalance(tokenId: TONCOIN_TOKEN_ID, balance: 1, isStaking: false),
            MTokenBalance(tokenId: TON_USDT_TOKEN_ID, balance: 1_000_000, isStaking: false),
            MTokenBalance(tokenId: TON_USDT_TESTNET_TOKEN_ID, balance: 2_000_000, isStaking: false),
        ]
        var preferences = MAssetsAndActivityData.empty
        preferences.saveTokenPinning(tokenId: TONCOIN_TOKEN_ID, isStaking: false, isPinned: true)

        let presentation = MTokenBalance.presentationForUI(
            walletTokens: tokenBalances,
            account: account,
            assetsAndActivityData: preferences,
            hidesTokensWithNoCost: false
        )

        #expect(presentation.visible.map(\.tokenId) == [
            TONCOIN_TOKEN_ID,
            TON_USDT_TESTNET_TOKEN_ID,
            TON_USDT_TOKEN_ID,
        ])
        #expect(presentation.hidden.isEmpty)
    }

    @Test(arguments: [false, true])
    func `priced holding hides empty defaults regardless of no cost setting`(hidesTokensWithNoCost: Bool) {
        let account = makeAccount(chains: [.ton, .solana])
        let defaultTokenIds = ApiToken.defaultTokenIds(forNetwork: .mainnet, account: account)
        var walletTokens = defaultTokenIds.map {
            MTokenBalance(tokenId: $0, balance: 0, isStaking: false)
        }
        let fundedToken = MTokenBalance(tokenId: TON_USDT_TOKEN_ID, balance: 15_000, isStaking: false)
        let emptyNonDefaultToken = MTokenBalance(tokenId: MYCOIN_TOKEN_ID, balance: 0, isStaking: false)
        walletTokens.append(contentsOf: [fundedToken, emptyNonDefaultToken])

        #expect((fundedToken.toUsd ?? 0) > TINY_TRANSFER_MAX_COST)

        let presentation = MTokenBalance.presentationForUI(
            walletTokens: walletTokens,
            account: account,
            assetsAndActivityData: .empty,
            hidesTokensWithNoCost: hidesTokensWithNoCost
        )

        #expect(presentation.visible == (hidesTokensWithNoCost ? [fundedToken] : [fundedToken, emptyNonDefaultToken]))
        #expect(Set(presentation.hidden.map(\.tokenId)).isSuperset(of: defaultTokenIds))
    }

    @Test(arguments: [false, true])
    func `dust and unpriced holdings keep defaults regardless of no cost setting`(hidesTokensWithNoCost: Bool) {
        let account = makeAccount(chains: [.ton, .solana])
        let walletTokens = [
            MTokenBalance(tokenId: TON_USDT_TOKEN_ID, balance: 9_999, isStaking: false),
            MTokenBalance(tokenId: TON_USDT_TESTNET_TOKEN_ID, balance: 9_999, isStaking: false),
            MTokenBalance(tokenId: TONCOIN_TOKEN_ID, balance: 10_000_000, isStaking: false),
        ]
        #expect(walletTokens.allSatisfy { ($0.toUsd ?? 0) < TINY_TRANSFER_MAX_COST })
        #expect(walletTokens.reduce(0) { $0 + ($1.toUsd ?? 0) } > TINY_TRANSFER_MAX_COST)

        let presentation = MTokenBalance.presentationForUI(
            walletTokens: walletTokens,
            walletStaked: [MTokenBalance(tokenId: TONCOIN_TOKEN_ID, balance: 1, isStaking: true)],
            account: account,
            assetsAndActivityData: .empty,
            hidesTokensWithNoCost: hidesTokensWithNoCost
        )

        let visibleWalletTokenIds = Set(presentation.visible.filter { !$0.isStaking }.map(\.tokenId))
        #expect(visibleWalletTokenIds.isSuperset(of: ApiToken.defaultTokenIds(forNetwork: .mainnet, account: account)))
    }

    @Test(arguments: [false, true])
    func `empty wallet keeps defaults regardless of no cost setting`(hidesTokensWithNoCost: Bool) {
        let account = makeAccount(chains: [.ton, .solana])
        let presentation = MTokenBalance.presentationForUI(
            walletTokens: [],
            account: account,
            assetsAndActivityData: .empty,
            hidesTokensWithNoCost: hidesTokensWithNoCost
        )

        #expect(presentation.visible.map(\.tokenId) == Array(ApiToken.defaultTokenIds(forNetwork: .mainnet, account: account)))
        #expect(presentation.hidden.isEmpty)
    }

    @Test(arguments: [false, true], [false, true])
    func `funded wallet respects imported and hidden tokens`(hidesTokensWithNoCost: Bool, isHidden: Bool) {
        let account = makeAccount(chains: [.ton, .solana])
        let walletTokens = [
            MTokenBalance(tokenId: TON_USDT_TOKEN_ID, balance: 15_000, isStaking: false),
            MTokenBalance(tokenId: TONCOIN_TOKEN_ID, balance: 0, isStaking: false),
        ]
        var preferences = MAssetsAndActivityData.empty
        preferences.saveImportedToken(tokenId: SOLANA_TOKEN_ID)
        preferences.saveTokenHidden(tokenId: SOLANA_TOKEN_ID, isStaking: false, isHidden: isHidden)

        let presentation = MTokenBalance.presentationForUI(
            walletTokens: walletTokens,
            account: account,
            assetsAndActivityData: preferences,
            hidesTokensWithNoCost: hidesTokensWithNoCost
        )

        #expect(presentation.visible.map(\.tokenId) == (isHidden ? [TON_USDT_TOKEN_ID] : [TON_USDT_TOKEN_ID, SOLANA_TOKEN_ID]))
    }

    @Test
    func `shared presentation groups hidden tokens without changing their order`() {
        let account = makeAccount(chains: [.ton])
        let tokenBalances = [
            MTokenBalance(tokenId: TONCOIN_TOKEN_ID, balance: 1, isStaking: false),
            MTokenBalance(tokenId: TON_USDT_TOKEN_ID, balance: 1_000_000, isStaking: false),
            MTokenBalance(tokenId: TON_USDT_TESTNET_TOKEN_ID, balance: 1, isStaking: false),
        ]
        var preferences = MAssetsAndActivityData.empty
        preferences.saveTokenPinning(tokenId: TONCOIN_TOKEN_ID, isStaking: false, isPinned: true)
        preferences.saveTokenHidden(tokenId: TON_USDT_TESTNET_TOKEN_ID, isStaking: false, isHidden: true)

        let presentation = MTokenBalance.presentationForUI(
            walletTokens: tokenBalances,
            account: account,
            assetsAndActivityData: preferences,
            hidesTokensWithNoCost: true
        )

        #expect(presentation.visible.map(\.tokenId) == [TON_USDT_TOKEN_ID])
        #expect(presentation.hidden.map(\.tokenId) == [
            TONCOIN_TOKEN_ID,
            TON_USDT_TESTNET_TOKEN_ID,
        ])
    }

    private func makeAccount(chains: [ApiChain]) -> MAccount {
        MAccount(
            id: "default-token-sorting-mainnet",
            title: nil,
            type: .mnemonic,
            byChain: Dictionary(uniqueKeysWithValues: chains.map { ($0, AccountChain(address: "\($0.rawValue)-address")) })
        )
    }
}
