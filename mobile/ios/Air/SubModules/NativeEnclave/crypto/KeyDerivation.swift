import CommonCrypto
import CryptoKit
import Foundation
import Security

enum KeyDerivation {
    private static let pbkdf2Iterations = 100_000
    private static let keyLength = 32

    static func generateSalt() throws -> Data {
        try randomBytes(length: 16)
    }

    static func generateKeyBytes() throws -> Data {
        try randomBytes(length: 32)
    }

    static func derivePasscodeKey(passcode: String, salt: Data) throws -> SymmetricKey {
        // The buffer PBKDF2 writes into holds the key that wraps the master key, so it is erased as
        // soon as the key itself owns those bytes rather than left for the allocator to hand on.
        var derived = Data(count: keyLength)
        defer { derived.erase() }

        let status = derived.withUnsafeMutableBytes { derivedBytes in
            salt.withUnsafeBytes { saltBytes in
                CCKeyDerivationPBKDF(
                    CCPBKDFAlgorithm(kCCPBKDF2),
                    passcode,
                    passcode.lengthOfBytes(using: .utf8),
                    saltBytes.bindMemory(to: UInt8.self).baseAddress,
                    salt.count,
                    CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
                    UInt32(pbkdf2Iterations),
                    derivedBytes.bindMemory(to: UInt8.self).baseAddress,
                    keyLength
                )
            }
        }

        guard status == kCCSuccess else {
            throw EnclaveError.malformedEncryptedPayload
        }

        return SymmetricKey(data: derived)
    }

    private static func randomBytes(length: Int) throws -> Data {
        var data = Data(count: length)
        let status = data.withUnsafeMutableBytes { bytes in
            SecRandomCopyBytes(kSecRandomDefault, length, bytes.baseAddress!)
        }
        guard status == errSecSuccess else {
            throw EnclaveError.keychainError(status)
        }
        return data
    }
}
