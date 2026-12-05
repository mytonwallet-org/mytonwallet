package io.mywallet.app_air.uiswap.screens.swap.models

import io.mywallet.app_air.uiswap.screens.swap.helpers.SwapHelpers
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcore.helpers.FeeEstimationHelpers
import io.mywallet.app_air.walletcore.models.SwapType
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.IApiToken
import io.mywallet.app_air.walletcore.moshi.MApiSwapEstimateRequest
import io.mywallet.app_air.walletcore.moshi.MDieselStatus
import java.math.BigDecimal
import java.math.BigInteger

@ConsistentCopyVisibility
data class SwapEstimateRequest private constructor(
    val key: String,
    val wallet: SwapWalletState,
    val tokenToSend: IApiToken,
    val tokenToReceive: IApiToken,
    val nativeTokenToSend: IApiToken,
    val nativeTokenToSendBalance: String,
    val amount: BigInteger,
    val slippage: Float,
    val reverse: Boolean,
    val isFromAmountMax: Boolean,
    val prevEst: SwapEstimateResponse?
) {
    val tokenToSendChain: MBlockchain = requireNotNull(tokenToSend.mBlockchain)
    val tokenToSendIsSupported = wallet.isSupportedChain(tokenToSend.mBlockchain)
    val tokenToReceiveIsSupported = wallet.isSupportedChain(tokenToReceive.mBlockchain)
    val isCex = SwapHelpers.isCex(tokenToSend, tokenToReceive)
    val usesUnifiedQuote = !isCex || (
        tokenToSendIsSupported && tokenToReceiveIsSupported &&
            MBlockchain.isEvmChain(tokenToSendChain.name) &&
            (tokenToReceive.mBlockchain?.name?.let { MBlockchain.isEvmChain(it) } == true)
        )

    val shouldTryDiesel: Boolean
    private val nativeBalanceForEstimate = wallet.balances[tokenToSendChain.nativeTokenId]
        ?.takeIf { tokenToSendIsSupported }
        ?.let { CoinUtils.toDecimalString(it, nativeTokenToSend.decimals) }

    init {
        val swapType = SwapType.from(tokenToSend, tokenToReceive, wallet.addressByChain)
        val networkFeeData =
            FeeEstimationHelpers.networkFeeData(
                tokenToSend,
                wallet.isSupportedChain(tokenToSend.mBlockchain),
                swapType,
                prevEst?.dex?.networkFeeValue
            )
        val totalNativeAmount = (networkFeeData?.fee ?: BigDecimal.ZERO) +
            (
                if (networkFeeData?.isNativeIn == true) {
                    CoinUtils.toBigDecimal(
                        amount,
                        nativeTokenToSend.decimals
                    )
                } else {
                    BigDecimal.ZERO
                }
                )
        val nativeBalance = CoinUtils.toBigDecimal(
            wallet.balances[tokenToSendChain.nativeTokenId] ?: BigInteger.ZERO,
            nativeTokenToSend.decimals
        )
        val isEnoughNative = nativeBalance >= totalNativeAmount
        shouldTryDiesel =
            !isEnoughNative && !tokenToSend.isBlockchainNative &&
            prevEst?.dex?.dieselStatus != MDieselStatus.NOT_AVAILABLE
    }

    val estimateRequestDex: MApiSwapEstimateRequest
        get() = MApiSwapEstimateRequest(
            from = tokenToSend.tokenId,
            to = tokenToReceive.tokenId,
            fromAddress = wallet.addressByChain[tokenToSendChain.name],
            fromAmount = if (!reverse) {
                CoinUtils.toBigDecimal(
                    amount,
                    tokenToSend.decimals
                )
            } else {
                null
            },
            toAmount = if (reverse) {
                CoinUtils.toBigDecimal(
                    amount,
                    tokenToReceive.decimals
                )
            } else {
                null
            },
            slippage = slippage,
            toAddress = tokenToReceive.mBlockchain?.name?.let { wallet.addressByChain[it] },
            shouldTryDiesel = shouldTryDiesel,
            walletVersion = null,
            isFromAmountMax = isFromAmountMax,
            toncoinBalance = nativeTokenToSendBalance,
            nativeBalance = nativeBalanceForEstimate
        )

    val estimateRequestCex: MApiSwapEstimateRequest
        get() {
            if (reverse && isCex) {
                throw IllegalStateException()
            }

            return MApiSwapEstimateRequest(
                from = tokenToSend.tokenId,
                to = tokenToReceive.tokenId,
                slippage = null,
                fromAmount = CoinUtils.toBigDecimal(amount, tokenToSend.decimals),
                toAmount = null,
                fromAddress = wallet.addressByChain[tokenToSend.mBlockchain?.name],
                toAddress = wallet.addressByChain[tokenToReceive.mBlockchain?.name],
                cexLabel = null,
                shouldTryDiesel = null,
                walletVersion = null,
                isFromAmountMax = isFromAmountMax,
                toncoinBalance = nativeTokenToSendBalance,
                nativeBalance = nativeBalanceForEstimate
            )
        }

    companion object {
        fun create(
            key: String,
            wallet: SwapWalletState,
            tokenToSend: IApiToken,
            tokenToReceive: IApiToken,
            nativeTokenToSend: IApiToken?,
            nativeTokenToSendBalance: String,
            amount: BigInteger,
            slippage: Float,
            reverse: Boolean,
            isFromAmountMax: Boolean,
            prevEst: SwapEstimateResponse?
        ): SwapEstimateRequest? {
            if (nativeTokenToSend == null || tokenToSend.mBlockchain == null) {
                return null
            }
            return SwapEstimateRequest(
                key = key,
                wallet = wallet,
                tokenToSend = tokenToSend,
                tokenToReceive = tokenToReceive,
                nativeTokenToSend = nativeTokenToSend,
                nativeTokenToSendBalance = nativeTokenToSendBalance,
                amount = amount,
                slippage = slippage,
                reverse = reverse,
                isFromAmountMax = isFromAmountMax,
                prevEst = prevEst
            )
        }
    }
}
