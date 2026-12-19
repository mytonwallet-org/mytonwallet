package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.MINT_CARD_CLOCK_TOLERANCE_MS
import io.mywallet.app_air.walletcore.MINT_CARD_PENDING_TIMEOUT_MS
import io.mywallet.app_air.walletcore.MW_CARDS_COLLECTION
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiNft
import io.mywallet.app_air.walletcore.moshi.ApiTransactionStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiTransaction

/**
 * The cards paid for and not yet minted, by account. They are kept across launches, so that a card minted while the
 * app was closed still replaces the current one, and dropped once their card or refund is overdue.
 */
internal class PendingCardMints(
    private val storage: Storage = GlobalStorage,
    private val now: () -> Long = System::currentTimeMillis,
    /** Runs the task once after the delay in milliseconds, on the thread that uses these mints */
    private val schedule: (delayMs: Long, task: () -> Unit) -> Unit,
    /** A mint whose card or refund did not come before its deadline */
    private val onExpired: (accountId: String) -> Unit
) {
    sealed class Resolution {
        data class Minted(val nft: ApiNft) : Resolution()

        /** The card came, and a later activity of the same history sent it away, from another device for one */
        object MintedAndSent : Resolution()
        object Refunded : Resolution()
        object Expired : Resolution()
    }

    data class Mint(
        val startedAt: Long,
        /**
         * The ids and external message hashes of the cards and refunds of earlier payments, which the clock tolerance
         * would let end this mint. A pending one may be confirmed under another id, but in the same trace.
         */
        val priorResultIds: Set<String> = emptySet()
    )

    interface Storage {
        fun get(accountId: String): Mint?
        fun set(accountId: String, mint: Mint?)
    }

    private object GlobalStorage : Storage {
        override fun get(accountId: String) =
            WGlobalStorage.getCardMintSubmittedAt(accountId)?.let {
                Mint(it, WGlobalStorage.getCardMintPriorResultIds(accountId))
            }

        override fun set(accountId: String, mint: Mint?) = WGlobalStorage.setCardMintSubmission(
            accountId,
            mint?.startedAt,
            mint?.priorResultIds.orEmpty()
        )
    }

    private val mintsByAccountId = HashMap<String, Mint>()

    /** Resumes the stored mints of [accountIds] that are not overdue, and returns their accounts */
    fun restore(accountIds: Collection<String>): List<String> = accountIds.filter { accountId ->
        val mint = storage.get(accountId) ?: return@filter false
        if (!isPending(mint.startedAt)) {
            storage.set(accountId, null)
            return@filter false
        }
        mintsByAccountId[accountId] = mint
        scheduleExpiry(accountId, mint.startedAt)
        true
    }

    /**
     * [knownActivities] are those the account held before the payment was sent. Their cards and refunds answer earlier
     * payments, whatever their timestamps, and a pending one may confirm later.
     */
    fun recordSubmission(
        accountId: String,
        startedAt: Long,
        knownActivities: Collection<MApiTransaction>
    ) {
        val priorResultIds = knownActivities.filterIsInstance<MApiTransaction.Transaction>()
            .filter(::isOutcome)
            .flatMapTo(HashSet()) { listOfNotNull(it.id, it.externalMsgHashNorm) }
        val mint = Mint(startedAt, priorResultIds)
        mintsByAccountId[accountId] = mint
        storage.set(accountId, mint)
        scheduleExpiry(accountId, startedAt)
    }

    operator fun contains(accountId: String) = mintsByAccountId.containsKey(accountId)

    fun remove(accountId: String) {
        mintsByAccountId.remove(accountId)
        storage.set(accountId, null)
    }

    fun removeAll() {
        mintsByAccountId.keys.toList().forEach(::remove)
    }

    fun consume(accountId: String, activities: Collection<MApiTransaction>): Resolution? {
        val mint = mintsByAccountId[accountId] ?: return null
        if (!isPending(mint.startedAt)) {
            remove(accountId)
            return Resolution.Expired
        }
        // The submission time comes from the device clock, which may run ahead of the chain's
        val earliestTimestamp = mint.startedAt - MINT_CARD_CLOCK_TOLERANCE_MS
        val transactions = activities.filterIsInstance<MApiTransaction.Transaction>().filter {
            !it.isLocal() &&
                (
                    it.status == ApiTransactionStatus.CONFIRMED ||
                        it.status == ApiTransactionStatus.COMPLETED
                    ) &&
                isOutcome(it) &&
                it.timestamp >= earliestTimestamp &&
                it.id !in mint.priorResultIds &&
                it.externalMsgHashNorm?.let { hash -> hash in mint.priorResultIds } != true
        }
        val delivery = transactions.firstOrNull(::isCardDelivery)
        if (delivery?.nft != null) {
            remove(accountId)
            return if (isSentLater(delivery, activities)) {
                Resolution.MintedAndSent
            } else {
                Resolution.Minted(delivery.nft)
            }
        }
        if (transactions.any { it.isMintCardRefund }) {
            remove(accountId)
            return Resolution.Refunded
        }
        return null
    }

    /** A card delivery or a refund, whichever payment it answers */
    private fun isOutcome(transaction: MApiTransaction.Transaction) =
        transaction.shouldHide != true &&
            transaction.isIncoming &&
            transaction.type != ApiTransactionType.NFT_TRADE &&
            transaction.tokenId.substringBefore(':') == MBlockchain.ton.name &&
            (isCardDelivery(transaction) || transaction.isMintCardRefund)

    private fun isCardDelivery(transaction: MApiTransaction.Transaction) =
        transaction.nft?.chain == MBlockchain.ton &&
            transaction.nft?.collectionAddress == MW_CARDS_COLLECTION

    /**
     * A history read after a relaunch may already hold the card leaving the wallet. Only a confirmed
     * departure counts: a pending send may still fail and leave the card here.
     */
    private fun isSentLater(
        delivery: MApiTransaction.Transaction,
        activities: Collection<MApiTransaction>
    ): Boolean = activities.filterIsInstance<MApiTransaction.Transaction>().any {
        it.id != delivery.id &&
            !it.isLocal() &&
            it.shouldHide != true &&
            (
                it.status == ApiTransactionStatus.CONFIRMED ||
                    it.status == ApiTransactionStatus.COMPLETED
                ) &&
            it.timestamp >= delivery.timestamp &&
            // An auction start or cancel only lists the card or takes it off sale
            it.type != ApiTransactionType.NFT_AUCTION_START &&
            it.type != ApiTransactionType.NFT_AUCTION_CANCEL &&
            it.nft?.chain == delivery.nft?.chain &&
            it.nft?.address == delivery.nft?.address &&
            // For a marketplace trade `isIncoming` is the direction of the payment, not of the NFT
            (if (it.type == ApiTransactionType.NFT_TRADE) it.isIncoming else !it.isIncoming)
    }

    /** Ends the mints past their deadline: the timer runs on uptime and stands still while the device sleeps */
    fun expireOverdue() {
        mintsByAccountId.filterValues { !isPending(it.startedAt) }.keys.forEach { accountId ->
            remove(accountId)
            onExpired(accountId)
        }
    }

    /** Without an activity to check, the wand would keep spinning past the deadline */
    private fun scheduleExpiry(accountId: String, startedAt: Long) {
        schedule((startedAt + MINT_CARD_PENDING_TIMEOUT_MS - now()).coerceAtLeast(0)) {
            // A resolved mint, or a later payment with its own deadline
            if (mintsByAccountId[accountId]?.startedAt != startedAt) return@schedule
            if (isPending(startedAt)) {
                // The device clock was set back after the timer started
                scheduleExpiry(accountId, startedAt)
                return@schedule
            }
            remove(accountId)
            onExpired(accountId)
        }
    }

    private fun isPending(startedAt: Long) = now() - startedAt < MINT_CARD_PENDING_TIMEOUT_MS
}
