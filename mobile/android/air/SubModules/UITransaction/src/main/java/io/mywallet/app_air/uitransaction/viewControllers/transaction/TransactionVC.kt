package io.mywallet.app_air.uitransaction.viewControllers.transaction

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextPaint
import android.text.style.ClickableSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.Toast
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.constraintlayout.widget.ConstraintSet
import androidx.core.view.isGone
import androidx.core.widget.NestedScrollView
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.HeaderActionsView
import io.mywallet.app_air.uicomponents.commonViews.KeyValueRowView
import io.mywallet.app_air.uicomponents.commonViews.QuantumProtectionArticleLink
import io.mywallet.app_air.uicomponents.commonViews.WAddressActionView
import io.mywallet.app_air.uicomponents.commonViews.cells.HeaderCell
import io.mywallet.app_air.uicomponents.commonViews.cells.activity.IncomingCommentDrawable
import io.mywallet.app_air.uicomponents.commonViews.cells.activity.OutgoingCommentDrawable
import io.mywallet.app_air.uicomponents.commonViews.quantumProtectionArticleUrl
import io.mywallet.app_air.uicomponents.drawable.SeparatorBackgroundDrawable
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.exactly
import io.mywallet.app_air.uicomponents.extensions.setPaddingDp
import io.mywallet.app_air.uicomponents.extensions.setPaddingDpLocalized
import io.mywallet.app_air.uicomponents.extensions.styleDots
import io.mywallet.app_air.uicomponents.extensions.unspecified
import io.mywallet.app_air.uicomponents.helpers.AddressPopupHelpers.Companion.presentMenu
import io.mywallet.app_air.uicomponents.helpers.ClipboardHelpers
import io.mywallet.app_air.uicomponents.helpers.FontManager
import io.mywallet.app_air.uicomponents.helpers.HapticType
import io.mywallet.app_air.uicomponents.helpers.Haptics
import io.mywallet.app_air.uicomponents.helpers.SpannableHelpers
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.widgets.WFrameLayout
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WReplaceableLabel
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.animateHeight
import io.mywallet.app_air.uicomponents.widgets.fadeIn
import io.mywallet.app_air.uicomponents.widgets.fadeOut
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup.BackgroundStyle
import io.mywallet.app_air.uicomponents.widgets.sensitiveDataContainer.WSensitiveDataContainer
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uiinappbrowser.InAppBrowserVC
import io.mywallet.app_air.uipasscode.ProtectedActionAuth
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeConfirmVC
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeViewState
import io.mywallet.app_air.uisend.send.SendVC
import io.mywallet.app_air.uistake.earn.EarnRootVC
import io.mywallet.app_air.uistake.staking.StakingVC
import io.mywallet.app_air.uistake.staking.StakingViewModel
import io.mywallet.app_air.uiswap.screens.swap.SwapVC
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.doubleAbsRepresentation
import io.mywallet.app_air.walletbasecontext.utils.formatDateAndTime
import io.mywallet.app_air.walletbasecontext.utils.formatStartEndAddress
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletbasecontext.utils.requireDrawableCompat
import io.mywallet.app_air.walletbasecontext.utils.toBigInteger
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletbasecontext.utils.withLocalizedNumbers
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.BiometricHelpers
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcontext.utils.VerticalImageSpan
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.helpers.ExplorerHelpers
import io.mywallet.app_air.walletcore.isUtxoChain
import io.mywallet.app_air.walletcore.models.InAppBrowserConfig
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiReserveKeyRegistration
import io.mywallet.app_air.walletcore.moshi.ApiTransactionStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiSwapAsset
import io.mywallet.app_air.walletcore.moshi.MApiSwapTransactionRef
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFee
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFeePrecision
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFeeTerms
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ActivityStore
import io.mywallet.app_air.walletcore.stores.NftStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import java.math.BigInteger
import java.math.RoundingMode
import java.util.Date
import kotlin.math.absoluteValue
import kotlin.math.roundToInt

private const val RESERVE_KEY_ML_HASH_LABEL = "ML-DSA hash"
private const val RESERVE_KEY_SLH_HASH_LABEL = "SLH-DSA hash"

@SuppressLint("ViewConstructor")
class TransactionVC(
    context: Context,
    private val showingAccountId: String,
    tx: MApiTransaction,
    private val isInBottomSheet: Boolean = true,
    private val titleOverride: String? = null,
    private val estimatedUnstakePayoutAt: Long? = null,
    private val isUnstakeResult: Boolean = false
) : WViewController(context),
    WalletCore.EventObserver {
    @Suppress("PropertyName")
    override val TAG = "Transaction"

    override val isSwipeBackAllowed = !isInBottomSheet
    override val displayedAccount =
        DisplayedAccount(showingAccountId, AccountStore.isPushedTemporary)

    private val isCenteredWindowMode: Boolean
        get() = navigationController?.isCenteredWindow == true

    private val isFullScreenShortWideWindow: Boolean
        get() = navigationController?.isShortWideWindow == true

    private val isDetailsExpandedByDefault: Boolean
        get() = isCenteredWindowMode || isFullScreenShortWideWindow

    private val effectiveExpandProgress: Float
        get() = if (isDetailsExpandedByDefault) 1f else (modalExpandProgress ?: 0f)

    private companion object {
        const val TITLE_TEXT_SIZE = 22f
        const val PERPS_DEPOSIT_SWAP_PROVIDER = "NEAR Intents"
    }

    private fun adjustTransactionStatusForUi(transaction: MApiTransaction): MApiTransaction {
        when (transaction) {
            // A perps operation is shown by the Futures receipt, and never comes here
            is MApiTransaction.Swap, is MApiTransaction.Perps -> {
                return transaction
            }

            is MApiTransaction.Transaction -> {
                if (!transaction.isIncoming && (transaction.isPending() || transaction.isLocal())) {
                    return transaction.copy(status = ApiTransactionStatus.CONFIRMED).also {
                        it.replacedStableId = transaction.replacedStableId
                    }
                }
                return transaction
            }
        }
    }

    // Set only from activities as the store sends them: `transaction`, and the details requested with it, can show a
    // sent transfer as confirmed while it is pending
    private var isPendingTransaction = tx is MApiTransaction.Transaction && tx.isPending()
    private var transaction = adjustTransactionStatusForUi(tx)

    private var loadingDetailsActivityId: String? = null

    val titleLabel: WReplaceableLabel by lazy {
        WReplaceableLabel(context).apply {
            id = UIComponentsR.id.transaction_title
            isSelected = true
            isHorizontalFadingEdgeEnabled = true
            setGravity(Gravity.START)
        }
    }

    val tagLabel: WLabel by lazy {
        WLabel(context).apply {
            id = UIComponentsR.id.transaction_status
            setPaddingDp(4, 0, 4, 0)
            setStyle(14f, WFont.Medium)
            gravity = Gravity.CENTER
            setSingleLine()
            isGone = true
        }
    }

    private val titleView: WView by lazy {
        WView(context).apply {
            addView(titleLabel, ConstraintLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
            addView(tagLabel, ConstraintLayout.LayoutParams(WRAP_CONTENT, 20.dp))
            setConstraints {
                toTop(titleLabel)
                toBottom(titleLabel)
                toStart(titleLabel)
                endToStart(titleLabel, tagLabel)
                constrainedWidth(titleLabel.id, true)
                setHorizontalChainStyle(titleLabel.id, ConstraintSet.CHAIN_PACKED)
                setHorizontalBias(titleLabel.id, 0f)

                toTop(tagLabel)
                toBottom(tagLabel)
                startToEnd(tagLabel, titleLabel, 8f)
                toEnd(tagLabel)
            }
        }
    }

    private val firstLabel: WSensitiveDataContainer<WLabel> by lazy {
        val lbl = WLabel(context)
        val transaction = transaction
        when (transaction) {
            is MApiTransaction.Transaction -> {
                lbl.setStyle(36f, WFont.Medium)
                val token = TokenStore.getToken(transaction.tokenId)
                token?.let {
                    lbl.setAmount(
                        transaction.amount,
                        token.decimals,
                        token.symbol,
                        token.decimals,
                        smartDecimals = true,
                        showPositiveSign = true,
                        forceCurrencyToRight = true,
                        amountPrecision = token.amountPrecision
                    )
                }
            }

            is MApiTransaction.Swap -> {
                lbl.setStyle(22f, WFont.Medium)
                transaction.fromToken?.let { token ->
                    lbl.setAmount(
                        -transaction.fromAmount.absoluteValue,
                        token.decimals,
                        token.symbol,
                        token.decimals,
                        true,
                        amountPrecision = token.amountPrecision
                    )
                }
            }

            is MApiTransaction.Perps -> Unit
        }
        WSensitiveDataContainer(
            lbl,
            WSensitiveDataContainer.MaskConfig(
                8,
                2,
                Gravity.CENTER,
                protectContentLayoutSize = false
            )
        )
    }

    private val secondLabel: WSensitiveDataContainer<WLabel> by lazy {
        val lbl = WLabel(context).apply {
            setStyle(22f, WFont.Medium)
        }
        val transaction = transaction
        when (transaction) {
            is MApiTransaction.Transaction -> {
                val token = TokenStore.getToken(transaction.tokenId)
                token?.let {
                    lbl.setAmount(
                        (
                            token.price
                                ?: 0.0
                            ) * transaction.amount.doubleAbsRepresentation(token.decimals),
                        token.decimals,
                        WalletCore.baseCurrency.sign,
                        token.decimals,
                        true
                    )
                }
            }

            is MApiTransaction.Swap -> {
                transaction.toToken?.let { token ->
                    lbl.setAmount(
                        transaction.toAmount,
                        token.decimals,
                        token.symbol,
                        token.decimals,
                        smartDecimals = true,
                        showPositiveSign = true,
                        amountPrecision = token.amountPrecision
                    )
                }
            }

            is MApiTransaction.Perps -> Unit
        }
        WSensitiveDataContainer(lbl, WSensitiveDataContainer.MaskConfig(8, 2, Gravity.CENTER))
    }

    private val commentLabel: WLabel by lazy {
        val lbl = WLabel(context)
        lbl.setStyle(adaptiveFontSize())
        lbl.setTextColor(Color.WHITE)
        lbl.useCustomEmoji = true
        lbl
    }

    private val decryptButtonBackground: WRippleDrawable by lazy {
        WRippleDrawable.create(20f.dp).apply {
            backgroundColor = Color.WHITE
            rippleColor = Color.BLACK.colorWithAlpha(25)
        }
    }
    private val decryptButton: WLabel by lazy {
        if (transaction !is MApiTransaction.Transaction) throw Exception()
        val btn = WLabel(context)
        btn.text = LocaleController.getString("Decrypt")
        btn.background = decryptButtonBackground
        btn.gravity = Gravity.CENTER
        btn.setPaddingDp(8, 4, 8, 4)
        btn.setOnClickListener {
            val accountId = AccountStore.activeAccountId ?: return@setOnClickListener
            ProtectedActionAuth.confirm(
                onConfirmed = { token -> decryptComment(accountId, token, null) },
                onPasscodeRequired = { showPasscodeDecrypt(accountId) }
            )
        }
        btn
    }

    private fun showPasscodeDecrypt(accountId: String) {
        val window = window ?: return
        val nav = WNavigationController(
            window,
            WNavigationController.PresentationConfig.PreferredFullScreen
        )
        nav.setRoot(
            PasscodeConfirmVC(
                context,
                PasscodeViewState.Default(
                    LocaleController.getString("Message is encrypted"),
                    LocaleController.getString(
                        if (WGlobalStorage.isAnyBiometricActivated() &&
                            BiometricHelpers.canAuthenticate(context)
                        ) {
                            "Enter passcode or use fingerprint"
                        } else {
                            "Enter Passcode"
                        }
                    ),
                    LocaleController.getString("Decrypt"),
                    showNavigationSeparator = false,
                    startWithBiometrics = true
                ),
                task = { token -> decryptComment(accountId, token, nav) }
            )
        )
        window.present(nav)
    }

    private fun decryptComment(
        accountId: String,
        token: String,
        passcodeNav: WNavigationController?
    ) {
        val currentTransaction = transaction as? MApiTransaction.Transaction ?: return
        if (!decryptButton.isEnabled) return
        decryptButton.isEnabled = false
        WalletCore.call(
            ApiMethod.WalletData.DecryptComment(accountId, currentTransaction, token)
        ) { res, err ->
            if (err != null || res == null) {
                decryptButton.isEnabled = true
                val passcodeVC = passcodeNav?.viewControllers?.firstOrNull() as? PasscodeConfirmVC
                val error = err?.parsed ?: MBridgeError.Type.UNEXPECTED_ERROR
                if (passcodeVC != null) {
                    passcodeVC.restartAuth()
                    passcodeVC.showError(error)
                } else {
                    showError(error)
                }
                return@call
            }
            commentLabel.text = res
            commentView.removeView(decryptButton)
            commentView.setConstraints {
                toEnd(commentLabel)
                constrainMaxWidth(commentLabel.id, ConstraintSet.MATCH_CONSTRAINT_SPREAD)
            }
            passcodeNav?.let { window?.dismissNav(it) }
        }
    }

    private val commentView: WView by lazy {
        val v = WView(context)
        v.addView(commentLabel, ConstraintLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        val transaction = transaction
        val canDecrypt =
            AccountStore.activeAccount?.accountType == MAccount.AccountType.MNEMONIC
        if (transaction is MApiTransaction.Transaction) {
            if (!transaction.encryptedComment.isNullOrEmpty()) {
                commentLabel.text = SpannableHelpers.encryptedCommentSpan(context)
                if (canDecrypt) {
                    v.addView(
                        decryptButton,
                        ConstraintLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT)
                    )
                    decryptButton.setTextColor(
                        if (transaction.isIncoming) {
                            WColor.IncomingComment.color
                        } else {
                            WColor.OutgoingComment.color
                        }
                    )
                }
            } else {
                commentLabel.text = transaction.comment
            }
            if (transaction.isIncoming) {
                v.setPaddingDpLocalized(18, 6, 12, 6)
            } else {
                v.setPaddingDpLocalized(12, 6, 18, 6)
            }
        }
        v.minimumHeight = 36.dp
        v.setConstraints {
            constrainedWidth(commentLabel.id, true)
            toTop(commentLabel)
            toStart(commentLabel)
            toBottom(commentLabel)
            if (transaction is MApiTransaction.Transaction &&
                !transaction.encryptedComment.isNullOrEmpty() &&
                canDecrypt
            ) {
                setHorizontalBias(decryptButton.id, 1f)
                toCenterY(decryptButton)
                endToStart(commentLabel, decryptButton, 8f)
                toEnd(decryptButton)
                v.post {
                    v.setConstraints {
                        constrainMaxWidth(
                            commentLabel.id,
                            commentView.width - decryptButton.width - 38.dp
                        )
                    }
                }
            } else {
                toEnd(commentLabel)
            }
        }
        v
    }

    private val separatorDrawable = SeparatorBackgroundDrawable().apply {
        backgroundWColor = WColor.Background
    }

    private var transactionHeaderView: TransactionHeaderView? = null
    private var swapHeaderView: SwapHeaderView? = null
    private var nftHeaderView: NftHeaderView? = null
    private val headerViewContainer: WFrameLayout by lazy {
        WFrameLayout(context).apply {
            addView(headerView, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
    }
    private val headerView = WView(context).apply {
        clipChildren = false
    }

    private fun ensureCorrectHeaderView() {
        val transaction = transaction

        if (transaction is MApiTransaction.Transaction) {
            if (transaction.nft != null) {
                if (nftHeaderView != null) {
                    nftHeaderView?.transaction = transaction
                    nftHeaderView?.reloadData()
                    return
                }

                headerView.removeAllViews()
                transactionHeaderView = null
                swapHeaderView = null
                nftHeaderView = NftHeaderView(WeakReference(this), transaction) { nft ->
                    WalletCore.notifyEvent(WalletEvent.OpenNft(showingAccountId, nft))
                }
                headerView.addView(nftHeaderView)
            } else {
                if (transactionHeaderView != null) {
                    transactionHeaderView?.transaction = transaction
                    transactionHeaderView?.reloadData()
                    return
                }

                headerView.removeAllViews()
                nftHeaderView = null
                swapHeaderView = null
                transactionHeaderView =
                    TransactionHeaderView(WeakReference(this), transaction) { tokenId ->
                        navigateToToken(tokenId)
                    }
                headerView.addView(transactionHeaderView)
            }

            if (transaction.hasComment) {
                headerView.addView(
                    commentView,
                    ConstraintLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT)
                )
            }

            headerView.setConstraints {
                val innerHeaderView: WView = nftHeaderView ?: transactionHeaderView
                    ?: error("Transaction header view was not created")

                toTop(innerHeaderView, 24f)
                toCenterX(innerHeaderView)

                if (transaction.hasComment) {
                    constrainedWidth(commentView.id, true)
                    topToBottom(commentView, innerHeaderView, 23f)
                    toCenterX(commentView, 20f)
                    toBottom(commentView, 22f)
                } else {
                    toBottom(innerHeaderView, if (innerHeaderView is NftHeaderView) 24f else 26f)
                }
            }
        }

        if (transaction is MApiTransaction.Swap) {
            if (swapHeaderView != null) {
                swapHeaderView?.transaction = transaction
                swapHeaderView?.reloadData()
                return
            }

            headerView.removeAllViews()
            nftHeaderView = null
            transactionHeaderView = null
            val swapHeaderView = SwapHeaderView(context, transaction) { tokenId ->
                navigateToToken(tokenId)
            }
            this.swapHeaderView = swapHeaderView
            headerView.addView(swapHeaderView)

            headerView.setConstraints {
                toCenterX(swapHeaderView)
                toTop(swapHeaderView, 24f)
                toBottom(swapHeaderView, 21f)
            }
        }
    }

    private fun generateActions(): List<HeaderActionsView.Item> = listOfNotNull(
        if (isInBottomSheet && !isDetailsExpandedByDefault) {
            HeaderActionsView.Item(
                HeaderActionsView.Identifier.DETAILS,
                context.requireDrawableCompat(R.drawable.ic_act_details_outline),
                LocaleController.getString("Details")
            )
        } else {
            null
        },
        if (shouldShowRepeatAction()) {
            HeaderActionsView.Item(
                HeaderActionsView.Identifier.REPEAT,
                context.requireDrawableCompat(R.drawable.ic_act_repeat_outline),
                LocaleController.getString("Repeat")
            )
        } else {
            null
        },
        if (!transaction.getTxHash().isNullOrEmpty()) {
            HeaderActionsView.Item(
                HeaderActionsView.Identifier.SHARE,
                context.requireDrawableCompat(R.drawable.ic_act_share_outline),
                LocaleController.getString("Share")
            )
        } else {
            null
        }
    )

    private val actionsView = HeaderActionsView(
        context,
        generateActions(),
        onClick = { identifier ->
            when (identifier) {
                HeaderActionsView.Identifier.DETAILS -> {
                    toggleModalState()
                }

                HeaderActionsView.Identifier.REPEAT -> {
                    repeatPressed()
                }

                HeaderActionsView.Identifier.SHARE -> {
                    sharePressed()
                }

                else -> {
                    throw Error()
                }
            }
        }
    )

    private val transactionDetailsLabel: WLabel by lazy {
        WLabel(context).apply {
            setStyle(14f, WFont.Medium)
            text = LocaleController.getString("Details")
            setPadding(0, 0, 0, 10.dp)
        }
    }

    private var transactionAddressHeader: HeaderCell? = null
    private var transactionAddress: WView? = null
    private var transactionAddressView: WAddressActionView? = null

    private var detailsRowViews = ArrayList<KeyValueRowView>()
    private var estimatedTimeRow: KeyValueRowView? = null
    private var shouldShowFeeInBaseCurrency = false
    private val feeRow: KeyValueRowView? by lazy {
        KeyValueRowView(
            context,
            LocaleController.getString("Fee"),
            calcFee(transaction) ?: "",
            mode = KeyValueRowView.Mode.SECONDARY,
            isLast = false,
            viewId = UIComponentsR.id.transaction_fee_row
        ).apply {
            isSensitiveData = true
            useSkeletonIndicatorWithWidth = 80.dp
            isLoading = valueLabel.contentView.text.isNullOrEmpty()
            valueLabel.contentView.setOnClickListener {
                if (!valueLabel.contentView.isClickable) return@setOnClickListener
                shouldShowFeeInBaseCurrency = !shouldShowFeeInBaseCurrency
                updateFeeRow()
            }
        }
    }
    private var transactionIdRow: KeyValueRowView? = null
    private var swapProviderIdRow: KeyValueRowView? = null
    private var perpsDepositSwapIdRow: KeyValueRowView? = null
    private var swapTransactionIdRows = ArrayList<SwapTransactionIdRow>()
    private var reserveKeyHashRows = ArrayList<ReserveKeyHashRow>()
    private val transactionDetails: WView by lazy {
        val v = WView(context)
        v.addView(transactionDetailsLabel)
        val shouldShowViewInExplorer = transaction.getExplorerTxHash() != null
        val transaction = transaction
        when (transaction) {
            is MApiTransaction.Transaction -> {
                val nft = transaction.nft
                if (transaction.isNft && nft != null) {
                    detailsRowViews.add(
                        KeyValueRowView(
                            context,
                            LocaleController.getString("Collection"),
                            "",
                            KeyValueRowView.Mode.SECONDARY,
                            false
                        ).apply {
                            setValueView(
                                WLabel(context).apply {
                                    setStyle(adaptiveFontSize())
                                    setTextColor(WColor.Tint)
                                    isTinted = true
                                    setOnClickListener {
                                        if (
                                            NftStore.accountOwnsCollection(
                                                showingAccountId,
                                                nft.collectionAddress,
                                                nft.chain ?: MBlockchain.ton
                                            )
                                        ) {
                                            window?.dismissLastNav {
                                                WalletCore.notifyEvent(
                                                    WalletEvent.OpenNftCollection(
                                                        showingAccountId,
                                                        nft
                                                    )
                                                )
                                            }
                                            return@setOnClickListener
                                        }
                                        val url = nft.collectionUrl ?: return@setOnClickListener
                                        WalletCore.notifyEvent(
                                            WalletEvent.OpenUrl(url)
                                        )
                                    }
                                    text =
                                        if (nft.isStandalone()) {
                                            LocaleController.getString(
                                                "Standalone"
                                            )
                                        } else {
                                            nft.collectionName ?: ""
                                        }
                                }
                            )
                        }
                    )
                } else if (!transaction.hidesAmount) {
                    TokenStore.getToken(transaction.tokenId)?.let { token ->
                        val equivalent = if (transaction.type == ApiTransactionType.APPROVAL) {
                            null
                        } else {
                            token.price?.let { price ->
                                (
                                    price *
                                        transaction.amount.doubleAbsRepresentation(
                                            decimals = token.decimals
                                        )
                                    ).toString(
                                    token.decimals,
                                    WalletCore.baseCurrency.sign,
                                    WalletCore.baseCurrency.decimalsCount,
                                    smartDecimals = true,
                                    rounding = RoundingMode.DOWN
                                )
                            }
                        }
                        val amount = if (transaction.type == ApiTransactionType.APPROVAL) {
                            transaction.formatApprovalAmount() ?: ""
                        } else {
                            transaction.amount.abs().toString(
                                decimals = token.decimals,
                                currency = token.symbol,
                                currencyDecimals = token.decimals,
                                showPositiveSign = false,
                                forceCurrencyToRight = true
                            )
                        }
                        detailsRowViews.add(
                            KeyValueRowView(
                                context,
                                LocaleController.getString(
                                    if (transaction.type == ApiTransactionType.APPROVAL) {
                                        "Allowance"
                                    } else {
                                        "Amount"
                                    }
                                ),
                                amount + if (equivalent != null) " ($equivalent)" else "",
                                mode = KeyValueRowView.Mode.SECONDARY,
                                isLast = false
                            ).apply {
                                isSensitiveData = true
                            }
                        )
                    }
                }
                val estimatedTime = formatUtxoEtaForDetails(transaction)
                KeyValueRowView(
                    context,
                    LocaleController.getString("Estimated Time"),
                    estimatedTime ?: "",
                    mode = KeyValueRowView.Mode.SECONDARY,
                    isLast = false
                ).apply {
                    visibility = if (estimatedTime == null) View.GONE else View.VISIBLE
                    estimatedTimeRow = this
                    detailsRowViews.add(this)
                }
                feeRow?.let { detailsRowViews.add(it) }
                if (detailsRowViews.isEmpty()) {
                    transactionDetailsLabel.visibility = View.GONE
                }
            }

            is MApiTransaction.Swap -> {
                detailsRowViews.add(
                    KeyValueRowView(
                        context,
                        LocaleController.getString("Swapped at"),
                        transaction.dt.formatDateAndTime(),
                        mode = KeyValueRowView.Mode.SECONDARY,
                        isLast = false
                    ).apply { visibility = View.GONE }
                )
                val fromToken = transaction.fromToken
                detailsRowViews.add(
                    KeyValueRowView(
                        context,
                        LocaleController.getString("Sent"),
                        transaction.fromAmount.absoluteValue.toString(
                            fromToken?.decimals ?: 9,
                            fromToken?.symbol ?: "",
                            fromToken?.decimals ?: 9,
                            smartDecimals = false,
                            showPositiveSign = false
                        ) ?: "",
                        mode = KeyValueRowView.Mode.SECONDARY,
                        isLast = false
                    ).apply { visibility = View.GONE }
                )
                val toToken = transaction.toToken
                detailsRowViews.add(
                    KeyValueRowView(
                        context,
                        LocaleController.getString("Received"),
                        transaction.toAmount.toString(
                            toToken?.decimals ?: 9,
                            toToken?.symbol ?: "",
                            toToken?.decimals ?: 9,
                            smartDecimals = false,
                            showPositiveSign = false
                        ) ?: "",
                        mode = KeyValueRowView.Mode.SECONDARY,
                        isLast = false
                    ).apply { visibility = View.GONE }
                )
                val shouldShowFeeRow =
                    (transaction.networkFee ?: 0.0) > 0 ||
                        transaction.shouldLoadDetails == true
                detailsRowViews.add(
                    KeyValueRowView(
                        context,
                        "${
                            LocaleController.getString(
                                "Price per"
                            )
                        }\u202D 1 ${toToken?.symbol ?: ""}",
                        (transaction.fromAmount.absoluteValue / transaction.toAmount).toString(
                            fromToken?.decimals ?: 9,
                            fromToken?.symbol ?: "",
                            fromToken?.decimals ?: 9,
                            smartDecimals = true,
                            showPositiveSign = false,
                            rounding = RoundingMode.DOWN
                        ) ?: "",
                        KeyValueRowView.Mode.SECONDARY,
                        !shouldShowFeeRow && !shouldShowViewInExplorer
                    )
                )
                feeRow?.let { detailsRowViews.add(it) }
            }

            is MApiTransaction.Perps -> Unit
        }

        detailsRowViews.addAll(createIdRows(idRowsKey()))

        detailsRowViews.forEach { v.addView(it) }
        detailsRowViews.lastOrNull()?.setLast(true)

        layoutDetailsRows(v)
        v
    }

    private data class IdRowsKey(
        val swapProviderName: String?,
        val hasSwapProviderId: Boolean,
        val hasPerpsDepositSwapId: Boolean,
        val swapTransactionIds: List<SwapTransactionIdItem>,
        val hasTransactionId: Boolean,
        val reserveKeyRegistration: ApiReserveKeyRegistration?
    )

    private class ReserveKeyHashRow(val row: KeyValueRowView, val hash: String)

    private var idRowsKey: IdRowsKey? = null

    private fun idRowsKey(): IdRowsKey {
        val swapTransaction = transaction as? MApiTransaction.Swap
        return IdRowsKey(
            swapProviderName = swapTransaction?.cex?.providerName?.takeIf { it.isNotEmpty() },
            hasSwapProviderId = !swapTransaction?.cex?.transactionId.isNullOrEmpty(),
            hasPerpsDepositSwapId = transaction.extra?.perpsDeposit != null,
            swapTransactionIds = getSwapTransactionIdItems(swapTransaction),
            hasTransactionId = transaction.getExplorerTxHash() != null,
            reserveKeyRegistration =
                (transaction as? MApiTransaction.Transaction)?.reserveKeyRegistration
        )
    }

    private fun createIdRows(key: IdRowsKey): List<KeyValueRowView> {
        val rows = ArrayList<KeyValueRowView>()
        if (key.hasSwapProviderId) {
            val providerIdRow = KeyValueRowView(
                context,
                key.swapProviderName?.let {
                    LocaleController.getString("Swap ID for %provider%").replace("%provider%", it)
                } ?: LocaleController.getString("Swap ID"),
                "",
                mode = KeyValueRowView.Mode.SECONDARY,
                isLast = false
            )
            swapProviderIdRow = providerIdRow
            rows.add(providerIdRow)
        }
        if (key.hasPerpsDepositSwapId) {
            val swapIdRow = KeyValueRowView(
                context,
                LocaleController.getString("Swap ID for %provider%")
                    .replace("%provider%", PERPS_DEPOSIT_SWAP_PROVIDER),
                "",
                mode = KeyValueRowView.Mode.SECONDARY,
                isLast = false
            )
            perpsDepositSwapIdRow = swapIdRow
            rows.add(swapIdRow)
        }
        if (key.swapTransactionIds.isNotEmpty()) {
            key.swapTransactionIds.forEach { item ->
                val row = KeyValueRowView(
                    context,
                    LocaleController.getString(item.label),
                    "",
                    mode = KeyValueRowView.Mode.SECONDARY,
                    isLast = false
                )
                rows.add(row)
                swapTransactionIdRows.add(SwapTransactionIdRow(row, item))
            }
        } else if (key.hasTransactionId && swapProviderIdRow == null) {
            val txIdRow = KeyValueRowView(
                context,
                LocaleController.getString("Transaction ID"),
                "",
                mode = KeyValueRowView.Mode.SECONDARY,
                isLast = false
            )
            transactionIdRow = txIdRow
            rows.add(txIdRow)
        }
        key.reserveKeyRegistration?.let { registration ->
            listOf(
                Triple(RESERVE_KEY_ML_HASH_LABEL, registration.mlHash, "\$qp_ml_hash_info"),
                Triple(RESERVE_KEY_SLH_HASH_LABEL, registration.slhHash, "\$qp_slh_hash_info")
            ).forEach { (label, hash, infoKey) ->
                val row = KeyValueRowView(
                    context,
                    label,
                    "",
                    mode = KeyValueRowView.Mode.SECONDARY,
                    isLast = false
                ).apply {
                    setHint { showAlert(label, LocaleController.getString(infoKey)) }
                }
                rows.add(row)
                reserveKeyHashRows.add(ReserveKeyHashRow(row, hash))
            }
        }
        idRowsKey = key
        return rows
    }

    private fun updateIdRows() {
        val currentKey = idRowsKey ?: return
        val key = idRowsKey()
        if (key != currentKey) {
            val oldRows =
                listOfNotNull(swapProviderIdRow, perpsDepositSwapIdRow, transactionIdRow) +
                    swapTransactionIdRows.map { it.row } +
                    reserveKeyHashRows.map { it.row }
            oldRows.forEach { transactionDetails.removeView(it) }
            detailsRowViews.removeAll(oldRows.toSet())
            swapProviderIdRow = null
            perpsDepositSwapIdRow = null
            transactionIdRow = null
            swapTransactionIdRows.clear()
            reserveKeyHashRows.clear()
            val newRows = createIdRows(key)
            newRows.forEach { transactionDetails.addView(it) }
            detailsRowViews.addAll(newRows)
            layoutDetailsRows(transactionDetails)
        }
        updateIdRowValues()
    }

    private fun updateIdRowValues() {
        transactionIdRow?.setValue(transactionIdValue)
        swapProviderIdRow?.setValue(swapProviderIdValue)
        perpsDepositSwapIdRow?.setValue(perpsDepositSwapIdValue)
        swapTransactionIdRows.forEach {
            it.row.setValue(swapTransactionIdValue(it))
        }
        reserveKeyHashRows.forEach {
            it.row.setValue(reserveKeyHashValue(it))
        }
    }

    private fun layoutDetailsRows(v: WView) {
        v.setConstraints {
            toTop(transactionDetailsLabel, 16f)
            detailsRowViews.forEachIndexed { index, rowView ->
                clear(rowView.id, ConstraintSet.BOTTOM)
                if (index == 0) {
                    topToBottom(rowView, transactionDetailsLabel, 0f)
                } else {
                    topToBottom(rowView, detailsRowViews[index - 1])
                }
                toCenterX(rowView)
            }
            toBottom(detailsRowViews.last())
            toStart(transactionDetailsLabel, 20f)
        }
    }

    private val cexFooter by lazy { CexActivityDetailsFooter(context) }
    private val quantumProtectionArticleLink: QuantumProtectionArticleLink? by lazy {
        if ((transaction as? MApiTransaction.Transaction)?.reserveKeyRegistration == null) {
            null
        } else {
            QuantumProtectionArticleLink(context, ::openQuantumProtectionArticle)
        }
    }
    private val cexFooterHandler = Handler(Looper.getMainLooper())
    private val cexFooterRefresh = Runnable { updateCexFooter() }

    private fun updateCexFooter() {
        cexFooterHandler.removeCallbacks(cexFooterRefresh)
        val deadline = cexFooter.configure(transaction as? MApiTransaction.Swap)
        if (!isDisappeared && deadline != null) {
            cexFooterHandler.postDelayed(
                cexFooterRefresh,
                (deadline - System.currentTimeMillis()).coerceAtLeast(1L)
            )
        }
    }

    override fun viewWillAppear() {
        super.viewWillAppear()
        updateCexFooter()
    }

    override fun viewWillDisappear() {
        super.viewWillDisappear()
        cexFooterHandler.removeCallbacks(cexFooterRefresh)
    }

    override fun onDestroy() {
        cexFooterHandler.removeCallbacks(cexFooterRefresh)
        super.onDestroy()
    }

    private val innerContentView: WView by lazy {
        val v = WView(context)
        v.addView(headerViewContainer, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        v.addView(
            actionsView,
            ConstraintLayout.LayoutParams(MATCH_PARENT, HeaderActionsView.HEIGHT.dp)
        )
        val transaction = transaction as? MApiTransaction.Transaction
        if (transaction?.shouldShowTransactionAddress == true) {
            initTransactionAddress(transaction)
            displayTransactionAddress(transaction)
            updateTransactionAddressBackgroundColor()
        }
        val transactionAddress = this.transactionAddress
        if (transactionAddress != null) {
            v.addView(transactionAddress, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
        v.addView(transactionDetails, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        val articleLink = quantumProtectionArticleLink
        if (articleLink != null) {
            v.addView(articleLink, ConstraintLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        }
        v.addView(cexFooter, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        v.setConstraints {
            toTop(headerViewContainer)
            toCenterX(headerViewContainer)
            topToBottom(actionsView, headerViewContainer, ViewConstants.GAP.toFloat())
            if (transactionAddress != null) {
                topToBottom(transactionAddress, actionsView, ViewConstants.GAP.toFloat())
                topToBottom(transactionDetails, transactionAddress, ViewConstants.GAP.toFloat())
                toCenterX(transactionAddress, ViewConstants.HORIZONTAL_PADDINGS.toFloat())
            } else {
                topToBottom(transactionDetails, actionsView, ViewConstants.GAP.toFloat())
            }
            toCenterX(transactionDetails, ViewConstants.HORIZONTAL_PADDINGS.toFloat())
            toBottomPx(cexFooter, navigationController?.getSystemBars()?.bottom ?: 0)
            if (articleLink != null) {
                topToBottom(articleLink, transactionDetails, 4f)
                toCenterX(articleLink)
                topToBottom(cexFooter, articleLink)
            } else {
                topToBottom(cexFooter, transactionDetails)
            }
            toCenterX(cexFooter, ViewConstants.HORIZONTAL_PADDINGS.toFloat())
            setVerticalBias(transactionDetails.id, 0f)
            setVerticalBias(cexFooter.id, 0f)
        }
        v
    }
    private val scrollingContentView: WView by lazy {
        WView(context).apply {
            addView(innerContentView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }.also(::layoutScrollingContent)
    }

    private fun layoutScrollingContent(scrollingContentView: WView) {
        val topInset = navigationBar?.calculatedMinHeight ?: WNavigationBar.DEFAULT_HEIGHT.dp
        scrollingContentView.setConstraints {
            toTopPx(innerContentView, topInset)
            constrainMinHeight(innerContentView.id, (window?.windowView?.height ?: 0) - topInset)
        }
    }

    private val scrollView: NestedScrollView by lazy {
        NestedScrollView(context).apply {
            id = View.generateViewId()
            addView(scrollingContentView, ConstraintLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
    }

    private fun initTransactionAddress(transaction: MApiTransaction.Transaction) {
        val addressDetailsLabel = HeaderCell(context).apply {
            transactionAddressHeader = this
        }

        val addressView = WAddressActionView(context).apply {
            id = UIComponentsR.id.transaction_address_row
            balanceShortAddressLine = true
            onTap = { view, _ ->
                transactionAddress?.let { onAddressClicked(it, view, transaction) }
            }
        }
        transactionAddressView = addressView

        WView(context).apply {
            addView(addressDetailsLabel)
            addView(
                addressView,
                ConstraintLayout.LayoutParams(
                    WRAP_CONTENT,
                    WRAP_CONTENT
                )
            )
            setConstraints {
                toTop(addressDetailsLabel)
                toStart(addressDetailsLabel)
                constrainedWidth(addressView.id, true)
                toCenterX(addressView, 12f)
                setHorizontalBias(addressView.id, if (LocaleController.isRTL) 1f else 0f)
                topToBottom(addressView, addressDetailsLabel, 4f)
                toBottom(addressView, 12f)
            }
            transactionAddress = this
        }
    }

    private fun displayTransactionAddress(transaction: MApiTransaction.Transaction) {
        val addressView = this.transactionAddressView ?: return
        val headerText = if (transaction.type == ApiTransactionType.APPROVAL) {
            if (transaction.isIncoming) {
                LocaleController.getString("Owner")
            } else {
                LocaleController.getString("Spender")
            }
        } else if (transaction.isIncoming) {
            LocaleController.getString("Sender")
        } else {
            LocaleController.getString("Recipient")
        }
        transactionAddressHeader?.configure(
            title = headerText,
            titleColor = WColor.Tint,
            topRounding = HeaderCell.TopRounding.FIRST_ITEM
        )

        val peerAddress = transaction.peerAddress
        val addressName = transaction.addressName()
        val chain = TokenStore.getToken(transaction.getTxTokenId())?.chain
            ?: TokenStore.getToken(transaction.tokenId)?.chain
            ?: ""
        addressView.configure(
            WAddressActionView.Data(
                address = peerAddress,
                chain = chain,
                addressName = addressName
            )
        )
        if (!WGlobalStorage.getAreAnimationsActive()) {
            return
        }
        val transactionAddress = this.transactionAddress ?: return
        if (transactionAddress.measuredHeight == 0 || transactionAddress.measuredWidth == 0) {
            return
        }
        val oldHeight = transactionAddress.measuredHeight
        transactionAddress.measure(transactionAddress.width.exactly, 0.unspecified)
        val newHeight = transactionAddress.measuredHeight
        transactionAddress.animateHeight(oldHeight, newHeight)
    }

    private fun onAddressClicked(
        anchorView: View,
        view: WAddressActionView,
        transaction: MApiTransaction.Transaction
    ) {
        val account = AccountStore.activeAccount ?: return
        val addressToShow = transaction.addressToShow(6, 6)
        val addressText = addressToShow?.first ?: ""
        val transactionAddress = this.transactionAddress
        val windowBackgroundStyle = if (transactionAddress == null) {
            BackgroundStyle.Transparent
        } else {
            BackgroundStyle.Cutout.fromView(anchorView, roundRadius = ViewConstants.BLOCK_RADIUS.dp)
        }

        val blockchain = TokenStore.getToken(transaction.tokenId)?.mBlockchain ?: return
        presentMenu(
            viewController = WeakReference(this),
            view = view,
            title = if (addressToShow?.second == true) addressText else null,
            blockchain = blockchain,
            network = account.network,
            address = transaction.peerAddress,
            centerHorizontally = true,
            showTemporaryViewOption = true,
            windowBackgroundStyle = windowBackgroundStyle
        ) { displayProgress ->
            view.setAccentFadeProgress(displayProgress)
        }
    }

    override fun setupViews() {
        super.setupViews()

        WalletCore.registerObserver(this)
        setupNavBar(true, showsCollapsedSheetHeader = isInBottomSheet)
        navigationBar?.setTitleView(titleView, animated = false)
        navigationBar?.addCloseButton()
        setNavSubtitle(transactionNavSubtitle())
        configureTitle(animated = false)

        actionsView.setPadding(0, 0, 0, 16.dp)

        view.addView(
            scrollView,
            ConstraintLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)
        )
        view.setConstraints {
            allEdges(scrollView)
        }

        ensureCorrectHeaderView()
        updateTheme()
        applyExpandPresentation()

        if (transaction.shouldLoadDetails == true) loadActivityDetails()
        updateFeeRow()
    }

    private var appliedDetailsExpandedByDefault: Boolean? = null
    override fun insetsUpdated() {
        super.insetsUpdated()
        innerContentView.setConstraints {
            toBottomPx(cexFooter, navigationController?.getSystemBars()?.bottom ?: 0)
            toStartPx(
                transactionDetails,
                ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset
            )
            toEndPx(
                transactionDetails,
                ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset
            )
            toStartPx(cexFooter, ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset)
            toEndPx(cexFooter, ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset)
            transactionAddress?.let {
                toStartPx(it, ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset)
                toEndPx(it, ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset)
            }
        }
        layoutScrollingContent(scrollingContentView)
        if (appliedDetailsExpandedByDefault != isDetailsExpandedByDefault) {
            appliedDetailsExpandedByDefault = isDetailsExpandedByDefault
            actionsView.resetTabs(generateActions())
        }
        applyExpandPresentation()
    }

    override fun updateTheme() {
        super.updateTheme()

        updateBackground()
        updateCexFooter()
        reloadCommentView()
        updateTransactionAddressBackgroundColor()
        // headerView corners are updated in updateBackground()
        transactionDetails.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.BLOCK_RADIUS.dp,
            ViewConstants.BLOCK_RADIUS.dp
        )
        val transaction = transaction
        when (transaction) {
            is MApiTransaction.Transaction -> {
                firstLabel.contentView.setTextColor(
                    if (transaction.amount >=
                        BigInteger.ZERO
                    ) {
                        WColor.Green.color
                    } else {
                        WColor.PrimaryText.color
                    }
                )
                secondLabel.contentView.setTextColor(WColor.SecondaryText.color)
            }

            is MApiTransaction.Swap -> {
                firstLabel.contentView.setTextColor(WColor.PrimaryText.color)
                secondLabel.contentView.setTextColor(WColor.Green.color)
            }

            is MApiTransaction.Perps -> Unit
        }
        transactionAddressHeader?.updateTheme()
        transactionAddressView?.updateTheme()
        transactionDetailsLabel.setTextColor(WColor.Tint.color)
        quantumProtectionArticleLink?.updateTheme()
        updateIdRowValues()

        separatorDrawable.invalidateSelf()
    }

    private fun updateBackground() {
        val expandProgress = 10f / 3f * ((effectiveExpandProgress - 0.7f).coerceIn(0f, 1f))
        // Use fixed radius when Rounded Corners is off, otherwise use BLOCK_RADIUS
        val halfExpandedRadius =
            if (ViewConstants.BLOCK_RADIUS == 0f) 24f.dp else ViewConstants.BLOCK_RADIUS.dp
        val currentRadius = (1 - expandProgress) * halfExpandedRadius
        if (isInBottomSheet) {
            view.setBackgroundColor(WColor.SecondaryBackground.color, currentRadius, 0f)
        } else {
            innerContentView.setBackgroundColor(WColor.SecondaryBackground.color, currentRadius, 0f)
            if (effectiveExpandProgress == 1f) {
                view.setBackgroundColor(WColor.SecondaryBackground.color)
            } else {
                view.background = null
            }
        }

        // Update headerView corners when Rounded Corners is off
        if (ViewConstants.BLOCK_RADIUS == 0f) {
            headerView.setBackgroundColor(WColor.Background.color, currentRadius, 0f)
        } else {
            headerView.setBackgroundColor(WColor.Background.color, ViewConstants.BLOCK_RADIUS.dp)
        }
    }

    override fun getModalHalfExpandedHeight(): Int =
        (navigationBar?.collapsedHeaderHeight ?: innerContentView.top) + actionsView.bottom + 36.dp

    override fun onModalSlide(expandOffset: Int, expandProgress: Float) {
        val previousHeaderHeight = navigationBar?.calculatedMinHeight
        super.onModalSlide(expandOffset, expandProgress)
        if (previousHeaderHeight != navigationBar?.calculatedMinHeight) {
            layoutScrollingContent(scrollingContentView)
        }
        applyExpandPresentation()
    }

    private fun applyExpandPresentation() {
        val progress = effectiveExpandProgress
        updateBackground()
        transactionDetails.alpha = progress
        quantumProtectionArticleLink?.alpha = progress
        cexFooter.alpha = progress
        transactionAddress?.alpha = progress
        val gutter = ViewConstants.HORIZONTAL_PADDINGS.dp
        val padding = if (isInBottomSheet) gutter else (gutter * progress).roundToInt()
        headerViewContainer.setPaddingRelative(
            padding + systemBarStartInset,
            0,
            padding + systemBarEndInset,
            0
        )
        if (isDetailsExpandedByDefault) {
            navigationBar?.expansionValue = 1f
            view.translationY = 0f
            scrollingContentView.translationY = 0f
        }
        topReversedCornerView?.translationZ = navigationBar?.translationZ ?: 0f
    }

    private fun transactionNavSubtitle(): String = unstakePayoutSubtitle()
        ?: utxoConfirmationSubtitle()
        ?: transaction.dt.formatDateAndTime(usesFullMonth = true)

    private fun unstakePayoutSubtitle(): String? {
        val payoutAt = estimatedUnstakePayoutAt ?: return null
        val tx = transaction as? MApiTransaction.Transaction ?: return null
        if (tx.type != ApiTransactionType.UNSTAKE_REQUEST ||
            tx.status == ApiTransactionStatus.FAILED
        ) {
            return null
        }
        val label = LocaleController.getString("Estimated Time")
        return "$label · ${Date(payoutAt).formatDateAndTime()}"
    }

    private fun utxoConfirmationSubtitle(): String? {
        val tx = transaction as? MApiTransaction.Transaction ?: return null
        val blockchain = TokenStore.getToken(tx.tokenId)?.mBlockchain ?: return null
        val confirmations = tx.confirmations ?: return null
        val maxConfirmations = tx.maxConfirmations ?: return null
        if (!isPendingTransaction ||
            !isUtxoChain(blockchain) ||
            maxConfirmations <= 0 ||
            confirmations >= maxConfirmations
        ) {
            return null
        }

        return LocaleController.getPluralOrFormat(
            "\$utxo_confirmations",
            maxConfirmations,
            value = maxConfirmations.toString(),
            placeholder = "%max%"
        )
            .replace("%count%", confirmations.coerceAtLeast(0).toString())
            .withLocalizedNumbers
    }

    private fun updateEstimatedTimeRow(transaction: MApiTransaction = this.transaction) {
        val tx = transaction as? MApiTransaction.Transaction
        val eta = tx?.let { formatUtxoEtaForDetails(it) }
        estimatedTimeRow?.setValue(eta ?: "")
        estimatedTimeRow?.visibility = if (eta == null) View.GONE else View.VISIBLE
    }

    private fun formatUtxoEtaForDetails(transaction: MApiTransaction.Transaction): String? {
        val etaSeconds = transaction.etaSeconds ?: return null
        if (etaSeconds <= 0 || transaction.status == ApiTransactionStatus.COMPLETED) return null

        return LocaleController.getString("\$utxo_estimated_time")
            .replace("%duration%", formatUtxoEta(etaSeconds))
    }

    private fun formatUtxoEta(etaSeconds: Int): String {
        val seconds = etaSeconds.coerceAtLeast(0)
        if (seconds < 60) {
            return LocaleController.getPlural(seconds, "second")
        }

        val minutes = (seconds + 59) / 60
        if (minutes < 60) {
            return LocaleController.getPlural(minutes, "minute")
        }

        val hours = (minutes + 59) / 60
        if (hours < 24) {
            return LocaleController.getPlural(hours, "hour")
        }

        val days = (hours + 23) / 24
        return LocaleController.getPlural(days, "day")
    }

    private fun configureTitle(animated: Boolean) {
        updateTitleIfNeeded(animated)
        updateTagIfNeeded(animated)
    }

    private fun updateTitleIfNeeded(animated: Boolean) {
        val newTitle = titleOverride ?: transaction.title
        if (title == newTitle) return

        title = newTitle
        titleLabel.setText(
            config = WReplaceableLabel.Config(
                text = newTitle,
                isLoading = false,
                isExpandable = false,
                textColor = WColor.PrimaryText,
                textSize = TITLE_TEXT_SIZE,
                font = WFont.Medium
            ),
            animated = animated
        )
    }

    private fun updateTagIfNeeded(animated: Boolean) {
        var tagText = transaction.tagText
        if (tagLabel.text == tagText) return

        val applyTagUpdate = {
            tagLabel.text = tagText
            val tagColor = transaction.tagColor
            tagLabel.setTextColor(tagColor)
            tagLabel.isGone = tagText.isNullOrEmpty()
            updateTagLabelBackgroundColor()
        }

        if (animated) {
            tagLabel.animate().cancel()
            val duration =
                if (tagText.isNullOrEmpty()) {
                    AnimationConstants.QUICK_ANIMATION
                } else {
                    AnimationConstants.QUICK_ANIMATION / 2
                }
            tagLabel.fadeOut(duration = duration) {
                tagLabel.fadeIn(duration = duration)
                tagText = transaction.tagText
                applyTagUpdate()
            }
        } else {
            applyTagUpdate()
        }
    }

    private fun updateTagLabelBackgroundColor() {
        val transactionTagColor = transaction.tagColor
        tagLabel.setBackgroundColor(transactionTagColor.color.colorWithAlpha(25), 4f.dp)
    }

    private fun updateTransactionAddressBackgroundColor() {
        transactionAddress?.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.BLOCK_RADIUS.dp,
            ViewConstants.BLOCK_RADIUS.dp
        )
    }

    private fun reloadData() {
        updateCexFooter()
        configureTitle(animated = true)
        setNavSubtitle(transactionNavSubtitle())
        updateEstimatedTimeRow()
        ensureCorrectHeaderView()
        reloadCommentView()
        reloadTransactionAddressView()
        actionsView.resetTabs(generateActions())
        loadActivityDetails()
        updateIdRows()
        updateFeeRow()
    }

    private fun updateFeeRow() {
        val isLoading =
            transaction.shouldLoadDetails == true && loadingDetailsActivityId == transaction.id
        val fee = calcFee(transaction)
        val price = getFeeToken(transaction)?.price
        val canToggle = fee != null && price != null && price.isFinite() && price > 0
        val displayedFee = if (shouldShowFeeInBaseCurrency && !isLoading && canToggle) {
            calcFeeEquivalent(transaction) ?: fee
        } else {
            fee
        }
        feeRow?.apply {
            setValue(if (isLoading) null else displayedFee)
            this.isLoading = isLoading
            isGone = !isLoading && fee == null
            valueLabel.contentView.isClickable = !isLoading &&
                (shouldShowFeeInBaseCurrency || canToggle)
            valueLabel.contentView.isFocusable = valueLabel.contentView.isClickable
        }
        val lastVisibleRow = detailsRowViews.lastOrNull { !it.isGone }
        detailsRowViews.forEach { it.setLast(it == lastVisibleRow) }
    }

    private fun reloadCommentView() {
        (transaction as? MApiTransaction.Transaction)?.let { transaction ->
            if (!transaction.hasComment) return@let
            commentView.background =
                if (transaction.isIncoming) {
                    IncomingCommentDrawable()
                } else {
                    OutgoingCommentDrawable()
                }.apply {
                    if (transaction.status == ApiTransactionStatus.FAILED) {
                        setBubbleColor(WColor.Red.color.colorWithAlpha(38))
                    }
                }
            commentLabel.setTextColor(
                if (transaction.status == ApiTransactionStatus.FAILED) WColor.Red else WColor.White
            )
        }
    }

    private fun reloadTransactionAddressView() {
        val transaction = transaction as? MApiTransaction.Transaction
        if (transaction?.shouldShowTransactionAddress == true) {
            displayTransactionAddress(transaction)
        }
    }

    private fun shouldShowRepeatAction(): Boolean {
        if (isUnstakeResult) return false
        if (AccountStore.activeAccount?.supportsSend != true) return false
        return when (val transaction = transaction) {
            is MApiTransaction.Swap -> AccountStore.activeAccount?.supportsSwap == true

            is MApiTransaction.Perps -> false

            is MApiTransaction.Transaction -> {
                when {
                    transaction.type == ApiTransactionType.APPROVAL ||
                        transaction.reserveKeyRegistration != null ||
                        isPendingTransaction -> false

                    transaction.isStaking -> when (transaction.type) {
                        ApiTransactionType.STAKE ->
                            TokenStore.getToken(transaction.tokenId)?.isEarnAvailable == true

                        ApiTransactionType.UNSTAKE, ApiTransactionType.UNSTAKE_REQUEST ->
                            AccountStore.stakingData?.stakingState(
                                transaction.tokenId
                            )?.isUnstakeable ==
                                true

                        else -> true
                    }

                    else -> !transaction.isIncoming && transaction.nft == null
                }
            }
        }
    }

    /** The token of the fee: the activity's own token when gasless, the chain's native token otherwise */
    private fun getFeeToken(transaction: MApiTransaction): MToken? {
        val token = TokenStore.getToken(transaction.getTxTokenId(), searchMinterAddress = true)
        return if (transaction.extra?.isGasless == true) token else token?.nativeToken
    }

    private fun calcFeeEquivalent(transaction: MApiTransaction): String? {
        val feeToken = getFeeToken(transaction) ?: return null
        val price = feeToken.price?.takeIf { it.isFinite() && it > 0 } ?: return null
        val amount = when (transaction) {
            is MApiTransaction.Transaction -> transaction.fee
            is MApiTransaction.Swap -> transaction.networkFee?.toBigInteger(feeToken.decimals)
            is MApiTransaction.Perps -> null
        }?.takeIf { it > BigInteger.ZERO } ?: return null
        val equivalent = (amount.doubleAbsRepresentation(feeToken.decimals) * price).toString(
            decimals = feeToken.decimals,
            currency = WalletCore.baseCurrency.sign,
            currencyDecimals = feeToken.decimals,
            smartDecimals = true,
            showPositiveSign = false
        ) ?: return null
        val isPending = when (transaction) {
            is MApiTransaction.Transaction -> isPendingTransaction

            is MApiTransaction.Swap ->
                transaction.status.uiStatus ==
                    MApiTransaction.UIStatus.PENDING

            is MApiTransaction.Perps -> false
        }
        return (if (isPending) MFeePrecision.APPROXIMATE.prefix else "") + equivalent
    }

    private fun calcFee(transaction: MApiTransaction): String? {
        when (transaction) {
            is MApiTransaction.Transaction -> {
                if (transaction.fee <= BigInteger.ZERO) return null
                val feeToken = getFeeToken(transaction) ?: return null
                return transaction.fee.toString(
                    feeToken.decimals,
                    feeToken.symbol,
                    transaction.fee.balanceDecimalsCount(feeToken),
                    false,
                    rounding = RoundingMode.HALF_UP
                )
            }

            is MApiTransaction.Swap -> {
                if ((transaction.networkFee ?: 0.0) <= 0.0) return null
                val fromToken = transaction.fromToken ?: return null
                val networkFee = transaction.networkFee?.absoluteValue ?: 0.0
                val feeTerms = if (transaction.extra?.isGasless == true) {
                    MFeeTerms(
                        token = networkFee.toBigInteger(fromToken.decimals),
                        native = BigInteger.ZERO,
                        stars = null
                    )
                } else {
                    MFeeTerms(
                        token = BigInteger.ZERO,
                        native = networkFee.toBigInteger(
                            fromToken.nativeToken?.decimals ?: fromToken.decimals
                        ),
                        stars = null
                    )
                }
                return MFee(
                    if (transaction.status.uiStatus ==
                        MApiTransaction.UIStatus.PENDING
                    ) {
                        MFeePrecision.APPROXIMATE
                    } else {
                        MFeePrecision.EXACT
                    },
                    feeTerms,
                    nativeSum = null
                ).toString(
                    fromToken,
                    appendNonNative = true
                )
            }

            is MApiTransaction.Perps -> return null
        }
    }

    private data class SwapTransactionIdItem(
        val label: String,
        val transactionId: MApiSwapTransactionRef
    )

    private data class SwapTransactionIdRow(
        val row: KeyValueRowView,
        val item: SwapTransactionIdItem
    )

    private fun getSwapTransactionIdItems(
        swapTransaction: MApiTransaction.Swap?
    ): List<SwapTransactionIdItem> {
        val swap = swapTransaction ?: return emptyList()
        val outgoing = swap.transactionIds.outgoing
        val incoming = swap.transactionIds.incoming
        return when {
            outgoing != null && incoming != null && outgoing.hash != incoming.hash -> listOf(
                SwapTransactionIdItem("Outgoing Transaction ID", outgoing),
                SwapTransactionIdItem("Incoming Transaction ID", incoming)
            )

            outgoing != null -> listOf(SwapTransactionIdItem("Transaction ID", outgoing))

            incoming != null -> listOf(SwapTransactionIdItem("Transaction ID", incoming))

            else -> emptyList()
        }
    }

    private val transactionIdValue: CharSequence
        get() {
            val spannedString = SpannableStringBuilder(
                transaction.getExplorerTxHash()?.formatStartEndAddress(6, 6) ?: ""
            )
            spannedString.styleDots()
            context.getDrawableCompat(
                io.mywallet.app_air.icons.R.drawable.ic_arrows_14
            )?.let { drawable ->
                drawable.mutate()
                drawable.setTint(WColor.SecondaryText.color)
                drawable.alpha = 204
                val width = 7.dp
                val height = 14.dp
                drawable.setBounds(0, 0, width, height)
                val imageSpan = VerticalImageSpan(
                    drawable,
                    startPadding = 3.5f.dp.roundToInt(),
                    verticalOffsetEm = FontManager.inlineIconVerticalOffsetEm,
                    isRTL = false
                )
                spannedString.append(" ", imageSpan, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
            spannedString.setSpan(
                object : ClickableSpan() {
                    override fun onClick(widget: View) {
                        val contentView = transactionIdRow?.valueLabel?.contentView ?: return
                        WMenuPopup.present(
                            contentView,
                            listOf(
                                WMenuPopup.Item(
                                    io.mywallet.app_air.icons.R.drawable.ic_copy_30,
                                    LocaleController.getString("Copy Transaction ID")
                                ) {
                                    if (ClipboardHelpers.copyToClipboard(
                                            context,
                                            "",
                                            transaction.getExplorerTxHash()
                                        )
                                    ) {
                                        Haptics.play(context, HapticType.LIGHT_TAP)
                                        Toast.makeText(
                                            context,
                                            LocaleController.getString("Transaction ID Copied"),
                                            Toast.LENGTH_SHORT
                                        ).show()
                                    }
                                },
                                WMenuPopup.Item(
                                    io.mywallet.app_air.icons.R.drawable.ic_world_30,
                                    LocaleController.getString("View on Explorer")
                                ) {
                                    val network = MBlockchainNetwork.ofAccountId(showingAccountId)
                                    val token = TokenStore.getToken(transaction.getTxTokenId())
                                    val chain =
                                        if (token?.chain !=
                                            null
                                        ) {
                                            MBlockchain.valueOfOrNull(token.chain)
                                                ?: return@Item
                                        } else if (transaction is MApiTransaction.Swap) {
                                            MBlockchain.ton
                                        } else {
                                            return@Item
                                        }
                                    val txHash = transaction.getExplorerTxHash() ?: return@Item
                                    val config = ExplorerHelpers.createTransactionExplorerConfig(
                                        chain,
                                        network,
                                        txHash,
                                        isTraceId = txHash == transaction.traceId
                                    ) ?: return@Item
                                    val browserVC = InAppBrowserVC(context, config)
                                    val window = window ?: return@Item
                                    val nav = WNavigationController(window)
                                    nav.setRoot(browserVC)
                                    window.present(nav)
                                }
                            ),
                            yOffset = 0,
                            popupWidth = WRAP_CONTENT,
                            positioning = WMenuPopup.Positioning.BELOW,
                            windowBackgroundStyle = BackgroundStyle.Cutout.fromView(
                                contentView,
                                roundRadius = 16f.dp
                            )

                        )
                    }

                    override fun updateDrawState(ds: TextPaint) {
                        super.updateDrawState(ds)
                        ds.setColor(WColor.PrimaryText.color)
                        ds.isUnderlineText = false
                    }
                },
                0,
                spannedString.length,
                Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            return spannedString
        }

    private fun swapTransactionIdValue(row: SwapTransactionIdRow): CharSequence {
        val transactionId = row.item.transactionId
        val spannedString = SpannableStringBuilder(
            transactionId.hash.formatStartEndAddress(6, 6)
        )
        spannedString.styleDots()
        context.getDrawableCompat(
            io.mywallet.app_air.icons.R.drawable.ic_arrows_14
        )?.let { drawable ->
            drawable.mutate()
            drawable.setTint(WColor.SecondaryText.color)
            drawable.alpha = 204
            val width = 7.dp
            val height = 14.dp
            drawable.setBounds(0, 0, width, height)
            val imageSpan = VerticalImageSpan(
                drawable,
                startPadding = 3.5f.dp.roundToInt(),
                verticalOffsetEm = FontManager.inlineIconVerticalOffsetEm,
                isRTL = false
            )
            spannedString.append(" ", imageSpan, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        spannedString.setSpan(
            object : ClickableSpan() {
                override fun onClick(widget: View) {
                    val contentView = row.row.valueLabel.contentView
                    WMenuPopup.present(
                        contentView,
                        listOf(
                            WMenuPopup.Item(
                                io.mywallet.app_air.icons.R.drawable.ic_copy_30,
                                LocaleController.getString("Copy Transaction ID")
                            ) {
                                if (ClipboardHelpers.copyToClipboard(
                                        context,
                                        "",
                                        transactionId.hash
                                    )
                                ) {
                                    Haptics.play(context, HapticType.LIGHT_TAP)
                                    Toast.makeText(
                                        context,
                                        LocaleController.getString("Transaction ID Copied"),
                                        Toast.LENGTH_SHORT
                                    ).show()
                                }
                            },
                            WMenuPopup.Item(
                                io.mywallet.app_air.icons.R.drawable.ic_world_30,
                                LocaleController.getString("View on Explorer")
                            ) {
                                val network = MBlockchainNetwork.ofAccountId(showingAccountId)
                                val chain =
                                    MBlockchain.valueOfOrNull(transactionId.chain) ?: return@Item
                                val config = ExplorerHelpers.createTransactionExplorerConfig(
                                    chain,
                                    network,
                                    transactionId.hash,
                                    isTraceId = transactionId.hash == transaction.traceId
                                ) ?: return@Item
                                val browserVC = InAppBrowserVC(context, config)
                                val window = window ?: return@Item
                                val nav = WNavigationController(window)
                                nav.setRoot(browserVC)
                                window.present(nav)
                            }
                        ),
                        yOffset = 0,
                        popupWidth = WRAP_CONTENT,
                        positioning = WMenuPopup.Positioning.BELOW,
                        windowBackgroundStyle = BackgroundStyle.Cutout.fromView(
                            contentView,
                            roundRadius = 16f.dp
                        )

                    )
                }

                override fun updateDrawState(ds: TextPaint) {
                    super.updateDrawState(ds)
                    ds.setColor(WColor.PrimaryText.color)
                    ds.isUnderlineText = false
                }
            },
            0,
            spannedString.length,
            Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
        )
        return spannedString
    }

    private fun reserveKeyHashValue(hashRow: ReserveKeyHashRow): CharSequence {
        val spannedString = SpannableStringBuilder(hashRow.hash.formatStartEndAddress(6, 6))
        spannedString.styleDots()
        context.getDrawableCompat(
            io.mywallet.app_air.icons.R.drawable.ic_arrows_14
        )?.let { drawable ->
            drawable.mutate()
            drawable.setTint(WColor.SecondaryText.color)
            drawable.alpha = 204
            drawable.setBounds(0, 0, 7.dp, 14.dp)
            val imageSpan = VerticalImageSpan(
                drawable,
                startPadding = 3.5f.dp.roundToInt(),
                verticalOffsetEm = FontManager.inlineIconVerticalOffsetEm,
                isRTL = false
            )
            spannedString.append(" ", imageSpan, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        spannedString.setSpan(
            object : ClickableSpan() {
                override fun onClick(widget: View) {
                    val contentView = hashRow.row.valueLabel.contentView
                    WMenuPopup.present(
                        contentView,
                        listOf(
                            WMenuPopup.Item(
                                io.mywallet.app_air.icons.R.drawable.ic_copy_30,
                                LocaleController.getString("Copy")
                            ) {
                                if (ClipboardHelpers.copyToClipboard(context, "", hashRow.hash)) {
                                    Haptics.play(context, HapticType.LIGHT_TAP)
                                    Toast.makeText(
                                        context,
                                        LocaleController.getString("Copied"),
                                        Toast.LENGTH_SHORT
                                    ).show()
                                }
                            }
                        ),
                        yOffset = 0,
                        popupWidth = WRAP_CONTENT,
                        positioning = WMenuPopup.Positioning.BELOW,
                        windowBackgroundStyle = BackgroundStyle.Cutout.fromView(
                            contentView,
                            roundRadius = 16f.dp
                        )
                    )
                }

                override fun updateDrawState(ds: TextPaint) {
                    super.updateDrawState(ds)
                    ds.setColor(WColor.PrimaryText.color)
                    ds.isUnderlineText = false
                }
            },
            0,
            spannedString.length,
            Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
        )
        return spannedString
    }

    private fun openQuantumProtectionArticle() {
        val window = window ?: return
        val nav = WNavigationController(window)
        nav.setRoot(
            InAppBrowserVC(
                context,
                InAppBrowserConfig(
                    quantumProtectionArticleUrl(),
                    injectDappConnect = false,
                    injectDarkModeStyles = false,
                    title = LocaleController.getString("Quantum Readiness")
                )
            )
        )
        window.present(nav)
    }

    private val swapProviderIdValue: CharSequence
        get() {
            val cexSwap = transaction as? MApiTransaction.Swap
            val swapProviderId = cexSwap?.cex?.transactionId
            val isChangelly =
                cexSwap != null && (cexSwap.cexLabel == null || cexSwap.cexLabel == "changelly")
            val explorerUrl = if (isChangelly && !swapProviderId.isNullOrEmpty()) {
                Uri.Builder()
                    .scheme("https")
                    .authority("changelly.com")
                    .appendPath("track")
                    .appendPath(swapProviderId)
                    .build()
                    .toString()
            } else {
                null
            }
            return swapIdValue(swapProviderId, explorerUrl) { swapProviderIdRow }
        }

    private val perpsDepositSwapIdValue: CharSequence
        get() {
            val perpsDeposit = transaction.extra?.perpsDeposit
            // The explorer finds the swap by its deposit address, and has no documented link for
            // a deposit sent with a memo
            val explorerUrl = perpsDeposit?.takeIf { it.depositMemo == null }?.let {
                Uri.Builder()
                    .scheme("https")
                    .authority("explorer.near-intents.org")
                    .appendPath("transactions")
                    .appendPath(it.depositAddress)
                    .build()
                    .toString()
            }
            return swapIdValue(perpsDeposit?.swapId, explorerUrl) { perpsDepositSwapIdRow }
        }

    private fun swapIdValue(
        swapId: String?,
        explorerUrl: String?,
        row: () -> KeyValueRowView?
    ): CharSequence {
        val spannedString = SpannableStringBuilder(swapId ?: "")
        spannedString.styleDots()
        context.getDrawableCompat(
            io.mywallet.app_air.icons.R.drawable.ic_arrows_14
        )?.let { drawable ->
            drawable.mutate()
            drawable.setTint(WColor.SecondaryText.color)
            drawable.alpha = 204
            val width = 7.dp
            val height = 14.dp
            drawable.setBounds(0, 0, width, height)
            val imageSpan = VerticalImageSpan(
                drawable,
                startPadding = 3.5f.dp.roundToInt(),
                verticalOffsetEm = FontManager.inlineIconVerticalOffsetEm,
                isRTL = false
            )
            spannedString.append(" ", imageSpan, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        spannedString.setSpan(
            object : ClickableSpan() {
                override fun onClick(widget: View) {
                    val contentView = row()?.valueLabel?.contentView ?: return
                    val items = mutableListOf(
                        WMenuPopup.Item(
                            io.mywallet.app_air.icons.R.drawable.ic_copy,
                            LocaleController.getString("Copy Swap ID")
                        ) {
                            if (ClipboardHelpers.copyToClipboard(
                                    context,
                                    "",
                                    swapId
                                )
                            ) {
                                Haptics.play(context, HapticType.LIGHT_TAP)
                                Toast.makeText(
                                    context,
                                    LocaleController.getString("Swap ID Copied"),
                                    Toast.LENGTH_SHORT
                                ).show()
                            }
                        }
                    )
                    if (explorerUrl != null) {
                        items.add(
                            WMenuPopup.Item(
                                io.mywallet.app_air.icons.R.drawable.ic_world_30,
                                LocaleController.getString("Open in Explorer")
                            ) {
                                val window = window ?: return@Item
                                val nav = WNavigationController(window)
                                nav.setRoot(
                                    InAppBrowserVC(
                                        context,
                                        InAppBrowserConfig(
                                            url = explorerUrl,
                                            injectDappConnect = true
                                        )
                                    )
                                )
                                window.present(nav)
                            }
                        )
                    }
                    WMenuPopup.present(
                        contentView,
                        items,
                        popupWidth = WRAP_CONTENT,
                        positioning = WMenuPopup.Positioning.BELOW,
                        windowBackgroundStyle = BackgroundStyle.Cutout.fromView(
                            contentView,
                            roundRadius = 16f.dp
                        )

                    )
                }

                override fun updateDrawState(ds: TextPaint) {
                    super.updateDrawState(ds)
                    ds.setColor(WColor.PrimaryText.color)
                    ds.isUnderlineText = false
                }
            },
            0,
            spannedString.length,
            Spannable.SPAN_EXCLUSIVE_EXCLUSIVE
        )
        return spannedString
    }

    private fun loadActivityDetails() {
        if (transaction.shouldLoadDetails != true || isDestroyed) return
        val accountId = showingAccountId
        val requestedActivity = transaction
        val activityId = requestedActivity.id
        if (loadingDetailsActivityId == activityId) return
        loadingDetailsActivityId = activityId
        WalletCore.call(
            ApiMethod.WalletData.FetchActivityDetails(
                accountId,
                requestedActivity
            ),
            callback = { res, err ->
                if (loadingDetailsActivityId != activityId) return@call
                loadingDetailsActivityId = null
                if (isDestroyed || transaction.id != activityId) return@call
                if (transaction != requestedActivity) {
                    loadActivityDetails()
                    updateFeeRow()
                    return@call
                }
                if (err == null && res != null && transaction.shouldLoadDetails == true) {
                    ActivityStore.updateCachedTransaction(accountId, res)
                    transaction = adjustTransactionStatusForUi(res)
                    setNavSubtitle(transactionNavSubtitle())
                    updateCexFooter()
                    updateEstimatedTimeRow(res)
                    updateIdRows()
                }
                updateFeeRow()
            }
        )
    }

    private fun repeatPressed() {
        val window = window ?: return
        val navVC = WNavigationController(
            window,
            WNavigationController.PresentationConfig.PreferredFullScreen
        )

        val transaction = transaction
        when (transaction) {
            is MApiTransaction.Transaction -> {
                val token = TokenStore.getToken(transaction.tokenId) ?: return
                if (transaction.isStaking) {
                    if (transaction.type == ApiTransactionType.STAKE && !token.isEarnAvailable) {
                        return
                    }
                    navVC.setRoot(EarnRootVC(context))
                    if (transaction.type != ApiTransactionType.UNSTAKE_REQUEST) {
                        navVC.push(
                            StakingVC(
                                context,
                                transaction.tokenId,
                                if (transaction.type ==
                                    ApiTransactionType.STAKE
                                ) {
                                    StakingViewModel.Mode.STAKE
                                } else {
                                    StakingViewModel.Mode.UNSTAKE
                                }
                            ),
                            animated = false
                        )
                    }
                } else {
                    navVC.setRoot(
                        SendVC(
                            context,
                            transaction.tokenId,
                            SendVC.InitialValues(
                                transaction.toAddress,
                                CoinUtils.toBigDecimal(
                                    transaction.amount.abs(),
                                    token.decimals
                                ).toPlainString(),
                                comment = transaction.comment
                            )
                        )
                    )
                }
            }

            is MApiTransaction.Swap -> {
                val fromToken = transaction.fromToken ?: return
                val toToken = transaction.toToken ?: return
                navVC.setRoot(
                    SwapVC(
                        context,
                        MApiSwapAsset.from(fromToken),
                        MApiSwapAsset.from(toToken),
                        transaction.fromAmount.absoluteValue
                    )
                )
            }

            is MApiTransaction.Perps -> return
        }

        window.present(navVC, onCompletion = {
            window.navigationControllers?.size?.let { size ->
                window.dismissNav(size - 2)
            }
        })
    }

    private fun sharePressed() {
        val shareIntent = Intent(Intent.ACTION_SEND)
        shareIntent.setType("text/plain")
        shareIntent.putExtra(
            Intent.EXTRA_TEXT,
            transaction.explorerUrl(MBlockchainNetwork.ofAccountId(showingAccountId))
        )
        window?.startActivity(
            Intent.createChooser(
                shareIntent,
                LocaleController.getString("Share")
            )
        )
    }

    private fun navigateToToken(tokenId: String) {
        window?.dismissLastNav {
            WalletCore.notifyEvent(WalletEvent.OpenToken(tokenId))
        }
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            is WalletEvent.AccountSavedAddressesChanged,
            is WalletEvent.ByChainUpdated -> {
                reloadData()
            }

            is WalletEvent.ReceivedNewActivities -> {
                if (walletEvent.accountId != showingAccountId) return
                walletEvent.newActivities?.find {
                    this.transaction.isSame(it)
                }?.let {
                    isPendingTransaction = it is MApiTransaction.Transaction && it.isPending()
                    this.transaction = adjustTransactionStatusForUi(it)
                    reloadData()
                }
            }

            WalletEvent.StakingDataUpdated -> {
                actionsView.resetTabs(generateActions())
            }

            else -> {}
        }
    }
}
