package io.mywallet.app_air.uiswap.screens.swap.helpers

import io.mywallet.app_air.uiswap.screens.swap.models.SwapEstimateResponse
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcore.models.SwapType
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.IApiToken
import io.mywallet.app_air.walletcore.moshi.MApiSwapEstimateResponse
import io.mywallet.app_air.walletcore.moshi.MDieselStatus
import io.mywallet.app_air.walletcore.moshi.explainedFee.ExplainedSwapFee
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFee
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFeePrecision
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFeeTerms
import java.math.BigDecimal
import java.math.BigInteger
import java.math.RoundingMode

class SwapHelpers {
    companion object {
        fun swapType(
            tokenToSend: IApiToken,
            tokenToReceive: IApiToken?,
            walletAddressByChain: Map<String, String>
        ): SwapType = if (tokenToReceive == null) {
            SwapType.ON_CHAIN
        } else {
            SwapType.from(
                tokenToSend,
                tokenToReceive,
                walletAddressByChain = walletAddressByChain
            )
        }

        fun isBatchSwapTx(dex: MApiSwapEstimateResponse?, tokenToSend: IApiToken?): Boolean {
            if (dex?.needsBatch != true) return false
            val chain = tokenToSend?.chain ?: return false
            return MBlockchain.isEvmChain(chain)
        }

        /** An EVM DEX build can become a batch after the estimate, so the confirm step reserves a second key read. */
        fun reservesBatchKeyRead(dex: MApiSwapEstimateResponse?, tokenToSend: IApiToken?): Boolean {
            if (dex == null) return false
            val chain = tokenToSend?.chain ?: return false
            return MBlockchain.isEvmChain(chain)
        }

        fun isCex(tokenToSend: IApiToken?, tokenToReceive: IApiToken?): Boolean {
            val token1 = tokenToSend ?: return false
            val token2 = tokenToReceive ?: return false

            val isOnchainSwap = token1.mBlockchain != null &&
                token1.mBlockchain == token2.mBlockchain &&
                token1.mBlockchain?.isOnchainSwapSupported == true
            return !isOnchainSwap
        }

        fun calcSwapMaxBalance(
            tokenToSend: IApiToken?,
            tokenToReceive: IApiToken?,
            addressByChain: Map<String, String>?,
            balances: Map<String, BigInteger>?,
            lastSwapEstimateResponse: SwapEstimateResponse?,
            fallbackToMax: Boolean = false
        ): BigInteger {
            val tokenToSend = tokenToSend ?: return BigInteger.ZERO
            val tokenBalance = balances?.get(tokenToSend.tokenId) ?: BigInteger.ZERO

            val swapType = swapType(
                tokenToSend,
                tokenToReceive,
                addressByChain ?: emptyMap()
            )

            val maxAmountFromBackend = if (lastSwapEstimateResponse?.request?.isFromAmountMax ==
                true
            ) {
                CoinUtils.fromDecimal(
                    lastSwapEstimateResponse.dex?.fromAmount,
                    tokenToSend.decimals
                )
            } else {
                null
            }
            val networkTerms = lastSwapEstimateResponse?.explainedFee?.fullFee?.networkTerms
            val doesDieselReduceMax = tokenToSend.chain?.let { MBlockchain.isEvmChain(it) } == true
            // A CEX quotes same-chain pairs as well
            val isCex = lastSwapEstimateResponse?.let { it.cex != null || it.request.isCex } == true

            return calcSwapMaxBalanceFromInputs(
                swapType = swapType,
                tokenBalance = tokenBalance,
                isNativeToken = tokenToSend.isBlockchainNative,
                networkTerms = networkTerms,
                isCex = isCex,
                cexNativeFee = lastSwapEstimateResponse?.fee,
                maxAmountFromBackend = maxAmountFromBackend,
                doesDieselReduceMax = doesDieselReduceMax,
                fallbackToMax = fallbackToMax
            )
        }

        /**
         * Diesel charged on top of the sold amount, by an EVM paymaster or the relayer of a CEX deposit, that a Max
         * swap of a non-native token leaves in the wallet
         */
        fun gaslessDieselReserve(
            tokenToSend: IApiToken,
            estimate: SwapEstimateResponse?
        ): BigInteger? {
            if (tokenToSend.isBlockchainNative ||
                estimate?.request?.tokenToSend?.tokenId != tokenToSend.tokenId ||
                !estimate.explainedFee.isGasless ||
                (
                    estimate.cex == null &&
                        tokenToSend.chain?.let { MBlockchain.isEvmChain(it) } != true
                    )
            ) {
                return null
            }
            return estimate.explainedFee.fullFee?.networkTerms?.token
                ?.takeIf { it > BigInteger.ZERO }
        }

        /**
         * TON diesel is taken from inside fromAmount, so a backend Max must not reserve it again.
         * EVM paymaster diesel is charged on top of fromAmount, so Max leaves that reserve.
         */
        internal fun calcSwapMaxBalanceFromInputs(
            swapType: SwapType,
            tokenBalance: BigInteger,
            isNativeToken: Boolean,
            networkTerms: MFeeTerms?,
            isCex: Boolean,
            cexNativeFee: BigInteger?,
            maxAmountFromBackend: BigInteger?,
            doesDieselReduceMax: Boolean = false,
            fallbackToMax: Boolean = false
        ): BigInteger {
            if (swapType == SwapType.CROSS_CHAIN_TO_WALLET) {
                return if (fallbackToMax) tokenBalance else BigInteger.ZERO
            }

            // TON (and similar): backend Max is already the gross spendable input
            if (maxAmountFromBackend != null && !doesDieselReduceMax) {
                return maxAmountFromBackend
            }

            var maxAmount = maxAmountFromBackend ?: tokenBalance

            networkTerms?.let {
                // CEX token fee, or EVM paymaster diesel charged outside fromAmount
                if (isCex || doesDieselReduceMax) {
                    maxAmount -= it.token ?: BigInteger.ZERO
                }

                // Backend max already reserved the native fee; only subtract it from a wallet-balance max
                if (maxAmountFromBackend == null && isNativeToken) {
                    maxAmount -= it.native ?: BigInteger.ZERO
                }
            }

            val shouldUseCexNativeFee = isCex && isNativeToken && networkTerms == null &&
                maxAmountFromBackend == null
            if (shouldUseCexNativeFee) {
                maxAmount -= cexNativeFee ?: BigInteger.ZERO
            }

            if (maxAmount <= BigInteger.ZERO) {
                return if (fallbackToMax &&
                    !shouldUseCexNativeFee
                ) {
                    tokenBalance
                } else {
                    BigInteger.ZERO
                }
            }

            return maxAmount
        }

        fun explainApiSwapFee(swapEstimateResponse: SwapEstimateResponse): ExplainedSwapFee {
            if (!shouldSwapBeGasless(swapEstimateResponse)) {
                return explainGasfullSwapFee(
                    swapEstimateResponse.fee,
                    swapEstimateResponse.realFee
                )
            }

            // A CEX deposit diesel is charged in the token on top of the deposit, and is shown as the whole network fee
            val cexDepositDiesel = swapEstimateResponse.cexDepositDiesel
            return if (cexDepositDiesel != null) {
                explainPaymasterSwapFee(cexDepositDiesel.feeCap, swapEstimateResponse.fee)
            } else {
                explainGaslessSwapFee(swapEstimateResponse)
            }
        }

        fun canCexDepositBeGasless(token: IApiToken): Boolean =
            token.mBlockchain?.isCexDepositGaslessSupported == true && !token.isBlockchainNative

        private fun shouldSwapBeGasless(swapEstimateResponse: SwapEstimateResponse): Boolean {
            val request = swapEstimateResponse.request
            val dieselStatus = swapEstimateResponse.dieselStatus ?: return false
            val networkFee = swapEstimateResponse.fee ?: return false
            val nativeBalance = request.wallet.balances[request.nativeTokenToSend.tokenId]
                ?: return false
            val canRouteBeGasless = if (swapEstimateResponse.cex != null) {
                canCexDepositBeGasless(request.tokenToSend)
            } else {
                swapEstimateResponse.swapType == SwapType.ON_CHAIN
            }

            return canRouteBeGasless &&
                !request.tokenToSend.isBlockchainNative &&
                dieselStatus != MDieselStatus.NOT_AVAILABLE &&
                nativeBalance < networkFee
        }

        private fun explainGaslessSwapFee(
            swapEstimateResponse: SwapEstimateResponse
        ): ExplainedSwapFee {
            val dex = swapEstimateResponse.dex ?: return ExplainedSwapFee(isGasless = true)

            val nativeBalance =
                swapEstimateResponse.request.nativeTokenToSendBalance.toBigDecimalOrNull()
                    ?: return ExplainedSwapFee(isGasless = true)
            val nativeBalanceBigInt = CoinUtils.fromDecimal(
                nativeBalance,
                swapEstimateResponse.request.nativeTokenToSend.decimals
            )

            val dieselFeeBigDecimal = dex.dieselFee?.toBigDecimalOrNull()
                ?: return ExplainedSwapFee(isGasless = true)
            val dieselFeeBigInt = CoinUtils.fromDecimal(
                dieselFeeBigDecimal,
                swapEstimateResponse.request.tokenToSend.decimals
            )

            if (MBlockchain.isEvmChain(swapEstimateResponse.request.tokenToSendChain.name)) {
                return explainPaymasterSwapFee(
                    dieselFee = dieselFeeBigInt ?: return ExplainedSwapFee(isGasless = true),
                    nativeFee = swapEstimateResponse.fee
                )
            }

            val isExact = dex.realNetworkFeeValue?.let {
                BigDecimal(dex.networkFeeValue).subtract(it.toBigDecimal())
                    .compareTo(BigDecimal.ZERO) == 0
            } ?: false

            val dieselKey = if (dex.dieselStatus == MDieselStatus.STARS_FEE) "stars" else "token"
            val starsFee = if (dieselKey == "stars") dieselFeeBigInt else null
            val tokenFee = if (dieselKey == "token") dieselFeeBigInt else null

            val fullNetworkTerms = MFeeTerms(
                token = tokenFee,
                native = nativeBalanceBigInt,
                stars = starsFee
            )

            val fullFee = MFee(
                precision = if (isExact) MFeePrecision.EXACT else MFeePrecision.LESS_THAN,
                terms = fullNetworkTerms,
                nativeSum = swapEstimateResponse.fee,
                networkTerms = fullNetworkTerms
            )

            val realFee = dex.realNetworkFeeValue?.let { realNetFee ->
                val feeCoveredByDiesel = BigDecimal(dex.networkFeeValue) - nativeBalance
                val realFeeInDiesel =
                    dieselFeeBigDecimal.divide(feeCoveredByDiesel, 18, RoundingMode.HALF_UP)
                        .multiply(realNetFee.toBigDecimal())
                val dieselRealFee = dieselFeeBigDecimal.min(realFeeInDiesel)
                val nativeRealFee =
                    (realNetFee.toBigDecimal() - feeCoveredByDiesel).coerceAtLeast(BigDecimal.ZERO)

                val nativeRealBigInt = CoinUtils.fromDecimal(
                    nativeRealFee,
                    swapEstimateResponse.request.nativeTokenToSend.decimals
                )
                val dieselRealBigInt = CoinUtils.fromDecimal(
                    dieselRealFee,
                    swapEstimateResponse.request.tokenToSend.decimals
                )

                val realNetworkTerms = MFeeTerms(
                    token = if (dieselKey == "token") dieselRealBigInt else null,
                    stars = if (dieselKey == "stars") dieselRealBigInt else null,
                    native = nativeRealBigInt
                )

                MFee(
                    precision = if (isExact) MFeePrecision.EXACT else MFeePrecision.APPROXIMATE,
                    terms = realNetworkTerms,
                    nativeSum = swapEstimateResponse.realFee,
                    networkTerms = realNetworkTerms
                )
            }

            return ExplainedSwapFee(
                isGasless = true,
                excessFee = dex.realNetworkFeeValue?.let {
                    CoinUtils.fromDecimal(
                        (BigDecimal(dex.networkFeeValue) - it.toBigDecimal())
                            .coerceAtLeast(BigDecimal.ZERO),
                        swapEstimateResponse.request.nativeTokenToSend.decimals
                    )
                } ?: BigInteger.ZERO,
                fullFee = fullFee,
                realFee = realFee
            )
        }

        /**
         * An EVM diesel is a paymaster that takes the whole network fee in the sold token, so the native balance pays
         * none of it. The diesel is quoted with a reserve, so the paymaster takes less. A TON diesel pays only what
         * the native balance lacks.
         */
        internal fun explainPaymasterSwapFee(
            dieselFee: BigInteger,
            nativeFee: BigInteger?
        ): ExplainedSwapFee {
            val terms = MFeeTerms(token = dieselFee, native = null, stars = null)
            val fee = MFee(
                precision = MFeePrecision.LESS_THAN,
                terms = terms,
                nativeSum = nativeFee,
                networkTerms = terms
            )
            // No excess fee: the paymaster charges the token it spent, nothing returns as the native token
            return ExplainedSwapFee(isGasless = true, fullFee = fee, realFee = fee)
        }

        internal fun explainGasfullSwapFee(
            networkFee: BigInteger?,
            realNetworkFee: BigInteger?
        ): ExplainedSwapFee {
            if (networkFee == null) return ExplainedSwapFee(isGasless = false)

            val isExact =
                realNetworkFee?.let { networkFee.subtract(it) == BigInteger.ZERO }
                    ?: false
            val precision = if (isExact) MFeePrecision.EXACT else MFeePrecision.LESS_THAN

            val networkTerms = MFeeTerms(
                token = null,
                native = networkFee,
                stars = null
            )

            val fullTerms = MFeeTerms(
                token = null,
                native = networkFee,
                stars = null
            )

            val fullFee = MFee(
                precision = precision,
                terms = fullTerms,
                nativeSum = fullTerms.native,
                networkTerms = networkTerms
            )

            val realTerms = realNetworkFee?.let {
                MFeeTerms(
                    token = fullTerms.token,
                    native = it,
                    stars = null
                )
            }

            val realNetworkTerms = realNetworkFee?.let {
                MFeeTerms(
                    token = null,
                    native = it,
                    stars = null
                )
            }

            val realFee = realTerms?.let {
                MFee(
                    precision = if (isExact) MFeePrecision.EXACT else MFeePrecision.APPROXIMATE,
                    terms = it,
                    nativeSum = it.native,
                    networkTerms = realNetworkTerms
                )
            }

            return ExplainedSwapFee(
                isGasless = false,
                excessFee = realNetworkFee?.let {
                    (networkFee - it).coerceAtLeast(BigInteger.ZERO)
                } ?: BigInteger.ZERO,
                fullFee = fullFee,
                realFee = realFee
            )
        }
    }
}
