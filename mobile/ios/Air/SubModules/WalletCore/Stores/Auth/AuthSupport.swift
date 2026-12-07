import Dependencies
import Foundation
import LocalAuthentication
import NativeEnclave
import Security
import WalletContext

private let authSupportLog = Log("AuthSupport")

public enum AuthMethod: String, Sendable, Hashable, CaseIterable {
    case passcode
    case biometrics = "biometric"
}

public enum AuthSessionKind: Sendable {
    /// Spent by the operation that asked for it, moments later, so a grant left unspent lapses.
    case oneShot

    /// Counted like `oneShot`, but carried through screens the user paces and spent at their end.
    /// No deadline fits a person's pace, so it lives until it is spent or the app locks.
    case userPacedFlow

    /// Granted for a span rather than for a count.
    case reusable

    var isLong: Bool {
        self == .reusable
    }

    /// How long a counted grant may sit unspent before it is swept; `Int64.max` is no deadline.
    var shortSessionLifetimeMs: Int64 {
        switch self {
        case .userPacedFlow: .max
        case .oneShot, .reusable: EnclaveManager.defaultShortSessionLifetimeMs
        }
    }
}

public struct AuthStatus: Sendable {
    public let requiresAuthorization: Bool
    public let configuredMethods: Set<AuthMethod>
    public let authorizableMethods: Set<AuthMethod>
    public let configurableMethods: Set<AuthMethod>

    public init(
        requiresAuthorization: Bool,
        configuredMethods: Set<AuthMethod>,
        authorizableMethods: Set<AuthMethod>,
        configurableMethods: Set<AuthMethod>
    ) {
        self.requiresAuthorization = requiresAuthorization
        self.configuredMethods = configuredMethods
        self.authorizableMethods = authorizableMethods
        self.configurableMethods = configurableMethods
    }
}

public protocol AuthSupportProtocol {
    static var status: AuthStatus { get }
    static var isBiometricRecoveryRequired: Bool { get }
    static var shouldOfferBiometricRecovery: Bool { get }
    static func rememberedToken() async -> EnclaveToken?
    static func invalidateSessions() async
    static func setPasscode(_ passcode: String, sessionKind: AuthSessionKind) async throws -> EnclaveToken
    static func changePasscode(to newPasscode: String, using authorizationToken: EnclaveToken) async throws
    static func enableBiometrics(using authorizationToken: EnclaveToken, sessionKind: AuthSessionKind) async throws -> EnclaveToken
    static func disableBiometrics(using authorizationToken: EnclaveToken) async throws
    static func recoverBiometrics(using authorizationToken: EnclaveToken, shouldEnable: Bool) async throws
    static func authorizeWithPasscode(
        _ passcode: String,
        sessionKind: AuthSessionKind,
        extraUsages: Int
    ) async throws -> EnclaveToken?
    static func authorizeWithBiometrics(
        sessionKind: AuthSessionKind,
        extraUsages: Int
    ) async throws -> EnclaveToken?
    static var accountsSupportAppLock: Bool { get }
    static var hasPendingMultichainUpgrade: Bool { get }
    static var cooldownRemaining: TimeInterval? { get }
}

public extension AuthSupportProtocol {
    static func authorizeWithPasscode(
        _ passcode: String,
        sessionKind: AuthSessionKind
    ) async throws -> EnclaveToken? {
        try await authorizeWithPasscode(passcode, sessionKind: sessionKind, extraUsages: 0)
    }

    static func authorizeWithBiometrics(sessionKind: AuthSessionKind) async throws -> EnclaveToken? {
        try await authorizeWithBiometrics(sessionKind: sessionKind, extraUsages: 0)
    }
}

@MainActor public var AuthSupport: AuthSupportProtocol.Type = AuthSupportImpl.self

public struct AuthCooldownError: Error {
    public var waitFor: TimeInterval
}

public enum AuthSupportError: LocalizedError {
    case authAlreadyConfigured
    /// The key that opens the passcode credential is gone, so no passcode can unlock this device's wallets
    case walletDataMissing

    public var errorDescription: String? {
        switch self {
        case .authAlreadyConfigured:
            return lang("Authentication is already configured")
        case .walletDataMissing:
            return lang("$enclave_data_missing_title")
        }
    }
}

public enum AuthSupportBiometricsError: LocalizedError {
    case canceled
    case userDeniedBiometrics
    case notAvailable
    case passcodeRequired

    public var errorDescription: String? {
        switch self {
        case .canceled:
            return lang("Canceled by the user")
        case .userDeniedBiometrics:
            return lang("To use this feature, first enable biometrics in your phone settings.")
        case .notAvailable:
            return lang("Biometric authentication not available.")
        case .passcodeRequired:
            return lang("$biometric_recovery_passcode")
        }
    }
}

final class AuthSupportImpl: AuthSupportProtocol {
    private struct BiometricRecoveryState {
        var isRequired = false
        var isOfferDeclined = false
    }

    private static let biometricRecovery = UnfairLock(initialState: BiometricRecoveryState())

    static var isBiometricRecoveryRequired: Bool {
        biometricRecovery.withLock { $0.isRequired }
    }

    static var shouldOfferBiometricRecovery: Bool {
        biometricRecovery.withLock { $0.isRequired && !$0.isOfferDeclined }
    }

    static var shouldRememberAuthentication: Bool {
        @Dependency(\.settingsStore) var settingsStore
        return settingsStore.isAutoConfirmEnabled
    }

    static func rememberedToken() async -> EnclaveToken? {
        guard shouldRememberAuthentication else { return nil }
        let session = await EnclaveManager.shared.rememberedSession()
        guard shouldRememberAuthentication else { return nil }
        return session?.token
    }

    static func invalidateSessions() async {
        await EnclaveManager.shared.invalidateSessions()
    }

    static var status: AuthStatus {
        let configuredMethods = configuredMethods()
        let requiresAuthorization = accountsSupportAppLock
        let biometricsAvailable = isBiometricsAvailable()

        var authorizableMethods = Set<AuthMethod>()
        if configuredMethods.contains(.passcode) {
            authorizableMethods.insert(.passcode)
        }
        if configuredMethods.contains(.biometrics), biometricsAvailable, !isBiometricRecoveryRequired {
            authorizableMethods.insert(.biometrics)
        }

        var configurableMethods = Set<AuthMethod>()
        if !configuredMethods.contains(.passcode) {
            configurableMethods.insert(.passcode)
        }
        if configuredMethods.contains(.passcode),
           !configuredMethods.contains(.biometrics),
           biometricsAvailable {
            configurableMethods.insert(.biometrics)
        }

        return AuthStatus(
            requiresAuthorization: requiresAuthorization,
            configuredMethods: configuredMethods,
            authorizableMethods: authorizableMethods,
            configurableMethods: configurableMethods
        )
    }

    static var accountsSupportAppLock: Bool {
        // Account eligibility does not require probing keychain or biometric availability.
        AccountStore.accountsById.values.any { $0.type.isStoredEncrypted }
    }

    static var hasPendingMultichainUpgrade: Bool {
        MultichainAccountUpgradeDetector.needsSDKPreparation(
            nativeAccountsById: AccountStore.accountsById,
            storedAccountsJSON: KeychainHelper.getStorage(key: "accounts")
        )
    }

    static var cooldownRemaining: TimeInterval? {
        let waitFor = cooldownForNumberOfFailedAttempts(failedLoginAttempts) - Date.now.timeIntervalSince(lastFailedAttempt)
        return waitFor > 0 ? waitFor : nil
    }

    static var failedLoginAttempts: Int {
        get {
            let (_, s) = KeychainStorageProvider.get(key: "failedLoginAttempts")
            if let s, let count = Int(s) {
                return count
            }
            return 0
        }
        set {
            _ = KeychainStorageProvider.set(key: "failedLoginAttempts", value: String(newValue))
        }
    }

    static var lastFailedAttempt: Date {
        get {
            let (_, s) = KeychainStorageProvider.get(key: "lastFailedAttempt")
            if let s, let ts = Double(s) {
                return Date(timeIntervalSince1970: ts)
            }
            return .distantPast
        }
        set {
            _ = KeychainStorageProvider.set(key: "lastFailedAttempt", value: String(newValue.timeIntervalSince1970))
        }
    }

    static func setPasscode(_ passcode: String, sessionKind: AuthSessionKind) async throws -> EnclaveToken {
        try validatePasscodeSetup(
            hasEncryptedAccounts: accountsSupportAppLock,
            loadStoredAccounts: { try KeychainHelper.loadAccounts() }
        )
        let session = try await setupAuth(
            authType: .passcode,
            passcode: passcode,
            shortSessionLifetimeMs: sessionKind.shortSessionLifetimeMs
        )
        biometricRecovery.withLock { $0 = BiometricRecoveryState() }
        failedLoginAttempts = 0
        lastFailedAttempt = .distantPast
        AuthSupportLegacy.clearBiometricArtifacts()
        return session.token
    }

    static func validatePasscodeSetup(
        hasEncryptedAccounts: Bool,
        loadStoredAccounts: () throws -> [String: [String: Any]]?
    ) throws {
        guard !hasEncryptedAccounts else {
            throw AuthSupportError.authAlreadyConfigured
        }
        // A missing in-memory account list is insufficient: preserve persisted
        // wallets, unknown account formats, and keychain read failures.
        let storedAccounts = try loadStoredAccounts() ?? [:]
        guard storedAccounts.values.allSatisfy({ account in
            // Keychain accounts use SDK types, not the native AccountType schema.
            let type = account["type"] as? String
            return (type == "view" || type == "ledger") && account["mnemonicEncrypted"] == nil
        }) else {
            throw AuthSupportError.authAlreadyConfigured
        }
    }

    static func changePasscode(to newPasscode: String, using authorizationToken: EnclaveToken) async throws {
        _ = try await migrateAuth(
            currentToken: authorizationToken,
            newAuthType: .passcode,
            passcode: newPasscode,
            shouldReplace: false,
            sessionKind: .oneShot
        )
    }

    static func enableBiometrics(using authorizationToken: EnclaveToken, sessionKind: AuthSessionKind) async throws -> EnclaveToken {
        do {
            let session = try await migrateAuth(
                currentToken: authorizationToken,
                newAuthType: .biometric,
                passcode: nil,
                shouldReplace: false,
                sessionKind: sessionKind
            )
            AuthSupportLegacy.clearBiometricArtifacts()
            biometricRecovery.withLock { $0 = BiometricRecoveryState() }
            return session.token
        } catch EnclaveError.biometricAuthenticationCanceled {
            throw AuthSupportBiometricsError.canceled
        } catch EnclaveError.biometricPermissionDenied {
            throw AuthSupportBiometricsError.userDeniedBiometrics
        } catch EnclaveError.biometricNotAvailable {
            throw AuthSupportBiometricsError.notAvailable
        }
    }

    static func disableBiometrics(using authorizationToken: EnclaveToken) async throws {
        try await EnclaveManager.shared.ensureValidSession(
            token: authorizationToken,
            consumeIfNeeded: true
        )
        await EnclaveManager.shared.removeAuth(authType: .biometric)
        biometricRecovery.withLock { $0 = BiometricRecoveryState() }
        AuthSupportLegacy.clearBiometricArtifacts()
    }

    static func recoverBiometrics(using authorizationToken: EnclaveToken, shouldEnable: Bool) async throws {
        do {
            try await EnclaveManager.shared.recoverBiometrics(currentToken: authorizationToken, shouldEnable: shouldEnable)
        } catch EnclaveError.biometricAuthenticationCanceled {
            declineBiometricRecoveryOffer()
            throw AuthSupportBiometricsError.canceled
        } catch EnclaveError.invalidSessionToken, EnclaveError.sessionExpired, EnclaveError.passcodeRequired,
                EnclaveError.enclaveNotConfigured {
            throw AuthSupportBiometricsError.passcodeRequired
        } catch {
            declineBiometricRecoveryOffer()
            authSupportLog.error("biometric recovery failed: \(error, .public)")
            throw error
        }
        guard shouldEnable else {
            declineBiometricRecoveryOffer()
            return
        }
        biometricRecovery.withLock { $0 = BiometricRecoveryState() }
        AuthSupportLegacy.clearBiometricArtifacts()
    }

    private static func declineBiometricRecoveryOffer() {
        biometricRecovery.withLock { $0.isOfferDeclined = true }
    }

    static func clearAllAuth() async {
        biometricRecovery.withLock { $0 = BiometricRecoveryState() }
        failedLoginAttempts = 0
        lastFailedAttempt = .distantPast
        await EnclaveManager.shared.reset()
        AuthSupportLegacy.clearBiometricArtifacts()
    }

    static func authorizeWithPasscode(
        _ passcode: String,
        sessionKind: AuthSessionKind,
        extraUsages: Int
    ) async throws -> EnclaveToken? {
        do {
            if let waitFor = cooldownRemaining {
                throw AuthCooldownError(waitFor: waitFor)
            }
            if failedLoginAttempts >= 5 {
                try await Task.sleep(for: .seconds(3))
            }
            let upgradeAccountIds = await pendingMultichainUpgradeAccountIds()
            let enclaveToken = try await authorizeWithEnclave(
                passcode: passcode,
                sessionKind: sessionKind,
                usageCount: 1 + extraUsages + upgradeAccountIds.count
            )
            if let enclaveToken {
                failedLoginAttempts = 0
                lastFailedAttempt = .distantPast
                await AuthSupportLegacy.retryCleanupAfterCommittedMigration()
                startMultichainUpgradeIfNeeded(
                    enclaveToken: enclaveToken,
                    accountIds: upgradeAccountIds
                )
            } else {
                failedLoginAttempts += 1
                lastFailedAttempt = .now

                let waitFor = cooldownForNumberOfFailedAttempts(failedLoginAttempts)
                if waitFor > 0 {
                    throw AuthCooldownError(waitFor: waitFor)
                }
            }
            return enclaveToken
        } catch {
            throw error
        }
    }

    static func authorizeWithBiometrics(
        sessionKind: AuthSessionKind,
        extraUsages: Int
    ) async throws -> EnclaveToken? {
        guard !isBiometricRecoveryRequired else {
            throw EnclaveError.biometricKeyInvalidated
        }
        do {
            return try await authorizeWithConfiguredBiometrics(sessionKind: sessionKind, extraUsages: extraUsages)
        } catch EnclaveError.biometricKeyInvalidated {
            biometricRecovery.withLock { $0 = BiometricRecoveryState(isRequired: true) }
            authSupportLog.error("biometric key is unavailable; wallet passcode is required")
            throw EnclaveError.biometricKeyInvalidated
        } catch EnclaveError.biometricAuthenticationCanceled {
            throw AuthSupportBiometricsError.canceled
        } catch {
            authSupportLog.error("biometric authorization failed: \(error, .public)")
            throw error
        }
    }

    private static func authorizeWithConfiguredBiometrics(
        sessionKind: AuthSessionKind,
        extraUsages: Int
    ) async throws -> EnclaveToken? {
        let upgradeAccountIds = await pendingMultichainUpgradeAccountIds()
        let usageCount = 1 + extraUsages + upgradeAccountIds.count
        let enclaveToken: EnclaveToken?

        if AuthSupportLegacy.hasLegacyBiometrics {
            enclaveToken = try await AuthSupportLegacy.authorizeWithBiometrics(
                sessionKind: sessionKind,
                usageCount: usageCount
            )
        } else {
            enclaveToken = try await authorizeEnclave(
                authType: .biometric,
                sessionKind: sessionKind,
                usageCount: usageCount,
                passcode: nil
            )
        }

        if let enclaveToken {
            await AuthSupportLegacy.retryCleanupAfterCommittedMigration()
            startMultichainUpgradeIfNeeded(
                enclaveToken: enclaveToken,
                accountIds: upgradeAccountIds
            )
        }
        return enclaveToken
    }

    private static func setupAuth(
        authType: AuthType,
        passcode: String?,
        shortSessionLifetimeMs: Int64
    ) async throws -> SessionResult {
        do {
            return try await EnclaveManager.shared.setupAuth(
                authType: authType,
                passcode: passcode,
                shortSessionLifetimeMs: shortSessionLifetimeMs,
                replacingOrphanedAuth: true
            )
        } catch EnclaveError.authAlreadyConfigured {
            // EnclaveError text is not localized; surface the localized equivalent
            throw AuthSupportError.authAlreadyConfigured
        }
    }

    private static func migrateAuth(
        currentToken: EnclaveToken,
        newAuthType: AuthType,
        passcode: String?,
        shouldReplace: Bool,
        sessionKind: AuthSessionKind
    ) async throws -> SessionResult {
        try await EnclaveManager.shared.migrateAuth(
            currentToken: currentToken,
            newAuthType: newAuthType,
            passcode: passcode,
            shouldReplace: shouldReplace,
            shortSessionLifetimeMs: sessionKind.shortSessionLifetimeMs
        )
    }

    private static func authorizeWithEnclave(
        passcode: String,
        sessionKind: AuthSessionKind,
        usageCount: Int
    ) async throws -> EnclaveToken? {
        try await surfaceMissingWalletData {
            if AuthSupportLegacy.needsMigration() {
                return try await AuthSupportLegacy.authorizeWithPasscode(
                    passcode,
                    sessionKind: sessionKind,
                    usageCount: usageCount
                )
            }

            return try await authorizeEnclave(
                authType: .passcode,
                sessionKind: sessionKind,
                usageCount: usageCount,
                passcode: passcode
            )
        }
    }

    /// The enclave reports a missing data key as `errSecItemNotFound`. It is neither a wrong passcode nor a
    /// temporary keychain failure, so the unlock screen explains it and offers to remove the wallets.
    static func surfaceMissingWalletData(
        _ authorize: () async throws -> EnclaveToken?
    ) async throws -> EnclaveToken? {
        do {
            return try await authorize()
        } catch EnclaveError.keychainError(errSecItemNotFound) {
            throw AuthSupportError.walletDataMissing
        }
    }

    private static func authorizeEnclave(
        authType: AuthType,
        sessionKind: AuthSessionKind,
        usageCount: Int,
        passcode: String?
    ) async throws -> EnclaveToken? {
        let session = try await EnclaveManager.shared.authorize(
            authType: authType,
            isLong: sessionKind.isLong,
            usageCount: usageCount,
            shortSessionLifetimeMs: sessionKind.shortSessionLifetimeMs,
            remember: shouldRememberAuthentication,
            passcode: passcode
        )
        return session?.token
    }

    private static func pendingMultichainUpgradeAccountIds() async -> [String] {
        guard hasPendingMultichainUpgrade else {
            return []
        }

        do {
            try await Api.repairInvalidBip39TonAuthTokens()
            let accountIds = AccountStore.accountsById.values
                .filter { $0.type.isStoredEncrypted }
                .map(\.id)
            return try await Api.getMultichainUpgradeCandidateIds(accountIds: accountIds)
        } catch {
            authSupportLog.error("Failed to prepare multichain account upgrade: \(error, .public)")
            return []
        }
    }

    private static func startMultichainUpgradeIfNeeded(
        enclaveToken: EnclaveToken,
        accountIds: [String]
    ) {
        guard !accountIds.isEmpty else {
            return
        }

        Task {
            do {
                try await Api.upgradeMultichainAccounts(enclaveToken: enclaveToken, accountIds: accountIds)
                authSupportLog.info("Upgraded \(accountIds.count, .public) multichain accounts")
            } catch {
                authSupportLog.error("Failed to upgrade multichain accounts: \(error, .public)")
            }
        }
    }

    private static func configuredMethods() -> Set<AuthMethod> {
        let nativeMethods = Set(EnclaveManager.configuredAuthTypes().map(authMethod))
        if !nativeMethods.isEmpty {
            return nativeMethods
        }

        return AuthSupportLegacy.configuredMethodsIfNoNativeAuth()
    }

    private static func isBiometricsAvailable() -> Bool {
        var error: NSError?
        return LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
    }

    private static func authMethod(_ authType: AuthType) -> AuthMethod {
        switch authType {
        case .passcode:
            .passcode
        case .biometric:
            .biometrics
        }
    }

    private static func cooldownForNumberOfFailedAttempts(_ attempts: Int) -> TimeInterval {
        switch attempts {
        case ...4:
            0
        case 5:
            60
        case 6:
            300
        case 7:
            900
        default:
            3600
        }
    }
}
