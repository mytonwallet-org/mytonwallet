import CryptoKit
import Foundation

public actor EnclaveManager {
    public static let shared = EnclaveManager()

    /// The lifetime a caller gets when it says nothing about how long its grant may sit unspent.
    public static let defaultShortSessionLifetimeMs = SessionManager.defaultShortSessionLifetimeMs

    public static func configuredAuthTypes() -> Set<AuthType> {
        let storage = EnclaveStorage()
        guard let version = try? storage.loadVersion(), version == EnclaveStorage.currentVersion else {
            return []
        }

        var authTypes = Set<AuthType>()

        if (try? storage.loadPasscodeCredential()) != nil {
            authTypes.insert(.passcode)
        }
        if storage.loadBiometricMasterKey() != nil {
            authTypes.insert(.biometric)
        }

        return authTypes
    }

    public static func isLegacyMigrationAllowed() -> Bool {
        do {
            return try EnclaveStorage().loadVersion() == nil
        } catch {
            return false
        }
    }

    private let storage = EnclaveStorage()
    private let sessionManager = SessionManager()
    private lazy var auths: [AuthType: any EnclaveAuth] = [
        .passcode: PasscodeAuth(storage: storage),
        .biometric: BiometricAuth(storage: storage),
    ]

    private init() {}

    /// Replacement is reserved for setup after the caller verifies that no local
    /// software wallets remain. It also clears secrets orphaned by device restore.
    /// The lifetime is required rather than defaulted: the grant this mints is never spent by the
    /// call that asked for it, it continues into whatever the caller does next, so there is no
    /// lifetime that is right unless the caller says which one.
    public func setupAuth(
        authType: AuthType,
        passcode: String?,
        shortSessionLifetimeMs: Int64,
        replacingOrphanedAuth: Bool = false
    ) async throws -> SessionResult {
        try ensureStorageCanBeInitialized(replacingOrphanedAuth: replacingOrphanedAuth)
        try await resetForInitialization()
        let masterKey = SymmetricKey(size: .bits256)

        guard let auth = auths[authType] else {
            throw EnclaveError.unknownAuthType(authType.rawValue)
        }

        do {
            try await auth.setup(masterKey: masterKey, passcode: passcode)
            let session = try await sessionManager.createSession(
                authType: authType,
                isLong: false,
                shortSessionLifetimeMs: shortSessionLifetimeMs,
                masterKey: masterKey
            )
            try storage.storeCurrentVersion()
            return session
        } catch {
            try await resetForInitialization()
            throw error
        }
    }

    public func authorize(
        authType: AuthType,
        isLong: Bool,
        usageCount: Int = 1,
        shortSessionLifetimeMs: Int64 = EnclaveManager.defaultShortSessionLifetimeMs,
        remember: Bool = false,
        passcode: String?
    ) async throws -> SessionResult? {
        try requireCurrentStorageVersion()

        guard let auth = auths[authType] else {
            throw EnclaveError.unknownAuthType(authType.rawValue)
        }

        let revision = await sessionManager.revision
        do {
            let masterKey = try await auth.authorize(passcode: passcode)
            return try await sessionManager.createSession(
                authType: authType,
                isLong: isLong,
                usageCount: usageCount,
                shortSessionLifetimeMs: shortSessionLifetimeMs,
                remember: remember,
                expectedRevision: revision,
                masterKey: masterKey
            )
        } catch EnclaveError.invalidSessionToken where authType == .passcode {
            return nil
        }
    }

    public func migrateAuth(
        currentToken: EnclaveToken,
        newAuthType: AuthType,
        passcode: String?,
        shouldReplace: Bool,
        isLong: Bool = false,
        usageCount: Int = 1,
        shortSessionLifetimeMs: Int64 = EnclaveManager.defaultShortSessionLifetimeMs,
        remember: Bool = false
    ) async throws -> SessionResult {
        try requireCurrentStorageVersion()

        let masterKey = try await sessionManager.validateSessionAndGetMasterKey(
            token: currentToken,
            invalidateShortSession: false
        )
        guard let currentAuthType = AuthType.from(token: currentToken) else {
            throw EnclaveError.invalidCurrentToken
        }

        guard let newAuth = auths[newAuthType] else {
            throw EnclaveError.unknownAuthType(newAuthType.rawValue)
        }

        try await newAuth.setup(masterKey: masterKey, passcode: passcode)
        await sessionManager.invalidateShortSession(token: currentToken)

        if shouldReplace && currentAuthType != newAuthType, let currentAuth = auths[currentAuthType] {
            await currentAuth.destroy()
        }
        await sessionManager.invalidateLongSessions()

        return try await sessionManager.createSession(
            authType: newAuthType,
            isLong: isLong,
            usageCount: usageCount,
            shortSessionLifetimeMs: shortSessionLifetimeMs,
            remember: remember,
            masterKey: masterKey
        )
    }

    public func removeAuth(authType: AuthType) async {
        guard let auth = auths[authType] else {
            return
        }
        await auth.destroy()
        await sessionManager.invalidateLongSessions()
    }

    public func recoverBiometrics(currentToken: EnclaveToken, shouldEnable: Bool) async throws {
        try requireCurrentStorageVersion()
        try await sessionManager.consumeBiometricRecoveryUsage(token: currentToken)
        guard shouldEnable else { return }
        do {
            let context = try await BiometricAuth.authenticateForSetup()
            let masterKey = try await sessionManager.validateSessionAndGetMasterKey(
                token: currentToken,
                invalidateShortSession: false
            )
            try BiometricAuth(storage: storage).setup(masterKey: masterKey, context: context)
            await sessionManager.invalidateLongSessions(except: currentToken)
        } catch {
            _ = try await sessionManager.validateSessionAndGetMasterKey(
                token: currentToken,
                invalidateShortSession: false
            )
            throw error
        }
    }

    public func rememberedSession() async -> SessionResult? {
        await sessionManager.rememberedSession()
    }

    public func invalidateRememberedSessions() async {
        await sessionManager.invalidateRememberedSessions()
    }

    public func invalidateSessions() async {
        await sessionManager.clearAll()
    }

    public func ensureValidSession(token: EnclaveToken, consumeIfNeeded: Bool) async throws {
        _ = try await sessionManager.validateSessionAndGetMasterKey(
            token: token,
            invalidateShortSession: consumeIfNeeded
        )
    }

    public func importSecret(id: String, secret: String, token: EnclaveToken) async throws {
        try requireCurrentStorageVersion()

        let masterKey = try await sessionManager.validateSessionAndGetMasterKey(
            token: token,
            invalidateShortSession: true
        )
        let encrypted = try encryptForStorage(Data(secret.utf8), masterKey: masterKey)
        try storage.storeSecret(id: id, encrypted: encrypted)
    }

    public func exportSecret(id: String, token: EnclaveToken) async throws -> String {
        try requireCurrentStorageVersion()

        let masterKey = try await sessionManager.validateSessionAndGetMasterKey(
            token: token,
            invalidateShortSession: true
        )
        let stored = try storage.loadSecret(id: id)
        let decrypted = try decryptFromStorage(stored, masterKey: masterKey)
        guard let secret = String(data: decrypted, encoding: .utf8) else {
            throw EnclaveError.malformedEncryptedPayload
        }
        return secret
    }

    public func duplicateSecret(fromId: String, toId: String) throws {
        try requireCurrentStorageVersion()
        try storage.copySecret(fromId: fromId, toId: toId)
    }

    public func removeSecret(id: String) {
        storage.removeSecret(id: id)
    }

    public func existingSecretIds(in accountIds: Set<String>) throws -> Set<String> {
        try requireCurrentStorageVersion()
        return try Set(
            accountIds.filter { try storage.containsSecret(id: $0) }
        )
    }

    // Deliberately ignores the storage version: answers whether anything is
    // sealed in storage at all, so callers can tell live auth from a leftover
    // of a setup that never stored a secret.
    public func hasStoredSecrets() throws -> Bool {
        try storage.hasAnySecret()
    }

    public func sign(id: String, data: String, token: EnclaveToken) async throws {
        try requireCurrentStorageVersion()

        _ = data
        _ = try await sessionManager.validateSessionAndGetMasterKey(
            token: token,
            invalidateShortSession: true
        )

        if try !storage.containsSecret(id: id) {
            throw EnclaveError.secretNotFound(id)
        }
    }

    public func reset() async {
        await sessionManager.clearAll()
        for auth in auths.values {
            await auth.destroy()
        }
        storage.clear()
    }

    public func migrateSecrets(
        secrets: [(id: String, secret: String)],
        requiredSecretIds: Set<String>,
        authType: AuthType,
        passcode: String?,
        isLong: Bool
    ) async throws -> SessionResult {
        let secretIds = Set(secrets.map(\.id))
        guard secretIds.count == secrets.count,
              requiredSecretIds.isSubset(of: secretIds) else {
            throw EnclaveError.malformedEncryptedPayload
        }
        try ensureStorageCanBeInitialized()
        try await resetForInitialization()

        do {
            let masterKey = SymmetricKey(size: .bits256)
            guard let auth = auths[authType] else {
                throw EnclaveError.unknownAuthType(authType.rawValue)
            }

            var encryptedPairs: [(id: String, encrypted: String)] = []
            encryptedPairs.reserveCapacity(secrets.count)

            for entry in secrets {
                let encrypted = try encryptForStorage(Data(entry.secret.utf8), masterKey: masterKey)
                encryptedPairs.append((id: entry.id, encrypted: encrypted))
            }

            try await auth.setup(masterKey: masterKey, passcode: passcode)
            try storage.storeSecretsBatch(encryptedPairs)
            let session = try await sessionManager.createSession(
                authType: authType,
                isLong: isLong,
                masterKey: masterKey
            )
            try storage.storeCurrentVersion()
            return session
        } catch {
            try await resetForInitialization()
            throw error
        }
    }

    private func resetForInitialization() async throws {
        await sessionManager.clearAll()
        for auth in auths.values {
            await auth.destroy()
        }
        try storage.clearChecked()
    }

    private func ensureStorageCanBeInitialized(replacingOrphanedAuth: Bool = false) throws {
        guard let version = try storage.loadVersion() else {
            return
        }
        if version == EnclaveStorage.currentVersion {
            if replacingOrphanedAuth { return }
            throw EnclaveError.authAlreadyConfigured
        }
        throw EnclaveError.unsupportedEnclaveVersion(String(version))
    }

    private func requireCurrentStorageVersion() throws {
        guard let version = try storage.loadVersion() else {
            throw EnclaveError.enclaveNotConfigured
        }
        guard version == EnclaveStorage.currentVersion else {
            throw EnclaveError.unsupportedEnclaveVersion(String(version))
        }
    }

    private func encryptForStorage(_ data: Data, masterKey: SymmetricKey) throws -> String {
        let encrypted = try AesGcm.encrypt(data, key: masterKey)
        return try HardwareKeyManager.encrypt(encrypted)
    }

    private func decryptFromStorage(_ stored: String, masterKey: SymmetricKey) throws -> Data {
        let encrypted = try HardwareKeyManager.decrypt(stored)
        return try AesGcm.decrypt(encrypted, key: masterKey)
    }
}
