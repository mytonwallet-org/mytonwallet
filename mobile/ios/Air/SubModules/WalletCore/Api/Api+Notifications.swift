import Foundation
import WebKit
import WalletContext
import WalletCoreTypes

extension Api {
    
    public static func subscribeNotifications(props: ApiSubscribeNotificationsProps) async throws -> ApiSubscribeNotificationsResult {
        try await bridge.callApi("subscribeNotifications", props, decoding: ApiSubscribeNotificationsResult.self)
    }

    public static func setNewsNotifications(props: ApiSetNewsNotificationsProps) async throws -> ApiSetNewsNotificationsResult {
        try await bridge.callApi("setNewsNotifications", props, decoding: ApiSetNewsNotificationsResult.self)
    }

    public static func unsubscribeNotifications(props: ApiUnsubscribeNotificationsProps) async throws -> Any? {
        try await bridge.callApiRaw("unsubscribeNotifications", props)
    }
}


// MARK: - Types

public struct ApiNotificationAddress: Encodable, Sendable {
    public let title: String?
    public let address: String
    public let chain: ApiChain

    public init(title: String? = nil, address: String, chain: ApiChain) {
        self.title = title
        self.address = address
        self.chain = chain
    }
}

public struct ApiSubscribeNotificationsProps: Encodable, Sendable {
    public let userToken: String
    public let platform: NativePlatform
    public let langCode: String
    public let addresses: [ApiNotificationAddress]
    public let replaceAll: Bool

    public init(userToken: String, platform: NativePlatform, langCode: String, addresses: [ApiNotificationAddress], replaceAll: Bool = false) {
        self.replaceAll = replaceAll
        self.userToken = userToken
        self.platform = platform
        self.langCode = langCode
        self.addresses = addresses
    }
}

public struct ApiSubscribeNotificationsResult: Decodable, Sendable {
    public let ok: Bool
    public let addressKeys: [String: ApiNotificationsAccountValue]
}


public enum NativePlatform: String, Equatable, Hashable, Codable, Sendable {
    case ios = "ios"
    case android = "android"
}

public struct ApiUnsubscribeNotificationsProps: Encodable, Sendable {
    public let userToken: String
    public let addresses: [ApiNotificationAddress]

    public init(userToken: String, addresses: [ApiNotificationAddress]) {
        self.userToken = userToken
        self.addresses = addresses
    }
}

public struct ApiSetNewsNotificationsProps: Encodable, Sendable {
    public let mode: AgentNewsNotificationSettings.Mode
    public let userToken: String
    public let platform: NativePlatform
    public let langCode: String
    public let digestHour: Int
    public let digestMinute: Int
    public let timeZone: String

    public init(
        mode: AgentNewsNotificationSettings.Mode,
        userToken: String,
        platform: NativePlatform,
        langCode: String,
        digestHour: Int,
        digestMinute: Int,
        timeZone: String
    ) {
        self.mode = mode
        self.userToken = userToken
        self.platform = platform
        self.langCode = langCode
        self.digestHour = digestHour
        self.digestMinute = digestMinute
        self.timeZone = timeZone
    }
}

public struct ApiSetNewsNotificationsResult: Decodable, Sendable {
    public let ok: Bool
}
