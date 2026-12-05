package io.mywallet.app_air.uistake.staking.views

import android.annotation.SuppressLint
import android.content.Context
import android.text.InputType
import android.text.TextUtils
import android.text.method.DigitsKeyListener
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import androidx.core.widget.doOnTextChanged
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingDp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.widgets.WAmountEditText
import io.mywallet.app_air.uicomponents.widgets.WImageView
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WTokenMaxButton
import io.mywallet.app_air.uicomponents.widgets.WTokenSymbolIconView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletcore.STAKE_TOKEN_ID
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.models.MToken
import kotlin.math.roundToInt

@SuppressLint("ViewConstructor")
class StakeInputView(
    context: Context,
    layoutParams: LayoutParams = LayoutParams(
        LayoutParams.MATCH_CONSTRAINT,
        LayoutParams.WRAP_CONTENT
    ),
    onClickEquivalentLabel: (() -> Unit)? = null,
    onClickMaxBalanceButton: (() -> Unit)? = null,
    amountEditTextId: Int = View.generateViewId(),
    maxBalanceButtonId: Int = View.generateViewId()
) : WView(context),
    WThemedView {

    private val amountTitleLabel = WLabel(context).apply {
        isSingleLine = true
        ellipsize = TextUtils.TruncateAt.END
        text =
            LocaleController.getString("Amount")

        setTextColor(WColor.PrimaryText.color)
        setStyle(adaptiveFontSize(), WFont.Medium)
        setLineHeight(24f)
    }

    val maxBalanceButton = WTokenMaxButton(context).apply {
        this.id = maxBalanceButtonId
        setPaddingDp(6, 0, 6, 0)

        setOnClickListener { onClickMaxBalanceButton?.invoke() }
    }

    private val tokenSymbolView = WTokenSymbolIconView(context).apply {
        id = generateViewId()
    }

    val amountEditText = WAmountEditText(context).apply {
        id = amountEditTextId
        hint = "0"
        isSingleLine = true
        gravity = Gravity.CENTER_VERTICAL or
            (if (LocaleController.isRTL) Gravity.RIGHT else Gravity.LEFT)
        inputType = InputType.TYPE_NUMBER_FLAG_DECIMAL
        keyListener = DigitsKeyListener.getInstance("0123456789.,")
        textSize = 22f
        setPaddingLocalized(0, 0, 15.dp, 0)
    }

    private val equivalentAmountLabel = WLabel(context).apply {
        id = generateViewId()
        isSingleLine = true
        ellipsize = TextUtils.TruncateAt.END
        setTextColor(WColor.SecondaryText.color)
        setStyle(14f, WFont.Regular)
        setLineHeight(20f)

        setOnClickListener { onClickEquivalentLabel?.invoke() }
    }

    private val switchCurrencyIcon: WImageView by lazy {
        val icon = WImageView(context)
        icon.setImageDrawable(
            context.getDrawableCompat(R.drawable.ic_switch_24)?.apply {
                setTint(WColor.SecondaryText.color)
            }
        )
        icon.setOnClickListener { onClickEquivalentLabel?.invoke() }
        icon
    }

    private val feeLabel = WLabel(context).apply {
        setPadding(0, 4.dp, 0, 0)
        setTextColor(WColor.SecondaryText)
        setStyle(14f, WFont.Regular)
    }

    fun setFee(text: String, isError: Boolean) {
        feeLabel.text = text
        feeLabel.setTextColor(if (isError) WColor.Error else WColor.SecondaryText)
    }

    override fun setupViews() {
        super.setupViews()

        layoutParams = LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 136.dp)

        addView(amountTitleLabel, LayoutParams(0, LayoutParams.WRAP_CONTENT))
        addView(maxBalanceButton, LayoutParams(LayoutParams.WRAP_CONTENT, 20.dp))
        addView(amountEditText, LayoutParams(0, LayoutParams.WRAP_CONTENT))
        addView(tokenSymbolView, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
        addView(equivalentAmountLabel, LayoutParams(LayoutParams.WRAP_CONTENT, 20.dp))
        addView(switchCurrencyIcon, LayoutParams(16.dp, 16.dp))
        addView(feeLabel, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))

        setConstraints {
            toStart(amountTitleLabel, 20f)
            toTop(amountTitleLabel, 16.5f)
            endToStart(amountTitleLabel, maxBalanceButton, 10f)

            startToEnd(maxBalanceButton, amountTitleLabel)
            topToTop(maxBalanceButton, amountTitleLabel, 2f)
            bottomToBottom(maxBalanceButton, amountTitleLabel)
            toEndPx(maxBalanceButton, 19.5f.dp.roundToInt() - 6)

            toStart(amountEditText, 20f)
            centerYToCenterY(amountEditText, tokenSymbolView)
            endToStart(amountEditText, tokenSymbolView, 10f)

            startToEnd(tokenSymbolView, amountEditText)
            topToBottom(tokenSymbolView, maxBalanceButton, 14f)
            toEnd(tokenSymbolView, 20f)

            toStart(equivalentAmountLabel, 20f)
            toBottom(equivalentAmountLabel, 16f)

            startToEnd(switchCurrencyIcon, equivalentAmountLabel)
            centerYToCenterY(switchCurrencyIcon, equivalentAmountLabel)

            toEnd(feeLabel, 20f)
            centerYToCenterY(feeLabel, equivalentAmountLabel)
        }
    }

    fun setOnAmountInputListener(listener: (CharSequence?) -> Unit) {
        this.amountEditText.doOnTextChanged { text, _, _, _ ->
            listener.invoke(text)
        }
    }

    fun setAmount(text: CharSequence) {
        amountEditText.setText(text)
    }

    fun getEquivalentLabel() = equivalentAmountLabel

    fun setMaxBalance(balance: String) {
        maxBalanceButton.setAmount(balance)
    }

    private var currentAsset: MToken? = null

    fun setAsset(asset: MToken?) {
        if (currentAsset?.tokenId == asset?.tokenId) {
            return
        }

        currentAsset = asset
        asset?.let {
            if (asset.tokenId == TONCOIN_TOKEN_ID || asset.tokenId == STAKE_TOKEN_ID) {
                tokenSymbolView.setTonAsset(false)
            } else {
                tokenSymbolView.setAsset(asset, false)
            }
            amountEditText.amountTextWatcher.decimals = it.decimals
            amountEditText.amountTextWatcher.afterTextChanged(amountEditText.text)
        } ?: run {
            amountEditText.amountTextWatcher.decimals = null
            amountEditText.text?.clear()
        }

        // TODO remove in
    }

    fun setShowingBaseCurrency(isShowingBaseCurrency: Boolean) {
        tokenSymbolView.setBaseCurrIndicatorEnabled(isShowingBaseCurrency)
    }

    fun setAssetAsBaseCurrency(baseCurrencyDecimal: Int, text: CharSequence) {
        amountEditText.amountTextWatcher.decimals = baseCurrencyDecimal
        amountEditText.setText(text)
        // TODO add in
    }

    override fun updateTheme() {
        amountTitleLabel.setTextColor(WColor.PrimaryText.color)
        equivalentAmountLabel.setTextColor(WColor.SecondaryText.color)
        switchCurrencyIcon.setImageDrawable(
            context.getDrawableCompat(R.drawable.ic_switch_24)?.apply {
                setTint(WColor.SecondaryText.color)
            }
        )
    }
}
