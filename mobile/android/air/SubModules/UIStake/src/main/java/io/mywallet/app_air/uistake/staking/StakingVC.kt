package io.mywallet.app_air.uistake.staking

import android.annotation.SuppressLint
import android.content.Context
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.constraintlayout.widget.ConstraintLayout.LayoutParams.MATCH_CONSTRAINT
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import io.mywallet.app_air.ledger.screens.ledgerConnect.LedgerConnectVC
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WViewControllerWithModelStore
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.AccountSelectorView
import io.mywallet.app_air.uicomponents.commonViews.InfoBannerStackView
import io.mywallet.app_air.uicomponents.commonViews.ReversedCornerViewUpsideDown
import io.mywallet.app_air.uicomponents.extensions.collectFlow
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WLinearLayout
import io.mywallet.app_air.uicomponents.widgets.WScrollView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.fadeIn
import io.mywallet.app_air.uicomponents.widgets.fadeOut
import io.mywallet.app_air.uicomponents.widgets.hideKeyboard
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uipasscode.ProtectedActionAuth
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeConfirmVC
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeViewState
import io.mywallet.app_air.uistake.confirm.ConfirmStakingHeaderView
import io.mywallet.app_air.uistake.earn.EarnRootVC
import io.mywallet.app_air.uistake.helpers.StakingMessageHelpers
import io.mywallet.app_air.uistake.staking.views.StakeDetailView
import io.mywallet.app_air.uistake.staking.views.StakeInputView
import io.mywallet.app_air.uistake.staking.views.UnstakeDetailView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.models.MBaseCurrency
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.smartDecimalsCount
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
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiForeignUnstakeDraft
import io.mywallet.app_air.walletcore.moshi.ApiPromotion
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.moshi.StakingState
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.StakingStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import java.math.BigInteger
import java.math.RoundingMode
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@SuppressLint("ViewConstructor")
class StakingVC(
    context: Context,
    private val tokenId: String,
    mode: StakingViewModel.Mode,
    private val prefilledAmount: String? = null
) : WViewControllerWithModelStore(context),
    WalletCore.EventObserver {
    @Suppress("PropertyName")
    override val TAG = "Staking"

    override var displayedAccount =
        DisplayedAccount(AccountStore.activeAccountId, AccountStore.isPushedTemporary)

    private val viewmodelFactory = AddStakeViewModelFactory(tokenId, mode)
    private val stakingViewModel by lazy {
        ViewModelProvider(
            this,
            viewmodelFactory
        )[StakingViewModel::class.java]
    }

    override val isSwipeBackAllowed: Boolean = true
    override val shouldDisplayBottomBar = false

    private val stakeInputView by lazy {
        StakeInputView(
            context,
            onClickEquivalentLabel = {
                stakingViewModel.onEquivalentClicked()
            },
            onClickMaxBalanceButton = { onMaxBalanceButtonClicked() },
            amountEditTextId = UIComponentsR.id.stake_amount_input,
            maxBalanceButtonId = UIComponentsR.id.stake_max_button
        )
    }
    private val spacerView = WView(context)
    private val detailHeader = WLabel(context).apply {
        isSingleLine = true
        ellipsize = TextUtils.TruncateAt.END
        text = LocaleController.getString("Details")

        setStyle(adaptiveFontSize(), WFont.Medium)
        setPadding(20.dp, 16.dp, 20.dp, 7.dp)
    }
    private val stakingDetailView by lazy {
        StakeDetailView(context, onWhySafeClick = { showWhySafeAlert() })
    }
    private val unstakingDetailView by lazy { UnstakeDetailView(context) }
    private val foreignStakingBannerView by lazy {
        InfoBannerStackView(context).apply {
            bottomSpacing = ViewConstants.GAP.dp
            onAction = ::confirmForeignUnstake
            onDismiss = { promotion ->
                stakingViewModel.dismissForeignStakingBanner(promotion.id)
                configure(stakingViewModel.foreignStakingBanners)
            }
            configure(stakingViewModel.foreignStakingBanners, animated = false)
        }
    }

    private var isForeignUnstakeRequested = false

    private fun confirmForeignUnstake(promotion: ApiPromotion) {
        if (isForeignUnstakeRequested) return
        val action = promotion.infoBanner?.actionButton ?: return
        if (action.onClickAction != "unstakeForeign") return
        val chain = action.chain ?: return
        val providerName = action.providerName ?: return
        val accountId = AccountStore.activeAccountId ?: return
        isForeignUnstakeRequested = true
        foreignStakingBannerView.setActionLoading(promotion.id, true)
        lifecycleScope.launch {
            try {
                val draft = WalletCore.call(
                    ApiMethod.Staking.CheckForeignUnstakeDraft(accountId, chain, providerName)
                )
                if (AccountStore.activeAccountId != accountId || isDestroyed) return@launch
                showForeignUnstakeConfirm(accountId, chain, providerName, draft)
            } catch (e: CancellationException) {
                throw e
            } catch (e: JSWebViewBridge.ApiError) {
                showError(e.parsed)
            } catch (_: Throwable) {
                showError(null)
            } finally {
                isForeignUnstakeRequested = false
                foreignStakingBannerView.setActionLoading(promotion.id, false)
            }
        }
    }

    private fun showForeignUnstakeConfirm(
        accountId: String,
        chain: String,
        providerName: String,
        draft: ApiForeignUnstakeDraft
    ) {
        if (AccountStore.activeAccountId != accountId) return
        val account = AccountStore.activeAccount ?: return
        val token =
            MBlockchain.valueOfOrNull(chain)?.nativeTokenId?.let(TokenStore::getToken) ?: return
        view.hideKeyboard()
        val header = ConfirmStakingHeaderView(context).apply {
            config(token, draft.amountNative, true, LocaleController.getString("Confirm Unstaking"))
        }
        if (account.isHardware) {
            val address = account.tonAddress ?: return
            push(
                LedgerConnectVC(
                    context,
                    mode = LedgerConnectVC.Mode.ConnectToSubmitTransfer(
                        address,
                        LedgerConnectVC.SignData.ForeignUnstake(
                            accountId,
                            chain,
                            providerName,
                            draft
                        ),
                        onDone = { finishForeignUnstake(accountId, chain, draft) }
                    ),
                    headerView = header
                )
            )
            return
        }
        push(
            PasscodeConfirmVC(
                context,
                passcodeViewState = PasscodeViewState.CustomHeader(
                    header,
                    LocaleController.getString("Confirm")
                ),
                task = { submitForeignUnstake(accountId, chain, providerName, draft, it) },
                allowsAutoConfirm = true
            )
        )
    }

    private fun submitForeignUnstake(
        accountId: String,
        chain: String,
        providerName: String,
        draft: ApiForeignUnstakeDraft,
        enclaveToken: String
    ) {
        if (isForeignUnstakeRequested || AccountStore.activeAccountId != accountId) return
        isForeignUnstakeRequested = true
        view.lockView()
        lifecycleScope.launch {
            try {
                val result = WalletCore.call(
                    ApiMethod.Staking.SubmitForeignUnstake(
                        accountId,
                        chain,
                        providerName,
                        draft,
                        enclaveToken
                    )
                )
                result.error?.let {
                    throw JSWebViewBridge.ApiError(
                        "submitForeignUnstake",
                        it,
                        MBridgeError.fromErrorName(it) ?: MBridgeError.Type.UNEXPECTED_ERROR
                    )
                }
                val mfaRequestHash = result.mfaRequestHash
                if (mfaRequestHash != null) {
                    presentMfaConfirm(
                        StakingViewModel.VmToVcEvents.MfaRequested(
                            mfaRequestHash,
                            isStake = false
                        ),
                        onFinishOverride = {
                            AccountStore.dismissForeignStakingBanner(accountId, chain, providerName)
                            finishForeignUnstake(accountId, chain, draft)
                        }
                    )
                } else {
                    check(!result.activityIds.isNullOrEmpty()) { "Missing unstake activity" }
                    AccountStore.dismissForeignStakingBanner(accountId, chain, providerName)
                    stakingViewModel.onForeignUnstakeCompleted(accountId, chain, draft)
                    val topVC = navigationController?.viewControllers?.lastOrNull()
                    if (!draft.isInstant) {
                        dismissStaking()
                    } else if (topVC is PasscodeConfirmVC) {
                        pop()
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: JSWebViewBridge.ApiError) {
                if (navigationController?.viewControllers?.lastOrNull() is PasscodeConfirmVC) {
                    pop()
                }
                showError(e.parsed)
            } catch (_: Throwable) {
                if (navigationController?.viewControllers?.lastOrNull() is PasscodeConfirmVC) {
                    pop()
                }
                showError(null)
            } finally {
                view.unlockView()
                isForeignUnstakeRequested = false
            }
        }
    }

    private val linearLayout = WLinearLayout(context).apply {
        addView(foreignStakingBannerView, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        addView(stakeInputView)

        addView(spacerView, ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp))
        addView(detailHeader, ViewGroup.LayoutParams(MATCH_PARENT, 48.dp))
        when (mode) {
            StakingViewModel.Mode.STAKE -> {
                addView(stakingDetailView)
            }

            StakingViewModel.Mode.UNSTAKE -> {
                addView(unstakingDetailView)
            }
        }
    }

    private val stakeButton: WButton by lazy {
        val wButton = WButton(context, WButton.Type.PRIMARY)
        wButton.id = UIComponentsR.id.stake_submit
        wButton.setOnClickListener {
            if (stakingViewModel.canProceedToConfirm()) {
                if (AccountStore.activeAccount?.isHardware == true) {
                    confirmHardware()
                } else {
                    pushConfirmView()
                }
            }
        }
        wButton
    }

    private val accountSelectorView by lazy {
        AccountSelectorView(
            context,
            accountsProvider = { switchableAccounts() },
            onAccountSelected = ::switchAccount
        )
    }

    private val scrollView = WScrollView(WeakReference(this))

    private val bottomReversedCornerViewUpsideDown: ReversedCornerViewUpsideDown =
        ReversedCornerViewUpsideDown(context, scrollView).apply {
            if (ignoreSideGuttering) setHorizontalPadding(0f)
        }

    override fun setupViews() {
        super.setupViews()

        WalletCore.registerObserver(this)

        setNavTitle(
            if (stakingViewModel.isStake()) {
                LocaleController.getString("Add Stake")
            } else {
                LocaleController.getString("\$unstake_action")
            }
        )
        setupNavBar(true)
        navigationBar?.titleLabel?.id = UIComponentsR.id.stake_title
        navigationBar?.addCloseButton()
        if (isAccountSwitchingAllowed()) {
            AccountStore.activeAccount?.let { accountSelectorView.config(it) }
            navigationBar?.addLeadingView(accountSelectorView)
            navigationBar?.setTitleGravity(Gravity.CENTER)
        }

        scrollView.addView(linearLayout, ConstraintLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        view.addView(scrollView, ConstraintLayout.LayoutParams(MATCH_PARENT, 0))
        view.addView(
            bottomReversedCornerViewUpsideDown,
            ConstraintLayout.LayoutParams(
                MATCH_PARENT,
                MATCH_CONSTRAINT
            )
        )
        view.addView(
            stakeButton,
            ConstraintLayout.LayoutParams(MATCH_CONSTRAINT, WRAP_CONTENT)
        )

        view.setConstraints {
            toTop(scrollView)
            toStart(scrollView)
            toEnd(scrollView)
            toBottom(scrollView)

            toStartPx(stakeButton, 20.dp + systemBarStartInset)
            toEndPx(stakeButton, 20.dp + systemBarEndInset)
            toBottomPx(
                stakeButton,
                20.dp + max(
                    (navigationController?.getSystemBars()?.bottom ?: 0),
                    (navigationController?.imeInsetBottom ?: 0)
                )
            )

            topToTop(
                bottomReversedCornerViewUpsideDown,
                stakeButton,
                -ViewConstants.GAP - ViewConstants.BLOCK_RADIUS
            )
            toBottom(bottomReversedCornerViewUpsideDown)
        }

        stakeInputView.setAsset(TokenStore.getToken(stakingViewModel.currentToken.unstakedTokenId))

        updateTheme()

        initViewModel()
        setupObservers()
        when (prefilledAmount) {
            "all" -> onMaxBalanceButtonClicked()
            null -> {}
            else -> stakeInputView.amountEditText.setText(prefilledAmount)
        }
    }

    private fun initViewModel() {
        stakingViewModel.apy.value = stakingViewModel.stakingState?.annualYield ?: 0.0f

        stakeInputView.setOnAmountInputListener {
            if (!stakingViewModel.isInputListenerLocked) {
                stakingViewModel.clearRestakeAmount()
                stakingViewModel.onAmountInputChanged(it)
            }
        }
    }

    private fun setupObservers() {
        collectFlow(stakingViewModel.viewState) { viewState ->
            updateView(viewState)
            stakeInputView.setMaxBalance(viewState.maxAmountString)
        }

        collectFlow(stakingViewModel.eventsFlow) { event ->
            handleViewModelEvent(event)
        }

        collectFlow(stakingViewModel.inputStateFlow) { inputState ->
            if (inputState.isInputCurrencyCrypto) {
                if (stakingViewModel.isInputListenerLocked) {
                    if ((inputState.amountInCrypto?.compareTo(BigInteger.ZERO) ?: 0) > 0) {
                        stakeInputView.amountEditText.setText(
                            CoinUtils.toDecimalString(
                                inputState.amountInCrypto ?: BigInteger.ZERO,
                                stakingViewModel.currentToken.decimals
                            )
                        )
                        stakeInputView.amountEditText.setSelection(
                            stakeInputView.amountEditText.text?.length ?: 0
                        )
                    } else {
                        stakeInputView.amountEditText.setText("")
                    }
                    stakeInputView.amountEditText.hideBaseCurrencySymbol()
                    stakeInputView.setShowingBaseCurrency(false)
                    stakingViewModel.isInputListenerLocked = false
                }

                stakeInputView.getEquivalentLabel().setAmount(
                    inputState.amountInBaseCurrency ?: BigInteger.ZERO,
                    WalletCore.baseCurrency.decimalsCount,
                    WalletCore.baseCurrency.sign,
                    WalletCore.baseCurrency.decimalsCount,
                    true
                )
            } else {
                if (stakingViewModel.isInputListenerLocked) {
                    if ((inputState.amountInBaseCurrency?.compareTo(BigInteger.ZERO) ?: 0) > 0) {
                        stakeInputView.amountEditText.setText(
                            CoinUtils.toDecimalString(
                                inputState.amountInBaseCurrency ?: BigInteger.ZERO,
                                WalletCore.baseCurrency.decimalsCount
                            )
                        )
                        stakeInputView.amountEditText.setSelection(
                            stakeInputView.amountEditText.text?.length ?: 0
                        )
                    } else {
                        stakeInputView.amountEditText.setText("")
                    }

                    stakeInputView.setShowingBaseCurrency(true)
                    stakeInputView.amountEditText.setBaseCurrencySymbol(
                        WalletCore.baseCurrency.sign
                    )
                    stakingViewModel.isInputListenerLocked = false
                }

                val amountInCrypto = inputState.amountInCrypto ?: BigInteger.ZERO
                stakeInputView.getEquivalentLabel().setAmount(
                    amountInCrypto,
                    stakingViewModel.currentToken.decimals,
                    stakingViewModel.tokenSymbol, // Show TON symbol in both Stake and Unstake
                    amountInCrypto.smartDecimalsCount(stakingViewModel.currentToken.decimals),
                    smartDecimals = false
                )
            }
        }
    }

    private fun minRequiredAmountString(): String {
        val amount = stakingViewModel.minRequiredAmount
        val token = stakingViewModel.currentToken
        return amount.toString(
            token.decimals,
            "",
            amount.smartDecimalsCount(token.decimals),
            showPositiveSign = false,
            forceCurrencyToRight = true,
            rounding = RoundingMode.UP
        )
    }

    private fun updateView(viewState: StakeViewState) {
        updateStakeButtonLoading(viewState)
        stakeButton.isEnabled = viewState.buttonState.isEnabled
        stakeButton.text = when (viewState.buttonState) {
            is StakeButtonState.LowerThanMinAmount -> {
                viewState.buttonState.getText(
                    minRequiredAmountString(),
                    stakingViewModel.tokenSymbol
                )
            }

            is StakeButtonState.InsufficientBalance -> {
                viewState.buttonState.getText(stakingViewModel.tokenSymbol)
            }

            is StakeButtonState.InsufficientFeeAmount -> viewState.buttonState.getText()

            is StakeButtonState.EmptyAmount -> {
                viewState.buttonState.getText(
                    stakingViewModel.tokenSymbol,
                    stakingViewModel.mode
                )
            }

            is StakeButtonState.ValidAmount -> {
                viewState.buttonState.getText(
                    stakingViewModel.tokenSymbol,
                    stakingViewModel.mode
                )
            }

            is StakeButtonState.AwaitingBalance -> {
                viewState.buttonState.getText(
                    stakingViewModel.tokenSymbol,
                    stakingViewModel.mode
                )
            }
        }

        stakeInputView.amountEditText.isError.animatedValue = viewState.isInputTextRed
        // A shortage shows the TON the operation is sent with, not the part of it that is spent.
        val fee = if (viewState.isFeeShort) stakingViewModel.requiredFee else viewState.currentFee
        // Show TON symbol in both Stake and Unstake
        val feeText =
            if (fee.isNotEmpty()) {
                "${
                    LocaleController.getString("\$fee_value_with_colon")
                        .replace("%fee%", fee)
                } ${MBaseCurrency.TON.sign}"
            } else {
                ""
            }
        stakeInputView.setFee(feeText, viewState.isFeeShort)
        when (stakingViewModel.mode) {
            StakingViewModel.Mode.STAKE -> {
                stakingDetailView.setEarning(viewState.estimatedEarning)
                stakingDetailView.setApy(
                    viewState.currentApy,
                    stakingViewModel.stakingState?.yieldType
                )
                stakingDetailView.setTvl(viewState.tvl)
                stakingDetailView.setTotalStakers(viewState.totalStakers)
            }

            StakingViewModel.Mode.UNSTAKE -> {
                val state = stakingViewModel.stakingState

                fun show() {
                    detailHeader.fadeIn()
                    unstakingDetailView.fadeIn()
                }

                fun hide() {
                    detailHeader.fadeOut()
                    unstakingDetailView.fadeOut()
                }

                when (state) {
                    is StakingState.Liquid -> {
                        show()
                        val token = TokenStore.getToken(TONCOIN_TOKEN_ID)
                        val instantAvailableAmount = state.instantAvailable
                        val instantLimit = if (token != null &&
                            instantAvailableAmount.signum() > 0
                        ) {
                            instantAvailableAmount.toString(
                                token.decimals,
                                token.symbol,
                                instantAvailableAmount.balanceDecimalsCount(token),
                                false,
                                rounding = RoundingMode.DOWN
                            )
                        } else {
                            null
                        }
                        val enteredAmount = stakingViewModel.getAmountInCrypto() ?: BigInteger.ZERO
                        if (instantLimit != null && enteredAmount <= instantAvailableAmount) {
                            unstakingDetailView.setInstantWithdrawDetails(instantLimit)
                        } else {
                            unstakingDetailView.setWithdrawTime(state, instantLimit)
                        }
                    }

                    is StakingState.Nominators -> {
                        show()
                        unstakingDetailView.setWithdrawTime(state)
                    }

                    is StakingState.Jetton -> {
                        show()
                        unstakingDetailView.setInstantWithdrawDetails(null)
                    }

                    is StakingState.Ethena -> {
                        show()
                        unstakingDetailView.setWithdrawTime(
                            LocaleController.getPlural(7, "\$in_days")
                        )
                    }

                    else -> hide()
                }
            }
        }
    }

    private fun onMaxBalanceButtonClicked() {
        val maxBalance = stakingViewModel.tokenBalance ?: return
        stakingViewModel.clearRestakeAmount()

        val maxBalanceStr: String =
            if (stakingViewModel.inputStateValue().isInputCurrencyCrypto) {
                CoinUtils.toDecimalString(
                    maxBalance,
                    stakingViewModel.currentToken.decimals
                )
            } else {
                CoinUtils.toDecimalString(
                    PriceConversionUtils.convertTokenToBaseCurrency(
                        maxBalance,
                        stakingViewModel.currentToken.decimals,
                        stakingViewModel.tokenPrice,
                        WalletCore.baseCurrency.decimalsCount
                    ),
                    WalletCore.baseCurrency.decimalsCount
                )
            }
        stakeInputView.amountEditText.setText(maxBalanceStr)
        stakeInputView.amountEditText.setSelection(stakeInputView.amountEditText.text?.length ?: 0)
    }

    private fun handleViewModelEvent(event: StakingViewModel.VmToVcEvents) {
        when (event) {
            is StakingViewModel.VmToVcEvents.SubmitSuccess -> {
                Logger.d(
                    Logger.LogTag.STAKING,
                    "handleViewModelEvent: SubmitSuccess activityId=${event.activityId}"
                )
                val txHash = MBlockchain.ton.idToTxHash(event.activityId)
                if (txHash != null) {
                    onDone(
                        SubmittedStaking(event.accountId, txHash, event.estimatedUnstakePayoutAt)
                    )
                } else {
                    if (isAutoConfirmSubmitting) {
                        isAutoConfirmSubmitting = false
                        view.unlockView()
                        updateStakeButtonLoading()
                    }
                    if (navigationController?.viewControllers?.lastOrNull() is PasscodeConfirmVC) {
                        pop()
                    }
                    showError(null)
                }
            }

            is StakingViewModel.VmToVcEvents.SubmitFailure -> {
                Logger.d(
                    Logger.LogTag.STAKING,
                    "handleViewModelEvent: SubmitFailure error=${event.error}"
                )
                if (isAutoConfirmSubmitting) {
                    isAutoConfirmSubmitting = false
                    view.unlockView()
                    updateStakeButtonLoading()
                }
                if (navigationController?.viewControllers?.lastOrNull() is PasscodeConfirmVC) {
                    pop()
                }
                showError(event.error)
            }

            is StakingViewModel.VmToVcEvents.MfaRequested -> {
                if (isAutoConfirmSubmitting) {
                    isAutoConfirmSubmitting = false
                    view.unlockView()
                    updateStakeButtonLoading()
                }
                presentMfaConfirm(event)
            }

            else -> {}
        }
    }

    private fun presentMfaConfirm(
        event: StakingViewModel.VmToVcEvents.MfaRequested,
        onFinishOverride: ((String?) -> Unit)? = null
    ) {
        val mfaVC = io.mywallet.app_air.uicomponents.viewControllers.MfaActionConfirmVC(
            context,
            requestHash = event.requestHash,
            estimatedUnstakePayoutAt = event.estimatedUnstakePayoutAt,
            isUnstake = !stakingViewModel.isStake(),
            onFinishOverride = onFinishOverride
        )
        val hasPasscodeScreen =
            navigationController?.viewControllers?.lastOrNull() is PasscodeConfirmVC
        navigationController?.push(mfaVC, onCompletion = {
            if (hasPasscodeScreen) navigationController?.removePrevViewControllerOnly()
        })
    }

    private var isAutoConfirmSubmitting = false

    private fun updateStakeButtonLoading(
        viewState: StakeViewState? = stakingViewModel.viewState.replayCache.lastOrNull()
    ) {
        stakeButton.isLoading = isAutoConfirmSubmitting ||
            viewState?.buttonState is StakeButtonState.AwaitingBalance
    }

    private fun pushConfirmView() {
        if (isAutoConfirmSubmitting) return
        val mode = if (stakingViewModel.isStake()) "stake" else "unstake"
        Logger.d(
            Logger.LogTag.STAKING,
            "pushConfirmView: mode=$mode tokenId=${stakingViewModel.tokenId}"
        )
        view.hideKeyboard()
        ProtectedActionAuth.confirm(
            onConfirmed = { token ->
                isAutoConfirmSubmitting = true
                view.lockView()
                updateStakeButtonLoading()
                stakingViewModel.onStakeConfirmed(token)
            },
            onPasscodeRequired = { pushPasscodeConfirmView() }
        )
    }

    private fun pushPasscodeConfirmView() {
        val passcodeConfirmVC = PasscodeConfirmVC(
            context = context,
            passcodeViewState = PasscodeViewState.CustomHeader(
                headerView = confirmHeaderView,
                navbarTitle = LocaleController.getString("Confirm")
            ),
            task = { passcode ->
                stakingViewModel.onStakeConfirmed(passcode)
            }
        )
        push(passcodeConfirmVC)
    }

    private fun showWhySafeAlert() {
        showAlert(
            title = LocaleController.getString("Why this is safe"),
            text = StakingMessageHelpers.whyStakingIsSafeDescription(stakingViewModel.tokenId)
                ?: return,
            button = LocaleController.getString("OK"),
            preferPrimary = false,
            allowLinkInText = true
        )
    }

    override fun updateTheme() {
        super.updateTheme()
        foreignStakingBannerView.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        spacerView.setBackgroundColor(WColor.SecondaryBackground.color)
        detailHeader.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.BLOCK_RADIUS.dp,
            0f
        )
        detailHeader.setTextColor(WColor.PrimaryText.color)
        when (stakingViewModel.mode) {
            StakingViewModel.Mode.STAKE -> {
                stakingDetailView.setBackgroundColor(
                    WColor.Background.color,
                    0f,
                    ViewConstants.BLOCK_RADIUS.dp
                )
            }

            StakingViewModel.Mode.UNSTAKE -> {
                unstakingDetailView.setBackgroundColor(
                    WColor.Background.color,
                    0f,
                    ViewConstants.BLOCK_RADIUS.dp
                )
            }
        }
        stakeInputView.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.TOOLBAR_RADIUS.dp,
            ViewConstants.BLOCK_RADIUS.dp
        )
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        linearLayout.setPaddingRelative(
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset,
            0,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            0
        )
        scrollView.setPadding(
            0,
            (navigationController?.getSystemBars()?.top ?: 0) + WNavigationBar.DEFAULT_HEIGHT.dp,
            0,
            20.dp +
                ViewConstants.BLOCK_RADIUS.dp.roundToInt() +
                stakeButton.buttonHeight +
                max(
                    (navigationController?.getSystemBars()?.bottom ?: 0),
                    (navigationController?.imeInsetBottom ?: 0)
                )
        )
        scrollView.clipToPadding = false
        view.setConstraints {
            toStartPx(stakeButton, 20.dp + systemBarStartInset)
            toEndPx(stakeButton, 20.dp + systemBarEndInset)
            toBottomPx(
                stakeButton,
                20.dp + max(
                    (navigationController?.getSystemBars()?.bottom ?: 0),
                    (navigationController?.imeInsetBottom ?: 0)
                )
            )
        }
    }

    private fun confirmHardware() {
        val mode = if (stakingViewModel.isStake()) "stake" else "unstake"
        Logger.d(
            Logger.LogTag.STAKING,
            "confirmHardware: mode=$mode tokenId=${stakingViewModel.tokenId}"
        )
        val account = AccountStore.activeAccount ?: return
        val tonAddress = account.tonAddress ?: return
        val stakingState = stakingViewModel.stakingState ?: return
        view.lockView()
        val ledgerConnectVC = LedgerConnectVC(
            context,
            mode = LedgerConnectVC.Mode.ConnectToSubmitTransfer(
                tonAddress,
                LedgerConnectVC.SignData.Staking(
                    isStaking = stakingViewModel.isStake(),
                    accountId = account.accountId,
                    amount = stakingViewModel.getAmountInCrypto() ?: BigInteger.ZERO,
                    stakingState = stakingState,
                    realFee = stakingViewModel.realFee
                ),
                onDone = {
                    // Handled in LedgerConnect
                }
            ),
            headerView = confirmHeaderView
        )
        push(ledgerConnectVC, onCompletion = {
            view.unlockView()
        })
    }

    private data class SubmittedStaking(
        val accountId: String,
        val txHash: String,
        val estimatedUnstakePayoutAt: Long?
    )

    private var submittedStaking: SubmittedStaking? = null
    private var receivedLocalActivities: ArrayList<MApiTransaction>? = null
    private fun checkReceivedActivity(receivedActivity: MApiTransaction, accountId: String?) {
        if (accountId != null && accountId != displayedAccount.accountId) return
        val submission = submittedStaking
        if (submission == null) {
            // Staking in-progress, cached received local activity to process on staking api callback is called
            if (receivedActivity.isLocal()) {
                if (receivedLocalActivities == null) receivedLocalActivities = ArrayList()
                receivedLocalActivities?.add(receivedActivity)
            }
            return
        }

        val txMatch =
            receivedActivity is MApiTransaction.Transaction &&
                submission.txHash == receivedActivity.getTxHash()
        if (!txMatch) {
            return
        }

        submittedStaking = null
        WalletCore.unregisterObserver(this)
        dismissStaking {
            submission.estimatedUnstakePayoutAt?.let { payoutAt ->
                WalletCore.notifyEvent(
                    WalletEvent.OpenActivity(
                        submission.accountId,
                        receivedActivity,
                        estimatedUnstakePayoutAt = payoutAt,
                        isUnstakeResult = true
                    )
                )
            }
        }
    }

    private fun dismissStaking(onDismiss: (() -> Unit)? = null) {
        if (window?.topNavigationController != navigationController) {
            window?.dismissNav(navigationController)
            onDismiss?.invoke()
            return
        }
        window?.dismissLastNav(onCompletion = onDismiss)
    }

    private fun finishForeignUnstake(
        accountId: String,
        chain: String,
        draft: ApiForeignUnstakeDraft
    ) {
        stakingViewModel.onForeignUnstakeCompleted(accountId, chain, draft)
        if (draft.isInstant) pop() else dismissStaking()
    }

    private fun onDone(submission: SubmittedStaking) {
        if (submission.accountId != displayedAccount.accountId) return
        submittedStaking = submission
        receivedLocalActivities?.firstOrNull { it.getTxHash() == submission.txHash }?.let {
            checkReceivedActivity(it, submission.accountId)
        }
    }

    private fun switchableAccounts(): List<MAccount> = WalletCore.getAllAccounts().filter {
        it.supportsEarn
    }

    private fun isAccountSwitchingAllowed(): Boolean = !AccountStore.isPushedTemporary &&
        navigationController?.viewControllers?.firstOrNull() == this &&
        switchableAccounts().any { it.accountId != AccountStore.activeAccountId }

    private fun switchAccount(account: MAccount) {
        accountSelectorView.setLoading(true)
        WalletCore.ensureAccountActivated(account.accountId) { accountChanged ->
            if (accountChanged) {
                WalletCore.notifyEvent(
                    WalletEvent.AccountChangedInApp(persistedAccountsModified = false)
                )
            }
            view.post { onAccountSwitched(account) }
        }
    }

    private fun onAccountSwitched(account: MAccount) {
        displayedAccount = DisplayedAccount(account.accountId, isPushedTemporary = false)
        accountSelectorView.setLoading(false)
        accountSelectorView.config(account)
        val activeStakingTokenId =
            StakingStore.getStakingState(account.accountId)?.activeStakingTokenId()
        val nav = navigationController ?: return
        if (activeStakingTokenId != null) {
            updateWithCrossFade {
                nav.replaceRoot(EarnRootVC(context, activeStakingTokenId))
            }
        } else if (stakingViewModel.isUnstake()) {
            updateWithCrossFade {
                val nextTokenId =
                    tokenId.takeIf { TokenStore.getToken(it)?.isEarnAvailable == true }
                        ?: TONCOIN_TOKEN_ID
                nav.replaceRoot(StakingVC(context, nextTokenId, StakingViewModel.Mode.STAKE))
            }
        }
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.AccountConfigReceived,
            is WalletEvent.AccountChanged -> {
                foreignStakingBannerView.configure(stakingViewModel.foreignStakingBanners)
            }

            is WalletEvent.NewLocalActivities -> {
                walletEvent.localActivities?.forEach { receivedActivity ->
                    checkReceivedActivity(receivedActivity, walletEvent.accountId)
                }
            }

            is WalletEvent.ReceivedPendingActivities -> {
                walletEvent.pendingActivities?.forEach { receivedActivity ->
                    checkReceivedActivity(receivedActivity, walletEvent.accountId)
                }
            }

            is WalletEvent.ReceivedNewActivities -> {
                walletEvent.newActivities?.forEach { receivedActivity ->
                    checkReceivedActivity(receivedActivity, walletEvent.accountId)
                }
            }

            else -> {}
        }
    }

    private val confirmHeaderView: View
        get() {
            return ConfirmStakingHeaderView(context).apply {
                config(
                    token = stakingViewModel.currentToken,
                    amountInCrypto = stakingViewModel.inputStateValue().amountInCrypto
                        ?: BigInteger.ZERO,
                    showPositiveSignForAmount = !stakingViewModel.isStake(),
                    messageString = if (stakingViewModel.isStake()) {
                        LocaleController.getString("Confirm Staking")
                    } else {
                        LocaleController.getString("Confirm Unstaking")
                    }
                )
            }
        }
}
