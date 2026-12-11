import Foundation
import Testing
@testable import WalletCore

@Suite("Explorer URL conversion")
struct ExplorerUrlConversionTests {
    private let traceIdHex = "cd3547d822b1f33e5825572709b9ac95e64d46680cde5fc6e5ae489ecec83b27"
    private let traceId = "zTVH2CKx8z5YJVcnCbmsleZNRmgM3l/G5a5Ins7IOyc="
    private let messageHashHex = "f0ba363519a627caeda1d41d8cc7c14ba21287e719e3a8b424471e49daffcc11"
    private let address = "EQAIsixsrb93f9kDyplo_bK5OdgW5r0WCcIJZdGOUG1B282S"

    @Test
    func `a transaction hash that is not the trace ID stays on explorers that find message hashes`() throws {
        let url = try #require(URL(string: "https://tonscan.org/tx/\(messageHashHex)?source=mtw"))

        #expect(ExplorerHelper.convertExplorerUrl(url, toExplorerId: "actonscan") == nil)
        #expect(ExplorerHelper.convertExplorerUrl(url, toExplorerId: "actonscan", traceId: traceId) == nil)
        #expect(
            ExplorerHelper.convertExplorerUrl(url, toExplorerId: "tonviewer")?.absoluteString
                == "https://tonviewer.com/transaction/\(messageHashHex)"
        )
    }

    @Test
    func `the trace ID converts to Actonscan`() throws {
        let url = try #require(URL(string: "https://tonscan.org/tx/\(traceIdHex.uppercased())?source=mtw"))

        #expect(
            ExplorerHelper.convertExplorerUrl(url, toExplorerId: "actonscan", traceId: traceId)?.absoluteString
                == "https://actonscan.com/tx/\(traceIdHex.uppercased())?network=mainnet"
        )
    }

    @Test
    func `pages other than transactions convert to Actonscan`() throws {
        let url = try #require(URL(string: "https://tonscan.org/address/\(address)?source=mtw"))

        #expect(
            ExplorerHelper.convertExplorerUrl(url, toExplorerId: "actonscan")?.absoluteString
                == "https://actonscan.com/address/\(address)?network=mainnet"
        )
    }
}
