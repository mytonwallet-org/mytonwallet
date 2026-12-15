package io.mywallet.uihome.home

import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uisettings.viewControllers.mfa.MfaRecoveryVC
import io.mywallet.app_air.uisettings.viewControllers.mfa.buildMfaRecoveryWarning
import io.mywallet.app_air.uisettings.viewControllers.quantumProtection.QuantumProtectionVC
import io.mywallet.app_air.uisettings.viewControllers.quantumProtection.settleReserveKeySubmission
import io.mywallet.app_air.uistake.staking.StakingVC
import io.mywallet.app_air.uistake.staking.StakingViewModel
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.moshi.ApiPromotion
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import java.math.BigInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

private const val QUANTUM_PROTECTION_ACTION = "quantumProtection"
private const val QUANTUM_PROTECTION_BANNER_ID = "quantum-protection"
private val QUANTUM_PROTECTION_MIN_BALANCE = BigInteger.valueOf(10_000_000)

private const val RESERVE_KEY_LOOKUP_INTERVAL_MS = 15_000L

private val reserveKeyLookupScope = CoroutineScope(Dispatchers.Main + SupervisorJob())
private val accountIdsCheckedForRecord = mutableSetOf<String>()
private val lastReserveKeyLookups = mutableMapOf<String, Long>()

// Opens TON staking for a Home banner whose button offers it, once the account's data has loaded
internal fun presentHomeInfoBannerAction(
    window: WWindow,
    promotion: ApiPromotion,
    accountId: String,
    isGeneralDataAvailable: Boolean
) {
    val action = promotion.infoBanner?.actionButton?.onClickAction
    if (action == "mfaRecovery") {
        val account = AccountStore.accountById(accountId) ?: return
        if (account.accountType !=
            MAccount.AccountType.MNEMONIC
        ) {
            return
        }
        val nav =
            WNavigationController(
                window,
                WNavigationController.PresentationConfig.PreferredFullScreen
            )
        nav.setRoot(
            MfaRecoveryVC(
                window,
                account.accountId
            )
        )
        window.present(nav)
        return
    }
    if (action == QUANTUM_PROTECTION_ACTION) {
        val nav =
            WNavigationController(
                window,
                WNavigationController.PresentationConfig.PreferredFullScreen
            )
        nav.setRoot(QuantumProtectionVC(window, accountId))
        window.present(nav)
        return
    }
    if (action != "openEarn" && action != "unstakeForeign") return
    if (!isGeneralDataAvailable && AccountStore.activeAccount?.isNew != true) return
    val navVC = WNavigationController(
        window,
        WNavigationController.PresentationConfig.PreferredFullScreen
    )
    navVC.setRoot(StakingVC(window, TONCOIN_TOKEN_ID, StakingViewModel.Mode.STAKE))
    window.present(navVC)
}

internal fun getHomeInfoBanners(accountId: String): List<ApiPromotion> {
    val account = AccountStore.accountById(accountId)
    val recovery = account?.byChain?.get("ton")?.mfaRecovery
    val warning = if (account?.accountType ==
        MAccount.AccountType.MNEMONIC &&
        recovery?.isRunning == true
    ) {
        buildMfaRecoveryWarning(recovery)
    } else {
        null
    }
    return listOfNotNull(warning, buildQuantumProtectionInvitation(account)) +
        AccountStore.getVisibleHomeBanners(accountId)
}

// The invitation is for a wallet that can pay for the record and has neither sent nor published one
private fun buildQuantumProtectionInvitation(account: MAccount?): ApiPromotion? {
    val accountId = account?.accountId ?: return null
    settleReserveKeySubmission(accountId)
    if (account.supportsReserveKeys != true) return null
    val status = WGlobalStorage.getReserveKeyStatus(accountId)
    if (status != WGlobalStorage.ReserveKeyStatus.NOT_PREPARED) return null
    if (QUANTUM_PROTECTION_BANNER_ID in WGlobalStorage.getDismissedHomeBannerIds(accountId)) {
        return null
    }
    val balance = BalanceStore.getBalances(accountId)?.get(TONCOIN_TOKEN_ID)
    if (balance == null || balance < QUANTUM_PROTECTION_MIN_BALANCE) return null
    dismissInvitationOfPublishedWallet(accountId)
    return ApiPromotion(
        id = QUANTUM_PROTECTION_BANNER_ID,
        kind = "infoBanner",
        infoBanner = ApiPromotion.InfoBanner(
            title = LocaleController.getString("\$qp_banner_title"),
            description = LocaleController.getString("\$qp_banner_text"),
            actionButton = ApiPromotion.InfoBanner.ActionButton(
                LocaleController.getString("Prepare Wallet"),
                QUANTUM_PROTECTION_ACTION
            )
        )
    )
}

// A record found this way has unverified keys, so it only ends the invitation
private fun dismissInvitationOfPublishedWallet(accountId: String) {
    if (accountId in accountIdsCheckedForRecord || !startReserveKeyLookup(accountId)) return
    reserveKeyLookupScope.launch {
        val hasRecord = try {
            WalletCore.call(ApiMethod.ReserveKeys.HasRecord(accountId))
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return@launch
        }
        accountIdsCheckedForRecord.add(accountId)
        if (!hasRecord) return@launch
        WGlobalStorage.dismissHomeBanner(accountId, QUANTUM_PROTECTION_BANNER_ID)
        WalletCore.notifyEvent(WalletEvent.ByChainUpdated(accountId))
    }
}

// Home renders often, so an account without a final answer is looked up again only after a pause
private fun startReserveKeyLookup(accountId: String): Boolean {
    if (!WalletCore.isBridgeReady) return false
    val now = System.currentTimeMillis()
    val last = lastReserveKeyLookups[accountId]
    if (last != null && now - last < RESERVE_KEY_LOOKUP_INTERVAL_MS) return false
    lastReserveKeyLookups[accountId] = now
    return true
}
