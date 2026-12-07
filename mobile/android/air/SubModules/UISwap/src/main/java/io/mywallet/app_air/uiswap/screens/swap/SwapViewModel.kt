@file:Suppress("ktlint:standard:backing-property-naming")

package io.mywallet.app_air.uiswap.screens.swap

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import io.mywallet.app_air.uicomponents.extensions.collectFlow
import io.mywallet.app_air.uiswap.screens.swap.helpers.SwapHelpers
import io.mywallet.app_air.uiswap.screens.swap.models.SwapEstimateRequest
import io.mywallet.app_air.uiswap.screens.swap.models.SwapEstimateResponse
import io.mywallet.app_air.uiswap.screens.swap.models.SwapHint
import io.mywallet.app_air.uiswap.screens.swap.models.SwapInputState
import io.mywallet.app_air.uiswap.screens.swap.models.SwapUiInputState
import io.mywallet.app_air.uiswap.screens.swap.models.SwapWalletState
import io.mywallet.app_air.uiswap.screens.tokenTrade.TokenTradeSwap
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.utils.doubleAbsRepresentation
import io.mywallet.app_air.walletbasecontext.utils.toBigInteger
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletbasecontext.utils.withLocalizedNumbers
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcore.DEFAULT_SWAP_VERSION
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiTransferPayload
import io.mywallet.app_air.walletcore.moshi.IApiToken
import io.mywallet.app_air.walletcore.moshi.MApiCheckTransactionDraftOptions
import io.mywallet.app_air.walletcore.moshi.MApiCheckTransactionDraftResult
import io.mywallet.app_air.walletcore.moshi.MApiSubmitTransferOptions
import io.mywallet.app_air.walletcore.moshi.MApiSwapAsset
import io.mywallet.app_air.walletcore.moshi.MApiSwapBuildRequest
import io.mywallet.app_air.walletcore.moshi.MApiSwapCexCreateTransactionRequest
import io.mywallet.app_air.walletcore.moshi.MApiSwapCexCreateTransactionResponse
import io.mywallet.app_air.walletcore.moshi.MApiSwapCexEstimateResponse
import io.mywallet.app_air.walletcore.moshi.MApiSwapDefaults
import io.mywallet.app_air.walletcore.moshi.MApiSwapDefaultsRequest
import io.mywallet.app_air.walletcore.moshi.MApiSwapEstimateErrorResponse
import io.mywallet.app_air.walletcore.moshi.MApiSwapHistoryItem
import io.mywallet.app_air.walletcore.moshi.MApiSwapHistoryItemStatus
import io.mywallet.app_air.walletcore.moshi.MApiSwapMode
import io.mywallet.app_air.walletcore.moshi.MApiSwapPairAsset
import io.mywallet.app_air.walletcore.moshi.MApiSwapTransactionIds
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.moshi.MDieselStatus
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ActivityStore
import io.mywallet.app_air.walletcore.stores.AuthStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.math.BigDecimal
import java.math.BigInteger
import java.math.MathContext
import java.math.RoundingMode
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.distinctUntilChangedBy
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val NEAR_INTENTS_CEX_LABEL = "near-intents"

internal fun SwapInputState.clearingInvalidPair(
    preservedReceivingTokenId: String?
): SwapInputState = if (
    preservedReceivingTokenId != null &&
    tokenToReceive?.tokenId == preservedReceivingTokenId
) {
    copy(
        tokenToSend = null,
        tokenToSendMaxAmount = null,
        isFromAmountMax = false
    )
} else {
    copy(tokenToReceive = null)
}

internal enum class NativeFeeGate { Unknown, Insufficient, Ok }

/**
 * A missing fee is a failed estimate the SDK rejects at submit; the button shows an error for it.
 * Chains the wallet does not send from pay no fee here and always pass.
 */
internal fun resolveNativeFeeGate(
    fee: BigInteger?,
    nativeBalance: BigInteger,
    isSourceChainSupported: Boolean
): NativeFeeGate = when {
    !isSourceChainSupported -> NativeFeeGate.Ok
    fee == null -> NativeFeeGate.Unknown
    fee > nativeBalance -> NativeFeeGate.Insufficient
    else -> NativeFeeGate.Ok
}

class SwapViewModel :
    ViewModel(),
    WalletCore.EventObserver,
    TokenTradeSwap {

    /** Wallet State **/

    private val _walletStateFlow = MutableStateFlow(createWalletState())

    private fun createWalletState(): SwapWalletState? {
        val account = AccountStore.activeAccount ?: return null
        val assets = TokenStore.swapAssets ?: return null
        return SwapWalletState(
            accountId = account.accountId,
            addressByChain = account.addressByChain,
            balances = BalanceStore.getBalances(account.accountId) ?: emptyMap(),
            assets = assets
        )
    }

    /** Input State **/

    private val _inputStateFlow = MutableStateFlow(
        SwapInputState(
            tokenToSend = null,
            tokenToSendMaxAmount = null,
            tokenToReceive = null,
            amount = null,
            reverse = false,
            isFromAmountMax = false,
            slippage = 5f
        )
    )

    private data class DefaultTokensRequest(
        val sendingToken: MApiSwapAsset?,
        val receivingToken: MApiSwapAsset?
    )

    private var defaultTokensRequest: DefaultTokensRequest? = null
    private var didResolveDefaultTokens = false
    private val _defaultTokensAppliedFlow = MutableStateFlow(false)
    private var preservedReceivingTokenId: String? = null

    var shouldKeepSelectedPair = false

    fun setDefaultTokens(sendingToken: MApiSwapAsset?, receivingToken: MApiSwapAsset?) {
        if (defaultTokensRequest == null) {
            defaultTokensRequest = DefaultTokensRequest(sendingToken, receivingToken)
            preservedReceivingTokenId = if (sendingToken == null) receivingToken?.tokenId else null
        }
        resolveDefaultTokensIfNeeded()
    }

    private fun resolveDefaultTokensIfNeeded() {
        if (didResolveDefaultTokens) return
        val request = defaultTokensRequest ?: return
        val wallet = _walletStateFlow.value ?: return
        val account = AccountStore.activeAccount ?: return
        didResolveDefaultTokens = true

        if (request.sendingToken != null && request.receivingToken != null) {
            applyDefaultTokens(request.sendingToken, request.receivingToken)
            return
        }

        viewModelScope.launch {
            val defaults = try {
                WalletCore.call(
                    ApiMethod.Swap.ResolveSwapDefaults(
                        swapDefaultsRequest(account, wallet, request)
                    )
                )
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                MApiSwapDefaults(request.sendingToken, request.receivingToken)
            }
            val currentWallet = _walletStateFlow.value
            if (currentWallet == null || currentWallet.accountId != wallet.accountId) {
                didResolveDefaultTokens = false
                resolveDefaultTokensIfNeeded()
                return@launch
            }
            val assetsMap = currentWallet.assetsMap
            applyDefaultTokens(
                request.sendingToken ?: defaults.tokenIn?.let { assetsMap[it.tokenId] ?: it },
                request.receivingToken ?: defaults.tokenOut?.let { assetsMap[it.tokenId] ?: it }
            )
        }
    }

    private fun swapDefaultsRequest(
        account: MAccount,
        wallet: SwapWalletState,
        request: DefaultTokensRequest
    ): MApiSwapDefaultsRequest {
        val chainDisplay = account.chainDisplaySnapshot()
        val visibleChains = chainDisplay.visibleChains.map { it.key }
        val accountChains = visibleChains +
            chainDisplay.orderedChains.map { it.key }.filter { it !in visibleChains }
        val balancesUsdByTokenId = wallet.balances.mapNotNull { (tokenId, balance) ->
            val token = TokenStore.getToken(tokenId) ?: return@mapNotNull null
            val usd = token.priceUsd * balance.doubleAbsRepresentation(token.decimals)
            tokenId to if (usd.isFinite()) usd else 0.0
        }.toMap()
        return MApiSwapDefaultsRequest(
            tokenIn = request.sendingToken,
            tokenOut = request.receivingToken,
            accountChains = accountChains,
            network = account.network.value,
            balancesUsdByTokenId = balancesUsdByTokenId
        )
    }

    private fun applyDefaultTokens(tokenToSend: MApiSwapAsset?, tokenToReceive: MApiSwapAsset?) {
        val state = _inputStateFlow.value
        val resolvedTokenToSend = state.tokenToSend ?: tokenToSend
        _inputStateFlow.value = state.copy(
            tokenToSend = resolvedTokenToSend,
            tokenToSendMaxAmount = maxAvailableAmount(resolvedTokenToSend),
            tokenToReceive = state.tokenToReceive ?: tokenToReceive,
            isFromAmountMax = false
        )
        _defaultTokensAppliedFlow.value = true
    }

    /** Tokens UI State **/

    private val _simulatedSwapFlow = MutableStateFlow<SwapEstimateResponse?>(null)
    val simulatedSwapFlow = _simulatedSwapFlow.asStateFlow()

    val uiInputStateFlow: Flow<SwapUiInputState> = combine(
        _walletStateFlow,
        _inputStateFlow,
        _defaultTokensAppliedFlow,
        _simulatedSwapFlow
    ) { wallet, input, applied, estimate ->
        buildUiInputStateFlow(wallet, input, applied, quotedCex(input, estimate))
    }.filterNotNull()

    override val currentUiInputState: SwapUiInputState?
        get() = buildUiInputStateFlow(
            _walletStateFlow.value,
            _inputStateFlow.value,
            _defaultTokensAppliedFlow.value,
            quotedCex(_inputStateFlow.value, _simulatedSwapFlow.value)
        )

    private fun quotedCex(input: SwapInputState, estimate: SwapEstimateResponse?): Boolean? {
        if (estimate == null) return null
        if (estimate.request.tokenToSend.tokenId != input.tokenToSend?.tokenId ||
            estimate.request.tokenToReceive.tokenId != input.tokenToReceive?.tokenId
        ) {
            return null
        }
        return when {
            estimate.cex != null -> true
            estimate.dex != null -> false
            else -> null
        }
    }

    private fun buildUiInputStateFlow(
        walletOpt: SwapWalletState?,
        input: SwapInputState,
        defaultTokensApplied: Boolean = true,
        quotedCex: Boolean? = null
    ): SwapUiInputState? {
        val wallet = walletOpt ?: return null
        if (!defaultTokensApplied) return null
        return SwapUiInputState(
            wallet = wallet,
            input = input,
            quotedCex = quotedCex
        )
    }

    private val tokenPairsLoading = mutableSetOf<String>()
    private val tokenPairsCache = mutableMapOf<String, List<MApiSwapPairAsset>>()

    private suspend fun loadPairsIfNeeded(tokenId: String) {
        if (tokenPairsCache.contains(tokenId)) return
        if (!tokenPairsLoading.add(tokenId)) return

        var retryWhenBridgeReady = false
        try {
            val pairs = WalletCore.call(ApiMethod.Swap.SwapGetPairs(tokenId))

            tokenPairsCache[tokenId] = pairs.filter { it.tokenId != tokenId }
            validatePair()

            if (_loadingStatusFlow.value.needOpenSelectorAfterPairsLoading) {
                openTokenToReceiveSelector(_loadingStatusFlow.value.showUnsupportedReceivingAssets)
            }
        } catch (error: JSWebViewBridge.ApiError) {
            retryWhenBridgeReady = error.parsed.type == MBridgeError.Type.BRIDGE_INTERRUPTED
        } finally {
            tokenPairsLoading.remove(tokenId)
        }

        if (retryWhenBridgeReady) {
            WalletCore.doOnBridgeReady {
                viewModelScope.launch {
                    if (_inputStateFlow.value.tokenToSend?.tokenId == tokenId) {
                        loadPairsIfNeeded(tokenId)
                    }
                }
            }
        }
    }

    private fun maxAvailableAmount(token: IApiToken?): String? {
        val token = token ?: return null
        _walletStateFlow.value?.balances?.get(token.tokenId).let { available ->
            return available?.toString(
                decimals = token.decimals,
                currency = token.symbol ?: "",
                currencyDecimals = available.balanceDecimalsCount(token),
                showPositiveSign = false,
                rounding = RoundingMode.DOWN
            )
        }
    }

    fun isReverse() = _inputStateFlow.value.reverse

    fun openTokenToSendSelector() {
        cancelScheduledSelectorOpen()

        _walletStateFlow.value?.assets?.let {
            _eventsFlow.tryEmit(Event.ShowSelector(it, mode = Mode.SEND))
        }
    }

    fun openTokenToReceiveSelector(showUnsupportedAssets: Boolean = false) {
        cancelScheduledSelectorOpen()

        val state = _inputStateFlow.value
        val pairs = tokenPairsCache[state.tokenToSend?.tokenId]

        if (state.tokenToSend == null ||
            (!showUnsupportedAssets && state.shouldShowAllPairsToBuy)
        ) {
            _walletStateFlow.value?.assets?.let {
                _eventsFlow.tryEmit(Event.ShowSelector(it, mode = Mode.RECEIVE))
            }
        } else if (pairs != null) {
            _walletStateFlow.value?.let { wallet ->
                val supportedTokenIds = pairs.map { it.tokenId }.toMutableSet()
                if (showUnsupportedAssets && state.shouldShowAllPairsToBuy) {
                    wallet.assets.filter { asset ->
                        asset.chain == state.tokenToSend.chain &&
                            asset.tokenId != state.tokenToSend.tokenId
                    }.forEach { supportedTokenIds.add(it.tokenId) }
                }
                if (showUnsupportedAssets) {
                    supportedTokenIds.retainAll(
                        wallet.assets.filter { wallet.isSupportedChain(it.mBlockchain) }
                            .map { it.tokenId }.toSet()
                    )
                }
                _eventsFlow.tryEmit(
                    Event.ShowSelector(
                        if (showUnsupportedAssets) {
                            wallet.assets
                        } else {
                            pairs.mapNotNull {
                                wallet.assetsMap[it.tokenId]
                            }
                        },
                        mode = Mode.RECEIVE,
                        supportedAssetTokenIds = supportedTokenIds.takeIf { showUnsupportedAssets }
                    )
                )
            }
        } else {
            _loadingStatusFlow.value = _loadingStatusFlow.value.copy(
                needOpenSelectorAfterPairsLoading = true,
                showUnsupportedReceivingAssets = showUnsupportedAssets
            )
        }
    }

    fun openSwapConfirmation(addressToReceive: String?) {
        val estimated = _simulatedSwapFlow.value ?: return
        val currentKey = buildUiInputStateFlow(_walletStateFlow.value, _inputStateFlow.value)?.key
        if (estimated.request.key != currentKey) return

        if (!estimated.request.tokenToReceiveIsSupported && addressToReceive.isNullOrEmpty()) {
            _eventsFlow.tryEmit(Event.ShowAddressToReceiveInput(estimated))
            return
        }

        _eventsFlow.tryEmit(
            Event.ShowConfirm(
                request = estimated,
                addressToReceive = addressToReceive
            )
        )
    }

    private fun calcSwapMaxBalance(fallbackToMax: Boolean = false): BigInteger =
        SwapHelpers.calcSwapMaxBalance(
            _inputStateFlow.value.tokenToSend,
            _inputStateFlow.value.tokenToReceive,
            _walletStateFlow.value?.addressByChain,
            _walletStateFlow.value?.balances,
            _simulatedSwapFlow.value,
            fallbackToMax
        )

    val tokenToSendMaxAmount: String?
        get() {
            return _inputStateFlow.value.tokenToSendMaxAmount
        }

    override val tokenToSendMaxBalance: BigInteger
        get() = calcSwapMaxBalance(fallbackToMax = true)

    val tokenToReceive: IApiToken?
        get() {
            return _inputStateFlow.value.tokenToReceive
        }

    val tokenToSendAsset: MApiSwapAsset?
        get() {
            val token = _inputStateFlow.value.tokenToSend ?: return null
            return token as? MApiSwapAsset ?: _walletStateFlow.value?.assetsMap?.get(token.tokenId)
        }

    val sellingAmountInput: Double?
        get() = _inputStateFlow.value.takeIf { !it.reverse }?.amount?.toDoubleOrNull()

    override fun tokenToSendSetMaxAmount() {
        cancelScheduledSelectorOpen()

        val token = _inputStateFlow.value.tokenToSend ?: return
        val available = calcSwapMaxBalance(fallbackToMax = true)
        _inputStateFlow.value = _inputStateFlow.value.copy(
            tokenToSendMaxAmount = available.toString(
                decimals = token.decimals,
                currency = token.symbol ?: "",
                currencyDecimals = available.balanceDecimalsCount(token),
                showPositiveSign = false,
                rounding = RoundingMode.DOWN
            ),
            amount = CoinUtils.toDecimalString(available, token.decimals),
            reverse = false,
            isFromAmountMax = true
        )
    }

    override fun onTokenToSendAmountInput(amount: CharSequence?) {
        cancelScheduledSelectorOpen()

        val state = _inputStateFlow.value
        _inputStateFlow.value = state.copy(
            amount = amount?.toString(),
            reverse = false,
            isFromAmountMax = false
        )
    }

    override fun onTokenToReceiveAmountInput(amount: CharSequence?) {
        cancelScheduledSelectorOpen()

        val state = _inputStateFlow.value
        _inputStateFlow.value = state.copy(
            amount = amount?.toString(),
            reverse = true,
            isFromAmountMax = false
        )
    }

    override fun setTokenToSend(asset: IApiToken) {
        cancelScheduledSelectorOpen()

        val state = _inputStateFlow.value
        val keepReverse = state.reverse && (asset.mBlockchain?.canSwapByBuyAmount ?: false)
        val amount = if (state.reverse && !keepReverse) {
            val currentKey = buildUiInputStateFlow(_walletStateFlow.value, state)?.key
            _simulatedSwapFlow.value
                ?.takeIf { it.request.key == currentKey }
                ?.fromAmountDecimalStr
        } else {
            state.amount
        }
        if (asset.tokenId != state.tokenToReceive?.tokenId) {
            _inputStateFlow.value = state.copy(
                tokenToSend = asset,
                tokenToSendMaxAmount = maxAvailableAmount(asset),
                amount = amount,
                reverse = keepReverse,
                isFromAmountMax = false
            )
            validatePair()
        } else {
            _inputStateFlow.value = state.copy(
                tokenToSend = asset,
                tokenToSendMaxAmount = maxAvailableAmount(asset),
                tokenToReceive = state.tokenToSend,
                amount = amount,
                reverse = keepReverse,
                isFromAmountMax = false
            )
        }
    }

    fun setSlippage(slippage: Float) {
        _inputStateFlow.value = _inputStateFlow.value.copy(slippage = slippage)
    }

    private fun validatePair() {
        val state = _inputStateFlow.value
        if (shouldKeepSelectedPair || state.shouldShowAllPairs) return
        val pairs = tokenPairsCache[state.tokenToSend?.tokenId]
        if (pairs != null && state.tokenToReceive != null) {
            if (pairs.find { it.tokenId == state.tokenToReceive.tokenId } == null) {
                _inputStateFlow.value = state.clearingInvalidPair(preservedReceivingTokenId)
                _eventsFlow.tryEmit(Event.ClearEstimateLayout)
            }
        }
    }

    override fun setTokenToReceive(asset: IApiToken?) {
        cancelScheduledSelectorOpen()

        _inputStateFlow.value = _inputStateFlow.value.copy(tokenToReceive = asset)
    }

    fun setAmount(amount: Double) {
        _inputStateFlow.value = _inputStateFlow.value.copy(
            amount = BigDecimal.valueOf(amount).toPlainString(),
            reverse = false
        )
    }

    fun setBuyingAmount(amount: Double) {
        _inputStateFlow.value = _inputStateFlow.value.copy(
            amount = BigDecimal.valueOf(amount).toPlainString(),
            reverse = true
        )
    }

    fun swapTokens() {
        cancelScheduledSelectorOpen()

        val state = _inputStateFlow.value
        val newAmount =
            if (state.isCex) {
                getLastResponse()?.cex?.toAmount?.let {
                    if (it > BigDecimal.ZERO) it.toPlainString() else null
                }
            } else {
                state.amount
            }
        // After swapping, the new sell token is the previous tokenToReceive; only enable
        // reverse (buy-amount) mode if that chain can be estimated from the buy amount.
        val newReverse = state.isSameChainSwap && !state.isCex && !state.reverse &&
            (state.tokenToReceive?.mBlockchain?.canSwapByBuyAmount ?: false)
        _inputStateFlow.value = state.copy(
            tokenToSend = state.tokenToReceive,
            tokenToSendMaxAmount = maxAvailableAmount(state.tokenToReceive),
            tokenToReceive = state.tokenToSend,
            amount = newAmount,
            reverse = newReverse,
            isFromAmountMax = false
        )
    }

    fun getLastResponse(): SwapEstimateResponse? = _simulatedSwapFlow.value

    val shouldAuthorizeDiesel: Boolean
        get() {
            _simulatedSwapFlow.value?.let {
                return it.explainedFee.isGasless &&
                    it.dex?.dieselStatus == MDieselStatus.NOT_AUTHORIZED
            }
            return false
        }

    /** Swap Estimate **/

    private companion object {
        private const val TIME_LIMIT = 1000L
        private const val DELAY_NORMAL = 1500L
        private const val DELAY_ERROR = 1000L
        private const val DELAY_ERROR_MAX = 32000L

        // Far past any ceiling worth setting: it clamps the multiplication,
        // it does not cap the delay.
        private const val DELAY_ERROR_MAX_SAFE_DOUBLINGS = 32

        /**
         * How long to wait after an estimate that did not produce a quote.
         *
         * The refresh exists to follow a moving market, and a failing estimate is not following
         * anything: a pair with no route, or an amount the network fee already exceeds, answers the
         * same way however often it is asked. A run of failures therefore stretches the gap instead
         * of holding at the shortest one in the loop, and the first retry stays quick because a
         * single failure is most cheaply explained as a blip.
         */
        private fun estimateRetryDelay(failedAttempts: Int): Long {
            val doublings = minOf(maxOf(failedAttempts - 1, 0), DELAY_ERROR_MAX_SAFE_DOUBLINGS)
            return minOf(DELAY_ERROR * (1L shl doublings), DELAY_ERROR_MAX)
        }
    }

    fun doSend(enclaveToken: String, response: SwapEstimateResponse, addressToReceive: String?) {
        viewModelScope.launch {
            callSubmit(enclaveToken, response, addressToReceive)
        }
    }

    private var lastSimulationTime: Long = 0L
    private var subscriptionScope: CoroutineScope? = null

    // The estimate loop exists while the form has something to ask about and somebody to answer to.
    // Keeping the second half a flow rather than a flag makes the loop a function of both, so there
    // is no pair of transitions that can disagree about whether it should be running.
    private val isAppInForegroundFlow = MutableStateFlow(true)

    private fun subscribe(state: SwapUiInputState, isAppInForeground: Boolean) {
        unsubscribe()
        val tokenToSend = state.tokenToSend
        val tokenToReceive = state.tokenToReceive
        val amount = state.amount
        if (tokenToSend != null && tokenToReceive != null && amount != null) {
            // A form nobody is looking at has no quote to keep fresh. The estimate already on screen
            // stays as it is, and the loop starts over from the same inputs on the way back.
            if (!isAppInForeground) return
            val scope = CoroutineScope(Dispatchers.IO)
            subscriptionScope = scope
            scope.launch {
                val currentTime = System.currentTimeMillis()
                val timeSinceLastSimulation = currentTime - lastSimulationTime
                if (timeSinceLastSimulation < TIME_LIMIT) {
                    delay(TIME_LIMIT - timeSinceLastSimulation)
                }
                // The loop lives as long as one set of inputs does - `subscribe` cancels and
                // restarts it whenever they change - so the run of failures is scoped to the
                // request that produced it and an edit always starts over at the full rate.
                var failedAttempts = 0

                while (isActive) {
                    lastSimulationTime = System.currentTimeMillis()

                    try {
                        val canQuoteCrossChainDex = state.tokenToSendIsSupported &&
                            state.tokenToReceiveIsSupported &&
                            (
                                tokenToSend.mBlockchain?.name?.let {
                                    MBlockchain.isEvmChain(it)
                                } == true
                                ) &&
                            (
                                tokenToReceive.mBlockchain?.name?.let {
                                    MBlockchain.isEvmChain(it)
                                } == true
                                )
                        val dieselReserve = if (state.isFromAmountMax) {
                            SwapHelpers.gaslessDieselReserve(tokenToSend, _simulatedSwapFlow.value)
                        } else {
                            null
                        }
                        val request = SwapEstimateRequest.create(
                            key = state.key,
                            tokenToSend = tokenToSend,
                            nativeTokenToSend = state.nativeTokenToSend,
                            nativeTokenToSendBalance = CoinUtils.toDecimalString(
                                state.nativeTokenToSendBalance,
                                state.nativeTokenToSend?.decimals ?: 0
                            ),
                            tokenToReceive = tokenToReceive,
                            wallet = state.wallet,
                            amount = if (state.isFromAmountMax) {
                                if (
                                    (state.isCex && !canQuoteCrossChainDex) ||
                                    dieselReserve != null
                                ) {
                                    calcSwapMaxBalance(true)
                                } else {
                                    // The unified quote resolves DEX max from the full source balance.
                                    _walletStateFlow.value?.balances?.get(state.tokenToSend.tokenId)
                                        ?: BigInteger.ZERO
                                }
                            } else {
                                amount
                            },
                            reverse = state.reverse,
                            slippage = state.slippage,
                            // A quote of the reserve-adjusted amount must not be widened back to the whole balance
                            isFromAmountMax = state.isFromAmountMax &&
                                (!state.isCex || canQuoteCrossChainDex) &&
                                dieselReserve == null,
                            prevEst = _simulatedSwapFlow.value
                        ) ?: run {
                            Logger.e(
                                Logger.LogTag.SWAP,
                                "Estimate skipped: token metadata is incomplete " +
                                    "from=${tokenToSend.tokenId} to=${tokenToReceive.tokenId}"
                            )
                            _simulatedSwapFlow.value = null
                            return@launch
                        }

                        val response = callEstimate(request)
                        var shouldRequoteNow = false
                        val wasApplied = withContext(Dispatchers.Main.immediate) {
                            val currentState = buildUiInputStateFlow(
                                _walletStateFlow.value,
                                _inputStateFlow.value
                            )
                            if (!isActive ||
                                subscriptionScope !== scope ||
                                currentState?.wallet?.accountId != request.wallet.accountId ||
                                currentState.key != request.key
                            ) {
                                return@withContext false
                            }

                            _simulatedSwapFlow.value = response
                            val available = calcSwapMaxBalance(fallbackToMax = true)
                            _inputStateFlow.value = _inputStateFlow.value.copy(
                                tokenToSendMaxAmount = available.toString(
                                    decimals = request.tokenToSend.decimals,
                                    currency = request.tokenToSend.symbol ?: "",
                                    currencyDecimals = available.balanceDecimalsCount(
                                        request.tokenToSend
                                    ),
                                    showPositiveSign = false,
                                    rounding = RoundingMode.DOWN
                                )
                            )
                            val inputAmount = CoinUtils.fromDecimal(
                                _inputStateFlow.value.amount,
                                request.tokenToSend.decimals
                            )
                            if (_inputStateFlow.value.isFromAmountMax && inputAmount != available) {
                                tokenToSendSetMaxAmount()
                            }
                            // Max keeps one key, so a quote that does not leave the diesel reserve is requoted at once
                            shouldRequoteNow = response.error == null &&
                                _inputStateFlow.value.isFromAmountMax &&
                                SwapHelpers.gaslessDieselReserve(request.tokenToSend, response) !=
                                null &&
                                request.amount != available

                            true
                        }
                        if (!wasApplied) return@launch

                        if (shouldRequoteNow) {
                            continue
                        } else if (response.error != null) {
                            failedAttempts++
                            delay(estimateRetryDelay(failedAttempts))
                        } else {
                            failedAttempts = 0
                            delay(DELAY_NORMAL)
                        }
                        continue
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        Logger.e(
                            Logger.LogTag.SWAP,
                            "Estimate loop failed from=${tokenToSend.tokenId} " +
                                "to=${tokenToReceive.tokenId} error=${e.javaClass.simpleName}"
                        )
                        if (isActive && _simulatedSwapFlow.value?.request?.key != state.key) {
                            _simulatedSwapFlow.value = null
                        }
                    }
                    failedAttempts++
                    delay(estimateRetryDelay(failedAttempts))
                }
            }
        } else {
            _simulatedSwapFlow.value = null
        }
    }

    private fun unsubscribe() {
        subscriptionScope?.cancel()
        subscriptionScope = null
    }

    /** Loading **/

    data class LoadingState(
        val needOpenSelectorAfterPairsLoading: Boolean = false,
        val showUnsupportedReceivingAssets: Boolean = false
    )

    private val _loadingStatusFlow = MutableStateFlow(LoadingState())

    private fun cancelScheduledSelectorOpen() {
        if (_loadingStatusFlow.value.needOpenSelectorAfterPairsLoading) {
            _loadingStatusFlow.value = _loadingStatusFlow.value.copy(
                needOpenSelectorAfterPairsLoading = false
            )
        }
    }

    /** Events **/

    private val _eventsFlow =
        MutableSharedFlow<Event>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val eventsFlow = _eventsFlow.asSharedFlow()

    enum class Mode { SEND, RECEIVE }

    sealed class Event {
        data class ShowSelector(
            val assets: List<MApiSwapAsset>,
            val mode: Mode,
            val supportedAssetTokenIds: Set<String>? = null
        ) : Event()

        data class ShowConfirm(val request: SwapEstimateResponse, val addressToReceive: String?) :
            Event()

        data class ShowAddressToReceiveInput(val request: SwapEstimateResponse) : Event()

        data class ShowAddressToSend(
            val estimate: SwapEstimateResponse,
            val response: MApiSwapCexCreateTransactionResponse,
            val cex: MApiSwapHistoryItem.Cex
        ) : Event()

        data class SwapComplete(
            val success: Boolean,
            val activity: MApiTransaction? = null,
            val error: MBridgeError? = null,
            val isOnchain: Boolean = false
        ) : Event()

        data class MfaRequested(
            val requestHash: String,
            val swapId: String?,
            val estimate: SwapEstimateResponse
        ) : Event()

        data object ClearEstimateLayout : Event()
    }

    /** UI Status **/

    data class UiStatus(
        val tokenToSend: FieldState,
        val tokenToReceive: FieldState,
        val button: ButtonState
    )

    data class FieldState(val isError: Boolean = false, val isLoading: Boolean = false)

    enum class ButtonStatus {
        WaitAmount,
        WaitToken,
        WaitNetwork,

        Loading,
        Error,

        LessThanMinCex,
        MoreThanMaxCex,
        AuthorizeDiesel,
        PendingPreviousDiesel,

        NotEnoughNativeToken,
        NotEnoughToken,

        Ready;

        val isEnabled: Boolean
            get() = this == Ready || this == AuthorizeDiesel

        val isLoading: Boolean
            get() = this == Loading
    }

    data class ButtonState(val status: ButtonStatus, val title: String = "")

    val uiStatusFlow: Flow<UiStatus> =
        combine(uiInputStateFlow, simulatedSwapFlow, _loadingStatusFlow, this::getUiState)

    private val hintInputFlow = combine(uiInputStateFlow, simulatedSwapFlow) { state, est ->
        state to est?.takeIf { it.request.key == state.key }
    }

    internal val swapScreenHintFlow = getHintFlow()
    internal val tradeScreenHintFlow = getHintFlow(isTrade = true)

    private fun getHintFlow(isTrade: Boolean = false) = hintInputFlow.map { (state, estimate) ->
        val hint = SwapHint.resolve(state, estimate)
        val message = if (hint == null && estimate != null) {
            getQuoteHintText(estimate, isTrade)
        } else {
            null
        }
        val promo = estimate?.hint?.takeIf {
            !isTrade && hint == null && estimate.error == null &&
                (it.type == "oneToOneOffer" || it.type == "oneToOneUnavailable") &&
                it.title != null && it.description != null
        }
        Triple(hint, message, promo)
    }.distinctUntilChanged()

    private fun getQuoteHintText(estimate: SwapEstimateResponse, isTrade: Boolean): String? {
        val hint = estimate.hint ?: return null
        if (estimate.error != null) return null
        if (hint.type == "betterRate") {
            val amount = hint.additionalAmount?.toBigDecimalOrNull() ?: return null
            val value = amount.round(
                MathContext(2, RoundingMode.UP)
            ).stripTrailingZeros().toPlainString()
            val symbol = hint.symbol ?: return null
            return LocaleController.getStringWithKeyValues(
                "Better rate is available if you add %amount% %symbol% for network fee.",
                listOf("%amount%" to value, "%symbol%" to symbol)
            )
        }
        if (hint.type == "betterRateMinimum") {
            val minimum = hint.minimumAmount ?: return null
            val symbol = hint.symbol ?: return null
            return LocaleController.getStringWithKeyValues(
                "\$swap_better_rate_minimum",
                listOf("%value%" to "${minimum.withLocalizedNumbers} $symbol")
            )
        }
        if (isTrade || hint.type != "oneToOne") return null
        val token = estimate.request.tokenToSend
        val decimals = token.decimals
        val minimum = CoinUtils.fromDecimal(hint.minimumAmount, decimals) ?: return null
        val amount = minimum.toString(
            decimals = decimals,
            currency = token.symbol.orEmpty(),
            currencyDecimals = 2,
            showPositiveSign = false,
            rounding = RoundingMode.UP,
            localizedDigits = true,
            zeroCountSubscriptMinCount = null
        )
        return LocaleController.getStringWithKeyValues(
            "\$swap_one_to_one",
            listOf("%value%" to amount)
        )
    }

    private fun getUiState(
        assets: SwapUiInputState,
        est: SwapEstimateResponse?,
        loading: LoadingState
    ): UiStatus {
        val buttonState = getButtonState(assets, est, loading)
        val isEstimateStale = est?.let { it.request.key != assets.key } ?: true

        return UiStatus(
            button = buttonState,
            tokenToSend = FieldState(
                isError = buttonState.status == ButtonStatus.NotEnoughToken ||
                    buttonState.status == ButtonStatus.LessThanMinCex ||
                    buttonState.status == ButtonStatus.MoreThanMaxCex,
                isLoading = assets.reverse && isEstimateStale
            ),
            tokenToReceive = FieldState(isLoading = !assets.reverse && isEstimateStale)
        )
    }

    private fun getButtonState(
        state: SwapUiInputState,
        est: SwapEstimateResponse?,
        loading: LoadingState
    ): ButtonState {
        if (loading.needOpenSelectorAfterPairsLoading) {
            return ButtonState(ButtonStatus.Loading)
        }

        val tokenToSend = state.tokenToSend ?: return ButtonState(
            ButtonStatus.WaitToken,
            LocaleController.getString("Select Token")
        )

        val tokenToReceive = state.tokenToReceive ?: return ButtonState(
            ButtonStatus.WaitToken,
            LocaleController.getString("Select Token")
        )

        val inputAmount = state.amount ?: return ButtonState(
            ButtonStatus.WaitAmount,
            LocaleController.getString("Enter Amount")
        )

        if (inputAmount == BigInteger.ZERO) {
            return ButtonState(
                ButtonStatus.WaitAmount,
                LocaleController.getString("Enter Amount")
            )
        }

        val estimated = est ?: run {
            return if (WalletCore.isConnected()) {
                ButtonState(ButtonStatus.Loading)
            } else {
                ButtonState(
                    ButtonStatus.WaitNetwork,
                    LocaleController.getString("Waiting for Network")
                )
            }
        }
        if (estimated.request.key != state.key) {
            return ButtonState(ButtonStatus.Loading)
        }
        // The build sells what the quote sold, so a gasless Max waits for a quote of the amount on screen
        if (state.isFromAmountMax && estimated.request.amount != state.amount &&
            SwapHelpers.gaslessDieselReserve(estimated.request.tokenToSend, estimated) != null
        ) {
            return ButtonState(ButtonStatus.Loading)
        }

        val sendAmount = estimated.fromAmount ?: BigInteger.ZERO
        if (estimated.fromAmountMin != null && sendAmount < estimated.fromAmountMin) {
            return ButtonState(
                ButtonStatus.LessThanMinCex,
                LocaleController.getString("\$min_value").replace(
                    "%value%",
                    estimated.fromAmountMin.toString(
                        decimals = tokenToSend.decimals,
                        currency = tokenToSend.symbol ?: "",
                        currencyDecimals = estimated.fromAmountMin.balanceDecimalsCount(
                            tokenToSend
                        ),
                        showPositiveSign = false,
                        // So the shown minimum passes the limit
                        rounding = RoundingMode.UP
                    )
                )
            )
        }

        estimated.fromAmountMax?.let { maxAmount ->
            if (sendAmount > maxAmount) {
                return ButtonState(
                    ButtonStatus.MoreThanMaxCex,
                    LocaleController.getStringWithKeyValues(
                        "Max %amount%",
                        listOf(
                            "%amount%" to maxAmount.toString(
                                decimals = tokenToSend.decimals,
                                currency = tokenToSend.symbol ?: "",
                                currencyDecimals = maxAmount.balanceDecimalsCount(
                                    tokenToSend
                                ),
                                showPositiveSign = false,
                                rounding = RoundingMode.DOWN
                            )
                        )
                    )
                )
            }
        }

        if (sendAmount > calcSwapMaxBalance() && state.tokenToSendIsSupported) {
            return ButtonState(
                ButtonStatus.NotEnoughToken,
                LocaleController.getString("Insufficient Balance")
            )
        }

        estimated.error?.let {
            when (it) {
                MBridgeError.Type.AXIOS_ERROR -> return ButtonState(
                    ButtonStatus.WaitNetwork,
                    LocaleController.getString("Waiting for Network")
                )

                MBridgeError.Type.INSUFFICIENT_BALANCE -> {
                    val walletBalance =
                        est.request.wallet.balances[est.request.tokenToSend.tokenId]
                            ?: BigInteger.ZERO
                    val requestAmount = estimated.fromAmount ?: estimated.request.amount
                    return if (walletBalance >= requestAmount && state.tokenToSendIsSupported) {
                        ButtonState(
                            ButtonStatus.NotEnoughNativeToken,
                            state.nativeTokenToSend?.symbol?.let { symbol ->
                                LocaleController.getStringWithKeyValues(
                                    "Insufficient %symbol% Balance",
                                    listOf("%symbol%" to symbol)
                                )
                            } ?: LocaleController.getString("Insufficient Balance")
                        )
                    } else {
                        ButtonState(
                            ButtonStatus.NotEnoughToken,
                            LocaleController.getString("Insufficient Balance")
                        )
                    }
                }

                MBridgeError.Type.PAIR_NOT_FOUND -> return ButtonState(
                    ButtonStatus.Error,
                    LocaleController.getString("Unsupported Pair")
                )

                MBridgeError.Type.TOO_SMALL_AMOUNT,
                MBridgeError.Type.INSUFFICIENT_LIQUIDITY,
                MBridgeError.Type.SWAP_QUOTE_UNAVAILABLE,
                MBridgeError.Type.SWAP_ROUTERS_UNAVAILABLE,
                MBridgeError.Type.SLIPPAGE_ERROR -> return ButtonState(
                    ButtonStatus.Error,
                    it.toShortLocalized ?: ""
                )

                // An unexpected error says nothing about the swap, so a shortage of the typed amount is shown instead
                else -> return if (
                    !estimated.request.reverse &&
                    estimated.request.amount > calcSwapMaxBalance() &&
                    state.tokenToSendIsSupported
                ) {
                    ButtonState(
                        ButtonStatus.NotEnoughToken,
                        LocaleController.getString("Insufficient Balance")
                    )
                } else {
                    ButtonState(
                        ButtonStatus.Error,
                        LocaleController.getString("Unexpected Error")
                    )
                }
            }
        }

        val nativeFeeGate = resolveNativeFeeGate(
            fee = estimated.fee,
            nativeBalance = state.nativeTokenToSendBalance,
            isSourceChainSupported = state.tokenToSendIsSupported
        )
        if (nativeFeeGate == NativeFeeGate.Unknown) {
            return ButtonState(
                ButtonStatus.Error,
                LocaleController.getString("Unexpected Error")
            )
        }
        if (nativeFeeGate == NativeFeeGate.Insufficient) {
            if (estimated.explainedFee.isGasless) {
                if (shouldAuthorizeDiesel) {
                    return ButtonState(
                        ButtonStatus.AuthorizeDiesel,
                        LocaleController.getStringWithKeyValues(
                            "Authorize %token% fee",
                            listOf("%token%" to (tokenToSend.symbol ?: ""))
                        )
                    )
                }
                if (_simulatedSwapFlow.value?.dex?.dieselStatus == MDieselStatus.PENDING_PREVIOUS) {
                    return ButtonState(
                        ButtonStatus.PendingPreviousDiesel,
                        LocaleController.getString("Pending previous fee")
                    )
                }
                if (calcSwapMaxBalance(fallbackToMax = false) == BigInteger.ZERO) {
                    // Insufficient Balance in gasless mode
                    return ButtonState(
                        ButtonStatus.NotEnoughNativeToken,
                        LocaleController.getString("Insufficient Balance")
                    )
                }
            } else {
                return ButtonState(
                    ButtonStatus.NotEnoughNativeToken,
                    state.nativeTokenToSend?.symbol?.let {
                        LocaleController.getStringWithKeyValues(
                            "Insufficient %symbol% Balance",
                            listOf("%symbol%" to it)
                        )
                    } ?: LocaleController.getString("Insufficient Balance")
                )
            }
        }

        return ButtonState(
            ButtonStatus.Ready,
            LocaleController.getStringWithKeyValues(
                "Swap %from% to %to%",
                listOf(
                    "%from%" to (tokenToSend.symbol ?: ""),
                    "%to%" to (tokenToReceive.symbol ?: "")
                )
            )
        )
    }

    /** API **/

    private var lastLoggedEstimateError: String? = null

    private suspend fun finishCexEstimate(
        request: SwapEstimateRequest,
        cex: MApiSwapCexEstimateResponse
    ): SwapEstimateResponse {
        if (cex.route != null && cex.route != "cex") {
            return SwapEstimateResponse(
                request = request,
                dex = null,
                cex = null,
                fee = null,
                realFee = null,
                error = MBridgeError.Type.UNKNOWN
            )
        }
        cex.error?.let {
            return SwapEstimateResponse(
                request = request,
                dex = null,
                cex = null,
                fee = null,
                realFee = null,
                error = it,
                hint = cex.hint,
                debugSummary = cex.debug?.summary
            )
        }

        var transactionDraft: MApiCheckTransactionDraftResult? = null
        val needEstFee = request.wallet.isSupportedChain(request.tokenToSend.mBlockchain)
        if (needEstFee) {
            val estFeeAddress = request.tokenToSend.mBlockchain?.feeCheckAddress
                ?: throw NotImplementedError()
            val estAmount =
                if (request.tokenToSend.isBlockchainNative && request.amount > BigInteger.ZERO) {
                    request.amount
                } else {
                    BigInteger.ONE
                }
            try {
                transactionDraft = WalletCore.call(
                    ApiMethod.Transfer.CheckTransactionDraft(
                        request.tokenToSendChain,
                        MApiCheckTransactionDraftOptions(
                            accountId = request.wallet.accountId,
                            toAddress = estFeeAddress,
                            amount = estAmount,
                            stateInit = null,
                            tokenAddress = if (!request.tokenToSend.isBlockchainNative) {
                                request.tokenToSend.tokenAddress
                            } else {
                                null
                            },
                            payload = null,
                            allowGasless = null
                        )
                    )
                )
            } catch (apiError: JSWebViewBridge.ApiError) {
                val draft = apiError.parsedResult as? MApiCheckTransactionDraftResult
                transactionDraft = draft?.takeIf {
                    apiError.parsed.type == MBridgeError.Type.INSUFFICIENT_BALANCE
                }
            }
        }

        val fee = transactionDraft?.fullNativeFee
        var pricedCex = cex
        if (request.usesUnifiedQuote && request.isFromAmountMax &&
            request.tokenToSend.isBlockchainNative && fee != null
        ) {
            val balance = request.wallet.balances[request.tokenToSend.tokenId] ?: BigInteger.ZERO
            val spendable = balance - fee
            if (spendable > BigInteger.ZERO) {
                val amount = CoinUtils.toBigDecimal(spendable, request.tokenToSend.decimals)
                if (amount != cex.fromAmount) {
                    val adjustedRequest = request.estimateRequestCex.copy(
                        fromAmount = amount,
                        cexLabel = cex.cexLabel
                    )
                    pricedCex = WalletCore.call(
                        ApiMethod.Swap.SwapCexEstimate(request.wallet.accountId, adjustedRequest)
                    )
                    if (pricedCex.route != null && pricedCex.route != "cex") {
                        throw IllegalStateException(
                            "Expected CEX quote after reserving the network fee"
                        )
                    }
                }
            }
        }
        pricedCex.error?.let { error ->
            return SwapEstimateResponse(
                request = request,
                dex = null,
                cex = null,
                fee = fee,
                realFee = transactionDraft?.realNativeFee,
                error = error,
                hint = pricedCex.hint,
                debugSummary = pricedCex.debug?.summary
            )
        }
        return SwapEstimateResponse(
            request = request,
            dex = null,
            cex = pricedCex,
            fee = fee,
            realFee = transactionDraft?.realNativeFee,
            error = if (needEstFee && fee == null) MBridgeError.Type.UNKNOWN else null,
            hint = pricedCex.hint,
            debugSummary = pricedCex.debug?.summary
        )
    }

    private suspend fun callEstimate(request: SwapEstimateRequest): SwapEstimateResponse {
        try {
            if (!request.usesUnifiedQuote) {
                val cex = WalletCore.call(
                    ApiMethod.Swap.SwapCexEstimate(
                        request.wallet.accountId,
                        request.estimateRequestCex
                    )
                )
                return finishCexEstimate(request, cex)
            } else {
                try {
                    val dex = WalletCore.call(
                        ApiMethod.Swap.SwapEstimate(
                            request.wallet.accountId,
                            request.estimateRequestDex
                        )
                    )
                    val fee = dex.networkFeeValue.toBigInteger(request.nativeTokenToSend.decimals)
                    val realFee = dex.realNetworkFeeValue?.toBigInteger(
                        request.nativeTokenToSend.decimals
                    )
                    return SwapEstimateResponse(
                        request = request,
                        dex = dex,
                        cex = null,
                        fee = fee,
                        realFee = realFee,
                        error = null,
                        hint = dex.hint,
                        debugSummary = dex.debug?.summary
                    )
                } catch (apiError: JSWebViewBridge.ApiError) {
                    val raw = apiError.raw
                    val route = raw?.let {
                        try {
                            JSONObject(it).optString("route")
                        } catch (_: Exception) {
                            ""
                        }
                    }
                    if (route == "cex") {
                        val body = raw
                        val cex = MApiSwapCexEstimateResponse.fromRaw(body)
                            ?: return SwapEstimateResponse(
                                request = request,
                                dex = null,
                                cex = null,
                                fee = null,
                                realFee = null,
                                error = MBridgeError.Type.UNKNOWN
                            )
                        return finishCexEstimate(request, cex)
                    }
                    throw apiError
                }
            }
        } catch (apiError: JSWebViewBridge.ApiError) {
            if (apiError.parsed.type == MBridgeError.Type.UNKNOWN &&
                apiError.message != lastLoggedEstimateError
            ) {
                lastLoggedEstimateError = apiError.message
                Logger.e(Logger.LogTag.SWAP, "Estimate failed: ${apiError.message}")
            }
            val errorBody = MApiSwapEstimateErrorResponse.fromRaw(apiError.raw)
            return SwapEstimateResponse(
                request = request,
                dex = null,
                cex = null,
                fee = null,
                realFee = null,
                error = errorBody?.error?.let(MApiSwapEstimateErrorResponse::refusalOf)
                    ?: apiError.parsed,
                hint = errorBody?.hint,
                debugSummary = errorBody?.debug?.summary
            )
        }
    }

    private var swappedEstimateConfig: SwapEstimateResponse? = null

    private var awaitingActivity = false
    private var receivedActivity: MApiTransaction? = null
    private var previousPendingActivities: List<String>? = null
    private suspend fun callSubmit(
        enclaveToken: String,
        estimate: SwapEstimateResponse,
        addressToReceive: String?
    ) {
        val accountId = estimate.request.wallet.accountId
        val tokenToSend = estimate.request.tokenToSend
        val tokenToReceive = estimate.request.tokenToReceive

        var isSwapSubmitCalled = false
        var buildReadKey = false
        try {
            AuthStore.awaitMultichainUpgrade(accountId)
            val accountTonAddress = estimate.request.wallet.tonAddress ?: run {
                failUnexpectedSubmission("missing TON history address")
                return
            }

            awaitingActivity = false
            receivedActivity = null
            previousPendingActivities =
                ActivityStore.getLocalAndPendingActivities(accountId, null)?.map { it.id }
            estimate.dex?.let { dex ->
                val fromAddress = tokenToSend.mBlockchain?.name?.let {
                    estimate.request.wallet.addressByChain[it]
                } ?: run {
                    failUnexpectedSubmission("missing source-chain address")
                    return
                }
                val build = WalletCore.call(
                    ApiMethod.Swap.SwapBuildTransfer(
                        accountId,
                        enclaveToken,
                        MApiSwapBuildRequest.fromEstimate(
                            dex = dex,
                            fromAddress = fromAddress,
                            historyAddress = accountTonAddress,
                            toAddress = estimate.request.wallet.addressByChain[
                                tokenToReceive.mBlockchain?.name
                            ],
                            slippage = estimate.request.slippage,
                            shouldTryDiesel = estimate.explainedFee.isGasless,
                            swapVersion = ConfigStore.swapVersion ?: DEFAULT_SWAP_VERSION,
                            swapMode = if (estimate.request.reverse) {
                                MApiSwapMode.EXACT_OUT
                            } else {
                                MApiSwapMode.EXACT_IN
                            }
                        )
                    )
                )
                val buildId = build.id
                val buildChain = build.chain
                buildReadKey = build.needsBatch == true
                if (build.error != null ||
                    buildId == null ||
                    buildChain == null ||
                    (
                        build.transfers == null &&
                            build.transaction == null &&
                            build.transactionRequest == null
                        )
                ) {
                    swappedEstimateConfig = null
                    _eventsFlow.tryEmit(
                        Event.SwapComplete(
                            success = false,
                            error =
                                MBridgeError.Type.entries.firstOrNull {
                                    it.errorName == build.error
                                }
                                    ?: MBridgeError.Type.UNKNOWN
                        )
                    )
                    return
                }

                swappedEstimateConfig = estimate
                isSwapSubmitCalled = true
                val submitResult = WalletCore.call(
                    ApiMethod.Swap.SwapSubmit(
                        buildChain,
                        accountId,
                        enclaveToken,
                        build.transfers,
                        MApiSwapHistoryItem(
                            id = buildId,
                            timestamp = System.currentTimeMillis(),
                            lt = null,
                            from = dex.from,
                            fromAddress = fromAddress,
                            fromAmount = dex.fromAmount,
                            to = dex.to,
                            toAmount = dex.toAmount,
                            networkFee = dex.realNetworkFeeValue ?: dex.networkFeeValue,
                            swapFee = dex.swapFee,
                            status = MApiSwapHistoryItemStatus.PENDING,
                            transactionIds = MApiSwapTransactionIds(),
                            isCanceled = null,
                            cex = null
                        ),
                        estimate.explainedFee.isGasless,
                        build.transaction,
                        build.calls,
                        build.transactionRequest,
                        build.needsBatch ?: dex.needsBatch
                    )
                )
                submitResult.error?.let { error ->
                    swappedEstimateConfig = null
                    _eventsFlow.tryEmit(
                        Event.SwapComplete(
                            success = false,
                            error =
                                MBridgeError.fromErrorName(error)
                                    ?: MBridgeError.Type.UNEXPECTED_ERROR
                        )
                    )
                    return
                }
                submitResult.mfaRequestHash?.let { hash ->
                    _eventsFlow.tryEmit(
                        Event.MfaRequested(hash, submitResult.swapId, estimate)
                    )
                } ?: run {
                    if (receivedActivity != null) {
                        _eventsFlow.tryEmit(
                            Event.SwapComplete(
                                success = true,
                                activity = receivedActivity,
                                isOnchain = true
                            )
                        )
                    } else {
                        awaitingActivity = true
                    }
                }
            }

            estimate.cex?.let { cex ->
                cex.error?.let {
                    _eventsFlow.tryEmit(Event.SwapComplete(success = false, error = it))
                    return
                }
                val toUserAddress =
                    estimate.request.wallet.addressByChain[tokenToReceive.mBlockchain?.name]
                        ?: addressToReceive
                        ?: run {
                            failUnexpectedSubmission("missing destination address")
                            return
                        }
                val fromAmount = cex.fromAmount ?: run {
                    failUnexpectedSubmission("missing CEX source amount")
                    return
                }
                val swapFee = cex.swapFee ?: run {
                    failUnexpectedSubmission("missing CEX swap fee")
                    return
                }

                // networkFee is only for the sent TON
                val networkFee = if (tokenToSend.mBlockchain == MBlockchain.ton) {
                    (estimate.realFee ?: estimate.fee)
                        ?.toBigDecimal(estimate.request.nativeTokenToSend.decimals)
                        ?.toDouble() ?: 0.0
                } else {
                    0.0
                }
                val cexLabel = cex.cexLabel
                val isNearIntents = cexLabel == NEAR_INTENTS_CEX_LABEL
                swappedEstimateConfig = estimate
                val result = WalletCore.call(
                    ApiMethod.Swap.SwapCexCreateTransaction(
                        accountId,
                        enclaveToken,
                        MApiSwapCexCreateTransactionRequest(
                            from = tokenToSend.tokenId,
                            fromAmount = fromAmount,
                            cexLabel = cexLabel,
                            to = tokenToReceive.tokenId,
                            toAmount = cex.toAmount,
                            toAddress = toUserAddress,
                            payoutExtraId = null,
                            swapFee = swapFee,
                            networkFee = networkFee
                        )
                    )
                )
                val createdCex = result.swap.cex ?: run {
                    failUnexpectedSubmission("missing CEX transaction details")
                    return
                }

                if (estimate.request.tokenToSendIsSupported) {
                    val depositMemo = createdCex.payinExtraId?.trim()?.takeIf { it.isNotEmpty() }
                    if (isNearIntents && depositMemo != null && !canAutoSubmitDepositMemo(
                            tokenToSend.mBlockchain
                        )
                    ) {
                        awaitingActivity = false
                        swappedEstimateConfig = null
                        _eventsFlow.tryEmit(
                            Event.SwapComplete(
                                success = false,
                                error = MBridgeError.Type.UNKNOWN
                            )
                        )
                        return
                    }
                    val payload = if (isNearIntents && depositMemo != null) {
                        ApiTransferPayload.Comment(depositMemo, shouldEncrypt = false)
                    } else {
                        null
                    }
                    val cexSubmit = WalletCore.call(
                        ApiMethod.Swap.SwapCexSubmit(
                            estimate.request.tokenToSendChain,
                            MApiSubmitTransferOptions(
                                accountId = accountId,
                                enclaveToken = enclaveToken,
                                toAddress = createdCex.payinAddress,
                                amount = estimate.fromAmount ?: BigInteger.ZERO,
                                fee = estimate.fee,
                                payload = payload,
                                tokenAddress = if (!tokenToSend.isBlockchainNative) {
                                    tokenToSend.tokenAddress
                                } else {
                                    null
                                },
                                noFeeCheck = false,
                                isGasless = false
                            ),
                            result.swap.id
                        )
                    )
                    cexSubmit.error?.let { error ->
                        swappedEstimateConfig = null
                        _eventsFlow.tryEmit(
                            Event.SwapComplete(
                                success = false,
                                error =
                                    MBridgeError.Type.entries.firstOrNull { it.errorName == error }
                                        ?: MBridgeError.Type.UNKNOWN
                            )
                        )
                        return
                    }
                    val mfaRequestHash = cexSubmit.mfaRequestHash
                    if (mfaRequestHash != null) {
                        _eventsFlow.tryEmit(
                            Event.MfaRequested(mfaRequestHash, result.swap.id, estimate)
                        )
                    } else if (receivedActivity != null) {
                        _eventsFlow.tryEmit(
                            Event.SwapComplete(
                                success = true,
                                activity = receivedActivity,
                                isOnchain = false
                            )
                        )
                    } else {
                        awaitingActivity = true
                    }
                } else {
                    _eventsFlow.tryEmit(
                        Event.ShowAddressToSend(
                            estimate = estimate,
                            response = result,
                            cex = createdCex
                        )
                    )
                }
            }
        } catch (e: CancellationException) {
            swappedEstimateConfig = null
            throw e
        } catch (e: JSWebViewBridge.ApiError) {
            swappedEstimateConfig = null
            _eventsFlow.tryEmit(Event.SwapComplete(success = false, error = e.parsed))
        } catch (e: Exception) {
            Logger.e(
                Logger.LogTag.SWAP,
                "Submit failed type=${if (estimate.cex != null) "cex" else "dex"} error=${e.javaClass.simpleName}"
            )
            swappedEstimateConfig = null
            _eventsFlow.tryEmit(Event.SwapComplete(success = false))
        } finally {
            // The reserved second read stays only when both the build and the submit read the key.
            if (estimate.reservesBatchKeyRead && !(buildReadKey && isSwapSubmitCalled)) {
                AuthStore.releaseAuthUsages(enclaveToken, 1)
            }
        }
    }

    private fun failUnexpectedSubmission(reason: String) {
        Logger.e(Logger.LogTag.SWAP, "Submit rejected: $reason")
        swappedEstimateConfig = null
        _eventsFlow.tryEmit(Event.SwapComplete(success = false, error = MBridgeError.Type.UNKNOWN))
    }

    fun onMfaConfirmed() {
        if (receivedActivity != null) {
            _eventsFlow.tryEmit(
                Event.SwapComplete(
                    success = true,
                    activity = receivedActivity,
                    isOnchain = swappedEstimateConfig?.dex != null
                )
            )
        } else {
            awaitingActivity = true
        }
    }

    private fun checkReceivedActivity(receivedActivity: MApiTransaction) {
        val isSwapDone = receivedActivity is MApiTransaction.Swap &&
            previousPendingActivities?.contains(receivedActivity.id) != true &&
            (
                receivedActivity.from == swappedEstimateConfig?.request?.tokenToSend?.tokenId ||
                    receivedActivity.from ==
                    swappedEstimateConfig?.request?.tokenToSend?.tokenAddress
                ) &&
            (
                receivedActivity.to == swappedEstimateConfig?.request?.tokenToReceive?.tokenId ||
                    receivedActivity.to ==
                    swappedEstimateConfig?.request?.tokenToReceive?.tokenAddress
                )
        if (!isSwapDone) return
        if (awaitingActivity) {
            awaitingActivity = false
            _eventsFlow.tryEmit(
                Event.SwapComplete(
                    success = true,
                    activity = receivedActivity,
                    isOnchain = swappedEstimateConfig?.dex != null
                )
            )
        } else {
            this.receivedActivity = receivedActivity
        }
        swappedEstimateConfig = null
    }

    private fun canAutoSubmitDepositMemo(chain: MBlockchain?): Boolean =
        chain == MBlockchain.ton || chain == MBlockchain.solana

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            is WalletEvent.AccountChanged -> {
                val wallet = createWalletState()
                val accountChanged = _walletStateFlow.value?.accountId != wallet?.accountId
                if (accountChanged) {
                    _simulatedSwapFlow.value = null
                    lastSimulationTime = 0L
                }
                _walletStateFlow.value = wallet
                if (accountChanged) {
                    if (_inputStateFlow.value.isFromAmountMax) {
                        tokenToSendSetMaxAmount()
                    } else {
                        _inputStateFlow.value = _inputStateFlow.value.copy(
                            tokenToSendMaxAmount = maxAvailableAmount(
                                _inputStateFlow.value.tokenToSend
                            )
                        )
                    }
                }
                resolveDefaultTokensIfNeeded()
            }

            WalletEvent.BalanceChanged -> {
                _walletStateFlow.value = createWalletState()
                resolveDefaultTokensIfNeeded()
            }

            WalletEvent.NetworkConnected,

            WalletEvent.NetworkDisconnected -> {
                val correctVal = _inputStateFlow.value
                _inputStateFlow.value = SwapInputState()
                _inputStateFlow.value = correctVal
            }

            is WalletEvent.NewLocalActivities -> {
                walletEvent.localActivities?.forEach {
                    checkReceivedActivity(it)
                }
            }

            WalletEvent.AppBackground -> {
                isAppInForegroundFlow.value = false
            }

            WalletEvent.AppForeground -> {
                isAppInForegroundFlow.value = true
            }

            is WalletEvent.ReceivedPendingActivities -> {
                walletEvent.pendingActivities?.forEach {
                    checkReceivedActivity(it)
                }
            }

            is WalletEvent.ReceivedNewActivities -> {
                walletEvent.newActivities?.filter { it.isPending() }?.forEach {
                    checkReceivedActivity(it)
                }
            }

            else -> {}
        }
    }

    // Init and clear.

    init {
        // Every applied estimate re-emits the input state; only a change to what the request asks
        // for restarts the loop, so a stable form keeps its refresh interval.
        collectFlow(
            combine(
                uiInputStateFlow.distinctUntilChangedBy {
                    listOf(
                        it.key,
                        it.isCex,
                        it.wallet.accountId,
                        it.wallet.addressByChain,
                        it.nativeTokenToSend?.let { token -> it.wallet.balances[token.tokenId] },
                        it.tokenToSendIsSupported,
                        it.tokenToReceiveIsSupported
                    )
                },
                isAppInForegroundFlow,
                ::Pair
            )
        ) { (state, isAppInForeground) ->
            subscribe(state, isAppInForeground)
        }
        collectFlow(uiInputStateFlow) {
            it.tokenToSend?.let { token -> loadPairsIfNeeded(token.tokenId) }
        }

        TokenStore.swapAssetsFlow.filterNotNull().onEach {
            _walletStateFlow.value = createWalletState()
            resolveDefaultTokensIfNeeded()
        }.launchIn(viewModelScope)

        WalletCore.registerObserver(this)
    }

    override fun onCleared() {
        unsubscribe()
        WalletCore.unregisterObserver(this)

        super.onCleared()
    }
}
