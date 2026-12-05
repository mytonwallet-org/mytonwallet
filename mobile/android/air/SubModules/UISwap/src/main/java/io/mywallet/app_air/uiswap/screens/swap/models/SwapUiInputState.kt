package io.mywallet.app_air.uiswap.screens.swap.models

import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.moshi.IApiToken
import io.mywallet.app_air.walletcore.moshi.MApiSwapAsset
import java.math.BigInteger
import java.math.RoundingMode

enum class SwapDetailsVisibility { VISIBLE, CEX, GONE }

data class SwapUiInputState(
    val wallet: SwapWalletState,
    private val input: SwapInputState,
    private val quotedCex: Boolean? = null
) {
    val tokenToSend: IApiToken? = input.tokenToSend
    val tokenToSendMaxAmount: String
        get() {
            return input.tokenToSendMaxAmount ?: maxAmountFmt ?: ""
        }
    val nativeTokenToSend: MApiSwapAsset? =
        wallet.assetsMap[tokenToSend?.mBlockchain?.nativeTokenId]
    val tokenToReceive: IApiToken? = input.tokenToReceive

    val tokenToSendIsSupported = wallet.isSupportedChain(tokenToSend?.mBlockchain)
    val tokenToReceiveIsSupported = wallet.isSupportedChain(tokenToReceive?.mBlockchain)

    val slippage = input.slippage
    val isCex = quotedCex ?: input.isCex

    val showsCexQuote = isCex
    val canSwapByBuyAmount = input.isSameChainSwap && input.canSwapByBuyAmount
    val reverse = input.reverse && !isCex
    val swapDetailsVisibility = if (wallet.isSupportedChain(tokenToSend?.mBlockchain)) {
        if (showsCexQuote) SwapDetailsVisibility.CEX else SwapDetailsVisibility.VISIBLE
    } else {
        SwapDetailsVisibility.GONE
    }

    val amountInput = if (input.reverse && isCex) null else input.amount
    private val tokenToInput = if (reverse) tokenToReceive else tokenToSend
    val amount = tokenToInput?.let {
        CoinUtils.fromDecimal(amountInput, it.decimals)
    }

    internal val tokenToSendBalance: BigInteger =
        tokenToSend?.let { token -> wallet.balances[token.tokenId] } ?: BigInteger.ZERO

    /** A max quote asks for the whole balance, so the fee-adjusted amount it fills in stays out of the key. */
    val key =
        tokenToSend?.tokenId + "_" + tokenToReceive?.tokenId + "_" +
            (if (input.isFromAmountMax) "max$tokenToSendBalance" else amountInput) + "_" +
            reverse + "_" + slippage

    internal val nativeTokenToSendBalance: BigInteger =
        nativeTokenToSend?.let { wallet.balances[it.tokenId] } ?: BigInteger.ZERO

    private val maxAmountFmt: String?
        get() {
            val token = tokenToSend ?: return null
            if (!tokenToSendIsSupported) return null

            return tokenToSendBalance.toString(
                decimals = token.decimals,
                currency = token.symbol ?: "",
                currencyDecimals = tokenToSendBalance.balanceDecimalsCount(token),
                showPositiveSign = false,
                rounding = RoundingMode.DOWN
            )
        }

    val isFromAmountMax: Boolean
        get() {
            return input.isFromAmountMax
        }

    init {
        if (reverse && isCex) {
            throw IllegalStateException()
        }
    }
}
