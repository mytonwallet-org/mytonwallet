package io.mywallet.app_air.uifutures.viewControllers.operations

import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toPriceString
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcore.moshi.MApiOperation
import io.mywallet.app_air.walletcore.moshi.MApiPerpsSide
import io.mywallet.app_air.walletcore.moshi.OPERATION_CANCELLED
import io.mywallet.app_air.walletcore.moshi.OPERATION_COMPLETED
import io.mywallet.app_air.walletcore.moshi.OPERATION_FAILED
import io.mywallet.app_air.walletcore.moshi.OPERATION_KIND_PERPS_ORDER
import io.mywallet.app_air.walletcore.moshi.OPERATION_NEEDS_ATTENTION
import io.mywallet.app_air.walletcore.moshi.OPERATION_NEEDS_AUTHORIZATION
import io.mywallet.app_air.walletcore.moshi.PERPS_PAYMENT_TOKEN_ID
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_CLOSE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_OPEN
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_REDUCE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_WITHDRAW
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.OperationsStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import io.mywallet.app_air.walletcore.stores.TokenStore

/** How a long operation reads on its toast and its card, whatever its kind */
data class OperationDisplayData(
    val id: String,
    val phase: Phase,
    val title: String,
    /** What the operation is about, such as the market a buy is in */
    val subtitle: String,
    /** What is happening now, or how it ended */
    val status: String,
    /** The share of its steps done, from 0 to 1 */
    val progress: Double,
    val image: String? = null,
    /** The card's button */
    val actionTitle: String? = null
) {
    enum class Phase {
        IN_PROGRESS,

        /** Waits for the user, who continues it with the action */
        NEEDS_ACTION,
        COMPLETED,

        /** Stopped; the status says where the funds it moved are */
        FAILED
    }
}

object OperationDisplayAdapter {
    /** Null for a kind this version can't show, or one of a feature the backend config leaves out */
    fun make(operation: MApiOperation): OperationDisplayData? = when (operation.kind) {
        OPERATION_KIND_PERPS_ORDER ->
            if (ConfigStore.isFuturesEnabled) makePerpsOrder(operation) else null

        else -> OperationKindAddon.of(operation)?.makeDisplayData(operation)
    }

    /** Whether the operation is a Futures order, which Futures home shows too */
    fun isPerpsOrder(operation: MApiOperation): Boolean =
        operation.kind == OPERATION_KIND_PERPS_ORDER

    fun phase(state: String): OperationDisplayData.Phase = when (state) {
        OPERATION_NEEDS_AUTHORIZATION -> OperationDisplayData.Phase.NEEDS_ACTION

        OPERATION_COMPLETED -> OperationDisplayData.Phase.COMPLETED

        OPERATION_NEEDS_ATTENTION, OPERATION_FAILED, OPERATION_CANCELLED ->
            OperationDisplayData.Phase.FAILED

        // Running, waiting, or a state this version doesn't know
        else -> OperationDisplayData.Phase.IN_PROGRESS
    }

    // A running step counts as half done, so the progress moves when a step starts
    fun progress(operation: MApiOperation): Double {
        if (operation.state == OPERATION_COMPLETED || operation.steps.isEmpty()) return 1.0
        val done = operation.steps.sumOf {
            when (it.state) {
                "done" -> 1.0
                "running" -> 0.5
                else -> 0.0
            }
        }
        return done / operation.steps.size
    }
}

private fun OperationDisplayAdapter.makePerpsOrder(
    operation: MApiOperation
): OperationDisplayData? {
    val order = operation.order ?: return null
    val phase = phase(operation.state)
    val asset = PerpsStore.assetsById[order.assetId]
    val actionTitle = when (phase) {
        OperationDisplayData.Phase.NEEDS_ACTION ->
            LocaleController.getString("\$perps_operation_finish")

        OperationDisplayData.Phase.FAILED -> LocaleController.getString("Hide")

        else -> null
    }
    val subtitle = order.deposit?.let { deposit ->
        val amount = deposit.amount.toDoubleOrNull()
            ?.toString(COIN_DECIMALS, "", COIN_DECIMALS, smartDecimals = true) ?: "—"
        "$amount ${deposit.symbol}"
    } ?: LocaleController.getString("PerpsWithdrawalToWallet")
    val image = if (order.kind == PERPS_QUOTE_WITHDRAW) {
        TokenStore.getToken(PERPS_PAYMENT_TOKEN_ID)?.image
    } else {
        asset?.image
    }
    // A reduce or close that filled reads as done, even when the withdrawal of its proceeds stopped
    val titlePhase = if (phase == OperationDisplayData.Phase.FAILED &&
        operation.stepState("trade") == "done"
    ) {
        OperationDisplayData.Phase.COMPLETED
    } else {
        phase
    }
    return OperationDisplayData(
        operation.id,
        phase,
        perpsOrderTitle(order, titlePhase, asset?.displayName ?: asset?.symbol),
        subtitle,
        perpsOrderStatus(operation, order),
        progress(operation),
        image,
        actionTitle
    )
}

/** The titles of the order feedback the Futures screens show elsewhere, as on iOS */
private fun perpsOrderTitle(
    order: MApiOperation.Order,
    phase: OperationDisplayData.Phase,
    assetName: String?
): String {
    val isActive =
        phase == OperationDisplayData.Phase.IN_PROGRESS ||
            phase == OperationDisplayData.Phase.NEEDS_ACTION
    if (order.kind == PERPS_QUOTE_WITHDRAW) {
        val key = when {
            isActive -> "\$operation_withdrawing_title"
            phase == OperationDisplayData.Phase.COMPLETED -> "\$operation_withdrawn_title"
            else -> "\$operation_withdrawal_failed_title"
        }
        return LocaleController.getStringWithKeyValues(
            key,
            listOf("%amount%" to money(order.amount))
        )
    }
    val (progress, completed, failed) = when (order.kind) {
        PERPS_QUOTE_OPEN -> Triple(
            "Opening %leverage% %side% %asset%",
            "%leverage% %side% %asset% Opened",
            "Position Didn't Open"
        )

        PERPS_QUOTE_CLOSE -> Triple(
            "Closing %leverage% %side% %asset%",
            "Position Closed",
            "Position Didn't Close"
        )

        PERPS_QUOTE_REDUCE -> Triple(
            "Reducing %leverage% %side% %asset%",
            "Position Reduced",
            "Position Didn't Reduce"
        )

        else -> Triple(
            "Increasing %leverage% %side% %asset%",
            "Position Increased",
            "Position Didn't Increase"
        )
    }
    val template = when {
        isActive -> progress
        phase == OperationDisplayData.Phase.COMPLETED -> completed
        else -> failed
    }
    val side = when (order.side) {
        MApiPerpsSide.LONG -> LocaleController.getString("\$perps_feedback_long")
        MApiPerpsSide.SHORT -> LocaleController.getString("\$perps_feedback_short")
        null -> ""
    }
    return LocaleController.getStringWithKeyValues(
        template,
        listOf(
            // A catalogue not read yet leaves the venue's name, the last part of the ID
            "%asset%" to (assetName ?: order.assetId.substringAfterLast(":")),
            "%side%" to side,
            "%leverage%" to order.leverage?.let { "${it}x" }.orEmpty()
        )
    ).split(" ").filter { it.isNotEmpty() }.joinToString(" ")
}

private fun perpsOrderStatus(operation: MApiOperation, order: MApiOperation.Order): String {
    val isExit = order.deposit == null
    return when (operation.state) {
        OPERATION_COMPLETED -> if (!isExit || order.kind == PERPS_QUOTE_WITHDRAW) {
            money(order.amount)
        } else {
            // A reduce or close whose proceeds the venue did not offer to withdraw leaves them in the balance
            order.withdrawalAmount?.let(::money)
                ?: LocaleController.getString("\$perps_operation_in_balance")
        }

        OPERATION_NEEDS_AUTHORIZATION -> LocaleController.getString(
            "\$operation_step_authorize"
        )

        OPERATION_NEEDS_ATTENTION, OPERATION_FAILED, OPERATION_CANCELLED ->
            LocaleController
                .getString(perpsOrderProblemKey(operation.error?.code, isExit))

        else -> LocaleController.getString(
            when {
                operation.stepState("deposit") == "running" -> "\$operation_step_deposit"

                // The backend places the order once the deposit arrives
                operation.stepState(
                    "deposit"
                ) == "done" && operation.stepState("trade") != "done" ->
                    "\$operation_step_arrival"

                operation.stepState(
                    "withdrawal"
                ) == "running" -> "\$operation_step_withdraw"

                else -> "\$operation_step_order"
            }
        )
    }
}

/** Where the funds of an order that stopped are */
private fun perpsOrderProblemKey(code: String?, isExit: Boolean): String = when (code) {
    "not_sent" -> "\$operation_nothing_spent"

    "deposit_uncertain", "withdrawal_uncertain" -> "\$operation_check_activity"

    "order_uncertain" -> "\$operation_check_positions"

    "order_failed" -> if (isExit) {
        "\$perps_operation_nothing_changed"
    } else {
        "\$perps_operation_in_balance"
    }

    else -> "\$perps_operation_in_balance"
}

private const val COIN_DECIMALS = 8

/** What the toast and the In Progress sections show of the operations, so each operation shows in one of them */
object OperationsPresentation {
    /** The operation the toast follows */
    var toastOperationId: String? = null
        internal set

    // While a confirmation starts an operation for the toast, when it began, per account. The sections leave out
    // what starts meanwhile, so a screen under the confirmation shows no card that the toast is about to take.
    private val startTimes = mutableMapOf<String, Long>()

    // Operations whose end the toast showed
    private val toastEndedIds = mutableSetOf<String>()

    /** Call before the confirmation that starts an operation the toast will follow, and [endStart] once it closes */
    fun beginStart(accountId: String) {
        startTimes[accountId] = System.currentTimeMillis()
    }

    fun endStart(accountId: String) {
        startTimes.remove(accountId)
    }

    /** Whether a confirmation is starting the operation, as it began while one was open for its account */
    internal fun isStarting(operation: MApiOperation): Boolean =
        startTimes[operation.accountId]?.let { operation.createdAt >= it } == true

    /** The toast leaves an operation it followed to its end out of the sections */
    internal fun releaseToast(operation: MApiOperation) {
        if (operation.state == OPERATION_COMPLETED || operation.state == OPERATION_CANCELLED) {
            toastEndedIds.add(operation.id)
        }
        if (toastOperationId == operation.id) toastOperationId = null
    }

    /**
     * The account's operations in progress, those waiting for the user, those that stopped until the user hides them,
     * and those that just completed, newest first
     */
    fun makeCards(
        accountId: String?,
        isIncluded: (MApiOperation) -> Boolean = { true }
    ): List<OperationDisplayData> {
        return OperationsStore.operations(accountId).filter { operation ->
            if (!isIncluded(operation) || operation.id == toastOperationId ||
                operation.id in toastEndedIds
            ) {
                return@filter false
            }
            if (isStarting(operation)) return@filter false
            when (operation.state) {
                OPERATION_COMPLETED -> OperationsStore.isRecentlyCompleted(operation.id)
                OPERATION_CANCELLED -> false
                else -> true
            }
        }.sortedByDescending { it.createdAt }.mapNotNull(OperationDisplayAdapter::make)
    }
}

private fun money(value: String?): String =
    value?.toBigDecimalOrNull()?.toDouble()?.toPriceString() ?: "—"
