package io.mywallet.app_air.walletcore.moshi

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import java.math.BigDecimal
import java.math.BigInteger
import org.json.JSONObject

@JsonClass(generateAdapter = true)
data class MApiSwapAsset(
    override val name: String? = null,
    override val localizedName: String? = null,
    override val symbol: String? = null,
    override val chain: String? = null,
    override val tokenId: String,
    override val decimals: Int,
    override val isPopular: Boolean? = null,
    val priceUsd: Double? = null,
    override val precision: Int? = null,
    override val image: String? = null,
    override val tokenAddress: String? = null,
    override val keywords: List<String>? = null,
    override val label: String? = null,
    val color: String? = null
) : IApiToken {

    override val amountPrecision: Int
        get() = io.mywallet.app_air.walletbasecontext.utils.AssetPrecision.amountPrecision(
            precision,
            priceUsd
        )

    companion object {
        fun from(token: MToken): MApiSwapAsset = MApiSwapAsset(
            name = token.name,
            localizedName = token.localizedName,
            symbol = token.symbol,
            chain = token.chain,
            tokenId = token.tokenId,
            decimals = token.decimals,
            isPopular = token.isPopular,
            priceUsd = token.priceUsd,
            precision = token.precision,
            image = token.image,
            tokenAddress = token.tokenAddress,
            keywords = token.keywords,
            label = token.label
        )
    }
}

@JsonClass(generateAdapter = true)
data class MApiSwapDefaultsRequest(
    val tokenIn: MApiSwapAsset?,
    val tokenOut: MApiSwapAsset?,
    val accountChains: List<String>,
    val network: String,
    val balancesUsdByTokenId: Map<String, Double>
)

@JsonClass(generateAdapter = true)
data class MApiSwapDefaults(val tokenIn: MApiSwapAsset? = null, val tokenOut: MApiSwapAsset? = null)

@JsonClass(generateAdapter = true)
data class MApiSwapEstimateRequest(
    val from: String,
    val to: String,
    val slippage: Float?,
    val fromAmount: BigDecimal?,
    val toAmount: BigDecimal?,
    val fromAddress: String?,
    val toAddress: String? = null,
    val cexLabel: String? = null,
    val shouldTryDiesel: Boolean?,
    val walletVersion: MApiTonWalletVersion?,
    val isFromAmountMax: Boolean?,
    val toncoinBalance: String?,
    val nativeBalance: String? = null,
    val langCode: String? = null
)

@JsonClass(generateAdapter = true)
data class MApiSwapHint(
    val type: String? = null,
    val token: String? = null,
    val providerName: String? = null,
    val url: String? = null,
    val minimumAmount: String? = null,
    val additionalAmount: String? = null,
    val symbol: String? = null,
    val title: String? = null,
    val description: String? = null
)

/** Present only for tester wallets; backend may attach more fields. */
@JsonClass(generateAdapter = true)
data class MApiSwapEstimateDebug(val summary: String)

@JsonClass(generateAdapter = true)
data class MApiSwapEstimateErrorResponse(
    val error: String? = null,
    val hint: MApiSwapHint? = null,
    val debug: MApiSwapEstimateDebug? = null
) {
    companion object {
        fun fromRaw(raw: String?): MApiSwapEstimateErrorResponse? = raw?.let {
            runCatching {
                WalletCore.moshi.adapter(MApiSwapEstimateErrorResponse::class.java).fromJson(it)
            }.getOrNull()
        }

        fun hintFrom(raw: String?): MApiSwapHint? = fromRaw(raw)?.hint

        fun debugSummaryFrom(raw: String?): String? = fromRaw(raw)?.debug?.summary

        /** A refusal worded in a way this map does not know still means the backend has no quote. */
        fun refusalOf(message: String): MBridgeError.Type =
            REFUSALS[message.trim()] ?: MBridgeError.Type.SWAP_QUOTE_UNAVAILABLE

        private val REFUSALS = mapOf(
            "Insufficient liquidity" to MBridgeError.Type.INSUFFICIENT_LIQUIDITY,
            "Tokens must be different" to MBridgeError.Type.PAIR_NOT_FOUND,
            "Asset not found" to MBridgeError.Type.PAIR_NOT_FOUND,
            "Pair not found" to MBridgeError.Type.PAIR_NOT_FOUND,
            "Too small amount" to MBridgeError.Type.TOO_SMALL_AMOUNT,
            "No swap quote available" to MBridgeError.Type.SWAP_QUOTE_UNAVAILABLE,
            "Swap routers are unavailable" to MBridgeError.Type.SWAP_ROUTERS_UNAVAILABLE
        )
    }
}

@JsonClass(generateAdapter = true)
data class MApiSwapEstimateResponse(
    val route: String? = null,
    val hint: MApiSwapHint? = null,
    val debug: MApiSwapEstimateDebug? = null,
    val toAmount: BigDecimal,
    val fromAmount: BigDecimal,
    val toMinAmount: BigDecimal,
    /** The backend's exact decimal string: the SDK matches a build to its quote by string. */
    val networkFee: String,
    val realNetworkFee: String?,
    val swapFee: BigDecimal,
    val swapFeePercent: Double,
    val ourFee: String?,
    val ourFeePercent: Double?,
    val impact: Double,
    val dexLabel: MApiSwapDexLabel?,
    val dexRouterLabel: String? = null,
    val dieselStatus: MDieselStatus?,
    val dieselFee: String?,
    val from: String,
    val to: String,
    val slippage: Double?,
    val needsBatch: Boolean? = null,

    // only in v3
    val routes: List<List<JSONObject>>?
) {
    val networkFeeValue: Double
        get() = networkFee.toDouble()

    val realNetworkFeeValue: Double?
        get() = realNetworkFee?.toDouble()
}

@JsonClass(generateAdapter = true)
data class MApiSwapBuildRequest(
    val toAmount: BigDecimal,
    val fromAmount: BigDecimal,
    val toMinAmount: BigDecimal,
    val networkFee: String,
    val swapFee: BigDecimal,
    val dexLabel: String?,
    val from: String,
    val to: String,
    val slippage: Float,
    val fromAddress: String,
    val swapVersion: Int?,
    /** TON address that owns/authenticates the backend swap history row. */
    val historyAddress: String? = null,
    val toAddress: String? = null,
    val ourFee: String?,
    val dexRouterLabel: String? = null,
    val dieselFee: String?,
    val shouldTryDiesel: Boolean,
    val routes: List<List<JSONObject>>?,
    val needsBatch: Boolean? = null,
    /** Which side of the trade the user fixed. */
    val swapMode: MApiSwapMode? = null
) {
    companion object {
        /** Built from the confirmed quote: the SDK refuses a build whose values differ from it. */
        fun fromEstimate(
            dex: MApiSwapEstimateResponse,
            fromAddress: String,
            historyAddress: String?,
            toAddress: String?,
            slippage: Float,
            shouldTryDiesel: Boolean,
            swapVersion: Int?,
            swapMode: MApiSwapMode
        ) = MApiSwapBuildRequest(
            dexLabel = dex.dexLabel?.name?.lowercase(),
            from = dex.from,
            fromAddress = fromAddress,
            historyAddress = historyAddress,
            toAddress = toAddress,
            fromAmount = dex.fromAmount,
            networkFee = dex.realNetworkFee ?: dex.networkFee,
            shouldTryDiesel = shouldTryDiesel,
            slippage = slippage,
            swapFee = dex.swapFee,
            to = dex.to,
            toAmount = dex.toAmount,
            toMinAmount = dex.toMinAmount,
            ourFee = dex.ourFee,
            dexRouterLabel = dex.dexRouterLabel,
            dieselFee = dex.dieselFee,
            swapVersion = swapVersion,
            routes = dex.routes,
            needsBatch = dex.needsBatch,
            swapMode = swapMode
        )
    }
}

@JsonClass(generateAdapter = false)
enum class MApiSwapMode {
    @Json(name = "exact_in")
    EXACT_IN,

    @Json(name = "exact_out")
    EXACT_OUT
}

@JsonClass(generateAdapter = true)
data class MApiEvmSwapCall(val to: String, val value: String? = null, val data: String)

@JsonClass(generateAdapter = true)
data class MApiEvmSwapTransactionRequest(
    val from: String,
    val to: String,
    val chainId: Int,
    val data: String,
    val value: String? = null,
    val gasPrice: String? = null,
    val gasLimit: String? = null,
    val maxFeePerGas: String? = null,
    val maxPriorityFeePerGas: String? = null
)

@JsonClass(generateAdapter = true)
data class MApiSwapBuildResponse(
    val id: String? = null,
    val transfers: List<MApiSwapTransfer>? = null,
    val chain: MBlockchain? = null,
    val transaction: String? = null,
    val transactionRequest: MApiEvmSwapTransactionRequest? = null,
    val calls: List<MApiEvmSwapCall>? = null,
    val needsBatch: Boolean? = null,
    val error: String? = null
)

@JsonClass(generateAdapter = true)
data class MApiSwapCexEstimateResponse(
    val route: String? = null,
    val hint: MApiSwapHint? = null,
    val debug: MApiSwapEstimateDebug? = null,
    val cexLabel: String? = null,
    val providerName: String? = null,
    val termsOfUseUrl: String? = null,
    val privacyPolicyUrl: String? = null,
    val amlKycPolicyUrl: String? = null,
    val from: String? = null,
    val fromAmount: BigDecimal? = null,
    val to: String? = null,
    val toAmount: BigDecimal? = null,
    val swapFee: BigDecimal? = null,
    val ourFee: String? = null,
    val ourFeePercent: Double? = null,
    val fromMin: BigDecimal? = null,
    val fromMax: BigDecimal? = null,
    val errors: List<SwapEstimateError>? = null
) {
    @JsonClass(generateAdapter = true)
    data class SwapEstimateError(val msg: String)

    val error: MBridgeError?
        get() = errors?.firstOrNull()?.msg?.let(MApiSwapEstimateErrorResponse::refusalOf)

    companion object {
        fun fromRaw(raw: String): MApiSwapCexEstimateResponse? = runCatching {
            WalletCore.moshi.adapter(MApiSwapCexEstimateResponse::class.java).fromJson(raw)
        }.getOrNull()
    }
}

@JsonClass(generateAdapter = true)
data class MApiGaslessCexDepositOptions(
    val accountId: String,
    val amount: BigInteger,
    val tokenAddress: String?
)

/** What the relayer takes in the sold token for a CEX deposit. The SDK adds its reserve to it in `feeCap`. */
@JsonClass(generateAdapter = true)
data class MApiGaslessCexDepositEstimate(
    val status: MDieselStatus,
    val amount: BigInteger,
    /** The fee to show and to leave under Max, and the most the relayer may take when the deposit is sent */
    val feeCap: BigInteger
)

@JsonClass(generateAdapter = true)
data class MApiSwapCexCreateTransactionRequest(
    val from: String,
    val fromAmount: BigDecimal,
    val cexLabel: String? = null,
    val to: String,
    val toAmount: BigDecimal?,
    // TON or other crypto address
    val toAddress: String,
    val payoutExtraId: String?,
    // From estimate request
    val swapFee: BigDecimal,
    // Only for sent TON
    val networkFee: Double?
)

@JsonClass(generateAdapter = true)
data class MApiSwapCexCreateTransactionResponse(
    // val request: ApiSwapCexCreateTransactionRequest,
    val swap: MApiSwapHistoryItem
)

@JsonClass(generateAdapter = true)
data class MApiSwapTransfer(val toAddress: String, val amount: String, val payload: String?)

@JsonClass(generateAdapter = true)
data class MApiFetchSwapsResult(
    val nonExistentIds: List<String>,
    val swaps: List<MApiTransaction.Swap>,
    val patch: MApiActivitiesPatch? = null
)

@JsonClass(generateAdapter = true)
data class MApiActivitiesPatch(
    val accountId: String,
    val upsert: List<MApiTransaction>,
    val removeIds: List<String>,
    val replacedIds: Map<String, String>? = null
)

@JsonClass(generateAdapter = true)
data class MApiReconcileActivityUpdateResult(
    val confirmedActivities: List<MApiTransaction>,
    val pendingActivities: List<MApiTransaction>? = null,
    val patch: MApiActivitiesPatch
)

@JsonClass(generateAdapter = true)
data class MApiFetchSwapItem(val id: String, val chain: MBlockchain? = null)

@JsonClass(generateAdapter = true)
data class MApiSwapHistoryItem(
    val id: String,
    val timestamp: Long,
    val lt: Long? = null,
    val from: String,
    val fromAddress: String? = null,
    val fromAmount: BigDecimal,
    val to: String,
    val toAmount: BigDecimal,
    val networkFee: Double,
    val swapFee: BigDecimal,
    val cexLabel: String? = null,
    val status: MApiSwapHistoryItemStatus,
    val hashes: List<String> = emptyList(),
    val transactionIds: MApiSwapTransactionIds = MApiSwapTransactionIds(),
    val isCanceled: Boolean?,
    val cex: Cex? = null
) {
    @JsonClass(generateAdapter = true)
    data class Cex(
        val payinAddress: String,
        val payoutAddress: String,
        val payinExtraId: String? = null,
        val status: MApiSwapCexTransactionStatus,
        val transactionId: String,
        val providerName: String? = null,
        val supportUrl: String? = null,
        val supportEmail: String? = null
    )
}

@JsonClass(generateAdapter = true)
data class MSwapCexValidateAddressParams(val tokenId: String, val address: String)

@JsonClass(generateAdapter = true)
data class MSwapCexValidateAddressResult(val result: Boolean, val message: String? = null)

@JsonClass(generateAdapter = false)
enum class MApiSwapHistoryItemStatus {
    @Json(name = "pending")
    PENDING,

    @Json(name = "pendingTrusted")
    PENDING_TRUSTED,

    @Json(name = "completed")
    COMPLETED,

    @Json(name = "failed")
    FAILED,

    @Json(name = "expired")
    EXPIRED
}

@JsonClass(generateAdapter = false)
enum class MApiSwapDexLabel {
    @Json(name = "dedust")
    DEDUST,

    @Json(name = "ston")
    STON,

    @Json(name = "jupiter")
    JUPITER
}

@JsonClass(generateAdapter = false)
enum class MApiTonWalletVersion {
    @Json(name = "simpleR1")
    SIMPLE_R1,

    @Json(name = "simpleR2")
    SIMPLE_R2,

    @Json(name = "simpleR3")
    SIMPLE_R3,

    @Json(name = "v2R1")
    V2_R1,

    @Json(name = "v2R2")
    V2_R2,

    @Json(name = "v3R1")
    V3_R1,

    @Json(name = "v3R2")
    V3_R2,

    @Json(name = "v4R2")
    V4_R2,

    @Json(name = "W5")
    W5
}

@JsonClass(generateAdapter = false)
enum class MApiSwapCexTransactionStatus {
    @Json(name = "new")
    NEW,

    @Json(name = "waiting")
    WAITING,

    @Json(name = "confirmed")
    CONFIRMED,

    @Json(name = "confirming")
    CONFIRMING,

    @Json(name = "exchanging")
    EXCHANGING,

    @Json(name = "sending")
    SENDING,

    @Json(name = "finished")
    FINISHED,

    @Json(name = "failed")
    FAILED,

    @Json(name = "refunded")
    REFUNDED,

    @Json(name = "hold")
    HOLD,

    @Json(name = "overdue")
    OVERDUE,

    @Json(name = "expired")
    EXPIRED;

    companion object {
        private var inProgressStatuses =
            listOf(
                NEW,
                WAITING,
                CONFIRMING,
                EXCHANGING,
                SENDING,
                HOLD
            )
        private var finishedStatuses =
            listOf(
                CONFIRMED,
                FINISHED
            )
    }

    val uiStatus: MApiTransaction.UIStatus
        get() = when (this) {
            NEW, WAITING, CONFIRMING, EXCHANGING, SENDING -> MApiTransaction.UIStatus.PENDING
            EXPIRED, REFUNDED, OVERDUE -> MApiTransaction.UIStatus.EXPIRED
            FAILED -> MApiTransaction.UIStatus.FAILED
            CONFIRMED, FINISHED -> MApiTransaction.UIStatus.COMPLETED
            HOLD -> MApiTransaction.UIStatus.HOLD
        }

    val localized: String
        get() {
            return LocaleController.getString(
                when (this) {
                    WAITING -> "Waiting for Payment"
                    NEW, CONFIRMING, EXCHANGING, SENDING -> "In Progress"
                    CONFIRMED, FINISHED -> ""
                    FAILED -> "Failed"
                    REFUNDED -> "Refunded"
                    HOLD -> "On Hold"
                    OVERDUE, EXPIRED -> "Expired"
                }
            )
        }

    val color: WColor
        get() {
            return when (this) {
                WAITING, NEW, CONFIRMING, EXCHANGING, SENDING -> WColor.SecondaryText
                CONFIRMED, FINISHED -> WColor.Green
                FAILED, REFUNDED, OVERDUE, EXPIRED -> WColor.Red
                HOLD -> WColor.Orange
            }
        }

    val isInProgress: Boolean
        get() {
            return inProgressStatuses.contains(this)
        }

    val isFinished: Boolean
        get() {
            return finishedStatuses.contains(this)
        }
}
