//
//  MTokenBalance.swift
//  WalletCore
//
//  Created by Sina on 3/26/24.
//

import Foundation
import OrderedCollections
import WalletContext
import WalletCoreTypes

public struct MTokenBalance: Equatable, Hashable, Sendable {
    public let tokenId: String
    public let balance: BigInt
    public let isStaking: Bool

    public var tokenID: TokenID {
        TokenID(tokenId: tokenId, isStaking: isStaking)
    }

    // Improvement: token can not be nil if TokenBalance exists
    public var token: ApiToken? { TokenStore.tokens[tokenId] }

    public var tokenPrice: Double?
    public let tokenPriceChange: Double?
    public let toBaseCurrency: Double?
    public let toBaseCurrency24h: Double?
    public let toUsd: Double?

    public init(tokenId: String, balance: BigInt, isStaking: Bool) {
        self.tokenId = tokenId
        self.balance = balance
        self.isStaking = isStaking
        if let token = TokenStore.getToken(tokenId: tokenId), let price = token.price, let priceUsd = token.priceUsd {
            tokenPrice = price
            tokenPriceChange = token.percentChange24h
            let amountDouble = balance.doubleAbsRepresentation(decimals: token.decimals)
            toBaseCurrency = amountDouble * price
            let priceYesterday = price * 100 / (100 + (token.percentChange24h ?? 0))
            toBaseCurrency24h = amountDouble * priceYesterday
            toUsd = amountDouble * priceUsd
        } else {
            tokenPrice = nil
            tokenPriceChange = nil
            toBaseCurrency = nil
            toBaseCurrency24h = nil
            toUsd = nil
        }
    }

    init(dictionary: [String: Any]) {
        tokenId = (dictionary["token"] as? [String: Any])?["tokenId"] as? String ?? ""
        isStaking = dictionary["isStaking"] as? Bool ?? false
        if let amountValue = (dictionary["balance"] as? String)?.components(separatedBy: "bigint:")[1] {
            balance = BigInt(amountValue) ?? 0
        } else {
            balance = 0
        }
        if let token = TokenStore.tokens[tokenId == STAKED_TON_TOKEN_ID ? "ton:native" : tokenId], let price = token.price {
            tokenPrice = price
            tokenPriceChange = token.percentChange24h
            let amountDouble = balance.doubleAbsRepresentation(decimals: token.decimals)
            toBaseCurrency = amountDouble * price
            let priceYesterday = price / (1 + (token.percentChange24h ?? 0) / 100)
            toBaseCurrency24h = amountDouble * priceYesterday
            toUsd = amountDouble * (token.priceUsd ?? 0)
        } else {
            tokenPrice = nil
            tokenPriceChange = nil
            toBaseCurrency = nil
            toBaseCurrency24h = nil
            toUsd = nil
        }
    }
}

extension MTokenBalance {
    public struct Presentation: Equatable, Sendable {
        public let visible: [MTokenBalance]
        public let hidden: [MTokenBalance]

        public init(visible: [MTokenBalance], hidden: [MTokenBalance]) {
            self.visible = visible
            self.hidden = hidden
        }
    }

    public static func sortedForBalanceData(tokenBalances: [MTokenBalance],
                                            balances: [String: BigInt],
                                            defaultTokenIds: OrderedSet<String>,
                                            importedTokenIds: Set<String>) -> [MTokenBalance] {
        if let sortedForNewWallet = sortForNewWallet(tokens: tokenBalances,
                                                     tokenName: { $0.displayName ?? $0.tokenId },
                                                     tokenID: \.tokenID,
                                                     defaultTokenIds: defaultTokenIds,
                                                     importedTokenIds: importedTokenIds,
                                                     balances: balances) {
            return sortedForNewWallet
        }

        var sortedTokens = tokenBalances
        sortUnpinned(tokens: &sortedTokens,
                     tokenName: { $0.displayName ?? $0.tokenId },
                     tokenID: \.tokenID,
                     priorityTokenIds: defaultTokenIds,
                     amountInBaseCurrency: \.toUsd)
        return sortedTokens
    }

    public static func presentationForUI(walletTokens: [MTokenBalance],
                                         walletStaked: [MTokenBalance] = [],
                                         account: MAccount,
                                         assetsAndActivityData: MAssetsAndActivityData,
                                         hidesTokensWithNoCost: Bool) -> Presentation {
        let balances = Dictionary(
            walletTokens.map { ($0.tokenId, $0.balance) },
            uniquingKeysWith: { _, latest in latest }
        )
        let showsDefaultTokens = shouldShowDefaultTokens(walletTokens: walletTokens)
        let defaultTokenIds = ApiToken.defaultTokenIds(
            forNetwork: account.network,
            account: account
        )
        var walletTokens = walletTokens
        for tokenId in assetsAndActivityData.importedTokenIds where !walletTokens.contains(where: { $0.tokenId == tokenId }) {
            if account.supports(chain: TokenStore.tokens[tokenId]?.chain) {
                walletTokens.append(MTokenBalance(tokenId: tokenId, balance: 0, isStaking: false))
            }
        }
        if showsDefaultTokens {
            let tokenIdsInWallet = Set(walletTokens.map(\.tokenId))
            for tokenId in defaultTokenIds.subtracting(tokenIdsInWallet) {
                if account.supports(chain: TokenStore.tokens[tokenId]?.chain) {
                    walletTokens.append(MTokenBalance(tokenId: tokenId, balance: 0, isStaking: false))
                }
            }
        }

        // Distinct pools (such as liquid and nominator TON staking) share one wallet token ID.
        let stakingBalancesByTokenId = OrderedDictionary(
            walletStaked.map { ($0.tokenId, $0.balance) },
            uniquingKeysWith: +
        )
        let walletStaked = stakingBalancesByTokenId.map { tokenId, balance in
            MTokenBalance(tokenId: tokenId, balance: balance, isStaking: true)
        }

        let orderedTokens = sortedForUI(
            tokenBalances: walletTokens + walletStaked,
            assetsAndActivityData: assetsAndActivityData,
            balances: balances,
            defaultTokenIds: defaultTokenIds
        )
        let automaticallyVisibleTokenIds = assetsAndActivityData.importedTokenIds
            .union(showsDefaultTokens ? Set(defaultTokenIds) : [])

        let (visible, hidden) = orderedTokens.partition { token in
            if assetsAndActivityData.isTokenHidden(
                tokenId: token.tokenId,
                isStaking: token.isStaking
            ) {
                return false
            }
            if token.isStaking
                || (!hidesTokensWithNoCost && (token.balance > 0 || !defaultTokenIds.contains(token.tokenId)))
                || automaticallyVisibleTokenIds.contains(token.tokenId)
                || token.token?.isPricelessToken == true {
                return true
            }
            return (token.toUsd ?? 0) > TINY_TRANSFER_MAX_COST
        }
        return Presentation(visible: visible, hidden: hidden)
    }

    private static func shouldShowDefaultTokens(walletTokens: [MTokenBalance]) -> Bool {
        !walletTokens.contains { token in
            token.tokenId != STAKED_TON_TOKEN_ID
                && token.tokenId != STAKED_MYCOIN_TOKEN_ID
                && token.tokenId != TON_TSUSDE_TOKEN_ID
                && (token.toUsd ?? 0) >= TINY_TRANSFER_MAX_COST
        }
    }

    /// ## Group / Sort Rules
    ///
    /// 1. **Pinned Tokens** (Most recent first)
    ///    - Token A (Pinned Last)
    ///    - Token D (Pinned First)
    ///
    /// 2. **Unpinned Tokens** (Non-zero balance)
    ///    Sorted by **Balance**. If balance is equal, then additionally sorted by **Name**
    ///    - Token E (Highest Balance)
    ///    - Token H (Lowest Balance)
    ///
    /// 3. **Unpinned Default Tokens** (Zero balance)
    ///    Sorted by **Default Token Order**
    ///
    /// 4. **Unpinned Tokens** (Zero balance)
    ///    Sorted by **Name**
    ///    - Token I (name: A...)
    ///    - Token L (name: Z...)
    public static func sortedForUI(tokenBalances: [MTokenBalance],
                                   assetsAndActivityData: MAssetsAndActivityData,
                                   balances: [String: BigInt],
                                   defaultTokenIds: OrderedSet<String>) -> [MTokenBalance] {
        pinnedFirst(
            tokens: sortedForBalanceData(
                tokenBalances: tokenBalances,
                balances: balances,
                defaultTokenIds: defaultTokenIds,
                importedTokenIds: assetsAndActivityData.importedTokenIds
            ),
            assetsAndActivityData: assetsAndActivityData
        )
    }

    /// (TokenID, ApiToken) can represent ApiToken and ephemeral staking MTokenBalance
    public static func sortForUI(apiTokens: inout [(TokenID, ApiToken)],
                                 balances: [String: BigInt],
                                 defaultTokenIds: OrderedSet<String>,
                                 importedTokenIds: Set<String>) {
        let sortedForNewWallet = sortForNewWallet(tokens: apiTokens,
                                                  tokenName: \.1.name,
                                                  tokenID: \.0,
                                                  defaultTokenIds: defaultTokenIds,
                                                  importedTokenIds: importedTokenIds,
                                                  balances: balances)
        if let sortedForNewWallet {
            apiTokens = sortedForNewWallet
        } else {
            sortUnpinned(tokens: &apiTokens,
                         tokenName: \.1.name,
                         tokenID: \.0,
                         priorityTokenIds: defaultTokenIds,
                         amountInBaseCurrency: {
                             guard let balance = balances[$1.tokenId] else { return nil }
                             guard let price = $1.price else { return nil }
                             let balanceAsDouble = balance.doubleAbsRepresentation(decimals: $1.decimals)
                             return balanceAsDouble * price
                         })
        }
    }

    /// For new wallet, default tokens order is hardcoded. Imported tokens are sorted by regular rules.
    private static func sortForNewWallet<T>(tokens: [T],
                                            tokenName: (T) -> String,
                                            tokenID: (T) -> TokenID,
                                            defaultTokenIds: OrderedSet<String>,
                                            importedTokenIds: Set<String>,
                                            balances: [String: BigInt]) -> [T]? {
        // For new wallet, there either no balance for key or balance is 0
        let totalBalance = balances.values.reduce(into: 0, +=)
        
        if totalBalance == 0 {
            var (defaultTokens, otherTokens) = tokens.partition { token in defaultTokenIds.contains(tokenID(token).tokenId) }
            guard !defaultTokens.isEmpty else { return nil }
            
            let indexedDefaultTokenIds = defaultTokenIds.lazy.enumerated().map { index, tokenId in (tokenId, index) }
            let defaultTokensOrder = Dictionary(uniqueKeysWithValues: indexedDefaultTokenIds)
            
            // 1. Sort default tokens. Their order is hardcoded in defaultTokenIds set
            defaultTokens.sort(by: { tokenA, tokenB in
                let orderA = defaultTokensOrder[tokenID(tokenA).tokenId, default: 0]
                let orderB = defaultTokensOrder[tokenID(tokenB).tokenId, default: 0]
                if orderA != orderB {
                    return orderA < orderB
                }
                return isLiquidBeforeStaking(tokenID(tokenA), tokenID(tokenB))
            })
            
            // 2. Sort imported and other zero-balance tokens with regular rules
            sortUnpinned(tokens: &otherTokens,
                         tokenName: tokenName,
                         tokenID: tokenID,
                         priorityTokenIds: [],
                         amountInBaseCurrency: { _ in nil })
            
            defaultTokens.append(contentsOf: otherTokens)
            return defaultTokens
        } else { // otherwise wallet is not treated as new
            return nil
        }
    }

    /// Generic sort by balance and name
    private static func sortUnpinned<T>(tokens: inout [T],
                                        tokenName: (T) -> String,
                                        tokenID: (T) -> TokenID,
                                        priorityTokenIds: OrderedSet<String>,
                                        amountInBaseCurrency: (T) -> Double?) {
        let priorityOrder = Dictionary(uniqueKeysWithValues: priorityTokenIds.enumerated().map { idx, tokenId in
            (tokenId, idx)
        })

        // 3. Sort unpinned tokens
        tokens.sort(by: { tokenA, tokenB in
            let amountInBaseCurrencyA = amountInBaseCurrency(tokenA) ?? 0
            let amountInBaseCurrencyB = amountInBaseCurrency(tokenB) ?? 0

            if amountInBaseCurrencyA != amountInBaseCurrencyB {
                // tokens with higher amount are shown closer to top of the list
                return amountInBaseCurrencyA > amountInBaseCurrencyB
            } else {
                let priorityA = priorityOrder[tokenID(tokenA).tokenId]
                let priorityB = priorityOrder[tokenID(tokenB).tokenId]
                if let priorityA, let priorityB {
                    if priorityA != priorityB {
                        return priorityA < priorityB
                    }
                    return isLiquidBeforeStaking(tokenID(tokenA), tokenID(tokenB))
                } else if priorityA != nil {
                    return true
                } else if priorityB != nil {
                    return false
                }

                let nameA = tokenName(tokenA)
                let nameB = tokenName(tokenB)
                // - tokens with equal amount will be sorted by name
                // - tokens with 0 amount also sorted by name (as they have equal amount according to rule above)
                if nameA != nameB {
                    return nameA < nameB
                }
                let idA = tokenID(tokenA)
                let idB = tokenID(tokenB)
                if idA.tokenId != idB.tokenId {
                    return idA.tokenId < idB.tokenId
                }
                return isLiquidBeforeStaking(idA, idB)
            }
        })
    }

    /// A token and its staking share a token ID: without this tie-breaker their order would follow the input's
    private static func isLiquidBeforeStaking(_ tokenA: TokenID, _ tokenB: TokenID) -> Bool {
        !tokenA.isStaking && tokenB.isStaking
    }

    public static func pinnedFirst(tokens: [MTokenBalance],
                                   assetsAndActivityData: MAssetsAndActivityData) -> [MTokenBalance] {
        let (pinnedTokens, unpinnedTokens) = partitionTokensByPinning(
            tokens: tokens,
            assetsAndActivityData: assetsAndActivityData
        )
        return pinnedTokens + unpinnedTokens
    }

    public static func partitionTokensByPinning(tokens: [MTokenBalance],
                                                assetsAndActivityData: MAssetsAndActivityData) -> (pinned: [MTokenBalance], unpinned: [MTokenBalance]) {
        var pinnedTokens: [(token: MTokenBalance, pinIndex: Int)] = []
        var unpinnedTokens: [MTokenBalance] = []

        for token in tokens {
            switch assetsAndActivityData.isTokenPinned(tokenId: token.tokenId, isStaked: token.isStaking) {
            case .pinned(let index):
                pinnedTokens.append((token, index))
            case .notPinned:
                unpinnedTokens.append(token)
            }
        }

        pinnedTokens.sort(by: { $0.pinIndex > $1.pinIndex })
        return (pinnedTokens.map(\.token), unpinnedTokens)
    }
}

extension MTokenBalance: CustomStringConvertible {
    public var description: String {
        "MTokenBalance<\(tokenId) = \(balance) (price=\(tokenPrice ?? -1) curr=\(toBaseCurrency ?? -1))>"
    }
}

extension MTokenBalance {
    public var displayName: String? {
        guard let apiToken = self.token else { return nil }
        return Self.displayName(apiToken: apiToken, isStaking: isStaking)
    }
    
    public static func displayName(apiToken: ApiToken, isStaking: Bool, strippingLabelWhenShown: Bool = false) -> String {
        let name = apiToken.displayName(strippingLabelWhenShown: strippingLabelWhenShown)
        if isStaking {
            return L10n.tokenStaking(token: name)
        } else {
            return name
        }
    }
}

public struct TokenID: Hashable, CustomDebugStringConvertible, Sendable {
    public let tokenId: String
    public let isStaking: Bool
    
    public var debugDescription: String { "tokenId: \(tokenId), isStaking: \(isStaking)" }
    
    public init(tokenId: String, isStaking: Bool) {
        self.tokenId = tokenId
        self.isStaking = isStaking
    }
}
