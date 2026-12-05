package io.mywallet.app_air.uitransaction.viewControllers.transaction

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.ColorStateList
import android.text.SpannableStringBuilder
import android.text.style.RelativeSizeSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import androidx.appcompat.widget.AppCompatImageView
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.spans.WForegroundColorSpan
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.uicomponents.image.WCustomImageView
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.sensitiveDataContainer.WSensitiveDataContainer
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.signSpace
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import java.math.RoundingMode
import kotlin.math.absoluteValue

@SuppressLint("ViewConstructor")
class SwapHeaderView(
    context: Context,
    var transaction: MApiTransaction,
    private val onTokenClick: ((String) -> Unit)? = null
) : WView(context, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)),
    WThemedView {
    private val sizeSpan = RelativeSizeSpan(28f / 36f)
    private val colorSpan = WForegroundColorSpan()

    private val tokenToSendIconView = WCustomImageView(context).apply {
        layoutParams = LayoutParams(80.dp, 80.dp)
        chainSize = 30.dp
        chainSizeGap = 2f.dp
    }

    private val tokenToReceiveIconView = WCustomImageView(context).apply {
        layoutParams = LayoutParams(80.dp, 80.dp)
        chainSize = 30.dp
        chainSizeGap = 2f.dp
    }

    private val iconView = AppCompatImageView(context).apply {
        id = generateViewId()
        layoutParams = LayoutParams(24.dp, 24.dp)
        setImageResource(R.drawable.ic_arrow_right_24)
    }

    private val tokenToSendTextView = WSensitiveDataContainer(
        WLabel(context),
        WSensitiveDataContainer.MaskConfig(
            12,
            4,
            Gravity.CENTER,
            protectContentLayoutSize = false,
            hero = WSensitiveDataContainer.HeroConfig(90f, 18f, softwareSnapshot = true)
        )
    ).apply {
        textAlignment = TEXT_ALIGNMENT_CENTER
        contentView.apply {
            id = UIComponentsR.id.transaction_swap_from_amount
            typeface = WFont.Balance.typeface
            setLineHeight(TypedValue.COMPLEX_UNIT_SP, 28f)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
        }
        layoutParams = LayoutParams(0, LayoutParams.WRAP_CONTENT)
    }

    private val tokenToReceiveTextView = WSensitiveDataContainer(
        WLabel(context),
        WSensitiveDataContainer.MaskConfig(
            16,
            4,
            Gravity.CENTER,
            protectContentLayoutSize = false,
            hero = WSensitiveDataContainer.HeroConfig(132f, 33f, softwareSnapshot = true)
        )
    ).apply {
        textAlignment = TEXT_ALIGNMENT_CENTER
        contentView.apply {
            id = UIComponentsR.id.transaction_swap_to_amount
            typeface = WFont.Balance.typeface
            setLineHeight(TypedValue.COMPLEX_UNIT_SP, 44f)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 36f)
        }
        layoutParams = LayoutParams(0, LayoutParams.WRAP_CONTENT)
    }

    init {
        reloadData()

        addView(tokenToSendIconView)
        addView(tokenToReceiveIconView)
        addView(iconView)
        addView(tokenToSendTextView)
        addView(tokenToReceiveTextView)

        setConstraints {
            toCenterX(iconView)
            centerYToCenterY(iconView, tokenToSendIconView)

            toTop(tokenToSendIconView)
            endToStart(tokenToSendIconView, iconView, 16f)

            toTop(tokenToReceiveIconView)
            startToEnd(tokenToReceiveIconView, iconView, 16f)

            topToBottom(tokenToSendTextView, tokenToReceiveIconView, 22f)
            toCenterX(tokenToSendTextView, 8f)

            topToBottom(tokenToReceiveTextView, tokenToSendTextView, 6f)
            toCenterX(tokenToReceiveTextView, 8f)
        }

        if (onTokenClick != null) {
            fun setupTouchFeedback(view: View, getTokenId: () -> String?) {
                view.isClickable = true
                view.isFocusable = true
                view.setOnTouchListener { v, event ->
                    when (event.action) {
                        MotionEvent.ACTION_DOWN -> {
                            v.alpha = 0.6f
                        }

                        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                            v.alpha = 1f
                            if (event.action == MotionEvent.ACTION_UP) {
                                getTokenId()?.let { tokenId -> onTokenClick.invoke(tokenId) }
                            }
                        }
                    }
                    true
                }
            }

            setupTouchFeedback(tokenToSendIconView) {
                (transaction as? MApiTransaction.Swap)?.fromToken?.tokenId
            }
            setupTouchFeedback(tokenToReceiveIconView) {
                (transaction as? MApiTransaction.Swap)?.toToken?.tokenId
            }
            setupTouchFeedback(tokenToSendTextView.contentView) {
                (transaction as? MApiTransaction.Swap)?.fromToken?.tokenId
            }
            setupTouchFeedback(tokenToReceiveTextView.contentView) {
                (transaction as? MApiTransaction.Swap)?.toToken?.tokenId
            }
        }

        updateTheme()
    }

    fun reloadData() {
        val transaction = transaction
        if (transaction !is MApiTransaction.Swap) throw Exception()
        val fromToken = transaction.fromToken
        if (fromToken != null) {
            tokenToSendIconView.setAsset(
                fromToken,
                showChain = true
            )

            val fromAmount = transaction.fromAmount.absoluteValue
            val sendAmount = fromAmount.toString(
                decimals = fromToken.decimals,
                currency = fromToken.symbol,
                currencyDecimals = fromAmount.balanceDecimalsCount(fromToken),
                smartDecimals = false,
                showPositiveSign = false,
                forceCurrencyToRight = true,
                rounding = RoundingMode.DOWN
            )
            tokenToSendTextView.contentView.text = sendAmount.let {
                val ssb = SpannableStringBuilder("-$signSpace$it")
                CoinUtils.setSpanToFractionalPart(ssb, colorSpan)
                ssb
            }
        } else {
            tokenToSendIconView.clear()
        }
        val toToken = transaction.toToken
        if (toToken != null) {
            tokenToReceiveIconView.setAsset(
                toToken,
                showChain = true
            )

            val toAmount = transaction.toAmount.toDouble()
            val receiveAmount = toAmount.toString(
                decimals = toToken.decimals,
                currency = toToken.symbol,
                currencyDecimals = toAmount.balanceDecimalsCount(toToken),
                smartDecimals = false,
                showPositiveSign = true,
                forceCurrencyToRight = true,
                rounding = RoundingMode.DOWN
            )
            tokenToReceiveTextView.contentView.text = receiveAmount.let {
                val ssb = SpannableStringBuilder(it)
                CoinUtils.setSpanToFractionalPart(ssb, sizeSpan)
                CoinUtils.setSpanToFractionalPart(ssb, colorSpan)
                ssb
            }
        } else {
            tokenToReceiveIconView.clear()
        }
    }

    override fun updateTheme() {
        colorSpan.color = WColor.SecondaryText.color
        tokenToSendTextView.contentView.setTextColor(WColor.PrimaryText.color)
        tokenToReceiveTextView.contentView.setTextColor(WColor.PrimaryText.color)
        iconView.imageTintList = ColorStateList.valueOf(WColor.SecondaryText.color)
    }
}
