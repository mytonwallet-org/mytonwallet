package io.mywallet.app_air.walletcore.models.blockchain

import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.TON_USDT_TESTNET_TOKEN_ID
import io.mywallet.app_air.walletcore.TON_USDT_TOKEN_ID
import java.math.BigDecimal

object TonConfig : MBlockchainConfig {

    override val usdtTokenId = mapOf(
        MBlockchainNetwork.MAINNET to TON_USDT_TOKEN_ID,
        MBlockchainNetwork.TESTNET to TON_USDT_TESTNET_TOKEN_ID
    )

    override val gas = MBlockchain.Gas(
        maxSwap = BigDecimal("0.4"),
        maxTransfer = BigDecimal("0.015"),
        maxTransferToken = BigDecimal("0.06")
    )

    override val nativeIcon: Int
        get() = io.mywallet.app_air.icons.R.drawable.ic_token_gram

    override val symbolIcon = io.mywallet.app_air.icons.R.drawable.ic_symbol_ton

    override val symbolIconPadded = io.mywallet.app_air.icons.R.drawable.ic_symbol_ton_15

    override val receiveOrnamentImage =
        io.mywallet.app_air.icons.R.drawable.receive_ornament_ton_light

    override val qrIcon = null
    override val displayColor = "#2C92F0".hexToColorInt()
    override val qrGradientColors = intArrayOf(
        "#158AA0".hexToColorInt(),
        "#13499C".hexToColorInt()
    )

    override val feeCheckAddress = "UQBE5NzPPnfb6KAy7Rba2yQiuUnihrfcFw96T-p5JtZjAl_c"

    override val isCommentSupported = true
    override val isEncryptedCommentSupported = true
    override val isOnchainSwapSupported = true
    override val canSwapByBuyAmount = true
    override val isCexDepositGaslessSupported = true
    override val canTransferFullNativeBalance = true

    override val burnAddress = "UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ"
    override val multiWalletSupport = MultiWalletSupport.VERSION

    override fun isValidAddress(address: String): Boolean =
        Regex("""^([-\w_]{48}|0:[\da-fA-F]{64})$""").matches(address)

    override fun isValidDNS(address: String): Boolean {
        val zones = listOf(
            Regex("""^([-\da-z]+\.){0,2}[-\da-z]{4,126}\.ton$""", RegexOption.IGNORE_CASE),
            Regex("""^([-\da-z]+\.){0,2}[-_\da-z]{4,32}\.t\.me$""", RegexOption.IGNORE_CASE),
            Regex(
                """^([-\da-z]+\.){0,2}[\da-z]{1,24}\.(vip|ton\.vip|vip\.ton)$""",
                RegexOption.IGNORE_CASE
            ),
            Regex("""^([-\da-z]+\.){0,2}[-\da-z]{1,127}\.grm$""", RegexOption.IGNORE_CASE)
        )
        return zones.any { it.matches(address) }
    }

    override fun idToTxHash(id: String?): String? = id?.substringBefore(":")

    override fun transactionExplorers() = listOf(
        MBlockchainExplorer.TONSCAN,
        MBlockchainExplorer.TONVIEWER,
        MBlockchainExplorer.ACTONSCAN
    )

    override fun addressExplorers() = listOf(
        MBlockchainExplorer.TONSCAN,
        MBlockchainExplorer.TONVIEWER,
        MBlockchainExplorer.ACTONSCAN
    )

    override fun tokenExplorer() = MBlockchainExplorer.TONSCAN

    override fun nftExplorer() = MBlockchainExplorer.TONSCAN
}
