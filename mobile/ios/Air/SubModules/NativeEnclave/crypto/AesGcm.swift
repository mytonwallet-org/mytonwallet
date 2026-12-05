import CryptoKit
import Foundation

extension SymmetricKey {
    /// Takes the buffer instead of borrowing it: the key copies the bytes into storage that erases
    /// itself, and what they came from is wiped, so key material has one home rather than two. The
    /// buffer has to be the caller's own - `Data` shared with anyone else is copied by the wipe and
    /// the original left standing, which is why this is `inout` over a local rather than a value.
    init(consuming rawBytes: inout Data) {
        defer { rawBytes.erase() }
        self.init(data: rawBytes)
    }
}

extension Data {
    /// A slice keeps its parent's indices, so the range starts at `startIndex`: one counted from zero
    /// traps on any slice that does not start there.
    mutating func erase() {
        resetBytes(in: startIndex..<endIndex)
    }
}

enum AesGcm {
    static func encrypt(_ data: some DataProtocol, key: SymmetricKey) throws -> String {
        let sealed = try AES.GCM.seal(data, using: key)
        guard let combined = sealed.combined else {
            throw EnclaveError.malformedEncryptedPayload
        }
        return combined.base64EncodedString()
    }

    static func decrypt(_ encrypted: String, key: SymmetricKey) throws -> Data {
        if encrypted.contains(":") {
            let encryptedData = try EncryptedData.fromStorageFormat(encrypted)
            return try decrypt(encryptedData, key: key)
        }

        guard let combined = Data(base64Encoded: encrypted) else {
            throw EnclaveError.malformedEncryptedPayload
        }
        let box = try AES.GCM.SealedBox(combined: combined)
        return try AES.GCM.open(box, using: key)
    }

    static func encryptToEncryptedData(_ data: Data, key: SymmetricKey) throws -> EncryptedData {
        let sealed = try AES.GCM.seal(data, using: key)
        let iv = sealed.nonce.withUnsafeBytes { Data($0) }
        let ciphertextWithTag = sealed.ciphertext + sealed.tag
        return EncryptedData(iv: iv, ciphertext: ciphertextWithTag)
    }

    static func decrypt(_ encryptedData: EncryptedData, key: SymmetricKey) throws -> Data {
        guard encryptedData.ciphertext.count >= 16 else {
            throw EnclaveError.malformedEncryptedPayload
        }

        let tag = encryptedData.ciphertext.suffix(16)
        let ciphertext = encryptedData.ciphertext.dropLast(16)

        let nonce = try AES.GCM.Nonce(data: encryptedData.iv)
        let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag)
        return try AES.GCM.open(box, using: key)
    }
}
