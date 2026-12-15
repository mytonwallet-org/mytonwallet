import Foundation
import Testing
@testable import WalletCore

struct ReserveKeyPublicationTests {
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
