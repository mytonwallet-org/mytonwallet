import Foundation
import Testing
@testable import WalletCore
import WalletContext

@Suite("Activity Token TokenIds")
struct ActivityTokenIdTests {
    @Test
    func `backend swap token address is indexed by resolved token tokenId`() throws {
        let activity = try makeSwapActivity(to: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB")

        let idsByTokenId = buildActivityIdsByTokenId([activity])

        #expect(idsByTokenId[TONCOIN_TOKEN_ID] == ["swap-usdt-solana:backend-swap"])
        #expect(idsByTokenId[SOLANA_USDT_MAINNET_TOKEN_ID] == ["swap-usdt-solana:backend-swap"])
        #expect(idsByTokenId["Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"] == nil)
        #expect(activity.shouldIncludeForTokenId(SOLANA_USDT_MAINNET_TOKEN_ID))
    }

    private func makeSwapActivity(to: String) throws -> ApiActivity {
        let json = """
        {
          "kind": "swap",
          "id": "swap-usdt-solana:backend-swap",
          "timestamp": 1770000000,
          "from": "\(TONCOIN_TOKEN_ID)",
          "fromAmount": "0.00045",
          "to": "\(to)",
          "toAmount": "33.58",
          "transactionIds": {},
          "status": "completed"
        }
        """

        return try JSONDecoder().decode(ApiActivity.self, from: Data(json.utf8))
    }
}
