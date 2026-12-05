package io.mywallet.app_air.uiagent.viewControllers.news

import android.graphics.Rect

/**
 * The tabs over News's feed, which rise out of sight as its posts scroll down, as Threads hides its
 * bars, and come back as they scroll up, and the toolbar under it. The feed's header rises into the
 * tabs' place, and its scroll button stands in the toolbar's row.
 */
interface AgentNewsChromeHost {
    /** In the window: the top of the tabs, where the header's bar rises to, or null before layout */
    val newsTabsTopInWindow: Int?

    /**
     * In the window: the toolbar's trailing place, where News's scroll button stands as the
     * toolbar folds into its search circle, or null before layout
     */
    val newsToolbarTrailingFrame: Rect?

    /**
     * How far the middle of the toolbar's trailing place stands from the screen's trailing edge,
     * which holds while the tabs' pages slide sideways
     */
    val newsToolbarTrailingCenterInset: Int

    /**
     * Takes the tabs [progress] of the way out of sight, 1 for gone. Returns how far they went,
     * which is 0 where they stay, such as beside the content.
     */
    fun setNewsChromeProgress(progress: Float): Float
}
