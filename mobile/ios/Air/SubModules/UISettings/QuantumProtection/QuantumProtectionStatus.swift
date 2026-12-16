import Foundation
import Perception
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

/// Wallets the SDK found able to publish and without a record, by `MAccount.reserveKeyWalletKey`
@MainActor @Perceptible
final class ReserveKeyRecordAnswers {
    static let shared = ReserveKeyRecordAnswers()
    var walletsWithoutRecord = Set<String>()

    private init() {}
}

@MainActor private var walletsLookingUpRecord = Set<String>()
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

    /// Settles what Home and Settings show without opening the screen. The invitation waits for the SDK's answers about
    /// this wallet, and a failed lookup is tried again after the retry interval.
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

    @MainActor var isKnownWithoutReserveKeyRecord: Bool {
        ReserveKeyRecordAnswers.shared.walletsWithoutRecord.contains(account.reserveKeyWalletKey)
    }

    @MainActor private func settlePinnedQuantumProtection() async {
        settleReserveKeySubmission()
        // A running lookup asks about support itself
        if lookUpReserveKeyRecord() { return }
        let wallet = account.reserveKeyWalletKey
        // A wallet the SDK finds without a phrase gets no invitation
        if (try? await account.checkReserveKeySupport()) == false,
           ReserveKeyRecordAnswers.shared.walletsWithoutRecord.contains(wallet) {
            ReserveKeyRecordAnswers.shared.walletsWithoutRecord.remove(wallet)
        }
    }

    /// Runs one lookup per wallet and answers whether one runs. A failed lookup is tried again while the account is
    /// current, holds the wallet and may be invited.
    @MainActor private func lookUpReserveKeyRecord() -> Bool {
        let wallet = account.reserveKeyWalletKey
        guard mayInviteToQuantumProtection, !isKnownWithoutReserveKeyRecord else { return false }
        guard walletsLookingUpRecord.insert(wallet).inserted else { return true }
        Task { @MainActor in
            defer { walletsLookingUpRecord.remove(wallet) }
            while true {
                do {
                    try await lookUpReserveKeyRecordOnce(wallet: wallet)
                    return
                } catch {}
                try? await Task.sleep(for: .seconds(SETTLE_RETRY_INTERVAL))
                guard AccountStore.currentAccountId == accountId, holdsReserveKeyWallet(wallet),
                      mayInviteToQuantumProtection else { return }
            }
        }
        return true
    }

    @MainActor private func lookUpReserveKeyRecordOnce(wallet: String) async throws {
        guard try await account.checkReserveKeySupport(), holdsReserveKeyWallet(wallet) else { return }
        // A record found by address alone may carry foreign keys, so it only stops the invitation
        let hasRecord = try await Api.hasReserveKeyRecord(accountId: accountId)
        guard holdsReserveKeyWallet(wallet) else { return }
        if hasRecord {
            settings.dismissHomeBanner(id: QUANTUM_PROTECTION_BANNER_ID)
        } else if !ReserveKeyRecordAnswers.shared.walletsWithoutRecord.contains(wallet) {
            ReserveKeyRecordAnswers.shared.walletsWithoutRecord.insert(wallet)
        }
    }

    // An account id can come back for another wallet, so an answer counts only while the asked wallet holds it
    @MainActor private func holdsReserveKeyWallet(_ wallet: String) -> Bool {
        AccountStore.accountsById[accountId]?.reserveKeyWalletKey == wallet
    }
}
