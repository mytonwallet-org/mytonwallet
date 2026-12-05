package io.mywallet.app_air.uicomponents.commonViews.feeDetailsDialog

import android.content.Context
import io.mywallet.app_air.uicomponents.widgets.dialog.WDialog
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcore.moshi.IApiToken
import io.mywallet.app_air.walletcore.moshi.explainedFee.IExplainedFee

class FeeDetailsDialog {
    companion object {
        fun create(
            context: Context,
            token: IApiToken,
            feeDetails: IExplainedFee,
            onClosePressed: () -> Unit
        ): WDialog = WDialog(
            FeeDetailsContentView(context, token, feeDetails, onClosePressed),
            WDialog.Config(
                title = LocaleController.getString("Blockchain Fee Details")
            )
        )
    }
}
