package io.mywallet.app_air.uicomponents.helpers

import android.view.View

/** The app's tabs as a screen outside the home, such as the appearance settings, shows and arranges them */
interface AppTabsArranger {
    /** The titles of the tabs the top bar shows, in order */
    val shownTabTitles: List<String>

    /** Whether the tabs differ from the app's own, in order or in the ones shown */
    val areTabsCustomized: Boolean

    /** Shows the app's own tabs in their own order */
    fun resetTabs()

    /**
     * Opens the tabs' menu from [anchor]: a held row reorders the tabs and the eye on a row shows or hides its tab.
     * [onChange] follows each change.
     */
    fun presentMenu(anchor: View, onChange: () -> Unit)
}

object AppTabsArrangement {
    /** The home sets it up as it starts */
    var arranger: AppTabsArranger? = null
}
