package io.mywallet.app_air.uifutures.viewControllers.futuresAmount

import io.mywallet.app_air.uiswap.screens.tokenTrade.TokenTradeAmountInput
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.moshi.MApiPerpsDepositAsset
import io.mywallet.app_air.walletcore.moshi.PERPS_PAYMENT_TOKEN_ID
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.math.BigDecimal

/** Funding the order misses on Arbitrum, with the token the action buys. */
data class FuturesFundsHint(
    val title: String,
    val message: String,
    val buttonTitle: String,
    val tokenId: String,
    val action: Action = Action.BUY
) {
    enum class Action { BUY, RECEIVE }

    /** Empty, which hides the action, until the token loads. */
    val actionTitle: String
        get() {
            if (action == Action.RECEIVE) {
                return LocaleController.getStringWithKeyValues(
                    "Receive %value%",
                    listOf("%value%" to "USDC")
                )
            }
            val token = TokenStore.getToken(tokenId) ?: return ""
            return LocaleController.getStringWithKeyValues(
                "Buy %token%",
                listOf("%token%" to token.symbol)
            )
        }
}

/** The margin entry screens' state: editing a position and opening one share the layout. */
interface FuturesAmountModel {
    val input: TokenTradeAmountInput
    val inputDecimals: Int
    val isCoinAmount: Boolean
    val markPrice: Double
    val symbol: String

    /** In the other unit: the margin of a coin amount, or the position size the margin opens. */
    val conversionText: String

    /** The field holds a new amount, so Review replaces the quick buttons. */
    val isChanged: Boolean

    /** The margin the field started from, linked to reset it; `null` hides the link. */
    val currentMarginText: String?
    val isEstimating: Boolean
    val liquidationPrice: Double?

    /** Editing an existing position, which also shows its liquidation price. */
    val isEditing: Boolean

    /** Shown as a tappable pill. */
    val leverage: Int

    /** The margin of one coin of position size; a coin amount is the size, not the margin. */
    val coinMarginPrice: Double
        get() = markPrice / leverage
    val canSelectLeverage: Boolean
    val positionValue: Double?

    val paymentTokenId: String?
    val paymentTitle: String

    /** Shown dimmed until the quote tells paying from receiving. */
    val isPaymentTitleKnown: Boolean
        get() = true
    val paymentAmount: Double?

    val isPaymentEstimated: Boolean
        get() = false
    val paymentSymbol: String

    val isFundedFromBalance: Boolean

    val isFundingSourceLoading: Boolean
        get() = false

    /** `null` until balances load. */
    val walletBalance: BigDecimal?

    /** `null` until the Futures balance loads. */
    val hyperliquidBalance: BigDecimal?

    val hasFundingShortfall: Boolean
    val requiredMargin: BigDecimal
    val shouldShowFundingSource: Boolean
        get() = true

    val canSelectFunding: Boolean
    fun selectFunding(isFromBalance: Boolean)

    /** Origin tokens loaded for the payment menu. */
    val depositAssets: List<MApiPerpsDepositAsset>
    fun setDepositAssets(assets: List<MApiPerpsDepositAsset>)

    /** The Near Intents token paying an open or an increase. */
    val selectedDeposit: MApiPerpsDepositAsset?
    fun selectDeposit(asset: MApiPerpsDepositAsset)

    val canReview: Boolean
    val reviewBlocker: String?

    var isPreparingReview: Boolean

    /** Blocks Review while set. */
    val fundsHint: FuturesFundsHint?

    /** Shown only without a [fundsHint]. */
    val quoteError: String?
    val quoteErrorBuyToken: MToken?

    /** Quick buttons, in percent: of the current margin when signed, of the balance otherwise. */
    val quickChanges: List<Int>
    val areQuickChangesRelative: Boolean
    val areQuickChangesEnabled: Boolean
    fun applyQuickChange(percent: Int)

    fun userEditedInput(input: TokenTradeAmountInput)
    fun toggleUnit()
    fun resetToCurrent()
}

internal fun getFuturesWalletBalance(accountId: String?): BigDecimal? {
    val balances = BalanceStore.getBalances(accountId) ?: return null
    val units = balances[PERPS_PAYMENT_TOKEN_ID] ?: return BigDecimal.ZERO
    val decimals = TokenStore.getToken(PERPS_PAYMENT_TOKEN_ID)?.decimals ?: USDC_DECIMALS
    return BigDecimal(units, decimals)
}

internal fun getFuturesHyperliquidBalance(accountId: String?, dex: String): BigDecimal? =
    PerpsStore.snapshotFor(accountId)?.spendableUsdcByDex?.get(dex)?.toBigDecimalOrNull()

private const val USDC_DECIMALS = 6
internal val MIN_HYPERLIQUID_BALANCE = BigDecimal("0.25")
