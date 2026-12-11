package io.mywallet.app_air.walletcore.helpers

import android.app.Activity
import io.mywallet.app_air.walletbasecontext.logger.LogMessage
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.ALL_DEFAULT_TOKENS
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.api.activateAccount
import io.mywallet.app_air.walletcore.api.enclaveClaimSession
import io.mywallet.app_air.walletcore.api.enclaveImportSecrets
import io.mywallet.app_air.walletcore.api.importWallet
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.pushNotifications.AirPushNotifications
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.utils.jsonObject
import java.lang.ref.WeakReference
import java.math.BigInteger

class WalletCreationVM(delegate: Delegate) {
    interface Delegate {
        fun showError(error: MBridgeError?)
        fun finalizedCreation(createdAccount: MAccount, importedAccountsCount: Int)
    }

    val delegate: WeakReference<Delegate> = WeakReference(delegate)

    // Create and add the account into logics
    fun finalizeAccount(
        window: Activity,
        network: MBlockchainNetwork,
        words: Array<String>,
        retriesLeft: Int,
        enclaveToken: String
    ) {
        WalletCore.enclaveClaimSession(enclaveToken)?.let { error ->
            delegate.get()?.showError(error)
            return
        }
        WalletCore.importWallet(network, words, true) { accounts, error ->
            if (accounts.isNullOrEmpty() || error != null) {
                if (retriesLeft > 0) {
                    finalizeAccount(
                        window,
                        network,
                        words,
                        retriesLeft - 1,
                        enclaveToken
                    )
                } else {
                    delegate.get()?.showError(error)
                }
            } else {
                val primaryAccount = accounts[0]
                Logger.d(
                    Logger.LogTag.ACCOUNT,
                    LogMessage.Builder()
                        .append(
                            "finalizeAccount: accountId=${primaryAccount.accountId}",
                            LogMessage.MessagePartPrivacy.PUBLIC
                        )
                        .append(
                            " address=",
                            LogMessage.MessagePartPrivacy.PUBLIC
                        )
                        .append(
                            "${primaryAccount.tonAddress}",
                            LogMessage.MessagePartPrivacy.REDACTED
                        ).build()
                )
                val secret = words.joinToString(" ")
                val importError = WalletCore.enclaveImportSecrets(
                    accounts.map { it.accountId },
                    secret,
                    enclaveToken
                )
                if (importError != null) {
                    delegate.get()?.showError(importError)
                    return@importWallet
                }
                accounts.forEach { account ->
                    WGlobalStorage.addAccount(
                        accountId = account.accountId,
                        accountType = MAccount.AccountType.MNEMONIC.value,
                        byChain = account.byChain.jsonObject,
                        importedAt = account.importedAt
                    )
                    WGlobalStorage.setIsHistoryEndReached(account.accountId, null, true)
                    val seededBalances = HashMap<String, BigInteger>().apply {
                        ALL_DEFAULT_TOKENS[account.network]?.forEach { tokenId ->
                            put(tokenId, BigInteger.ZERO)
                        }
                    }
                    BalanceStore.setBalances(account.accountId, seededBalances, chain = null)
                    AirPushNotifications.subscribe(account, ignoreIfLimitReached = true)
                }
                WalletCore.activateAccount(
                    primaryAccount.accountId,
                    notifySDK = true
                ) { res, err ->
                    if (res == null || err != null) {
                        Logger.e(
                            Logger.LogTag.ACCOUNT,
                            LogMessage.Builder()
                                .append(
                                    "activateAccount: Failed after wallet creation err=$err",
                                    LogMessage.MessagePartPrivacy.PUBLIC
                                ).build()
                        )
                        // The accounts are stored, so a retry would import them again; recover like after a bridge
                        // crash, which recreates the bridge and the screens itself and activates the stored active account
                        WGlobalStorage.setActiveAccountId(
                            primaryAccount.accountId,
                            persistInstantly = true
                        )
                        if (err?.type != MBridgeError.Type.BRIDGE_INTERRUPTED) {
                            WalletContextManager.delegate?.get()?.restartApp()
                        }
                    } else {
                        delegate.get()?.finalizedCreation(primaryAccount, accounts.size)
                    }
                }
            }
        }
    }
}
