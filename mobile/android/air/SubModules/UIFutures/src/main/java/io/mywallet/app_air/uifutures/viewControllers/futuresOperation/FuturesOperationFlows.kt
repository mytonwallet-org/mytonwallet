package io.mywallet.app_air.uifutures.viewControllers.futuresOperation

import android.text.Spannable
import android.text.SpannableStringBuilder
import android.view.View
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.helpers.spans.WForegroundColorSpan
import io.mywallet.app_air.uicomponents.image.Content
import io.mywallet.app_air.uicomponents.widgets.passcode.headers.PasscodeHeaderSendView
import io.mywallet.app_air.uifutures.FuturesPasscodeConfirmVC
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.BALANCE_PRIMARY_SIZE
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toWithdrawalUsdcText
import io.mywallet.app_air.uifutures.viewControllers.futuresActivity.presentAllFuturesActivities
import io.mywallet.app_air.uifutures.viewControllers.futuresActivity.presentFuturesActivity
import io.mywallet.app_air.uifutures.viewControllers.futuresPosition.FuturesPositionVC
import io.mywallet.app_air.uifutures.viewControllers.operations.OperationToastController
import io.mywallet.app_air.uifutures.viewControllers.operations.OperationsPresentation
import io.mywallet.app_air.uipasscode.ProtectedActionAuth
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeViewState
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.views.PasscodeScreenView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.moshi.MApiOperation
import io.mywallet.app_air.walletcore.moshi.MApiPerpsQuote
import io.mywallet.app_air.walletcore.moshi.OPERATION_NEEDS_AUTHORIZATION
import io.mywallet.app_air.walletcore.moshi.PERPS_FUNDING_BALANCE
import io.mywallet.app_air.walletcore.moshi.PERPS_FUNDING_NEAR
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_FAILED
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_RUNNING
import io.mywallet.app_air.walletcore.moshi.PERPS_PAYMENT_TOKEN_ID
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_CLOSE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_REDUCE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_WITHDRAW
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.OperationsStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import kotlin.coroutines.cancellation.CancellationException
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

/** What a Futures order's card and toast do: finish its withdrawal, hide it, or open what it changed */
internal object FuturesOperationFlows {
    /** The trade's receipt once the activity lists it; otherwise the position, or the activity of a withdrawal */
    fun showOperation(screen: WViewController, operation: MApiOperation) {
        val order = operation.order ?: return
        val orderId = order.result?.orderId
        val fill = PerpsStore.fillsFor(operation.accountId)?.firstOrNull { fill ->
            (order.activityId != null && fill.activityId == order.activityId) ||
                (orderId != null && fill.oid == orderId)
        }
        if (fill != null) {
            screen.presentFuturesActivity(fill)
            return
        }
        val coin = PerpsStore.assetsById[order.assetId]?.name
        if (order.kind == PERPS_QUOTE_WITHDRAW || coin == null) {
            screen.presentAllFuturesActivities(null)
        } else {
            // Pushed as Futures home does, so the position has its way back
            val navigation = screen.navigationController?.tabBarController?.mainNavigationController
                ?: screen.navigationController
            navigation?.push(FuturesPositionVC(screen.context, coin))
                ?: screen.presentInNavigation(FuturesPositionVC(screen.context, coin))
        }
    }

    /** Authorizes the withdrawal of an order's proceeds, or hides one that ended */
    fun continueOperation(screen: WViewController, operation: MApiOperation) {
        if (operation.state == OPERATION_NEEDS_AUTHORIZATION) {
            finishWithdrawal(screen, operation)
            return
        }
        OperationToastController.scope.launch {
            try {
                OperationsStore.dismiss(operation)
            } catch (e: Exception) {
                screen.showFailure(e)
            }
        }
    }

    private fun finishWithdrawal(screen: WViewController, operation: MApiOperation) {
        val window = screen.window ?: return
        var sheet: WNavigationController? = null
        var isSubmitted = false
        fun resume(enclaveToken: String) {
            if (isSubmitted || !ConfigStore.isFuturesEnabled) return
            isSubmitted = true
            OperationToastController.scope.launch {
                val resumed = try {
                    OperationsStore.resume(operation, enclaveToken)
                } catch (e: Exception) {
                    sheet?.let { window.dismissNav(it) }
                    screen.showFailure(e)
                    return@launch
                }
                OperationToastController.follow(resumed)
                sheet?.let { window.dismissNav(it) }
            }
        }
        ProtectedActionAuth.confirm(
            onConfirmed = ::resume,
            requiresFreshAuthentication = true,
            onPasscodeRequired = {
                sheet =
                    WNavigationController(
                        window,
                        WNavigationController.PresentationConfig.PreferredFullScreen
                    )
                        .apply {
                            setRoot(
                                FuturesPasscodeConfirmVC(
                                    screen.context,
                                    PasscodeViewState.CustomHeader(
                                        passcodeHeader(screen, operation),
                                        LocaleController.getString("\$perps_operation_finish")
                                    ),
                                    task = ::resume
                                )
                            )
                            window.present(this)
                        }
            }
        )
    }

    private fun passcodeHeader(screen: WViewController, operation: MApiOperation): View {
        val order = operation.order
        val amount = (order?.withdrawalAmount ?: order?.amount)?.toDoubleOrNull()
        val availableHeight = screen.window?.windowView?.height ?: 0
        return PasscodeHeaderSendView(
            WeakReference(screen),
            (availableHeight * PasscodeScreenView.TOP_HEADER_MAX_HEIGHT_RATIO).roundToInt(),
            titleSizeSp = BALANCE_PRIMARY_SIZE
        ).apply {
            val subtitle = SpannableStringBuilder().append(
                LocaleController.getString("PerpsWithdrawReleased"),
                WForegroundColorSpan(WColor.SecondaryText),
                Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            config(
                TokenStore.getToken(PERPS_PAYMENT_TOKEN_ID)?.let { Content.of(it, false) }
                    ?: Content(Content.Image.Empty),
                amount?.toWithdrawalUsdcText() ?: "—",
                subtitle
            )
        }
    }

    private fun WViewController.showFailure(error: Throwable) {
        if (error is CancellationException) return
        showAlert(
            LocaleController.getString("Error"),
            error.message ?: LocaleController.getString("Error")
        )
    }
}

/**
 * Whether the SDK records the order as a long operation, which the toast follows: it moves funds to
 * or from the wallet
 */
internal val MApiPerpsQuote.movesFunds: Boolean
    get() = kind == PERPS_QUOTE_CLOSE || kind == PERPS_QUOTE_REDUCE || depositsFromWallet

/** Paid by a deposit from the wallet */
internal val MApiPerpsQuote.depositsFromWallet: Boolean
    get() = funding == PERPS_FUNDING_NEAR ||
        (funding != PERPS_FUNDING_BALANCE && (paymentAmount.toDoubleOrNull() ?: 0.0) > 0)

/**
 * Hands an order the SDK records to the toast once it has started, so [onHandedOff] closes the
 * confirmation only when something left: a deposit from the wallet once sent, any other order once
 * it signs. An order that fails before that stays in the confirmation, which says why. Call [start]
 * before executing, and [stop] once the confirmation keeps the order.
 */
internal class FuturesOperationHandoff(
    private val accountId: String,
    private val operationId: String,
    private val waitsForDeposit: Boolean,
    private val onHandedOff: () -> Unit
) : WalletCore.EventObserver {
    private var isActive = false

    fun start() {
        isActive = true
        OperationsStore.load(accountId)
        // The sections leave the new operation to the toast
        OperationsPresentation.beginStart(accountId)
        WalletCore.registerObserver(this)
    }

    fun stop() {
        if (!isActive) return
        isActive = false
        WalletCore.unregisterObserver(this)
        OperationsPresentation.endStart(accountId)
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        if (walletEvent != WalletEvent.OperationsUpdated &&
            walletEvent != WalletEvent.PerpsUpdated
        ) {
            return
        }
        if (!isStarted()) return
        val operation = OperationsStore.operation(operationId) ?: return
        stop()
        OperationToastController.follow(operation)
        onHandedOff()
    }

    private fun isStarted(): Boolean {
        val order = PerpsStore.operation(accountId, operationId) ?: return false
        return when (order.state) {
            PERPS_OPERATION_RUNNING ->
                order.stage != "preparing" &&
                    (!waitsForDeposit || order.depositTxHash != null)

            PERPS_OPERATION_FAILED -> false

            else -> true
        }
    }
}
