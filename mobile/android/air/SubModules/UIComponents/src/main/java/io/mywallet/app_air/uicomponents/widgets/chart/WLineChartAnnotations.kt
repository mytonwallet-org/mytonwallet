package io.mywallet.app_air.uicomponents.widgets.chart

import androidx.annotation.DrawableRes
import io.mywallet.app_air.walletbasecontext.theme.WColor

data class WLineChartAnnotations(val markers: List<Marker>, val levels: List<Level>) {
    /** [time] is in seconds, as the chart entries. */
    data class Marker(
        val time: Double,
        val value: Double,
        @param:DrawableRes val icon: Int,
        val color: WColor,
        val details: Details? = null
    )

    /**
     * A row of the bubble that a touch next to the marker opens. [time] heads the bubble when the marker is alone in it
     * and stands under [title] otherwise, and [value] is an amount, hidden while sensitive data is.
     */
    data class Details(
        val time: String,
        val title: String,
        val value: String,
        val valueColor: WColor
    )

    data class Level(
        val value: Double,
        val label: String,
        val color: WColor,
        val labelBackgroundAlpha: Int
    )
}
