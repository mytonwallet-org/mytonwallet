import CryptoKit
import Foundation
import Testing
import WalletContext
@testable import NativeEnclave
@testable import WalletCore

@Suite("Enclave Session Manager")
struct EnclaveSessionManagerTests {
    @Test(arguments: [AuthType.passcode, .biometric])
    func `remembered authentication uses a separate token for exactly five minutes`(authType: AuthType) async throws {
        let now = UnfairLock<Int64>(initialState: 1_000)
        let manager = SessionManager(now: { now.withLock { $0 } }, wallClockMs: { now.withLock { $0 } })
        let key = SymmetricKey(data: Data(repeating: 7, count: 32))
        let requested = try await manager.createSession(
            authType: authType, isLong: false, remember: true, masterKey: key
        )
        let remembered = try #require(await manager.rememberedSession())
        #expect(requested.validUntil == 0)
        #expect(remembered.token != requested.token)
        #expect(remembered.validUntil == 301_000)

        #expect(try await manager.validateSessionAndGetMasterKey(
            token: requested.token, invalidateShortSession: true
        ) == key)
        await #expect(throws: EnclaveError.self) {
            _ = try await manager.validateSessionAndGetMasterKey(token: requested.token, invalidateShortSession: true)
        }

        for elapsed: Int64 in [0, 100_000, 299_999] {
            now.withLock { $0 = 1_000 + elapsed }
            let current = await manager.rememberedSession()
            #expect(current?.token == remembered.token)
            #expect(current?.validUntil == remembered.validUntil)
            #expect(try await manager.validateSessionAndGetMasterKey(
                token: remembered.token, invalidateShortSession: true
            ) == key)
        }

        now.withLock { $0 = remembered.validUntil }
        await #expect(throws: EnclaveError.self) {
            _ = try await manager.validateSessionAndGetMasterKey(token: remembered.token, invalidateShortSession: false)
        }
        #expect(await manager.rememberedSession() == nil)
    }

    @Test(arguments: [AuthType.passcode, .biometric], [1, 3])
    func `a user-paced grant outlives any Add Wallet pace and keeps its usage budget`(
        authType: AuthType, usageCount: Int
    ) async throws {
        let now = UnfairLock<Int64>(initialState: 1_000)
        let manager = SessionManager(now: { now.withLock { $0 } }, wallClockMs: { now.withLock { $0 } })
        let key = SymmetricKey(data: Data(repeating: 7, count: 32))
        let requested = try await manager.createSession(
            authType: authType, isLong: false, usageCount: usageCount,
            shortSessionLifetimeMs: AuthSessionKind.userPacedFlow.shortSessionLifetimeMs,
            remember: true, masterKey: key
        )
        let remembered = try #require(await manager.rememberedSession())

        now.withLock { $0 += 7 * 24 * 60 * 60 * 1_000 }
        #expect(await manager.rememberedSession() == nil)
        await #expect(throws: EnclaveError.self) {
            _ = try await manager.validateSessionAndGetMasterKey(token: remembered.token, invalidateShortSession: true)
        }
        #expect(requested.validUntil == 0)
        for _ in 0..<usageCount {
            #expect(try await manager.validateSessionAndGetMasterKey(
                token: requested.token, invalidateShortSession: true
            ) == key)
        }
        await #expect(throws: EnclaveError.self) {
            _ = try await manager.validateSessionAndGetMasterKey(token: requested.token, invalidateShortSession: true)
        }
    }

    @Test
    func `a long session reports its deadline in Unix time, not on the monotonic clock`() async throws {
        let manager = SessionManager(now: { 1_000 }, wallClockMs: { 1_700_000_000_000 })
        let key = SymmetricKey(data: Data(repeating: 3, count: 32))
        let long = try await manager.createSession(authType: .passcode, isLong: true, masterKey: key)
        _ = try await manager.createSession(authType: .passcode, isLong: false, remember: true, masterKey: key)
        #expect(long.validUntil == 1_700_000_300_000)
        #expect(await manager.rememberedSession()?.validUntil == 1_700_000_300_000)
    }

    @Test(arguments: [false, true])
    func `a one-shot grant's deadline restarts with each read, so its operation finishes and its leftover lapses`(firstReadSpends: Bool) async throws {
        let lifetime = AuthSessionKind.oneShot.shortSessionLifetimeMs
        let now = UnfairLock<Int64>(initialState: 1_000)
        let manager = SessionManager(now: { now.withLock { $0 } }, wallClockMs: { now.withLock { $0 } })
        let key = SymmetricKey(data: Data(repeating: 5, count: 32))
        let grant = try await manager.createSession(authType: .passcode, isLong: false, usageCount: 3, masterKey: key)

        now.withLock { $0 += lifetime / 2 }
        _ = try await manager.validateSessionAndGetMasterKey(token: grant.token, invalidateShortSession: firstReadSpends)
        now.withLock { $0 += lifetime - 1 }
        #expect(try await manager.validateSessionAndGetMasterKey(token: grant.token, invalidateShortSession: true) == key)

        now.withLock { $0 += lifetime }
        await #expect(throws: EnclaveError.self) {
            _ = try await manager.validateSessionAndGetMasterKey(token: grant.token, invalidateShortSession: true)
        }
    }

    @Test
    func `operation sessions are never discovered as remembered authorization`() async throws {
        let manager = SessionManager()
        for isLong in [false, true] {
            _ = try await manager.createSession(
                authType: .passcode, isLong: isLong, masterKey: SymmetricKey(data: Data(repeating: 1, count: 32))
            )
        }
        #expect(await manager.rememberedSession() == nil)
    }

    @Test(arguments: [Int64(0), 100_000])
    func `fresh authentication selects the latest remembered token without extending old tokens`(elapsed: Int64) async throws {
        let now = UnfairLock<Int64>(initialState: 1_000)
        let manager = SessionManager(now: { now.withLock { $0 } }, wallClockMs: { now.withLock { $0 } })
        let key = SymmetricKey(data: Data(repeating: 1, count: 32))
        _ = try await manager.createSession(authType: .passcode, isLong: false, remember: true, masterKey: key)
        let first = try #require(await manager.rememberedSession())
        now.withLock { $0 += elapsed }
        _ = try await manager.createSession(authType: .biometric, isLong: false, remember: true, masterKey: key)
        let second = try #require(await manager.rememberedSession())
        #expect(second.token != first.token)
        #expect(second.validUntil == first.validUntil + elapsed)
        #expect(try await manager.validateSessionAndGetMasterKey(
            token: first.token, invalidateShortSession: true
        ) == key)

        now.withLock { $0 = first.validUntil }
        await #expect(throws: EnclaveError.self) {
            _ = try await manager.validateSessionAndGetMasterKey(token: first.token, invalidateShortSession: true)
        }
        #expect(await manager.rememberedSession()?.token == (elapsed > 0 ? second.token : nil))
    }

    @Test(arguments: [false, true])
    func `disabling remembering revokes internal tokens and preserves requested sessions`(isLong: Bool) async throws {
        let manager = SessionManager()
        let key = SymmetricKey(data: Data(repeating: 1, count: 32))
        let requested = try await manager.createSession(authType: .passcode, isLong: isLong, remember: true, masterKey: key)
        let first = try #require(await manager.rememberedSession())
        _ = try await manager.createSession(authType: .biometric, isLong: false, remember: true, masterKey: key)
        let second = try #require(await manager.rememberedSession())
        let revision = await manager.revision
        await manager.invalidateRememberedSessions()

        for token in [first.token, second.token] {
            await #expect(throws: EnclaveError.self) {
                _ = try await manager.validateSessionAndGetMasterKey(token: token, invalidateShortSession: true)
            }
        }
        #expect(try await manager.validateSessionAndGetMasterKey(
            token: requested.token, invalidateShortSession: true
        ) == key)
        await #expect(throws: CancellationError.self) {
            _ = try await manager.createSession(
                authType: .biometric, isLong: isLong, remember: true, expectedRevision: revision, masterKey: key
            )
        }
        #expect(await manager.rememberedSession() == nil)
    }

    @Test(arguments: [false, true])
    func `locking revokes requested and remembered tokens and pending authentication`(isLong: Bool) async throws {
        let manager = SessionManager()
        let key = SymmetricKey(data: Data(repeating: 1, count: 32))
        let requested = try await manager.createSession(authType: .passcode, isLong: isLong, remember: true, masterKey: key)
        let remembered = try #require(await manager.rememberedSession())
        let revision = await manager.revision
        await manager.clearAll()

        for token in [requested.token, remembered.token] {
            await #expect(throws: EnclaveError.self) {
                _ = try await manager.validateSessionAndGetMasterKey(token: token, invalidateShortSession: false)
            }
        }
        await #expect(throws: CancellationError.self) {
            _ = try await manager.createSession(
                authType: .passcode, isLong: isLong, remember: true, expectedRevision: revision, masterKey: key
            )
        }
        #expect(await manager.rememberedSession() == nil)
    }

    @Test
    func `credential changes invalidate long sessions and preserve unrelated one shot operations`() async throws {
        let manager = SessionManager()
        let key = SymmetricKey(data: Data(repeating: 1, count: 32))
        let operation = try await manager.createSession(authType: .passcode, isLong: false, masterKey: key)
        let current = try await manager.createSession(authType: .passcode, isLong: false, masterKey: key)
        let reusable = try await manager.createSession(authType: .passcode, isLong: true, remember: true, masterKey: key)
        let remembered = try #require(await manager.rememberedSession())
        let revision = await manager.revision
        await manager.invalidateShortSession(token: current.token)
        await manager.invalidateLongSessions()
        let replacement = try await manager.createSession(authType: .biometric, isLong: false, masterKey: key)

        #expect(await manager.rememberedSession() == nil)
        for token in [current.token, reusable.token, remembered.token] {
            await #expect(throws: EnclaveError.self) {
                _ = try await manager.validateSessionAndGetMasterKey(token: token, invalidateShortSession: false)
            }
        }
        for token in [operation.token, replacement.token] {
            #expect(try await manager.validateSessionAndGetMasterKey(token: token, invalidateShortSession: true) == key)
        }
        await #expect(throws: CancellationError.self) {
            _ = try await manager.createSession(
                authType: .passcode, isLong: false, remember: true, expectedRevision: revision, masterKey: key
            )
        }
    }

    @Test
    func `short session grants exactly its configured number of uses`() async throws {
        let manager = SessionManager()
        let masterKey = SymmetricKey(data: Data(repeating: 7, count: 32))
        let result = try await manager.createSession(
            authType: .passcode,
            isLong: false,
            usageCount: 2,
            masterKey: masterKey
        )

        let firstRead = try await manager.validateSessionAndGetMasterKey(
            token: result.token,
            invalidateShortSession: true
        )
        let secondRead = try await manager.validateSessionAndGetMasterKey(
            token: result.token,
            invalidateShortSession: true
        )

        #expect(firstRead == masterKey)
        #expect(secondRead == masterKey)
        await #expect(throws: EnclaveError.self) {
            _ = try await manager.validateSessionAndGetMasterKey(
                token: result.token,
                invalidateShortSession: true
            )
        }
    }

    @Test
    func `a user-paced grant survives sweeps however long the user takes, and is spent once`() async throws {
        let now = UnfairLock<Int64>(initialState: 1_000)
        let manager = SessionManager(now: { now.withLock { $0 } }, wallClockMs: { now.withLock { $0 } })
        let key = SymmetricKey(data: Data(repeating: 7, count: 32))
        let grant = try await manager.createSession(
            authType: .passcode,
            isLong: false,
            shortSessionLifetimeMs: AuthSessionKind.userPacedFlow.shortSessionLifetimeMs,
            masterKey: key
        )

        now.withLock { $0 += 7 * 24 * 60 * 60 * 1_000 }
        _ = try await manager.createSession(authType: .passcode, isLong: false, masterKey: key)

        #expect(try await manager.validateSessionAndGetMasterKey(token: grant.token, invalidateShortSession: true) == key)
        await #expect(throws: EnclaveError.self) {
            _ = try await manager.validateSessionAndGetMasterKey(token: grant.token, invalidateShortSession: true)
        }
    }

    @Test
    func `a short session stops working once its lifetime is up`() async throws {
        let manager = SessionManager()
        let result = try await manager.createSession(
            authType: .passcode,
            isLong: false,
            usageCount: 1,
            shortSessionLifetimeMs: 0,
            masterKey: SymmetricKey(data: Data(repeating: 7, count: 32))
        )

        await #expect(throws: EnclaveError.self) {
            _ = try await manager.validateSessionAndGetMasterKey(
                token: result.token,
                invalidateShortSession: true
            )
        }
    }

    @Test
    func `a one shot grant lapses once it has sat unspent for five minutes`() async throws {
        let now = UnfairLock<Int64>(initialState: 1_000)
        let manager = SessionManager(now: { now.withLock { $0 } }, wallClockMs: { now.withLock { $0 } })
        let grant = try await manager.createSession(
            authType: .passcode,
            isLong: false,
            shortSessionLifetimeMs: AuthSessionKind.oneShot.shortSessionLifetimeMs,
            masterKey: SymmetricKey(data: Data(repeating: 7, count: 32))
        )

        now.withLock { $0 += 5 * 60 * 1_000 }
        let error = await #expect(throws: EnclaveError.self) {
            _ = try await manager.validateSessionAndGetMasterKey(token: grant.token, invalidateShortSession: true)
        }
        guard case .sessionExpired = error else {
            Issue.record("expected sessionExpired, got \(String(describing: error))")
            return
        }
    }

    // The leftover is precisely the session nobody comes back to, so it has to go without its own
    // token being presented again.
    @Test
    func `a leftover session is dropped without anyone coming back for it`() async throws {
        let manager = SessionManager()
        _ = try await manager.createSession(
            authType: .passcode,
            isLong: false,
            usageCount: 1,
            shortSessionLifetimeMs: 0,
            masterKey: SymmetricKey(data: Data(repeating: 7, count: 32))
        )

        _ = try await manager.createSession(
            authType: .passcode,
            isLong: false,
            usageCount: 1,
            masterKey: SymmetricKey(data: Data(repeating: 3, count: 32))
        )

        let liveSessions = await manager.liveSessionCount
        #expect(liveSessions == 1)
    }

    @Test
    func `looking up the remembered token drops an expired leftover`() async throws {
        let manager = SessionManager()
        _ = try await manager.createSession(
            authType: .passcode,
            isLong: false,
            shortSessionLifetimeMs: 0,
            masterKey: SymmetricKey(data: Data(repeating: 7, count: 32))
        )

        #expect(await manager.rememberedSession() == nil)
        #expect(await manager.liveSessionCount == 0)
    }

    @Test
    func `sweeping leftovers spares a live remembered session`() async throws {
        let now = UnfairLock<Int64>(initialState: 1_000)
        let manager = SessionManager(now: { now.withLock { $0 } }, wallClockMs: { now.withLock { $0 } })
        let key = SymmetricKey(data: Data(repeating: 7, count: 32))
        _ = try await manager.createSession(authType: .passcode, isLong: false, remember: true, masterKey: key)
        let remembered = try #require(await manager.rememberedSession())
        _ = try await manager.createSession(
            authType: .passcode, isLong: false, shortSessionLifetimeMs: 0, masterKey: key
        )

        now.withLock { $0 += 1 }
        _ = try await manager.createSession(authType: .passcode, isLong: false, masterKey: key)

        #expect(await manager.liveSessionCount == 3)
        #expect(await manager.rememberedSession()?.token == remembered.token)
        #expect(try await manager.validateSessionAndGetMasterKey(
            token: remembered.token, invalidateShortSession: true
        ) == key)
    }

    @Test(arguments: [false, true])
    func `concurrent reads cannot exceed the short session budget`(remember: Bool) async throws {
        let manager = SessionManager()
        let result = try await manager.createSession(
            authType: .biometric,
            isLong: false,
            usageCount: 3,
            remember: remember,
            masterKey: SymmetricKey(data: Data(repeating: 3, count: 32))
        )

        let successfulReads = await withTaskGroup(of: Bool.self, returning: Int.self) { group in
            for _ in 0..<20 {
                group.addTask {
                    do {
                        _ = try await manager.validateSessionAndGetMasterKey(
                            token: result.token,
                            invalidateShortSession: true
                        )
                        return true
                    } catch {
                        return false
                    }
                }
            }

            var count = 0
            for await succeeded in group where succeeded {
                count += 1
            }
            return count
        }

        #expect(successfulReads == 3)
    }
}
