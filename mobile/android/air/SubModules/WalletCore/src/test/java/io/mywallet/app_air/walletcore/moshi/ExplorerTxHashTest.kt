package io.mywallet.app_air.walletcore.moshi

import io.mywallet.app_air.walletcore.helpers.ExplorerHelpers
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchainExplorer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ExplorerTxHashTest {
    private val moshi = MoshiBuilder.build()

    @Test
    fun summarySwapIsLinkedByItsTraceIdOnceKnown() {
        val swap = decodeSwap(""""externalMsgHashNorm": "message-hash", "traceId": "trace-id",""")

        assertEquals("trace-id", swap.traceId)
        assertEquals("trace-id", swap.getExplorerTxHash())
    }

    @Test
    fun summarySwapWithoutTraceIdIsLinkedByItsMessageHash() {
        val swap = decodeSwap(""""externalMsgHashNorm": "message-hash",""")

        assertEquals(null, swap.traceId)
        assertEquals("message-hash", swap.getExplorerTxHash())
    }

    @Test
    fun swapThatLearnsItsExplorerHashCountsAsChanged() {
        val bare = decodeSwap("")

        assertTrue(decodeSwap(""""traceId": "trace-id",""").isChanged(bare))
        assertTrue(decodeSwap(""""externalMsgHashNorm": "message-hash",""").isChanged(bare))
        assertFalse(decodeSwap("").isChanged(bare))
    }

    @Test
    fun summarySwapWithoutAnyHashHasNoTransactionToLink() {
        val swap = decodeSwap("")

        assertEquals(null, swap.getExplorerTxHash())
    }

    @Test
    fun localTransferWhoseHashIsNotATransactionYetHasNothingToLink() {
        val pendingExtra = """"extra": {"isHashPending": true},"""
        val pending = decodeTransaction("0xuserop:local", pendingExtra)

        assertFalse(pending.hasTransactionHash())
        assertEquals(null, pending.getExplorerTxHash())
        assertTrue(decodeTransaction("0xuserop:local", "").hasTransactionHash())
        assertTrue(decodeTransaction("0xtx", pendingExtra).hasTransactionHash())
    }

    @Test
    fun hashWithoutTraceIdOpensOnlyExplorersThatFindMessageHashes() {
        assertEquals(
            listOf(MBlockchainExplorer.TONSCAN, MBlockchainExplorer.TONVIEWER),
            ExplorerHelpers.transactionExplorers(MBlockchain.ton, isTraceId = false)
        )
        assertEquals(
            MBlockchain.ton.transactionExplorers(),
            ExplorerHelpers.transactionExplorers(MBlockchain.ton, isTraceId = true)
        )
        assertEquals(
            MBlockchain.ethereum.transactionExplorers(),
            ExplorerHelpers.transactionExplorers(MBlockchain.ethereum, isTraceId = false)
        )
    }

    private fun decodeSwap(fields: String): MApiTransaction.Swap {
        val json = """
            {
              "id": "2551567::backend-swap", "kind": "swap", "timestamp": 1, $fields
              "from": "ton:native", "to": "ton:native", "fromAmount": "1", "toAmount": "1",
              "status": "completed", "transactionIds": {}
            }
        """.trimIndent()
        return moshi.adapter(MApiTransaction::class.java).fromJson(json) as MApiTransaction.Swap
    }

    private fun decodeTransaction(id: String, fields: String): MApiTransaction.Transaction {
        val json = """
            {
              "id": "$id", "kind": "transaction", "timestamp": 1, $fields
              "amount": "-5000000", "fromAddress": "from", "toAddress": "to", "fee": "0",
              "tokenId": "ethereum:0xusdc", "isIncoming": false, "externalMsgHashNorm": null,
              "normalizedAddress": "to", "status": "pending"
            }
        """.trimIndent()
        val adapter = moshi.adapter(MApiTransaction::class.java)
        return adapter.fromJson(json) as MApiTransaction.Transaction
    }
}
