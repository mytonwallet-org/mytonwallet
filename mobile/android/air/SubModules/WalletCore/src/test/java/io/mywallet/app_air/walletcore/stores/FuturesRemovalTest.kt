package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletcore.moshi.ActivityExtra
import io.mywallet.app_air.walletcore.moshi.ApiActivityReconciliation
import io.mywallet.app_air.walletcore.moshi.ApiSwapStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiActivitiesPatch
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import java.math.BigInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FuturesRemovalTest {
    @Test
    fun removesTheFuturesRowsAndShowsTheTransfersTheyHid() {
        val depositLeg = transfer("0xdeposit:1", hiddenUnder = "perps:j1", isGasless = true)
        val withdrawalLeg = transfer("0xwithdrawal:1", hiddenUnder = "perps:j2")
        val localLeg = transfer("0xlocal:1", hiddenUnder = "perps:j3")
        val activities = listOf(
            perps("j1::backend-perps", direction = "deposit"),
            depositLeg,
            perps("j2::backend-perps", direction = "withdraw"),
            withdrawalLeg,
            // Only a backend row would replace a local one, and none comes without the transport
            perps("j3::local", direction = "deposit"),
            localLeg,
            // The polling that takes over refreshes the swap rows of the backend itself
            swap("s1::backend-swap")
        )

        assertEquals(
            MApiActivitiesPatch(
                accountId = "0-mainnet",
                upsert = listOf(
                    depositLeg.copy(
                        shouldHide = null,
                        extra = ActivityExtra(isGasless = true),
                        type = ApiTransactionType.PERPS_DEPOSIT
                    ),
                    withdrawalLeg.copy(shouldHide = null, extra = null),
                    localLeg.copy(
                        shouldHide = null,
                        extra = null,
                        type = ApiTransactionType.PERPS_DEPOSIT
                    )
                ),
                removeIds = listOf("j1::backend-perps", "j2::backend-perps", "j3::local")
            ),
            planFuturesRemoval("0-mainnet", activities)
        )
    }

    @Test
    fun leavesAnAccountWithoutFuturesRowsAsItIs() {
        assertNull(
            planFuturesRemoval(
                "0-mainnet",
                listOf(swap("s1::backend-swap"), transfer("0xlocal:1", hiddenUnder = "perps:j3"))
            )
        )
    }

    private fun transfer(id: String, hiddenUnder: String, isGasless: Boolean? = null) =
        MApiTransaction.Transaction(
            id = id,
            shouldHide = true,
            externalMsgHashNorm = null,
            extra = ActivityExtra(
                isGasless = isGasless,
                reconciliation = ApiActivityReconciliation(
                    operationId = hiddenUnder,
                    sourceActionIds = listOf(id),
                    hiddenSourceActionIds = listOf(id),
                    reason = MApiTransaction.PERPS_TRANSFER_REASON
                )
            ),
            timestamp = 1,
            amount = BigInteger.ONE,
            fromAddress = "from",
            toAddress = "to",
            fee = BigInteger.ZERO,
            tokenId = "arbitrum:native",
            isIncoming = false,
            normalizedAddress = "to"
        )

    private fun perps(id: String, direction: String) = MApiTransaction.Perps(
        id = id,
        timestamp = 1,
        status = "completed",
        tokenId = "arbitrum:native",
        amount = "1",
        direction = direction,
        stage = "executed"
    )

    private fun swap(id: String) = MApiTransaction.Swap(
        id = id,
        externalMsgHashNorm = null,
        timestamp = 1,
        from = "ton:native",
        fromAmount = 1.0,
        to = "tron:native",
        toAmount = 1.0,
        status = ApiSwapStatus.PENDING_TRUSTED
    )
}
