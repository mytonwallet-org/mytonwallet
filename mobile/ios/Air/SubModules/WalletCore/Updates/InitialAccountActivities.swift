
import WalletContext
import WalletCoreTypes

extension ApiUpdate {
    /// The snapshot of a backend-transport subscription: one page of the main history, merged by the backend for all
    /// the wallets of the account. It is also the pending list of every chain.
    public struct InitialAccountActivities: Equatable, Hashable, Codable, Sendable {
        public var type = "initialAccountActivities"
        public var accountId: String
        public var activities: [ApiActivity]
        public var hasMore: Bool
        /// The chains the page covers, given when the transport serves only some chains of the account: the wallet
        /// reads the others itself, and the page concerns these chains alone
        public var chains: [ApiChain]?

        private enum CodingKeys: String, CodingKey {
            case type, accountId, activities, hasMore, chains
        }
    }
}

extension ApiUpdate.InitialAccountActivities {
    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        type = try container.decode(String.self, forKey: .type)
        accountId = try container.decode(String.self, forKey: .accountId)
        activities = try container.decodeActivities(forKey: .activities)
        hasMore = try container.decode(Bool.self, forKey: .hasMore)
        chains = try container.decodeIfPresent([ApiChain].self, forKey: .chains)
    }
}
