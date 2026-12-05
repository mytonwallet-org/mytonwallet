package io.mywallet.app_air.uistake.helpers

import android.text.Spannable
import android.text.style.ForegroundColorSpan
import io.mywallet.app_air.uicomponents.helpers.spans.WClickableSpan
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.toProcessedSpannableStringBuilder
import io.mywallet.app_air.walletcore.MYCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.USDE_TOKEN_ID
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain

class StakingMessageHelpers {
    companion object {
        fun whyStakingIsSafeDescription(tokenId: String): CharSequence? {
            val spannable = LocaleController.getString(
                when (tokenId) {
                    TONCOIN_TOKEN_ID ->
                        LocaleController.getString("\$safe_staking_description1") + "\n\n" +
                            LocaleController.getStringWithKeyValues(
                                "\$safe_staking_description2",
                                listOf(
                                    Pair("%chain%", MBlockchain.ton.displayName)
                                )
                            ) + "\n\n" +
                            LocaleController.getString("\$safe_staking_description3")

                    MYCOIN_TOKEN_ID ->
                        (
                            LocaleController.getString(
                                "\$safe_staking_description_jetton1"
                            ) + "\n\n" +
                                LocaleController.getString("\$safe_staking_description_jetton2")
                            )
                            .replace("%jvault_link%", "JVault")

                    USDE_TOKEN_ID ->
                        LocaleController.getString("\$safe_staking_ethena_description1") + "\n\n" +
                            LocaleController.getString("\$safe_staking_ethena_description2") +
                            "\n\n" +
                            LocaleController.getString("\$safe_staking_ethena_description3")

                    else -> return null
                }
            ).toProcessedSpannableStringBuilder()

            val jvaultRegex = Regex("JVault")
            val matches = jvaultRegex.findAll(spannable)
            for (match in matches) {
                val start = match.range.first
                val end = match.range.last + 1

                spannable.setSpan(
                    ForegroundColorSpan(WColor.Tint.color),
                    start,
                    end,
                    Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
                )
                val jVaultURL = "https://jvault.xyz"
                spannable.setSpan(
                    WClickableSpan(jVaultURL) {
                        WalletCore.notifyEvent(WalletEvent.OpenUrl(jVaultURL))
                    },
                    start,
                    end,
                    Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
                )
            }

            return spannable
        }
    }
}
