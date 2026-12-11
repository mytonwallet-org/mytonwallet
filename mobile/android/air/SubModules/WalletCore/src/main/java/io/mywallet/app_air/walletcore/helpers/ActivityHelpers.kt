package io.mywallet.app_air.walletcore.helpers

import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiSwapStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.stores.ConfigStore

class ActivityHelpers {
    companion object {
        fun getTxIdFromId(id: String): String? = id.split(":").firstOrNull()

        /** The timestamp of a row of our backend need not sit where the chain would put it */
        fun isSuitableToGetTimestamp(activity: MApiTransaction): Boolean = !activity.isLocal() &&
            !activity.isBackendSwapId() &&
            !activity.isBackendPerpsId() &&
            !activity.isPending()

        fun activityBelongsToTokenId(activity: MApiTransaction, tokenId: String?): Boolean = when {
            tokenId == null -> true

            // An order that brought the wallet nothing is no part of the token's history
            activity is MApiTransaction.Perps -> tokenId in getActivityTokenIds(activity)

            else -> tokenId == activity.getTxTokenId() ||
                (
                    activity is MApiTransaction.Swap &&
                        (activity.from == tokenId || activity.to == tokenId)
                    )
        }

        fun getActivityTokenIds(activity: MApiTransaction): List<String> = when (activity) {
            // The credit of a Futures deposit kept as a swap is no token of the wallet
            is MApiTransaction.Swap ->
                if (activity.isPerpsDeposit) {
                    listOf(activity.from)
                } else {
                    listOf(activity.from, activity.to).distinct()
                }

            is MApiTransaction.Transaction -> listOf(activity.tokenId)

            is MApiTransaction.Perps ->
                if (activity.hasWalletLeg || activity.shouldHide == true) {
                    listOf(activity.tokenId)
                } else {
                    emptyList()
                }
        }

        /**
         * "Pending" is a term of the chains. A row of our backend is never pending in this sense, whatever its
         * status says.
         */
        fun isChainPending(activity: MApiTransaction): Boolean =
            activity.isPending() && !activity.isBackendSwapId()

        /** The chain whose pending list the activity belongs to */
        fun getActivityChain(activity: MApiTransaction): MBlockchain? =
            chainByTokenId(activity.getTxTokenId())

        /**
         * Every chain the activity touches: both sides of a swap, but the paid one of the swap of a Futures deposit,
         * whose credit lands on no chain of the wallet
         */
        fun getActivityChains(activity: MApiTransaction): List<MBlockchain> =
            if (activity is MApiTransaction.Swap && !activity.isPerpsDeposit) {
                listOfNotNull(chainByTokenId(activity.from), chainByTokenId(activity.to)).distinct()
            } else {
                listOfNotNull(getActivityChain(activity))
            }

        /**
         * Whether the activity stays in the histories and in the local and pending indexes. A hidden one does not,
         * except the transfer a perps row hides: the histories hold it beside the row, and the lists show whichever
         * the wallet has a screen for ([isHiddenFromList]). The SDK gives such a transfer back when its operation
         * stops short, and replaces a local one when the chain reports it.
         */
        fun isIndexed(activity: MApiTransaction): Boolean =
            activity.shouldHide != true || activity.isHiddenUnderFutures

        /**
         * Whether the lists leave the activity out. The backend sends a perps operation both ways, as its row and as
         * the transfer of the wallet hidden under that row. A wallet that knows Futures to be off has no screen for
         * the row, and lists the transfer as the plain transfer it is.
         */
        fun isHiddenFromList(
            activity: MApiTransaction,
            isFuturesDisabled: Boolean = ConfigStore.isFuturesDisabled
        ): Boolean = when {
            !isFuturesDisabled -> activity.shouldHide == true
            activity is MApiTransaction.Perps -> true
            else -> activity.shouldHide == true && !activity.isHiddenUnderFutures
        }

        /**
         * The perps rows and the transfers hidden under them, wherever in the history they are. A reconciliation has
         * to see them: a local row is replaced by the backend row of its journal id, and a hidden transfer is given
         * back when its operation stops short.
         */
        fun selectFuturesReconciliationActivities(
            activities: Collection<MApiTransaction>
        ): List<MApiTransaction> = activities.filter {
            it is MApiTransaction.Perps ||
                it.extra?.reconciliation?.reason == MApiTransaction.PERPS_TRANSFER_REASON
        }

        fun selectActivityForCache(
            existingActivity: MApiTransaction?,
            incomingActivity: MApiTransaction
        ): MApiTransaction {
            if (existingActivity is MApiTransaction.Transaction &&
                existingActivity.type == ApiTransactionType.APPROVAL &&
                incomingActivity is MApiTransaction.Transaction &&
                incomingActivity.type == ApiTransactionType.CALL_CONTRACT &&
                existingActivity.id == incomingActivity.id
            ) {
                return existingActivity
            }
            if (existingActivity != null &&
                isEarlierViewOfSettledSwap(existingActivity, incomingActivity)
            ) {
                return existingActivity
            }
            return incomingActivity
        }

        // Settlement belongs to the SDK. A later history snapshot of this ID must not erase its settled legs or fees.
        private fun isEarlierViewOfSettledSwap(
            existing: MApiTransaction,
            incoming: MApiTransaction
        ): Boolean {
            if (existing !is MApiTransaction.Swap || incoming !is MApiTransaction.Swap ||
                existing.id != incoming.id || existing.status != ApiSwapStatus.COMPLETED ||
                existing.cex != null || incoming.cex != null ||
                existing.extra?.mtwAggregator == null ||
                incoming.extra?.reconciliation?.reason == "ton-partial-failure-deaggregated"
            ) {
                return false
            }

            val knownLegs = existing.extra.reconciliation?.hiddenSourceActionIds.orEmpty().toSet()
            if (knownLegs.isEmpty()) return false
            if (statusRank(existing) > statusRank(incoming)) return true
            val incomingLegs = incoming.extra?.reconciliation?.hiddenSourceActionIds.orEmpty()
            return incomingLegs.all { it in knownLegs } && (
                incomingLegs.size < knownLegs.size ||
                    (existing.shouldLoadDetails != true && incoming.shouldLoadDetails == true)
                )
        }

        fun preserveStatusProgress(
            existingActivity: MApiTransaction?,
            incomingActivity: MApiTransaction
        ): MApiTransaction {
            val adjustedActivity = when {
                existingActivity == null || existingActivity.kind != incomingActivity.kind ->
                    incomingActivity

                statusRank(existingActivity) <= statusRank(incomingActivity) ->
                    incomingActivity

                existingActivity is MApiTransaction.Transaction &&
                    incomingActivity is MApiTransaction.Transaction ->
                    incomingActivity.copy(status = existingActivity.status)

                existingActivity is MApiTransaction.Swap &&
                    incomingActivity is MApiTransaction.Swap ->
                    incomingActivity.copy(
                        status = existingActivity.status,
                        cex = incomingActivity.cex?.let { cex ->
                            existingActivity.cex?.status?.let { cex.copy(status = it) } ?: cex
                        }
                    )

                existingActivity is MApiTransaction.Perps &&
                    incomingActivity is MApiTransaction.Perps ->
                    incomingActivity.copy(status = existingActivity.status)

                else -> incomingActivity
            }

            adjustedActivity.replacedStableId = incomingActivity.replacedStableId
                ?: existingActivity?.takeIf {
                    it.id == incomingActivity.id && it.kind == incomingActivity.kind
                }?.replacedStableId
            return adjustedActivity
        }

        private fun statusRank(activity: MApiTransaction): Int = when (activity) {
            is MApiTransaction.Transaction -> when (activity.status) {
                ApiTransactionStatus.PENDING -> 1
                ApiTransactionStatus.PENDING_TRUSTED -> 2
                ApiTransactionStatus.CONFIRMED -> 3
                ApiTransactionStatus.COMPLETED, ApiTransactionStatus.FAILED -> 4
            }

            is MApiTransaction.Swap -> when (activity.status) {
                ApiSwapStatus.PENDING -> 1
                ApiSwapStatus.PENDING_TRUSTED -> 2
                ApiSwapStatus.CONFIRMED -> 3
                ApiSwapStatus.COMPLETED, ApiSwapStatus.FAILED, ApiSwapStatus.EXPIRED -> 4
            }

            is MApiTransaction.Perps -> when (activity.status) {
                MApiTransaction.Perps.STATUS_PENDING -> 1
                MApiTransaction.Perps.STATUS_PENDING_TRUSTED -> 2
                MApiTransaction.Perps.STATUS_CONFIRMED -> 3
                else -> 4
            }
        }

        /** The activities a history takes, of [checkTokenId] when one is given */
        fun filterIndexed(
            accountId: String,
            array: List<MApiTransaction>,
            checkTokenId: String?
        ): List<MApiTransaction> = array.filter { transaction ->
            isIndexed(transaction) &&
                !transaction.isPoisoning(accountId) &&
                !transaction.isHiddenNftActivity(accountId) &&
                activityBelongsToTokenId(transaction, checkTokenId)
        }

        /** The activities a list shows of the ones the histories hold */
        fun filterListed(accountId: String, array: List<MApiTransaction>): List<MApiTransaction> {
            val hideTiny = WGlobalStorage.getAreTinyTransfersHidden()
            return array.filter { transaction ->
                !isHiddenFromList(transaction) &&
                    !transaction.isPoisoning(accountId) &&
                    !transaction.isHiddenNftActivity(accountId) &&
                    (!hideTiny || !transaction.isTinyOrScam)
            }
        }

        fun sorter(t1: MApiTransaction, t2: MApiTransaction): Int = when {
            t1.timestamp != t2.timestamp -> t2.timestamp.compareTo(t1.timestamp)
            else -> t2.id.compareTo(t1.id)
        }

        /**
         * Merge activity IDs for initial activities, applying a cutoff timestamp.
         * The cutoff is the max of the last timestamps from both arrays.
         * Activities older than the cutoff are filtered out.
         *
         * This ensures that when we receive initial activities, we don't keep old stale
         * activities that might have been cached from before.
         *
         * @param fallback consulted when an id is missing from `cachedActivities` so the
         *   comparator stays transitive; mirrors web's `addNewActivities` which extends
         *   `byId` with the incoming activities before merging.
         */
        fun mergeActivityIdsToMaxTime(
            newIds: List<String>,
            existingIds: List<String>,
            cachedActivities: Map<String, MApiTransaction>,
            fallback: List<MApiTransaction> = emptyList()
        ): List<String> {
            if (newIds.isEmpty() && existingIds.isEmpty()) {
                return emptyList()
            } else if (newIds.isEmpty()) {
                return existingIds.distinct().sortedWith { id1, id2 ->
                    compareActivityIds(id1, id2, cachedActivities, fallback)
                }
            } else if (existingIds.isEmpty()) {
                return newIds.distinct().sortedWith { id1, id2 ->
                    compareActivityIds(id1, id2, cachedActivities, fallback)
                }
            }

            val timestamp1 = newIds.lastOrNull()
                ?.let { resolve(it, cachedActivities, fallback)?.timestamp } ?: 0
            val timestamp2 = existingIds.lastOrNull()
                ?.let { resolve(it, cachedActivities, fallback)?.timestamp } ?: 0
            val cutoffTimestamp = maxOf(timestamp1, timestamp2)

            return (newIds + existingIds)
                .distinct()
                .filter { id ->
                    (resolve(id, cachedActivities, fallback)?.timestamp ?: 0) >= cutoffTimestamp
                }
                .sortedWith { id1, id2 ->
                    compareActivityIds(id1, id2, cachedActivities, fallback)
                }
        }

        /**
         * Merge activity IDs without cutoff (for new activities, pagination, etc.)
         *
         * @param fallback consulted when an id is missing from `byId` so the comparator
         *   stays transitive; mirrors web's `addNewActivities` which extends `byId` with
         *   the incoming activities before merging.
         */
        fun mergeSortedActivityIds(
            newIds: List<String>,
            existingIds: List<String>,
            byId: Map<String, MApiTransaction>,
            fallback: List<MApiTransaction> = emptyList()
        ): List<String> = (newIds + existingIds)
            .distinct()
            .sortedWith { id1, id2 -> compareActivityIds(id1, id2, byId, fallback) }

        /**
         * Compare activity IDs by their transaction timestamp (newest first), then by ID.
         * Unresolved ids sort last so the comparator stays transitive (mirrors web's
         * `compareActivities` null-handling: missing → +1, present → -1, both missing → 0).
         */
        private fun compareActivityIds(
            id1: String,
            id2: String,
            byId: Map<String, MApiTransaction>,
            fallback: List<MApiTransaction>
        ): Int {
            val activity1 = resolve(id1, byId, fallback)
            val activity2 = resolve(id2, byId, fallback)
            return when {
                activity1 != null && activity2 != null -> sorter(activity1, activity2)
                activity1 == null && activity2 == null -> 0
                activity1 == null -> 1
                else -> -1
            }
        }

        private fun resolve(
            id: String,
            byId: Map<String, MApiTransaction>,
            fallback: List<MApiTransaction>
        ): MApiTransaction? = byId[id] ?: fallback.firstOrNull { it.id == id }

        /**
         * CEX and cross-chain swaps settle on the backend after their source transaction,
         * so pending ones are polled through `fetchSwaps`.
         */
        fun isPolledPendingSwap(activity: MApiTransaction): Boolean =
            activity is MApiTransaction.Swap && activity.isPending() &&
                (activity.cex != null || isCrossChainBackendSwap(activity))

        private fun isCrossChainBackendSwap(swap: MApiTransaction.Swap): Boolean {
            if (!swap.isBackendSwapId()) return false
            val fromChain = chainByTokenId(swap.from) ?: return false
            val toChain = chainByTokenId(swap.to) ?: return false
            return fromChain != toChain
        }

        /** Mirrors the SDK's `getChainByTokenId`: the chain is the part before the first `:` */
        private fun chainByTokenId(tokenId: String): MBlockchain? =
            MBlockchain.valueOfOrNull(tokenId.substringBefore(':'))?.takeIf { it.isSupported }

        /** Hashes of pending swaps polled through `fetchSwaps` reconciliation. */
        fun pendingCexSwapHashes(activities: Collection<MApiTransaction>): List<String> =
            activities.asSequence()
                .filter(::isPolledPendingSwap)
                .map { it.parsedTxId.hash }
                .filter { it.isNotEmpty() }
                .distinct()
                .toList()

        /**
         * The backend swaps to ask about again: the pending swap rows, and the swaps of the Futures
         * deposits still on their way. A deposit names its swap itself, because that swap is hidden
         * and may be gone from the store.
         */
        fun polledBackendSwapIds(activities: Collection<MApiTransaction>): List<String> {
            val depositSwapIds = activities.mapNotNull { activity ->
                val deposit = activity.extra?.perpsDeposit
                deposit?.backendSwapId?.takeIf { deposit.isPending && it.isNotEmpty() }
            }
            return (pendingCexSwapHashes(activities) + depositSwapIds).distinct()
        }
    }
}
