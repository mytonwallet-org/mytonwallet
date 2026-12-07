package io.mywallet.app_air.uifutures.viewControllers.futuresOperation

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.widget.NestedScrollView
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.KeyValueRowView
import io.mywallet.app_air.uicomponents.commonViews.ReversedCornerViewUpsideDown
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.styleDots
import io.mywallet.app_air.uicomponents.helpers.AddressPopupHelpers
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.spans.WForegroundColorSpan
import io.mywallet.app_air.uicomponents.image.Content
import io.mywallet.app_air.uicomponents.image.WCustomImageView
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.passcode.headers.PasscodeHeaderSendView
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uifutures.FuturesPasscodeConfirmVC
import io.mywallet.app_air.uifutures.FuturesScreen
import io.mywallet.app_air.uifutures.R
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.BALANCE_PRIMARY_SIZE
import io.mywallet.app_air.uifutures.viewControllers.futures.cells.toBalanceText
import io.mywallet.app_air.uifutures.viewControllers.futures.helpers.toWithdrawalUsdcText
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.PERPS_QUOTE_EXPIRED_ERROR
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.PERPS_REVIEW_CHANGED_ERROR
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.futuresErrorText
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.futuresPaymentSymbol
import io.mywallet.app_air.uipasscode.ProtectedActionAuth
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeViewState
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.views.PasscodeScreenView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.formatStartEndAddress
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.MApiPerpsBalanceWithdrawal
import io.mywallet.app_air.walletcore.moshi.MApiPerpsOperation
import io.mywallet.app_air.walletcore.moshi.PERPS_BALANCE_WITHDRAWAL_ASSET_ID
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_COMPLETED
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_RUNNING
import io.mywallet.app_air.walletcore.moshi.PERPS_PAYMENT_TOKEN_ID
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_WITHDRAW
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import java.math.RoundingMode
import java.util.UUID
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

@SuppressLint("ViewConstructor")
class FuturesBalanceWithdrawalVC(
    context: Context,
    private val accountId: String,
    private var quote: MApiPerpsBalanceWithdrawal
) : WViewController(context),
    FuturesScreen,
    WalletCore.EventObserver {
    @Suppress("PropertyName")
    override val TAG = "FuturesBalanceWithdrawal"

    override val shouldDisplayBottomBar = false

    override val displayedAccount = DisplayedAccount(accountId, AccountStore.isPushedTemporary)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var isSubmitting = false
    private var isBalanceChanged = false
    private var pendingSubmissionId: String? = null

    // Takes the withdrawal to the toast, which follows it as a long operation
    private var handoff: FuturesOperationHandoff? = null

    private val token
        get() = TokenStore.getToken(PERPS_PAYMENT_TOKEN_ID)

    private val receiveText
        get() = usdcText(quote.receiveAmount)

    private val receiveBalanceText
        get() = quote.receiveAmount.toDoubleOrNull()?.toBalanceText(RoundingMode.DOWN)
            ?: receiveText

    private val scrollView = NestedScrollView(context).apply {
        id = View.generateViewId()
        isVerticalScrollBarEnabled = false
    }
    private val content = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    private val sections = mutableListOf<View>()

    private val bottomPanel by lazy { ReversedCornerViewUpsideDown(context, scrollView) }

    private val confirmButton = WButton(context).apply {
        id = View.generateViewId()
        type = WButton.Type.PRIMARY
        text = LocaleController.getString("Confirm")
        setOnClickListener { confirm() }
    }

    override fun setupViews() {
        super.setupViews()
        WalletCore.registerObserver(this)
        setupNavBar(true)
        navigationBar?.addCloseButton()
        setNavTitle(LocaleController.getString("PerpsBalanceWithdrawalTitle"))

        addSections()

        scrollView.addView(content, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        view.addView(scrollView, ConstraintLayout.LayoutParams(MATCH_PARENT, 0))
        view.addView(bottomPanel, ConstraintLayout.LayoutParams(MATCH_PARENT, 0))
        view.addView(confirmButton, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
        view.setConstraints {
            toTop(scrollView)
            toCenterX(scrollView)
            bottomToTop(scrollView, confirmButton, 12f)
            toCenterX(confirmButton, 20f)
            topToTop(bottomPanel, confirmButton, -ViewConstants.GAP - ViewConstants.BLOCK_RADIUS)
            toBottom(bottomPanel)
        }
        insetsUpdated()
        updateTheme()
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        sections.forEach {
            it.setBackgroundColor(
                WColor.Background.color,
                ViewConstants.BLOCK_RADIUS.dp,
                clipToBounds = true
            )
        }
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        content.setPaddingRelative(
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset,
            (navigationController?.getSystemBars()?.top ?: 0) + WNavigationBar.DEFAULT_HEIGHT.dp,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            0
        )
        view.setConstraints {
            toBottomPx(
                confirmButton,
                (navigationController?.getSystemBars()?.bottom ?: 0) + BUTTON_BOTTOM_MARGIN.dp
            )
        }
    }

    override fun onDestroy() {
        WalletCore.unregisterObserver(this)
        handoff?.stop()
        scope.cancel()
        super.onDestroy()
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        if (walletEvent != WalletEvent.PerpsUpdated) return
        dismissWhenSubmitted()
    }

    private fun dismissWhenSubmitted() {
        val id = pendingSubmissionId ?: return
        val operation = PerpsStore.operation(accountId, id) ?: return
        if (operation.state != PERPS_OPERATION_RUNNING || operation.stage != "withdrawal") return

        val window = window ?: return
        val nav = navigationController ?: return
        val top = window.topViewController
        if (nav.isDismissed || (
                top !== this &&
                    (top !is FuturesPasscodeConfirmVC || top.navigationController !== nav)
                )
        ) {
            return
        }

        // The Withdrawing banner on Futures confirms it from here
        pendingSubmissionId = null
        window.dismissLastNav()
    }

    private fun addSection(view: View) {
        sections += view
        content.addView(
            view,
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                bottomMargin = ViewConstants.GAP.dp
            }
        )
    }

    private fun balanceChangedNotice() = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPaddingRelative(12.dp, 12.dp, 16.dp, 12.dp)
        addView(
            FrameLayout(context).apply {
                background = GradientDrawable(
                    GradientDrawable.Orientation.TOP_BOTTOM,
                    intArrayOf(NOTICE_START_COLOR, NOTICE_END_COLOR)
                ).apply { shape = GradientDrawable.OVAL }
                addView(
                    ImageView(context).apply {
                        setImageResource(R.drawable.ic_futures_banner_alert)
                        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                    },
                    FrameLayout.LayoutParams(24.dp, 24.dp, Gravity.CENTER)
                )
            },
            LinearLayout.LayoutParams(44.dp, 44.dp)
        )
        addView(
            WLabel(context).apply {
                setStyle(14f)
                setTextColor(WColor.PrimaryText)
                text = LocaleController.getString("PerpsBalanceWithdrawalUpdated")
            },
            LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f).apply { marginStart = 10.dp }
        )
    }

    private fun summaryCard() = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        setPadding(0, 24.dp, 0, 24.dp)
        addView(
            WCustomImageView(context).apply { token?.let(::setAsset) },
            LinearLayout.LayoutParams(SUMMARY_ICON_SIZE.dp, SUMMARY_ICON_SIZE.dp)
        )
        addView(
            WLabel(context).apply {
                setStyle(BALANCE_PRIMARY_SIZE, WFont.Balance)
                setTextColor(WColor.PrimaryText)
                setSingleLine()
                text = receiveBalanceText
            },
            LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = 16.dp }
        )
    }

    private fun amountsCard() = card(
        listOfNotNull(
            row("You Receive", receiveText),
            row("PerpsFromBalance", usdcText(quote.amount)),
            row("PerpsBridgeFee", usdcText(quote.bridgeFee)).apply {
                setHint {
                    showAlert(key, LocaleController.getString("PerpsBalanceWithdrawalNote"))
                }
            },
            quote.firstTransferFee?.let { row("PerpsFirstWithdrawalFee", usdcText(it)) }
        )
    )

    private fun destinationCard() = card(
        listOf(row("Network", MBlockchain.arbitrum.displayName), destinationRow())
    )

    private fun card(rows: List<KeyValueRowView>) = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        rows.forEachIndexed { index, row ->
            row.setLast(index == rows.lastIndex)
            addView(row)
        }
    }

    private fun row(key: String, value: CharSequence) =
        KeyValueRowView(context, LocaleController.getString(key), value)

    private fun usdcText(amount: String): String =
        amount.toDoubleOrNull()?.toWithdrawalUsdcText() ?: "$amount $futuresPaymentSymbol"

    private fun destinationRow(): KeyValueRowView {
        val address = quote.destination ?: return row("PerpsWithdrawalDestinationWallet", "—")
        val text = address.formatStartEndAddress(6, 6)
        val value = SpannableStringBuilder(text).apply {
            AddressPopupHelpers.configSpannableAddress(
                viewController = WeakReference(this@FuturesBalanceWithdrawalVC),
                title = null,
                spannedString = this,
                startIndex = 0,
                length = text.length,
                network = MBlockchainNetwork.ofAccountId(accountId),
                blockchain = MBlockchain.arbitrum,
                address = address,
                popupXOffset = 0,
                centerHorizontally = false,
                showTemporaryViewOption = false
            )
            styleDots()
            setSpan(
                WForegroundColorSpan(WColor.PrimaryText),
                0,
                text.length,
                Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
            )
        }
        return row("PerpsWithdrawalDestinationWallet", value)
    }

    private fun addSections() {
        content.removeAllViews()
        sections.clear()
        if (isBalanceChanged) addSection(balanceChangedNotice())
        addSection(summaryCard())
        addSection(amountsCard())
        addSection(destinationCard())
    }

    private fun refreshReview() {
        if (isSubmitting) return
        isSubmitting = true
        confirmButton.isLoading = true
        scope.launch {
            val refreshed = try {
                WalletCore.call(ApiMethod.Perps.PrepareBalanceWithdrawal(accountId))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                isSubmitting = false
                confirmButton.isLoading = false
                val message = (e as? JSWebViewBridge.ApiError)?.thrownMessage.orEmpty()
                showAlert(LocaleController.getString("Error"), futuresErrorText(message))
                return@launch
            }
            isSubmitting = false
            confirmButton.isLoading = false
            val isChanged = refreshed.shownFigures != quote.shownFigures
            quote = refreshed
            if (isChanged) {
                isBalanceChanged = true
                addSections()
                updateTheme()
            } else if (!quote.isExpired) {
                // The user confirms the same figures
                confirm()
            }
        }
    }

    private val MApiPerpsBalanceWithdrawal.shownFigures
        get() = listOf(
            usdcText(receiveAmount),
            usdcText(amount),
            usdcText(bridgeFee),
            firstTransferFee?.let(::usdcText),
            destination
        )

    private val MApiPerpsBalanceWithdrawal.isExpired
        get() = (expiresAt ?: 0) <= System.currentTimeMillis()

    private fun confirm() {
        if (isSubmitting) return
        if (quote.isExpired) {
            refreshReview()
            return
        }
        ProtectedActionAuth.confirm(
            onConfirmed = ::submit,
            requiresFreshAuthentication = true,
            onPasscodeRequired = passcode@{
                if (!ConfigStore.isFuturesEnabled) return@passcode
                push(
                    FuturesPasscodeConfirmVC(
                        context,
                        PasscodeViewState.CustomHeader(
                            passcodeHeader(),
                            LocaleController.getString("Confirm")
                        ),
                        task = ::submit
                    )
                )
            }
        )
    }

    private fun passcodeHeader(): View {
        val availableHeight = window?.windowView?.height ?: 0
        return PasscodeHeaderSendView(
            WeakReference(this),
            (availableHeight * PasscodeScreenView.TOP_HEADER_MAX_HEIGHT_RATIO).roundToInt(),
            titleSizeSp = BALANCE_PRIMARY_SIZE
        ).apply {
            val source = LocaleController.getString("PerpsFromBalance")
                .replaceFirstChar { it.lowercaseChar() }
            val subtitle = SpannableStringBuilder().append(
                source,
                WForegroundColorSpan(WColor.SecondaryText),
                Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            config(
                token?.let { Content.of(it, false) } ?: Content(Content.Image.Empty),
                receiveBalanceText,
                subtitle
            )
        }
    }

    private fun submit(enclaveToken: String) {
        if (!ConfigStore.isFuturesEnabled || isSubmitting) return
        val quoteId = quote.id ?: return
        isSubmitting = true
        view.lockView()
        confirmButton.isLoading = true
        val operationId = UUID.randomUUID().toString()
        handoff = FuturesOperationHandoff(accountId, operationId, waitsForDeposit = false) {
            pendingSubmissionId = null
            window?.dismissLastNav()
        }.also { it.start() }
        val execution = PerpsStore.execute(
            MApiPerpsOperation(
                id = operationId,
                accountId = accountId,
                assetId = PERPS_BALANCE_WITHDRAWAL_ASSET_ID,
                kind = PERPS_QUOTE_WITHDRAW,
                state = PERPS_OPERATION_RUNNING,
                stage = "preparing",
                createdAt = System.currentTimeMillis(),
                withdrawalAmount = quote.amount,
                balanceWithdrawal = quote
            ),
            submit = {
                WalletCore.call(
                    ApiMethod.Perps.ExecuteBalanceWithdrawal(
                        accountId,
                        enclaveToken,
                        quoteId,
                        operationId
                    )
                )
            },
            resolveFailure = ::futuresSubmissionFailure
        )
        pendingSubmissionId = operationId
        dismissWhenSubmitted()
        scope.launch {
            val result = execution.await()
            if (pendingSubmissionId != operationId) return@launch
            // Ended before the toast took it, so the review says how it ended
            handoff?.stop()
            pendingSubmissionId = null
            if (navigationController?.viewControllers?.lastOrNull() is FuturesPasscodeConfirmVC) {
                pop()
            }
            isSubmitting = false
            view.unlockView()
            confirmButton.isLoading = false
            if (result.state == PERPS_OPERATION_COMPLETED) {
                window?.dismissLastNav()
                return@launch
            }
            // Nothing was sent
            if (result.error == PERPS_QUOTE_EXPIRED_ERROR ||
                result.error == PERPS_REVIEW_CHANGED_ERROR
            ) {
                refreshReview()
                return@launch
            }
            showAlert(
                futuresOperationTitle(result),
                futuresOperationMessage(result),
                buttonPressed = { window?.dismissLastNav() }
            )
        }
    }

    private companion object {
        const val SUMMARY_ICON_SIZE = 80
        const val BUTTON_BOTTOM_MARGIN = 16
        const val NOTICE_START_COLOR = 0xFFFFC34D.toInt()
        const val NOTICE_END_COLOR = 0xFFFF8B3D.toInt()
    }
}
