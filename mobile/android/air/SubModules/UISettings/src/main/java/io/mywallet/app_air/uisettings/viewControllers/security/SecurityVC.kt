package io.mywallet.app_air.uisettings.viewControllers.security

import android.content.Context
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.ScrollView
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.constraintlayout.widget.ConstraintLayout.generateViewId
import androidx.core.view.isGone
import androidx.core.view.updateLayoutParams
import io.mywallet.app_air.native_enclave.auth.AuthType
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentSupportReport
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.commonViews.KeyValueRowView
import io.mywallet.app_air.uicomponents.commonViews.cells.SwitchCell
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.helpers.ShakeDetector
import io.mywallet.app_air.uicomponents.helpers.spans.ChainBadgeSpan
import io.mywallet.app_air.uicomponents.widgets.WBaseView
import io.mywallet.app_air.uicomponents.widgets.WEditableItemView
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WScrollView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup.BackgroundStyle
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uicomponents.widgets.setOnMenuClickListener
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeConfirmVC
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeViewState
import io.mywallet.app_air.uisettings.R
import io.mywallet.app_air.uisettings.viewControllers.RecoveryPhraseVC
import io.mywallet.app_air.uisettings.viewControllers.mfa.MfaRecoveryVC
import io.mywallet.app_air.uisettings.viewControllers.mfa.MfaVC
import io.mywallet.app_air.uisettings.viewControllers.mfa.formatMfaRecoveryTime
import io.mywallet.app_air.uisettings.viewControllers.settings.cells.SettingsItemCell
import io.mywallet.app_air.uisettings.viewControllers.settings.models.SettingsItem
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletbasecontext.utils.withLocalizedNumbers
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.AutoLockHelper
import io.mywallet.app_air.walletcontext.helpers.BiometricHelpers
import io.mywallet.app_air.walletcontext.models.MAutoExitOption
import io.mywallet.app_air.walletcontext.models.MAutoLockOption
import io.mywallet.app_air.walletcontext.models.MShakeAction
import io.mywallet.app_air.walletcontext.secureStorage.WSecureStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.api.enclaveMigrateAuth
import io.mywallet.app_air.walletcore.api.enclaveRemoveAuth
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.AuthSessionLifetime
import io.mywallet.app_air.walletcore.stores.AuthStore
import java.lang.ref.WeakReference
import me.vkryl.android.AnimatorUtils

private fun buildMfaRowTitle(): CharSequence {
    val title = LocaleController.getString("2FA with Telegram")
    return android.text.SpannableStringBuilder(title).apply {
        append("  ")
        val start = length
        append("TON")
        setSpan(
            ChainBadgeSpan(
                text = "TON",
                textColorInt = WColor.SecondaryText.color,
                backgroundColorInt = WColor.SecondaryBackground.color
            ),
            start,
            length,
            android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
        )
    }
}

class SecurityVC(context: Context) : WViewController(context) {
    @Suppress("PropertyName")
    override val TAG = "Security"

    override val displayedAccount =
        DisplayedAccount(AccountStore.activeAccountId, AccountStore.isPushedTemporary)

    override val shouldDisplayBottomBar = true

    private val shouldShowMfa: Boolean
        get() {
            val account = AccountStore.activeAccount ?: return false
            if (!account.isChainSupported(io.mywallet.app_air.walletcore.TON_CHAIN) ||
                account.isViewOnly ||
                account.accountType != MAccount.AccountType.MNEMONIC ||
                !AccountStore.isCurrentVersionW5
            ) {
                return false
            }
            return WGlobalStorage.getAccountConfigIsMfaEnabled(account.accountId) ||
                account.byChain[io.mywallet.app_air.walletcore.TON_CHAIN]?.mfa != null
        }

    private val backupRow = SettingsItemCell(context).apply {
        configure(
            SettingsItem(
                identifier = SettingsItem.Identifier.NONE,
                icon = io.mywallet.app_air.icons.R.drawable.ic_export,
                title = LocaleController.getString("\$back_up_security"),
                value = null,
                hasTintColor = false,
                testViewId = R.id.security_back_up
            ),
            subtitle = null,
            isFirst = true,
            isLast = true,
            isEnabled = true,
            onTap = {
                confirmPasscode { enclaveToken ->
                    val accountId = AccountStore.activeAccountId ?: return@confirmPasscode
                    WalletCore.call(
                        ApiMethod.Settings.FetchMnemonic(
                            accountId,
                            enclaveToken
                        ),
                        callback = { words, err ->
                            if (words == null || err != null) {
                                return@call
                            }
                            navigationController?.push(
                                RecoveryPhraseVC(context, displayedAccount.network, words),
                                onCompletion = {
                                    navigationController?.removePrevViewControllerOnly()
                                }
                            )
                        }
                    )
                }
            }
        )
    }

    private val spacer1: WBaseView by lazy {
        val v = WBaseView(context)
        v
    }

    private val biometricAuthRow: SwitchCell by lazy {
        SwitchCell(
            context,
            title = LocaleController.getString("Biometric Authentication"),
            isChecked = WGlobalStorage.isAnyBiometricActivated(),
            isFirst = true,
            isLast = false,
            leadingIconRes = io.mywallet.app_air.icons.R.drawable.ic_biometric_auth,
            onChange = { isChecked ->
                if (WGlobalStorage.isAnyBiometricActivated() == isChecked) return@SwitchCell
                if (isChecked) {
                    biometricAuthRow.isChecked = false
                    confirmPasscode { enclaveToken ->
                        val window = window ?: return@confirmPasscode
                        navigationController?.pop {
                            WalletCore.enclaveMigrateAuth(
                                window,
                                enclaveToken,
                                AuthType.BIOMETRIC,
                                null,
                                false
                            ) { newToken, err ->
                                val migrated = newToken != null && err == null
                                biometricAuthRow.isChecked = migrated
                                if (migrated) AuthStore.clearLongSession()
                                updateRememberPasscodeRow()
                            }
                        }
                    }
                } else {
                    WalletCore.enclaveRemoveAuth(AuthType.BIOMETRIC)
                    WSecureStorage.deleteLegacyBiometricPasscode()
                    WGlobalStorage.removeIsLegacyBiometricActivated()
                    updateRememberPasscodeRow()
                }
            }
        ).apply {
            id = R.id.security_biometric_auth
            isGone = !BiometricHelpers.canAuthenticate(context)
        }
    }

    private val changePasscodeRow =
        KeyValueRowView(
            context,
            LocaleController.getString("Change Passcode"),
            "",
            KeyValueRowView.Mode.LINK,
            isLast = true,
            viewId = R.id.security_change_passcode
        ).apply {
            if (biometricAuthRow.isGone) setTopRadius(ViewConstants.BLOCK_RADIUS.dp)
            setOnClickListener {
                changePasscodePressed()
            }
        }

    private val changePasscodeFooterLabel: WLabel by lazy {
        WLabel(context).apply {
            setStyle(13f)
            setLineHeight(18f)
            text = LocaleController.getString("The passcode will be changed for all your wallets.")
            gravity = android.view.Gravity.START
            setTextColor(WColor.SecondaryText)
        }
    }

    private val spacer2 = WBaseView(context)

    private val mfaRow by lazy { SettingsItemCell(context).also { updateMfaRow(it) } }
    private var mfaClockValue = ""
    private val mfaClock = object : Runnable {
        override fun run() {
            val recovery = AccountStore.activeAccount?.byChain?.get("ton")?.mfaRecovery
            val value = "${recovery?.livePhase}:${formatMfaRecoveryTime(recovery, 1)}"
            if (value != mfaClockValue) {
                mfaClockValue = value
                updateMfaRow()
            }
            view.postDelayed(this, 1000)
        }
    }

    private fun updateMfaRow(row: SettingsItemCell = mfaRow) {
        val recovery = AccountStore.activeAccount?.byChain?.get("ton")?.mfaRecovery
        row.configure(
            SettingsItem(
                identifier = SettingsItem.Identifier.MFA,
                icon = io.mywallet.app_air.icons.R.drawable.ic_mfa,
                title = buildMfaRowTitle(),
                value = recovery?.takeIf { it.isRunning }?.let {
                    if (it.livePhase ==
                        "readyToFinish"
                    ) {
                        LocaleController.getString("Ready")
                    } else {
                        formatMfaRecoveryTime(it, 1)
                    }
                },
                hasTintColor = false
            ),
            subtitle = null,
            isFirst = true,
            isLast = true,
            isEnabled = true,
            onTap = {
                val accountId = AccountStore.activeAccountId
                navigationController?.push(
                    if (recovery?.isRunning == true &&
                        accountId != null
                    ) {
                        MfaRecoveryVC(context, accountId)
                    } else {
                        MfaVC(context)
                    }
                )
            }
        )
    }

    private val mfaFooterLabel: WLabel by lazy {
        WLabel(context).apply {
            setStyle(13f)
            setLineHeight(18f)
            text = LocaleController.getString("Confirm operations in Telegram as a second step.")
            gravity = android.view.Gravity.START
            setTextColor(WColor.SecondaryText)
        }
    }

    private val mfaSpacer: WBaseView by lazy { WBaseView(context) }

    private val allowAppLockRow: SwitchCell by lazy {
        SwitchCell(
            context,
            title = LocaleController.getString("App Lock"),
            isChecked = WGlobalStorage.isAppLockEnabled(),
            isFirst = false,
            isLast = false,
            onChange = { isChecked ->
                if (WGlobalStorage.isAppLockEnabled() == isChecked) return@SwitchCell
                allowAppLockRow.isChecked = !isChecked
                confirmPasscode {
                    navigationController?.pop {
                        WGlobalStorage.setIsAppLockEnabled(isChecked)
                        allowAppLockRow.isChecked = isChecked
                        if (isChecked) {
                            AutoLockHelper.start(WGlobalStorage.getAppLock().period)
                        } else {
                            AutoLockHelper.stop()
                        }
                        animateAutoLockRow(visible = isChecked)
                    }
                }
            }
        ).apply {
            id = R.id.security_app_lock
        }
    }

    private val lockTimeView = WEditableItemView(context).apply {
        id = R.id.security_auto_lock_value
        drawable = context.getDrawableCompat(io.mywallet.app_air.icons.R.drawable.ic_arrows_18)
        setText(WGlobalStorage.getAppLock().selectedDisplayName)
        contentDescription = WGlobalStorage.getAppLock().selectedDisplayName
    }

    private val autoLockRow =
        KeyValueRowView(
            context,
            LocaleController.getString("Auto-Lock"),
            "",
            KeyValueRowView.Mode.PRIMARY,
            isLast = false,
            viewId = R.id.security_auto_lock
        ).apply {
            isGone = !WGlobalStorage.isAppLockEnabled()
            setValueView(lockTimeView)
            setOnMenuClickListener {
                WMenuPopup.present(
                    lockTimeView,
                    listOf(
                        MAutoLockOption.NEVER,
                        MAutoLockOption.THIRTY_SECONDS,
                        MAutoLockOption.THREE_MINUTES,
                        MAutoLockOption.TEN_MINUTES
                    ).map {
                        WMenuPopup.Item(
                            null,
                            it.displayName,
                            false
                        ) {
                            WGlobalStorage.setAutoLock(it)
                            lockTimeView.setText(it.selectedDisplayName)
                            lockTimeView.contentDescription = it.selectedDisplayName
                            AutoLockHelper.start(it.period)
                        }
                    },
                    popupWidth = WRAP_CONTENT,
                    positioning = WMenuPopup.Positioning.BELOW,
                    windowBackgroundStyle = BackgroundStyle.Cutout.fromView(
                        lockTimeView,
                        roundRadius = 40f.dp
                    )
                )
            }
        }

    private val appLockContainerView: WView by lazy {
        WView(context).apply {
            id = generateViewId()
            addView(
                allowAppLockRow,
                ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
            )
            addView(
                autoLockRow,
                ConstraintLayout.LayoutParams(MATCH_PARENT, 50.dp)
            )
            setConstraints {
                toTop(allowAppLockRow)
                toCenterX(allowAppLockRow)
                topToBottom(autoLockRow, allowAppLockRow)
                toCenterX(autoLockRow)
            }
            clipToOutline = true
            clipChildren = true
        }
    }

    private val appLockFooterLabel: WLabel by lazy {
        WLabel(context).apply {
            setStyle(13f)
            setLineHeight(18f)
            text = LocaleController.getString("\$app_lock_description")
                .replace(
                    "%app_name%",
                    context.getString(io.mywallet.app_air.walletbasecontext.R.string.app_name)
                )
            gravity = android.view.Gravity.START
            setTextColor(WColor.SecondaryText)
        }
    }

    private val spacer3 = WBaseView(context)

    private val rememberPasscodeRow: SwitchCell by lazy {
        SwitchCell(
            context,
            title = LocaleController.getString("Remember Passcode"),
            isChecked = WGlobalStorage.getIsAutoConfirmEnabled(),
            isFirst = true,
            isLast = true,
            onChange = { isChecked ->
                if (!rememberPasscodeRow.isEnabled ||
                    WGlobalStorage.getIsAutoConfirmEnabled() == isChecked
                ) {
                    return@SwitchCell
                }
                rememberPasscodeRow.isChecked = !isChecked
                confirmPasscode(forceLongSession = isChecked) {
                    navigationController?.pop {
                        WGlobalStorage.setIsAutoConfirmEnabled(isChecked)
                        if (!isChecked) AuthStore.clearLongSession()
                        rememberPasscodeRow.isChecked = isChecked
                    }
                }
            }
        ).apply {
            id = R.id.security_remember_passcode
        }
    }

    private val rememberPasscodeFooterLabel: WLabel by lazy {
        WLabel(context).apply {
            setStyle(13f)
            setLineHeight(18f)
            gravity = android.view.Gravity.START
            setTextColor(WColor.SecondaryText)
        }
    }

    private val rememberPasscodeSpacer = WBaseView(context)

    private val autoExitValueView = WEditableItemView(context).apply {
        id = generateViewId()
        drawable = context.getDrawableCompat(io.mywallet.app_air.icons.R.drawable.ic_arrows_18)
        setText(WGlobalStorage.getAutoExit().displayName)
    }

    private val autoExitRow =
        KeyValueRowView(
            context,
            LocaleController.getString("Auto-Exit"),
            "",
            KeyValueRowView.Mode.PRIMARY,
            isLast = true,
            viewId = R.id.security_auto_exit
        ).apply {
            setTopRadius(ViewConstants.BLOCK_RADIUS.dp)
            setValueView(autoExitValueView)
            setOnMenuClickListener {
                WMenuPopup.present(
                    autoExitValueView,
                    MAutoExitOption.entries.map {
                        WMenuPopup.Item(
                            null,
                            it.displayName,
                            false
                        ) {
                            WGlobalStorage.setAutoExit(it)
                            autoExitValueView.setText(it.displayName)
                        }
                    },
                    popupWidth = WRAP_CONTENT,
                    positioning = WMenuPopup.Positioning.BELOW,
                    windowBackgroundStyle = BackgroundStyle.Cutout.fromView(
                        autoExitValueView,
                        roundRadius = 40f.dp
                    )
                )
            }
        }

    private val autoExitFooterLabel: WLabel by lazy {
        WLabel(context).apply {
            setStyle(13f)
            setLineHeight(18f)
            text = LocaleController.getString("Log out of all wallets after failed attempts.")
            gravity = android.view.Gravity.START
            setTextColor(WColor.SecondaryText)
        }
    }

    private val autoExitSpacer = WBaseView(context)

    private val disableScreenRecordWarningRow = SwitchCell(
        context,
        title = LocaleController.getString("Disable Screen Record Warning"),
        isChecked = WGlobalStorage.getIsScreenRecordWarningDisabled(),
        isFirst = true,
        isLast = true,
        onChange = { isChecked ->
            WGlobalStorage.setIsScreenRecordWarningDisabled(isChecked)
        }
    ).apply {
        id = R.id.security_disable_screen_record_warning
    }

    private val spacer4 = WBaseView(context)

    // Shake to report shows only while a shake can report a problem
    private val isShakeToReportShown = AgentSupportReport.isAvailable

    private val shakeToReportSpacer = WBaseView(context)

    private val shakeToReportRow = SwitchCell(
        context,
        title = LocaleController.getString("\$shake_to_report"),
        isChecked = isShakeToReportEnabled(),
        isFirst = true,
        isLast = true,
        onChange = { isChecked ->
            // The switch also changes when it shows what the debug menu chose, which it keeps
            if (isChecked != isShakeToReportEnabled()) {
                ShakeDetector.setAction(
                    if (isChecked) MShakeAction.REPORT_PROBLEM else MShakeAction.NONE
                )
            }
        }
    ).apply {
        id = R.id.security_shake_to_report
    }

    private val shakeToReportFooterLabel: WLabel by lazy {
        WLabel(context).apply {
            setStyle(13f)
            setLineHeight(18f)
            text = LocaleController.getString("\$shake_to_report_description")
            gravity = android.view.Gravity.START
            setTextColor(WColor.SecondaryText)
        }
    }

    private val allowSuspiciousActionsRow = SwitchCell(
        context,
        title = LocaleController.getString("Allow Suspicious Actions"),
        isChecked = AccountStore.activeAccountId?.let {
            WGlobalStorage.getIsAllowSuspiciousActions(it)
        } ?: false,
        isFirst = true,
        isLast = true,
        onChange = { isChecked ->
            AccountStore.activeAccountId?.let {
                WGlobalStorage.setIsAllowSuspiciousActions(it, isChecked)
            }
        }
    ).apply {
        id = R.id.security_allow_suspicious_actions
    }

    private val allowSuspiciousActionsFooterLabel: WLabel by lazy {
        WLabel(context).apply {
            setStyle(13f)
            setLineHeight(18f)
            text = LocaleController.getString("\$allow_suspicious_actions_description")
            gravity = android.view.Gravity.START
            setTextColor(WColor.SecondaryText)
        }
    }

    private val scrollingContentView: WView by lazy {
        val v = WView(context)
        v.setPaddingLocalized(
            ViewConstants.HORIZONTAL_PADDINGS.dp + additionalTabletPadding,
            0,
            ViewConstants.HORIZONTAL_PADDINGS.dp,
            0
        )
        if (AccountStore.activeAccount?.accountType == MAccount.AccountType.MNEMONIC) {
            v.addView(backupRow)
            v.addView(spacer1, ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp))
        }
        v.addView(biometricAuthRow, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        v.addView(changePasscodeRow)
        v.addView(changePasscodeFooterLabel, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        v.addView(spacer2, ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp))
        if (shouldShowMfa) {
            v.addView(mfaRow, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            v.addView(mfaFooterLabel, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            v.addView(mfaSpacer, ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp))
        }
        v.addView(appLockContainerView, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        v.addView(appLockFooterLabel, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        v.addView(spacer3, ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp))
        v.addView(rememberPasscodeRow, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        v.addView(rememberPasscodeFooterLabel, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        v.addView(
            rememberPasscodeSpacer,
            ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp)
        )
        v.addView(autoExitRow, ConstraintLayout.LayoutParams(MATCH_PARENT, 50.dp))
        v.addView(autoExitFooterLabel, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        v.addView(autoExitSpacer, ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp))
        v.addView(
            allowSuspiciousActionsRow,
            ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
        )
        v.addView(
            allowSuspiciousActionsFooterLabel,
            ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
        )
        v.addView(spacer4, ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp))
        v.addView(disableScreenRecordWarningRow)
        if (isShakeToReportShown) {
            v.addView(
                shakeToReportSpacer,
                ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp)
            )
            v.addView(shakeToReportRow, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            v.addView(
                shakeToReportFooterLabel,
                ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
            )
        }
        v.setConstraints {
            if (AccountStore.activeAccount?.isViewOnly != true) {
                toTop(backupRow)
                toCenterX(backupRow)
                topToBottom(spacer1, backupRow)
                topToBottom(biometricAuthRow, spacer1)
            } else {
                toTop(biometricAuthRow)
            }
            topToBottom(changePasscodeRow, biometricAuthRow)
            topToBottom(changePasscodeFooterLabel, changePasscodeRow, 8f)
            toCenterX(changePasscodeFooterLabel, 16f)
            topToBottom(spacer2, changePasscodeFooterLabel, 4f)
            if (shouldShowMfa) {
                topToBottom(mfaRow, spacer2)
                topToBottom(mfaFooterLabel, mfaRow, 8f)
                toCenterX(mfaFooterLabel, 16f)
                topToBottom(mfaSpacer, mfaFooterLabel, 4f)
                topToBottom(appLockContainerView, mfaSpacer)
            } else {
                topToBottom(appLockContainerView, spacer2)
            }
            toCenterX(appLockContainerView)
            topToBottom(appLockFooterLabel, appLockContainerView, 8f)
            toCenterX(appLockFooterLabel, 16f)
            topToBottom(spacer3, appLockFooterLabel, 4f)
            topToBottom(rememberPasscodeRow, spacer3)
            toCenterX(rememberPasscodeRow)
            topToBottom(rememberPasscodeFooterLabel, rememberPasscodeRow, 8f)
            toCenterX(rememberPasscodeFooterLabel, 16f)
            topToBottom(rememberPasscodeSpacer, rememberPasscodeFooterLabel, 4f)
            topToBottom(autoExitRow, rememberPasscodeSpacer)
            toCenterX(autoExitRow)
            topToBottom(autoExitFooterLabel, autoExitRow, 8f)
            toCenterX(autoExitFooterLabel, 16f)
            topToBottom(autoExitSpacer, autoExitFooterLabel, 4f)
            topToBottom(allowSuspiciousActionsRow, autoExitSpacer)
            toCenterX(allowSuspiciousActionsRow)
            topToBottom(allowSuspiciousActionsFooterLabel, allowSuspiciousActionsRow, 8f)
            toCenterX(allowSuspiciousActionsFooterLabel, 16f)
            topToBottom(spacer4, allowSuspiciousActionsFooterLabel, 4f)
            topToBottom(disableScreenRecordWarningRow, spacer4)
            val bottomInset = (navigationController?.bottomInset ?: 0) + 16.dp
            if (isShakeToReportShown) {
                topToBottom(shakeToReportSpacer, disableScreenRecordWarningRow)
                topToBottom(shakeToReportRow, shakeToReportSpacer)
                toCenterX(shakeToReportRow)
                topToBottom(shakeToReportFooterLabel, shakeToReportRow, 8f)
                toCenterX(shakeToReportFooterLabel, 16f)
                toBottomPx(shakeToReportFooterLabel, bottomInset)
            } else {
                toBottomPx(disableScreenRecordWarningRow, bottomInset)
            }
        }
        v
    }

    private val scrollView: WScrollView by lazy {
        WScrollView(WeakReference(this)).apply {
            addView(scrollingContentView, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            onScrollStateChange = {
                updateBlurViews(scrollView = this)
            }
            setOnScrollChangeListener { _, _, _, _, _ ->
                updateBlurViews(scrollView = this)
            }
            overScrollMode = ScrollView.OVER_SCROLL_ALWAYS
        }
    }

    override fun setupViews() {
        super.setupViews()

        setNavTitle(LocaleController.getString("Security"))
        setupNavBar(true)

        view.addView(scrollView, ConstraintLayout.LayoutParams(MATCH_PARENT, 0))
        view.setConstraints {
            navigationBar?.let { topToBottom(scrollView, it) }
            toCenterX(scrollView)
            toBottom(scrollView)
        }

        updateRememberPasscodeRow()
        updateMfaRow()
        updateTheme()
    }

    override fun viewWillAppear() {
        super.viewWillAppear()
        biometricAuthRow.isChecked = WGlobalStorage.isAnyBiometricActivated()
        allowAppLockRow.isChecked = WGlobalStorage.isAppLockEnabled()
        shakeToReportRow.isChecked = isShakeToReportEnabled()
        updateRememberPasscodeRow()
    }

    private fun isShakeToReportEnabled() =
        WGlobalStorage.getShakeAction() == MShakeAction.REPORT_PROBLEM

    private fun updateRememberPasscodeRow() {
        rememberPasscodeRow.isChecked = WGlobalStorage.getIsAutoConfirmEnabled()
        val description = LocaleController.getStringWithKeyValues(
            "App will not ask for signature for %minutes% minutes after last entry.",
            listOf("%minutes%" to "5".withLocalizedNumbers)
        )
        rememberPasscodeFooterLabel.text = description
    }

    override fun viewDidAppear() {
        super.viewDidAppear()
        updateBlurViews(scrollView)
        view.post(mfaClock)
    }

    override fun viewWillDisappear() {
        super.viewWillDisappear()
        view.removeCallbacks(mfaClock)
    }

    override fun updateTheme() {
        super.updateTheme()

        view.setBackgroundColor(WColor.SecondaryBackground.color)
        changePasscodeRow.setBackgroundColor(WColor.Background.color)
        autoLockRow.setBackgroundColor(WColor.Background.color, 0f, 0f)
        autoExitRow.setBackgroundColor(WColor.Background.color)
        appLockContainerView.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.BLOCK_RADIUS.dp
        )
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        scrollingContentView.setPaddingLocalized(
            ViewConstants.HORIZONTAL_PADDINGS.dp + additionalTabletPadding + systemBarStartInset,
            0,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            0
        )
    }

    override fun onDestroy() {
        super.onDestroy()
        scrollView.setOnScrollChangeListener(null)
    }

    private fun changePasscodePressed() {
        // The token outlives this screen: it is spent after the user has chosen a new passcode and
        // typed it a second time.
        confirmPasscode(sessionLifetime = AuthSessionLifetime.USER_PACED_FLOW) { enclaveToken ->
            lateinit var changePasscodeVC: PasscodeConfirmVC
            changePasscodeVC = PasscodeConfirmVC(
                context,
                PasscodeViewState.Default(
                    LocaleController.getString("Change Passcode"),
                    "",
                    LocaleController.getString("Change Passcode"),
                    showNavigationSeparator = false,
                    startWithBiometrics = false
                ),
                task = { newPasscode ->
                    confirmNewPasscode(enclaveToken, changePasscodeVC, newPasscode)
                },
                ignoreBiometry = true
            ).apply {
                customPasscodeVerifier = {
                    // Accept any passcode
                    true
                }
                isTaskAsync = false
            }

            navigationController?.push(changePasscodeVC, onCompletion = {
                navigationController?.removePrevViewControllerOnly()
            })
        }
    }

    private fun confirmNewPasscode(
        enclaveToken: String,
        changePasscodeVC: PasscodeConfirmVC,
        newPasscode: String
    ) {
        val window = window ?: return
        lateinit var confirmPasscodeVC: PasscodeConfirmVC
        confirmPasscodeVC = PasscodeConfirmVC(
            context,
            PasscodeViewState.Default(
                LocaleController.getString("Re-enter your new code"),
                "",
                LocaleController.getString("Confirm Passcode"),
                showNavigationSeparator = false,
                startWithBiometrics = false
            ),
            task = { _ ->
                // The session confirming the change may be a biometric one, and replacing destroys the
                // auth it came from. The new passcode overwrites the old credential either way.
                WalletCore.enclaveMigrateAuth(
                    window,
                    enclaveToken,
                    AuthType.PASSCODE,
                    newPasscode,
                    false
                ) { newToken, err ->
                    if (err != null || newToken == null) {
                        confirmPasscodeVC.showError(err)
                        confirmPasscodeVC.restartAuth()
                        return@enclaveMigrateAuth
                    }
                    if (WGlobalStorage.isLegacyBiometricActivated()) {
                        WSecureStorage.deleteLegacyBiometricPasscode()
                        WGlobalStorage.removeIsLegacyBiometricActivated()
                    }
                    navigationController?.removePrevViewControllers(2)
                    navigationController?.pop(true)
                }
            },
            ignoreBiometry = true
        ).apply {
            customPasscodeVerifier = {
                // Verify new passcode
                it == newPasscode
            }
            onWrongInput = {
                navigationController?.pop(true)
            }
            isTaskAsync = false
        }
        navigationController?.push(confirmPasscodeVC, onCompletion = {
            changePasscodeVC.restartAuth()
        })
    }

    private fun confirmPasscode(
        forceLongSession: Boolean = false,
        sessionLifetime: AuthSessionLifetime = AuthSessionLifetime.OPERATION,
        onSuccess: (enclaveToken: String) -> Unit
    ) {
        navigationController?.push(
            PasscodeConfirmVC(
                context,
                PasscodeViewState.Default(
                    LocaleController.getString("Locked"),
                    LocaleController.getString(
                        if (WGlobalStorage.isAnyBiometricActivated() &&
                            BiometricHelpers.canAuthenticate(context)
                        ) {
                            "Enter passcode or use fingerprint"
                        } else {
                            "Enter Passcode"
                        }
                    ),
                    LocaleController.getString("Security")
                ),
                authSessionLifetime = sessionLifetime,
                task = { enclaveToken ->
                    onSuccess(enclaveToken)
                },
                forceLongSession = forceLongSession
            )
        )
    }

    private var autoLockHeightAnim: android.animation.ValueAnimator? = null

    private fun animateAutoLockRow(visible: Boolean) {
        autoLockHeightAnim?.cancel()
        autoLockHeightAnim = null

        val autoLockHeight = 50.dp
        val allowRowHeight = allowAppLockRow.height.takeIf { it > 0 } ?: autoLockHeight
        val expandedHeight = allowRowHeight + autoLockHeight

        autoLockRow.isGone = false

        if (!WGlobalStorage.getAreAnimationsActive()) {
            appLockContainerView.layoutParams.height =
                if (visible) expandedHeight else allowRowHeight
            appLockContainerView.requestLayout()
            return
        }

        val startHeight = appLockContainerView.height.takeIf { it > 0 } ?: allowRowHeight
        val targetHeight = if (visible) expandedHeight else allowRowHeight

        autoLockHeightAnim =
            android.animation.ValueAnimator.ofInt(startHeight, targetHeight).apply {
                duration = AnimationConstants.VERY_QUICK_ANIMATION
                interpolator = AnimatorUtils.ACCELERATE_DECELERATE_INTERPOLATOR
                addUpdateListener { animator ->
                    appLockContainerView.updateLayoutParams {
                        height = animator.animatedValue as Int
                    }
                }
                addListener(object : android.animation.AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: android.animation.Animator) {
                        appLockContainerView.updateLayoutParams {
                            height = targetHeight
                        }
                        autoLockHeightAnim = null
                    }
                })
                start()
            }
    }
}
