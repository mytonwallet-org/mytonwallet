//
//  UpdateConfig.swift
//  WalletCore
//
//  Created by nikstar on 11.08.2025.
//

import Foundation
import WalletContext

extension ApiUpdate {

    public struct UpdateConfig: Equatable, Hashable, Codable, Sendable {
        public enum SeasonalTheme: String, Equatable, Hashable, Codable, Sendable, CaseIterable {
            case newYear = "newYear"
            case valentine = "valentine"
        }

        public var type = "updateConfig"
        public var isLimited: Bool?
        public var isSwapAndOnRampLimited: Bool?
        public var isCopyStorageEnabled: Bool?
        public var isFuturesEnabled: Bool?
        public var isAgentSupportEnabled: Bool?
        /// The entry points that open in-app support, as the SDK resolves them from the backend config
        public var agentSupportEntryPoints: [String]?
        public var supportAccountsCount: Int?
        public var countryCode: String?
        public var isAppUpdateRequired: Bool?
        public var seasonalTheme: SeasonalTheme?
        public var allowedOnOffRampCurrencies: [String]?
        public var restrictedFeatures: [String]?
        public var perpsRegionAccess: PerpsRegionAccess?
        /// Whether the SDK loads the account data through the backend transport, which it does until this says `false`
        public var isTransportEnabled: Bool?
        /// The flags add-ons declared in `addonFlagKeys`. Never encoded: like the Futures flag, they come from the backend
        /// each launch and never from the cache.
        public var addonFlags: [String: Bool] = [:]

        public static let addonFlagKeys = AddonHooks<String>()

        private enum CodingKeys: String, CodingKey {
            case type
            case isLimited
            case isSwapAndOnRampLimited
            case isCopyStorageEnabled
            case isFuturesEnabled
            case isAgentSupportEnabled
            case agentSupportEntryPoints
            case supportAccountsCount
            case countryCode
            case isAppUpdateRequired
            case seasonalTheme
            case allowedOnOffRampCurrencies
            case restrictedFeatures
            case perpsRegionAccess
            case isTransportEnabled
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            type = try container.decodeIfPresent(String.self, forKey: .type) ?? "updateConfig"
            isLimited = try container.decodeIfPresent(Bool.self, forKey: .isLimited)
            isSwapAndOnRampLimited = try? container.decodeIfPresent(Bool.self, forKey: .isSwapAndOnRampLimited)
            isCopyStorageEnabled = try container.decodeIfPresent(Bool.self, forKey: .isCopyStorageEnabled)
            isFuturesEnabled = try? container.decodeIfPresent(Bool.self, forKey: .isFuturesEnabled)
            isAgentSupportEnabled = try? container.decodeIfPresent(Bool.self, forKey: .isAgentSupportEnabled)
            agentSupportEntryPoints = try? container.decodeIfPresent([String].self, forKey: .agentSupportEntryPoints)
            supportAccountsCount = try container.decodeIfPresent(Int.self, forKey: .supportAccountsCount)
            countryCode = try container.decodeIfPresent(String.self, forKey: .countryCode)
            isAppUpdateRequired = try container.decodeIfPresent(Bool.self, forKey: .isAppUpdateRequired)
            seasonalTheme = try? container.decodeIfPresent(SeasonalTheme.self, forKey: .seasonalTheme)
            // A malformed value must read as an absent field: on iOS that is the fail-closed branch.
            allowedOnOffRampCurrencies = try? container.decodeIfPresent([String].self, forKey: .allowedOnOffRampCurrencies)
            // A malformed list reads as absent, which leaves the decision to the older limit flags.
            restrictedFeatures = try? container.decodeIfPresent([String].self, forKey: .restrictedFeatures)
            // The backend refuses what a region doesn't allow, so a value this build can't read only loses the explanation
            perpsRegionAccess = try? container.decodeIfPresent(PerpsRegionAccess.self, forKey: .perpsRegionAccess)
            isTransportEnabled = try? container.decodeIfPresent(Bool.self, forKey: .isTransportEnabled)
            let others = try decoder.container(keyedBy: AnyCodingKey.self)
            for key in Self.addonFlagKeys.all.map(AnyCodingKey.init(stringValue:)) {
                if let flag = try? others.decodeIfPresent(Bool.self, forKey: key) { addonFlags[key.stringValue] = flag }
            }
        }

        private struct AnyCodingKey: CodingKey {
            var stringValue: String
            var intValue: Int? { nil }
            init(stringValue: String) { self.stringValue = stringValue }
            init?(intValue: Int) { nil }
        }
    }
}

/// What Futures allows in the user's region. A backend that sends nothing refuses nothing.
public enum PerpsRegionAccess: String, Equatable, Hashable, Codable, Sendable, CaseIterable {
    case available
    /// Closing and reducing positions and withdrawing
    case closeOnly = "close_only"
    /// Withdrawing only
    case restricted

    public func allows(_ scope: PerpsOperationScope) -> Bool {
        switch (self, scope) {
        case (.available, _), (_, .withdrawal), (.closeOnly, .close): true
        case (.closeOnly, .entry), (.restricted, .entry), (.restricted, .close): false
        }
    }

    /// The code the backend refuses an operation with, which is also the key of what the region leaves
    public var refusalCode: String? {
        switch self {
        case .available: nil
        case .closeOnly: "PerpsRegionCloseOnly"
        case .restricted: "PerpsRegionRestricted"
        }
    }

    /// What the region leaves, said where an operation it refuses would start
    public var notice: String? { refusalCode.map { lang($0) } }
}

/// What a Futures operation does to the account's exposure and funds
public enum PerpsOperationScope: Equatable, Sendable {
    /// An open, an increase, a leverage change or a deposit
    case entry
    /// A close or a reduction
    case close
    case withdrawal

    /// The scope of an operation or quote `kind`
    public init(kind: String?) {
        self = kind == "close" || kind == "reduce" ? .close : .entry
    }
}

/// The places that open in-app support where the backend config lists them, and support in Telegram elsewhere
public enum AgentSupportEntryPoint: String, Sendable {
    case settings, agentChatMenu, agentStarterHint, agentChatListHint, agentChatListHeadset
}

extension ApiUpdate.UpdateConfig {
    /// In-app support opens from one entry point at least
    public var isAgentSupportAvailable: Bool {
        agentSupportEntryPoints.map { !$0.isEmpty } ?? (isAgentSupportEnabled == true)
    }

    /// In-app support opens from `entryPoint`; a config from before the list opens it from all or none
    public func isAgentSupportEnabled(at entryPoint: AgentSupportEntryPoint) -> Bool {
        agentSupportEntryPoints.map { $0.contains(entryPoint.rawValue) } ?? (isAgentSupportEnabled == true)
    }
}
