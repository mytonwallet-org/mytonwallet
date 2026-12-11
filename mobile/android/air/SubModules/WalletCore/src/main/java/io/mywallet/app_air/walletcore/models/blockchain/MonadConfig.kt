package io.mywallet.app_air.walletcore.models.blockchain

import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import java.math.BigDecimal

object MonadConfig : MBlockchainConfig {

    override val gas = MBlockchain.Gas(
        maxSwap = null,
        maxTransfer = BigDecimal.ZERO,
        maxTransferToken = BigDecimal.ZERO
    )

    override val symbolIcon = io.mywallet.app_air.icons.R.drawable.ic_symbol_monad
    override val symbolIconPadded = io.mywallet.app_air.icons.R.drawable.ic_symbol_monad
    override val receiveOrnamentImage =
        io.mywallet.app_air.icons.R.drawable.receive_ornament_monad_light

    override val qrIcon = null
    override val displayColor = "#5F51AA".hexToColorInt()
    override val qrGradientColors = intArrayOf(
        "#5F51AA".hexToColorInt(),
        "#40409E".hexToColorInt()
    )

    override val feeCheckAddress = EVM_FEE_CHECK_ADDRESS

    override val isOnchainSwapSupported = false
    override val canSwapByBuyAmount = false
    override val isCexDepositGaslessSupported = true

    override val isCommentSupported = false
    override val isEncryptedCommentSupported = false

    override val burnAddress = null
    override val isOnRampSupported = false
    override val isOffRampSupported = false
    override val multiWalletSupport = MultiWalletSupport.PATH

    override val chainStandard = "ethereum"
    override val defaultDerivationPath = "m/44'/60'/0'/0/{index}"
    override val walletConnectChainIds = mapOf(
        MBlockchainNetwork.MAINNET to 143,
        MBlockchainNetwork.TESTNET to 10143
    )

    override fun isValidAddress(address: String): Boolean =
        Regex("""^0x[a-fA-F0-9]{40}$""").matches(address)

    override fun idToTxHash(id: String?): String? = id?.substringBefore(":")

    override fun transactionExplorers() = listOf(MBlockchainExplorer.MONADSCAN)

    override fun addressExplorers() = listOf(MBlockchainExplorer.MONADSCAN)

    override fun tokenExplorer() = MBlockchainExplorer.MONADSCAN

    override fun nftExplorer() = MBlockchainExplorer.MONADSCAN
}
