import CryptoKit
import Foundation
import Testing
import WalletContext
@testable import NativeEnclave
@testable import WalletCore

@Suite("Enclave Secret Replication")
struct EnclaveSecretReplicationTests {
    @Test
    func `a grant that lapsed before the import adds no account`() async throws {
        let now = UnfairLock<Int64>(initialState: 1_000)
        let sessions = SessionManager(now: { now.withLock { $0 } }, wallClockMs: { now.withLock { $0 } })
        let grant = try await sessions.createSession(
            authType: .passcode,
            isLong: false,
            shortSessionLifetimeMs: AuthSessionKind.oneShot.shortSessionLifetimeMs,
            masterKey: SymmetricKey(data: Data(repeating: 7, count: 32))
        )
        now.withLock { $0 += AuthSessionKind.oneShot.shortSessionLifetimeMs }
        let recorder = Recorder()

        let error = await #expect(throws: EnclaveError.self) {
            try await EnclaveSecretReplication.addAccounts(
                ensureGrant: {
                    _ = try await sessions.validateSessionAndGetMasterKey(token: grant.token, invalidateShortSession: false)
                },
                add: { recorder.importedIds.append("added") }
            )
        }
        guard case .sessionExpired = error else {
            Issue.record("expected sessionExpired, got \(String(describing: error))")
            return
        }
        #expect(recorder.importedIds.isEmpty)
    }

    @Test
    func `checking a live grant before adding accounts leaves it for the secret import`() async throws {
        let sessions = SessionManager()
        let key = SymmetricKey(data: Data(repeating: 7, count: 32))
        let grant = try await sessions.createSession(authType: .passcode, isLong: false, masterKey: key)

        try await EnclaveSecretReplication.addAccounts(
            ensureGrant: {
                _ = try await sessions.validateSessionAndGetMasterKey(token: grant.token, invalidateShortSession: false)
            },
            add: {}
        )

        #expect(try await sessions.validateSessionAndGetMasterKey(token: grant.token, invalidateShortSession: true) == key)
    }

    @Test
    func `imports once and duplicates to remaining accounts`() async throws {
        let recorder = Recorder()

        try await EnclaveSecretReplication.importSecret(
            accountIds: ["primary", "second", "third"],
            importPrimary: { accountId in
                recorder.importedIds.append(accountId)
                recorder.existingIds.insert(accountId)
            },
            duplicate: { sourceId, targetId in
                recorder.duplicates.append((sourceId, targetId))
                recorder.existingIds.insert(targetId)
            },
            existingIds: { _ in recorder.existingIds }
        )

        #expect(recorder.importedIds == ["primary"])
        #expect(recorder.duplicates.map { $0.0 } == ["primary", "primary"])
        #expect(recorder.duplicates.map { $0.1 } == ["second", "third"])
    }

    @Test
    func `fails when a replicated secret is missing`() async {
        await #expect(throws: EnclaveError.self) {
            try await EnclaveSecretReplication.duplicateSecret(
                from: "source",
                to: ["target"],
                duplicate: { _, _ in },
                existingIds: { _ in [] }
            )
        }
    }

    @Test
    func `rejects duplicate account ids before importing`() async {
        let recorder = Recorder()

        await #expect(throws: EnclaveError.self) {
            try await EnclaveSecretReplication.importSecret(
                accountIds: ["same", "same"],
                importPrimary: { accountId in
                    recorder.importedIds.append(accountId)
                },
                duplicate: { _, _ in },
                existingIds: { _ in [] }
            )
        }

        #expect(recorder.importedIds.isEmpty)
    }
}

private final class Recorder {
    var importedIds: [String] = []
    var duplicates: [(String, String)] = []
    var existingIds: Set<String> = []
}
