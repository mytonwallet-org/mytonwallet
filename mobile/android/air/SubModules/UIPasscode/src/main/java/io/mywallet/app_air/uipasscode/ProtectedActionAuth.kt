package io.mywallet.app_air.uipasscode

import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.AuthStore
import kotlinx.coroutines.launch

object ProtectedActionAuth {
    /** [requiresFreshAuthentication] ignores the remembered passcode session. */
    fun confirm(
        onConfirmed: (String) -> Unit,
        onPasscodeRequired: () -> Unit,
        requiresFreshAuthentication: Boolean = false
    ): Boolean {
        if (!WalletCore.isBridgeReady) return false
        val token = if (requiresFreshAuthentication) null else AuthStore.getAutoConfirmToken()
        if (token == null) {
            onPasscodeRequired()
        } else {
            refreshMfa()
            onConfirmed(token)
        }
        return true
    }

    fun refreshMfa() {
        AccountStore.activeAccountId?.let { accountId ->
            WalletCore.scope.launch {
                try {
                    AccountStore.refreshMfa(accountId)
                } catch (t: Throwable) {
                    Logger.e(
                        Logger.LogTag.PASSCODE_CONFIRM,
                        "refreshStoredMfa before protected action failed: $t"
                    )
                }
            }
        }
    }
}
