import Foundation
import WalletCore
import WalletContext

private let log = Log("OnchainSwapEstimateEngine")

@MainActor struct OnchainSwapEstimateEngine {
    var fetchEstimate: (String, ApiSwapEstimateRequest) async throws -> ApiSwapEstimateResponse = {
        try await Api.swapEstimate(accountId: $0, request: $1)
    }

    func estimate(
        _ input: SwapEstimateInput,
        changedFrom: SwapSide,
        swapType: SwapType,
        account: SwapAccountSnapshot
    ) async throws -> SwapEstimateResult {
        try await loadEstimate(
            input: input,
            changedFrom: changedFrom,
            account: account
        )
    }

    private func loadEstimate(
        input: SwapEstimateInput,
        changedFrom: SwapSide,
        account: SwapAccountSnapshot
    ) async throws -> SwapEstimateResult {
        do {
            let selling = input.selling
            let buying = input.buying
            guard let fromAddress = account.getAddress(chain: selling.token.chain) else {
                throw SdkError.unexpected(message: "Missing account address")
            }
            let toncoinBalance = account.balances[TONCOIN_TOKEN_ID].flatMap { MDouble.forBigInt($0, decimals: 9) }
            let isFromAmountMax = changedFrom == .selling && input.isMaxAmount
            let balance = account.balances[selling.token.tokenId]
            let nativeToken = selling.token.chain.nativeToken
            let nativeBalance = account.balances[nativeToken.tokenId] ?? 0
            let shouldTryDiesel = input.previousNetworkFee.map {
                nativeBalance < $0.bigintAmount(decimals: nativeToken.decimals)
            } ?? false
            let requestFromAmount: MDouble? = if isFromAmountMax {
                balance.flatMap { MDouble.forBigInt($0, decimals: selling.token.decimals) }
            } else if changedFrom == .selling {
                MDouble.forBigInt(selling.amount, decimals: selling.token.decimals)
            } else {
                nil
            }
            let request = ApiSwapEstimateRequest(
                from: selling.token.tokenId,
                to: buying.token.tokenId,
                slippage: input.slippage,
                fromAmount: requestFromAmount,
                toAmount: changedFrom == .buying ? MDouble.forBigInt(buying.amount, decimals: buying.token.decimals) : nil,
                fromAddress: fromAddress,
                toAddress: account.getAddress(chain: buying.token.chain),
                shouldTryDiesel: shouldTryDiesel,
                swapVersion: nil,
                toncoinBalance: toncoinBalance,
                walletVersion: account.version,
                isFromAmountMax: isFromAmountMax,
                nativeBalance: account.getNativeBalanceForEstimate(chain: selling.token.chain)
            )

            let response: ApiSwapEstimateResponse
            if isFromAmountMax, selling.token.chain.isEvm, !selling.token.isNative, let balance {
                response = try await fetchTokenMaxEstimate(request, input: input, balance: balance, nativeBalance: nativeBalance)
            } else {
                response = try await fetchQuote(request, accountId: account.id)
            }
            if case .error = response {
                return SwapEstimateResult(changedFrom: input.inputSource, response: response)
            }
            if case .cex(let swapEstimate) = response {
                let crosschainEngine = CrosschainSwapEstimateEngine()
                let isMaxAmount = changedFrom == .selling && input.isMaxAmount
                let enriched = try await crosschainEngine.enrich(
                    estimate: swapEstimate,
                    selling: selling,
                    swapType: .crosschainInsideWallet,
                    isMaxAmount: isMaxAmount,
                    account: account,
                    networkFee: swapEstimate.networkFee,
                    realNetworkFee: swapEstimate.realNetworkFee
                )
                // A native Max leaves the fee of the deposit, and a gasless one the fee the relayer takes in the token
                let maxFromAmount: MDouble? = selling.token.isNative
                    ? crosschainAdjustedNativeMaxAmount(
                        sellingToken: selling.token,
                        swapType: .crosschainInsideWallet,
                        isMaxAmount: isMaxAmount,
                        account: account,
                        networkFee: enriched.networkFee
                    ).flatMap { MDouble.forBigInt($0, decimals: selling.token.decimals) }
                    : enriched.fromAmount
                if isMaxAmount, let fromAmount = maxFromAmount, fromAmount != swapEstimate.fromAmount {
                    let adjustedRequest = ApiSwapEstimateRequest(
                        from: request.from,
                        to: request.to,
                        slippage: nil,
                        fromAmount: fromAmount,
                        toAmount: nil,
                        fromAddress: request.fromAddress,
                        toAddress: request.toAddress,
                        cexLabel: swapEstimate.cexLabel,
                        shouldTryDiesel: nil,
                        swapVersion: nil,
                        toncoinBalance: nil,
                        walletVersion: nil,
                        isFromAmountMax: true,
                        nativeBalance: request.nativeBalance
                    )
                    let adjustedResponse = try await fetchEstimate(account.id, adjustedRequest)
                    try Task.checkCancellation()
                    if case .error(let error) = adjustedResponse {
                        if isSwapEstimateRateLimited(error) { throw error }
                        return SwapEstimateResult(changedFrom: input.inputSource, response: adjustedResponse)
                    }
                    guard case .cex(let adjustedEstimate) = adjustedResponse else {
                        throw SdkError.unexpected(message: "Expected CEX swap estimate", context: adjustedResponse)
                    }
                    let adjustedQuote = try await crosschainEngine.enrich(
                        estimate: adjustedEstimate,
                        selling: selling,
                        swapType: .crosschainInsideWallet,
                        isMaxAmount: true,
                        account: account,
                        networkFee: adjustedEstimate.networkFee ?? enriched.networkFee,
                        realNetworkFee: adjustedEstimate.realNetworkFee ?? enriched.realNetworkFee,
                        dieselStatus: enriched.dieselStatus,
                        dieselFee: enriched.dieselFee
                    )
                    return SwapEstimateResult(changedFrom: changedFrom, response: .cex(adjustedQuote), estimateIssue: nil)
                }
                return SwapEstimateResult(
                    changedFrom: changedFrom,
                    response: .cex(enriched),
                    estimateIssue: nil
                )
            }
            guard case .dex(let swapEstimate) = response else {
                throw SdkError.unexpected(message: "Expected DEX swap estimate", context: response)
            }
            return SwapEstimateResult(
                changedFrom: changedFrom,
                response: .dex(swapEstimate),
                estimateIssue: nil
            )
        } catch {
            if Task.isCancelled {
                throw CancellationError()
            }
            log.error("swapEstimate error \(error, .public)")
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

    private func fetchTokenMaxEstimate(
        _ request: ApiSwapEstimateRequest, input: SwapEstimateInput, balance: BigInt, nativeBalance: BigInt
    ) async throws -> ApiSwapEstimateResponse {
        let decimals = input.selling.token.decimals
        let previousFee = request.shouldTryDiesel == true ? input.previousDieselFee?.bigintAmount(decimals: decimals) ?? 0 : 0
        var budget = previousFee < balance ? balance - previousFee : balance
        var request = request
        var needsSmallerQuote = false

        // A changed reserve needs a fresh quote for the adjusted input
        for attempt in 1...2 {
            request.fromAmount = MDouble.forBigInt(budget, decimals: decimals)
            let response: ApiSwapEstimateResponse
            do {
                response = try await fetchQuote(request, accountId: input.accountId)
            } catch where needsSmallerQuote && isSwapEstimateRateLimited(error) {
                // A rate limit usually preserves the last quote, but its input can no longer cover the fee
                throw ApiAnyDisplayError.insufficientBalance
            }
            let quotedAmount: BigInt
            let fee: BigInt
            switch response {
            case .dex(let quote):
                quotedAmount = quote.fromAmount.bigintAmount(decimals: decimals)
                let networkFee = quote.networkFee.bigintAmount(decimals: input.selling.token.chain.nativeToken.decimals)
                if quote.dieselStatus == .available, nativeBalance < networkFee {
                    guard let diesel = quote.dieselFee else { throw ApiAnyDisplayError.serverError }
                    fee = diesel.bigintAmount(decimals: decimals)
                } else {
                    fee = 0
                }
            case .cex(let quote):
                quotedAmount = quote.fromAmount.bigintAmount(decimals: decimals)
                fee = 0
            case .error:
                return response
            }
            let spendable = balance - fee
            guard spendable > 0 else { throw ApiAnyDisplayError.insufficientBalance }
            needsSmallerQuote = quotedAmount > spendable
            let canIncreaseInput = quotedAmount == budget && budget < spendable
            if !needsSmallerQuote, !canIncreaseInput || attempt == 2 {
                return response
            }
            budget = spendable
        }
        throw ApiAnyDisplayError.insufficientBalance
    }

    private func fetchQuote(_ request: ApiSwapEstimateRequest, accountId: String) async throws -> ApiSwapEstimateResponse {
        let response = try await SwapQuoteDiagnostics.step("quote") { try await fetchEstimate(accountId, request) }
        SwapQuoteDiagnostics.received(response)
        try Task.checkCancellation()
        if case .error(let error) = response, isSwapEstimateRateLimited(error) { throw error }
        return response
    }
}
