import Dependencies
import Foundation
import GRDB
import Testing
@testable import WalletCore

struct ReserveKeyPublicationTests {
    @MainActor
    @Test(.timeLimit(.minutes(1)))
    func onlyTheLastCheckOfAnUnsentDraftCanConfirmADifferentBody() async throws {
        let db = try DatabaseQueue()
        try makeMigrator().migrate(db)
        try await db.write { db in
            for id in ["first", "sent"] {
                try MAccount(id: id, title: id, type: .mnemonic, byChain: ["ton": AccountChain(address: "wallet")]).insert(db)
            }
        }
        let store = AccountSettingsStore()
        await store.use(db: db)
        let draft = ApiReserveKeyPublication(address: "wallet", bodyHash: "indexed")
        let found = ApiReserveKeyPublication(address: "wallet", bodyHash: "legacy", txHash: "tx")
        await withDependencies {
            $0[AccountSettingsStore.self] = store
        } operation: {
            let first = store.for(accountId: "first")
            first.rememberReserveKeyPublication(draft, walletAddress: "wallet")
            first.rememberReserveKeyPublication(found, walletAddress: "wallet")
            first.rememberReserveKeyPublication(found, walletAddress: "wallet", preparedBodyHash: "previous")
            first.rememberReserveKeyPublication(found, walletAddress: "other", preparedBodyHash: "indexed")
            #expect(first.reserveKeyRegistration == draft)

            first.rememberReserveKeyPublication(found, walletAddress: "wallet", preparedBodyHash: "indexed")
            #expect(first.reserveKeyRegistration == found)

            let sent = store.for(accountId: "sent")
            sent.rememberReserveKeyPublication(draft, walletAddress: "wallet")
            await sent.markReserveKeySubmitted(bodyHash: "indexed")
            let submitted = sent.reserveKeyRegistration
            #expect(submitted?.submittedAt != nil)
            sent.rememberReserveKeyPublication(found, walletAddress: "wallet", preparedBodyHash: "indexed")
            #expect(sent.reserveKeyRegistration == submitted)
        }

        let saved = try await ValueObservation.tracking {
            try MAccountSettings.fetchOne($0, key: "first")
        }.values(in: db).first { @Sendable in $0?.reserveKeyRegistration == found }
        #expect(saved != nil)

        // The settings write scheduled for the draft can reach the database after the confirmation.
        var delayed = MAccountSettings(accountId: "first", settingsDict: [:])
        delayed.reserveKeyRegistration = draft
        await store.persist(delayed)
        let reloaded = AccountSettingsStore()
        await reloaded.use(db: db)
        #expect(reloaded.for(accountId: "first").reserveKeyRegistration == found)
    }

    @Test func readsTheSendingTimeClassicWroteInMilliseconds() throws {
        // `Date.now()` in Classic at 2026-12-13 00:00 UTC
        let classicSettings: [String: Any] = [
            "reserveKeyRegistration": [
                "address": "UQwallet",
                "bodyHash": "body",
                "submittedAt": 1_797_120_000_000,
            ],
        ]

        let settings = MAccountSettings(accountId: "first", settingsDict: classicSettings)

        let expected = try #require(ISO8601DateFormatter().date(from: "2026-12-13T00:00:00Z"))
        #expect(settings.reserveKeyRegistration?.submissionDate == expected)
    }
}
