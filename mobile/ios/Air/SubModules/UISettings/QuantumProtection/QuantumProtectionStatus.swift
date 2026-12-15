import Foundation
import WalletContext
import WalletCore

// A transfer is valid for ten minutes; past this margin a record that is not on chain can no longer land
private let SUBMISSION_LIFETIME: TimeInterval = 11 * 60

/// Records whose transfer the SDK still holds, queued behind an earlier transfer or on its way out
private let pendingReserveKeyTransfers = UnfairLock<[String: Int]>(initialState: [:])

func trackReserveKeyTransfer<T>(bodyHash: String, _ send: () async throws -> T) async throws -> T {
    pendingReserveKeyTransfers.withLock { $0[bodyHash, default: 0] += 1 }
    defer {
        pendingReserveKeyTransfers.withLock {
            let senders = ($0[bodyHash] ?? 1) - 1
            $0[bodyHash] = senders > 0 ? senders : nil
        }
    }
    return try await send()
}

func isReserveKeyTransferPending(bodyHash: String) -> Bool {
    pendingReserveKeyTransfers.withLock { $0[bodyHash] != nil }
}

public enum ReserveKeyStatus: Equatable, Sendable {
    case notPrepared
    case pending(since: Date)
    case ready
}

public enum ReserveKeyRefreshOutcome: Sendable {
    case unchanged
    case waiting
    case confirmed
    case expired
}

private let SETTLE_RETRY_INTERVAL: TimeInterval = 15

@MainActor private var settledAccountIds = Set<String>()
@MainActor private var lastSettleAttempts: [String: Date] = [:]
@MainActor private var settlingSubmissionAccountIds = Set<String>()
@MainActor private var expiredSubmissionAccountIds = Set<String>()

extension AccountContext {
    @MainActor public var reserveKeyStatus: ReserveKeyStatus {
        // An account id can come back for another wallet, and a late settings write can carry the old record into it
        guard let registration = settings.reserveKeyRegistration,
              registration.address == account.getAddress(chain: .ton) else { return .notPrepared }
        if registration.txHash != nil { return .ready }
        if let submissionDate = registration.submissionDate {
            return .pending(since: submissionDate)
        }
        return .notPrepared
    }

    /// Looks the sent record up once. A failed lookup throws, so it is never read as "not on chain"
    @MainActor public func refreshReserveKeyPublication() async throws -> ReserveKeyRefreshOutcome {
        guard case .pending(let since) = reserveKeyStatus,
              let bodyHash = settings.reserveKeyRegistration?.bodyHash else { return .unchanged }
        if let found = try await Api.findReserveKeyPublication(accountId: accountId, bodyHash: bodyHash) {
            settings.rememberReserveKeyPublication(found, walletAddress: account.getAddress(chain: .ton))
            return .confirmed
        }
        // A lookup that began before a newer send must not clear that send
        guard case .pending(let current) = reserveKeyStatus, current == since,
              settings.reserveKeyRegistration?.bodyHash == bodyHash,
              Date().timeIntervalSince(since) > SUBMISSION_LIFETIME,
              // A transfer still queued in the SDK has not started its lifetime yet
              !isReserveKeyTransferPending(bodyHash: bodyHash) else { return .waiting }
        settings.clearReserveKeySubmission(bodyHash: bodyHash)
        expiredSubmissionAccountIds.insert(accountId)
        return .expired
    }

    /// Whichever lookup finds a record expired, the screen learns it from this mark
    @MainActor public func takeReserveKeyExpiry() -> Bool {
        expiredSubmissionAccountIds.remove(accountId) != nil
    }

    /// Settles what Home and Settings show without opening the screen. The invitation is asked about no more often
    /// than the retry interval, and not again once its answer is final.
    @MainActor public func settleQuantumProtection() async {
        // A context that follows the current wallet would apply an answer that arrives after a switch to the next one
        await AccountContext(source: .accountId(accountId)).settlePinnedQuantumProtection()
    }

    /// Looks a sent record up until it lands or expires, whatever the wallet can do now and whatever screen is open,
    /// as Home and Settings show the stored status. One lookup loop runs per wallet.
    @MainActor public func settleReserveKeySubmission() {
        guard case .pending = reserveKeyStatus else { return }
        expiredSubmissionAccountIds.remove(accountId)
        guard settlingSubmissionAccountIds.insert(accountId).inserted else { return }
        settledAccountIds.remove(accountId)
        let context = AccountContext(source: .accountId(accountId))
        Task { @MainActor in
            defer { settlingSubmissionAccountIds.remove(context.accountId) }
            while AccountStore.accountsById[context.accountId] != nil, case .pending = context.reserveKeyStatus {
                let outcome = try? await context.refreshReserveKeyPublication()
                if outcome == .confirmed || outcome == .expired { return }
                try? await Task.sleep(for: .seconds(SETTLE_RETRY_INTERVAL))
            }
        }
    }

    @MainActor private func settlePinnedQuantumProtection() async {
        settleReserveKeySubmission()
        // A wallet the SDK finds without a phrase gets no invitation, and closing it redraws Home
        if await account.checkReserveKeySupport() {
            settings.dismissHomeBanner(id: QUANTUM_PROTECTION_BANNER_ID)
        }
        guard account.supportsReserveKeys, !settledAccountIds.contains(accountId) else { return }
        if let last = lastSettleAttempts[accountId], Date().timeIntervalSince(last) < SETTLE_RETRY_INTERVAL { return }
        switch reserveKeyStatus {
        case .ready:
            settledAccountIds.insert(accountId)
        case .pending:
            break
        case .notPrepared:
            guard shouldInviteToQuantumProtection else { return }
            lastSettleAttempts[accountId] = Date()
            // A record found by address alone may carry foreign keys, so it only stops the invitation
            guard let hasRecord = try? await Api.hasReserveKeyRecord(accountId: accountId) else { return }
            if hasRecord {
                settings.dismissHomeBanner(id: QUANTUM_PROTECTION_BANNER_ID)
            }
            settledAccountIds.insert(accountId)
        }
    }
}
