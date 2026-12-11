package io.mywallet.app_air.walletcore.models.blockchain

import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.HYPERLIQUID_USDC_MAINNET_TOKEN_ID
import java.math.BigDecimal

object HyperliquidConfig : MBlockchainConfig {

    override val usdcTokenId = mapOf(
        MBlockchainNetwork.MAINNET to HYPERLIQUID_USDC_MAINNET_TOKEN_ID
    )

    override val gas = MBlockchain.Gas(
        maxSwap = null,
        maxTransfer = BigDecimal.ZERO,
        maxTransferToken = BigDecimal.ZERO
    )

    override val symbolIcon = io.mywallet.app_air.icons.R.drawable.ic_symbol_hyperliquid
    override val symbolIconPadded = io.mywallet.app_air.icons.R.drawable.ic_symbol_hyperliquid
    override val receiveOrnamentImage =
        io.mywallet.app_air.icons.R.drawable.receive_ornament_hyperliquid_light

    override val qrIcon = null
    override val displayColor = "#00AF98".hexToColorInt()
    override val qrGradientColors = intArrayOf(
        "#4B6563".hexToColorInt(),
        "#24534B".hexToColorInt()
    )

    override val feeCheckAddress = EVM_FEE_CHECK_ADDRESS

    override val isCexDepositGaslessSupported = true

    override val isCommentSupported = false
    override val isEncryptedCommentSupported = false

    override val burnAddress = null
    override val isOffRampSupported = false
    override val multiWalletSupport = MultiWalletSupport.PATH

    override val chainStandard = "ethereum"
    override val defaultDerivationPath = "m/44'/60'/0'/0/{index}"
    override val walletConnectChainIds = mapOf(
        MBlockchainNetwork.MAINNET to 999,
        MBlockchainNetwork.TESTNET to 998
    )

    override fun isValidAddress(address: String): Boolean =
        Regex("""^0x[a-fA-F0-9]{40}$""").matches(address)

    override fun idToTxHash(id: String?): String? = id?.substringBefore(":")

    override fun transactionExplorers() = listOf(MBlockchainExplorer.HYPEREVMSCAN)

    override fun addressExplorers() = listOf(MBlockchainExplorer.HYPEREVMSCAN)

    override fun tokenExplorer() = MBlockchainExplorer.HYPEREVMSCAN

    override fun nftExplorer() = null
}
