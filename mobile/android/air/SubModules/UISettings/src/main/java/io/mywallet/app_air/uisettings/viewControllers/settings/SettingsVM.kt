package io.mywallet.app_air.uisettings.viewControllers.settings

import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uisettings.viewControllers.settings.cells.SettingsAccountCell
import io.mywallet.app_air.uisettings.viewControllers.settings.cells.SettingsItemCell
import io.mywallet.app_air.uisettings.viewControllers.settings.cells.SettingsVersionCell
import io.mywallet.app_air.uisettings.viewControllers.settings.models.SettingsItem
import io.mywallet.app_air.uisettings.viewControllers.settings.models.SettingsSection
import io.mywallet.app_air.uisettings.viewControllers.settings.views.SettingsHeaderView
import io.mywallet.app_air.walletbasecontext.R as BaseR
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.AgentSupportEntryPoint
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.DappsStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class SettingsVM {

    private var fillAccountsJob: Job? = null

    val settingsSections = listOf(
        SettingsSection(
            section = SettingsSection.Section.ACCOUNTS,
            title = LocaleController.getString("Wallets"),
            children = emptyList()
        ),
        SettingsSection(
            section = SettingsSection.Section.PORTFOLIO,
            title = "",
            children = listOf(
                SettingsItem(
                    identifier = SettingsItem.Identifier.PORTFOLIO,
                    icon = R.drawable.ic_portfolio,
                    title = LocaleController.getString("Portfolio"),
                    subtitle = LocaleController.getString("Performance, insights and P&L"),
                    hasTintColor = false
                )
            )
        ),
        SettingsSection(
            section = SettingsSection.Section.SETTINGS,
            title = LocaleController.getString("Settings"),
            children = emptyList()
        ),
        SettingsSection(
            section = SettingsSection.Section.HELP,
            title = LocaleController.getString("Help"),
            children = emptyList()
        ),
        SettingsSection(
            section = SettingsSection.Section.ABOUT,
            title = LocaleController.getString("About"),
            children = listOf(
                SettingsItem(
                    identifier = SettingsItem.Identifier.MW_CARDS_NFT,
                    icon = R.drawable.ic_mw_nft,
                    title = LocaleController.getString("My Wallet Cards NFT"),
                    hasTintColor = false
                ),
                SettingsItem(
                    identifier = SettingsItem.Identifier.INSTALL_ON_DESKTOP,
                    icon = R.drawable.ic_desktop,
                    title = LocaleController.getString("Install on Desktop"),
                    hasTintColor = false
                ),
                SettingsItem(
                    identifier = SettingsItem.Identifier.ABOUT_MW,
                    icon = R.drawable.ic_about,
                    title = LocaleController.getStringWithKeyValues(
                        "About %app_name%",
                        listOf(
                            Pair(
                                "%app_name%",
                                ApplicationContextHolder.applicationContext.getString(
                                    BaseR.string.app_locale_name_key
                                )
                            )
                        )
                    ),
                    hasTintColor = false
                )
            )
        )
    )

    fun subtitleFor(item: SettingsItem): String? {
        // Check if there's a cached value and return it if available
        item.subtitle?.let {
            return it
        }

        // Determine the value based on the item's identifier
        return when (item.identifier) {
            SettingsItem.Identifier.LANGUAGE -> LocaleController.activeLanguage.englishName

            SettingsItem.Identifier.WALLET_VERSIONS ->
                AccountStore.walletVersionsData?.currentVersion

            SettingsItem.Identifier.CONNECTED_APPS -> LocaleController.getPlural(
                DappsStore.dApps[AccountStore.activeAccountId]?.size ?: 0,
                "\$connected_apps"
            )

            else -> null
        }
    }

    fun fillOtherAccounts(async: Boolean, onComplete: (() -> Unit)? = null) {
        val accountsSectionIndex =
            settingsSections.indexOfFirst { it.section == SettingsSection.Section.ACCOUNTS }
        if (accountsSectionIndex == -1) return

        if (async) {
            fillAccountsJob?.cancel()
            fillAccountsJob = CoroutineScope(Dispatchers.Main).launch {
                val items = withContext(Dispatchers.Default) {
                    buildAccountItems()
                }
                settingsSections[accountsSectionIndex].children = items
                onComplete?.invoke()
            }
        } else {
            settingsSections[accountsSectionIndex].children = buildAccountItems()
            onComplete?.invoke()
        }
    }

    private fun buildAccountItems(): List<SettingsItem> {
        val items = mutableListOf<SettingsItem>()
        val allAccountsExceptActive =
            WalletCore.getAllAccounts().filter { it.accountId != AccountStore.activeAccountId }
        val firstAccounts =
            allAccountsExceptActive.take(if (allAccountsExceptActive.size > 6) 5 else 6)
        for (account in firstAccounts) {
            if (account.accountId == AccountStore.activeAccountId) continue

            items.add(
                SettingsItem(
                    identifier = SettingsItem.Identifier.ACCOUNT,
                    icon = null,
                    title = account.name,
                    value = null,
                    hasTintColor = false,
                    account = account
                )
            )
        }

        if (firstAccounts.size != allAccountsExceptActive.size) {
            items.add(
                SettingsItem(
                    identifier = SettingsItem.Identifier.SHOW_ALL_WALLETS,
                    icon = R.drawable.ic_show_all,
                    title = LocaleController.getString("Show All Wallets"),
                    value = null,
                    hasTintColor = true
                )
            )
        }

        items.add(
            SettingsItem(
                identifier = SettingsItem.Identifier.ADD_ACCOUNT,
                icon = R.drawable.ic_add,
                title = LocaleController.getString("Add Wallet"),
                hasTintColor = true
            )
        )

        return items
    }

    fun updateSettingsSection() {
        val walletConfigSectionIndex =
            settingsSections.indexOfFirst { it.section == SettingsSection.Section.SETTINGS }
        if (walletConfigSectionIndex == -1) return
        val currentAccountSupportsSubWallets = AccountStore.currentAccountSupportsSubWallets()

        val items = listOfNotNull(
            SettingsItem(
                identifier = SettingsItem.Identifier.APPEARANCE,
                icon = R.drawable.ic_appearance,
                title = LocaleController.getString("Appearance"),
                subtitle = LocaleController.getString("Night Mode, Palette, Card"),
                hasTintColor = false
            ),
            if (WGlobalStorage.isPasscodeSet()) {
                SettingsItem(
                    identifier = SettingsItem.Identifier.SECURITY,
                    icon = R.drawable.ic_backup,
                    title = LocaleController.getString("Security"),
                    subtitle = LocaleController.getString("Back Up, Passcode, Auto-Lock"),
                    hasTintColor = false
                )
            } else {
                null
            },
            // A stored record came from a wallet that could publish it, so it stays reachable while the version is unknown
            AccountStore.activeAccount?.takeIf {
                val status = WGlobalStorage.getReserveKeyStatus(it.accountId)
                it.supportsReserveKeys || status != WGlobalStorage.ReserveKeyStatus.NOT_PREPARED
            }?.let { account ->
                SettingsItem(
                    identifier = SettingsItem.Identifier.QUANTUM_PROTECTION,
                    icon = R.drawable.ic_quantum_protection,
                    title = LocaleController.getString("Quantum Readiness"),
                    value = LocaleController.getString(
                        when (WGlobalStorage.getReserveKeyStatus(account.accountId)) {
                            WGlobalStorage.ReserveKeyStatus.READY -> "\$qp_status_ready"
                            WGlobalStorage.ReserveKeyStatus.PENDING -> "\$qp_status_pending"
                            WGlobalStorage.ReserveKeyStatus.NOT_PREPARED -> "\$qp_status_not_ready"
                        }
                    ),
                    hasTintColor = false
                )
            },
            SettingsItem(
                identifier = SettingsItem.Identifier.ASSETS_AND_ACTIVITY,
                icon = R.drawable.ic_assets_activities,
                title = LocaleController.getString("Assets & Activity"),
                subtitle = LocaleController.getString("Base Currency, Token Order, Hidden NFTs"),
                hasTintColor = false
            ),
            if (currentAccountSupportsSubWallets) {
                SettingsItem(
                    identifier = SettingsItem.Identifier.SUBWALLETS,
                    icon = R.drawable.ic_subwallets,
                    title = LocaleController.getString("Subwallets"),
                    subtitle = LocaleController.getString("Other addresses for this wallet"),
                    hasTintColor = false
                )
            } else {
                null
            },
            if (AccountStore.walletVersionsData?.versions?.isNotEmpty() == true) {
                SettingsItem(
                    identifier = SettingsItem.Identifier.WALLET_VERSIONS,
                    icon = R.drawable.ic_versions,
                    title = LocaleController.getString("Wallet Versions"),
                    subtitle = LocaleController.getString("Your assets on other TON contracts"),
                    hasTintColor = false
                )
            } else {
                null
            },
            if (DappsStore.dApps[AccountStore.activeAccountId]?.isNotEmpty() == true) {
                SettingsItem(
                    identifier = SettingsItem.Identifier.CONNECTED_APPS,
                    icon = R.drawable.ic_apps,
                    title = LocaleController.getString("Connected Apps"),
                    hasTintColor = false
                )
            } else {
                null
            },
            SettingsItem(
                identifier = SettingsItem.Identifier.NOTIFICATION_SETTINGS,
                icon = R.drawable.ic_notifications,
                title = LocaleController.getString("Notifications & Sounds"),
                subtitle = LocaleController.getString("Wallets, Sounds"),
                hasTintColor = false
            ),
            SettingsItem(
                identifier = SettingsItem.Identifier.LANGUAGE,
                icon = R.drawable.ic_language,
                title = LocaleController.getString("Language"),
                hasTintColor = false
            )
        )

        settingsSections[walletConfigSectionIndex].children = items
    }

    // The support bot's name shows while Support opens the bot rather than an operator in the Agent
    private val askAQuestionItem: SettingsItem
        get() = SettingsItem(
            identifier = SettingsItem.Identifier.ASK_A_QUESTION,
            icon = R.drawable.ic_ask_question,
            title = LocaleController.getString("Get Support"),
            value = if (ConfigStore.isAgentSupportEntryPointEnabled(
                    AgentSupportEntryPoint.SETTINGS
                )
            ) {
                null
            } else {
                "@mysupport"
            },
            hasTintColor = false
        )
    private val helpSectionStaticItems: List<SettingsItem>
        get() = buildList {
            add(
                SettingsItem(
                    identifier = SettingsItem.Identifier.HELP_CENTER,
                    icon = R.drawable.ic_help_center,
                    title = LocaleController.getString("Help Center"),
                    hasTintColor = false
                )
            )
            val tipsUsername = ApplicationContextHolder.applicationContext
                .getString(BaseR.string.app_tips_telegram_username_en)
            if (tipsUsername.isNotEmpty()) {
                add(
                    SettingsItem(
                        identifier = SettingsItem.Identifier.MW_FEATURES,
                        icon = R.drawable.ic_features,
                        title = LocaleController.getStringWithKeyValues(
                            "%app_name% Features",
                            listOf(
                                Pair(
                                    "%app_name%",
                                    ApplicationContextHolder.applicationContext.getString(
                                        BaseR.string.app_locale_name_key
                                    )
                                )
                            )
                        ),
                        hasTintColor = false
                    )
                )
            }
            add(
                SettingsItem(
                    identifier = SettingsItem.Identifier.USE_RESPONSIBILITY,
                    icon = R.drawable.ic_responsibility,
                    title = LocaleController.getString("Use Responsibly"),
                    hasTintColor = false
                )
            )
        }

    fun updateHelpSection(): Boolean {
        val helpSectionIndex =
            settingsSections.indexOfFirst { it.section == SettingsSection.Section.HELP }
        if (helpSectionIndex == -1) return true

        val dynamicItems = if ((ConfigStore.supportAccountsCount ?: 0.0) > 0) {
            listOf(
                askAQuestionItem
            )
        } else {
            listOf()
        }
        val newChildren = dynamicItems + helpSectionStaticItems

        if (settingsSections[helpSectionIndex].children.map { it.identifier to it.value } ==
            newChildren.map { it.identifier to it.value }
        ) {
            return false
        }
        settingsSections[helpSectionIndex].children = newChildren
        return true
    }

    fun contentHeight(): Int {
        var sum = SettingsHeaderView.HEIGHT_NORMAL.dp
        settingsSections.forEach { section ->
            section.children.forEachIndexed { index, item ->
                val isLast = index == section.children.size - 1
                sum += when (item.identifier) {
                    SettingsItem.Identifier.ACCOUNT -> SettingsAccountCell.heightForItem(isLast)

                    else -> SettingsItemCell.cellHeightForItem(
                        isSubtitled = !subtitleFor(item).isNullOrEmpty(),
                        isLast = isLast
                    )
                }
            }
        }
        sum += SettingsVersionCell.HEIGHT.dp
        return sum
    }
}
