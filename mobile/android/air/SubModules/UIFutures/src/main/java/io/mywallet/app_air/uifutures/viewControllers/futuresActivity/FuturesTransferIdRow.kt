package io.mywallet.app_air.uifutures.viewControllers.futuresActivity

import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextPaint
import android.text.style.ClickableSpan
import android.view.View
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Toast
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.commonViews.KeyValueRowView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.styleDots
import io.mywallet.app_air.uicomponents.helpers.ClipboardHelpers
import io.mywallet.app_air.uicomponents.helpers.FontManager
import io.mywallet.app_air.uicomponents.helpers.HapticType
import io.mywallet.app_air.uicomponents.helpers.Haptics
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup.BackgroundStyle
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.formatStartEndAddress
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcontext.utils.VerticalImageSpan
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.helpers.ExplorerHelpers
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import kotlin.math.roundToInt

internal fun WViewController.futuresTransferIdRow(
    transferId: String,
    chain: String?
): KeyValueRowView {
    val value = SpannableStringBuilder(transferId.formatStartEndAddress(6, 6))
    value.styleDots()
    context.getDrawableCompat(R.drawable.ic_arrows_14)?.mutate()?.let { drawable ->
        drawable.setTint(WColor.SecondaryText.color)
        drawable.alpha = 204
        drawable.setBounds(0, 0, 7.dp, 14.dp)
        value.append(
            " ",
            VerticalImageSpan(
                drawable,
                startPadding = 3.5f.dp.roundToInt(),
                verticalOffsetEm = FontManager.inlineIconVerticalOffsetEm,
                isRTL = false
            ),
            Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
        )
    }
    val row = KeyValueRowView(context, LocaleController.getString("Transfer ID"), value)
    value.setSpan(
        object : ClickableSpan() {
            override fun onClick(widget: View) {
                presentTransferIdMenu(row.valueLabel.contentView, transferId, chain)
            }

            override fun updateDrawState(ds: TextPaint) {
                super.updateDrawState(ds)
                ds.color = WColor.PrimaryText.color
                ds.isUnderlineText = false
            }
        },
        0,
        value.length,
        Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
    )
    row.setValue(value)
    return row
}

private fun WViewController.presentTransferIdMenu(
    anchor: View,
    transferId: String,
    chain: String?
) {
    val blockchain = chain?.let { name ->
        MBlockchain.entries.firstOrNull { it.name.equals(name, ignoreCase = true) }
    }
    val explorer = blockchain?.let {
        ExplorerHelpers.createTransactionExplorerConfig(
            it,
            MBlockchainNetwork.MAINNET,
            transferId,
            false
        )
    }
    WMenuPopup.present(
        anchor,
        listOfNotNull(
            explorer?.let {
                WMenuPopup.Item(
                    R.drawable.ic_world_30,
                    LocaleController.getString("View on Explorer")
                ) {
                    WalletCore.notifyEvent(WalletEvent.OpenUrlWithConfig(it))
                }
            },
            WMenuPopup.Item(R.drawable.ic_copy_30, LocaleController.getString("Copy")) {
                if (ClipboardHelpers.copyToClipboard(context, "", transferId)) {
                    Haptics.play(context, HapticType.LIGHT_TAP)
                    Toast.makeText(
                        context,
                        LocaleController.getString("Copied"),
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        ),
        yOffset = 0,
        popupWidth = WRAP_CONTENT,
        positioning = WMenuPopup.Positioning.BELOW,
        isAlignedToEnd = true,
        windowBackgroundStyle = BackgroundStyle.Cutout.fromView(anchor, roundRadius = 16f.dp)
    )
}
