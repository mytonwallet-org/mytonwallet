package io.mywallet.app_air.uiswap.screens.swap.models

import io.mywallet.app_air.uiswap.screens.swap.helpers.SwapHelpers
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.IApiToken

data class SwapInputState(
    val tokenToSend: IApiToken? = null,
    val tokenToSendMaxAmount: String? = null,
    val tokenToReceive: IApiToken? = null,
    val amount: String? = null,
    val reverse: Boolean = false,
    val isFromAmountMax: Boolean = false,
    val slippage: Float = 0f
) {
    val isCex = SwapHelpers.isCex(tokenToSend, tokenToReceive)

    val isSameChainSwap: Boolean
        get() {
            val sendChain = tokenToSend?.mBlockchain ?: MBlockchain.ton
            val receiveChain = tokenToReceive?.mBlockchain ?: MBlockchain.ton
            return sendChain == receiveChain && sendChain.isOnchainSwapSupported
        }

    val canSwapByBuyAmount: Boolean
        get() = (tokenToSend?.mBlockchain ?: MBlockchain.ton).canSwapByBuyAmount
}
