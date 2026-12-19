package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletcore.MINT_CARD_ADDRESS
import io.mywallet.app_air.walletcore.MINT_CARD_CLOCK_TOLERANCE_MS
import io.mywallet.app_air.walletcore.MINT_CARD_PENDING_TIMEOUT_MS
import io.mywallet.app_air.walletcore.MINT_CARD_REFUND_COMMENT
import io.mywallet.app_air.walletcore.MW_CARDS_COLLECTION
import io.mywallet.app_air.walletcore.TON_USDT_TOKEN_ID
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiNft
import io.mywallet.app_air.walletcore.moshi.ApiNftMetadata
import io.mywallet.app_air.walletcore.moshi.ApiTokenWithPrice
import io.mywallet.app_air.walletcore.moshi.ApiTransactionStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import java.math.BigInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PendingCardMintsTest {
    private companion object {
        const val PAID_AT = 1_000_000L
    }

    private val card = ApiNft(
        chain = MBlockchain.ton,
        address = "minted-card",
        thumbnail = null,
        image = null,
        collectionAddress = MW_CARDS_COLLECTION,
        isOnSale = false,
        metadata = ApiNftMetadata(fragmentUrl = "https://fragment.com")
    )

    @Test
    fun deliveryBelongsOnlyToTheSubmittingAccountAndIsConsumedOnce() {
        val pending = pendingCardMints()
        pending.recordSubmission("minting", 100_500)
        pending.recordSubmission("removed", 100_500)
        pending.remove("removed")
        val delivery = transaction(nft = card)

        assertNull(pending.consume("other", listOf(delivery)))
        assertNull(pending.consume("removed", listOf(delivery)))
        assertEquals(
            PendingCardMints.Resolution.Minted(card),
            pending.consume("minting", listOf(delivery))
        )
        assertNull(pending.consume("minting", listOf(delivery)))
    }

    @Test
    fun wipedMintsAreForgottenInMemoryAndStorage() {
        val storage = MemoryStorage()
        val pending = pendingCardMints(storage)
        pending.recordSubmission("minting", 100_500)
        pending.recordSubmission("other", 100_500)

        pending.removeAll()

        assertNull(pending.consume("minting", listOf(transaction(nft = card))))
        assertEquals(
            emptyList<String>(),
            pendingCardMints(storage).restore(listOf("minting", "other"))
        )
    }

    @Test
    fun historicalPendingFailedLocalAndMarketplaceActivitiesCannotInstallCard() {
        val pending = pendingCardMints()
        pending.recordSubmission("minting", 100_500)
        val ignored = listOf(
            // Earlier than a device clock running ahead of the chain explains
            transaction(nft = card, timestamp = 100_500 - MINT_CARD_CLOCK_TOLERANCE_MS - 1),
            transaction(nft = card, status = ApiTransactionStatus.PENDING),
            transaction(nft = card, status = ApiTransactionStatus.FAILED),
            transaction(nft = card, id = "delivery:local"),
            transaction(nft = card, isIncoming = false),
            transaction(nft = card, type = ApiTransactionType.NFT_TRADE),
            transaction(nft = card).copy(shouldHide = true),
            transaction(nft = card.copy(chain = MBlockchain.tron)),
            transaction(nft = card.copy(collectionAddress = "other")),
            transaction(nft = card, tokenId = "tron:native")
        )

        ignored.forEach { assertNull(pending.consume("minting", listOf(it))) }
        assertEquals(
            PendingCardMints.Resolution.Minted(card),
            pending.consume("minting", ignored + transaction(nft = card))
        )
    }

    @Test
    fun mintRefundDisplaysFullTokenAmount() {
        val gram = ApiTokenWithPrice(
            name = "Gram",
            symbol = "GRAM",
            tokenId = "ton:native",
            decimals = 9,
            chain = "ton",
            precision = 1,
            priceUsd = null,
            percentChange24h = null
        )
        val refund = transaction(
            fromAddress = MINT_CARD_ADDRESS,
            comment = MINT_CARD_REFUND_COMMENT
        ).copy(amount = BigInteger.valueOf(49_990_000_000L))
        assertEquals(9, refund.displayAmountDecimals(gram))
        val usdt = gram.copy(tokenId = TON_USDT_TOKEN_ID, decimals = 6, symbol = "USDT")
        val usdtRefund = refund.copy(
            tokenId = TON_USDT_TOKEN_ID,
            amount = BigInteger.valueOf(49_990_001L)
        )
        assertEquals(6, usdtRefund.displayAmountDecimals(usdt))
        val ordinary = refund.copy(fromAddress = "sender").displayAmountDecimals(gram)
        assertEquals(1, ordinary)
        assertEquals(ordinary, refund.copy(comment = "Payment").displayAmountDecimals(gram))
        assertEquals(ordinary, refund.copy(isIncoming = false).displayAmountDecimals(gram))
        assertEquals(ordinary, refund.copy(tokenId = "eth:native").displayAmountDecimals(gram))
    }

    @Test
    fun confirmedRefundClearsPendingMintButDeliveryWinsWhenBothArrive() {
        val pending = pendingCardMints()
        pending.recordSubmission("minting", 100_500)
        val refund = transaction(
            fromAddress = MINT_CARD_ADDRESS,
            comment = MINT_CARD_REFUND_COMMENT
        )

        assertNull(
            pending.consume(
                "minting",
                listOf(refund.copy(status = ApiTransactionStatus.PENDING))
            )
        )
        assertNull(pending.consume("minting", listOf(refund.copy(fromAddress = "other"))))
        assertEquals(
            PendingCardMints.Resolution.Minted(card),
            pending.consume("minting", listOf(refund, transaction(nft = card)))
        )

        pending.recordSubmission("minting", 100_500)
        assertEquals(
            PendingCardMints.Resolution.Refunded,
            pending.consume("minting", listOf(refund))
        )

        pending.recordSubmission("minting", 100_500)
        assertEquals(
            PendingCardMints.Resolution.Refunded,
            pending.consume("minting", listOf(refund.copy(tokenId = TON_USDT_TOKEN_ID)))
        )
        assertNull(pending.consume("minting", listOf(transaction(nft = card))))
    }

    @Test
    fun pendingMintSurvivesRelaunchUntilItsCardOrTwentyFourHoursPass() {
        val storage = MemoryStorage()
        pendingCardMints(storage).recordSubmission("minting", 100_500)
        pendingCardMints(storage).recordSubmission("removed", 100_500)
        pendingCardMints(storage).recordSubmission("expired", 100_500)

        val relaunched = pendingCardMints(storage) { 100_500 + MINT_CARD_PENDING_TIMEOUT_MS - 1 }
        assertEquals(listOf("minting", "removed"), relaunched.restore(listOf("minting", "removed")))
        relaunched.remove("removed")
        assertTrue("minting" in relaunched)
        assertFalse("removed" in relaunched)
        assertEquals(
            PendingCardMints.Resolution.Minted(card),
            relaunched.consume("minting", listOf(transaction(nft = card)))
        )
        assertFalse("minting" in relaunched)
        assertEquals(emptyMap<String, Long>(), storage.values.filterKeys { it != "expired" })

        val late = pendingCardMints(storage) { 100_500 + MINT_CARD_PENDING_TIMEOUT_MS }
        assertEquals(emptyList<String>(), late.restore(listOf("expired")))
        assertFalse(storage.values.containsKey("expired"))
    }

    @Test
    fun mintExpiringWhileTheAppRunsEndsWithoutInstallingTheLateCard() {
        var now = 200_000L
        val pending = pendingCardMints { now }
        pending.recordSubmission("minting", 100_500)
        now = 100_500 + MINT_CARD_PENDING_TIMEOUT_MS

        assertEquals(
            PendingCardMints.Resolution.Expired,
            pending.consume("minting", listOf(transaction(nft = card)))
        )
        assertNull(pending.consume("minting", listOf(transaction(nft = card))))
    }

    @Test
    fun cardStampedMinutesBeforeThePaymentByAClockRunningAheadCompletesTheMint() {
        val pending = pendingCardMints()
        pending.recordSubmission("minting", 100_500)

        assertEquals(
            PendingCardMints.Resolution.Minted(card),
            pending.consume(
                "minting",
                listOf(
                    transaction(
                        nft = card,
                        timestamp =
                            100_500 - 3 * 60_000
                    )
                )
            )
        )
    }

    @Test
    fun cardTheHistoryAlreadyShowsSentAwayEndsTheMintWithoutInstalling() {
        val pending = pendingCardMints()
        val delivery = transaction(nft = card, timestamp = 101_000)
        val failedSend = transaction(
            id = "failed-send",
            nft = card,
            timestamp = 102_000,
            status = ApiTransactionStatus.FAILED,
            isIncoming = false
        )
        // A send still pending may fail and leave the card in the wallet
        val pendingSend = transaction(
            id = "pending-send",
            nft = card,
            timestamp = 102_000,
            status = ApiTransactionStatus.PENDING,
            isIncoming = false
        )
        val localSend = transaction(
            id = "send:local",
            nft = card,
            timestamp = 102_000,
            isIncoming = false
        )
        // Listing the card or taking it off sale leaves it in the wallet
        val auctions = listOf(
            ApiTransactionType.NFT_AUCTION_START,
            ApiTransactionType.NFT_AUCTION_CANCEL
        ).map {
            transaction(
                id = "auction",
                nft = card,
                timestamp = 102_000,
                isIncoming = false,
                type = it
            )
        }
        // A listing's transfer between two other wallets is hidden and never moved our card
        val hiddenTransfer = transaction(
            id = "hidden-transfer",
            nft = card,
            timestamp = 102_000,
            isIncoming = false
        ).copy(shouldHide = true)
        for (departure in listOf(failedSend, pendingSend, localSend, hiddenTransfer) + auctions) {
            pending.recordSubmission("minting", 100_500)
            assertEquals(
                PendingCardMints.Resolution.Minted(card),
                pending.consume("minting", listOf(departure, delivery))
            )
        }

        val sale = transaction(
            id = "sale",
            nft = card,
            timestamp = 102_000,
            type = ApiTransactionType.NFT_TRADE
        )
        val send = transaction(id = "send", nft = card, timestamp = 102_000, isIncoming = false)
        for (departure in listOf(sale, send)) {
            pending.recordSubmission("minting", 100_500)
            assertEquals(
                PendingCardMints.Resolution.MintedAndSent,
                pending.consume("minting", listOf(departure, delivery))
            )
        }
    }

    @Test
    fun mintEndsAtItsDeadlineWithoutAnyActivity() {
        var now = 3_700_000L
        val storage = MemoryStorage()
        val timers = Timers()
        val expired = mutableListOf<String>()
        val pending = PendingCardMints(storage, { now }, timers::schedule, expired::add)
        pending.recordSubmission("minting", 100_500)
        pending.recordSubmission("resolved", 100_500)
        pending.consume("resolved", listOf(transaction(nft = card)))
        pending.recordSubmission("paid-again", 100_500)
        pending.recordSubmission("paid-again", 2_000_000)

        // A clock set back after the payment moves the deadline away
        now = 100_000
        timers.runAll()
        assertEquals(emptyList<String>(), expired)

        now = 100_500 + MINT_CARD_PENDING_TIMEOUT_MS
        timers.runAll()
        assertEquals(listOf("minting"), expired)
        assertEquals(mapOf("paid-again" to 2_000_000L), storage.values)
        assertNull(pending.consume("minting", listOf(transaction(nft = card))))

        now = 2_000_000 + MINT_CARD_PENDING_TIMEOUT_MS
        timers.runAll()
        assertEquals(listOf("minting", "paid-again"), expired)
    }

    @Test
    fun restoredMintEndsAtItsDeadlineWithoutAnyActivity() {
        var now = 3_700_000L
        val storage = MemoryStorage()
        pendingCardMints(storage).recordSubmission("minting", 100_500)
        val timers = Timers()
        val expired = mutableListOf<String>()
        val relaunched = PendingCardMints(storage, { now }, timers::schedule, expired::add)
        relaunched.restore(listOf("minting"))

        assertEquals(listOf(100_500 + MINT_CARD_PENDING_TIMEOUT_MS - 3_700_000), timers.delays)
        now = 100_500 + MINT_CARD_PENDING_TIMEOUT_MS
        timers.runAll()
        assertEquals(listOf("minting"), expired)
        assertEquals(emptyMap<String, Long>(), storage.values)
    }

    @Test
    fun foregroundEndsMintWhoseDeadlinePassedWhileTheDeviceSlept() {
        var now = 3_700_000L
        val storage = MemoryStorage()
        val expired = mutableListOf<String>()
        // The timer runs on uptime, which stands still while the device sleeps
        val pending = PendingCardMints(storage, { now }, { _, _ -> }, expired::add)
        pending.recordSubmission("minting", 100_500)
        pending.recordSubmission("paid-later", 2_000_000)

        now = 100_500 + MINT_CARD_PENDING_TIMEOUT_MS
        pending.expireOverdue()

        assertEquals(listOf("minting"), expired)
        assertFalse("minting" in pending)
        assertEquals(mapOf("paid-later" to 2_000_000L), storage.values)
    }

    @Test
    fun refundOfAnEarlierPaymentDoesNotEndARetryWithinTheClockTolerance() {
        val pending = pendingCardMints()
        val refund = transaction(
            id = "refund",
            fromAddress = MINT_CARD_ADDRESS,
            comment = MINT_CARD_REFUND_COMMENT,
            timestamp = PAID_AT - 2 * 60_000
        )
        // Still pending at the payment, and confirmed after it
        val pendingRefund = refund.copy(
            id = "pending-refund",
            status = ApiTransactionStatus.PENDING
        )
        pending.recordSubmission("minting", PAID_AT, listOf(refund, pendingRefund))

        assertNull(
            pending.consume(
                "minting",
                listOf(refund, pendingRefund.copy(status = ApiTransactionStatus.COMPLETED))
            )
        )
        assertTrue("minting" in pending)
    }

    @Test
    fun refundPendingAtThePaymentAndConfirmedUnderANewIdDoesNotEndTheMint() {
        val storage = MemoryStorage()
        // Toncenter may change the id of a pending action, but not the hash of its external message
        val pendingRefund = transaction(
            id = "pending-refund",
            externalMsgHashNorm = "earlier-payment",
            fromAddress = MINT_CARD_ADDRESS,
            comment = MINT_CARD_REFUND_COMMENT,
            timestamp = PAID_AT - 60_000,
            status = ApiTransactionStatus.PENDING
        )
        pendingCardMints(storage).recordSubmission("minting", PAID_AT, listOf(pendingRefund))
        val relaunched = pendingCardMints(storage)
        relaunched.restore(listOf("minting"))

        val confirmedRefund = pendingRefund.copy(
            id = "confirmed-refund",
            status = ApiTransactionStatus.COMPLETED
        )
        assertNull(relaunched.consume("minting", listOf(confirmedRefund)))
        assertTrue("minting" in relaunched)

        val ownRefund = pendingRefund.copy(
            id = "own-refund",
            externalMsgHashNorm = "payment",
            timestamp = PAID_AT + 60_000,
            status = ApiTransactionStatus.COMPLETED
        )
        assertEquals(
            PendingCardMints.Resolution.Refunded,
            relaunched.consume("minting", listOf(confirmedRefund, ownRefund))
        )
    }

    @Test
    fun cardOfAnEarlierPaymentDoesNotEndTheNextMintWithinTheClockTolerance() {
        // Even stamped after the payment, by a chain ahead of the device clock, it is the earlier card
        for (timestamp in listOf(PAID_AT - 2 * 60_000, PAID_AT, PAID_AT + 30_000)) {
            val pending = pendingCardMints()
            val firstCard = transaction(id = "first-card", nft = card, timestamp = timestamp)
            pending.recordSubmission("minting", PAID_AT, listOf(firstCard))

            assertNull(pending.consume("minting", listOf(firstCard)))
            assertTrue("minting" in pending)
        }
    }

    @Test
    fun cardThatReachedTheStoreBeforeThePaymentCallbackCompletesTheMint() {
        val earlierCard = transaction(
            id = "first-card",
            nft = card,
            timestamp =
                PAID_AT - 3 * 60_000
        )
        val history = mutableListOf<MApiTransaction>(earlierCard)
        // Taken before sending
        val known = history.toList()
        // A slow send, a confirmation or a Ledger let the card come first, stamped before the payment by a
        // device clock running ahead of the chain
        val secondCard = card.copy(address = "second-card")
        history +=
            transaction(id = "second-card", nft = secondCard, timestamp = PAID_AT - 2 * 60_000)

        val pending = pendingCardMints()
        pending.recordSubmission("minting", PAID_AT, known)
        assertEquals(
            PendingCardMints.Resolution.Minted(secondCard),
            pending.consume("minting", history)
        )
    }

    @Test
    fun cardOrRefundNewerThanThePaymentStillEndsTheMint() {
        val earlier = listOf(
            transaction(id = "first-card", nft = card, timestamp = PAID_AT - 2 * 60_000),
            transaction(
                id = "refund",
                fromAddress = MINT_CARD_ADDRESS,
                comment = MINT_CARD_REFUND_COMMENT,
                timestamp = PAID_AT - 2 * 60_000
            )
        )
        val secondCard = card.copy(address = "second-card")
        val delivery = transaction(
            id = "second-card",
            nft = secondCard,
            timestamp =
                PAID_AT + 30_000
        )
        val refund = transaction(
            id = "second-refund",
            fromAddress = MINT_CARD_ADDRESS,
            comment = MINT_CARD_REFUND_COMMENT,
            timestamp = PAID_AT + 30_000
        )
        val cases = listOf(
            Triple(delivery, earlier, PendingCardMints.Resolution.Minted(secondCard)),
            // Stamped by a chain behind a device clock running ahead
            Triple(
                delivery.copy(timestamp = PAID_AT - 2 * 60_000),
                earlier,
                PendingCardMints.Resolution.Minted(secondCard)
            ),
            Triple(refund, earlier, PendingCardMints.Resolution.Refunded)
        )

        for ((outcome, known, resolution) in cases) {
            val pending = pendingCardMints()
            pending.recordSubmission("minting", PAID_AT, known)
            assertEquals(resolution, pending.consume("minting", earlier + outcome))
        }
    }

    @Test
    fun cardsAndRefundsOfEarlierPaymentsStayExcludedAfterRelaunch() {
        val storage = MemoryStorage()
        val firstCard = transaction(id = "first-card", nft = card, timestamp = PAID_AT - 2 * 60_000)
        pendingCardMints(storage).recordSubmission("minting", PAID_AT, listOf(firstCard))
        // Stored by a version that kept no excluded activities
        storage.set("earlier-version", PendingCardMints.Mint(PAID_AT))

        val relaunched = pendingCardMints(storage)
        assertEquals(
            listOf("minting", "earlier-version"),
            relaunched.restore(listOf("minting", "earlier-version"))
        )
        assertNull(relaunched.consume("minting", listOf(firstCard)))
        assertEquals(
            PendingCardMints.Resolution.Minted(card),
            relaunched.consume("earlier-version", listOf(firstCard))
        )
    }

    /** Timers that run their tasks only when the test says so */
    private class Timers {
        private val tasks = mutableListOf<() -> Unit>()
        val delays = mutableListOf<Long>()

        fun schedule(delayMs: Long, task: () -> Unit) {
            delays += delayMs
            tasks += task
        }

        fun runAll() {
            val due = tasks.toList()
            tasks.clear()
            due.forEach { it() }
        }
    }

    private class MemoryStorage : PendingCardMints.Storage {
        private val mints = HashMap<String, PendingCardMints.Mint>()
        val values get() = mints.mapValues { it.value.startedAt }
        override fun get(accountId: String) = mints[accountId]
        override fun set(accountId: String, mint: PendingCardMints.Mint?) {
            if (mint == null) mints.remove(accountId) else mints[accountId] = mint
        }
    }

    /** A payment into a history with no card or refund yet */
    private fun PendingCardMints.recordSubmission(accountId: String, startedAt: Long) =
        recordSubmission(accountId, startedAt, emptyList())

    /** Pending mints kept apart from the app's, an hour after the payment unless the clock is given */
    private fun pendingCardMints(
        storage: PendingCardMints.Storage = MemoryStorage(),
        now: () -> Long = { 3_700_000 }
    ) = PendingCardMints(storage, now, schedule = { _, _ -> }, onExpired = {})

    private fun transaction(
        id: String = "delivery",
        externalMsgHashNorm: String? = null,
        nft: ApiNft? = null,
        timestamp: Long = 100_000,
        status: ApiTransactionStatus = ApiTransactionStatus.COMPLETED,
        fromAddress: String = "sender",
        comment: String? = null,
        isIncoming: Boolean = true,
        type: ApiTransactionType? = null,
        tokenId: String = "ton:native"
    ) = MApiTransaction.Transaction(
        id = id,
        externalMsgHashNorm = externalMsgHashNorm,
        timestamp = timestamp,
        amount = BigInteger.ZERO,
        fromAddress = fromAddress,
        toAddress = "wallet",
        comment = comment,
        fee = BigInteger.ZERO,
        tokenId = tokenId,
        isIncoming = isIncoming,
        normalizedAddress = null,
        type = type,
        nft = nft,
        status = status
    )
}
