import Foundation
import WalletContext

/// A multi-step operation the SDK records, so the app can show it after a restart and resume it from the step that stopped
public struct ApiOperation: Decodable, Sendable, Identifiable, Equatable {
    public enum State: String, Decodable, Sendable {
        case running
        /// Waiting for something outside the app, such as a deposit to arrive
        case waiting
        /// The next step signs, so resuming needs a fresh authorization
        case needsAuthorization
        /// Stopped; `error` says why
        case needsAttention
        case completed
        /// Stopped before anything was spent
        case failed
        case cancelled
        case unknown

        public init(from decoder: Decoder) throws {
            self = State(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
        }
    }

    public struct Step: Decodable, Sendable, Equatable {
        public var id: String
        /// `pending`, `running`, `done` or `failed`
        public var state: String
    }

    public struct Failure: Decodable, Sendable, Equatable {
        public var code: String
        public var message: String
    }

    /// A Futures order or withdrawal that moves funds between the wallet and the Futures balance
    public struct PerpsOrder: Codable, Sendable, Equatable {
        public struct Deposit: Codable, Sendable, Equatable {
            /// The wallet's ID of the token that left the wallet
            public var tokenId: String
            public var symbol: String
            /// In units of the token
            public var amount: String
            public var txHash: String?
        }

        public struct Result: Codable, Sendable, Equatable {
            public var orderId: Int?
            public var filledSize: String?
            public var averagePrice: String?
        }

        /// `open`, `increase`, `reduce`, `close`, `leverage`, or `withdraw` for a withdrawal of the balance
        public var kind: String
        public var assetId: String
        /// `long` or `short`
        public var side: String?
        public var leverage: Int?
        /// USDC the order puts in the position, or that the review expects to reach the wallet
        public var amount: String
        public var deposit: Deposit?
        /// USDC sent to the wallet
        public var withdrawalAmount: String?
        /// The collateral in USDC a `reduce` asked to take out of the position
        public var withdrawalRequestedAmount: String?
        public var result: Result?
    }

    public var id: String
    public var kind: String
    public var accountId: String
    public var state: State
    public var steps: [Step]
    public var createdAt: Int64
    public var updatedAt: Int64
    public var error: Failure?
    public var order: PerpsOrder?
    /// The fields add-ons declared in `addonFieldDecoders`, decoded once into their own types
    public var addonFields: [String: AddonField] = [:]

    public static let addonFieldDecoders = AddonHooks<AddonFieldDecoder>()

    private enum CodingKeys: String, CodingKey, CaseIterable {
        case id, kind, accountId, state, steps, createdAt, updatedAt, error, order
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        kind = try container.decode(String.self, forKey: .kind)
        accountId = try container.decode(String.self, forKey: .accountId)
        state = try container.decode(State.self, forKey: .state)
        steps = try container.decode([Step].self, forKey: .steps)
        createdAt = try container.decode(Int64.self, forKey: .createdAt)
        updatedAt = try container.decode(Int64.self, forKey: .updatedAt)
        error = try container.decodeIfPresent(Failure.self, forKey: .error)
        order = try container.decodeIfPresent(PerpsOrder.self, forKey: .order)
        let others = try decoder.container(keyedBy: AnyCodingKey.self)
        for field in Self.addonFieldDecoders.all {
            if let value = try field.decode(others) { addonFields[field.key] = value }
        }
    }

    public func addonField<T>(_ key: String, as type: T.Type) -> T? {
        addonFields[key]?.value as? T
    }

    public struct AddonField: Sendable, Equatable {
        public let value: any Sendable
        public let encode: @Sendable (Encoder) throws -> Void
        private let isEqual: @Sendable (any Sendable) -> Bool

        init<T: Codable & Sendable & Equatable>(_ value: T) {
            self.value = value
            self.encode = { try value.encode(to: $0) }
            self.isEqual = { ($0 as? T) == value }
        }

        public static func == (lhs: Self, rhs: Self) -> Bool {
            lhs.isEqual(rhs.value)
        }
    }

    public struct AddonFieldDecoder: Sendable {
        public let key: String
        fileprivate let decode: @Sendable (KeyedDecodingContainer<AnyCodingKey>) throws -> AddonField?

        public init<T: Codable & Sendable & Equatable>(_ key: String, as type: T.Type) {
            self.key = key
            self.decode = { try $0.decodeIfPresent(T.self, forKey: AnyCodingKey(stringValue: key)).map(AddonField.init) }
        }
    }

    fileprivate struct AnyCodingKey: CodingKey {
        var stringValue: String
        var intValue: Int? { nil }
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }

    public var isFinished: Bool { state == .completed || state == .failed || state == .cancelled }

    /// The app continues it on its own until a step needs to sign
    public var canContinueUnattended: Bool { state == .running || state == .waiting }

    public func stepState(_ id: String) -> String? {
        steps.first { $0.id == id }?.state
    }

    /// The transfer from the wallet that pays an operation an add-on started
    public var addonDeposit: (any ApiOperationAddonDeposit)? {
        addonFields.values.lazy.compactMap { $0.value as? any ApiOperationAddonDeposit }.first
    }

    /// The hash of the transfer that left the wallet for the operation, which the transfer's activity carries
    public var depositHash: String? {
        if let activityId = addonDeposit?.activityId { return getParsedTxId(id: activityId).hash }
        return order?.deposit?.txHash
    }
}

/// An add-on's operation field that names the transfer from the wallet its operation starts with
public protocol ApiOperationAddonDeposit {
    /// The wallet's ID of the token that leaves the wallet
    var tokenId: String { get }
    var activityId: String? { get }
}

extension ApiUpdate {
    public struct UpdateOperations: Decodable, Sendable {
        public let accountId: String
        public let operations: [ApiOperation]
    }
}

extension Api {
    public static func operationsGetAll(accountId: String) async throws -> [ApiOperation] {
        try await bridge.callApi("operationsGetAll", accountId, decoding: [ApiOperation].self)
    }

    /// Returns at once; progress arrives through `updateOperations`
    public static func operationsResume(id: String, enclaveToken: EnclaveToken?) async throws -> ApiOperation {
        try await bridge.callApi("operationsResume", id, enclaveToken, decoding: ApiOperation.self)
    }

    public static func operationsDismiss(id: String) async throws {
        try await bridge.callApiVoid("operationsDismiss", id)
    }
}
