package io.mywallet.app_air.walletcore.models.blockchain

import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.SOLANA_USDC_TOKEN_ID
import io.mywallet.app_air.walletcore.SOLANA_USDT_TOKEN_ID
import java.math.BigDecimal

object SolanaConfig : MBlockchainConfig {

    override val usdtTokenId = mapOf(
        MBlockchainNetwork.MAINNET to SOLANA_USDT_TOKEN_ID
    )

    override val usdcTokenId = mapOf(
        MBlockchainNetwork.MAINNET to SOLANA_USDC_TOKEN_ID
    )

    override val gas = MBlockchain.Gas(
        maxSwap = null,
        maxTransfer = BigDecimal.ZERO,
        maxTransferToken = BigDecimal.ZERO
    )

    override val symbolIcon = io.mywallet.app_air.icons.R.drawable.ic_symbol_sol

    override val symbolIconPadded = io.mywallet.app_air.icons.R.drawable.ic_symbol_sol_15

    override val receiveOrnamentImage =
        io.mywallet.app_air.icons.R.drawable.receive_ornament_sol_light

    override val qrIcon = null
    override val displayColor = "#864BFF".hexToColorInt()
    override val qrGradientColors = intArrayOf(
        "#5E58BA".hexToColorInt(),
        "#106E73".hexToColorInt()
    )

    override val feeCheckAddress = "35YT7tt9edJbroEKaC3T3XY4cLNWKtVzmyTEfW8LHPEA"

    override val isCommentSupported = true
    override val isEncryptedCommentSupported = false
    override val isOnchainSwapSupported = true
    override val canSwapByBuyAmount = false
    override val isCexDepositGaslessSupported = true

    override val burnAddress = null
    override val multiWalletSupport = MultiWalletSupport.PATH

    // A 32-byte Base58 address shorter than 43 characters starts with `1`
    override fun isValidAddress(address: String): Boolean =
        Regex("""^(?:[1-9A-HJ-NP-Za-km-z]{43,44}|1[1-9A-HJ-NP-Za-km-z]{31,41})$""").matches(address)

    override fun isValidDNS(address: String): Boolean = false

    override fun idToTxHash(id: String?): String? = id?.substringBefore(":")

    override fun transactionExplorers() = listOf(MBlockchainExplorer.SOLSCAN)

    override fun addressExplorers() = listOf(MBlockchainExplorer.SOLSCAN)

    override fun tokenExplorer() = MBlockchainExplorer.SOLSCAN

    override fun nftExplorer() = null
}
