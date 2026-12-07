package io.mywallet.app_air.uifutures.viewControllers.futuresOperation

import android.animation.ValueAnimator
import android.os.Build
import android.os.SystemClock
import android.view.View
import androidx.constraintlayout.widget.ConstraintLayout
import io.mywallet.app_air.uicomponents.base.ITabsVC
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uifutures.FuturesScreen
import io.mywallet.app_air.uifutures.R
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toFuturesAmountString
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.moshi.MApiPerpsOperation
import io.mywallet.app_air.walletcore.moshi.MApiPerpsSide
import io.mywallet.app_air.walletcore.moshi.PERPS_FUNDING_BALANCE
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_COMPLETED
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_FAILED
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_RUNNING
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_CLOSE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_INCREASE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_OPEN
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_REDUCE
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Presents order feedback after Review closes, without taking ownership of execution. */
internal class FuturesOrderFeedback private constructor(private val window: WWindow) :
    WalletCore.EventObserver,
    View.OnAttachStateChangeListener {

    private val root = window.windowView
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var current: MApiPerpsOperation? = null
    private val failures = mutableMapOf<String, MApiPerpsOperation>()
    private var progressStartedAt: Long? = null

    /** Completes when Review hands the order over (`true`) or shows its result itself (`false`). */
    private var confirmation: CompletableDeferred<Boolean>? = null
    private var timer: Job? = null
    private var toast: FuturesOrderToastView? = null
    private var toastAccountId: String? = null
    private var successfulOrder: MApiPerpsOperation? = null
    private var toastStage: Stage? = null

    init {
        root.addOnAttachStateChangeListener(this)
        WalletCore.registerObserver(this)
    }

    fun begin(operation: MApiPerpsOperation) {
        timer?.cancel()
        removeToast()
        confirmation?.complete(true)
        confirmation = CompletableDeferred()
        current = operation
        failures.remove(operation.accountId)
        progressStartedAt = null
        if (operation.paysFromArbitrum() || operation.accountId != AccountStore.activeAccountId) {
            return
        }
        progressStartedAt = SystemClock.elapsedRealtime()
    }

    /** Progress and a fast terminal result wait until the confirmation is off screen. */
    fun dismissConfirmation(operation: MApiPerpsOperation, dismiss: (() -> Unit) -> Boolean) {
        val handoff = confirmation?.takeIf { current?.id == operation.id }
        if (handoff == null) {
            dismiss {}
            return
        }
        val onDismissed: () -> Unit = {
            val latest = PerpsStore.operation(operation.accountId, operation.id)
            if (current?.id == operation.id && latest?.state == PERPS_OPERATION_RUNNING) {
                val remaining = progressStartedAt?.let {
                    PENDING_TIMEOUT_MS - (SystemClock.elapsedRealtime() - it)
                } ?: 0L
                if (remaining > 0L) {
                    showToast(operation, Stage.PROGRESS)
                    scheduleDismiss(remaining)
                }
                notifyUpdate()
            }
            handoff.complete(true)
        }
        if (!dismiss(onDismissed)) {
            progressStartedAt = null
            handoff.complete(true)
        }
    }

    /** Review shows the result itself, so no toast or banner follows it. */
    fun keepInReview(operation: MApiPerpsOperation) {
        if (current?.id == operation.id) confirmation?.complete(false)
    }

    /** Review closed without handing the order over, so the result shows here. */
    fun releaseConfirmation(operationId: String) {
        if (current?.id == operationId) confirmation?.complete(true)
    }

    fun follow(operation: MApiPerpsOperation, execution: Deferred<MApiPerpsOperation>) {
        scope.launch {
            val settledOperation = execution.await()
            val settledAt = SystemClock.elapsedRealtime()
            val result = settledOperation.copy(
                reviewedQuote = settledOperation.reviewedQuote ?: operation.reviewedQuote
            )
            val isHandedOff = confirmation?.takeIf { current?.id == operation.id }?.await() ?: true
            // An order of another account took over the toast; the failure still shows on its account
            if (current?.id != operation.id) {
                if (result.isFeedbackFailure) {
                    failures[result.accountId] = result
                    notifyUpdate()
                }
                return@launch
            }
            current = null
            confirmation = null
            val wasQuick = progressStartedAt?.let {
                settledAt - it < PENDING_TIMEOUT_MS
            } == true
            progressStartedAt = null
            when {
                !isHandedOff -> hideToast()

                result.isFeedbackFailure -> {
                    failures[result.accountId] = result
                    if (result.accountId == AccountStore.activeAccountId && !isFuturesVisible()) {
                        showToast(result, Stage.FAILURE)
                        scheduleDismiss(FAILURE_DURATION_MS, dismissOnFutures = true)
                    } else {
                        hideToast()
                    }
                }

                result.state == PERPS_OPERATION_COMPLETED && result.error == null && wasQuick &&
                    result.accountId == AccountStore.activeAccountId -> {
                    successfulOrder = result
                    showToast(result, Stage.SUCCESS)
                    scheduleDismiss(SUCCESS_DURATION_MS)
                }

                else -> hideToast()
            }
            notifyUpdate()
        }
    }

    fun hidesBanner(operation: MApiPerpsOperation): Boolean = toastAccountId == operation.accountId

    fun failureFor(accountId: String?, assetId: String? = null): MApiPerpsOperation? =
        failures[accountId]?.takeIf {
            (assetId == null || it.assetId == assetId) && !hidesBanner(it)
        }

    fun dismissFailure(operation: MApiPerpsOperation) {
        if (failures[operation.accountId]?.id != operation.id) return
        failures.remove(operation.accountId)
        notifyUpdate()
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.PerpsUpdated -> {
                if (toastStage == Stage.SUCCESS) {
                    successfulOrder?.let { toast?.updateText(label(it, Stage.SUCCESS)) }
                }
                val operation = current ?: return
                if (progressStartedAt != null &&
                    PerpsStore.operation(operation.accountId, operation.id)?.stage == "withdrawal"
                ) {
                    progressStartedAt = null
                    hideToast()
                }
            }

            is WalletEvent.AccountChanged -> {
                progressStartedAt = null
                hideToast(animated = false)
            }

            else -> {}
        }
    }

    override fun onViewAttachedToWindow(v: View) = Unit

    override fun onViewDetachedFromWindow(v: View) {
        scope.cancel()
        removeToast()
        WalletCore.unregisterObserver(this)
        v.removeOnAttachStateChangeListener(this)
        v.setTag(R.id.futures_order_feedback, null)
    }

    private fun showToast(operation: MApiPerpsOperation, stage: Stage) {
        val enters = toast == null
        val currentToast = toast ?: FuturesOrderToastView(window).also { pill ->
            toast = pill
            root.addView(
                pill,
                ConstraintLayout.LayoutParams(
                    ConstraintLayout.LayoutParams.WRAP_CONTENT,
                    ConstraintLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    startToStart = ConstraintLayout.LayoutParams.PARENT_ID
                    endToEnd = ConstraintLayout.LayoutParams.PARENT_ID
                    topToTop = ConstraintLayout.LayoutParams.PARENT_ID
                    topMargin = (window.topNavigationController?.getSystemBars()?.top ?: 0) + 20.dp
                    constrainedWidth = true
                    marginStart = 16.dp
                    marginEnd = 16.dp
                }
            )
        }
        toastAccountId = operation.accountId
        toastStage = stage
        currentToast.bind(label(operation, stage), stage)
        if (enters) currentToast.playEntrance()
    }

    private fun scheduleDismiss(duration: Long, dismissOnFutures: Boolean = false) {
        timer?.cancel()
        timer = scope.launch {
            val deadline = SystemClock.elapsedRealtime() + duration
            while (SystemClock.elapsedRealtime() < deadline) {
                if (window.topViewController?.isLockedScreen == true ||
                    (dismissOnFutures && isFuturesVisible())
                ) {
                    break
                }
                delay(minOf((deadline - SystemClock.elapsedRealtime()).coerceAtLeast(1), 80L))
            }
            timer = null
            if (toastStage == Stage.PROGRESS) progressStartedAt = null
            hideToast()
        }
    }

    private fun hideToast(animated: Boolean = true) {
        timer?.cancel()
        timer = null
        val pill = toast ?: return
        if (!animated) {
            removeToast()
            notifyUpdate()
            return
        }
        if (toastStage == null) return
        toastStage = null
        pill.playExit {
            if (toast === pill && toastStage == null) {
                removeToast()
                notifyUpdate()
            }
        }
    }

    private fun removeToast() {
        toast?.let(root::removeView)
        toast = null
        toastAccountId = null
        successfulOrder = null
        toastStage = null
    }

    private fun isFuturesVisible(): Boolean = when (val top = window.topViewController) {
        is FuturesScreen -> true
        is ITabsVC -> top.activeNavigationController?.viewControllers?.lastOrNull() is FuturesScreen
        else -> false
    }

    private fun notifyUpdate() = WalletCore.notifyEvent(WalletEvent.PerpsUpdated)

    enum class Stage { PROGRESS, SUCCESS, FAILURE }

    private enum class Copy(val progress: String, val success: String, val failure: String) {
        OPEN(
            "Opening %leverage% %side% %asset%",
            "%leverage% %side% %asset% Opened",
            "Position Didn't Open"
        ),
        CLOSE("Closing %leverage% %side% %asset%", "Position Closed", "Position Didn't Close"),
        INCREASE(
            "Increasing %leverage% %side% %asset%",
            "Position Increased",
            "Position Didn't Increase"
        ),
        REDUCE("Reducing %leverage% %side% %asset%", "Position Reduced", "Position Didn't Reduce")
    }

    companion object {
        private const val PENDING_TIMEOUT_MS = 10_000L
        private const val SUCCESS_DURATION_MS = 3_000L
        private const val FAILURE_DURATION_MS = 4_000L

        fun get(window: WWindow?): FuturesOrderFeedback? =
            window?.windowView?.getTag(R.id.futures_order_feedback) as? FuturesOrderFeedback

        fun attach(window: WWindow): FuturesOrderFeedback =
            get(window) ?: FuturesOrderFeedback(window).also {
                window.windowView.setTag(R.id.futures_order_feedback, it)
            }

        fun label(operation: MApiPerpsOperation, stage: Stage): String {
            val copy = when (operation.kind) {
                PERPS_QUOTE_OPEN -> Copy.OPEN
                PERPS_QUOTE_CLOSE -> Copy.CLOSE
                PERPS_QUOTE_INCREASE -> Copy.INCREASE
                else -> Copy.REDUCE
            }
            val template = when (stage) {
                Stage.PROGRESS -> copy.progress
                Stage.SUCCESS -> copy.success
                Stage.FAILURE -> copy.failure
            }
            val quote = operation.reviewedQuote
            val asset = PerpsStore.snapshotFor(operation.accountId)?.assets
                ?.firstOrNull { it.id == operation.assetId }
                ?: PerpsStore.assetsById[operation.assetId]
            val side = when (quote?.side) {
                MApiPerpsSide.LONG -> LocaleController.getString("\$perps_feedback_long")
                MApiPerpsSide.SHORT -> LocaleController.getString("\$perps_feedback_short")
                null -> ""
            }
            val leverage = quote?.leverage?.let { "${it}x" }.orEmpty()
            val title = LocaleController.getStringWithKeyValues(
                template,
                listOf(
                    "%asset%" to (asset?.displayName ?: futuresOperationSymbol(operation)),
                    "%side%" to side,
                    "%leverage%" to leverage
                )
            ).trim()
            val pnl = if (stage == Stage.SUCCESS && operation.kind == PERPS_QUOTE_CLOSE) {
                operation.orderId?.let { id ->
                    PerpsStore.fillsFor(operation.accountId)?.firstOrNull {
                        it.oid == id && it.asset?.id == operation.assetId
                    }?.realizedPnl
                }
            } else {
                null
            }
            if (pnl == null) return title
            return "$title ${pnl.toFuturesAmountString(showPositiveSign = true)}"
        }
    }
}

internal val MApiPerpsOperation.hasOrderFeedback: Boolean
    get() = kind == PERPS_QUOTE_OPEN || kind == PERPS_QUOTE_CLOSE ||
        kind == PERPS_QUOTE_INCREASE || kind == PERPS_QUOTE_REDUCE

internal val MApiPerpsOperation.isFeedbackFailure: Boolean
    get() = state == PERPS_OPERATION_FAILED && error !in REVIEW_ERRORS

private val REVIEW_ERRORS = setOf(
    "PerpsQuoteExpired",
    "PerpsReviewChanged",
    "PerpsPositionChanged",
    "PerpsPositionExists"
)

internal fun MApiPerpsOperation.paysFromArbitrum(): Boolean =
    (kind == PERPS_QUOTE_OPEN || kind == PERPS_QUOTE_INCREASE) &&
        reviewedQuote?.let {
            it.funding != PERPS_FUNDING_BALANCE &&
                (it.paymentAmount.toDoubleOrNull() ?: 0.0) > 0
        } == true

internal fun animatesOrderFeedback(): Boolean = WGlobalStorage.getAreAnimationsActive() &&
    (
        !DEBUG_MODE || Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            ValueAnimator.areAnimatorsEnabled()
        )
