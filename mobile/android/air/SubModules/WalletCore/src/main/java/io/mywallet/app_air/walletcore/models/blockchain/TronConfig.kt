package io.mywallet.app_air.walletcore.models.blockchain

import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.TRON_USDT_TESTNET_TOKEN_ID
import io.mywallet.app_air.walletcore.TRON_USDT_TOKEN_ID
import java.math.BigDecimal

object TronConfig : MBlockchainConfig {

    override val usdtTokenId = mapOf(
        MBlockchainNetwork.MAINNET to TRON_USDT_TOKEN_ID,
        MBlockchainNetwork.TESTNET to TRON_USDT_TESTNET_TOKEN_ID
    )

    override val gas = MBlockchain.Gas(
        maxSwap = null,
        maxTransfer = BigDecimal("1"),
        maxTransferToken = BigDecimal("30")
    )

    override val symbolIcon = io.mywallet.app_air.icons.R.drawable.ic_symbol_tron

    override val symbolIconPadded = io.mywallet.app_air.icons.R.drawable.ic_symbol_tron_15

    override val receiveOrnamentImage =
        io.mywallet.app_air.icons.R.drawable.receive_ornament_tron_light

    override val qrIcon = null
    override val displayColor = "#E65850".hexToColorInt()
    override val qrGradientColors = intArrayOf(
        "#A32F22".hexToColorInt(),
        "#9A184A".hexToColorInt()
    )

    override val feeCheckAddress = "TW2LXSebZ7Br1zHaiA2W1zRojDkDwjGmpw"

    override val isCommentSupported = false
    override val isEncryptedCommentSupported = false

    override val burnAddress = null
    override val multiWalletSupport = MultiWalletSupport.PATH
    override val hasHighTransferFees = true

    override fun isValidAddress(address: String): Boolean =
        Regex("""^T[1-9A-HJ-NP-Za-km-z]{33}$""").matches(address)

    override fun idToTxHash(id: String?): String? = id?.substringBefore(":")

    override fun transactionExplorers() = listOf(MBlockchainExplorer.TRONSCAN)

    override fun addressExplorers() = listOf(MBlockchainExplorer.TRONSCAN)

    override fun tokenExplorer() = MBlockchainExplorer.TRONSCAN

    override fun nftExplorer() = null
}
