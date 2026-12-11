package io.mywallet.app_air.uifutures.viewControllers.futures.cells

import android.annotation.SuppressLint
import android.content.Context
import android.text.TextUtils
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.appcompat.widget.AppCompatImageButton
import androidx.appcompat.widget.AppCompatImageView
import androidx.core.view.isInvisible
import androidx.core.view.isVisible
import androidx.core.view.setPadding
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.icons.R as IconsR
import io.mywallet.app_air.uicomponents.drawable.RoundProgressDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingDp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.uicomponents.image.WCustomImageView
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.balance.WBalanceView
import io.mywallet.app_air.uicomponents.widgets.sensitiveDataContainer.WSensitiveDataContainer
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.futuresPaymentSymbol
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.app_air.walletcore.moshi.MApiPerpsBalanceWithdrawal
import io.mywallet.app_air.walletcore.moshi.PERPS_PAYMENT_TOKEN_ID
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.math.BigDecimal
import java.math.RoundingMode

@SuppressLint("ViewConstructor")
class FuturesBalanceWithdrawalCell(
    context: Context,
    private val onWithdraw: () -> Unit,
    onBalanceHelp: (isWithdrawable: Boolean) -> Unit
) : WCell(context, RecyclerView.LayoutParams(MATCH_PARENT, WRAP_CONTENT)),
    WThemedView {

    private var canWithdraw = false
    private var isPreparing = false
    private var isWithdrawable = false

    // What the row shows, which a change animates from
    private var shownBalance: String? = null
    private var shownDetail: String? = null
    private var shownWithdrawable: Boolean? = null
    private var isFadingButton = false

    private val iconView = WCustomImageView(context)

    // The amount rolls to a new one, as the Wallet home card does
    private val balanceView = WSensitiveDataContainer(
        WBalanceView(context).apply {
            currencySize = BALANCE_TEXT_SIZE
            primarySize = BALANCE_TEXT_SIZE
            decimalsSize = BALANCE_TEXT_SIZE
            typeface = WFont.Medium.typeface
            defaultHeight = BALANCE_HEIGHT.dp
            // Decimals of the same size share the baseline of the integer part
            setScale(1f, 1f, 0f)
        },
        WSensitiveDataContainer.MaskConfig(
            BALANCE_MASK_COLS,
            2,
            Gravity.START or Gravity.CENTER_VERTICAL
        )
    ).apply {
        id = generateViewId()
        // Rolling digits move past the bounds of the amount
        clipChildren = false
    }

    private val detailLabel = WLabel(context).apply {
        setStyle(13f)
        setSingleLine()
        ellipsize = TextUtils.TruncateAt.END
    }

    private val balanceHelpButton = AppCompatImageButton(context).apply {
        background = null
        setPadding(0)
        scaleType = ImageView.ScaleType.CENTER
        setImageResource(IconsR.drawable.ic_info_24)
        imageAlpha = HELP_ICON_ALPHA
        contentDescription = LocaleController.getString("Info")
        setOnClickListener { onBalanceHelp(isWithdrawable) }
    }

    private val detailRow = LinearLayout(context).apply {
        id = generateViewId()
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        addView(detailLabel, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, 1f))
        addView(balanceHelpButton, LinearLayout.LayoutParams(BALANCE_HELP_WIDTH.dp, MATCH_PARENT))
    }

    private val withdrawLabel = WLabel(context).apply {
        setStyle(14f, WFont.Medium)
        text = LocaleController.getString("PerpsWithdraw")
        setTextColor(WColor.Tint)
        isTinted = true
        setPaddingDp(10, 0, 10, 1)
        gravity = Gravity.CENTER
    }

    private val progressDrawable = RoundProgressDrawable(sizeDp = 16f, strokeWidthDp = 1.5f)

    // The arc's stroke runs past the drawable's bounds
    private val progressView = AppCompatImageView(context).apply {
        setPadding(2.dp)
        setImageDrawable(progressDrawable)
        scaleType = ImageView.ScaleType.CENTER_INSIDE
        visibility = GONE
    }

    private val withdrawButton = FrameLayout(context).apply {
        id = generateViewId()
        addView(withdrawLabel, FrameLayout.LayoutParams(WRAP_CONTENT, MATCH_PARENT))
        addView(
            progressView,
            FrameLayout.LayoutParams(PROGRESS_SIZE.dp, PROGRESS_SIZE.dp, Gravity.CENTER)
        )
        setOnClickListener { withdraw() }
    }

    private val cardView = WView(context).apply {
        clipChildren = false
        addView(iconView, LayoutParams(ICON_SIZE.dp, ICON_SIZE.dp))
        addView(balanceView, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(detailRow, LayoutParams(WRAP_CONTENT, DETAIL_ROW_HEIGHT.dp))
        addView(withdrawButton, LayoutParams(WRAP_CONTENT, BUTTON_HEIGHT.dp))
        setConstraints {
            toCenterY(iconView)
            toStart(iconView, 12f)
            toTop(balanceView, 9f)
            startToEnd(balanceView, iconView, 12f)
            endToStart(balanceView, withdrawButton, 10f)
            constrainedWidth(balanceView.id, true)
            setHorizontalBias(balanceView.id, 0f)
            toBottom(detailRow, 3f)
            startToStart(detailRow, balanceView)
            endToStart(detailRow, withdrawButton, 10f)
            constrainedWidth(detailRow.id, true)
            setHorizontalBias(detailRow.id, 0f)
            toCenterY(withdrawButton)
            toEnd(withdrawButton, 16f)
        }
    }

    init {
        addView(cardView, LayoutParams(MATCH_PARENT, ROW_HEIGHT.dp))
        setConstraints {
            allEdges(cardView)
        }
        updateTheme()
    }

    /** Without [withdrawal], the balance is too small to withdraw and no button is offered. */
    fun configure(
        balance: String,
        withdrawal: MApiPerpsBalanceWithdrawal?,
        canWithdraw: Boolean,
        isPreparing: Boolean
    ) {
        setCardPadding(ViewConstants.GAP.dp)
        // A change of what the row shows animates; the first showing updates at once. Rebinds with
        // the same values leave a running animation alone.
        val animates = shownBalance != null && WGlobalStorage.getAreAnimationsActive()
        isWithdrawable = withdrawal != null
        this.canWithdraw = canWithdraw && isWithdrawable
        this.isPreparing = isPreparing
        withdrawLabel.isInvisible = isPreparing
        progressView.isVisible = isPreparing
        TokenStore.getToken(PERPS_PAYMENT_TOKEN_ID)?.let(iconView::setAsset)
            ?: iconView.clear()
        if (balance != shownBalance) {
            val isWholeAmount =
                (balance.toBigDecimalOrNull()?.abs() ?: BigDecimal.ZERO) >= BigDecimal.ONE
            val shownDecimals = if (isWholeAmount) 0 else USD_DECIMALS
            balanceView.contentView.animateText(
                WBalanceView.AnimateConfig(
                    amount = balance.toBigDecimalOrNull()
                        ?.setScale(shownDecimals, RoundingMode.HALF_UP)?.unscaledValue(),
                    decimals = shownDecimals,
                    currency = "$",
                    animated = animates,
                    setInstantly = !animates,
                    forceCurrencyToRight = false,
                    decimalsCount = shownDecimals
                )
            )
            shownBalance = balance
        }
        val detail = if (isWithdrawable) {
            "${LocaleController.getString("Futures Balance")} · $futuresPaymentSymbol"
        } else {
            LocaleController.getString("PerpsTooLittleToWithdraw")
        }
        if (detail != shownDetail) {
            shownDetail = detail
            // The help icon follows the text, so the whole line fades and moves while hidden
            detailRow.animate().cancel()
            if (animates) {
                detailRow.animate().alpha(0f).setDuration(FADE_MS).withEndAction {
                    detailLabel.text = shownDetail
                    detailRow.animate().alpha(1f).setDuration(FADE_MS).start()
                }.start()
            } else {
                detailRow.alpha = 1f
                detailLabel.text = detail
            }
        }
        val buttonAlpha = if (canWithdraw) 1f else DISABLED_ALPHA
        if (isWithdrawable != shownWithdrawable) {
            shownWithdrawable = isWithdrawable
            withdrawButton.animate().cancel()
            when {
                !animates -> {
                    isFadingButton = false
                    withdrawButton.isVisible = isWithdrawable
                    withdrawButton.alpha = buttonAlpha
                }

                isWithdrawable -> {
                    isFadingButton = true
                    withdrawButton.alpha = 0f
                    withdrawButton.isVisible = true
                    withdrawButton.animate().alpha(buttonAlpha).setDuration(FADE_MS * 2)
                        .withEndAction { isFadingButton = false }.start()
                }

                else -> {
                    isFadingButton = true
                    withdrawButton.animate().alpha(0f).setDuration(FADE_MS * 2).withEndAction {
                        withdrawButton.isVisible = false
                        isFadingButton = false
                    }.start()
                }
            }
        } else if (isWithdrawable && !isFadingButton) {
            withdrawButton.alpha = buttonAlpha
        }
        updateTheme()
    }

    override fun updateTheme() {
        cardView.setPositionsCardBackground(isFirst = true, isLast = true)
        // One color for the whole amount, as before it rolled
        WColor.PrimaryText.color.let {
            balanceView.contentView.updateColors(it, it, drawGradient = false)
        }
        detailLabel.setTextColor(WColor.SecondaryText.color)
        balanceHelpButton.setColorFilter(
            if (ThemeManager.isDark) WColor.White.color else WColor.Black.color
        )
        withdrawButton.setBackgroundColor(WColor.Tint.color.colorWithAlpha(26), 15f.dp)
        progressDrawable.color = WColor.Tint.color
    }

    private fun withdraw() {
        if (canWithdraw && !isPreparing) onWithdraw()
    }

    private companion object {
        const val ICON_SIZE = 44
        const val BALANCE_MASK_COLS = 8

        const val ROW_HEIGHT = 60
        const val BUTTON_HEIGHT = 30
        const val DETAIL_ROW_HEIGHT = 30
        const val BALANCE_HELP_WIDTH = 26
        const val HELP_ICON_ALPHA = 38
        const val DISABLED_ALPHA = 0.5f
        const val PROGRESS_SIZE = 20
        const val BALANCE_TEXT_SIZE = 16f
        const val BALANCE_HEIGHT = 22
        const val USD_DECIMALS = 2
        const val FADE_MS = 120L
    }
}
