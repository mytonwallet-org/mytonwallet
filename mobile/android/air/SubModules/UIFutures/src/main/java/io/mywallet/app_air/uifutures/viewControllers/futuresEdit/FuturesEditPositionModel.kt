package io.mywallet.app_air.uifutures.viewControllers.futuresEdit

import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toUsdString
import io.mywallet.app_air.uifutures.viewControllers.futuresAmount.FuturesAmountModel
import io.mywallet.app_air.uifutures.viewControllers.futuresAmount.FuturesFundsHint
import io.mywallet.app_air.uifutures.viewControllers.futuresAmount.getFuturesHyperliquidBalance
import io.mywallet.app_air.uifutures.viewControllers.futuresAmount.getFuturesWalletBalance
import io.mywallet.app_air.uiswap.screens.tokenTrade.TokenTradeAmountInput
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.moshi.MApiPerpsDepositAsset
import io.mywallet.app_air.walletcore.moshi.MApiPerpsDraftRequest
import io.mywallet.app_air.walletcore.moshi.MApiPerpsNativePosition
import io.mywallet.app_air.walletcore.moshi.MApiPerpsQuote
import io.mywallet.app_air.walletcore.moshi.PERPS_FUNDING_BALANCE
import io.mywallet.app_air.walletcore.moshi.PERPS_PAYMENT_TOKEN_ID
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_INCREASE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_REDUCE
import io.mywallet.app_air.walletcore.moshi.PERPS_UNIT_CURRENCY
import java.math.BigDecimal
import java.math.BigInteger
import java.math.RoundingMode

/** Edits the margin of a position; a margin difference is paid in or received */
class FuturesEditPositionModel(position: MApiPerpsNativePosition, private val accountId: String?) :
    FuturesAmountModel {
    /** Replaced by each snapshot, so the mark price and estimates stay current. */
    var position = position
        set(value) {
            field = value
            if (isCoinAmount && markPrice <= 0) {
                isCoinAmount = false
                resetToCurrent()
            }
        }
    override var isCoinAmount = false
        private set
    override var input = currentMarginInput()
        private set
    override var isFundedFromBalance = false
        private set
    override var depositAssets: List<MApiPerpsDepositAsset> = emptyList()
        private set
    override var selectedDeposit: MApiPerpsDepositAsset? = null
        private set
    override val leverage: Int
        get() = position.leverage
    var estimate: FuturesQuoteResult? = null
        private set
    private var estimateDraft: MApiPerpsDraftRequest? = null

    override val markPrice: Double
        get() = position.markPrice ?: 0.0

    override val symbol: String
        get() = position.symbol

    override val currentMarginText: String?
        get() = position.invested.toUsdString().takeIf { isChanged }

    override val isEditing = true

    override val canSelectLeverage = false

    override val quickChanges = listOf(-25, -5, 5, 25)
    override val areQuickChangesRelative = true
    override val areQuickChangesEnabled: Boolean
        get() = input.amount(inputDecimals).signum() > 0

    override fun applyQuickChange(percent: Int) {
        val units = BigDecimal(input.amount(inputDecimals))
            .multiply(BigDecimal.valueOf(100L + percent))
            .movePointLeft(2)
            .setScale(0, RoundingMode.HALF_UP)
        input = TokenTradeAmountInput.of(units.toBigIntegerExact(), inputDecimals)
    }

    override val inputDecimals: Int
        get() = if (isCoinAmount) position.asset?.szDecimals ?: COIN_DECIMALS else USD_DECIMALS

    val targetMargin: Double
        get() {
            val value = BigDecimal(input.amount(inputDecimals), inputDecimals).toDouble()
            return if (isCoinAmount) sizeMargin(value) else value
        }

    /** The SDK resizes by the margin difference at the mark price, so a size is relative to the position's own. */
    private fun sizeMargin(size: Double) =
        position.invested + (size - position.sizeAmount) * coinMarginPrice

    private fun marginSize(margin: Double) =
        (position.sizeAmount + (margin - position.invested) / coinMarginPrice).coerceAtLeast(0.0)

    /** Unchanged while the field holds the current margin as it is first shown. */
    private val isAmountChanged: Boolean
        get() = input.amount(inputDecimals) != currentMarginInput().amount(inputDecimals)

    override val isChanged: Boolean
        get() = isAmountChanged

    val marginDelta: Double
        get() = if (isAmountChanged) {
            BigDecimal.valueOf(targetMargin - position.invested)
                .setScale(USD_DECIMALS, RoundingMode.HALF_UP)
                .toDouble()
        } else {
            0.0
        }

    val isIncrease: Boolean
        get() = marginDelta > 0

    /** Target total collateral sent to the SDK; the change is relative to the position's own. */
    val requestAmount: String
        get() = targetMargin.toPerpsAmount()

    val draft: MApiPerpsDraftRequest
        get() = MApiPerpsDraftRequest(
            assetId = position.asset?.id.orEmpty(),
            side = position.side,
            amount = requestAmount,
            unit = PERPS_UNIT_CURRENCY,
            leverage = leverage,
            editing = true,
            funding = PERPS_FUNDING_BALANCE.takeIf { isFundedFromBalance && payingDeposit == null },
            depositFrom = payingDeposit?.toNearDeposit()
        )

    private val currentResult: FuturesQuoteResult?
        get() = estimate?.takeIf { estimateDraft == draft }

    /** The quote of the change now entered, if it arrived. */
    val currentEstimate: MApiPerpsQuote?
        get() = currentResult?.quote?.takeIf {
            it.kind == PERPS_QUOTE_INCREASE || it.kind == PERPS_QUOTE_REDUCE
        }

    /** Waiting for the quote of a change that can be quoted; an empty or zero field has none. */
    override val isEstimating: Boolean
        get() = isChanged && targetMargin > 0 && estimateDraft != draft

    override val conversionText: String
        get() = if (isCoinAmount) {
            targetMargin.toUsdString()
        } else {
            // The field rounds the margin to cents, so an unchanged one shows the stored size
            val coins = when {
                !isAmountChanged -> position.sizeAmount
                markPrice > 0 -> marginSize(targetMargin)
                else -> 0.0
            }
            "${coins.toString(
                COIN_DECIMALS,
                "",
                COIN_DECIMALS,
                smartDecimals = true
            )} ${position.symbol}"
        }

    override val liquidationPrice: Double?
        get() = if (isChanged) {
            currentEstimate?.estimatedLiquidationPrice?.toDoubleOrNull()
        } else {
            position.liquidationPrice
        }

    override val positionValue: Double?
        get() = if (isChanged) {
            currentEstimate?.notional?.toDoubleOrNull()
        } else {
            position.positionValue
        }

    override val paymentTitle: String
        get() = LocaleController.getString(
            when (currentEstimate?.kind) {
                PERPS_QUOTE_INCREASE -> "You Pay"
                PERPS_QUOTE_REDUCE -> "You Receive"
                else -> "You Pay or Receive"
            }
        )

    override val isPaymentTitleKnown: Boolean
        get() = currentEstimate != null

    /** The origin token of an increase. A reduce releases margin and ignores it. */
    private val payingDeposit: MApiPerpsDepositAsset?
        get() = selectedDeposit?.takeIf { isIncrease }

    /** Paid for an increase; a reduction's estimated proceeds */
    override val paymentAmount: Double?
        get() {
            val quote = currentEstimate ?: return null
            return if (isIncrease) {
                payingDeposit?.let { quote.nearIntents?.amountIn?.toDoubleOrNull() }
                    ?: quote.chargedAmount.toDoubleOrNull()
            } else {
                quote.estimatedReceiveAmount?.toDoubleOrNull()
            }
        }

    override val isPaymentEstimated: Boolean
        get() = !isIncrease

    override val paymentTokenId: String?
        get() = payingDeposit?.tokenId
            ?: PERPS_PAYMENT_TOKEN_ID.takeIf { currentEstimate != null }

    override val paymentSymbol: String
        get() = payingDeposit?.symbol ?: futuresPaymentSymbol

    override val walletBalance: BigDecimal?
        get() = getFuturesWalletBalance(accountId)

    override val hyperliquidBalance: BigDecimal?
        get() = getFuturesHyperliquidBalance(
            accountId,
            position.asset?.dex ?: position.dex
        )

    override val requiredMargin: BigDecimal
        get() = BigDecimal.valueOf(marginDelta.coerceAtLeast(0.0))

    override val hasFundingShortfall: Boolean
        get() = currentResult?.error in FUTURES_FUNDING_ERRORS ||
            currentResult?.funding?.needsUsdc == true

    override val shouldShowFundingSource: Boolean
        get() = marginDelta >= 0

    override val canSelectFunding: Boolean
        get() = shouldShowFundingSource && (
            isFundedFromBalance || hyperliquidBalance != null || depositAssets.isNotEmpty() ||
                selectedDeposit != null
            )

    override fun selectFunding(isFromBalance: Boolean) {
        if (selectedDeposit == null && isFromBalance == isFundedFromBalance) return
        if (isFromBalance && !canSelectFunding) return
        isFundedFromBalance = isFromBalance
        selectedDeposit = null
    }

    override fun setDepositAssets(assets: List<MApiPerpsDepositAsset>) {
        depositAssets = assets
    }

    override fun selectDeposit(asset: MApiPerpsDepositAsset) {
        if (!canSelectFunding || selectedDeposit?.tokenId == asset.tokenId) return
        selectedDeposit = asset
        isFundedFromBalance = false
    }

    private val hasEnoughBalance: Boolean
        get() {
            if (payingDeposit != null) return true
            currentEstimate ?: return true
            val amount = paymentAmount ?: return true
            val balance = if (isFundedFromBalance) {
                hyperliquidBalance ?: return true
            } else {
                walletBalance ?: BigDecimal.ZERO
            }
            return balance >= BigDecimal.valueOf(amount)
        }

    /** Why the change cannot be reviewed, or `null` once it can. */
    override val reviewBlocker: String?
        get() {
            if (input.text.isEmpty()) return LocaleController.getString("Enter Amount")
            if (targetMargin <= 0) return LocaleController.getString("Invalid amount")
            val result = currentResult ?: return null
            if (hasFundingShortfall) return notEnoughText(paymentSymbol)
            if (result.error != null) return null
            currentEstimate ?: return LocaleController.getString("Invalid amount")
            if (isIncrease && !hasEnoughBalance) {
                return LocaleController.getStringWithKeyValues(
                    "Insufficient %symbol% Balance",
                    listOf("%symbol%" to paymentSymbol)
                )
            }
            return null
        }

    override var isPreparingReview = false

    override val canReview: Boolean
        get() = isChanged && currentEstimate != null && reviewBlocker == null

    override val fundsHint: FuturesFundsHint?
        get() = currentResult?.funding?.toFundsHint(isEditing = true)

    override val quoteError: String?
        get() = currentResult?.error?.takeIf { fundsHint == null }?.let {
            futuresErrorText(it, currentResult?.errorDetails)
        }

    override val quoteErrorBuyToken: MToken?
        get() = currentResult?.getDepositBuyToken(selectedDeposit, accountId)

    internal val hasDepositShortfall: Boolean
        get() = currentResult?.isDepositShortfall == true

    override fun userEditedInput(input: TokenTradeAmountInput) {
        this.input = input
    }

    override fun resetToCurrent() {
        input = currentMarginInput()
    }

    override fun toggleUnit() {
        if (markPrice <= 0) return
        val isMarginChanged = isAmountChanged
        val margin = targetMargin
        isCoinAmount = !isCoinAmount
        if (isMarginChanged) setTargetMargin(margin) else input = currentMarginInput()
    }

    fun setEstimate(draft: MApiPerpsDraftRequest, estimate: FuturesQuoteResult) {
        if (draft != this.draft) return
        estimateDraft = draft
        this.estimate = estimate
    }

    private fun setTargetMargin(margin: Double) {
        input = marginInput(margin, RoundingMode.DOWN)
    }

    private fun currentMarginInput() = marginInput(position.invested, RoundingMode.HALF_UP)

    private fun marginInput(margin: Double, rounding: RoundingMode): TokenTradeAmountInput {
        val value = if (isCoinAmount) marginSize(margin) else margin
        return TokenTradeAmountInput.of(value.toUnits(inputDecimals, rounding), inputDecimals)
    }

    private fun Double.toUnits(
        decimals: Int,
        rounding: RoundingMode = RoundingMode.DOWN
    ): BigInteger = BigDecimal.valueOf(
        this
    ).setScale(decimals, rounding).movePointRight(decimals).toBigInteger()

    private companion object {
        const val USD_DECIMALS = 2
        const val COIN_DECIMALS = 8
    }
}
