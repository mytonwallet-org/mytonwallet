package io.mywallet.app_air.uifutures

import android.content.Context
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uifutures.viewControllers.futuresWalletSelection.FuturesWalletSelectionVC
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeConfirmVC
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeViewState
import io.mywallet.app_air.walletcore.models.MAccount

/** Identifies navigation stacks opened by Futures when its backend flag is withdrawn. */
interface FuturesScreen

internal class FuturesPasscodeConfirmVC(
    context: Context,
    state: PasscodeViewState,
    task: (String) -> Unit
) : PasscodeConfirmVC(context, state, task),
    FuturesScreen

/** The wallet picker as Futures opens it */
internal class FuturesWalletPickerVC(
    context: Context,
    onAddWallet: ((WNavigationController) -> Unit)? = null,
    onSelect: (MAccount) -> Unit
) : FuturesWalletSelectionVC(context, onAddWallet = onAddWallet, onSelect = onSelect),
    FuturesScreen
