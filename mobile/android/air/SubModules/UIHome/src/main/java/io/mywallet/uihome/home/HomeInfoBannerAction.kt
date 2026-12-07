package io.mywallet.uihome.home

import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uisettings.viewControllers.mfa.MfaRecoveryVC
import io.mywallet.app_air.uisettings.viewControllers.mfa.buildMfaRecoveryWarning
import io.mywallet.app_air.uistake.staking.StakingVC
import io.mywallet.app_air.uistake.staking.StakingViewModel
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.moshi.ApiPromotion
import io.mywallet.app_air.walletcore.stores.AccountStore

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
    return listOfNotNull(warning) + AccountStore.getVisibleHomeBanners(accountId)
}
