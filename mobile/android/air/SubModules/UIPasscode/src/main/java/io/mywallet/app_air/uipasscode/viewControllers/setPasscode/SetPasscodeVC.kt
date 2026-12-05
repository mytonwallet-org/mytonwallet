@file:Suppress("PropertyName")

package io.mywallet.app_air.uipasscode.viewControllers.setPasscode

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import io.mywallet.app_air.native_enclave.auth.AuthType
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.R
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.commonViews.HeaderAndActionsView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.fadeInObjectAnimator
import io.mywallet.app_air.uicomponents.widgets.hideKeyboard
import io.mywallet.app_air.uicomponents.widgets.shakeView
import io.mywallet.app_air.uipasscode.commonViews.PasscodeInputView
import io.mywallet.app_air.uipasscode.viewControllers.activateBiometric.ActivateBiometricVC
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.BiometricHelpers
import io.mywallet.app_air.walletcontext.secureStorage.WSecureStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.api.enclaveRemoveAuth
import io.mywallet.app_air.walletcore.api.enclaveSetupAuth
import io.mywallet.app_air.walletcore.stores.AuthSessionLifetime
import java.lang.ref.WeakReference
import kotlin.math.max

const val is6DigitPassSupported = false

@SuppressLint("ViewConstructor")
class SetPasscodeVC(
    context: Context,
    private val askToActivateBiometrics: Boolean,
    private val confirmingPasscode: String?,
    private val onCompletion: (passcode: String, isBiometricRequested: Boolean) -> Unit
) : WViewController(context),
    PasscodeInputView.Delegate {
    @Suppress("PropertyName")
    override val TAG = "SetPasscode"

    override val shouldDisplayTopBar = false
    override val shouldHideKeyboardOnDisappear = false

    override val isSwipeBackAllowed: Boolean = confirmingPasscode != null
    private var confirmedPasscode = false

    private val headerView: HeaderAndActionsView by lazy {
        val v = HeaderAndActionsView(
            context,
            HeaderAndActionsView.Media.Animation(
                animation = R.raw.animation_guard,
                repeat = true
            ),
            title = LocaleController.getString("The wallet is ready"),
            subtitle = LocaleController.getString(
                if (confirmingPasscode ==
                    null
                ) {
                    "Create a code to protect it"
                } else {
                    "Enter your code again"
                }
            ),
            onStarted = {
                passcodeInputView.fadeInObjectAnimator()?.start()
                switchLengthButton.fadeInObjectAnimator()?.start()
            },
            textsGap = 13f,
            subtitleViewId = if (confirmingPasscode == null) {
                R.id.passcode_set_subtitle
            } else {
                R.id.passcode_repeat_subtitle
            }
        )
        v
    }

    private val passcodeInputView: PasscodeInputView by lazy {
        val v = PasscodeInputView(context, WeakReference(this), showKeyboardOnFocus = true)
        v.id = R.id.passcode_set_input
        if (confirmingPasscode != null) v.passLength = confirmingPasscode.length
        v.alpha = 0f
        v.setOnClickListener {
            v.requestFocus()
        }
        v
    }

    private val switchLengthButton: WButton by lazy {
        val v = WButton(context, WButton.Type.SECONDARY)
        v.text =
            LocaleController.getString("Use 6-digit Passcode")
        v.alpha = 0f
        v.setOnClickListener {
            passcodeInputView.passcode = ""
            if (passcodeInputView.passLength == 4) {
                passcodeInputView.passLength = 6
                v.text =
                    LocaleController.getString("Use 4-digit Passcode")
            } else {
                passcodeInputView.passLength = 4
                v.text =
                    LocaleController.getString("Use 6-digit Passcode")
            }
        }
        v
    }

    override fun setupViews() {
        super.setupViews()

        view.addView(headerView)
        view.addView(passcodeInputView)
        if (is6DigitPassSupported && confirmingPasscode == null) view.addView(switchLengthButton)

        view.setConstraints {
            toTopPx(
                headerView,
                WNavigationBar.DEFAULT_HEIGHT.dp +
                    (navigationController?.getSystemBars()?.top ?: 0)
            )
            toCenterX(headerView)
            constrainMaxWidth(headerView.id, WWindow.WIDE_LAYOUT_INNER_WIDTH_DP.dp)
            topToBottom(passcodeInputView, headerView, 38f)
            toCenterX(passcodeInputView)
            if (is6DigitPassSupported && confirmingPasscode == null) {
                toBottomPx(
                    switchLengthButton,
                    16.dp + max(
                        (navigationController?.imeInsetBottom ?: 0),
                        (navigationController?.getSystemBars()?.bottom ?: 0)
                    )
                )
                toCenterX(switchLengthButton)
            }
        }

        if (confirmingPasscode != null) {
            setupNavBar(true)
            setTopBlur(false, false)
        }

        updateTheme()
    }

    override fun updateTheme() {
        super.updateTheme()

        view.setBackgroundColor(WColor.Background.color)
    }

    override fun viewWillAppear() {
        super.viewWillAppear()
        passcodeInputView.post {
            passcodeInputView.requestFocus()
            // Workaround to make sure `passcodeInputView` appears when resume from background
            passcodeInputView.postDelayed({
                passcodeInputView.requestFocus()
            }, 500)
        }
    }

    override fun viewDidAppear() {
        super.viewDidAppear()
        // Workaround to make sure variables are updated after pop
        insetsUpdated()
    }

    private var insetsUpdatedBefore = false
    private var wasShowingKeyboard = false
    override fun insetsUpdated() {
        super.insetsUpdated()
        view.constraintSet().apply {
            toTopPx(
                headerView,
                WNavigationBar.DEFAULT_HEIGHT.dp +
                    (navigationController?.getSystemBars()?.top ?: 0)
            )
            toBottomPx(
                switchLengthButton,
                16.dp + max(
                    (navigationController?.imeInsetBottom ?: 0),
                    (navigationController?.getSystemBars()?.bottom ?: 0)
                )
            )
        }.layoutAnimated(AnimationConstants.VERY_QUICK_ANIMATION)
        // Handle keyboard close event
        if (
            navigationController?.viewControllers?.lastOrNull() == this &&
            insetsUpdatedBefore &&
            (window?.imeInsets?.bottom ?: 0) == 0
        ) {
            if (!confirmedPasscode) {
                if (wasShowingKeyboard) pop() else passcodeInputView.requestFocus()
            }
        }
        wasShowingKeyboard = isKeyboardOpen
        insetsUpdatedBefore = true
    }

    override fun didChangePasscode(passcode: String) {
        // headerView.toggle(passcode.isNotEmpty())
    }

    override fun didEnterPasscode(passcode: String) {
        if (confirmingPasscode == null) {
            push(SetPasscodeVC(context, askToActivateBiometrics, passcode, onCompletion)) {
                passcodeInputView.passcode = ""
                headerView.toggle(false)
            }
        } else {
            if (passcode == confirmingPasscode) {
                val window = window ?: return
                confirmedPasscode = true
                Logger.d(
                    Logger.LogTag.PASSCODE_CONFIRM,
                    "didEnterPasscode: Passcode confirmed successfully"
                )
                passcodeInputView.showIndicator(true)

                WSecureStorage.deleteLegacyBiometricPasscode()
                WGlobalStorage.removeIsLegacyBiometricActivated()
                WalletCore.enclaveRemoveAuth(AuthType.BIOMETRIC)
                // The grant is not spent here: it is handed to the biometrics screen, which the user
                // reads and answers at their own pace, and only then creates the wallet.
                WalletCore.enclaveSetupAuth(
                    window,
                    AuthType.PASSCODE,
                    confirmingPasscode,
                    AuthSessionLifetime.USER_PACED_FLOW
                ) {
                        enclaveToken,
                        error
                    ->
                    if (enclaveToken == null || error != null) {
                        Logger.e(Logger.LogTag.PASSCODE_CONFIRM, "enclaveSetupAuth failed: $error")
                        passcodeInputView.showIndicator(false)
                        confirmedPasscode = false
                        showError(error)
                        return@enclaveSetupAuth
                    }

                    fun finalize(biometricsToken: String?) {
                        val isBiometricsActivated: Boolean = biometricsToken != null
                        Logger.d(
                            Logger.LogTag.PASSCODE_CONFIRM,
                            "finalize: isBiometricsActivated=$isBiometricsActivated"
                        )
                        view.lockView()
                        view.hideKeyboard()
                        onCompletion(biometricsToken ?: enclaveToken, biometricsToken != null)
                    }
                    if (askToActivateBiometrics && BiometricHelpers.canAuthenticate(context)) {
                        view.hideKeyboard()
                        push(
                            ActivateBiometricVC(
                                context,
                                enclaveToken,
                                onCompletion = { biometricsToken ->
                                    finalize(biometricsToken)
                                }
                            ),
                            onCompletion = {
                                // Pushed ActivateBiometricVC, Now remove confirming passcode from the navigation stack
                                navigationController?.removePrevViewControllerOnly()
                            }
                        )
                    } else {
                        finalize(null)
                    }
                }
            } else {
                wrongPasscode()
            }
        }
    }

    private fun wrongPasscode() {
        view.lockView()
        passcodeInputView.shakeView()
        Handler(Looper.getMainLooper()).postDelayed({
            pop()
        }, 500)
    }

    override fun onBackPressed(): Boolean {
        // Should not go back or accidentally close the app, from set passcode vc :)
        if (confirmingPasscode == null) return true
        return super.onBackPressed()
    }
}
