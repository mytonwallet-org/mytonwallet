package io.mywallet.app_air.uicomponents.commonViews

import android.annotation.SuppressLint
import android.content.Context
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import androidx.appcompat.widget.AppCompatImageView
import io.mywallet.app_air.icons.R as Icons
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat

private const val ARTICLE_HOST = "https://mywallet.io"
private const val ARTICLE_SLUG = "quantum-protection-backup-keys-for-ton-wallets"
private const val ARTICLE_FALLBACK_LANGUAGE = "en"

// The article is written in these languages; the rest read it in English
private val ARTICLE_LANGUAGES = setOf("en", "ru")
private const val LINK_MIN_HEIGHT = 44
private const val LINK_TEXT_SIZE = 16f
private const val ARROW_SIZE = 16

fun quantumProtectionArticleUrl(): String {
    val langCode = LocaleController.activeLanguage.langCode
    val language = if (langCode in ARTICLE_LANGUAGES) langCode else ARTICLE_FALLBACK_LANGUAGE
    return "$ARTICLE_HOST/$language/blog/$ARTICLE_SLUG/"
}

/** The link to the article about Quantum Readiness, as its screen and its record in Activity show it */
@SuppressLint("ViewConstructor")
class QuantumProtectionArticleLink(context: Context, onOpen: () -> Unit) :
    LinearLayout(context),
    WThemedView {

    private val label = WLabel(context).apply {
        text = LocaleController.getString("\$qp_blog")
        setStyle(LINK_TEXT_SIZE, WFont.Regular)
    }

    private val arrow = AppCompatImageView(context).apply {
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    init {
        id = generateViewId()
        orientation = HORIZONTAL
        gravity = Gravity.CENTER
        minimumHeight = LINK_MIN_HEIGHT.dp
        setPadding(12.dp, 0, 12.dp, 0)
        addView(label)
        addView(
            arrow,
            LayoutParams(ARROW_SIZE.dp, ARROW_SIZE.dp).apply { marginStart = 4.dp }
        )
        setOnClickListener { onOpen() }
        updateTheme()
    }

    override fun updateTheme() {
        background = WRippleDrawable.create(12f.dp).apply {
            rippleColor = WColor.TintRipple.color
        }
        label.setTextColor(WColor.Tint.color)
        arrow.setImageDrawable(
            context.getDrawableCompat(Icons.drawable.ic_act_sent)?.mutate()?.apply {
                setTint(WColor.Tint.color)
            }
        )
    }
}
