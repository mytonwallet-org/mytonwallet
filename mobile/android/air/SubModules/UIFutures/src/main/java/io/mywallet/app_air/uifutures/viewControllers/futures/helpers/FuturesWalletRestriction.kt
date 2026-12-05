package io.mywallet.app_air.uifutures.viewControllers.futures.helpers

import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.stores.PerpsStore

internal enum class FuturesWalletRestriction(val titleKey: String, val messageKey: String) {
    MULTICHAIN("\$perps_wallet_multichain_needed", "\$perps_wallet_multichain_message"),
    VIEW_ONLY("\$perps_wallet_view_only", "Action is not possible on a view-only wallet.");

    companion object {
        fun forAccount(account: MAccount?): FuturesWalletRestriction? = when {
            account == null || !account.isMainnet -> null
            account.isViewOnly -> VIEW_ONLY
            PerpsStore.perpsAddress(account) == null -> MULTICHAIN
            else -> null
        }
    }
}
