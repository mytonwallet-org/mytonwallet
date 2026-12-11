package io.mywallet.app_air.walletcore.models.blockchain

import com.squareup.moshi.JsonClass
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import java.math.BigDecimal

enum class MultiWalletSupport {
    VERSION,
    PATH
}

@Suppress("EnumEntryName")
@JsonClass(generateAdapter = false)
enum class MBlockchain(
    val icon: Int,
    val nativeTokenId: String,
    val displayName: String,
    internal val config: MBlockchainConfig? = null,
    val isSupported: Boolean = false
) {

    bitcoin(
        R.drawable.ic_blockchain_bitcoin_40,
        "bitcoin:native",
        "Bitcoin",
        BitcoinConfig,
        isSupported = true
    ),

    ethereum(
        R.drawable.ic_blockchain_ethereum_128,
        "ethereum:native",
        "Ethereum",
        EthereumConfig,
        isSupported = true
    ),

    solana(
        R.drawable.ic_blockchain_solana_40,
        "solana:native",
        "Solana",
        SolanaConfig,
        isSupported = true
    ),

    hyperliquid(
        R.drawable.ic_blockchain_hyperliquid_128,
        "hyperliquid:native",
        "Hyperliquid",
        HyperliquidConfig,
        isSupported = true
    ),

    ton(
        R.drawable.ic_blockchain_ton_128,
        "ton:native",
        "TON",
        TonConfig,
        isSupported = true
    ),

    tron(
        R.drawable.ic_blockchain_tron_40,
        "tron:native",
        "TRON",
        TronConfig,
        isSupported = true
    ),

    bnb(
        R.drawable.ic_blockchain_bnb_128,
        "bnb:native",
        "BNB",
        BnbConfig,
        isSupported = true
    ),

    base(
        R.drawable.ic_blockchain_base_128,
        "base:native",
        "Base",
        BaseConfig,
        isSupported = true
    ),

    arc(
        R.drawable.ic_blockchain_arc_128,
        "arc:native",
        "Arc",
        ArcConfig,
        isSupported = true
    ),

    robinhood(
        R.drawable.ic_blockchain_robinhood_128,
        "robinhood:native",
        "Robinhood",
        RobinhoodConfig,
        isSupported = true
    ),

    monad(
        R.drawable.ic_blockchain_monad_128,
        "monad:native",
        "Monad",
        MonadConfig,
        isSupported = true
    ),

    arbitrum(
        R.drawable.ic_blockchain_arbitrum_128,
        "arbitrum:native",
        "Arbitrum",
        ArbitrumConfig,
        isSupported = true
    ),

    polygon(
        R.drawable.ic_blockchain_polygon_128,
        "polygon:native",
        "Polygon",
        PolygonConfig,
        isSupported = true
    ),

    avalanche(
        R.drawable.ic_blockchain_avalanche_128,
        "avalanche:native",
        "Avalanche",
        AvalancheConfig,
        isSupported = true
    ),

    optimism(
        R.drawable.ic_blockchain_optimism_128,
        "optimism:native",
        "Optimism",
        OptimismConfig,
        isSupported = true
    ),

    zcash(
        R.drawable.ic_blockchain_zcash_128,
        "zcash:native",
        "Zcash",
        ZcashConfig,
        isSupported = true
    ),

    dogecoin(
        R.drawable.ic_blockchain_doge_128,
        "dogecoin:native",
        "Dogecoin",
        DogecoinConfig,
        isSupported = true
    ),

    litecoin(
        R.drawable.ic_blockchain_litecoin_128,
        "litecoin:native",
        "Litecoin",
        LitecoinConfig,
        isSupported = true
    ),

    bitcoincash(
        R.drawable.ic_blockchain_bitcoin_cash_128,
        "bitcoincash:native",
        "Bitcoin Cash",
        BitcoinCashConfig,
        isSupported = true
    ),

    // unsupported examples (data only, no config yet). The backend names their coins `<chain>:native`, apart from
    // DOT, which it lists as a token of Polkadot
    polkadot(R.drawable.ic_blockchain_polkadot_128, "polkadot:dot", "Polkadot"),
    internet_computer(
        R.drawable.ic_blockchain_internet_computer_40,
        "internet_computer:native",
        "Internet Computer"
    ),
    cosmos(R.drawable.ic_blockchain_cosmos_128, "cosmos:native", "Cosmos"),
    ripple(R.drawable.ic_blockchain_ripple_128, "ripple:native", "Ripple"),
    ethereum_classic(
        R.drawable.ic_blockchain_ethereum_classic_128,
        "ethereum_classic:native",
        "Ethereum Classic"
    ),
    dash(R.drawable.ic_blockchain_dash_128, "dash:native", "Dash"),
    monero(R.drawable.ic_blockchain_monero_128, "monero:native", "Monero"),
    cardano(R.drawable.ic_blockchain_cardano_128, "cardano:native", "Cardano"),
    eos(R.drawable.ic_blockchain_eos_128, "eos:native", "EOS"),
    stellar(R.drawable.ic_blockchain_stellar_128, "stellar:native", "Stellar"),
    binance_dex(R.drawable.ic_blockchain_bnb_128, "binance_dex:native", "Binance Dex");

    data class Gas(
        val maxSwap: BigDecimal?,
        val maxTransfer: BigDecimal,
        val maxTransferToken: BigDecimal
    )

    val displayColor get() = config?.displayColor
    val gas get() = config?.gas
    val symbolIcon get() = config?.symbolIcon
    val symbolIconPadded get() = config?.symbolIconPadded
    val receiveOrnamentImage get() = config?.receiveOrnamentImage
    val qrGradientColors get() = config?.qrGradientColors
    val feeCheckAddress get() = config?.feeCheckAddress
    val isCommentSupported get() = config?.isCommentSupported
    val isEncryptedCommentSupported get() = config?.isEncryptedCommentSupported
    val isOnchainSwapSupported get() = config?.isOnchainSwapSupported ?: false
    val canSwapByBuyAmount get() = config?.canSwapByBuyAmount ?: false
    val isCexDepositGaslessSupported get() = config?.isCexDepositGaslessSupported ?: false
    val canTransferFullNativeBalance get() = config?.canTransferFullNativeBalance ?: false
    val hasHighTransferFees get() = config?.hasHighTransferFees ?: false
    val multiWalletSupport get() = config?.multiWalletSupport

    fun isValidAddress(address: String) = config?.isValidAddress(address) ?: false

    fun normalizeAddress(address: String) = config?.normalizeAddress(address) ?: address

    fun isValidDNS(address: String) = config?.isValidDNS(address) ?: false

    fun idToTxHash(id: String?) = config?.idToTxHash(id)

    fun transactionExplorers() = config?.transactionExplorers() ?: emptyList()

    fun addressExplorers() = config?.addressExplorers() ?: emptyList()

    fun tokenExplorer() = config?.tokenExplorer()

    fun nftExplorer() = config?.nftExplorer()

    val isOnrampSupported get() = isSupported && config?.isOnRampSupported == true
    val isOfframpSupported get() = isSupported && config?.isOffRampSupported == true

    val burnAddress: String
        get() {
            return config?.burnAddress ?: ""
        }

    val qrIcon: Int
        get() {
            return config?.qrIcon ?: icon
        }

    val nativeIcon: Int
        get() {
            return config?.nativeIcon ?: icon
        }

    companion object {

        const val VIEW_ACCOUNT_EVM_PARAM = "evm"

        private val GRAM_CHAIN_ORDER = listOf(
            ton, bitcoin, ethereum, solana, hyperliquid, tron, bnb, base, arc, robinhood,
            monad, arbitrum, optimism, polygon, avalanche, dogecoin, litecoin, bitcoincash, zcash
        )

        val supportedChains: List<MBlockchain> by lazy {
            val supported = entries.filter { it.isSupported }
            if (ApplicationContextHolder.isGramApp) {
                supported.sortedBy {
                    val i = GRAM_CHAIN_ORDER.indexOf(it)
                    if (i < 0) Int.MAX_VALUE else i
                }
            } else {
                supported
            }
        }

        // A TRON or UTXO address also matches Solana's regex, so stricter regexes are matched first
        private val ADDRESS_MATCH_ORDER = listOf(
            ton, tron, zcash, bitcoin, litecoin, dogecoin, bitcoincash, solana, ethereum, base,
            bnb, polygon, arbitrum, optimism, monad, avalanche, hyperliquid, arc, robinhood
        )

        private val addressMatchChains: List<MBlockchain> by lazy {
            supportedChains.sortedBy {
                val i = ADDRESS_MATCH_ORDER.indexOf(it)
                if (i < 0) Int.MAX_VALUE else i
            }
        }

        // Chains that accept the same addresses, where `preferred` is kept over the match order
        private val sharedAddressFormats: List<List<MBlockchain>> by lazy {
            listOf(evmChains, listOf(bitcoin, bitcoincash))
        }

        fun chainForAddress(address: String, preferred: MBlockchain? = null): MBlockchain? {
            val match = addressMatchChains.firstOrNull { it.isValidAddress(address) } ?: return null
            val isPreferredKept = preferred?.isValidAddress(address) == true &&
                sharedAddressFormats.any { match in it && preferred in it }
            return if (isPreferredKept) preferred else match
        }

        val supportedChainValues: List<String> by lazy { supportedChains.map { it.name } }
        val evmChains: List<MBlockchain> by lazy {
            supportedChains.filter { it.config?.chainStandard == "ethereum" }
        }
        val evmChainValues: List<String> by lazy { evmChains.map { it.name } }
        val supportedChainIndexes: Map<String, Int> by lazy {
            supportedChains.mapIndexed { index, chain -> chain.name to index }.toMap()
        }

        fun isValidAddressOnAnyChain(address: String): Boolean =
            supportedChains.any { it.isValidAddress(address) }

        fun isEvmChain(chain: String): Boolean = entries.any {
            it.name == chain && it.isSupported && it.config?.chainStandard == "ethereum"
        }

        fun valueOfOrNull(name: String): MBlockchain? {
            val normalized = when (name) {
                "binance-smart-chain", "binance_smart_chain" -> "bnb"
                "hyperevm" -> "hyperliquid"
                else -> name
            }
            return entries.firstOrNull { it.name == normalized }
        }

        val POPULAR_TOKEN_ORDER = listOf(
            "TON",
            "USD₮",
            "USDT",
            "BTC",
            "ETH",
            "jUSDT",
            "jWBTC"
        )

        val POPULAR_TOKEN_ORDER_MAP =
            POPULAR_TOKEN_ORDER.mapIndexed { i, s -> s to i }.toMap()
    }
}
