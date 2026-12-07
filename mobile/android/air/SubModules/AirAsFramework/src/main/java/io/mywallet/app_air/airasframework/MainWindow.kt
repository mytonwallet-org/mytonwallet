package io.mywallet.app_air.airasframework

import android.Manifest
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import android.view.PixelCopy
import androidx.core.content.ContextCompat
import io.mywallet.app_air.airasframework.splash.SplashVC
import io.mywallet.app_air.native_enclave.EnclaveManager
import io.mywallet.app_air.uiagent.search.AgentSearchSuggestions
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentSupportReport
import io.mywallet.app_air.uicomponents.base.ITabsVC
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.extensions.asImage
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.FontManager
import io.mywallet.app_air.uicomponents.helpers.PopupHelpers
import io.mywallet.app_air.uicomponents.helpers.ShakeDetector
import io.mywallet.app_air.uicreatewallet.viewControllers.backup.BackupVC
import io.mywallet.app_air.uicreatewallet.viewControllers.importWallet.ImportWalletVC
import io.mywallet.app_air.uicreatewallet.viewControllers.wordCheck.WordCheckVC
import io.mywallet.app_air.uicreatewallet.viewControllers.wordDisplay.WordDisplayVC
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeConfirmVC
import io.mywallet.app_air.uisettings.viewControllers.debugMenu.DebugMenuVC
import io.mywallet.app_air.uiwidgets.configurations.WidgetsConfigurations
import io.mywallet.app_air.walletbasecontext.WBaseStorage
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcontext.cacheStorage.WCacheStorage
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.AutoLockHelper
import io.mywallet.app_air.walletcontext.models.MShakeAction
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.api.cleanupPendingLegacyAuth
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.pushNotifications.AirPushNotifications
import io.mywallet.app_air.walletcore.stores.TokenStore
import io.mywallet.uihome.tabletTabs.TabletTabsVC
import io.mywallet.uihome.tabs.PhoneTabsVC

class MainWindow :
    WWindow(),
    WalletCore.EventObserver {
    private var isBridgeUser = false
    private val splashVC by lazy {
        val vc = SplashVC(this)
        WalletContextManager.setDelegate(vc)
        vc
    }

    companion object {
        const val ADDITIONAL_TABLET_PADDING =
            ViewConstants.TABLET_PANELS_OVERLAP_WIDTH.toInt() +
                ViewConstants.TABLET_CONTENT_START_PADDING.toInt()
    }

    override fun getKeyNavigationController(): WNavigationController {
        val navigationController =
            WNavigationController(this, WNavigationController.PresentationConfig())
        navigationController.setRoot(splashVC)
        return navigationController
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        Logger.d(Logger.LogTag.AIR_APPLICATION, "MainWindow Created")
        super.onCreate(savedInstanceState)

        isWideLayout = calcWideLayout()
        ViewConstants.ADDITIONAL_TABLET_PADDING =
            if (isWideLayout) ADDITIONAL_TABLET_PADDING.dp else 0
        windowView.addOnLayoutChangeListener { _, l, t, r, b, ol, ot, or, ob ->
            if (r - l != or - ol || b - t != ob - ot) {
                swapTabContainerIfNeeded()
            } else {
                isConfiguring = false
            }
        }

        if (!WGlobalStorage.isInitialized) {
            return
        }

        AirAsFrameworkApplication.initTheme(applicationContext)

        EnclaveManager.sharedInstance = EnclaveManager(this)
        WalletCore.cleanupPendingLegacyAuth()

        WalletCore.incBridgeUsers()
        isBridgeUser = true
        restartBridge(forcedRecreation = false)

        AutoLockHelper.start(WGlobalStorage.getAppLock().period)

        ShakeDetector.onShake = ::onShake
        ShakeDetector.handles = ::isShakeHandled
        WalletCore.registerObserver(this)

        checkPushNotifications()
    }

    private fun onShake() {
        when (WGlobalStorage.getShakeAction()) {
            MShakeAction.REPORT_PROBLEM -> reportProblemIfAllowed()
            MShakeAction.OPEN_DEBUG_MENU -> presentDebugMenuIfAllowed()
            MShakeAction.NONE -> {}
        }
    }

    /**
     * Asks whether to report a problem to support with a screenshot of the screen as it was before
     * the question. A shake does nothing without in-app support, while the app is locked, over the
     * passcode or a screen that shows or takes the secret words, wherever it shows, under a sheet
     * or in a tab, and while a chat with support shows.
     */
    private fun reportProblemIfAllowed() {
        if (!AgentSupportReport.isAvailable || !isAppUnlocked()) return
        val topVC = topViewController ?: return
        val screens = visibleScreens()
        if (screens.any(::isSecretScreen) || AgentSupportReport.isSupportChatShown) return
        val tabs =
            navigationControllers.firstOrNull()?.viewControllers?.firstOrNull() as? ITabsVC
                ?: return
        // The app can lock, or the screen change, while the system copies the screen
        captureScreen { screenshot ->
            if (screenshot == null || !isAppUnlocked() || visibleScreens() != screens ||
                topVC.isDisappeared
            ) {
                return@captureScreen
            }
            tabs.switchToAgentSupportRequest(topVC, onUnavailable = {}, screenshot = screenshot)
        }
    }

    private fun isAppUnlocked() = WalletContextManager.delegate?.get()?.isAppUnlocked() == true

    // The screens that can show: the top of every stack of the window, and in the tabs, the top of
    // the stack above them and of the selected tab's
    private fun visibleScreens(): List<WViewController> =
        navigationControllers.flatMap { navigationController ->
            val top =
                navigationController.viewControllers.lastOrNull() ?: return@flatMap emptyList()
            val tabs = top as? ITabsVC ?: return@flatMap listOf(top)
            listOfNotNull(
                top,
                tabs.mainNavigationController?.viewControllers?.lastOrNull(),
                tabs.activeNavigationController?.viewControllers?.lastOrNull()
            )
        }.distinct()

    private fun isSecretScreen(viewController: WViewController) =
        viewController.isLockedScreen || viewController.protectFromScreenRecord ||
            viewController is PasscodeConfirmVC || viewController is WordDisplayVC ||
            viewController is WordCheckVC || viewController is ImportWalletVC ||
            viewController is BackupVC

    // What the screen shows, with what the GPU draws, as web pages, where the system can copy it
    private fun captureScreen(onResult: (Bitmap?) -> Unit) {
        val view = windowView
        if (view.width <= 0 || view.height <= 0) return onResult(null)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return onResult(view.asImage())
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        PixelCopy.request(
            window,
            bitmap,
            { result -> onResult(bitmap.takeIf { result == PixelCopy.SUCCESS }) },
            Handler(Looper.getMainLooper())
        )
    }

    private fun presentDebugMenuIfAllowed() {
        if (!isAppUnlocked()) return
        val topVC = topViewController ?: return
        if (topVC is PasscodeConfirmVC) return
        if (topVC.isLockedScreen) return
        if (topVC is DebugMenuVC) return
        val nav = WNavigationController(
            this,
            WNavigationController.PresentationConfig.PreferredFullScreen
        )
        nav.setRoot(DebugMenuVC(this))
        present(nav, animated = true)
    }

    fun restartBridge(forcedRecreation: Boolean) {
        AgentSearchSuggestions.observeRecent()
        splashVC.preloadScreens()
        WalletCore.setupBridge(
            applicationContext,
            windowView,
            forcedRecreation = forcedRecreation
        ) { isReady ->
            Logger.i(
                Logger.LogTag.AIR_APPLICATION,
                "restartBridge: setup completed forced=$forcedRecreation isReady=$isReady"
            )
            if (isReady) {
                splashVC.bridgeIsReady()
                setAppFocusedState()
            }
        }
    }

    fun destroyBridge() {
        WalletCore.decBridgeUsers()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)

        if (!WGlobalStorage.isInitialized) {
            return
        }

        WGlobalStorage.clearUiCacheData()
        val langCode = WGlobalStorage.getLangCode()
        if (LocaleController.init(this, langCode)) {
            WBaseStorage.setActiveLanguage(langCode)
            FontManager.init(applicationContext)
            WGlobalStorage.setLangCode(langCode)
            TokenStore.clearLocalizedNames()
            WCacheStorage.setMarketAssets(null)
            WalletCore.call(ApiMethod.Other.SetLangCode(langCode), callback = { _, _ ->
                WalletCore.call(ApiMethod.Tokens.RefreshTokens(), callback = { _, _ -> })
            })
            if (splashVC.reloadForLanguageChange()) {
                TokenStore.loadMarketAssets()
            } else {
                WalletContextManager.delegate?.get()?.restartApp()
            }
            WidgetsConfigurations.reloadWidgets(this)
            AirAsFrameworkApplication.initTheme(applicationContext)
            updateTheme()
            return
        }

        AirAsFrameworkApplication.initTheme(applicationContext)
        updateTheme()
    }

    private fun swapTabContainerIfNeeded() {
        PopupHelpers.dismissMenuPopups()
        val nowWide = calcWideLayout()
        if (isWideLayout == nowWide) {
            reapplyPresentedNavsLayout()
            return
        }
        isWideLayout = nowWide
        // The new container reads it while it sets up its views
        ViewConstants.ADDITIONAL_TABLET_PADDING = if (nowWide) ADDITIONAL_TABLET_PADDING.dp else 0
        isConfiguring = true

        // Swap the root tab container (phone <-> tablet) if it changed direction.
        val currentContainer =
            navigationControllers.firstOrNull()?.viewControllers?.firstOrNull()
        when (currentContainer) {
            is PhoneTabsVC -> if (nowWide) {
                val transfer = currentContainer.exportStacks()
                val tabletContainer = TabletTabsVC(this)
                tabletContainer.adoptStacksBeforeSetup(transfer)
                navigationControllers.first().replaceRoot(tabletContainer)
            }

            is TabletTabsVC -> if (!nowWide) {
                val transfer = currentContainer.exportStacks()
                val phoneContainer = PhoneTabsVC(this)
                phoneContainer.adoptStacksBeforeSetup(transfer)
                navigationControllers.first().replaceRoot(phoneContainer)
            }

            else -> {}
        }

        // Re-layout any presented navs (bottom sheet <-> centered window, PreferredFullScreen, dim
        // overlays, behind-screen visibility) for the new layout.
        reapplyPresentedNavsLayout()
        // Rebinds minimized bars' blur to the new tab container.
        if (hasMinimizedBrowser) minimizedBrowser.updateTheme()
        notifyInsetsUpdated()
        WalletCore.notifyEvent(WalletEvent.WideLayoutChanged)
    }

    override fun dispatchTouchEvent(event: MotionEvent?): Boolean {
        triggerTouchEvent()
        return super.dispatchTouchEvent(event)
    }

    private var lastTouchEventTimestamp: Long = 0
    private fun triggerTouchEvent() {
        val now = System.currentTimeMillis()
        if (now < lastTouchEventTimestamp + 5000) return
        lastTouchEventTimestamp = now
        AutoLockHelper.resetTimer()
    }

    // A config turns in-app support on or off, and with it what a shake can report
    override fun onWalletEvent(walletEvent: WalletEvent) {
        if (walletEvent == WalletEvent.ConfigReceived) ShakeDetector.refresh()
    }

    private fun isShakeHandled(action: MShakeAction) = when (action) {
        MShakeAction.REPORT_PROBLEM -> AgentSupportReport.isAvailable
        MShakeAction.OPEN_DEBUG_MENU -> true
        MShakeAction.NONE -> false
    }

    override fun onResume() {
        AutoLockHelper.appResumed()
        super.onResume()
        if (WGlobalStorage.isInitialized) AirPushNotifications.refreshNewsSubscription()
        ShakeDetector.onAppResume()
    }

    var lastWidgetUpdate: Long = 0
    override fun onPause() {
        super.onPause()
        ShakeDetector.onAppPause()
        val currentDt = System.currentTimeMillis()
        if (currentDt - lastWidgetUpdate > 60 * 1000) {
            lastWidgetUpdate = currentDt
            WidgetsConfigurations.reloadWidgets(applicationContext)
        }
    }

    override fun onDestroy() {
        if (isBridgeUser) {
            WalletCore.unregisterObserver(splashVC)
            splashVC.onWindowDestroy()
        }
        super.onDestroy()
        if (isBridgeUser) {
            ShakeDetector.onShake = null
            WalletCore.unregisterObserver(this)
            isBridgeUser = false
            destroyBridge()
        }
    }

    private fun checkPushNotifications() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        ) {
            // Permission already granted
            AirPushNotifications.register(subscribePreviousAccountsIfEmpty = false)
        } else {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS)) { _, grantResults ->
                if (grantResults.isNotEmpty() &&
                    grantResults[0] == PackageManager.PERMISSION_GRANTED
                ) {
                    AirPushNotifications.register(subscribePreviousAccountsIfEmpty = true)
                }
            }
        }
    }
}
