package io.mywallet.app_air.uifutures.viewControllers.futures.cells

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.appcompat.widget.AppCompatImageButton
import androidx.core.view.isVisible
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.icons.R as IconsR
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uifutures.R
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.FuturesWithdrawalStatus
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toWithdrawalUsdcText
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.withdrawalStatus
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.futuresPaymentSymbol
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcore.moshi.MApiPerpsOperation
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_RUNNING
import java.math.BigDecimal
import java.math.RoundingMode
import java.text.NumberFormat
import java.util.Locale
import kotlin.math.ceil

// The SDK reports the transfer hash on submission and reports the order after the bridge wait.
internal val MApiPerpsOperation.pendingDepositAmount: BigDecimal?
    get() = reviewedQuote?.paymentAmount?.toBigDecimalOrNull()?.takeIf {
        state == PERPS_OPERATION_RUNNING && stage == "trade" &&
            depositTxHash != null && orderStatus == null
    }

/** A deposit to the Futures Balance or a withdrawal from it, from start to arrival. */
@SuppressLint("ViewConstructor")
internal class FuturesTransferBannerCell(
    context: Context,
    onSelect: (() -> Unit)? = null,
    private val onRefresh: () -> Unit = {},
    private val onClose: () -> Unit = {}
) : WCell(context, RecyclerView.LayoutParams(MATCH_PARENT, WRAP_CONTENT)),
    WThemedView {

    private enum class Look(val icon: Int, val startColor: Int, val endColor: Int) {
        PROGRESS(R.drawable.ic_futures_banner_timer, 0xFF78DDF7.toInt(), 0xFF239CF2.toInt()),
        DELAYED(R.drawable.ic_futures_banner_timer, 0xFFFFC34D.toInt(), 0xFFFF8B3D.toInt()),
        SUCCESS(R.drawable.ic_futures_banner_arrived, 0xFF9EE27C.toInt(), 0xFF46C35B.toInt()),
        FAILURE(R.drawable.ic_futures_banner_alert, 0xFFFFC34D.toInt(), 0xFFFF8B3D.toInt())
    }

    private val iconView = ImageView(context).apply {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    private val iconBackground = FrameLayout(context).apply {
        addView(
            iconView,
            FrameLayout.LayoutParams(ICON_GLYPH_SIZE.dp, ICON_GLYPH_SIZE.dp, Gravity.CENTER)
        )
    }

    private val titleLabel = WLabel(context).apply {
        setStyle(16f, WFont.Medium)
    }

    private val subtitleLabel = WLabel(context).apply {
        setStyle(13f)
    }

    private val refreshButton = WButton(context).apply {
        type = WButton.Type.Secondary(backgroundBaseColor = WColor.Background)
        text = LocaleController.getString("Refresh")
        buttonHeight = 28.dp
        setOnClickListener { onRefresh() }
    }

    private val closeButton = AppCompatImageButton(context).apply {
        background = null
        scaleType = ImageView.ScaleType.CENTER
        setImageResource(IconsR.drawable.ic_close)
        contentDescription = LocaleController.getString("Close")
        setOnClickListener { onClose() }
    }

    private val content = LinearLayout(context).apply {
        id = generateViewId()
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = 72.dp
        setPaddingLocalized(12.dp, 10.dp, 12.dp, 10.dp)
        addView(iconBackground, LinearLayout.LayoutParams(ICON_SIZE.dp, ICON_SIZE.dp))
        addView(
            LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                addView(titleLabel, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
                addView(subtitleLabel, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            },
            LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f).apply { marginStart = 10.dp }
        )
        val refreshWidth =
            ceil(refreshButton.measureText(refreshButton.text.toString())).toInt() + 24.dp
        addView(
            refreshButton,
            LinearLayout.LayoutParams(refreshWidth, WRAP_CONTENT).apply { marginStart = 8.dp }
        )
        addView(
            closeButton,
            LinearLayout.LayoutParams(CLOSE_SIZE.dp, CLOSE_SIZE.dp).apply {
                gravity = Gravity.TOP
                marginStart = 4.dp
            }
        )
    }

    private val cardView = WView(context).apply {
        addView(content, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        setConstraints { allEdges(content) }
        onSelect?.let { action -> setOnClickListener { action() } }
    }

    init {
        addView(cardView, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        setConstraints { allEdges(cardView) }
        updateTheme()
    }

    fun configureDeposit(amount: BigDecimal) {
        val number = NumberFormat.getNumberInstance(
            Locale.forLanguageTag(LocaleController.activeLanguage.langCode)
        ).apply {
            minimumFractionDigits = 2
            maximumFractionDigits = 2
            // As Classic rounds it
            roundingMode = RoundingMode.HALF_UP
        }.format(amount)
        show(
            Look.PROGRESS,
            LocaleController.getStringWithKeyValues(
                "PerpsAddingAmount",
                listOf("%amount%" to "$number $futuresPaymentSymbol")
            ),
            LocaleController.getString("PerpsAddingToBalance")
        )
    }

    fun configureWithdrawal(operation: MApiPerpsOperation) {
        val withdrawal = operation.balanceWithdrawal
        val received = amountText(withdrawal?.receiveAmount ?: operation.withdrawalAmount)
        when (val status = operation.withdrawalStatus()) {
            FuturesWithdrawalStatus.WITHDRAWING -> show(
                Look.PROGRESS,
                LocaleController.getStringWithKeyValues(
                    "\$perps_withdrawing",
                    listOf("%amount%" to received)
                ),
                LocaleController.getString("PerpsWithdrawalUsuallyArrives")
            )

            FuturesWithdrawalStatus.TAKING_LONGER -> show(
                Look.DELAYED,
                LocaleController.getString("PerpsWithdrawalTakingLonger"),
                LocaleController.getStringWithKeyValues(
                    "\$perps_withdrawal_still_on_way",
                    listOf("%amount%" to received)
                )
            )

            FuturesWithdrawalStatus.ARRIVED -> show(
                Look.SUCCESS,
                LocaleController.getString("PerpsWithdrawalComplete"),
                status.message(operation),
                isClosable = true
            )

            FuturesWithdrawalStatus.FAILED -> show(
                Look.FAILURE,
                LocaleController.getString("PerpsWithdrawalFailedTitle"),
                status.message(operation),
                isClosable = true
            )

            FuturesWithdrawalStatus.NOT_CONFIRMED -> show(
                Look.DELAYED,
                LocaleController.getString("PerpsWithdrawalNotConfirmedTitle"),
                LocaleController.getString("PerpsWithdrawalNotConfirmedDescription"),
                isClosable = operation.finishedAt != null,
                isRefreshable = true
            )
        }
    }

    private fun show(
        look: Look,
        title: String,
        subtitle: String,
        isClosable: Boolean = false,
        isRefreshable: Boolean = false
    ) {
        setCardPadding(ViewConstants.GAP.dp)
        iconView.setImageResource(look.icon)
        iconBackground.background = GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(look.startColor, look.endColor)
        ).apply { shape = GradientDrawable.OVAL }
        titleLabel.text = title
        subtitleLabel.text = subtitle
        closeButton.isVisible = isClosable
        refreshButton.isVisible = isRefreshable
    }

    override fun updateTheme() {
        cardView.setPositionsCardBackground(isFirst = true, isLast = true)
        titleLabel.setTextColor(WColor.PrimaryText.color)
        subtitleLabel.setTextColor(WColor.SecondaryText.color)
        closeButton.imageTintList = ColorStateList.valueOf(WColor.SecondaryText.color)
        refreshButton.updateTheme()
    }

    private companion object {
        const val ICON_SIZE = 44
        const val ICON_GLYPH_SIZE = 24
        const val CLOSE_SIZE = 28
    }
}

private fun amountText(amount: String?): String = amount?.toDoubleOrNull()?.toWithdrawalUsdcText()
    ?: "${amount.orEmpty()} $futuresPaymentSymbol"

/** The second line of a settled withdrawal, also its details. */
internal fun FuturesWithdrawalStatus.message(operation: MApiPerpsOperation): String {
    val withdrawal = operation.balanceWithdrawal
    return when (this) {
        FuturesWithdrawalStatus.FAILED -> LocaleController.getStringWithKeyValues(
            "\$perps_withdrawal_failed_status",
            listOf("%amount%" to amountText(withdrawal?.amount ?: operation.withdrawalAmount))
        )

        else -> LocaleController.getStringWithKeyValues(
            "PerpsWithdrawalInWallet",
            listOf(
                "%amount%" to amountText(withdrawal?.receiveAmount ?: operation.withdrawalAmount)
            )
        )
    }
}
