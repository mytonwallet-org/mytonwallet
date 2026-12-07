package io.mywallet.app_air.uiswap.screens.swap.models

import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.IApiToken
import io.mywallet.app_air.walletcore.moshi.MApiSwapAsset
import java.math.BigInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SwapEstimateRequestTest {
    private val wallet = SwapWalletState(
        accountId = "account",
        addressByChain = emptyMap(),
        balances = emptyMap(),
        assets = emptyList()
    )

    @Test
    fun rejectsSendingTokenWithoutKnownBlockchain() {
        val request = createRequest(
            tokenToSend = token(tokenId = "unknown"),
            nativeTokenToSend = token(tokenId = "native")
        )

        assertNull(request)
    }

    @Test
    fun rejectsMissingNativeTokenMetadata() {
        val request = createRequest(
            tokenToSend = token(tokenId = "token", failOnBlockchainAccess = true),
            nativeTokenToSend = null
        )

        assertNull(request)
    }

    @Test
    fun supportedCrossChainPairUsesUnifiedQuoteWithSourceAndDestinationAddresses() {
        val source =
            MApiSwapAsset(
                tokenId = "base:native",
                chain = "base",
                decimals = 18,
                symbol = "ETH"
            )

        val destination =
            MApiSwapAsset(
                tokenId = "arbitrum:native",
                chain = "arbitrum",
                decimals = 18,
                symbol = "ETH"
            )
        val wallet = SwapWalletState(
            accountId = "account",
            addressByChain = mapOf(
                "ton" to "ton-history",
                "base" to "0xsender",
                "arbitrum" to "0xrecipient"
            ),
            balances = mapOf("base:native" to BigInteger("1000000000000000000")),

            assets = listOf(source, destination)
        )
        val request = requireNotNull(
            SwapEstimateRequest.create(
                key = "base-to-arbitrum", wallet = wallet,
                tokenToSend = source, tokenToReceive = destination,
                nativeTokenToSend = source, nativeTokenToSendBalance = "1",
                amount = BigInteger("1000000000000000000"), slippage = 1f,
                reverse = false, isFromAmountMax = true, prevEst = null
            )
        )

        assertTrue(request.usesUnifiedQuote)
        assertEquals("0xsender", request.estimateRequestDex.fromAddress)
        assertEquals("0xrecipient", request.estimateRequestDex.toAddress)
        assertEquals("1", request.estimateRequestDex.nativeBalance)
        assertEquals(true, request.estimateRequestDex.isFromAmountMax)
    }

    @Test
    fun dexQuoteDoesNotUseTonAddressWhenSourceAddressIsMissing() {
        val source = MApiSwapAsset(tokenId = "base:native", chain = "base", decimals = 18)
        val destination =
            MApiSwapAsset(
                tokenId = "base:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
                chain = "base",
                decimals = 6
            )
        val request = requireNotNull(
            SwapEstimateRequest.create(
                key = "base-dex",
                wallet = wallet.copy(addressByChain = mapOf("ton" to "ton-history")),
                tokenToSend = source, tokenToReceive = destination,
                nativeTokenToSend = source, nativeTokenToSendBalance = "0",
                amount = BigInteger.ONE, slippage = 1f,
                reverse = false, isFromAmountMax = false, prevEst = null
            )
        )

        assertTrue(request.usesUnifiedQuote)
        assertNull(request.estimateRequestDex.fromAddress)
    }

    @Test
    fun externalDestinationKeepsCexQuoteFlow() {
        val source = MApiSwapAsset(tokenId = "base:native", chain = "base", decimals = 18)
        val destination = MApiSwapAsset(tokenId = "ton:native", chain = "ton", decimals = 9)
        val request = requireNotNull(
            SwapEstimateRequest.create(
                key = "external",
                wallet = SwapWalletState(
                    accountId = "account",
                    addressByChain = mapOf("base" to "0xsender"),
                    balances = emptyMap(),
                    assets = listOf(source)
                ),
                tokenToSend = source, tokenToReceive = destination,
                nativeTokenToSend = source, nativeTokenToSendBalance = "0",
                amount = BigInteger.ONE, slippage = 1f,
                reverse = false, isFromAmountMax = false, prevEst = null
            )
        )

        assertFalse(request.usesUnifiedQuote)
        assertNull(request.estimateRequestCex.nativeBalance)
    }

    @Test
    fun supportedNonEvmCrossChainPairKeepsCexQuoteFlow() {
        val source = MApiSwapAsset(tokenId = "ton:native", chain = "ton", decimals = 9)
        val destination =
            MApiSwapAsset(tokenId = "base:native", chain = "base", decimals = 18)
        val request = requireNotNull(
            SwapEstimateRequest.create(
                key = "ton-to-base",
                wallet = SwapWalletState(
                    accountId = "account",
                    addressByChain = mapOf("ton" to "ton-sender", "base" to "0xrecipient"),
                    balances = emptyMap(),
                    assets = listOf(source, destination)
                ),
                tokenToSend = source, tokenToReceive = destination,
                nativeTokenToSend = source, nativeTokenToSendBalance = "0",
                amount = BigInteger.ONE, slippage = 1f,
                reverse = false, isFromAmountMax = false, prevEst = null
            )
        )

        assertFalse(request.usesUnifiedQuote)
    }

    @Test
    fun quotesNameTokensByTokenIdSoTheNetworkSurvives() {
        val baseUsdc = MApiSwapAsset(
            tokenId = "base:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
            chain = "base",
            decimals = 6,
            tokenAddress = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
        )
        val baseEth = MApiSwapAsset(tokenId = "base:native", chain = "base", decimals = 18)
        val toncoin = MApiSwapAsset(tokenId = "ton:native", chain = "ton", decimals = 9)
        val wallet = SwapWalletState(
            accountId = "account",
            addressByChain = mapOf("base" to "0xsender", "ton" to "ton-sender"),
            balances = emptyMap(),
            assets = listOf(baseUsdc, baseEth, toncoin)
        )

        fun request(tokenToSend: MApiSwapAsset, tokenToReceive: MApiSwapAsset) = requireNotNull(
            SwapEstimateRequest.create(
                key = "${tokenToSend.tokenId}-${tokenToReceive.tokenId}", wallet = wallet,
                tokenToSend = tokenToSend, tokenToReceive = tokenToReceive,
                nativeTokenToSend = if (tokenToSend.chain == "ton") toncoin else baseEth,
                nativeTokenToSendBalance = "0",
                amount = BigInteger.ONE, slippage = 1f,
                reverse = false, isFromAmountMax = false, prevEst = null
            )
        )

        val dex = request(baseUsdc, baseEth).estimateRequestDex
        assertEquals(baseUsdc.tokenId, dex.from)
        assertEquals("base:native", dex.to)

        val cex = request(toncoin, baseUsdc).estimateRequestCex
        assertEquals("ton:native", cex.from)
        assertEquals(baseUsdc.tokenId, cex.to)
    }

    private fun createRequest(tokenToSend: IApiToken, nativeTokenToSend: IApiToken?) =
        SwapEstimateRequest.create(
            key = "estimate",
            wallet = wallet,
            tokenToSend = tokenToSend,
            tokenToReceive = token(tokenId = "receive"),
            nativeTokenToSend = nativeTokenToSend,
            nativeTokenToSendBalance = "0",
            amount = BigInteger.ONE,
            slippage = 0.5f,
            reverse = false,
            isFromAmountMax = false,
            prevEst = null
        )

    private fun token(tokenId: String, failOnBlockchainAccess: Boolean = false) =
        object : IApiToken {
            override val tokenId = tokenId
            override val decimals = 9
            override val name: String? = tokenId
            override val symbol: String? = tokenId
            override val chain: String? = null
            override val tokenAddress: String? = null
            override val image: String? = null
            override val isPopular: Boolean? = null
            override val keywords: List<String>? = null
            override val mBlockchain: MBlockchain?
                get() {
                    check(!failOnBlockchainAccess) {
                        "Sending-token blockchain must not be read when native metadata is missing"
                    }
                    return null
                }
        }
}
