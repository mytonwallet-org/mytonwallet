
import WalletContext

extension ApiUpdate {
    public struct NewLocalActivities: Equatable, Hashable, Sendable, Codable {
        public var type = "newLocalActivities"
        public var accountId: String
        public var activities: [ApiActivity]

        private enum CodingKeys: String, CodingKey {
            case type, accountId, activities
        }
    }
}

extension ApiUpdate.NewLocalActivities {
    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        type = try container.decode(String.self, forKey: .type)
        accountId = try container.decode(String.self, forKey: .accountId)
        activities = try container.decodeActivities(forKey: .activities)
    }
}
