
import Foundation
import Security
import WalletKeychain

private let log = Log("KeychainStorageProvider")

public enum KeychainStorageProviderError: LocalizedError {
    case keychain(OSStatus)
    case invalidUTF8
    case invalidValue

    public var errorDescription: String? {
        switch self {
        case let .keychain(status):
            "Keychain error: \(status)"
        case .invalidUTF8:
            "Keychain value is not valid UTF-8"
        case .invalidValue:
            "Keychain value could not be encoded"
        }
    }
}

public protocol IKeychainStorageProvider: Sendable {
    func set(key: String, value: String) -> Bool
    func get(key: String) -> (Bool, String?)
    func remove(key: String) -> Bool
    func keys() -> [String]
    func listKeys() throws -> [String]
    func load(key: String) throws -> String?
    func store(key: String, value: String) throws
    func removeOrThrow(key: String) throws
}

public let KeychainStorageProvider: IKeychainStorageProvider = {
    #if DEBUG
    if E2EFileKeychain.isEnabled {
        return FileBackedKeychainStorageProvider()
    }
    #endif
    return CapacitorKeychainStorageProvider()
}()

public final class CapacitorKeychainStorageProvider: IKeychainStorageProvider, Sendable {

    private let serviceName: String
    private let accessGroup: String?

    public convenience init() {
        self.init(serviceName: WalletKeychain.sdkRecordsService)
    }

    init(serviceName: String, accessGroup: String? = WalletKeychain.accessGroup) {
        self.serviceName = serviceName
        self.accessGroup = accessGroup
    }

    public func migrateToTransferableProtection() throws {
        // Change attributes in place in every group, including records that are never rewritten or not moved yet.
        // Keep iCloud synchronization disabled; this only enables device restore.
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: serviceName,
            kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let attributes: [String: Any] = [
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
        ]
        let status = WalletKeychain.update(query, attributes: attributes, accessGroup: nil)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw KeychainStorageProviderError.keychain(status)
        }
    }

    public func set(key: String, value: String) -> Bool {
        do {
            try store(key: key, value: value)
            return true
        } catch {
            log.error("failed to save to keychain key=\(key, .public): \(error, .public)")
            return false
        }
    }

    public func get(key: String) -> (Bool, String?) {
        do {
            guard let data = try loadData(key: key) else {
                return (false, nil)
            }
            return (true, String(data: data, encoding: .utf8) ?? "")
        } catch {
            log.error("failed to read from keychain key=\(key, .public): \(error, .public)")
            return (false, nil)
        }
    }

    public func keys() -> [String] {
        do {
            return try listKeys()
        } catch {
            log.error("failed to list keychain keys: \(error, .public)")
            return []
        }
    }

    public func listKeys() throws -> [String] {
        // Every group, so that keys not moved yet are listed beside the moved ones
        let (status, result) = WalletKeychain.copyMatching([
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: serviceName,
            kSecReturnAttributes as String: true,
            kSecMatchLimit as String: kSecMatchLimitAll,
        ], accessGroup: nil)
        if status == errSecItemNotFound {
            return []
        }
        guard status == errSecSuccess else {
            throw KeychainStorageProviderError.keychain(status)
        }
        let keys = (result as? [[String: Any]] ?? []).compactMap { item -> String? in
            (item[kSecAttrAccount as String] as? Data).flatMap { String(data: $0, encoding: .utf8) }
        }
        return Array(Set(keys))
    }

    public func remove(key: String) -> Bool {
        log.info("remove key=\(key, .public)")
        return WalletKeychain.delete(query(key: key)) == errSecSuccess
    }

    public func load(key: String) throws -> String? {
        guard let data = try loadData(key: key) else {
            return nil
        }
        guard let value = String(data: data, encoding: .utf8) else {
            throw KeychainStorageProviderError.invalidUTF8
        }
        return value
    }

    public func store(key: String, value: String) throws {
        guard let data = value.data(using: .utf8) else {
            throw KeychainStorageProviderError.invalidValue
        }
        let status = WalletKeychain.upsert(
            query(key: key),
            attributes: [
                kSecValueData as String: data,
                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
            ],
            accessGroup: accessGroup
        )
        guard status == errSecSuccess else {
            throw KeychainStorageProviderError.keychain(status)
        }
    }

    public func removeOrThrow(key: String) throws {
        let status = WalletKeychain.delete(query(key: key))
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw KeychainStorageProviderError.keychain(status)
        }
    }

    private func loadData(key: String) throws -> Data? {
        var readQuery = query(key: key)
        readQuery[kSecMatchLimit as String] = kSecMatchLimitOne
        readQuery[kSecReturnData as String] = kCFBooleanTrue
        let (status, result) = WalletKeychain.copyMatching(readQuery, accessGroup: accessGroup)
        if status == errSecItemNotFound {
            return nil
        }
        guard status == errSecSuccess, let data = result as? Data else {
            throw KeychainStorageProviderError.keychain(status)
        }
        return data
    }

    private func query(key: String) -> [String: Any] {
        let encodedKey = Data(key.utf8)
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: serviceName,
            kSecAttrGeneric as String: encodedKey,
            kSecAttrAccount as String: encodedKey,
            kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
        ]
    }
}
