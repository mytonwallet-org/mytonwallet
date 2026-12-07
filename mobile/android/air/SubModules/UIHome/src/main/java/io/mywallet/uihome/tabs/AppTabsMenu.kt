package io.mywallet.uihome.tabs

import android.content.Context
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import androidx.appcompat.widget.AppCompatImageView
import androidx.core.view.children
import androidx.core.view.doOnAttach
import io.mywallet.app_air.icons.R as IconsR
import io.mywallet.app_air.uicomponents.addons.UiAddon
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.getLocationInWindow
import io.mywallet.app_air.uicomponents.helpers.AppTabsArranger
import io.mywallet.app_air.uicomponents.helpers.HapticType
import io.mywallet.app_air.uicomponents.helpers.Haptics
import io.mywallet.app_air.uicomponents.helpers.PopupHelpers
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopupView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.vec2i
import io.mywallet.app_air.walletbasecontext.utils.x
import io.mywallet.app_air.walletbasecontext.utils.y
import io.mywallet.app_air.walletcore.stores.ConfigStore

/**
 * The top bar's tabs as their menu arranges them, on home and in the appearance settings: a held row reorders the
 * tabs, and in the settings the eye on a row shows or hides its tab. The wallet and the market always show.
 */
object AppTabsMenu : AppTabsArranger {
    private class Content(
        val items: List<WMenuPopup.Item>,
        val onReorder: (fromPosition: Int, toPosition: Int) -> Unit
    )

    private const val EYE_SIZE = 22
    private const val EYE_TOUCH_SIZE = 40
    private const val HIDDEN_ROW_ALPHA = 0.5f

    /** The tabs the menu offers: the top bar's tabs, a portfolio tab only while it shows */
    private val arrangeableTabs: List<AppTabsManager.AppTab>
        get() = AppTabsManager.registeredTabs.filter { tab ->
            when (tab.intId) {
                AppTabsManager.ID_SETTINGS -> false
                AppTabsManager.ID_FUTURES -> ConfigStore.isFuturesEnabled
                AppTabsManager.ID_PORTFOLIO -> AppTabsManager.contains(tab.intId)
                else -> tab.isEnabled()
            }
        }

    override val areTabsCustomized: Boolean
        get() = AppTabsManager.isCustomized

    override fun resetTabs() {
        AppTabsManager.setTabIds(AppTabsManager.defaultTabIds)
    }

    override val shownTabTitles: List<String>
        get() = AppTabsManager.orderedTabs
            .filter { it.intId != AppTabsManager.ID_SETTINGS }
            .map { LocaleController.getString(it.labelKey) }

    /** The settings' rows of the tabs, each with its eye, and their reordering. [onChange] follows each change. */
    private fun makeContent(context: Context, onChange: () -> Unit): Content {
        val shownTabs = AppTabsManager.orderedTabs.filter { it in arrangeableTabs }
        // Hidden tabs wait after the shown ones, and come back where they stand in the menu
        val menuOrder = (shownTabs + arrangeableTabs.filter { it !in shownTabs }).toMutableList()
        val shownIds = shownTabs.map { it.id }.toMutableSet()
        val arrangeableIds = arrangeableTabs.map { it.id }.toSet()
        val apply = {
            val shownOrder = menuOrder.map { it.id }.filter { it in shownIds }
            AppTabsManager.setShownTabs(shownOrder, arrangeableIds)
            onChange()
        }
        val items = menuOrder.map { tab ->
            createItem(
                context,
                tab,
                isShown = { tab.id in shownIds },
                onShownChange = { isShown ->
                    if (isShown) shownIds.add(tab.id) else shownIds.remove(tab.id)
                    apply()
                },
                onTap = {}
            )
        }
        return Content(items) { fromPosition, toPosition ->
            menuOrder.add(toPosition, menuOrder.removeAt(fromPosition))
            apply()
        }
    }

    /** The tabs grow into their menu, as a hold on them does on home */
    override fun presentMenu(anchor: View, onChange: () -> Unit) {
        val popupHost = PopupHelpers.popupHost ?: return
        val content = makeContent(anchor.context, onChange)
        val menuWidth = WMenuPopupView.measureWidth(anchor.context, content.items)
            .coerceAtMost(popupHost.getContentAreaBounds().width())
        WMenuPopup.present(
            view = anchor,
            items = content.items,
            popupWidth = menuWidth,
            positioning = WMenuPopup.Positioning.ALIGNED,
            backdropStyle = WMenuPopup.BackdropStyle.BlurDimmed,
            placement = { width, _ ->
                val bounds = popupHost.getContentAreaBounds()
                val location = anchor.getLocationInWindow()
                vec2i(
                    (location.x + (anchor.width - width) / 2).coerceIn(
                        bounds.left,
                        bounds.right - width
                    ),
                    location.y
                )
            },
            shouldMorphFromSource = true,
            onReorder = content.onReorder
        )
    }

    /** A tab's row. With [isShown] the row has an eye that shows or hides the tab through [onShownChange]. */
    fun createItem(
        context: Context,
        tab: AppTabsManager.AppTab,
        isShown: (() -> Boolean)?,
        onShownChange: (Boolean) -> Unit = {},
        onTap: () -> Unit
    ): WMenuPopup.Item {
        val (iconResId, subtitleKey) = when (tab.intId) {
            AppTabsManager.ID_HOME ->
                IconsR.drawable.ic_tab_menu_wallet to "View your assets and activity"

            AppTabsManager.ID_MARKET ->
                IconsR.drawable.ic_tab_menu_market to "\$perps_explore_market"

            AppTabsManager.ID_NEWS ->
                IconsR.drawable.ic_tab_menu_news to "\$news_explore"

            AppTabsManager.ID_FUTURES ->
                IconsR.drawable.ic_tab_menu_futures to "\$perps_explore_futures"

            AppTabsManager.ID_AGENT ->
                IconsR.drawable.ic_tab_menu_agent to "PerpsExploreAgentDescription"

            AppTabsManager.ID_EXPLORE ->
                IconsR.drawable.ic_tab_menu_explore to "\$perps_explore_apps"

            AppTabsManager.ID_PORTFOLIO ->
                IconsR.drawable.ic_tab_menu_portfolio to "\$agent_hint_portfolio_title"

            else -> UiAddon.tabFor(tab.intId)?.let { it.menuIconRes to it.menuSubtitleKey }
                ?: (tab.filledIconRes to null)
        }
        val animationResId = when (tab.intId) {
            AppTabsManager.ID_HOME -> IconsR.raw.tab_menu_wallet
            AppTabsManager.ID_MARKET -> IconsR.raw.tab_menu_market
            AppTabsManager.ID_NEWS -> IconsR.raw.tab_menu_news
            AppTabsManager.ID_FUTURES -> IconsR.raw.tab_menu_futures
            AppTabsManager.ID_AGENT -> IconsR.raw.tab_menu_agent
            AppTabsManager.ID_EXPLORE -> IconsR.raw.tab_menu_explore
            else -> null
        }
        return WMenuPopup.Item(
            config = WMenuPopup.Item.Config.Item(
                icon = WMenuPopup.Item.Config.Icon(
                    iconResId = iconResId,
                    tintColor = WColor.PrimaryText,
                    iconSize = 34.dp,
                    animationResId = animationResId
                ),
                title = LocaleController.getString(tab.labelKey),
                subtitle = subtitleKey?.let(LocaleController::getString),
                // The Portfolio tab shows only while an older order still has it, so a hidden one could not come back
                trailingViewProvider = if (!tab.isHideable || isShown == null ||
                    tab.intId == AppTabsManager.ID_PORTFOLIO
                ) {
                    null
                } else {
                    { createEye(context, isShown, onShownChange) }
                },
                rowStyle = WMenuPopup.RowStyle.WALLET
            ),
            onTap = onTap
        )
    }

    /** The eye that shows or hides a tab, open while it shows */
    private fun createEye(
        context: Context,
        isShown: () -> Boolean,
        onShownChange: (Boolean) -> Unit
    ): View {
        val icon = AppCompatImageView(context)
        fun update() {
            val iconResId = if (isShown()) {
                IconsR.drawable.ic_header_eye
            } else {
                IconsR.drawable.ic_header_eye_hidden
            }
            icon.setImageResource(iconResId)
            icon.setColorFilter(WColor.SecondaryText.color)
        }
        update()
        return FrameLayout(context).apply {
            addView(icon, FrameLayout.LayoutParams(EYE_SIZE.dp, EYE_SIZE.dp, Gravity.CENTER))
            layoutParams = FrameLayout.LayoutParams(EYE_TOUCH_SIZE.dp, EYE_TOUCH_SIZE.dp)
            contentDescription = LocaleController.getString("Show")
            setOnClickListener {
                Haptics.play(this, HapticType.SELECTION)
                onShownChange(!isShown())
                update()
                isSelected = isShown()
                dimRow(this, isShown())
            }
            isSelected = isShown()
            doOnAttach { dimRow(this, isShown()) }
        }
    }

    /** A hidden tab's row stands dimmed, all but its eye */
    private fun dimRow(eye: View, isShown: Boolean) {
        val row = eye.parent as? ViewGroup ?: return
        val alpha = if (isShown) 1f else HIDDEN_ROW_ALPHA
        for (child in row.children) {
            if (child !== eye && (child is TextView || child is ImageView)) child.alpha = alpha
        }
    }
}
