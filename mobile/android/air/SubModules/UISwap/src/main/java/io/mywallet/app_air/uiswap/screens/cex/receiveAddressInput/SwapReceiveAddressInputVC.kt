package io.mywallet.app_air.uiswap.screens.cex.receiveAddressInput

import android.annotation.SuppressLint
import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import io.mywallet.app_air.uicomponents.base.WViewControllerWithModelStore
import io.mywallet.app_air.uicomponents.commonViews.AddressInputLayout
import io.mywallet.app_air.uicomponents.drawable.SeparatorBackgroundDrawable
import io.mywallet.app_air.uicomponents.extensions.collectFlow
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.hideKeyboard
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uiswap.screens.cex.receiveAddressInput.views.SwapHeaderView
import io.mywallet.app_air.uiswap.screens.swap.models.SwapEstimateResponse
import io.mywallet.app_air.uiswap.views.SwapConfirmView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.moshi.MSwapCexValidateAddressParams
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import java.lang.ref.WeakReference
import kotlin.math.max
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow

@SuppressLint("ViewConstructor")
class SwapReceiveAddressInputVC(
    context: Context,
    private val estimate: SwapEstimateResponse,
    private val callback: (String) -> Unit
) : WViewControllerWithModelStore(context) {
    @Suppress("PropertyName")
    override val TAG = "SwapReceiveAddressInput"

    private val scrollView = ScrollView(context).apply {
        id = View.generateViewId()
        layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, 0)
        background = SeparatorBackgroundDrawable()
        overScrollMode = ScrollView.OVER_SCROLL_ALWAYS
        isVerticalScrollBarEnabled = false
        setPadding(ViewConstants.HORIZONTAL_PADDINGS.dp, 0, ViewConstants.HORIZONTAL_PADDINGS.dp, 0)
    }

    private val linearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        layoutParams = FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
    }

    private val confirmView = SwapConfirmView(context).apply {
        config(
            estimate.request.tokenToSend,
            estimate.request.tokenToReceive,
            estimate.fromAmount,
            estimate.toAmount
        )
    }

    private val gapView = View(context).apply {
        layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, ViewConstants.GAP.dp)
    }

    private val headerView = SwapHeaderView(context).apply {
        layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, 48.dp)
        text = LocaleController.getString("Receive to")
    }

    private val inputView = AddressInputLayout(
        WeakReference(this),
        autoCompleteConfig = AddressInputLayout.AutoCompleteConfig(
            type = AddressInputLayout.AutoCompleteConfig.Type.NONE
        ),
        onTextEntered = { view.hideKeyboard() }
    ).apply {
        layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
        setHint(
            LocaleController.getStringWithKeyValues(
                "Enter %token% address",
                listOf(
                    "%token%" to (
                        estimate.request.tokenToReceive.symbol
                            ?: estimate.request.tokenToReceive.name
                            ?: ""
                        )
                )
            )
        )
    }

    private val continueButton = WButton(context).apply {
        id = View.generateViewId()
        layoutParams = ViewGroup.LayoutParams(MATCH_PARENT, 50.dp)
        isEnabled = false
        text = LocaleController.getString("Continue")
    }

    override fun setupViews() {
        super.setupViews()

        setNavTitle(LocaleController.getString("Swap"))
        setupNavBar(true)

        view.addView(scrollView)
        view.addView(continueButton)

        scrollView.addView(linearLayout)
        linearLayout.addView(confirmView)
        linearLayout.addView(gapView)
        linearLayout.addView(headerView)
        linearLayout.addView(inputView)

        view.setConstraints {
            toCenterX(scrollView)
            navigationBar?.let { topToBottom(scrollView, it) }
            bottomToTop(scrollView, continueButton, 20f)
            toCenterX(continueButton, 20f)
            toBottomPx(
                continueButton,
                20.dp + max(
                    (navigationController?.getSystemBars()?.bottom ?: 0),
                    (navigationController?.imeInsetBottom ?: 0)
                )
            )
        }

        continueButton.setOnClickListener {
            addressFlow.value?.let {
                callback.invoke(it)
            }
        }

        inputView.addTextChangedListener { text: String ->
            addressFlow.value = text.trim()
        }

        collectFlow(addressValidFlow) {
            continueButton.isLoading = it.isLoading
            if (!it.isLoading) {
                continueButton.isEnabled = it.isValid
            }
        }

        updateTheme()
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        linearLayout.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.TOOLBAR_RADIUS.dp,
            ViewConstants.BLOCK_RADIUS.dp
        )
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        scrollView.setPaddingRelative(
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset,
            0,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            0
        )
        view.setConstraints {
            toStartPx(continueButton, 20.dp + systemBarStartInset)
            toEndPx(continueButton, 20.dp + systemBarEndInset)
            toBottomPx(
                continueButton,
                20.dp + max(
                    (navigationController?.getSystemBars()?.bottom ?: 0),
                    (navigationController?.imeInsetBottom ?: 0)
                )
            )
        }
    }

    /** Address validation **/

    private val addressFlow = MutableStateFlow<String?>(null)

    private data class Status(val isValid: Boolean, val isLoading: Boolean)

    @OptIn(ExperimentalCoroutinesApi::class)
    private val addressValidFlow = addressFlow.flatMapLatest { str ->
        flow {
            if (!str.isNullOrEmpty()) {
                emit(Status(isValid = false, isLoading = true))
                delay(250)
                emit(Status(isValid = isValid(str), isLoading = false))
            } else {
                emit(Status(isValid = false, isLoading = false))
            }
        }
    }.distinctUntilChanged()

    private suspend fun isValid(input: String?): Boolean {
        val address = input ?: return false

        return try {
            WalletCore.call(
                ApiMethod.Swap.SwapCexValidateAddress(
                    MSwapCexValidateAddressParams(
                        tokenId = estimate.request.tokenToReceive.tokenId,
                        address = address
                    )
                )
            ).result
        } catch (_: JSWebViewBridge.ApiError) {
            false // try repeat request ?
        }
    }
}
