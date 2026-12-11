import WalletCore
import WalletContext

@MainActor struct CrosschainSwapValidator {
    func validationIssue(
        input: SwapValidationInput,
        swapEstimate: ApiSwapCexEstimateResponse?,
        account: SwapAccountSnapshot
    ) -> SwapIssue? {
        var issue: SwapIssue?
        let sellingToken = input.sellingToken
        let balanceIn = account.balances[sellingToken.tokenId] ?? 0
        if account.supports(chain: sellingToken.chain) {
            if let sellingAmount = input.sellingAmount, balanceIn < sellingAmount {
                issue = .insufficientBalance
            }
        }
        guard let swapEstimate else { return issue }
        // A gasless fee that waits for the previous one or for its authorization is not a fee the balance lacks
        if swapEstimate.dieselStatus == .pendingPrevious, issue == nil {
            issue = .awaitingPreviousFee
        }
        if swapEstimate.isEnoughNative == false, swapEstimate.dieselStatus != .notAuthorized, issue == nil {
            issue = .insufficientFee
        }
        // An unknown fee blocks the swap; a short balance or a min/max violation is the more useful message.
        if swapEstimate.isEnoughNative == nil, issue == nil {
            issue = .unexpectedEstimateError
        }
        if swapEstimate.fromAmount < swapEstimate.fromMin {
            issue = .minimumAmount(swapEstimate.fromMin, sellingToken)
        }
        if swapEstimate.fromMax > 0, swapEstimate.fromAmount > swapEstimate.fromMax {
            issue = .maximumAmount(swapEstimate.fromMax, sellingToken)
        }
        return issue
    }
}
