package io.mywallet.app_air.walletcore

import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.models.blockchain.getStablecoinTokenIds
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StablecoinClassificationTest {
    @Test
    fun includesConfiguredUsdcAcrossChains() {
        val tokenIds = getStablecoinTokenIds()
        listOf(
            "arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
            SOLANA_USDC_TOKEN_ID,
            ETH_USDC_MAINNET_TOKEN_ID,
            BASE_USDC_MAINNET_TOKEN_ID,
            HYPERLIQUID_USDC_MAINNET_TOKEN_ID
        ).forEach { tokenId -> assertTrue(tokenId, tokenId in tokenIds) }
        assertTrue(
            "arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831" in
                getStablecoinTokenIds(MBlockchainNetwork.MAINNET)
        )
        assertFalse(
            "arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831" in
                getStablecoinTokenIds(MBlockchainNetwork.TESTNET)
        )
    }

    @Test
    fun includesUsdtOnBothNetworksWithoutMatchingUnconfiguredTokens() {
        val tokenIds = getStablecoinTokenIds()
        assertTrue(TON_USDT_TOKEN_ID in tokenIds)
        assertTrue(TON_USDT_TESTNET_TOKEN_ID in tokenIds)
        assertTrue(TRON_USDT_TOKEN_ID in tokenIds)
        assertTrue(TRON_USDT_TESTNET_TOKEN_ID in tokenIds)
        assertFalse("" in tokenIds)
        assertFalse(TONCOIN_TOKEN_ID in tokenIds)
        assertFalse("arbitrum-unlisted-usdc" in tokenIds)
    }
}
