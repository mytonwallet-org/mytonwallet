package io.mywallet.uihome.home.views.header.seasonal

import android.content.Context
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.stores.ConfigStore

class SeasonalOverlayView(context: Context) : FrameLayout(context) {

    var isTestViewIdEnabled = false
        set(value) {
            field = value
            updateTestViewId()
        }

    init {
        clipChildren = false
    }

    fun updateSeasonalTheme() {
        removeAllViews()

        if (WGlobalStorage.getIsSeasonalThemingDisabled()) {
            visibility = GONE
            return
        }

        val theme = ConfigStore.getEffectiveSeasonalTheme()
        if (theme == null) {
            visibility = GONE
            return
        }

        visibility = VISIBLE
        when (theme) {
            ConfigStore.SeasonalTheme.NEW_YEAR -> {
                addView(
                    NewYearGarlandView(context),
                    LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                        gravity = Gravity.TOP
                    }
                )
            }

            ConfigStore.SeasonalTheme.VALENTINE -> {
                addView(
                    ValentineDecorationView(context),
                    LayoutParams(70.dp, 48.dp).apply {
                        gravity = Gravity.TOP or Gravity.START
                        topMargin = 5.dp
                        leftMargin = 2.dp
                    }
                )
            }
        }
        updateTestViewId()
    }

    private fun updateTestViewId() {
        val decoration = getChildAt(0) ?: return
        decoration.id = when {
            !isTestViewIdEnabled -> NO_ID
            decoration is NewYearGarlandView -> UIComponentsR.id.home_card_seasonal_new_year
            decoration is ValentineDecorationView -> UIComponentsR.id.home_card_seasonal_valentine
            else -> NO_ID
        }
    }
}
