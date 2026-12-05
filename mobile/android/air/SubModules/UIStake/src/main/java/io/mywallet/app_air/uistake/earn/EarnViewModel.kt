package io.mywallet.app_air.uistake.earn

import android.os.Handler
import android.os.Looper
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import io.mywallet.app_air.uistake.earn.models.EarnItem
import io.mywallet.app_air.uistake.util.toViewItem
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.utils.doubleAbsRepresentation
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.moshi.MStakeHistoryItem
import io.mywallet.app_air.walletcore.moshi.MUpdateStaking
import io.mywallet.app_air.walletcore.moshi.StakingState
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import io.mywallet.app_air.walletcore.tokenIdToStakingTokenId
import java.math.BigInteger
import java.math.RoundingMode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

class EarnViewModel(val tokenId: String) :
    ViewModel(),
    WalletCore.EventObserver {

    companion object {
        fun alias(tokenId: String) = "EarnViewModel_$tokenId"
    }

    //
    private val _viewState: MutableSharedFlow<EarnViewState> =
        MutableSharedFlow(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val viewState = _viewState.asSharedFlow()
    private var historyItems: MutableList<EarnItem>? = null
    private val historyItemsMutex = Mutex()
    private val expandedGroupIds = mutableSetOf<String>()
    var apy: Float? = null
    var amountToClaim: BigInteger? = null
    var token: MToken? = null
        get() {
            if (field == null) {
                field = TokenStore.getToken(tokenId)
            }
            return field
        }
    val canAddStake: Boolean
        get() = token?.isEarnAvailable == true
    private val stakedTokenId = tokenIdToStakingTokenId(tokenId) ?: ""

    init {
        WalletCore.registerObserver(this)

        // initial view state
        _viewState.tryEmit(EarnViewState(canAddStake = false, canUnstake = false))
    }

    private fun clearMainVariables() {
        _viewState.tryEmit(EarnViewState(canAddStake = false, canUnstake = false))
        historyItems = null
        apy = null
        amountToClaim = null
        token = TokenStore.getToken(tokenId)
    }

    fun loadOrRefreshStakingData() {
        if (!allLoadedOnce) {
            AccountStore.activeAccountId?.let {
                requestStakingState(it)
            }
        } else {
            refreshStakingHistoryLatestChanges()
        }
    }

    private var isLoadingStakingState = false
    private fun requestStakingState(accountId: String) {
        if (isLoadingStakingState || token == null) return
        val stakingData = AccountStore.stakingData ?: return

        viewModelScope.launch {
            isLoadingStakingState = true

            try {
                updateViewState(stakingData)

                requestStakingHistory(accountId, page = 1)
                requestTokenActivitiesForUnstakedItems(null)
                requestTokenActivitiesForStakedItems(null)

                isLoadingStakingState = false
            } catch (_: JSWebViewBridge.ApiError) {
                isLoadingStakingState = false

                // retry
                delay(2000)
                resetPage()
                requestStakingState(accountId)
            } catch (_: Throwable) {
                isLoadingStakingState = false

                // retry
                delay(2000)
                resetPage()
                requestStakingState(accountId)
            }
        }
    }

    fun refreshViewState() {
        AccountStore.stakingData?.let { updateViewState(it) }
    }

    private fun updateViewState(updateStaking: MUpdateStaking) {
        val token = token ?: return
        val stakingState = updateStaking.stakingState(tokenId)

        apy = stakingState?.annualYield
        amountToClaim = stakingState?.amountToClaim

        val stakingBalanceValue = stakingState?.totalBalance
        val stakingBalance = stakingBalanceValue?.toString(
            token.decimals,
            "",
            stakingBalanceValue.balanceDecimalsCount(token),
            showPositiveSign = false,
            forceCurrencyToRight = true,
            rounding = RoundingMode.DOWN
        )
        val stakingBalanceIsLarge =
            stakingBalanceValue?.doubleAbsRepresentation(token.decimals)?.let { it >= 10 }
                ?: false

        val totalProfitAmount = when {
            tokenId == TONCOIN_TOKEN_ID -> updateStaking.totalProfit
            stakingState is StakingState.Jetton -> stakingState.unclaimedRewards
            stakingState is StakingState.Ethena -> null
            else -> BigInteger.ZERO
        }
        val totalProfit = totalProfitAmount?.toString(
            token.decimals,
            token.symbol,
            totalProfitAmount.balanceDecimalsCount(token),
            showPositiveSign = false,
            forceCurrencyToRight = true,
            rounding = RoundingMode.DOWN
        )

        _viewState.tryEmit(
            viewStateValue().copy(
                stakingBalance = stakingBalance,
                stakingBalanceIsLarge = stakingBalanceIsLarge,
                totalProfit = totalProfit,
                showAddStakeButton = true,
                showUnstakeButton = stakingState?.shouldShowWithdrawButton ?: false,
                showBiggerUnstakeButton = stakingState?.isUnstakeRequestAmountUnlocked != true,
                canUnstake = stakingState?.let {
                    it.isUnstakeRequestAmountUnlocked || it.isUnstakeable
                } ?: false,
                enableAddStakeButton = canAddStake && getTokenBalance() > BigInteger.ZERO,
                unclaimedReward = amountToClaim
            )
        )
    }

    private fun refreshStakingHistoryLatestChanges() {
        val activeAccountId = AccountStore.activeAccountId ?: return
        requestStakingHistory(activeAccountId, 1, true)
        requestTokenActivitiesForUnstakedItems(null, true)
        requestTokenActivitiesForStakedItems(null, true)
    }

    private var isLoadingStakingHistory = false
    private var hasLoadedAllStakingHistoryItems = false
    private var lastLoadedPage = 0
    var lastStakingHistoryItem: EarnItem? = null
    private fun clearStakingHistoryVariables() {
        isLoadingStakingHistory = false
        hasLoadedAllStakingHistoryItems = false
        lastLoadedPage = 0
        lastStakingHistoryItem = null
    }

    private fun requestStakingHistory(
        accountId: String,
        page: Int,
        isCheckingLatestChanges: Boolean = false
    ) {
        if (isLoadingStakingHistory) return

        viewModelScope.launch {
            isLoadingStakingHistory = true
            try {
                when (tokenId) {
                    TONCOIN_TOKEN_ID -> {
                        if (!isCheckingLatestChanges) {
                            val result =
                                WalletCore.call(ApiMethod.Staking.GetStakingHistory(accountId))
                            if (accountId != AccountStore.activeAccountId) return@launch
                            lastLoadedPage = page
                            if (result.isNotEmpty()) {
                                val distinctResult = result.distinctBy { it.timestamp }
                                lastStakingHistoryItem = distinctResult.last().toViewItem()
                                if (!mergeHistory(accountId, distinctResult)) return@launch
                                // requestStakingHistory(accountId, page + 1)
                            } else if (
                                viewStateValue().historyListState is
                                    HistoryListState.InitialState
                            ) {
                                _viewState.tryEmit(
                                    viewStateValue().copy(
                                        historyListState = HistoryListState.NoItem
                                    )
                                )
                            }
                            hasLoadedAllStakingHistoryItems = result.isEmpty()
                        } else {
                            val result =
                                WalletCore.call(ApiMethod.Staking.GetStakingHistory(accountId))
                            if (accountId != AccountStore.activeAccountId) return@launch
                            if (result.isNotEmpty()) {
                                val distinctResult = result.distinctBy { it.timestamp }
                                if (!mergeHistory(accountId, distinctResult)) return@launch
                            }
                        }
                    }

                    else -> {
                        // My Wallet Coin
                        hasLoadedAllStakingHistoryItems = true
                        lastLoadedPage = page
                        if (historyItems.isNullOrEmpty()) showNoItemView()
                    }
                }
                isLoadingStakingHistory = false
            } catch (_: JSWebViewBridge.ApiError) {
                if (accountId != AccountStore.activeAccountId) return@launch
                isLoadingStakingHistory = false

                // retry
                delay(2000)
                if (page == 1) {
                    requestStakingHistory(accountId, page)
                }
            } catch (_: Throwable) {
                if (accountId != AccountStore.activeAccountId) return@launch
                isLoadingStakingHistory = false

                // retry
                delay(2000)
                if (page == 1) {
                    requestStakingHistory(accountId, page)
                }
            }
            isLoadingStakingHistory = false
        }
    }

    fun loadMoreStakingHistoryItems() {
        if (hasLoadedAllStakingHistoryItems) return
        AccountStore.activeAccountId?.let { activeAccountId ->
            requestStakingHistory(activeAccountId, lastLoadedPage + 1)
        }
    }

    var lastUnstakedActivityTimestamp: Long? = null
    private var hasLoadedAllUnstakedActivityItems = false
    private var isLoadingUnstakedActivityItems = false
    private fun clearUnstakedItemsVariables() {
        lastUnstakedActivityTimestamp = null
        hasLoadedAllUnstakedActivityItems = false
        isLoadingUnstakedActivityItems = false
    }

    private fun requestTokenActivitiesForUnstakedItems(
        fromTimestamp: Long?,
        isCheckingLatestChanges: Boolean = false
    ) {
        if (isLoadingUnstakedActivityItems) return
        isLoadingUnstakedActivityItems = true
        val activeAccountId = AccountStore.activeAccountId ?: return
        WalletCore.call(
            ApiMethod.WalletData.FetchPastActivities(
                accountId = activeAccountId,
                limit = 100,
                tokenId = tokenId,
                toTimestamp = fromTimestamp
            )
        ) { result, err ->
            if (activeAccountId != AccountStore.activeAccountId) return@call
            val transactions = result?.activities
            val isHistoryEndReached = result?.hasMore == false
            if (!transactions.isNullOrEmpty()) {
                if (!isCheckingLatestChanges) {
                    hasLoadedAllUnstakedActivityItems = isHistoryEndReached
                    lastUnstakedActivityTimestamp = transactions.last().timestamp
                }
                viewModelScope.launch {
                    if (mergeTransaction(activeAccountId, transactions)) {
                        isLoadingUnstakedActivityItems = false
                    }
                }
            } else if (err != null) {
                Handler(Looper.getMainLooper()).postDelayed({
                    requestTokenActivitiesForUnstakedItems(
                        fromTimestamp,
                        isCheckingLatestChanges
                    )
                }, 2000)
                isLoadingUnstakedActivityItems = false
            } else {
                hasLoadedAllUnstakedActivityItems = isHistoryEndReached
                if (hasLoadedAllUnstakedActivityItems) showHistoryOnceAllLoaded()
                isLoadingUnstakedActivityItems = false
            }
        }
    }

    fun loadMoreUnstakeActivityItem() {
        if (hasLoadedAllUnstakedActivityItems) return
        val timeStamp = lastUnstakedActivityTimestamp ?: return
        requestTokenActivitiesForUnstakedItems(fromTimestamp = timeStamp)
    }

    var lastStakedActivityTimestamp: Long? = null
    private var hasLoadedAllStakedActivityItems = false
    private var isLoadingStakedActivityItems = false
    private fun clearStakedItemsVariables() {
        lastStakedActivityTimestamp = null
        hasLoadedAllStakedActivityItems = false
        isLoadingStakedActivityItems = false
    }

    private fun requestTokenActivitiesForStakedItems(
        fromTimestamp: Long?,
        isCheckingLatestChanges: Boolean = false
    ) {
        if (isLoadingStakedActivityItems) return

        if (AccountStore.stakingData?.stakingState(stakedTokenId)?.balance == null) {
            hasLoadedAllStakedActivityItems = true
            showHistoryOnceAllLoaded()
            return
        }
        val activeAccountId = AccountStore.activeAccountId ?: return
        isLoadingStakedActivityItems = true
        WalletCore.call(
            ApiMethod.WalletData.FetchPastActivities(
                accountId = activeAccountId,
                limit = 100,
                tokenId = stakedTokenId,
                toTimestamp = fromTimestamp
            )
        ) { result, err ->
            if (activeAccountId != AccountStore.activeAccountId) return@call
            val transactions = result?.activities
            val isHistoryEndReached = result?.hasMore == false
            if (!transactions.isNullOrEmpty()) {
                if (!isCheckingLatestChanges) {
                    hasLoadedAllStakedActivityItems = isHistoryEndReached
                    lastStakedActivityTimestamp = transactions.last().timestamp
                }
                viewModelScope.launch {
                    if (mergeTransaction(activeAccountId, transactions)) {
                        isLoadingStakedActivityItems = false
                    }
                }
            } else if (err != null) {
                Handler(Looper.getMainLooper()).postDelayed({
                    requestTokenActivitiesForStakedItems(fromTimestamp, isCheckingLatestChanges)
                }, 2000)
                isLoadingStakedActivityItems = false
            } else {
                hasLoadedAllStakedActivityItems = isHistoryEndReached
                if (hasLoadedAllStakedActivityItems) showHistoryOnceAllLoaded()
                isLoadingStakedActivityItems = false
            }
        }
    }

    fun loadMoreStakeActivityItems() {
        if (hasLoadedAllStakedActivityItems) return
        val timeStamp = lastStakedActivityTimestamp ?: return
        requestTokenActivitiesForStakedItems(fromTimestamp = timeStamp)
    }

    //
    private val allLoadedOnce: Boolean
        get() {
            return (
                lastLoadedPage > 0 &&
                    (lastUnstakedActivityTimestamp != null || hasLoadedAllUnstakedActivityItems) &&
                    (lastStakedActivityTimestamp != null || hasLoadedAllStakedActivityItems)
                )
        }

    private suspend fun mergeTransaction(
        accountId: String,
        newTransactions: List<MApiTransaction>
    ): Boolean = historyItemsMutex.withLock {
        val mergedItems = withContext(Dispatchers.Default) {
            val currentItems = historyItems?.toMutableList() ?: mutableListOf()
            val transactions =
                newTransactions.filterIsInstance<MApiTransaction.Transaction>()

            newItemsLoop@ for (transaction in transactions) {
                val item =
                    transaction.toViewItem(tokenId, stakedTokenId)
                        .updateAmountInBaseCurrency()
                if (item is EarnItem.None) {
                    continue
                }

                var added = false
                for ((i, historyItem) in currentItems.withIndex()) {
                    if (
                        historyItem.timestamp == transaction.timestamp &&
                        historyItem::class == item::class &&
                        historyItem.amount == item.amount
                    ) {
                        // Is duplicate. This happens when checking for latest changes.
                        continue@newItemsLoop
                    } else if (historyItem.timestamp < transaction.timestamp) {
                        currentItems.add(i, item)
                        added = true
                        break
                    }
                }
                if (!added) {
                    currentItems.add(item)
                }
            }
            currentItems
        }

        if (accountId != AccountStore.activeAccountId) return@withLock false
        historyItems = mergedItems

        if (historyItems.isNullOrEmpty()) {
            showNoItemView()
        } else if (allLoadedOnce) {
            val currentHistoryItems = historyItems ?: return@withLock true
            _viewState.tryEmit(
                viewStateValue().updateHistoryItems(
                    newHistoryItems = groupConsecutiveProfitItems(currentHistoryItems),
                    replace = true
                )
            )
        }
        true
    }

    private suspend fun mergeHistory(
        accountId: String,
        newHistoryItems: List<MStakeHistoryItem>
    ): Boolean = historyItemsMutex.withLock {
        val mergedItems = withContext(Dispatchers.Default) {
            val currentItems = historyItems?.toMutableList() ?: mutableListOf()

            newItemsLoop@ for (newHistoryItem in newHistoryItems) {
                val item = newHistoryItem.toViewItem().updateAmountInBaseCurrency()

                var added = false
                for ((i, historyItem) in currentItems.withIndex()) {
                    if (historyItem.timestamp == newHistoryItem.timestamp &&
                        historyItem::class == item::class &&
                        historyItem.amount == item.amount
                    ) {
                        // Is duplicate. This happens when checking for latest changes.
                        continue@newItemsLoop
                    } else if (historyItem.timestamp < newHistoryItem.timestamp) {
                        currentItems.add(i, item)
                        added = true
                        break
                    }
                }
                if (!added) {
                    currentItems.add(item)
                }
            }
            currentItems
        }

        if (accountId != AccountStore.activeAccountId) return@withLock false
        historyItems = mergedItems

        if (allLoadedOnce) {
            val currentHistoryItems = historyItems ?: return@withLock true
            _viewState.tryEmit(
                viewStateValue().updateHistoryItems(
                    newHistoryItems = groupConsecutiveProfitItems(currentHistoryItems),
                    replace = true
                )
            )
        }
        true
    }

    //
    fun getHistoryItems(): List<EarnItem> =
        (viewStateValue().historyListState as? HistoryListState.HasItem)?.historyItems ?: listOf()

    fun getTotalProfitFormatted() = viewStateValue().totalProfit

    fun viewStateValue() = viewState.replayCache.last()

    // The history and the activities load in parallel; when the history comes first and the activities find
    // nothing, only this shows the loaded list
    private fun showHistoryOnceAllLoaded() {
        viewModelScope.launch {
            historyItemsMutex.withLock {
                val currentHistoryItems = historyItems
                if (currentHistoryItems.isNullOrEmpty()) {
                    showNoItemView()
                } else if (allLoadedOnce) {
                    _viewState.tryEmit(
                        viewStateValue().updateHistoryItems(
                            newHistoryItems = groupConsecutiveProfitItems(currentHistoryItems),
                            replace = true
                        )
                    )
                }
            }
        }
    }

    private fun showNoItemView() {
        if (allLoadedOnce) {
            _viewState.tryEmit(
                viewStateValue().copy(historyListState = HistoryListState.NoItem)
            )
        }
    }

    //
    private fun getTokenBalance(): BigInteger {
        val token = token ?: return BigInteger.ZERO
        return if (token.isEarnAvailable) {
            AccountStore.activeAccountId?.let { activeAccountId ->
                BalanceStore.getBalances(activeAccountId)?.get(token.tokenId)
                    ?: BigInteger.valueOf(0)
            } ?: BigInteger.valueOf(0)
        } else {
            AccountStore.stakingData?.stakingState(token.tokenId)?.balance
                ?: BigInteger.valueOf(0)
        }
    }

    private fun EarnItem.updateAmountInBaseCurrency(): EarnItem {
        amountInBaseCurrency = token?.price?.let { price ->
            (price * amount.doubleAbsRepresentation(decimals = token?.decimals)).toString(
                9,
                WalletCore.baseCurrency.sign,
                9,
                true
            )
        } ?: ""
        return this
    }

    private fun resetPage() {
        lastLoadedPage = 1
    }

    private fun groupConsecutiveProfitItems(rawList: MutableList<EarnItem>): MutableList<EarnItem> {
        val result = mutableListOf<EarnItem>()

        val consecutiveProfitList = mutableListOf<EarnItem.Profit>()
        var isFirstAdded = false
        rawList.forEachIndexed { _, earnItem ->
            when (earnItem) {
                is EarnItem.Profit -> {
                    if (!isFirstAdded) {
                        result.add(earnItem)
                        isFirstAdded = true
                    } else {
                        consecutiveProfitList.add(earnItem)
                    }
                }

                else -> {
                    addProfitItems(result, consecutiveProfitList)
                    consecutiveProfitList.clear()
                    result.add(earnItem)
                }
            }
        }
        addProfitItems(result, consecutiveProfitList)

        return result
    }

    private fun addProfitItems(
        result: MutableList<EarnItem>,
        consecutiveProfitList: MutableList<EarnItem.Profit>
    ) {
        if (consecutiveProfitList.size == 1) {
            result.add(consecutiveProfitList.first())
        } else if (consecutiveProfitList.size > 1) {
            val lastItem = consecutiveProfitList.last()
            val groupId = "${lastItem.timestamp}|${lastItem.profit}"
            if (groupId in expandedGroupIds) {
                result.addAll(consecutiveProfitList)
                return
            }
            val totalAmount = consecutiveProfitList.sumOf {
                CoinUtils.fromDecimal(it.profit, 9) ?: BigInteger.ZERO
            }
            val newProfitGroup = EarnItem.ProfitGroup(
                id = groupId,
                timestamp = lastItem.timestamp,
                amount = totalAmount,
                formattedAmount = totalAmount.toString(
                    9,
                    "",
                    totalAmount.balanceDecimalsCount(TONCOIN_TOKEN_ID, 9),
                    false,
                    true,
                    RoundingMode.DOWN
                ),
                profit = CoinUtils.toDecimalString(totalAmount, 9),
                profitItems = mutableListOf<EarnItem.Profit>().apply {
                    addAll(consecutiveProfitList)
                },
                itemTitle = LocaleController.getString("Earned") + " ×${consecutiveProfitList.size}"
            ).apply { updateAmountInBaseCurrency() }
            result.add(newProfitGroup)
        }
    }

    fun clearExpandedGroups() {
        viewModelScope.launch {
            historyItemsMutex.withLock {
                if (expandedGroupIds.isEmpty()) return@withLock
                expandedGroupIds.clear()
                val items = historyItems ?: return@withLock
                _viewState.tryEmit(
                    viewStateValue().updateHistoryItems(
                        newHistoryItems = groupConsecutiveProfitItems(items),
                        replace = true
                    )
                )
            }
        }
    }

    fun unmergeGroup(groupId: String) {
        viewModelScope.launch {
            historyItemsMutex.withLock {
                if (expandedGroupIds.contains(groupId)) return@withLock
                expandedGroupIds.add(groupId)
                val items = historyItems ?: return@withLock
                _viewState.tryEmit(
                    viewStateValue().updateHistoryItems(
                        newHistoryItems = groupConsecutiveProfitItems(items),
                        replace = true
                    )
                )
            }
        }
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            is WalletEvent.AccountChanged -> {
                clearMainVariables()
                clearStakingHistoryVariables()
                clearUnstakedItemsVariables()
                clearStakedItemsVariables()
                AccountStore.activeAccountId?.let { activeAccountId ->
                    requestStakingState(activeAccountId)
                }
            }

            WalletEvent.BalanceChanged -> {
                _viewState.tryEmit(
                    viewStateValue().copy(
                        enableAddStakeButton = canAddStake && getTokenBalance() > BigInteger.ZERO
                    )
                )
            }

            WalletEvent.NetworkConnected -> {
                loadOrRefreshStakingData()
            }

            WalletEvent.TokensChanged,
            WalletEvent.BaseCurrencyChanged -> {
                token = TokenStore.getToken(tokenId) ?: token
                viewModelScope.launch {
                    historyItemsMutex.withLock {
                        val updatedItems = withContext(Dispatchers.Default) {
                            historyItems?.map { earnItem ->
                                earnItem.updateAmountInBaseCurrency()
                            }?.toMutableList()
                        }
                        historyItems = updatedItems
                        if (!updatedItems.isNullOrEmpty()) {
                            _viewState.tryEmit(
                                viewStateValue().updateHistoryItems(
                                    newHistoryItems = groupConsecutiveProfitItems(updatedItems),
                                    replace = true
                                )
                            )
                        }
                    }
                }
            }

            WalletEvent.StakingDataUpdated -> {
                AccountStore.stakingData?.let { stakingData ->
                    updateViewState(stakingData)
                    if (token == null || allLoadedOnce) return
                    loadOrRefreshStakingData()
                }
            }

            else -> {}
        }
    }

    override fun onCleared() {
        WalletCore.unregisterObserver(this)

        super.onCleared()
    }
}

class EarnViewModelFactory(private val tokenId: String) :
    ViewModelProvider.NewInstanceFactory() {
    override fun <T : ViewModel> create(modelClass: Class<T>): T = EarnViewModel(tokenId) as T
}
