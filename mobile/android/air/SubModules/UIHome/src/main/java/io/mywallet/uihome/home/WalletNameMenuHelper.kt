package io.mywallet.uihome.home

import android.view.View
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.AccountDialogHelpers
import io.mywallet.app_air.uicomponents.widgets.frameAsPath
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uisettings.viewControllers.walletCustomization.WalletCustomizationVC
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcore.models.MAccount

object WalletNameMenuHelper {
    fun present(
        viewController: WViewController,
        anchor: View,
        account: MAccount,
        onManageWallets: () -> Unit
    ) {
        WMenuPopup.present(
            anchor,
            listOf(
                WMenuPopup.Item(
                    icon = io.mywallet.app_air.icons.R.drawable.ic_pen,
                    title = LocaleController.getString("Rename"),
                    onTap = {
                        AccountDialogHelpers.presentRename(viewController, account)
                    }
                ),
                WMenuPopup.Item(
                    icon = io.mywallet.app_air.icons.R.drawable.ic_customize,
                    title = LocaleController.getString("Customize"),
                    onTap = {
                        val window = viewController.window ?: return@Item
                        val customizationVC = WalletCustomizationVC.create(
                            viewController.context,
                            account.accountId
                        ) ?: return@Item
                        val navVC = WNavigationController(
                            window,
                            WNavigationController.PresentationConfig.PreferredFullScreen
                        )
                        navVC.setRoot(customizationVC)
                        window.present(navVC)
                    }
                ),
                WMenuPopup.Item(
                    icon = io.mywallet.app_air.icons.R.drawable.ic_manage_30,
                    title = LocaleController.getString("Manage Wallets"),
                    onTap = {
                        onManageWallets()
                    }
                )
            ),
            popupWidth = 220.dp,
            yOffset = (-20).dp,
            positioning = WMenuPopup.Positioning.BELOW,
            backdropStyle = WMenuPopup.BackdropStyle.BlurDimmed,
            centerHorizontally = true,
            windowBackgroundStyle = WMenuPopup.BackgroundStyle.Cutout(
                anchor.frameAsPath(
                    roundRadius = 16f.dp,
                    leftOffset = 8f.dp,
                    topOffset = (-16f).dp,
                    rightOffset = 8f.dp,
                    bottomOffset = (-20f).dp
                )
            )

        )
    }
}
