package io.mywallet.app_air.walletcore.moshi

import android.net.Uri
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.utils.doubleAbsRepresentation
import io.mywallet.app_air.walletbasecontext.utils.formatStartEndAddress
import io.mywallet.app_air.walletbasecontext.utils.gradientColors
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcontext.utils.WEquatable
import io.mywallet.app_air.walletcore.ALL_STAKING_POOLS
import io.mywallet.app_air.walletcore.MINT_CARD_ADDRESS
import io.mywallet.app_air.walletcore.MINT_CARD_REFUND_COMMENT
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.addons.CoreAddon
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.helpers.ExplorerHelpers
import io.mywallet.app_air.walletcore.helpers.PoisoningCacheHelper
import io.mywallet.app_air.walletcore.helpers.shouldHideNftActivity
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.models.SwapType
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.MApiSwapCexTransactionStatus.SENDING
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.AddressStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.NftStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.math.BigInteger
import java.math.RoundingMode
import java.util.Date
import org.json.JSONObject

@JsonClass(generateAdapter = true)
data class ActivityExtra(
    @Json(name = "withW5Gasless") val withW5Gasless: Boolean? = null, // Only for TON
    // The local id holds a hash that is not a transaction yet, such as an EVM user operation's
    @Json(name = "isHashPending") val isHashPending: Boolean? = null,
    // The fee is paid in the transferred token, or the sold token of a swap
    @Json(name = "isGasless") val isGasless: Boolean? = null,
    // Only for TON liquidity deposit and withdrawal
    @Json(name = "dex") val dex: MApiSwapDexLabel? = null,
    @Json(name = "marketplace") val marketplace: String? = null,
    @Json(name = "queryId") val queryId: String? = null,
    @Json(name = "isOurSwapFee") val isOurSwapFee: Boolean? = null,
    @Json(name = "mtwAggregator") val mtwAggregator: ApiMwAggregator? = null,
    @Json(name = "reconciliation") val reconciliation: ApiActivityReconciliation? = null,
    // Set on the transfer of a Futures deposit paid through NEAR Intents
    @Json(name = "perpsDeposit") val perpsDeposit: ApiActivityPerpsDeposit? = null
)

// The NEAR Intents exchange that carries a Futures deposit to the Futures balance, on the transfer that
// pays for it. `backendSwapId` and `status` come with the swap the backend keeps for the deposit: the
// chain confirms the transfer long before the exchange ends, so such a deposit is over only once
// `status` says so. A deposit the backend keeps no swap for has neither, and ends with its transfer.
@JsonClass(generateAdapter = true)
data class ApiActivityPerpsDeposit(
    // The swap the backend keeps for the deposit. That swap is hidden and may be gone from the store,
    // so a pending deposit is refreshed by this ID.
    @Json(name = "backendSwapId") val backendSwapId: String = "",
    // The exchange's ID, as a NEAR Intents swap of the wallet shows its Swap ID
    @Json(name = "swapId") val swapId: String,
    // The address the transfer was sent to. The NEAR Intents explorer finds the exchange by it.
    @Json(name = "depositAddress") val depositAddress: String,
    // The memo the transfer was sent with
    @Json(name = "depositMemo") val depositMemo: String? = null,
    // `pending` until the exchange credits the Futures balance or gives the deposit up; then
    // `completed`, `failed` or `refunded`. Kept as the SDK spells it, so an unknown status decodes too.
    @Json(name = "status") val status: String = ""
) {
    // The user still waits for the exchange, whatever the chain says about the transfer
    val isPending: Boolean
        get() = status == "pending"
}

// The journal activity that the swap the backend keeps for a Futures deposit funds
@JsonClass(generateAdapter = true)
data class ApiSwapPerpsDeposit(@Json(name = "activityId") val activityId: String)

@JsonClass(generateAdapter = true)
data class ApiActivityReconciliation(
    @Json(name = "operationId") val operationId: String? = null,
    @Json(name = "sourceActionIds") val sourceActionIds: List<String>,
    @Json(name = "hiddenSourceActionIds") val hiddenSourceActionIds: List<String>,
    @Json(name = "reason") val reason: String
)

@JsonClass(generateAdapter = false)
enum class ApiTransactionStatus {
    @Json(name = "pending")
    PENDING,

    @Json(name = "pendingTrusted")
    PENDING_TRUSTED,

    @Json(name = "confirmed")
    CONFIRMED,

    @Json(name = "completed")
    COMPLETED,

    @Json(name = "failed")
    FAILED;

    val localized: String
        get() {
            return LocaleController.getString(
                when (this) {
                    PENDING, PENDING_TRUSTED -> "In Progress"
                    CONFIRMED, COMPLETED -> ""
                    FAILED -> "Failed"
                }
            )
        }

    val color: WColor
        get() {
            return when (this) {
                PENDING, PENDING_TRUSTED -> WColor.SecondaryText
                CONFIRMED, COMPLETED -> WColor.Green
                FAILED -> WColor.Red
            }
        }
}

@JsonClass(generateAdapter = false)
enum class ApiSwapStatus {
    @Json(name = "pending")
    PENDING,

    @Json(name = "pendingTrusted")
    PENDING_TRUSTED,

    @Json(name = "completed")
    COMPLETED,

    @Json(name = "failed")
    FAILED,

    @Json(name = "expired")
    EXPIRED,

    @Json(name = "confirmed")
    CONFIRMED;

    val uiStatus: MApiTransaction.UIStatus
        get() = when (this) {
            EXPIRED -> MApiTransaction.UIStatus.EXPIRED
            FAILED -> MApiTransaction.UIStatus.FAILED
            CONFIRMED, COMPLETED -> MApiTransaction.UIStatus.COMPLETED
            else -> MApiTransaction.UIStatus.PENDING
        }

    val localized: String
        get() {
            return LocaleController.getString(
                when (this) {
                    PENDING, PENDING_TRUSTED -> "In Progress"
                    CONFIRMED, COMPLETED -> "Swapped"
                    FAILED -> "Swap Failed"
                    EXPIRED -> "Swap Expired"
                }
            )
        }

    val color: WColor
        get() {
            return when (this) {
                PENDING, PENDING_TRUSTED -> WColor.SecondaryText
                CONFIRMED, COMPLETED -> WColor.Green
                FAILED -> WColor.Red
                EXPIRED -> WColor.Red
            }
        }

    val isPending: Boolean
        get() = this == PENDING || this == PENDING_TRUSTED
}

@JsonClass(generateAdapter = true)
data class MApiSwapTransactionRef(
    @Json(name = "hash") val hash: String,
    @Json(name = "chain") val chain: String
)

@JsonClass(generateAdapter = true)
data class MApiSwapTransactionIds(
    @Json(name = "outgoing") val outgoing: MApiSwapTransactionRef? = null,
    @Json(name = "incoming") val incoming: MApiSwapTransactionRef? = null
)

@JsonClass(generateAdapter = true)
data class ApiSwapCexTransaction(
    @Json(name = "payinAddress") val payinAddress: String,
    @Json(name = "payoutAddress") val payoutAddress: String,
    @Json(name = "payinExtraId") val payinExtraId: String? = null,
    @Json(name = "status") val status: MApiSwapCexTransactionStatus?,
    @Json(name = "transactionId") val transactionId: String,
    @Json(name = "providerName") val providerName: String? = null,
    @Json(name = "supportUrl") val supportUrl: String? = null,
    @Json(name = "supportEmail") val supportEmail: String? = null
)

/** The position trade a perps activity belongs to */
@JsonClass(generateAdapter = true)
data class ApiFuturesActivityOperation(
    /** `open`, `increase`, `reduce`, `close`, `leverage` or `liquidate` */
    @Json(name = "kind") val kind: String,
    @Json(name = "positionId") val positionId: String,
    /** Catalogue id of the market */
    @Json(name = "assetId") val assetId: String,
    @Json(name = "side") val side: MApiPerpsSide,
    @Json(name = "leverage") val leverage: Int? = null,
    /** Exchange order id, once the order was accepted: the Futures history names the same order by it */
    @Json(name = "orderId") val orderId: Long? = null,
    /** What the fill of a reduce or a close realized, in USDC, before fees: positive is a profit */
    @Json(name = "realizedPnl") val realizedPnl: String? = null
) {
    /** The event of the Futures history the trade is. A leverage change is none. */
    val fillEventKind: String?
        get() = FILL_EVENT_BY_KIND[kind]

    /**
     * The market and the position of the trade, as in "BTC 10x Long". A market the catalogue has not loaded is named
     * by the ticker of its id, as in "BTC" for `hyperliquid:hl:BTC`.
     */
    val positionLabel: String
        get() {
            val symbol = PerpsStore.assetsById[assetId]?.symbol ?: assetId.substringAfterLast(':')
            val position = leverage?.let { "${it}x ${side.title}" } ?: side.title
            return if (LocaleController.isRTL) {
                "\u200F$symbol \u2068$position\u2069"
            } else {
                "$symbol $position"
            }
        }

    private companion object {
        val FILL_EVENT_BY_KIND = mapOf(
            "open" to "opened",
            "increase" to "increased",
            "reduce" to "reduced",
            "close" to "closed",
            "liquidate" to "liquidated"
        )
    }
}

sealed class MApiTransaction : WEquatable<MApiTransaction> {
    abstract val id: String
    abstract val shouldHide: Boolean?
    abstract val externalMsgHashNorm: String?
    abstract val traceId: String?
    abstract val shouldLoadDetails: Boolean?
    abstract val extra: ActivityExtra?
    abstract val kind: String
    abstract val timestamp: Long
    abstract val title: String

    val tokenPrice: Double? = TokenStore.getToken(getTxTokenId())?.price
    var isEmulation: Boolean = false

    @JsonClass(generateAdapter = true)
    data class Transaction(
        @Json(name = "id") override val id: String,
        @Json(name = "shouldHide") override val shouldHide: Boolean? = null,
        @Json(name = "externalMsgHashNorm") override val externalMsgHashNorm: String?,
        @Json(name = "traceId") override val traceId: String? = null,
        @Json(name = "shouldLoadDetails") override val shouldLoadDetails: Boolean? = null,
        @Json(name = "extra") override val extra: ActivityExtra? = null,
        @Json(name = "kind") override val kind: String = "transaction",
        @Json(name = "timestamp") override val timestamp: Long,

        @Json(name = "amount") val amount: BigInteger,
        @Json(name = "fromAddress") val fromAddress: String?,
        @Json(name = "toAddress") val toAddress: String?,
        @Json(name = "comment") val comment: String? = null,
        @Json(name = "encryptedComment") val encryptedComment: String? = null,
        @Json(name = "fee") val fee: BigInteger,
        @Json(name = "tokenId") val tokenId: String,
        @Json(name = "isIncoming") val isIncoming: Boolean,
        @Json(name = "normalizedAddress") val normalizedAddress: String?,
        @Json(name = "type") val type: ApiTransactionType? = null,
        @Json(name = "isApprovalUnlimited") val isApprovalUnlimited: Boolean? = null,
        /** Set when the transaction publishes the wallet's reserve post-quantum key hashes. Only for TON. */
        @Json(name = "reserveKeyRegistration")
        val reserveKeyRegistration: ApiReserveKeyRegistration? = null,
        @Json(name = "metadata") val metadata: ApiTransactionMetadata? = null,
        @Json(name = "nft") val nft: ApiNft? = null,
        @Json(name = "status") val status: ApiTransactionStatus = ApiTransactionStatus.COMPLETED,
        /** UTXO confirmation count when available. */
        @Json(name = "confirmations") val confirmations: Int? = null,
        /** Backend-provided UTXO confirmation target when available. */
        @Json(name = "maxConfirmations") val maxConfirmations: Int? = null,
        /** Backend-provided approximate seconds until UTXO finality when available. */
        @Json(name = "etaSeconds") val etaSeconds: Int? = null
    ) : MApiTransaction() {
        val isStaking: Boolean
            get() {
                return type == ApiTransactionType.STAKE ||
                    type == ApiTransactionType.UNSTAKE ||
                    type == ApiTransactionType.UNSTAKE_REQUEST
            }

        val isOurStaking: Boolean
            get() = isStaking && (if (isIncoming) fromAddress else toAddress) in ALL_STAKING_POOLS

        val shouldShowTransactionAnnualYield: Boolean
            get() = type == ApiTransactionType.STAKE && isOurStaking

        // The status the details read. A Futures deposit still on its way is in progress, whatever
        // the chain says about its transfer.
        val statusForUser: ApiTransactionStatus
            get() = if (extra?.perpsDeposit?.isPending == true) {
                ApiTransactionStatus.PENDING_TRUSTED
            } else {
                status
            }

        override val title: String
            get() {
                CoreAddon.describeTransfer(this)?.let { return it.title }
                val transactionTime: ApiTransactionType.TransactionTime = when {
                    isEmulation -> ApiTransactionType.TransactionTime.FUTURE
                    else -> ApiTransactionType.TransactionTime.PAST
                }
                val isPast = transactionTime == ApiTransactionType.TransactionTime.PAST
                if (reserveKeyRegistration != null) {
                    return LocaleController.getString("Quantum Readiness")
                }
                return type?.getTitle(transactionTime, isIncoming) ?: (
                    if (isNft) {
                        when {
                            isIncoming && isPast -> "Received"
                            isIncoming -> "\$receive_action"
                            !isIncoming && isPast -> "Sent"
                            else -> "\$send_action"
                        }
                    } else {
                        when {
                            isIncoming && isPast -> "Received"
                            isIncoming -> "\$receive_action"
                            !isIncoming && isPast -> "Sent"
                            else -> "\$send_action"
                        }
                    }
                    ).let { LocaleController.getString(it) }
            }

        val token: MToken?
            get() {
                return TokenStore.getToken(getTxTokenId())
            }

        val isMintCardRefund: Boolean
            get() = isIncoming && type != ApiTransactionType.NFT_TRADE &&
                fromAddress == MINT_CARD_ADDRESS && comment == MINT_CARD_REFUND_COMMENT &&
                tokenId.substringBefore(':') == MBlockchain.ton.name

        fun displayAmountDecimals(token: IApiToken): Int =
            if (isMintCardRefund) token.decimals else amount.balanceDecimalsCount(token)

        fun formatApprovalAmount(): String? {
            val token = token ?: return null
            if (isApprovalUnlimited == true) {
                return "∞ ${token.symbol}"
            }
            return amount.abs().toString(
                decimals = token.decimals,
                currency = token.symbol,
                currencyDecimals = amount.abs().balanceDecimalsCount(token),
                showPositiveSign = false,
                forceCurrencyToRight = true,
                rounding = RoundingMode.DOWN
            )
        }

        val hasComment: Boolean
            get() {
                return (!comment.isNullOrEmpty() || encryptedComment != null) &&
                    (!isIncoming || !isScam) &&
                    !isStaking
            }

        val shouldShowTransactionAddress: Boolean
            get() {
                val shouldHide = isOurStaking || type == ApiTransactionType.BURN ||
                    reserveKeyRegistration != null ||
                    (!isIncoming && isNft && toAddress == nft?.address)

                return !shouldHide
            }

        val hidesAmount: Boolean
            get() = reserveKeyRegistration != null ||
                (
                    type != ApiTransactionType.APPROVAL &&
                        amount.signum() == 0 &&
                        (type != null || isNft)
                    )
    }

    @JsonClass(generateAdapter = true)
    data class Swap(
        @Json(name = "id") override val id: String,
        @Json(name = "shouldHide") override val shouldHide: Boolean? = null,
        @Json(name = "externalMsgHashNorm") override val externalMsgHashNorm: String?,
        @Json(name = "traceId") override val traceId: String? = null,
        @Json(name = "shouldLoadDetails") override val shouldLoadDetails: Boolean? = null,
        @Json(name = "extra") override val extra: ActivityExtra? = null,
        @Json(name = "kind") override val kind: String = "swap",
        @Json(name = "timestamp") override val timestamp: Long,

        @Json(name = "lt") val lt: Long? = null,
        @Json(name = "from") val from: String,
        @Json(name = "fromAmount") val fromAmount: Double,
        @Json(name = "to") val to: String,
        @Json(name = "toAmount") val toAmount: Double,
        @Json(name = "networkFee") val networkFee: Double? = null,
        @Json(name = "swapFee") val swapFee: Double? = null,
        @Json(name = "ourFee") val ourFee: Double? = null,
        @Json(name = "cexLabel") val cexLabel: String? = null,
        @Json(name = "status") val status: ApiSwapStatus,
        @Json(name = "hashes") val hashes: List<String> = emptyList(),
        @Json(name = "transactionIds") val transactionIds: MApiSwapTransactionIds =
            MApiSwapTransactionIds(),
        @Json(name = "isCanceled") val isCanceled: Boolean? = null,
        @Json(name = "cex") val cex: ApiSwapCexTransaction? = null,
        // Set on the swap the backend keeps for a Futures deposit. The SDK hides such a row and writes
        // what it says on the transfer of the deposit, so nothing here draws it. It is stored so that
        // the SDK gets it back as it sent it.
        @Json(name = "perpsDeposit") val perpsDeposit: ApiSwapPerpsDeposit? = null
    ) : MApiTransaction() {
        val isPerpsDeposit: Boolean
            get() = perpsDeposit != null

        val fromToken: MToken?
            get() {
                return TokenStore.getToken(from, searchMinterAddress = true)
            }

        val toToken: MToken?
            get() {
                return TokenStore.getToken(to, searchMinterAddress = true)
            }

        override val title: String
            get() {
                return LocaleController.getString(
                    when {
                        status.uiStatus == UIStatus.COMPLETED && !isEmulation -> "Swapped"
                        else -> "Swap"
                    }
                )
            }

        fun subtitle(ignoreInProgress: Boolean): String? {
            if (cex?.status != null) {
                return if ((ignoreInProgress && cex.status == SENDING) || cex.status.isFinished) {
                    null
                } else {
                    if (cex.status == MApiSwapCexTransactionStatus.WAITING && isInternalSwap) {
                        LocaleController.getString("In Progress")
                    } else {
                        cex.status.localized
                    }
                }
            }
            return if ((ignoreInProgress && status == ApiSwapStatus.PENDING) ||
                status == ApiSwapStatus.COMPLETED || status == ApiSwapStatus.CONFIRMED
            ) {
                null
            } else {
                status.localized
            }
        }

        val isInProgress: Boolean
            get() {
                return status.isPending ||
                    cex?.status?.isInProgress == true
            }

        val isInternalSwap: Boolean
            get() {
                val isMultichain = AccountStore.activeAccount?.isMultichain == true
                val fromToken = fromToken
                val toToken = toToken

                return (
                    fromToken?.chain == MBlockchain.ton.name &&
                        toToken?.chain == MBlockchain.ton.name
                    ) ||
                    (
                        isMultichain &&
                            fromToken != null &&
                            toToken != null &&
                            AccountStore.activeAccount?.addressByChain[fromToken.chain] != null &&
                            AccountStore.activeAccount?.addressByChain[toToken.chain] ==
                            cex?.payoutAddress
                        )
            }
    }

    /**
     * A perps operation that moves the wallet's money: a row of the backend journal the backend transport sends
     * (`<journalId>::backend-perps`), or the local row the SDK shows until that row comes. Its words are kept as the
     * SDK spells them, so one this build does not know decodes and goes back to the SDK as it came.
     *
     * [status] is the outcome and [stage] only how far the money got. A row is `pending` (local) or `pendingTrusted`
     * on its way, `completed` at the end, and `failed` only for a deposit whose order did not run: that row is hidden,
     * and the transfer of the wallet stands for it.
     */
    @JsonClass(generateAdapter = true)
    data class Perps(
        @Json(name = "id") override val id: String,
        @Json(name = "shouldHide") override val shouldHide: Boolean? = null,
        @Json(name = "externalMsgHashNorm") override val externalMsgHashNorm: String? = null,
        @Json(name = "traceId") override val traceId: String? = null,
        @Json(name = "shouldLoadDetails") override val shouldLoadDetails: Boolean? = null,
        @Json(name = "extra") override val extra: ActivityExtra? = null,
        @Json(name = "kind") override val kind: String = "perps",
        @Json(name = "timestamp") override val timestamp: Long,

        @Json(name = "status") val status: String,
        /** The token the wallet sends or receives */
        @Json(name = "tokenId") val tokenId: String,
        /** Human amount of that token, unsigned: [direction] tells which way it goes */
        @Json(name = "amount") val amount: String,
        /** The chain transactions of the wallet's transfer, as the journal names them */
        @Json(name = "hashes") val hashes: List<String> = emptyList(),
        /** The trade the operation belongs to. A deposit or a withdrawal on its own has none. */
        @Json(name = "operation") val operation: ApiFuturesActivityOperation? = null,
        /** `deposit` or `withdraw` */
        @Json(name = "direction") val direction: String,
        /** `pending`, `deposited`, `executed` for a deposit; `executed`, `withdrawPending`, `withdrawn` otherwise */
        @Json(name = "stage") val stage: String,
        /** Of a deposit: `bridge` burns USDC on Arbitrum, `nearIntents` swaps another asset */
        @Json(name = "source") val source: String? = null,
        @Json(name = "deposit") val deposit: MApiPerpsActivityDeposit? = null,
        @Json(name = "withdrawal") val withdrawal: MApiPerpsActivityWithdrawal? = null
    ) : MApiTransaction() {
        val isDeposit: Boolean
            get() = direction == DIRECTION_DEPOSIT

        val isUnderWay: Boolean
            get() = status == STATUS_PENDING || status == STATUS_PENDING_TRUSTED

        val isFailed: Boolean
            get() = status == STATUS_FAILED || status == STATUS_EXPIRED

        /**
         * Whether the wallet's money moves, or may still move, with the operation. A deposit that failed is the
         * transfer the wallet made, which stands for it; a withdrawal that stopped at its order brought the wallet
         * nothing.
         */
        val hasWalletLeg: Boolean
            get() = if (isDeposit) {
                status != STATUS_FAILED
            } else {
                !(status == STATUS_COMPLETED && stage == STAGE_EXECUTED)
            }

        val token: MToken?
            get() = TokenStore.getToken(tokenId)

        /** The trade the wallet asked for, or the bare transfer when it funds or settles no trade */
        override val title: String
            get() = LocaleController.getString(
                when (operation?.kind) {
                    "open" -> "\$futures_operation_open"
                    "increase" -> "\$futures_operation_increase"
                    "reduce" -> "\$futures_operation_reduce"
                    "close" -> "\$futures_operation_close"
                    "leverage" -> "\$futures_operation_leverage"
                    "liquidate" -> "Position Liquidated"
                    else -> if (isDeposit) "Futures Deposit" else "Futures Withdrawal"
                }
            )

        companion object {
            const val STATUS_PENDING = "pending"
            const val STATUS_PENDING_TRUSTED = "pendingTrusted"
            const val STATUS_CONFIRMED = "confirmed"
            private const val STATUS_COMPLETED = "completed"
            private const val STATUS_FAILED = "failed"
            private const val STATUS_EXPIRED = "expired"
            private const val DIRECTION_DEPOSIT = "deposit"
            private const val STAGE_EXECUTED = "executed"
        }
    }

    @JsonClass(generateAdapter = false)
    enum class UIStatus {
        @Json(name = "hold")
        HOLD,

        @Json(name = "pending")
        PENDING,

        @Json(name = "expired")
        EXPIRED,

        @Json(name = "failed")
        FAILED,

        @Json(name = "completed")
        COMPLETED
    }

    companion object {
        /** The reconciliation reason of a perps row and of the transfer it stands for */
        const val PERPS_TRANSFER_REASON = "perps-transfer"

        fun fromJson(jsonObject: JSONObject): MApiTransaction? {
            val adapter = WalletCore.moshi.adapter(MApiTransaction::class.java)
            return adapter.fromJson(jsonObject.toString())
        }
    }

    fun toDictionary(): JSONObject {
        val adapter = WalletCore.moshi.adapter(MApiTransaction::class.java)
        return JSONObject(adapter.toJson(this))
    }

    fun getTxIdentifier(): String? = when (this) {
        is Swap -> {
            hashes.firstOrNull() ?: id.split(':').firstOrNull()
        }

        is Transaction -> {
            id
        }

        // The id of a perps row is its journal id, and no transaction of a chain
        is Perps -> null
    }

    // The trace ID is the hash every TON explorer finds; a DEX swap row without it is named by its message hash,
    // and a backend or local swap row that knows no hash at all has no transaction to show
    fun getExplorerTxHash(): String? = traceId ?: when (this) {
        is Swap -> when {
            cex == null && externalMsgHashNorm != null -> externalMsgHashNorm
            hashes.isEmpty() && (isBackendSwapId() || isLocal()) -> null
            else -> getTxHash()
        }

        is Transaction -> if (hasTransactionHash()) getTxHash() else null

        is Perps -> null
    }

    // Mirrors getIsActivityWithHash in src/util/activities/index.ts
    fun hasTransactionHash(): Boolean = !(isLocal() && extra?.isHashPending == true)

    fun getTxHash(): String? {
        if (getTxIdentifier().isNullOrEmpty()) return null
        val token = TokenStore.getToken(getTxTokenId())
        val chain =
            if (token?.chain != null) {
                MBlockchain.valueOfOrNull(
                    token.chain
                ) ?: return null
            } else if (this is Swap) {
                MBlockchain.ton
            } else {
                return null
            }

        return chain.idToTxHash(getTxIdentifier())
    }

    fun getTxTokenId(): String = when (this) {
        is Swap -> {
            from
        }

        is Transaction -> {
            tokenId
        }

        is Perps -> {
            tokenId
        }
    }

    var replacedStableId: String? = null
    fun getStableId(): String = replacedStableId ?: id

    fun isPending(): Boolean = when (this) {
        is Swap -> {
            status == ApiSwapStatus.PENDING || status == ApiSwapStatus.PENDING_TRUSTED
        }

        is Transaction -> {
            status == ApiTransactionStatus.PENDING ||
                status == ApiTransactionStatus.PENDING_TRUSTED
        }

        // A row of the backend is no activity of a chain, which is what "pending" is about
        is Perps -> {
            isUnderWay && !isBackendPerpsId()
        }
    }

    // Whether the user is still waiting for the activity. A Futures deposit paid through NEAR Intents
    // is waited for after the chain has confirmed its transfer, until the exchange credits the Futures
    // balance or gives it up. `isPending` stays the chain's own answer, which the stores go by.
    fun isPendingForUser(): Boolean = isPending() ||
        (this is Transaction && extra?.perpsDeposit?.isPending == true) ||
        (this is Perps && isUnderWay)

    fun isTrustedPending(): Boolean = when (this) {
        is Swap -> {
            status == ApiSwapStatus.PENDING_TRUSTED
        }

        is Transaction -> {
            status == ApiTransactionStatus.PENDING_TRUSTED
        }

        is Perps -> {
            status == Perps.STATUS_PENDING_TRUSTED
        }
    }

    fun isLocal(): Boolean = id.endsWith(":local") == true

    fun isBackendSwapId(): Boolean = id.endsWith(":backend-swap") == true

    /** A perps row the backend built from its journal (`<journalId>::backend-perps`) */
    fun isBackendPerpsId(): Boolean = id.endsWith(":backend-perps")

    /**
     * Whether the row is the backend's: a swap or perps row of the backend, or the local one of the SDK that stands
     * for it until it comes (`getBackendRowId` in the SDK, which names such a row by that of the backend)
     */
    fun isOfBackend(): Boolean =
        isBackendSwapId() || isBackendPerpsId() || (isLocal() && (this is Swap || this is Perps))

    /**
     * Whether the activity is the transfer a perps row stands for, hidden under that row. A perps row that is
     * hidden itself carries the same metadata and is not one.
     */
    val isHiddenUnderFutures: Boolean
        get() = this is Transaction && shouldHide == true &&
            extra?.reconciliation?.reason == PERPS_TRANSFER_REASON

    fun isPoisoning(accountId: String): Boolean =
        PoisoningCacheHelper.getIsTransactionWithPoisoning(accountId, this)

    fun isHiddenNftActivity(accountId: String): Boolean {
        val transaction = this as? Transaction ?: return false
        val activityNft = transaction.nft ?: return false
        val nft = NftStore.getCachedNft(accountId, activityNft.address) ?: activityNft
        return shouldHideNftActivity(
            isHiddenByUser = WGlobalStorage.getBlacklistedNftAddresses(accountId)
                .contains(nft.address),
            isWhitelisted = WGlobalStorage.getWhitelistedNftAddresses(accountId)
                .contains(nft.address),
            isHidden = nft.isHidden == true || activityNft.isHidden == true,
            isUnverified = nft.isUnverified == true,
            areUnverifiedNftsHidden = WGlobalStorage.getAreUnverifiedNftsHidden(),
            isIncoming = transaction.isIncoming,
            isNftTrade = transaction.type == ApiTransactionType.NFT_TRADE
        )
    }

    val isScam: Boolean
        get() {
            return when (this) {
                is Transaction -> {
                    metadata?.isScam == true || nft?.isScam == true
                }

                else -> false
            }
        }

    val isTinyOrScam: Boolean
        get() {
            return when (this) {
                is Transaction -> {
                    if (isScam) return true
                    val token = TokenStore.getToken(getTxTokenId()) ?: return false
                    if (nft != null) {
                        return false
                    }
                    val isOutgoingBouncedSpam = type == ApiTransactionType.BOUNCED && !isIncoming
                    val isMint = type == ApiTransactionType.MINT
                    if (type != null && !isOutgoingBouncedSpam && !isMint) {
                        return false
                    }
                    // A plain outgoing transfer is one the user signed themselves. Hiding it by value would make
                    // their own transaction disappear right after it confirms, so the cost threshold only applies
                    // to unsolicited activity.
                    if (type == null && !isIncoming) {
                        return false
                    }
                    token.priceUsd * amount.doubleAbsRepresentation(
                        token.decimals
                    ) < 0.01
                }

                else -> false
            }
        }

    override fun isSame(comparing: WEquatable<*>): Boolean {
        val comparingActivity = comparing as? MApiTransaction ?: return false
        return kind == comparingActivity.kind && getStableId() == comparingActivity.getStableId()
    }

    override fun isChanged(comparing: WEquatable<*>): Boolean {
        if (comparing is MApiTransaction) {
            if (id != comparing.id) return true
            if (shouldHide != comparing.shouldHide) return true
            if (tokenPrice != comparing.tokenPrice) return true
            if (extra?.reconciliation != comparing.extra?.reconciliation) return true
            if (extra?.perpsDeposit != comparing.extra?.perpsDeposit) return true
            if (traceId != comparing.traceId) return true
            if (externalMsgHashNorm != comparing.externalMsgHashNorm) return true
            if (this is Swap && comparing is Swap) {
                return status != comparing.status || cex?.status != comparing.cex?.status ||
                    hashes.size != comparing.hashes.size
            }
            if (this is Perps) return this != comparing
            if (this is Transaction) {
                if (comparing !is Transaction) return true
                return isLocal() != comparing.isLocal() ||
                    status != comparing.status ||
                    confirmations != comparing.confirmations ||
                    maxConfirmations != comparing.maxConfirmations ||
                    etaSeconds != comparing.etaSeconds ||
                    type != comparing.type ||
                    amount != comparing.amount ||
                    isApprovalUnlimited != comparing.isApprovalUnlimited ||
                    reserveKeyRegistration != comparing.reserveKeyRegistration ||
                    isIncoming != comparing.isIncoming ||
                    fromAddress != comparing.fromAddress ||
                    toAddress != comparing.toAddress ||
                    nft != comparing.nft
            }
        }
        return false
    }

    val dt: Date
        get() {
            return Date(timestamp)
        }

    val swapType: SwapType
        get() {
            if (this is Swap) {
                // A deposit quote is not an on-chain swap when the account holds both tokens.
                if (cex != null && fromToken?.isOnChain != false && toToken?.isOnChain != false) {
                    return SwapType.CROSS_CHAIN_FROM_WALLET
                }
                return when {
                    fromToken?.isOnChain == false -> SwapType.CROSS_CHAIN_TO_WALLET
                    toToken?.isOnChain == false -> SwapType.CROSS_CHAIN_FROM_WALLET
                    else -> SwapType.ON_CHAIN
                }
            }
            return SwapType.ON_CHAIN
        }

    val iconColors: IntArray
        get() {
            return (
                when (this) {
                    is Transaction -> {
                        val text =
                            if (metadata?.name?.isNotEmpty() ==
                                true
                            ) {
                                metadata.name
                            } else {
                                (if (isIncoming) fromAddress else toAddress)
                                    ?: ""
                            }
                        text
                    }

                    else -> {
                        ""
                    }
                }
                ).gradientColors
        }

    val peerAddress: String
        get() {
            return (
                when (this) {
                    is Transaction -> {
                        val raw = if (isIncoming) fromAddress ?: "" else toAddress ?: ""
                        TokenStore.getToken(getTxTokenId())?.mBlockchain?.normalizeAddress(raw)
                            ?: raw
                    }

                    else -> {
                        ""
                    }
                }
                )
        }

    fun addressName(): String? = if (this is Transaction) {
        val peerChain = TokenStore.getToken(getTxTokenId())?.chain
        val localName = AddressStore.getAddress(peerAddress, peerChain)
            ?.name
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
        val knownName = metadata?.name
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
        val domain = AddressStore.getDomain(peerAddress, peerChain)
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
        localName ?: knownName ?: domain
    } else {
        null
    }

    fun addressToShow(
        addressPrefixCount: Int = 4,
        addressSuffixCount: Int = 4
    ): Pair<String, Boolean>? = when (this) {
        is Transaction -> {
            addressName()?.let { name -> Pair(name, true) } ?: Pair(
                peerAddress.formatStartEndAddress(
                    addressPrefixCount,
                    addressSuffixCount
                ),
                false
            )
        }

        else -> {
            null
        }
    }

    val isNft: Boolean
        get() {
            return (this as? Transaction)?.nft != null
        }

    fun explorerUrl(network: MBlockchainNetwork): String? {
        val txHash = getTxHash()
        if (txHash.isNullOrEmpty()) return null
        val token = TokenStore.getToken(getTxTokenId())
        val chain =
            if (token?.chain != null) {
                MBlockchain.valueOfOrNull(
                    token.chain
                ) ?: return null
            } else if (this is Swap) {
                MBlockchain.ton
            } else {
                return null
            }

        val urlBuilder = Uri.Builder()
            .appendPath("tx")
            .appendPath(chain.name)
            .appendPath(txHash)
        return ExplorerHelpers.mwScanUrl(network, urlBuilder)
    }

    val tagText: String?
        get() {
            return when (this) {
                is Transaction -> {
                    statusForUser.localized
                }

                is Swap -> {
                    subtitle(ignoreInProgress = false)
                }

                is Perps -> null
            }
        }

    val tagColor: WColor
        get() {
            return when (this) {
                is Transaction -> {
                    statusForUser.color
                }

                is Swap -> {
                    cex?.status?.color ?: status.color
                }

                is Perps -> WColor.SecondaryText
            }
        }

    data class ParsedTxId(
        val hash: String,
        val subId: String? = null,
        val type: UnusualTxType? = null
    )

    enum class UnusualTxType(val rawValue: String) {
        BACKEND_SWAP("backend-swap"),
        BACKEND_PERPS("backend-perps"),
        LOCAL("local"),
        ADDITIONAL("additional");

        companion object {
            fun fromRawValue(value: String): UnusualTxType? = entries.find { it.rawValue == value }
        }
    }

    val parsedTxId: ParsedTxId
        get() {
            val split = id.split(":", limit = 3)
            val hash = split.getOrNull(0).orEmpty()
            val subId = split.getOrNull(1)
            val type = split.getOrNull(2)?.let { UnusualTxType.fromRawValue(it) }
            return ParsedTxId(hash = hash, subId = subId, type = type)
        }
}

@JsonClass(generateAdapter = false)
enum class ApiTransactionType {
    @Json(name = "approval")
    APPROVAL,

    @Json(name = "stake")
    STAKE,

    @Json(name = "unstake")
    UNSTAKE,

    @Json(name = "unstakeRequest")
    UNSTAKE_REQUEST,

    @Json(name = "callContract")
    CALL_CONTRACT,

    @Json(name = "excess")
    EXCESS,

    @Json(name = "contractDeploy")
    CONTRACT_DEPLOY,

    @Json(name = "bounced")
    BOUNCED,

    @Json(name = "mint")
    MINT,

    @Json(name = "burn")
    BURN,

    @Json(name = "auctionBid")
    AUCTION_BID,

    @Json(name = "nftAuctionStart")
    NFT_AUCTION_START,

    @Json(name = "nftAuctionCancel")
    NFT_AUCTION_CANCEL,

    @Json(name = "nftTrade")
    NFT_TRADE,

    @Json(name = "dnsChangeAddress")
    DNS_CHANGE_ADDRESS,

    @Json(name = "dnsChangeSite")
    DNS_CHANGE_SITE,

    @Json(name = "dnsChangeSubdomains")
    DNS_CHANGE_SUBDOMAINS,

    @Json(name = "dnsChangeStorage")
    DNS_CHANGE_STORAGE,

    @Json(name = "dnsDelete")
    DNS_DELETE,

    @Json(name = "dnsRenew")
    DNS_RENEW,

    @Json(name = "liquidityDeposit")
    LIQUIDITY_DEPOSIT,

    @Json(name = "liquidityWithdraw")
    LIQUIDITY_WITHDRAW,

    @Json(name = "perps_deposit")
    PERPS_DEPOSIT,

    @Json(name = "perps_withdraw")
    PERPS_WITHDRAW;

    private val icons: Map<ApiTransactionType, Int> by lazy {
        mapOf(
            APPROVAL to R.drawable.ic_act_contract,
            STAKE to R.drawable.ic_act_percent,
            UNSTAKE to R.drawable.ic_act_percent,
            UNSTAKE_REQUEST to R.drawable.ic_act_percent,
            CALL_CONTRACT to R.drawable.ic_act_contract,
            EXCESS to R.drawable.ic_act_received,
            CONTRACT_DEPLOY to R.drawable.ic_act_contract,
            BOUNCED to R.drawable.ic_act_received,
            MINT to R.drawable.ic_act_mint,
            BURN to R.drawable.ic_act_burn,
            AUCTION_BID to R.drawable.ic_act_auction,
            NFT_AUCTION_START to R.drawable.ic_act_auction,
            NFT_AUCTION_CANCEL to R.drawable.ic_act_auction,
            NFT_TRADE to R.drawable.ic_act_nft_purchase,
            DNS_CHANGE_ADDRESS to R.drawable.ic_act_ton_dns,
            DNS_CHANGE_SITE to R.drawable.ic_act_ton_dns,
            DNS_CHANGE_SUBDOMAINS to R.drawable.ic_act_ton_dns,
            DNS_CHANGE_STORAGE to R.drawable.ic_act_ton_dns,
            DNS_DELETE to R.drawable.ic_act_ton_dns,
            DNS_RENEW to R.drawable.ic_act_ton_dns,
            LIQUIDITY_DEPOSIT to R.drawable.ic_act_liquidity_provided,
            LIQUIDITY_WITHDRAW to R.drawable.ic_act_liquidity_withdrawn,
            PERPS_DEPOSIT to R.drawable.ic_act_liquidity_provided,
            PERPS_WITHDRAW to R.drawable.ic_act_liquidity_withdrawn
        )
    }

    enum class TransactionTime {
        PAST, // e.g. "Received"
        FUTURE // e.g. "Receive"
    }

    private val titles: Map<ApiTransactionType, Triple<String, String, String>> by lazy {
        mapOf(
            APPROVAL to Triple(
                "Token Approval",
                "Token Approval",
                "Token Approval"
            ),
            STAKE to Triple(
                "Staked",
                "Staking",
                "\$stake_action"
            ),
            UNSTAKE to Triple(
                "Unstaked",
                "Unstaking",
                "\$unstake_action"
            ),
            UNSTAKE_REQUEST to Triple(
                "Unstake Requested",
                "Requesting Unstake",
                "\$request_unstake_action"
            ),
            CALL_CONTRACT to Triple(
                "Called Contract",
                "Calling Contract",
                "\$call_contract_action"
            ),
            EXCESS to Triple(
                "Excess",
                "Excess",
                "Excess"
            ),
            CONTRACT_DEPLOY to Triple(
                "Deployed Contract",
                "Deploying Contract",
                "\$deploy_contract_action"
            ),
            BOUNCED to Triple(
                "Bounced",
                "Bouncing",
                "\$bounce_action"
            ),
            MINT to Triple(
                "Minted",
                "Minting",
                "\$mint_action"
            ),
            BURN to Triple(
                "Burned",
                "Burning",
                "\$burn_action"
            ),
            AUCTION_BID to Triple(
                "NFT Auction Bid",
                "Bidding at NFT Auction",
                "NFT Auction Bid"
            ),
            NFT_AUCTION_START to Triple(
                "Started Auction",
                "Starting Auction",
                "\$start_nft_auction_action"
            ),
            NFT_AUCTION_CANCEL to Triple(
                "Cancelled Auction",
                "Cancelling Auction",
                "\$cancel_nft_auction_action"
            ),
            DNS_CHANGE_ADDRESS to Triple(
                "Updated Address",
                "Updating Address",
                "\$update_address_action"
            ),
            DNS_CHANGE_SITE to Triple(
                "Updated Site",
                "Updating Site",
                "\$update_site_action"
            ),
            DNS_CHANGE_SUBDOMAINS to Triple(
                "Updated Subdomains",
                "Updating Subdomains",
                "\$update_subdomains_action"
            ),
            DNS_CHANGE_STORAGE to Triple(
                "Updated Storage",
                "Updating Storage",
                "\$update_storage_action"
            ),
            DNS_DELETE to Triple(
                "Deleted Domain Record",
                "Deleting Domain Record",
                "\$delete_domain_record_action"
            ),
            DNS_RENEW to Triple(
                "Renewed Domain",
                "Renewing Domain",
                "\$renew_domain_action"
            ),
            LIQUIDITY_DEPOSIT to Triple(
                "Provided Liquidity",
                "Providing Liquidity",
                "\$provide_liquidity_action"
            ),
            LIQUIDITY_WITHDRAW to Triple(
                "Withdrawn Liquidity",
                "Withdrawing Liquidity",
                "\$withdraw_liquidity_action"
            ),
            PERPS_DEPOSIT to Triple(
                "Futures Deposit",
                "Futures Deposit",
                "\$futures_deposit_action"
            ),
            PERPS_WITHDRAW to Triple(
                "Futures Withdrawal",
                "Futures Withdrawal",
                "\$futures_withdraw_action"
            )
        )
    }

    private val directionalTitles:
        Map<
            ApiTransactionType,
            Pair<Triple<String, String, String>, Triple<String, String, String>>
            > by lazy {
            mapOf(
                // (incoming past,present,future), (outgoing past,present,future)
                NFT_TRADE to Pair(
                    Triple("NFT Sold", "Selling NFT", "Sell NFT"),
                    Triple("NFT Bought", "Buying NFT", "Buy NFT")
                )
            )
        }

    fun getTitle(time: TransactionTime, isIncoming: Boolean): String? {
        if ((this == PERPS_DEPOSIT || this == PERPS_WITHDRAW) && !ConfigStore.isFuturesEnabled) {
            return null
        }
        directionalTitles[this]?.let { (incomingTriple, outgoingTriple) ->
            val selectedTriple = if (isIncoming) incomingTriple else outgoingTriple
            return LocaleController.getString(
                when (time) {
                    TransactionTime.PAST -> selectedTriple.first
                    TransactionTime.FUTURE -> selectedTriple.third
                }
            )
        }

        val triple = titles[this] ?: return null
        return LocaleController.getString(
            when (time) {
                TransactionTime.PAST -> triple.first
                TransactionTime.FUTURE -> triple.third
            }
        )
    }

    fun getIcon(): Int? = icons[this]
}

@JsonClass(generateAdapter = true)
data class ApiReserveKeyRegistration(
    @Json(name = "networkGlobalId") val networkGlobalId: Int,
    @Json(name = "wallet") val wallet: String,
    @Json(name = "mlHash") val mlHash: String,
    @Json(name = "slhHash") val slhHash: String
)

@JsonClass(generateAdapter = true)
data class ApiTransactionMetadata(
    @Json(name = "name") val name: String? = null,
    @Json(name = "isScam") val isScam: Boolean? = null,
    @Json(name = "isMemoRequired") val isMemoRequired: Boolean? = null
)

@JsonClass(generateAdapter = true)
data class ApiMwAggregator(
    @Json(name = "traceId") val traceId: String? = null,
    @Json(name = "swapIds") val swapIds: List<String>? = null,
    @Json(name = "from") val from: String? = null,
    @Json(name = "to") val to: String? = null
)

data class LocalActivityParams(
    val type: ApiTransactionType? = null,
    val inMsgHash: String? = null,
    val tokenId: String? = null,
    val toAddress: String? = null
)
