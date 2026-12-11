import Foundation
import Testing
@testable import WalletCore

@Suite
struct ActivityLocalTransferChainRowTests {
    @Test
    func `chain row of the message and amount of a local transfer stands for it`() throws {
        let local = try makeTransfer(id: "hash:local", amount: "-5000000", status: "pendingTrusted")
        let confirmed = try makeTransfer(id: "trace:1-action", amount: "-5000000", status: "completed")

        #expect(getIsChainRowOfLocalTransfer(confirmed, local: local))
    }

    @Test
    func `another transfer of the same message does not stand for it`() throws {
        let local = try makeTransfer(id: "hash:0:local", amount: "-5000000", status: "pendingTrusted")
        let otherTransfer = try makeTransfer(id: "trace:1-action", amount: "-7000000", status: "completed")

        #expect(!getIsChainRowOfLocalTransfer(otherTransfer, local: local))
    }

    private func makeTransfer(id: String, amount: String, status: String) throws -> ApiActivity {
        try JSONDecoder().decode(ApiActivity.self, from: Data("""
            {"kind":"transaction","id":"\(id)","externalMsgHashNorm":"hash","timestamp":1000,"amount":"\(amount)",
            "fromAddress":"from","toAddress":"to","fee":"0","tokenId":"ton:native","isIncoming":false,
            "status":"\(status)"}
            """.utf8))
    }
}
