package io.mywallet.uihome.home

import android.os.Handler
import android.os.Looper
import io.mywallet.app_air.uicomponents.commonViews.UpdateStatusView
import io.mywallet.app_air.uicomponents.helpers.HomeStatusController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MFA_RECOVERY_CLOCK_SKEW_SECONDS
import io.mywallet.app_air.walletcore.models.MScreenMode
import io.mywallet.app_air.walletcore.moshi.ApiPromotion
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.DappsStore
import io.mywallet.app_air.walletcore.stores.StakingStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference

class HomeVM(private val mode: MScreenMode, delegate: Delegate) : WalletCore.EventObserver {

    interface Delegate {
        fun update(state: UpdateStatusView.State, animated: Boolean)
        fun updateHeaderCards(expand: Boolean)
        fun updateBalance(accountChangedFromOtherScreens: Boolean)
        fun reloadCard()
        fun reloadCardAddress(accountId: String)

        // animated update transactions
        fun transactionsUpdated(isUpdateEvent: Boolean)

        fun loadStakingData()
        fun stakingDataUpdated()

        fun configureAccountViews(shouldLoadNewWallets: Boolean, skipSkeletonOnCache: Boolean)
        fun reloadTabs()
        fun accountRenamed(accountId: String, accountName: String)
        fun accountConfigChanged()
        fun infoBannersUpdated(accountId: String, promotions: List<ApiPromotion>)
        fun seasonalThemeChanged()
        fun walletCardTopLineChanged()
        fun cardActionsChanged()
        fun accountWillChange(fromHome: Boolean)
        fun wideLayoutChanged()
        fun removeScreenFromStack()

        fun pop()
        fun popToRoot()
    }

    // PUBLIC VARIABLES ////////////////////////////////////////////////////////////////////////////
    internal var calledReady = false

    private val recoveryHandler = Handler(Looper.getMainLooper())
    private val recoveryCallbacks = mutableMapOf<String, Runnable>()
    fun loadInfoBanners(accountId: String) {
        recoveryCallbacks.remove(accountId)?.let(recoveryHandler::removeCallbacks)
        val recovery = AccountStore.accountById(accountId)?.byChain?.get("ton")?.mfaRecovery
        if (recovery?.livePhase == "inProgress") {
            val deadline = (recovery.blockedUntil + MFA_RECOVERY_CLOCK_SKEW_SECONDS) * 1000
            val delay = (deadline - System.currentTimeMillis()).coerceAtLeast(1)
            val callback =
                Runnable { WalletCore.notifyEvent(WalletEvent.ByChainUpdated(accountId)) }
            recoveryCallbacks[accountId] = callback
            recoveryHandler.postDelayed(callback, delay)
        }
        delegate.get()?.infoBannersUpdated(accountId, getHomeInfoBanners(accountId))
    }

    fun dismissInfoBanner(accountId: String, id: String) {
        if (id != "mfa-recovery") WGlobalStorage.dismissHomeBanner(accountId, id)
    }

    val showingAccount: MAccount?
        get() {
            return when (mode) {
                MScreenMode.Default -> {
                    AccountStore.permanentActiveAccount
                }

                is MScreenMode.SingleWallet -> {
                    AccountStore.accountById(mode.accountId)
                }
            }
        }

    // Tokens, Balance and Staking data are loaded or not
    val isGeneralDataAvailable: Boolean
        get() = isGeneralDataAvailable(showingAccountId, showingAccount)

    // Called on bridge ready to setup the observer
    fun setupObservers() {
        WalletCore.registerObserver(this)
        waitingForNetwork = !WalletCore.isConnected()
        HomeStatusController.addListener(statusListener)
    }

    fun destroy() {
        isDestroyed = true
        recoveryHandler.removeCallbacksAndMessages(null)
        recoveryCallbacks.clear()
        HomeStatusController.removeListener(statusListener)
        WalletCore.unregisterObserver(this)
        swapAssetsRetryHandler.removeCallbacksAndMessages(null)
        swapAssetsRetryScheduled = false
    }

    // Remove temporary account
    fun removeTemporaryAccount() {
        val removingAccountId = showingAccountId ?: return
        val shouldRemoveCurrentAccount =
            WGlobalStorage.temporaryAddedAccountIds.contains(removingAccountId)
        if (!shouldRemoveCurrentAccount) return
        Logger.d(Logger.LogTag.ACCOUNT, "removeTemporaryAccount: accountId=$removingAccountId")
        AccountStore.removeAccount(removingAccountId, null, null) { _, _ ->
            WGlobalStorage.temporaryAddedAccountIds.remove(removingAccountId)
        }
    }

    // PRIVATE VARIABLES ///////////////////////////////////////////////////////////////////////////
    private val delegate: WeakReference<Delegate> = WeakReference(delegate)

    private val statusListener = HomeStatusController.Listener { state, animated ->
        this@HomeVM.delegate.get()?.update(state, animated)
    }

    private var waitingForNetwork = false

    private var isDestroyed = false

    private val swapAssetsRetryHandler = Handler(Looper.getMainLooper())
    private var swapAssetsRetryScheduled = false

    // The account that should be shown on the home screen
    private val showingAccountId: String?
        get() {
            return when (mode) {
                MScreenMode.Default -> {
                    WGlobalStorage.getActiveAccountId()
                }

                is MScreenMode.SingleWallet -> {
                    mode.accountId
                }
            }
        }

    // The account showing on the home screen
    var loadedAccountId: String? = null
    val loadedAccount: MAccount?
        get() {
            return when (mode) {
                MScreenMode.Default -> {
                    if (loadedAccountId == AccountStore.activeAccountId) {
                        AccountStore.activeAccount
                    } else {
                        AccountStore.accountById(loadedAccountId)
                    }
                }

                is MScreenMode.SingleWallet -> {
                    AccountStore.accountById(mode.accountId)
                }
            }
        }

    // Is balance loaded for the account or not
    private val balancesLoaded: Boolean
        get() {
            return !BalanceStore.getBalances(accountId = showingAccountId).isNullOrEmpty()
        }

    // Check if everything is ready and notify transaction list to reload
    private fun dataUpdated(updateBalance: Boolean = true) {
        // make sure balances are loaded
        if (!balancesLoaded) {
            Logger.d(Logger.LogTag.HomeVM, "dataUpdated: Balances not loaded yet")
            return
        }

        // make sure tokens are loaded
        if (!TokenStore.loadedAllTokens) {
            Logger.d(Logger.LogTag.HomeVM, "dataUpdated: Tokens not loaded yet")
            return
        }

        // make sure assets are loaded (SDK pushes them via updateSwapTokens)
        if (!TokenStore.swapAssetsLoaded) {
            Logger.d(Logger.LogTag.HomeVM, "dataUpdated: Swap assets not loaded yet")
            if (!swapAssetsRetryScheduled) {
                swapAssetsRetryScheduled = true
                swapAssetsRetryHandler.postDelayed({
                    swapAssetsRetryScheduled = false
                    if (!isDestroyed) dataUpdated(updateBalance)
                }, 5000)
            }
            return
        }

        if (updateBalance) {
            updateBalanceView(false)
        }

        delegate.get()?.transactionsUpdated(isUpdateEvent = false)
    }

    private fun updateBalanceView(accountChangedFromOtherScreens: Boolean) {
        delegate.get()?.updateBalance(accountChangedFromOtherScreens)
        return
    }

    private fun baseCurrencyChanged() {
        // Reload balance view
        updateBalanceView(false)
        // Reload tableview to make it clear as the tokens are not up to date
        delegate.get()?.transactionsUpdated(isUpdateEvent = false)
    }

    private fun accountChanged(fromHome: Boolean, isSavingTemporaryWallet: Boolean) {
        calledReady = false

        // make header empty like initialization view
        if (!fromHome) {
            delegate.get()?.updateHeaderCards(isSavingTemporaryWallet)
        }

        // update actions view
        delegate.get()?.configureAccountViews(
            shouldLoadNewWallets = !fromHome,
            skipSkeletonOnCache = fromHome
        )
        delegate.get()?.updateBalance(accountChangedFromOtherScreens = !fromHome)
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.BalanceChanged -> {
                dataUpdated()
                // The quantum readiness invitation appears and goes with the TON balance
                loadedAccountId?.let(::loadInfoBanners)
            }

            WalletEvent.TokensChanged -> {
                dataUpdated()
            }

            WalletEvent.BaseCurrencyChanged -> {
                baseCurrencyChanged()
            }

            is WalletEvent.AccountWillChange -> {
                if (!mode.isScreenActive || loadedAccountId == WalletCore.nextAccountId) return
                delegate.get()?.accountWillChange(walletEvent.fromHome)
                updateBalanceView(!walletEvent.fromHome)
            }

            is WalletEvent.AccountChanged -> {
                if (!mode.isScreenActive || loadedAccountId == AccountStore.activeAccountId) return
                accountChanged(walletEvent.fromHome, walletEvent.isSavingTemporaryAccount)
            }

            is WalletEvent.AccountNameChanged -> {
                delegate.get()?.accountRenamed(walletEvent.accountId, walletEvent.accountName)
                dataUpdated()
            }

            WalletEvent.AccountSavedAddressesChanged -> {
                dataUpdated()
            }

            WalletEvent.StakingDataUpdated -> {
                delegate.get()?.stakingDataUpdated()
                dataUpdated()
            }

            WalletEvent.AssetsAndActivityDataUpdated -> {
                dataUpdated()
            }

            WalletEvent.WideLayoutChanged -> {
                delegate.get()?.wideLayoutChanged()
            }

            WalletEvent.NetworkConnected -> {
                if (waitingForNetwork) {
                    waitingForNetwork = false
                    delegate.get()?.loadStakingData()
                    DappsStore.refresh(showingAccountId)
                }
            }

            WalletEvent.NetworkDisconnected -> {
                waitingForNetwork = true
            }

            WalletEvent.NftCardUpdated -> {
                if (!mode.isScreenActive) return
                delegate.get()?.reloadCard()
            }

            WalletEvent.NftsUpdated -> {
                if (!mode.isScreenActive) return
                delegate.get()?.reloadTabs()
                dataUpdated()
            }

            WalletEvent.HomeNftCollectionsUpdated -> {
                if (!mode.isScreenActive) return
                delegate.get()?.reloadTabs()
            }

            WalletEvent.AccountConfigReceived -> {
                loadedAccountId?.let(::loadInfoBanners)
                delegate.get()?.accountConfigChanged()
            }

            is WalletEvent.CardMintingStateChanged -> {
                delegate.get()?.accountConfigChanged()
            }

            WalletEvent.SeasonalThemeChanged -> {
                delegate.get()?.seasonalThemeChanged()
            }

            WalletEvent.WalletCardTopLineChanged -> {
                delegate.get()?.walletCardTopLineChanged()
            }

            WalletEvent.ToolbarSettingsChanged, WalletEvent.ConfigReceived -> {
                if (walletEvent ==
                    WalletEvent.ConfigReceived
                ) {
                    loadedAccountId?.let(::loadInfoBanners)
                }
                delegate.get()?.cardActionsChanged()
            }

            is WalletEvent.AccountRemoved -> {
                when (mode) {
                    MScreenMode.Default -> {
                        if (AccountStore.isPushedTemporary) {
                            if (walletEvent.accountId == loadedAccountId) {
                                delegate.get()?.accountWillChange(fromHome = false)
                                accountChanged(fromHome = false, isSavingTemporaryWallet = false)
                            } else {
                                delegate.get()?.updateHeaderCards(false)
                            }
                        } else {
                            delegate.get()?.updateHeaderCards(false)
                        }
                    }

                    is MScreenMode.SingleWallet -> {
                        if (walletEvent.accountId == loadedAccountId) {
                            delegate.get()?.removeScreenFromStack()
                        }
                        // else: doesn't matter
                    }
                }
            }

            is WalletEvent.ByChainUpdated -> {
                delegate.get()?.apply {
                    reloadCardAddress(walletEvent.accountId)
                    loadInfoBanners(walletEvent.accountId)
                    cardActionsChanged()
                }
            }

            is WalletEvent.WalletVersionsChanged -> {
                if (walletEvent.accountId == loadedAccountId) loadInfoBanners(walletEvent.accountId)
            }

            WalletEvent.AccountsReordered -> {
                delegate.get()?.updateHeaderCards(false)
                delegate.get()?.configureAccountViews(
                    shouldLoadNewWallets = true,
                    skipSkeletonOnCache = false
                )
            }

            else -> {}
        }
    }

    companion object {
        // Tokens, Balance and Staking data of the account are loaded or not
        fun isGeneralDataAvailable(accountId: String?, account: MAccount?): Boolean =
            TokenStore.swapAssetsLoaded &&
                TokenStore.loadedAllTokens &&
                !BalanceStore.getBalances(accountId).isNullOrEmpty() &&
                (
                    account?.isMainnet != true ||
                        StakingStore.getStakingState(accountId ?: "") != null ||
                        WGlobalStorage.getAccountTonAddress(accountId ?: "") == null
                    )
    }
}
