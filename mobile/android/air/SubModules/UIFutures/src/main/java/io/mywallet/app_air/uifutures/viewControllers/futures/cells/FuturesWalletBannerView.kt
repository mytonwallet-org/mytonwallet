package io.mywallet.app_air.uifutures.viewControllers.futures.cells

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uifutures.R
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.FuturesWalletRestriction
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import kotlin.math.ceil

@SuppressLint("ViewConstructor")
internal class FuturesWalletBannerView(context: Context, onSwitch: () -> Unit) :
    LinearLayout(context),
    WThemedView {

    private var displayedRestriction: FuturesWalletRestriction? = null

    private val icon = ImageView(context).apply {
        setImageResource(R.drawable.ic_futures_wallet_switch)
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    private val titleLabel = WLabel(context).apply {
        setStyle(16f, WFont.Medium)
    }

    private val messageLabel = WLabel(context).apply {
        setStyle(14f)
        translationY = -2f.dp
    }

    private val switchButton = WButton(context).apply {
        type = WButton.Type.Secondary(backgroundBaseColor = WColor.Background)
        text = LocaleController.getString("\$perps_wallet_switch")
        buttonHeight = 28.dp
        setOnClickListener { onSwitch() }
    }

    init {
        id = View.generateViewId()
        layoutDirection = if (LocaleController.isRTL) LAYOUT_DIRECTION_RTL else LAYOUT_DIRECTION_LTR
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        isBaselineAligned = false
        setPaddingRelative(12.dp, 14.dp, 14.dp, 14.dp)

        val iconBackground = FrameLayout(context).apply {
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                intArrayOf(0xFFADB2BE.toInt(), 0xFF83878F.toInt())
            ).apply { shape = GradientDrawable.OVAL }
            addView(icon, FrameLayout.LayoutParams(22.dp, 22.dp, Gravity.CENTER))
        }
        addView(iconBackground, LayoutParams(44.dp, 44.dp))

        val labels = LinearLayout(context).apply {
            orientation = VERTICAL
            addView(titleLabel, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(
                messageLabel,
                LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = 4.dp }
            )
        }
        addView(
            labels,
            LayoutParams(0, WRAP_CONTENT, 1f).apply { marginStart = 10.dp }
        )
        val buttonWidth =
            ceil(switchButton.measureText(switchButton.text.toString())).toInt() + 24.dp
        addView(
            switchButton,
            LayoutParams(buttonWidth, WRAP_CONTENT).apply { marginStart = 8.dp }
        )
        updateTheme()
    }

    fun configure(restriction: FuturesWalletRestriction) {
        if (displayedRestriction == restriction) return
        displayedRestriction = restriction
        titleLabel.text = LocaleController.getString(restriction.titleKey)
        messageLabel.text = LocaleController.getString(restriction.messageKey)
    }

    override fun updateTheme() {
        background = GradientDrawable().apply {
            setColor(WColor.Background.color)
            cornerRadius = ViewConstants.BLOCK_RADIUS.dp
        }
        titleLabel.setTextColor(WColor.PrimaryText.color)
        messageLabel.setTextColor(WColor.SecondaryText.color)
        switchButton.updateTheme()
    }
}

@SuppressLint("ViewConstructor")
internal class FuturesWalletBannerCell(context: Context, onSwitch: () -> Unit) :
    WCell(context, RecyclerView.LayoutParams(MATCH_PARENT, WRAP_CONTENT)),
    WThemedView {

    private val banner = FuturesWalletBannerView(context, onSwitch)

    init {
        addView(banner, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        setConstraints { allEdges(banner) }
    }

    fun configure(restriction: FuturesWalletRestriction) {
        setCardPadding(ViewConstants.GAP.dp)
        banner.configure(restriction)
    }

    override fun updateTheme() = banner.updateTheme()
}
