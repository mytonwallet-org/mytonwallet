package io.mywallet.app_air.uiswap.screens.swap.helpers

import io.mywallet.app_air.uiswap.screens.swap.models.SwapEstimateRequest
import io.mywallet.app_air.uiswap.screens.swap.models.SwapEstimateResponse
import io.mywallet.app_air.uiswap.screens.swap.models.SwapWalletState
import io.mywallet.app_air.walletcore.models.SwapType
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.IApiToken
import io.mywallet.app_air.walletcore.moshi.MApiGaslessCexDepositEstimate
import io.mywallet.app_air.walletcore.moshi.MApiSwapAsset
import io.mywallet.app_air.walletcore.moshi.MApiSwapCexEstimateResponse
import io.mywallet.app_air.walletcore.moshi.MDieselStatus
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFeePrecision
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFeeTerms
import java.math.BigDecimal
import java.math.BigInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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

    @Test
    fun cexDepositPaysTheWholeFeeInTheTokenOnTopOfTheDeposit() {
        // The relayer quotes 0.291666 USDC for the 0.005 SOL fee and may take up to 0.35 USDC
        val dieselFee = BigInteger.valueOf(350_000)
        val estimate = cexDepositEstimate(
            diesel = MApiGaslessCexDepositEstimate(
                MDieselStatus.AVAILABLE,
                amount = BigInteger.valueOf(291_666),
                feeCap = dieselFee
            )
        )
        val fee = estimate.explainedFee

        assertEquals(true, fee.isGasless)
        assertEquals(MFeePrecision.LESS_THAN, fee.fullFee?.precision)
        assertEquals(MFeeTerms(token = dieselFee, native = null, stars = null), fee.fullFee?.terms)
        assertEquals(fee.fullFee?.terms, fee.fullFee?.networkTerms)
        assertEquals(MFeePrecision.LESS_THAN, fee.realFee?.precision)
        assertEquals(fee.fullFee?.terms, fee.realFee?.terms)
        // 355.868776 USDC fits beside the fee, the whole 356.218776 USDC does not
        assertEquals(BigInteger.valueOf(355_868_776), maxAmount(estimate))
        assertEquals(dieselFee, estimate.cexDepositDieselFeeCap)
    }

    @Test
    fun maxOfACexDepositLeavesTheReservedRelayerFeeInTheWallet() {
        // 0.35 USDC quoted and 0.42 USDC reserved leave 355.798776 of 356.218776 USDC to deposit
        val reserve = BigInteger.valueOf(420_000)
        val estimate = cexDepositEstimate(
            diesel = MApiGaslessCexDepositEstimate(
                MDieselStatus.AVAILABLE,
                amount = BigInteger.valueOf(350_000),
                feeCap = reserve
            )
        )

        assertEquals(reserve, SwapHelpers.gaslessDieselReserve(SOLANA_USDC, estimate))
        assertEquals(BigInteger.valueOf(355_798_776), maxAmount(estimate))
    }

    @Test
    fun cexDepositAsksForTheNativeFeeWhenTheRelayerHasNoQuote() {
        val estimate = cexDepositEstimate(diesel = null)
        val fee = estimate.explainedFee

        assertEquals(false, fee.isGasless)
        assertEquals(
            MFeeTerms(token = null, native = BigInteger.valueOf(5_000_000), stars = null),
            fee.fullFee?.networkTerms
        )
        assertEquals(CEX_DEPOSIT_BALANCE, maxAmount(estimate))
        assertNull(estimate.cexDepositDieselFeeCap)
    }

    @Test
    fun cexDepositOnAChainWithoutARelayerStaysOnTheNativeFee() {
        val trx = MApiSwapAsset(tokenId = "tron:native", chain = "tron", decimals = 6)
        val tronUsdt = MApiSwapAsset(
            tokenId = "tron:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
            chain = "tron",
            decimals = 6,
            tokenAddress = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"
        )
        // A 5 TRX fee and a diesel no relayer on TRON can take
        val estimate = cexDepositEstimate(
            tokenToSend = tronUsdt,
            nativeToken = trx,
            networkFee = 5_000_000,
            diesel = MApiGaslessCexDepositEstimate(
                MDieselStatus.AVAILABLE,
                amount = BigInteger.valueOf(350_000),
                feeCap = BigInteger.valueOf(420_000)
            )
        )

        assertEquals(false, estimate.explainedFee.isGasless)
        assertNull(estimate.cexDepositDieselFeeCap)
    }

    // A CEX quote for the 356.218776 USDC of a wallet with no SOL, against a 0.005 SOL transfer fee
    private fun cexDepositEstimate(
        tokenToSend: MApiSwapAsset = SOLANA_USDC,
        nativeToken: MApiSwapAsset = SOL,
        tokenToReceive: MApiSwapAsset = SOLANA_USDT,
        networkFee: Long = 5_000_000,
        diesel: MApiGaslessCexDepositEstimate?
    ): SwapEstimateResponse {
        val wallet = SwapWalletState(
            accountId = "account",
            addressByChain = mapOf(requireNotNull(tokenToSend.chain) to "source"),
            balances = mapOf(
                tokenToSend.tokenId to CEX_DEPOSIT_BALANCE,
                nativeToken.tokenId to BigInteger.ZERO
            ),
            assets = listOf(tokenToSend, nativeToken, tokenToReceive)
        )
        val request = requireNotNull(
            SwapEstimateRequest.create(
                key = "cex-deposit", wallet = wallet,
                tokenToSend = tokenToSend, tokenToReceive = tokenToReceive,
                nativeTokenToSend = nativeToken, nativeTokenToSendBalance = "0",
                amount = CEX_DEPOSIT_BALANCE, slippage = 0f,
                reverse = false, isFromAmountMax = false, prevEst = null
            )
        )
        return SwapEstimateResponse(
            request = request,
            dex = null,
            cex = MApiSwapCexEstimateResponse(
                fromAmount = BigDecimal("356.218776"),
                toAmount = BigDecimal("356")
            ),
            fee = BigInteger.valueOf(networkFee),
            realFee = BigInteger.valueOf(networkFee),
            error = null,
            cexDepositDiesel = diesel
        )
    }

    private fun maxAmount(estimate: SwapEstimateResponse) = SwapHelpers.calcSwapMaxBalance(
        tokenToSend = estimate.request.tokenToSend,
        tokenToReceive = estimate.request.tokenToReceive,
        addressByChain = estimate.request.wallet.addressByChain,
        balances = estimate.request.wallet.balances,
        lastSwapEstimateResponse = estimate
    )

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

    private companion object {
        val CEX_DEPOSIT_BALANCE: BigInteger = BigInteger.valueOf(356_218_776)
        val SOL = MApiSwapAsset(tokenId = "solana:native", chain = "solana", decimals = 9)
        val SOLANA_USDC = MApiSwapAsset(
            tokenId = "solana:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
            chain = "solana",
            decimals = 6,
            tokenAddress = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
        )
        val SOLANA_USDT = MApiSwapAsset(
            tokenId = "solana:Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
            chain = "solana",
            decimals = 6,
            tokenAddress = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"
        )
    }
}
