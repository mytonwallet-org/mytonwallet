import Foundation
import WalletCore

enum SwapHint: Equatable {
    case receive(chain: ApiChain, hasAlternativeToken: Bool)
    case belowMinimum(chain: ApiChain)
    case intermediate(token: ApiToken, buyingToken: ApiToken)
    case external(providerName: String, url: URL)

    @MainActor
    static func fromBackend(_ hint: ApiSwapHint?, sellingToken: ApiToken?, buyingToken: ApiToken?) -> SwapHint? {
        guard let hint, let sellingToken, let buyingToken else { return nil }
        switch hint.type {
        case "intermediate":
            guard let tokenId = hint.token,
                  let token = TokenStore.getToken(tokenId: tokenId),
                  token.tokenId != sellingToken.tokenId, token.tokenId != buyingToken.tokenId else { return nil }
            return .intermediate(token: token, buyingToken: buyingToken)
        case "external":
            guard let providerName = hint.providerName, !providerName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  let rawUrl = hint.url, let url = URL(string: rawUrl),
                  url.scheme == "https", let host = url.host, !host.isEmpty else { return nil }
            return .external(providerName: providerName, url: url)
        default:
            return nil
        }
    }

    @MainActor
    static func resolve(estimate: ApiSwapEstimateResponse?, accountContext: AccountContext, sellingToken: ApiToken?, buyingToken: ApiToken?) -> SwapHint? {
        if let hint = fromBackend(estimate?.hint, sellingToken: sellingToken, buyingToken: buyingToken) {
            return hint
        }
        guard let buyingToken, accountContext.account.supports(chain: buyingToken.chain) else { return nil }
        let balances = accountContext.balances
        if let sellingToken, accountContext.account.supports(chain: sellingToken.chain), case .cex(let estimate) = estimate,
           balances[sellingToken.tokenId, default: 0] < estimate.fromMin.bigintAmount(decimals: sellingToken.decimals) {
            return .belowMinimum(chain: buyingToken.chain)
        }
        if let sellingToken, sellingToken.tokenId != buyingToken.tokenId, balances[sellingToken.tokenId, default: 0] > 0 {
            return nil
        }
        let hasAlternativeToken = balances.contains { tokenId, balance in
            tokenId != buyingToken.tokenId && balance > 0 && TokenStore.getToken(tokenId: tokenId)?.type != .lp_token
        }
        return .receive(chain: buyingToken.chain, hasAlternativeToken: hasAlternativeToken)
    }
}
