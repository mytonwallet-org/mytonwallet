import Foundation
import Testing
import WalletContext

@Suite("AssetPrecision")
struct AssetPrecisionTests {
    @Test(arguments: [
        (0.0, 0),
        (0.0001, 0),
        (0.479, 0),
        (0.48, 1),
        (0.5, 1),
        (0.97, 1),
        (0.979, 1),
        (0.98, 2),
        (1.0, 2),
        (999.99, 2),
        (1000.0, 4),
        (95_000.0, 4),
    ] as [(Double, Int)])
    func pricePrecision(priceUsd: Double, expected: Int) {
        #expect(AssetPrecision.pricePrecision(fromUsdPrice: priceUsd) == expected)
    }

    @Test
    func prefersBackendField() {
        #expect(AssetPrecision.amountPrecision(precision: 4, priceUsd: 0.0001) == 4)
    }

    @Test
    func ignoresBackendFieldOutOfRange() {
        #expect(AssetPrecision.amountPrecision(precision: 18, priceUsd: nil) == 18)
        #expect(AssetPrecision.amountPrecision(precision: 19, priceUsd: 95_000) == 4)
        #expect(AssetPrecision.amountPrecision(precision: -1, priceUsd: 2) == 2)
        #expect(AssetPrecision.amountPrecision(precision: 19, priceUsd: nil) == 2)
    }

    @Test
    func derivesFromPriceWhenPrecisionAbsent() {
        #expect(AssetPrecision.amountPrecision(precision: nil, priceUsd: 95_000) == 4)
        #expect(AssetPrecision.amountPrecision(precision: nil, priceUsd: 2) == 2)
        #expect(AssetPrecision.amountPrecision(precision: nil, priceUsd: 0.0001) == 0)
    }

    @Test
    func fallsBackToTwoWhenPriceMissing() {
        #expect(AssetPrecision.amountPrecision(precision: nil, priceUsd: nil) == 2)
        #expect(AssetPrecision.amountPrecision(precision: nil, priceUsd: 0) == 2)
    }

    struct AmountDecimalsCase: Sendable, CustomTestStringConvertible {
        let amount: BigInt
        let tokenDecimals: Int
        let precision: Int
        let expected: Int

        var testDescription: String { "\(amount) / 10^\(tokenDecimals), precision \(precision) -> \(expected)" }
    }

    nonisolated static let amountDecimalsCases: [AmountDecimalsCase] = [
        // 0.000001: significant digits below one
        .init(amount: 1_000, tokenDecimals: 9, precision: 2, expected: 7),
        .init(amount: 1_000, tokenDecimals: 9, precision: 0, expected: 7),
        .init(amount: 1_000, tokenDecimals: 9, precision: 4, expected: 9),
        // 0.5
        .init(amount: 500_000_000, tokenDecimals: 9, precision: 2, expected: 2),
        .init(amount: 500_000_000, tokenDecimals: 9, precision: 0, expected: 2),
        .init(amount: 500_000_000, tokenDecimals: 9, precision: 4, expected: 4),
        // 0.999999
        .init(amount: 999_999_000, tokenDecimals: 9, precision: 2, expected: 2),
        .init(amount: 999_999_000, tokenDecimals: 9, precision: 0, expected: 2),
        .init(amount: 999_999_000, tokenDecimals: 9, precision: 4, expected: 4),
        // Exactly 1: at least two decimals below 10
        .init(amount: 1_000_000_000, tokenDecimals: 9, precision: 2, expected: 2),
        .init(amount: 1_000_000_000, tokenDecimals: 9, precision: 0, expected: 2),
        .init(amount: 1_000_000_000, tokenDecimals: 9, precision: 4, expected: 4),
        // 1.999
        .init(amount: 1_999_000_000, tokenDecimals: 9, precision: 2, expected: 2),
        .init(amount: 1_999_000_000, tokenDecimals: 9, precision: 0, expected: 2),
        .init(amount: 1_999_000_000, tokenDecimals: 9, precision: 4, expected: 4),
        // 5.3456
        .init(amount: 5_345_600_000, tokenDecimals: 9, precision: 0, expected: 2),
        .init(amount: 5_345_600_000, tokenDecimals: 9, precision: 1, expected: 2),
        .init(amount: 5_345_600_000, tokenDecimals: 9, precision: 4, expected: 4),
        // 9.999 and exactly 10: the precision itself from 10 on
        .init(amount: 9_999_000_000, tokenDecimals: 9, precision: 0, expected: 2),
        .init(amount: 10_000_000_000, tokenDecimals: 9, precision: 0, expected: 0),
        .init(amount: 10_000_000_000, tokenDecimals: 9, precision: 4, expected: 4),
        // 999.99
        .init(amount: 999_990_000_000, tokenDecimals: 9, precision: 2, expected: 2),
        .init(amount: 999_990_000_000, tokenDecimals: 9, precision: 0, expected: 0),
        // 1234.5678
        .init(amount: 1_234_567_800_000, tokenDecimals: 9, precision: 2, expected: 2),
        .init(amount: 1_234_567_800_000, tokenDecimals: 9, precision: 0, expected: 0),
        .init(amount: 1_234_567_800_000, tokenDecimals: 9, precision: 4, expected: 4),
        // Negative amounts use the magnitude
        .init(amount: -500_000_000, tokenDecimals: 9, precision: 2, expected: 2),
        .init(amount: -1_000_000, tokenDecimals: 9, precision: 0, expected: 4),
        .init(amount: -1_234_567_800_000, tokenDecimals: 9, precision: 0, expected: 0),
        .init(amount: -1_234_567_800_000, tokenDecimals: 9, precision: 4, expected: 4),
        // Zero
        .init(amount: 0, tokenDecimals: 9, precision: 2, expected: 0),
        .init(amount: 0, tokenDecimals: 9, precision: 0, expected: 0),
        .init(amount: 0, tokenDecimals: 9, precision: 4, expected: 0),
        // Token decimals cap the precision
        .init(amount: 150, tokenDecimals: 2, precision: 4, expected: 2),
        .init(amount: 1, tokenDecimals: 2, precision: 4, expected: 2),
        .init(amount: 7, tokenDecimals: 0, precision: 2, expected: 0),
        .init(amount: 7, tokenDecimals: 0, precision: 0, expected: 0),
    ]

    @Test(arguments: Self.amountDecimalsCases)
    func `amount decimals follow the precision from ten and keep two digits below it`(testCase: AmountDecimalsCase) {
        #expect(
            AssetPrecision.amountDecimals(
                for: testCase.amount,
                tokenDecimals: testCase.tokenDecimals,
                precision: testCase.precision
            ) == testCase.expected
        )
    }

    @Test
    func `precision outside 0 to 18 falls back to the price`() {
        #expect(AssetPrecision.amountPrecision(precision: -1, priceUsd: 0.5) == 1)
        #expect(AssetPrecision.amountPrecision(precision: -1, priceUsd: 500) == 2)
        #expect(AssetPrecision.amountPrecision(precision: 19, priceUsd: 5_000) == 4)
        #expect(AssetPrecision.amountPrecision(precision: 19, priceUsd: nil) == 2)
        #expect(AssetPrecision.amountPrecision(precision: -1, priceUsd: nil) == 2)
    }

    @Test
    func `precision inside 0 to 18 wins over the price`() {
        #expect(AssetPrecision.amountPrecision(precision: 0, priceUsd: 5_000) == 0)
        #expect(AssetPrecision.amountPrecision(precision: 18, priceUsd: 0.5) == 18)
    }

    @Test
    func smallHoldingRaisesZeroCatalogPrecisionToTwo() {
        let fiveTon = BigInt(5) * powI64(10, 9)
        #expect(AssetPrecision.amountDecimals(for: fiveTon, tokenDecimals: 9, precision: 0) >= 2)
        let twelveTon = BigInt(12) * powI64(10, 9)
        #expect(AssetPrecision.amountDecimals(for: twelveTon, tokenDecimals: 9, precision: 0) == 0)
    }
}
