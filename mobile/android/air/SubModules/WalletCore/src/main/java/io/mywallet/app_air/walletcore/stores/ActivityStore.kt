package io.mywallet.app_air.walletcore.stores

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.utils.add
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcontext.globalStorage.IGlobalStorageProvider
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.AudioHelpers
import io.mywallet.app_air.walletcontext.utils.ensureMainThread
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.helpers.ActivityHelpers
import io.mywallet.app_air.walletcore.helpers.ActivityHelpers.Companion.isSuitableToGetTimestamp
import io.mywallet.app_air.walletcore.helpers.PoisoningCacheHelper
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ActivityExtra
import io.mywallet.app_air.walletcore.moshi.ApiNft
import io.mywallet.app_air.walletcore.moshi.ApiTransactionStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiActivitiesPatch
import io.mywallet.app_air.walletcore.moshi.MApiFetchSwapItem
import io.mywallet.app_air.walletcore.moshi.MApiFetchSwapsResult
import io.mywallet.app_air.walletcore.moshi.MApiReconcileActivityUpdateResult
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Runs suspending store mutations FIFO so each reconciliation commits before the next snapshot is read. */
internal class SerialSuspendTaskQueue {
    private val tasks = Channel<suspend () -> Unit>(Channel.UNLIMITED)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    init {
        scope.launch {
            for (task in tasks) {
                try {
                    task()
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    Logger.e(
                        Logger.LogTag.ACTIVITY_STORE,
                        "ActivityStore queue task failed: $error"
                    )
                }
            }
        }
    }

    fun execute(task: suspend () -> Unit) {
        if (tasks.trySend(task).isFailure) {
            Logger.e(Logger.LogTag.ACTIVITY_STORE, "ActivityStore queue is unavailable")
        }
    }
}

/** Keeps temporary and SDK-owned CEX state ahead of bulk history while enforcing the context limit. */
internal fun <T> selectBoundedCexRefreshContext(
    activeCexActivities: List<T>,
    cexProjectionActivities: List<T> = emptyList(),
    localActivities: List<T>,
    pendingActivities: List<T>,
    incomingActivities: List<T>,
    recentActivities: List<T>,
    limit: Int,
    getId: (T) -> String
): List<T> {
    val byId = LinkedHashMap<String, T>()
    fun include(activity: T) {
        if (byId.size < limit) byId.putIfAbsent(getId(activity), activity)
    }

    listOf(
        activeCexActivities,
        cexProjectionActivities,
        localActivities,
        pendingActivities,
        incomingActivities,
        recentActivities
    )
        .forEach { activities -> activities.forEach(::include) }
    return byId.values.toList()
}

/** Leaves incoming local rows with local-state ownership while forwarding SDK changes to all other rows. */
internal fun <T> excludeIncomingLocalPatchUpserts(
    upsert: List<T>,
    incomingLocalIds: Set<String>,
    getId: (T) -> String
): List<T> = upsert.filter { !incomingLocalIds.contains(getId(it)) }

/** Uses ordered main-list IDs for bounded local reconciliation instead of unordered cache-map iteration. */
internal fun <T> selectRecentNonLocalActivities(
    ids: List<String>,
    byId: Map<String, T>,
    maxCount: Int,
    isLocal: (T) -> Boolean
): List<T> {
    val result = mutableListOf<T>()
    for (id in ids) {
        if (result.size >= maxCount) break
        val activity = byId[id] ?: continue
        if (!isLocal(activity)) result.add(activity)
    }
    return result
}

/** Limits activity event payloads to rows that changed and remain visible. */
internal fun <T> selectUpdatedVisibleActivities(
    updatedIds: List<String>,
    byId: Map<String, T>,
    isVisible: (T) -> Boolean
): List<T> = updatedIds.mapNotNull(byId::get).filter(isVisible)

internal fun processReplacedStableIdsFromSdkPatch(
    previousActivities: List<MApiTransaction>,
    replacementActivities: List<MApiTransaction>,
    replacedIds: Map<String, String>,
    visibleReplacementActivities: List<MApiTransaction> = emptyList()
) {
    val previousById = previousActivities.associateBy { it.id }
    val visibleReplacementById = if (visibleReplacementActivities.isEmpty()) {
        emptyMap()
    } else {
        visibleReplacementActivities.associateBy { it.id }
    }
    val stableIdByNewId = HashMap<String, String>(replacedIds.size)

    for ((oldId, newId) in replacedIds) {
        val oldActivity = previousById[oldId] ?: continue
        stableIdByNewId[newId] =
            visibleReplacementById[newId]?.getStableId() ?: oldActivity.getStableId()
    }
    for (activity in replacementActivities) {
        activity.replacedStableId = stableIdByNewId[activity.id] ?: continue
    }
}

/**
 * A row reported again under its id is the row the account holds, and keeps the stable id it took from the row it
 * replaced. The SDK names no replacement for it, as when a TON trace whose ids have settled is confirmed under the id
 * of its pending row. The held row is dropped or written over before the SDK patch is applied, so the sheet the send
 * opened on the local row would otherwise never learn that the transfer was confirmed.
 */
internal fun keepStableIdsOfReportedActivities(
    reportedActivities: List<MApiTransaction>,
    getHeldActivity: (String) -> MApiTransaction?
) {
    for (activity in reportedActivities) {
        if (activity.replacedStableId != null) continue
        val heldActivity =
            getHeldActivity(activity.id)?.takeIf { it.kind == activity.kind } ?: continue
        activity.replacedStableId = heldActivity.replacedStableId
    }
}

/** Applies the SDK by-ID patch verbatim; presentation indexes are updated separately. */
internal fun <T> applyAuthoritativePatchById(
    byId: MutableMap<String, T>,
    removeIds: List<String>,
    upserts: List<T>,
    getId: (T) -> String
): List<String> {
    val changedIds = linkedSetOf<String>()
    for (id in removeIds) {
        if (byId.remove(id) != null) changedIds.add(id)
    }
    for (activity in upserts) {
        val id = getId(activity)
        if (byId[id] != activity) changedIds.add(id)
        byId[id] = activity
    }
    return changedIds.toList()
}

/** Implements pending snapshot semantics: omitted keeps, empty clears, and non-empty replaces one chain. */
internal fun <K, T> replacePendingBucket(
    current: Map<K, List<T>>,
    key: K?,
    incoming: List<T>?
): Map<K, List<T>> {
    if (key == null || incoming == null) return current
    if (incoming.isEmpty()) return current - key
    return current + (key to incoming)
}

/** Selects the previous chain snapshot that an explicit pending update must evict before replacement. */
internal fun <K, T> selectPendingIdsToReplace(
    current: Map<K, List<T>>,
    key: K?,
    incoming: List<T>?,
    getId: (T) -> String
): Set<String> {
    if (key == null || incoming == null) return emptySet()
    return current[key].orEmpty().mapTo(linkedSetOf(), getId)
}

/** Propagates authoritative SDK removals and status changes through every pending-chain snapshot. */
internal fun <K, T> applyPatchToPendingBuckets(
    current: Map<K, List<T>>,
    removeIds: Set<String>,
    upsert: List<T>,
    getId: (T) -> String,
    isPending: (T) -> Boolean
): Map<K, List<T>> {
    val upsertById = upsert.associateBy(getId)
    return current.mapNotNull { (key, activities) ->
        activities
            .filterNot { removeIds.contains(getId(it)) }
            .map { upsertById[getId(it)] ?: it }
            .filter(isPending)
            .takeIf { it.isNotEmpty() }
            ?.let { key to it }
    }.toMap()
}

/** The activities that enter the main history and the history of each token */
internal data class HistoryEntries<T>(val main: List<T>, val byTokenId: Map<String, List<T>>)

/**
 * Splits the given activities by the histories they enter. A new activity enters the main history and the histories
 * of its tokens. One the account lists already enters only the histories that hold it: it is reported again when it
 * changes, however old it is (a swap the backend settled), and a history that is not loaded as far as that activity
 * would hold it below a gap, or alone, and then be paged on from it past everything that came after.
 */
internal fun <T> selectHistoryEntries(
    activities: List<T>,
    mainIds: Collection<String>,
    idsByTokenId: Map<String, Collection<String>>,
    getId: (T) -> String,
    getTokenIds: (T) -> List<String>
): HistoryEntries<T> {
    val mainIdSet = mainIds.toSet()
    val idSetByTokenId = idsByTokenId.mapValues { it.value.toSet() }
    val main = mutableListOf<T>()
    val byTokenId = linkedMapOf<String, MutableList<T>>()

    for (activity in activities) {
        val id = getId(activity)
        val tokenIds = getTokenIds(activity)
        val isInMain = id in mainIdSet
        val isListed = isInMain || tokenIds.any { idSetByTokenId[it]?.contains(id) == true }

        if (!isListed || isInMain) main.add(activity)
        for (tokenId in tokenIds) {
            if (!isListed || idSetByTokenId[tokenId]?.contains(id) == true) {
                byTokenId.getOrPut(tokenId) { mutableListOf() }.add(activity)
            }
        }
    }
    return HistoryEntries(main, byTokenId)
}

/** How many activities one `refreshHeldActivities` request may name: the backend reads no more */
internal const val MAX_HELD_ACTIVITIES = 100

/** What a snapshot of the backend transport does to the activities an account holds, beside storing its page */
internal data class AccountSnapshotPlan(
    /** The held activities the account forgets */
    val removedIds: Set<String>,
    /** Whether the history beyond the page is forgotten: it is read again from the backend as the user scrolls */
    val isHistoryDropped: Boolean,
    /** The held rows to name to the backend, which answers with what they are now (`refreshHeldActivities`) */
    val heldIds: List<String>
)

/**
 * Decides what a snapshot page leaves of the activities the account holds ([held], with [heldMainIds] as its main
 * history).
 *
 * The page is the pending list of every chain. The backend pushes nothing the snapshot carries, and the next pending
 * list of a chain only when it differs from the snapshot's. So a pending activity the page lacks was finalized under
 * another id or dropped while the subscription was away, and no later update removes it.
 *
 * The page holds every activity newer than its oldest one. The history held before it stays when the page reaches
 * it, which a settled activity of a chain they share shows. Otherwise what happened between the two is in neither,
 * and the history would be paged on from below that gap, so it is forgotten. A page that is the whole history leaves
 * no gap, whatever it lacks.
 *
 * A snapshot carries one page, and a push comes for a change the backend sees while subscribed. A pending row of the
 * backend older than the page that settled meanwhile gets neither, so the backend is told which ones are still held:
 * the swaps and the perps operations, and the local rows that stand for them until their backend rows come, which only
 * those replace. More of them than one request names is a history gone stale, which reading it again settles.
 *
 * With [pageChains] the page is that of those chains alone, and the wallet reads the others itself: the pending rows
 * and the history it forgets are those of its chains only.
 */
internal fun planAccountSnapshot(
    held: Map<String, MApiTransaction>,
    heldMainIds: List<String>,
    page: List<MApiTransaction>,
    hasMore: Boolean,
    pageChains: Set<MBlockchain>? = null
): AccountSnapshotPlan {
    val pageIds = page.mapTo(HashSet()) { it.id }
    val beyondPage = held.values.filter { it.id !in pageIds && !it.isLocal() }
    val beyondPageOfChains = pageChains
        ?.let { chains -> beyondPage.filter { isOfChains(it, chains) } }
        ?: beyondPage

    val stalePendingIds = beyondPageOfChains
        .filter { ActivityHelpers.isIndexed(it) && ActivityHelpers.isChainPending(it) }
        .mapTo(LinkedHashSet()) { it.id }
    val heldIds = held.values
        .filter { it.id !in pageIds && it.isOfBackend() && it.isPendingForUser() }
        .map { it.id }

    val doesPageReachHistory = heldMainIds.any { id ->
        id in pageIds && held[id]?.let(ActivityHelpers::isSuitableToGetTimestamp) == true
    }
    val isHistoryDropped = (hasMore && !doesPageReachHistory) || heldIds.size > MAX_HELD_ACTIVITIES

    return if (isHistoryDropped) {
        AccountSnapshotPlan(beyondPageOfChains.mapTo(LinkedHashSet()) { it.id }, true, emptyList())
    } else {
        AccountSnapshotPlan(stalePendingIds, false, heldIds)
    }
}

/** Whether the activity touches one of the chains, a swap by either side */
private fun isOfChains(activity: MApiTransaction, chains: Set<MBlockchain>) =
    ActivityHelpers.getActivityChains(activity).any { it in chains }

/**
 * The pending list of every chain a stored snapshot page leaves, as the account holds the rows of the page ([stored]):
 * a row the account has seen settle stays settled when the page still shows it pending. With [pageChains] the page is
 * the pending list of those chains alone: the held pending rows that touch none of them stay ([heldPendingByChain]),
 * beside the rows of the page listed under the same chain.
 */
internal fun groupSnapshotPendingByChain(
    page: List<MApiTransaction>,
    stored: Map<String, MApiTransaction>,
    heldPendingByChain: Map<MBlockchain, List<MApiTransaction>> = emptyMap(),
    pageChains: Set<MBlockchain>? = null
): Map<MBlockchain, List<MApiTransaction>> {
    val pagePendingByChain = page
        .mapNotNull { stored[it.id] }
        .filter {
            ActivityHelpers.isIndexed(it) && !it.isLocal() && ActivityHelpers.isChainPending(it)
        }
        .groupBy { ActivityHelpers.getActivityChain(it) }
        .mapNotNull { (chain, pendingActivities) -> chain?.let { it to pendingActivities } }
        .toMap()

    if (pageChains == null) return pagePendingByChain

    val pageIds = page.mapTo(HashSet()) { it.id }
    val keptPendingByChain = heldPendingByChain.mapValues { (_, activities) ->
        activities.filter { it.id !in pageIds && !isOfChains(it, pageChains) }
    }
    return (keptPendingByChain.keys + pagePendingByChain.keys)
        .associateWith { keptPendingByChain[it].orEmpty() + pagePendingByChain[it].orEmpty() }
        .filterValues { it.isNotEmpty() }
}

/** The main history a snapshot page leaves, and whether it ends there: `null` leaves that as it was */
internal data class SnapshotMainHistory(val ids: List<String>, val isEndReached: Boolean?)

/**
 * Merges a snapshot page ([pageIds]) into the main history the account holds ([heldMainIds]).
 *
 * A page that reaches the history held ([isHistoryDropped] false) is added above it, and the history ends where it did:
 * the history held goes on below the page as it went. A page of some chains comes so on each retry of a chain the
 * snapshot failed for, whose rows are held as well.
 *
 * Otherwise the page of some chains of the account ([isPageOfSomeChains]) is the first page of those chains, merged as
 * a chain merges its own (`initialActivities`): a page with more beyond it bounds the history at its end, until the
 * pages that follow reach as far, and only a history left empty ends with it.
 */
internal fun mergeSnapshotMainHistory(
    pageIds: List<String>,
    heldMainIds: List<String>,
    byId: Map<String, MApiTransaction>,
    hasMore: Boolean,
    isPageOfSomeChains: Boolean,
    isHistoryDropped: Boolean
): SnapshotMainHistory {
    val isHistoryKept = hasMore && !isHistoryDropped
    if (!isPageOfSomeChains) {
        return SnapshotMainHistory(
            ActivityHelpers.mergeSortedActivityIds(pageIds, heldMainIds, byId),
            if (isHistoryKept) null else !hasMore
        )
    }

    val ids = if (hasMore && isHistoryDropped) {
        ActivityHelpers.mergeActivityIdsToMaxTime(pageIds, heldMainIds, byId)
    } else {
        ActivityHelpers.mergeSortedActivityIds(pageIds, heldMainIds, byId)
    }
    val isEndReached = when {
        isHistoryKept -> null
        hasMore -> false
        ids.isEmpty() -> true
        pageIds.isNotEmpty() -> false
        else -> null
    }
    return SnapshotMainHistory(ids, isEndReached)
}

/**
 * What a snapshot does beside storing its page: which rows of it get what new activities get (the incoming sound, the
 * NFTs they move, a bought NFT shown), and whether the lists keep what they show.
 */
internal data class SnapshotEffects(
    val newActivities: List<MApiTransaction>,
    /** False when the lists show the history anew, from the main history the store keeps */
    val isListKept: Boolean
)

/**
 * Decides [SnapshotEffects]. A snapshot comes on every connect and on each retry of a chain it failed for, and carries
 * what came while the subscription was away, which the backend does not push. So the rows of the page the account has
 * not held as settled ([held]) are new activities, as they would have come without the transport, once the account has
 * a history loaded ([hadHistory]): its first load is no news, as a chain's first page is not.
 *
 * The lists keep what they show, which may be paged far past what the store keeps, unless the page is the first load
 * or forgets the history beyond it ([isHistoryDropped]).
 */
internal fun planSnapshotEffects(
    page: List<MApiTransaction>,
    held: Map<String, MApiTransaction>,
    hadHistory: Boolean,
    isHistoryDropped: Boolean
): SnapshotEffects = SnapshotEffects(
    newActivities = if (hadHistory) {
        page.filter { held[it.id]?.isPending() != false }
    } else {
        emptyList()
    },
    isListKept = hadHistory && !isHistoryDropped
)

/** What a new confirmed activity does to the NFTs the account holds */
internal sealed class NftMove {
    abstract val nft: ApiNft

    /** The NFT came in. A bought one ([isBought]) shows even from a collection that is not trusted. */
    data class Received(override val nft: ApiNft, val isBought: Boolean) : NftMove()

    data class Sent(override val nft: ApiNft) : NftMove()

    /** The NFT stays with the wallet, put on auction or taken off it */
    data class SaleChanged(override val nft: ApiNft) : NftMove()
}

private const val ZERION_NFT_PROVIDER = "zerion"

/** The reconciliation operation of a perps row, followed by the journal id of the row */
private const val PERPS_OPERATION_ID_PREFIX = "perps:"

/** Renewing a domain or changing its records leaves the domain with the wallet */
private val DNS_TRANSACTION_TYPES = setOf(
    ApiTransactionType.DNS_CHANGE_ADDRESS,
    ApiTransactionType.DNS_CHANGE_SITE,
    ApiTransactionType.DNS_CHANGE_STORAGE,
    ApiTransactionType.DNS_CHANGE_SUBDOMAINS,
    ApiTransactionType.DNS_DELETE,
    ApiTransactionType.DNS_RENEW
)

/**
 * Decides how the new confirmed [activities] move the NFTs of the account, before the NFT polling sees it, which runs
 * at long intervals. The moves come from oldest to newest, so an NFT received and then sent within one update ends up
 * not owned.
 *
 * The stream repeats activities the account holds as confirmed ([held]), for example after an account switch. Those
 * moved their NFTs already, and an old transfer applied again would remove an NFT that has come back since.
 */
internal fun planNftMoves(
    activities: List<MApiTransaction>,
    held: Map<String, MApiTransaction>,
    getStoredNft: (address: String) -> ApiNft?
): List<NftMove> {
    val moves = mutableListOf<NftMove>()
    // The NFTs as the moves planned so far leave them, null for one sent
    val movedNftByAddress = HashMap<String, ApiNft?>()
    fun getNft(address: String) =
        if (address in movedNftByAddress) movedNftByAddress[address] else getStoredNft(address)

    val transactions = activities
        .filterIsInstance<MApiTransaction.Transaction>()
        .distinctBy { it.id }
        .sortedWith(compareBy({ it.timestamp }, { it.id }))
    for (activity in transactions) {
        val nft = activity.nft ?: continue
        if (activity.status == ApiTransactionStatus.FAILED || activity.isPending()) continue
        if (activity.isLocal() || held[activity.id]?.isPending() == false) continue
        if (activity.type in DNS_TRANSACTION_TYPES) continue

        // The wallet still owns an NFT on auction, so only its sale state changes
        if (activity.type == ApiTransactionType.NFT_AUCTION_START ||
            activity.type == ApiTransactionType.NFT_AUCTION_CANCEL
        ) {
            val storedNft = getNft(nft.address) ?: continue
            val updatedNft =
                storedNft.copy(isOnSale = activity.type == ApiTransactionType.NFT_AUCTION_START)
            movedNftByAddress[nft.address] = updatedNft
            moves.add(NftMove.SaleChanged(updatedNft))
            continue
        }

        // A trade (a marketplace purchase or sale) carries the direction of the coins, not of the NFT
        val isTrade = activity.type == ApiTransactionType.NFT_TRADE
        val isNftIncoming = if (isTrade) !activity.isIncoming else activity.isIncoming
        if (isNftIncoming) {
            val receivedNft = mergeReportedNft(getNft(nft.address), nft)
            movedNftByAddress[nft.address] = receivedNft
            moves.add(NftMove.Received(receivedNft, isBought = isTrade))
        } else if (isTrade || getNft(nft.address)?.isOnSale != true) {
            // Only the NFT polling tells a sale contract from a new owner, so taking an NFT to its sale contract
            // looks like a send. An NFT known to be on sale stays, and a trade sells it.
            movedNftByAddress[nft.address] = null
            moves.add(NftMove.Sent(nft))
        }
    }
    return moves
}

/**
 * The NFT an incoming activity reports, as the account keeps it. Zerion reports a sparse copy, so the gallery data held
 * stays, and an explicit spam verdict from either side.
 */
private fun mergeReportedNft(storedNft: ApiNft?, reportedNft: ApiNft): ApiNft {
    val reportedSpamInfo = reportedNft.spamInfo
    if (storedNft == null || reportedSpamInfo?.provider != ZERION_NFT_PROVIDER) return reportedNft

    return storedNft.copy(
        isHidden = storedNft.isHidden == true || reportedNft.isHidden == true,
        spamInfo = if (reportedSpamInfo.isSpam == true && storedNft.spamInfo?.isSpam != true) {
            reportedSpamInfo
        } else {
            storedNft.spamInfo ?: reportedSpamInfo
        }
    )
}

/**
 * What turning the backend transport off does to the activities of an account ([accountId]): the perps rows go, as
 * nothing refreshes them then (those of the backend, and the local ones only a backend row would replace), and the
 * transfers they hid show again. Null when the account holds none. The swap rows of the backend stay: the polling that
 * takes over refreshes the rows under those ids itself.
 */
internal fun planFuturesRemoval(
    accountId: String,
    activities: Collection<MApiTransaction>
): MApiActivitiesPatch? {
    val rows = activities.filterIsInstance<MApiTransaction.Perps>()
    if (rows.isEmpty()) return null
    val rowByOperationId = rows.associateBy { "$PERPS_OPERATION_ID_PREFIX${it.parsedTxId.hash}" }

    val releasedLegs = activities.mapNotNull { activity ->
        if (activity !is MApiTransaction.Transaction ||
            !activity.isHiddenUnderFutures
        ) {
            return@mapNotNull null
        }
        rowByOperationId[activity.extra?.reconciliation?.operationId]?.let {
            releaseFuturesLeg(activity, it)
        }
    }
    return MApiActivitiesPatch(
        accountId = accountId,
        upsert = releasedLegs,
        removeIds = rows.map { it.id }
    )
}

/** The transfer a perps row hid, as the lists show it without the row */
private fun releaseFuturesLeg(
    leg: MApiTransaction.Transaction,
    row: MApiTransaction.Perps
): MApiTransaction.Transaction {
    val extra = leg.extra?.copy(reconciliation = null)?.takeIf { it != ActivityExtra() }
    // A CCTP burn is typed by the chain parser; the origin transfer of a Near Intents deposit is typed here
    val type = if (row.isDeposit) ApiTransactionType.PERPS_DEPOSIT else leg.type
    return leg.copy(shouldHide = null, extra = extra, type = type)
}

/**
 * ActivityStore is the central data store for transaction/activity data.
 *
 * ## Responsibilities:
 * - Caching activities in memory for fast access
 * - Persisting activities to WGlobalStorage
 * - Fetching activities from cache or network (lazy loading)
 * - Processing incoming activities from SDK events
 * - Playing notification sounds for incoming transactions
 * - Broadcasting activity events to observers (via WalletCore)
 *
 * ## Data Storage:
 * All per-account state is stored in AccountActivityState:
 * - cachedTransactions: In-memory map of all activities by ID (for quick lookups)
 * - localTransactions: Locally-created transactions (not yet confirmed on chain)
 * - pendingTransactionsByChain: Transactions in pending state (sent but not yet confirmed), grouped by chain
 * - newestActivitiesByTokenId: Most recent activity for each token (for timestamp tracking)
 * - idsMain: Ordered activity IDs for main list (in-memory cache, persisted to WGlobalStorage)
 * - idsByTokenId: Ordered activity IDs per token tokenId (in-memory cache, persisted to WGlobalStorage)
 *
 * ## Thread Safety:
 * - Write operations are queued via backgroundQueue (serial suspend queue)
 * - ConcurrentHashMap enables safe cross-thread reads
 * - beginTransaction/endTransaction manage WGlobalStorage sync boundaries
 *
 * ## Event Flow:
 * SDK Events → processReceivedActivitiesOnQueue() → cache update → WalletCore.notifyEvent() → ActivityLoader
 */
object ActivityStore : IStore, WalletCore.EventObserver {

    // Constants ///////////////////////////////////////////////////////////////////////////////////
    private const val DEFAULT_LIMIT = 60
    private const val MAX_ITEMS_TO_CACHE_IN_LIST = 200
    private const val NEW_TRANSACTION_THRESHOLD_SECONDS = 60
    private const val CEX_SWAP_REFRESH_INTERVAL_MS = 3_000L
    private const val CEX_SWAP_REFRESH_INTERVAL_NOT_FOCUSED_MS = 15_000L
    private const val CEX_SWAP_REFRESH_CONTEXT_LIMIT = 250

    // Thread management ///////////////////////////////////////////////////////////////////////////
    private val backgroundQueue = SerialSuspendTaskQueue()
    private val mainHandler = Handler(Looper.getMainLooper())

    // In-memory caches ////////////////////////////////////////////////////////////////////////////
    // All activity state indexed by accountId
    private var accountStates = ConcurrentHashMap<String, AccountActivityState>()
    private val pendingCardMints = PendingCardMints(
        schedule = { delayMs, task ->
            mainHandler.postDelayed({ backgroundQueue.execute { task() } }, delayMs)
        },
        onExpired = { accountId -> ensureMainThread { NftStore.setCardMinting(accountId, false) } }
    )

    private fun getOrCreateAccountState(accountId: String): AccountActivityState =
        accountStates.getOrPut(accountId) {
            AccountActivityState()
        }

    // CEX swap reconciliation state //////////////////////////////////////////////////////////////
    private val cexSwapRefreshTick = Runnable {
        backgroundQueue.execute { onCexSwapRefreshTick() }
    }

    @Volatile
    private var hasPendingCexSwapTick: Boolean = false

    @Volatile
    private var isAppFocused: Boolean = true

    // IDs of transactions that have already triggered a notification sound
    private val notifiedIds: MutableSet<String> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            ConcurrentHashMap.newKeySet()
        } else {
            Collections.synchronizedSet(mutableSetOf())
        }

    // Data classes ////////////////////////////////////////////////////////////////////////////////

    /**
     * Holds all activity-related state for a single account.
     *
     * @property cachedTransactions In-memory map of all activities by ID (for quick lookups)
     * @property localTransactions Locally-created transactions (not yet confirmed on chain)
     * @property pendingTransactionsByChain Transactions in pending state, grouped by chain
     * @property newestActivitiesByTokenId Most recent activity for each token (for timestamp tracking)
     * @property idsMain Ordered list of activity IDs for the main (all activities) list
     * @property idsByTokenId Ordered list of activity IDs per token tokenId
     */
    data class AccountActivityState(
        var cachedTransactions: MutableMap<String, MApiTransaction> = ConcurrentHashMap(),
        @Volatile
        var localTransactions: List<MApiTransaction> = emptyList(),
        @Volatile
        var pendingTransactionsByChain: Map<MBlockchain, List<MApiTransaction>> = emptyMap(),
        var newestActivitiesByTokenId: MutableMap<String, JSONObject> = mutableMapOf(),
        var idsMain: List<String> = emptyList(),
        var idsByTokenId: MutableMap<String, List<String>> = HashMap()
    ) {
        val pendingTransactions: List<MApiTransaction>
            get() = pendingTransactionsByChain.values.flatten()
    }

    // Result of a fetch operation, indicating source and completion status
    data class FetchResult(
        val transactions: List<MApiTransaction>,
        val isFromCache: Boolean,
        val loadedAll: Boolean
    )

    // Lifecycle / Initialization //////////////////////////////////////////////////////////////////

    /**
     * Reload all cached data from global storage.
     * Called during app startup to restore persisted activities.
     */
    fun loadFromCache() {
        WalletCore.registerObserver(this)
        backgroundQueue.execute {
            val accountIds = WGlobalStorage.accountIds()
            for (accountId in accountIds) {
                loadAccountFromCache(accountId)
            }
            for (accountId in pendingCardMints.restore(accountIds.toList())) {
                // A card or refund that came while the app was closed is in the restored history
                applyMintedCardsFromCachedActivities(accountId)
                if (accountId in pendingCardMints) {
                    ensureMainThread { NftStore.setCardMinting(accountId, true) }
                }
            }
            scheduleCexSwapRefreshIfNeeded()
        }
    }

    private fun loadAccountFromCache(accountId: String) {
        val existingDict = WGlobalStorage.getActivitiesDict(accountId) ?: JSONObject()
        val transactions = ArrayList<MApiTransaction>()

        for (key in existingDict.keys().asSequence().toList()) {
            MApiTransaction.fromJson(existingDict.getJSONObject(key))?.let {
                transactions.add(it)
            }
        }

        addCachedTransactions(accountId, transactions.toTypedArray())
        clearPendingTransactions(accountId)

        val accountState = getOrCreateAccountState(accountId)
        accountState.newestActivitiesByTokenId =
            WGlobalStorage.getNewestActivitiesByTokenId(accountId)?.toMutableMap() ?: mutableMapOf()

        // Load IDs from storage into memory
        accountState.idsMain =
            WGlobalStorage.getActivityIds(accountId, null)?.toList() ?: emptyList()
        // Load per-tokenId IDs (we'll load them lazily when needed)
    }

    private fun listedActivityIds(
        accountId: String,
        accountState: AccountActivityState
    ): Set<String> {
        val ids = HashSet(accountState.idsMain)
        for (tokenId in accountState.idsByTokenId.keys +
            WGlobalStorage.getActivityIdsTokenIds(accountId)) {
            ids.addAll(
                accountState.idsByTokenId[tokenId]
                    ?: WGlobalStorage.getActivityIds(accountId, tokenId)?.asList()
                    ?: emptyList()
            )
        }
        return ids
    }

    override fun wipeData() {
        clearCache()
        backgroundQueue.execute { pendingCardMints.removeAll() }
    }

    override fun clearCache() {
        // Pending mints outlive cleared downloads: only a removed account or a reset drops them
        backgroundQueue.execute { cancelCexSwapRefreshTick() }
        accountStates = ConcurrentHashMap()
    }

    fun removeAccount(removingAccountId: String) {
        backgroundQueue.execute {
            accountStates.remove(removingAccountId)
            pendingCardMints.remove(removingAccountId)
        }
    }

    /**
     * The activities an account holds before a payment for a card is sent, whose cards and refunds answer earlier
     * payments. Taken on the store's queue, after every activity that reached the store before the call and before any
     * that comes later, such as the minted card arriving ahead of the payment's callback.
     */
    class CardMintSnapshot internal constructor(val accountId: String, val startedAt: Long) {
        @Volatile
        internal var knownActivities: List<MApiTransaction>? = null
    }

    /** Called right before the payment is sent, or before the Ledger flow that sends it starts */
    fun snapshotCardMint(accountId: String): CardMintSnapshot {
        val snapshot = CardMintSnapshot(accountId, System.currentTimeMillis())
        backgroundQueue.execute {
            val accountState = accountStates[accountId]
            // A pending one too, which may be confirmed only after the payment
            snapshot.knownActivities = accountState?.cachedTransactions?.values.orEmpty() +
                accountState?.pendingTransactions.orEmpty()
        }
        return snapshot
    }

    fun markCardMintSubmitted(snapshot: CardMintSnapshot) {
        val accountId = snapshot.accountId
        backgroundQueue.execute {
            if (WGlobalStorage.getAccount(accountId) == null) return@execute
            // The queue runs the snapshot first
            pendingCardMints.recordSubmission(
                accountId,
                snapshot.startedAt,
                snapshot.knownActivities.orEmpty()
            )
            // A confirmed delivery can reach the store before the submission callback
            applyMintedCardsFromCachedActivities(accountId)
        }
    }

    // Public Data Access //////////////////////////////////////////////////////////////////////////
    fun getLocalTransactions(): Map<String, List<MApiTransaction>> = accountStates.mapValues {
        it.value.localTransactions
    }

    fun getNewestActivityTimestamps(accountId: String): JSONObject? {
        // Check if cache is valid. It may be cleared in CapacitorGlobalStorageProvider.
        if (!WGlobalStorage.hasCachedActivities(accountId, null)) {
            accountStates[accountId]?.newestActivitiesByTokenId?.clear()
            return null
        }
        return accountStates[accountId]?.newestActivitiesByTokenId
            ?.mapValues { (_, value) -> value.optLong("timestamp") }
            ?.let { JSONObject(it) }
    }

    fun getAllTransactions(accountId: String, tokenId: String?): List<String>? {
        val accountState = accountStates[accountId] ?: return null
        val ids = getActivityIds(accountId, tokenId)
        if (ids.isEmpty() && accountState.cachedTransactions.isEmpty()) return null

        return ids
    }

    fun getLocalAndPendingActivities(accountId: String, tokenId: String?): List<MApiTransaction>? {
        val accountState = accountStates[accountId] ?: return null
        return (accountState.pendingTransactions + accountState.localTransactions)
            .filter { ActivityHelpers.activityBelongsToTokenId(it, tokenId) }.distinctBy { it.id }
    }

    /**
     * Get a cached transaction by ID.
     */
    fun getTransaction(accountId: String, transactionId: String): MApiTransaction? =
        accountStates[accountId]?.cachedTransactions?.get(transactionId)

    /**
     * Get the count of cached activity IDs for an account/tokenId.
     */
    fun getActivityCount(accountId: String, tokenId: String?): Int =
        getActivityIds(accountId, tokenId).size

    // Fetch Operations ////////////////////////////////////////////////////////////////////////////

    /**
     * Fetch transactions for display.
     *
     * Strategy:
     * 1. Check in-memory/storage cache first
     * 2. If cache miss and not end of history, fetch from network
     * 3. Network failures trigger automatic retry after 3s delay
     *
     * @param before Transaction to paginate from (null for first page)
     * @param isCancelled Cancellation check callback (e.g., when loader is cleared)
     * @param callback Returns FetchResult with transactions, source flag, and loadedAll flag
     */
    fun fetchTransactions(
        context: Context,
        accountId: String,
        tokenId: String?,
        before: MApiTransaction?,
        isCancelled: () -> Boolean = { false },
        callback: (FetchResult) -> Unit
    ) {
        backgroundQueue.execute {
            val shouldStopAfterCache = fetchFromCache(
                accountId = accountId,
                tokenId = tokenId,
                beforeId = before?.id,
                callback = callback
            )

            if (shouldStopAfterCache) return@execute

            when (before) {
                null if tokenId == null -> {
                    // First page of main activities will be received in InitialActivities event.
                    return@execute
                }

                null if accountStates[accountId]?.cachedTransactions.isNullOrEmpty() &&
                    !WGlobalStorage.isHistoryEndReached(accountId, null) -> {
                    // Waiting for InitialActivities yet, then request will be sent from ActivityLoader if necessary.
                    return@execute
                }

                else -> {
                    fetchFromNetwork(
                        context = context,
                        accountId = accountId,
                        tokenId = tokenId,
                        before = before,
                        isCancelled = isCancelled,
                        callback = callback
                    )
                }
            }
        }
    }

    // Returns true if we should stop (cache hit or end of history), false if network fetch needed
    private fun fetchFromCache(
        accountId: String,
        tokenId: String?,
        beforeId: String?,
        callback: (FetchResult) -> Unit
    ): Boolean {
        val transactions = getTransactionList(accountId, tokenId, beforeId)
        val isHistoryEndReached = WGlobalStorage.isHistoryEndReached(accountId, tokenId)

        // Cache hit - return cached data
        if (transactions.isNotEmpty()) {
            callback(FetchResult(transactions, isFromCache = true, loadedAll = isHistoryEndReached))
            return true
        }

        val isLoadingMore = beforeId != null

        // End of history reached during pagination - no more data
        if (isHistoryEndReached && isLoadingMore) {
            callback(FetchResult(emptyList(), isFromCache = true, loadedAll = true))
            return true
        }

        // First page with no cache - notify UI that we're waiting for network
        if (beforeId == null) {
            callback(FetchResult(emptyList(), isFromCache = true, loadedAll = isHistoryEndReached))
        }

        return false
    }

    private fun fetchFromNetwork(
        context: Context,
        accountId: String,
        tokenId: String?,
        before: MApiTransaction?,
        isCancelled: () -> Boolean,
        callback: (FetchResult) -> Unit
    ) {
        fun retry() {
            mainHandler.postDelayed({
                if (!isCancelled()) {
                    fetchFromNetwork(context, accountId, tokenId, before, isCancelled, callback)
                }
            }, 3000)
        }

        fun handleSuccess(result: ApiMethod.WalletData.FetchPastActivities.Result) {
            val fetchedTransactions = result.activities
            backgroundQueue.execute {
                try {
                    processReceivedActivitiesOnQueue(
                        context = context,
                        accountId = accountId,
                        newActivities = fetchedTransactions,
                        pendingActivities = null,
                        eventType = WalletEvent.ReceivedNewActivities.EventType.PAGINATE
                    )
                } finally {
                    callback(
                        FetchResult(
                            transactions = fetchedTransactions,
                            isFromCache = false,
                            loadedAll = !result.hasMore
                        )
                    )
                }
            }
        }

        mainHandler.post {
            if (isCancelled()) return@post

            WalletCore.call(
                ApiMethod.WalletData.FetchPastActivities(
                    accountId = accountId,
                    limit = DEFAULT_LIMIT,
                    tokenId = tokenId,
                    toTimestamp = before?.timestamp
                )
            ) { result, err ->
                if (result == null || err != null) {
                    retry()
                } else {
                    handleSuccess(result)
                }
            }
        }
    }

    // Activity Persistence ////////////////////////////////////////////////////////////////////////

    /**
     * Store a list of activities to global storage.
     *
     * Called after:
     * - SDK events (newActivities, newLocalActivities)
     * - List pagination from ActivityLoader
     *
     * Applies MAX_ITEMS_TO_CACHE_IN_LIST limit to prevent unbounded storage growth.
     */
    fun setListTransactions(
        accountId: String,
        tokenId: String?,
        activitiesToSave: List<MApiTransaction>,
        afterPaginate: Boolean,
        loadedAll: Boolean? = null
    ) {
        beginTransaction()
        backgroundQueue.execute {
            try {
                setListTransactionsOnQueue(
                    accountId = accountId,
                    tokenId = tokenId,
                    activitiesToSave = activitiesToSave,
                    afterPaginate = afterPaginate,
                    loadedAll = loadedAll
                )
            } finally {
                endTransaction()
            }
        }
    }

    private fun setListTransactionsOnQueue(
        accountId: String,
        tokenId: String?,
        activitiesToSave: List<MApiTransaction>,
        afterPaginate: Boolean,
        loadedAll: Boolean? = null
    ) {
        Logger.i(
            Logger.LogTag.ACTIVITY_STORE,
            "setListTransactions accountId=$accountId tokenId=$tokenId activities=${activitiesToSave.size}"
        )

        // Filter out local and pending transactions (they're handled separately)
        val filteredActivities = ActivityHelpers.filterIndexed(
            accountId,
            activitiesToSave.filter {
                !it.isLocal() &&
                    (it as? MApiTransaction.Transaction)?.isPending() != true
            },
            tokenId
        )

        // Get existing IDs from in-memory cache
        val existingIds = getActivityIds(accountId, tokenId)
        val listIsAlreadySaved = existingIds.size >= MAX_ITEMS_TO_CACHE_IN_LIST && afterPaginate
        if (listIsAlreadySaved) return

        // Merge IDs with existing list. `filteredActivities` is supplied as a fallback
        // because it may include activities that have not yet been added to
        // `cachedTransactions` (e.g. via the receivedLocalTransactions path), and the
        // comparator must resolve every id to stay transitive.
        val mergedIds = ActivityHelpers.mergeSortedActivityIds(
            filteredActivities.map { it.id },
            existingIds,
            accountStates[accountId]?.cachedTransactions ?: emptyMap(),
            filteredActivities
        )

        // Apply cache limit
        val limitedIds = mergedIds.take(MAX_ITEMS_TO_CACHE_IN_LIST).toTypedArray()
        val limitedActivities = filteredActivities.take(MAX_ITEMS_TO_CACHE_IN_LIST)

        // Persist to storage
        persistActivitiesToStorage(accountId, tokenId, limitedActivities, limitedIds)

        // Update newest activities tracking
        if (tokenId == null) {
            setNewestActivitiesByTokenId(accountId)
        }

        // Update loadedAll flag
        loadedAll?.let {
            val actualLoadedAll = loadedAll && limitedIds.size == mergedIds.size
            WGlobalStorage.setIsHistoryEndReached(accountId, tokenId, actualLoadedAll)
        }
    }

    private fun persistActivitiesToStorage(
        accountId: String,
        tokenId: String?,
        activities: List<MApiTransaction>,
        ids: Array<String>
    ) {
        // Build activities dictionary
        val dict = JSONObject()
        for (activity in activities) {
            val cachedActivity = ActivityHelpers.selectActivityForCache(
                getTransaction(accountId, activity.id),
                activity
            )
            dict.put(activity.id, cachedActivity.toDictionary())
        }

        // Update in-memory ID list
        val accountState = getOrCreateAccountState(accountId)
        val idsList = ids.toList()
        if (tokenId == null) {
            accountState.idsMain = idsList
        } else {
            accountState.idsByTokenId[tokenId] = idsList
        }

        // Merge with existing dictionary
        // Merge into a copy: the stored dictionary may be serialized by a persist at the same time.
        val mergedDict = JSONObject()
        WGlobalStorage.getActivitiesDict(accountId)?.let { mergedDict.add(it) }
        mergedDict.add(dict)
        val listedIds = listedActivityIds(accountId, accountState)
        mergedDict.keys().asSequence().filter { it !in listedIds }.toList()
            .forEach(mergedDict::remove)
        WGlobalStorage.setActivitiesDict(accountId, mergedDict)

        // Persist ID list to storage
        WGlobalStorage.setActivityIds(accountId, tokenId, ids)
    }

    // Incoming Activity Handlers //////////////////////////////////////////////////////////////////

    /**
     * Process initial activities received from SDK during account initialization.
     *
     * This is called once per account/chain when the SDK provides the initial batch of activities.
     * It sets up the base state for both main list and per-tokenId lists.
     */
    fun initialActivities(
        accountId: String,
        chain: MBlockchain,
        mainActivities: List<MApiTransaction>,
        byTokenId: Map<String, List<MApiTransaction>>
    ) {
        beginTransaction()
        backgroundQueue.execute {
            Logger.i(
                Logger.LogTag.ACTIVITY_STORE,
                "InitialActivities accountId=$accountId chain=${chain.name} mainActivities=${mainActivities.size} byTokenId=${byTokenId.keys.size}"
            )

            val allActivities = mainActivities + byTokenId.values.flatten()

            val accountState = getOrCreateAccountState(accountId)
            var changed = false

            // Add all activities to cache
            for (activity in allActivities) {
                val previous = accountState.cachedTransactions[activity.id]
                updateCachedTransaction(accountId, activity)
                val current = accountState.cachedTransactions[activity.id]
                if (current != previous || current?.isEmulation != previous?.isEmulation) {
                    changed = true
                }
            }
            applyMintedCardsFromCachedActivities(accountId)

            // Merge idsMain with cutoff (activities older than cutoff are filtered out)
            val newMainIds = mainActivities.map { it.id }
            val previousMainIds = accountState.idsMain
            accountState.idsMain = ActivityHelpers.mergeActivityIdsToMaxTime(
                newIds = newMainIds,
                existingIds = accountState.idsMain,
                cachedActivities = accountState.cachedTransactions
            )
            if (accountState.idsMain != previousMainIds) changed = true
            if (accountState.idsMain.isEmpty()) {
                WGlobalStorage.setIsHistoryEndReached(accountId, null, true)
            } else if (newMainIds.isNotEmpty()) {
                WGlobalStorage.setIsHistoryEndReached(accountId, null, false)
            }

            // Merge idsByTokenId for each token: several chains report the same tokenId (cross-chain swaps list both legs)
            val newestActivitiesByTokenId = mutableMapOf<String, JSONObject>()
            for ((tokenId, activities) in byTokenId) {
                val tokenIdIds = ActivityHelpers.mergeSortedActivityIds(
                    activities.map { it.id },
                    getActivityIds(accountId, tokenId),
                    accountState.cachedTransactions
                )
                if (accountState.idsByTokenId[tokenId] != tokenIdIds) changed = true
                accountState.idsByTokenId[tokenId] = tokenIdIds
                tokenIdIds.firstNotNullOfOrNull { id ->
                    accountState.cachedTransactions[id]?.takeIf(::isSuitableToGetTimestamp)
                }?.toDictionary()?.let {
                    newestActivitiesByTokenId[tokenId] = it
                }
            }

            // Persist to storage; a failed save clears stored activities while memory keeps them
            if (changed || WGlobalStorage.getActivityIds(accountId, null) == null) {
                persistIdsToStorage(accountId)
            }

            // Update newest activities by tokenId
            val newestChanged = newestActivitiesByTokenId.any { (tokenId, activity) ->
                accountState.newestActivitiesByTokenId[tokenId]?.toString() != activity.toString()
            } || WGlobalStorage.getNewestActivitiesByTokenId(accountId).isNullOrEmpty()
            if (newestChanged) {
                updateNewestActivitiesByTokenId(accountId, newestActivitiesByTokenId)
                setNewestActivitiesByTokenId(accountId)
            }

            // A chain the snapshot failed for reports an empty first page on each retry. With a history listed that
            // changes nothing, and listing the history anew would drop the rows paged past what the store keeps.
            if (allActivities.isNotEmpty() || accountState.idsMain.isEmpty()) {
                val walletEvent = WalletEvent.ReceivedNewActivities(
                    accountId = accountId,
                    newActivities = allActivities,
                    eventType = WalletEvent.ReceivedNewActivities.EventType.ACCOUNT_INITIALIZE
                )
                WalletCore.notifyEvent(walletEvent)
            }

            scheduleCexSwapRefreshIfNeeded()

            endTransaction()
        }
    }

    /**
     * Applies the snapshot of a backend transport subscription: one page of the main history, merged by the backend
     * for all the wallets of the account.
     *
     * The backend pushes nothing the snapshot carries, so only the snapshot can replace what the wallet created
     * locally or saw pending before it: the SDK reconciles those rows against the page first.
     *
     * With [pageChains] the page is that of those chains alone, and the wallet reads the others itself
     * ([initialActivities]).
     *
     * A snapshot comes on every connect, so the rows it brings get what new activities get, and the lists keep what
     * they show, unless it is the first load or forgets the history ([planSnapshotEffects]).
     */
    fun initialAccountActivities(
        context: Context,
        accountId: String,
        activities: List<MApiTransaction>,
        hasMore: Boolean,
        pageChains: Set<MBlockchain>? = null
    ) {
        backgroundQueue.execute {
            Logger.i(
                Logger.LogTag.ACTIVITY_STORE,
                "InitialAccountActivities accountId=$accountId activities=${activities.size} hasMore=$hasMore"
            )

            val accountState = getOrCreateAccountState(accountId)
            val pageIds = activities.mapTo(HashSet()) { it.id }
            val previousActivities =
                (accountState.localTransactions + accountState.pendingTransactions)
                    .filter { it.id !in pageIds }
                    .distinctBy { it.id }
            val reconciliation = if (previousActivities.isEmpty()) {
                null
            } else {
                reconcileActivityUpdateOnSdk(
                    accountId = accountId,
                    previousActivities = previousActivities,
                    confirmedActivities = activities,
                    pendingActivities = null
                )
            }

            // As for the timestamps the SDK is given at the start, which decide whether the chains report new
            // activities or a first page
            val hadHistory = WGlobalStorage.hasCachedActivities(accountId, null)

            beginTransaction()
            try {
                // Without the SDK the raw page is stored, and no replacement or visibility is inferred here
                val page = reconciliation?.confirmedActivities ?: activities
                val patch = reconciliation?.patch
                patch?.replacedIds?.let {
                    processReplacedStableIdsFromSdkPatch(
                        previousActivities = previousActivities,
                        replacementActivities = page + patch.upsert,
                        replacedIds = it
                    )
                }
                val pendingById = accountState.pendingTransactions.associateBy { it.id }
                val heldPageActivities = page.mapNotNull { activity ->
                    (accountState.cachedTransactions[activity.id] ?: pendingById[activity.id])
                        ?.let { activity.id to it }
                }.toMap()

                val plan = storeAccountSnapshotOnQueue(accountId, page, hasMore, pageChains)
                // The rest of the patch concerns the rows held before the snapshot
                patch?.let {
                    applyActivitiesPatch(
                        accountId,
                        it.copy(upsert = it.upsert.filter { activity -> activity.id !in pageIds })
                    )
                }
                persistIdsToStorage(accountId)
                setNewestActivitiesByTokenId(accountId)
                applyMintedCardsFromCachedActivities(accountId)

                val effects =
                    planSnapshotEffects(page, heldPageActivities, hadHistory, plan.isHistoryDropped)
                playIncomingTransactionSound(context, accountId, effects.newActivities)
                notifiedIds.addAll(page.map { it.id })
                applyNftsFromActivities(accountId, effects.newActivities, heldPageActivities)
                removeFuturesActivitiesIfTransportOff(accountId, page + patch?.upsert.orEmpty())

                if (plan.heldIds.isNotEmpty()) refreshHeldActivities(accountId, plan.heldIds)
                if (effects.isListKept) {
                    notifyActivityEventOnQueue(
                        accountId,
                        page.filter(ActivityHelpers::isIndexed),
                        WalletEvent.ReceivedNewActivities.EventType.UPDATE
                    )
                } else {
                    notifyActivityEventOnQueue(
                        accountId,
                        page,
                        WalletEvent.ReceivedNewActivities.EventType.ACCOUNT_INITIALIZE
                    )
                }
            } finally {
                endTransaction()
            }
        }
    }

    /**
     * Stores a snapshot page, and returns what it does to the history held ([planAccountSnapshot]): with the pending
     * rows of the backend the account still holds beyond it.
     *
     * The page is the pending list of every chain as well (of its own, with [pageChains]), and enters the token
     * histories that are loaded: the activities that came while the subscription was away are in none of them, and
     * nothing else adds an activity above the ones a history holds. A history that is not loaded takes none, as it is
     * read from its top anyway.
     */
    private fun storeAccountSnapshotOnQueue(
        accountId: String,
        page: List<MApiTransaction>,
        hasMore: Boolean,
        pageChains: Set<MBlockchain>?
    ): AccountSnapshotPlan {
        val accountState = getOrCreateAccountState(accountId)
        // The token histories kept only in the storage are loaded, so that what the snapshot forgets leaves them too
        for (tokenId in WGlobalStorage.getActivityIdsTokenIds(accountId)) {
            getActivityIds(accountId, tokenId)
        }

        val plan = planAccountSnapshot(
            held = accountState.pendingTransactions.associateBy { it.id } +
                accountState.cachedTransactions +
                accountState.localTransactions.associateBy { it.id },
            heldMainIds = getActivityIds(accountId, null),
            page = page,
            hasMore = hasMore,
            pageChains = pageChains
        )
        if (plan.removedIds.isNotEmpty()) {
            plan.removedIds.forEach(accountState.cachedTransactions::remove)
            removeActivityIdsFromLists(accountState, plan.removedIds)
        }
        if (plan.isHistoryDropped) {
            for (tokenId in accountState.idsByTokenId.keys) {
                WGlobalStorage.setIsHistoryEndReached(accountId, tokenId, false)
            }
        }

        for (activity in page) {
            updateCachedTransaction(
                accountId,
                ActivityHelpers.preserveStatusProgress(
                    accountState.cachedTransactions[activity.id],
                    activity
                )
            )
        }
        val byId = accountState.cachedTransactions
        val mainHistory = mergeSnapshotMainHistory(
            pageIds = page.map { it.id },
            heldMainIds = accountState.idsMain,
            byId = byId,
            hasMore = hasMore,
            isPageOfSomeChains = pageChains != null,
            isHistoryDropped = plan.isHistoryDropped
        )
        accountState.idsMain = mainHistory.ids
        mainHistory.isEndReached?.let { WGlobalStorage.setIsHistoryEndReached(accountId, null, it) }

        val newestActivitiesByTokenId = mutableMapOf<String, JSONObject>()
        for ((tokenId, tokenActivities) in groupActivitiesByTokenId(page)) {
            val heldTokenIds = accountState.idsByTokenId[tokenId] ?: continue
            val tokenIds = ActivityHelpers.mergeSortedActivityIds(
                newIds = tokenActivities.map { it.id },
                existingIds = heldTokenIds,
                byId = byId
            )
            accountState.idsByTokenId[tokenId] = tokenIds
            tokenIds.firstNotNullOfOrNull { id -> byId[id]?.takeIf(::isSuitableToGetTimestamp) }
                ?.let { newestActivitiesByTokenId[tokenId] = it.toDictionary() }
        }
        updateNewestActivitiesByTokenId(accountId, newestActivitiesByTokenId)

        accountState.pendingTransactionsByChain = groupSnapshotPendingByChain(
            page,
            byId,
            accountState.pendingTransactionsByChain,
            pageChains
        )

        return plan
    }

    private fun refreshHeldActivities(accountId: String, activityIds: List<String>) {
        // The SDK takes the rows, not their ids: it ends a held exchange the backend has deleted as expired
        val accountState = accountStates[accountId] ?: return
        val pendingById = accountState.pendingTransactions.associateBy { it.id }
        val localById = accountState.localTransactions.associateBy { it.id }
        val activities = activityIds.mapNotNull { id ->
            accountState.cachedTransactions[id] ?: pendingById[id] ?: localById[id]
        }
        mainHandler.post {
            WalletCore.call(
                ApiMethod.WalletData.RefreshHeldActivities(accountId, activities)
            ) { _, err ->
                if (err != null) {
                    Logger.e(Logger.LogTag.ACTIVITY_STORE, "refreshHeldActivities: $err")
                }
            }
        }
    }

    private fun persistIdsToStorage(accountId: String) {
        val accountState = accountStates[accountId] ?: return

        // Build activities dictionary for storage
        val listedIds = listedActivityIds(accountId, accountState)
        val dict = JSONObject()
        for ((id, activity) in accountState.cachedTransactions) {
            if (id in listedIds) dict.put(id, activity.toDictionary())
        }
        WGlobalStorage.setActivitiesDict(accountId, dict)

        // Persist main IDs
        WGlobalStorage.setActivityIds(accountId, null, accountState.idsMain.toTypedArray())

        // Persist per-tokenId IDs
        for ((tokenId, ids) in accountState.idsByTokenId) {
            WGlobalStorage.setActivityIds(accountId, tokenId, ids.toTypedArray())
        }
    }

    // Process new activities received from SDK polling or events
    fun newActivities(
        context: Context,
        accountId: String,
        newActivities: List<MApiTransaction>,
        pendingActivities: List<MApiTransaction>?,
        chain: MBlockchain?
    ) {
        Logger.i(
            Logger.LogTag.ACTIVITY_STORE,
            "newActivities accountId=$accountId newActivities=${newActivities.size} pendingActivities=${pendingActivities?.size ?: "omitted"}"
        )

        backgroundQueue.execute {
            val previousActivities = selectTemporaryActivitiesForReconciliation(accountId, chain)
            val reconciliation = reconcileActivityUpdateOnSdk(
                accountId = accountId,
                previousActivities = previousActivities,
                confirmedActivities = newActivities,
                pendingActivities = pendingActivities,
                contextActivities = selectCexSwapRefreshContextActivities(
                    accountId,
                    pendingCexSwapActivities(accountId),
                    newActivities
                ),
                chain = chain
            )
            val confirmedActivities = reconciliation?.confirmedActivities ?: newActivities
            val reconciledPendingActivities = reconciliation?.pendingActivities ?: pendingActivities

            beginTransaction()
            try {
                val accountCache = accountStates[accountId]?.cachedTransactions.orEmpty()
                val heldActivities = newActivities.mapNotNull { accountCache[it.id] }
                    .associateBy { it.id }
                processReceivedActivitiesOnQueue(
                    context = context,
                    accountId = accountId,
                    newActivities = confirmedActivities,
                    pendingActivities = reconciledPendingActivities,
                    eventType = WalletEvent.ReceivedNewActivities.EventType.UPDATE,
                    pendingChain = chain,
                    sdkPatch = reconciliation?.patch,
                    sdkRemoveIds = reconciliation?.patch?.removeIds,
                    sdkReplacedIds = reconciliation?.patch?.replacedIds,
                    sdkPreviousActivities = previousActivities
                )
                storeActivitiesByTokenIdOnQueue(
                    accountId,
                    confirmedActivities.filter(ActivityHelpers::isIndexed)
                )
                // The transfers of the chain move the NFTs, whatever row the SDK shows for them
                applyNftsFromActivities(accountId, newActivities, heldActivities)
                removeFuturesActivitiesIfTransportOff(
                    accountId,
                    newActivities + pendingActivities.orEmpty() +
                        reconciliation?.patch?.upsert.orEmpty()
                )
            } finally {
                endTransaction()
            }
        }
    }

    /**
     * Runs the pure TS SDK reconciler while the serial activity queue awaits its result. The bridge owns dispatch to the
     * main thread and the SDK owns reconciliation deadlines; Android must not introduce a second timeout or reorder a
     * later activity update ahead of this one.
     */
    private suspend fun reconcileActivityUpdateOnSdk(
        accountId: String,
        previousActivities: List<MApiTransaction>,
        confirmedActivities: List<MApiTransaction>,
        pendingActivities: List<MApiTransaction>?,
        contextActivities: List<MApiTransaction>? = null,
        chain: MBlockchain? = null
    ): MApiReconcileActivityUpdateResult? = try {
        WalletCore.call(
            ApiMethod.WalletData.ReconcileActivityUpdate(
                accountId = accountId,
                previousActivities = previousActivities,
                confirmedActivities = confirmedActivities,
                pendingActivities = pendingActivities,
                contextActivities = contextActivities,
                chain = chain
            )
        )
    } catch (error: CancellationException) {
        throw error
    } catch (error: Exception) {
        Logger.e(Logger.LogTag.ACTIVITY_STORE, "reconcileActivityUpdate: $error")
        null
    }

    // Process locally-created transactions (e.g., from send flow before confirmation)
    fun receivedLocalTransactions(accountId: String, newLocalTransactions: Array<MApiTransaction>) {
        backgroundQueue.execute {
            Logger.i(
                Logger.LogTag.ACTIVITY_STORE,
                "receivedLocalTransactions accountId=$accountId localActivities=${newLocalTransactions.size}"
            )

            val accountState = getOrCreateAccountState(accountId)
            val existingChainActivities = selectRecentNonLocalActivities(
                ids = accountState.idsMain,
                byId = accountState.cachedTransactions,
                maxCount = newLocalTransactions.size + 20,
                isLocal = { it.isLocal() }
            )
            // The backend may report a transfer pending before the SDK reports its local row, as the web
            // lists the pending rows among the others. The pending row replaces the local one then, and
            // takes its place for whoever follows the local row, such as the sheet the send opens, as it
            // would the other way round.
            val chainActivities =
                (existingChainActivities + accountState.pendingTransactions).distinctBy { it.id }
            // The local row of a perps operation stands for the transfer the wallet has just sent, which is a
            // local row as well: the SDK has to see it to hide it under the operation, and to give it back. It also
            // has to see the backend row of the operation, however far down the history that row is, to drop a local
            // row the SDK reports after it.
            val contextActivities = if (newLocalTransactions.any { it is MApiTransaction.Perps }) {
                ActivityHelpers.selectFuturesReconciliationActivities(
                    accountState.cachedTransactions.values
                ) + accountState.localTransactions + newLocalTransactions
            } else {
                null
            }
            val reconciliation = reconcileActivityUpdateOnSdk(
                accountId = accountId,
                previousActivities = newLocalTransactions.toList(),
                confirmedActivities = chainActivities,
                pendingActivities = null,
                contextActivities = contextActivities
            )
            val patch = reconciliation?.patch
            val patchUpsertById = patch?.upsert?.associateBy { it.id } ?: emptyMap()
            val removeIds = patch?.removeIds?.toSet() ?: emptySet()
            val localTransactions = newLocalTransactions
                .filterNot { removeIds.contains(it.id) }
                .map { transaction -> patchUpsertById[transaction.id] ?: transaction }
                .toTypedArray()
            patch?.replacedIds?.let {
                processReplacedStableIdsFromSdkPatch(
                    previousActivities = newLocalTransactions.toList(),
                    replacementActivities = patch.upsert,
                    replacedIds = it,
                    visibleReplacementActivities = existingChainActivities
                )
            }

            val incomingLocalIds = newLocalTransactions.map { it.id }.toSet()
            val nonLocalPatch = patch?.let {
                MApiActivitiesPatch(
                    accountId = it.accountId,
                    upsert = excludeIncomingLocalPatchUpserts(
                        it.upsert,
                        incomingLocalIds
                    ) { activity ->
                        activity.id
                    },
                    removeIds = it.removeIds,
                    replacedIds = it.replacedIds
                )
            }
            val sdkUpdatedIds =
                nonLocalPatch?.let { applyActivitiesPatch(accountId, it) } ?: emptyList()

            addAccountLocalTransactions(accountId, localTransactions)

            val confirmedTransactions = localTransactions.filter {
                !it.isLocal() && !it.isPending()
            }
            if (confirmedTransactions.isNotEmpty()) {
                storeActivitiesByTokenIdOnQueue(accountId, confirmedTransactions)
            }
            removeFuturesActivitiesIfTransportOff(
                accountId,
                localTransactions.toList() + patch?.upsert.orEmpty()
            )

            // Notify observers
            val walletEvent = WalletEvent.ReceivedNewActivities(
                accountId = accountId,
                newActivities = localTransactions.toList() + sdkUpdatedIds.mapNotNull {
                    accountState.cachedTransactions[it]
                },
                eventType = WalletEvent.ReceivedNewActivities.EventType.UPDATE
            )
            WalletCore.notifyEvent(walletEvent)

            scheduleCexSwapRefreshIfNeeded()
        }
    }

    /**
     * Persist activities organized by token tokenId.
     *
     * Groups activities by tokenId and stores each group separately.
     * Also updates the main (all activities) list.
     * Called after newActivities and receivedLocalTransactions events.
     */
    private fun storeActivitiesByTokenIdOnQueue(
        accountId: String,
        newActivities: List<MApiTransaction>
    ) {
        beginTransaction()
        try {
            val entries = selectAccountHistoryEntries(accountId, newActivities)
            val newestActivitiesByTokenId = mutableMapOf<String, JSONObject>()
            for ((tokenId, tokenIdActivities) in entries.byTokenId) {
                setListTransactionsOnQueue(
                    accountId = accountId,
                    tokenId = tokenId,
                    activitiesToSave = tokenIdActivities,
                    afterPaginate = false
                )
                tokenIdActivities.firstOrNull(::isSuitableToGetTimestamp)?.toDictionary()?.let {
                    newestActivitiesByTokenId[tokenId] = it
                }
            }
            updateNewestActivitiesByTokenId(
                accountId,
                newestActivitiesByTokenId
            )
            setListTransactionsOnQueue(
                accountId = accountId,
                tokenId = null,
                activitiesToSave = entries.main,
                afterPaginate = false
            )
        } finally {
            endTransaction()
        }
    }

    private fun selectAccountHistoryEntries(
        accountId: String,
        activities: List<MApiTransaction>
    ): HistoryEntries<MApiTransaction> = selectHistoryEntries(
        activities = activities,
        mainIds = getActivityIds(accountId, null),
        idsByTokenId = activities.flatMap(ActivityHelpers::getActivityTokenIds).distinct()
            .associateWith { getActivityIds(accountId, it) },
        getId = { it.id },
        getTokenIds = ActivityHelpers::getActivityTokenIds
    )

    // Core Activity Processing ////////////////////////////////////////////////////////////////////

    /**
     * Core method that processes all received activities.
     *
     * Responsibilities:
     * - Apply SDK-provided replacement aliases (for smooth UI transitions)
     * - Update in-memory cache
     * - Play notification sounds for incoming transactions
     * - Broadcast events to observers (ActivityLoader)
     *
     * Called by: fetchFromNetwork, newActivities
     */
    private fun processReceivedActivitiesOnQueue(
        context: Context,
        accountId: String,
        newActivities: List<MApiTransaction>,
        pendingActivities: List<MApiTransaction>?,
        eventType: WalletEvent.ReceivedNewActivities.EventType,
        pendingChain: MBlockchain? = null,
        sdkPatch: MApiActivitiesPatch? = null,
        sdkRemoveIds: List<String>? = null,
        sdkReplacedIds: Map<String, String>? = null,
        sdkPreviousActivities: List<MApiTransaction>? = null
    ) {
        beginTransaction()
        try {
            val pendingAndNewActivities = pendingActivities.orEmpty() + newActivities

            // Apply the replacement aliases supplied by the SDK patch.
            if (sdkReplacedIds != null) {
                processReplacedStableIdsFromSdkPatch(
                    previousActivities = sdkPreviousActivities
                        ?: selectTemporaryActivitiesForReconciliation(accountId, pendingChain),
                    replacementActivities = pendingAndNewActivities + sdkPatch?.upsert.orEmpty(),
                    replacedIds = sdkReplacedIds
                )
            }

            val accountState = getOrCreateAccountState(accountId)
            val heldPendingById = accountState.pendingTransactions.associateBy { it.id }
            keepStableIdsOfReportedActivities(
                reportedActivities = pendingAndNewActivities + sdkPatch?.upsert.orEmpty()
            ) { accountState.cachedTransactions[it] ?: heldPendingById[it] }
            val replacedPendingIds = selectPendingIdsToReplace(
                current = accountState.pendingTransactionsByChain,
                key = pendingChain,
                incoming = pendingActivities,
                getId = { it.id }
            )
            if (replacedPendingIds.isNotEmpty()) {
                replacedPendingIds.forEach(accountState.cachedTransactions::remove)
                removeActivityIdsFromLists(accountState, replacedPendingIds)
            }

            // Update pending transactions cache
            replacePendingTransactions(accountId, pendingChain, pendingActivities)

            // Apply filters
            val filteredActivities = ActivityHelpers.filterIndexed(accountId, newActivities, null)

            // Update in-memory cache
            updateInMemoryCache(
                accountId,
                filteredActivities,
                sdkRemoveIds
            )

            // The SDK patch is the final source of truth. Apply every upsert (including hidden sources) after generic
            // cache ingestion so no native status or metadata rule can rewrite the authoritative projection.
            val sdkUpdatedIds = sdkPatch?.let { applyActivitiesPatch(accountId, it) }.orEmpty()

            if (replacedPendingIds.isNotEmpty()) {
                persistIdsToStorage(accountId)
                setNewestActivitiesByTokenId(accountId)
            }

            if (eventType == WalletEvent.ReceivedNewActivities.EventType.UPDATE) {
                val mintCandidates = sdkPatch?.takeIf { it.accountId == accountId }?.upsert
                    ?: pendingAndNewActivities
                applyMintedCards(accountId, mintCandidates.filter { it.shouldHide != true })
            }

            // Play notification sound for incoming transactions
            if (eventType != WalletEvent.ReceivedNewActivities.EventType.PAGINATE) {
                playIncomingTransactionSound(context, accountId, pendingAndNewActivities)
            }
            notifiedIds.addAll(pendingAndNewActivities.map { it.id })

            // Broadcast event to observers (not for pagination - handled by ActivityLoader)
            if (eventType != WalletEvent.ReceivedNewActivities.EventType.PAGINATE) {
                val updatedActivities = selectUpdatedVisibleActivities(
                    updatedIds = (filteredActivities.map { it.id } + sdkUpdatedIds).distinct(),
                    byId = accountState.cachedTransactions,
                    isVisible = ActivityHelpers::isIndexed
                )
                notifyActivityEventOnQueue(accountId, updatedActivities, eventType)
            }

            scheduleCexSwapRefreshIfNeeded()
        } finally {
            endTransaction()
        }
    }

    private fun selectTemporaryActivitiesForReconciliation(
        accountId: String,
        chain: MBlockchain?
    ): List<MApiTransaction> {
        val accountState = accountStates[accountId]
        return accountState?.localTransactions.orEmpty() +
            chain?.let { accountState?.pendingTransactionsByChain?.get(it) }.orEmpty()
    }

    private fun updateInMemoryCache(
        accountId: String,
        filteredActivities: List<MApiTransaction>,
        sdkRemoveIds: List<String>? = null
    ) {
        val accountState = accountStates[accountId]
        val accountCache = accountState?.cachedTransactions

        // Apply SDK removals without deriving additional native matches.
        if (sdkRemoveIds != null) {
            for (id in sdkRemoveIds) {
                removeAccountLocalTransaction(accountId, id)
                accountCache?.remove(id)
            }
        }

        // Update or add to cache
        if ((accountCache?.keys?.size ?: 0) > 0) {
            val newActivities = mutableMapOf<String, MApiTransaction>()
            for (activity in filteredActivities) {
                val existing = accountCache?.get(activity.id)
                val activityToCache = ActivityHelpers.preserveStatusProgress(existing, activity)
                if (existing != null) {
                    if (activityToCache.isChanged(existing)) {
                        updateCachedTransaction(accountId, activityToCache)
                    }
                } else {
                    newActivities[activity.id] = activityToCache
                }
            }
            addCachedTransactions(accountId, newActivities.values.toTypedArray())
        } else {
            // First time - create new cache
            val newCache = HashMap(filteredActivities.associateBy { it.id })
            setCachedTransactions(accountId, newCache)
        }
    }

    /** All the cached activities: a card minted while the app was closed may have come before this launch */
    private fun applyMintedCardsFromCachedActivities(accountId: String) {
        applyMintedCards(accountId, accountStates[accountId]?.cachedTransactions?.values.orEmpty())
    }

    private fun applyMintedCards(accountId: String, activities: Collection<MApiTransaction>) {
        when (val result = pendingCardMints.consume(accountId, activities)) {
            is PendingCardMints.Resolution.Minted -> ensureMainThread {
                NftStore.applyMintedMwCard(accountId, result.nft)
                NftStore.setCardMinting(accountId, false)
            }

            PendingCardMints.Resolution.MintedAndSent,
            PendingCardMints.Resolution.Refunded,
            PendingCardMints.Resolution.Expired -> ensureMainThread {
                NftStore.setCardMinting(accountId, false)
            }

            null -> Unit
        }
    }

    /**
     * Moves the NFTs of the account by its new confirmed [activities] (`planNftMoves`), and installs an incoming My
     * Wallet card. [heldActivities] are the rows the account held of them before the update.
     */
    private fun applyNftsFromActivities(
        accountId: String,
        activities: List<MApiTransaction>,
        heldActivities: Map<String, MApiTransaction>
    ) {
        val moves =
            planNftMoves(activities, heldActivities) { NftStore.getCachedNft(accountId, it) }
        if (moves.isEmpty()) return
        ensureMainThread {
            for (move in moves) {
                when (move) {
                    is NftMove.Received -> {
                        NftStore.applyIncomingMwCard(accountId, move.nft)
                        NftStore.add(accountId, move.nft)
                        if (move.isBought) NftStore.showNft(accountId, move.nft)
                    }

                    is NftMove.Sent -> {
                        NftStore.pruneOwnedMwCardAddress(accountId, move.nft.address)
                        NftStore.removeByAddress(accountId, move.nft.address)
                    }

                    is NftMove.SaleChanged -> NftStore.add(accountId, move.nft)
                }
            }
            if (moves.any { it is NftMove.Sent }) NftStore.checkCardNftOwnership(accountId)
        }
    }

    private fun playIncomingTransactionSound(
        context: Context,
        accountId: String,
        activities: List<MApiTransaction>
    ) {
        if (!isAppFocused) return
        if (accountId != AccountStore.activeAccountId) return
        if (!WGlobalStorage.getAreSoundsActive()) return
        if (WalletContextManager.delegate?.get()?.isAppUnlocked() != true) return

        val hasNewIncoming = activities.any { activity ->
            val isRecent =
                System.currentTimeMillis() / 1000 - activity.timestamp / 1000 <
                    NEW_TRANSACTION_THRESHOLD_SECONDS
            activity is MApiTransaction.Transaction &&
                !ActivityHelpers.isHiddenFromList(activity) &&
                activity.type != ApiTransactionType.APPROVAL &&
                activity.isIncoming &&
                !activity.isPending() &&
                !notifiedIds.contains(activity.id) &&
                isRecent &&
                !activity.isPoisoning(accountId) &&
                (!WGlobalStorage.getAreTinyTransfersHidden() || !activity.isTinyOrScam)
        }

        if (hasNewIncoming) {
            mainHandler.post {
                if (!isAppFocused) return@post
                AudioHelpers.play(context, AudioHelpers.Sound.IncomingTransaction)
            }
        }
    }

    private fun notifyActivityEventOnQueue(
        accountId: String,
        activities: List<MApiTransaction>,
        eventType: WalletEvent.ReceivedNewActivities.EventType
    ) {
        val walletEvent = WalletEvent.ReceivedNewActivities(
            accountId = accountId,
            newActivities = activities,
            eventType = eventType
        )
        WalletCore.notifyEvent(walletEvent)
    }

    // Cache Management ////////////////////////////////////////////////////////////////////////////
    private fun getCachedTransactions(): Map<String, Map<String, MApiTransaction>> =
        accountStates.mapValues {
            it.value.cachedTransactions
        }

    fun updateCachedTransaction(accountId: String, transaction: MApiTransaction) {
        val accountState = getOrCreateAccountState(accountId)
        val activity = ActivityHelpers.selectActivityForCache(
            accountState.cachedTransactions[transaction.id],
            transaction
        )
        accountState.cachedTransactions[transaction.id] = activity
        PoisoningCacheHelper.updatePoisoningCache(accountId, activity)
    }

    private fun addCachedTransactions(accountId: String, transactions: Array<MApiTransaction>) {
        for (transaction in transactions) {
            updateCachedTransaction(accountId, transaction)
        }
    }

    private fun setCachedTransactions(
        accountId: String,
        transactions: Map<String, MApiTransaction>
    ) {
        getOrCreateAccountState(accountId).cachedTransactions = ConcurrentHashMap(transactions)
        transactions.values.forEach {
            PoisoningCacheHelper.updatePoisoningCache(accountId, it)
        }
    }

    // Local/Pending Transaction Management ////////////////////////////////////////////////////////
    private fun updateLocalTransactions(accountId: String, transactions: List<MApiTransaction>?) {
        if (transactions != null) {
            getOrCreateAccountState(accountId).localTransactions = transactions
        } else {
            accountStates[accountId]?.localTransactions = emptyList()
        }
    }

    private fun replacePendingTransactions(
        accountId: String,
        chain: MBlockchain?,
        transactions: List<MApiTransaction>?
    ) {
        if (chain == null || transactions == null) return
        val accountState = getOrCreateAccountState(accountId)
        accountState.pendingTransactionsByChain = replacePendingBucket(
            accountState.pendingTransactionsByChain,
            chain,
            transactions.filter { it.isPending() }
        )
    }

    private fun clearPendingTransactions(accountId: String) {
        accountStates[accountId]?.pendingTransactionsByChain = emptyMap()
    }

    private fun addAccountLocalTransactions(
        accountId: String,
        localTransactions: Array<MApiTransaction>
    ) {
        val localTransactionIds = localTransactions.map { it.id }
        updateLocalTransactions(
            accountId,
            (getLocalTransactions()[accountId] ?: emptyList())
                .filter { !localTransactionIds.contains(it.id) }
                .plus(localTransactions)
        )
    }

    private fun removeAccountLocalTransaction(accountId: String, id: String) {
        updateLocalTransactions(
            accountId = accountId,
            getLocalTransactions()[accountId]?.filter { it.id != id } ?: emptyList()
        )
    }

    // Newest Activities Tracking //////////////////////////////////////////////////////////////////
    private fun updateNewestActivitiesByTokenId(
        accountId: String,
        newestActivitiesByTokenId: MutableMap<String, JSONObject>
    ) {
        val accountState = getOrCreateAccountState(accountId)
        accountState.newestActivitiesByTokenId.putAll(newestActivitiesByTokenId)
    }

    private fun setNewestActivitiesByTokenId(accountId: String) {
        WGlobalStorage.setNewestActivitiesByTokenId(
            accountId,
            accountStates[accountId]?.newestActivitiesByTokenId,
            IGlobalStorageProvider.PERSIST_NORMAL
        )
    }

    // Transaction List Retrieval //////////////////////////////////////////////////////////////////
    private fun getTransactionList(
        accountId: String,
        tokenId: String?,
        beforeId: String?
    ): List<MApiTransaction> {
        val transactionIds = getActivityIds(accountId, tokenId)

        // Apply pagination filter
        val filteredIds: List<String> = if (beforeId != null) {
            val index = transactionIds.lastIndexOf(beforeId)
            if (index != -1) {
                transactionIds.drop(index + 1)
            } else {
                return emptyList()
            }
        } else {
            transactionIds
        }

        // Apply limit and map to transactions
        val limitedIds = filteredIds.take(DEFAULT_LIMIT)
        val cachedTransactions = getCachedTransactions()[accountId]

        return limitedIds.mapNotNull { id -> cachedTransactions?.get(id) }
    }

    // Get activity IDs from in-memory cache, falling back to WGlobalStorage
    private fun getActivityIds(accountId: String, tokenId: String?): List<String> {
        val accountState = accountStates[accountId] ?: return emptyList()

        return if (tokenId == null) {
            // Main activity list - fallback to storage and cache the result
            accountState.idsMain.ifEmpty {
                val ids = WGlobalStorage.getActivityIds(accountId, null)?.toList() ?: emptyList()
                accountState.idsMain = ids
                ids
            }
        } else {
            // Per-tokenId activity list - fallback to storage and cache the result
            accountState.idsByTokenId[tokenId] ?: run {
                val ids = WGlobalStorage.getActivityIds(accountId, tokenId)?.toList() ?: emptyList()
                if (ids.isNotEmpty()) {
                    accountState.idsByTokenId[tokenId] = ids
                }
                ids
            }
        }
    }

    // Storage Transaction Helpers /////////////////////////////////////////////////////////////////

    /**
     * Begin a storage transaction.
     *
     * Prevents WGlobalStorage from syncing to disk until endTransaction() is called.
     * Used to batch multiple storage writes for better performance.
     */
    private fun beginTransaction() {
        WGlobalStorage.incDoNotSynchronize()
    }

    /**
     * End a storage transaction.
     *
     * Re-enables WGlobalStorage disk sync. All callers finish transactions on backgroundQueue.
     */
    private fun endTransaction() {
        WGlobalStorage.decDoNotSynchronize()
    }

    // CEX Swap Reconciliation /////////////////////////////////////////////////////////////////////
    // Periodically calls JS `fetchSwaps` for pending CEX swaps on the active account, then
    // applies returned status / cancellation and hides on-chain tx covered by a CEX swap's
    // hashes. All cache reads/writes run on `backgroundQueue`, matching the rest of this store;
    // `cexSwapScheduler` only posts ticks onto that queue, so no extra locking is needed.

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            is WalletEvent.AccountChanged -> backgroundQueue.execute {
                cancelCexSwapRefreshTick()
                scheduleCexSwapRefreshIfNeeded(immediate = true)
            }

            WalletEvent.AppForeground -> {
                isAppFocused = true
                backgroundQueue.execute {
                    pendingCardMints.expireOverdue()
                    cancelCexSwapRefreshTick()
                    scheduleCexSwapRefreshIfNeeded(immediate = true)
                }
            }

            WalletEvent.AppBackground -> {
                isAppFocused = false
            }

            else -> {}
        }
    }

    /**
     * Forgets the perps rows in every account once the transport is off, and shows the transfers they hid
     * (`planFuturesRemoval`). The CEX swaps the wallet holds are followed again.
     */
    fun removeTransportActivities() {
        backgroundQueue.execute {
            beginTransaction()
            try {
                for ((accountId, accountState) in accountStates) {
                    removeTransportActivitiesOnQueue(accountId, accountState)
                }
            } finally {
                endTransaction()
            }
            cancelCexSwapRefreshTick()
            scheduleCexSwapRefreshIfNeeded(immediate = true)
        }
    }

    private fun removeTransportActivitiesOnQueue(
        accountId: String,
        accountState: AccountActivityState
    ) {
        val activities = (
            accountState.cachedTransactions.values +
                accountState.localTransactions +
                accountState.pendingTransactions
            ).distinctBy { it.id }
        val patch = planFuturesRemoval(accountId, activities) ?: return

        // The token histories kept only in the storage are loaded, so that the rows leave them too
        for (tokenId in WGlobalStorage.getActivityIdsTokenIds(accountId)) {
            getActivityIds(accountId, tokenId)
        }
        getActivityIds(accountId, null)
        val updatedIds = applyActivitiesPatch(accountId, patch)
        notifyActivityEventOnQueue(
            accountId,
            selectUpdatedVisibleActivities(
                updatedIds = updatedIds,
                byId = accountState.cachedTransactions,
                isVisible = ActivityHelpers::isIndexed
            ),
            WalletEvent.ReceivedNewActivities.EventType.UPDATE
        )
    }

    /**
     * Only the transport keeps a perps row up to date, so the rows go once it is off ([removeTransportActivities]). An
     * update the SDK sent before it switched can still bring one after that, and it goes as they did.
     */
    private fun removeFuturesActivitiesIfTransportOff(
        accountId: String,
        incoming: List<MApiTransaction>
    ) {
        if (ConfigStore.isTransportEnabled || incoming.none { it is MApiTransaction.Perps }) return
        val accountState = accountStates[accountId] ?: return
        beginTransaction()
        try {
            removeTransportActivitiesOnQueue(accountId, accountState)
        } finally {
            endTransaction()
        }
    }

    private fun cancelCexSwapRefreshTick() {
        if (!hasPendingCexSwapTick) return
        mainHandler.removeCallbacks(cexSwapRefreshTick)
        hasPendingCexSwapTick = false
    }

    /**
     * Schedule the next CEX-swap refresh tick if the active account still has pending
     * CEX swaps. Idempotent — safe to call repeatedly. Must run on `backgroundQueue`.
     * @param immediate when true, fires the next tick with no delay (e.g. on
     *   account-switch / app-foreground) instead of waiting for the regular interval.
     */
    private fun scheduleCexSwapRefreshIfNeeded(immediate: Boolean = false) {
        if (hasPendingCexSwapTick) return
        // The backend transport follows the swaps itself and pushes every change of their rows
        if (ConfigStore.isTransportEnabled) return

        val accountId = AccountStore.activeAccountId
        if (accountId == null || pendingCexSwapIds(accountId).isEmpty()) return

        val delay = when {
            immediate -> 0L
            isAppFocused -> CEX_SWAP_REFRESH_INTERVAL_MS
            else -> CEX_SWAP_REFRESH_INTERVAL_NOT_FOCUSED_MS
        }

        hasPendingCexSwapTick = true
        mainHandler.postDelayed(cexSwapRefreshTick, delay)
    }

    private fun onCexSwapRefreshTick() {
        hasPendingCexSwapTick = false
        refreshPendingCexSwaps()
        // `refreshPendingCexSwaps/applyCexSwapRefresh` will reschedule when its work completes;
        // if there's no fetch in-flight (no pending ids) the chain ends here.
    }

    /** Snapshot pending ids on backgroundQueue, then fire fetchSwaps; apply result on backgroundQueue. */
    private fun refreshPendingCexSwaps() {
        if (ConfigStore.isTransportEnabled) return
        val accountId = AccountStore.activeAccountId ?: return
        val pendingCexSwaps = pendingCexSwapActivities(accountId)
        val items = pendingCexSwapIds(accountId)
            .map { MApiFetchSwapItem(id = it, chain = MBlockchain.ton) }
        if (items.isEmpty()) return
        val existingActivities = selectCexSwapRefreshContextActivities(accountId, pendingCexSwaps)

        mainHandler.post {
            WalletCore.call(
                ApiMethod.Swap.FetchSwaps(
                    accountId,
                    items,
                    existingActivities
                )
            ) { result, err ->
                if (err != null || result == null) {
                    Logger.e(Logger.LogTag.ACTIVITY_STORE, "refreshPendingCexSwaps: $err")
                    // Retry at the next regular interval.
                    backgroundQueue.execute { scheduleCexSwapRefreshIfNeeded() }
                    return@call
                }
                backgroundQueue.execute { applyCexSwapRefresh(accountId, result) }
            }
        }
    }

    private fun selectCexSwapRefreshContextActivities(
        accountId: String,
        pendingCexSwaps: List<MApiTransaction>,
        priorityActivities: List<MApiTransaction> = emptyList()
    ): List<MApiTransaction> {
        val accountState = accountStates[accountId]
        val cachedActivities = accountState?.cachedTransactions?.values.orEmpty()
        val cexProjectionActivities =
            cachedActivities.filter { it.extra?.reconciliation?.reason == "cex-swap" } +
                ActivityHelpers.selectFuturesReconciliationActivities(cachedActivities)
        // The swap of a Futures deposit says nothing without the transfer it is matched to
        val pendingDeposits = cachedActivities.filter { it.extra?.perpsDeposit?.isPending == true }
        val recentActivities = buildList {
            accountState?.idsMain?.forEach { id -> accountState.cachedTransactions[id]?.let(::add) }
            accountState?.idsByTokenId?.values?.forEach { ids ->
                ids.forEach { id -> accountState.cachedTransactions[id]?.let(::add) }
            }
        }

        // The SDK receives the incoming rows on their own. Here it needs the version the store holds under the same
        // id: that one knows the chain legs a settled swap summary hides, and the incoming copy may not.
        val storedOrIncomingActivities = priorityActivities.map { activity ->
            accountState?.cachedTransactions?.get(activity.id) ?: activity
        }

        // Active CEX/local/pending rows must survive a large incoming batch: the SDK needs them to decide whether to
        // force-refresh and to project matching raw rows. Recent main/token-history rows remain as bounded fallback.
        return selectBoundedCexRefreshContext(
            activeCexActivities = pendingCexSwaps + pendingDeposits,
            cexProjectionActivities = cexProjectionActivities,
            localActivities = accountState?.localTransactions.orEmpty(),
            pendingActivities = accountState?.pendingTransactions.orEmpty(),
            incomingActivities = storedOrIncomingActivities,
            recentActivities = recentActivities,
            limit = CEX_SWAP_REFRESH_CONTEXT_LIMIT
        ) { it.id }
    }

    private fun applyCexSwapRefresh(accountId: String, result: MApiFetchSwapsResult) {
        val patch = result.patch
        if (patch == null) {
            Logger.e(
                Logger.LogTag.ACTIVITY_STORE,
                "fetchSwaps returned no SDK reconciliation patch"
            )
            scheduleCexSwapRefreshIfNeeded()
            return
        }

        val updatedIds = applyActivitiesPatch(accountId, patch)
        if (updatedIds.isNotEmpty()) {
            val accountState = accountStates[accountId] ?: return
            val updatedActivities = selectUpdatedVisibleActivities(
                updatedIds = updatedIds,
                byId = accountState.cachedTransactions,
                isVisible = ActivityHelpers::isIndexed
            )
            WalletCore.notifyEvent(
                WalletEvent.ReceivedNewActivities(
                    accountId = accountId,
                    newActivities = updatedActivities,
                    eventType = WalletEvent.ReceivedNewActivities.EventType.UPDATE
                )
            )
        }

        // Continue the refresh cycle if any pending CEX swaps remain.
        scheduleCexSwapRefreshIfNeeded()
    }

    private fun applyActivitiesPatch(accountId: String, patch: MApiActivitiesPatch): List<String> {
        val accountState = getOrCreateAccountState(accountId)
        val byId = accountState.cachedTransactions
        var changed = false
        val updatedIds = mutableListOf<String>()

        val presentationAliasChangedIds = mutableListOf<String>()
        for (activity in patch.upsert) {
            val existing = byId[activity.id]
            val nextStableId = activity.replacedStableId
                ?: existing?.takeIf {
                    it.id == activity.id && it.kind == activity.kind
                }?.replacedStableId
            if (existing?.replacedStableId !=
                nextStableId
            ) {
                presentationAliasChangedIds.add(activity.id)
            }
            activity.replacedStableId = nextStableId
        }
        val changedById = (
            applyAuthoritativePatchById(byId, patch.removeIds, patch.upsert) { it.id } +
                presentationAliasChangedIds
            ).distinct()
        if (changedById.isNotEmpty()) {
            changed = true
            updatedIds.addAll(changedById)
        }
        if (patch.removeIds.isNotEmpty()) {
            val removeIds = patch.removeIds.toSet()
            changed = removeActivityIdsFromLists(accountState, removeIds) || changed
        }
        if (patch.upsert.isNotEmpty()) {
            val upsertById = patch.upsert.associateBy { it.id }
            accountState.localTransactions =
                accountState.localTransactions.map { upsertById[it.id] ?: it }
            accountState.pendingTransactionsByChain = applyPatchToPendingBuckets(
                current = accountState.pendingTransactionsByChain,
                removeIds = emptySet(),
                upsert = patch.upsert,
                getId = { it.id },
                isPending = { it.isPending() }
            )
        }
        val visibleUpserts = mutableListOf<MApiTransaction>()
        val hiddenUpsertIds = mutableSetOf<String>()
        for (activity in patch.upsert) {
            // SDK patch upserts are authoritative. Native status/metadata rules must not rewrite them.
            PoisoningCacheHelper.updatePoisoningCache(accountId, activity)
            if (ActivityHelpers.isIndexed(activity)) {
                visibleUpserts.add(activity)
            } else {
                hiddenUpsertIds.add(activity.id)
            }
        }
        if (hiddenUpsertIds.isNotEmpty()) {
            changed = removeActivityIdsFromLists(accountState, hiddenUpsertIds) || changed
        }
        if (visibleUpserts.isNotEmpty()) {
            changed = indexVisibleActivitiesFromSdkPatch(
                accountId,
                accountState,
                visibleUpserts
            ) || changed
        }

        if (changed) {
            persistIdsToStorage(accountId)
            setNewestActivitiesByTokenId(accountId)
        }

        return updatedIds.distinct()
    }

    private fun indexVisibleActivitiesFromSdkPatch(
        accountId: String,
        accountState: AccountActivityState,
        activities: List<MApiTransaction>
    ): Boolean {
        var changed = false
        val entries = selectAccountHistoryEntries(accountId, activities)
        val nextMainIds = ActivityHelpers.mergeSortedActivityIds(
            newIds = entries.main.map { it.id },
            existingIds = accountState.idsMain,
            byId = accountState.cachedTransactions,
            fallback = activities
        )
        if (nextMainIds != accountState.idsMain) {
            accountState.idsMain = nextMainIds
            changed = true
        }

        val newestActivitiesByTokenId = mutableMapOf<String, JSONObject>()
        for ((tokenId, tokenIdActivities) in entries.byTokenId) {
            val nextTokenIdIds = ActivityHelpers.mergeSortedActivityIds(
                newIds = tokenIdActivities.map { it.id },
                existingIds = getActivityIds(accountId, tokenId),
                byId = accountState.cachedTransactions,
                fallback = tokenIdActivities
            )
            if (nextTokenIdIds != accountState.idsByTokenId[tokenId]) {
                accountState.idsByTokenId[tokenId] = nextTokenIdIds
                changed = true
            }
            tokenIdActivities.firstOrNull(::isSuitableToGetTimestamp)?.toDictionary()?.let {
                newestActivitiesByTokenId[tokenId] = it
            }
        }
        if (newestActivitiesByTokenId.isNotEmpty()) {
            updateNewestActivitiesByTokenId(accountId, newestActivitiesByTokenId)
        }

        return changed
    }

    private fun removeActivityIdsFromLists(
        accountState: AccountActivityState,
        deleteIds: Set<String>
    ): Boolean {
        var changed = false
        val affectedTokenIds = mutableSetOf<String>()
        val nextMainIds = accountState.idsMain.filterNot { deleteIds.contains(it) }
        if (nextMainIds != accountState.idsMain) {
            accountState.idsMain = nextMainIds
            changed = true
        }

        for ((tokenId, ids) in accountState.idsByTokenId.toMap()) {
            val nextIds = ids.filterNot { deleteIds.contains(it) }
            if (nextIds != ids) {
                accountState.idsByTokenId[tokenId] = nextIds
                affectedTokenIds.add(tokenId)
                changed = true
            }
        }

        for (tokenId in affectedTokenIds) {
            val newestActivity = accountState.idsByTokenId[tokenId]
                ?.asSequence()
                ?.mapNotNull(accountState.cachedTransactions::get)
                ?.firstOrNull(::isSuitableToGetTimestamp)
            if (newestActivity == null) {
                accountState.newestActivitiesByTokenId.remove(tokenId)
            } else {
                accountState.newestActivitiesByTokenId[tokenId] = newestActivity.toDictionary()
            }
        }

        val nextLocalTransactions =
            accountState.localTransactions.filterNot { deleteIds.contains(it.id) }
        if (nextLocalTransactions != accountState.localTransactions) {
            accountState.localTransactions = nextLocalTransactions
            changed = true
        }
        val nextPendingTransactionsByChain = applyPatchToPendingBuckets(
            current = accountState.pendingTransactionsByChain,
            removeIds = deleteIds,
            upsert = emptyList(),
            getId = { it.id },
            isPending = { it.isPending() }
        )
        if (nextPendingTransactionsByChain != accountState.pendingTransactionsByChain) {
            accountState.pendingTransactionsByChain = nextPendingTransactionsByChain
            changed = true
        }
        return changed
    }

    private fun groupActivitiesByTokenId(
        activities: List<MApiTransaction>
    ): Map<String, List<MApiTransaction>> {
        val byTokenId = linkedMapOf<String, MutableList<MApiTransaction>>()
        for (activity in activities) {
            for (tokenId in ActivityHelpers.getActivityTokenIds(activity)) {
                byTokenId.getOrPut(tokenId) { mutableListOf() }.add(activity)
            }
        }
        return byTokenId
    }

    private fun pendingCexSwapIds(accountId: String): List<String> {
        val byId = accountStates[accountId]?.cachedTransactions ?: return emptyList()
        return ActivityHelpers.polledBackendSwapIds(byId.values)
    }

    private fun pendingCexSwapActivities(accountId: String): List<MApiTransaction> {
        val byId = accountStates[accountId]?.cachedTransactions ?: return emptyList()
        return byId.values.filter { ActivityHelpers.isPolledPendingSwap(it) }
    }
}
