import WalletContext

struct ActivityVisibilityFilter {
    static func visibleIDs(
        _ ids: [String]?,
        activitiesById: [String: ApiActivity]?,
        accountId: String,
        token: ApiToken?,
        poisoningCache: PoisoningCache,
        hideTinyTransfers: Bool,
        limit: Int? = nil
    ) -> [String]? {
        guard let ids else { return nil }
        if let limit, limit <= 0 { return [] }
        let isFuturesDisabled = getIsFuturesDisabled()
        let visible = ids.lazy.filter { id in
            guard let activity = activitiesById?[id] else { return false }
            if getIsActivityHiddenFromList(activity, isFuturesDisabled: isFuturesDisabled) {
                return false
            }

            switch activity {
            case .transaction(let transaction):
                if NftStore.shouldHideTransaction(accountId: accountId, transaction: transaction) {
                    return false
                }
                if poisoningCache.isTransactionWithPoisoning(transaction: transaction) {
                    return false
                }
                if hideTinyTransfers {
                    let tokenPriceUsd = TokenStore.tokens[activity.tokenId]?.priceUsd
                    if token != nil && tokenPriceUsd == 0 {
                        // Token pages should not hide zero-value tokens.
                        return true
                    }
                    return !activity.isTinyOrScamTransaction
                }
                return true

            case .swap:
                return true
            case .perps:
                // The history of a token lists the perps operations that move it
                return token.map { getActivityTokenIds(activity).contains($0.tokenId) } ?? true
            }
        }
        return Array(visible.prefix(limit ?? ids.count))
    }
}
