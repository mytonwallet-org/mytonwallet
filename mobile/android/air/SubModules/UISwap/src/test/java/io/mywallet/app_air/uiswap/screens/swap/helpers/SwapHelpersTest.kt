package io.mywallet.app_air.uiswap.screens.swap.helpers

import io.mywallet.app_air.walletcore.models.SwapType
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.IApiToken
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFeePrecision
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFeeTerms
import java.math.BigInteger
import org.junit.Assert.assertEquals
import org.junit.Test

class SwapHelpersTest {

    @Test
    fun missingReceivingTokenUsesOnChainFlow() {
        assertEquals(
            SwapType.ON_CHAIN,
            SwapHelpers.swapType(
                tokenToSend = token(tokenId = "ton:native", chain = "ton"),
                tokenToReceive = null,
                walletAddressByChain = emptyMap()
            )
        )
    }

    @Test
    fun missingTokenCannotBeClassifiedAsCex() {
        assertEquals(false, SwapHelpers.isCex(null, token(tokenId = "ton:native", chain = "ton")))
        assertEquals(false, SwapHelpers.isCex(token(tokenId = "ton:native", chain = "ton"), null))
    }

    @Test
    fun missingSendingTokenHasZeroMaximum() {
        assertEquals(
            BigInteger.ZERO,
            SwapHelpers.calcSwapMaxBalance(null, null, null, null, null)
        )
    }

    @Test
    fun missingBalanceHasZeroMaximum() {
        assertEquals(
            BigInteger.ZERO,
            SwapHelpers.calcSwapMaxBalance(
                tokenToSend = token(tokenId = "ton:native", chain = "ton"),
                tokenToReceive = null,
                addressByChain = mapOf("ton" to "wallet-ton"),
                balances = emptyMap(),
                lastSwapEstimateResponse = null
            )
        )
    }

    @Test
    fun onChainMaximumDoesNotReserveDefaultSwapFee() {
        val maxAmount = SwapHelpers.calcSwapMaxBalance(
            tokenToSend = token(tokenId = "ton:native", chain = "ton"),
            tokenToReceive = null,
            addressByChain = mapOf("ton" to "wallet-ton"),
            balances = mapOf("ton:native" to BigInteger("1000000000")),
            lastSwapEstimateResponse = null
        )

        assertEquals(BigInteger("1000000000"), maxAmount)
    }

    @Test
    fun crossChainFromWalletKeepsAvailableBalanceWithoutEstimate() {
        val maxAmount = SwapHelpers.calcSwapMaxBalance(
            tokenToSend = token(tokenId = "ton:native", chain = "ton"),
            tokenToReceive = token(tokenId = "tron:native", chain = "tron"),
            addressByChain = mapOf("ton" to "wallet-ton"),
            balances = mapOf("ton:native" to BigInteger.valueOf(100)),
            lastSwapEstimateResponse = null
        )

        assertEquals(BigInteger.valueOf(100), maxAmount)
    }

    @Test
    fun crossChainToWalletBlocksMaximumWithoutFallback() {
        val maxAmount = SwapHelpers.calcSwapMaxBalance(
            tokenToSend = token(tokenId = "tron:native", chain = "tron"),
            tokenToReceive = token(tokenId = "ton:native", chain = "ton"),
            addressByChain = mapOf("ton" to "wallet-ton"),
            balances = mapOf("tron:native" to BigInteger.valueOf(100)),
            lastSwapEstimateResponse = null
        )

        assertEquals(BigInteger.ZERO, maxAmount)
    }

    @Test
    fun crossChainToWalletFallbackUsesAvailableBalance() {
        val maxAmount = SwapHelpers.calcSwapMaxBalance(
            tokenToSend = token(tokenId = "tron:native", chain = "tron"),
            tokenToReceive = token(tokenId = "ton:native", chain = "ton"),
            addressByChain = mapOf("ton" to "wallet-ton"),
            balances = mapOf("tron:native" to BigInteger.valueOf(100)),
            lastSwapEstimateResponse = null,
            fallbackToMax = true
        )

        assertEquals(BigInteger.valueOf(100), maxAmount)
    }

    @Test
    fun tonBackendMaximumKeepsGrossInputWithDieselInside() {
        val maxAmount = calcFromInputs(
            swapType = SwapType.ON_CHAIN,
            tokenBalance = 100,
            networkTerms = feeTerms(token = 10, native = 20),
            maxAmountFromBackend = BigInteger.valueOf(77)
        )

        assertEquals(BigInteger.valueOf(77), maxAmount)
    }

    @Test
    fun evmBackendMaximumLeavesPaymasterDieselFee() {
        val maxAmount = calcFromInputs(
            swapType = SwapType.ON_CHAIN,
            tokenBalance = 100,
            networkTerms = feeTerms(token = 10, native = 20),
            maxAmountFromBackend = BigInteger.valueOf(77),
            doesDieselReduceMax = true
        )

        assertEquals(BigInteger.valueOf(67), maxAmount)
    }

    @Test
    fun nativeMaximumSubtractsNativeNetworkFee() {
        val maxAmount = calcFromInputs(
            tokenBalance = 100,
            isNativeToken = true,
            networkTerms = feeTerms(token = 10, native = 20)
        )

        assertEquals(BigInteger.valueOf(80), maxAmount)
    }

    @Test
    fun cexNonNativeMaximumSubtractsOnlyTokenNetworkFee() {
        val maxAmount = calcFromInputs(
            tokenBalance = 100,
            isCex = true,
            networkTerms = feeTerms(token = 10, native = 20)
        )

        assertEquals(BigInteger.valueOf(90), maxAmount)
    }

    @Test
    fun cexNativeMaximumUsesDraftFeeWhenNetworkTermsAreMissing() {
        val maxAmount = calcFromInputs(
            tokenBalance = 100,
            isNativeToken = true,
            isCex = true,
            cexNativeFee = BigInteger.valueOf(20)
        )

        assertEquals(BigInteger.valueOf(80), maxAmount)
    }

    @Test
    fun feeAdjustedMaximumIsClampedToZero() {
        val maxAmount = calcFromInputs(
            tokenBalance = 5,
            isCex = true,
            networkTerms = feeTerms(token = 10)
        )

        assertEquals(BigInteger.ZERO, maxAmount)
    }

    @Test
    fun tonOnChainMaximumDoesNotLeaveDieselInsideFromAmount() {
        val maxAmount = calcFromInputs(
            swapType = SwapType.ON_CHAIN,
            tokenBalance = 5,
            networkTerms = feeTerms(token = 1)
        )

        assertEquals(BigInteger.valueOf(5), maxAmount)
    }

    @Test
    fun evmOnChainMaximumLeavesPaymasterDieselFee() {
        val maxAmount = calcFromInputs(
            swapType = SwapType.ON_CHAIN,
            tokenBalance = 5,
            networkTerms = feeTerms(token = 1),
            doesDieselReduceMax = true
        )

        assertEquals(BigInteger.valueOf(4), maxAmount)
    }

    @Test
    fun fallbackRestoresBalanceWhenNonCexFeesConsumeIt() {
        val maxAmount = calcFromInputs(
            tokenBalance = 5,
            isCex = true,
            networkTerms = feeTerms(token = 10),
            fallbackToMax = true
        )

        assertEquals(BigInteger.valueOf(5), maxAmount)
    }

    @Test
    fun fallbackDoesNotIgnoreRequiredCexNativeFee() {
        val maxAmount = calcFromInputs(
            tokenBalance = 5,
            isNativeToken = true,
            isCex = true,
            cexNativeFee = BigInteger.TEN,
            fallbackToMax = true
        )

        assertEquals(BigInteger.ZERO, maxAmount)
    }

    @Test
    fun gasfullFeeUsesRealNetworkFeeForDisplay() {
        val explainedFee = SwapHelpers.explainGasfullSwapFee(
            networkFee = BigInteger.valueOf(100),
            realNetworkFee = BigInteger.valueOf(60)
        )

        assertEquals(BigInteger.valueOf(100), explainedFee.fullFee?.networkTerms?.native)
        assertEquals(BigInteger.valueOf(60), explainedFee.realFee?.networkTerms?.native)
        assertEquals(MFeePrecision.LESS_THAN, explainedFee.fullFee?.precision)
        assertEquals(MFeePrecision.APPROXIMATE, explainedFee.realFee?.precision)
        assertEquals(BigInteger.valueOf(40), explainedFee.excessFee)
        assertEquals(true, explainedFee.networkFeeDetails?.supportsLegacyDetailsView)
    }

    @Test
    fun exactGasfullFeeDoesNotOfferLegacyDetails() {
        val explainedFee = SwapHelpers.explainGasfullSwapFee(
            networkFee = BigInteger.valueOf(100),
            realNetworkFee = BigInteger.valueOf(100)
        )

        assertEquals(MFeePrecision.EXACT, explainedFee.fullFee?.precision)
        assertEquals(MFeePrecision.EXACT, explainedFee.realFee?.precision)
        assertEquals(BigInteger.ZERO, explainedFee.excessFee)
        assertEquals(false, explainedFee.networkFeeDetails?.supportsLegacyDetailsView)
    }

    @Test
    fun evmPaymasterTakesTheWholeNetworkFeeInTheToken() {
        // 0.00706 BNB on the wallet is less than the 0.0105 BNB fee, so the paymaster takes it all in USDT
        val dieselFee = BigInteger("26000000000000000")
        val fee = SwapHelpers.explainPaymasterSwapFee(
            dieselFee = dieselFee,
            nativeFee = BigInteger("10500000000000000")
        )

        assertEquals(true, fee.isGasless)
        assertEquals(MFeePrecision.LESS_THAN, fee.fullFee?.precision)
        assertEquals(MFeeTerms(token = dieselFee, native = null, stars = null), fee.fullFee?.terms)
        assertEquals(MFeeTerms(token = dieselFee, native = null, stars = null), fee.realFee?.terms)
        assertEquals(BigInteger.ZERO, fee.excessFee)
    }

    private fun calcFromInputs(
        swapType: SwapType = SwapType.CROSS_CHAIN_FROM_WALLET,
        tokenBalance: Long,
        isNativeToken: Boolean = false,
        networkTerms: MFeeTerms? = null,
        isCex: Boolean = false,
        cexNativeFee: BigInteger? = null,
        maxAmountFromBackend: BigInteger? = null,
        doesDieselReduceMax: Boolean = false,
        fallbackToMax: Boolean = false
    ) = SwapHelpers.calcSwapMaxBalanceFromInputs(
        swapType = swapType,
        tokenBalance = BigInteger.valueOf(tokenBalance),
        isNativeToken = isNativeToken,
        networkTerms = networkTerms,
        isCex = isCex,
        cexNativeFee = cexNativeFee,
        maxAmountFromBackend = maxAmountFromBackend,
        doesDieselReduceMax = doesDieselReduceMax,
        fallbackToMax = fallbackToMax
    )

    private fun feeTerms(token: Long? = null, native: Long? = null) = MFeeTerms(
        token = token?.let(BigInteger::valueOf),
        native = native?.let(BigInteger::valueOf),
        stars = null
    )

    private fun token(tokenId: String, chain: String) = object : IApiToken {
        override val tokenId = tokenId
        override val decimals = 9
        override val name: String? = tokenId
        override val symbol: String? = tokenId
        override val chain: String? = chain
        override val tokenAddress: String? = null
        override val image: String? = null
        override val isPopular: Boolean? = null
        override val keywords: List<String>? = null
        override val mBlockchain: MBlockchain? = null
    }
}
