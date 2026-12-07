package io.mywallet.app_air.uifutures.viewControllers.futuresPosition.cells

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uifutures.R
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.setCardPadding
import io.mywallet.app_air.walletbasecontext.R as BaseR
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha

@SuppressLint("ViewConstructor")
internal class FuturesMarketOnboardingCell(context: Context, onOpen: () -> Unit) :
    WCell(context, RecyclerView.LayoutParams(MATCH_PARENT, WRAP_CONTENT)),
    WThemedView {

    private val title = WLabel(context).apply {
        setStyle(17f, WFont.Bold)
        includeFontPadding = false
        text = LocaleController.getStringWithKeyValues(
            "PerpsOnboardingTitle",
            listOf("%app_name%" to context.getString(BaseR.string.app_locale_name_key))
        ).replace('\n', ' ')
    }
    private val subtitle = WLabel(context).apply {
        setStyle(15f)
        includeFontPadding = false
        text = LocaleController.getString("PerpsOnboardingOpen")
    }
    private val border = GradientDrawable().apply {
        cornerRadius = 26f.dp
        setColor(Color.TRANSPARENT)
        setStroke(1.dp, 0x3373A0D7)
    }
    private val ripple = WRippleDrawable.create(border, 26f.dp)

    private val card = FrameLayout(context).apply {
        id = generateViewId()
        minimumHeight = 76.dp
        foreground = ripple
        contentDescription = "${title.text}\n${subtitle.text}"
        setOnClickListener { onOpen() }
        addView(
            ImageView(context).apply {
                scaleType = ImageView.ScaleType.FIT_XY
                setImageResource(R.drawable.futures_market_onboarding_artwork)
                drawable?.mutate()?.isAutoMirrored = true
            },
            FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)
        )
        addView(
            LinearLayout(context).apply {
                gravity = Gravity.CENTER_VERTICAL
                importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                setPaddingRelative(12.dp, 12.dp, 16.dp, 12.dp)
                addView(
                    ImageView(context).apply {
                        scaleType = ImageView.ScaleType.FIT_CENTER
                        setImageResource(R.drawable.futures_onboarding_illustration)
                    },
                    LinearLayout.LayoutParams(62.dp, 36.dp)
                )
                addView(
                    LinearLayout(context).apply {
                        orientation = LinearLayout.VERTICAL
                        addView(title, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
                        addView(
                            subtitle,
                            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                                topMargin = 4.dp
                            }
                        )
                    },
                    LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f).apply { marginStart = 12.dp }
                )
            },
            FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, Gravity.CENTER_VERTICAL)
        )
    }

    init {
        addView(card, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        setConstraints { allEdges(card) }
        configure()
    }

    fun configure() {
        setCardPadding(0)
        updateTheme()
    }

    override fun updateTheme() {
        card.setBackgroundColor(WColor.Background.color, 26f.dp, clipToBounds = true)
        ripple.rippleColor = WColor.Tint.color.colorWithAlpha(31)
        title.setTextColor(WColor.PrimaryText.color)
        subtitle.setTextColor(WColor.PrimaryText.color.colorWithAlpha(230))
    }
}
