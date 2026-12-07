import Foundation
import Testing
import WalletContext
@testable import WalletCore

@Suite("Swap fee")
struct SwapFeeTests {
    @Test
    func `EVM paymaster takes the whole network fee in the token`() throws {
        // 0.00706 BNB on the wallet is less than the 0.0105 BNB fee, so the paymaster takes it all in USDT
        let fee = explainSwapFee(.init(
            swapType: .onChain, tokenIn: .BSC_USDT_MAINNET,
            networkFee: MDouble("0.0105"), realNetworkFee: MDouble("0.0105"),
            dieselStatus: .available, dieselFee: MDouble("0.026"),
            nativeTokenInBalance: try #require(BigInt("7060987237971386"))
        ))
        let diesel = MFee.FeeTerms(token: try #require(BigInt("26000000000000000")), native: nil, stars: nil)
        #expect(fee.isGasless)
        #expect(fee.fullFee == SwapFeeDetails(precision: .lessThan, terms: diesel, networkTerms: diesel))
        #expect(fee.realFee == fee.fullFee)
        #expect(fee.excessFee == nil)
    }

    @Test
    func `TON diesel pays only what the native balance lacks`() {
        let fee = explainSwapFee(.init(
            swapType: .onChain, tokenIn: .TON_USDT,
            networkFee: MDouble("0.3"), realNetworkFee: MDouble("0.3"),
            dieselStatus: .available, dieselFee: MDouble("0.5"),
            nativeTokenInBalance: 100_000_000
        ))
        #expect(fee.fullFee?.terms == MFee.FeeTerms(token: 500_000, native: 100_000_000, stars: nil))
    }
}
