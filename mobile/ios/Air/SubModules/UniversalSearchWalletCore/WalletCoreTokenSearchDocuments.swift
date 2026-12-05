import Foundation
import UniversalSearchCore
import WalletCore
import WalletCoreTypes

/// Shared token fields and signals. Callers decide which tokens are eligible.
public enum WalletCoreTokenSearchDocuments {
    public static func entityID(tokenId: String) -> SearchEntityID {
        SearchEntityID("token:\(tokenId)")
    }

    public static func documents(
        tokens: [ApiToken],
        balances: [MTokenBalance],
        trackedTokenIds: Set<String>,
        interactions: [WalletCoreSearchInteractionRecord] = []
    ) -> [SearchDocument] {
        var balanceByTokenId: [String: (isHeld: Bool, baseCurrencyValue: Double)] = [:]
        for balance in balances {
            var aggregate = balanceByTokenId[balance.tokenId] ?? (false, 0)
            aggregate.isHeld = aggregate.isHeld || balance.balance > 0
            if let value = balance.toBaseCurrency, value.isFinite {
                aggregate.baseCurrencyValue += max(0, value)
            }
            balanceByTokenId[balance.tokenId] = aggregate
        }

        let interactionByID = Dictionary(
            interactions.map { ($0.entityID, $0) },
            uniquingKeysWith: { _, latest in latest }
        )
        var seenTokenIds = Set<String>()
        return tokens
            .filter { seenTokenIds.insert($0.tokenId).inserted }
            .map { token in
                let balance = balanceByTokenId[token.tokenId]
                var traits: SearchTraits = []
                if balance?.isHeld == true {
                    traits.insert(.held)
                }
                if trackedTokenIds.contains(token.tokenId) {
                    traits.insert(.tracked)
                }
                if token.isPopular == true {
                    traits.insert(.popular)
                }
                if let price = token.priceUsd, price.isFinite, price > 0 {
                    traits.insert(.hasMarketData)
                }

                return document(
                    token: token,
                    signals: SearchSignals(
                        traits: traits,
                        baseCurrencyValue: balance?.baseCurrencyValue,
                        interaction: interactionByID[entityID(tokenId: token.tokenId)].map {
                            SearchInteractionSignal(
                                lastSelectedAt: $0.lastSelectedAt,
                                selectionCount: $0.selectionCount
                            )
                        }
                    )
                )
            }
            .sorted { $0.id < $1.id }
    }

    public static func document(
        token: ApiToken,
        signals: SearchSignals = .init()
    ) -> SearchDocument {
        return SearchDocument(
            id: entityID(tokenId: token.tokenId),
            kind: token.isRwaStock ? .stock : .token,
            fields: TokenSearchMetadata.fields(for: token, displayName: token.displayName(strippingLabelWhenShown: true)),
            attributes: makeSearchAttributes([
                (WalletCoreSearchAttributeKey.tokenId, token.tokenId),
                (WalletCoreSearchAttributeKey.iconURL, token.image),
            ]),
            signals: signals
        )
    }
}
