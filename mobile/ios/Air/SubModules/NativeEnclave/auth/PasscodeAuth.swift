import CryptoKit
import Foundation

final class PasscodeAuth: EnclaveAuth {
    private let storage: EnclaveStorage

    init(storage: EnclaveStorage) {
        self.storage = storage
    }

    func setup(masterKey: SymmetricKey, passcode: String?) async throws {
        guard let passcode else {
            throw EnclaveError.passcodeRequired
        }

        let salt = try KeyDerivation.generateSalt()
        let kek = try KeyDerivation.derivePasscodeKey(passcode: passcode, salt: salt)
        let kekEncrypted = try masterKey.withUnsafeBytes { try AesGcm.encrypt($0, key: kek) }
        let hwEncrypted = try HardwareKeyManager.encrypt(kekEncrypted)

        try storage.storePasscodeCredential(
            PasscodeCredential(
                salt: salt,
                wrappedMasterKey: hwEncrypted
            )
        )
    }

    func authorize(passcode: String?) async throws -> SymmetricKey {
        guard let passcode else {
            throw EnclaveError.passcodeRequired
        }
        guard let credential = try storage.loadPasscodeCredential() else {
            throw EnclaveError.passcodeNotConfigured
        }

        do {
            let kekEncrypted = try HardwareKeyManager.decrypt(credential.wrappedMasterKey)
            let kek = try KeyDerivation.derivePasscodeKey(
                passcode: passcode,
                salt: credential.salt
            )
            var masterKeyBytes = try AesGcm.decrypt(kekEncrypted, key: kek)
            return SymmetricKey(consuming: &masterKeyBytes)
        } catch let EnclaveError.keychainError(status) {
            // Not a wrong passcode: a retry cannot change the outcome, so it never feeds the attempt counter
            throw EnclaveError.keychainError(status)
        } catch {
            throw EnclaveError.invalidSessionToken
        }
    }

    func destroy() async {
        HardwareKeyManager.deleteDataKey()
        storage.removePasscodeCredential()
    }
}
