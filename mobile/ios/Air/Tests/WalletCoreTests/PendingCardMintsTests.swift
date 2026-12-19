import Dependencies
import Foundation
import GRDB
import Perception
import Testing
import WalletContext
@testable import WalletCore

@Suite("Minted card installation")
struct PendingCardMintsTests {
    private let start = Date(timeIntervalSince1970: 100.5)
    private let hourLater: @Sendable () -> Date = { Date(timeIntervalSince1970: 3_700) }
    /// The store of this test's mints, which every relaunch in the test reads again
    private let storage = TemporaryUserDefaults()

    @Test
    func `mint visibility is observable and clears on delivery refund removal and reset`() {
        let pending = makePending()
        let changed = UnfairLock(initialState: false)
        withPerceptionTracking {
            #expect(!pending.isMinting(accountId: "minting"))
        } onChange: {
            changed.withLock { $0 = true }
        }
        pending.recordSubmission(accountId: "minting", since: start)
        #expect(changed.withLock { $0 })
        #expect(pending.isMinting(accountId: "minting"))
        #expect(!pending.isMinting(accountId: "other"))

        changed.withLock { $0 = false }
        withPerceptionTracking {
            #expect(pending.isMinting(accountId: "minting"))
        } onChange: {
            changed.withLock { $0 = true }
        }
        #expect(pending.consume(accountId: "minting", activities: [activity(nft: card())]) == .minted(card()))
        #expect(changed.withLock { $0 })
        #expect(!pending.isMinting(accountId: "minting"))

        pending.recordSubmission(accountId: "minting", since: start)
        #expect(pending.consume(accountId: "minting", activities: [activity(from: MINT_CARD_ADDRESS, comment: MINT_CARD_REFUND_COMMENT)]) == .refunded)
        #expect(!pending.isMinting(accountId: "minting"))
        pending.recordSubmission(accountId: "minting", since: start)
        pending.recordSubmission(accountId: "other", since: start)
        pending.remove(accountId: "minting")
        #expect(!pending.isMinting(accountId: "minting"))
        #expect(pending.isMinting(accountId: "other"))
        pending.removeAll()
        #expect(!pending.isMinting(accountId: "other"))
    }

    @Test
    func `delivery is scoped to the minting account and consumed only once`() {
        let pending = makePending()
        pending.recordSubmission(accountId: "minting", since: start)
        let delivery = activity(nft: card())
        #expect(pending.consume(accountId: "other", activities: [delivery]) == nil)
        #expect(pending.consume(accountId: "minting", activities: [delivery]) == .minted(card()))
        #expect(pending.consume(accountId: "minting", activities: [delivery]) == nil)
    }

    @Test
    func `history and unconfirmed or unrelated transfers do not complete a mint`() {
        let pending = makePending()
        pending.recordSubmission(accountId: "minting", since: start)
        let unrelated = ApiNft(chain: .ton, address: "other-nft", collectionAddress: "other", isOnSale: false)
        let ignored = [
            // Earlier than a device clock running ahead of the chain explains
            activity(nft: card(), timestamp: 100_000 - Int64(MINT_CARD_CLOCK_TOLERANCE * 1_000) - 1),
            activity(nft: card(), status: .pending),
            activity(nft: card(), status: .pendingTrusted),
            activity(nft: card(), status: .failed),
            activity(nft: card(), id: "mint:local", status: .confirmed),
            activity(nft: card(), isIncoming: false),
            activity(nft: card(), type: .nftTrade),
            activity(nft: unrelated),
            activity(nft: card(), tokenId: "tron:native"),
        ]
        for activity in ignored {
            #expect(pending.consume(accountId: "minting", activities: [activity]) == nil)
        }
        // Also covers a delivery already cached when the submission callback runs.
        #expect(pending.consume(accountId: "minting", activities: ignored + [activity(nft: card())]) == .minted(card()))
    }

    @Test
    func `only a confirmed refund from the mint contract clears the pending upgrade`() {
        let pending = makePending()
        pending.recordSubmission(accountId: "minting", since: start)
        #expect(pending.consume(accountId: "minting", activities: [activity(comment: MINT_CARD_REFUND_COMMENT)]) == nil)
        #expect(pending.consume(accountId: "minting", activities: [activity(from: MINT_CARD_ADDRESS, comment: "Other")]) == nil)
        #expect(pending.consume(accountId: "minting", activities: [activity(from: MINT_CARD_ADDRESS, comment: MINT_CARD_REFUND_COMMENT, status: .pending)]) == nil)
        #expect(pending.consume(accountId: "minting", activities: [activity(from: MINT_CARD_ADDRESS, comment: MINT_CARD_REFUND_COMMENT)]) == .refunded)
        #expect(pending.consume(accountId: "minting", activities: [activity(nft: card())]) == nil)
    }

    @Test
    func `delivery takes precedence over a refund in the same update as on web`() {
        let pending = makePending()
        pending.recordSubmission(accountId: "minting", since: start)
        #expect(pending.consume(accountId: "minting", activities: [
            activity(from: MINT_CARD_ADDRESS, comment: MINT_CARD_REFUND_COMMENT),
            activity(nft: card()),
        ]) == .minted(card()))
    }

    @Test
    func `removing an account clears its pending mint only`() {
        let pending = makePending()
        pending.recordSubmission(accountId: "removed", since: start)
        pending.recordSubmission(accountId: "kept", since: start)
        pending.remove(accountId: "removed")
        #expect(pending.consume(accountId: "removed", activities: [activity(nft: card())]) == nil)
        #expect(pending.consume(accountId: "kept", activities: [activity(nft: card())]) == .minted(card()))
    }

    @Test
    func `a pending mint survives a relaunch and is forgotten 24 hours after the payment`() throws {
        let defaults = storage.defaults
        PendingCardMints(defaults: defaults, now: hourLater).recordSubmission(accountId: "minting", since: start)
        // The payment was stamped at 100 s, the whole second before it was sent
        let relaunched = PendingCardMints(defaults: defaults, now: { Date(timeIntervalSince1970: 100 + 24 * 3600 - 1) })
        #expect(relaunched.isMinting(accountId: "minting"))
        #expect(relaunched.consume(accountId: "minting", activities: [activity(nft: card())]) == .minted(card()))
        #expect(!PendingCardMints(defaults: defaults, now: hourLater).isMinting(accountId: "minting"))

        PendingCardMints(defaults: defaults, now: hourLater).recordSubmission(accountId: "minting", since: start)
        let expired = PendingCardMints(defaults: defaults, now: { Date(timeIntervalSince1970: 100 + 24 * 3600) })
        #expect(!expired.isMinting(accountId: "minting"))
        #expect(expired.consume(accountId: "minting", activities: [activity(nft: card())]) == nil)
    }

    @Test
    func `a mint expires while the app runs and its late card is not installed`() throws {
        let clock = UnfairLock(initialState: Date(timeIntervalSince1970: 200))
        let pending = makePending(now: { clock.withLock { $0 } })
        pending.recordSubmission(accountId: "minting", since: start)
        #expect(pending.isMinting(accountId: "minting"))
        clock.withLock { $0 = Date(timeIntervalSince1970: 100 + 24 * 3600) }
        #expect(!pending.isMinting(accountId: "minting"))
        #expect(pending.consume(accountId: "minting", activities: [activity(nft: card())]) == nil)
    }

    @Test
    func `a running mint tells its observers when it expires`() async throws {
        let clock = UnfairLock(initialState: Date(timeIntervalSince1970: 200))
        let slept = UnfairLock<[TimeInterval]>(initialState: [])
        let pending = PendingCardMints(defaults: storage.defaults, now: { clock.withLock { $0 } }, sleep: { delay in
            slept.withLock { $0.append(delay) }
            clock.withLock { $0 = $0.addingTimeInterval(delay) }
        })
        pending.recordSubmission(accountId: "minting", since: start)
        let changed = UnfairLock(initialState: false)
        withPerceptionTracking {
            #expect(pending.isMinting(accountId: "minting"))
        } onChange: {
            changed.withLock { $0 = true }
        }
        for _ in 0..<200 where !changed.withLock({ $0 }) {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(changed.withLock { $0 })
        // Paid at 100 s and checked at 200 s, the mint runs out 24 hours after the payment
        #expect(slept.withLock { $0 } == [86_300])
        #expect(!pending.isMinting(accountId: "minting"))
    }

    @Test
    func `removing an account or resetting forgets its pending mint after a relaunch`() throws {
        let defaults = storage.defaults
        let pending = PendingCardMints(defaults: defaults, now: hourLater)
        pending.recordSubmission(accountId: "removed", since: start)
        pending.recordSubmission(accountId: "kept", since: start)
        pending.remove(accountId: "removed")
        #expect(!PendingCardMints(defaults: defaults, now: hourLater).isMinting(accountId: "removed"))
        #expect(PendingCardMints(defaults: defaults, now: hourLater).isMinting(accountId: "kept"))
        pending.removeAll()
        #expect(!PendingCardMints(defaults: defaults, now: hourLater).isMinting(accountId: "kept"))
    }

    @Test
    func `a card stamped minutes before the payment by a device clock running ahead completes the mint`() {
        let pending = makePending()
        pending.recordSubmission(accountId: "minting", since: start)
        #expect(pending.consume(accountId: "minting", activities: [activity(nft: card(), timestamp: 100_000 - 3 * 60_000)]) == .minted(card()))
    }

    @Test
    func `a refund from before the payment does not end a retry made minutes later`() {
        let pending = makePending()
        pending.recordSubmission(accountId: "minting", since: start, priorOutcomeIds: PendingCardMints.outcomeIds(in: [earlierRefund]))
        #expect(pending.consume(accountId: "minting", activities: [earlierRefund]) == nil)
        #expect(pending.isMinting(accountId: "minting"))
    }

    @Test
    func `a card delivered before the payment does not end the mint of the next one`() {
        let pending = makePending()
        pending.recordSubmission(accountId: "minting", since: start, priorOutcomeIds: PendingCardMints.outcomeIds(in: [earlierDelivery]))
        #expect(pending.consume(accountId: "minting", activities: [earlierDelivery]) == nil)
        #expect(pending.isMinting(accountId: "minting"))
    }

    @Test
    func `a card or refund new since the payment still ends the mint next to the earlier ones`() {
        let pending = makePending()
        let earlier = [earlierDelivery, earlierRefund]
        pending.recordSubmission(accountId: "minting", since: start, priorOutcomeIds: PendingCardMints.outcomeIds(in: earlier))
        #expect(pending.consume(accountId: "minting", activities: earlier + [activity(nft: card(), timestamp: 101_000)]) == .minted(card()))

        pending.recordSubmission(accountId: "minting", since: start, priorOutcomeIds: PendingCardMints.outcomeIds(in: earlier))
        let refund = activity(timestamp: 101_000, id: "refund", from: MINT_CARD_ADDRESS, comment: MINT_CARD_REFUND_COMMENT)
        #expect(pending.consume(accountId: "minting", activities: earlier + [refund]) == .refunded)

        // Not in the history at the payment, so a device clock running ahead explains its earlier stamp
        pending.recordSubmission(accountId: "minting", since: start, priorOutcomeIds: PendingCardMints.outcomeIds(in: earlier))
        #expect(pending.consume(accountId: "minting", activities: earlier + [activity(nft: card(), timestamp: 100_000 - 3 * 60_000)]) == .minted(card()))

        // Came while the payment was sent, so after the snapshot and before the record, and stamped before the payment
        // by a device clock running ahead
        let priorOutcomeIds = PendingCardMints.outcomeIds(in: earlier)
        let cameWhileSending = activity(nft: card(), timestamp: 100_000 - 3 * 60_000, id: "came-while-sending")
        pending.recordSubmission(accountId: "minting", since: start, priorOutcomeIds: priorOutcomeIds)
        #expect(pending.consume(accountId: "minting", activities: earlier + [cameWhileSending]) == .minted(card()))
    }

    @Test
    func `a refund pending at the payment and confirmed under another id after a relaunch does not end the mint`() {
        let defaults = storage.defaults
        let pendingRefund = activity(
            timestamp: 100_000 - 2 * 60_000, id: "pending-refund", from: MINT_CARD_ADDRESS,
            comment: MINT_CARD_REFUND_COMMENT, status: .pending, messageHash: "earlier-payment-hash"
        )
        PendingCardMints(defaults: defaults, now: hourLater)
            .recordSubmission(accountId: "minting", since: start, priorOutcomeIds: PendingCardMints.outcomeIds(in: [pendingRefund]))

        let relaunched = PendingCardMints(defaults: defaults, now: hourLater)
        let confirmedRefund = activity(
            timestamp: 100_000 - 2 * 60_000, id: "confirmed-refund", from: MINT_CARD_ADDRESS,
            comment: MINT_CARD_REFUND_COMMENT, messageHash: "earlier-payment-hash"
        )
        #expect(relaunched.consume(accountId: "minting", activities: [confirmedRefund]) == nil)
        #expect(relaunched.isMinting(accountId: "minting"))

        let ownRefund = activity(
            timestamp: 101_000, id: "own-refund", from: MINT_CARD_ADDRESS,
            comment: MINT_CARD_REFUND_COMMENT, messageHash: "own-payment-hash"
        )
        #expect(relaunched.consume(accountId: "minting", activities: [confirmedRefund, ownRefund]) == .refunded)
        #expect(!relaunched.isMinting(accountId: "minting"))
    }

    @Test
    func `the cards and refunds from before the payment stay excluded after a relaunch`() {
        let defaults = storage.defaults
        let earlier = [earlierDelivery, earlierRefund]
        PendingCardMints(defaults: defaults, now: hourLater).recordSubmission(accountId: "minting", since: start, priorOutcomeIds: PendingCardMints.outcomeIds(in: earlier))
        let relaunched = PendingCardMints(defaults: defaults, now: hourLater)
        #expect(relaunched.consume(accountId: "minting", activities: earlier) == nil)
        #expect(relaunched.isMinting(accountId: "minting"))
        #expect(PendingCardMints(defaults: defaults, now: hourLater).consume(accountId: "minting", activities: earlier + [activity(nft: card())]) == .minted(card()))

        // Saved by a build that kept only the start time
        defaults.set(["minting": NSNumber(value: Int64(100_000))], forKey: "cardMints.startedAtByAccountId.v1")
        let legacy = PendingCardMints(defaults: defaults, now: hourLater)
        #expect(legacy.isMinting(accountId: "minting"))
        #expect(legacy.consume(accountId: "minting", activities: [activity(nft: card())]) == .minted(card()))
    }

    @Test
    func `a card the history already shows sent away ends the mint without being installed`() {
        let pending = makePending()
        pending.recordSubmission(accountId: "minting", since: start)
        let delivery = activity(nft: card(), timestamp: 101_000)
        let failedSend = activity(nft: card(), timestamp: 102_000, id: "failed-send", status: .failed, isIncoming: false)
        #expect(pending.consume(accountId: "minting", activities: [failedSend, delivery]) == .minted(card()))

        // A send still pending may fail and leave the card in the wallet
        pending.recordSubmission(accountId: "minting", since: start)
        let pendingSend = activity(nft: card(), timestamp: 102_000, id: "pending-send", status: .pending, isIncoming: false)
        #expect(pending.consume(accountId: "minting", activities: [pendingSend, delivery]) == .minted(card()))
        pending.recordSubmission(accountId: "minting", since: start)
        let localSend = activity(nft: card(), timestamp: 102_000, id: "send:local", isIncoming: false)
        #expect(pending.consume(accountId: "minting", activities: [localSend, delivery]) == .minted(card()))
        // A listing's transfer between two other wallets is hidden and never moved our card
        pending.recordSubmission(accountId: "minting", since: start)
        let hiddenTransfer = activity(nft: card(), timestamp: 102_000, id: "hidden-transfer", isIncoming: false, isHidden: true)
        #expect(pending.consume(accountId: "minting", activities: [hiddenTransfer, delivery]) == .minted(card()))
        // Listing the card or taking it off sale leaves it in the wallet
        for type in [ApiTransactionType.nftAuctionStart, .nftAuctionCancel] {
            pending.recordSubmission(accountId: "minting", since: start)
            let auction = activity(nft: card(), timestamp: 102_000, id: "auction", isIncoming: false, type: type)
            #expect(pending.consume(accountId: "minting", activities: [auction, delivery]) == .minted(card()))
        }

        pending.recordSubmission(accountId: "minting", since: start)
        let sale = activity(nft: card(), timestamp: 102_000, id: "sale", type: .nftTrade)
        #expect(pending.consume(accountId: "minting", activities: [sale, delivery]) == .mintedAndSent)
        #expect(!pending.isMinting(accountId: "minting"))

        pending.recordSubmission(accountId: "minting", since: start)
        let send = activity(nft: card(), timestamp: 102_000, id: "send", isIncoming: false)
        #expect(pending.consume(accountId: "minting", activities: [send, delivery]) == .mintedAndSent)
    }

    @Test @MainActor
    func `a minted card replaces the existing background and accent on its account`() async throws {
        let db = try DatabaseQueue()
        try makeMigrator().migrate(db)
        try await db.write { db in
            for accountId in ["minting", "other"] {
                try MAccount(id: accountId, title: accountId, type: .view, byChain: ["ton": AccountChain(address: accountId)]).insert(db)
            }
        }
        let settingsStore = AccountSettingsStore()
        await settingsStore.use(db: db)
        await withDependencies {
            $0[AccountSettingsStore.self] = settingsStore
            $0.accountStore = _AccountStore(db: db)
        } operation: {
            let settings = settingsStore.for(accountId: "minting")
            let other = settingsStore.for(accountId: "other")
            let oldCard = card(address: "old-card")
            settings.setBackgroundNft(oldCard)
            settings.setAccentColorNft(oldCard)
            other.setBackgroundNft(oldCard)
            other.setAccentColorNft(oldCard)

            let store = _NftStore()
            store.installMwCardIfNeeded(accountId: "minting", nft: card())
            #expect(settings.backgroundNft == oldCard)
            #expect(settings.accentColorNft == oldCard)

            store.installMwCardIfNeeded(accountId: "minting", nft: card(), replacingCurrent: true)
            #expect(settings.backgroundNft == card())
            #expect(settings.accentColorNft == card())
            settings.setAccentColorIndex(index: ACCENT_GOLD_INDEX, for: card())
            settings.setAccentColorIndex(index: ACCENT_SILVER_INDEX, for: oldCard)
            #expect(settings.accentColorIndex == ACCENT_GOLD_INDEX)
            #expect(other.backgroundNft == oldCard)
            #expect(other.accentColorNft == oldCard)
        }
    }

    @Test
    func mintRefundDisplaysFullTokenAmount() throws {
        let refund = try #require(activity(from: MINT_CARD_ADDRESS, comment: MINT_CARD_REFUND_COMMENT).transaction)
        var token = ApiToken.TONCOIN
        token.precision = 1
        let gram = TokenAmount(49_990_000_000, token)
        #expect(gram.formatted(.defaultAdaptive, roundHalfUp: false) != gram.formatted(nil))
        #expect(gram.formatted(refund.activityAmountPreset, roundHalfUp: false) == gram.formatted(nil))
        let usdt = TokenAmount(49_990_001, .TON_USDT)
        let usdtRefund = try #require(activity(from: MINT_CARD_ADDRESS, comment: MINT_CARD_REFUND_COMMENT, tokenId: ApiToken.TON_USDT.tokenId).transaction)
        #expect(usdt.formatted(usdtRefund.activityAmountPreset, roundHalfUp: false) == usdt.formatted(nil))
        for other in [
            activity(from: "sender", comment: MINT_CARD_REFUND_COMMENT),
            activity(from: MINT_CARD_ADDRESS, comment: "Payment"),
            activity(from: MINT_CARD_ADDRESS, comment: MINT_CARD_REFUND_COMMENT, isIncoming: false),
            activity(from: MINT_CARD_ADDRESS, comment: MINT_CARD_REFUND_COMMENT, tokenId: "eth:native"),
        ] {
            let transaction = try #require(other.transaction)
            #expect(transaction.activityAmountPreset == .defaultAdaptive)
        }
    }

    /// Pending mints kept apart from the app's, an hour after the payment unless the clock is given
    private func makePending(now: (@Sendable () -> Date)? = nil) -> PendingCardMints {
        PendingCardMints(defaults: storage.defaults, now: now ?? hourLater)
    }

    /// The card of an earlier mint, delivered two minutes before this payment
    private var earlierDelivery: ApiActivity {
        activity(nft: card(address: "earlier-card"), timestamp: 100_000 - 2 * 60_000, id: "earlier-delivery")
    }

    /// The refund of an earlier attempt, two minutes before this payment
    private var earlierRefund: ApiActivity {
        activity(timestamp: 100_000 - 2 * 60_000, id: "earlier-refund", from: MINT_CARD_ADDRESS, comment: MINT_CARD_REFUND_COMMENT)
    }

    private func card(address: String = "minted-card") -> ApiNft {
        ApiNft(chain: .ton, address: address, collectionAddress: MW_CARDS_COLLECTION, isOnSale: false)
    }

    private func activity(
        nft: ApiNft? = nil,
        timestamp: Int64 = 100_000,
        id: String = "delivery",
        from: String = "sender",
        comment: String? = nil,
        status: ApiTransactionStatus = .completed,
        isIncoming: Bool = true,
        tokenId: String = "ton:native",
        type: ApiTransactionType? = nil,
        messageHash: String? = nil,
        isHidden: Bool? = nil
    ) -> ApiActivity {
        .transaction(.init(
            id: id, kind: "transaction", shouldHide: isHidden, externalMsgHashNorm: messageHash,
            timestamp: timestamp, amount: 0, fromAddress: from, toAddress: "wallet",
            comment: comment, encryptedComment: nil, fee: 0, tokenId: tokenId,
            isIncoming: isIncoming, normalizedAddress: nil, type: type,
            metadata: nil, nft: nft, status: status
        ))
    }
}

/// A store of user defaults of its own, removed with its owner
final class TemporaryUserDefaults {
    private let suiteName = "PendingCardMintsTests-\(UUID().uuidString)"
    let defaults: UserDefaults

    init() {
        defaults = UserDefaults(suiteName: suiteName)!
    }

    deinit {
        defaults.removePersistentDomain(forName: suiteName)
    }
}
