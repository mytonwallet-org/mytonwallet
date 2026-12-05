import CryptoKit
import Foundation
import LocalAuthentication
import Security
import WalletKeychain

enum HardwareKeyManager {
    private static let dataKeyAlias = "mtw_enclave_data"
    private static let biometricKeyAlias = WalletKeychain.biometricKeyAccount

    static func encrypt(_ plaintext: String) throws -> String {
        let key = try getOrCreateDataKey()
        return try AesGcm.encrypt(Data(plaintext.utf8), key: key)
    }

    static func decrypt(_ encrypted: String) throws -> String {
        // A key created here could not open anything, and would replace the one a later read might find.
        guard let key = try KeychainStore.getKey(account: dataKeyAlias) else {
            throw EnclaveError.keychainError(errSecItemNotFound)
        }
        let data = try AesGcm.decrypt(encrypted, key: key)
        guard let string = String(data: data, encoding: .utf8) else {
            throw EnclaveError.malformedEncryptedPayload
        }
        return string
    }

    static func ensureBiometricKey() throws {
        var random = try KeyDerivation.generateKeyBytes()
        defer { random.erase() }
        try KeychainStore.addBiometricDataIfMissing(random, account: biometricKeyAlias)
    }

    static func loadBiometricKey(context: LAContext) throws -> SymmetricKey {
        try loadBiometricKey { try KeychainStore.getKey(account: biometricKeyAlias, context: context) }
    }

    static func loadBiometricKey(loadKey: () throws -> SymmetricKey?) throws -> SymmetricKey {
        do {
            guard let key = try loadKey() else {
                throw EnclaveError.biometricKeyInvalidated
            }
            return key
        } catch EnclaveError.keychainError(errSecAuthFailed) {
            throw EnclaveError.biometricKeyInvalidated
        }
    }

    static func loadBiometricKeyForSetup(context: LAContext) throws -> SymmetricKey {
        try loadBiometricKeyForSetup(
            ensureKey: ensureBiometricKey,
            loadKey: { try loadBiometricKey(context: context) },
            deleteKey: { try KeychainStore.removeChecked(account: biometricKeyAlias) }
        )
    }

    static func loadBiometricKeyForSetup(
        ensureKey: () throws -> Void,
        loadKey: () throws -> SymmetricKey,
        deleteKey: () throws -> Void
    ) throws -> SymmetricKey {
        try ensureKey()
        do {
            return try loadKey()
        } catch EnclaveError.biometricKeyInvalidated {
            try deleteKey()
            try ensureKey()
            return try loadKey()
        }
    }

    /// Moves a biometric key still outside the wallet access group, using a completed authorization's context.
    static func finishBiometricKeyMove(context: LAContext) {
        WalletKeychainMigration.finishBiometricKeyMove(context: context)
    }

    static func deleteDataKey() {
        KeychainStore.remove(account: dataKeyAlias)
    }

    static func deleteBiometricKey() {
        KeychainStore.remove(account: biometricKeyAlias)
    }

    private static func getOrCreateDataKey() throws -> SymmetricKey {
        if let key = try KeychainStore.getKey(account: dataKeyAlias) {
            return key
        }

        var keyData = try KeyDerivation.generateKeyBytes()
        defer { keyData.erase() }
        try KeychainStore.setData(keyData, account: dataKeyAlias)
        return SymmetricKey(data: keyData)
    }
}

private enum KeychainStore {
    private static let service = WalletKeychain.enclaveKeysService

    static func setData(_ data: Data, account: String) throws {
        let status = WalletKeychain.upsert(
            [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: account,
            ],
            attributes: [
                kSecValueData as String: data,
                kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlocked,
            ]
        )
        guard status == errSecSuccess else {
            throw EnclaveError.keychainError(status)
        }
    }

    static func addBiometricDataIfMissing(_ data: Data, account: String) throws {
        // A duplicate is detected per group, so a key not yet moved has to be looked for in every group.
        // A second key would silently replace the one that wraps the biometric master key.
        let silentContext = LAContext()
        silentContext.interactionNotAllowed = true
        let existingStatus = WalletKeychain.copyMatching([
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnAttributes as String: true,
            kSecUseAuthenticationContext as String: silentContext,
        ]).status
        if existingStatus == errSecSuccess || WalletKeychain.isAuthenticationRefusal(existingStatus) {
            return
        }
        guard existingStatus == errSecItemNotFound else {
            throw EnclaveError.keychainError(existingStatus)
        }

        var cfError: Unmanaged<CFError>?
        guard let accessControl = SecAccessControlCreateWithFlags(
            nil,
            kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
            .biometryCurrentSet,
            &cfError
        ) else {
            throw EnclaveError.biometricNotAvailable
        }

        let addQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecValueData as String: data,
            kSecAttrAccessControl as String: accessControl,
        ]

        let addStatus = WalletKeychain.add(addQuery)
        if addStatus == errSecDuplicateItem {
            return
        }

        guard addStatus == errSecSuccess else {
            throw EnclaveError.keychainError(addStatus)
        }
    }

    /// The Keychain returns the key in an immutable buffer of its own, which no wipe can reach, so the
    /// key is copied straight out of it while the result is alive rather than through a `Data`.
    static func getKey(account: String, context: LAContext? = nil) throws -> SymmetricKey? {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]

        if let context {
            query[kSecUseAuthenticationContext as String] = context
        }

        let (status, item) = WalletKeychain.copyMatching(query)

        if status == errSecItemNotFound {
            return nil
        }
        guard status == errSecSuccess else {
            throw EnclaveError.keychainError(status)
        }

        guard let item, CFGetTypeID(item) == CFDataGetTypeID() else {
            return nil
        }
        let bytes = unsafeDowncast(item, to: CFData.self)
        return withExtendedLifetime(bytes) {
            SymmetricKey(data: UnsafeRawBufferPointer(start: CFDataGetBytePtr(bytes), count: CFDataGetLength(bytes)))
        }
    }

    static func remove(account: String) {
        try? removeChecked(account: account)
    }

    static func removeChecked(account: String) throws {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let status = WalletKeychain.delete(query)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw EnclaveError.keychainError(status)
        }
    }
}
