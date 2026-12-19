package io.mywallet.app_air.walletcore.models

import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcore.MINT_CARD_ADDRESS
import io.mywallet.app_air.walletcore.MINT_CARD_COMMENT
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.TON_USDT_TOKEN_ID
import io.mywallet.app_air.walletcore.moshi.ApiMwCardType
import io.mywallet.app_air.walletcore.moshi.ApiTransferPayload
import io.mywallet.app_air.walletcore.moshi.IApiToken
import io.mywallet.app_air.walletcore.moshi.MApiAnyDisplayError
import io.mywallet.app_air.walletcore.moshi.MApiCheckTransactionDraftResult
import io.mywallet.app_air.walletcore.moshi.MApiSubmitTransferOptions
import io.mywallet.app_air.walletcore.moshi.MDieselStatus
import io.mywallet.app_air.walletcore.moshi.MTransferDiesel
import io.mywallet.app_air.walletcore.moshi.explainedFee.MExplainedTransferFee
import java.math.BigDecimal
import java.math.BigInteger
import java.math.RoundingMode
import java.text.SimpleDateFormat
import java.util.Locale
import org.json.JSONObject

enum class MintCardPaymentToken(val tokenId: String, val decimals: Int, val tokenAddress: String?) {
    USDT(TON_USDT_TOKEN_ID, 6, TON_USDT_TOKEN_ID.substringAfter(':')),
    GRAM(TONCOIN_TOKEN_ID, 9, null);

    companion object {
        internal fun fromCardJson(cardJson: JSONObject): MintCardPaymentToken? {
            if (cardJson.has("paymentTokenId")) {
                return GRAM.takeIf {
                    cardJson.opt("paymentTokenId") == TONCOIN_TOKEN_ID &&
                        !cardJson.has("tokenAddress")
                }
            }
            return USDT.takeIf { cardJson.opt("tokenAddress") == USDT.tokenAddress }
        }
    }
}

data class MCardInfo(
    val all: Int,
    val notMinted: Int,
    val price: Double,
    val startsAt: String? = null,
    val discount: Discount? = null,
    /** `null` when the backend names no token or a token the card cannot be paid in */
    val paymentToken: MintCardPaymentToken?,
    val isAwaitingWave: Boolean = false
) {
    data class Discount(val percent: Int, val isApplied: Boolean)

    val isAvailable: Boolean
        get() = notMinted > 0

    // A scheduled tier also reports notMinted 0 until the sale opens
    val isSoldOut: Boolean
        get() = !isAvailable && mintStartsAtMillis == null

    val mintStartsAtMillis: Long? by lazy {
        if (notMinted != 0 || startsAt == null) return@lazy null
        val match = ISO_DATE_TIME.matchEntire(startsAt) ?: return@lazy null
        val fraction = match.groupValues[2].padEnd(3, '0').take(3)
        val normalized = "${match.groupValues[1]}.$fraction${match.groupValues[3]}"
        runCatching {
            SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US).apply {
                isLenient = false
            }.parse(normalized)?.time
        }.getOrNull()
    }

    companion object {
        private val ISO_DATE_TIME =
            Regex(
                "^(\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2})(?:\\.(\\d+))?(Z|[+-]\\d{2}:\\d{2})$"
            )
    }
}

class MCardsInfo(private val byType: Map<ApiMwCardType, MCardInfo>) {

    operator fun get(type: ApiMwCardType): MCardInfo? = byType[type]

    companion object {
        private val typeByKey = mapOf(
            "black" to ApiMwCardType.BLACK,
            "platinum" to ApiMwCardType.PLATINUM,
            "gold" to ApiMwCardType.GOLD,
            "silver" to ApiMwCardType.SILVER,
            "standard" to ApiMwCardType.STANDARD
        )

        fun fromJson(json: JSONObject?): MCardsInfo? {
            if (json == null) return null
            val byType = HashMap<ApiMwCardType, MCardInfo>()
            for ((key, type) in typeByKey) {
                val cardJson = json.optJSONObject(key) ?: continue
                byType[type] = MCardInfo(
                    all = cardJson.optInt("all"),
                    notMinted = cardJson.optInt("notMinted"),
                    price = cardJson.optDouble("price", 0.0),
                    startsAt = cardJson.optString("startsAt").takeIf { it.isNotEmpty() },
                    discount = cardJson.optJSONObject("discount")?.let {
                        MCardInfo.Discount(
                            percent = it.optInt("percent"),
                            isApplied = it.optBoolean("isApplied")
                        )
                    },
                    paymentToken = MintCardPaymentToken.fromCardJson(cardJson),
                    isAwaitingWave = cardJson.optBoolean("isAwaitingWave")
                )
            }
            if (byType.isEmpty()) return null
            return MCardsInfo(byType)
        }
    }
}

/** What one press on Upgrade pays, resolved once and carried unchanged to the transfer */
class MintCardPayment<out T : IApiToken> private constructor(
    val token: T,
    val tokenAddress: String?,
    /** `price` in the token's base units */
    val amount: BigInteger
) {
    val requiredTonBalance: BigInteger
        get() = NETWORK_FEE + (if (tokenAddress == null) amount else JETTON_TRANSFER_AMOUNT)

    fun transferOptions(
        accountId: String,
        type: ApiMwCardType,
        enclaveToken: String,
        gasless: MintCardGaslessStep.SubmitGasless? = null
    ): MApiSubmitTransferOptions {
        val diesel = gasless?.diesel
        val explainedFee = gasless?.explainedFee
        return MApiSubmitTransferOptions(
            accountId = accountId,
            mintCardType = type,
            toAddress = MINT_CARD_ADDRESS,
            payload = ApiTransferPayload.Comment(MINT_CARD_COMMENT),
            tokenAddress = tokenAddress,
            enclaveToken = enclaveToken,
            amount = amount,
            fee = explainedFee?.fullFee?.nativeSum,
            noFeeCheck = gasless != null,
            realFee = explainedFee?.realFee?.nativeSum,
            isGasless = gasless?.let { true },
            dieselAmount = diesel?.amount,
            isGaslessWithStars = diesel?.let { it.status == MDieselStatus.STARS_FEE },
            gaslessTransaction = diesel?.transaction
        )
    }

    /** The amount with every significant digit and the token symbol, such as "19.99 USD₮" */
    val priceText: String
        get() {
            val amountText = amount.toString(
                decimals = token.decimals,
                currency = "",
                currencyDecimals = token.decimals,
                showPositiveSign = false
            )
            return token.symbol?.let { "$amountText $it" } ?: amountText
        }

    /** The amount missing from `balance` plus a 5% reserve for swap slippage, as on web */
    fun swapAmountOut(balance: BigInteger): BigInteger =
        (amount - balance).max(BigInteger.ZERO) * SWAP_RESERVE_PERCENT / ONE_HUNDRED_PERCENT

    companion object {
        private val NETWORK_FEE = BigInteger.valueOf(15_000_000L)
        private val JETTON_TRANSFER_AMOUNT = BigInteger.valueOf(18_000_000L)
        private val SWAP_RESERVE_PERCENT = BigInteger.valueOf(105)
        private val ONE_HUNDRED_PERCENT = BigInteger.valueOf(100)

        /**
         * `token` is the store entry of the tier's payment token. An entry whose decimals or
         * address disagree with the pinned ones gives `null`, as does any other token.
         */
        fun <T : IApiToken> resolve(cardInfo: MCardInfo, token: T?): MintCardPayment<T>? {
            val paymentToken = cardInfo.paymentToken ?: return null
            if (token == null ||
                token.tokenId != paymentToken.tokenId ||
                token.chain != "ton" ||
                token.decimals != paymentToken.decimals ||
                (token.tokenAddress != null && token.tokenAddress != paymentToken.tokenAddress)
            ) {
                return null
            }
            val amount = toBaseUnits(cardInfo.price, paymentToken.decimals) ?: return null
            // The seeded USDT entry carries no address, and a transfer without one sends TON
            return MintCardPayment(token, paymentToken.tokenAddress, amount)
        }

        /** Rounds half-up from the shortest decimal form, so 19.99 at 6 decimals is 19 990 000 */
        private fun toBaseUnits(price: Double, decimals: Int): BigInteger? {
            if (!price.isFinite() || price <= 0.0) return null
            return BigDecimal.valueOf(price)
                .movePointRight(decimals)
                .setScale(0, RoundingMode.HALF_UP)
                .toBigInteger()
                .takeIf { it.signum() > 0 }
        }
    }
}

/** What a wallet short of TON does next, once the SDK has checked the mint transfer with gasless allowed */
sealed interface MintCardGaslessStep {
    /** Pay the fee in the payment token, or in Telegram stars */
    data class SubmitGasless(val diesel: MTransferDiesel, val explainedFee: MExplainedTransferFee) :
        MintCardGaslessStep

    /** The emulated transfer found the TON enough after all: the button checks it against a fixed estimate */
    data object Submit : MintCardGaslessStep

    data object AuthorizeDiesel : MintCardGaslessStep

    data object AwaitingPreviousDiesel : MintCardGaslessStep

    /**
     * The payment token covers the card but not the card and its fee together. `null` for a fee in stars, which takes
     * no token: the token then falls short of the card itself.
     */
    data class InsufficientForGaslessFee(val fee: BigInteger?) : MintCardGaslessStep

    data object InsufficientFee : MintCardGaslessStep

    data class Error(val error: MApiAnyDisplayError) : MintCardGaslessStep

    companion object {
        fun from(draft: MApiCheckTransactionDraftResult): MintCardGaslessStep {
            val diesel = draft.diesel
            when (diesel?.status) {
                MDieselStatus.NOT_AUTHORIZED -> return AuthorizeDiesel
                MDieselStatus.PENDING_PREVIOUS -> return AwaitingPreviousDiesel
                else -> Unit
            }
            val explainedFee = draft.explainedFee
            val isDieselUsable = diesel?.status == MDieselStatus.AVAILABLE ||
                diesel?.status == MDieselStatus.STARS_FEE
            if (diesel == null || explainedFee == null || !explainedFee.isGasless ||
                !isDieselUsable
            ) {
                return when (val error = draft.error) {
                    null -> Submit
                    MApiAnyDisplayError.INSUFFICIENT_BALANCE -> InsufficientFee
                    else -> Error(error)
                }
            }
            if (draft.error == MApiAnyDisplayError.INSUFFICIENT_BALANCE) {
                return InsufficientForGaslessFee(
                    diesel.amount.takeIf {
                        diesel.status !=
                            MDieselStatus.STARS_FEE
                    }
                )
            }
            return SubmitGasless(diesel, explainedFee)
        }
    }
}
