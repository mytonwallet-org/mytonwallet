package io.mywallet.app_air.walletcore.models.blockchain

import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.BASE_USDC_MAINNET_TOKEN_ID
import io.mywallet.app_air.walletcore.BASE_USDT_MAINNET_TOKEN_ID
import java.math.BigDecimal

object BaseConfig : MBlockchainConfig {

    override val usdtTokenId = mapOf(
        MBlockchainNetwork.MAINNET to BASE_USDT_MAINNET_TOKEN_ID,
        MBlockchainNetwork.TESTNET to BASE_USDT_MAINNET_TOKEN_ID
    )

    override val usdcTokenId = mapOf(
        MBlockchainNetwork.MAINNET to BASE_USDC_MAINNET_TOKEN_ID
    )

    override val gas = MBlockchain.Gas(
        maxSwap = null,
        maxTransfer = BigDecimal.ZERO,
        maxTransferToken = BigDecimal.ZERO
    )

    override val symbolIcon = io.mywallet.app_air.icons.R.drawable.ic_symbol_base
    override val symbolIconPadded = io.mywallet.app_air.icons.R.drawable.ic_symbol_base
    override val receiveOrnamentImage =
        io.mywallet.app_air.icons.R.drawable.receive_ornament_base_light

    override val qrIcon = io.mywallet.app_air.icons.R.drawable.ic_blockchain_base_128_qr
    override val displayColor = "#0052FF".hexToColorInt()
    override val qrGradientColors = intArrayOf(
        "#424DB8".hexToColorInt(),
        "#2050A1".hexToColorInt()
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
        MBlockchainNetwork.MAINNET to 8453,
        MBlockchainNetwork.TESTNET to 84532
    )

    override fun isValidAddress(address: String): Boolean =
        Regex("""^0x[a-fA-F0-9]{40}$""").matches(address)

    override fun idToTxHash(id: String?): String? = id?.substringBefore(":")

    override fun transactionExplorers() = listOf(MBlockchainExplorer.BASESCAN)

    override fun addressExplorers() = listOf(MBlockchainExplorer.BASESCAN)

    override fun tokenExplorer() = MBlockchainExplorer.BASESCAN

    override fun nftExplorer() = MBlockchainExplorer.BASESCAN
}
