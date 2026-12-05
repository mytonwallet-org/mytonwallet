package io.mywallet.app_air.uifutures.viewControllers.futuresOperation

import android.annotation.SuppressLint
import android.content.Context
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.widget.NestedScrollView
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.KeyValueRowView
import io.mywallet.app_air.uicomponents.commonViews.ReversedCornerViewUpsideDown
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uifutures.FuturesPasscodeConfirmVC
import io.mywallet.app_air.uifutures.FuturesScreen
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.message
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.FuturesWithdrawalStatus
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toPriceString
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.withdrawalStatus
import io.mywallet.app_air.uifutures.viewControllers.futuresActivity.futuresTransferIdRow
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.PERPS_QUOTE_EXPIRED_ERROR
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.futuresErrorText
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.futuresPaymentSymbol
import io.mywallet.app_air.uipasscode.ProtectedActionAuth
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeViewState
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.formatDateAndTime
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.MApiPerpsOperation
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_COMPLETED
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_FAILED
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_PARTIAL
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_RUNNING
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_UNKNOWN
import io.mywallet.app_air.walletcore.moshi.PERPS_PARTIAL_FILL_ERROR
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_WITHDRAW
import io.mywallet.app_air.walletcore.moshi.PERPS_WITHDRAWAL_REJECTED_ERROR
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

private const val EXECUTION_UNKNOWN_ERROR = "PerpsExecutionUnknown"
private val PRE_SUBMISSION_ERRORS = listOf(
    "PerpsUnchanged",
    PERPS_QUOTE_EXPIRED_ERROR,
    "PerpsUnsupportedAccount",
    "PerpsOperationPending",
    "PerpsInvalidOperation"
)

internal fun WViewController.presentFuturesOperation(operation: MApiPerpsOperation) {
    presentInNavigation(FuturesOperationVC(context, operation.accountId, operation.id))
}

internal fun futuresOperationSymbol(operation: MApiPerpsOperation): String =
    PerpsStore.snapshotFor(operation.accountId)?.assets
        ?.firstOrNull { it.id == operation.assetId }?.symbol
        ?: operation.assetId.substringAfterLast(":")

internal fun futuresOperationTitle(operation: MApiPerpsOperation): String {
    val key = when (operation.kind) {
        "open" -> "Open Position"
        "increase" -> "Increase Position"
        "reduce" -> "Reduce Position"
        "close" -> "Close Position"
        "leverage" -> "PerpsChangeLeverage"
        PERPS_QUOTE_WITHDRAW -> "Withdrawal"
        else -> "Edit Position"
    }
    val symbol = futuresOperationSymbol(operation)
    return LocaleController.getString(key) + if (symbol.isEmpty()) "" else " · $symbol"
}

internal fun futuresOperationMessage(operation: MApiPerpsOperation): String = when {
    operation.kind == PERPS_QUOTE_WITHDRAW -> futuresWithdrawalMessage(operation)

    operation.error?.startsWith(PERPS_WITHDRAWAL_REJECTED_ERROR) == true ->
        futuresErrorText(operation.error.orEmpty())

    else -> futuresStateMessage(operation)
}

private fun futuresWithdrawalMessage(operation: MApiPerpsOperation): String =
    when (val status = operation.withdrawalStatus()) {
        FuturesWithdrawalStatus.WITHDRAWING, FuturesWithdrawalStatus.TAKING_LONGER ->
            LocaleController.getString(
                if (operation.state == PERPS_OPERATION_RUNNING) {
                    "PerpsWithdrawalProcessing"
                } else {
                    "PerpsWithdrawalOnItsWay"
                }
            )

        FuturesWithdrawalStatus.ARRIVED -> status.message(operation)

        FuturesWithdrawalStatus.FAILED -> futuresErrorText(operation.error.orEmpty())

        FuturesWithdrawalStatus.NOT_CONFIRMED -> LocaleController.getString(
            "PerpsWithdrawalUnknown"
        )
    }

/** Only errors the SDK raises before submitting are safe to treat as failed. */
internal fun futuresSubmissionFailure(
    current: MApiPerpsOperation,
    error: Throwable
): MApiPerpsOperation {
    val thrownMessage = (error as? JSWebViewBridge.ApiError)?.thrownMessage
    val rejection = PRE_SUBMISSION_ERRORS.firstOrNull { thrownMessage?.contains(it) == true }
    return if (rejection != null) {
        current.copy(state = PERPS_OPERATION_FAILED, stage = "finished", error = rejection)
    } else {
        current.copy(state = PERPS_OPERATION_UNKNOWN, error = EXECUTION_UNKNOWN_ERROR)
    }
}

private fun futuresStateMessage(operation: MApiPerpsOperation): String = when (operation.state) {
    PERPS_OPERATION_RUNNING -> LocaleController.getString("PerpsProcessing")

    PERPS_OPERATION_PARTIAL -> LocaleController.getString("PerpsWithdrawalPending")

    PERPS_OPERATION_UNKNOWN -> LocaleController.getString("PerpsExecutionUnknown")

    PERPS_OPERATION_FAILED -> futuresErrorText(operation.error.orEmpty())

    else -> LocaleController.getString(
        if (operation.error == PERPS_PARTIAL_FILL_ERROR) {
            PERPS_PARTIAL_FILL_ERROR
        } else {
            "PerpsReconciled"
        }
    )
}

/** The status of one reviewed order, and the way out of a blocked one. */
@SuppressLint("ViewConstructor")
class FuturesOperationVC(
    context: Context,
    private val accountId: String,
    private val operationId: String
) : WViewController(context),
    FuturesScreen,
    WalletCore.EventObserver {
    @Suppress("PropertyName")
    override val TAG = "FuturesOperation"

    override val shouldDisplayBottomBar = false

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    override val displayedAccount =
        DisplayedAccount(accountId, AccountStore.isPushedTemporary)
    private val actions = FuturesOperationActions(
        this,
        accountId,
        scope,
        onBusyChanged = { updateContent() },
        onUpdated = { operation = it }
    )
    private val isBusy
        get() = actions.isBusy

    // Settled operations leave the store, so the last known record stays on screen
    private var operation = PerpsStore.operation(accountId, operationId)

    private val messageLabel = WLabel(context).apply {
        setStyle(16f)
        gravity = Gravity.CENTER
    }

    private val rowsView = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }

    private val scrollView = NestedScrollView(context).apply {
        id = View.generateViewId()
        isVerticalScrollBarEnabled = false
    }

    private val content = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }

    private val bottomPanel by lazy { ReversedCornerViewUpsideDown(context, scrollView) }

    private val refreshButton = WButton(context).apply {
        id = View.generateViewId()
        type = WButton.Type.SECONDARY_WITH_BACKGROUND
        text = LocaleController.getString("Refresh")
        setOnClickListener { refresh() }
    }

    private val actionButton = WButton(context).apply {
        id = View.generateViewId()
        type = WButton.Type.PRIMARY
        setOnClickListener { performAction() }
    }

    override fun setupViews() {
        super.setupViews()
        setupNavBar(true)
        navigationBar?.addCloseButton()
        WalletCore.registerObserver(this)

        content.addView(
            messageLabel,
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                topMargin = STATUS_TOP_MARGIN.dp
            }
        )
        content.addView(
            rowsView,
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                topMargin = 24.dp
            }
        )
        scrollView.addView(content, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        view.addView(scrollView, ConstraintLayout.LayoutParams(MATCH_PARENT, 0))
        view.addView(bottomPanel, ConstraintLayout.LayoutParams(MATCH_PARENT, 0))
        view.addView(refreshButton, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
        view.addView(actionButton, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
        view.setConstraints {
            toTop(scrollView)
            toCenterX(scrollView)
            bottomToTop(scrollView, actionButton, 12f)
            toStart(refreshButton, 20f)
            endToStart(refreshButton, actionButton, 6f)
            toEnd(actionButton, 20f)
            startToEnd(actionButton, refreshButton, 6f)
            topToTop(refreshButton, actionButton)
            topToTop(bottomPanel, actionButton, -ViewConstants.GAP - ViewConstants.BLOCK_RADIUS)
            toBottom(bottomPanel)
        }
        insetsUpdated()
        updateTheme()
        updateContent()
    }

    override fun viewWillAppear() {
        super.viewWillAppear()
        refresh()
        PerpsStore.watch(this, POLL_INTERVAL_MS)
    }

    override fun viewWillDisappear() {
        super.viewWillDisappear()
        PerpsStore.unwatch(this)
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        messageLabel.setTextColor(WColor.SecondaryText.color)
        rowsView.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.BLOCK_RADIUS.dp,
            clipToBounds = true
        )
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        val bottomInset = navigationController?.getSystemBars()?.bottom ?: 0
        content.setPaddingRelative(
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset,
            (navigationController?.getSystemBars()?.top ?: 0) + WNavigationBar.DEFAULT_HEIGHT.dp,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            0
        )
        view.setConstraints {
            toBottomPx(actionButton, bottomInset + BUTTON_BOTTOM_MARGIN.dp)
        }
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        if (walletEvent != WalletEvent.PerpsUpdated) return
        operation = PerpsStore.operation(accountId, operationId) ?: operation
        updateContent()
    }

    override fun onDestroy() {
        WalletCore.unregisterObserver(this)
        scope.cancel()
        PerpsStore.dismissOperationStatus(operationId)
        super.onDestroy()
    }

    private fun updateContent() {
        val operation = operation
        val isSuccess = operation?.state == PERPS_OPERATION_COMPLETED &&
            operation.error != PERPS_PARTIAL_FILL_ERROR
        setNavTitle(
            LocaleController.getString(if (isSuccess) "PerpsCompleted" else "PerpsOperationStatus"),
            animated = false
        )
        messageLabel.text = operation?.let(::futuresOperationMessage)
            ?: LocaleController.getString("Unavailable")
        actionButton.text = LocaleController.getString(
            when {
                operation?.state == PERPS_OPERATION_PARTIAL -> "PerpsWithdrawReleased"
                operation?.blocksTrading == true -> "Hide"
                else -> "Close"
            }
        )
        actionButton.isLoading = isBusy
        actionButton.isEnabled = !isBusy
        updateRows(operation)
    }

    private fun updateRows(operation: MApiPerpsOperation?) {
        rowsView.removeAllViews()
        operation ?: return
        val rows = buildList {
            add(
                KeyValueRowView(
                    context,
                    LocaleController.getString("Order"),
                    futuresOperationTitle(operation)
                )
            )
            add(
                KeyValueRowView(
                    context,
                    LocaleController.getString("Date"),
                    Date(operation.createdAt).formatDateAndTime(DATE_FORMAT)
                )
            )
            operation.orderId?.let {
                add(KeyValueRowView(context, LocaleController.getString("Order ID"), it.toString()))
            }
            operation.filledSize?.let {
                add(
                    KeyValueRowView(
                        context,
                        LocaleController.getString("Position Size"),
                        "$it ${futuresOperationSymbol(operation)}".trim()
                    )
                )
            }
            operation.averagePrice?.toDoubleOrNull()?.let {
                add(
                    KeyValueRowView(
                        context,
                        LocaleController.getString("Price"),
                        it.toPriceString()
                    )
                )
            }
            operation.depositTxHash?.let {
                add(futuresTransferIdRow(it, operation.depositChain ?: MBlockchain.arbitrum.name))
            }
        }
        rows.forEachIndexed { index, row: KeyValueRowView ->
            row.setLast(index == rows.lastIndex)
            rowsView.addView(row)
        }
    }

    private fun refresh() {
        if (!isBusy) PerpsStore.refreshOperations()
    }

    private fun performAction() {
        if (isBusy) return
        val operation = operation
        when {
            operation?.state == PERPS_OPERATION_PARTIAL -> actions.withdrawReleasedMargin(operation)
            else -> window?.dismissLastNav()
        }
    }

    private companion object {
        const val STATUS_TOP_MARGIN = 24
        const val BUTTON_BOTTOM_MARGIN = 16
        const val POLL_INTERVAL_MS = 5_000L
        const val DATE_FORMAT = "MMM d, HH:mm"
    }
}

/** Offers a blocked operation's way out in an alert, in place of its status screen. */
internal fun WViewController.showFuturesOperationAlert(
    operation: MApiPerpsOperation,
    actions: FuturesOperationActions
) {
    if (actions.isBusy) return
    val title = futuresOperationTitle(operation)
    val withdrawalStatus = operation.takeIf { it.kind == PERPS_QUOTE_WITHDRAW }?.withdrawalStatus()
    when {
        withdrawalStatus == FuturesWithdrawalStatus.FAILED -> showAlert(
            title,
            futuresOperationMessage(operation),
            button = LocaleController.getString("Retry"),
            buttonPressed = { actions.withdrawBalance() },
            secondaryButton = LocaleController.getString("Close")
        )

        withdrawalStatus == FuturesWithdrawalStatus.NOT_CONFIRMED -> showAlert(
            title,
            futuresOperationMessage(operation),
            button = LocaleController.getString("Refresh"),
            buttonPressed = { PerpsStore.refreshOperations() },
            secondaryButton = LocaleController.getString("Close")
        )

        operation.state == PERPS_OPERATION_PARTIAL -> showAlert(
            title,
            futuresOperationMessage(operation),
            button = LocaleController.getString("PerpsWithdrawReleased"),
            buttonPressed = { actions.withdrawReleasedMargin(operation) },
            secondaryButton = LocaleController.getString("Cancel")
        )

        else -> {
            PerpsStore.refreshOperations()
            showAlert(title, futuresOperationMessage(operation))
            if (operation.isUnseenPartialFill) PerpsStore.dismissOperationStatus(operation.id)
        }
    }
}

/** Withdraws the margin a partial order released. */
internal class FuturesOperationActions(
    private val host: WViewController,
    val accountId: String,
    private val scope: CoroutineScope,
    private val onBusyChanged: () -> Unit = {},
    private val onUpdated: (MApiPerpsOperation) -> Unit = {}
) {
    var isBusy = false
        private set
    private var passcodeNav: WNavigationController? = null

    fun withdrawReleasedMargin(saved: MApiPerpsOperation) {
        if (isBusy) return
        setBusy(true)
        scope.launch {
            val amount = callOrAlert(ApiMethod.Perps.PrepareWithdrawal(accountId, saved.id))
            setBusy(false)
            amount?.let { confirmWithdrawal(saved, it) }
        }
    }

    fun withdrawBalance() {
        if (isBusy) return
        PerpsStore.pendingOperation(accountId)?.let {
            host.showFuturesOperationAlert(it, this)
            return
        }
        setBusy(true)
        scope.launch {
            val quote = callOrAlert(ApiMethod.Perps.PrepareBalanceWithdrawal(accountId))
            setBusy(false)
            quote ?: return@launch
            host.presentInNavigation(FuturesBalanceWithdrawalVC(host.context, accountId, quote))
        }
    }

    private fun confirmWithdrawal(saved: MApiPerpsOperation, amount: String) {
        val task = { token: String -> withdraw(saved, token) }
        ProtectedActionAuth.confirm(
            onConfirmed = task,
            requiresFreshAuthentication = true,
            onPasscodeRequired = passcode@{
                if (!ConfigStore.isFuturesEnabled) return@passcode
                passcodeNav = host.presentInNavigation(
                    FuturesPasscodeConfirmVC(
                        host.context,
                        PasscodeViewState.CustomHeader(
                            withdrawalHeader(amount),
                            LocaleController.getString("Confirm")
                        ),
                        task = task
                    )
                )
            }
        )
    }

    private fun withdrawalHeader(amount: String) = LinearLayout(host.context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(0, 24.dp, 0, 24.dp)
        addView(
            WLabel(context).apply {
                setStyle(20f, WFont.Medium)
                gravity = Gravity.CENTER
                setTextColor(WColor.PrimaryText.color)
                text = LocaleController.getString("PerpsWithdrawReleased")
            },
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
        )
        addView(
            WLabel(context).apply {
                setStyle(17f)
                gravity = Gravity.CENTER
                setTextColor(WColor.SecondaryText.color)
                text = "$amount $futuresPaymentSymbol"
            },
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = 8.dp }
        )
    }

    private fun withdraw(saved: MApiPerpsOperation, enclaveToken: String) {
        if (!ConfigStore.isFuturesEnabled || isBusy) return
        setBusy(true)
        val execution = PerpsStore.execute(
            saved.copy(state = PERPS_OPERATION_RUNNING, stage = "preparing"),
            submit = {
                WalletCore.call(
                    ApiMethod.Perps.RetryWithdrawal(accountId, enclaveToken, saved.id)
                )
            },
            resolveFailure = { current, error ->
                // Unless the review had expired, the withdrawal may have been submitted
                val isExpired = (error as? JSWebViewBridge.ApiError)?.thrownMessage
                    ?.contains(PERPS_QUOTE_EXPIRED_ERROR) == true
                current.copy(
                    state = if (isExpired) PERPS_OPERATION_PARTIAL else PERPS_OPERATION_UNKNOWN,
                    stage = "withdrawal",
                    error = if (isExpired) PERPS_QUOTE_EXPIRED_ERROR else "PerpsExecutionUnknown"
                )
            }
        )
        scope.launch {
            val result = execution.await()
            onUpdated(result)
            passcodeNav?.let { nav ->
                passcodeNav = null
                host.window?.dismissNav(nav)
            }
            setBusy(false)
            if (result.state != PERPS_OPERATION_COMPLETED &&
                result.state != PERPS_OPERATION_RUNNING
            ) {
                host.showAlert(
                    LocaleController.getString("Error"),
                    futuresOperationMessage(result)
                )
            }
        }
    }

    private suspend fun <T> callOrAlert(method: ApiMethod<T>): T? = try {
        WalletCore.call(method)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Throwable) {
        host.showAlert(LocaleController.getString("Error"), errorText(e))
        null
    }

    /** The bridge reports an operation that carries an `error` as a failed call. */
    private suspend fun callOperation(method: ApiMethod<MApiPerpsOperation>): MApiPerpsOperation =
        try {
            WalletCore.call(method)
        } catch (e: JSWebViewBridge.ApiError) {
            e.parsedResult as? MApiPerpsOperation ?: throw e
        }

    private fun errorText(error: Throwable): String =
        (error as? JSWebViewBridge.ApiError)?.thrownMessage?.let(::futuresErrorText)
            ?: LocaleController.getString("PerpsUnavailable")

    private fun setBusy(isBusy: Boolean) {
        this.isBusy = isBusy
        onBusyChanged()
    }
}
