package io.mywallet.uihome.home.cells

import android.annotation.SuppressLint
import android.content.Context
import android.text.TextUtils
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import androidx.appcompat.widget.AppCompatImageView
import io.mywallet.app_air.icons.R as IconsR
import io.mywallet.app_air.uicomponents.addons.UiAddon
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.stores.ConfigStore

@SuppressLint("ViewConstructor")
class HomeExploreCell(
    context: Context,
    private val onMarketTap: () -> Unit,
    private val onFuturesTap: () -> Unit,
    private val onAddonTap: (tabId: String) -> Unit,
    private val onAppsTap: () -> Unit
) : WCell(context, LayoutParams(MATCH_PARENT, cellHeight.dp)),
    WThemedView,
    WalletCore.EventObserver {

    companion object {
        private const val TITLE_HEIGHT = 40
        private const val ROW_HEIGHT = 60
        private val cellHeight get() = TITLE_HEIGHT +
            (
                2 + (if (ConfigStore.isFuturesEnabled) 1 else 0) +
                    UiAddon.all.mapNotNull { it.exploreRow }.count { isAddonShown(it.tabId) }
                ) * ROW_HEIGHT

        private fun isAddonShown(tabId: String) = UiAddon.tabFor(tabId)?.isEnabled?.invoke() == true
    }

    private val titleLabel = WLabel(context).apply {
        setStyle(14f, WFont.Medium)
        text = LocaleController.getString("Explore")
    }

    private val rows = listOf(
        Row(
            context,
            IconsR.drawable.ic_explore_market,
            LocaleController.getString("Market"),
            LocaleController.getString("\$perps_explore_market"),
            onMarketTap
        ),
        Row(
            context,
            IconsR.drawable.ic_explore_futures,
            LocaleController.getString("Futures"),
            LocaleController.getString("\$perps_explore_futures"),
            onFuturesTap,
            shouldShow = { ConfigStore.isFuturesEnabled }
        )
    ) + UiAddon.all.mapNotNull { it.exploreRow }.map { row ->
        Row(
            context,
            row.iconRes,
            LocaleController.getString(row.titleKey),
            LocaleController.getString(row.subtitleKey),
            { onAddonTap(row.tabId) },
            shouldShow = { isAddonShown(row.tabId) }
        )
    } + listOf(
        Row(
            context,
            IconsR.drawable.ic_explore_apps,
            LocaleController.getString("Apps"),
            LocaleController.getString("\$perps_explore_apps"),
            onAppsTap
        )
    )

    override fun setupViews() {
        super.setupViews()
        addView(titleLabel, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        rows.forEach { addView(it, LayoutParams(MATCH_PARENT, ROW_HEIGHT.dp)) }
        updateRows()
        updateTheme()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        WalletCore.registerObserver(this)
        updateRows()
    }

    override fun onDetachedFromWindow() {
        WalletCore.unregisterObserver(this)
        super.onDetachedFromWindow()
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        if (walletEvent == WalletEvent.FuturesAvailabilityChanged ||
            walletEvent == WalletEvent.AddonsChanged
        ) {
            updateRows()
        }
    }

    private fun updateRows() {
        rows.forEach { it.visibility = if (it.shouldShow()) VISIBLE else GONE }
        layoutParams?.let {
            if (it.height != cellHeight.dp) {
                it.height = cellHeight.dp
                layoutParams = it
            }
        }
        setConstraints {
            toTop(titleLabel, 16f)
            toStart(titleLabel, 20f)
            rows.filter { it.visibility == VISIBLE }.forEachIndexed { index, row ->
                toTop(row, (TITLE_HEIGHT + index * ROW_HEIGHT).toFloat())
                toCenterX(row)
            }
        }
    }

    private var appliedRadius: Float? = null
    private var appliedBackgroundColor: Int? = null

    override fun updateTheme() {
        val radius = ViewConstants.BLOCK_RADIUS.dp
        val backgroundColor = WColor.Background.color
        if (appliedRadius != radius || appliedBackgroundColor != backgroundColor) {
            appliedRadius = radius
            appliedBackgroundColor = backgroundColor
            setBackgroundColor(backgroundColor, radius, true)
        }
        titleLabel.setTextColor(WColor.Tint.color)
        rows.forEach { it.updateTheme() }
    }

    @SuppressLint("ViewConstructor")
    private class Row(
        context: Context,
        iconRes: Int,
        title: String,
        subtitle: String,
        onTap: () -> Unit,
        val shouldShow: () -> Boolean = { true }
    ) : WView(context),
        WThemedView {

        private val ripple = WRippleDrawable.create(0f)

        private val iconView = AppCompatImageView(context).apply {
            id = generateViewId()
            setImageResource(iconRes)
        }

        private val titleLabel = WLabel(context).apply {
            setStyle(adaptiveFontSize())
            setSingleLine()
            ellipsize = TextUtils.TruncateAt.END
            text = title
        }

        private val subtitleLabel = WLabel(context).apply {
            setStyle(14f)
            setSingleLine()
            ellipsize = TextUtils.TruncateAt.END
            text = subtitle
        }

        init {
            background = ripple
            addView(iconView, LayoutParams(28.dp, 28.dp))
            addView(titleLabel, LayoutParams(0, WRAP_CONTENT))
            addView(subtitleLabel, LayoutParams(0, WRAP_CONTENT))
            setConstraints {
                toStart(iconView, 18f)
                toCenterY(iconView)
                startToEnd(titleLabel, iconView, 18f)
                toEnd(titleLabel, 20f)
                startToEnd(subtitleLabel, iconView, 18f)
                toEnd(subtitleLabel, 20f)
                toTop(titleLabel, 9f)
                toBottom(subtitleLabel, 9f)
            }
            setOnClickListener { onTap() }
        }

        override fun updateTheme() {
            ripple.rippleColor = WColor.BackgroundRipple.color
            titleLabel.setTextColor(WColor.PrimaryText.color)
            subtitleLabel.setTextColor(WColor.SecondaryText.color)
        }
    }
}
