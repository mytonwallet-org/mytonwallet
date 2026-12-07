package io.mywallet.app_air.uiwidgets.configurations.priceWidget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View.generateViewId
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.constraintlayout.widget.ConstraintLayout.LayoutParams.MATCH_CONSTRAINT
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.commonViews.KeyValueRowView
import io.mywallet.app_air.uicomponents.commonViews.ReversedCornerViewUpsideDown
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.viewControllers.selector.TokenSelectorVC
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WEditableItemView
import io.mywallet.app_air.uicomponents.widgets.WScrollView
import io.mywallet.app_air.uicomponents.widgets.WTokenSymbolIconView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.lockView
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup.BackgroundStyle
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uicomponents.widgets.setOnMenuClickListener
import io.mywallet.app_air.uicomponents.widgets.unlockView
import io.mywallet.app_air.uiwidgets.configurations.WidgetConfigurationVC
import io.mywallet.app_air.uiwidgets.configurations.views.WidgetPreviewView
import io.mywallet.app_air.walletbasecontext.WBaseStorage
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.models.MBaseCurrency
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.MHistoryTimePeriod
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.TRON_TOKEN_ID
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.stores.TokenStore
import io.mywallet.app_air.walletsdk.methods.SDKApiMethod
import io.mywallet.app_air.widgets.utils.ImageUtils
import java.lang.ref.WeakReference
import kotlin.math.roundToInt
import org.mytonwallet.app_air.widgets.priceWidget.PriceWidget
import org.mytonwallet.app_air.widgets.priceWidget.PriceWidget.Config

class PriceWidgetConfigurationVC(
    context: Context,
    override val appWidgetId: Int,
    override val onResult: (ok: Boolean) -> Unit
) : WidgetConfigurationVC(context),
    WalletCore.EventObserver {
    @Suppress("PropertyName")
    override val TAG = "PriceWidgetConfiguration"

    private val periodViewRowRipple =
        WRippleDrawable.create(0f, 0f, ViewConstants.BLOCK_RADIUS.dp, ViewConstants.BLOCK_RADIUS.dp)

    override val shouldDisplayBottomBar = false

    private val previewView = WidgetPreviewView(context)

    var selectedToken = TokenStore.getToken(TONCOIN_TOKEN_ID)
    private val tokenView = object : WTokenSymbolIconView(context) {
        override fun updateTheme() {
            super.updateTheme()
            shapeDrawable.paint.color = WColor.TrinaryBackground.color
        }
    }.apply {
        id = generateViewId()
        drawable = context.getDrawableCompat(io.mywallet.app_air.icons.R.drawable.ic_arrows_18)
        defaultSymbol = LocaleController.getString("Loading...")
        setAsset(selectedToken)
    }
    private val tokenRow =
        KeyValueRowView(
            context,
            LocaleController.getString("Token"),
            "",
            KeyValueRowView.Mode.PRIMARY,
            isLast = false
        ).apply {
            setValueView(tokenView)
            setOnClickListener {
                openTokenSelector()
            }
        }

    var selectedPeriod = MHistoryTimePeriod.DAY
    private val periodView = WEditableItemView(context).apply {
        id = generateViewId()
        drawable = context.getDrawableCompat(io.mywallet.app_air.icons.R.drawable.ic_arrows_18)
        setText(selectedPeriod.localizedLong)
    }
    private val periodViewRow =
        KeyValueRowView(
            context,
            LocaleController.getString("Chart Period"),
            "",
            KeyValueRowView.Mode.PRIMARY,
            isLast = true
        ).apply {
            setValueView(periodView)
            setOnMenuClickListener {
                if (continueButton.isLoading) {
                    return@setOnMenuClickListener
                }
                WMenuPopup.present(
                    periodView,
                    MHistoryTimePeriod.allPeriods.map {
                        WMenuPopup.Item(
                            null,
                            it.localizedLong,
                            false
                        ) {
                            selectedPeriod = it
                            periodView.setText(it.localizedLong)
                            updateWidgetPreview()
                        }
                    },
                    popupWidth = WRAP_CONTENT,
                    positioning = WMenuPopup.Positioning.BELOW,
                    windowBackgroundStyle = BackgroundStyle.Cutout.fromView(
                        periodView,
                        roundRadius = 18f.dp
                    )
                )
            }
        }

    val continueButton = WButton(context, WButton.Type.PRIMARY).apply {
        text = LocaleController.getString("Continue")
        setOnClickListener {
            lockView()
            isLoading = true
            val config = Config(
                selectedToken?.toDictionary()?.apply {
                    if (selectedToken?.tokenId == TRON_TOKEN_ID) {
                        put("color", "#FF3B30")
                    }
                },
                selectedPeriod
            )
            val baseCurrency = (WBaseStorage.getBaseCurrency() ?: MBaseCurrency.USD).currencyCode
            SDKApiMethod.Token.PriceChart(
                config.assetId ?: PriceWidget.DEFAULT_TOKEN_ASSET_ID,
                selectedPeriod.value,
                baseCurrency
            )
                .call(object : SDKApiMethod.ApiCallback<Array<Array<Double>>> {
                    override fun onSuccess(result: Array<Array<Double>>) {
                        config.apply {
                            cachedChart = result.toList()
                            cachedChartDt = System.currentTimeMillis()
                            cachedChartCurrency = baseCurrency
                        }
                        WBaseStorage.setWidgetConfigurations(
                            appWidgetId,
                            config.toJson()
                        )
                        val appWidgetManager = AppWidgetManager.getInstance(context)
                        PriceWidget().onUpdate(
                            context,
                            appWidgetManager,
                            intArrayOf(appWidgetId)
                        )
                        onResult(true)
                    }

                    override fun onError(error: Throwable) {
                        unlockView()
                        isLoading = false
                        showError(MBridgeError.Type.UNKNOWN)
                    }
                })
        }
    }

    private val scrollingContentView: WView by lazy {
        val v = WView(context)
        v.addView(previewView, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
        v.addView(tokenRow, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
        v.addView(periodViewRow, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
        v.setConstraints {
            toTop(previewView)
            toCenterX(previewView)
            topToBottom(tokenRow, previewView, 16f)
            toCenterX(tokenRow)
            topToBottom(periodViewRow, tokenRow)
            toCenterX(periodViewRow)
            toBottom(periodViewRow)
        }
        v
    }

    private val scrollView: WScrollView by lazy {
        WScrollView(WeakReference(this)).apply {
            clipToPadding = false
            addView(scrollingContentView, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            onScrollChange = { updateBlurViews(scrollView = this) }
        }
    }

    private val bottomReversedCornerViewUpsideDown: ReversedCornerViewUpsideDown by lazy {
        ReversedCornerViewUpsideDown(context, scrollView).apply {
            if (ignoreSideGuttering) {
                setHorizontalPadding(0f)
            }
        }
    }

    override fun setupViews() {
        super.setupViews()

        title = LocaleController.getString("Customize Widget")
        setupNavBar(true)
        navigationBar?.titleLabel?.setStyle(20f, WFont.Medium)
        navigationBar?.setTitleGravity(Gravity.CENTER)

        view.apply {
            addView(
                scrollView,
                ConstraintLayout.LayoutParams(0, 0).apply {
                    matchConstraintMaxWidth = WWindow.WIDE_LAYOUT_INNER_WIDTH_DP.dp
                }
            )
            addView(
                bottomReversedCornerViewUpsideDown,
                ConstraintLayout.LayoutParams(MATCH_PARENT, MATCH_CONSTRAINT)
            )
            addView(
                continueButton,
                ConstraintLayout.LayoutParams(0, WRAP_CONTENT).apply {
                    matchConstraintMaxWidth = WWindow.WIDE_LAYOUT_INNER_WIDTH_DP.dp
                }
            )

            setConstraints {
                toTop(scrollView)
                toCenterX(scrollView)
                toBottom(scrollView)
                toCenterX(continueButton, 20f)
                toBottomPx(
                    continueButton,
                    navigationController?.getSystemBars()?.bottom ?: 0
                )
                topToTop(
                    bottomReversedCornerViewUpsideDown,
                    continueButton,
                    -ViewConstants.GAP - ViewConstants.BLOCK_RADIUS
                )
                toBottom(bottomReversedCornerViewUpsideDown)
            }
        }

        if (TokenStore.tokens.isEmpty()) {
            WalletCore.registerObserver(this)
        }

        updateWidgetPreview()
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        previewView.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.TOOLBAR_RADIUS.dp,
            ViewConstants.BLOCK_RADIUS.dp
        )
        tokenRow.setTopRadius(ViewConstants.BLOCK_RADIUS.dp)
        tokenRow.setBackgroundColor(WColor.Background.color)
        periodViewRow.background = periodViewRowRipple
        periodViewRowRipple.backgroundColor = WColor.Background.color
        periodViewRowRipple.rippleColor = WColor.SecondaryBackground.color
    }

    override fun insetsUpdated() {
        super.insetsUpdated()

        scrollView.setPaddingLocalized(
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset,
            (navigationController?.getSystemBars()?.top ?: 0) + WNavigationBar.DEFAULT_HEIGHT.dp,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            16.dp +
                ViewConstants.BLOCK_RADIUS.dp.roundToInt() +
                continueButton.buttonHeight +
                (navigationController?.getSystemBars()?.bottom ?: 0)
        )
        view.setConstraints {
            toStartPx(continueButton, 20.dp + systemBarStartInset)
            toEndPx(continueButton, 20.dp + systemBarEndInset)
            toBottomPx(
                continueButton,
                16.dp + (navigationController?.getSystemBars()?.bottom ?: 0)
            )
        }
    }

    var openSelectorsOnTokenReceive = false
    private fun openTokenSelector() {
        if (continueButton.isLoading || isDisappeared) {
            return
        }
        if (TokenStore.tokens.isEmpty()) {
            openSelectorsOnTokenReceive = true
            return
        }
        push(
            TokenSelectorVC(
                context,
                LocaleController.getString("Select Token"),
                TokenStore.tokens.values.toList(),
                showMyAssets = false,
                showChain = false,
                showBalance = false
            ).apply {
                setOnAssetSelectListener { asset ->
                    selectedToken = TokenStore.getToken(asset.tokenId)
                    tokenView.setAsset(asset)
                    updateWidgetPreview()
                }
            }
        )
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.TokensChanged -> {
                if (openSelectorsOnTokenReceive) {
                    openTokenSelector()
                }
                if (selectedToken == null) {
                    selectedToken = TokenStore.getToken(TONCOIN_TOKEN_ID)
                    tokenView.setAsset(selectedToken)
                }
            }

            else -> {}
        }
    }

    private fun updateWidgetPreview() {
        previewView.setWidget(null)
        val token = selectedToken?.tokenId
        val config = Config(
            selectedToken?.toDictionary()?.apply {
                if (selectedToken?.tokenId == TRON_TOKEN_ID) {
                    put("color", "#FF3B30")
                }
            },
            selectedPeriod,
            appWidgetMinWidth = WidgetPreviewView.WIDTH,
            appWidgetMinHeight = WidgetPreviewView.HEIGHT,
            appWidgetMaxWidth = WidgetPreviewView.WIDTH,
            appWidgetMaxHeight = WidgetPreviewView.HEIGHT
        )
        val baseCurrency = (WBaseStorage.getBaseCurrency() ?: MBaseCurrency.USD).currencyCode
        SDKApiMethod.Token.PriceChart(
            config.assetId ?: PriceWidget.DEFAULT_TOKEN_ASSET_ID,
            selectedPeriod.value,
            baseCurrency
        )
            .call(object : SDKApiMethod.ApiCallback<Array<Array<Double>>> {
                override fun onSuccess(result: Array<Array<Double>>) {
                    ImageUtils.loadBitmapFromUrl(
                        context,
                        config.token?.optString("image", ""),
                        onBitmapReady = { image ->
                            Handler(Looper.getMainLooper()).post {
                                if (config.period != selectedPeriod ||
                                    token != selectedToken?.tokenId
                                ) {
                                    return@post
                                }
                                config.apply {
                                    cachedChart = result.toList()
                                    cachedChartDt = System.currentTimeMillis()
                                    cachedChartCurrency = baseCurrency
                                }
                                previewView.setWidget(
                                    PriceWidget().generateRemoteViews(
                                        context,
                                        config,
                                        WidgetPreviewView.WIDTH,
                                        WidgetPreviewView.HEIGHT,
                                        null,
                                        null
                                    )
                                )
                            }
                        }
                    )
                }

                override fun onError(error: Throwable) {
                }
            })
    }
}
