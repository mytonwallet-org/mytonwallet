
import WalletContext
import WalletCoreTypes


extension ApiUpdate {
    public struct InitialActivities: Equatable, Hashable, Codable, Sendable {
        public var type = "initialActivities"
        public var accountId: String
        public var chain: ApiChain?
        public var mainActivities: [ApiActivity]
        public var mainHistoryHasMore: Bool?
        public var byTokenId: [String: [ApiActivity]]

        private enum CodingKeys: String, CodingKey {
            case type, accountId, chain, mainActivities, mainHistoryHasMore, byTokenId
        }
    }
}

extension ApiUpdate.InitialActivities {
    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        type = try container.decode(String.self, forKey: .type)
        accountId = try container.decode(String.self, forKey: .accountId)
        chain = try container.decodeIfPresent(ApiChain.self, forKey: .chain)
        mainActivities = try container.decodeActivities(forKey: .mainActivities)
        mainHistoryHasMore = try container.decodeIfPresent(Bool.self, forKey: .mainHistoryHasMore)
        byTokenId = try container.decodeActivitiesByTokenId(forKey: .byTokenId)
    }
}
