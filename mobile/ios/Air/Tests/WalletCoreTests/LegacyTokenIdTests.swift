import Foundation
import Testing
import WalletContext
@testable import WalletCore
@testable import WalletCoreTypes

@MainActor
@Suite("Legacy token IDs")
struct LegacyTokenIdTests {
    @Test
    func resolvesLegacyTokenIdsOfOldLinks() throws {
        let address = "EQAvlWFDxGF2lXm67y4yzC17wYKD9A0guwPkMs1gOsM__NOT"
        let urls = [
            "mtw://send/ton:?token=tron-tr7nhqjekq&amount=1",
            "mtw://token/toncoin",
            "ton://transfer/\(address)?amount=1000000&token=ton-eqcxe6mutq",
            "mtw://transfer/\(address)?amount=1000000&token=ton-eqcxe6mutq",
            "mtw://swap?in=toncoin&out=ton-eqcxe6mutq",
            "mtw://buy-with-crypto?in=toncoin",
        ]
        let resolved = try urls.map { value in
            let url = try #require(URL(string: value))
            return try #require(Deeplink(url: url))
        }

        guard case .send(_, _, _, _, _, let sendTokenId, _) = resolved[0] else { Issue.record("Expected send deeplink"); return }
        #expect(sendTokenId == TRON_USDT_TOKEN_ID)
        guard case .tokenId(let screenTokenId) = resolved[1] else { Issue.record("Expected token deeplink"); return }
        #expect(screenTokenId == TONCOIN_TOKEN_ID)
        for transfer in resolved[2...3] {
            guard case .invoice(_, let amount, _, _, let transferToken, _, _) = transfer else {
                Issue.record("Expected transfer deeplink")
                return
            }
            #expect(transferToken == TON_USDT_TOKEN_ID)
            #expect(amount == 1_000_000)
        }
        guard case .swap(let from, let to, _) = resolved[4] else { Issue.record("Expected swap deeplink"); return }
        #expect(from == TONCOIN_TOKEN_ID)
        #expect(to == TON_USDT_TOKEN_ID)
        guard case .swap(let buyFrom, let buyTo, _) = resolved[5] else { Issue.record("Expected swap deeplink"); return }
        #expect(buyFrom == TONCOIN_TOKEN_ID)
        #expect(buyTo == nil)
    }
}
