package io.mywallet.app_air.uisettings.viewControllers.mfa

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import androidx.appcompat.widget.AppCompatImageView
import androidx.constraintlayout.widget.ConstraintLayout
import io.mywallet.app_air.icons.R as Icons
import io.mywallet.app_air.uicomponents.R
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.HeaderAndActionsView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WScrollView
import io.mywallet.app_air.uipasscode.ProtectedActionAuth
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeConfirmVC
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeViewState
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MFA_RECOVERY_CLOCK_SKEW_SECONDS
import io.mywallet.app_air.walletcore.models.MfaRecoveryState
import io.mywallet.app_air.walletcore.moshi.ApiPromotion
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import java.lang.ref.WeakReference
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

@SuppressLint("ViewConstructor")
class MfaRecoveryVC(context: Context, private val accountId: String) : WViewController(context) {
    @Suppress("PropertyName")
    override val TAG = "MfaRecovery"
    private val scope = CoroutineScope(Dispatchers.Main + SupervisorJob())
    private var polling: Job? = null
    private var clock: Job? = null
    private var clockValue = ""
    private var state = AccountStore.accountById(accountId)?.byChain?.get("ton")?.mfaRecovery
    private var isLoading = false
    private var hasFetched = state != null
    private val body = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    private val footer = LinearLayout(context).apply {
        id = View.generateViewId()
        orientation = LinearLayout.VERTICAL
        setPadding(16.dp, 8.dp, 16.dp, 0)
    }
    private val scroll = WScrollView(WeakReference(this)).apply {
        isFillViewport = true
        addView(
            body,
            ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        )
    }

    override fun setupViews() {
        super.setupViews()
        setNavTitle("")
        setupNavBar(true)
        view.addView(scroll, ConstraintLayout.LayoutParams(0, 0))
        view.addView(footer, ConstraintLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT))
        applyInsets()
        updateTheme()
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        scroll.setBackgroundColor(WColor.SecondaryBackground.color)
        render()
    }

    private fun applyInsets() {
        view.setConstraints {
            toTop(scroll)
            toCenterX(scroll)
            bottomToTop(scroll, footer)
            toCenterX(footer)
            toBottomPx(footer, 16.dp + (navigationController?.getSystemBars()?.bottom ?: 0))
        }
        scroll.setPadding(
            0,
            WNavigationBar.DEFAULT_HEIGHT.dp + (navigationController?.getSystemBars()?.top ?: 0),
            0,
            16.dp
        )
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        applyInsets()
    }

    override fun viewDidAppear() {
        super.viewDidAppear()
        clock = scope.launch {
            while (isActive) {
                val value = "${state?.livePhase}:${formatMfaRecoveryTime(state)}"
                if (value != clockValue) {
                    clockValue = value
                    render()
                }
                delay(1000)
            }
        }
        polling = scope.launch {
            while (isActive) {
                if (!isLoading) {
                    val previousState = state
                    val wasFetched = hasFetched
                    try {
                        state = WalletCore.call(ApiMethod.Mfa.FetchMfaRecoveryState(accountId))
                        state?.let { AccountStore.updateMfaRecovery(accountId, it) }
                    } catch (_: Exception) {
                        // Keep the last known state when refreshing fails.
                    }
                    hasFetched = true
                    if (!wasFetched || state != previousState) render()
                }
                delay(10_000)
            }
        }
    }

    override fun viewWillDisappear() {
        super.viewWillDisappear()
        polling?.cancel()
        clock?.cancel()
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun render() {
        clockValue = "${state?.livePhase}:${formatMfaRecoveryTime(state)}"
        val previousHeader = (body.getChildAt(0) as? HeaderAndActionsView)?.takeIf {
            it.tag == state?.livePhase
        }
        body.removeAllViews()
        footer.removeAllViews()
        if (!hasFetched) {
            body.addView(
                ProgressBar(context),
                LinearLayout.LayoutParams(32.dp, 32.dp).apply {
                    gravity = Gravity.CENTER_HORIZONTAL
                    topMargin = 80.dp
                }
            )
            return
        }
        val phase = state?.livePhase ?: "unknown"
        val isReady = phase == "readyToFinish"
        val title = when (phase) {
            "idle" -> "Remove 2FA"
            "inProgress" -> "Removal Started"
            "readyToFinish" -> "Ready to Finish"
            "cooldown" -> "Removal Stopped"
            "removed" -> "2FA Removed"
            else -> "State Unavailable"
        }
        val subtitle = when (phase) {
            "idle" -> "Your recovery phrase can remove Telegram confirmation. It takes 14 days."

            "readyToFinish" ->
                "The 14-day wait is over. Confirm once more and Telegram confirmation is gone."

            "cooldown" -> "Telegram confirmation stays on, and sending works again."

            "removed" -> "Your wallet works with the passcode and recovery phrase again."

            "inProgress" -> ""

            else -> "The 2FA service did not answer. Check your connection and try again."
        }
        val animation = when (phase) {
            "removed" -> R.raw.animation_thumb
            "inProgress", "unknown" -> R.raw.animation_wait
            else -> R.raw.animation_guard
        }
        body.addView(
            previousHeader ?: header(title, subtitle, animation).apply { tag = phase },
            LinearLayout.LayoutParams(-1, -2)
        )
        when (phase) {
            "idle" -> {
                block(
                    "The 14-day wait is fixed by the blockchain.",
                    Icons.drawable.ic_mfa_recovery_info
                )
                block(
                    "Sending is paused while you wait.",
                    Icons.drawable.ic_mfa_recovery_pause
                )
                block(
                    "Progress lives on the blockchain. Come back on any device.",
                    Icons.drawable.ic_mfa_recovery_chain
                )
                button("Start Removal", true) { confirm("start") }
            }

            "inProgress", "readyToFinish" -> {
                if (!isReady) {
                    val time = formatMfaRecoveryTime(state)
                    label(tr("%time% left").replace("%time%", time))
                    label(tr("Unlocks %date%").replace("%date%", date(state)))
                }
                val steps = LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(16.dp, 16.dp, 16.dp, 16.dp)
                    background = GradientDrawable().apply {
                        setColor(WColor.Background.color)
                        cornerRadius = 16.dp.toFloat()
                    }
                }
                step(steps, "Request sent", null, true, false, false)
                step(
                    steps,
                    "Funds stay locked for 14 days",
                    if (isReady) {
                        "The wait is over"
                    } else {
                        "Nothing is needed from you until the wait is over."
                    },
                    isReady,
                    !isReady,
                    false
                )
                step(
                    steps,
                    "Come back and confirm",
                    "Removal is not automatic - you finish it here",
                    false,
                    isReady,
                    true
                )
                body.addView(
                    steps,
                    LinearLayout.LayoutParams(-1, -2).apply {
                        setMargins(16.dp, 8.dp, 16.dp, 8.dp)
                    }
                )
                button("Finish Removal", true, isReady) { confirm("finish") }
                button("Stop Removal, Keep 2FA", false) { confirm("cancel") }
                if (!isReady) {
                    button("Back to Wallet", false) {
                        navigationController?.popToRoot()
                        window?.dismissToRoot()
                    }
                }
            }

            "cooldown", "removed" -> {
                if (phase == "cooldown") {
                    block(
                        tr(
                            "You can start the removal over on %date%."
                        ).replace("%date%", date(state))
                    )
                    block(
                        "Did not start this removal? Someone else has your recovery phrase - move your funds to a wallet with a new one.",
                        Icons.drawable.ic_mfa_recovery_chain
                    )
                    button("Done", true) { pop() }
                    button("Create a New Wallet", false) {
                        val host = window ?: return@button
                        val vc =
                            WalletContextManager.delegate?.get()?.getAddAccountVC(
                                AccountStore.accountById(accountId)?.network ?: return@button
                            ) as? WViewController
                                ?: return@button
                        val nav =
                            WNavigationController(
                                host,
                                WNavigationController.PresentationConfig.PreferredFullScreen
                            )
                        nav.setRoot(vc)
                        host.present(nav)
                    }
                } else {
                    block(
                        "Transfers, swaps and staking work as usual.",
                        Icons.drawable.ic_mfa_recovery_check
                    )
                    block(
                        "You can connect Telegram again at any time from Security settings.",
                        Icons.drawable.ic_mfa_recovery_telegram
                    )
                    button("Done", true) { pop() }
                }
            }

            else -> button("Try Again", true) {
                scope.launch {
                    try {
                        state = WalletCore.call(ApiMethod.Mfa.FetchMfaRecoveryState(accountId))
                        render()
                    } catch (e: Exception) {
                        showAlert(
                            null,
                            (e as? JSWebViewBridge.ApiError)?.parsed?.toLocalized
                                ?: e.localizedMessage
                                ?: e.toString()
                        )
                    }
                }
            }
        }
    }

    private fun step(
        container: LinearLayout,
        title: String,
        description: String?,
        done: Boolean,
        current: Boolean,
        last: Boolean
    ) {
        val row = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
        val rail = FrameLayout(context)
        if (!last) {
            rail.addView(
                View(context).apply {
                    setBackgroundColor(WColor.Separator.color)
                },
                FrameLayout.LayoutParams(2.dp, -1).apply {
                    leftMargin =
                        10.dp
                    topMargin = 24.dp
                }
            )
        }
        rail.addView(
            AppCompatImageView(context).apply {
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(if (done) WColor.Tint.color else WColor.Background.color)
                    if (!done) {
                        setStroke(
                            2.dp,
                            if (current) WColor.Tint.color else WColor.SecondaryText.color
                        )
                    }
                }
                if (done) {
                    setImageResource(Icons.drawable.ic_check)
                    setColorFilter(Color.WHITE)
                    setPadding(5.dp, 5.dp, 5.dp, 5.dp)
                }
            },
            FrameLayout.LayoutParams(22.dp, 22.dp)
        )
        row.addView(rail, LinearLayout.LayoutParams(22.dp, -1))
        row.addView(
            LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(14.dp, 0, 0, if (last) 0 else 20.dp)
                addView(
                    WLabel(context).apply {
                        text = tr(title)
                        setStyle(16f, WFont.Medium)
                        setTextColor(
                            if (current) WColor.PrimaryText.color else WColor.SecondaryText.color
                        )
                    }
                )
                description?.let {
                    addView(
                        WLabel(context).apply {
                            text = tr(it)
                            setStyle(13f)
                            setTextColor(WColor.SecondaryText.color)
                            setPadding(0, 2.dp, 0, 0)
                        }
                    )
                }
            },
            LinearLayout.LayoutParams(0, -2, 1f)
        )
        container.addView(row, LinearLayout.LayoutParams(-1, -2))
    }

    private fun header(title: String, subtitle: String, animation: Int) = HeaderAndActionsView(
        context,
        HeaderAndActionsView.Media.Animation(animation, true),
        mediaSize = 160.dp,
        title = tr(title),
        subtitle = tr(subtitle)
    )

    private fun block(text: String, icon: Int = Icons.drawable.ic_mfa_recovery_info) {
        body.addView(
            MfaBenefitView(context, icon, tr(text)),
            LinearLayout.LayoutParams(-1, -2).apply {
                setMargins(16.dp, 8.dp, 16.dp, 8.dp)
            }
        )
    }

    private fun label(text: String) {
        body.addView(
            WLabel(context).apply {
                this.text = text
                gravity = Gravity.CENTER
                setTextColor(WColor.SecondaryText.color)
            },
            LinearLayout.LayoutParams(-1, -2).apply { setMargins(16.dp, 4.dp, 16.dp, 4.dp) }
        )
    }

    private fun button(
        title: String,
        isPrimary: Boolean,
        enabled: Boolean = true,
        onClick: () -> Unit
    ) {
        footer.addView(
            WButton(
                context,
                when {
                    isPrimary -> WButton.Type.PRIMARY
                    title == "Back to Wallet" -> WButton.Type.SECONDARY
                    else -> WButton.Type.Secondary(WColor.Separator, WColor.PrimaryText)
                }
            ).apply {
                text = tr(title)
                isEnabled = enabled && !isLoading
                isLoading = this@MfaRecoveryVC.isLoading && isPrimary
                setOnClickListener { onClick() }
            },
            LinearLayout.LayoutParams(-1, 50.dp).apply { topMargin = 10.dp }
        )
    }

    private fun confirm(action: String) {
        if (isLoading ||
            AccountStore.accountById(accountId)?.accountType != MAccount.AccountType.MNEMONIC
        ) {
            return
        }
        val title = when (action) {
            "finish" -> "Finish Removal"
            "cancel" -> "Stop Removal"
            else -> "Start Removal"
        }
        val subtitle = when (action) {
            "finish" -> "Continuing unlinks your Telegram account and ends the second factor."

            "cancel" ->
                "Continuing stops the countdown. Starting over becomes available in 24 hours."

            else -> "Continuing starts the 14-day wait."
        }
        fun submit(password: String, confirmation: PasscodeConfirmVC?) {
            scope.launch {
                isLoading = true
                render()
                try {
                    state =
                        if (action ==
                            "cancel"
                        ) {
                            WalletCore.call(
                                ApiMethod.Mfa.CancelMfaRecovery(accountId, password)
                            )
                        } else {
                            WalletCore.call(
                                ApiMethod.Mfa.StartOrFinishMfaRecovery(
                                    accountId,
                                    password,
                                    action == "finish"
                                )
                            )
                        }
                    state?.let { AccountStore.updateMfaRecovery(accountId, it) }
                    confirmation?.pop()
                } catch (e: Exception) {
                    confirmation?.pop()
                    showAlert(
                        null,
                        (e as? JSWebViewBridge.ApiError)?.parsed?.toLocalized ?: e.localizedMessage
                            ?: e.toString()
                    )
                } finally {
                    isLoading = false
                    render()
                }
            }
        }
        ProtectedActionAuth.confirm(
            onConfirmed = { submit(it, null) },
            onPasscodeRequired = {
                lateinit var confirmation: PasscodeConfirmVC
                confirmation = PasscodeConfirmVC(
                    context,
                    PasscodeViewState.CustomHeader(
                        header(title, subtitle, R.raw.animation_guard),
                        navbarTitle = tr(title),
                        showNavbarTitle = false
                    ),
                    task = { submit(it, confirmation) }
                )
                push(confirmation)
            }
        )
    }

    private fun tr(key: String) = LocaleController.getString(key)
    private fun date(state: MfaRecoveryState?) = DateFormat.getDateTimeInstance(
        DateFormat.MEDIUM,
        DateFormat.SHORT
    ).format(Date((state?.blockedUntil ?: 0) * 1000))
}

fun buildMfaRecoveryWarning(state: MfaRecoveryState): ApiPromotion {
    val ready = state.livePhase == "readyToFinish"
    val title = if (state.isStartedHere) {
        if (ready) "2FA Removal Almost Ready" else "2FA Removal in Progress"
    } else {
        "Someone started removing your 2FA"
    }
    val description = if (state.isStartedHere) {
        if (ready) {
            "The 14-day wait is over - finish it to unlink Telegram."
        } else {
            "Completes %date%. Nothing is needed from you until then."
        }
    } else {
        if (ready) {
            "The wait is over and it can be finished at any moment. If this was not you, stop it now and move your funds to a new wallet."
        } else {
            "Completes %date%. If this was not you, your recovery phrase is compromised - stop it now and move your funds to a new wallet."
        }
    }
    val date = DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(state.blockedUntil * 1000))
    return ApiPromotion(
        id = "mfa-recovery",
        kind = "infoBanner",
        infoBanner = ApiPromotion.InfoBanner(
            title = LocaleController.getString(title),
            description = LocaleController.getString(description).replace("%date%", date),
            actionButton = ApiPromotion.InfoBanner.ActionButton(
                LocaleController.getString(
                    if (state.isStartedHere &&
                        ready
                    ) {
                        "Finish Removal"
                    } else {
                        "More Info"
                    }
                ),
                "mfaRecovery"
            ),
            isCritical = true
        )
    )
}

fun formatMfaRecoveryTime(state: MfaRecoveryState?, maxUnits: Int = 2): String {
    val deadline = (state?.blockedUntil ?: 0) + MFA_RECOVERY_CLOCK_SKEW_SECONDS
    val seconds = (deadline - System.currentTimeMillis() / 1000).coerceAtLeast(0)
    val time = listOf(
        seconds / 86400 to "day",
        seconds % 86400 / 3600 to "hour",
        seconds % 3600 / 60 to "minute"
    )
        .filter { it.first > 0 }.take(maxUnits)
        .joinToString(" ") { LocaleController.getPlural(it.first.toInt(), it.second) }
    return time.ifEmpty { LocaleController.getString("Less than a minute") }
}
