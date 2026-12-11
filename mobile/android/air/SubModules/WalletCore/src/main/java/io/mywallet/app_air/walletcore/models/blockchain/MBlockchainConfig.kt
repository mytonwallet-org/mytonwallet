package io.mywallet.app_air.walletcore.models.blockchain

import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork

private val STABLECOIN_TOKEN_IDS_BY_NETWORK = MBlockchainNetwork.entries.associateWith { network ->
    MBlockchain.entries.flatMap { chain ->
        listOfNotNull(
            chain.config?.usdtTokenId?.get(network),
            chain.config?.usdcTokenId?.get(network)
        )
    }.filter { it.isNotEmpty() }.toSet()
}

private val STABLECOIN_TOKEN_IDS = STABLECOIN_TOKEN_IDS_BY_NETWORK.values.flatten().toSet()

fun getStablecoinTokenIds(network: MBlockchainNetwork? = null): Set<String> =
    network?.let { STABLECOIN_TOKEN_IDS_BY_NETWORK.getValue(it) } ?: STABLECOIN_TOKEN_IDS

interface MBlockchainConfig {
    val gas: MBlockchain.Gas?
    val nativeIcon: Int?
        get() = null
    val symbolIcon: Int?
    val symbolIconPadded: Int?
    val receiveOrnamentImage: Int?
    val qrIcon: Int?
    val qrGradientColors: IntArray?

    val displayColor: Int
    val feeCheckAddress: String?
    val isCommentSupported: Boolean
    val isEncryptedCommentSupported: Boolean
    val burnAddress: String?
    val isOnRampSupported: Boolean get() = true
    val isOffRampSupported: Boolean get() = true
    val isOnchainSwapSupported: Boolean get() = false
    val canSwapByBuyAmount: Boolean get() = false
    val isCexDepositGaslessSupported: Boolean get() = false
    val canTransferFullNativeBalance: Boolean get() = false

    /**
     * Whether a transfer can cost dollars in fees, as a TRC-20 transfer that burns TRX for energy does. Paying defaults
     * to a token in another chain when one can.
     */
    val hasHighTransferFees: Boolean get() = false
    val multiWalletSupport: MultiWalletSupport?

    val usdtTokenId: Map<MBlockchainNetwork, String> get() = emptyMap()
    val usdcTokenId: Map<MBlockchainNetwork, String> get() = emptyMap()
    val chainStandard: String? get() = null
    val defaultDerivationPath: String? get() = null
    val walletConnectChainIds: Map<MBlockchainNetwork, Int> get() = emptyMap()

    fun isValidAddress(address: String): Boolean
    fun normalizeAddress(address: String): String = address
    fun isValidDNS(address: String): Boolean = false
    fun idToTxHash(id: String?): String? = null

    fun transactionExplorers(): List<MBlockchainExplorer>
    fun addressExplorers(): List<MBlockchainExplorer>
    fun tokenExplorer(): MBlockchainExplorer?
    fun nftExplorer(): MBlockchainExplorer?
}
