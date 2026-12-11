import WalletContext
import WalletCore

enum SwapBuyAmountInputMode: Equatable {
    case enabled
    case disabled

    var isDisabled: Bool {
        self == .disabled
    }
}

struct SwapPairResolution {
    let selling: ApiToken
    let buying: ApiToken
    let swapType: SwapType
    let isValidPair: Bool
    let buyAmountInputMode: SwapBuyAmountInputMode
}

func isSwapPairInAccountScope(selling: ApiToken, buying: ApiToken, accountChains: Set<ApiChain>) -> Bool {
    accountChains.contains(selling.chain) || accountChains.contains(buying.chain)
}

func resolveBuyAmountInputMode(
    swapType: SwapType,
    sellingChain: ApiChain
) -> SwapBuyAmountInputMode {
    swapType.route == .dex && sellingChain.canSwapByBuyAmount
        ? .enabled
        : .disabled
}

@MainActor final class SwapPairResolver {
    func swapType(selling: ApiToken, buying: ApiToken, accountChains: Set<ApiChain>) -> SwapType {
        getSwapType(from: selling.tokenId, to: buying.tokenId, accountChains: accountChains)
    }

    func currentBuyAmountInputMode(
        selling: ApiToken,
        buying: ApiToken,
        accountChains: Set<ApiChain>
    ) -> SwapBuyAmountInputMode {
        let swapType = swapType(selling: selling, buying: buying, accountChains: accountChains)
        return resolveBuyAmountInputMode(
            swapType: swapType,
            sellingChain: selling.chain
        )
    }

    func resolve(selling: ApiToken, buying: ApiToken, accountChains: Set<ApiChain>) -> SwapPairResolution {
        let swapType = swapType(selling: selling, buying: buying, accountChains: accountChains)
        let isValidPair = selling.tokenId != buying.tokenId
            && isSwapPairInAccountScope(selling: selling, buying: buying, accountChains: accountChains)
        return SwapPairResolution(
            selling: selling,
            buying: buying,
            swapType: swapType,
            isValidPair: isValidPair,
            buyAmountInputMode: resolveBuyAmountInputMode(
                swapType: swapType,
                sellingChain: selling.chain
            )
        )
    }
}
