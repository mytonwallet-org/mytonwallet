import Foundation
import Testing
@testable import WalletCore
import WalletContext

@Suite
struct ActivityTransactionHashTests {
    @Test
    func `local transfer whose hash is not a transaction yet has no transaction hash`() throws {
        #expect(try makeTransfer(id: "0xuserop:local", extra: #","extra":{"isHashPending":true}"#).hasTransactionHash == false)
    }

    @Test
    func `local transfer without the pending mark keeps its hash`() throws {
        #expect(try makeTransfer(id: "0xuserop:local", extra: "").hasTransactionHash)
    }

    @Test
    func `chain transfer keeps its hash whatever its extra says`() throws {
        #expect(try makeTransfer(id: "0xtx", extra: #","extra":{"isHashPending":true}"#).hasTransactionHash)
    }

    private func makeTransfer(id: String, extra: String) throws -> ApiActivity {
        try JSONDecoder().decode(ApiActivity.self, from: Data("""
            {"kind":"transaction","id":"\(id)","timestamp":1000,"amount":"-5000000",
            "fromAddress":"from","toAddress":"to","fee":"0","tokenId":"ethereum:0xusdc","isIncoming":false,
            "status":"pending"\(extra)}
            """.utf8))
    }
}
