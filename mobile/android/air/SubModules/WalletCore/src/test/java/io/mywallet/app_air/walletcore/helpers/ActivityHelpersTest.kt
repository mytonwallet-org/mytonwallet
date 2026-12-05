package io.mywallet.app_air.walletcore.helpers

import io.mywallet.app_air.walletcore.moshi.ApiSwapCexTransaction
import io.mywallet.app_air.walletcore.moshi.ApiSwapStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiSwapCexTransactionStatus
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import java.math.BigInteger
import org.junit.Assert.assertEquals
import org.junit.Test

class ActivityHelpersTest {
    @Test
    fun preservesApprovalAcrossContractCallHistorySnapshots() {
        val approval = transaction("approval", ApiTransactionStatus.COMPLETED).copy(
            type = ApiTransactionType.APPROVAL,
            isApprovalUnlimited = true
        )
        val contractCall = approval.copy(
            type = ApiTransactionType.CALL_CONTRACT,
            amount = BigInteger.ZERO,
            tokenId = "tron:native",
            isApprovalUnlimited = null
        )
        for (snapshots in listOf(
            listOf(approval, contractCall),
            listOf(contractCall, approval),
            listOf(approval, contractCall, approval, contractCall)
        )) {
            var cached: MApiTransaction? = null
            for (incoming in snapshots) {
                cached = ActivityHelpers.selectActivityForCache(cached, incoming)
            }
            assertEquals(approval, cached)
        }
    }

    @Test
    fun acceptsAllowanceCorrectionsAndTransfers() {
        val approval = transaction("approval", ApiTransactionStatus.COMPLETED).copy(
            type = ApiTransactionType.APPROVAL,
            isApprovalUnlimited = true
        )
        val revoked = approval.copy(amount = BigInteger.ZERO, isApprovalUnlimited = false)
        val transfer = approval.copy(type = null, isApprovalUnlimited = null)
        val otherCall = approval.copy(id = "other", type = ApiTransactionType.CALL_CONTRACT)

        for (incoming in listOf(revoked, transfer, otherCall)) {
            assertEquals(incoming, ActivityHelpers.selectActivityForCache(approval, incoming))
        }
    }

    @Test
    fun preservesSdkStableAliasAcrossSameIdUpdates() {
        val existing = transaction("chain-id", ApiTransactionStatus.CONFIRMED).also {
            it.replacedStableId = "local-id"
        }
        val incoming = transaction("chain-id", ApiTransactionStatus.COMPLETED)

        val adjusted = ActivityHelpers.preserveStatusProgress(existing, incoming)

        assertEquals("local-id", adjusted.getStableId())
    }

    @Test
    fun doesNotInferStableAliasAcrossDifferentIds() {
        val existing = transaction("first-chain-id", ApiTransactionStatus.CONFIRMED).also {
            it.replacedStableId = "local-id"
        }
        val incoming = transaction("second-chain-id", ApiTransactionStatus.COMPLETED)

        val adjusted = ActivityHelpers.preserveStatusProgress(existing, incoming)

        assertEquals("second-chain-id", adjusted.getStableId())
    }

    @Test
    fun preservesCexStatusAlongsideFailedSwapStatus() {
        val existing = swap(ApiSwapStatus.FAILED, MApiSwapCexTransactionStatus.FAILED)
        val incoming = swap(ApiSwapStatus.PENDING, MApiSwapCexTransactionStatus.WAITING)

        val adjusted = ActivityHelpers.preserveStatusProgress(existing, incoming)

        assertEquals(existing, adjusted)
    }

    @Test
    fun pollsPendingCrossChainBackendSwapsBesidesCexOnes() {
        val crossChain =
            crossChainSwap(
                "vt-id:backend-swap",
                to = "arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831"
            )
        val sameChain =
            crossChainSwap(
                "dex-id:backend-swap",
                to = "base:0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2"
            )
        val local =
            crossChainSwap(
                "vt-id:local",
                to = "arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831"
            )
        val completed =
            crossChainSwap(
                "done-id:backend-swap",
                to = "arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
                status = ApiSwapStatus.COMPLETED
            )

        assertEquals(
            listOf("vt-id"),
            ActivityHelpers.pendingCexSwapHashes(listOf(crossChain, sameChain, local, completed))
        )
    }

    private fun crossChainSwap(
        id: String,
        to: String,
        status: ApiSwapStatus = ApiSwapStatus.PENDING_TRUSTED
    ) = MApiTransaction.Swap(
        id = id,
        externalMsgHashNorm = null,
        timestamp = 1,
        from = "base:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        fromAmount = 1.0,
        to = to,
        toAmount = 1.0,
        status = status,
        cex = null
    )

    private fun swap(status: ApiSwapStatus, cexStatus: MApiSwapCexTransactionStatus) =
        MApiTransaction.Swap(
            id = "swap-id",
            externalMsgHashNorm = null,
            timestamp = 1,
            from = "toncoin",
            fromAmount = 1.0,
            to = "doge",
            toAmount = 1.0,
            status = status,
            cex = ApiSwapCexTransaction(
                payinAddress = "payin",
                payoutAddress = "payout",
                status = cexStatus,
                transactionId = "tx"
            )
        )

    private fun transaction(id: String, status: ApiTransactionStatus) = MApiTransaction.Transaction(
        id = id,
        externalMsgHashNorm = null,
        timestamp = 1,
        amount = BigInteger.ONE,
        fromAddress = "from",
        toAddress = "to",
        fee = BigInteger.ZERO,
        tokenId = "ton:native",
        isIncoming = false,
        normalizedAddress = "to",
        status = status
    )
}
