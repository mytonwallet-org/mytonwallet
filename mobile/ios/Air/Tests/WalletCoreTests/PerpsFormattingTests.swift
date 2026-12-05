import Testing
import WalletContext
import WalletCore

struct PerpsFormattingTests {
    @Test(arguments: [
        ("11.68", "$12"), ("11.49", "$11"), ("11.5", "$12"), ("0.42", "$0.42"), ("-165.69", "-" + signSpace + "$166"),
    ] as [(String, String)])
    func roundAmountsOfOneDollarOrMoreToWholeDollars(value: String, expected: String) {
        #expect(PerpsFormatting.roundedMoney(value) == expected)
    }

    @Test func keepPricesExact() {
        #expect(PerpsFormatting.money("11.68") == "$11.68")
    }

    /// Every option without binary noise
    @Test(arguments: zip(PerpsFormatting.slippageOptions, ["0.5%", "1%", "2%", "5%"]))
    func showTheSlippageAReviewOffers(slippage: Double, expected: String) {
        #expect(PerpsFormatting.slippage(slippage) == expected)
    }

    /// One that rounds to nothing reads unsigned, and an unreadable one as a dash
    @Test(arguments: [
        ("-0.001234", "−0.12%"), ("0.0015", "+0.15%"), ("-0.0215", "−2.15%"), ("0.00004", "0%"), ("0", "0%"), ("-0.00004", "0%"),
        ("0.00005", "+0.01%"), ("-0.00005", "−0.01%"), ("0.5", "+50%"), ("garbage", "—"), ("", "—"),
    ])
    func showHowFarATradeWentFromTheReviewedPrice(slippage: String, expected: String) {
        #expect(PerpsFormatting.fillSlippage(slippage) == expected)
    }

    @Test func roundProfitAndLossKeepingItsSign() {
        #expect(PerpsFormatting.profitLoss("11.68", isRounded: true).text == "+$12")
        #expect(PerpsFormatting.profitLoss("-165.69", isRounded: true).text == "-" + signSpace + "$166")
        #expect(PerpsFormatting.profitLoss("0.42", isRounded: true).text == "+$0.42")
    }

    @Test func showWholeDollarTotalsWithoutCents() throws {
        let total = PerpsFormatting.roundedUsd("1234.56")
        #expect(try #require(PerpsFormatting.roundedFormat(total)).format(total) == "$1 235")
        #expect(PerpsFormatting.roundedFormat(PerpsFormatting.roundedUsd("0.42")) == nil)
    }
}
