package io.mywallet.app_air.walletcore.models.blockchain

import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import java.math.BigDecimal

object RobinhoodConfig : MBlockchainConfig {

    override val gas = MBlockchain.Gas(
        maxSwap = null,
        maxTransfer = BigDecimal.ZERO,
        maxTransferToken = BigDecimal.ZERO
    )

    override val symbolIcon = io.mywallet.app_air.icons.R.drawable.ic_symbol_robinhood
    override val symbolIconPadded = io.mywallet.app_air.icons.R.drawable.ic_symbol_robinhood_15
    override val receiveOrnamentImage =
        io.mywallet.app_air.icons.R.drawable.receive_ornament_robinhood_light

    override val qrIcon = null
    override val displayColor = "#CCFF00".hexToColorInt()
    override val qrGradientColors = intArrayOf(
        "#485011".hexToColorInt(),
        "#000000".hexToColorInt()
    )

    override val feeCheckAddress = EVM_FEE_CHECK_ADDRESS

    override val isOnchainSwapSupported = true
    override val canSwapByBuyAmount = true
    override val isCexDepositGaslessSupported = true

    override val isCommentSupported = false
    override val isEncryptedCommentSupported = false

    override val burnAddress = null
    override val isOffRampSupported = false
    override val multiWalletSupport = MultiWalletSupport.PATH

    override val chainStandard = "ethereum"
    override val defaultDerivationPath = "m/44'/60'/0'/0/{index}"
    override val walletConnectChainIds = mapOf(
        MBlockchainNetwork.MAINNET to 4663,
        MBlockchainNetwork.TESTNET to 46630
    )

    override fun isValidAddress(address: String): Boolean =
        Regex("""^0x[a-fA-F0-9]{40}$""").matches(address)

    override fun idToTxHash(id: String?): String? = id?.substringBefore(":")

    override fun transactionExplorers() = listOf(MBlockchainExplorer.BLOCKSCOUT)

    override fun addressExplorers() = listOf(MBlockchainExplorer.BLOCKSCOUT)

    override fun tokenExplorer() = MBlockchainExplorer.BLOCKSCOUT

    override fun nftExplorer() = null
}
