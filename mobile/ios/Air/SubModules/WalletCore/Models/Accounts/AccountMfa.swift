import Foundation

public struct AccountMfa: Equatable, Hashable, Sendable, Codable {
    public struct User: Equatable, Hashable, Sendable, Codable {
        public var id: String?
        public var name: String
        public var username: String?
        public var avatarUrl: String?

        public init(
            id: String? = nil,
            name: String,
            username: String? = nil,
            avatarUrl: String? = nil
        ) {
            self.id = id
            self.name = name
            self.username = username
            self.avatarUrl = avatarUrl
        }
    }

    public var address: String
    public var user: User?

    public init(address: String, user: User? = nil) {
        self.address = address
        self.user = user
    }
}


public struct ApiMfaRecoveryState: Equatable, Hashable, Sendable, Codable {
    public enum Phase: String, Sendable, Codable {
        case idle, cooldown, inProgress, readyToFinish, removed, unknown
    }
    public static let clockSkewSeconds: TimeInterval = 60

    public var phase: Phase
    public var blockedUntil: Double
    public var isStartedHere: Bool?
    public var isRunning: Bool { phase == .inProgress || phase == .readyToFinish }
    public var livePhase: Phase {
        let now = floor(Date().timeIntervalSince1970)
        if isRunning { return now >= blockedUntil + Self.clockSkewSeconds ? .readyToFinish : .inProgress }
        if phase == .idle || phase == .cooldown { return blockedUntil != 0 && blockedUntil >= now ? .cooldown : .idle }
        return phase
    }
}
