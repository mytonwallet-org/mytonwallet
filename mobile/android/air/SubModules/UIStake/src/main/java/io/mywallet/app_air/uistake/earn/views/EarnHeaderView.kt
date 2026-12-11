package io.mywallet.app_air.uistake.earn.views

import android.annotation.SuppressLint
import android.os.Handler
import android.os.Looper
import android.text.SpannableStringBuilder
import android.text.style.RelativeSizeSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.view.isGone
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.commonViews.cells.SkeletonContainer
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.helpers.spans.WForegroundColorSpan
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.uicomponents.widgets.WBaseView
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WLinearLayout
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.fadeIn
import io.mywallet.app_air.uicomponents.widgets.fadeOut
import io.mywallet.app_air.uicomponents.widgets.sensitiveDataContainer.WSensitiveDataContainer
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uistake.earn.EarnVC
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.toProcessedSpannableStringBuilder
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.moshi.StakingState
import io.mywallet.app_air.walletcore.stores.AccountStore
import java.lang.ref.WeakReference

@SuppressLint("ViewConstructor")
class EarnHeaderView(
    viewController: WeakReference<EarnVC>,
    var onAddStakeClick: (() -> Unit)?,
    var onUnstakeClick: (() -> Unit)?,
    var onUnlockTimeReached: (() -> Unit)?
) : WLinearLayout(viewController.get()!!.context),
    WThemedView,
    SkeletonContainer {

    private val viewControllerRef = viewController

    private var updateHandler: Handler? = null
    private var updateRunnable: Runnable? = null
    private var currentStakingState: StakingState? = null

    companion object {
        val AMOUNT_SKELETON_RADIUS = 24f.dp
        val MESSAGE_SKELETON_RADIUS = 12f.dp
    }

    private val sizeSpan = RelativeSizeSpan(28f / 36f)
    private val colorSpan = WForegroundColorSpan()
    private val fractionalColorSpan = WForegroundColorSpan()

    private val amountTextView = WSensitiveDataContainer(
        WLabel(context),
        WSensitiveDataContainer.MaskConfig(
            16,
            4,
            Gravity.CENTER,
            protectContentLayoutSize = false,
            hero = WSensitiveDataContainer.HeroConfig(182f, 42f, softwareSnapshot = true)
        )
    ).apply {
        id = generateViewId()
        layoutParams = LayoutParams(WRAP_CONTENT, WRAP_CONTENT)
        textAlignment = TEXT_ALIGNMENT_CENTER
        contentView.apply {
            id = UIComponentsR.id.earn_staked_amount
            typeface = WFont.Balance.typeface
            setLineHeight(TypedValue.COMPLEX_UNIT_SP, 44f)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 36f)
        }
        setOnClickListener {
            if (revealHeroLocally()) return@setOnClickListener
            if (WGlobalStorage.getIsSensitiveDataProtectionOn()) {
                WGlobalStorage.toggleSensitiveDataHidden()
            }
        }
    }

    private val amountSkeletonView = WBaseView(context).apply {
        layoutParams = LayoutParams(120.dp, 36.dp)
        visibility = GONE
    }

    private val messageLabel: WLabel by lazy {
        WLabel(context).apply {
            id = UIComponentsR.id.earn_staked_label
            setStyle(adaptiveFontSize(), WFont.Regular)
            gravity = Gravity.CENTER
        }
    }

    private val messageSkeletonView = WBaseView(context).apply {
        layoutParams = LayoutParams(180.dp, 20.dp)
        visibility = GONE
    }

    private val addStakeButton: WButton by lazy {
        val wButton = WButton(context, WButton.Type.PRIMARY)
        wButton.id = UIComponentsR.id.earn_add_stake
        wButton.text = LocaleController.getString("Add Stake")
        wButton.setOnClickListener {
            onAddStakeClick?.invoke()
        }
        wButton
    }

    private val unstakeButton: WButton by lazy {
        val wButton = WButton(context, WButton.Type.SECONDARY_WITH_BACKGROUND).apply {
            id = UIComponentsR.id.earn_unstake
            text = LocaleController.getString("Unstake")
            isEnabled = AccountStore.activeAccount?.accountType != MAccount.AccountType.VIEW
            setOnClickListener {
                onUnstakeClick?.invoke()
            }
        }
        wButton
    }

    val buttonMarginSideDp = 20f
    val buttonMarginTopDp = 43.5f
    val buttonMarginTopInProgressUnstakeDp = 40f
    private val innerContainer = WView(context).apply {
        id = generateViewId()

        val buttonMarginBottomDp = 20.5f
        val addStakeButtonLp = ConstraintLayout.LayoutParams(
            ConstraintLayout.LayoutParams.MATCH_CONSTRAINT,
            WRAP_CONTENT
        ).apply {
            goneEndMargin = buttonMarginSideDp.toInt().dp
        }
        addView(amountSkeletonView)
        addView(messageSkeletonView)
        addView(amountTextView, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(
            messageLabel,
            LayoutParams(ConstraintLayout.LayoutParams.MATCH_CONSTRAINT, WRAP_CONTENT)
        )
        addView(addStakeButton, addStakeButtonLp)
        addView(
            unstakeButton,
            LayoutParams(ConstraintLayout.LayoutParams.MATCH_CONSTRAINT, WRAP_CONTENT)
        )

        setPadding(0, computeTopPadding(), 0, 0)

        setConstraints {
            toStart(amountTextView)
            toEnd(amountTextView)
            edgeToEdge(amountSkeletonView, amountTextView)

            topToBottom(messageLabel, amountTextView, 5f)
            toCenterX(messageLabel, ViewConstants.HORIZONTAL_PADDINGS + 8f)
            edgeToEdge(messageSkeletonView, messageLabel)

            topToBottom(addStakeButton, messageLabel, buttonMarginTopDp)
            toStart(addStakeButton, buttonMarginSideDp)
            endToStart(addStakeButton, unstakeButton, 5f)
            toBottom(addStakeButton, buttonMarginBottomDp)

            topToBottom(unstakeButton, messageLabel, buttonMarginTopDp)
            toEnd(unstakeButton, buttonMarginSideDp)
            startToEnd(unstakeButton, addStakeButton, 5f)
            toBottom(unstakeButton, buttonMarginBottomDp)
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (innerContainer.parent == null) {
            addView(innerContainer, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
        updateTheme()
        currentStakingState?.let {
            if (it.isUnstakeRequestAmountUnlocked) {
                // The list attaches the header inside its layout pass, where reloading its adapter throws
                post { onUnlockTimeReached?.invoke() }
            } else {
                setSubtitle(it)
            }
        }
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        stopUpdateTimer()
    }

    override fun updateTheme() {
        setBackgroundColor(WColor.SecondaryBackground.color)
        amountTextView.contentView.setTextColor(WColor.PrimaryText.color)
        colorSpan.color = WColor.SecondaryText.color
        fractionalColorSpan.color = WColor.SecondaryText.color
        messageLabel.setTextColor(WColor.SecondaryText.color)
        amountSkeletonView.setBackgroundColor(
            WColor.SecondaryText.color,
            AMOUNT_SKELETON_RADIUS
        )
        messageSkeletonView.setBackgroundColor(
            WColor.SecondaryText.color,
            MESSAGE_SKELETON_RADIUS
        )
    }

    private fun computeTopPadding(): Int = WNavigationBar.DEFAULT_HEIGHT.dp +
        (viewControllerRef.get()?.navigationController?.getSystemBars()?.top ?: 0)

    fun insetsUpdated() {
        innerContainer.setPadding(0, computeTopPadding(), 0, 0)
    }

    private var isSkeletonShown = false

    fun hideInnerViews() {
        amountTextView.visibility = INVISIBLE
        messageLabel.visibility = INVISIBLE
        addStakeButton.visibility = INVISIBLE
        unstakeButton.visibility = GONE
        isSkeletonShown = true
        amountSkeletonView.animate().cancel()
        messageSkeletonView.animate().cancel()
        amountSkeletonView.alpha = 1f
        messageSkeletonView.alpha = 1f
        amountSkeletonView.visibility = VISIBLE
        messageSkeletonView.visibility = VISIBLE

        // Alpha
        addStakeButton.alpha = 0f
        unstakeButton.alpha = 0f
    }

    fun showInnerViews(
        shouldShowStakeButton: Boolean,
        shouldShowUnstakeButton: Boolean,
        shouldShowBiggerUnstakeButton: Boolean
    ) {
        amountTextView.visibility = VISIBLE
        messageLabel.visibility = VISIBLE
        addStakeButton.visibility = VISIBLE
        changeStakeButtonVisibility(if (shouldShowStakeButton) VISIBLE else GONE)
        changeUnstakeButtonVisibility(shouldShowUnstakeButton)
        if (isSkeletonShown) {
            isSkeletonShown = false
            amountSkeletonView.fadeOut(onCompletion = {
                amountSkeletonView.visibility = GONE
            })
            messageSkeletonView.fadeOut(onCompletion = {
                messageSkeletonView.visibility = GONE
            })
        }

        addStakeButton.layoutParams.width =
            if (shouldShowBiggerUnstakeButton) {
                ConstraintLayout.LayoutParams.MATCH_CONSTRAINT
            } else {
                150.dp
            }

        val isUnstakeButtonSettled = !shouldShowUnstakeButton || unstakeButton.alpha == 1f
        if (addStakeButton.alpha == 1f && isUnstakeButtonSettled) return
        Handler(Looper.getMainLooper()).postDelayed({
            addStakeButton.fadeIn(duration = AnimationConstants.SLOW_ANIMATION)
            if (shouldShowUnstakeButton) {
                unstakeButton.fadeIn(duration = AnimationConstants.SLOW_ANIMATION)
            }
        }, 100)
    }

    @SuppressLint("SetTextI18n")
    fun setStakingBalance(balance: String, tokenSymbol: String, isLargeAmount: Boolean) {
        amountTextView.contentView.text = "$balance $tokenSymbol".let {
            val ssb = SpannableStringBuilder(it)
            CoinUtils.setSpanToFractionalPart(ssb, sizeSpan)
            if (isLargeAmount) {
                CoinUtils.setSpanToFractionalPart(ssb, fractionalColorSpan)
            }
            CoinUtils.setSpanToSymbolPart(ssb, colorSpan)
            ssb
        }
    }

    fun setSubtitle(stakingState: StakingState?) {
        currentStakingState = stakingState

        val inProgressWithdraw = stakingState?.getRequestedAmount()
            ?.let {
                if (!stakingState.isUnstakeRequestAmountUnlocked) {
                    formatWithdrawText(stakingState)
                } else {
                    null
                }
            }

        messageLabel.text = buildString {
            append(LocaleController.getString("Currently Staked"))
            inProgressWithdraw?.let { append("\n\n").append(it) }
        }.toProcessedSpannableStringBuilder()

        if (inProgressWithdraw != null) {
            innerContainer.setConstraints {
                topToBottom(unstakeButton, messageLabel, buttonMarginTopInProgressUnstakeDp)
            }
            startUpdateTimer()
        } else {
            innerContainer.setConstraints {
                topToBottom(unstakeButton, messageLabel, buttonMarginTopDp)
            }
            stopUpdateTimer()
        }
    }

    private fun formatWithdrawText(stakingState: StakingState): String {
        val key = when (stakingState) {
            is StakingState.Ethena -> {
                "\$unstaking_when_receive_with_amount_ethena"
            }

            is StakingState.Nominators -> {
                "\$unstaking_when_receive"
            }

            else -> {
                "\$unstaking_when_receive_with_amount"
            }
        }
        return LocaleController.getStringWithKeyValues(
            key,
            listOf(
                "%amount%" to "**${(stakingState.getRequestedAmount() ?: "")}**",
                "%time%" to "**${(stakingState.getRemainingToEndTimeString() ?: "")}**"
            )
        )
    }

    private fun startUpdateTimer() {
        stopUpdateTimer()

        val handler = Handler(Looper.getMainLooper())
        val runnable = object : Runnable {
            override fun run() {
                if (currentStakingState?.isUnstakeRequestAmountUnlocked == true) {
                    stopUpdateTimer()
                    onUnlockTimeReached?.invoke()
                    return
                }
                updateMessageLabel()
                updateHandler?.postDelayed(this, 1000)
            }
        }
        updateHandler = handler
        updateRunnable = runnable
        handler.postDelayed(runnable, 1000)
    }

    private fun stopUpdateTimer() {
        updateRunnable?.let { updateHandler?.removeCallbacks(it) }
        updateHandler = null
        updateRunnable = null
    }

    @SuppressLint("SetTextI18n")
    private fun updateMessageLabel() {
        val stakingState = currentStakingState
        stakingState?.getRequestedAmount()?.let {
            val inProgressWithdraw = formatWithdrawText(stakingState)
            messageLabel.text = (
                LocaleController.getString("Currently Staked") +
                    "\n\n$inProgressWithdraw"
                ).toProcessedSpannableStringBuilder()
            innerContainer.setConstraints {
                topToBottom(unstakeButton, messageLabel, buttonMarginTopInProgressUnstakeDp)
            }
        } ?: run {
            LocaleController.getString("Currently Staked")
            innerContainer.setConstraints {
                topToBottom(unstakeButton, messageLabel, buttonMarginTopDp)
            }
        }
    }

    fun changeAddStakeButtonEnable(shouldBeEnabled: Boolean) {
        addStakeButton.isEnabled =
            shouldBeEnabled && AccountStore.activeAccount?.accountType != MAccount.AccountType.VIEW
    }

    fun changeUnstakeButtonEnable(shouldBeEnabled: Boolean) {
        unstakeButton.isEnabled = shouldBeEnabled && AccountStore.activeAccount?.isViewOnly != true
    }

    fun changeStakeButtonVisibility(visibility: Int) {
        if (addStakeButton.visibility != visibility) {
            if (addStakeButton.isGone != (visibility == GONE)) {
                innerContainer.setConstraints {
                    if (visibility == GONE) {
                        toStart(unstakeButton, buttonMarginSideDp)
                    } else {
                        startToEnd(unstakeButton, addStakeButton, 5f)
                    }
                }
            }
            addStakeButton.visibility = visibility
        }
    }

    fun changeUnstakeButtonVisibility(shouldShow: Boolean) {
        unstakeButton.visibility = if (shouldShow) VISIBLE else GONE
        if (currentStakingState?.isUnstakeRequestAmountUnlocked == true) {
            unstakeButton.text =
                LocaleController.getStringWithKeyValues(
                    "\$unstake_asset",
                    listOf(
                        Pair("%symbol%", currentStakingState?.getRequestedAmount() ?: "")
                    )
                )
        } else {
            unstakeButton.text = LocaleController.getString("Unstake")
        }
    }

    override fun getChildViewMap(): HashMap<View, Float> = hashMapOf(
        (amountSkeletonView to AMOUNT_SKELETON_RADIUS),
        (messageSkeletonView to MESSAGE_SKELETON_RADIUS)
    )

    fun onDestroy() {
        stopUpdateTimer()
        onAddStakeClick = null
        onUnstakeClick = null
    }
}
