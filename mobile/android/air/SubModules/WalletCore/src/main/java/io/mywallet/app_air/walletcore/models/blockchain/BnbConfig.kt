package io.mywallet.app_air.walletcore.models.blockchain

import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.BSC_USDT_MAINNET_TOKEN_ID
import java.math.BigDecimal

object BnbConfig : MBlockchainConfig {

    override val usdtTokenId = mapOf(
        MBlockchainNetwork.MAINNET to BSC_USDT_MAINNET_TOKEN_ID,
        MBlockchainNetwork.TESTNET to BSC_USDT_MAINNET_TOKEN_ID
    )

    override val gas = MBlockchain.Gas(
        maxSwap = null,
        maxTransfer = BigDecimal.ZERO,
        maxTransferToken = BigDecimal.ZERO
    )

    override val symbolIcon = io.mywallet.app_air.icons.R.drawable.ic_symbol_bnb
    override val symbolIconPadded = io.mywallet.app_air.icons.R.drawable.ic_symbol_bnb
    override val receiveOrnamentImage =
        io.mywallet.app_air.icons.R.drawable.receive_ornament_bnb_light

    override val qrIcon = null
    override val displayColor = "#F39D08".hexToColorInt()
    override val qrGradientColors = intArrayOf(
        "#6A6218".hexToColorInt(),
        "#644C1A".hexToColorInt()
    )

    override val feeCheckAddress = EVM_FEE_CHECK_ADDRESS

    override val isOnchainSwapSupported = true
    override val canSwapByBuyAmount = true
    override val isCexDepositGaslessSupported = true

    override val isCommentSupported = false
    override val isEncryptedCommentSupported = false

    override val burnAddress = null
    override val multiWalletSupport = MultiWalletSupport.PATH

    override val chainStandard = "ethereum"
    override val defaultDerivationPath = "m/44'/60'/0'/0/{index}"
    override val walletConnectChainIds = mapOf(
        MBlockchainNetwork.MAINNET to 56,
        MBlockchainNetwork.TESTNET to 97
    )

    override fun isValidAddress(address: String): Boolean =
        Regex("""^0x[a-fA-F0-9]{40}$""").matches(address)

    override fun idToTxHash(id: String?): String? = id?.substringBefore(":")

    override fun transactionExplorers() = listOf(MBlockchainExplorer.BSCTRACE)

    override fun addressExplorers() = listOf(MBlockchainExplorer.BSCTRACE)

    override fun tokenExplorer() = MBlockchainExplorer.BSCTRACE

    override fun nftExplorer() = MBlockchainExplorer.BSCTRACE
}
