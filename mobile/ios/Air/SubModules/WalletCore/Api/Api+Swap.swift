//
//  Api+Swap.swift
//  WalletCore
//
//  Created by Sina on 5/11/24.
//

import Foundation
import WalletContext
import WalletCoreTypes

private let apiSwapLog = Log("Api+Swap")

extension Api {

    public static func resolveSwapDefaults(_ request: ApiSwapDefaultsRequest) async throws -> ApiSwapDefaults {
        try await bridge.callApi("resolveSwapDefaults", request, decoding: ApiSwapDefaults.self)
    }

    public static func swapBuildTransfer(accountId: String, enclaveToken: EnclaveToken, request: ApiSwapBuildRequest) async throws -> ApiSwapBuildResponse {
        return try await bridge.callApi("swapBuildTransfer", accountId, enclaveToken, request, decoding: ApiSwapBuildResponse.self)
    }
    
    public static func swapSubmit(chain: ApiChain, accountId: String, enclaveToken: EnclaveToken, transfers: [ApiSwapTransfer]?, historyItem: ApiSwapHistoryItem, isGasless: Bool?, transaction: String?, calls: [ApiEvmSwapCall]? = nil, transactionRequest: ApiEvmSwapTransactionRequest? = nil, needsBatch: Bool? = nil) async throws -> ApiSwapSubmitResult {
        try await bridge.callApi("swapSubmit", chain, accountId, enclaveToken, transfers, historyItem, isGasless, transaction, calls, transactionRequest, needsBatch, decoding: ApiSwapSubmitResult.self)
    }
    
    public static func swapEstimate(accountId: String, request: ApiSwapEstimateRequest) async throws -> ApiSwapEstimateResponse {
        var request = request
        request.langCode = LocalizationSupport.shared.langCode
        return try await bridge.callApi("swapEstimate", accountId, request, decoding: ApiSwapEstimateResponse.self)
    }
    
    public static func swapCexValidateAddress(params: ApiSwapCexValidateAddressParams) async throws -> ApiSwapCexValidateAddressResult {
        try await bridge.callApi("swapCexValidateAddress", params, decoding: ApiSwapCexValidateAddressResult.self)
    }

    public static func swapCexCreateTransaction(accountId: String, enclaveToken: EnclaveToken, request: ApiSwapCexBuildRequest) async throws -> ApiSwapCexCreateTransactionResult {
        return try await bridge.callApi("swapCexCreateTransaction", accountId, enclaveToken, request, decoding: ApiSwapCexCreateTransactionResult.self)
    }

    /// What the relayer would take in the sold token for a CEX deposit. `nil` leaves the deposit on the native fee.
    public static func swapCexEstimateGaslessDeposit(chain: ApiChain, options: ApiGaslessCexDepositOptions) async throws -> ApiGaslessCexDepositEstimate? {
        try await bridge.callApiOptional("swapCexEstimateGaslessDeposit", chain, options, decodingOptional: ApiGaslessCexDepositEstimate.self)
    }

    /// Tells whether a relayed CEX deposit can be sent under `dieselFeeCap`, before the exchange order it would leave unpaid is created
    public static func swapCexCheckGaslessDeposit(chain: ApiChain, options: ApiGaslessCexDepositOptions, dieselFeeCap: BigInt) async throws -> ApiGaslessCexDepositCheck {
        try await bridge.callApi("swapCexCheckGaslessDeposit", chain, options, dieselFeeCap, decoding: ApiGaslessCexDepositCheck.self)
    }

    /// A `dieselFeeCap` sends the deposit through the gasless relayer, refusing a relayer fee in the token above it
    public static func swapCexSubmit(chain: ApiChain, options: ApiSubmitTransferOptions, swapId: String, dieselFeeCap: BigInt?) async throws -> ApiSwapSubmitResult {
        try await bridge.callApi("swapCexSubmit", chain, options, swapId, dieselFeeCap, decoding: ApiSwapSubmitResult.self)
    }

    public static func confirmSwapMfaRequest(accountId: String, swapId: String, txHash: String) async throws {
        do {
            try await bridge.callApiVoid("confirmSwapMfaRequest", accountId, swapId, txHash)
        } catch {
            apiSwapLog.error("confirmSwapMfaRequest failed: \(error, .public)")
            throw error
        }
    }

    public static func fetchSwaps(
        accountId: String,
        items: [ApiFetchSwapItem],
        existingActivities: [ApiActivity] = []
    ) async throws -> ApiFetchSwapsResult {
        try await bridge.callApi(
            "fetchSwaps",
            accountId,
            items,
            existingActivities,
            decoding: ApiFetchSwapsResult.self
        )
    }
}

// MARK: Types

public struct ApiSwapDefaultsRequest: Encodable, Equatable, Sendable {
    public var tokenIn: ApiToken?
    public var tokenOut: ApiToken?
    public var accountChains: [ApiChain]
    public var network: ApiNetwork
    public var balancesUsdByTokenId: [String: Double]

    @MainActor
    public init(accountContext: AccountContext, tokenIn: ApiToken?, tokenOut: ApiToken?) {
        self.tokenIn = tokenIn
        self.tokenOut = tokenOut
        let displayedChains = accountContext.displayedChains.map(\.0)
        accountChains = displayedChains + accountContext.orderedChains.map(\.0).filter { !displayedChains.contains($0) }
        network = accountContext.account.network
        balancesUsdByTokenId = Dictionary(uniqueKeysWithValues:
            (accountContext.walletTokensData?.allTokenBalances ?? [])
                .filter { !$0.isStaking }
                .map { ($0.tokenId, $0.toUsd ?? 0) }
        )
    }
}

public struct ApiSwapDefaults: Decodable, Sendable {
    public let tokenIn: ApiToken?
    public let tokenOut: ApiToken?

    public init(tokenIn: ApiToken?, tokenOut: ApiToken?) {
        self.tokenIn = tokenIn
        self.tokenOut = tokenOut
    }
}

public struct ApiSwapBuildResponse: Codable, Sendable {
    public let id: String?
    public var transfers: [ApiSwapTransfer]?
    public let fee: BigInt?
    public let chain: ApiChain?
    public let transaction: String?
    public let transactionRequest: ApiEvmSwapTransactionRequest?
    public let calls: [ApiEvmSwapCall]?
    public let needsBatch: Bool?
    public let error: ApiAnyDisplayError?
}

public struct ApiEvmSwapTransactionRequest: Codable, Equatable, Sendable {
    public let from: String
    public let to: String
    public let chainId: Int
    public let data: String
    public let value: String?
    public let gasPrice: String?
    public let gasLimit: String?
    public let maxFeePerGas: String?
    public let maxPriorityFeePerGas: String?
}

public struct ApiEvmSwapCall: Codable, Equatable, Sendable {
    public let to: String
    public let value: String?
    public let data: String
}

public struct ApiSwapSubmitResult: Codable, Sendable {
    public let activityId: String?
    public let swapId: String?
    public let mfaRequestHash: String?
    public let error: String?
    public let paymentLink: String?
}

extension ApiSwapSubmitResult: MfaProtectedActionResult {
    public var protectedActionError: String? { error }
}

public struct ApiSwapCexValidateAddressParams: Encodable, Sendable {
    public var tokenId: String
    public var address: String
    public var cexLabel: ApiSwapCexLabel?

    public init(tokenId: String, address: String, cexLabel: ApiSwapCexLabel? = nil) {
        self.tokenId = tokenId
        self.address = address
        self.cexLabel = cexLabel
    }
}

public struct ApiSwapCexValidateAddressResult: Decodable, Sendable {
    public var result: Bool
    public var message: String?
}

public struct ApiGaslessCexDepositOptions: Encodable, Equatable, Sendable {
    public var accountId: String
    public var amount: BigInt
    public var tokenAddress: String?

    public init(accountId: String, amount: BigInt, tokenAddress: String?) {
        self.accountId = accountId
        self.amount = amount
        self.tokenAddress = tokenAddress
    }
}

/// What the relayer takes in the sold token for a CEX deposit. The SDK adds its reserve to it in `feeCap`.
public struct ApiGaslessCexDepositEstimate: Decodable, Equatable, Sendable {
    public let status: DieselStatus
    public let amount: BigInt
    /// The fee to show and to leave under Max, and the most the relayer may take when the deposit is sent
    public let feeCap: BigInt
}

/// `error` names why the relayed deposit cannot be sent
public struct ApiGaslessCexDepositCheck: Decodable, Sendable {
    public let error: String?
}

public struct ApiSwapCexCreateTransactionResult: Decodable, Sendable {
    public var swap: ApiSwapHistoryItem
    public var activity: ApiActivity
}

public struct ApiFetchSwapsResult: Decodable, Sendable {
    public var nonExistentIds: [String]
    public var swaps: [ApiSwapActivity]
    public var patch: ApiActivitiesPatch?
}

public struct ApiFetchSwapItem: Encodable, Hashable, Sendable {
    public var id: String
    public var chain: ApiChain?

    public init(id: String, chain: ApiChain?) {
        self.id = id
        self.chain = chain
    }
}
