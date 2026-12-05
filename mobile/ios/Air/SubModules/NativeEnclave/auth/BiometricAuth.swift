import CryptoKit
import Foundation
import LocalAuthentication

final class BiometricAuth: EnclaveAuth {
    private let storage: EnclaveStorage
    private let authReason = "Use biometrics to authorize this action"

    init(storage: EnclaveStorage) {
        self.storage = storage
    }

    func setup(masterKey: SymmetricKey, passcode: String?) async throws {
        _ = passcode

        let context = try await Self.authenticateForSetup()
        try setup(masterKey: masterKey, context: context)
    }

    @MainActor
    static func authenticateForSetup() async throws -> sending LAContext {
        try await BiometricAuthenticator.authenticate(reason: "Use biometrics to protect your wallet")
    }

    func setup(masterKey: SymmetricKey, context: LAContext) throws {
        try Self.setup(
            masterKey: masterKey,
            loadBiometricKey: { try HardwareKeyManager.loadBiometricKeyForSetup(context: context) },
            storeBiometricMasterKey: storage.storeBiometricMasterKey
        )
        HardwareKeyManager.finishBiometricKeyMove(context: context)
    }

    func authorize(passcode: String?) async throws -> SymmetricKey {
        _ = passcode

        guard let encrypted = storage.loadBiometricMasterKey() else {
            throw EnclaveError.biometricNotConfigured
        }
        let context = try await BiometricAuthenticator.authenticate(reason: authReason)
        return try Self.authorize(
            encrypted: encrypted,
            loadBiometricKey: { try HardwareKeyManager.loadBiometricKey(context: context) },
            finishBiometricKeyMove: { HardwareKeyManager.finishBiometricKeyMove(context: context) }
        )
    }

    func destroy() async {
        HardwareKeyManager.deleteBiometricKey()
        storage.removeBiometricMasterKey()
    }

    static func setup(
        masterKey: SymmetricKey,
        loadBiometricKey: () throws -> SymmetricKey,
        storeBiometricMasterKey: (String) throws -> Void
    ) throws {
        let biometricKey = try loadBiometricKey()
        let encrypted = try masterKey.withUnsafeBytes { try AesGcm.encrypt($0, key: biometricKey) }
        try storeBiometricMasterKey(encrypted)
    }

    static func authorize(
        encrypted: String,
        loadBiometricKey: () throws -> SymmetricKey,
        finishBiometricKeyMove: () -> Void = {}
    ) throws -> SymmetricKey {
        // A copy of the key in another group fails decryption too, and only this context can see both
        defer { finishBiometricKeyMove() }
        let biometricKey = try loadBiometricKey()
        do {
            var masterKeyBytes = try AesGcm.decrypt(encrypted, key: biometricKey)
            return SymmetricKey(consuming: &masterKeyBytes)
        } catch {
            throw EnclaveError.biometricKeyInvalidated
        }
    }
}

enum BiometricAuthenticator {
    @MainActor
    static func authenticate(reason: String) async throws(EnclaveError) -> sending LAContext {
        let context = LAContext()

        var canEvaluateError: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &canEvaluateError) else {
            throw EnclaveError.biometricNotAvailable
        }

        do {
            let success = try await context.evaluatePolicy(
                .deviceOwnerAuthenticationWithBiometrics,
                localizedReason: reason
            )
            if !success {
                throw EnclaveError.biometricAuthenticationFailed("Biometric authentication failed")
            }
            return context
        } catch let error as LAError {
            throw mapAuthenticationError(error)
        } catch {
            throw EnclaveError.biometricAuthenticationFailed(error.localizedDescription)
        }
    }

    static func mapAuthenticationError(_ error: LAError) -> EnclaveError {
        switch error.code {
        // "Enter Password" in the system prompt chooses the wallet passcode the caller already offers
        case .userCancel, .systemCancel, .appCancel, .userFallback:
            .biometricAuthenticationCanceled
        case .biometryNotAvailable:
            .biometricPermissionDenied
        default:
            .biometricAuthenticationFailed(error.localizedDescription)
        }
    }
}
