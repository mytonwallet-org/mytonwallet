import Foundation
import Security

/// Access to the Keychain items that hold wallet data.
///
/// Wallet items live in a dedicated App Group access group, which stays reachable after the app moves to
/// another Apple team. Only the main app is entitled to it; widgets and notification extensions are not.
///
/// Items may still sit in another group until `WalletKeychainMigration` moves them, so reads check the
/// destination first, writes target it, and deletes cover every group the app can access.
public enum WalletKeychain {
    public static let sdkRecordsService = "cap_sec"
    public static let enclaveStorageService = "org.mytonwallet.native-enclave.storage"
    public static let enclaveKeysService = "org.mytonwallet.native-enclave"
    public static let biometricKeyAccount = "mtw_enclave_biometric"

    /// `nil` for targets that hold no wallet records. They keep the default access group.
    public static let accessGroup = accessGroup(forBundleIdentifier: Bundle.main.bundleIdentifier)

    private static let mutationLock = NSRecursiveLock()

    static func accessGroup(forBundleIdentifier bundleIdentifier: String?) -> String? {
        switch bundleIdentifier {
        case "org.mytonwallet.app": "group.org.mytonwallet.app.keychain"
        case "org.mytonwallet.app.preview": "group.org.mytonwallet.app.preview.keychain"
        case "io.gramwallet.app": "group.io.gramwallet.app.keychain"
        case "org.mytonwallet.KeychainTestHost": "group.org.mytonwallet.keychain-tests"
        default: nil
        }
    }

    /// Whether a status is the Keychain declining an item that needs authentication. A device declines even
    /// to read attributes of such an item, and it can only decline an item that exists: a query naming one
    /// item learns from this status that the item is there.
    public static func isAuthenticationRefusal(_ status: OSStatus) -> Bool {
        status == errSecInteractionNotAllowed || status == errSecAuthFailed
    }

    /// Serializes mutations with the migration. Reads need no lock: checking the destination and then every
    /// group finds an item on either side of a move.
    public static func withMutationLock<T>(_ body: () throws -> T) rethrows -> T {
        mutationLock.lock()
        defer { mutationLock.unlock() }
        return try body()
    }

    /// An unscoped search can prefer another group's copy over the destination's, so the destination goes first.
    public static func copyMatching(
        _ query: [String: Any],
        accessGroup: String? = WalletKeychain.accessGroup
    ) -> (status: OSStatus, result: CFTypeRef?) {
        if let accessGroup {
            let scopedResult = search(scoped(query, to: accessGroup))
            guard scopedResult.status == errSecItemNotFound else {
                return scopedResult
            }
        }
        return search(query)
    }

    public static func add(
        _ attributes: [String: Any],
        accessGroup: String? = WalletKeychain.accessGroup
    ) -> OSStatus {
        withMutationLock {
            SecItemAdd(scoped(attributes, to: accessGroup) as CFDictionary, nil)
        }
    }

    public static func update(
        _ query: [String: Any],
        attributes: [String: Any],
        accessGroup: String? = WalletKeychain.accessGroup
    ) -> OSStatus {
        withMutationLock {
            SecItemUpdate(scoped(query, to: accessGroup) as CFDictionary, attributes as CFDictionary)
        }
    }

    /// Writes to the destination. A copy that exists only in another group moves in place with the write.
    /// A copy that coexists with a destination item is a recorded conflict and stays untouched. When the
    /// destination holds another item in the record's place, the copy outside takes the write where it is.
    public static func upsert(
        _ identity: [String: Any],
        attributes: [String: Any],
        accessGroup: String? = WalletKeychain.accessGroup
    ) -> OSStatus {
        withMutationLock {
            let updateStatus = SecItemUpdate(
                scoped(identity, to: accessGroup) as CFDictionary,
                attributes as CFDictionary
            )
            guard updateStatus == errSecItemNotFound else {
                return updateStatus
            }
            if let accessGroup {
                let moveStatus = SecItemUpdate(
                    identity as CFDictionary,
                    scoped(attributes, to: accessGroup) as CFDictionary
                )
                if moveStatus == errSecDuplicateItem {
                    // The destination item did not match the identity, so reads keep finding the copy outside
                    return SecItemUpdate(identity as CFDictionary, attributes as CFDictionary)
                }
                guard moveStatus == errSecItemNotFound else {
                    return moveStatus
                }
            }
            let item = identity.merging(attributes) { _, new in new }
            return SecItemAdd(scoped(item, to: accessGroup) as CFDictionary, nil)
        }
    }

    /// Removes matches from every accessible group, so a stale copy cannot bring a removed record back.
    public static func delete(_ query: [String: Any]) -> OSStatus {
        withMutationLock {
            SecItemDelete(query as CFDictionary)
        }
    }

    private static func search(_ query: [String: Any]) -> (status: OSStatus, result: CFTypeRef?) {
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        return (status, result)
    }

    private static func scoped(_ query: [String: Any], to accessGroup: String?) -> [String: Any] {
        guard let accessGroup else {
            return query
        }
        var scopedQuery = query
        scopedQuery[kSecAttrAccessGroup as String] = accessGroup
        return scopedQuery
    }
}
