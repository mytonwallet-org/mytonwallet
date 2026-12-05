import Foundation
import Testing
import WalletCore
import WalletContext

@Suite("Token amount precision")
struct TokenAmountPrecisionTests {
    struct FormatCase: Sendable, CustomTestStringConvertible {
        let amount: BigInt
        let decimals: Int
        let precision: Int?
        let priceUsd: Double?
        let expected: String

        init(_ amount: BigInt, decimals: Int = 9, precision: Int?, priceUsd: Double? = nil, expected: String) {
            self.amount = amount
            self.decimals = decimals
            self.precision = precision
            self.priceUsd = priceUsd
            self.expected = expected
        }

        var token: ApiToken { makeToken(decimals: decimals, precision: precision, priceUsd: priceUsd) }

        var testDescription: String {
            "\(amount) / 10^\(decimals), precision \(precision?.description ?? "nil") -> \(expected)"
        }
    }

    nonisolated static let balanceCases: [FormatCase] = [
        .init(1_000, precision: 2, expected: "0.000001 TKN"),
        .init(1_256, precision: 2, expected: "0.0000012 TKN"),
        .init(500_000_000, precision: 2, expected: "0.5 TKN"),
        .init(999_999_000, precision: 2, expected: "0.99 TKN"),
        .init(1_000_000_000, precision: 2, expected: "1 TKN"),
        .init(1_999_000_000, precision: 2, expected: "1.99 TKN"),
        .init(999_990_000_000, precision: 2, expected: "999.99 TKN"),
        .init(1_234_567_800_000, precision: 2, expected: "1 234.56 TKN"),
        .init(-1_999_000_000, precision: 2, expected: "-\(signSpace)1.99 TKN"),
        .init(-500_000_000, precision: 2, expected: "-\(signSpace)0.5 TKN"),
        .init(0, precision: 2, expected: "0 TKN"),

        .init(1_256, precision: 0, expected: "0.0000012 TKN"),
        .init(500_000_000, precision: 0, expected: "0.5 TKN"),
        .init(1_999_000_000, precision: 0, expected: "1.99 TKN"),
        .init(5_345_600_000, precision: 0, expected: "5.34 TKN"),
        .init(9_999_000_000, precision: 0, expected: "9.99 TKN"),
        .init(10_999_000_000, precision: 0, expected: "10 TKN"),
        .init(999_990_000_000, precision: 0, expected: "999 TKN"),
        .init(1_234_567_800_000, precision: 0, expected: "1 234 TKN"),
        .init(-1_234_567_800_000, precision: 0, expected: "-\(signSpace)1 234 TKN"),
        .init(0, precision: 0, expected: "0 TKN"),

        .init(123_456_780, precision: 4, expected: "0.1234 TKN"),
        .init(1_999_000_000, precision: 4, expected: "1.999 TKN"),
        .init(1_234_567_800_000, precision: 4, expected: "1 234.5678 TKN"),

        // Precision outside 0...18 is ignored in favour of the price
        .init(1_234_567_800_000, precision: -1, priceUsd: 5_000, expected: "1 234.5678 TKN"),
        .init(1_234_567_800_000, precision: -1, priceUsd: nil, expected: "1 234.56 TKN"),
        .init(1_234_567_800_000, precision: 19, priceUsd: 0.4, expected: "1 234 TKN"),
        .init(1_234_567_800_000, precision: 19, priceUsd: 0.5, expected: "1 234.5 TKN"),
        .init(1_234_567_800_000, precision: 19, priceUsd: 500, expected: "1 234.56 TKN"),

        // Token decimals smaller than the precision
        .init(150, decimals: 2, precision: 4, expected: "1.5 TKN"),
        .init(12_345, decimals: 2, precision: 4, expected: "123.45 TKN"),
        .init(7, decimals: 0, precision: 2, expected: "7 TKN"),
    ]

    @Test(arguments: Self.balanceCases)
    func `balances use the precision and round down`(testCase: FormatCase) {
        let text = TokenAmount(testCase.amount, testCase.token).formatted(.defaultAdaptive, roundHalfUp: false)
        #expect(text == testCase.expected)
    }

    nonisolated static let feeCases: [FormatCase] = [
        .init(1_256, precision: 2, expected: "0.0000013 TKN"),
        .init(999_999_000, precision: 2, expected: "1 TKN"),
        .init(1_999_000_000, precision: 2, expected: "2 TKN"),
        .init(1_999_000_000, precision: 0, expected: "2 TKN"),
        .init(1_234_567_800_000, precision: 0, expected: "1 235 TKN"),
        .init(123_456_780, precision: 4, expected: "0.1235 TKN"),
    ]

    @Test(arguments: Self.feeCases)
    func `fees use the precision and round half up`(testCase: FormatCase) {
        let text = TokenAmount(testCase.amount, testCase.token).formatted(.fee)
        #expect(text == testCase.expected)
    }

    @Test
    func `token amount decimals follow the precision`() {
        let (wholeZeroPrecision, belowTenZeroPrecision, wholeFourPrecision, fractionZeroPrecision) = (
            makeToken(precision: 0).amountDecimals(for: 10_999_000_000),
            makeToken(precision: 0).amountDecimals(for: 5_345_600_000),
            makeToken(precision: 4).amountDecimals(for: 1_234_567_800_000),
            makeToken(precision: 0).amountDecimals(for: 1_256)
        )
        #expect(wholeZeroPrecision == 0)
        #expect(belowTenZeroPrecision == 2)
        #expect(wholeFourPrecision == 4)
        #expect(fractionZeroPrecision == 7)
    }

    @Test
    func `approval amounts use the precision and round down`() {
        let token = makeToken(precision: 2)
        let (whole, negative, unlimited) = (
            makeApproval(amount: 1_234_567_800_000).formatApprovalAmount(token: token),
            makeApproval(amount: -1_999_000_000).formatApprovalAmount(token: token),
            makeApproval(amount: 1_000_000_000, isUnlimited: true).formatApprovalAmount(token: token)
        )
        #expect(whole == "1 234.56 TKN")
        #expect(negative == "1.99 TKN")
        #expect(unlimited == "∞ TKN")
    }
}

private func makeToken(decimals: Int = 9, precision: Int?, priceUsd: Double? = nil) -> ApiToken {
    ApiToken(
        tokenId: "precision-test-token",
        name: "Precision Test",
        symbol: "TKN",
        decimals: decimals,
        chain: .ton,
        precision: precision,
        priceUsd: priceUsd
    )
}

private func makeApproval(amount: BigInt, isUnlimited: Bool? = nil) -> ApiTransactionActivity {
    ApiTransactionActivity(
        id: "approval",
        kind: "transaction",
        externalMsgHashNorm: nil,
        timestamp: 0,
        amount: amount,
        fromAddress: "from",
        toAddress: "to",
        comment: nil,
        encryptedComment: nil,
        fee: 0,
        tokenId: "precision-test-token",
        isIncoming: false,
        normalizedAddress: nil,
        type: nil,
        isApprovalUnlimited: isUnlimited,
        metadata: nil,
        nft: nil,
        status: .completed
    )
}
