import Testing
import WalletContext
import WalletCore

@Suite("Stablecoin classification")
struct StablecoinClassificationTests {
    @Test
    func includesConfiguredUsdcAcrossChains() {
        let tokenIds = getStablecoinTokenIds()
        for tokenId in [
            "arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
            SOLANA_USDC_MAINNET_TOKEN_ID,
            ETH_USDC_MAINNET_TOKEN_ID,
            BASE_USDC_MAINNET_TOKEN_ID,
            HYPERLIQUID_USDC_MAINNET_TOKEN_ID,
        ] {
            #expect(tokenIds.contains(tokenId))
        }
        #expect(ApiChain.arbitrum.usdcTokenId[.mainnet] == "arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831")
        #expect(ApiChain.arbitrum.usdcTokenId[.testnet] == nil)
    }

    @Test
    func includesUsdtOnBothNetworksWithoutMatchingUnconfiguredTokens() {
        let tokenIds = getStablecoinTokenIds()
        #expect(tokenIds.contains(TON_USDT_TOKEN_ID))
        #expect(tokenIds.contains(TON_USDT_TESTNET_TOKEN_ID))
        #expect(tokenIds.contains(TRON_USDT_TOKEN_ID))
        #expect(tokenIds.contains(TRON_USDT_TESTNET_TOKEN_ID))
        #expect(!tokenIds.contains(""))
        #expect(!tokenIds.contains(TONCOIN_TOKEN_ID))
        #expect(!tokenIds.contains("arbitrum-unlisted-usdc"))
    }
}
