package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiSwapStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionStatus
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import java.math.BigInteger
import org.junit.Assert.assertEquals
import org.junit.Test

class AccountSnapshotTest {
    @Test
    fun forgetsThePendingActivitiesThePageLacks() {
        val plan = planAccountSnapshot(
            held = held(
                transaction("pending-stale", ApiTransactionStatus.PENDING_TRUSTED),
                transaction("pending-kept", ApiTransactionStatus.PENDING),
                transaction("sent::local", ApiTransactionStatus.PENDING),
                transaction("settled")
            ),
            heldMainIds = listOf("pending-stale", "pending-kept", "settled"),
            page = listOf(
                transaction("pending-kept", ApiTransactionStatus.PENDING),
                transaction("settled")
            ),
            hasMore = true
        )

        assertEquals(AccountSnapshotPlan(setOf("pending-stale"), false, emptyList()), plan)
    }

    @Test
    fun forgetsTheHistoryThePageDoesNotReach() {
        val heldActivities = held(
            transaction("old-1"),
            transaction("old-2"),
            transaction("sent::local", ApiTransactionStatus.PENDING),
            swap("old-swap::backend-swap", ApiSwapStatus.PENDING_TRUSTED),
            swap("shared-swap::backend-swap", ApiSwapStatus.COMPLETED)
        )
        val heldMainIds =
            listOf("shared-swap::backend-swap", "old-swap::backend-swap", "old-1", "old-2")
        // A row of the backend the two share tells nothing: its place in the history is not the chain's
        val page = listOf(
            transaction("new-1"),
            swap("shared-swap::backend-swap", ApiSwapStatus.COMPLETED)
        )

        assertEquals(
            AccountSnapshotPlan(
                setOf("old-1", "old-2", "old-swap::backend-swap"),
                true,
                emptyList()
            ),
            planAccountSnapshot(heldActivities, heldMainIds, page, hasMore = true)
        )
        // A page that is the whole history leaves no gap
        assertEquals(
            AccountSnapshotPlan(emptySet(), false, listOf("old-swap::backend-swap")),
            planAccountSnapshot(heldActivities, heldMainIds, page, hasMore = false)
        )
    }

    @Test
    fun namesThePendingRowsOfTheBackendHeldBeyondThePage() {
        val plan = planAccountSnapshot(
            held = held(
                transaction("shared"),
                transaction("old"),
                swap("swap-pending::backend-swap", ApiSwapStatus.PENDING_TRUSTED),
                swap("swap-settled::backend-swap", ApiSwapStatus.COMPLETED),
                perps("perps-pending::backend-perps", "pendingTrusted"),
                perps("perps-settled::backend-perps", "completed"),
                perps("perps-in-page::backend-perps", "pendingTrusted")
            ),
            heldMainIds = listOf("shared", "old"),
            page = listOf(
                transaction("new"),
                perps("perps-in-page::backend-perps", "completed"),
                transaction("shared")
            ),
            hasMore = true
        )

        assertEquals(emptySet<String>(), plan.removedIds)
        assertEquals(false, plan.isHistoryDropped)
        assertEquals(
            setOf("swap-pending::backend-swap", "perps-pending::backend-perps"),
            plan.heldIds.toSet()
        )
    }

    @Test
    fun namesTheLocalSwapAndPerpsRowsThatOnlyTheirBackendRowsReplace() {
        val plan = planAccountSnapshot(
            held = held(
                transaction("shared"),
                swap("swap-sent::local", ApiSwapStatus.PENDING_TRUSTED),
                perps("withdrawal::local", "pending"),
                perps("deposit-done::local", "completed"),
                transaction("sent::local", ApiTransactionStatus.PENDING)
            ),
            heldMainIds = listOf("shared"),
            page = listOf(transaction("shared")),
            hasMore = true
        )

        assertEquals(emptySet<String>(), plan.removedIds)
        assertEquals(setOf("swap-sent::local", "withdrawal::local"), plan.heldIds.toSet())
    }

    @Test
    fun forgetsTheHistoryThatHoldsMorePendingRowsThanOneRequestNames() {
        val swapIds = (1..101).map { "swap-$it::backend-swap" }
        val plan = planAccountSnapshot(
            held = held(
                transaction("shared"),
                *swapIds.map { swap(it, ApiSwapStatus.PENDING_TRUSTED) }.toTypedArray()
            ),
            heldMainIds = listOf("shared") + swapIds,
            page = listOf(transaction("shared")),
            hasMore = true
        )

        assertEquals(AccountSnapshotPlan(swapIds.toSet(), true, emptyList()), plan)
    }

    @Test
    fun indexesThePendingRowsOfThePageAsTheAccountHoldsThem() {
        val pending = transaction("pending", ApiTransactionStatus.PENDING)
        val settled = transaction("settled")
        // The page still shows pending a row the account has seen settle
        val page = listOf(pending, transaction("settled", ApiTransactionStatus.PENDING))

        assertEquals(
            mapOf(MBlockchain.ton to listOf(pending)),
            groupSnapshotPendingByChain(page, held(pending, settled))
        )
    }

    @Test
    fun leavesThePendingRowsAndTheHistoryOfTheChainsThePageDoesNotCover() {
        // The wallet reads the EVM chains of a testnet account itself, and the page is that of its other chains
        val tonOld = transaction("ton-old", timestamp = 1)
        val heldActivities = held(
            transaction("ton-pending", ApiTransactionStatus.PENDING),
            tonOld,
            transaction("evm-pending", ApiTransactionStatus.PENDING, "ethereum:native"),
            transaction("evm-old", tokenId = "ethereum:native", timestamp = 2)
        )
        val heldMainIds = listOf("ton-pending", "evm-pending", "evm-old", "ton-old")
        val page = listOf(transaction("ton-new", timestamp = 3))
        val pageChains = setOf(MBlockchain.ton)

        assertEquals(
            AccountSnapshotPlan(setOf("ton-pending"), false, emptyList()),
            planAccountSnapshot(heldActivities, heldMainIds, page + tonOld, true, pageChains)
        )
        // A page that does not reach the history held forgets that of its chains alone
        assertEquals(
            AccountSnapshotPlan(setOf("ton-pending", "ton-old"), true, emptyList()),
            planAccountSnapshot(heldActivities, heldMainIds, page, true, pageChains)
        )
    }

    @Test
    fun takesASwapThatTouchesAChainOfThePageAsARowOfThatChain() {
        // An EVM to TON swap is a row of the TON page, although it starts on the EVM chain
        val pendingSwap =
            swap("0xswap-pending", ApiSwapStatus.PENDING, "ethereum:native", "ton:native", 3)
        val oldSwap =
            swap("0xswap-old", ApiSwapStatus.COMPLETED, "ethereum:native", "ton:native", 1)
        val heldActivities = held(
            pendingSwap,
            oldSwap,
            transaction("evm-old", tokenId = "ethereum:native", timestamp = 2)
        )
        val heldMainIds = listOf("0xswap-pending", "evm-old", "0xswap-old")
        val page = listOf(transaction("ton-new", timestamp = 4))
        val pageChains = setOf(MBlockchain.ton)

        assertEquals(
            AccountSnapshotPlan(setOf("0xswap-pending"), false, emptyList()),
            planAccountSnapshot(heldActivities, heldMainIds, page + oldSwap, true, pageChains)
        )
        assertEquals(
            AccountSnapshotPlan(setOf("0xswap-pending", "0xswap-old"), true, emptyList()),
            planAccountSnapshot(heldActivities, heldMainIds, page, true, pageChains)
        )
    }

    @Test
    fun keepsThePendingRowsOfAnotherChainBesideAPageRowListedUnderThatChain() {
        // The pending list of a swap is that of the chain it starts on, which the page does not cover
        val evmPending = transaction("evm-pending", ApiTransactionStatus.PENDING, "ethereum:native")
        val pageSwap = swap("0xswap", ApiSwapStatus.PENDING, "ethereum:native", "ton:native")

        assertEquals(
            mapOf(MBlockchain.ethereum to listOf(evmPending, pageSwap)),
            groupSnapshotPendingByChain(
                listOf(pageSwap),
                held(pageSwap),
                mapOf(MBlockchain.ethereum to listOf(evmPending)),
                setOf(MBlockchain.ton)
            )
        )
    }

    @Test
    fun indexesThePendingRowsOfThePageAsThoseOfItsChainsAlone() {
        val tonPending = transaction("ton-pending", ApiTransactionStatus.PENDING)
        val evmPending = transaction("evm-pending", ApiTransactionStatus.PENDING, "ethereum:native")
        val heldPendingByChain = mapOf(
            MBlockchain.ton to
                listOf(transaction("ton-settled-meanwhile", ApiTransactionStatus.PENDING)),
            MBlockchain.ethereum to listOf(evmPending)
        )

        assertEquals(
            mapOf(
                MBlockchain.ethereum to listOf(evmPending),
                MBlockchain.ton to listOf(tonPending)
            ),
            groupSnapshotPendingByChain(
                listOf(tonPending),
                held(tonPending),
                heldPendingByChain,
                setOf(MBlockchain.ton)
            )
        )
    }

    @Test
    fun mergesThePageOfSomeChainsAsTheFirstPageOfThoseChains() {
        val byId = held(
            transaction("ton-new", timestamp = 4),
            transaction("evm-new", tokenId = "ethereum:native", timestamp = 3),
            transaction("ton-old", timestamp = 2),
            transaction("evm-old", tokenId = "ethereum:native", timestamp = 1)
        )
        val evmIds = listOf("evm-new", "evm-old")

        // A page with more beyond it bounds the history at its end until the pages that follow reach as far
        assertEquals(
            SnapshotMainHistory(listOf("ton-new", "evm-new", "ton-old"), false),
            mergeSnapshotMainHistory(
                listOf("ton-new", "ton-old"),
                evmIds,
                byId,
                true,
                isPageOfSomeChains = true,
                isHistoryDropped = true
            )
        )
        // The whole history of its chains ends that of no other chain
        assertEquals(
            SnapshotMainHistory(listOf("ton-new", "evm-new", "ton-old", "evm-old"), false),
            mergeSnapshotMainHistory(
                listOf("ton-new", "ton-old"),
                evmIds,
                byId,
                false,
                isPageOfSomeChains = true,
                isHistoryDropped = false
            )
        )
        assertEquals(
            SnapshotMainHistory(listOf("ton-new", "evm-new", "ton-old", "evm-old"), true),
            mergeSnapshotMainHistory(
                listOf("ton-new", "ton-old"),
                evmIds,
                byId,
                false,
                isPageOfSomeChains = false,
                isHistoryDropped = false
            )
        )
    }

    @Test
    fun keepsTheHistoryHeldBeyondAPageOfSomeChainsThatReachesIt() {
        // Solana failed in the snapshot, whose page is that of TON: the rows of both held below the page stay
        val byId = held(
            transaction("ton-3", timestamp = 5),
            transaction("ton-2", timestamp = 4),
            transaction("sol-1", tokenId = "solana:native", timestamp = 3),
            transaction("ton-1", timestamp = 2),
            transaction("sol-0", tokenId = "solana:native", timestamp = 1)
        )

        assertEquals(
            SnapshotMainHistory(listOf("ton-3", "ton-2", "sol-1", "ton-1", "sol-0"), null),
            mergeSnapshotMainHistory(
                listOf("ton-3", "ton-2"),
                listOf("ton-2", "sol-1", "ton-1", "sol-0"),
                byId,
                true,
                isPageOfSomeChains = true,
                isHistoryDropped = false
            )
        )
    }

    @Test
    fun keepsWhereTheHistoryHeldEndsWhenThePageReachesIt() {
        val byId = held(
            transaction("new", timestamp = 3),
            transaction("old-2", timestamp = 2),
            transaction("old-1", timestamp = 1)
        )

        assertEquals(
            SnapshotMainHistory(listOf("new", "old-2", "old-1"), null),
            mergeSnapshotMainHistory(
                listOf("new", "old-2"),
                listOf("old-2", "old-1"),
                byId,
                true,
                isPageOfSomeChains = false,
                isHistoryDropped = false
            )
        )
        // The history beyond a page that does not reach it is read again
        assertEquals(
            SnapshotMainHistory(listOf("new", "old-2"), false),
            mergeSnapshotMainHistory(
                listOf("new", "old-2"),
                emptyList(),
                byId,
                true,
                isPageOfSomeChains = false,
                isHistoryDropped = true
            )
        )
    }

    @Test
    fun givesTheRowsNewToAHistoryLoadedBeforeWhatNewActivitiesGet() {
        val page = listOf(
            transaction("new"),
            transaction("settled-meanwhile"),
            transaction("held")
        )
        val heldActivities = held(
            transaction("settled-meanwhile", ApiTransactionStatus.PENDING),
            transaction("held")
        )

        val effects = planSnapshotEffects(
            page,
            heldActivities,
            hadHistory = true,
            isHistoryDropped = false
        )

        assertEquals(listOf("new", "settled-meanwhile"), effects.newActivities.map { it.id })
        assertEquals(true, effects.isListKept)
    }

    @Test
    fun givesAFirstLoadNoneOfWhatNewActivitiesGetAndListsTheHistoryAnew() {
        val page = listOf(transaction("new"))

        val firstLoad = planSnapshotEffects(
            page,
            emptyMap(),
            hadHistory = false,
            isHistoryDropped = false
        )
        assertEquals(emptyList<MApiTransaction>(), firstLoad.newActivities)
        assertEquals(false, firstLoad.isListKept)

        // The lists drop what they show of a history the page forgets
        val gap = planSnapshotEffects(page, emptyMap(), hadHistory = true, isHistoryDropped = true)
        assertEquals(listOf("new"), gap.newActivities.map { it.id })
        assertEquals(false, gap.isListKept)
    }

    private fun held(vararg activities: MApiTransaction) = activities.associateBy { it.id }

    private fun transaction(
        id: String,
        status: ApiTransactionStatus = ApiTransactionStatus.COMPLETED,
        tokenId: String = "ton:native",
        timestamp: Long = 1
    ) = MApiTransaction.Transaction(
        id = id,
        externalMsgHashNorm = null,
        timestamp = timestamp,
        amount = BigInteger.ONE,
        fromAddress = "from",
        toAddress = "to",
        fee = BigInteger.ZERO,
        tokenId = tokenId,
        isIncoming = false,
        normalizedAddress = "to",
        status = status
    )

    private fun swap(
        id: String,
        status: ApiSwapStatus,
        from: String = "ton:native",
        to: String = "tron:native",
        timestamp: Long = 1
    ) = MApiTransaction.Swap(
        id = id,
        externalMsgHashNorm = null,
        timestamp = timestamp,
        from = from,
        fromAmount = 1.0,
        to = to,
        toAmount = 1.0,
        status = status
    )

    private fun perps(id: String, status: String) = MApiTransaction.Perps(
        id = id,
        timestamp = 1,
        status = status,
        tokenId = "arbitrum:native",
        amount = "1",
        direction = "deposit",
        stage = "pending"
    )
}
