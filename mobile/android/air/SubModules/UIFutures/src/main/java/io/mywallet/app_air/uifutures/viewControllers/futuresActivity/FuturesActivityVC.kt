package io.mywallet.app_air.uifutures.viewControllers.futuresActivity

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.text.Spannable
import android.text.SpannableString
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.LinearLayout
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.HeaderActionsView
import io.mywallet.app_air.uicomponents.commonViews.KeyValueRowView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.spans.WTypefaceSpan
import io.mywallet.app_air.uicomponents.viewControllers.ActivityDetailsVC
import io.mywallet.app_air.uicomponents.widgets.WAlertLabel
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uifutures.FuturesScreen
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.formatFuturesChange
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.formatFuturesDuration
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toFuturesAmountString
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toPriceString
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.theme.signColor
import io.mywallet.app_air.walletbasecontext.utils.formatDateAndTime
import io.mywallet.app_air.walletbasecontext.utils.requireDrawableCompat
import io.mywallet.app_air.walletcore.moshi.MApiPerpsActivityType
import io.mywallet.app_air.walletcore.moshi.MApiPerpsFill
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import java.util.Date

@SuppressLint("ViewConstructor")
class FuturesActivityVC(
    context: Context,
    private val activity: MApiPerpsFill,
    /** The operation of the trade is still under way, as a row of the wallet feed tells before the order has run */
    private val isPending: Boolean = false
) : ActivityDetailsVC(context),
    FuturesScreen {
    @Suppress("PropertyName")
    override val TAG = "FuturesActivity"

    private val isLiquidated = activity.activityType == MApiPerpsActivityType.LIQUIDATED
    private val isPartialLiquidation = activity.isPartialLiquidation == true

    override val headerView = FuturesActivityHeaderView(
        context,
        activity.asset,
        activity.resolvedSide,
        activity.badgeText,
        activity.headerAmount,
        previousAmount = activity.previousMargin.takeIf {
            !activity.isResult && activity.headerTradeSize == null
        },
        showsSign = activity.isResult,
        amountColor = WColor.Red.takeIf { isLiquidated },
        isSensitiveData = true
    ).apply { setPadding(0, 24.dp, 0, 26.dp) }

    override fun actions() = listOf(
        HeaderActionsView.Item(
            HeaderActionsView.Identifier.SHARE,
            context.requireDrawableCompat(R.drawable.ic_act_share_outline),
            LocaleController.getString("Share")
        )
    )

    override fun onAction(identifier: HeaderActionsView.Identifier) {
        if (identifier == HeaderActionsView.Identifier.SHARE) sharePressed()
    }

    private val sectionViews = ArrayList<LinearLayout>()
    override val detailsView = LinearLayout(context).apply {
        id = View.generateViewId()
        orientation = LinearLayout.VERTICAL
        if (isLiquidated || isPartialLiquidation) {
            addView(
                liquidationNoticeView(),
                LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                    bottomMargin = ViewConstants.GAP.dp
                }
            )
        }
        detailSections().forEachIndexed { index, rows ->
            val section = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                rows.forEach { addView(it, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)) }
            }
            sectionViews.add(section)
            addView(
                section,
                LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                    if (index > 0) topMargin = ViewConstants.GAP.dp
                }
            )
        }
    }

    override fun setupViews() {
        super.setupViews()
        setNavTitle(activity.detailsTitle, animated = false)
        setNavSubtitle(subtitle(), animated = false)
    }

    override fun updateTheme() {
        super.updateTheme()
        headerView.updateTheme()
        sectionViews.forEach {
            it.setBackgroundColor(
                WColor.Background.color,
                ViewConstants.BLOCK_RADIUS.dp,
                clipToBounds = true
            )
        }
    }

    /** The date, and for a closed position how long it was held when its open is known. */
    private fun subtitle(): String {
        val date = Date(activity.time).formatDateAndTime(usesFullMonth = true)
        if (isPending) return "${LocaleController.getString("In Progress")} · $date"
        val openedAt = activity.positionOpenedAt?.takeIf { activity.isResult } ?: return date
        val held = LocaleController.getStringWithKeyValues(
            "\$perps_held",
            listOf("%duration%" to heldDuration(activity.time - openedAt))
        )
        return "$date · $held"
    }

    private fun heldDuration(millis: Long): String {
        val minutes = (millis / MINUTE_MS).coerceAtLeast(1)
        val hours = minutes / 60
        val days = hours / 24
        return when {
            days > 0 -> formatFuturesDuration(days = days, hours = hours % 24)
            hours > 0 -> formatFuturesDuration(hours = hours, minutes = minutes % 60)
            else -> formatFuturesDuration(minutes = minutes)
        }
    }

    private fun detailSections(): List<List<KeyValueRowView>> = when {
        activity.isResult -> resultSections()
        activity.activityType == MApiPerpsActivityType.REDUCED -> reducedSections()
        else -> changeSections()
    }

    /** A closed or liquidated position: its result, size and prices, then the fees. */
    private fun resultSections(): List<List<KeyValueRowView>> = listOf(
        listOfNotNull(
            activity.collateralBefore?.toDoubleOrNull()?.let {
                row(
                    "Invested",
                    it.toFuturesAmountString(),
                    hintKey = "\$perps_invested_hint",
                    isSensitiveData = true
                )
            },
            if (isLiquidated) {
                activity.closingValue?.let {
                    row(
                        "Closing Value",
                        it.toFuturesAmountString(),
                        hintKey = "\$perps_closing_value_hint",
                        isSensitiveData = true
                    )
                }
            } else {
                profitRow()
            }
        ),
        listOfNotNull(positionSizeRow(), priceRow()),
        listOfNotNull(
            activity.payment?.takeIf { it != EMPTY_VALUE }?.let {
                row("You Received", it, isSensitiveData = true)
            },
            activity.feeAmount?.let {
                row(
                    "Fees",
                    it.toFuturesAmountString(),
                    hintKey = "\$perps_fees_hint",
                    isSensitiveData = true
                )
            }
        ),
        listOfNotNull(activity.transferId?.let { futuresTransferIdRow(it, activity.transferChain) })
    ).withLastRows()

    /** Shown as unknown on a reduction, hidden on a close when the result is unknown. */
    private fun profitRow(): KeyValueRowView? {
        val pnl = activity.realizedPnl
        if (pnl == null && activity.isResult) return null
        val isLoss = pnl != null && pnl < 0
        return row(
            if (isLoss) "Loss" else "Profit",
            pnl?.let {
                SpannableString(it.toFuturesAmountString(showPositiveSign = true)).apply {
                    setSpan(
                        ForegroundColorSpan(
                            it.signColor(WColor.PrimaryText).color
                        ),
                        0,
                        length,
                        Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
                    )
                }
            } ?: EMPTY_VALUE,
            hintKey = if (isLoss) "\$perps_loss_hint" else "\$perps_profit_hint",
            isSensitiveData = true
        )
    }

    /** Entry and exit when the open is in the fill history, the fill price otherwise. */
    private fun priceRow(): KeyValueRowView? {
        val exit = activity.price?.toPriceString() ?: EMPTY_VALUE
        val entry = activity.entryPriceAmount ?: return row(
            LocaleController.getStringWithKeyValues(
                "\$perps_asset_price",
                listOf("%asset%" to activity.name)
            ),
            exit
        )
        return row(
            if (isLiquidated || isPartialLiquidation) {
                "Entry / Liquidation Price"
            } else {
                "Entry / Exit Price"
            },
            "${entry.toPriceString()} / $exit"
        )
    }

    private fun liquidationNoticeView(): WAlertLabel {
        val title = LocaleController.getString(
            if (isPartialLiquidation) {
                "\$perps_partially_liquidated_title"
            } else {
                "\$perps_liquidated_title"
            }
        )
        val text = SpannableStringBuilder(title)
            .append("\n")
            .append(LocaleController.getString("\$perps_liquidated_message"))
        text.setSpan(WTypefaceSpan(WFont.Bold), 0, title.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        return WAlertLabel(context, text, WColor.Red.color, coloredText = true)
    }

    /** A reduction: its realized result first, then size, prices and the payout. */
    private fun reducedSections(): List<List<KeyValueRowView>> = listOf(
        listOfNotNull(profitRow()),
        listOfNotNull(positionSizeRow(), priceRow()),
        paymentRows(),
        listOfNotNull(activity.transferId?.let { futuresTransferIdRow(it, activity.transferChain) })
    ).withLastRows()

    private fun changeSections(): List<List<KeyValueRowView>> = listOf(
        listOfNotNull(positionSizeRow()),
        listOf(
            row(
                LocaleController.getStringWithKeyValues(
                    "\$perps_asset_price",
                    listOf("%asset%" to activity.name)
                ),
                activity.price?.toPriceString() ?: EMPTY_VALUE
            )
        ),
        paymentRows(),
        listOfNotNull(activity.transferId?.let { futuresTransferIdRow(it, activity.transferChain) })
    ).withLastRows()

    /** The position size, or the trade size when the backend omits the position's. */
    private fun positionSizeRow(): KeyValueRowView? {
        activity.positionSize?.let {
            return row(
                "Position Size",
                formatFuturesChange(activity.previousAmount?.toString(), it.toString()),
                hintKey = if (activity.previousAmount == null) {
                    "\$perps_position_size_details_hint"
                } else {
                    "\$perps_position_size_change_hint"
                },
                isSensitiveData = true
            )
        }
        return activity.tradeSize?.let {
            row("Trade Size", it.toFuturesAmountString(), isSensitiveData = true)
        }
    }

    private fun paymentRows() = listOfNotNull(
        // A liquidation pays nothing out
        activity.activityType.paymentKey?.takeIf { !isPartialLiquidation }?.let { key ->
            row(key, activity.payment ?: EMPTY_VALUE, isSensitiveData = true)
        },
        row(
            "Fees",
            activity.feeAmount?.toFuturesAmountString() ?: EMPTY_VALUE,
            hintKey = "\$perps_fees_hint",
            isSensitiveData = true
        )
    )

    private fun List<List<KeyValueRowView>>.withLastRows() = filter { it.isNotEmpty() }
        .onEach { rows ->
            rows.forEachIndexed { index, row -> row.setLast(index == rows.lastIndex) }
        }

    private fun row(
        key: String,
        value: CharSequence,
        hintKey: String? = null,
        isSensitiveData: Boolean = false
    ) = KeyValueRowView(context, LocaleController.getString(key), value).apply {
        this.isSensitiveData = isSensitiveData
        hintKey?.let { setHint { showAlert(this.key, LocaleController.getString(it)) } }
    }

    private fun sharePressed() {
        val text = listOfNotNull(
            activity.detailsTitle,
            "${activity.title} · ${activity.badgeText}",
            activity.headerAmount?.toFuturesAmountString()
        ).joinToString("\n")
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
        }
        window?.startActivity(
            Intent.createChooser(shareIntent, LocaleController.getString("Share"))
        )
    }

    private companion object {
        const val EMPTY_VALUE = "—"
        const val MINUTE_MS = 60_000L
    }
}

internal fun WViewController.presentFuturesActivity(
    activity: MApiPerpsFill,
    isPending: Boolean = false
) {
    val window = window ?: return
    val nav = WNavigationController(
        window,
        WNavigationController.PresentationConfig(
            style = WNavigationController.PresentationStyle.BottomSheet
        )
    )
    nav.setRoot(FuturesActivityVC(context, activity, isPending))
    window.present(nav)
}

/**
 * Opens the receipt of a perps row of the wallet feed, as still under way while the row is pending. Says whether
 * there is one: a wallet whose Futures is not on has no receipts, and neither has a row that is no trade.
 */
fun WViewController.presentWalletFuturesActivity(
    accountId: String,
    activity: MApiTransaction.Perps
): Boolean {
    if (!ConfigStore.isFuturesEnabled) return false
    val fill = PerpsStore.fillOf(accountId, activity) ?: return false
    presentFuturesActivity(fill, isPending = activity.isPendingForUser())
    return true
}
