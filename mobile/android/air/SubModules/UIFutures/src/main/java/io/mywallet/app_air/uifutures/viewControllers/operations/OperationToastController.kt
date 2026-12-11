package io.mywallet.app_air.uifutures.viewControllers.operations

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.HapticType
import io.mywallet.app_air.uicomponents.helpers.Haptics
import io.mywallet.app_air.uicomponents.helpers.PopupHelpers
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.moshi.MApiOperation
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.OperationsStore
import kotlin.math.min
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/** What the toast follows: a stored operation, or an action whose receipt reads its status */
interface OperationToastSubject {
    /** Null once there is nothing to show, which hides the toast */
    val data: OperationDisplayData?

    fun start(onChange: () -> Unit)

    fun stop()

    fun open(window: WWindow)

    /** Called once the toast lets the subject go */
    fun release() {}
}

/** Follows one subject at a time at the top of the window, above every screen and sheet */
object OperationToastController : WalletCore.EventObserver {
    private var subject: OperationToastSubject? = null

    // The account shown when the subject came, which the toast stays with
    private var accountId: String? = null
    private var view: OperationToastView? = null
    private var shownPhase: OperationDisplayData.Phase? = null
    private var isDragging = false
    private val handler = Handler(Looper.getMainLooper())
    private val hideAfterCompletion = Runnable { if (!isDragging) hide(animated = true) }
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    /**
     * Follows a stored operation the user has just started or resumed, which the In Progress sections then leave to the
     * toast, and which keeps the app running off screen while it runs
     */
    fun follow(operation: MApiOperation) {
        OperationsPresentation.toastOperationId = operation.id
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            OperationsKeepAlive.follow(operation.id)
        }
        show(OperationSubject(operation.id))
        WalletCore.notifyEvent(WalletEvent.OperationsUpdated)
    }

    fun show(subject: OperationToastSubject) {
        // Observes while a toast shows; `WalletCore.destroyBridge` drops every observer, so it registers anew each time
        WalletCore.unregisterObserver(this)
        WalletCore.registerObserver(this)
        val previous = this.subject
        if (previous != null && previous !== subject) {
            previous.stop()
            previous.release()
        }
        this.subject = subject
        accountId = AccountStore.activeAccountId
        subject.start(::render)
        val isNew = view == null
        render()
        if (isNew && view != null) Haptics.play(view, HapticType.SUCCESS)
    }

    /** A swipe sends the toast up off the screen; otherwise it shrinks away where it is, as it came */
    fun hide(animated: Boolean, isSwipe: Boolean = false) {
        WalletCore.unregisterObserver(this)
        handler.removeCallbacks(hideAfterCompletion)
        subject?.let {
            it.stop()
            it.release()
        }
        subject = null
        accountId = null
        shownPhase = null
        val toast = view ?: return
        view = null
        if (!animated || !isOperationMotionAllowed) {
            (toast.parent as? ViewGroup)?.removeView(toast)
            return
        }
        val scale = if (isSwipe) 0.9f else 0.8f
        toast.animate()
            .translationY(if (isSwipe) -(toast.height + TOP_SPACING.dp).toFloat() else -12f.dp)
            .scaleX(scale)
            .scaleY(scale)
            .alpha(0f)
            .setInterpolator(SpringInterpolator(0.7))
            .setDuration(MOVE_MS)
            .withEndAction { (toast.parent as? ViewGroup)?.removeView(toast) }
            .start()
    }

    private fun render() {
        // A subject goes once its feature turns off, which leaves it no data, or another account shows
        val data = subject?.data
            ?.takeIf { AccountStore.activeAccountId == accountId }
            ?: return hide(animated = true)
        val shown = view?.takeIf { it.parent != null }
        val toast = shown ?: attach() ?: return
        // A toast already showing, even one taking a new subject, changes in place
        toast.configure(data, animated = shown != null)
        val previous = shownPhase
        shownPhase = data.phase
        if (previous != null && previous != data.phase) {
            when (data.phase) {
                OperationDisplayData.Phase.COMPLETED -> Haptics.play(toast, HapticType.SUCCESS)
                OperationDisplayData.Phase.FAILED -> Haptics.play(toast, HapticType.ERROR)
                else -> {}
            }
        }
        // Only a completed toast goes by itself; a failed or waiting one stays until put away
        handler.removeCallbacks(hideAfterCompletion)
        if (data.phase == OperationDisplayData.Phase.COMPLETED && !isDragging) {
            handler.postDelayed(hideAfterCompletion, AUTO_HIDE_MS)
        }
    }

    private fun attach(): OperationToastView? {
        val host = PopupHelpers.popupHost ?: return null
        val toast = OperationToastView(
            host.context,
            onTap = ::openSubject,
            onSwipeAway = { hide(animated = true, isSwipe = true) },
            onDragChanged = { isDragging ->
                this.isDragging = isDragging
                if (!isDragging && shownPhase == OperationDisplayData.Phase.COMPLETED) {
                    handler.postDelayed(hideAfterCompletion, AUTO_HIDE_MS)
                }
            }
        )
        val top = ViewCompat.getRootWindowInsets(host)
            ?.getInsets(WindowInsetsCompat.Type.systemBars())?.top ?: 0
        val width = host.width.takeIf { it > 0 } ?: host.resources.displayMetrics.widthPixels
        toast.maxWidth = min(MAXIMUM_WIDTH.dp, width - SIDE_ROOM.dp)
        host.addView(
            toast,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP or Gravity.CENTER_HORIZONTAL
            ).apply { topMargin = top + TOP_SPACING.dp }
        )
        view = toast
        // It grows from 80% as it fades in, dropping from the top, as on iOS
        if (isOperationMotionAllowed) {
            toast.alpha = 0f
            toast.translationY = -12f.dp
            toast.scaleX = 0.8f
            toast.scaleY = 0.8f
            toast.animate().alpha(1f).translationY(0f).scaleX(1f).scaleY(1f)
                .setInterpolator(SpringInterpolator(0.7)).setDuration(MOVE_MS).start()
        }
        return toast
    }

    private fun openSubject() {
        val subject = subject ?: return
        val window = (view?.context as? WWindow) ?: return
        hide(animated = true)
        subject.open(window)
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            // The toast belongs to the moment; leaving the app puts it away
            WalletEvent.AppBackground -> hide(animated = false)

            is WalletEvent.AccountChanged,
            WalletEvent.AddonsChanged,
            WalletEvent.FuturesAvailabilityChanged -> if (subject != null) render()

            else -> {}
        }
    }

    private const val AUTO_HIDE_MS = 3_000L
    private const val MAXIMUM_WIDTH = 420
    private const val SIDE_ROOM = 64
    private const val TOP_SPACING = 2
    private const val MOVE_MS = 350L
}

/** A stored operation the SDK keeps running, which a tap finishes or opens the receipt of */
internal class OperationSubject(private val operationId: String) :
    OperationToastSubject,
    WalletCore.EventObserver {
    private var onChange: (() -> Unit)? = null

    override val data: OperationDisplayData?
        get() = OperationsStore.operation(operationId)?.let(OperationDisplayAdapter::make)

    override fun start(onChange: () -> Unit) {
        this.onChange = onChange
        WalletCore.registerObserver(this)
    }

    override fun stop() {
        onChange = null
        WalletCore.unregisterObserver(this)
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        if (walletEvent == WalletEvent.OperationsUpdated) onChange?.invoke()
    }

    override fun open(window: WWindow) {
        val screen = window.topViewController ?: return
        OperationsRouter.open(screen, operationId)
    }

    // An unfinished operation goes back to the sections
    override fun release() {
        OperationsStore.operation(operationId)?.let(OperationsPresentation::releaseToast)
        if (OperationsPresentation.toastOperationId == operationId) {
            OperationsPresentation.toastOperationId = null
        }
        WalletCore.notifyEvent(WalletEvent.OperationsUpdated)
    }
}

/** An action that is done once sent, such as a deposit, shown completed at once while [isShown] */
class CompletedToastSubject(
    private val completed: OperationDisplayData,
    private val isShown: () -> Boolean,
    private val onOpen: (WWindow) -> Unit
) : OperationToastSubject {
    override val data: OperationDisplayData?
        get() = completed.takeIf { isShown() }

    override fun start(onChange: () -> Unit) {}

    override fun stop() {}

    override fun open(window: WWindow) = onOpen(window)
}
