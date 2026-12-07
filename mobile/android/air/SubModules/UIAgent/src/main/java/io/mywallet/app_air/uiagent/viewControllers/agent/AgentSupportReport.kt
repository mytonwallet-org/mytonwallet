package io.mywallet.app_air.uiagent.viewControllers.agent

import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.Collections
import java.util.WeakHashMap

// The request waits for the server, and a new chat for support to take files: a screenshot older than this belongs to a
// report the user has left
private const val SCREENSHOT_LIFETIME_MS = 5 * 60 * 1000L

/**
 * The problem report a shake of the phone starts: the screenshot it took waits for the chat with support it opens, which
 * puts it in its field once support takes files there. Used on the main thread.
 */
object AgentSupportReport {
    private var screenshot: Bitmap? = null
    private var screenshotTakenAt = 0L
    private val handler = Handler(Looper.getMainLooper())

    // A report the user leaves before the chat takes its screenshot would keep a full screen of pixels until the next
    // one. The delay stops while the phone sleeps, which take() covers.
    private val dropScreenshot = Runnable { screenshot = null }
    private val shownSupportChats = Collections.newSetFromMap(WeakHashMap<AgentVC, Boolean>())

    /**
     * A shake reports a problem, and Security and the debug menu offer it, only while in-app support opens from one
     * entry point at least
     */
    val isAvailable: Boolean
        get() = isAgentSupportVisible

    /** Whether a chat with support shows, where a shake reports nothing */
    val isSupportChatShown: Boolean
        get() = shownSupportChats.isNotEmpty()

    internal fun hold(screenshot: Bitmap) {
        this.screenshot = screenshot
        screenshotTakenAt = SystemClock.elapsedRealtime()
        handler.removeCallbacks(dropScreenshot)
        handler.postDelayed(dropScreenshot, SCREENSHOT_LIFETIME_MS)
    }

    internal fun take(): Bitmap? {
        val screenshot = screenshot ?: return null
        this.screenshot = null
        handler.removeCallbacks(dropScreenshot)
        return screenshot.takeIf {
            SystemClock.elapsedRealtime() - screenshotTakenAt <= SCREENSHOT_LIFETIME_MS
        }
    }

    /** The report's request ended without a chat with support, so no later chat takes its screenshot */
    internal fun drop() {
        screenshot = null
        handler.removeCallbacks(dropScreenshot)
    }

    internal fun setSupportChatShown(chat: AgentVC, isShown: Boolean) {
        if (isShown) shownSupportChats.add(chat) else shownSupportChats.remove(chat)
    }
}
