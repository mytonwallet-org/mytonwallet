package io.mywallet.uihome.wallets

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.ImageView
import androidx.constraintlayout.widget.ConstraintLayout.LayoutParams.MATCH_CONSTRAINT
import androidx.core.view.setPadding
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.uicomponents.widgets.AutoScaleContainerView
import io.mywallet.app_air.uicomponents.widgets.WImageView
import io.mywallet.app_air.uicomponents.widgets.WMultichainAddressLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.balance.WBalanceView
import io.mywallet.app_air.uicomponents.widgets.sensitiveDataContainer.SensitiveDataMaskView
import io.mywallet.app_air.uicomponents.widgets.sensitiveDataContainer.WSensitiveDataContainer
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletbasecontext.utils.toBigInteger
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.moshi.ApiNft
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.BalanceStore

@SuppressLint("ViewConstructor")
class MiniCardView(context: Context, private val containerWidth: Int) :
    WView(context),
    WThemedView {

    private var cardNft: ApiNft? = null

    private val imageView = WImageView(context, 12.dp).apply {
        scaleType = ImageView.ScaleType.CENTER_CROP
    }

    private val balanceView = WBalanceView(context).apply {
        currencySize = 16f
        primarySize = 18f
        decimalsSize = 13f
        typeface = WFont.Balance.typeface
    }

    private val balanceContainerView = WSensitiveDataContainer(
        AutoScaleContainerView(balanceView).apply {
            clipChildren = false
            clipToPadding = false
            minPadding = 12.dp
        },
        WSensitiveDataContainer.MaskConfig(
            6,
            2,
            Gravity.CENTER,
            skin = SensitiveDataMaskView.Skin.DARK_THEME,
            protectContentLayoutSize = false
        )
    ).apply {
        clipChildren = false
        clipToPadding = false
    }

    private val addressLabel: WMultichainAddressLabel by lazy {
        WMultichainAddressLabel(context).apply {
            setStyle(11f, WFont.Medium)
            gravity = Gravity.CENTER
            containerWidth = this@MiniCardView.containerWidth
        }
    }

    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.5f.dp
    }

    private val containerView by lazy {
        WView(context).apply {
            addView(imageView, LayoutParams(0, 0))
            addView(balanceContainerView, LayoutParams(0, MATCH_PARENT))
            addView(addressLabel, LayoutParams(MATCH_CONSTRAINT, WRAP_CONTENT))

            setConstraints {
                allEdges(imageView)
                toCenterX(balanceContainerView)
                toTop(balanceContainerView, -4f)
                toBottom(balanceContainerView, 4f)
                toCenterX(addressLabel, 2f)
                toBottom(addressLabel, 6f)
            }

            setBackgroundColor(Color.TRANSPARENT, 12f.dp, clipToBounds = true)
        }
    }

    override fun setupViews() {
        super.setupViews()

        addView(containerView, LayoutParams(MATCH_PARENT, MATCH_PARENT))
        updateTheme()
    }

    override fun updateTheme() {
        borderPaint.color = WColor.Tint.color
        cardNft?.let {
            val colors = cardNft?.metadata?.mwCardColors ?: return@let
            setLabelColors(colors.first, colors.second, drawGradient = true)
            return
        }
        setLabelColors(Color.WHITE, Color.WHITE.colorWithAlpha(191), drawGradient = false)
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)

        val cardWidth = w - 8.dp
        balanceContainerView.contentView.maxAllowedWidth = cardWidth
        balanceView.containerWidth = cardWidth
    }

    private var account: MAccount? = null
    fun configure(account: MAccount) {
        this.account = account
        updateCardImage()
        val balance = BalanceStore.totalBalanceInBaseCurrency(account.accountId)
        balanceView.animateText(
            WBalanceView.AnimateConfig(
                amount = balance?.toBigInteger(WalletCore.baseCurrency.decimalsCount),
                decimals = WalletCore.baseCurrency.decimalsCount,
                currency = WalletCore.baseCurrency.sign,
                animated = false,
                setInstantly = true,
                forceCurrencyToRight = LocaleController.isRTL
            )
        )
        setPadding(if (isActive()) 3.dp else 1.dp)
        addressLabel.setPadding(0, 0, 0, if (isActive()) 0 else 2.dp)
    }

    fun notifyBalanceChange() {
        val accountId = account?.accountId ?: return
        val baseCurrency = WalletCore.baseCurrency
        val balance = BalanceStore.totalBalanceInBaseCurrency(accountId)
        balanceView.animateText(
            WBalanceView.AnimateConfig(
                amount = balance?.toBigInteger(baseCurrency.decimalsCount),
                decimals = baseCurrency.decimalsCount,
                currency = baseCurrency.sign,
                animated = true,
                setInstantly = false,
                forceCurrencyToRight = LocaleController.isRTL
            )
        )
    }

    fun updateCardImage() {
        cardNft =
            account?.accountId?.let { activeAccountId ->
                WGlobalStorage.getCardBackgroundNft(activeAccountId)
                    ?.let { ApiNft.fromJson(it) }
            }
        updateTheme()

        if (cardNft == null) {
            val image = if (ApplicationContextHolder.isGramApp) {
                io.mywallet.app_air.uicomponents.R.drawable.img_card_gram_preview
            } else {
                io.mywallet.app_air.uicomponents.R.drawable.img_card
            }
            imageView.loadRes(image)
            return
        }
        imageView.hierarchy.setPlaceholderImage(
            context.getDrawableCompat(
                io.mywallet.app_air.uicomponents.R.drawable.img_card
            )
        )
        imageView.loadUrl(cardNft?.metadata?.cardImageUrl(false) ?: "")
    }

    private fun setLabelColors(primaryColor: Int, secondaryColor: Int, drawGradient: Boolean) {
        balanceView.updateColors(primaryColor, secondaryColor, drawGradient)
        addressLabel.setTextColor(primaryColor, secondaryColor, drawGradient)
        val style = when (account?.accountType) {
            MAccount.AccountType.VIEW -> WMultichainAddressLabel.miniCardWalletViewStyle

            MAccount.AccountType.HARDWARE -> WMultichainAddressLabel.miniCardWalletHardwareStyle

            else -> if (isActive()) {
                WMultichainAddressLabel.miniCardWalletSelectedStyle
            } else {
                WMultichainAddressLabel.miniCardWalletStyle
            }
        }
        addressLabel.displayAddresses(account, style)
    }

    override fun dispatchDraw(canvas: Canvas) {
        super.dispatchDraw(canvas)

        if (isActive()) drawSelectedBorder(canvas)
    }

    private fun drawSelectedBorder(canvas: Canvas) {
        val padding = 0f
        val halfStroke = borderPaint.strokeWidth / 2
        val left = padding + halfStroke
        val top = padding + halfStroke
        val right = width - padding - halfStroke
        val bottom = height - padding - halfStroke

        val cornerRadius = 13.5f.dp
        canvas.drawRoundRect(
            left,
            top,
            right,
            bottom,
            cornerRadius,
            cornerRadius,
            borderPaint
        )
    }

    private fun isActive(): Boolean = account?.accountId == AccountStore.activeAccountId
}
