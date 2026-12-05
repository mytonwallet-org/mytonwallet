package io.mywallet.app_air.uifutures.viewControllers.futures.helpers

import io.mywallet.app_air.icons.R as IconsR
import io.mywallet.app_air.uifutures.viewControllers.statusRow.StatusRow
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcore.models.PerpsRegionAccess

/** The row that says what the user's region leaves of Futures, which a tap explains, as on iOS */
internal fun regionStatus(access: PerpsRegionAccess): StatusRow {
    val title = LocaleController.getString(
        if (access == PerpsRegionAccess.CLOSE_ONLY) {
            "\$perps_status_close_only"
        } else {
            "\$perps_status_restricted"
        }
    )
    return StatusRow(
        IconsR.drawable.ic_world,
        title,
        isWarning = true,
        message = access.refusalCode?.let(LocaleController::getString)
    )
}
