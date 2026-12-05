package io.mywallet.app_air.uifutures.viewControllers.futures.helpers

import io.mywallet.app_air.walletcore.moshi.MApiPerpsOperation
import io.mywallet.app_air.walletcore.moshi.PERPS_BRIDGE_COMPLETED
import io.mywallet.app_air.walletcore.moshi.PERPS_BRIDGE_PENDING
import io.mywallet.app_air.walletcore.moshi.PERPS_BRIDGE_UNTRACKED
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_COMPLETED
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_RUNNING

/** What the banner of a balance withdrawal says. */
internal enum class FuturesWithdrawalStatus {
    WITHDRAWING,
    TAKING_LONGER,
    ARRIVED,
    FAILED,
    NOT_CONFIRMED
}

/** Possibly still on its way, so the Futures Balance card does not offer another withdrawal. */
internal val MApiPerpsOperation.blocksBalanceWithdrawal: Boolean
    get() = isUnresolved || withdrawalStatus().let {
        it == FuturesWithdrawalStatus.WITHDRAWING || it == FuturesWithdrawalStatus.TAKING_LONGER
    }

/**
 * Without a bridge status from the backend, Hyperliquid accepting the withdrawal is the
 * last known state, and the banner shows it as arrived. Only Hyperliquid rejecting it proves
 * the funds stayed; any other failure after sending is not confirmed.
 */
internal fun MApiPerpsOperation.withdrawalStatus(
    now: Long = System.currentTimeMillis()
): FuturesWithdrawalStatus {
    val isBridging = state == PERPS_OPERATION_RUNNING || (
        state == PERPS_OPERATION_COMPLETED && bridgeActivityId != null &&
            (bridgeStatus == null || bridgeStatus == PERPS_BRIDGE_PENDING)
        )
    return when {
        isRejectedWithdrawal -> FuturesWithdrawalStatus.FAILED

        isBridging -> if (now - createdAt >= WITHDRAWAL_TAKING_LONGER_MS) {
            FuturesWithdrawalStatus.TAKING_LONGER
        } else {
            FuturesWithdrawalStatus.WITHDRAWING
        }

        state == PERPS_OPERATION_COMPLETED &&
            (
                bridgeActivityId == null || bridgeStatus == PERPS_BRIDGE_COMPLETED ||
                    bridgeStatus == PERPS_BRIDGE_UNTRACKED
                ) ->
            FuturesWithdrawalStatus.ARRIVED

        else -> FuturesWithdrawalStatus.NOT_CONFIRMED
    }
}

private const val WITHDRAWAL_TAKING_LONGER_MS = 10 * 60 * 1000L
