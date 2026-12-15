import Foundation

public struct ApiPreparedReserveKeyRegistration: Decodable, Equatable, Sendable {
    public let address: String
    public let boc: String
    public let bodyHash: String
}

public struct ApiReserveKeyPublication: Codable, Equatable, Hashable, Sendable {
    public let address: String
    public let bodyHash: String
    public var txHash: String?
    /// Unix time in milliseconds of the transfer that carries the record, the unit Classic and Android write
    public var submittedAt: Double?

    public init(address: String, bodyHash: String, txHash: String? = nil, submittedAt: Double? = nil) {
        self.address = address
        self.bodyHash = bodyHash
        self.txHash = txHash
        self.submittedAt = submittedAt
    }

    public var submissionDate: Date? {
        submittedAt.map { Date(timeIntervalSince1970: $0 / 1000) }
    }
}

extension Api {
    public static func prepareReserveKeyRegistration(
        accountId: String,
        enclaveToken: EnclaveToken
    ) async throws -> ApiPreparedReserveKeyRegistration {
        try await bridge.callApi(
            "prepareReserveKeyRegistration",
            accountId,
            enclaveToken,
            decoding: ApiPreparedReserveKeyRegistration.self
        )
    }

    /// The cost of publishing the record, estimated without reading a secret
    public static func checkReserveKeyRegistrationDraft(accountId: String) async throws -> ApiCheckTransactionDraftResult {
        try await bridge.callApi(
            "checkReserveKeyRegistrationDraft",
            accountId,
            decoding: ApiCheckTransactionDraftResult.self
        )
    }

    /// Whether the account has a recovery phrase to derive the record from; no secret is read
    public static func checkReserveKeySupport(accountId: String) async throws -> Bool {
        try await bridge.callApi("checkReserveKeySupport", accountId, decoding: Bool.self)
    }

    /// Whether the wallet has published any record; its keys are not checked against the phrase
    public static func hasReserveKeyRecord(accountId: String) async throws -> Bool {
        try await bridge.callApi("hasReserveKeyRecord", accountId, decoding: Bool.self)
    }

    /// Returns nil while the record is not on chain; throws when the lookup itself failed
    public static func findReserveKeyPublication(
        accountId: String,
        bodyHash: String,
        isAwaitedByUser: Bool = false
    ) async throws -> ApiReserveKeyPublication? {
        let result = try await bridge.callApi(
            "findReserveKeyPublication",
            accountId,
            bodyHash,
            isAwaitedByUser,
            decoding: ReserveKeyPublicationLookup.self
        )
        return result.publication
    }
}

private struct ReserveKeyPublicationLookup: Decodable {
    let publication: ApiReserveKeyPublication?

    init(from decoder: Decoder) throws {
        // The SDK answers `false` for "not published"
        if (try? decoder.singleValueContainer().decode(Bool.self)) != nil {
            publication = nil
        } else {
            publication = try ApiReserveKeyPublication(from: decoder)
        }
    }
}
