package io.mywallet.app_air.uisettings.viewControllers.quantumProtection

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.os.Build
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.animation.AccelerateInterpolator
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Toast
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.view.children
import androidx.core.view.doOnPreDraw
import io.mywallet.app_air.icons.R as Icons
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.quantumProtectionArticleUrl
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.helpers.ClipboardHelpers
import io.mywallet.app_air.uicomponents.helpers.HapticType
import io.mywallet.app_air.uicomponents.helpers.Haptics
import io.mywallet.app_air.uicomponents.quantumOrb.QuantumOrbStage
import io.mywallet.app_air.uicomponents.quantumOrb.WQuantumOrbView
import io.mywallet.app_air.uicomponents.viewControllers.MfaActionConfirmVC
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WScrollView
import io.mywallet.app_air.uiinappbrowser.InAppBrowserVC
import io.mywallet.app_air.uipasscode.ProtectedActionAuth
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeConfirmVC
import io.mywallet.app_air.uipasscode.viewControllers.passcodeConfirm.PasscodeViewState
import io.mywallet.app_air.uisettings.R
import io.mywallet.app_air.walletbasecontext.WBaseStorage
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.WDateFormatter
import io.mywallet.app_air.walletbasecontext.utils.formatDateAndTime
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.TON_CHAIN
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.helpers.ExplorerHelpers
import io.mywallet.app_air.walletcore.models.InAppBrowserConfig
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiSubmitTransferResult
import io.mywallet.app_air.walletcore.moshi.ApiTransferPayload
import io.mywallet.app_air.walletcore.moshi.MApiAnyDisplayError
import io.mywallet.app_air.walletcore.moshi.MApiCheckTransactionDraftResult
import io.mywallet.app_air.walletcore.moshi.MApiSubmitTransferOptions
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.AuthStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import java.math.BigInteger
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

private val SELF_TRANSFER_AMOUNT = BigInteger.valueOf(1_000_000)
private const val TON_DECIMALS = 9
private const val FAST_POLL_INTERVAL_MS = 3_000L
private const val SLOW_POLL_INTERVAL_MS = 15_000L
private const val FAST_POLL_PERIOD_MS = 60_000L

// A record usually lands within seconds, so the screen holds the user until it does or this long has passed
private const val DELAYED_AFTER_MS = 15_000L
private const val MFA_REFRESH_TIMEOUT_MS = 5_000L
private const val HERO_TOP = 8
private const val HERO_HEIGHT = 152
private const val HERO_SPACING = 20
private const val ORB_CENTER_Y = HERO_TOP + HERO_HEIGHT / 2
private const val ORB_CANVAS_HEIGHT = 330
private const val ORB_FADE_TOP = 36
private const val ORB_FADE_BOTTOM = 150
private const val BADGE_SIZE = 34
private const val NAV_BAR_FADE_DISTANCE = 20
private const val HASH_HEAD_LENGTH = 6
private const val HASH_TAIL_LENGTH = 5

// Below this a pinned button leaves the scroll no room past the orb, so the button ends the content
private const val PINNED_FOOTER_MIN_HEIGHT = 500

private val REQUIRED_BALANCE_STEP = BigInteger.valueOf(100_000)
private const val BADGE_OFFSET_X = 34
private const val BADGE_OFFSET_Y = 31

// A stage that replaces another on the open screen: its texts and card leave, and the new ones come one by one
private const val STAGE_EXIT_MS = 180L
private const val STAGE_ENTER_MS = 380L
private const val STAGE_ENTER_STEP_MS = 50L
private const val STAGE_EXIT_SHIFT = 6
private const val STAGE_ENTER_SHIFT = 10

// The list of steps gets this long to show its last steps done before the ready screen replaces it
private const val STEPS_FINISH_MS = 550L
private const val BADGE_IN_MS = 360L

// The transfer may have left before any of these, so the attempt waits for the record instead of failing
private val INDETERMINATE_SUBMIT_ERRORS = setOf(
    MBridgeError.Type.UNSUCCESSFUL_TRANSFER,
    MBridgeError.Type.BRIDGE_INTERRUPTED,
    MBridgeError.Type.PARSE_ERROR,
    MBridgeError.Type.UNEXPECTED_ERROR,
    MBridgeError.Type.UNKNOWN
)

private enum class Stage {
    BEFORE,
    SENDING,
    DELAYED,
    READY,
    FAILED;

    val hasSteps: Boolean
        get() = this == SENDING || this == DELAYED
}

/** The chain could not be asked whether the record is there already */
private class ReserveKeyLookupException(cause: Exception) : Exception(cause)

// The account id came to name another wallet than the confirmed one, after a removal and an import
private class ReserveKeyWalletChangedException : Exception()

internal data class ReserveKeyFailure(val reason: String, val canRetry: Boolean = true)

internal fun reserveKeyLookupFailure(
    code: String?,
    isLookup: Boolean,
    translate: (String) -> String
): ReserveKeyFailure? = when {
    code == "ReserveKeyUnsupportedVersion" ->
        ReserveKeyFailure(translate("\$qp_unsupported_version"), canRetry = false)

    code == "ReserveKeyMismatch" -> ReserveKeyFailure(translate("\$qp_mismatch"))

    isLookup || code == "ReserveKeyLookupFailed" ->
        ReserveKeyFailure(
            translate("Please make sure your internet connection is working and try again.")
        )

    else -> null
}

@SuppressLint("ViewConstructor")
class QuantumProtectionVC(context: Context, private val accountId: String) :
    WViewController(context),
    WalletCore.EventObserver {
    @Suppress("PropertyName")
    override val TAG = "QuantumProtection"
    private val scope = CoroutineScope(Dispatchers.Main + SupervisorJob())
    private var polling: Job? = null
    private var delayedRender: Job? = null
    private var estimate: MApiCheckTransactionDraftResult? = null
    private var shouldPrepareAfterEstimate = false
    private var hasNoFunds = false
    private var noFundsDraft: MApiCheckTransactionDraftResult? = null
    private var hasEstimateFailed = false
    private var isEstimating = false
    private var shouldReestimate = false
    private var estimatedTonBalance: BigInteger? = null
    private val tonBalance: BigInteger?
        get() = BalanceStore.getBalances(accountId)?.get(TONCOIN_TOKEN_ID)
    private var isPublishing = false
    private var isHeld = false
    private var heldUntil: Long? = null
    private var hasCreatedKeys = false
    private var isOpeningHistory = false
    private var isFresh = false
    private var renderedStatus: WGlobalStorage.ReserveKeyStatus? = null
    private var hasLookupFailed = false
    private var wasAlreadyPublished = false
    private var notice: ReserveKeyFailure? = null
    private var renderedState: String? = null
    private var shownStage: Stage? = null
    private var stageChange: Job? = null
    private var titleLabel: WLabel? = null
    private var leadLabel: WLabel? = null
    private var stepsCard: View? = null
    private var stepsView: QuantumProtectionStepsView? = null

    private val orb = WQuantumOrbView(context).apply {
        orbCenterY = ORB_CENTER_Y.dp
        setEdgeFade(ORB_FADE_TOP.dp, ORB_FADE_BOTTOM.dp)
    }
    private val badge = QuantumOrbBadgeView(context).apply {
        translationX = BADGE_OFFSET_X.dp.toFloat()
    }
    private val body = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }

    // The lattice runs on behind the title, so the orb lies under the body
    private val content = FrameLayout(context).apply {
        // The orb overhangs the side paddings, so its lattice runs under the side panel and side bars
        clipToPadding = false
        addView(orb, FrameLayout.LayoutParams(-1, ORB_CANVAS_HEIGHT.dp))
        addView(body, FrameLayout.LayoutParams(-1, -2))
        addView(
            badge,
            FrameLayout.LayoutParams(
                BADGE_SIZE.dp,
                BADGE_SIZE.dp,
                Gravity.TOP or Gravity.CENTER_HORIZONTAL
            ).apply { topMargin = (ORB_CENTER_Y + BADGE_OFFSET_Y - BADGE_SIZE / 2).dp }
        )
    }
    private val footer = LinearLayout(context).apply {
        id = View.generateViewId()
        orientation = LinearLayout.VERTICAL
    }
    private val scrollContent = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        addView(content, LinearLayout.LayoutParams(-1, -2))
    }
    private val scroll = WScrollView(WeakReference(this)).apply {
        addView(scrollContent, ViewGroup.LayoutParams(-1, -2))
    }

    private val status: WGlobalStorage.ReserveKeyStatus
        get() = WGlobalStorage.getReserveKeyStatus(accountId)

    private val isDelayed: Boolean
        get() {
            val submittedAt = WGlobalStorage.getReserveKeySubmittedAt(accountId) ?: return false
            return hasLookupFailed ||
                System.currentTimeMillis() - submittedAt >= DELAYED_AFTER_MS
        }

    // The submission is marked before the transfer leaves, so an attempt in flight can already read as pending
    private val stage: Stage
        get() = when (status) {
            WGlobalStorage.ReserveKeyStatus.READY -> Stage.READY

            WGlobalStorage.ReserveKeyStatus.PENDING ->
                if (isDelayed && isSent) Stage.DELAYED else Stage.SENDING

            WGlobalStorage.ReserveKeyStatus.NOT_PREPARED -> when {
                isPublishing -> Stage.SENDING
                notice != null -> Stage.FAILED
                else -> Stage.BEFORE
            }
        }

    private val currentState: String
        get() = "$status:$stage:$isDelayed:$isSent:$isHoldOver"

    // The hold counts from the first mark, which a later mark of the same transfer does not move
    private val isHoldOver: Boolean
        get() = heldUntil?.let { System.currentTimeMillis() >= it } == true

    // A pending record's transfer can still be in the SDK, as when this screen is opened again
    private val isSent: Boolean
        get() {
            if (isPublishing) return false
            val bodyHash =
                WGlobalStorage.getReserveKeyRegistration(accountId)?.optString("bodyHash")
            return bodyHash.isNullOrEmpty() || !isReserveKeyTransferPending(bodyHash)
        }

    private val isMfaProtected: Boolean
        get() = AccountStore.accountById(accountId)?.byChain?.get(TON_CHAIN)?.mfa != null

    private val accountName: String?
        get() = AccountStore.accountById(accountId)?.name?.takeIf { it.isNotBlank() }

    // The fee the passcode confirms, rounded as the screen shows the fee
    private val confirmationSubtitle: String
        get() = estimate?.let(::realFeeText)?.let { "${tr("Fee")}: $it" } ?: tr("Quantum Readiness")

    // The transfer check needs the full fee on top of the amount the wallet sends to itself
    private val neededBalanceText: String?
        get() {
            val fee = noFundsDraft?.fullNativeFee?.takeIf { notice == null } ?: return null
            // Rounded up, so a top-up by the shown amount always passes the check
            val steps = (SELF_TRANSFER_AMOUNT + fee + REQUIRED_BALANCE_STEP - BigInteger.ONE) /
                REQUIRED_BALANCE_STEP
            return formatGram(steps * REQUIRED_BALANCE_STEP)
        }

    // A change under another screen has no one to watch it, and a user who turned animations off gets none
    private val canPlayStageChange: Boolean
        get() = !isDisappeared && WGlobalStorage.getAreAnimationsActive() &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || ValueAnimator.areAnimatorsEnabled())

    private val isActiveAccount: Boolean
        get() = AccountStore.activeAccountId == accountId

    // 2FA removal or an extension that disables the signature can appear while this screen is open
    private val canPublish: Boolean
        get() = AccountStore.accountById(accountId)?.supportsReserveKeys == true

    // The orb's lattice runs up under the navigation bar, which gets a background only over scrolled content
    override val shouldDisplayTopBar = false

    // Only this screen shows how an attempt ends, so it is held until the record lands or is late
    override val isSwipeBackAllowed: Boolean
        get() = !isHeld

    override fun onBackPressed(): Boolean = !isHeld && super.onBackPressed()

    override fun setupViews() {
        super.setupViews()
        setNavTitle(tr("Quantum Readiness"))
        accountName?.let(::setNavSubtitle)
        setupNavBar(true)
        // Opened from the Home banner, the screen is the root of its own stack and has no back arrow
        if (navigationController?.viewControllers?.size == 1) {
            navigationBar?.addCloseButton {
                if (!isHeld) navigationController?.window?.dismissLastNav()
            }
        }
        view.addView(scroll, ConstraintLayout.LayoutParams(0, 0))
        view.addView(footer, ConstraintLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT))
        scroll.setOnScrollChangeListener { _, _, _, _, _ -> updateNavBarBackground() }
        orb.onSphereMove = { x, y ->
            badge.translationX = (BADGE_OFFSET_X.dp + x).toFloat()
            badge.translationY = y.toFloat()
        }
        applyInsets()
        updateTheme()
        WalletCore.registerObserver(this)
    }

    // A top-up that lands while the screen is open makes the wallet able to pay for the record
    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.BalanceChanged, WalletEvent.NotActiveAccountBalanceChanged -> {
                // Only the TON of this wallet pays for the record
                if (tonBalance == estimatedTonBalance) return
                // An estimate in flight may have read the balance before the top-up
                if (isEstimating) {
                    shouldReestimate = true
                } else if (hasNoFunds) {
                    loadEstimate()
                }
            }

            // Home may find the record while this screen is covered, and its polling stopped
            is WalletEvent.ByChainUpdated -> {
                if (walletEvent.accountId == accountId) renderIfChanged()
            }

            else -> {}
        }
    }

    private fun updateNavBarBackground() {
        val alpha = (scroll.scrollY / NAV_BAR_FADE_DISTANCE.dp.toFloat()).coerceIn(0f, 1f)
        navigationBar?.setBackgroundColor(
            WColor.SecondaryBackground.color.colorWithAlpha((alpha * 255).toInt())
        )
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        scroll.setBackgroundColor(WColor.SecondaryBackground.color)
        orb.isDark = ThemeManager.isDark
        updateNavBarBackground()
        render(isThemeChange = true)
    }

    private fun applyInsets() {
        val bars = navigationController?.getSystemBars()
        val start = additionalTabletPadding + systemBarStartInset
        val end = systemBarEndInset
        val window = window
        val viewHeight = view.height.takeIf { it > 0 }
            ?: navigationController?.height?.takeIf { it > 0 }
            ?: when {
                window == null -> 0
                isInCenteredWindow -> window.centeredWindowHeight
                else -> window.windowView.height
            }
        val isFooterPinned = viewHeight >= PINNED_FOOTER_MIN_HEIGHT.dp
        placeFooter(isFooterPinned)
        view.setConstraints {
            toTop(scroll)
            toCenterX(scroll)
            if (isFooterPinned) {
                bottomToTop(scroll, footer)
                toCenterX(footer)
                toBottom(footer)
            } else {
                toBottom(scroll)
            }
        }
        // The orb canvas starts at the top of the screen, so its lattice runs on under the navigation bar
        val top = WNavigationBar.DEFAULT_HEIGHT.dp + (bars?.top ?: 0)
        scroll.setPadding(0, 0, 0, if (isFooterPinned) 16.dp else 0)
        content.setPaddingLocalized(start, 0, end, 0)
        footer.setPaddingLocalized(16.dp + start, 8.dp, 16.dp + end, 16.dp + (bars?.bottom ?: 0))
        orb.orbCenterY = top + ORB_CENTER_Y.dp
        val overhang = maxOf(start, end)
        orb.layoutParams = (orb.layoutParams as FrameLayout.LayoutParams).apply {
            height = top + ORB_CANVAS_HEIGHT.dp
            marginStart = -overhang
            marginEnd = -overhang
        }
        body.setPadding(0, top + (HERO_TOP + HERO_HEIGHT + HERO_SPACING).dp, 0, 0)
        badge.layoutParams = (badge.layoutParams as FrameLayout.LayoutParams).apply {
            topMargin = top + (ORB_CENTER_Y + BADGE_OFFSET_Y - BADGE_SIZE / 2).dp
        }
    }

    private fun placeFooter(isPinned: Boolean) {
        val parent = footer.parent as? ViewGroup ?: return
        val target: ViewGroup = if (isPinned) view else scrollContent
        if (parent === target) return
        parent.removeView(footer)
        if (isPinned) {
            view.addView(
                footer,
                view.indexOfChild(scroll) + 1,
                ConstraintLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT)
            )
        } else {
            scrollContent.addView(
                footer,
                LinearLayout.LayoutParams(-1, -2).apply { topMargin = 16.dp }
            )
        }
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        applyInsets()
    }

    // Runs inside the layout pass, and an inset update on rotation can still see the old height
    override fun onSizeChanged(w: Int, h: Int, oldW: Int, oldH: Int) {
        super.onSizeChanged(w, h, oldW, oldH)
        if (h != oldH) view.post { if (!isDestroyed) applyInsets() }
    }

    // Runs on every return to the screen, a dismissed overlay included, which `viewDidAppear` skips
    override fun viewDidEnterForeground() {
        super.viewDidEnterForeground()
        renderIfChanged()
        if (status == WGlobalStorage.ReserveKeyStatus.PENDING) startPolling() else loadEstimate()
    }

    override fun viewWillDisappear() {
        polling?.cancel()
        delayedRender?.cancel()
        super.viewWillDisappear()
    }

    override fun onDestroy() {
        WalletCore.unregisterObserver(this)
        scope.cancel()
        super.onDestroy()
    }

    private fun render(isThemeChange: Boolean = false) {
        if (isDestroyed) return
        val status = status
        // A request on the second device can still be approved later, so nothing is said about its fee
        if (takeReserveKeyExpiry(accountId) &&
            !isMfaProtected
        ) {
            notice = ReserveKeyFailure(tr("\$qp_expired"))
        }
        if (status == WGlobalStorage.ReserveKeyStatus.READY && renderedStatus != null &&
            renderedStatus != status
        ) {
            isFresh = true
        }
        renderedStatus = status
        renderedState = currentState
        val stage = stage
        // The hold has its own clock, as a marked transfer can still hang on the network
        val hasLeftSending = !isPublishing && stage != Stage.SENDING
        if (isHeld && (isHoldOver || hasLookupFailed || hasLeftSending)) {
            isHeld = false
            navigationBar?.fadeInActions()
        }
        orb.stage = when (stage) {
            Stage.READY -> QuantumOrbStage.READY
            Stage.FAILED -> QuantumOrbStage.FAILED
            Stage.SENDING, Stage.DELAYED -> QuantumOrbStage.SENDING
            Stage.BEFORE -> QuantumOrbStage.BEFORE
        }
        val shown = shownStage
        val canPlay = canPlayStageChange
        badge.show(
            when (stage) {
                Stage.READY -> QuantumOrbBadgeView.Mark.CHECK
                Stage.FAILED -> QuantumOrbBadgeView.Mark.EXCLAMATION
                else -> null
            },
            isAnimated = shown != null && canPlay
        )
        when {
            isThemeChange || shown == null || !canPlay -> build(stage)

            // The change in flight ends in the stage of that moment
            stageChange?.isActive == true -> Unit

            shown != stage -> changeStage(shown, stage)

            stepsView != null -> stepsView?.update(steps())

            else -> build(stage)
        }
    }

    private fun build(stage: Stage) {
        stageChange?.cancel()
        stageChange = null
        body.removeAllViews()
        footer.removeAllViews()
        titleLabel = null
        leadLabel = null
        stepsCard = null
        stepsView = null
        val blocks = QuantumProtectionBlocks(context)
        when (stage) {
            Stage.READY -> renderReady(blocks)
            Stage.SENDING, Stage.DELAYED -> renderSteps(blocks, stage)
            Stage.BEFORE, Stage.FAILED -> renderNotPrepared(blocks)
        }
        shownStage = stage
    }

    private fun changeStage(from: Stage, to: Stage) {
        // The slow notice only rewords the screen, so the card with the steps stays where it is
        val isRewording = from.hasSteps && to.hasSteps
        stageChange = scope.launch {
            if (isRewording) {
                stepsView?.update(steps())
            } else if (from.hasSteps && to == Stage.READY) {
                stepsView?.update(finishedSteps())
                delay(STEPS_FINISH_MS)
            }
            val leaving = if (isRewording) {
                listOfNotNull(titleLabel, leadLabel)
            } else {
                (body.children + footer.children).toList()
            }
            leaving.forEach {
                it.animate().alpha(0f).translationY(-STAGE_EXIT_SHIFT.dp.toFloat())
                    .setStartDelay(0)
                    .setDuration(STAGE_EXIT_MS)
                    .setInterpolator(AccelerateInterpolator())
            }
            delay(STAGE_EXIT_MS)
            stageChange = null
            val stage = stage
            if (isRewording && stage.hasSteps && reword(stage)) return@launch
            build(stage)
            enter((body.children + footer.children).toList())
        }
    }

    private fun reword(stage: Stage): Boolean {
        val title = titleLabel ?: return false
        val lead = leadLabel ?: return false
        val card = stepsCard ?: return false
        val (titleKey, leadKey) = stepsHero(stage)
        val cardTop = card.top
        title.text = tr(titleKey)
        lead.text = tr(leadKey)
        shownStage = stage
        stepsView?.update(steps())
        enter(listOf(title, lead))
        // The new text may take other lines, so the card travels to its place under it
        card.doOnPreDraw {
            val shift = cardTop - card.top
            if (shift == 0) return@doOnPreDraw
            card.translationY = shift.toFloat()
            card.animate().translationY(0f)
                .setStartDelay(0)
                .setDuration(STAGE_ENTER_MS)
                .setInterpolator(DecelerateInterpolator(2f))
        }
        return true
    }

    private fun enter(views: List<View>) {
        views.forEachIndexed { index, view ->
            view.alpha = 0f
            view.translationY = STAGE_ENTER_SHIFT.dp.toFloat()
            view.animate().alpha(1f).translationY(0f)
                .setStartDelay(index * STAGE_ENTER_STEP_MS)
                .setDuration(STAGE_ENTER_MS)
                .setInterpolator(DecelerateInterpolator(2f))
        }
    }

    private fun renderReady(blocks: QuantumProtectionBlocks) {
        hero(blocks, "\$qp_ready_title", tr("\$qp_ready_nothing"))
        val registration = WGlobalStorage.getReserveKeyRegistration(accountId)
        val bodyHash = registration?.optString("bodyHash").orEmpty()
        val rows = mutableListOf<View>()
        val submittedAt = registration?.optLong("submittedAt") ?: 0L
        if (submittedAt > 0) {
            val isDayBeforeMonth = WDateFormatter.isDayBeforeMonth(WBaseStorage.getActiveLanguage())
            val format = if (isDayBeforeMonth) "d MMM yyyy" else "MMM d, yyyy"
            rows += blocks.detailRow(tr("\$qp_added"), Date(submittedAt).formatDateAndTime(format))
        }
        if (bodyHash.isNotEmpty()) {
            rows += blocks.copyRow(tr("\$qp_record_hash"), shortened(bodyHash)) {
                copyHash(bodyHash)
            }.apply { id = R.id.quantum_protection_record_hash }
        }
        if (isActiveAccount) {
            rows += blocks.linkRow(tr("\$qp_history"), Icons.drawable.ic_arrow_right_16_24) {
                showInHistory()
            }
        }
        rows += blocks.linkRow(tr("View on Explorer"), Icons.drawable.ic_act_sent) {
            openExplorer()
        }
        body.addView(blocks.card(*rows.toTypedArray()))
        if (wasAlreadyPublished) body.addView(blocks.cardFootnote(tr("\$qp_already")))
        body.addView(blocks.notes(::openBlog))
        if (isFresh) {
            button("Done", id = R.id.quantum_protection_done) { navigationController?.pop() }
        }
    }

    private fun renderSteps(blocks: QuantumProtectionBlocks, stage: Stage) {
        val (titleKey, leadKey) = stepsHero(stage)
        hero(blocks, titleKey, tr(leadKey))
        stepsView = blocks.steps(steps())
        stepsCard = blocks.card(stepsView ?: return).also(body::addView)
    }

    private fun stepsHero(stage: Stage) = if (stage == Stage.DELAYED) {
        "\$qp_slow_title" to "\$qp_slow_text"
    } else {
        "\$qp_adding" to "\$qp_fact_same"
    }

    // Outside an attempt in flight these steps show a pending record
    private fun steps(): List<Pair<String, StepState>> {
        val areKeysCreated = hasCreatedKeys || !isPublishing
        return listOf(
            if (areKeysCreated) {
                "\$qp_step_keys" to StepState.DONE
            } else {
                "\$qp_step_keys_creating" to StepState.ACTIVE
            },
            (if (isSent) "\$qp_step_sent" else "\$qp_step_sending") to when {
                isSent -> StepState.DONE
                areKeysCreated -> StepState.ACTIVE
                else -> StepState.WAITING
            },
            "\$qp_step_confirming" to if (isSent) StepState.ACTIVE else StepState.WAITING,
            "\$qp_ready_title" to StepState.WAITING
        )
    }

    private fun finishedSteps() = listOf(
        "\$qp_step_keys",
        "\$qp_step_sent",
        "\$qp_step_confirming",
        "\$qp_ready_title"
    ).map { it to StepState.DONE }

    private fun renderNotPrepared(blocks: QuantumProtectionBlocks) {
        val failure = notice
        if (failure?.canRetry == false) {
            hero(blocks, "\$qp_failed_title", lead = failure.reason)
            body.addView(blocks.notes(::openBlog))
            button("Close", id = R.id.quantum_protection_done) {
                val nav = navigationController ?: return@button
                if (nav.viewControllers.size == 1) nav.window?.dismissLastNav() else nav.pop()
            }
            return
        }
        if (failure == null) {
            hero(blocks, "\$qp_not_ready_title", tr("\$qp_lead"))
            body.addView(blocks.card(blocks.facts(), feeRow(blocks)))
        } else {
            hero(blocks, "\$qp_failed_title", tr("\$qp_failed_text"))
            body.addView(
                blocks.card(
                    blocks.detailRow(
                        tr("\$qp_reason"),
                        failure.reason,
                        WColor.Error,
                        valueId = R.id.quantum_protection_reason
                    ),
                    feeRow(blocks)
                )
            )
        }
        body.addView(blocks.notes(::openBlog))
        // An empty wallet cannot pay any fee, so the button does not wait for the estimate to say so
        val shouldAddFunds = hasNoFunds || (estimate == null && tonBalance?.signum() == 0)
        val title = when {
            shouldAddFunds -> "Add Funds"
            failure != null || (hasEstimateFailed && !isEstimating) -> "Try Again"
            else -> "Prepare Wallet"
        }
        button(title) {
            if (shouldAddFunds) addFunds() else prepare()
        }
    }

    private fun hero(blocks: QuantumProtectionBlocks, titleKey: String, lead: String) {
        titleLabel =
            blocks.title(tr(titleKey)).apply {
                id = R.id.quantum_protection_title
            }.also(body::addView)
        leadLabel = blocks.lead(lead).also(body::addView)
    }

    private fun feeRow(blocks: QuantumProtectionBlocks): View {
        val needed = neededBalanceText
        val fee = (estimate ?: noFundsDraft)?.let(::realFeeText)
        val isUnknown = needed == null && fee == null
        return blocks.detailRow(
            label = tr(if (needed == null) "Network Fee" else "\$qp_needed_balance"),
            value = needed ?: fee?.let { "≈ $it" } ?: "—",
            isBusy = isUnknown && isEstimating,
            note = tr("\$qp_no_funds").takeIf { isUnknown && hasNoFunds && notice == null },
            valueId = R.id.quantum_protection_fee
        )
    }

    private fun realFeeText(draft: MApiCheckTransactionDraftResult): String? {
        val token = TokenStore.getToken(TONCOIN_TOKEN_ID)
        val explained = draft.explainedFee?.realFee
        return token?.let { explained?.toString(it, appendNonNative = false) }
            ?.takeIf { it.isNotEmpty() }
            ?: draft.realNativeFee?.let(::formatGram)
    }

    private fun renderIfChanged() {
        if (currentState != renderedState) render()
    }

    /** A load that gets no answer keeps the last one, so a failed refresh never takes a usable estimate away */
    private fun loadEstimate(shouldReportFailure: Boolean = false, shouldPrepare: Boolean = false) {
        if (isPublishing || isEstimating || notice?.canRetry == false ||
            status != WGlobalStorage.ReserveKeyStatus.NOT_PREPARED
        ) {
            return
        }
        val readTonBalance = tonBalance
        // Set before the launch, which runs later, so a second call in the meantime does not start another estimate
        isEstimating = true
        render()
        scope.launch {
            try {
                val draft = WalletCore.call(ApiMethod.ReserveKeys.CheckRegistrationDraft(accountId))
                val error = draft.error
                if (error == null || error == MApiAnyDisplayError.INSUFFICIENT_BALANCE) {
                    applyEstimate(draft, isShortOfFunds = error != null, readTonBalance)
                } else {
                    markEstimateFailed(readTonBalance)
                    if (shouldReportFailure) {
                        showAlert(
                            tr("Error"),
                            error.toErrorDialogMessage
                                ?: MBridgeError.Type.UNEXPECTED_ERROR.toLocalized
                        )
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val apiError = e as? JSWebViewBridge.ApiError
                if (apiError?.parsed?.type == MBridgeError.Type.INSUFFICIENT_BALANCE) {
                    applyEstimate(
                        apiError.parsedResult as? MApiCheckTransactionDraftResult,
                        isShortOfFunds = true,
                        readTonBalance
                    )
                } else {
                    markEstimateFailed(readTonBalance)
                    if (shouldReportFailure) showFailure(e)
                }
            } finally {
                isEstimating = false
                render()
            }
            val shouldGoOn = shouldPrepare || shouldPrepareAfterEstimate
            shouldPrepareAfterEstimate = false
            if (shouldGoOn && estimate != null && !isDisappeared) prepare()
            if (shouldReestimate) {
                shouldReestimate = false
                if (hasNoFunds) loadEstimate()
            }
        }
    }

    private fun applyEstimate(
        draft: MApiCheckTransactionDraftResult?,
        isShortOfFunds: Boolean,
        readTonBalance: BigInteger?
    ) {
        estimate = draft.takeIf { !isShortOfFunds }
        hasNoFunds = isShortOfFunds
        noFundsDraft = draft.takeIf { isShortOfFunds }
        hasEstimateFailed = false
        estimatedTonBalance = readTonBalance
    }

    private fun markEstimateFailed(readTonBalance: BigInteger?) {
        // A shortfall measured on an older balance no longer holds, so the screen offers to try again
        if (hasNoFunds && readTonBalance != estimatedTonBalance) hasNoFunds = false
        hasEstimateFailed = estimate == null && !hasNoFunds
    }

    private fun prepare() {
        if (isPublishing || hasNoFunds || notice?.canRetry == false) return
        if (!canPublish) return
        val draft = estimate
        if (draft == null) {
            // The same tap goes on to the passcode once the estimate has arrived
            if (isEstimating) {
                shouldPrepareAfterEstimate = true
                return
            }
            loadEstimate(shouldReportFailure = true, shouldPrepare = true)
            return
        }
        authorize { enclaveToken, confirmation -> startAttempt(draft, enclaveToken, confirmation) }
    }

    private fun startAttempt(
        draft: MApiCheckTransactionDraftResult,
        enclaveToken: String,
        confirmation: PasscodeConfirmVC?
    ) {
        notice = null
        hasCreatedKeys = false
        hasLookupFailed = false
        isPublishing = true
        isHeld = true
        heldUntil = null
        navigationBar?.fadeOutActions()
        render()
        // The attempt plays out on this screen, so the passcode screen leaves as soon as it has the token
        confirmation?.pop()
        val confirmedAddress =
            AccountStore.accountById(accountId)?.addressByChain?.get(MBlockchain.ton.name)
        scope.launch {
            var isSubmitCalled = false
            try {
                publish(draft, enclaveToken, confirmedAddress) { isSubmitCalled = true }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                notice = failureReason(e)
            } finally {
                // A called submit counts its read as spent, as the swap does: the session also budgets the account upgrade
                if (!isSubmitCalled) AuthStore.releaseAuthUsages(enclaveToken, 1)
                isPublishing = false
                render()
                // A transfer with an unknown outcome stays pending, and only polling moves the held screen on
                if (status == WGlobalStorage.ReserveKeyStatus.PENDING &&
                    !isDisappeared
                ) {
                    startPolling()
                }
            }
        }
    }

    private suspend fun publish(
        draft: MApiCheckTransactionDraftResult,
        enclaveToken: String,
        confirmedAddress: String?,
        onSubmit: () -> Unit
    ) {
        // The SDK signs by the stored 2FA state, which another device can change after the estimate
        withTimeoutOrNull(MFA_REFRESH_TIMEOUT_MS) {
            try {
                AccountStore.refreshMfa(accountId)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
            }
        }
        val prepared = WalletCore.call(
            ApiMethod.ReserveKeys.PrepareRegistration(accountId, enclaveToken)
        )
        if (prepared.address != confirmedAddress) throw ReserveKeyWalletChangedException()
        WGlobalStorage.rememberReserveKeyRegistration(
            accountId,
            prepared.address,
            prepared.bodyHash,
            null
        )
        hasCreatedKeys = true
        render()
        // The record may be on chain already, published from another device with the same phrase
        val isPublished = try {
            findReserveKeyPublication(accountId, prepared.bodyHash, isAwaitedByUser = true)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            throw ReserveKeyLookupException(e)
        }
        if (isPublished) {
            wasAlreadyPublished = true
            return
        }
        // The transfer outlives this screen, so its outcome is recorded after the user leaves too
        withContext(NonCancellable) { submit(draft, prepared, enclaveToken, onSubmit) }
    }

    private suspend fun submit(
        draft: MApiCheckTransactionDraftResult,
        prepared: ApiMethod.ReserveKeys.PreparedRegistration,
        enclaveToken: String,
        onSubmit: () -> Unit
    ) {
        // Marked before the transfer leaves, so a launch after a crash mid-send does not offer to pay again
        WGlobalStorage.markReserveKeySubmitted(accountId, prepared.bodyHash)
        settleReserveKeySubmission(accountId)
        holdFor(DELAYED_AFTER_MS)
        scheduleDelayedRender()
        onSubmit()
        val result = try {
            trackReserveKeyTransfer(prepared.bodyHash) {
                WalletCore.call(
                    ApiMethod.Transfer.SubmitTransfer(
                        MBlockchain.ton,
                        MApiSubmitTransferOptions(
                            accountId = accountId,
                            toAddress = prepared.address,
                            payload = ApiTransferPayload.Base64(prepared.boc),
                            enclaveToken = enclaveToken,
                            amount = SELF_TRANSFER_AMOUNT,
                            fee = draft.fullNativeFee,
                            realFee = draft.realNativeFee,
                            noFeeCheck = false
                        )
                    )
                )
            }
        } catch (e: JSWebViewBridge.ApiError) {
            // An error the SDK returned is its verdict, and only UnsuccesfulTransfer leaves the outcome open
            val returnedError = (e.parsedResult as? ApiSubmitTransferResult)?.error
            val isIndeterminate =
                returnedError?.let { it == MBridgeError.Type.UNSUCCESSFUL_TRANSFER.errorName }
                    ?: (e.parsed.type in INDETERMINATE_SUBMIT_ERRORS)
            if (isIndeterminate) {
                markSubmitted(prepared.bodyHash)
                return
            }
            WGlobalStorage.clearReserveKeySubmission(accountId, prepared.bodyHash)
            throw e
        }
        val error = result.error
        if (error != null) {
            val parsed = MBridgeError.fromErrorName(error)
            if (parsed?.type == MBridgeError.Type.UNSUCCESSFUL_TRANSFER) {
                markSubmitted(prepared.bodyHash)
                return
            }
            WGlobalStorage.clearReserveKeySubmission(accountId, prepared.bodyHash)
            notice = ReserveKeyFailure(parsed?.let(::bridgeErrorText) ?: tr("Something went wrong"))
            return
        }
        // A request that waits for the second device can still be approved after its screen is closed
        val mfaHash = result.mfaRequestHash
        if (mfaHash == null || !scope.isActive) {
            markSubmitted(prepared.bodyHash)
            return
        }
        val mfaVC = MfaActionConfirmVC(
            context,
            requestHash = mfaHash,
            chip = MfaActionConfirmVC.Chip(text = tr("Quantum Readiness")),
            popupConfirmedActivity = false,
            onFinishOverride = {
                navigationController?.pop()
                markSubmitted(prepared.bodyHash)
            }
        )
        navigationController?.push(mfaVC)
    }

    private fun markSubmitted(bodyHash: String) {
        WGlobalStorage.markReserveKeySubmitted(accountId, bodyHash)
        settleReserveKeySubmission(accountId)
        notice = null
        hasLookupFailed = false
        WalletCore.notifyEvent(WalletEvent.ByChainUpdated(accountId))
        render()
        if (!isDisappeared) startPolling()
    }

    private fun authorize(task: (enclaveToken: String, confirmation: PasscodeConfirmVC?) -> Unit) {
        ProtectedActionAuth.confirm(
            onConfirmed = { task(it, null) },
            onPasscodeRequired = {
                lateinit var confirmation: PasscodeConfirmVC
                confirmation = PasscodeConfirmVC(
                    context,
                    PasscodeViewState.Default(
                        tr("Prepare Wallet"),
                        confirmationSubtitle,
                        tr("Quantum Readiness")
                    ),
                    task = { task(it, confirmation) },
                    ignoreBiometry = true,
                    // Deriving the record reads the phrase, and the transfer reads it again
                    extraAuthUsages = 1
                )
                push(confirmation)
            },
            requiresFreshAuthentication = true
        )
    }

    private fun startPolling() {
        scheduleDelayedRender()
        if (polling?.isActive == true) return
        polling = scope.launch {
            while (status == WGlobalStorage.ReserveKeyStatus.PENDING) {
                lookUp()
                val submittedAt = WGlobalStorage.getReserveKeySubmittedAt(accountId) ?: break
                val isFast = System.currentTimeMillis() - submittedAt < FAST_POLL_PERIOD_MS
                delay(if (isFast) FAST_POLL_INTERVAL_MS else SLOW_POLL_INTERVAL_MS)
                renderIfChanged()
            }
        }
    }

    // A lookup can hang, so the held screen lets go on its own clock, not after the next answer
    private fun holdFor(duration: Long) {
        heldUntil = System.currentTimeMillis() + duration
        scope.launch {
            delay(duration)
            renderIfChanged()
        }
    }

    private fun scheduleDelayedRender() {
        val submittedAt = WGlobalStorage.getReserveKeySubmittedAt(accountId) ?: return
        delayedRender?.cancel()
        delayedRender = scope.launch {
            delay(submittedAt + DELAYED_AFTER_MS - System.currentTimeMillis())
            renderIfChanged()
        }
    }

    // A lookup that throws says nothing about the record, so the submission stays as it is
    private suspend fun lookUp() {
        try {
            refreshReserveKeySubmission(accountId)
            hasLookupFailed = false
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            hasLookupFailed = true
        }
        renderIfChanged()
        loadEstimate()
    }

    private fun showFailure(e: Exception) {
        showAlert(null, failureReason(e).reason)
    }

    // Only the app's own texts reach the screen: an SDK or transport message never does
    private fun failureReason(e: Exception): ReserveKeyFailure {
        val cause = if (e is ReserveKeyLookupException) e.cause else e
        val code = (cause as? JSWebViewBridge.ApiError)?.thrownMessage
        return reserveKeyLookupFailure(code, e is ReserveKeyLookupException) { tr(it) }
            ?: ReserveKeyFailure(
                (e as? JSWebViewBridge.ApiError)?.parsed?.let(::bridgeErrorText)
                    ?: tr("Something went wrong")
            )
    }

    // A custom message carries the SDK's own words, and `UNKNOWN` names no cause the user can act on
    private fun bridgeErrorText(error: MBridgeError): String? =
        error.takeIf { it.customMessage == null && it.type != MBridgeError.Type.UNKNOWN }
            ?.toLocalized

    private fun openBlog() {
        val window = window ?: return
        val nav = WNavigationController(window)
        nav.setRoot(
            InAppBrowserVC(
                context,
                InAppBrowserConfig(
                    quantumProtectionArticleUrl(),
                    injectDappConnect = false,
                    injectDarkModeStyles = false,
                    title = tr("Quantum Readiness")
                )
            )
        )
        window.present(nav)
    }

    private fun addFunds() {
        val window = window ?: return
        if (!isActiveAccount || !canPublish) return
        val receiveVC = WalletContextManager.delegate?.get()?.getReceiveVC(
            MBlockchain.ton.name,
            TONCOIN_TOKEN_ID,
            isAccountSwitchable = false
        ) as? WViewController ?: return
        val nav = WNavigationController(
            window,
            WNavigationController.PresentationConfig.PreferredFullScreen
        )
        nav.setRoot(receiveVC)
        window.present(nav)
    }

    private fun copyHash(hash: String) {
        if (!ClipboardHelpers.copyToClipboard(context, "", hash)) return
        Haptics.play(context, HapticType.LIGHT_TAP)
        Toast.makeText(context, tr("Copied"), Toast.LENGTH_SHORT).show()
    }

    private fun showInHistory() {
        val registration = WGlobalStorage.getReserveKeyRegistration(accountId) ?: return
        val txHash = registration.optString("txHash").takeIf { it.isNotEmpty() } ?: return
        val address = AccountStore.accountById(accountId)?.addressByChain?.get(MBlockchain.ton.name)
            ?: return
        if (isOpeningHistory) return
        scope.launch {
            isOpeningHistory = true
            try {
                val activities = WalletCore.call(
                    ApiMethod.WalletData.FetchTransactionById(
                        ApiMethod.WalletData.FetchTransactionById.Options(
                            chain = MBlockchain.ton.name,
                            network = MBlockchainNetwork.ofAccountId(accountId).value,
                            walletAddress = address,
                            txHash = txHash
                        )
                    )
                )
                // The 2FA extension's actions share the transaction and are not the record
                val records = activities.filter {
                    (it as? MApiTransaction.Transaction)?.reserveKeyRegistration != null
                }
                val record = records.firstOrNull {
                    (it as MApiTransaction.Transaction).reserveKeyRegistration?.wallet == address
                } ?: records.singleOrNull()
                if (record == null) {
                    showAlert(null, tr("Transfer not found"))
                } else if (isActiveAccount) {
                    WalletCore.notifyEvent(WalletEvent.OpenActivity(accountId, record))
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                showFailure(e)
            } finally {
                isOpeningHistory = false
            }
        }
    }

    private fun openExplorer() {
        val window = window ?: return
        val txHash = WGlobalStorage.getReserveKeyRegistration(accountId)?.optString("txHash")
            ?.takeIf { it.isNotEmpty() } ?: return
        val config = ExplorerHelpers.createTransactionExplorerConfig(
            MBlockchain.ton,
            MBlockchainNetwork.ofAccountId(accountId),
            txHash,
            isTraceId = false
        ) ?: return
        val nav = WNavigationController(window)
        nav.setRoot(InAppBrowserVC(context, config))
        window.present(nav)
    }

    private fun shortened(hash: String): String =
        if (hash.length <= HASH_HEAD_LENGTH + HASH_TAIL_LENGTH) {
            hash
        } else {
            "${hash.take(HASH_HEAD_LENGTH)}…${hash.takeLast(HASH_TAIL_LENGTH)}"
        }

    private fun formatGram(amount: BigInteger): String {
        val symbol = TokenStore.getToken(TONCOIN_TOKEN_ID)?.symbol.orEmpty()
        return "${CoinUtils.toDecimalString(amount, TON_DECIMALS)} $symbol".trim()
    }

    private fun button(
        title: String,
        isDisabled: Boolean = false,
        id: Int = R.id.quantum_protection_continue,
        onClick: () -> Unit
    ) {
        footer.addView(
            WButton(context, WButton.Type.PRIMARY).apply {
                this.id = id
                text = tr(title)
                isEnabled = !isDisabled
                setOnClickListener { onClick() }
            },
            LinearLayout.LayoutParams(-1, 50.dp)
        )
    }

    private fun tr(key: String) = LocaleController.getString(key)
}

// Tells a ready wallet and a failed attempt by shape as well as by the colour of the orb
private class QuantumOrbBadgeView(context: Context) : View(context) {
    enum class Mark { CHECK, EXCLAMATION }

    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        strokeWidth = 2f.dp
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val path = Path()

    private var mark: Mark? = null

    /** A mark that replaces another, or none, grows out of the orb when [isAnimated] */
    fun show(mark: Mark?, isAnimated: Boolean) {
        val isSame = mark == this.mark
        this.mark = mark
        visibility = if (mark == null) GONE else VISIBLE
        invalidate()
        if (isSame) return
        animate().cancel()
        alpha = 1f
        scaleX = 1f
        scaleY = 1f
        if (mark == null || !isAnimated) return
        alpha = 0f
        scaleX = 0.5f
        scaleY = 0.5f
        animate().alpha(1f).scaleX(1f).scaleY(1f)
            .setDuration(BADGE_IN_MS)
            .setInterpolator(OvershootInterpolator())
    }

    init {
        visibility = GONE
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    override fun onDraw(canvas: Canvas) {
        val mark = mark ?: return
        val center = width / 2f
        paint.style = Paint.Style.FILL
        paint.color = WColor.SecondaryBackground.color
        canvas.drawCircle(center, center, center, paint)
        paint.color = (if (mark == Mark.CHECK) WColor.Green else WColor.Error).color
        canvas.drawCircle(center, center, center - 3f.dp, paint)
        paint.color = WColor.White.color
        if (mark == Mark.EXCLAMATION) {
            canvas.drawCircle(center, center + 5.5f.dp, 1.3f.dp, paint)
        }
        paint.style = Paint.Style.STROKE
        path.rewind()
        if (mark == Mark.CHECK) {
            path.moveTo(center - 5.5f.dp, center + 0.5f.dp)
            path.lineTo(center - 1.5f.dp, center + 4.5f.dp)
            path.lineTo(center + 5.5f.dp, center - 3.5f.dp)
        } else {
            path.moveTo(center, center - 6f.dp)
            path.lineTo(center, center + 1.5f.dp)
        }
        canvas.drawPath(path, paint)
    }
}
