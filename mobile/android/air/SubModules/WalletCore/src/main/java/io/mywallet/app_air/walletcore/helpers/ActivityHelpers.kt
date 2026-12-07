package io.mywallet.app_air.walletcore.helpers

import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiSwapStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiTransaction

class ActivityHelpers {
    companion object {
        fun getTxIdFromId(id: String): String? = id.split(":").firstOrNull()

        fun isSuitableToGetTimestamp(activity: MApiTransaction): Boolean =
            !activity.isLocal() && !activity.isBackendSwapId() && !activity.isPending()

        fun activityBelongsToTokenId(activity: MApiTransaction, tokenId: String?): Boolean =
            tokenId == null || tokenId == activity.getTxTokenId() ||
                (
                    activity is MApiTransaction.Swap &&
                        (activity.from == tokenId || activity.to == tokenId)
                    )

        fun getActivityTokenIds(activity: MApiTransaction): List<String> = when (activity) {
            // The credit of a Futures deposit kept as a swap is no token of the wallet
            is MApiTransaction.Swap ->
                if (activity.isPerpsDeposit) {
                    listOf(activity.from)
                } else {
                    listOf(activity.from, activity.to).distinct()
                }

            is MApiTransaction.Transaction -> listOf(activity.tokenId)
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
        }

        @JvmName("filterNullable")
        fun filter(
            accountId: String,
            array: List<MApiTransaction>?,
            hideTinyIfRequired: Boolean,
            checkTokenId: String?
        ): List<MApiTransaction>? = array?.let {
            filter(accountId, it, hideTinyIfRequired, checkTokenId)
        }

        fun filter(
            accountId: String,
            array: List<MApiTransaction>,
            hideTinyIfRequired: Boolean,
            checkTokenId: String?
        ): List<MApiTransaction> {
            val hideTiny = hideTinyIfRequired && WGlobalStorage.getAreTinyTransfersHidden()
            return array.filter { transaction ->
                transaction.shouldHide != true &&
                    !transaction.isPoisoning(accountId) &&
                    !transaction.isHiddenNftActivity(accountId) &&
                    (checkTokenId == null || activityBelongsToTokenId(transaction, checkTokenId)) &&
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
