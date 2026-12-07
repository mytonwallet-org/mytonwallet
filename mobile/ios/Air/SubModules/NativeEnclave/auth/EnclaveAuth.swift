import CryptoKit
import Foundation

protocol EnclaveAuth {
    nonisolated(nonsending) func setup(masterKey: SymmetricKey, passcode: String?) async throws
    nonisolated(nonsending) func authorize(passcode: String?) async throws -> SymmetricKey
    nonisolated(nonsending) func destroy() async
}
