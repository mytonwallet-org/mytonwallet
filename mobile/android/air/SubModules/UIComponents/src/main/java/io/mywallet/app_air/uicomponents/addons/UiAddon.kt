package io.mywallet.app_air.uicomponents.addons

import android.content.Context
import android.view.View
import androidx.annotation.DrawableRes
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.walletcontext.addons.Addons
import io.mywallet.app_air.walletcore.WalletEvent
import kotlinx.coroutines.CoroutineScope

/** An optional feature's screens hooked into the shared UI, found through [Addons] */
interface UiAddon {
    val tab: AddonTab? get() = null

    /** A row of the Explore block on Home that opens [AddonTab] */
    val exploreRow: AddonExploreRow? get() = null

    /** A section on Home after the assets, opening screens over the one [screen] returns */
    fun makeHomeSection(context: Context, screen: () -> WViewController?): AddonHomeSection? = null

    /** How the matches of [makeSearchSection] show in the search of everything */
    val searchRows: AddonSearchRows? get() = null

    /** The matches for the search of everything; [onChange] follows each change of them */
    fun makeSearchSection(scope: CoroutineScope, onChange: () -> Unit): AddonSearchSection? = null

    /** A section of the debug menu, shown in debug and beta builds after the menu's own */
    fun makeDebugMenuSection(context: Context): View? = null

    companion object {
        val all: List<UiAddon> by lazy { Addons.load(UiAddon::class.java) }
        val tabs: List<AddonTab> get() = all.mapNotNull { it.tab }

        /** The one addon section of the search of everything */
        val searchAddon: UiAddon? by lazy { all.firstOrNull { it.searchRows != null } }

        fun tabFor(id: String): AddonTab? = tabs.firstOrNull { it.id == id }
        fun tabFor(intId: Int): AddonTab? = tabs.firstOrNull { it.intId == intId }
    }
}

class AddonTab(
    val id: String,
    /** Unique among every tab, shared or from an addon; it keys the tab's screen stack */
    val intId: Int,
    @DrawableRes val iconRes: Int,
    @DrawableRes val filledIconRes: Int,
    val labelKey: String,
    val testViewId: Int?,
    @DrawableRes val menuIconRes: Int,
    val menuSubtitleKey: String,
    /** Its place in the default order: right after the first of these */
    val precedingTabIds: List<String>,
    val isEnabled: () -> Boolean,
    val makeRoot: (Context) -> WViewController,
    /** Whether [screen] is one of the addon's, closed once it is turned off */
    val ownsScreen: (screen: WViewController) -> Boolean,
    /** The tab's own search, which the toolbar's field opens while the tab is selected */
    val search: AddonTabSearch? = null
)

class AddonTabSearch(
    /** The field's placeholder while it searches the tab */
    val hintKey: String,
    val makeController: (Context) -> AddonSearchController
)

interface AddonSearchController {
    val screen: WViewController
    fun updateQuery(text: String)
}

class AddonExploreRow(
    @DrawableRes val iconRes: Int,
    val titleKey: String,
    val subtitleKey: String,
    val tabId: String
)

interface AddonHomeSection {
    val view: View

    /** The stable id of its list item, which UI automation reads */
    val itemId: String

    /** Reads the state of [accountId]; returns whether the section shows */
    fun update(accountId: String?): Boolean

    fun render()
    fun updateTheme()
    fun refreshesOn(event: WalletEvent): Boolean
}

/** The rows of an addon's matches, under every other section of the search of everything */
interface AddonSearchRows {
    val titleKey: String

    /** The tab whose own search the last row opens, listing every match */
    val tabId: String
    val showAllKey: String

    @get:DrawableRes
    val showAllIconRes: Int

    /** The height of a match's row, in dp */
    val rowHeight: Int

    fun identity(match: Any): Any
    fun makeCell(context: Context, onTap: (match: Any) -> Unit): WCell
    fun configureCell(cell: WCell, match: Any)
    fun open(match: Any, screen: WViewController, navigation: WNavigationController)
}

interface AddonSearchSection {
    /** Asks for the matches of [keyword], which may arrive later; an empty one ends the search */
    fun search(keyword: String)

    /** The matches of [keyword] as they stand, none while the addon is off */
    fun matches(keyword: String): List<Any>

    fun refreshesOn(event: WalletEvent): Boolean
}
