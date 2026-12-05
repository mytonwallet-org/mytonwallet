package io.mywallet.app_air.walletcore.models

import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.IApiToken
import org.junit.Assert.assertEquals
import org.junit.Test

class SwapTypeTest {

    @Test
    fun sameChainEvmPairsUseOnChainFlow() {
        listOf(
            MBlockchain.ethereum,
            MBlockchain.base,
            MBlockchain.bnb,
            MBlockchain.arbitrum,
            MBlockchain.optimism,
            MBlockchain.robinhood,
            MBlockchain.arc
        ).forEach { chain ->
            assertEquals(
                chain.name,
                SwapType.ON_CHAIN,
                SwapType.from(
                    token(tokenId = "${chain.name}-token-in", chain = chain.name),
                    token(tokenId = "${chain.name}-token-out", chain = chain.name),
                    walletAddressByChain = mapOf(chain.name to "wallet-evm")
                )
            )
        }
    }

    @Test
    fun unsupportedAndDifferentEvmChainsKeepCrossChainFlow() {
        listOf(
            "hyperliquid" to "hyperliquid",
            "polygon" to "polygon",
            "avalanche" to "avalanche",
            "monad" to "monad",
            "ethereum" to "base"
        ).forEach { (from, to) ->
            assertEquals(
                SwapType.CROSS_CHAIN_FROM_WALLET,
                SwapType.from(
                    token(tokenId = "$from-token-in", chain = from),
                    token(tokenId = "$to-token-out", chain = to),
                    walletAddressByChain = mapOf(from to "wallet-evm")
                )
            )
        }
    }

    @Test
    fun walletOwnedSourceChainUsesCrossChainFromWallet() {
        val type = SwapType.from(
            tokenToSend = token(tokenId = "ton:native", chain = "ton"),
            tokenToReceive = token(tokenId = "tron:native", chain = "tron"),
            walletAddressByChain = mapOf("ton" to "wallet-ton")
        )

        assertEquals(SwapType.CROSS_CHAIN_FROM_WALLET, type)
    }

    @Test
    fun externalSourceChainUsesCrossChainToWallet() {
        val type = SwapType.from(
            tokenToSend = token(tokenId = "tron:native", chain = "tron"),
            tokenToReceive = token(tokenId = "ton:native", chain = "ton"),
            walletAddressByChain = mapOf("ton" to "wallet-ton")
        )

        assertEquals(SwapType.CROSS_CHAIN_TO_WALLET, type)
    }

    private fun token(tokenId: String, chain: String) = object : IApiToken {
        override val tokenId = tokenId
        override val decimals = 9
        override val name: String? = tokenId
        override val symbol: String? = tokenId
        override val chain: String = chain
        override val tokenAddress: String? = null
        override val image: String? = null
        override val isPopular: Boolean? = null
        override val keywords: List<String>? = null
        override val mBlockchain: MBlockchain = MBlockchain.valueOf(chain)
    }
}
