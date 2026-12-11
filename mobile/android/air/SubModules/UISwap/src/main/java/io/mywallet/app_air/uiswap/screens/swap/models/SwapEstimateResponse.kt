package io.mywallet.app_air.uiswap.screens.swap.models

import io.mywallet.app_air.uicomponents.helpers.Rate
import io.mywallet.app_air.uiswap.screens.swap.helpers.SwapHelpers
import io.mywallet.app_air.walletbasecontext.utils.max
import io.mywallet.app_air.walletbasecontext.utils.smartDecimalsCount
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcore.MAX_PRICE_IMPACT_VALUE
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.SwapType
import io.mywallet.app_air.walletcore.moshi.IApiToken
import io.mywallet.app_air.walletcore.moshi.MApiGaslessCexDepositEstimate
import io.mywallet.app_air.walletcore.moshi.MApiSwapCexEstimateResponse
import io.mywallet.app_air.walletcore.moshi.MApiSwapEstimateResponse
import io.mywallet.app_air.walletcore.moshi.MApiSwapHint
import io.mywallet.app_air.walletcore.moshi.MDieselStatus
import java.math.BigDecimal
import java.math.BigInteger
import java.math.RoundingMode

data class SwapEstimateResponse(
    val request: SwapEstimateRequest,
    val dex: MApiSwapEstimateResponse?,
    val cex: MApiSwapCexEstimateResponse?,
    val fee: BigInteger?,
    val realFee: BigInteger?,
    val error: MBridgeError?,
    val hint: MApiSwapHint? = null,
    /** Tester-only estimate fan-out summary from the backend `debug.summary` field. */
    val debugSummary: String? = null,
    val cexDepositDiesel: MApiGaslessCexDepositEstimate? = null
) {
    private val fromAmountDec = cex?.fromAmount ?: dex?.fromAmount
    private val toAmountDec = cex?.toAmount ?: dex?.toAmount

    val dieselStatus: MDieselStatus?
        get() = dex?.dieselStatus ?: cexDepositDiesel?.status

    val explainedFee = SwapHelpers.explainApiSwapFee(this)

    /** The most a relayer may take in the sold token for a gasless CEX deposit. Null sends it with the native fee. */
    val cexDepositDieselFeeCap: BigInteger?
        get() = cexDepositDiesel?.feeCap?.takeIf { explainedFee.isGasless }

    val fromAmount = CoinUtils.fromDecimal(fromAmountDec, request.tokenToSend.decimals)
    val toAmount = CoinUtils.fromDecimal(toAmountDec, request.tokenToReceive.decimals)

    val fromAmountDecimalStr =
        fromAmount?.let {
            CoinUtils.toDecimalString(
                max(BigInteger.ZERO, it),
                request.tokenToSend.decimals
            )
        }
    val toAmountDecimalStr =
        toAmount?.let {
            if (it > BigInteger.ZERO) {
                CoinUtils.toDecimalString(
                    it,
                    request.tokenToReceive.decimals
                )
            } else {
                null
            }
        }

    private val toAmountMin =
        CoinUtils.fromDecimal(dex?.toMinAmount ?: toAmountDec, request.tokenToReceive.decimals)
            ?: BigInteger.ZERO

    internal val fromAmountMin =
        cex?.fromMin?.let { fromMin ->
            CoinUtils.fromDecimal(
                fromMin,
                request.tokenToSend.decimals
            )
        }
    val fromAmountMax = CoinUtils.fromDecimal(cex?.fromMax, request.tokenToSend.decimals)

    val rate = Rate.build(
        sendAmount = fromAmountDec ?: BigDecimal.ZERO,
        receiveAmount = toAmountDec ?: BigDecimal.ZERO
    )
    val rateSendFmt = rate.fmtSend(
        request.tokenToSend.symbol,
        decimals = rate.sendAmount.smartDecimalsCount(),
        round = false
    )
    val rateReceiveFmt = rate.fmtReceive(
        request.tokenToReceive.symbol,
        decimals = rate.receiveAmount.smartDecimalsCount(),
        round = false
    )

    /*val confirmSubtitleFmt = LocaleController.getString(
        "%1$@ to %2$@", listOf(
            fromAmountDecimalStr + " " + request.tokenToSend.symbol,
            toAmountDecimalStr + " " + request.tokenToReceive.symbol
        )
    )*/

    // The swap service reports an impact the venue does not measure as a negative number
    val priceImpactFmt = (dex?.impact ?: 0.0).takeIf { it >= 0 }?.let {
        it.toString(
            decimals = 2,
            currency = "",
            currencyDecimals = 2,
            smartDecimals = true
        ) + "%"
    } ?: "—"

    val minReceivedFmt = toAmountMin.toString(
        decimals = request.tokenToReceive.decimals,
        currency = request.tokenToReceive.symbol ?: "",
        currencyDecimals = toAmountMin.smartDecimalsCount(request.tokenToReceive.decimals),
        showPositiveSign = false,
        rounding = RoundingMode.DOWN
    )

    /** Rounded "<from> → <to>" line, as the swap confirmation shows the amounts. */
    val summaryFmt = listOf(
        amountFmt(fromAmount, request.tokenToSend),
        "→",
        amountFmt(toAmount, request.tokenToReceive)
    ).joinToString(" ")

    val swapType: SwapType
        get() {
            return SwapHelpers.swapType(
                tokenToSend = request.tokenToSend,
                tokenToReceive = request.tokenToReceive,
                walletAddressByChain = request.wallet.addressByChain
            )
        }

    val isEnoughBalance: Boolean
        get() {
            if (swapType == SwapType.CROSS_CHAIN_TO_WALLET) return true

            val maxAmount = SwapHelpers.calcSwapMaxBalance(
                request.tokenToSend,
                request.tokenToReceive,
                request.wallet.addressByChain,
                request.wallet.balances,
                this
            )
            if (fromAmount == null) return false
            val nativeBalance = request.wallet.balances[request.tokenToSend.nativeToken?.tokenId]
            if (nativeBalance == null) return false

            return fromAmount <= maxAmount &&
                (explainedFee.fullFee?.networkTerms?.native ?: BigInteger.ZERO) <= nativeBalance
        }

    val isAmountGreaterThanBalance: Boolean
        get() {
            val fromAmount = fromAmount ?: return false
            val balanceIn = request.wallet.balances[request.tokenToSend.tokenId] ?: return false
            return fromAmount > balanceIn
        }

    val hasInsufficientFeeError: Boolean
        get() {
            return !isEnoughBalance &&
                !isAmountGreaterThanBalance &&
                dieselStatus != MDieselStatus.NOT_AUTHORIZED &&
                dieselStatus != MDieselStatus.PENDING_PREVIOUS
        }

    val transactionFeeFmt2: String?
        get() {
            val selectedFee = if (hasInsufficientFeeError) {
                explainedFee.fullFee
            } else {
                explainedFee.realFee ?: explainedFee.fullFee
            }
            return selectedFee?.toString(
                request.tokenToSend,
                appendNonNative = explainedFee.isGasless
            )
        }

    val shouldShowPriceImpactWarning: Boolean
        get() {
            dex?.impact?.let { impact ->
                return impact > MAX_PRICE_IMPACT_VALUE
            }
            return false
        }

    private fun amountFmt(amount: BigInteger?, token: IApiToken): String = amount?.toString(
        decimals = token.decimals,
        currency = token.symbol ?: "",
        currencyDecimals = amount.balanceDecimalsCount(token),
        showPositiveSign = false,
        rounding = RoundingMode.DOWN
    ) ?: token.symbol.orEmpty()

    val isBatchTx: Boolean
        get() = SwapHelpers.isBatchSwapTx(dex, request.tokenToSend)

    val reservesBatchKeyRead: Boolean
        get() = SwapHelpers.reservesBatchKeyRead(dex, request.tokenToSend)
}
