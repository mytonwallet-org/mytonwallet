import CryptoKit
import Foundation
import Security

public struct SessionResult: Sendable {
    public let token: EnclaveToken
    public let validUntil: Int64

    public init(token: EnclaveToken, validUntil: Int64) {
        self.token = token
        self.validUntil = validUntil
    }
}

actor SessionManager {
    private static let longSessionDurationMs: Int64 = 5 * 60 * 1000

    /// A usage-counted session dies by being spent, so a grant its operation never took would stay a
    /// live permission to read the master key until the app locks, and sessions are kept per token
    /// rather than one at a time, so leftovers accumulate instead of replacing each other. How long a
    /// grant may sit unspent is the caller's to state, because it depends on what asked for it: an
    /// operation takes its read moments later, while a flow that carries the grant through a wizard
    /// spends it only once the user is done with the wizard.
    static let defaultShortSessionLifetimeMs: Int64 = 5 * 60 * 1000

    /// The key is held as a `SymmetricKey` rather than as `Data` because CryptoKit erases its
    /// backing buffer once the last reference to it goes, which makes every path that drops a
    /// session - spent, aged out, retired by a migration, cleared when the app locks - erase the
    /// master key without having to remember to.
    private struct Session {
        let validUntil: Int64
        var shortSessionExpiresAt: Int64
        let shortSessionLifetimeMs: Int64
        let masterKey: SymmetricKey
        var isRemembered: Bool
        var remainingUsages: Int
    }

    private var sessions: [EnclaveToken: Session] = [:]
    private var rememberedToken: EnclaveToken?
    private let now: @Sendable () -> Int64
    private let wallClockMs: @Sendable () -> Int64
    private(set) var revision = 0

    init(
        now: @escaping @Sendable () -> Int64 = SessionManager.monotonicClockMs(),
        wallClockMs: @escaping @Sendable () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }
    ) {
        self.now = now
        self.wallClockMs = wallClockMs
    }

    /// Deadlines are kept on a clock that a change of the device time cannot move and that keeps
    /// running while the device sleeps, so a grant lives exactly as long as it was given.
    static func monotonicClockMs() -> @Sendable () -> Int64 {
        let origin = ContinuousClock.now
        return { Int64((ContinuousClock.now - origin) / .milliseconds(1)) }
    }

    /// A leftover is by definition the session nobody presents again, so its removal cannot be
    /// observed through a token. Exposed so the sweep can be tested at all.
    var liveSessionCount: Int {
        sessions.count
    }

    func createSession(
        authType: AuthType,
        isLong: Bool,
        usageCount: Int = 1,
        shortSessionLifetimeMs: Int64 = SessionManager.defaultShortSessionLifetimeMs,
        remember: Bool = false,
        expectedRevision: Int? = nil,
        masterKey: SymmetricKey
    ) throws -> SessionResult {
        // Reject authentication that finished after its sessions were invalidated.
        if let expectedRevision, expectedRevision != revision {
            throw CancellationError()
        }
        let token = EnclaveToken("\(authType.rawValue):\(try randomHex(bytesCount: 16))")
        let nowMs = now()
        purgeExpired(nowMs: nowMs)
        if remember {
            // Remembering must not change the caller's lifetime or usage budget.
            let remembered = try createSession(authType: authType, isLong: true, masterKey: masterKey)
            sessions[remembered.token]?.isRemembered = true
            rememberedToken = remembered.token
        }
        let validUntil = isLong ? nowMs + Self.longSessionDurationMs : 0
        sessions[token] = Session(
            validUntil: validUntil,
            shortSessionExpiresAt: isLong ? 0 : Self.deadline(after: nowMs, lifetimeMs: shortSessionLifetimeMs),
            shortSessionLifetimeMs: shortSessionLifetimeMs,
            masterKey: masterKey,
            isRemembered: false,
            remainingUsages: max(usageCount, 1)
        )
        if validUntil > 0 {
            Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(Self.longSessionDurationMs))
                await self?.removeSession(token: token)
            }
        }
        return SessionResult(token: token, validUntil: reportedValidUntil(validUntil, nowMs: nowMs))
    }

    func rememberedSession() -> SessionResult? {
        let nowMs = now()
        purgeExpired(nowMs: nowMs)
        guard let token = rememberedToken, let session = sessions[token] else {
            return nil
        }
        return SessionResult(token: token, validUntil: reportedValidUntil(session.validUntil, nowMs: nowMs))
    }

    /// The monotonic clock starts at an arbitrary origin, so a caller is told the deadline in Unix time.
    private func reportedValidUntil(_ validUntil: Int64, nowMs: Int64) -> Int64 {
        validUntil > 0 ? wallClockMs() + (validUntil - nowMs) : 0
    }

    func invalidateRememberedSessions() {
        revision += 1
        rememberedToken = nil
        sessions = sessions.filter { !$0.value.isRemembered }
    }

    func validateSessionAndGetMasterKey(token: EnclaveToken, invalidateShortSession: Bool) throws -> SymmetricKey {
        let nowMs = now()

        // Sweeping afterwards keeps the presented token's own diagnosis intact: it is answered on its
        // own terms first, and the sweep is only ever about the sessions nobody is asking about.
        defer { purgeExpired(nowMs: nowMs) }

        guard var session = sessions[token] else {
            throw EnclaveError.invalidSessionToken
        }

        if session.validUntil > 0 {
            if nowMs >= session.validUntil {
                sessions[token] = nil
                throw EnclaveError.sessionExpired
            }
            return session.masterKey
        }

        if nowMs >= session.shortSessionExpiresAt {
            sessions[token] = nil
            throw EnclaveError.sessionExpired
        }

        guard session.remainingUsages > 0 else {
            sessions[token] = nil
            throw EnclaveError.invalidSessionToken
        }

        // Each read restarts the deadline, so an operation between its reads is not cut off midway, such as
        // an import whose SDK call has already stored accounts, while uses it never takes still lapse.
        session.shortSessionExpiresAt = Self.deadline(after: nowMs, lifetimeMs: session.shortSessionLifetimeMs)
        if invalidateShortSession {
            session.remainingUsages -= 1
        }
        sessions[token] = session.remainingUsages > 0 ? session : nil

        return session.masterKey
    }

    func invalidateShortSession(token: EnclaveToken) {
        guard let session = sessions[token] else {
            return
        }
        if session.validUntil == 0 {
            sessions[token] = nil
        }
    }

    func consumeBiometricRecoveryUsage(token: EnclaveToken) throws {
        guard AuthType.from(token: token) == .passcode else {
            throw EnclaveError.passcodeRequired
        }
        guard let session = sessions[token], session.validUntil > 0 || session.remainingUsages > 1 else {
            throw EnclaveError.invalidSessionToken
        }
        _ = try validateSessionAndGetMasterKey(token: token, invalidateShortSession: true)
    }

    func invalidateLongSessions(except preservedToken: EnclaveToken? = nil) {
        revision += 1
        rememberedToken = nil
        sessions = sessions.filter { $0.value.validUntil == 0 || $0.key == preservedToken }
    }

    func clearAll() {
        revision += 1
        rememberedToken = nil
        sessions.removeAll()
    }

    private func removeSession(token: EnclaveToken) {
        sessions[token] = nil
    }

    /// A leftover cannot be relied on to remove itself on its next read, because there is no next
    /// read. Sweeping whenever the enclave is used next bounds how long a dead session keeps the
    /// master key, without a timer to own and cancel.
    private func purgeExpired(nowMs: Int64) {
        sessions = sessions.filter { _, session in
            nowMs < (session.validUntil > 0 ? session.validUntil : session.shortSessionExpiresAt)
        }
    }

    /// A lifetime of `Int64.max` means no deadline, and has to stay one rather than wrap into the past.
    private static func deadline(after nowMs: Int64, lifetimeMs: Int64) -> Int64 {
        let (deadline, overflow) = nowMs.addingReportingOverflow(lifetimeMs)
        return overflow ? .max : deadline
    }

    private func randomHex(bytesCount: Int) throws -> String {
        var data = Data(count: bytesCount)
        let status = data.withUnsafeMutableBytes { bytes in
            SecRandomCopyBytes(kSecRandomDefault, bytesCount, bytes.baseAddress!)
        }
        guard status == errSecSuccess else {
            throw EnclaveError.keychainError(status)
        }
        return data.map { String(format: "%02x", $0) }.joined()
    }
}
