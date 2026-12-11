package io.mywallet.app_air.airasframework.splash

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Canvas
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.core.graphics.createBitmap
import androidx.core.net.toUri
import androidx.core.view.isVisible
import io.mywallet.app_air.airasframework.AirAsFrameworkApplication
import io.mywallet.app_air.airasframework.MainWindow
import io.mywallet.app_air.ledger.screens.ledgerConnect.LedgerConnectVC
import io.mywallet.app_air.sqscan.screen.QrScannerDialog
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentNavigation
import io.mywallet.app_air.uiagent.viewControllers.agent.views.bindAgentSearchDictation
import io.mywallet.app_air.uiagent.viewControllers.threadList.AgentThreadListVC
import io.mywallet.app_air.uiassets.viewControllers.hiddenNFTs.HiddenNFTsVC
import io.mywallet.app_air.uiassets.viewControllers.nft.NftVC
import io.mywallet.app_air.uiassets.viewControllers.renew.RenewVC
import io.mywallet.app_air.uiassets.viewControllers.token.TokenVC
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.base.ITabsVC
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WNavigationController.PresentationConfig
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.base.executeWithLowPriority
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.extensions.startActivityCatching
import io.mywallet.app_air.uicomponents.helpers.AnimationSuspension
import io.mywallet.app_air.uicomponents.helpers.PopupHelpers
import io.mywallet.app_air.uicomponents.helpers.RevealUpdates
import io.mywallet.app_air.uicomponents.widgets.fadeOut
import io.mywallet.app_air.uicomponents.widgets.hideKeyboard
import io.mywallet.app_air.uicreatewallet.viewControllers.addAccountOptions.AddAccountOptionsVC
import io.mywallet.app_air.uicreatewallet.viewControllers.importViewWallet.ImportViewWalletVC
import io.mywallet.app_air.uicreatewallet.viewControllers.intro.IntroVC
import io.mywallet.app_air.uicreatewallet.viewControllers.walletAdded.WalletAddedVC
import io.mywallet.app_air.uicreatewallet.viewControllers.wordCheck.WordCheckVC
import io.mywallet.app_air.uiinappbrowser.InAppBrowserVC
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeConfirmVC
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeViewState
import io.mywallet.app_air.uiportfolio.viewControllers.portfolio.PortfolioVC
import io.mywallet.app_air.uireceive.ReceiveVC
import io.mywallet.app_air.uisend.send.MultisendLauncher
import io.mywallet.app_air.uisend.send.SellVC
import io.mywallet.app_air.uisend.send.SellWithCardLauncher
import io.mywallet.app_air.uisend.send.SendVC
import io.mywallet.app_air.uisend.send.SendVC.InitialValues
import io.mywallet.app_air.uisettings.viewControllers.appInfo.AppInfoVC
import io.mywallet.app_air.uisettings.viewControllers.appearance.AppearanceVC
import io.mywallet.app_air.uisettings.viewControllers.assetsAndActivities.AssetsAndActivitiesVC
import io.mywallet.app_air.uisettings.viewControllers.connectedApps.ConnectedAppsVC
import io.mywallet.app_air.uisettings.viewControllers.language.LanguageVC
import io.mywallet.app_air.uisettings.viewControllers.mfa.MfaRecoveryVC
import io.mywallet.app_air.uisettings.viewControllers.mintCard.MintCardVC
import io.mywallet.app_air.uisettings.viewControllers.notificationSettings.NotificationSettingsVC
import io.mywallet.app_air.uisettings.viewControllers.userResponsibility.UserResponsibilityVC
import io.mywallet.app_air.uisettings.viewControllers.walletVersions.WalletVersionsVC
import io.mywallet.app_air.uistake.earn.EarnRootVC
import io.mywallet.app_air.uistake.staking.StakingVC
import io.mywallet.app_air.uistake.staking.StakingViewModel
import io.mywallet.app_air.uiswap.screens.swap.SwapVC
import io.mywallet.app_air.uiswap.screens.swap.helpers.SwapHelpers
import io.mywallet.app_air.uitonconnect.DappRequestNavigationController
import io.mywallet.app_air.uitonconnect.TonConnectController
import io.mywallet.app_air.uitonconnect.viewControllers.connect.TonConnectRequestConnectVC
import io.mywallet.app_air.uitonconnect.viewControllers.send.requestSend.TonConnectRequestSendVC
import io.mywallet.app_air.uitransaction.viewControllers.transaction.TransactionVC
import io.mywallet.app_air.uitransaction.viewControllers.transactionList.TransactionListVC
import io.mywallet.app_air.walletbasecontext.R as BaseR
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.LogMessage
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.theme.NftAccentColors
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.DeeplinkOpenSource
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcontext.WalletContextManagerDelegate
import io.mywallet.app_air.walletcontext.cacheStorage.WCacheStorage
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.BiometricHelpers
import io.mywallet.app_air.walletcontext.helpers.WordCheckMode
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcontext.models.MWalletSettingsViewMode
import io.mywallet.app_air.walletcontext.secureStorage.WSecureStorage
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcontext.utils.ensureMainThread
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.addons.CoreAddon
import io.mywallet.app_air.walletcore.api.activateAccount
import io.mywallet.app_air.walletcore.api.callWhenAccountsCanBeAdded
import io.mywallet.app_air.walletcore.api.resetAccounts
import io.mywallet.app_air.walletcore.deeplink.Deeplink
import io.mywallet.app_air.walletcore.deeplink.DeeplinkNavigator
import io.mywallet.app_air.walletcore.deeplink.DeeplinkParser
import io.mywallet.app_air.walletcore.helpers.DappDeeplinkReturnTracker
import io.mywallet.app_air.walletcore.helpers.TonConnectHelper
import io.mywallet.app_air.walletcore.models.InAppBrowserConfig
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.MScreenMode
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiConnectionType
import io.mywallet.app_air.walletcore.moshi.ApiNft
import io.mywallet.app_air.walletcore.moshi.MApiSwapAsset
import io.mywallet.app_air.walletcore.moshi.ReturnStrategy
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadSummary
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.DApp.TonConnectHandleDeepLink
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import io.mywallet.app_air.walletcore.splitAttributionDeeplink
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.DappsStore
import io.mywallet.app_air.walletcore.stores.NftStore
import io.mywallet.app_air.walletcore.stores.RestrictedFeature
import io.mywallet.app_air.walletcore.stores.StakingStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import io.mywallet.app_air.walletcore.utils.jsonObject
import io.mywallet.uihome.home.HomeVC
import io.mywallet.uihome.home.views.header.WalletCardView
import io.mywallet.uihome.tabletTabs.TabletTabsVC
import io.mywallet.uihome.tabs.BaseTabsVC
import io.mywallet.uihome.tabs.PhoneTabsVC
import io.mywallet.uihome.walletsTabs.WalletsTabsVC
import java.io.UnsupportedEncodingException
import java.lang.ref.WeakReference
import java.net.URLEncoder

class SplashVC(context: Context) :
    WViewController(context),
    WalletContextManagerDelegate,
    DeeplinkNavigator,
    WalletCore.UpdatesObserver,
    WalletCore.EventObserver {
    @Suppress("ktlint:standard:property-naming")
    override val TAG = "Splash"

    override val shouldDisplayTopBar = false
    override val shouldKeepWalletEventSubscription = true

    private data class PendingDeeplink(val deeplink: Deeplink, val source: DeeplinkOpenSource)

    companion object {
        private const val UNLOCK_HOME_RENDER_TIMEOUT_MS = 1500L

        // Pending deeplink url when launching the app using a deeplink, before creating Splash instance
        private var pendingDeeplink: PendingDeeplink? = null
        var sharedInstance: DeeplinkNavigator? = null

        fun setPendingDeeplink(deeplink: Deeplink) {
            pendingDeeplink = PendingDeeplink(deeplink, DeeplinkOpenSource.OS_EXTERNAL)
        }
    }

    private var appIsUnlocked = false

    @Suppress("ktlint:standard:backing-property-naming")
    private var _isWalletReady = false

    // Pending deeplink to run after the wallet is ready
    private var nextDeeplink: PendingDeeplink? = null

    // Retries an activation skipped while another one ran
    private var pendingActivationRetry: (() -> Unit)? = null

    private var isWindowDestroyed = false

    // `view.post` does not run while this screen's view is detached under the tabs
    private val mainHandler = Handler(Looper.getMainLooper())
    private var openingSingleWalletWithAddress: String? = null
    private var tonConnectController: TonConnectController? = null

    init {
        sharedInstance = this
        if (pendingDeeplink != null) {
            nextDeeplink = pendingDeeplink
            pendingDeeplink = null
        }
    }

    override fun setupViews() {
        super.setupViews()
        // Handle possible deep-links right after screen load (like switch to classic on first app launch)
        handleDeeplinkIfRequired()
        updateTheme()
        WalletCore.subscribeToApiUpdates(ApiUpdate.ApiUpdateDappLoading::class.java, this)
        // Subscribed with the window, so requests that arrive before unlock are kept until it, not dropped
        tonConnectController = TonConnectController(window!!).also { it.onCreate() }
        WalletCore.registerObserver(this)
    }

    fun onWindowDestroy() {
        isWindowDestroyed = true
        mainHandler.removeCallbacksAndMessages(null)
        pendingActivationRetry = null
        WalletCore.unsubscribeFromApiUpdates(ApiUpdate.ApiUpdateDappLoading::class.java, this)
        tonConnectController?.onDestroy()
        tonConnectController = null
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.Background.color)
    }

    // Presents the view controllers even before bridge becomes ready, to reduce the app start-up time
    var preloadedScreen: WCacheStorage.InitialScreen? = null
    fun preloadScreens() {
        preloadedScreen = null
        view.post {
            // insets should be loaded first
            if (WalletCore.isBridgeReady) return@post // Bridge got ready during view.post process!
            WCacheStorage.getInitialScreen()?.let {
                when (it) {
                    WCacheStorage.InitialScreen.INTRO -> {
                        if (WGlobalStorage.accountIds().isNotEmpty()) return@post
                        presentIntro(network = MBlockchainNetwork.MAINNET)
                        preloadedScreen = WCacheStorage.InitialScreen.INTRO
                    }

                    WCacheStorage.InitialScreen.HOME -> {
                        return@post
                    }

                    WCacheStorage.InitialScreen.LOCK -> {
                        val accountIds = WGlobalStorage.accountIds()
                        if (accountIds.isEmpty()) return@post
                        WalletCore.preloadAccount(
                            WGlobalStorage.getActiveAccountId() ?: accountIds.first()
                        )
                        presentTabsAndLockScreen()
                        preloadedScreen = WCacheStorage.InitialScreen.LOCK
                    }
                }
            }
        }
    }

    fun bridgeIsReady() {
        Logger.i(Logger.LogTag.AIR_APPLICATION, "bridgeIsReady: Activating account")
        val accountIds = WGlobalStorage.accountIds()
        if (accountIds.isEmpty()) {
            // Reset and make sure nothing is cached (to handle corrupted global storage conditions)
            resetToIntro()
            return
        }
        var activeAccountId = WGlobalStorage.getActiveAccountId()
        if (nextDeeplink?.deeplink?.accountAddress != null) {
            // Switch to the deeplink account
            val resolvedAccountId =
                AccountStore.accountIdByAddress(nextDeeplink?.deeplink?.accountAddress)
            if (resolvedAccountId != null && accountIds.contains(resolvedAccountId)) {
                activeAccountId = resolvedAccountId
            } else if (nextDeeplink?.deeplink !is Deeplink.NotificationUrl) {
                nextDeeplink = null
            }
        }
        activateAccount(
            accountIds = accountIds,
            activeAccountId = activeAccountId,
            isActivatedInSDK = false
        )
        AccountStore.removeTemporaryAccounts()
    }

    // Activates an account. Handles corrupted storage data.
    fun activateAccount(
        accountIds: Array<String>,
        activeAccountId: String?,
        isActivatedInSDK: Boolean
    ) {
        val activatingAccountId = activeAccountId ?: accountIds.first()
        WalletCore.activateAccount(
            activatingAccountId,
            notifySDK = !isActivatedInSDK,
            onSkipped = {
                pendingActivationRetry = {
                    val currentAccountIds = WGlobalStorage.accountIds()
                    if (currentAccountIds.isNotEmpty()) {
                        activateAccount(
                            currentAccountIds,
                            WGlobalStorage.getActiveAccountId(),
                            false
                        )
                    }
                }
            }
        ) { res, err ->
            if (err?.type == MBridgeError.Type.BRIDGE_INTERRUPTED) {
                Logger.i(
                    Logger.LogTag.ACCOUNT,
                    "activateAccount: bridge interrupted; waiting for replacement bridge"
                )
            } else if (res == null || err != null) {
                /* Should not happen normally,
                    Probably failed it's due to partial account removal somehow,
                    Let's recover. */

                // Cancel any deep-links
                nextDeeplink = null

                // Remove the corrupted account from the queue
                val nextTryAccountIds = accountIds.filter { it != activeAccountId }.toTypedArray()
                if (nextTryAccountIds.isNotEmpty()) {
                    // Try the next accessible accountId
                    val nextTryAccountId = nextTryAccountIds.first()
                    Logger.d(
                        Logger.LogTag.ACCOUNT,
                        "activateAccount: Failed to load accountId=$activatingAccountId, trying nextAccountId=$nextTryAccountId"
                    )
                    AccountStore.removeAccount(
                        activatingAccountId,
                        null,
                        null,
                        onCompletion = { _, _ ->
                            activateAccount(
                                accountIds = nextTryAccountIds,
                                activeAccountId = nextTryAccountId,
                                isActivatedInSDK = false
                            )
                        }
                    )
                } else {
                    // No more accounts left, let's reset
                    Logger.d(
                        Logger.LogTag.ACCOUNT,
                        "activateAccount: Reset accounts on splash error"
                    )
                    StakingStore.wipeData()
                    resetToIntro()
                }
            } else {
                // Everything is fine, let's go!
                // Swap assets arrive via SDK `updateSwapTokens` (catalog/prices or legacy /swap/assets).
                if (preloadedScreen == null) {
                    if (!WGlobalStorage.isPasscodeSet()) appIsUnlocked = true
                    presentTabsAndLockScreen()
                }
            }
            WalletCore.checkPendingBridgeTasks()
        }
    }

    private fun presentIntro(network: MBlockchainNetwork) {
        if (preloadedScreen == WCacheStorage.InitialScreen.INTRO) return
        val window = window ?: return
        val navigationController = WNavigationController(window)
        navigationController.setRoot(IntroVC(context, network))
        window.replace(navigationController, false)
        Logger.i(Logger.LogTag.AIR_APPLICATION, "presentIntro: Done")
    }

    private fun presentTabsAndLockScreen(onPresented: ((BaseTabsVC) -> Unit)? = null) {
        val window = window ?: return
        val tabsNav = WNavigationController(window)
        val tabsVC: BaseTabsVC =
            if (window.isWideLayout) TabletTabsVC(context) else PhoneTabsVC(context)
        tabsNav.setRoot(tabsVC)
        tabsVC.view.isVisible = appIsUnlocked
        window.replace(tabsNav, appIsUnlocked, onCompletion = {
            Logger.i(Logger.LogTag.AIR_APPLICATION, "presentTabsAndLockScreen: Done")
            if (appIsUnlocked) onPresented?.invoke(tabsVC) else presentLockScreen()
        })
    }

    // Rebuilds the screens in the new language over the running bridge; false when there are no tabs to rebuild
    fun reloadForLanguageChange(): Boolean {
        val window = window ?: return false
        val tabsVC = tabsVC
        if (tabsVC == null || !WalletCore.isBridgeReady || AccountStore.activeAccount == null) {
            return false
        }
        // Phone tabs push Language over the main stack, tablet tabs into the Settings tab's stack
        val reopensLanguage = listOfNotNull(
            tabsVC.mainNavigationController,
            tabsVC.activeNavigationController
        ).any { it.viewControllers.lastOrNull() is LanguageVC }
        window.forceStatusBarLight = null
        window.forceBottomBarLight = null
        window.updateLayoutDirection()
        presentTabsAndLockScreen { newTabsVC ->
            if (reopensLanguage) newTabsVC.switchToSettings(LanguageVC(context), animated = false)
        }
        return true
    }

    private fun resetToIntro() {
        WalletCore.resetAccounts { didReset, error ->
            if (didReset == false && error == null) {
                Logger.i(
                    Logger.LogTag.ACCOUNT,
                    "resetToIntro: A wallet was added during the reset; keeping it"
                )
                return@resetAccounts
            }
            if (didReset != true || error != null) {
                Logger.e(
                    Logger.LogTag.ACCOUNT,
                    "resetToIntro: SDK reset failed didReset=$didReset error=$error; preserving wallet storage"
                )
                window?.topViewController?.showAlert(
                    LocaleController.getString("Error"),
                    (error ?: MBridgeError.Type.UNKNOWN).toLocalized
                )
                return@resetAccounts
            }
            WGlobalStorage.deleteAllWallets()
            WSecureStorage.deleteAllWalletValues()
            appIsUnlocked = true
            presentIntro(MBlockchainNetwork.MAINNET)
        }
    }

    override fun restartApp() {
        // Make sure we are on splash screen
        val navCount = window?.navigationControllers?.size ?: 1
        if (navCount > 1) {
            for (i in (navCount - 2) downTo 1) {
                window?.dismissNav(i)
            }
            window?.dismissLastNav {
                restartApp()
            }
            window?.navigationControllers[0]?.visibility = View.INVISIBLE
            return
        }
        // Reset app
        window?.forceStatusBarLight = null
        window?.forceBottomBarLight = null
        window?.updateLayoutDirection()
        (window as? MainWindow)?.restartBridge(forcedRecreation = true)
    }

    override fun getAddAccountVC(network: MBlockchainNetwork): WViewController =
        AddAccountOptionsVC(context, network = network, isOnIntro = false)

    override fun getWalletAddedVC(isNew: Boolean, importedAccountsCount: Int): Any =
        WalletAddedVC(context, isNew, importedAccountsCount)

    override fun getWordCheckVC(
        network: MBlockchainNetwork,
        words: Array<String>,
        initialWordIndices: List<Int>,
        mode: WordCheckMode
    ): Any = WordCheckVC(context, network, words, initialWordIndices, mode)

    override fun getImportLedgerVC(network: MBlockchainNetwork): Any =
        LedgerConnectVC(context, LedgerConnectVC.Mode.AddAccount(network))

    override fun getAddViewAccountVC(network: MBlockchainNetwork): Any =
        ImportViewWalletVC(context, network, false)

    override fun getWalletsTabsVC(viewMode: MWalletSettingsViewMode): Any = WalletsTabsVC(
        context,
        viewMode
    )

    override fun getHiddenNftsVC(accountId: String): Any = HiddenNFTsVC(context, accountId)

    override fun getReceiveVC(
        chain: String,
        buyingTokenId: String?,
        isAccountSwitchable: Boolean
    ): Any? = ReceiveVC.createIfAvailable(
        context,
        MBlockchain.valueOfOrNull(chain),
        preferredBuyingTokenId = buyingTokenId,
        isAccountSwitchable = isAccountSwitchable
    )

    override fun themeChanged(animated: Boolean) {
        val context = window?.applicationContext ?: return

        val applyTheme = {
            AirAsFrameworkApplication.initTheme(context)
            window?.updateTheme()
        }

        if (animated) {
            animateThemeChange { applyTheme() }
        } else {
            applyTheme()
        }
    }

    override fun protectedModeChanged() {
        window?.updateProtectedView()
    }

    override fun lockScreen(startWithBiometrics: Boolean) {
        if (!appIsUnlocked || !WGlobalStorage.isPasscodeSet()) return
        presentLockScreen(startWithBiometrics)
    }

    private fun presentLockScreen(startWithBiometrics: Boolean = true) {
        val window = window ?: return
        WalletCardView.prefetchCardPlaceholder(window)
        // To prevent ui glitches, make sure window has background
        if (tabsVC?.view?.isVisible != true) {
            window.window?.decorView?.setBackgroundColor(WColor.Background.color)
        }
        // Make sure to dismiss all popups or dialogs when presenting lock screen
        PopupHelpers.dismissAllPopups()
        dismissActiveDialogs()
        window.topViewController?.dismissActiveDialogs()
        view.hideKeyboard()
        appIsUnlocked = false
        CoreAddon.all.forEach { it.onAppLocked() }
        val passcodeConfirmVC = PasscodeConfirmVC(
            context,
            PasscodeViewState.Default(
                LocaleController.getString("Unlock"),
                LocaleController.getString(
                    (
                        if (WGlobalStorage.isAnyBiometricActivated() &&
                            BiometricHelpers.canAuthenticate(window)
                        ) {
                            "Enter passcode or use fingerprint"
                        } else {
                            "Enter Passcode"
                        }
                        )
                ),
                showNavBar = false,
                light = !NftAccentColors.veryBrightColors.contains(WColor.Tint.color),
                showMotionBackgroundDrawable = true,
                animated = true,
                startWithBiometrics = startWithBiometrics,
                isUnlockScreen = true
            ),
            task = {
                // After unlock:
                window.forceStatusBarLight = null
                window.forceBottomBarLight = null
                val unlockTabsVC = tabsVC
                unlockTabsVC?.setHomeAnimationsSuspended(true)
                unlockTabsVC?.view?.let { AnimationSuspension.suspend(it) }
                window.preparePreviousNavigationControllerForDisplay()
                unlockTabsVC?.view?.isVisible = true
                var dismissalRequested = false
                lateinit var renderTimeout: Runnable
                val dismissLockScreen = {
                    if (!dismissalRequested) {
                        dismissalRequested = true
                        window.windowView.removeCallbacks(renderTimeout)
                        val revealedView = unlockTabsVC?.navigationController ?: unlockTabsVC?.view
                        revealedView?.let { RevealUpdates.hold(it) }
                        val isDismissing = window.dismissLastNav(
                            WWindow.DismissAnimation.SCALE_OUT,
                            onCompletion = {
                                unlockTabsVC?.view?.let { AnimationSuspension.resume(it) }
                                // The container shown now, which a rotation may have swapped for `unlockTabsVC`
                                tabsVC?.setHomeAnimationsSuspended(false)
                                revealedView?.let { RevealUpdates.release(it) }
                                appIsUnlocked = true
                                handleDeeplinkIfRequired()
                                window.doPendingTasks()
                            }
                        )
                        if (!isDismissing) revealedView?.let { RevealUpdates.release(it) }
                    }
                    Unit
                }
                renderTimeout = Runnable { dismissLockScreen() }
                window.windowView.postDelayed(
                    renderTimeout,
                    UNLOCK_HOME_RENDER_TIMEOUT_MS
                )
                if (unlockTabsVC?.doOnHomeInitialContentRendered(dismissLockScreen) != true) {
                    dismissLockScreen()
                }
            },
            allowedToCancel = false
        )
        val navigationController = WNavigationController(
            window,
            PresentationConfig(style = WNavigationController.PresentationStyle.ForceFullScreen)
        )
        navigationController.setRoot(passcodeConfirmVC)
        window.present(
            navigationController,
            presentAnimation = WWindow.PresentAnimation.ScaleIn,
            onCompletion = {
                // Lock-screen is on, remove unnecessary window background
                window.window?.decorView?.background = null
                (nextDeeplink?.deeplink as? Deeplink.E2EUnlock)?.let {
                    handle(it, DeeplinkOpenSource.OS_EXTERNAL)
                }
                executeWithLowPriority { tabsVC?.prepareHomeStack() }
            }
        )
    }

    override fun isAppUnlocked(): Boolean = appIsUnlocked

    override fun handleDeeplink(deeplink: String, source: DeeplinkOpenSource): Boolean {
        val attributed = splitAttributionDeeplink(deeplink)
        val parsedDeeplink = if (attributed.isGet) {
            null
        } else {
            DeeplinkParser.parse(
                attributed.url.toUri()
            )
        }
        attributed.captureIfAdmitted(context.applicationContext, parsedDeeplink, source)
        if (attributed.isGet) return true
        nextDeeplink = parsedDeeplink?.let { PendingDeeplink(it, source) }
        val isAValidDeeplink = parsedDeeplink != null
        handleDeeplinkIfRequired()
        return isAValidDeeplink
    }

    override fun showError(error: String?) {
        val message = error
            ?.let { raw -> MBridgeError.Type.entries.firstOrNull { it.errorName == raw } }
            ?.toLocalized
            ?: error?.let { LocaleController.getString(it) }
            ?: MBridgeError.Type.UNKNOWN.toLocalized
        showAlertOverTopVC(LocaleController.getString("Error"), message)
    }

    override fun openASingleWallet(
        network: MBlockchainNetwork,
        addressByChainString: Map<String, String>,
        name: String?
    ) {
        if (addressByChainString.isEmpty()) {
            showAlertOverTopVC(
                LocaleController.getString("Error"),
                LocaleController.getString("\$no_valid_view_addresses")
            )
            return
        }

        val addressByChain = mutableMapOf<MBlockchain, String>()
        addressByChainString.forEach { (chainStr, address) ->
            val blockchain = MBlockchain.valueOfOrNull(chainStr) ?: return@forEach
            addressByChain[blockchain] = address
        }

        if (addressByChain.isEmpty()) {
            showAlertOverTopVC(
                LocaleController.getString("Error"),
                LocaleController.getString("\$no_valid_view_addresses")
            )
            return
        }

        if (openingSingleWalletWithAddress == addressByChainString.values.firstOrNull()) return

        openingSingleWalletWithAddress = addressByChainString.values.firstOrNull()
        val accountIds = WGlobalStorage.accountIds()
        accountIds.forEach { existingAccountId ->
            val existingAccount = AccountStore.accountById(existingAccountId)
            if (existingAccount?.addressByChain?.entries?.containsAll(
                    addressByChainString.entries
                ) ==
                true
            ) {
                WalletCore.activateAccount(
                    accountId = existingAccountId,
                    notifySDK = true,
                    isPushedTemporary = true
                ) { _, err ->
                    if (err != null) {
                        openingSingleWalletWithAddress = null
                        return@activateAccount
                    }
                    window?.dismissToRoot {
                        WalletCore.notifyEvent(
                            WalletEvent.AccountChangedInApp(
                                persistedAccountsModified = false
                            )
                        )
                        openSingleWalletHome(existingAccountId)
                        openingSingleWalletWithAddress = null
                    }
                }
                return
            }
        }
        importTemporaryAccount(
            network = network,
            addressByChain = addressByChain,
            name = name
        )
    }

    override fun requestNotificationPermission(onResult: (Boolean) -> Unit) {
        val window = window ?: return onResult(false)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            onResult(false)
            return
        }
        window.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS)) {
                _,
                results
            ->
            onResult(results.firstOrNull() == PackageManager.PERMISSION_GRANTED)
        }
    }

    override fun walletIsReady() {
        _isWalletReady = true
        val window = window
        // Home can report readiness mid-layout; navigating then would change the same view tree
        if (window?.windowView?.isInLayout == true) {
            window.windowView.post {
                if (_isWalletReady && this.window === window) {
                    handleDeeplinkIfRequired()
                    window.doPendingTasks()
                }
            }
            return
        }
        handleDeeplinkIfRequired()
        window?.doPendingTasks()
    }

    override fun isWalletReady(): Boolean = _isWalletReady

    private fun handleDeeplinkIfRequired() {
        if (window?.presentPendingPresentationNav() == true) {
            nextDeeplink = null
            return
        }
        nextDeeplink?.let { handle(it.deeplink, it.source) }
    }

    override fun recreateBridge() {
        ensureMainThread {
            val mainWindow = window as? MainWindow
            if (mainWindow == null) {
                Logger.e(
                    Logger.LogTag.AIR_APPLICATION,
                    "recreateBridge: no MainWindow, cannot restart bridge"
                )
                return@ensureMainThread
            }
            _isWalletReady = false
            preloadedScreen = null
            mainWindow.restartBridge(forcedRecreation = true)
        }
    }

    override fun bindQrCodeButton(
        context: Context,
        button: View,
        onResult: (String) -> Unit,
        parseDeepLinks: Boolean
    ) {
        button.setOnClickListener {
            QrScannerDialog.build(context) {
                val text = it.trim()
                var address = text
                if (parseDeepLinks) {
                    val deeplink = runCatching { DeeplinkParser.parse(text.toUri()) }.getOrNull()
                    if (deeplink is Deeplink.Invoice) {
                        address = deeplink.address
                    }
                }
                onResult(address)
            }.show()
        }
    }

    override fun bindSearchDictation(
        field: FrameLayout,
        input: EditText,
        isMicrophoneShownAtRest: Boolean
    ) {
        bindAgentSearchDictation(field, input, isMicrophoneShownAtRest)
    }

    private fun showAlertOverTopVC(title: String?, text: CharSequence) {
        if (!appIsUnlocked) return
        window?.topViewController?.apply {
            showAlert(title, text)
        }
    }

    override fun handle(deeplink: Deeplink) {
        handle(deeplink, DeeplinkOpenSource.OS_EXTERNAL)
    }

    private fun handle(deeplink: Deeplink, source: DeeplinkOpenSource) {
        if (deeplink is Deeplink.E2EResetProviderTerms) {
            nextDeeplink = null
            // Only from outside the app: not from a QR scan or the in-app browser
            if (source == DeeplinkOpenSource.OS_EXTERNAL) {
                WGlobalStorage.resetProviderTerms()
            }
            return
        }
        if (deeplink is Deeplink.E2EScanResult) {
            nextDeeplink = null
            // Only from outside the app: not from a QR scan or the in-app browser
            if (source == DeeplinkOpenSource.OS_EXTERNAL) {
                QrScannerDialog.setNextScanResultForTests(deeplink.data)
            }
            return
        }
        if (deeplink is Deeplink.E2EUnlock) {
            nextDeeplink = null
            // Only from outside the app: not from a QR scan or the in-app browser
            if (source != DeeplinkOpenSource.OS_EXTERNAL) return
            val next = deeplink.next
                ?.let { DeeplinkParser.parse(it.toUri()) }
                ?.takeIf { it !is Deeplink.E2EUnlock }
            if (appIsUnlocked) {
                next?.let { handle(it, source) }
                return
            }
            val lockScreen = window?.topViewController as? PasscodeConfirmVC
            // The startup activation ends in `AccountChanged`, which pops the screen unlocked into
            if (lockScreen == null || !WalletCore.isBridgeReady ||
                WalletCore.nextAccountId != null
            ) {
                nextDeeplink = PendingDeeplink(deeplink, source)
            } else {
                // Queued first, so the unlock opens it
                nextDeeplink = next?.let { PendingDeeplink(it, source) }
                lockScreen.enterPasscodeForTests(deeplink.passcode)
            }
            return
        }
        if (!_isWalletReady) {
            nextDeeplink = PendingDeeplink(deeplink, source)
            return
        }
        val isHandled = handleInstantDeeplinks(deeplink, source)
        if (isHandled) {
            nextDeeplink = null
            return
        }
        if (!isAppUnlocked() || window?.isPaused == true) {
            nextDeeplink = PendingDeeplink(deeplink, source)
            return
        }
        if (window?.presentPendingPresentationNav() == true) {
            nextDeeplink = null
            return
        }
        handleWalletReadyDeeplinks(deeplink, source)
    }

    /**
     * Opens a news item's discussion over the News tab and its tabs, or the tab's feed at a digest.
     * With the tab hidden, both open over the screen that shows.
     */
    private fun openNews(tabs: BaseTabsVC?, newsEventId: Int?, digestId: String?) {
        val hasSwitchedToNews = tabs?.switchToNews(digestId.takeIf { newsEventId == null }) == true
        val navigation = (if (hasSwitchedToNews) tabs?.mainNavigationController else null)
            ?: window?.navigationControllers?.lastOrNull()
            ?: return
        if (newsEventId != null) {
            AgentNavigation.openNewsChat(context, navigation, newsEventId, fromLink = true)
        } else if (!hasSwitchedToNews && digestId != null) {
            AgentNavigation.openNewsFeed(context, navigation, digestId)
        }
    }

    private val tabsVC: BaseTabsVC?
        get() =
            window
                ?.navigationControllers
                ?.firstOrNull()
                ?.viewControllers
                ?.firstOrNull() as? BaseTabsVC

    private fun openSingleWalletHome(accountId: String) {
        val homeVC = HomeVC(context, MScreenMode.SingleWallet(accountId))
        tabsVC?.mainNavigationController?.push(homeVC)
    }

    private fun handleInstantDeeplinks(deeplink: Deeplink, source: DeeplinkOpenSource): Boolean {
        when (deeplink) {
            is Deeplink.TonConnect2 -> {
                val uri = try {
                    encodeUriParams(deeplink.requestUri).toString()
                } catch (_: Throwable) {
                    return true
                }
                val returnStrategy = tonConnectReturnStrategy(deeplink.requestUri)
                val identifier = TonConnectHelper.generateId()
                DappDeeplinkReturnTracker.expectTonConnect(
                    appClientId = deeplink.requestUri.getQueryParameter("id"),
                    shouldReturn = returnStrategy == ReturnStrategy.Back &&
                        source == DeeplinkOpenSource.OS_EXTERNAL
                )
                WalletCore.call(
                    TonConnectHandleDeepLink(
                        url = uri,
                        isFromInAppBrowser = source == DeeplinkOpenSource.IN_APP_BROWSER,
                        identifier = identifier
                    )
                ) { resolvedReturnStrategy, err ->
                    if (err != null) {
                        return@call
                    }
                    handleReturnStrategy(resolvedReturnStrategy, source)
                }
                return true
            }

            is Deeplink.WalletConnect -> {
                WalletCore.call(
                    ApiMethod.DApp.WalletConnectHandleDeepLink(
                        deeplink.requestUri.toString(),
                        shouldReturnToDapp = source == DeeplinkOpenSource.OS_EXTERNAL
                    )
                ) { _, _ -> }
                return true
            }

            is Deeplink.WalletConnectPay -> {
                WalletCore.call(
                    ApiMethod.DApp.WalletConnectHandleDeepLink(
                        deeplink.requestUri.toString(),
                        shouldReturnToDapp = false
                    )
                ) { _, _ -> }
                return true
            }

            else -> {}
        }
        return false
    }

    private fun handleWalletReadyDeeplinks(deeplink: Deeplink, source: DeeplinkOpenSource) {
        val window = window ?: return
        if (deeplink.accountAddress != null) {
            val accountId = AccountStore.accountIdByAddress(deeplink.accountAddress)
            if (accountId == null) {
                if (deeplink !is Deeplink.NotificationUrl) {
                    nextDeeplink = null
                    return
                }
            } else {
                val prevAccountId = AccountStore.activeAccountId
                if (accountId != prevAccountId) {
                    val accountExistsInStorage = WGlobalStorage.accountIds().contains(accountId)
                    if (!accountExistsInStorage) {
                        // Account is already removed, ignore the deeplink!
                        nextDeeplink = null
                        return
                    }
                    // Switch to the deeplink account first
                    _isWalletReady = false
                    WalletCore.activateAccount(
                        accountId,
                        notifySDK = true
                    ) { res, err ->
                        if (res == null || err != null) {
                            // Switch account failed, Switch back!
                            prevAccountId?.let {
                                nextDeeplink = null
                                WalletCore.activateAccount(
                                    prevAccountId,
                                    notifySDK = true
                                ) { res, err ->
                                    if (res == null || err != null) {
                                        // Should not happen!
                                        Logger.e(
                                            Logger.LogTag.ACCOUNT,
                                            LogMessage.Builder()
                                                .append(
                                                    "activateAccount: Failed to switch to deeplink account",
                                                    LogMessage.MessagePartPrivacy.PUBLIC
                                                ).build()
                                        )
                                        throw Exception("Switch-Back Account Failure")
                                    }
                                    WalletCore.notifyEvent(
                                        WalletEvent.AccountChangedInApp(
                                            persistedAccountsModified = false
                                        )
                                    )
                                }
                            }
                        } else {
                            WalletCore.notifyEvent(
                                WalletEvent.AccountChangedInApp(
                                    persistedAccountsModified = false
                                )
                            )
                        }
                    }
                    return
                }
            }
        }
        val account = AccountStore.activeAccount
        if (account == null) {
            // Ignore deeplinks when the wallet is not ready yet
            nextDeeplink = null
            return
        }

        when (deeplink) {
            is Deeplink.Invoice -> {
                if (AccountStore.activeAccount?.accountType == MAccount.AccountType.VIEW) {
                    window.topViewController?.showAlert(
                        LocaleController.getString("Error"),
                        LocaleController.getString("Action is not possible on a view-only wallet.")
                    )
                    nextDeeplink = null
                    return
                }

                val error = LocaleController.getStringOrNull(
                    when {
                        deeplink.hasUnsupportedParams ->
                            "\$unsupported_deeplink_parameter"

                        deeplink.expiry?.let { System.currentTimeMillis() / 1000 > it } == true ->
                            "\$transfer_link_expired"

                        deeplink.comment != null && deeplink.binary != null ->
                            "\$transfer_text_and_bin_exclusive"

                        else -> null
                    }
                )

                error?.let {
                    showAlertOverTopVC(
                        LocaleController.getString("Error"),
                        error
                    )
                    nextDeeplink = null
                    return
                }

                val token =
                    deeplink.jetton?.let {
                        TokenStore.getToken(deeplink.jetton, true)
                    } ?: deeplink.token?.let {
                        TokenStore.getToken(deeplink.token, false)
                    } ?: TokenStore.getToken(TONCOIN_TOKEN_ID)

                val amountString = CoinUtils.toDecimalString(deeplink.amount, token?.decimals)

                val navVC = WNavigationController(
                    window,
                    PresentationConfig.PreferredFullScreen
                )
                navVC.setRoot(
                    SendVC(
                        context,
                        token?.tokenId,
                        InitialValues(
                            address = deeplink.address,
                            amount = amountString,
                            binary = deeplink.binary,
                            comment = deeplink.comment,
                            init = deeplink.init
                        ),
                        shouldRequireFreshAuth = source.requiresFreshAuth
                    )
                )
                window.present(navVC)
            }

            is Deeplink.Send -> {
                if (AccountStore.activeAccount?.accountType == MAccount.AccountType.VIEW) {
                    showAlertOverTopVC(
                        LocaleController.getString("Error"),
                        LocaleController.getString("Action is not possible on a view-only wallet.")
                    )
                    nextDeeplink = null
                    return
                }

                val error = LocaleController.getStringOrNull(
                    when {
                        deeplink.hasUnsupportedParams ->
                            "\$unsupported_deeplink_parameter"

                        deeplink.expiry?.let { System.currentTimeMillis() / 1000 > it } == true ->
                            "\$transfer_link_expired"

                        deeplink.comment != null && deeplink.binary != null ->
                            "\$transfer_text_and_bin_exclusive"

                        else -> null
                    }
                )

                error?.let {
                    showAlertOverTopVC(
                        LocaleController.getString("Error"),
                        error
                    )
                    nextDeeplink = null
                    return
                }

                val blockchain = deeplink.chain?.let { MBlockchain.valueOfOrNull(it) }
                val nativeTokenId = blockchain?.nativeTokenId

                val tokenId = deeplink.tokenId
                    ?.let { TokenStore.getToken(it, false)?.tokenId }
                    ?: nativeTokenId

                val token = TokenStore.getToken(tokenId)
                // The agent asks for the maximum the Send screen computes; no other link can
                val isMaxAmount = deeplink.amount == "all" && source == DeeplinkOpenSource.AGENT
                val amountString = deeplink.amount
                    ?.takeUnless { isMaxAmount }
                    ?.let { CoinUtils.toDecimalString(it, token?.decimals) }

                val navVC = WNavigationController(window, PresentationConfig.PreferredFullScreen)
                navVC.setRoot(
                    SendVC(
                        context,
                        tokenId,
                        InitialValues(
                            address = deeplink.address,
                            amount = amountString,
                            binary = deeplink.binary,
                            comment = deeplink.comment,
                            init = deeplink.init,
                            isMaxAmount = isMaxAmount
                        ),
                        shouldRequireFreshAuth = source.requiresFreshAuth
                    )
                )
                window.present(navVC)
            }

            is Deeplink.E2EUnlock,
            is Deeplink.E2EResetProviderTerms,
            is Deeplink.E2EScanResult -> {}

            is Deeplink.TonConnect2 -> {
                // Already handled
            }

            is Deeplink.WalletConnect -> {
                // Already handled in handleInstantDeeplinks
            }

            is Deeplink.WalletConnectPay -> {
                // Already handled in handleInstantDeeplinks
            }

            is Deeplink.Swap -> {
                if (!account.supportsSwap) {
                    showAlertOverTopVC(
                        null,
                        if (!account.isMainnet) {
                            LocaleController.getString("Swap is not supported in Testnet.")
                        } else if (AccountStore.activeAccount?.isHardware == true) {
                            LocaleController.getString("Swap is not yet supported by Ledger.")
                        } else {
                            LocaleController.getString("Swap is not supported on this account.")
                        }
                    )
                    nextDeeplink = null
                    return
                }
                val fromToken = TokenStore.getToken(deeplink.from)
                val toToken = TokenStore.getToken(deeplink.to)
                if (deeplink.amountOut != null && (
                        fromToken == null || toToken == null ||
                            fromToken.mBlockchain?.canSwapByBuyAmount != true ||
                            SwapHelpers.isCex(fromToken, toToken)
                        )
                ) {
                    showAlertOverTopVC(
                        null,
                        LocaleController.getString("\$swap_reverse_prohibited")
                    )
                    nextDeeplink = null
                    return
                }
                val swapVC = SwapVC(
                    context,
                    if (fromToken != null) MApiSwapAsset.from(fromToken) else null,
                    if (toToken != null) MApiSwapAsset.from(toToken) else null,
                    amountIn = deeplink.amountIn,
                    amountOut = deeplink.amountOut
                )
                val navVC = WNavigationController(window, PresentationConfig.PreferredFullScreen)
                navVC.setRoot(swapVC)
                window.present(navVC)
            }

            is Deeplink.Receive -> {
                if (!account.supportsReceiveScreen) {
                    window.topViewController?.showAlert(
                        LocaleController.getString("Error"),
                        LocaleController.getString("Action is not possible on a view-only wallet.")
                    )
                    nextDeeplink = null
                    return
                }
                val defaultChain = deeplink.chain?.let { chain ->
                    MBlockchain.valueOfOrNull(chain)?.takeIf { it.isSupported } ?: run {
                        nextDeeplink = null
                        return
                    }
                }
                val receiveVC = ReceiveVC.createIfAvailable(context, defaultChain) ?: return
                val navVC = WNavigationController(window, PresentationConfig.PreferredFullScreen)
                navVC.setRoot(receiveVC)
                window.present(navVC)
            }

            is Deeplink.BuyWithCard -> {
                // A link must not open what the buttons hide: Buy only on a chain the card ramp still serves
                val chain = account.onRampChain
                if (chain == null) {
                    nextDeeplink = null
                    return
                }
                if (!account.supportsBuyWithCard) {
                    showAlertOverTopVC(
                        null,
                        LocaleController.getString(
                            "Buying with card is not supported for this account."
                        )
                    )
                    nextDeeplink = null
                    return
                }
                val receiveVC = ReceiveVC.createIfAvailable(context, chain, true) ?: return
                val navVC = WNavigationController(window, PresentationConfig.PreferredFullScreen)
                navVC.setRoot(receiveVC)
                window.present(navVC)
            }

            is Deeplink.SellOnCard -> {
                if (!account.supportsSellOnCard) {
                    showAlertOverTopVC(
                        null,
                        LocaleController.getString(
                            "Selling to card is not supported for this account."
                        )
                    )
                    nextDeeplink = null
                    return
                }
                val topViewController = window.topViewController ?: run {
                    nextDeeplink = null
                    return
                }
                SellWithCardLauncher.launch(
                    caller = WeakReference(topViewController),
                    account = account,
                    tokenId = TONCOIN_TOKEN_ID
                )
            }

            is Deeplink.Offramp -> {
                if (ConfigStore.isRestricted(RestrictedFeature.OFF_RAMP)) {
                    nextDeeplink = null
                    return
                }
                if (!source.canRouteOfframp) {
                    showAlertOverTopVC(
                        LocaleController.getString("Error"),
                        LocaleController.getString("\$unsupported_deeplink_parameter")
                    )
                    nextDeeplink = null
                    return
                }

                if (!account.supportsBuyWithCard) {
                    window.topViewController?.showAlert(
                        LocaleController.getString("Error"),
                        LocaleController.getString("Action is not possible on a view-only wallet.")
                    )
                    nextDeeplink = null
                    return
                }

                val depositAddress = deeplink.depositWalletAddress
                if (depositAddress.isNullOrEmpty()) {
                    showAlertOverTopVC(
                        LocaleController.getString("Error"),
                        LocaleController.getString("\$missing_offramp_deposit_address")
                    )
                    nextDeeplink = null
                    return
                }

                val tokenId = mapOfframpTokenId(deeplink.baseCurrencyCode)
                if (tokenId == null) {
                    showAlertOverTopVC(
                        LocaleController.getString("Error"),
                        LocaleController.getString("\$unsupported_deeplink_parameter")
                    )
                    nextDeeplink = null
                    return
                }

                val blockchain = TokenStore.getToken(tokenId)?.mBlockchain
                if (blockchain?.isOfframpSupported != true) {
                    showAlertOverTopVC(
                        LocaleController.getString("Error"),
                        LocaleController.getString("Selling is not supported for this token.")
                    )
                    nextDeeplink = null
                    return
                }

                if (!blockchain.isValidAddress(depositAddress) && !blockchain.isValidDNS(
                        depositAddress
                    )
                ) {
                    showAlertOverTopVC(
                        LocaleController.getString("Error"),
                        LocaleController.getString("\$unsupported_deeplink_parameter")
                    )
                    nextDeeplink = null
                    return
                }

                window.dismissToRoot {
                    val navVC =
                        WNavigationController(window, PresentationConfig.PreferredFullScreen)
                    if (source.requiresFreshAuth) {
                        navVC.setRoot(
                            SendVC(
                                context,
                                tokenId,
                                InitialValues(
                                    address = depositAddress,
                                    amount = deeplink.baseCurrencyAmount,
                                    comment = deeplink.depositWalletAddressTag
                                ),
                                shouldRequireFreshAuth = source.requiresFreshAuth
                            )
                        )
                    } else {
                        navVC.setRoot(
                            SellVC(
                                context,
                                tokenId,
                                SellVC.InitialValues(
                                    address = depositAddress,
                                    amount = deeplink.baseCurrencyAmount,
                                    comment = deeplink.depositWalletAddressTag
                                )
                            )
                        )
                    }
                    window.present(navVC)
                }
            }

            is Deeplink.Stake -> {
                if (AccountStore.activeAccount?.isMainnet != true) {
                    showAlertOverTopVC(
                        null,
                        LocaleController.getString("Staking is not supported in Testnet.")
                    )
                    nextDeeplink = null
                    return
                }
                val navVC = WNavigationController(window, PresentationConfig.PreferredFullScreen)
                val tokenId = deeplink.resolvedTokenId()
                if (tokenId != null) {
                    val token = TokenStore.getToken(tokenId)
                    if (!account.supportsEarn ||
                        token?.isEarnAvailable != true ||
                        AccountStore.stakingData?.stakingState(tokenId) == null ||
                        (deeplink.amount?.substringAfter('.', "")?.length ?: 0) > token.decimals
                    ) {
                        nextDeeplink = null
                        return
                    }
                    navVC.setRoot(
                        StakingVC(
                            context,
                            tokenId,
                            StakingViewModel.Mode.STAKE,
                            prefilledAmount = deeplink.amount
                        )
                    )
                } else {
                    navVC.setRoot(EarnRootVC(context))
                }
                window.present(navVC)
            }

            is Deeplink.Portfolio -> {
                val tabsVC = tabsVC
                val homeNav = tabsVC?.navigationController
                if (tabsVC?.isOnHomeScreen == true && homeNav != null) {
                    homeNav.push(PortfolioVC(context))
                } else {
                    val nav =
                        WNavigationController(window, PresentationConfig.PreferredFullScreen)
                    nav.setRoot(PortfolioVC(context))
                    window.present(nav)
                }
            }

            is Deeplink.Explore -> {
                tabsVC?.switchToExplore(deeplink.targetUri)
            }

            is Deeplink.Market -> {
                tabsVC?.switchToMarket()
            }

            is Deeplink.Multisend -> {
                // Gram Wallet has no Multisend
                if (context.getString(BaseR.string.app_multisend_url).isEmpty()) {
                    showAlertOverTopVC(
                        null,
                        LocaleController.getString("This action is no longer available.")
                    )
                } else {
                    window.topViewController?.let { MultisendLauncher.launch(it) }
                }
            }

            is Deeplink.MintCard -> {
                window.navigationControllers.lastOrNull()?.let {
                    MintCardVC.present(it, account.accountId)
                }
            }

            is Deeplink.Agent -> {
                val newsEventId = deeplink.newsEventId
                val digestId = deeplink.digestId
                val threadId = deeplink.threadId
                if (newsEventId == null && digestId == null) {
                    val hasSwitchedToAgent = tabsVC?.switchToAgent() == true
                    val navigation =
                        (if (hasSwitchedToAgent) tabsVC?.activeNavigationController else null)
                            ?: window.navigationControllers.lastOrNull()
                    if (!hasSwitchedToAgent) navigation?.push(AgentThreadListVC(context))
                    // The chat loads its summary with its history
                    if (threadId != null && navigation != null) {
                        AgentNavigation.openThread(
                            context,
                            navigation,
                            AgentV2ThreadSummary(threadId, revision = 0)
                        )
                    }
                } else {
                    openNews(tabsVC, newsEventId, digestId)
                }
            }

            is Deeplink.Url -> {
                val inAppBrowserVC = InAppBrowserVC(
                    context,
                    deeplink.config
                )
                val nav = WNavigationController(window)
                nav.setRoot(inAppBrowserVC)
                window.present(nav)
            }

            is Deeplink.NotificationUrl -> {
                // Consume the current deeplink before routing: routeNotificationUrl may
                // re-enter the deeplink handler and defer a nested deeplink into nextDeeplink,
                // which the trailing reset below would otherwise drop. Returning here keeps any
                // such nested deeplink intact.
                nextDeeplink = null
                routeNotificationUrl(deeplink.config, deeplink.isExternal)
                return
            }

            is Deeplink.TokenByTokenId -> {
                presentToken(deeplink.tokenId)
            }

            is Deeplink.TokenByAddress -> {
                WalletCore.call(
                    ApiMethod.Tokens.BuildTokenId(deeplink.chain, deeplink.address)
                ) { tokenId, _ ->
                    tokenId?.let {
                        presentToken(tokenId)
                    }
                }
            }

            is Deeplink.StakeTx -> {
                if (AccountStore.activeAccount?.accountType == MAccount.AccountType.VIEW) {
                    nextDeeplink = null
                    return
                }
                val nav = WNavigationController(window, PresentationConfig.PreferredFullScreen)
                nav.setRoot(EarnRootVC(context))
                window.present(nav)
            }

            is Deeplink.Transaction -> {
                val chain = deeplink.chain
                    ?: AccountStore.activeAccount?.addressByChain?.entries?.firstOrNull {
                        it.value ==
                            deeplink.accountAddress
                    }?.key
                if (chain == null) {
                    nextDeeplink = null
                    return
                }
                val address =
                    deeplink.accountAddress ?: AccountStore.activeAccount?.addressByChain[chain]
                val accountId = AccountStore.activeAccountId
                if (address == null || accountId == null) {
                    nextDeeplink = null
                    return
                }
                WalletCore.call(
                    ApiMethod.WalletData.FetchTransactionById(
                        ApiMethod.WalletData.FetchTransactionById.Options(
                            chain = chain,
                            network = MBlockchainNetwork.ofAccountId(accountId).value,
                            walletAddress = address,
                            txId = deeplink.txId,
                            txHash = deeplink.txHash
                        )
                    )
                ) { activities, err ->
                    if (activities.isNullOrEmpty()) {
                        if (!deeplink.isPushNotification) {
                            showAlertOverTopVC(
                                null,
                                err?.parsed?.toLocalized
                                    ?: LocaleController.getString("Transfer not found")
                            )
                        }
                        return@call
                    }
                    if (AccountStore.activeAccountId != accountId) return@call // Account changed
                    val isSingleTransaction = activities.size == 1
                    val transactionNav = WNavigationController(
                        window,
                        if (isSingleTransaction) {
                            PresentationConfig(
                                style = WNavigationController.PresentationStyle.BottomSheet
                            )
                        } else {
                            PresentationConfig()
                        }
                    )
                    if (isSingleTransaction) {
                        transactionNav.setRoot(
                            TransactionVC(
                                context,
                                accountId,
                                activities.first()
                            )
                        )
                    } else {
                        transactionNav.setRoot(
                            TransactionListVC(
                                context,
                                accountId = accountId,
                                activities
                            )
                        )
                    }
                    window.present(transactionNav)
                }
            }

            is Deeplink.View -> {
                openASingleWallet(deeplink.network, deeplink.addressByChain, name = null)
            }

            is Deeplink.Nft -> {
                handleNftDeeplink(deeplink)
            }

            is Deeplink.MfaRecovery -> {
                val account = AccountStore.activeAccount ?: return
                if (account.accountType == MAccount.AccountType.MNEMONIC) {
                    val host = window ?: return
                    val nav =
                        WNavigationController(
                            host,
                            WNavigationController.PresentationConfig.PreferredFullScreen
                        )
                    nav.setRoot(
                        MfaRecoveryVC(
                            context,
                            account.accountId
                        )
                    )
                    host.present(nav)
                }
            }

            is Deeplink.ExpiringDns -> {
                if (AccountStore.activeAccount?.accountType == MAccount.AccountType.VIEW) {
                    nextDeeplink = null
                    return
                }
                val nft =
                    NftStore.nftData?.cachedNfts?.find { it.address == deeplink.domainAddress }
                if (nft != null) {
                    presentDomainRenewal(nft)
                } else {
                    // NFTs not loaded yet, keep nextDeeplink and wait for NftsUpdated event
                    return
                }
            }

            is Deeplink.Settings -> {
                val subVC = when (deeplink.page) {
                    "appearance" -> AppearanceVC(context)

                    "notifications" -> NotificationSettingsVC(context)

                    "assets" -> AssetsAndActivitiesVC(context)

                    "dapps" ->
                        if (DappsStore.dApps[AccountStore.activeAccountId]?.isNotEmpty() == true) {
                            ConnectedAppsVC(context)
                        } else {
                            null
                        }

                    "language" -> LanguageVC(context)

                    "about" -> AppInfoVC(context)

                    "disclaimer" -> UserResponsibilityVC(context)

                    "hidden-nfts" -> HiddenNFTsVC(context, account.accountId)

                    "wallet-version", "wallet-versions" -> {
                        val versions = AccountStore.walletVersionsData?.versions
                        val expectsVersions =
                            versions == null && AccountStore.activeAccount?.tonAddress != null
                        if (versions?.isNotEmpty() == true || expectsVersions) {
                            WalletVersionsVC(context)
                        } else {
                            null
                        }
                    }

                    else -> null
                }
                tabsVC?.switchToSettings(subVC)
            }
        }

        nextDeeplink = null
    }

    private fun handleNftDeeplink(deeplink: Deeplink.Nft) {
        WalletCore.call(
            ApiMethod.Nft.FetchNftByAddress(
                network = deeplink.network,
                nftAddress = deeplink.nftAddress
            )
        ) { nft, err ->
            val resolvedNft = nft ?: run {
                showAlertOverTopVC(
                    LocaleController.getString("Error"),
                    err?.parsed?.toLocalized ?: LocaleController.getString("\$nft_not_found")
                )
                return@call
            }
            val ownerAddress = resolvedNft.ownerAddress
            if (ownerAddress.isNullOrBlank()) {
                showAlertOverTopVC(
                    LocaleController.getString("Error"),
                    LocaleController.getString("\$could_not_determine_address")
                )
                return@call
            }
            val nftVC = NftVC(
                context,
                showingAccountId = AccountStore.activeAccountId ?: return@call,
                nft = nft,
                collectionNFTs = listOf(nft),
                shouldShowOwner = true
            )
            val window = window ?: return@call
            val nav = window.navigationControllers.lastOrNull()
            val tabNav = nav?.tabBarController?.mainNavigationController
            if (tabNav != null) {
                tabNav.push(nftVC)
            } else {
                nav?.push(nftVC)
            }
        }
    }

    private fun encodeUriParams(uri: Uri): Uri {
        val builder = Uri.Builder()
            .scheme(uri.scheme)
            .authority(uri.authority)

        for (param in uri.queryParameterNames) {
            val value = uri.getQueryParameter(param)
            if (value != null) {
                try {
                    val encodedValue = URLEncoder.encode(value, "UTF-8")
                    builder.appendQueryParameter(param, encodedValue)
                } catch (e: UnsupportedEncodingException) {
                    e.printStackTrace()
                }
            }
        }

        return builder.build()
    }

    private fun tonConnectReturnStrategy(uri: Uri): ReturnStrategy =
        ReturnStrategy.fromDeeplinkValue(uri.getQueryParameter("ret"))

    private fun handleReturnStrategy(strategy: ReturnStrategy?, source: DeeplinkOpenSource) {
        when (strategy) {
            is ReturnStrategy.Url -> strategy.uri?.let {
                WalletCore.notifyEvent(
                    WalletEvent.OpenUrl(
                        it.toString(),
                        isExternal = source != DeeplinkOpenSource.IN_APP_BROWSER,
                        source = source
                    )
                )
            }

            ReturnStrategy.None, ReturnStrategy.Back, ReturnStrategy.Empty, null -> {
                // Do nothing
            }
        }
    }

    private fun openExternalUri(uri: Uri) {
        window?.startActivityCatching(Intent(Intent.ACTION_VIEW, uri))
    }

    private fun routeNotificationUrl(config: InAppBrowserConfig, isExternal: Boolean) {
        val url = config.url
        if (handleDeeplink(url, DeeplinkOpenSource.OS_EXTERNAL)) return
        if (isExternal || shouldOpenUrlExternally(url)) {
            openExternalUri(url.toUri())
            return
        }
        val window = window ?: return
        val inAppBrowserVC = InAppBrowserVC(context, config)
        val nav = WNavigationController(window)
        nav.setRoot(inAppBrowserVC)
        window.present(nav)
    }

    private fun shouldOpenUrlExternally(url: String): Boolean {
        val uri = url.toUri()
        val scheme = uri.scheme?.lowercase()
        if (scheme in setOf("tg", "geo", "mailto", "market")) return true
        return uri.host?.lowercase() == "t.me"
    }

    private fun importTemporaryAccount(
        network: MBlockchainNetwork,
        addressByChain: Map<MBlockchain, String>,
        name: String?
    ) {
        WalletCore.callWhenAccountsCanBeAdded(
            ApiMethod.Auth.ImportViewAccount(network, addressByChain),
            callback = { result, error ->
                if (result == null || error != null) {
                    error?.parsed?.toLocalized?.let {
                        showAlertOverTopVC(
                            LocaleController.getString("Error"),
                            it
                        )
                    }
                    openingSingleWalletWithAddress = null
                    return@callWhenAccountsCanBeAdded
                }
                WGlobalStorage.setTemporaryAccountId(result.accountId, false)
                val resolvedName = name?.trim()?.takeIf { it.isNotEmpty() }
                    ?: result.title?.trim()?.takeIf { it.isNotEmpty() }
                WGlobalStorage.addAccount(
                    accountId = result.accountId,
                    accountType = MAccount.AccountType.VIEW.value,
                    byChain = result.byChain.jsonObject,
                    name = resolvedName,
                    importedAt = null,
                    isTemporary = true
                )
                WalletCore.activateAccount(
                    accountId = result.accountId,
                    notifySDK = false,
                    isPushedTemporary = true
                ) { _, err ->
                    if (err != null) {
                        openingSingleWalletWithAddress = null
                        return@activateAccount
                    }
                    window?.dismissToRoot {
                        WalletCore.notifyEvent(
                            WalletEvent.AccountChangedInApp(
                                persistedAccountsModified = false
                            )
                        )
                        openSingleWalletHome(result.accountId)
                        openingSingleWalletWithAddress = null
                    }
                }
            }
        )
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun animateThemeChange(onThemeChanged: () -> Unit) {
        window?.let { window ->
            val rootView = window.windowView

            val bitmap = createBitmap(rootView.width, rootView.height)
            val canvas = Canvas(bitmap)
            rootView.draw(canvas)

            val snapshotView = ImageView(context).apply {
                id = View.generateViewId()
                setImageBitmap(bitmap)
                scaleType = ImageView.ScaleType.FIT_XY
                setOnTouchListener { _, _ -> true }
            }

            rootView.addView(
                snapshotView,
                ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            )

            onThemeChanged()

            snapshotView.fadeOut(duration = AnimationConstants.VERY_VERY_QUICK_ANIMATION) {
                rootView.removeView(snapshotView)
                bitmap.recycle()
            }
        } ?: onThemeChanged()
    }

    private fun presentTonConnectLoading() {
        window?.let { window ->
            // Don't stack a second request modal if one is already shown (e.g. a connect deeplink tapped twice);
            // the incoming `dappConnect` update replaces the shown connect modal in place instead.
            if (window.navigationControllers.any { nav ->
                    nav.viewControllers.any {
                        it is TonConnectRequestSendVC ||
                            it is TonConnectRequestConnectVC
                    }
                }
            ) {
                return
            }
            val tonConnectRequestVC = TonConnectRequestConnectVC(window)
            val isLoadingVCAdded =
                TonConnectController.setLoadingConnectRequestViewController(
                    tonConnectRequestVC
                )
            if (isLoadingVCAdded) {
                val navVC = DappRequestNavigationController(
                    window,
                    WNavigationController.PresentationConfig(
                        style = WNavigationController.PresentationStyle.BottomSheet
                    )
                )
                navVC.setRoot(tonConnectRequestVC)
                if (isAppUnlocked()) {
                    window.present(navVC)
                } else {
                    window.presentOnWalletReady(navVC)
                }
            }
        }
    }

    private fun presentTonSendLoading(
        connectionType: ApiConnectionType,
        isWaitingForRequest: Boolean = false,
        returnUrl: String? = null
    ) {
        // The request itself has come; an open placeholder keeps showing while the SDK prepares it
        if (!isWaitingForRequest) TonConnectController.onSendRequestArrived(connectionType)
        window?.let { window ->
            // Ignore the placeholder open if a request modal is already shown (SSE event arrived before the deeplink)
            if (isWaitingForRequest && window.navigationControllers.any { nav ->
                    nav.viewControllers.any {
                        it is TonConnectRequestSendVC ||
                            it is TonConnectRequestConnectVC
                    }
                }
            ) {
                return
            }
            val pendingViewController =
                window.pendingPresentationNav?.viewControllers?.firstOrNull()
            if (!window.isAnimating && pendingViewController !is TonConnectRequestSendVC) {
                val tonConnectRequestSendVC =
                    TonConnectRequestSendVC(
                        window,
                        connectionType,
                        isWaitingForRequest = isWaitingForRequest,
                        returnUrl = returnUrl
                    )
                val isLoadingVCAdded =
                    TonConnectController.setLoadingSendRequestViewController(
                        tonConnectRequestSendVC
                    )
                if (isLoadingVCAdded) {
                    val navVC = DappRequestNavigationController(
                        window,
                        PresentationConfig.PreferredFullScreen
                    )
                    navVC.setRoot(tonConnectRequestSendVC)
                    if (isAppUnlocked()) {
                        window.present(navVC)
                    } else {
                        window.presentOnWalletReady(navVC)
                    }
                }
            }
        }
    }

    private fun mapOfframpTokenId(baseCurrencyCode: String?): String? {
        val normalizedCode = baseCurrencyCode?.lowercase() ?: return null
        if (normalizedCode == "gram" || normalizedCode == "ton" || normalizedCode == "toncoin") {
            return TONCOIN_TOKEN_ID
        }
        return TokenStore.getToken(normalizedCode)?.tokenId
    }

    private fun presentToken(tokenId: String) {
        val token = TokenStore.getToken(tokenId) ?: run {
            showAlertOverTopVC(
                null,
                LocaleController.getString("\$unknown_token_address")
            )
            return
        }
        val account = AccountStore.activeAccount ?: return
        val tokenVC = TokenVC(
            context,
            account,
            token
        )
        val window = window ?: return
        (window.topViewController as? ITabsVC)?.let { tabsVC ->
            tabsVC.mainNavigationController?.let { navigationController ->
                navigationController.push(tokenVC)
                return
            }
        }
        val nav = WNavigationController(window, PresentationConfig.PreferredFullScreen)
        nav.setRoot(tokenVC)
        window.present(nav)
    }

    private fun presentDomainRenewal(nft: ApiNft) {
        val window = window ?: return
        val nav = WNavigationController(
            window,
            PresentationConfig(
                style = WNavigationController.PresentationStyle.BottomSheet
            )
        )
        nav.setRoot(RenewVC(context, nft))
        window.presentOnWalletReady(nav)
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            is WalletEvent.NftsUpdated -> {
                (nextDeeplink?.deeplink as? Deeplink.ExpiringDns)?.let { deeplink ->
                    val nft =
                        NftStore.nftData?.cachedNfts?.find { it.address == deeplink.domainAddress }
                    if (nft != null) {
                        nextDeeplink = null
                        presentDomainRenewal(nft)
                    }
                }
            }

            WalletEvent.AppForeground -> handleDeeplinkIfRequired()

            is WalletEvent.AccountChanged, WalletEvent.AccountChangeAborted -> {
                if (isWindowDestroyed) return
                val retry = pendingActivationRetry
                pendingActivationRetry = null
                mainHandler.post {
                    if (isWindowDestroyed) return@post
                    retry?.invoke()
                    val pending = nextDeeplink
                    (pending?.deeplink as? Deeplink.E2EUnlock)?.let { handle(it, pending.source) }
                }
            }

            is WalletEvent.AccountRemoved -> {
                if (WGlobalStorage.accountIds().isEmpty()) {
                    _isWalletReady = false
                }
            }

            else -> {}
        }
    }

    override fun onBridgeUpdate(update: ApiUpdate) {
        when (update) {
            is ApiUpdate.ApiUpdateDappLoading -> {
                when (update.connectionType) {
                    ApiConnectionType.CONNECT -> {
                        presentTonConnectLoading()
                    }

                    ApiConnectionType.SEND_TRANSACTION, ApiConnectionType.SIGN_DATA -> {
                        presentTonSendLoading(
                            update.connectionType,
                            update.isWaitingForRequest == true,
                            update.returnUrl
                        )
                    }
                }
            }

            else -> {}
        }
    }
}
