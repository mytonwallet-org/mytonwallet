package io.mywallet.app_air.uicreatewallet.helpers

import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeConfirmVC
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeViewState
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcore.models.MBridgeError

/**
 * Asks for the passcode again to finish adding a wallet, when the session from the passcode entered before the secret
 * words has lapsed (see `isEnclaveSessionUsable`), and runs [finish] with the new session's token. A failed [finish]
 * reports its error here, and the passcode can be entered again.
 */
internal fun WViewController.askPasscodeAgain(
    title: String,
    finish: (enclaveToken: String) -> Unit
) {
    push(
        object : PasscodeConfirmVC(
            context,
            PasscodeViewState.Default(
                LocaleController.getString("Enter Passcode"),
                "",
                title,
                showNavigationSeparator = false,
                startWithBiometrics = true
            ),
            task = finish
        ) {
            override fun showError(error: MBridgeError?) {
                super.showError(error)
                restartAuth()
            }
        }
    )
}
