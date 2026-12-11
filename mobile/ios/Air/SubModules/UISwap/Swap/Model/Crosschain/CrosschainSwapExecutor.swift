import WalletCore
import WalletContext

@MainActor struct CrosschainSwapExecutor {
    var support = SwapCexSupport()

    func performSwap(
        swapType: SwapType,
        swapEstimate: ApiSwapCexEstimateResponse?,
        sellingToken: ApiToken,
        buyingToken: ApiToken,
        account: SwapAccountSnapshot,
        payoutAddress: String? = nil,
        enclaveToken: EnclaveToken
    ) async throws -> SwapExecutionResult {
        guard let swapEstimate else {
            throw NotSubmittedError(SdkError.unexpected(message: "Missing swap estimate"))
        }
        switch swapType.cexTopology {
        case .fromWallet:
            return try await performFromWalletSwap(
                swapType: swapType,
                swapEstimate: swapEstimate,
                sellingToken: sellingToken,
                buyingToken: buyingToken,
                account: account,
                payoutAddress: payoutAddress,
                enclaveToken: enclaveToken
            )
        case .insideWallet, .toWallet:
            return try await performToWalletSwap(
                swapType: swapType,
                swapEstimate: swapEstimate,
                sellingToken: sellingToken,
                buyingToken: buyingToken,
                account: account,
                enclaveToken: enclaveToken
            )
        case nil:
            throw NotSubmittedError(SdkError.unexpected(message: "Invalid cross-chain swap type"))
        }
    }

    private func performToWalletSwap(
        swapType: SwapType,
        swapEstimate: ApiSwapCexEstimateResponse,
        sellingToken: ApiToken,
        buyingToken: ApiToken,
        account: SwapAccountSnapshot,
        enclaveToken: EnclaveToken
    ) async throws -> SwapExecutionResult {
        guard let toAddress = account.getAddress(chain: buyingToken.chain) else {
            throw NotSubmittedError(SdkError.unexpected(message: "Missing payout address"))
        }
        return try await performCexSwap(
            swapType: swapType,
            swapEstimate: swapEstimate,
            sellingToken: sellingToken,
            buyingToken: buyingToken,
            toAddress: toAddress,
            account: account,
            shouldTransfer: account.supports(chain: sellingToken.chain),
            enclaveToken: enclaveToken
        )
    }

    private func performFromWalletSwap(
        swapType: SwapType,
        swapEstimate: ApiSwapCexEstimateResponse,
        sellingToken: ApiToken,
        buyingToken: ApiToken,
        account: SwapAccountSnapshot,
        payoutAddress: String?,
        enclaveToken: EnclaveToken
    ) async throws -> SwapExecutionResult {
        guard let payoutAddress, !payoutAddress.isEmpty else {
            throw NotSubmittedError(SdkError.unexpected(message: "Missing payout address"))
        }
        return try await performCexSwap(
            swapType: swapType,
            swapEstimate: swapEstimate,
            sellingToken: sellingToken,
            buyingToken: buyingToken,
            toAddress: payoutAddress,
            account: account,
            shouldTransfer: true,
            enclaveToken: enclaveToken
        )
    }

    private func performCexSwap(
        swapType: SwapType,
        swapEstimate: ApiSwapCexEstimateResponse,
        sellingToken: ApiToken,
        buyingToken: ApiToken,
        toAddress: String,
        account: SwapAccountSnapshot,
        shouldTransfer: Bool,
        enclaveToken: EnclaveToken
    ) async throws -> SwapExecutionResult {
        let networkFee = swapEstimate.realNetworkFee ?? swapEstimate.networkFee
        let request = ApiSwapCexBuildRequest(
            from: sellingToken.tokenId,
            to: buyingToken.tokenId,
            cexLabel: swapEstimate.cexLabel,
            fromAmount: swapEstimate.fromAmount,
            toAmount: swapEstimate.toAmount,
            toAddress: toAddress,
            networkFee: networkFee,
            swapFee: swapEstimate.swapFee
        )
        let isGasless = explainSwapFee(.init(
            swapType: swapType,
            tokenIn: sellingToken,
            networkFee: swapEstimate.networkFee,
            realNetworkFee: swapEstimate.realNetworkFee,
            dieselStatus: swapEstimate.dieselStatus,
            dieselFee: swapEstimate.dieselFee,
            nativeTokenInBalance: account.balances[sellingToken.nativeTokenId] ?? 0
        )).isGasless
        let dieselFeeCap = isGasless ? swapEstimate.dieselFee?.bigintAmount(decimals: sellingToken.decimals) : nil
        let result = try await support.swapCexCreateTransaction(
            accountId: account.id,
            sellingToken: sellingToken,
            request: request,
            shouldTransfer: shouldTransfer,
            dieselFeeCap: dieselFeeCap,
            enclaveToken: enclaveToken
        )
        if shouldTransfer,
           sellingToken.chain == .ton,
           account.account.getChainInfo(chain: .ton)?.mfa != nil,
           result.mfaRequestHash == nil {
            throw SdkError.unexpected(message: "Missing MFA request hash", context: result)
        }
        return result
    }
}
