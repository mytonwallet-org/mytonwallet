package io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm

import android.annotation.SuppressLint
import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import androidx.constraintlayout.widget.ConstraintLayout
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.drawable.MotionBackgroundDrawable
import io.mywallet.app_air.uicomponents.drawable.TabletEdgeFadeDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uipasscode.ProtectedActionAuth
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.views.PasscodeScreenView
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.toProcessedSpannableStringBuilder
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.secureStorage.WSecureStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.api.resetAccounts
import io.mywallet.app_air.walletcore.stores.AuthCooldownError
import io.mywallet.app_air.walletcore.stores.AuthSessionLifetime
import io.mywallet.app_air.walletcore.stores.AuthStore
import me.vkryl.core.random

@SuppressLint("ViewConstructor")
open class PasscodeConfirmVC(
    context: Context,
    private val passcodeViewState: PasscodeViewState,

    // `result` can be enclaveToken (unlock or action confirmation) or passcode (if custom verifier is passed)
    private val task: (result: String) -> Unit,

    private val allowedToCancel: Boolean = true,
    private val ignoreBiometry: Boolean = false,

    override val extraAuthUsages: Int = 0,

    private val onCancel: (() -> Unit)? = null,

    allowsAutoConfirm: Boolean = false,
    private val forceLongSession: Boolean = false,

    /**
     * How long the minted session may sit unspent. A screen that hands the token straight to its
     * operation keeps the default; one that hands it to a flow the user paces has to say so.
     */
    override val authSessionLifetime: AuthSessionLifetime = AuthSessionLifetime.OPERATION
) : WViewController(context),
    PasscodeScreenView.Delegate,
    WalletCore.EventObserver {
    @Suppress("PropertyName")
    override val TAG = "PasscodeConfirm"

    override val protectFromScreenRecord = true
    override val isTinted = true

    private var isDoingTask = false

    private var withAutoConfirm =
        allowsAutoConfirm &&
            passcodeViewState is PasscodeViewState.CustomHeader &&
            AuthStore.getAutoConfirmToken() != null

    private val autoConfirmExpiry = Runnable { exitAutoConfirm() }

    override val isLockedScreen: Boolean
        get() = !allowedToCancel

    override val isBackAllowed: Boolean
        get() = !isDoingTask

    override val isSwipeBackAllowed: Boolean
        get() = !isDoingTask

    var isTaskAsync = passcodeViewState !is PasscodeViewState.Default
    var customPasscodeVerifier: ((String) -> Boolean)? = null
    var onWrongInput: ((() -> Unit)?) = null

    override val shouldDisplayBottomBar =
        (passcodeViewState as? PasscodeViewState.Default)?.showMotionBackgroundDrawable != true

    private val bgDrawable = MotionBackgroundDrawable().apply {
        phase = random(0, 7)
    }

    fun enterPasscodeForTests(passcode: String) {
        if (DEBUG_MODE && passcode.all { it in '0'..'9' }) {
            passcode.forEach { passcodeScreenView.onNumberInput(it.digitToInt()) }
        }
    }

    private val passcodeScreenView: PasscodeScreenView by lazy {
        val v = PasscodeScreenView(
            this,
            passcodeViewState,
            ignoreBiometry,
            withAutoConfirm = withAutoConfirm
        )
        v.id = View.generateViewId()
        if (passcodeViewState is PasscodeViewState.CustomHeader) {
            v.topLinearLayout.addView(
                passcodeViewState.headerView,
                0,
                ConstraintLayout.LayoutParams(MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            )
        }
        v.delegate = this
        v
    }

    private val shouldShowNav =
        passcodeViewState is PasscodeViewState.CustomHeader ||
            (passcodeViewState is PasscodeViewState.Default && passcodeViewState.showNavBar)

    private val showsNavbarTitle =
        (
            passcodeViewState is PasscodeViewState.CustomHeader &&
                passcodeViewState.showNavbarTitle
            ) ||
            passcodeViewState is PasscodeViewState.Default

    private val isNavbarTitleEmpty =
        !showsNavbarTitle || passcodeViewState.navbarTitle.isNullOrEmpty()

    private val reservesNavbarHeight = shouldShowNav && !isNavbarTitleEmpty

    private val passcodeScreenViewTopInset: Int
        get() = (navigationController?.getSystemBars()?.top ?: 0) +
            (if (reservesNavbarHeight) WNavigationBar.DEFAULT_HEIGHT.dp else 32.dp) +
            (if (passcodeViewState is PasscodeViewState.CustomHeader) 5.dp else 0)

    override fun setupViews() {
        super.setupViews()

        if (showsNavbarTitle) {
            setNavTitle(passcodeViewState.navbarTitle ?: "")
        }
        if (shouldShowNav) setupNavBar(true)
        if (isNavbarTitleEmpty) setTopBlur(visible = false, animated = false)

        if ((navigationController?.viewControllers?.size ?: 0) < 2) navigationBar?.addCloseButton()

        view.addView(passcodeScreenView, ConstraintLayout.LayoutParams(MATCH_PARENT, 0))
        view.setConstraints {
            toTopPx(passcodeScreenView, passcodeScreenViewTopInset)
            toBottom(passcodeScreenView)
        }
        updateTheme()

        WalletCore.registerObserver(this)

        if (passcodeViewState is PasscodeViewState.Default) {
            if (passcodeViewState.showMotionBackgroundDrawable) {
                passcodeScreenView.doOnNumPadClick = {
                    bgDrawable.switchToNextPosition(true)
                }
            }
        }
    }

    override fun didSetupViews() {}

    override fun updateTheme() {
        super.updateTheme()
        if (passcodeViewState is PasscodeViewState.Default &&
            passcodeViewState.showMotionBackgroundDrawable
        ) {
            val colors = MotionBackgroundDrawable.generateColorVariations(WColor.Tint.color)
            view.background = bgDrawable
            bgDrawable.setColors(WColor.Tint.color, colors[0], colors[1], colors[2])
        } else {
            if (isSplitDetailPanel) {
                val bgColor =
                    if (passcodeViewState is PasscodeViewState.Default) {
                        WColor.Background.color
                    } else {
                        WColor.SecondaryBackground.color
                    }
                view.background = TabletEdgeFadeDrawable(bgColor, dimWhenWide = false)
            } else {
                view.setBackgroundColor(WColor.SecondaryBackground.color)
            }
        }
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        view.setConstraints {
            toTopPx(passcodeScreenView, passcodeScreenViewTopInset)
        }
        if (passcodeViewState is PasscodeViewState.CustomHeader) {
            val startPadding =
                ViewConstants.HORIZONTAL_PADDINGS.dp +
                    additionalTabletPadding +
                    systemBarStartInset
            passcodeScreenView.setPaddingLocalized(
                startPadding,
                0,
                ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
                if (withAutoConfirm) 0 else 48.dp
            )
        }
        passcodeScreenView.insetsUpdated()
    }

    override fun viewWillAppear() {
        super.viewWillAppear()

        scheduleAutoConfirmExpiry()

        val startWithBiometrics =
            (passcodeViewState as? PasscodeViewState.Default)?.startWithBiometrics
                ?: (passcodeViewState as? PasscodeViewState.CustomHeader)?.startWithBiometrics
                ?: false

        if (window?.isPaused == true ||
            !startWithBiometrics ||
            !passcodeScreenView.allowBiometry ||
            ignoreBiometry ||
            AuthStore.getCooldownDate() > System.currentTimeMillis()
        ) {
            passcodeScreenView.inBiometry.animatedValue = false
        } else {
            if (!isDoingTask) passcodeScreenView.tryBiometrics()
        }

        passcodeScreenView.setupCooldown(AuthStore.getCooldownDate())
    }

    override fun onDestroy() {
        super.onDestroy()
        view.removeCallbacks(autoConfirmExpiry)
        passcodeScreenView.clearCooldown()
        if (!isDoingTask) onCancel?.invoke()
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        if (walletEvent is WalletEvent.WideLayoutChanged) {
            passcodeScreenView.relayoutForConfigurationChange()
        }
    }

    override fun onBackPressed(): Boolean {
        if (isDoingTask) return false // prevent back button action
        return super.onBackPressed()
    }

    private fun onAuthSuccess(result: String) {
        view.lockView()
        isDoingTask = true
        Logger.d(Logger.LogTag.PASSCODE_CONFIRM, "onAuthSuccess: Running task")
        task(result)
        if (isTaskAsync) {
            navigationBar?.fadeOutActions()
            passcodeScreenView.showIndicator()
        }
    }

    private fun refreshMfaBeforeProtectedAction() {
        // Re-sync MFA state with the server before running protected actions
        // so a stale local copy doesn't bypass Telegram approval. Best-effort: don't block the task.
        if (passcodeViewState is PasscodeViewState.CustomHeader) {
            ProtectedActionAuth.refreshMfa()
        }
    }

    override fun onEnterPasscode(
        passcode: String,
        callback: (wasCorrect: Boolean, cooldownDate: Long?) -> Unit
    ) {
        val customPasscodeVerifier = customPasscodeVerifier
        if (customPasscodeVerifier != null) {
            val isCorrect = customPasscodeVerifier(passcode)
            callback(isCorrect, null)
            if (isCorrect) {
                // customPasscodeVerifier path passes raw passcode (e.g., change passcode flow)
                onAuthSuccess(passcode)
            } else {
                onWrongInput?.invoke()
            }
        } else {
            if ((passcodeViewState as? PasscodeViewState.Default)?.isUnlockScreen == true) {
                // if (!WalletCore.isBridgeReady) {
                passcodeScreenView.showIndicator(animateToGreen = false)
                // }
            }
            WalletCore.doOnBridgeReady {
                val window = window ?: return@doOnBridgeReady
                try {
                    AuthStore.authorize(
                        window,
                        passcode,
                        extraAuthUsages,
                        forceLongSession,
                        authSessionLifetime
                    ) { success, enclaveToken, cooldownDate, error ->
                        callback(success, cooldownDate)
                        if (success && enclaveToken != null) {
                            refreshMfaBeforeProtectedAction()
                            onAuthSuccess(enclaveToken)
                        } else if (error != null) {
                            showError(error)
                        } else {
                            onWrongInput?.invoke()
                        }
                    }
                } catch (e: AuthCooldownError) {
                    callback(false, e.cooldownDate)
                }
            }
        }
    }

    override fun onBiometricToken(enclaveToken: String) {
        if ((passcodeViewState as? PasscodeViewState.Default)?.isUnlockScreen == true) {
            if (!WalletCore.isBridgeReady) {
                passcodeScreenView.showIndicator(animateToGreen = false)
            }
        }
        WalletCore.doOnBridgeReady {
            refreshMfaBeforeProtectedAction()
            onAuthSuccess(enclaveToken)
        }
    }

    override fun onAutoConfirm() {
        if (isDoingTask) return
        if (!WalletCore.isBridgeReady) passcodeScreenView.showIndicator()
        WalletCore.doOnBridgeReady {
            if (isDoingTask) return@doOnBridgeReady
            val token = AuthStore.getAutoConfirmToken()
            if (token == null) {
                passcodeScreenView.clearPasscode()
                exitAutoConfirm()
                return@doOnBridgeReady
            }
            refreshMfaBeforeProtectedAction()
            onAuthSuccess(token)
        }
    }

    private fun scheduleAutoConfirmExpiry() {
        view.removeCallbacks(autoConfirmExpiry)
        if (!withAutoConfirm) return
        val validUntil = AuthStore.getAutoConfirmValidUntil()
        if (validUntil == null) {
            exitAutoConfirm()
            return
        }
        view.postDelayed(autoConfirmExpiry, validUntil - System.currentTimeMillis())
    }

    private fun exitAutoConfirm() {
        if (!withAutoConfirm || isDoingTask) return
        withAutoConfirm = false
        view.removeCallbacks(autoConfirmExpiry)
        passcodeScreenView.exitAutoConfirm { insetsUpdated() }
    }

    override fun signOutPressed() {
        super.signOutPressed()
        showAlert(
            LocaleController.getString("Remove Wallet"),
            "${LocaleController.getString("\$logout_all_wallets_warning")} ${
                LocaleController.getString(
                    "\$all_secret_words_backup_reminder"
                )
            }"
                .toProcessedSpannableStringBuilder(),
            LocaleController.getString("Remove"),
            buttonPressed = {
                view.lockView()
                WalletCore.resetAccounts { ok, err ->
                    if (ok != true || err != null) {
                        view.unlockView()
                        showError(err)
                    }
                    Logger.d(Logger.LogTag.ACCOUNT, "signOutPressed: Resetting accounts")
                    WGlobalStorage.deleteAllWallets()
                    WSecureStorage.deleteAllWalletValues()
                    WalletContextManager.delegate?.get()?.restartApp()
                }
            },
            LocaleController.getString("Cancel"),
            primaryIsDanger = true
        )
    }

    fun restartAuth() {
        isDoingTask = false
        view.unlockView()
        passcodeScreenView.clearPasscode()
        if (isTaskAsync) navigationBar?.fadeInActions()
    }
}
