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

    @Test
    func `CEX deposit asks for the native fee when the relayer has no quote`() {
        let fee = explainSwapFee(solanaUsdcDeposit(dieselStatus: .notAvailable, dieselFee: nil))
        #expect(!fee.isGasless)
        #expect(fee.fullFee?.networkTerms == MFee.FeeTerms(token: nil, native: 5_000_000, stars: nil))
    }

    @Test
    func `CEX deposit pays the whole Solana fee in the token on top of the deposit`() {
        let fee = explainSwapFee(solanaUsdcDeposit(dieselStatus: .available, dieselFee: MDouble("0.35")))
        let diesel = MFee.FeeTerms(token: 350_000, native: nil, stars: nil)
        #expect(fee.isGasless)
        #expect(fee.fullFee == SwapFeeDetails(precision: .lessThan, terms: diesel, networkTerms: diesel))
        #expect(fee.realFee == fee.fullFee)
        #expect(fee.excessFee == nil)
        // 355.868776 USDC is the most the deposit can take, so the whole 356.218776 USDC is too much
        let maxAmount = getMaxSwapAmount(.init(
            swapType: .crosschainInsideWallet, tokenBalance: 356_218_776, tokenIn: .SOLANA_USDC_MAINNET,
            fullNetworkFee: fee.fullFee?.networkTerms
        ))
        #expect(maxAmount == 355_868_776)
    }

    @Test
    func `CEX deposit on a chain without the gasless relayer stays on the native fee`() {
        let fee = explainSwapFee(.init(
            swapType: .crosschainInsideWallet, tokenIn: .TRON_USDT,
            networkFee: MDouble("5"), realNetworkFee: MDouble("5"),
            dieselStatus: .available, dieselFee: nil,
            nativeTokenInBalance: 0
        ))
        #expect(!fee.isGasless)
    }

    /// 356.218776 USDC and no SOL, against a 0.005 SOL transfer fee that the relayer takes as 0.35 USDC
    private func solanaUsdcDeposit(dieselStatus: DieselStatus, dieselFee: MDouble?) -> ExplainSwapFeeInput {
        .init(
            swapType: .crosschainInsideWallet, tokenIn: .SOLANA_USDC_MAINNET,
            networkFee: MDouble("0.005"), realNetworkFee: MDouble("0.005"),
            dieselStatus: dieselStatus, dieselFee: dieselFee,
            nativeTokenInBalance: 0
        )
    }
}
