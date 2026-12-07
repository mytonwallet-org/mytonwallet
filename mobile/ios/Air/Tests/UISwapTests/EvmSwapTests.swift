import Foundation
import Testing
@testable import UISwap
import WalletCore
import WalletContext

@Suite("EVM Swaps")
@MainActor
struct EvmSwapTests {
    @Test(arguments: [ApiChain.ethereum, .base, .bnb, .arbitrum, .robinhood, .arc])
    func `same chain EVM pairs use DEX estimation and buy amount input`(chain: ApiChain) {
        let selling = chain.nativeToken
        let buyingTokenId = "\(chain.rawValue):0x1111111111111111111111111111111111111111"
        let swapType = getSwapType(from: selling.tokenId, to: buyingTokenId, accountChains: [chain])

        #expect(swapType == .onChain)
        #expect(resolveBuyAmountInputMode(swapType: swapType, sellingChain: chain, isReverseProhibited: false) == .enabled)
    }

    @Test
    func `unsupported and cross chain pairs keep CEX routing`() {
        #expect(!ApiChain.hyperliquid.isOnchainSwapSupported)
        #expect(!ApiChain.polygon.isOnchainSwapSupported)
        #expect(!ApiChain.avalanche.isOnchainSwapSupported)
        #expect(!ApiChain.monad.isOnchainSwapSupported)
        #expect(getSwapType(from: HYPERLIQUID_TOKEN_ID, to: HYPERLIQUID_USDC_MAINNET_TOKEN_ID, accountChains: [.hyperliquid]) == .crosschainInsideWallet)
        #expect(getSwapType(from: POLYGON_TOKEN_ID, to: "polygon:0x1111111111111111111111111111111111111111", accountChains: [.polygon]) == .crosschainInsideWallet)
        #expect(getSwapType(from: AVALANCHE_TOKEN_ID, to: "avalanche:0x1111111111111111111111111111111111111111", accountChains: [.avalanche]) == .crosschainInsideWallet)
        #expect(getSwapType(from: MONAD_TOKEN_ID, to: "monad:0x1111111111111111111111111111111111111111", accountChains: [.monad]) == .crosschainInsideWallet)
        #expect(getSwapType(from: ETH_TOKEN_ID, to: BASE_TOKEN_ID, accountChains: [.ethereum, .base]) == .crosschainInsideWallet)
    }

    enum QuoteStep: Sendable {
        case quote(fee: String, maxInput: String? = nil)
        case rateLimited(throwsError: Bool)
    }

    @Test(arguments: [
        (nil, [.quote(fee: "0.2"), .quote(fee: "0.2")], ["10.000000", "9.800000"], "9.800000"),
        ("0.2", [.quote(fee: "0.2")], ["9.800000"], "9.800000"),
        ("0.2", [.quote(fee: "0.1"), .quote(fee: "0.1")], ["9.800000", "9.900000"], "9.900000"),
        (nil, [.quote(fee: "0.2", maxInput: "8.5")], ["10.000000"], "8.5"),
        ("0.1", [.quote(fee: "0.2"), .quote(fee: "0.3")], ["9.900000", "9.800000"], nil),
        ("0.1", [.quote(fee: "0.2"), .rateLimited(throwsError: true)], ["9.900000", "9.800000"], nil),
        ("0.1", [.quote(fee: "0.2"), .rateLimited(throwsError: false)], ["9.900000", "9.800000"], nil),
        (nil, [.quote(fee: "10.000000")], ["10.000000"], nil),
    ] as [(String?, [QuoteStep], [String], String?)])
    func `Max publishes only a quote that leaves room for its own paymaster fee`(
        previousFee: String?, steps: [QuoteStep], expectedInputs: [String], expectedSale: String?
    ) async throws {
        let token = ApiToken.ETH_USDC_MAINNET
        let account = SwapAccountSnapshot(account: MAccount(
            id: "max-mainnet", title: nil, type: .mnemonic, byChain: [.ethereum: AccountChain(address: "sender")]
        ), balances: [token.tokenId: 10_000_000])
        var requests: [String] = []
        let flow = OnchainSwapFlow(validator: OnchainSwapValidator(), estimateEngine: .init(fetchEstimate: { _, request in
            #expect(request.isFromAmountMax == true)
            let amount = try #require(request.fromAmount?.stringValue)
            let step = try #require(steps.dropFirst(requests.count).first)
            requests.append(amount)
            switch step {
            case .rateLimited(let throwsError):
                let response = try JSONDecoder().decode(ApiSwapEstimateResponse.self, from: Data(#"{"error":"requests limit exceeded"}"#.utf8))
                if throwsError, case .error(let error) = response { throw error }
                return response
            case let .quote(fee, maxInput):
                return try JSONDecoder().decode(ApiSwapEstimateResponse.self, from: Data("""
                {
                  "route":"dex", "from":"\(token.tokenId)", "to":"ethereum:native",
                  "fromAmount":"\(maxInput ?? amount)", "toAmount":"\(requests.count)", "toMinAmount":"\(requests.count)",
                  "impact":0, "dieselStatus":"available", "dieselFee":"\(fee)", "networkFee":"0.001",
                  "realNetworkFee":"0.001", "swapFee":"0", "swapFeePercent":0, "ourFee":"0", "ourFeePercent":0
                }
                """.utf8))
            }
        }))
        let update = try await flow.estimate(.init(
            accountId: account.id, selling: TokenAmount(10_000_000, token), buying: TokenAmount(0, .ETH),
            inputSource: .selling, isMaxAmount: true, maxAmount: 10_000_000, slippage: 1,
            previousNetworkFee: 0.001, previousDieselFee: previousFee.flatMap { MDouble($0) }
        ), changedFrom: .selling, swapType: .onChain, account: account)

        #expect(requests == expectedInputs)
        if let expectedSale {
            let quote = try #require(update.stateUpdate?.dexEstimate)
            #expect(quote.fromAmount.stringValue == expectedSale)
            #expect(quote.toMinAmount.stringValue == String(expectedInputs.count))
            #expect(update.estimatedAmounts?.toAmount == quote.toAmount)
            #expect(update.backendMaxAmount == quote.fromAmount.bigintAmount(decimals: token.decimals))
        } else {
            #expect(!update.hasQuote)
            #expect(update.stateUpdate?.estimateIssue == .insufficientFee)
        }
    }

    @Test(arguments: [true, false], [SwapSide.selling, .buying])
    func `Uniswap builds the quoted input and submits with its batch requirement`(needsBatch: Bool, side: SwapSide) async throws {
        let isGasless = side == .buying
        let response = try JSONDecoder().decode(ApiSwapEstimateResponse.self, from: Data("""
        {
          "route": "dex", "chain": "ethereum", "dexRouterLabel": "uniswap",
          "from": "ethereum:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", "to": "ethereum:native",
          "fromAmount": "1000.123456", "toAmount": "0.01", "toMinAmount": "0.0099",
          "slippage": 1, "impact": 0.1, "dieselStatus": "\(isGasless ? "available" : "not-available")", "dieselFee": "0.1",
          "networkFee": "0.0001", "realNetworkFee": "0.0001",
          "swapFee": "0", "swapFeePercent": 0, "ourFee": "0.00008", "ourFeePercent": 0.8,
          "needsBatch": \(needsBatch), "other": []
        }
        """.utf8))
        guard case .dex(let estimate) = response else {
            Issue.record("Expected Uniswap DEX quote")
            return
        }
        #expect(estimate.dexLabel == nil)
        #expect(estimate.dexRouterLabel == "uniswap")
        #expect(SwapBatchTxPolicy.isBatchTx(estimate: estimate, sellingToken: .ETH_USDC_MAINNET) == needsBatch)

        let buildResponse = try JSONDecoder().decode(ApiSwapBuildResponse.self, from: Data("""
        {
          "id": "swap-id", "chain": "ethereum", "transaction": "uniswap-payload",
          "calls": [{"to": "0x2222222222222222222222222222222222222222", "value": "0", "data": "0x1234"}],
          "isBatchTx": true
        }
        """.utf8))
        let account = SwapAccountSnapshot(
            account: MAccount(id: "test-mainnet", title: nil, type: .mnemonic, byChain: [
                .ton: AccountChain(address: "ton-history-address"),
                .ethereum: AccountChain(address: "0x3333333333333333333333333333333333333333"),
            ]),
            balances: [:]
        )
        let quotedAmount = TokenAmount(1_000_123_456, .ETH_USDC_MAINNET)
        var didSubmit = false
        let executor = OnchainSwapExecutor(
            buildTransfer: { accountId, enclaveToken, request in
                #expect(accountId == account.id)
                #expect(enclaveToken == "test-token")
                #expect(request.fromAddress == account.getAddress(chain: .ethereum))
                #expect(request.historyAddress == "ton-history-address")
                #expect(request.dexRouterLabel == "uniswap")
                #expect(request.needsBatch == needsBatch)
                #expect(request.swapMode == side.swapMode)
                #expect(request.fromAmount.stringValue == "1000.123456")
                return buildResponse
            },
            submit: { chain, accountId, enclaveToken, transfers, history, gaslessSubmission, transaction, calls, transactionRequest, approval in
                didSubmit = true
                #expect(chain == .ethereum)
                #expect(accountId == account.id)
                #expect(enclaveToken == "test-token")
                #expect(transfers == nil)
                #expect(history.id == "swap-id")
                #expect(gaslessSubmission == isGasless)
                #expect(transaction == "uniswap-payload")
                #expect(calls == buildResponse.calls)
                #expect(transactionRequest == nil)
                #expect(approval == needsBatch)
                return try JSONDecoder().decode(ApiSwapSubmitResult.self, from: Data(#"{"swapId":"swap-id"}"#.utf8))
            }
        )
        let result = try await executor.performSwap(
            swapEstimate: estimate,
            swapMode: side.swapMode,
            confirmation: SwapConfirmationAmounts(selling: isGasless ? quotedAmount.roundedForSwap : quotedAmount, buying: TokenAmount(10_000_000_000_000_000, .ETH)),
            maxAmount: nil,
            slippage: 1,
            account: account,
            enclaveToken: "test-token"
        )
        #expect(didSubmit)
        #expect(result.swapId == "swap-id")
    }
}
