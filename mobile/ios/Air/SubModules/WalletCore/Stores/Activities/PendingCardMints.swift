import Foundation
import Perception
import WalletContext

/// The cards paid for and not yet minted, by account. They are kept across launches, so that a card minted while the
/// app was closed still replaces the current one, and dropped once their card or refund is overdue.
@Perceptible
final class PendingCardMints: Sendable {
    enum Resolution: Equatable {
        case minted(ApiNft)
        /// The card came, and a later activity of the same history sent it away, from another device for one
        case mintedAndSent
        case refunded
    }

    private struct Entry: Sendable {
        let startedAt: Int64
        /// The ids and external message hashes of the cards and refunds the history held before the payment, which the
        /// clock tolerance would match too
        let excludedActivityIds: Set<String>
    }

    private static let storageKey = "cardMints.startedAtByAccountId.v1"
    private static let startedAtField = "startedAt"
    private static let excludedActivityIdsField = "excludedActivityIds"

    // UserDefaults is thread-safe
    nonisolated(unsafe) private let defaults: UserDefaults
    private let now: @Sendable () -> Date
    private let sleep: @Sendable (TimeInterval) async throws -> Void
    private let entryByAccountId: UnfairLock<[String: Entry]>
    /// The submissions whose expiry is already scheduled
    private let expiringStartedAts = UnfairLock<Set<Int64>>(initialState: [])

    init(defaults: UserDefaults = .standard, now: @escaping @Sendable () -> Date = { .now },
         sleep: @escaping @Sendable (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }) {
        self.defaults = defaults
        self.now = now
        self.sleep = sleep
        let stored = defaults.dictionary(forKey: Self.storageKey)?.compactMapValues(Self.decode) ?? [:]
        let pending = stored.filter { Self.isPending(startedAt: $0.value.startedAt, now: now()) }
        entryByAccountId = UnfairLock(initialState: pending)
        if pending.count != stored.count {
            defaults.set(pending.mapValues(Self.encode), forKey: Self.storageKey)
        }
    }

    func isMinting(accountId: String) -> Bool {
        access(keyPath: \.entryByAccountId)
        guard let entry = entryByAccountId.withLock({ $0[accountId] }) else { return false }
        guard Self.isPending(startedAt: entry.startedAt, now: now()) else { return false }
        scheduleExpiry(startedAt: entry.startedAt)
        return true
    }

    /// Nothing else changes when a mint runs out of time, so its expiry is a change of its own that observers see
    private func scheduleExpiry(startedAt: Int64) {
        guard expiringStartedAts.withLock({ $0.insert(startedAt).inserted }) else { return }
        let delay = Double(startedAt) / 1_000 + MINT_CARD_PENDING_TIMEOUT - now().timeIntervalSince1970
        Task { [weak self, sleep] in
            try? await sleep(max(0, delay))
            guard let self else { return }
            expiringStartedAts.withLock { _ = $0.remove(startedAt) }
            let expiredAt = self.now()
            update { state in
                state = state.filter { Self.isPending(startedAt: $0.value.startedAt, now: expiredAt) }
            }
        }
    }

    /// The ids of the cards and refunds among `activities`, pending ones included, with their external message hashes.
    /// Taken before a payment is sent, they are the earlier mints' that its own clock tolerance would match too.
    static func outcomeIds(in activities: some Collection<ApiActivity>) -> Set<String> {
        // A pending one may be confirmed under another id, though its external message hash stays the same
        Set(activities.filter { mintOutcome(of: $0) != nil }.flatMap { [$0.id, $0.externalMsgHashNorm].compactMap { $0 } })
    }

    /// `priorOutcomeIds` come from `outcomeIds(in:)` before sending: one that came while the payment was sent may be
    /// its own, whatever its stamp, as the device clock may run ahead of the chain's
    func recordSubmission(accountId: String, since date: Date, priorOutcomeIds: Set<String> = []) {
        // TON timestamps have second precision, unlike the local submission time.
        let startedAt = Int64(date.timeIntervalSince1970.rounded(.down)) * 1_000
        update { $0[accountId] = Entry(startedAt: startedAt, excludedActivityIds: priorOutcomeIds) }
    }

    func remove(accountId: String) {
        update { $0[accountId] = nil }
    }

    func removeAll() {
        update { $0.removeAll() }
    }

    func consume(accountId: String, activities: some Collection<ApiActivity>) -> Resolution? {
        guard let entry = entryByAccountId.withLock({ $0[accountId] }) else { return nil }
        guard Self.isPending(startedAt: entry.startedAt, now: now()) else {
            remove(accountId: accountId)
            return nil
        }
        // The submission time comes from the device clock, which may run ahead of the chain's
        let earliestTimestamp = entry.startedAt - Int64(MINT_CARD_CLOCK_TOLERANCE * 1_000)
        let outcomes = activities.compactMap { activity -> (outcome: MintOutcome, transaction: ApiTransactionActivity)? in
            guard activity.isConfirmedOrCompleted,
                  activity.timestamp >= earliestTimestamp,
                  activity.shouldHide != true,
                  !entry.excludedActivityIds.contains(activity.id),
                  !(activity.externalMsgHashNorm.map(entry.excludedActivityIds.contains) ?? false),
                  let outcome = Self.mintOutcome(of: activity),
                  case .transaction(let transaction) = activity
            else { return nil }
            return (outcome, transaction)
        }
        if let delivery = outcomes.first(where: { $0.outcome == .delivery })?.transaction, let nft = delivery.nft {
            remove(accountId: accountId)
            return Self.isSentLater(nft: nft, delivery: delivery, activities: activities) ? .mintedAndSent : .minted(nft)
        }
        if outcomes.contains(where: { $0.outcome == .refund }) {
            remove(accountId: accountId)
            return .refunded
        }
        return nil
    }

    private enum MintOutcome {
        case delivery
        case refund
    }

    /// Whether an activity delivers a card or refunds a payment, whatever its status, so that an old one still
    /// pending at the payment stays excluded once confirmed
    private static func mintOutcome(of activity: ApiActivity) -> MintOutcome? {
        guard !activity.isLocal,
              case .transaction(let transaction) = activity,
              transaction.isIncoming,
              transaction.type != .nftTrade,
              getChainByTokenId(transaction.tokenId) == .ton
        else { return nil }
        if transaction.nft?.chain == .ton && transaction.nft?.collectionAddress == MW_CARDS_COLLECTION {
            return .delivery
        }
        if transaction.isMintCardRefund {
            return .refund
        }
        return nil
    }

    /// A history read after a relaunch may already hold the card leaving the wallet. Only a confirmed departure
    /// counts: a pending send may still fail and leave the card here.
    private static func isSentLater(nft: ApiNft, delivery: ApiTransactionActivity, activities: some Collection<ApiActivity>) -> Bool {
        activities.contains { activity in
            guard !activity.isLocal,
                  activity.isConfirmedOrCompleted,
                  activity.shouldHide != true,
                  case .transaction(let transaction) = activity,
                  transaction.id != delivery.id,
                  transaction.timestamp >= delivery.timestamp,
                  // An auction start or cancel only lists the card or takes it off sale
                  transaction.type != .nftAuctionStart,
                  transaction.type != .nftAuctionCancel,
                  transaction.nft?.chain == nft.chain,
                  transaction.nft?.address == nft.address
            else { return false }
            // For a marketplace trade `isIncoming` is the direction of the payment, not of the NFT
            return transaction.type == .nftTrade ? transaction.isIncoming : !transaction.isIncoming
        }
    }

    /// Saved under the lock, so a concurrent change can't save an older state over a newer one
    private func update(_ body: (inout [String: Entry]) -> Void) {
        withMutation(keyPath: \.entryByAccountId) {
            entryByAccountId.withLock { state in
                body(&state)
                defaults.set(state.mapValues(Self.encode), forKey: Self.storageKey)
            }
        }
    }

    private static func encode(_ entry: Entry) -> [String: Any] {
        [startedAtField: entry.startedAt, excludedActivityIdsField: entry.excludedActivityIds.sorted()]
    }

    /// Entries saved before the excluded ids were kept are the bare start time
    private static func decode(_ value: Any) -> Entry? {
        if let startedAt = value as? NSNumber {
            return Entry(startedAt: startedAt.int64Value, excludedActivityIds: [])
        }
        guard let fields = value as? [String: Any],
              let startedAt = (fields[startedAtField] as? NSNumber)?.int64Value
        else { return nil }
        return Entry(startedAt: startedAt, excludedActivityIds: Set(fields[excludedActivityIdsField] as? [String] ?? []))
    }

    private static func isPending(startedAt: Int64, now: Date) -> Bool {
        now.timeIntervalSince1970 * 1_000 - Double(startedAt) < MINT_CARD_PENDING_TIMEOUT * 1_000
    }
}
