import Foundation
import Testing
@testable import WalletCore

struct UpdateAccountBannersTests {
    @Test func recoveryUpdatePreservesAbsenceAndClearsExplicitFalse() throws {
        func decode(_ extra: String) throws -> ApiUpdate.UpdateAccount {
            try JSONDecoder().decode(ApiUpdate.UpdateAccount.self, from: Data(
                "{\"type\":\"updateAccount\",\"accountId\":\"0-mainnet\",\"chain\":\"ton\"\(extra)}".utf8
            ))
        }
        let unchanged = try decode("")
        #expect(unchanged.mfaRecovery == nil)
        #expect(!unchanged.isMfaRecoveryCleared)
        #expect(try decode(",\"mfaRecovery\":false").isMfaRecoveryCleared)
        let running = try decode(",\"mfaRecovery\":{\"phase\":\"inProgress\",\"blockedUntil\":1810000000}")
        #expect(running.mfaRecovery?.isRunning == true)
        #expect(running.mfaRecovery?.isStartedHere == nil)
        #expect(!running.isMfaRecoveryCleared)
    }

    @Test func skipsInvalidElementsInEachBannerArray() throws {
        let data = Data("""
        {
            "accountId": "account",
            "homeBanners": [
                {
                    "id": "invalid-home",
                    "kind": "infoBanner",
                    "infoBanner": {
                        "title": "Title",
                        "description": "Body",
                        "actionButton": { "title": "Swap", "onClickAction": "openSwap" }
                    }
                },
                {
                    "id": "valid-home",
                    "kind": "infoBanner",
                    "infoBanner": {
                        "title": "Title",
                        "description": "Body",
                        "actionButton": { "title": "Earn", "onClickAction": "openEarn" }
                    }
                }
            ],
            "stakingBanners": [
                {
                    "id": "valid-staking",
                    "kind": "foreignStaking",
                    "linkedBannerId": "valid-home",
                    "infoBanner": {
                        "title": "Title",
                        "description": "Body",
                        "actionButton": { "title": "Unstake", "onClickAction": "unstakeForeign" }
                    }
                },
                {
                    "id": "invalid-staking",
                    "kind": "infoBanner",
                    "infoBanner": {
                        "title": "Title",
                        "description": "Body",
                        "actionButton": { "title": "Swap", "onClickAction": "openSwap" }
                    }
                }
            ]
        }
        """.utf8)

        let update = try JSONDecoder().decode(ApiUpdate.UpdateAccountBanners.self, from: data)

        #expect(update.accountId == "account")
        #expect(update.homeBanners.map(\.id) == ["valid-home"])
        #expect(update.stakingBanners.map(\.id) == ["valid-staking"])
    }
}
