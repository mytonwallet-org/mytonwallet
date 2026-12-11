
import Foundation
import WebKit
import WalletContext
import WalletCoreTypes

extension Api {
    
    public static func fetchPastActivities(accountId: String, limit: Int, tokenId: String?, toTimestamp: Int64?) async throws -> ApiActivitySliceResult {
        try await bridge.callApi("fetchPastActivities", accountId, limit, tokenId, toTimestamp, decoding: ApiActivitySliceResult.self)
    }
    
    public static func decryptComment(accountId: String, activity: ApiTransactionActivity, enclaveToken: EnclaveToken?) async throws -> String {
        return try await bridge.callApi("decryptComment", accountId, activity, enclaveToken, decoding: String.self)
    }

    /// - Important: call through ActivityStore
    internal static func fetchActivityDetails(accountId: String, activity: ApiActivity) async throws -> ApiActivity {
        try await bridge.callApi("fetchActivityDetails", accountId, activity, decoding: ApiActivity.self)
    }

    public static func reconcileActivityUpdate(
        accountId: String,
        previousActivities: [ApiActivity],
        confirmedActivities: [ApiActivity],
        pendingActivities: [ApiActivity]?,
        contextActivities: [ApiActivity]? = nil,
        chain: ApiChain? = nil
    ) async throws -> ApiReconcileActivityUpdateResult {
        try await bridge.callApi(
            "reconcileActivityUpdate",
            accountId,
            previousActivities,
            confirmedActivities,
            pendingActivities,
            ApiReconcileActivityUpdateOptions(contextActivities: contextActivities, chain: chain),
            decoding: ApiReconcileActivityUpdateResult.self
        )
    }
    
    /// Names the pending rows of the backend the app still holds that an `initialAccountActivities` update did not
    /// carry: its swaps (`::backend-swap`) and perps operations (`::backend-perps`). The backend transport answers
    /// with `newActivities` updates of those rows as they are now, and the SDK with one that ends as expired a held
    /// exchange the backend has deleted. One call names 100 rows at most, and the backend refuses more.
    internal static func refreshHeldActivities(accountId: String, activities: [ApiActivity]) async throws {
        try await bridge.callApiVoid("refreshHeldActivities", accountId, activities)
    }

    public static func fetchTransactionById(chain: ApiChain, network: ApiNetwork, txId: String, walletAddress: String) async throws -> [ApiActivity] {
        let options = ApiFetchTransactionByIdOptions(chain: chain, network: network, walletAddress: walletAddress, txId: txId)
        return try await bridge.callApi("fetchTransactionById", options, decoding: [ApiActivity].self)
    }

    public static func fetchTransactionById(chain: ApiChain, network: ApiNetwork, txHash: String, walletAddress: String) async throws -> [ApiActivity] {
        let options = ApiFetchTransactionByIdOptions(chain: chain, network: network, walletAddress: walletAddress, txHash: txHash)
        return try await bridge.callApi("fetchTransactionById", options, decoding: [ApiActivity].self)
    }
}

private struct ApiFetchTransactionByIdOptions: Encodable {
    var chain: ApiChain
    var network: ApiNetwork
    var walletAddress: String
    var txId: String?
    var txHash: String?
}

struct ApiReconcileActivityUpdateOptions: Encodable {
    var contextActivities: [ApiActivity]?
    /// The chain a `newActivities` update names, which tells the SDK who sent it when it brings no activity
    var chain: ApiChain?
}

public struct ApiActivitySliceResult: Codable, Sendable {
    public let activities: [ApiActivity]
    public let hasMore: Bool
}

public struct ApiReconcileActivityUpdateResult: Decodable, Sendable {
    public var confirmedActivities: [ApiActivity]
    public var pendingActivities: [ApiActivity]?
    public var patch: ApiActivitiesPatch
}

public struct ApiActivitiesPatch: Decodable, Sendable {
    public var accountId: String
    public var upsert: [ApiActivity]
    public var removeIds: [String]
    public var replacedIds: [String: String]?
}
