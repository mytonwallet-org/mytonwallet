package io.mywallet.app_air.uitransaction.viewControllers.transaction

import android.annotation.SuppressLint
import android.graphics.Color
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.AbsoluteSizeSpan
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.widget.Space
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.commonViews.IconView
import io.mywallet.app_air.uicomponents.diamond.WBlueDiamondView
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingDp
import io.mywallet.app_air.uicomponents.extensions.styleDots
import io.mywallet.app_air.uicomponents.extensions.unspecified
import io.mywallet.app_air.uicomponents.helpers.AddressPopupHelpers
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.helpers.spans.ExtraHitLinkMovementMethod
import io.mywallet.app_air.uicomponents.helpers.spans.WForegroundColorSpan
import io.mywallet.app_air.uicomponents.helpers.spans.WTypefaceSpan
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.uicomponents.image.Content
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.sensitiveDataContainer.WSensitiveDataContainer
import io.mywallet.app_air.uitransaction.viewControllers.transaction.views.LabelAndIconView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletbasecontext.utils.doubleAbsRepresentation
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiTransactionStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.StakingStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import java.math.RoundingMode

@SuppressLint("ViewConstructor")
class TransactionHeaderView(
    val viewController: WeakReference<WViewController>,
    var transaction: MApiTransaction,
    private val onTokenClick: ((String) -> Unit)? = null
) : WView(
    viewController.get()!!.context,
    LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)
),
    WThemedView {
    private val sizeSpan = RelativeSizeSpan(28f / 36f)
    private val colorSpan = WForegroundColorSpan()
    private val isGramTransfer: Boolean
        get() = ApplicationContextHolder.isGramApp &&
            (transaction as? MApiTransaction.Transaction)?.let {
                it.tokenId == TONCOIN_TOKEN_ID &&
                    it.type == null &&
                    it.nft == null &&
                    it.reserveKeyRegistration == null &&
                    !it.isScam &&
                    it.status != ApiTransactionStatus.FAILED
            } == true

    private val tokenIconView = IconView(context, 80.dp, chainSize = 26.dp)
    private var diamondView: WBlueDiamondView? = null
    private val iconContainer = WView(context).apply {
        clipChildren = false
        addView(tokenIconView, LayoutParams(82.dp, 82.dp))
        setConstraints { allEdges(tokenIconView) }
    }

    private val amountView = LabelAndIconView(context).apply {
        lbl.id = UIComponentsR.id.transaction_amount
    }
    private val amountContainerView = WSensitiveDataContainer(
        amountView,
        WSensitiveDataContainer.MaskConfig(
            16,
            4,
            Gravity.CENTER,
            protectContentLayoutSize = false,
            hero = WSensitiveDataContainer.HeroConfig(132f, 33f)
        )
    ).apply {
        textAlignment = TEXT_ALIGNMENT_CENTER
        amountView.lbl.apply {
            typeface = WFont.Balance.typeface
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 36f)
        }
        layoutParams = LayoutParams(0, amountView.lbl.lineHeight)
    }

    private var peerAddress: String? = null
    private var peerBlockchain: MBlockchain? = null

    private val addressLabel = WLabel(context).apply {
        id = UIComponentsR.id.transaction_address
        setStyle(adaptiveFontSize())
        setLineHeight(24f)
        setPaddingDp(8, 4, 8, 4)
        foreground = WRippleDrawable.create(12f.dp).apply {
            rippleColor = WColor.SubtitleText.color.colorWithAlpha(25)
        }
        setOnLongClickListener {
            val address = peerAddress ?: return@setOnLongClickListener false
            val blockchain = peerBlockchain ?: return@setOnLongClickListener false
            AddressPopupHelpers.copyAddress(context, address, blockchain)
            true
        }
    }

    private val addressSpace = Space(context).apply {
        id = generateViewId()
    }

    override fun setupViews() {
        super.setupViews()
        reloadData()

        addressLabel.measure(0.unspecified, 0.unspecified)
        val addressLabelTranslation = addressLabel.measuredHeight
        addressLabel.translationY = addressLabelTranslation.toFloat()
        val iconSize = if (isGramTransfer) 120.dp else 82.dp
        addView(iconContainer, LayoutParams(iconSize, iconSize))
        addView(amountContainerView)
        addView(addressSpace, LayoutParams(LayoutParams.WRAP_CONTENT, addressLabelTranslation))
        addView(addressLabel)

        setConstraints {
            toTop(iconContainer)
            toCenterX(iconContainer)

            topToBottom(amountContainerView, iconContainer, if (isGramTransfer) -8f else 20f)
            toCenterX(amountContainerView, 8f)

            bottomToTop(addressLabel, addressSpace)
            topToBottom(addressSpace, amountContainerView, 2f)
            toBottom(addressSpace)
            toCenterX(addressLabel)
        }

        if (onTokenClick != null) {
            amountView.isClickable = true
            amountView.isFocusable = true
            @SuppressLint("ClickableViewAccessibility")
            amountView.setOnTouchListener { v, event ->
                when (event.action) {
                    MotionEvent.ACTION_DOWN -> {
                        v.alpha = 0.6f
                    }

                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        v.alpha = 1f
                        if (event.action == MotionEvent.ACTION_UP) {
                            val tx = transaction
                            if (tx is MApiTransaction.Transaction) {
                                onTokenClick.invoke(tx.tokenId)
                            }
                        }
                    }
                }
                true
            }
        }

        updateTheme()
    }

    fun reloadData() {
        val transaction = transaction
        if (transaction !is MApiTransaction.Transaction) throw Exception()
        val activeAccount = AccountStore.activeAccount ?: return
        val token = TokenStore.getToken(transaction.tokenId)
        iconContainer.updateLayoutParams {
            width = if (isGramTransfer) 120.dp else 82.dp
            height =
                width
        }
        if (amountContainerView.parent != null) {
            setConstraints {
                topToBottom(amountContainerView, iconContainer, if (isGramTransfer) -8f else 20f)
            }
        }
        if (isGramTransfer && diamondView == null) {
            diamondView = WBlueDiamondView(context, DIAMOND_MAX_GROW).also {
                val canvasSize = (120 * DIAMOND_MAX_GROW).dp.toInt()
                iconContainer.addView(it, 0, LayoutParams(canvasSize, canvasSize))
                iconContainer.setConstraints { allEdges(it) }
            }
        }
        diamondView?.isVisible = isGramTransfer
        amountContainerView.isVisible = !transaction.hidesAmount
        if (token != null) {
            tokenIconView.config(transaction, hideMainIcon = isGramTransfer)
            val amountDouble = transaction.amount.doubleAbsRepresentation(token.decimals)
            val amount = if (transaction.type == ApiTransactionType.APPROVAL) {
                transaction.formatApprovalAmount() ?: ""
            } else {
                transaction.amount.toString(
                    decimals = token.decimals,
                    currency = token.symbol,
                    currencyDecimals = transaction.amount.balanceDecimalsCount(token),
                    showPositiveSign = true,
                    forceCurrencyToRight = true,
                    rounding = RoundingMode.DOWN
                )
            }
            amountView.configure(
                amount.let {
                    val ssb = SpannableStringBuilder(it)
                    CoinUtils.setSpanToFractionalPart(ssb, sizeSpan)
                    if (amountDouble >= 10) {
                        CoinUtils.setSpanToFractionalPart(ssb, colorSpan)
                    }
                    ssb
                },
                if (isGramTransfer) {
                    null
                } else {
                    Content.of(token, showChain = AccountStore.activeAccount?.isMultichain == true)
                }
            )
        } else {
            tokenIconView.setImageDrawable(null)
        }

        if (transaction.reserveKeyRegistration != null) {
            addressLabel.text = reserveKeyNote(transaction)
            addressLabel.gravity = Gravity.CENTER
            addressLabel.setPaddingDp(24, 16, 24, 4)
        } else if (transaction.shouldShowTransactionAddress) {
            val fullAddress =
                if (transaction.isIncoming) transaction.fromAddress else transaction.toAddress
            peerAddress = fullAddress
            peerBlockchain = TokenStore.getToken(transaction.tokenId)?.mBlockchain

            val addressToShow = transaction.addressToShow(6, 6)
            val addressText = addressToShow?.first ?: ""
            val spannedString: SpannableStringBuilder
            if (transaction.isIncoming) {
                val receivedFromString = if (transaction.type == ApiTransactionType.APPROVAL) {
                    "${LocaleController.getString("Owner")} "
                } else {
                    "${LocaleController.getString("Received from")} "
                }
                val text = receivedFromString + addressText
                spannedString = SpannableStringBuilder()
                spannedString.append(text)
                AddressPopupHelpers.configSpannableAddress(
                    viewController = viewController,
                    title = if (addressToShow?.second == true) addressText else null,
                    spannedString = spannedString,
                    startIndex = text.length - addressText.length,
                    length = addressText.length,
                    network = activeAccount.network,
                    blockchain = TokenStore.getToken(transaction.tokenId)?.mBlockchain,
                    address = transaction.peerAddress,
                    popupXOffset = 0,
                    centerHorizontally = true,
                    showTemporaryViewOption = true
                )
            } else {
                val sentToString = if (transaction.type == ApiTransactionType.APPROVAL) {
                    "${LocaleController.getString("Spender")} "
                } else {
                    "${LocaleController.getString("Sent to")} "
                }
                val text = sentToString + addressText
                spannedString = SpannableStringBuilder()
                spannedString.append(text)
                AddressPopupHelpers.configSpannableAddress(
                    viewController = viewController,
                    title = if (addressToShow?.second == true) addressText else null,
                    spannedString = spannedString,
                    startIndex = text.length - addressText.length,
                    length = addressText.length,
                    network = activeAccount.network,
                    blockchain = TokenStore.getToken(transaction.tokenId)?.mBlockchain,
                    address = transaction.peerAddress,
                    popupXOffset = 0,
                    centerHorizontally = true,
                    showTemporaryViewOption = true
                )
            }
            spannedString.setSpan(
                colorSpan,
                spannedString.length - addressText.length - 1,
                spannedString.length,
                Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            spannedString.setSpan(
                WTypefaceSpan(WFont.Regular.typeface),
                spannedString.length - addressText.length - 1,
                spannedString.length,
                Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            if (addressToShow?.second == false) {
                spannedString.styleDots()
            }
            addressLabel.text = spannedString
            addressLabel.movementMethod =
                ExtraHitLinkMovementMethod(addressLabel.paddingLeft, addressLabel.paddingTop)
            addressLabel.highlightColor = Color.TRANSPARENT
        } else if (transaction.shouldShowTransactionAnnualYield) {
            val stakingState =
                AccountStore.activeAccountId?.let {
                    StakingStore.getStakingState(it)
                }?.states?.firstOrNull {
                    it?.tokenId == transaction.tokenId
                }
            stakingState?.let { stakingState ->
                val builder = SpannableStringBuilder()
                builder.append(LocaleController.getString("at"))
                builder.append(" ")
                val yieldStart = builder.length
                builder.append(
                    stakingState.yieldType.toString() + " " + stakingState.annualYield + "%"
                )
                builder.setSpan(
                    ForegroundColorSpan(WColor.SecondaryText.color),
                    0,
                    builder.length,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                )
                builder.setSpan(
                    WTypefaceSpan(WFont.Medium.typeface, WColor.PrimaryDarkText.color),
                    yieldStart,
                    builder.length,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                )
                builder.setSpan(
                    AbsoluteSizeSpan(16, true),
                    0,
                    builder.length,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                )
                addressLabel.text = builder
            }
        }

        val hasTextUnderIcon = !transaction.hidesAmount || !addressLabel.text.isNullOrEmpty()
        addressLabel.isVisible = hasTextUnderIcon
        addressSpace.isVisible = hasTextUnderIcon
    }

    // The record moves no money, so the sheet says what it did in place of an amount
    private fun reserveKeyNote(transaction: MApiTransaction.Transaction): CharSequence {
        val title = LocaleController.getString(
            when {
                transaction.isPendingForUser() -> "\$qp_pending"
                transaction.status == ApiTransactionStatus.FAILED -> "\$qp_history_not_added"
                else -> "\$qp_history_added"
            }
        )
        return SpannableStringBuilder(title).apply {
            setSpan(
                WTypefaceSpan(WFont.Medium.typeface),
                0,
                length,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            setSpan(AbsoluteSizeSpan(22, true), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            // A failed transfer may still have cost a fee
            if (transaction.status == ApiTransactionStatus.FAILED) return@apply
            append("\n")
            val noteStart = length
            append(LocaleController.getString("\$qp_fact_same"))
            setSpan(
                ForegroundColorSpan(WColor.SecondaryText.color),
                noteStart,
                length,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
        }
    }

    override fun updateTheme() {
        diamondView?.updatePlayback()
        colorSpan.color = WColor.SecondaryText.color
        amountView.lbl.setTextColor(WColor.PrimaryText.color)
        addressLabel.setTextColor(WColor.PrimaryText.color)
        reloadData()
    }

    private companion object {
        const val DIAMOND_MAX_GROW = 1.5f
    }
}
