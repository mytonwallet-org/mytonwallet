package io.mywallet.app_air.walletcore.stores

import android.os.Handler
import android.os.Looper
import io.mywallet.app_air.native_enclave.EnclaveManager
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletcontext.cacheStorage.WCacheStorage
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.secureStorage.WSecureStorage
import io.mywallet.app_air.walletcore.TON_CHAIN
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletCore.notifyEvent
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.api.enclaveReset
import io.mywallet.app_air.walletcore.api.removeAccount
import io.mywallet.app_air.walletcore.helpers.PoisoningCacheHelper
import io.mywallet.app_air.walletcore.models.AccountMfa
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MAccount.AccountChain
import io.mywallet.app_air.walletcore.models.MAssetsAndActivityData
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.MfaRecoveryState
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.models.blockchain.MultiWalletSupport
import io.mywallet.app_air.walletcore.moshi.ApiPromotion
import io.mywallet.app_air.walletcore.moshi.MUpdateStaking
import io.mywallet.app_air.walletcore.moshi.adapter.AccountDomainUpdate
import io.mywallet.app_air.walletcore.moshi.adapter.MfaRecoveryUpdate
import io.mywallet.app_air.walletcore.moshi.adapter.MfaUpdate
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import io.mywallet.app_air.walletcore.pushNotifications.AirPushNotifications
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

object AccountStore : IStore {

    // Observable Flow /////////////////////////////////////////////////////////////////////////////
    private val _activeAccountIdFlow = MutableStateFlow<String?>(null)
    val activeAccountId get() = _activeAccountIdFlow.value
    val activeAccountIdFlow = _activeAccountIdFlow.asStateFlow()
    fun updateActiveAccount(accountId: String?) {
        _activeAccountIdFlow.value = accountId
    }

    // Account related data ////////////////////////////////////////////////////////////////////////
    var activeAccount: MAccount? = null

    // The SDK's answers, as a wallet imported from a private key looks like a phrase wallet
    // everywhere else. Kept by wallet, since an account id can come back for another one.
    private val reserveKeySupportByWallet = ConcurrentHashMap<String, Boolean>()

    private fun reserveKeyWalletKey(account: MAccount) =
        "${account.accountId}:${account.tonAddress.orEmpty()}"

    fun isReserveKeyUnsupported(account: MAccount) =
        reserveKeySupportByWallet[reserveKeyWalletKey(account)] == false

    /** Answers whether `supportsReserveKeys` changed */
    fun setReserveKeySupport(account: MAccount, isSupported: Boolean): Boolean {
        val previous = reserveKeySupportByWallet.put(reserveKeyWalletKey(account), isSupported)
        return (previous == false) == isSupported
    }
    private val stakingBannersByAccount = mutableMapOf<String, List<ApiPromotion>>()
    private val homeBannersByAccount = mutableMapOf<String, List<ApiPromotion>>()
    private val dismissedStakingBannerIdsByAccount = mutableMapOf<String, MutableSet<String>>()

    fun setBanners(
        accountId: String,
        homeBanners: List<ApiPromotion>,
        stakingBanners: List<ApiPromotion>
    ) {
        homeBannersByAccount[accountId] = homeBanners
        stakingBannersByAccount[accountId] = stakingBanners
        dismissedStakingBannerIdsByAccount[accountId]?.retainAll(
            stakingBanners.map {
                it.id
            }.toSet()
        )
    }

    fun getStakingBanners(accountId: String): List<ApiPromotion> {
        val dismissedIds = dismissedStakingBannerIdsByAccount[accountId].orEmpty()
        return stakingBannersByAccount[accountId].orEmpty().filter { it.id !in dismissedIds }
    }

    fun dismissForeignStakingBanner(accountId: String, chain: String, providerName: String) {
        dismissedStakingBannerIdsByAccount.getOrPut(accountId) { mutableSetOf() }
            .add("foreign-staking:$chain:$providerName")
        notifyEvent(WalletEvent.AccountConfigReceived)
    }

    fun clearBanners() {
        stakingBannersByAccount.clear()
        homeBannersByAccount.clear()
        dismissedStakingBannerIdsByAccount.clear()
    }

    fun getHomeBanners(accountId: String): List<ApiPromotion> {
        val stakingBanners = stakingBannersByAccount[accountId].orEmpty()
        val visibleStakingBanners = getStakingBanners(accountId)
        return homeBannersByAccount[accountId].orEmpty().filter { banner ->
            stakingBanners.none { it.linkedBannerId == banner.id } ||
                visibleStakingBanners.any { it.linkedBannerId == banner.id }
        }
    }

    // Home banners less the ones the user has dismissed for good
    fun getVisibleHomeBanners(accountId: String): List<ApiPromotion> {
        val dismissedIds = WGlobalStorage.getDismissedHomeBannerIds(accountId)
        return getHomeBanners(accountId).filter { it.id !in dismissedIds }
    }

    private val updatingActivitiesAccountIds = mutableSetOf<String>()
    private val updatingBalanceAccountIds = mutableSetOf<String>()

    // SDK updates write byChain on the main thread and MFA refreshes on IO, so each change reads and saves under it
    private val byChainLock = Any()
    val updatingActivities: Boolean
        get() = activeAccountId?.let { it in updatingActivitiesAccountIds } == true
    val updatingBalance: Boolean
        get() = activeAccountId?.let { it in updatingBalanceAccountIds } == true

    fun setUpdatingActivities(accountId: String, isUpdating: Boolean) {
        if (isUpdating) {
            updatingActivitiesAccountIds.add(accountId)
        } else {
            updatingActivitiesAccountIds.remove(accountId)
        }
    }

    fun setUpdatingBalance(accountId: String, isUpdating: Boolean) {
        if (isUpdating) {
            updatingBalanceAccountIds.add(accountId)
        } else {
            updatingBalanceAccountIds.remove(accountId)
        }
    }

    // Indicates if the active account is pushed temporarily.
    //  It's set to false whenever switching to default wallet mode.
    var isPushedTemporary: Boolean = false
    val permanentActiveAccount: MAccount?
        get() {
            return if (!isPushedTemporary) {
                activeAccount
            } else {
                accountById(
                    WGlobalStorage.getActiveAccountId()
                )
            }
        }

    var assetsAndActivityData: MAssetsAndActivityData = MAssetsAndActivityData()
        private set

    @Synchronized
    fun updateAssetsAndActivityData(
        newValue: MAssetsAndActivityData,
        notify: Boolean,
        saveToStorage: Boolean
    ) {
        assetsAndActivityData = newValue
        if (saveToStorage) {
            activeAccountId?.let { activeAccountId ->
                WGlobalStorage.setAssetsAndActivityData(activeAccountId, newValue.toJSON)
            }
        }
        if (notify) notifyEvent(WalletEvent.AssetsAndActivityDataUpdated)
    }

    var walletVersionsData: ApiUpdate.ApiUpdateWalletVersions? = null

    val isCurrentVersionW5: Boolean
        get() = walletVersionsData?.currentVersion == "W5"

    val stakingData: MUpdateStaking?
        get() {
            activeAccountId?.let {
                return StakingStore.getStakingState(it)
            }
            return null
        }

    fun chainSupportsSubWallets(chain: MBlockchain): Boolean {
        if (activeAccount?.byChain?.containsKey(chain.name) != true) return false
        val multiWalletSupport = chain.multiWalletSupport ?: return false
        return if (chain == MBlockchain.ton && multiWalletSupport == MultiWalletSupport.VERSION) {
            isCurrentVersionW5
        } else {
            true
        }
    }

    fun currentAccountSupportsSubWallets(): Boolean {
        val account = activeAccount ?: return false
        if (account.accountType != MAccount.AccountType.MNEMONIC) return false
        if (!account.isMultichain) return false
        return account.byChain.keys.any { chainName ->
            val chain = MBlockchain.valueOfOrNull(chainName) ?: return@any false
            chainSupportsSubWallets(chain)
        }
    }

    fun accountIdByAddress(tonAddress: String?): String? {
        if (tonAddress == null) return null
        val accountIds = WGlobalStorage.accountIds()
        for (accountId in accountIds) {
            val accountObj = WGlobalStorage.getAccount(accountId)
            if (accountObj != null) {
                val account = MAccount(accountId, accountObj)
                if (account.tonAddress == tonAddress) {
                    return accountId
                }
            }
        }
        return null
    }

    fun accountById(accountId: String?): MAccount? {
        val accountId = accountId ?: return null
        val accountObj = WGlobalStorage.getAccount(accountId)
        accountObj?.let {
            return MAccount(accountId, accountObj)
        }
        return null
    }

    fun updateAccountData(update: ApiUpdate.ApiUpdateUpdateAccount) {
        synchronized(byChainLock) { applyAccountData(update) }
    }

    private fun applyAccountData(update: ApiUpdate.ApiUpdateUpdateAccount) {
        val account = accountById(update.accountId) ?: return
        var didChange = false
        var didChangeVersion = false

        val accountType = update.accountType?.let { MAccount.AccountType.fromValue(it) }
        if (accountType != null && account.accountType != accountType) {
            account.accountType = accountType
            WGlobalStorage.saveAccountType(update.accountId, accountType.value)
            if (activeAccountId == update.accountId) {
                activeAccount?.accountType = accountType
            }
            notifyEvent(WalletEvent.AccountChanged(update.accountId))
        }

        val chain = update.chain?.name ?: return
        val byChain = account.byChain.toMutableMap()

        update.address?.let { newAddress ->
            val normalizedAddress = MAccount.normalizeAddress(chain, newAddress)
            val existing = byChain[chain]
            if (existing == null) {
                byChain[chain] = AccountChain(address = normalizedAddress)
                didChange = true
            } else if (existing.address != normalizedAddress) {
                byChain[chain] = existing.copy(address = normalizedAddress)
                didChange = true
            }
        }

        update.domain?.let { domainUpdate ->
            val existing = byChain[chain]
            val newDomain = when (domainUpdate) {
                is AccountDomainUpdate.Set -> domainUpdate.value
                AccountDomainUpdate.Clear -> null
            }
            if (existing != null && existing.domain != newDomain) {
                byChain[chain] = existing.copy(domain = newDomain)
                didChange = true
            }
        }

        update.isMultisig?.let { newIsMultisig ->
            val existing = byChain[chain]
            if (existing != null && existing.isMultisig != newIsMultisig) {
                byChain[chain] = existing.copy(isMultisig = newIsMultisig)
                didChange = true
            }
        }

        update.derivation?.let { newDerivation ->
            val existing = byChain[chain]
            if (existing != null && existing.derivation != newDerivation) {
                byChain[chain] = existing.copy(derivation = newDerivation)
                didChange = true
            }
        }

        update.mfaRecovery?.let { recoveryUpdate ->
            val existing = byChain[chain] ?: return@let
            val recovery = (recoveryUpdate as? MfaRecoveryUpdate.Set)?.value
            if (existing.mfaRecovery != recovery) {
                byChain[chain] = existing.copy(mfaRecovery = recovery)
                didChange = true
            }
        }
        update.mfa?.let { mfaUpdate ->
            val existing = byChain[chain] ?: return@let
            val newMfa = when (mfaUpdate) {
                is MfaUpdate.Set -> mfaUpdate.value
                MfaUpdate.Clear -> null
            }
            if (existing.mfa != newMfa) {
                byChain[chain] = existing.copy(mfa = newMfa)
                didChange = true
            }
        }
        update.version?.takeIf { it.isNotEmpty() }?.let { version ->
            val existing = byChain[chain] ?: return@let
            if (existing.version != version) {
                byChain[chain] = existing.copy(version = version)
                didChange = true
                didChangeVersion = true
            }
        }

        if (didChange) {
            updateAccountByChain(update.accountId, byChain)
            if (activeAccountId == update.accountId) {
                activeAccount?.byChain = byChain
            }
        }
        if (didChangeVersion) notifyEvent(WalletEvent.WalletVersionsChanged(update.accountId))
    }

    // Clear all the temporary account related data if exist
    fun removeTemporaryAccounts() {
        WGlobalStorage.temporaryAddedAccountIds.toList().forEach {
            removeAccount(it, null, false, null)
        }
        WGlobalStorage.temporaryAddedAccountIds.clear()
    }

    fun removeAccount(
        removingAccountId: String,
        nextAccountId: String?,
        isNextAccountPushedTemporary: Boolean?,
        onCompletion: ((Boolean?, MBridgeError?) -> Unit)?
    ) {
        WalletCore.removeAccount(
            removingAccountId,
            nextAccountId,
            isNextAccountPushedTemporary
        ) { done, error ->
            if (error != null || done != true) {
                Logger.d(
                    Logger.LogTag.ACCOUNT,
                    "Remove account failed: $removingAccountId / error: $error"
                )
                onCompletion?.invoke(done, error)
                return@removeAccount
            }

            Logger.d(Logger.LogTag.ACCOUNT, "Remove account: $removingAccountId")
            val removedAccount = WGlobalStorage.getAccount(removingAccountId)?.let {
                MAccount(removingAccountId, it)
            }
            removedAccount?.let {
                if (!it.isTemporary) AirPushNotifications.unsubscribe(it) {}
            }
            cleanupEnclaveAfterRemovingAccount(removedAccount)
            ActivityStore.removeAccount(removingAccountId)
            PoisoningCacheHelper.removeAccount(removingAccountId)
            DappsStore.removeAccount(removingAccountId)
            setUpdatingActivities(removingAccountId, false)
            setUpdatingBalance(removingAccountId, false)
            NftStore.setNfts(
                chain = null,
                nfts = null,
                accountId = removingAccountId,
                notifyObservers = false,
                isReorder = false
            )
            NftStore.removeAccount(removingAccountId)
            homeBannersByAccount.remove(removingAccountId)
            stakingBannersByAccount.remove(removingAccountId)
            dismissedStakingBannerIdsByAccount.remove(removingAccountId)
            WGlobalStorage.removeAccount(removingAccountId)
            if (WCacheStorage.getInitialScreen() == WCacheStorage.InitialScreen.LOCK &&
                WGlobalStorage.accountIds().isNotEmpty() &&
                !WGlobalStorage.isPasscodeSet()
            ) {
                WCacheStorage.setInitialScreen(WCacheStorage.InitialScreen.HOME)
            }
            StakingStore.setStakingState(removingAccountId, null)
            BalanceStore.removeBalances(removingAccountId)
            PortfolioStore.removeAccount(removingAccountId)
            TokenStore.removeTokenDetailsAccount(removingAccountId)
            WCacheStorage.clean(removingAccountId)
            notifyEvent(WalletEvent.AccountRemoved(removingAccountId))
            onCompletion?.invoke(done, error)
        }
    }

    private fun cleanupEnclaveAfterRemovingAccount(removedAccount: MAccount?) {
        if (removedAccount?.accountType != MAccount.AccountType.MNEMONIC) {
            return
        }
        val hasOtherMnemonicAccounts = WGlobalStorage.accountIds().any { accountId ->
            accountId != removedAccount.accountId &&
                WGlobalStorage.getAccount(accountId)?.optString("type") ==
                MAccount.AccountType.MNEMONIC.value
        }
        if (hasOtherMnemonicAccounts) {
            EnclaveManager.sharedInstance.removeSecret(removedAccount.accountId)
        } else {
            WalletCore.enclaveReset()
        }
    }

    fun renameAccount(account: MAccount, newWalletName: String) {
        account.name = newWalletName
        WGlobalStorage.save(
            account.accountId,
            newWalletName
        )
        AddressStore.updatedAccountName(
            account.accountId,
            newWalletName
        )
        if (activeAccountId == account.accountId) {
            activeAccount?.name = newWalletName
        }
        AirPushNotifications.accountNameChanged(account)
        notifyEvent(WalletEvent.AccountNameChanged(account.accountId, newWalletName))
    }

    fun saveTemporaryAccount(account: MAccount) {
        if (activeAccountId != account.accountId) return
        if (account.name == LocaleController.getString("Wallet")) {
            val newName =
                WGlobalStorage.getSuggestedName(account.network, account.accountType.value)
            renameAccount(account, newName)
        }
        activeAccount?.isTemporary = false
        account.isTemporary = false
        WGlobalStorage.saveTemporaryAccount(account.accountId)
        AirPushNotifications.subscribe(account, ignoreIfLimitReached = true)
        // Update home screen
        isPushedTemporary = false
        notifyEvent(WalletEvent.AccountChanged(account.accountId, isSavingTemporaryAccount = true))
        // Pop to home screen
        Handler(Looper.getMainLooper()).post {
            notifyEvent(WalletEvent.TemporaryAccountSaved(account.accountId))
            notifyEvent(WalletEvent.AccountChangedInApp(true))
        }
    }

    fun updateMfa(accountId: String, mfa: AccountMfa?) = updateTonChain(accountId) {
        it.copy(mfa = mfa)
    }

    // An account stored without its version keeps the one the SDK reports, so it is known before the next report
    fun updateTonVersion(accountId: String, version: String) =
        updateTonChain(accountId) { it.copy(version = version) }

    fun updateMfaRecovery(accountId: String, state: MfaRecoveryState) =
        updateTonChain(accountId) { it.copy(mfaRecovery = state) }

    private fun updateTonChain(accountId: String, change: (AccountChain) -> AccountChain) {
        synchronized(byChainLock) {
            val account = accountById(accountId) ?: return
            val byChain = account.byChain.toMutableMap()
            val ton = byChain[TON_CHAIN] ?: return
            val updated = change(ton)
            if (updated == ton) return
            byChain[TON_CHAIN] = updated
            updateAccountByChain(accountId, byChain)
            if (activeAccountId == accountId) activeAccount?.byChain = byChain
        }
    }

    suspend fun refreshMfa(accountId: String, password: String? = null) {
        val result = WalletCore.call(ApiMethod.Mfa.RefreshMfaState(accountId, password))
        updateMfa(accountId, result.mfa)
    }

    fun refreshMfaIfPossible(accountIds: Iterable<String>, password: String?) {
        WalletCore.scope.launch {
            for (accountId in accountIds) {
                try {
                    refreshMfa(accountId, password)
                } catch (t: Throwable) {
                    Logger.e(
                        Logger.LogTag.WALLET_CORE,
                        "refreshMfa failed for imported account $accountId: $t"
                    )
                }
            }
        }
    }

    fun updateAccountByChain(accountId: String, byChain: Map<String, AccountChain>) {
        WGlobalStorage.saveAccountByChain(accountId, MAccount.byChainToJson(byChain))
        AddressStore.updatedAccountByChain(accountId, byChain)
        notifyEvent(WalletEvent.ByChainUpdated(accountId))
    }

    override fun wipeData() {
        WGlobalStorage.deleteAllWallets()
        WSecureStorage.deleteAllWalletValues()
        clearCache()
    }

    override fun clearCache() {
        clearBanners()
        updateActiveAccount(null)
        updatingActivitiesAccountIds.clear()
        updatingBalanceAccountIds.clear()
        updateAssetsAndActivityData(MAssetsAndActivityData(), notify = false, saveToStorage = false)
        walletVersionsData = null
    }
}
