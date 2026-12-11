package io.mywallet.app_air.uisettings.viewControllers.debugMenu

import android.content.Context
import android.os.Build
import android.view.View
import android.view.View.generateViewId
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.ScrollView
import androidx.constraintlayout.widget.ConstraintLayout
import com.facebook.drawee.backends.pipeline.Fresco
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentSupportReport
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.addons.UiAddon
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.KeyValueRowView
import io.mywallet.app_air.uicomponents.commonViews.cells.HeaderCell
import io.mywallet.app_air.uicomponents.commonViews.cells.SwitchCell
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.ShakeDetector
import io.mywallet.app_air.uicomponents.widgets.WBaseView
import io.mywallet.app_air.uicomponents.widgets.WEditableItemView
import io.mywallet.app_air.uicomponents.widgets.WScrollView
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup.BackgroundStyle
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uicomponents.widgets.setOnMenuClickListener
import io.mywallet.app_air.uisettings.R
import io.mywallet.app_air.uisettings.viewControllers.logs.LogsVC
import io.mywallet.app_air.uisettings.viewControllers.mintCard.MintCardVideoCache
import io.mywallet.app_air.uisettings.viewControllers.permissions.PermissionsVC
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcontext.cacheStorage.WCacheStorage
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.DevicePerformanceClassifier
import io.mywallet.app_air.walletcontext.helpers.LaunchConfig
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcontext.models.MShakeAction
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.helpers.SupportLogsExport
import io.mywallet.app_air.walletcore.models.PerpsRegionAccess
import io.mywallet.app_air.walletcore.stores.ActivityStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.EnvironmentStore
import io.mywallet.app_air.walletcore.stores.NftStore
import io.mywallet.app_air.walletcore.stores.PortfolioStore
import io.mywallet.app_air.walletcore.stores.StakingStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class DebugMenuVC(context: Context) : WViewController(context) {
    @Suppress("PropertyName")
    override val TAG = "DebugMenu"

    override val shouldDisplayBottomBar = true

    private val isDebugSectionVisible = DEBUG_MODE || EnvironmentStore.isBeta
    private var isClearingCache = false

    // Section 1: Logs
    private val logsTitleLabel = HeaderCell(context).apply {
        configure("Logs", titleColor = WColor.Tint, HeaderCell.TopRounding.FIRST_ITEM)
    }

    private val viewLogsRow = KeyValueRowView(
        context,
        "View Logs on Device",
        "",
        KeyValueRowView.Mode.PRIMARY,
        isLast = false,
        viewId = R.id.debug_view_logs
    ).apply {
        setOnClickListener {
            navigationController?.tabBarController?.mainNavigationController?.push(LogsVC(context))
                ?: navigationController?.push(LogsVC(context))
        }
    }

    private val shareLogRow = KeyValueRowView(
        context,
        "Share Log Files",
        "",
        KeyValueRowView.Mode.PRIMARY,
        isLast = true
    ).apply {
        setOnClickListener {
            val window = window ?: return@setOnClickListener
            WalletCore.scope.launch { SupportLogsExport.share(window) }
        }
    }

    private val spacer1 = WBaseView(context)

    // Section 2: Testnet
    private val testnetTitleLabel = HeaderCell(context).apply {
        configure("Testnet", titleColor = WColor.Tint, HeaderCell.TopRounding.NORMAL)
    }

    private val addTestnetRow = KeyValueRowView(
        context,
        "Add Testnet Wallet",
        "",
        KeyValueRowView.Mode.PRIMARY,
        isLast = true
    ).apply {
        setOnClickListener {
            val window = window ?: return@setOnClickListener
            val addAccountVC = WalletContextManager.delegate?.get()
                ?.getAddAccountVC(MBlockchainNetwork.TESTNET) as? WViewController
                ?: return@setOnClickListener
            val nav = WNavigationController(
                window,
                WNavigationController.PresentationConfig(
                    style = WNavigationController.PresentationStyle.BottomSheet,
                    aboveKeyboard = true
                )
            )
            nav.setRoot(addAccountVC)
            window.present(nav)
        }
    }

    private val spacer2 = WBaseView(context)

    // Section 3: Settings
    private val settingsTitleLabel = HeaderCell(context).apply {
        configure("Settings", titleColor = WColor.Tint, HeaderCell.TopRounding.NORMAL)
    }

    private val permissionsRow = KeyValueRowView(
        context,
        "Permissions",
        "",
        KeyValueRowView.Mode.PRIMARY,
        isLast = false
    ).apply {
        setOnClickListener {
            navigationController?.tabBarController?.mainNavigationController
                ?.push(PermissionsVC(context))
                ?: navigationController?.push(PermissionsVC(context))
        }
    }

    private val clearCacheRow = KeyValueRowView(
        context,
        "Clear Cache",
        "",
        KeyValueRowView.Mode.PRIMARY,
        isLast = false
    ).apply {
        setOnClickListener {
            if (isClearingCache) return@setOnClickListener
            showAlert(
                "Clear Cache?",
                "Cached images, videos, activities, token data and NFTs will be removed. " +
                    "The current wallet will reload its data.",
                button = "Clear Cache",
                buttonPressed = { clearCache() },
                secondaryButton = LocaleController.getString("Cancel"),
                primaryIsDanger = true
            )
        }
    }

    private val shakeActionDropdown = WEditableItemView(context).apply {
        id = generateViewId()
        drawable = context.getDrawableCompat(io.mywallet.app_air.icons.R.drawable.ic_arrows_18)
        setText(WGlobalStorage.getShakeAction().title)
    }

    private val shakeActionRow = KeyValueRowView(
        context,
        "Shake Action",
        "",
        KeyValueRowView.Mode.PRIMARY,
        isLast = true
    ).apply {
        setValueView(shakeActionDropdown)
        setOnMenuClickListener { presentShakeActionMenu() }
    }

    private val spacer3 = WBaseView(context)

    // Section 4: Info
    private val infoTitleLabel = HeaderCell(context).apply {
        configure("Info", titleColor = WColor.Tint, HeaderCell.TopRounding.NORMAL)
    }

    private val appVersionRow = KeyValueRowView(
        context,
        "App Version",
        "${LaunchConfig.getVersionName(context)} (${LaunchConfig.getBuildNumber(context)})",
        KeyValueRowView.Mode.PRIMARY,
        isLast = false
    )

    private val deviceModelRow = KeyValueRowView(
        context,
        "Device Model",
        Build.MODEL,
        KeyValueRowView.Mode.PRIMARY,
        isLast = false
    )

    private val androidVersionRow = KeyValueRowView(
        context,
        "Android Version",
        "${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})",
        KeyValueRowView.Mode.PRIMARY,
        isLast = false
    )

    private val performanceClassRow = KeyValueRowView(
        context,
        "Performance Class",
        DevicePerformanceClassifier.performanceClass?.name?.take(1) ?: "Unknown",
        KeyValueRowView.Mode.PRIMARY,
        isLast = true
    )

    // Section 5: Debug (debug and beta builds only)
    private val spacer4: WBaseView? = if (isDebugSectionVisible) WBaseView(context) else null

    private val debugTitleLabel: HeaderCell? = if (isDebugSectionVisible) {
        HeaderCell(context).apply {
            configure("Debug", titleColor = WColor.Tint, HeaderCell.TopRounding.NORMAL)
        }
    } else {
        null
    }

    private val experimentalFeaturesRow: SwitchCell? = if (isDebugSectionVisible) {
        SwitchCell(
            context,
            "Experimental Features",
            WGlobalStorage.getAreExperimentalFeaturesEnabled(),
            isLast = false
        ) { checked ->
            WGlobalStorage.setAreExperimentalFeaturesEnabled(checked)
            WalletContextManager.delegate?.get()?.restartApp()
        }
    } else {
        null
    }

    private val soldOutMintCardRow: SwitchCell? = if (isDebugSectionVisible) {
        SwitchCell(
            context,
            "Allow Sold-Out Mint Card Upgrades",
            WGlobalStorage.getAllowSoldOutMintCardUpgrade(),
            isLast = false
        ) { checked ->
            WGlobalStorage.setAllowSoldOutMintCardUpgrade(checked)
        }
    } else {
        null
    }

    private var isBackendTransportRowRestoring = false

    // Shows what is in use. Once switched, the choice stays whatever the backend config says later.
    private val backendTransportRow: SwitchCell? = if (isDebugSectionVisible) {
        SwitchCell(
            context,
            "Backend Transport",
            ConfigStore.isTransportEnabled,
            isLast = false
        ) { checked ->
            if (isBackendTransportRowRestoring) return@SwitchCell
            WalletCore.scope.launch {
                val error = ConfigStore.setIsTransportEnabledOverride(checked).exceptionOrNull()
                    ?: return@launch
                Logger.e(Logger.LogTag.SETTINGS, "Backend Transport switch failed: $error")
                // The SDK reads where it did, and the switch shows it again
                withContext(Dispatchers.Main) {
                    isBackendTransportRowRestoring = true
                    backendTransportRow?.isChecked = ConfigStore.isTransportEnabled
                    isBackendTransportRowRestoring = false
                }
            }
        }
    } else {
        null
    }

    private val seasonalThemeDropdown: WEditableItemView? = if (isDebugSectionVisible) {
        WEditableItemView(context).apply {
            id = generateViewId()
            drawable = context.getDrawableCompat(
                io.mywallet.app_air.icons.R.drawable.ic_arrows_18
            )
            setText(ConfigStore.seasonalThemeOverride?.value ?: "None")
        }
    } else {
        null
    }

    private val seasonalThemeRow: KeyValueRowView? = if (isDebugSectionVisible) {
        KeyValueRowView(
            context,
            "Seasonal Theme",
            "",
            KeyValueRowView.Mode.PRIMARY,
            isLast = false
        ).apply {
            seasonalThemeDropdown?.let { setValueView(it) }
            setOnMenuClickListener { presentSeasonalThemeOverrideMenu() }
        }
    } else {
        null
    }

    private val perpsRegionDropdown: WEditableItemView? = if (isDebugSectionVisible) {
        WEditableItemView(context).apply {
            id = generateViewId()
            drawable = context.getDrawableCompat(
                io.mywallet.app_air.icons.R.drawable.ic_arrows_18
            )
            setText(ConfigStore.perpsRegionAccessOverride?.value ?: "None")
        }
    } else {
        null
    }

    private val perpsRegionRow: KeyValueRowView? = if (isDebugSectionVisible) {
        KeyValueRowView(
            context,
            "Futures Region",
            "",
            KeyValueRowView.Mode.PRIMARY,
            isLast = true
        ).apply {
            perpsRegionDropdown?.let { setValueView(it) }
            setOnMenuClickListener { presentPerpsRegionOverrideMenu() }
        }
    } else {
        null
    }

    // Optional features' own sections, each after a gap
    private val addonDebugSections: List<Pair<View, View>> = if (isDebugSectionVisible) {
        UiAddon.all.mapNotNull { addon ->
            addon.makeDebugMenuSection(context)?.let { section ->
                WBaseView(context) to
                    section.apply { if (id == View.NO_ID) id = View.generateViewId() }
            }
        }
    } else {
        emptyList()
    }

    private val scrollingContentView: WView by lazy {
        val spacer4 = spacer4
        val debugTitleLabel = debugTitleLabel
        val experimentalFeaturesRow = experimentalFeaturesRow
        val soldOutMintCardRow = soldOutMintCardRow
        val backendTransportRow = backendTransportRow
        val seasonalThemeRow = seasonalThemeRow
        val perpsRegionRow = perpsRegionRow
        val showDebugSection = spacer4 != null && debugTitleLabel != null &&
            experimentalFeaturesRow != null && soldOutMintCardRow != null &&
            backendTransportRow != null && seasonalThemeRow != null && perpsRegionRow != null
        WView(context).apply {
            // Section 1: Logs
            addView(logsTitleLabel, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(viewLogsRow)
            addView(shareLogRow)
            addView(spacer1, ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp))
            // Section 2: Testnet
            addView(testnetTitleLabel, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(addTestnetRow)
            addView(spacer2, ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp))
            // Section 3: Settings
            addView(settingsTitleLabel, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(permissionsRow)
            addView(clearCacheRow)
            addView(shakeActionRow, ConstraintLayout.LayoutParams(MATCH_PARENT, 50.dp))
            addView(spacer3, ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp))
            // Section 4: Info
            addView(infoTitleLabel, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(appVersionRow, ConstraintLayout.LayoutParams(MATCH_PARENT, 50.dp))
            addView(deviceModelRow, ConstraintLayout.LayoutParams(MATCH_PARENT, 50.dp))
            addView(androidVersionRow, ConstraintLayout.LayoutParams(MATCH_PARENT, 50.dp))
            addView(performanceClassRow, ConstraintLayout.LayoutParams(MATCH_PARENT, 50.dp))
            // Section 5: Debug (debug and beta builds only)
            if (showDebugSection) {
                addView(spacer4, ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp))
                addView(debugTitleLabel, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
                addView(
                    experimentalFeaturesRow,
                    ConstraintLayout.LayoutParams(MATCH_PARENT, 50.dp)
                )
                addView(soldOutMintCardRow, ConstraintLayout.LayoutParams(MATCH_PARENT, 50.dp))
                addView(backendTransportRow, ConstraintLayout.LayoutParams(MATCH_PARENT, 50.dp))
                addView(seasonalThemeRow, ConstraintLayout.LayoutParams(MATCH_PARENT, 50.dp))
                addView(perpsRegionRow, ConstraintLayout.LayoutParams(MATCH_PARENT, 50.dp))
                for ((spacer, section) in addonDebugSections) {
                    addView(spacer, ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp))
                    addView(section, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
                }
            }
            setConstraints {
                // Logs
                toTop(logsTitleLabel)
                topToBottom(viewLogsRow, logsTitleLabel)
                toCenterX(viewLogsRow)
                topToBottom(shareLogRow, viewLogsRow)
                toCenterX(shareLogRow)
                topToBottom(spacer1, shareLogRow)
                // Testnet
                topToBottom(testnetTitleLabel, spacer1)
                topToBottom(addTestnetRow, testnetTitleLabel)
                toCenterX(addTestnetRow)
                topToBottom(spacer2, addTestnetRow)
                // Settings
                topToBottom(settingsTitleLabel, spacer2)
                topToBottom(permissionsRow, settingsTitleLabel)
                toCenterX(permissionsRow)
                topToBottom(clearCacheRow, permissionsRow)
                toCenterX(clearCacheRow)
                topToBottom(shakeActionRow, clearCacheRow)
                topToBottom(spacer3, shakeActionRow)
                // Info
                topToBottom(infoTitleLabel, spacer3)
                topToBottom(appVersionRow, infoTitleLabel)
                topToBottom(deviceModelRow, appVersionRow)
                topToBottom(androidVersionRow, deviceModelRow)
                topToBottom(performanceClassRow, androidVersionRow)
                // Debug or bottom
                if (showDebugSection) {
                    topToBottom(spacer4, performanceClassRow)
                    topToBottom(debugTitleLabel, spacer4)
                    topToBottom(experimentalFeaturesRow, debugTitleLabel)
                    toCenterX(experimentalFeaturesRow)
                    topToBottom(soldOutMintCardRow, experimentalFeaturesRow)
                    toCenterX(soldOutMintCardRow)
                    topToBottom(backendTransportRow, soldOutMintCardRow)
                    toCenterX(backendTransportRow)
                    topToBottom(seasonalThemeRow, backendTransportRow)
                    topToBottom(perpsRegionRow, seasonalThemeRow)
                    var last: View = perpsRegionRow
                    for ((spacer, section) in addonDebugSections) {
                        topToBottom(spacer, last)
                        topToBottom(section, spacer)
                        toCenterX(section)
                        last = section
                    }
                    toBottomPx(last, navigationController?.bottomInset ?: 0)
                } else {
                    toBottomPx(
                        performanceClassRow,
                        navigationController?.bottomInset ?: 0
                    )
                }
            }
        }
    }

    private val scrollView: WScrollView by lazy {
        WScrollView(WeakReference(this)).apply {
            addView(scrollingContentView, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            onScrollStateChange = {
                updateBlurViews(this)
            }
            setOnScrollChangeListener { _, _, _, _, _ ->
                updateBlurViews(this)
            }
        }
    }

    override fun setupViews() {
        super.setupViews()

        setNavTitle("Debug Menu")
        setupNavBar(true)
        navigationBar?.titleLabel?.id = UIComponentsR.id.debug_menu_title
        if (navigationController?.viewControllers?.size == 1) {
            navigationBar?.addCloseButton()
        }

        view.addView(scrollView, ConstraintLayout.LayoutParams(MATCH_PARENT, 0))
        view.setConstraints {
            navigationBar?.let { topToBottom(scrollView, it) }
            toCenterX(scrollView)
            toBottom(scrollView)
        }

        updateTheme()
    }

    override fun updateTheme() {
        super.updateTheme()

        view.setBackgroundColor(WColor.SecondaryBackground.color)
        logsTitleLabel.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.TOOLBAR_RADIUS.dp,
            0f
        )
        viewLogsRow.setBackgroundColor(WColor.Background.color)
        shareLogRow.setBackgroundColor(WColor.Background.color)
        testnetTitleLabel.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.BLOCK_RADIUS.dp,
            0f
        )
        addTestnetRow.setBackgroundColor(WColor.Background.color)
        settingsTitleLabel.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.BLOCK_RADIUS.dp,
            0f
        )
        shakeActionRow.setBackgroundColor(WColor.Background.color)
        permissionsRow.setBackgroundColor(WColor.Background.color)
        clearCacheRow.setBackgroundColor(WColor.Background.color)
        infoTitleLabel.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.BLOCK_RADIUS.dp,
            0f
        )
        appVersionRow.setBackgroundColor(WColor.Background.color)
        deviceModelRow.setBackgroundColor(WColor.Background.color)
        androidVersionRow.setBackgroundColor(WColor.Background.color)
        performanceClassRow.setBackgroundColor(WColor.Background.color)
        if (isDebugSectionVisible) {
            debugTitleLabel?.setBackgroundColor(
                WColor.Background.color,
                ViewConstants.BLOCK_RADIUS.dp,
                0f
            )
            experimentalFeaturesRow?.setBackgroundColor(WColor.Background.color)
            soldOutMintCardRow?.setBackgroundColor(WColor.Background.color)
            backendTransportRow?.setBackgroundColor(WColor.Background.color)
            seasonalThemeRow?.setBackgroundColor(WColor.Background.color)
            perpsRegionRow?.setBackgroundColor(WColor.Background.color)
            addonDebugSections.forEach { (_, section) -> (section as? WThemedView)?.updateTheme() }
        }
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        scrollingContentView.setPaddingRelative(
            ViewConstants.HORIZONTAL_PADDINGS.dp + additionalTabletPadding + systemBarStartInset,
            0,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            0
        )
    }

    private fun clearCache() {
        if (isClearingCache) return
        isClearingCache = true
        clearCacheRow.isLoading = true
        WalletCore.scope.launch {
            val result = runCatching {
                check(WCacheStorage.clearDownloadedData())
                check(MintCardVideoCache.clear(context))
                WGlobalStorage.clearDownloadedData()
                Fresco.getImagePipeline().clearCaches()
            }
            withContext(Dispatchers.Main) {
                clearCacheRow.isLoading = false
                isClearingCache = false
                result.exceptionOrNull()?.let {
                    Logger.e(Logger.LogTag.AIR_APPLICATION, "Clear Cache failed: $it")
                    showAlert(
                        "Unable to Clear Cache",
                        "Some cached data could not be cleared. Please try again."
                    )
                } ?: run {
                    ActivityStore.clearCache()
                    TokenStore.clearDownloadedData()
                    NftStore.clearDownloadedData()
                    PortfolioStore.clearCache()
                    StakingStore.clearCache()
                    WalletContextManager.delegate?.get()?.restartApp()
                }
            }
        }
    }

    private fun presentSeasonalThemeOverrideMenu() {
        val dropdown = seasonalThemeDropdown ?: return
        WMenuPopup.present(
            dropdown,
            listOf(
                WMenuPopup.Item(
                    null,
                    "None",
                    false
                ) {
                    ConfigStore.seasonalThemeOverride = null
                    WalletCore.notifyEvent(WalletEvent.SeasonalThemeChanged)
                    dropdown.setText("None")
                },
                WMenuPopup.Item(
                    null,
                    "New Year",
                    false
                ) {
                    ConfigStore.seasonalThemeOverride = ConfigStore.SeasonalTheme.NEW_YEAR
                    WalletCore.notifyEvent(WalletEvent.SeasonalThemeChanged)
                    dropdown.setText("New Year")
                },
                WMenuPopup.Item(
                    null,
                    "Valentine",
                    false
                ) {
                    ConfigStore.seasonalThemeOverride = ConfigStore.SeasonalTheme.VALENTINE
                    WalletCore.notifyEvent(WalletEvent.SeasonalThemeChanged)
                    dropdown.setText("Valentine")
                }
            ),
            popupWidth = WRAP_CONTENT,
            positioning = WMenuPopup.Positioning.BELOW,
            windowBackgroundStyle = BackgroundStyle.Cutout.fromView(
                dropdown,
                roundRadius = 40f.dp
            )
        )
    }

    private fun presentShakeActionMenu() {
        WMenuPopup.present(
            shakeActionDropdown,
            // Reporting a problem waits for in-app support
            MShakeAction.entries.filter {
                it != MShakeAction.REPORT_PROBLEM || AgentSupportReport.isAvailable
            }.map { action ->
                WMenuPopup.Item(null, action.title, false) {
                    ShakeDetector.setAction(action)
                    shakeActionDropdown.setText(action.title)
                }
            },
            popupWidth = WRAP_CONTENT,
            positioning = WMenuPopup.Positioning.BELOW,
            windowBackgroundStyle = BackgroundStyle.Cutout.fromView(
                shakeActionDropdown,
                roundRadius = 40f.dp
            )
        )
    }

    private fun presentPerpsRegionOverrideMenu() {
        val dropdown = perpsRegionDropdown ?: return
        val options = listOf(null) + PerpsRegionAccess.entries
        WMenuPopup.present(
            dropdown,
            options.map { access ->
                val title = access?.value ?: "None"
                WMenuPopup.Item(null, title, false) {
                    ConfigStore.perpsRegionAccessOverride = access
                    dropdown.setText(title)
                }
            },
            popupWidth = WRAP_CONTENT,
            positioning = WMenuPopup.Positioning.BELOW,
            windowBackgroundStyle = BackgroundStyle.Cutout.fromView(
                dropdown,
                roundRadius = 40f.dp
            )
        )
    }
}
