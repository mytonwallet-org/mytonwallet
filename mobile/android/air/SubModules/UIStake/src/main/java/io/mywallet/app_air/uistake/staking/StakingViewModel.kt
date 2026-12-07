@file:Suppress("ktlint:standard:backing-property-naming")

package io.mywallet.app_air.uistake.staking

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import io.mywallet.app_air.uicomponents.extensions.collectFlow
import io.mywallet.app_air.uistake.util.getTonStakingFees
import io.mywallet.app_air.walletbasecontext.utils.doubleAbsRepresentation
import io.mywallet.app_air.walletbasecontext.utils.signSpace
import io.mywallet.app_air.walletbasecontext.utils.smartDecimalsCount
import io.mywallet.app_air.walletbasecontext.utils.toBigInteger
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcontext.utils.PriceConversionUtils
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiForeignUnstakeDraft
import io.mywallet.app_air.walletcore.moshi.ApiPromotion
import io.mywallet.app_air.walletcore.moshi.MApiSwapAsset
import io.mywallet.app_air.walletcore.moshi.StakingState
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.StakingStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import io.mywallet.app_air.walletcore.tokenIdToStakingTokenId
import java.math.BigInteger
import java.math.RoundingMode
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch

class StakingViewModel(val tokenId: String, val mode: Mode) :
    ViewModel(),
    WalletCore.EventObserver {

    enum class Mode {
        STAKE,
        UNSTAKE
    }

    companion object {
        val ONE_TON: BigInteger = BigInteger.valueOf(1_000_000_000)
        val MINIMUM_REQUIRED_AMOUNT_TON: BigInteger =
            (BigInteger.valueOf(3) * ONE_TON) + (ONE_TON / BigInteger.TEN)
    }

    private val dismissedForeignBannerIds = mutableMapOf<String, MutableSet<String>>()
    val foreignStakingBanners: List<ApiPromotion>
        get() {
            val accountId = AccountStore.activeAccountId ?: return emptyList()
            if (mode != Mode.STAKE || tokenId != TONCOIN_TOKEN_ID) return emptyList()
            val dismissedIds = dismissedForeignBannerIds[accountId].orEmpty()
            return AccountStore.getStakingBanners(accountId).filter { it.id !in dismissedIds }
        }

    fun dismissForeignStakingBanner(id: String) {
        val accountId = AccountStore.activeAccountId ?: return
        dismissedForeignBannerIds.getOrPut(accountId) { mutableSetOf() }.add(id)
    }

    val token = TokenStore.getToken(tokenId)
    val tokenSymbol = token?.symbol ?: ""
    var tokenPrice = token?.price // Updates on events
    val isNativeToken = token?.isBlockchainNative == true

    // `null` until the staking chain has loaded: each of its balance updates carries the native
    // coin, while a token missing from a loaded chain is a zero balance.
    val nativeBalance: BigInteger?
        get() {
            val tokenId = token?.nativeToken?.tokenId ?: return null
            BalanceStore.getBalances(accountId)?.get(tokenId)?.let { return it }
            // A chain the account has no wallet on never loads: it holds nothing to stake.
            val chain = token.chain ?: return null
            return if (account?.isChainSupported(chain) == false) BigInteger.ZERO else null
        }

    private val account: MAccount?
        get() = AccountStore.activeAccount?.takeIf { it.accountId == accountId }
            ?: AccountStore.accountById(accountId)

    var apy = MutableStateFlow(0.0f)
    val minRequiredAmount: BigInteger =
        if (AccountStore.stakingData?.stakingState(tokenId) is StakingState.Nominators) {
            BigInteger.valueOf(10001) * ONE_TON
        } else {
            BigInteger.TEN.pow(TokenStore.getToken(tokenId)?.decimals ?: 9)
        }

    //
    private val _viewState: MutableSharedFlow<StakeViewState> =
        MutableSharedFlow(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val viewState = _viewState.asSharedFlow()
    private fun viewStateValue() = viewState.replayCache.last()

    private var shouldRenderBalanceWithSmallFee = false

    // `null` while the balance is unknown.
    var tokenBalance: BigInteger? = null

    var isInputListenerLocked = false
    private var restakeAmount: BigInteger? = null

    //
    var accountId = AccountStore.activeAccountId
    val stakingState: StakingState?
        get() {
            return AccountStore.stakingData?.stakingState(tokenId)
        }

    private fun liquidState(): StakingState.Liquid? = stakingState as? StakingState.Liquid

    private fun commonTvl(): Double? {
        liquidState()?.tvl?.let { raw ->
            val token = TokenStore.getToken(TONCOIN_TOKEN_ID) ?: return@let
            return raw.doubleAbsRepresentation(token.decimals)
        }
        return null
    }

    private fun commonTotalStakers(): Long? = liquidState()?.totalStakers?.toLong()

    var currentToken =
        TokenStore.getToken(if (mode == Mode.STAKE) tokenId else stakedTokenId)
            ?: checkNotNull(TokenStore.getToken(TONCOIN_TOKEN_ID)) {
                "Toncoin is missing from TokenStore"
            }
    private val stakedTokenId: String
        get() = tokenIdToStakingTokenId(tokenId) ?: throw Exception()
    private val tonOperationFees = getTonStakingFees(stakingState?.stakingType).run {
        if (mode == Mode.UNSTAKE) this["unstake"] else this["stake"]
    }
    private val networkFee: BigInteger = tonOperationFees?.gas ?: ONE_TON
    val requiredFee: String = networkFee.toString(
        decimals = 9,
        currency = "",
        currencyDecimals = 9,
        showPositiveSign = false
    )
    val realFee: BigInteger =
        checkNotNull(tonOperationFees) { "Missing TON staking fees" }.real

    //
    var amount = BigInteger.valueOf(0)

    // Input State
    private val _inputStateFlow =
        MutableSharedFlow<InputState>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val inputStateFlow = _inputStateFlow.asSharedFlow()
    fun inputStateValue() = inputStateFlow.replayCache.last()

    data class InputState(
        val tokenToStake: MToken?,
        val isInputCurrencyCrypto: Boolean,
        val amountInCrypto: BigInteger?,
        val amountInBaseCurrency: BigInteger?
    )

    fun onForeignUnstakeCompleted(accountId: String, chain: String, draft: ApiForeignUnstakeDraft) {
        if (!draft.isInstant || !isStake() ||
            AccountStore.activeAccountId != accountId || this.accountId != accountId ||
            tokenId != MBlockchain.valueOfOrNull(chain)?.nativeTokenId
        ) {
            return
        }
        restakeAmount = draft.amountNative
        applyRestakeAmount()
    }

    fun clearRestakeAmount() {
        restakeAmount = null
    }

    private fun applyRestakeAmount() {
        val restake = restakeAmount ?: return
        val amountInCrypto = tokenBalance?.let { restake.min(it) }
            ?.takeIf { it > BigInteger.ZERO }
        isInputListenerLocked = true
        _inputStateFlow.tryEmit(
            inputStateValue().copy(
                amountInCrypto = amountInCrypto,
                amountInBaseCurrency = PriceConversionUtils.convertTokenToBaseCurrency(
                    amountInCrypto ?: BigInteger.ZERO,
                    currentToken.decimals,
                    tokenPrice,
                    WalletCore.baseCurrency.decimalsCount
                )
            )
        )
        updateViewStateOnInputChanged()
    }

    //
    fun onAmountInputChanged(inputAmount: CharSequence?) {
        val state = inputStateValue()
        val amountInCrypto: BigInteger?
        val amountInBaseCurrency: BigInteger?

        if (state.isInputCurrencyCrypto) {
            amountInCrypto = CoinUtils.fromDecimal(inputAmount?.toString(), currentToken.decimals)
            amountInBaseCurrency = PriceConversionUtils.convertTokenToBaseCurrency(
                inputAmount.toString(),
                currentToken.decimals,
                tokenPrice,
                WalletCore.baseCurrency.decimalsCount
            )
        } else {
            val convertiblePrice = tokenPrice?.takeIf { it.toBigInteger(9)?.signum() == 1 }
            amountInCrypto = convertiblePrice?.let { price ->
                PriceConversionUtils.convertBaseCurrencyToToken(
                    inputAmount.toString(),
                    currentToken.decimals,
                    price,
                    WalletCore.baseCurrency.decimalsCount
                )
            }
            amountInBaseCurrency = CoinUtils.fromDecimal(
                inputAmount?.toString(),
                WalletCore.baseCurrency.decimalsCount
            )
        }
        _inputStateFlow.tryEmit(
            state.copy(
                amountInCrypto = amountInCrypto,
                amountInBaseCurrency = amountInBaseCurrency
            )
        )

        updateViewStateOnInputChanged()
        // updateFee()
    }

    fun onEquivalentClicked() {
        clearRestakeAmount()
        val isInputCurrencyCrypto = inputStateValue().isInputCurrencyCrypto

        isInputListenerLocked = true
        _inputStateFlow.tryEmit(
            inputStateValue().copy(
                isInputCurrencyCrypto = !isInputCurrencyCrypto
            )
        )

        updateViewStateOnInputChanged() // explicit update
    }

    private fun updateViewStateOnInputChanged() {
        val amountInCrypto = inputStateValue().amountInCrypto ?: BigInteger.ZERO

        if (amountInCrypto == BigInteger.ZERO) {
            val emptyState = viewStateValue().emptyInput()
            _viewState.tryEmit(
                emptyState.copy(
                    isFeeShort = isFeeShort(emptyState.buttonState, amountInCrypto, nativeBalance),
                    maxAmountString = createMaxString(),
                    estimatedEarning = createEstimatedEarningString(amountInCrypto),
                    tvl = commonTvl(),
                    totalStakers = commonTotalStakers()
                )
            )
            return
        }

        // BalanceStore is written off the main thread: one read keeps the null check and the fee check consistent.
        val nativeBalanceNow = nativeBalance
        val isBalanceSufficient = checkInputAmountIsBalanceSufficient(amountInCrypto)
        val isMoreThanMinRequired = isInputAmountMoreThanMinRequired(amountInCrypto)
        val isInsuffcientFeeAmount = isInsufficientFeeAmount(amountInCrypto, nativeBalanceNow)

        val buttonState =
            if (!isMoreThanMinRequired) {
                StakeButtonState.LowerThanMinAmount
            } else if (!isBalanceSufficient) {
                StakeButtonState.InsufficientBalance
            } else if (tokenBalance == null || nativeBalanceNow == null) {
                StakeButtonState.AwaitingBalance
            } else if (isInsuffcientFeeAmount) {
                StakeButtonState.InsufficientFeeAmount
            } else {
                StakeButtonState.ValidAmount
            }

        _viewState.tryEmit(
            viewStateValue().copy(
                buttonState = buttonState,
                isFeeShort = isFeeShort(buttonState, amountInCrypto, nativeBalanceNow),
                isInputTextRed =
                    !isBalanceSufficient || !isMoreThanMinRequired || isInsuffcientFeeAmount,
                estimatedEarning = createEstimatedEarningString(amountInCrypto),
                currentApy = apy.value.toString(),
                maxAmountString = createMaxString(),
                tvl = commonTvl(),
                totalStakers = commonTotalStakers()
            )
        )

        // TODO withdrawalType
    }

    private fun checkInputAmountIsBalanceSufficient(inputAmount: BigInteger) =
        tokenBalance?.let { inputAmount <= it } ?: true

    private fun isInputAmountMoreThanMinRequired(inputAmount: BigInteger) =
        isUnstake() || inputAmount >= minRequiredAmount

    private fun isInsufficientFeeAmount(
        inputAmount: BigInteger,
        nativeBalance: BigInteger?
    ): Boolean {
        // An unknown balance is not a shortfall: say nothing until it arrives.
        val balance = nativeBalance ?: return false

        return (!isStake() || (isStake() && inputAmount >= minRequiredAmount)) &&
            (
                balance < networkFee ||
                    (isNativeToken && balance < amount + networkFee)
                ) &&
            (tokenId != TONCOIN_TOKEN_ID || !shouldRenderBalanceWithSmallFee)
    }

    // An unstake's fee check ignores the amount, so its shortage shows before one is entered;
    // a stake's shows only once the button reaches its fee check.
    private fun isFeeShort(
        buttonState: StakeButtonState,
        inputAmount: BigInteger,
        nativeBalance: BigInteger?
    ): Boolean = if (isUnstake()) {
        isInsufficientFeeAmount(inputAmount, nativeBalance)
    } else {
        buttonState is StakeButtonState.InsufficientFeeAmount
    }

    private fun calculateEstimatedEarning(amount: BigInteger, apy: Float): BigInteger {
        val apyMultiplier = apy * 1000

        val earnings = amount.multiply(BigInteger.valueOf(apyMultiplier.toLong()))
            .divide(BigInteger.valueOf(100000))

        return earnings
    }

    private fun createMaxString(): String {
        val balanceForMax = tokenBalance ?: return ""
        val symbol = tokenSymbol // Show TON symbol in both Stake and Unstake

        return if (inputStateValue().isInputCurrencyCrypto) {
            balanceForMax.toString(
                decimals = currentToken.decimals,
                currency = symbol,
                currencyDecimals = balanceForMax.smartDecimalsCount(currentToken.decimals),
                showPositiveSign = false,
                rounding = RoundingMode.DOWN
            )
        } else {
            val baseCurrency = WalletCore.baseCurrency
            val maxAmountInBaseCurrency =
                PriceConversionUtils.convertTokenToBaseCurrency(
                    balanceForMax,
                    currentToken.decimals,
                    tokenPrice,
                    baseCurrency.decimalsCount
                )
            maxAmountInBaseCurrency.toString(
                decimals = baseCurrency.decimalsCount,
                currency = baseCurrency.sign,
                currencyDecimals = maxAmountInBaseCurrency.smartDecimalsCount(
                    baseCurrency.decimalsCount
                ),
                showPositiveSign = false
            )
        }
    }

    private fun createEstimatedEarningString(amountInCrypto: BigInteger): String {
        val estimatedEarning = calculateEstimatedEarning(amountInCrypto, apy.value)

        val estimatedEarningsSymbol =
            if (inputStateValue().isInputCurrencyCrypto) {
                currentToken.symbol
            } else {
                WalletCore.baseCurrency.sign
            }

        val estimatedEarningStr =
            if (estimatedEarning == BigInteger.ZERO) {
                "0"
            } else {
                if (inputStateValue().isInputCurrencyCrypto) {
                    estimatedEarning.toString(
                        currentToken.decimals,
                        "",
                        estimatedEarning.smartDecimalsCount(currentToken.decimals),
                        true,
                        rounding = RoundingMode.DOWN
                    )
                } else {
                    "+$signSpace${
                        CoinUtils.toDecimalString(
                            PriceConversionUtils.convertTokenToBaseCurrency(
                                estimatedEarning,
                                currentToken.decimals,
                                tokenPrice,
                                WalletCore.baseCurrency.decimalsCount
                            ),
                            WalletCore.baseCurrency.decimalsCount
                        )
                    }"
                }
            }

        return "$estimatedEarningStr $estimatedEarningsSymbol"
    }

    fun canProceedToConfirm(): Boolean {
        // TODO validate amount
        return true
    }

    fun getAmountInCrypto(): BigInteger? = inputStateValue().amountInCrypto

    fun onStakeConfirmed(enclaveToken: String) {
        if (mode == Mode.STAKE) submitStake(enclaveToken) else submitUnstake(enclaveToken)
    }

    private fun submitStake(enclaveToken: String) {
        val stakingState = stakingState ?: run {
            _eventsFlow.tryEmit(VmToVcEvents.SubmitFailure(null))
            return
        }
        val accountId = accountId ?: run {
            _eventsFlow.tryEmit(VmToVcEvents.SubmitFailure(null))
            return
        }

        viewModelScope.launch {
            try {
                val result = WalletCore.call(
                    ApiMethod.Staking.SubmitStake(
                        accountId,
                        amount = inputStateValue().amountInCrypto ?: BigInteger.ZERO,
                        stakingState,
                        enclaveToken = enclaveToken,
                        realFee = realFee
                    )
                )
                result.error?.let { error ->
                    _eventsFlow.tryEmit(
                        VmToVcEvents.SubmitFailure(
                            MBridgeError.fromErrorName(error) ?: MBridgeError.Type.UNEXPECTED_ERROR
                        )
                    )
                    return@launch
                }
                val mfaHash = result.mfaRequestHash
                if (mfaHash != null) {
                    _eventsFlow.tryEmit(VmToVcEvents.MfaRequested(mfaHash, isStake = true))
                } else {
                    _eventsFlow.tryEmit(VmToVcEvents.SubmitSuccess(accountId, result.activityId))
                }
            } catch (e: JSWebViewBridge.ApiError) {
                e.printStackTrace()
                _eventsFlow.tryEmit(VmToVcEvents.SubmitFailure(e.parsed))
            } catch (e: Throwable) {
                e.printStackTrace()
                _eventsFlow.tryEmit(VmToVcEvents.SubmitFailure(null))
            }
        }
    }

    private fun submitUnstake(enclaveToken: String) {
        val stakingState = stakingState ?: run {
            _eventsFlow.tryEmit(VmToVcEvents.SubmitFailure(null))
            return
        }
        val accountId = accountId ?: run {
            _eventsFlow.tryEmit(VmToVcEvents.SubmitFailure(null))
            return
        }

        val amount = inputStateValue().amountInCrypto ?: BigInteger.ZERO
        val estimatedPayoutAt = stakingState.getEstimatedUnstakePayoutAt(amount)
        viewModelScope.launch {
            try {
                val result = StakingStore.submitUnstake(
                    accountId,
                    amount = amount,
                    stakingState,
                    enclaveToken = enclaveToken,
                    realFee = realFee
                )
                result.error?.let { error ->
                    _eventsFlow.tryEmit(
                        VmToVcEvents.SubmitFailure(
                            MBridgeError.fromErrorName(error) ?: MBridgeError.Type.UNEXPECTED_ERROR
                        )
                    )
                    return@launch
                }
                val mfaHash = result.mfaRequestHash
                if (mfaHash != null) {
                    _eventsFlow.tryEmit(
                        VmToVcEvents.MfaRequested(
                            mfaHash,
                            isStake = false,
                            estimatedUnstakePayoutAt = estimatedPayoutAt
                        )
                    )
                } else {
                    _eventsFlow.tryEmit(
                        VmToVcEvents.SubmitSuccess(accountId, result.activityId, estimatedPayoutAt)
                    )
                }
            } catch (e: JSWebViewBridge.ApiError) {
                e.printStackTrace()
                _eventsFlow.tryEmit(VmToVcEvents.SubmitFailure(e.parsed))
            } catch (e: Throwable) {
                e.printStackTrace()
                _eventsFlow.tryEmit(VmToVcEvents.SubmitFailure(null))
            }
        }
    }

    // Wallet State
    private val _walletStateFlow = MutableStateFlow(createWalletState())

    data class WalletState(
        var accountId: String,
        var accountName: String,
        val addressByChain: Map<String, String>,
        val balances: Map<String, BigInteger>,
        val assets: List<MApiSwapAsset>
    )

    private fun createWalletState(): WalletState? {
        val account = AccountStore.activeAccount ?: return null
        val assets = TokenStore.swapAssets ?: return null
        return WalletState(
            accountId = account.accountId,
            accountName = account.name,
            addressByChain = account.addressByChain,
            balances = BalanceStore.getBalances(account.accountId) ?: emptyMap(),
            assets = assets
        )
    }

    private val _eventsFlow: MutableSharedFlow<VmToVcEvents> =
        MutableSharedFlow(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val eventsFlow = _eventsFlow.asSharedFlow()

    sealed class VmToVcEvents {
        data class SubmitSuccess(
            val accountId: String,
            val activityId: String?,
            val estimatedUnstakePayoutAt: Long? = null
        ) : VmToVcEvents()
        data class SubmitFailure(val error: MBridgeError?) : VmToVcEvents()
        data class MfaRequested(
            val requestHash: String,
            val isStake: Boolean,
            val estimatedUnstakePayoutAt: Long? = null
        ) : VmToVcEvents()
        object InitialState : VmToVcEvents()
    }

    // ui state
    data class StakeUiInputState(val wallet: WalletState, private val input: InputState) {
        val tokenToStake: MToken? = input.tokenToStake

        internal val tokenToStakeBalance: BigInteger =
            tokenToStake?.let { token -> wallet.balances[token.tokenId] } ?: BigInteger.ZERO

        val maxAmountFmt: String
            get() {
                val token = tokenToStake ?: return ""
                return tokenToStakeBalance.toString(
                    decimals = token.decimals,
                    currency = token.symbol,
                    currencyDecimals = tokenToStakeBalance.smartDecimalsCount(token.decimals),
                    showPositiveSign = false,
                    rounding = RoundingMode.DOWN
                )
            }
    }

    val uiInputStateFlow: Flow<StakeUiInputState> =
        combine(_walletStateFlow, _inputStateFlow, this::buildUiInputStateFlow).filterNotNull()

    private fun buildUiInputStateFlow(
        walletOpt: WalletState?,
        input: InputState
    ): StakeUiInputState? {
        val wallet = walletOpt ?: return null
        return StakeUiInputState(wallet = wallet, input = input)
    }

    init {
        updateBalance()

        WalletCore.registerObserver(this)
        _viewState.tryEmit(StakeViewState.initialState())
        _eventsFlow.tryEmit(VmToVcEvents.InitialState)
        _inputStateFlow.tryEmit(
            InputState(
                tokenToStake = null,
                isInputCurrencyCrypto = true,
                amountInCrypto = null,
                amountInBaseCurrency = null
            )
        )

        collectFlow(_inputStateFlow) { input ->
            if (input.tokenToStake == null) {
                _inputStateFlow.tryEmit(
                    inputStateValue().copy(
                        tokenToStake = TokenStore.getToken(tokenId)
                    )
                )
            }
        }

        collectFlow(apy) {
            // updateFee()
            _viewState.tryEmit(
                viewStateValue().copy(
                    estimatedEarning = createEstimatedEarningString(
                        inputStateValue().amountInCrypto ?: BigInteger.ZERO
                    ),
                    currentApy = apy.value.toString(),
                    isFeeShort = isFeeShort(
                        viewStateValue().buttonState,
                        inputStateValue().amountInCrypto ?: BigInteger.ZERO,
                        nativeBalance
                    ),
                    currentFee = (tonOperationFees?.real ?: BigInteger.ZERO).toString(
                        decimals = 9,
                        currency = "",
                        currencyDecimals = (tonOperationFees?.real ?: BigInteger.ZERO)
                            .balanceDecimalsCount(TONCOIN_TOKEN_ID, 9),
                        showPositiveSign = false,
                        rounding = RoundingMode.HALF_UP
                    ),
                    maxAmountString = createMaxString(),
                    tvl = commonTvl(),
                    totalStakers = commonTotalStakers()
                )
            )
        }
    }

    private fun updateBalance() {
        var availableBalance: BigInteger?

        when (mode) {
            Mode.STAKE -> {
                availableBalance = nativeBalance?.let {
                    BalanceStore.getBalances(accountId)?.get(tokenId) ?: BigInteger.ZERO
                }
                shouldRenderBalanceWithSmallFee = false
                availableBalance?.let { balance ->
                    shouldRenderBalanceWithSmallFee = balance >= MINIMUM_REQUIRED_AMOUNT_TON
                    availableBalance = if (shouldRenderBalanceWithSmallFee) {
                        balance - (BigInteger.valueOf(2) * networkFee)
                    } else {
                        if (token?.isBlockchainNative == true &&
                            balance > networkFee
                        ) {
                            balance - networkFee
                        } else {
                            balance
                        }
                    }
                }
            }

            Mode.UNSTAKE -> {
                val stakingData = AccountStore.stakingData
                availableBalance = when {
                    stakingData != null -> stakingData.stakingState(tokenId)?.unstakeableBalance
                        ?: BigInteger.ZERO

                    // Staking is polled on mainnet only: elsewhere the position never loads.
                    account?.isMainnet == false -> BigInteger.ZERO

                    else -> null
                }
            }
        }

        tokenBalance = availableBalance
    }

    fun isStake() = mode == Mode.STAKE
    fun isUnstake() = mode == Mode.UNSTAKE

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.StakingDataUpdated -> {
                stakingState?.annualYield?.let {
                    apy.value = it
                }
                if (isUnstake()) {
                    updateBalance()
                    updateViewStateOnInputChanged()
                }
            }

            is WalletEvent.AccountChanged,
            WalletEvent.BalanceChanged,
            WalletEvent.TokensChanged,
            WalletEvent.BaseCurrencyChanged -> {
                if (accountId != AccountStore.activeAccountId) clearRestakeAmount()
                accountId = AccountStore.activeAccountId
                updateBalance()
                currentToken =
                    TokenStore.getToken(if (mode == Mode.STAKE) tokenId else stakedTokenId)
                        ?: currentToken
                tokenPrice = TokenStore.getToken(tokenId)?.price
                _walletStateFlow.value = createWalletState()

                if (restakeAmount != null) {
                    applyRestakeAmount()
                    return
                }

                if (walletEvent == WalletEvent.BaseCurrencyChanged &&
                    !inputStateValue().isInputCurrencyCrypto
                ) {
                    isInputListenerLocked = true
                    _inputStateFlow.tryEmit(
                        inputStateValue().copy(
                            isInputCurrencyCrypto = true,
                            amountInBaseCurrency = null
                        )
                    )
                }

                val inputValue = inputStateValue().run {
                    if (isInputCurrencyCrypto) {
                        amountInCrypto?.let {
                            CoinUtils.toDecimalString(it, currentToken.decimals)
                        }
                    } else {
                        amountInBaseCurrency?.let {
                            CoinUtils.toDecimalString(it, WalletCore.baseCurrency.decimalsCount)
                        }
                    }
                } ?: run {
                    updateViewStateOnInputChanged()
                    return
                }

                isInputListenerLocked = true
                onAmountInputChanged(inputValue) // explicit update
            }

            else -> {}
        }
    }

    override fun onCleared() {
        WalletCore.unregisterObserver(this)

        super.onCleared()
    }
}

class AddStakeViewModelFactory(
    private val tokenId: String,
    private val mode: StakingViewModel.Mode
) : ViewModelProvider.NewInstanceFactory() {
    override fun <T : ViewModel> create(modelClass: Class<T>): T =
        StakingViewModel(tokenId, mode) as T
}
