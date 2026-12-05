import Foundation
import Testing
@testable import UISwap
import WalletCore
import WalletContext

@Suite("Swap issue amount precision")
struct SwapIssueAmountPrecisionTests {
    @Test
    func `minimum amounts round up to the token precision`() {
        let twoPrecision = makeToken(precision: 2)
        let zeroPrecision = makeToken(precision: 0)
        let fourPrecision = makeToken(precision: 4)

        let titles = [
            SwapIssue.minimumAmount(1.234375, twoPrecision).buttonTitle,
            SwapIssue.minimumAmount(1.25, twoPrecision).buttonTitle,
            SwapIssue.minimumAmount(3.25, zeroPrecision).buttonTitle,
            SwapIssue.minimumAmount(0.125, zeroPrecision).buttonTitle,
            SwapIssue.minimumAmount(0.109375, fourPrecision).buttonTitle,
        ]

        #expect(titles == [
            L10n.minimumAmount(value: "1.24 TKN"),
            L10n.minimumAmount(value: "1.25 TKN"),
            L10n.minimumAmount(value: "3.25 TKN"),
            L10n.minimumAmount(value: "0.13 TKN"),
            L10n.minimumAmount(value: "0.1094 TKN"),
        ])
    }

    @Test
    func `maximum amounts round down to the token precision`() {
        let titles = [
            SwapIssue.maximumAmount(123.4375, makeToken(precision: 2)).buttonTitle,
            SwapIssue.maximumAmount(1.171875, makeToken(precision: 4)).buttonTitle,
        ]

        #expect(titles == [
            L10n.maximumAmount(value: "123.43 TKN"),
            L10n.maximumAmount(value: "1.1718 TKN"),
        ])
    }
}

// Six decimals keep the binary fractions above exact through `TokenAmount.fromDouble`
private func makeToken(decimals: Int = 6, precision: Int?) -> ApiToken {
    ApiToken(
        tokenId: "precision-test-token",
        name: "Precision Test",
        symbol: "TKN",
        decimals: decimals,
        chain: .ton,
        precision: precision
    )
}
