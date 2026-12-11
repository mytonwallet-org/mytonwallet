package io.mywallet.app_air.walletcore.stores

import com.squareup.moshi.JsonAdapter
import com.squareup.moshi.Types
import io.mywallet.app_air.walletbasecontext.utils.MHistoryTimePeriod
import io.mywallet.app_air.walletcontext.cacheStorage.WCacheStorage
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.MApiPerpsAssetContext
import io.mywallet.app_air.walletcore.moshi.MApiPerpsCatalogue
import io.mywallet.app_air.walletcore.moshi.MApiPerpsFill
import io.mywallet.app_air.walletcore.moshi.MApiPerpsListedAsset
import io.mywallet.app_air.walletcore.moshi.MApiPerpsLivePrice
import io.mywallet.app_air.walletcore.moshi.MApiPerpsMarketSection
import io.mywallet.app_air.walletcore.moshi.MApiPerpsOnboarding
import io.mywallet.app_air.walletcore.moshi.MApiPerpsOperation
import io.mywallet.app_air.walletcore.moshi.MApiPerpsSnapshot
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.moshi.PERPS_BRIDGE_COMPLETED
import io.mywallet.app_air.walletcore.moshi.PERPS_BRIDGE_UNAVAILABLE
import io.mywallet.app_air.walletcore.moshi.PERPS_BRIDGE_UNTRACKED
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_COMPLETED
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_PARTIAL
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_RUNNING
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_CLOSE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_REDUCE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_WITHDRAW
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import java.util.WeakHashMap
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch

/**
 * Perps markets and the active account's positions, fills and reviewed orders, shown from the cache
 * while they refresh. Loads when an account becomes active or the bridge connects, and again when
 * perps screens appear.
 */
object PerpsStore : IStore, WalletCore.EventObserver {
    private var isAssetsCacheRead = false
    private val snapshotsByAccountId = mutableMapOf<String, MApiPerpsSnapshot>()
    private val fillsByAccountId = mutableMapOf<String, List<MApiPerpsFill>>()
    private val operationsByAccountId = mutableMapOf<String, List<MApiPerpsOperation>>()
    private val reconciledAccountIds = mutableSetOf<String>()
    private val reconcilingOperationIds = mutableSetOf<String>()
    private val executingOperationIds = mutableSetOf<String>()

    // saveOperation drops settled orders
    private val settledOperations = mutableMapOf<String, MApiPerpsOperation>()
    private val dismissedOperationIds = mutableSetOf<String>()
    private val checkingBridgeOperationIds = mutableSetOf<String>()

    private var _assetsByCoin: Map<String, MApiPerpsListedAsset> = emptyMap()
    private var _assetsById: Map<String, MApiPerpsListedAsset> = emptyMap()

    val assetsByCoin: Map<String, MApiPerpsListedAsset>
        get() {
            readAssetsCacheIfNeeded()
            return _assetsByCoin
        }

    val assetsById: Map<String, MApiPerpsListedAsset>
        get() {
            readAssetsCacheIfNeeded()
            return _assetsById
        }

    /** Backend Futures groups; `null` when the backend predates them. */
    val marketSections: List<MApiPerpsMarketSection>?
        get() {
            readAssetsCacheIfNeeded()
            return _marketSections
        }
    private var _marketSections: List<MApiPerpsMarketSection>? = null

    /** `null` when the backend predates it. */
    val onboarding: MApiPerpsOnboarding?
        get() {
            readAssetsCacheIfNeeded()
            return _onboarding
        }
    private var _onboarding: MApiPerpsOnboarding? = null

    private val hasActivityHistoryByAccountId = mutableMapOf<String, Boolean>()

    // Completed trades the activity may not list yet
    private val tradedAccountIds = mutableSetOf<String>()

    private var snapshotRequest: CompletableDeferred<MApiPerpsSnapshot?>? = null
        set(value) {
            val previous = field
            field = value
            previous?.complete(null)
        }
    private var snapshotRequestAccountId: String? = null
    private var isSnapshotReloadQueued = false
    private var marketRequest: ApiMethod.Perps.GetMarketSnapshot? = null
    private val snapshotErrorsByAccountId = mutableMapOf<String, String>()
    private var fillsRequest: ApiMethod.Perps.GetActivityHistory? = null
    private val failedFillsAccountIds = mutableSetOf<String>()
    private var fillsRequestAccountId: String? = null
    private var isFillsReloadQueued = false
    private val fillsCursorsByAccountId = mutableMapOf<String, String>()
    private val pagedFillsAccountIds = mutableSetOf<String>()
    private val moreFillsRequests = mutableMapOf<String, ApiMethod.Perps.GetActivityHistory>()

    private val executionScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val cacheScope =
        CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
    private var catalogueWriteJob: Job? = null

    /** Language and fetch time of the persisted catalogue. */
    private var savedCatalogueVersion: Pair<String, Long>? = null

    private val catalogueAdapter: JsonAdapter<MApiPerpsCatalogue> by lazy {
        WalletCore.moshi.adapter(MApiPerpsCatalogue::class.java)
    }
    private val snapshotAdapter: JsonAdapter<MApiPerpsSnapshot> by lazy {
        WalletCore.moshi.adapter(MApiPerpsSnapshot::class.java)
    }
    private val fillsAdapter: JsonAdapter<List<MApiPerpsFill>> by lazy {
        WalletCore.moshi.adapter(
            Types.newParameterizedType(List::class.java, MApiPerpsFill::class.java)
        )
    }
    private val operationsAdapter: JsonAdapter<List<MApiPerpsOperation>> by lazy {
        WalletCore.moshi.adapter(
            Types.newParameterizedType(List::class.java, MApiPerpsOperation::class.java)
        )
    }

    /** A bridge rebuild drops observers, and a new window sends no foreground event. */
    fun onBridgeReady() {
        WalletCore.unregisterObserver(this)
        WalletCore.registerObserver(this)
        isAppActive = true
        updateWatchLoop()
        // A new SDK streams nothing until asked again, also after a start that failed with the old one
        if (isStreamingPrices) startPriceStream() else updatePriceStream()
    }

    /** Hyperliquid account address of a mainnet account; perps share the Arbitrum EVM key. */
    fun perpsAddress(account: MAccount?): String? =
        account?.takeIf { it.isMainnet }?.addressByChain?.get(MBlockchain.arbitrum.name)

    fun supportsTradeForms(account: MAccount?): Boolean =
        ConfigStore.isFuturesEnabled && account?.accountType == MAccount.AccountType.MNEMONIC &&
            perpsAddress(account) != null

    fun canTrade(account: MAccount?): Boolean = supportsTradeForms(account) &&
        snapshotFor(account?.accountId)?.tradingAvailability?.isAvailable != false

    /** Positions and totals of the account; its catalogue lives in [assetsById]. */
    fun snapshotFor(accountId: String?): MApiPerpsSnapshot? {
        accountId ?: return null
        snapshotsByAccountId[accountId]?.let { return it }
        return readCache(WCacheStorage.getPerpsPositions(accountId), snapshotAdapter) {
            WCacheStorage.setPerpsPositions(accountId, null)
        }?.also { snapshotsByAccountId[accountId] = it }
    }

    /** Older than a minute, as on iOS. */
    fun isSnapshotStale(accountId: String?): Boolean {
        val snapshot = snapshotFor(accountId) ?: return false
        return snapshot.unavailableDexs.isNotEmpty() ||
            System.currentTimeMillis() - snapshot.timestamp >= SNAPSHOT_MAX_AGE_MS
    }

    /** A balance withdrawal is not a trade. */
    fun isNewToFutures(accountId: String?): Boolean {
        accountId ?: return false
        val snapshot = snapshotFor(accountId) ?: return false
        return snapshot.unavailableDexs.isEmpty() &&
            snapshot.openPositions.isEmpty() &&
            hasActivityHistoryByAccountId[accountId] == false &&
            accountId !in tradedAccountIds &&
            pendingOperation(accountId) == null &&
            operationsFor(accountId).none {
                it.kind != PERPS_QUOTE_WITHDRAW &&
                    (it.state == PERPS_OPERATION_COMPLETED || it.state == PERPS_OPERATION_PARTIAL)
            }
    }

    fun isLoadingFills(accountId: String?): Boolean {
        accountId ?: return false
        if (fillsFor(accountId) != null || accountId in failedFillsAccountIds) return false
        return perpsAddress(AccountStore.accountById(accountId)) != null
    }

    /** Positions of the account are not known yet, and its last request has not failed. */
    fun isLoadingPositions(accountId: String?): Boolean {
        accountId ?: return false
        if (snapshotFor(accountId) != null || accountId in snapshotErrorsByAccountId) return false
        return perpsAddress(AccountStore.accountById(accountId)) != null
    }

    /** A localization key. */
    fun snapshotError(accountId: String?): String? = snapshotErrorsByAccountId[accountId]

    /** Newest first. */
    fun fillsFor(accountId: String?): List<MApiPerpsFill>? {
        accountId ?: return null
        fillsByAccountId[accountId]?.let { return it }
        return readCache(WCacheStorage.getPerpsActivities(accountId), fillsAdapter) {
            WCacheStorage.setPerpsActivities(accountId, null)
        }?.also { fillsByAccountId[accountId] = it }
    }

    /**
     * The trade of a perps row of the wallet feed, for the receipt that shows a trade of the Futures history. The
     * fill the history has loaded is taken when there is one, as it carries what the venue reported. Until then the
     * row tells what the journal knows: the market, the side, the leverage and the transfer to or from the wallet.
     * What only the venue reports (the price, the size, the P&L) stays empty until the history brings the trade itself.
     *
     * A leverage change is no trade of the history, and a bare transfer belongs to no market, so they have none.
     */
    fun fillOf(accountId: String, activity: MApiTransaction.Perps): MApiPerpsFill? {
        val operation = activity.operation ?: return null
        val eventKind = operation.fillEventKind ?: return null
        // An order ID names an order within the book of one market, so the market of the trade has to match as well
        operation.orderId?.let { orderId ->
            fillsFor(accountId)
                ?.firstOrNull { it.oid == orderId && it.asset?.id == operation.assetId }
                ?.let { return it }
        }

        return MApiPerpsFill(
            activityId = activity.parsedTxId.hash,
            // The receipt finds the market by its wire name, and names an unknown market by its ticker
            coin = assetsById[operation.assetId]?.name ?: operation.assetId.substringAfterLast(':'),
            oid = operation.orderId,
            time = activity.timestamp,
            leverage = operation.leverage,
            deposit = activity.deposit.takeIf { activity.isDeposit },
            withdrawal = activity.withdrawal.takeIf { !activity.isDeposit },
            eventKind = eventKind,
            positionSide = operation.side
        )
    }

    fun operation(accountId: String, id: String): MApiPerpsOperation? =
        operationsFor(accountId).firstOrNull { it.id == id }

    /**
     * The newest operation that blocks this order. A filled close or reduce awaiting its
     * withdrawal does not block closing or reducing another asset.
     */
    fun pendingOperation(
        accountId: String?,
        assetId: String? = null,
        kind: String? = null
    ): MApiPerpsOperation? = operationsFor(accountId ?: return null)
        .filter { operation ->
            operation.blocksTrading && !(
                operation.state == PERPS_OPERATION_PARTIAL &&
                    operation.orderStatus == "filled" &&
                    operation.orderId != null &&
                    (operation.kind == PERPS_QUOTE_CLOSE || operation.kind == PERPS_QUOTE_REDUCE) &&
                    assetId != null &&
                    operation.assetId != assetId &&
                    (kind == PERPS_QUOTE_CLOSE || kind == PERPS_QUOTE_REDUCE)
                )
        }
        .maxByOrNull { it.createdAt }

    /**
     * The order to surface on the home screen; hiding it never unblocks trading. A balance
     * withdrawal has its own banner, [visibleWithdrawal].
     */
    fun visibleOperationStatus(accountId: String?): MApiPerpsOperation? =
        operationsFor(accountId ?: return null)
            .filter {
                it.kind != PERPS_QUOTE_WITHDRAW &&
                    (it.blocksTrading || it.isUnseenPartialFill) &&
                    it.id !in dismissedOperationIds
            }
            .maxByOrNull { it.createdAt }

    /** The latest balance withdrawal, kept after it settles until dismissed or a day old. */
    fun visibleWithdrawal(accountId: String?): MApiPerpsOperation? =
        operationsFor(accountId ?: return null)
            .filter { it.kind == PERPS_QUOTE_WITHDRAW }
            .maxByOrNull { it.createdAt }

    /** Hides a settled balance withdrawal; one still in progress stays. */
    fun dismissWithdrawal(accountId: String, id: String) {
        val operations = operationsFor(accountId)
        if (operations.none { it.id == id && it.finishedAt != null }) return
        setOperations(accountId, operations.filter { it.id != id })
        WalletCore.notifyEvent(WalletEvent.PerpsUpdated)
    }

    /** Drops a balance withdrawal that settled a day ago, the first time Futures opens after that. */
    fun expireWithdrawals(accountId: String?) {
        accountId ?: return
        val operations = operationsFor(accountId)
        val deadline = System.currentTimeMillis() - WITHDRAWAL_BANNER_LIFETIME_MS
        val kept = operations.filter { (it.finishedAt ?: Long.MAX_VALUE) > deadline }
        if (kept.size == operations.size) return
        setOperations(accountId, kept)
        WalletCore.notifyEvent(WalletEvent.PerpsUpdated)
    }

    /** Reads the bridge status of a withdrawal Hyperliquid accepted, until its USDC arrives. */
    private fun checkWithdrawalBridge(accountId: String) {
        val operation = visibleWithdrawal(accountId) ?: return
        val activityId = operation.bridgeActivityId ?: return
        if (!WalletCore.isBridgeReady ||
            operation.state != PERPS_OPERATION_COMPLETED ||
            operation.finishedAt != null ||
            !checkingBridgeOperationIds.add(operation.id)
        ) {
            return
        }
        WalletCore.call(ApiMethod.Perps.CheckBalanceWithdrawalBridge(accountId, activityId)) {
                res,
                err
            ->
            checkingBridgeOperationIds.remove(operation.id)
            val current = operation(accountId, operation.id) ?: return@call
            // A failed call checks again; an answer without a status means it is not tracked
            val status = when {
                err != null -> current.bridgeStatus
                res == null || res == PERPS_BRIDGE_UNAVAILABLE -> PERPS_BRIDGE_UNTRACKED
                else -> res
            }
            val updated = current.copy(
                bridgeStatus = status,
                finishedAt = System.currentTimeMillis().takeIf {
                    status == PERPS_BRIDGE_COMPLETED || status == PERPS_BRIDGE_UNTRACKED
                }
            )
            // Notified even when unchanged, so a withdrawal shows when it takes longer than usual
            if (updated != current) {
                setOperations(
                    accountId,
                    operationsFor(accountId).map { if (it.id == current.id) updated else it }
                )
            }
            WalletCore.notifyEvent(WalletEvent.PerpsUpdated)
        }
    }

    /** Deletes a seen partial fill; hides others until relaunch. */
    fun dismissOperationStatus(id: String) {
        operationsByAccountId.entries
            .firstOrNull { (_, operations) ->
                operations.any { it.id == id && it.isUnseenPartialFill }
            }
            ?.let { (accountId, operations) ->
                setOperations(accountId, operations.filter { it.id != id })
            }
        if (dismissedOperationIds.add(id)) WalletCore.notifyEvent(WalletEvent.PerpsUpdated)
    }

    /** Runs the order outside its screen, so closing it doesn't stop it settling. */
    fun execute(
        initial: MApiPerpsOperation,
        submit: suspend () -> MApiPerpsOperation,
        resolveFailure: (current: MApiPerpsOperation, error: Throwable) -> MApiPerpsOperation
    ): Deferred<MApiPerpsOperation> {
        // Not reconciled while running here
        executingOperationIds.add(initial.id)
        saveOperation(initial)
        return executionScope.async {
            val result = try {
                submit().also { check(it.isSameOperation(initial)) }.let { submitted ->
                    // The SDK goes on following an order it returns as running, so an outcome
                    // settled meanwhile is newer
                    if (submitted.state == PERPS_OPERATION_RUNNING) {
                        settledOperations[initial.id] ?: submitted
                    } else {
                        submitted
                    }
                }
            } catch (e: Throwable) {
                // The bridge reports an operation that carries an `error` as a failed call
                ((e as? JSWebViewBridge.ApiError)?.parsedResult as? MApiPerpsOperation)
                    ?.takeIf { it.isSameOperation(initial) }
                    ?: (
                        settledOperations[initial.id]
                            ?: operation(initial.accountId, initial.id)
                            ?: initial
                        ).let { current ->
                        if (current.state ==
                            PERPS_OPERATION_RUNNING
                        ) {
                            resolveFailure(current, e)
                        } else {
                            current
                        }
                    }
            }
            executingOperationIds.remove(initial.id)
            settledOperations.remove(initial.id)
            saveOperation(result)
            loadSnapshot(force = true)
            loadFills(force = true)
            result
        }
    }

    private fun MApiPerpsOperation.isSameOperation(other: MApiPerpsOperation) =
        id == other.id && accountId == other.accountId && assetId == other.assetId &&
            kind == other.kind

    /** Saves the operation for recovery after a restart; settled ones are forgotten once seen. */
    fun saveOperation(operation: MApiPerpsOperation) {
        val accountId = operation.accountId
        if (WGlobalStorage.getAccount(accountId) == null) return
        if (operation.kind != PERPS_QUOTE_WITHDRAW &&
            operation.state == PERPS_OPERATION_COMPLETED
        ) {
            tradedAccountIds += accountId
        }
        val current = operationsFor(accountId)
        val previous = current.firstOrNull { it.id == operation.id }
        // A withdrawal that failed before sending was shown in its review
        val isWithdrawal = operation.kind == PERPS_QUOTE_WITHDRAW && (
            operation.stage == "withdrawal" || previous?.stage == "withdrawal" ||
                previous?.isUnresolved == false
            )
        val saved = operation.copy(
            reviewedQuote = operation.reviewedQuote ?: previous?.reviewedQuote,
            bridgeStatus = operation.bridgeStatus ?: previous?.bridgeStatus,
            finishedAt = operation.finishedAt ?: previous?.finishedAt
                ?: System.currentTimeMillis().takeIf {
                    // Only a rejection proves a failure; any other stays open until a newer withdrawal
                    isWithdrawal && (
                        operation.isRejectedWithdrawal ||
                            (
                                operation.state == PERPS_OPERATION_COMPLETED &&
                                    operation.bridgeActivityId == null
                                )
                        )
                }
        )
        // A settled balance withdrawal stays for its banner; only the latest one is shown
        val operations = current.filter {
            it.id != operation.id &&
                !(isWithdrawal && it.kind == PERPS_QUOTE_WITHDRAW && !it.isUnresolved)
        } +
            listOfNotNull(
                saved.takeIf {
                    it.isUnresolved || it.isUnseenPartialFill || isWithdrawal
                }
            )
        setOperations(accountId, operations)
        WalletCore.notifyEvent(WalletEvent.PerpsUpdated)
    }

    /**
     * The SDK goes on following an order after its execution returned, and after a restart, so an
     * update applies to a running operation whenever it comes.
     */
    fun receiveOperationUpdate(operation: MApiPerpsOperation) {
        val previous = operation(operation.accountId, operation.id) ?: return
        if (previous.assetId != operation.assetId ||
            previous.kind != operation.kind ||
            previous.state != PERPS_OPERATION_RUNNING
        ) {
            return
        }
        val isExecuting = operation.id in executingOperationIds
        val isSettled = operation.state != PERPS_OPERATION_RUNNING
        if (isExecuting && isSettled) settledOperations[operation.id] = operation
        saveOperation(operation)
        // An execution reloads the account when it ends, and an order settling outside one has
        // nothing else to. Another account loads when it becomes active.
        if (!isExecuting && isSettled && operation.accountId == AccountStore.activeAccountId) {
            loadSnapshot(force = true)
            loadFills(force = true)
        }
    }

    /** Reconciles the active account's operations again, for a screen showing their status. */
    fun refreshOperations() {
        AccountStore.activeAccountId?.let(reconciledAccountIds::remove)
        refresh(forceHistory = true)
    }

    /** Refreshes everything the perps screens show for the active account. */
    fun refresh(forceHistory: Boolean = false) {
        if (!ConfigStore.isFuturesEnabled) return
        loadSnapshot()
        loadFills(force = forceHistory)
        reconcileOperationsOnce()
        AccountStore.activeAccountId?.let(::checkWithdrawalBridge)
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            is WalletEvent.AccountChanged -> {
                // Reloads from the skeleton, not the last failure
                walletEvent.accountId?.let {
                    snapshotErrorsByAccountId.remove(it)
                    failedFillsAccountIds.remove(it)
                }
                refresh()
            }

            is WalletEvent.AccountRemoved -> forgetAccount(walletEvent.accountId)

            WalletEvent.FuturesAvailabilityChanged -> {
                updateWatchLoop()
                updatePriceStream()
                if (ConfigStore.isFuturesEnabled) {
                    refresh()
                } else {
                    snapshotRequest = null
                    marketRequest = null
                    fillsRequest = null
                    moreFillsRequests.clear()
                }
            }

            WalletEvent.NetworkConnected -> refresh()

            WalletEvent.AppForeground -> {
                isAppActive = true
                updatePriceStream()
            }

            WalletEvent.AppBackground -> {
                isAppActive = false
                updatePriceStream()
            }

            else -> {}
        }
    }

    private var isAppActive = true

    // Weak, so a destroyed screen stops counting
    private val watchers = WeakHashMap<Any, Boolean>()
    private var watchJob: Job? = null
    private var watchIntervalMs: Long? = null

    /** An operation screen needs the latest fill and polls more often than the account. */
    fun watch(owner: Any, isWatchingOperation: Boolean = false) {
        watchers[owner] = isWatchingOperation
        updateWatchLoop()
        updatePriceStream()
    }

    fun unwatch(owner: Any) {
        if (watchers.remove(owner) != null) {
            updateWatchLoop()
            updatePriceStream()
        }
    }

    private var isStreamingPrices = false
    private var priceStreamStopJob: Job? = null

    /**
     * Market prices stream while a Futures screen is shown in the foreground. The stream stops a moment after the last
     * screen leaves, so moving between Futures screens keeps the socket.
     */
    private fun updatePriceStream() {
        if (ConfigStore.isFuturesEnabled && watchers.isNotEmpty() && isAppActive) {
            priceStreamStopJob?.cancel()
            priceStreamStopJob = null
            if (isStreamingPrices) return
            startPriceStream()
        } else if (isStreamingPrices && priceStreamStopJob == null) {
            priceStreamStopJob = executionScope.launch {
                delay(PRICE_STREAM_STOP_DELAY_MS)
                priceStreamStopJob = null
                isStreamingPrices = false
                WalletCore.call(ApiMethod.Perps.WatchPrices(false)) { _, _ -> }
            }
        }
    }

    private var priceStreamStart = 0

    /** A start the SDK refuses clears the state, so the next screen change asks again. */
    private fun startPriceStream() {
        isStreamingPrices = true
        val start = ++priceStreamStart
        WalletCore.call(ApiMethod.Perps.WatchPrices(true)) { _, error ->
            if (error == null) return@call
            executionScope.launch {
                if (start == priceStreamStart && isStreamingPrices) isStreamingPrices = false
            }
        }
    }

    /** Puts streamed prices into the catalogue markets and their sections; the saved catalogue keeps its own. */
    fun applyPrices(prices: Map<String, MApiPerpsLivePrice>) {
        readAssetsCacheIfNeeded()
        if (prices.keys.none { it in _assetsById }) return
        fun MApiPerpsListedAsset.withPrice(): MApiPerpsListedAsset {
            val price = prices[id] ?: return this
            val context = (context ?: MApiPerpsAssetContext()).let {
                it.copy(
                    markPx = price.markPx,
                    midPx = price.midPx,
                    percentChange24h = price.percentChange24h,
                    openInterestUsd = price.openInterestUsd ?: it.openInterestUsd
                )
            }
            return copy(context = context)
        }
        setCatalogue(
            MApiPerpsCatalogue(
                _assetsById.values.map { it.withPrice() },
                _marketSections?.map { section ->
                    section.copy(assets = section.assets.map { it.withPrice() })
                },
                _onboarding
            )
        )
        WalletCore.notifyEvent(WalletEvent.PerpsPricesUpdated)
    }

    private fun updateWatchLoop() {
        val intervalMs = when {
            !ConfigStore.isFuturesEnabled || watchers.isEmpty() -> null
            watchers.containsValue(true) -> OPERATION_POLL_INTERVAL_MS
            else -> POLL_INTERVAL_MS
        }
        if (intervalMs == watchIntervalMs) return
        watchIntervalMs = intervalMs
        watchJob?.cancel()
        watchJob = intervalMs?.let {
            executionScope.launch {
                while (true) {
                    delay(it)
                    if (watchers.isEmpty()) break
                    poll()
                }
                watchIntervalMs = null
                watchJob = null
            }
        }
    }

    /** A shown screen's periodic refresh of positions, activity and orders; skipped in the background. */
    private fun poll() {
        if (!isAppActive) return
        loadSnapshot()
        loadFills()
        AccountStore.activeAccountId?.let {
            reconcileOperations(it)
            checkWithdrawalBridge(it)
        }
    }

    /**
     * Chart prices of an asset in USD, as every Futures amount is: a fresh cached copy first,
     * then the network. Kept with token histories.
     */
    fun loadPriceHistory(
        assetId: String,
        period: MHistoryTimePeriod,
        callback: (data: Array<Array<Double>>?, fromCache: Boolean) -> Unit
    ) {
        if (!ConfigStore.isFuturesEnabled) return
        val cacheKey = PRICE_HISTORY_PREFIX + assetId
        WGlobalStorage.getPriceHistory(cacheKey, period.value)
            ?.takeIf { isPriceHistoryFresh(it, period) }
            ?.let { callback(it, true) }
        WalletCore.call(ApiMethod.Perps.GetCandles(assetId, period.value)) { res, _ ->
            if (!ConfigStore.isFuturesEnabled) return@call
            if (res == null) {
                callback(null, false)
                return@call
            }
            val data = res.mapNotNull { point ->
                val time = point.getOrNull(0) ?: return@mapNotNull null
                val price = point.getOrNull(1) ?: return@mapNotNull null
                arrayOf(time, price)
            }.toTypedArray()
            WGlobalStorage.setPriceHistory(cacheKey, period.value, data)
            callback(data, false)
        }
    }

    /** The same ages as token histories; candle timestamps are in seconds. */
    private fun isPriceHistoryFresh(
        data: Array<Array<Double>>,
        period: MHistoryTimePeriod
    ): Boolean {
        val lastTimestamp = data.lastOrNull()?.firstOrNull() ?: return true
        val maxAgeHours = when (period) {
            MHistoryTimePeriod.DAY -> 3
            MHistoryTimePeriod.WEEK -> 24
            MHistoryTimePeriod.MONTH -> 4 * 24
            MHistoryTimePeriod.THREE_MONTHS -> 12 * 24
            MHistoryTimePeriod.YEAR, MHistoryTimePeriod.ALL -> 45 * 24
        }
        return System.currentTimeMillis() / 1000 - lastTimestamp <= maxAgeHours * 3600
    }

    /** Reuses a request in flight for the account; [force] reads again after it. */
    fun loadSnapshot(force: Boolean = false): Deferred<MApiPerpsSnapshot?>? {
        if (!ConfigStore.isFuturesEnabled) return null
        val account = AccountStore.activeAccount
        if (!WalletCore.isBridgeReady) {
            snapshotRequest = null
            return null
        }
        if (account == null || perpsAddress(account) == null) {
            snapshotRequest = null
            loadMarket()
            return null
        }
        val accountId = account.accountId
        if (snapshotRequest != null && snapshotRequestAccountId == accountId) {
            if (force) isSnapshotReloadQueued = true
            return snapshotRequest
        }
        val langCode = WGlobalStorage.getLangCode()
        val request = ApiMethod.Perps.GetSnapshot(accountId, langCode, isCatalogueOutdated)
        val result = CompletableDeferred<MApiPerpsSnapshot?>()
        snapshotRequest = result
        snapshotRequestAccountId = accountId
        isSnapshotReloadQueued = false
        WalletCore.call(request) { res, _ ->
            if (snapshotRequest !== result) return@call
            if (res == null) {
                snapshotErrorsByAccountId[accountId] = SNAPSHOT_UNAVAILABLE_ERROR
            } else {
                applyCatalogue(
                    langCode,
                    MApiPerpsCatalogue(res.assets, res.marketSections, res.onboarding),
                    res.assetsFetchedAt
                )
                if (WGlobalStorage.getAccount(accountId) != null) applySnapshot(accountId, res)
            }
            result.complete(res)
            if (snapshotRequest === result) snapshotRequest = null
            WalletCore.notifyEvent(WalletEvent.PerpsUpdated)
            if (isSnapshotReloadQueued) loadSnapshot()
        }
        return result
    }

    // An incomplete read replaces only an absent portfolio, as its totals would understate it
    private fun applySnapshot(accountId: String, res: MApiPerpsSnapshot) {
        val isComplete = res.unavailableDexs.isEmpty()
        if (isComplete || snapshotFor(accountId) == null) {
            val snapshot = res.copy(assets = emptyList(), marketSections = null, onboarding = null)
            snapshotsByAccountId[accountId] = snapshot
            WCacheStorage.setPerpsPositions(accountId, snapshotAdapter.toJson(snapshot))
        }
        if (isComplete) {
            snapshotErrorsByAccountId.remove(accountId)
        } else {
            snapshotErrorsByAccountId[accountId] = SNAPSHOT_INCOMPLETE_ERROR
        }
    }

    /** The catalogue alone, for an account without perps. */
    private fun loadMarket() {
        if (marketRequest != null) return
        val langCode = WGlobalStorage.getLangCode()
        val request = ApiMethod.Perps.GetMarketSnapshot(langCode)
        marketRequest = request
        WalletCore.call(request) { res, _ ->
            if (marketRequest !== request) return@call
            marketRequest = null
            res ?: return@call
            applyCatalogue(
                langCode,
                MApiPerpsCatalogue(res.assets, res.marketSections, res.onboarding),
                res.assetsFetchedAt
            )
            WalletCore.notifyEvent(WalletEvent.PerpsUpdated)
        }
    }

    /**
     * The SDK keeps the catalogue, with its mark prices, until asked for a new one, as Classic asks.
     * One of unknown age counts as outdated.
     */
    private val isCatalogueOutdated: Boolean
        get() = savedCatalogueVersion?.let { (_, fetchedAt) ->
            System.currentTimeMillis() - fetchedAt >= CATALOGUE_MAX_AGE_MS
        } == true

    private fun applyCatalogue(langCode: String, catalogue: MApiPerpsCatalogue, fetchedAt: Long) {
        isAssetsCacheRead = true
        val version = langCode to fetchedAt
        if (fetchedAt == 0L || version != savedCatalogueVersion) {
            savedCatalogueVersion = version
            saveCatalogue(catalogue)
        } else {
            setCatalogue(catalogue)
        }
    }

    /** Older activity is available beyond what [fillsFor] returns. */
    fun hasMoreFills(accountId: String?): Boolean = accountId in fillsCursorsByAccountId

    /** Appends the next page of the account's activity; a failure retries on the next call. */
    fun loadMoreFills(accountId: String) {
        if (!ConfigStore.isFuturesEnabled) return
        val cursor = fillsCursorsByAccountId[accountId] ?: return
        if (!WalletCore.isBridgeReady || accountId in moreFillsRequests) return
        val request = ApiMethod.Perps.GetActivityHistory(accountId, cursor)
        moreFillsRequests[accountId] = request
        WalletCore.call(request) { res, _ ->
            if (moreFillsRequests[accountId] !== request) return@call
            moreFillsRequests.remove(accountId)
            val history = res ?: return@call
            if (WGlobalStorage.getAccount(accountId) == null) return@call
            mergeFills(accountId, history.fills)
            if (history.hasActivity) hasActivityHistoryByAccountId[accountId] = true
            pagedFillsAccountIds += accountId
            if (history.nextCursor == null || history.nextCursor == cursor) {
                fillsCursorsByAccountId.remove(accountId)
            } else {
                fillsCursorsByAccountId[accountId] = history.nextCursor
            }
            WalletCore.notifyEvent(WalletEvent.PerpsUpdated)
        }
    }

    private fun mergeFills(accountId: String, fills: List<MApiPerpsFill>) {
        val merged = (fills + fillsFor(accountId).orEmpty())
            .distinctBy { it.identity }
            .sortedByDescending { it.time }
        fillsByAccountId[accountId] = merged
        WCacheStorage.setPerpsActivities(
            accountId,
            fillsAdapter.toJson(merged.take(CACHED_FILLS_COUNT))
        )
    }

    /** Reuses a request in flight like [loadSnapshot]. */
    fun loadFills(force: Boolean = false) {
        if (!ConfigStore.isFuturesEnabled) return
        val account = AccountStore.activeAccount
        if (!WalletCore.isBridgeReady || account == null || perpsAddress(account) == null) {
            fillsRequest = null
            return
        }
        val accountId = account.accountId
        if (fillsRequest != null && fillsRequestAccountId == accountId) {
            if (force) isFillsReloadQueued = true
            return
        }
        val request = ApiMethod.Perps.GetActivityHistory(
            accountId,
            usePublicApi = force || watchers.containsValue(true)
        )
        fillsRequest = request
        fillsRequestAccountId = accountId
        isFillsReloadQueued = false
        WalletCore.call(request) { res, _ ->
            if (fillsRequest !== request) return@call
            fillsRequest = null
            if (isFillsReloadQueued) loadFills(force = true)
            if (res == null) {
                failedFillsAccountIds.add(accountId)
                WalletCore.notifyEvent(WalletEvent.PerpsUpdated)
                return@call
            }
            if (WGlobalStorage.getAccount(accountId) == null) return@call
            failedFillsAccountIds.remove(accountId)
            // A page that doesn't reach the stored activity replaces it, so no gap stays unloadable
            if (res.nextCursor != null && !isContiguousWithStoredFills(accountId, res.fills)) {
                fillsByAccountId[accountId] = emptyList()
                pagedFillsAccountIds.remove(accountId)
                moreFillsRequests.remove(accountId)
            }
            mergeFills(accountId, res.fills)
            hasActivityHistoryByAccountId[accountId] =
                hasActivityHistoryByAccountId[accountId] == true || res.hasActivity
            // Older pages already loaded keep their own continuation
            if (accountId !in pagedFillsAccountIds) {
                res.nextCursor?.let { fillsCursorsByAccountId[accountId] = it }
                    ?: fillsCursorsByAccountId.remove(accountId)
            }
            WalletCore.notifyEvent(WalletEvent.PerpsUpdated)
        }
    }

    private fun isContiguousWithStoredFills(
        accountId: String,
        fills: List<MApiPerpsFill>
    ): Boolean {
        val stored = fillsFor(accountId).orEmpty()
        if (stored.isEmpty() || fills.isEmpty()) return true
        val storedIdentities = stored.mapTo(HashSet()) { it.identity }
        return fills.any { it.identity in storedIdentities }
    }

    /** Restores saved operations of the active account once per launch, before it can order again. */
    private fun reconcileOperationsOnce() {
        val accountId = AccountStore.activeAccountId ?: return
        if (!WalletCore.isBridgeReady || !reconciledAccountIds.add(accountId)) return
        reconcileOperations(accountId)
    }

    /** Copies the SDK's records, which can change without an execution reporting it. */
    private fun reconcileOperations(accountId: String) {
        if (!WalletCore.isBridgeReady) return
        for (operation in operationsFor(accountId)) {
            if (!operation.isUnresolved ||
                operation.id in executingOperationIds ||
                !reconcilingOperationIds.add(operation.id)
            ) {
                continue
            }
            WalletCore.call(ApiMethod.Perps.ReconcileOperation(accountId, operation)) { res, err ->
                reconcilingOperationIds.remove(operation.id)
                // The bridge reports an operation that carries an `error` as a failed call
                val reconciled = (res ?: err?.parsedResult as? MApiPerpsOperation)
                    ?.copy(reviewedQuote = operation.reviewedQuote)
                if (reconciled == null) {
                    reconciledAccountIds.remove(accountId)
                    return@call
                }
                if (reconciled.id != operation.id ||
                    reconciled.accountId != accountId ||
                    reconciled.assetId != operation.assetId ||
                    reconciled.kind != operation.kind
                ) {
                    return@call
                }
                if (reconciled != operation &&
                    operation.id !in executingOperationIds &&
                    operation(accountId, operation.id) == operation
                ) {
                    saveOperation(reconciled)
                }
            }
        }
    }

    private fun operationsFor(accountId: String): List<MApiPerpsOperation> {
        operationsByAccountId[accountId]?.let { return it }
        return (
            readCache(WCacheStorage.getPerpsOperations(accountId), operationsAdapter) {
                WCacheStorage.setPerpsOperations(accountId, null)
            } ?: emptyList()
            ).also { operationsByAccountId[accountId] = it }
    }

    private fun setOperations(accountId: String, operations: List<MApiPerpsOperation>) {
        operationsByAccountId[accountId] = operations
        WCacheStorage.setPerpsOperations(
            accountId,
            operations.takeIf { it.isNotEmpty() }?.let(operationsAdapter::toJson)
        )
    }

    // A new account can reuse the ID
    private fun forgetAccount(accountId: String) {
        snapshotsByAccountId.remove(accountId)
        fillsByAccountId.remove(accountId)
        operationsByAccountId.remove(accountId)
        reconciledAccountIds.remove(accountId)
        snapshotErrorsByAccountId.remove(accountId)
        failedFillsAccountIds.remove(accountId)
        fillsCursorsByAccountId.remove(accountId)
        pagedFillsAccountIds.remove(accountId)
        moreFillsRequests.remove(accountId)
        hasActivityHistoryByAccountId.remove(accountId)
        tradedAccountIds.remove(accountId)
        if (snapshotRequestAccountId == accountId) snapshotRequest = null
        if (fillsRequestAccountId == accountId) fillsRequest = null
    }

    override fun wipeData() {
        clearCache()
    }

    override fun clearCache() {
        catalogueWriteJob?.cancel()
        catalogueWriteJob = null
        savedCatalogueVersion = null
        isAssetsCacheRead = false
        setCatalogue(MApiPerpsCatalogue())
        snapshotsByAccountId.clear()
        fillsByAccountId.clear()
        operationsByAccountId.clear()
        reconciledAccountIds.clear()
        dismissedOperationIds.clear()
        snapshotRequest = null
        snapshotRequestAccountId = null
        isSnapshotReloadQueued = false
        marketRequest = null
        snapshotErrorsByAccountId.clear()
        fillsRequest = null
        fillsRequestAccountId = null
        isFillsReloadQueued = false
        fillsCursorsByAccountId.clear()
        pagedFillsAccountIds.clear()
        failedFillsAccountIds.clear()
        moreFillsRequests.clear()
        hasActivityHistoryByAccountId.clear()
        tradedAccountIds.clear()
    }

    private fun readAssetsCacheIfNeeded() {
        if (isAssetsCacheRead) return
        isAssetsCacheRead = true
        readCache(WCacheStorage.getPerpsAssets(), catalogueAdapter) {
            WCacheStorage.setPerpsAssets(null)
        }?.let(::setCatalogue)
    }

    private fun saveCatalogue(catalogue: MApiPerpsCatalogue) {
        setCatalogue(catalogue)
        catalogueWriteJob?.cancel()
        catalogueWriteJob = cacheScope.launch {
            val json = catalogueAdapter.toJson(catalogue)
            ensureActive()
            WCacheStorage.setPerpsAssets(json)
        }
    }

    private fun setCatalogue(catalogue: MApiPerpsCatalogue) {
        _assetsByCoin = catalogue.assets.associateBy { it.name }
        _assetsById = catalogue.assets.associateBy { it.id }
        _marketSections = catalogue.marketSections
        _onboarding = catalogue.onboarding
    }

    private fun <T> readCache(json: String?, adapter: JsonAdapter<T>, onInvalid: () -> Unit): T? {
        json ?: return null
        return try {
            adapter.fromJson(json)
        } catch (_: Exception) {
            onInvalid()
            null
        }
    }

    private const val POLL_INTERVAL_MS = 20_000L
    private const val PRICE_STREAM_STOP_DELAY_MS = 2_000L
    private const val OPERATION_POLL_INTERVAL_MS = 5_000L
    private const val WITHDRAWAL_BANNER_LIFETIME_MS = 24 * 60 * 60 * 1000L
    private const val CACHED_FILLS_COUNT = 50
    private const val SNAPSHOT_MAX_AGE_MS = 60_000L
    private const val CATALOGUE_MAX_AGE_MS = 60_000L
    private const val SNAPSHOT_UNAVAILABLE_ERROR = "PerpsUnavailable"
    private const val SNAPSHOT_INCOMPLETE_ERROR = "PerpsIncompleteData"
    private const val PRICE_HISTORY_PREFIX = "perpsUsd:"
}
