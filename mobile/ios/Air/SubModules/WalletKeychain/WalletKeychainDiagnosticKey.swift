import Foundation
import os

public enum WalletKeychainDiagnosticKey {
    private static let sdkKeys: Set<String> = [
        "accounts", "currentAccountId", "clientId", "stateVersion", "langCode", "baseCurrency", "referrer", "tonDnsCache",
        "addresses", "publicKeys", "mnemonicEncrypted",
        "agentV2DeviceIdentity", "agentV2WalletSession", "agentV2Consent", "agentConversationId", "agentMessages",
        "failedLoginAttempts", "lastFailedAttempt", "mnemonicsEncrypted", "backup_accounts", "backup_mnemonicsEncrypted",
        "operations", "dapps", "dappMethods:lastAccountId", "sseLastEventId", "sseDelivery",
        "installAttribution", "installMetadata", "attributionClaimed", "attributionChannel",
        "attributionTechnicalClaimed", "attributionOutcomeClaimed", "perpsAssets", "layerzeroSwaps",
    ]
    /// Keys the add-ons of this build keep in the SDK records
    private static let addonSdkKeys = OSAllocatedUnfairLock<Set<String>>(initialState: [])

    public static func registerAddonSdkKeys(_ keys: [String]) {
        addonSdkKeys.withLock { $0.formUnion(keys) }
    }

    private static func isSdkKey(_ key: String) -> Bool {
        sdkKeys.contains(key) || addonSdkKeys.withLock { $0.contains(key) }
    }

    private enum Category: String {
        case otherSdk = "sdk.other"
        case legacyCredential = "legacy.credential"
        case enclaveSecret = "enclave.secret"
        case enclaveStorage = "enclave.storage"
        case enclaveKey = "enclave.key"
        case other
    }

    public static func sdkLabel(for key: String) -> String {
        isSdkKey(key) ? key : Category.otherSdk.rawValue
    }

    static func label(for item: WalletKeychainItem) -> String {
        switch item.store.selector {
        case .service(WalletKeychain.sdkRecordsService):
            return sdkLabel(for: String(decoding: item.accountBytes, as: UTF8.self))
        case .server:
            return Category.legacyCredential.rawValue
        case .service(WalletKeychain.enclaveStorageService):
            // Secret records include the wallet identifier after this prefix
            return item.accountBytes.starts(with: "secret#".utf8) ? Category.enclaveSecret.rawValue : Category.enclaveStorage.rawValue
        case .service(WalletKeychain.enclaveKeysService):
            return Category.enclaveKey.rawValue
        default:
            return Category.other.rawValue
        }
    }

    static func isKnown(_ label: String) -> Bool {
        isSdkKey(label) || Category(rawValue: label) != nil
    }
}
