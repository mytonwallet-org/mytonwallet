import Foundation
import WalletCore
import WalletContext

func crosschainNetworkFeeDraftAmount(
    sellingToken: ApiToken,
    isMaxAmount: Bool,
    account: SwapAccountSnapshot,
    amount: BigInt
) -> BigInt? {
    guard sellingToken.isNative else {
        return nil
    }
    return isMaxAmount ? account.balances[sellingToken.tokenId] : amount
}

func crosschainAdjustedNativeMaxAmount(
    sellingToken: ApiToken,
    swapType: SwapType,
    isMaxAmount: Bool,
    account: SwapAccountSnapshot,
    networkFee: MDouble?
) -> BigInt? {
    guard
        swapType.cexTopology != .toWallet,
        isMaxAmount,
        sellingToken.isNative,
        let tokenBalance = account.balances[sellingToken.tokenId],
        let networkFee
    else {
        return nil
    }

    return getMaxSwapAmount(.init(
        swapType: swapType,
        tokenBalance: tokenBalance,
        tokenIn: sellingToken,
        fullNetworkFee: .init(
            token: nil,
            native: networkFee.bigintAmount(decimals: sellingToken.decimals),
            stars: nil
        ),
        maxAmountFromBackend: nil
    ))
}

/// `nil` means the estimate could not price the transfer, and the validator blocks the swap on it. A balance
/// the snapshot lacks counts as zero: a token the account does not hold is "not enough", not "unknown".
/// A `dieselFee` is the whole fee, taken in the sold token on top of the amount, so the native balance pays none.
@MainActor func isEnoughNativeForCrosschain(
    selling: TokenAmount,
    swapType: SwapType,
    fee: BigInt?,
    dieselFee: BigInt? = nil,
    account: SwapAccountSnapshot
) -> Bool? {
    if swapType.cexTopology == .toWallet || !account.supports(chain: selling.token.chain) {
        return true
    }
    guard let fee else {
        return nil
    }
    let tokenBalance = account.balances[selling.token.tokenId] ?? 0
    let nativeBalance = account.balances[selling.token.nativeTokenId] ?? 0
    let fullNetworkFee = dieselFee.map { MFee.FeeTerms(token: $0, native: nil, stars: nil) }
        ?? MFee.FeeTerms(token: nil, native: fee, stars: nil)
    let maxAmount = getMaxSwapAmount(.init(
        swapType: swapType,
        tokenBalance: tokenBalance,
        tokenIn: selling.token,
        fullNetworkFee: fullNetworkFee,
        maxAmountFromBackend: nil
    )) ?? 0
    return selling.amount <= maxAmount && (dieselFee != nil || fee <= nativeBalance)
}

@MainActor struct CrosschainSwapEstimateEngine {
    var fetchEstimate: (String, ApiSwapEstimateRequest) async throws -> ApiSwapEstimateResponse = {
        try await Api.swapEstimate(accountId: $0, request: $1)
    }
    var fetchTransactionDraft: (ApiChain, ApiCheckTransactionDraftOptions) async throws -> ApiCheckTransactionDraftResult = {
        try await Api.checkTransactionDraft(chain: $0, options: $1)
    }
    var fetchGaslessDepositEstimate: (ApiChain, ApiGaslessCexDepositOptions) async throws -> ApiGaslessCexDepositEstimate? = {
        try await Api.swapCexEstimateGaslessDeposit(chain: $0, options: $1)
    }

    func estimate(
        _ input: SwapEstimateInput,
        changedFrom: SwapSide,
        swapType: SwapType,
        account: SwapAccountSnapshot
    ) async throws -> SwapEstimateResult {
        try await loadEstimate(
            input,
            changedFrom: changedFrom,
            swapType: swapType,
            account: account
        )
    }

    private func loadEstimate(
        _ input: SwapEstimateInput,
        changedFrom: SwapSide,
        swapType: SwapType,
        account: SwapAccountSnapshot
    ) async throws -> SwapEstimateResult {
        guard changedFrom == .selling else {
            throw SdkError.unexpected(message: "Cross-chain reverse estimation is not supported")
        }
        do {
            let selling = input.selling
            let buying = input.buying
            var requestAmount = selling.amount
            var networkFee: MDouble?
            var realNetworkFee: MDouble?

            if swapType.cexTopology != .toWallet, input.isMaxAmount, selling.token.isNative {
                let feeDraftAmount = crosschainNetworkFeeDraftAmount(
                    sellingToken: selling.token,
                    isMaxAmount: input.isMaxAmount,
                    account: account,
                    amount: selling.amount
                )
                let feeData = try await fetchNetworkFee(
                    sellingToken: selling.token,
                    account: account,
                    amount: feeDraftAmount
                )
                networkFee = feeData.networkFee
                realNetworkFee = feeData.realNetworkFee
                if let adjustedMaxAmount = crosschainAdjustedNativeMaxAmount(
                    sellingToken: selling.token,
                    swapType: swapType,
                    isMaxAmount: input.isMaxAmount,
                    account: account,
                    networkFee: feeData.networkFee
                ) {
                    requestAmount = adjustedMaxAmount
                }
                try Task.checkCancellation()
            }

            guard let fromAmount = MDouble.forBigInt(abs(requestAmount), decimals: selling.token.decimals) else {
                throw SdkError.unexpected(message: "Invalid swap amount")
            }
            let fromAddress = account.getAddress(chain: selling.token.chain)
            let toAddress = account.getAddress(chain: buying.token.chain)
            let shouldForceChangelly = swapType.cexTopology == .toWallet && fromAddress == nil
            let request = ApiSwapEstimateRequest(
                from: selling.token.tokenId,
                to: buying.token.tokenId,
                slippage: nil,
                fromAmount: fromAmount,
                toAmount: nil,
                fromAddress: fromAddress,
                toAddress: toAddress,
                cexLabel: shouldForceChangelly ? .changelly : input.cexLabel,
                shouldTryDiesel: nil,
                swapVersion: nil,
                toncoinBalance: nil,
                walletVersion: nil,
                isFromAmountMax: input.isMaxAmount ? true : nil,
                nativeBalance: swapType.cexTopology == .toWallet ? nil : account.getNativeBalanceForEstimate(chain: selling.token.chain)
            )
            let response = try await SwapQuoteDiagnostics.step("quote") {
                try await fetchEstimate(account.id, request)
            }
            SwapQuoteDiagnostics.received(response)
            try Task.checkCancellation()
            if case .error(let error) = response {
                if isSwapEstimateRateLimited(error) { throw error }
                return SwapEstimateResult(changedFrom: input.inputSource, response: response)
            }
            guard case .cex(let swapEstimate) = response else {
                throw SdkError.unexpected(message: "Expected CEX swap estimate", context: response)
            }

            let enriched = try await enrich(
                estimate: swapEstimate,
                selling: selling,
                swapType: swapType,
                isMaxAmount: input.isMaxAmount,
                account: account,
                networkFee: networkFee,
                realNetworkFee: realNetworkFee
            )
            return SwapEstimateResult(
                changedFrom: changedFrom,
                response: .cex(enriched),
                estimateIssue: nil
            )
        } catch {
            if Task.isCancelled {
                throw CancellationError()
            }
            if isSwapEstimateRateLimited(error) {
                // A rate-limited refresh keeps the current estimate; the
                // periodic tick retries.
                throw error
            }
            return SwapEstimateResult(
                changedFrom: changedFrom,
                response: nil,
                estimateIssue: swapEstimateIssue(from: error)
            )
        }
    }

    func enrich(
        estimate: ApiSwapCexEstimateResponse,
        selling: TokenAmount,
        swapType: SwapType,
        isMaxAmount: Bool,
        account: SwapAccountSnapshot,
        networkFee knownNetworkFee: MDouble?,
        realNetworkFee knownRealNetworkFee: MDouble?,
        dieselStatus knownDieselStatus: DieselStatus? = nil,
        dieselFee knownDieselFee: MDouble? = nil
    ) async throws -> ApiSwapCexEstimateResponse {
        var swapEstimate = estimate
        var networkFee = knownNetworkFee
        var realNetworkFee = knownRealNetworkFee
        var dieselStatus = knownDieselStatus
        var dieselFee = knownDieselFee

        if swapType.cexTopology != .toWallet {
            if networkFee == nil, realNetworkFee == nil {
                let feeData = try await fetchNetworkFee(
                    sellingToken: selling.token,
                    account: account,
                    amount: crosschainNetworkFeeDraftAmount(
                        sellingToken: selling.token,
                        isMaxAmount: isMaxAmount,
                        account: account,
                        amount: selling.amount
                    )
                )
                networkFee = feeData.networkFee
                realNetworkFee = feeData.realNetworkFee
                try Task.checkCancellation()
            }
            swapEstimate.networkFee = networkFee
            swapEstimate.realNetworkFee = realNetworkFee
            if dieselStatus == nil, let diesel = try await fetchDepositDiesel(
                selling: selling,
                isMaxAmount: isMaxAmount,
                account: account,
                networkFee: networkFee
            ) {
                dieselStatus = diesel.status
                dieselFee = diesel.fee
            }
        }
        swapEstimate.dieselStatus = dieselStatus ?? .notAvailable
        swapEstimate.dieselFee = dieselFee
        let dieselFeeAmount = dieselFee?.bigintAmount(decimals: selling.token.decimals)

        // The relayer takes its fee in the token on top of the deposit, which must match the exchange order
        if isMaxAmount, let dieselFeeAmount {
            let tokenBalance = account.balances[selling.token.tokenId] ?? 0
            let maxAmount = max(0, tokenBalance - dieselFeeAmount)
            if let fromAmount = MDouble.forBigInt(maxAmount, decimals: selling.token.decimals) {
                swapEstimate.fromAmount = fromAmount
            }
        }

        let resolvedSelling = TokenAmount(
            swapEstimate.fromAmount.bigintAmount(decimals: selling.token.decimals),
            selling.token
        )
        let nativeFee = swapEstimate.networkFee.flatMap { fee in
            fee.value > 0
                ? fee.bigintAmount(decimals: selling.token.chain.nativeToken.decimals)
                : FeeEstimationHelpers.networkFeeBigInt(
                    sellToken: selling.token,
                    swapType: swapType,
                    networkFee: fee.value
                )?.fee
        }
        swapEstimate.isEnoughNative = isEnoughNativeForCrosschain(
            selling: resolvedSelling,
            swapType: swapType,
            fee: nativeFee,
            dieselFee: dieselFeeAmount,
            account: account
        )
        return swapEstimate
    }

    private func fetchNetworkFee(
        sellingToken: ApiToken,
        account: SwapAccountSnapshot,
        amount: BigInt?
    ) async throws -> (networkFee: MDouble?, realNetworkFee: MDouble?) {
        let chain = sellingToken.chain
        let options = ApiCheckTransactionDraftOptions(
            accountId: account.id,
            toAddress: getChainConfig(chain: chain).feeCheckAddress,
            amount: amount,
            payload: nil,
            stateInit: nil,
            tokenAddress: sellingToken.tokenAddress,
            allowGasless: false
        )
        let draft = try await SwapQuoteDiagnostics.step("networkFee") {
            try await fetchTransactionDraft(chain, options)
        }
        SwapQuoteDiagnostics.receivedNetworkFee(draft)
        if draft.fullNativeFee == nil, let error = draft.error {
            // A draft for more than the balance fails on the amount, not the fee: the quote stays and the validator reports the balance
            let isAmountAboveBalance = amount.map { $0 > account.balances[sellingToken.tokenId] ?? 0 } ?? false
            if error != .insufficientBalance || !isAmountAboveBalance {
                throw error
            }
        }
        let decimals = chain.nativeToken.decimals
        let networkFee = draft.fullNativeFee.flatMap { MDouble.forBigInt($0, decimals: decimals) }
        let realNetworkFee = draft.realNativeFee.flatMap { MDouble.forBigInt($0, decimals: decimals) }
        return (networkFee, realNetworkFee)
    }

    /// The most the gasless relayer may take in the sold token for a deposit whose network fee the native balance cannot pay
    private func fetchDepositDiesel(
        selling: TokenAmount,
        isMaxAmount: Bool,
        account: SwapAccountSnapshot,
        networkFee: MDouble?
    ) async throws -> (status: DieselStatus, fee: MDouble)? {
        let sellingToken = selling.token
        let chain = sellingToken.chain
        let nativeBalance = account.balances[sellingToken.nativeTokenId] ?? 0
        guard let networkFee,
              nativeBalance < networkFee.bigintAmount(decimals: chain.nativeToken.decimals),
              canCexDepositBeGasless(sellingToken) else {
            return nil
        }
        let options = ApiGaslessCexDepositOptions(
            accountId: account.id,
            // The relayer charges a share of the amount it moves, and the whole balance bounds what Max can deposit
            amount: isMaxAmount ? account.balances[sellingToken.tokenId] ?? 0 : selling.amount,
            tokenAddress: sellingToken.tokenAddress
        )
        // A relayer that does not answer leaves the deposit on the native fee
        let estimate = try? await SwapQuoteDiagnostics.step("dieselFee") {
            try await fetchGaslessDepositEstimate(chain, options)
        }
        try Task.checkCancellation()
        guard let estimate, let fee = MDouble.forBigInt(estimate.feeCap, decimals: sellingToken.decimals) else {
            return nil
        }
        return (estimate.status, fee)
    }
}
