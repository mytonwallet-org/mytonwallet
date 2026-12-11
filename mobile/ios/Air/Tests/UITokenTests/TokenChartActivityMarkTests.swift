import Foundation
import Testing
import WalletCore
@testable import UIToken

@Suite @MainActor
struct TokenChartActivityMarkTests {
    private static let tokenId = "chart-token"
    private static let otherTokenId = "other-token"
    private let history: [[Double]] = [[100, 10], [200, 20], [300, 40]]
    private static let refundedCex =
        #","cex":{"payinAddress":"in","payoutAddress":"out","status":"refunded","transactionId":"cex"}"#

    @Test func marksSwapsTransfersAndStakingOfTheToken() throws {
        let activities = [
            try swap(id: "buy", time: 150, from: Self.otherTokenId, to: Self.tokenId),
            try swap(id: "sell", time: 250, from: Self.tokenId, to: Self.otherTokenId),
            try transaction(id: "received", time: 200, amount: "5", isIncoming: true),
            try transaction(id: "sent", time: 300, amount: "-5", isIncoming: false),
            try transaction(id: "stake", time: 120, amount: "-5", isIncoming: false, type: "stake"),
            try transaction(id: "unstake", time: 180, amount: "5", isIncoming: true, type: "unstake"),
        ]

        let marks = TokenChartActivityMark.marks(history: history, activities: activities, tokenId: Self.tokenId)

        #expect(marks == [
            .init(id: "buy", timestamp: 150, value: 15, kind: .swap, isIncoming: true),
            .init(id: "sell", timestamp: 250, value: 30, kind: .swap, isIncoming: false),
            .init(id: "received", timestamp: 200, value: 20, kind: .transfer, isIncoming: true),
            .init(id: "sent", timestamp: 300, value: 40, kind: .transfer, isIncoming: false),
            .init(id: "stake", timestamp: 120, value: 12, kind: .staking, isIncoming: false),
            .init(id: "unstake", timestamp: 180, value: 18, kind: .staking, isIncoming: true),
        ])
    }

    @Test func leavesOutWhatTheChartDoesNotMark() throws {
        let activities = [
            try transaction(id: "marked", time: 200, amount: "5", isIncoming: true),
            try transaction(id: "failed", time: 200, amount: "5", isIncoming: true, status: "failed"),
            try transaction(id: "zero", time: 200, amount: "0", isIncoming: true),
            try transaction(id: "contract", time: 200, amount: "-5", isIncoming: false, type: "callContract"),
            try transaction(id: "excess", time: 200, amount: "5", isIncoming: true, type: "excess"),
            try transaction(id: "other-token", time: 200, amount: "5", isIncoming: true, tokenId: Self.otherTokenId),
            try swap(id: "failed-swap", time: 200, from: Self.otherTokenId, to: Self.tokenId, status: "failed"),
            try swap(id: "expired-swap", time: 200, from: Self.otherTokenId, to: Self.tokenId, status: "expired"),
            try swap(id: "canceled-swap", time: 200, from: Self.otherTokenId, to: Self.tokenId,
                     extra: #","isCanceled":true"#),
            try swap(id: "refunded-cex-swap", time: 200, from: Self.otherTokenId, to: Self.tokenId, status: "pending",
                     extra: Self.refundedCex),
            try swap(id: "self-swap", time: 200, from: Self.tokenId, to: Self.tokenId),
            try swap(id: "other-swap", time: 200, from: Self.otherTokenId, to: "third-token"),
        ]

        let marks = TokenChartActivityMark.marks(history: history, activities: activities, tokenId: Self.tokenId)

        #expect(marks.map(\.id) == ["marked"])
    }

    @Test func putsAMarkNewerThanTheLastPointOnItAndLeavesOutOneOlderThanTheFirst() throws {
        let activities = [
            try transaction(id: "newer", time: 400, amount: "5", isIncoming: true),
            try transaction(id: "older", time: 50, amount: "5", isIncoming: true),
            try transaction(id: "first", time: 100, amount: "5", isIncoming: true),
        ]

        let marks = TokenChartActivityMark.marks(history: history, activities: activities, tokenId: Self.tokenId)

        #expect(marks.map(\.id) == ["newer", "first"])
        #expect(marks.map(\.value) == [40, 10])
        #expect(marks.first?.timestamp == 400)
    }

    @Test func marksNothingWithoutHistory() throws {
        let activities = [try transaction(id: "received", time: 200, amount: "5", isIncoming: true)]

        #expect(TokenChartActivityMark.marks(history: [], activities: activities, tokenId: Self.tokenId).isEmpty)
    }

    private func transaction(id: String, time: Int, amount: String, isIncoming: Bool, type: String? = nil,
                             tokenId: String = TokenChartActivityMarkTests.tokenId, status: String = "completed",
                             extra: String = "") throws -> ApiActivity {
        let type = type.map { #","type":"\#($0)""# } ?? ""
        return try decode("""
            {"kind":"transaction","id":"\(id)","timestamp":\(time * 1000),"amount":"\(amount)","fromAddress":"from",
            "toAddress":"to","fee":"0","tokenId":"\(tokenId)","isIncoming":\(isIncoming),"status":"\(status)"\(type)\(extra)}
            """)
    }

    private func swap(id: String, time: Int, from: String, to: String, status: String = "completed",
                      extra: String = "") throws -> ApiActivity {
        try decode("""
            {"kind":"swap","id":"\(id)","timestamp":\(time * 1000),"from":"\(from)","fromAmount":"1","to":"\(to)",
            "toAmount":"2","status":"\(status)","transactionIds":{}\(extra)}
            """)
    }

    private func decode(_ json: String) throws -> ApiActivity {
        try JSONDecoder().decode(ApiActivity.self, from: Data(json.utf8))
    }
}
