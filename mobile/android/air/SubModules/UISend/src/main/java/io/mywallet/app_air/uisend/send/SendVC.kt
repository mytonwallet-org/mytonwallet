package io.mywallet.app_air.uisend.send

import android.animation.Animator
import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.text.Editable
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.View.generateViewId
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Space
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.text.buildSpannedString
import androidx.core.view.isGone
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.adapter.implementation.holders.ListGapCell
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WViewControllerWithModelStore
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.AccountSelectorView
import io.mywallet.app_air.uicomponents.commonViews.AddressInputLayout
import io.mywallet.app_air.uicomponents.commonViews.ReversedCornerViewUpsideDown
import io.mywallet.app_air.uicomponents.commonViews.TokenAmountInputView
import io.mywallet.app_air.uicomponents.commonViews.cells.HeaderCell
import io.mywallet.app_air.uicomponents.commonViews.feeDetailsDialog.FeeDetailsDialog
import io.mywallet.app_air.uicomponents.extensions.animatorSet
import io.mywallet.app_air.uicomponents.extensions.collectFlow
import io.mywallet.app_air.uicomponents.extensions.disableInteraction
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingDp
import io.mywallet.app_air.uicomponents.extensions.setReadOnly
import io.mywallet.app_air.uicomponents.helpers.BottomActionAreaController
import io.mywallet.app_air.uicomponents.helpers.DieselAuthorizationHelpers
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.uicomponents.viewControllers.SendTokenVC
import io.mywallet.app_air.uicomponents.widgets.CopyTextView
import io.mywallet.app_air.uicomponents.widgets.WAlertLabel
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WEditText
import io.mywallet.app_air.uicomponents.widgets.WFrameLayout
import io.mywallet.app_air.uicomponents.widgets.WScrollView
import io.mywallet.app_air.uicomponents.widgets.autoComplete.WAutoCompleteAddressView
import io.mywallet.app_air.uicomponents.widgets.clearSegmentedControl.WClearSegmentedControl
import io.mywallet.app_air.uicomponents.widgets.dialog.WDialog
import io.mywallet.app_air.uicomponents.widgets.hideKeyboard
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup.BackgroundStyle
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uicomponents.widgets.setOnMenuClickListener
import io.mywallet.app_air.uicomponents.widgets.setRoundedOutline
import io.mywallet.app_air.uicomponents.widgets.showKeyboard
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeConfirmVC
import io.mywallet.app_air.uisend.send.helpers.ScamDetectionHelpers
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.formatStartEndAddress
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.WInterpolator
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcontext.utils.VerticalImageSpan
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.PRICELESS_TOKEN_HASHES
import io.mywallet.app_air.walletcore.STAKING_TOKEN_IDS
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.helpers.ActivityHelpers
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.MSavedAddress
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.RestrictedFeature
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import kotlinx.coroutines.launch

@SuppressLint("ViewConstructor")
class SendVC(
    context: Context,
    private val initialTokenId: String? = null,
    private val initialValues: InitialValues? = null,
    private val isSell: Boolean = false,
    private val shouldRequireFreshAuth: Boolean = false
) : WViewControllerWithModelStore(context),
    WalletCore.EventObserver {
    @Suppress("PropertyName")
    override val TAG = "Send"

    override var displayedAccount =
        DisplayedAccount(AccountStore.activeAccountId, AccountStore.isPushedTemporary)

    private val activeAccount get() = AccountStore.activeAccount

    private val viewModel by lazy { ViewModelProvider(this)[SendViewModel::class.java] }

    override val shouldDisplayBottomBar = false

    data class InitialValues(
        val address: String?,
        val amount: String? = null,
        val binary: String? = null,
        val comment: String? = null,
        val init: String? = null,
        // Fills the most the wallet can send of the token, as the Max button does, instead of `amount`
        val isMaxAmount: Boolean = false
    )

    private val isOffRampAllowed: Boolean
        get() {
            return activeAccount?.supportsBuyWithCard == true &&
                !ConfigStore.isRestricted(RestrictedFeature.OFF_RAMP)
        }

    private val supportsCommentEncryption: Boolean
        get() {
            return AccountStore.activeAccount?.supportsCommentEncryption == true &&
                TokenStore.getToken(
                    viewModel.getTokenId()
                )?.mBlockchain?.isEncryptedCommentSupported ==
                true
        }

    private val shouldShowSellTab: Boolean
        get() {
            if (isSell || !isOffRampAllowed) return false
            val tokenId = viewModel.getTokenId()
            val chain = TokenStore.getToken(tokenId)?.mBlockchain ?: return false
            return chain.isOfframpSupported
        }

    private var didAutoConfirm = false

    private val segmentedDelegate = object : WClearSegmentedControl.Delegate {
        override fun onIndexChanged(to: Int, animated: Boolean) {
            if (shouldShowSellTab && to == 1) {
                openSellWithCard()
                navSegmentedControl.updateThumbPosition(
                    position = 0f,
                    targetPosition = 0,
                    animated = false,
                    force = true,
                    isAnimatingToPosition = false
                )
            }
        }

        override fun onItemMoved(from: Int, to: Int) {}
        override fun enterReorderingMode() {}
    }

    private val navSegmentedControl = WClearSegmentedControl(context).apply {
        paintColor = WColor.Background.color
    }

    private val accountSelectorView by lazy {
        AccountSelectorView(
            context,
            accountsProvider = { switchableAccounts() },
            onAccountSelected = ::switchAccount
        ).apply {
            id = UIComponentsR.id.send_account_switcher
        }
    }

    private var suggestionAnimator: Animator? = null
    private var showSuggestionAnimatorInProgress: Boolean = false
    private val continueButtonHeightPx: Int = 50.dp
    private val continueButtonVerticalMarginPx: Int = 15.dp
    private val continueButtonSpaceHeightPx: Int =
        continueButtonHeightPx + continueButtonVerticalMarginPx * 2

    private val title1: HeaderCell by lazy {
        HeaderCell(context).apply {
            configure(
                title = LocaleController.getString("Send to"),
                titleColor = WColor.Tint,
                topRounding = HeaderCell.TopRounding.FIRST_ITEM
            )
        }
    }

    private val gap1 by lazy { Space(context) }

    private val amountInputView by lazy {
        TokenAmountInputView(
            context,
            isFirstItem = false,
            amountEditTextId = UIComponentsR.id.send_amount_input,
            tokenSelectorId = UIComponentsR.id.send_token_selector,
            maxBalanceButtonId = UIComponentsR.id.send_max_button,
            equivalentButtonId = UIComponentsR.id.send_amount_currency_toggle,
            feeButtonId = UIComponentsR.id.send_fee_details_button
        ).apply {
            id = generateViewId()
        }
    }
    private val addressInputView by lazy {
        AddressInputLayout(
            WeakReference(this),
            AddressInputLayout.AutoCompleteConfig(
                type = AddressInputLayout.AutoCompleteConfig.Type.EXTERNAL
            ),
            onTextEntered = { keyword ->
                hideSuggestions()
                focusAmount()
                enterAddress(keyword, isAutoselectAllowed = true)
            }
        ).apply {
            id = UIComponentsR.id.send_address_input
            pasteTextView.id = UIComponentsR.id.send_paste_button
            qrScanImageView.id = UIComponentsR.id.send_scan_button
            showCloseOnTextEditing = true
            pasteInterceptor = { pastedText ->
                val address = pastedText.trim()
                if (!MBlockchain.isValidAddressOnAnyChain(address)) {
                    false
                } else {
                    hideSuggestions()
                    focusAmount()
                    viewModel.onInputDestination(address)
                    switchTokenBasedOnChain(address)
                    viewModel.onDestinationEntered(address)
                    true
                }
            }
            focusCallback = { hasFocus ->
                if (hasFocus) {
                    showSuggestions()
                    suggestionsBoxView.search(getKeyword())
                }
            }
            addTextChangedListener { input ->
                suggestionsBoxView.search(input)
            }
            textFieldTopPadding = 12.dp
            textFieldBottomPadding = 14.dp
        }
    }

    private val suggestionsBoxView: WAutoCompleteAddressView by lazy {
        WAutoCompleteAddressView(context).apply {
            autoCompleteConfig = AddressInputLayout.AutoCompleteConfig(
                type = AddressInputLayout.AutoCompleteConfig.Type.EXTERNAL
            )
            activeChain = TokenStore.getToken(viewModel.getTokenId())?.mBlockchain
            search("")
            isGone = true
            setRoundedOutline(ViewConstants.BLOCK_RADIUS.dp)
            onSelected = { account, savedAddress ->
                val activeChainName = addressInputView.activeChain.name
                when {
                    account != null && account.addressByChain.containsKey(activeChainName) -> {
                        addressInputView.setAccount(account)
                        viewModel.onDestinationAccountSelected(
                            account.accountId,
                            addressInputView.getKeyword()
                        )
                        hideSuggestions()
                        focusAmount()
                        viewModel.onDestinationEntered(addressInputView.getKeyword())
                    }

                    savedAddress != null && savedAddress.chain == activeChainName -> {
                        addressInputView.setAddress(savedAddress)
                        hideSuggestions()
                        focusAmount()
                        viewModel.onDestinationEntered(addressInputView.getKeyword())
                    }

                    else -> suggestionsBoxView.search(addressInputView.getKeyword())
                }
            }
            onEmptyAreaTapped = ::finishAddressEditing
            viewController = WeakReference(this@SendVC)
        }
    }

    private val gap2 by lazy { ListGapCell(context, ViewConstants.GAP.dp) }

    private val title2 = HeaderCell(context).apply {
        setOnMenuClickListener {
            if (!supportsCommentEncryption) return@setOnMenuClickListener
            WMenuPopup.present(
                this@apply,
                listOf(
                    WMenuPopup.Item(
                        null,
                        LocaleController.getString("Comment or Memo"),
                        false
                    ) {
                        viewModel.onShouldEncrypt(false)
                        updateCommentTitleLabel()
                    },
                    WMenuPopup.Item(
                        null,
                        LocaleController.getString("Encrypted Message"),
                        false
                    ) {
                        viewModel.onShouldEncrypt(true)
                        updateCommentTitleLabel()
                    }
                ),
                xOffset = 0,
                yOffset = 5.dp,
                popupWidth = WRAP_CONTENT,
                positioning = WMenuPopup.Positioning.BELOW,
                windowBackgroundStyle = BackgroundStyle.Cutout.fromView(
                    titleLabel,
                    roundRadius = 16f.dp,
                    horizontalOffset = 8.dp,
                    verticalOffset = 5.dp
                )
            )
        }
    }

    private val commentInputView by lazy {
        WEditText(context, multilinePaste = false).apply {
            id = UIComponentsR.id.send_comment_input
            hint = LocaleController.getString("Add a message, if needed")
            setStyle(adaptiveFontSize())
            layoutParams =
                ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
            setPaddingDp(20, 13, 20, 14)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                setLineHeight(TypedValue.COMPLEX_UNIT_SP, 24f)
            }
        }
    }

    private val signatureWarningGap by lazy { ListGapCell(context, ViewConstants.GAP.dp) }

    private val signatureWarning by lazy {
        WAlertLabel(
            context,
            LocaleController.getString("\$signature_warning"),
            WColor.Red.color,
            coloredText = true
        )
    }

    private val binaryMessageGap by lazy { ListGapCell(context, ViewConstants.GAP.dp) }

    private val binaryMessageTitle by lazy {
        HeaderCell(context).apply {
            configure(
                title = LocaleController.getString("Signing Data"),
                titleColor = WColor.Tint,
                topRounding = HeaderCell.TopRounding.FIRST_ITEM
            )
        }
    }

    private val binaryMessageView by lazy {
        CopyTextView(context).apply {
            id = generateViewId()
            typeface = WFont.Regular.typeface
            layoutParams = LinearLayout.LayoutParams(
                MATCH_PARENT,
                WRAP_CONTENT
            )
            setPaddingDp(20, 14, 20, 14)

            setTextSize(TypedValue.COMPLEX_UNIT_SP, adaptiveFontSize())
            setLineHeight(TypedValue.COMPLEX_UNIT_SP, 24f)
            text = initialValues?.binary
            clipLabel = LocaleController.getString("Signing Data")
            clipToast = LocaleController.getString("Data Copied")
        }
    }

    private val initDataGap by lazy { ListGapCell(context, ViewConstants.GAP.dp) }

    private val initDataTitle by lazy {
        HeaderCell(context).apply {
            configure(
                title = LocaleController.getString("Contract Initialization Data"),
                titleColor = WColor.Tint,
                topRounding = HeaderCell.TopRounding.FIRST_ITEM
            )
        }
    }

    private val initDataView by lazy {
        CopyTextView(context).apply {
            id = generateViewId()
            typeface = WFont.Regular.typeface
            layoutParams = LinearLayout.LayoutParams(
                MATCH_PARENT,
                WRAP_CONTENT
            )
            setPaddingDp(20, 14, 20, 14)

            setTextSize(TypedValue.COMPLEX_UNIT_SP, adaptiveFontSize())
            setLineHeight(TypedValue.COMPLEX_UNIT_SP, 24f)
            text = initialValues?.init
            clipLabel = LocaleController.getString("Contract Initialization Data")
            clipToast = LocaleController.getString("Contract Initialization Data Copied")
        }
    }

    private val headerContentContainer by lazy {
        LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL

            addView(title1, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(
                addressInputView,
                LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
            )
            addView(gap1, ViewGroup.LayoutParams(WRAP_CONTENT, ViewConstants.GAP.dp))
        }
    }

    private val primaryContent by lazy {
        LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL

            val hasBinary = initialValues?.binary != null
            val hasInit = initialValues?.init != null

            addView(
                amountInputView,
                ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
            )
            if (!hasBinary) {
                addView(gap2)
                addView(title2, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
                addView(
                    commentInputView,
                    ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
                )
            }
            if (hasBinary) {
                addView(signatureWarningGap)
                addView(signatureWarning)
                // ^ It is better to place this one here, otherwise users may not scroll down enough to see it
                addView(binaryMessageGap)
                addView(binaryMessageTitle)
                addView(binaryMessageView)
            }
            if (hasInit) {
                addView(initDataGap)
                addView(initDataTitle)
                addView(initDataView)
            }
        }
    }

    private val dynamicContentContainer: WFrameLayout by lazy {
        WFrameLayout(context).apply {
            clipChildren = false
            addView(primaryContent, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(suggestionsBoxView, LinearLayout.LayoutParams(MATCH_PARENT, 0))
        }
    }

    private val linearLayout by lazy {
        LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            clipChildren = false
            addView(headerContentContainer, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(dynamicContentContainer, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
    }

    private val scrollView by lazy {
        WScrollView(WeakReference(this)).apply {
            addView(
                linearLayout,
                ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
            )
            setOnScrollChangeListener { _, _, _, _, _ ->
                updateBlurViews(scrollView = this)
            }
        }
    }

    private val continueButton by lazy {
        WButton(context).apply {
            id = UIComponentsR.id.send_continue
        }
    }

    private val continueButtonSpace by lazy {
        Space(context).apply {
            id = generateViewId()
        }
    }

    private val bottomReversedCornerViewUpsideDown: ReversedCornerViewUpsideDown by lazy {
        ReversedCornerViewUpsideDown(context, scrollView).apply {
            if (ignoreSideGuttering) {
                setHorizontalPadding(0f)
            }
        }
    }

    private val bottomAreaController by lazy {
        BottomActionAreaController(
            viewController = this,
            scrollView = scrollView,
            contentView = linearLayout,
            cornerView = bottomReversedCornerViewUpsideDown,
            actionAreaHeight = { continueButtonSpaceHeightPx }
        )
    }

    private val onInputCommentTextWatcher = object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
            viewModel.onInputComment(s?.toString() ?: "")
        }

        override fun afterTextChanged(s: Editable?) {}
    }

    private val onInputDestinationTextWatcher = object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
            val destination = viewModel.inputStateFlow.value.destination.trim()
            val address = s?.toString() ?: ""
            if (destination == address) return
            didConfirmDomainScamWarning = false
            viewModel.onInputDestination(address)
            if (address.isBlank()) {
                viewModel.onDestinationEntered("")
                updateContinueButtonType(false)
            } else {
                switchTokenBasedOnChain(address)
            }
        }

        override fun afterTextChanged(s: Editable?) {}
    }

    private val onAmountTextWatcher = object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
            viewModel.onInputAmount(s?.toString() ?: "")
        }

        override fun afterTextChanged(s: Editable?) {}
    }

    private fun enterAddress(keyword: String, isAutoselectAllowed: Boolean) {
        val addressInfo = viewModel.addressInfoFlow.value
        if (addressInfo?.input == keyword) {
            updateAddressOverlay(addressInfo, keyword)
        } else {
            viewModel.onDestinationEntered(keyword)
        }
        suggestionsBoxView.search(keyword, autoselect = isAutoselectAllowed)
    }

    // The keyboard can close with a partial address. Do not pick a suggestion or reopen the keyboard.
    private fun finishAddressEditing() {
        if (isDisappeared ||
            !addressInputView.inputFieldHasFocus() ||
            !suggestionsBoxView.isVisible
        ) {
            return
        }
        val keyword = addressInputView.getKeyword()
        if (keyword.isBlank()) return
        view.hideKeyboard(clearFocus = false)
        addressInputView.resetInputFieldFocus()
        hideSuggestions()
        enterAddress(keyword, isAutoselectAllowed = false)
    }

    private fun focusAmount() {
        amountInputView.amountEditText.requestFocus()
        amountInputView.amountEditText.showKeyboard()
    }

    override fun onBackPressed(): Boolean {
        if (addressInputView.inputFieldHasFocus()) {
            addressInputView.resetInputFieldFocus()
            hideSuggestions()
            return false
        }
        if (suggestionsBoxView.isVisible) {
            hideSuggestions()
            return false
        }
        return super.onBackPressed()
    }

    private fun showSuggestions() {
        if (!suggestionsBoxView.isEnabled) {
            return
        }
        if (primaryContent.isGone && suggestionsBoxView.isVisible) {
            return
        }
        suggestionAnimator?.cancel()
        navigationBar?.fadeInActions()
        val dy = 32f.dp
        with(primaryContent) {
            isVisible = true
            alpha = 1f
            translationY = 0f
        }
        with(suggestionsBoxView) {
            isVisible = true
            alpha = 0f
            translationY = -dy
        }
        with(continueButton) {
            isVisible = true
            alpha = 1f
            translationY = 0f
        }
        continueButtonSpace.updateLayoutParams {
            height = continueButtonSpaceHeightPx
        }
        bottomAreaController.update(true)
        val onEnd = {
            with(primaryContent) {
                isGone = true
                alpha = 0f
                translationY = dy
            }
            with(suggestionsBoxView) {
                alpha = 1f
                translationY = 0f
            }
            with(continueButton) {
                isGone = true
                alpha = 0f
                translationY = continueButtonSpaceHeightPx.toFloat()
            }
            continueButtonSpace.updateLayoutParams {
                height = 1
            }
            bottomAreaController.update(false)
            scrollView.scrollTo(0, 0)
            showSuggestionAnimatorInProgress = false
            insetsUpdated()
        }
        if (!WGlobalStorage.getAreAnimationsActive()) {
            onEnd()
            return
        }
        showSuggestionAnimatorInProgress = true
        val cornerViewDiff = bottomAreaController.cornerViewDiff
        suggestionAnimator = animatorSet {
            together {
                duration(AnimationConstants.NAV_PUSH)
                interpolator(WInterpolator.emphasized)
                viewProperty(primaryContent) {
                    alpha(0f)
                    translationY(dy)
                }
                viewProperty(suggestionsBoxView) {
                    alpha(1f)
                    translationY(0f)
                }
                viewProperty(continueButton) {
                    alpha(0f)
                    translationY(continueButtonSpaceHeightPx.toFloat())
                }
                intValues(scrollView.scrollY, 0) {
                    onUpdate { animatedValue ->
                        scrollView.scrollTo(0, animatedValue)
                    }
                }
                intValues(continueButtonSpace.height, 1) {
                    onUpdate { animatedValue ->
                        continueButtonSpace.updateLayoutParams { height = animatedValue }
                    }
                }
                intValues(cornerViewDiff, 0) {
                    onUpdate { animatedValue -> bottomAreaController.update(false, animatedValue) }
                }
            }
            onEnd { onEnd() }
        }.apply { start() }
    }

    private fun hideSuggestions() {
        if (!suggestionsBoxView.isEnabled) {
            return
        }
        if (primaryContent.isVisible && !suggestionsBoxView.isVisible) {
            return
        }
        navigationBar?.fadeOutActions()
        suggestionAnimator?.cancel()
        val dy = 32f.dp
        with(primaryContent) {
            isVisible = true
            alpha = 0f
            translationY = dy
        }
        with(suggestionsBoxView) {
            isVisible = true
            alpha = 1f
            translationY = 0f
        }
        with(continueButton) {
            isVisible = true
            alpha = 0f
            translationY = continueButtonSpaceHeightPx.toFloat()
        }
        continueButtonSpace.updateLayoutParams {
            height = 1
        }
        bottomAreaController.update(false)
        val onEnd = {
            with(primaryContent) {
                alpha = 1f
                translationY = 0f
            }
            with(suggestionsBoxView) {
                isGone = true
                alpha = 0f
                translationY = -dy
            }
            with(continueButton) {
                alpha = 1f
                translationY = 0f
            }
            continueButtonSpace.updateLayoutParams {
                height = continueButtonSpaceHeightPx
            }
            bottomAreaController.update(true)
            continueButton.translationY = 0f
        }
        if (!WGlobalStorage.getAreAnimationsActive()) {
            onEnd()
            return
        }
        val cornerViewDiff = bottomAreaController.cornerViewDiff
        suggestionAnimator = animatorSet {
            together {
                duration(AnimationConstants.NAV_PUSH)
                interpolator(WInterpolator.emphasized)
                viewProperty(primaryContent) {
                    alpha(1f)
                    translationY(0f)
                }
                viewProperty(suggestionsBoxView) {
                    alpha(0f)
                    translationY(-dy)
                }
                viewProperty(continueButton) {
                    alpha(1f)
                    translationY(0f)
                }
                intValues(0, continueButtonSpaceHeightPx) {
                    onUpdate { animatedValue ->
                        continueButtonSpace.updateLayoutParams { height = animatedValue }
                    }
                }
                intValues(0, cornerViewDiff) {
                    onUpdate { animatedValue -> bottomAreaController.update(false, animatedValue) }
                }
            }
            onEnd { onEnd() }
        }.apply { start() }
    }

    override fun setupViews() {
        super.setupViews()

        WalletCore.registerObserver(this)

        navSegmentedControl.setItems(buildSegmentedItems(), 0, segmentedDelegate)
        val showsAccountSelector = isAccountSwitchingAllowed()
        setupNavBar(true)
        navigationBar?.setCenteredTitleView(navSegmentedControl, animated = false)
        navigationBar?.addCloseButton()
        if (showsAccountSelector) {
            activeAccount?.let { accountSelectorView.config(it) }
            navigationBar?.addLeadingView(accountSelectorView)
        }

        view.addHorizontalGuideline(bottomAreaController.guideline)
        view.addView(scrollView, ViewGroup.LayoutParams(MATCH_PARENT, 0))
        view.addView(
            bottomReversedCornerViewUpsideDown,
            FrameLayout.LayoutParams(
                MATCH_PARENT,
                bottomAreaController.getCornerViewHeight()
            ).apply {
                gravity = Gravity.BOTTOM
            }
        )
        scrollView.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            val suggestionsBoxHeight =
                (
                    (scrollView.height - scrollView.paddingTop - linearLayout.paddingBottom) -
                        headerContentContainer.height
                    ).coerceAtLeast(0)
            if (suggestionsBoxView.layoutParams.height != suggestionsBoxHeight) {
                suggestionsBoxView.updateLayoutParams { height = suggestionsBoxHeight }
            }
        }
        view.addView(
            continueButtonSpace,
            ViewGroup.LayoutParams(MATCH_PARENT, continueButtonSpaceHeightPx)
        )
        view.addView(
            continueButton,
            ConstraintLayout.LayoutParams(
                ConstraintLayout.LayoutParams.MATCH_CONSTRAINT,
                continueButtonHeightPx
            )
        )
        bottomAreaController.insetsUpdated()
        view.setConstraints {
            allEdges(scrollView)
            toCenterX(bottomReversedCornerViewUpsideDown)
            toBottom(bottomReversedCornerViewUpsideDown)
            bottomToTop(continueButtonSpace, bottomAreaController.guideline)
            toCenterX(continueButtonSpace)
            toStartPx(continueButton, 20.dp + systemBarStartInset)
            toEndPx(continueButton, 20.dp + systemBarEndInset)
            bottomToTopPx(
                continueButton,
                bottomAreaController.guideline,
                continueButtonVerticalMarginPx
            )
        }

        initialTokenId?.let {
            onAssetSelected(it)
        }

        continueButton.setOnClickListener {
            if (viewModel.shouldAuthorizeDiesel()) {
                DieselAuthorizationHelpers.authorizeDiesel(context)
                return@setOnClickListener
            }
            openConfirmIfPossible()
        }

        if (!isSell) {
            addressInputView.addTextChangedListener(onInputDestinationTextWatcher)
            addressInputView.doAfterQrCodeScanned { address ->
                hideSuggestions()
                switchTokenBasedOnChain(address)
                viewModel.onDestinationEntered(address)
                view.post { focusAmount() }
            }

            commentInputView.addTextChangedListener(onInputCommentTextWatcher)

            amountInputView.doOnMaxButtonClick(viewModel::onInputMaxButton)
            amountInputView.doOnEquivalentButtonClick(viewModel::onInputToggleFiatMode)
            amountInputView.doOnFeeButtonClick {
                val explainedFee = viewModel.getConfirmationPageConfig()?.explainedFee
                    ?: return@doOnFeeButtonClick
                if (!explainedFee.supportsLegacyDetailsView) return@doOnFeeButtonClick
                val feeToken = TokenStore.getToken(viewModel.getTokenId())
                    ?: return@doOnFeeButtonClick
                lateinit var dialogRef: WDialog
                dialogRef = FeeDetailsDialog.create(
                    context,
                    feeToken,
                    explainedFee
                ) {
                    dialogRef.dismiss()
                }
                dialogRef.presentOn(this)
            }
            amountInputView.amountEditText.addTextChangedListener(onAmountTextWatcher)
            amountInputView.tokenSelectorView.setOnClickListener {
                push(
                    SendTokenVC(context).apply {
                        setOnAssetSelectListener {
                            onAssetSelected(it.tokenId)
                        }
                    }
                )
            }
        }

        collectFlow(viewModel.inputStateFlow) {
            amountInputView.amountEditText.amountTextWatcher.decimals = if (it.fiatMode) {
                WalletCore.baseCurrency.decimalsCount
            } else {
                TokenStore.getToken(it.tokenId)?.decimals
            }
            if (amountInputView.amountEditText.text.toString() != it.displayedAmount) {
                amountInputView.amountEditText.setText(it.displayedAmount)
            }
        }

        collectFlow(viewModel.uiStateFlow) {
            amountInputView.set(
                it.uiInput,
                viewModel.getConfirmationPageConfig()?.explainedFee?.supportsLegacyDetailsView ==
                    true
            )
            continueButton.isLoading = it.uiButton.status.isLoading
            if (!it.uiButton.status.isLoading) {
                continueButton.isEnabled = it.uiButton.status.isEnabled
                continueButton.isError = it.uiButton.status.isError
                continueButton.text = it.uiButton.title
            }
            if (it.uiButton.status == SendViewModel.ButtonStatus.NotEnoughNativeToken) {
                showScamWarningIfRequired()
            }

            if (isSell &&
                !didAutoConfirm &&
                it.uiButton.status == SendViewModel.ButtonStatus.Ready
            ) {
                didAutoConfirm = true
                openConfirmIfPossible()
            }
            suggestionsBoxView.isEnabled = it.uiAddressSearch.enabled
        }

        collectFlow(viewModel.addressInfoFlow) { info ->
            val destination = viewModel.inputStateFlow.value.destination.trim()
            if (destination.isEmpty()) {
                return@collectFlow
            }

            if (info?.input == destination) {
                updateAddressOverlay(info, destination)
            }
        }

        collectFlow(viewModel.memoRequiredFlow) {
            updateCommentHint(it)
        }

        collectFlow(viewModel.uiEventFlow) { event ->
            when (event) {
                is SendViewModel.UiEvent.ShowAlert -> {
                    showAlert(event.title, event.message)
                }
            }
        }

        updateTheme()
        setInitialValues()
        if (isSell) {
            applyReadonlyMode()
        }
    }

    private fun buildSegmentedItems(): List<WClearSegmentedControl.Item> {
        val items = mutableListOf(
            WClearSegmentedControl.Item(
                LocaleController.getString("Send"),
                null,
                if (isSell) {
                    null
                } else {
                    { anchorView ->
                        presentOffRampSendMenu(anchorView)
                    }
                }
            )
        )
        if (shouldShowSellTab) {
            items.add(WClearSegmentedControl.Item(LocaleController.getString("Sell"), null, null))
        }
        return items
    }

    private fun switchableAccounts(): List<MAccount> = WalletCore.getAllAccounts().filter {
        it.accountType != MAccount.AccountType.VIEW
    }

    private fun isAccountSwitchingAllowed(): Boolean = !isSell &&
        initialValues?.binary == null &&
        !AccountStore.isPushedTemporary &&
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
        val tokenChain = TokenStore.getToken(viewModel.getTokenId())?.mBlockchain
        if (tokenChain == null || !account.isChainSupported(tokenChain.name)) {
            onAssetSelected(account.firstChain?.nativeTokenId ?: TONCOIN_TOKEN_ID)
        } else {
            navSegmentedControl.setItems(buildSegmentedItems(), 0, segmentedDelegate)
            updateCommentTitleLabel()
        }
    }

    private fun presentOffRampSendMenu(anchorView: View) {
        WMenuPopup.present(
            anchorView,
            listOf(
                WMenuPopup.Item(
                    R.drawable.ic_header_popup_menu_multisend_outline,
                    LocaleController.getString("Multisend")
                ) {
                    MultisendLauncher.launch(this)
                }
            ),
            positioning = WMenuPopup.Positioning.BELOW
        )
    }

    private fun openSellWithCard() {
        if (!isOffRampAllowed || isSell) return
        val activeAccount = activeAccount ?: return
        SellWithCardLauncher.launch(
            caller = WeakReference(this),
            account = activeAccount,
            tokenId = viewModel.getTokenId(),
            canOpen = { isOffRampAllowed }
        )
    }

    private fun applyReadonlyMode() {
        addressInputView.setEditable(false)
        amountInputView.apply {
            amountEditText.setReadOnly()
            tokenSelectorView.disableInteraction()
        }
        commentInputView.setReadOnly()
        title2.setOnClickListener(null)
        title2.setOnLongClickListener(null)
    }

    private var didConfirmDomainScamWarning = false

    private fun openConfirmIfPossible() {
        if (showDomainScamWarningIfRequired()) {
            return
        }
        viewModel.getConfirmationPageConfig()?.let { config ->
            val initialPreparation = viewModel.prepareTransfer(config, "")
            if (initialPreparation !is SendViewModel.TransferPreparation.Ready) {
                Logger.e(
                    Logger.LogTag.SEND,
                    "Send confirmation blocked: resolved destination is missing"
                )
                showError(null)
                return@let
            }
            val vc = SendConfirmVC(
                context,
                config,
                initialPreparation.options,
                viewModel.getTokenId(),
                name = addressInputView.autocompleteResult?.name,
                isScam = viewModel.addressInfoFlow.value?.isScam ?: false,
                isSell = isSell,
                shouldRequireFreshAuth = shouldRequireFreshAuth
            )
            val isHardware = AccountStore.activeAccount?.isHardware == true
            vc.setNextTask { passcode ->
                lifecycleScope.launch {
                    if (isHardware) {
                        // Sent using LedgerConnect
                    } else {
                        // Send with passcode
                        try {
                            val password = passcode ?: run {
                                Logger.e(
                                    Logger.LogTag.SEND,
                                    "Send submission blocked: passcode is missing"
                                )
                                showSubmissionError(null)
                                return@launch
                            }
                            val preparation = viewModel.prepareTransfer(config, password)
                            if (preparation !is SendViewModel.TransferPreparation.Ready) {
                                Logger.e(
                                    Logger.LogTag.SEND,
                                    "Send submission blocked: resolved destination is missing"
                                )
                                showSubmissionError(null)
                                return@launch
                            }
                            val result = viewModel.callSend(preparation)
                            result.error?.let { error ->
                                showSubmissionError(
                                    MBridgeError.fromErrorName(error)
                                        ?: MBridgeError.Type.UNEXPECTED_ERROR
                                )
                                return@launch
                            }
                            val mfaHash = result.mfaRequestHash
                            if (mfaHash != null) {
                                vc.onSubmissionAwaitingMfa()
                                val amountStr = CoinUtils.toDecimalString(
                                    config.request.amountEquivalent.tokenAmount.amountInteger,
                                    config.request.token.decimals
                                )
                                val token = config.request.token
                                val recipient = config.resolvedAddress
                                    ?: config.request.input.destination
                                val chipText = LocaleController.getString("%amount% to %address%")
                                    .replace(
                                        "%amount%",
                                        "$amountStr ${token.symbol ?: ""}".trim()
                                    )
                                    .replace(
                                        "%address%",
                                        recipient.formatStartEndAddress()
                                    )
                                val mfaVC =
                                    io.mywallet.app_air.uicomponents.viewControllers
                                        .MfaActionConfirmVC(
                                            context,
                                            requestHash = mfaHash,
                                            chip = io.mywallet.app_air.uicomponents
                                                .viewControllers.MfaActionConfirmVC.Chip(
                                                    leading = token,
                                                    text = chipText
                                                )
                                        )
                                val hasPasscodeScreen =
                                    navigationController?.viewControllers?.lastOrNull() is
                                        PasscodeConfirmVC
                                navigationController?.push(mfaVC, onCompletion = {
                                    if (hasPasscodeScreen) {
                                        navigationController?.removePrevViewControllerOnly()
                                    }
                                })
                                return@launch
                            }
                            val id = result.activityId ?: run {
                                showSubmissionError(MBridgeError.Type.UNEXPECTED_ERROR)
                                return@launch
                            }
                            sentActivityId = ActivityHelpers.getTxIdFromId(id)
                            // Wait for Pending Activity event...
                            receivedLocalActivities?.firstOrNull {
                                it.getTxHash() == sentActivityId
                            }
                                ?.let {
                                    checkReceivedActivity(it)
                                }
                        } catch (e: JSWebViewBridge.ApiError) {
                            showSubmissionError(e.parsed)
                        }
                    }
                }
            }
            view.hideKeyboard()
            push(vc)
        }
    }

    private fun showSubmissionError(error: MBridgeError?) {
        val navigationController = navigationController
        val currentViewController = navigationController?.viewControllers?.lastOrNull()
        if (currentViewController is SendConfirmVC) {
            currentViewController.onSubmissionFailed(error)
            return
        }
        val previousViewController = navigationController?.viewControllers
            ?.getOrNull(navigationController.viewControllers.size - 2)
        if (previousViewController == null) {
            showError(error)
            return
        }
        navigationController.pop(true, onCompletion = {
            previousViewController.showError(error)
        })
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        navSegmentedControl.paintColor = WColor.Background.color
        scrollView.setBackgroundColor(WColor.SecondaryBackground.color)
        listOf(binaryMessageTitle, initDataTitle).forEach {
            it.setBackgroundColor(
                WColor.Background.color,
                ViewConstants.BLOCK_RADIUS.dp,
                0f
            )
        }
        title1.updateTheme()
        title2.updateTheme()
        val dataViews = listOf(addressInputView, commentInputView, binaryMessageView, initDataView)
        dataViews.forEach {
            it.setBackgroundColor(
                WColor.Background.color,
                0f,
                ViewConstants.BLOCK_RADIUS.dp
            )
        }
        commentInputView.setTextColor(WColor.PrimaryText.color)
        commentInputView.setHintTextColor(WColor.SecondaryText.color)

        updateCommentTitleLabel()
    }

    private fun onAssetSelected(tokenId: String) {
        val blockchain = TokenStore.getToken(tokenId)?.mBlockchain
        if (blockchain != null) {
            addressInputView.activeChain = blockchain
            suggestionsBoxView.activeChain = blockchain
            suggestionsBoxView.search(addressInputView.getKeyword())
        }
        viewModel.onInputToken(tokenId)
        val destination = viewModel.inputStateFlow.value.destination
        if (addressInputView.getKeyword() != destination) {
            addressInputView.setText(destination)
            viewModel.onDestinationEntered(destination)
        }
        updateCommentViews()
        showServiceTokenWarningIfRequired()

        if (isSell) return
        navSegmentedControl.setItems(
            buildSegmentedItems(),
            0,
            segmentedDelegate
        )
    }

    private fun updateCommentTitleLabel() {
        title2.apply {
            val titleLabel = buildCommentTitleLabel()
            configure(
                title = titleLabel,
                titleColor = WColor.Tint,
                topRounding = HeaderCell.TopRounding.FIRST_ITEM
            )
        }
    }

    private fun buildCommentTitleLabel(): CharSequence {
        val supportsEncryption = supportsCommentEncryption
        val base = LocaleController.getString(
            if (supportsEncryption && viewModel.getShouldEncrypt()) {
                "Encrypted Message"
            } else {
                "Comment or Memo"
            }
        )
        val ss = SpannableStringBuilder(
            buildSpannedString {
                append(base)
                if (supportsEncryption) {
                    append(" ")
                }
            }
        )
        if (supportsEncryption) {
            context.getDrawableCompat(
                R.drawable.ic_arrow_bottom_8
            )?.let { drawable ->
                drawable.mutate()
                drawable.setTint(WColor.Tint.color)
                drawable.setBounds(0, 0, 8.dp, 4.dp)
                val imageSpan = VerticalImageSpan(drawable)
                ss.append(" ", imageSpan, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
        }
        return ss
    }

    private fun updateCommentHint(isMemoRequired: Boolean) {
        commentInputView.hint =
            LocaleController.getString(
                if (isMemoRequired) "Required" else "Add a message, if needed"
            )
    }

    private fun updateAddressOverlay(info: SendViewModel.AddressInfo, destination: String) {
        val resolved = info.resolvedAddress
        val name = info.addressName
        val isScam = info.isScam == true
        updateContinueButtonType(isScam)
        if (isScam) {
            val address = resolved ?: destination
            return addressInputView.setScamAddress(
                MSavedAddress(
                    address = address,
                    name = address,
                    chain = info.chain.name
                )
            )
        }
        if (!resolved.isNullOrEmpty() && !name.isNullOrEmpty()) {
            return addressInputView.setAddress(
                MSavedAddress(
                    address = resolved,
                    name = name,
                    chain = info.chain.name
                )
            )
        }

        if (addressInputView.getKeyword() != destination) {
            addressInputView.setText(destination)
        }
    }

    private fun updateContinueButtonType(isScam: Boolean) {
        continueButton.type = if (isScam) {
            WButton.Type.DESTRUCTIVE
        } else {
            WButton.Type.PRIMARY
        }
    }

    private fun setInitialValues() {
        initialValues?.let {
            it.address?.let { address ->
                viewModel.onInputDestination(address)
                addressInputView.setText(address)
                viewModel.onDestinationEntered(address)
            }
            if (it.isMaxAmount) viewModel.onInputMaxButton()
            it.amount?.let { amountBigDecimalString ->
                val token = TokenStore.getToken(initialTokenId ?: TONCOIN_TOKEN_ID)
                token?.let {
                    CoinUtils.fromDecimal(amountBigDecimalString, token.decimals)
                        ?.let { amountBigInt ->
                            val amountToSet = CoinUtils.toBigDecimal(
                                amountBigInt,
                                token.decimals
                            ).stripTrailingZeros().toPlainString()
                            viewModel.onInputAmount(amountToSet)
                        }
                }
            }
            it.comment?.let { comment ->
                if (it.binary == null) {
                    viewModel.onInputComment(comment)
                    commentInputView.setText(comment)
                }
            }
            it.binary?.let { binary ->
                viewModel.setBinaryData(binary)
            }
            it.init?.let { init ->
                viewModel.setStateInit(init)
            }
        }
    }

    override fun insetsUpdated() {
        val wasKeyboardOpen = isKeyboardOpen
        super.insetsUpdated()
        if (wasKeyboardOpen && !isKeyboardOpen) {
            finishAddressEditing()
        }
        scrollView.setPaddingRelative(
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset,
            (navigationController?.getSystemBars()?.top ?: 0) +
                WNavigationBar.DEFAULT_HEIGHT.dp,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            0
        )
        scrollView.clipToPadding = false
        addressInputView.insetsUpdated()
        if (showSuggestionAnimatorInProgress) {
            return
        }
        view.setConstraints {
            toStartPx(continueButton, 20.dp + systemBarStartInset)
            toEndPx(continueButton, 20.dp + systemBarEndInset)
        }
        bottomAreaController.insetsUpdated()
    }

    private fun updateCommentViews() {
        val isCommentSupported =
            TokenStore.getToken(viewModel.getTokenId())?.mBlockchain?.isCommentSupported
        title2.isGone = isCommentSupported != true
        commentInputView.isGone = title2.isGone
        if (isCommentSupported != true) {
            commentInputView.text = null
        }
        updateCommentTitleLabel()
    }

    private fun isAllowSuspiciousActions(): Boolean = displayedAccount.accountId?.let {
        WGlobalStorage.getIsAllowSuspiciousActions(it)
    } ?: false

    private fun showScamWarningIfRequired() {
        TokenStore.getToken(viewModel.getTokenId())?.mBlockchain?.let { blockchain ->
            if (ScamDetectionHelpers.shouldShowSeedPhraseScamWarning(blockchain)) {
                AccountStore.activeAccountId?.let { WGlobalStorage.removeAccountImportedAt(it) }
                AccountStore.activeAccount?.importedAt = null
                showAlert(
                    LocaleController.getString("Warning!"),
                    ScamDetectionHelpers.scamWarningMessage(),
                    button = LocaleController.getString("Got It"),
                    primaryIsDanger = true,
                    allowLinkInText = true
                )
            }
        }
    }

    private fun showDomainScamWarningIfRequired(): Boolean {
        if (didConfirmDomainScamWarning) {
            return false
        }
        val destination = viewModel.inputStateFlow.value.destination.trim()
        if (!ScamDetectionHelpers.shouldShowDomainScamWarning(destination)) {
            return false
        }
        if (isAllowSuspiciousActions()) {
            showAlert(
                LocaleController.getString("Warning!"),
                ScamDetectionHelpers.domainScamWarningMessage(),
                button = LocaleController.getString("Continue"),
                buttonPressed = {
                    didConfirmDomainScamWarning = true
                    openConfirmIfPossible()
                },
                secondaryButton = LocaleController.getString("Close"),
                preferPrimary = false,
                primaryIsDanger = true,
                allowLinkInText = true
            )
        } else {
            showAlert(
                LocaleController.getString("Warning!"),
                ScamDetectionHelpers.domainScamWarningMessage(),
                button = LocaleController.getString("Close"),
                allowLinkInText = true
            )
        }
        return true
    }

    private fun showServiceTokenWarningIfRequired() {
        val token = TokenStore.getToken(viewModel.getTokenId())
        if (token?.isLpToken == true ||
            STAKING_TOKEN_IDS.contains(viewModel.getTokenId()) ||
            PRICELESS_TOKEN_HASHES.contains(viewModel.inputStateFlow.value.tokenCodeHash)
        ) {
            showAlert(
                LocaleController.getString("Warning!"),
                LocaleController.getString("\$service_token_transfer_warning"),
                button = LocaleController.getString("Got It"),
                primaryIsDanger = true
            )
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        bottomAreaController.onDestroy()
        scrollView.setOnScrollChangeListener(null)
        addressInputView.qrScanImageView.setOnClickListener(null)
        addressInputView.removeTextChangedListener(onInputDestinationTextWatcher)
        amountInputView.tokenSelectorView.setOnClickListener(null)
        amountInputView.doOnEquivalentButtonClick(null)
        amountInputView.doOnFeeButtonClick(null)
        amountInputView.doOnMaxButtonClick(null)
        amountInputView.amountEditText.removeTextChangedListener(onAmountTextWatcher)
        commentInputView.removeTextChangedListener(onInputCommentTextWatcher)
        continueButton.setOnClickListener(null)
    }

    private fun switchTokenBasedOnChain(address: String) {
        val token =
            TokenStore.getToken(viewModel.getTokenId())
        val current = token?.mBlockchain
        val blockchain = MBlockchain.chainForAddress(address, current) ?: return
        if (blockchain == current) return
        viewModel.onInputToken(blockchain.nativeTokenId)
        addressInputView.activeChain = blockchain
        suggestionsBoxView.activeChain = blockchain
        suggestionsBoxView.search(addressInputView.getKeyword())
        updateCommentViews()
    }

    private var sentActivityId: String? = null
    private var receivedLocalActivities: ArrayList<MApiTransaction>? = null
    private fun checkReceivedActivity(receivedActivity: MApiTransaction) {
        val accountId = displayedAccount.accountId ?: return
        if (sentActivityId == null) {
            // Send in-progress, cached received local activity to process on send api callback is called
            if (receivedActivity.isLocal()) {
                if (receivedLocalActivities == null) receivedLocalActivities = ArrayList()
                receivedLocalActivities?.add(receivedActivity)
            }
            return
        }

        val txMatch =
            receivedActivity is MApiTransaction.Transaction &&
                sentActivityId == receivedActivity.getTxHash()
        if (!txMatch) {
            return
        }

        sentActivityId = null
        WalletCore.unregisterObserver(this)
        if (window?.topNavigationController != navigationController) {
            window?.dismissNav(navigationController)
            return
        }
        window?.dismissLastNav {
            WalletCore.notifyEvent(
                WalletEvent.OpenActivity(
                    accountId,
                    receivedActivity
                )
            )
        }
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            is WalletEvent.NewLocalActivities -> {
                walletEvent.localActivities?.forEach {
                    checkReceivedActivity(it)
                }
            }

            is WalletEvent.ReceivedPendingActivities -> {
                walletEvent.pendingActivities?.forEach {
                    checkReceivedActivity(it)
                }
            }

            is WalletEvent.AccountSavedAddressesChanged -> {
                suggestionsBoxView.search(addressInputView.getKeyword())
            }

            else -> {}
        }
    }
}
