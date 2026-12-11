package io.mywallet.app_air.uiagent.viewControllers.news

import android.annotation.SuppressLint
import android.content.Context
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.view.drawToBitmap
import androidx.core.view.setPadding
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentVC
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.widgets.WImageButton
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * The column beside the News feed on a wide screen where a post's discussion opens, as a thread
 * opens beside its channel in Slack and as on an iPad, rather than over the feed. The chat stands in
 * a navigation of its own, so what it opens stays in the column, and the button at its leading side
 * closes the column. A hairline parts it from the feed.
 */
@SuppressLint("ViewConstructor")
internal class AgentNewsDiscussionColumn(context: Context, window: WWindow) :
    FrameLayout(context),
    WThemedView {
    val navigation = WNavigationController(window)
    private val separator = View(context)

    /**
     * The column's leading edge over its hairline, a drag of which resizes the column and the feed
     * beside it, as an iPad's sidebar is resized
     */
    private val resizeHandle = View(context)
    private var resizeStartX = 0f
    private var resizeStartWidth = 0

    // The close buttons the column put on its discussions' bars
    private val closeButtons = mutableMapOf<WViewController, WImageButton>()

    /** The close button's tap, which closes the column */
    var onClose: (() -> Unit)? = null

    /** A drag of the column's edge, with the width it proposes for the column */
    var onResize: ((Int) -> Unit)? = null

    init {
        id = generateViewId()
        addView(navigation, LayoutParams(MATCH_PARENT, MATCH_PARENT))
        addView(
            separator,
            LayoutParams(max(1, resources.displayMetrics.density.roundToInt() / 2), MATCH_PARENT)
                .apply { gravity = Gravity.START }
        )
        addView(
            resizeHandle,
            LayoutParams(RESIZE_HANDLE_WIDTH.dp, MATCH_PARENT).apply { gravity = Gravity.START }
        )
        resizeHandle.setOnTouchListener { handle, event -> handleResizeTouch(handle, event) }
        updateTheme()
    }

    // The column stands at the feed's end, which a right-to-left layout puts on the left
    @SuppressLint("ClickableViewAccessibility")
    private fun handleResizeTouch(handle: View, event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                handle.parent.requestDisallowInterceptTouchEvent(true)
                resizeStartX = event.rawX
                resizeStartWidth = width
            }

            MotionEvent.ACTION_MOVE -> {
                val travel = (event.rawX - resizeStartX) * LocaleController.rtlMultiplier
                onResize?.invoke(resizeStartWidth - travel.roundToInt())
            }
        }
        return true
    }

    /** The discussion, and what it opened over it */
    val viewControllers: List<WViewController> get() = navigation.viewControllers

    /**
     * Shows [chat] in place of the discussion the column held, which cross-fades into it, with the
     * button that closes the column
     */
    fun show(chat: WViewController) {
        if (navigation.viewControllers.isEmpty()) {
            navigation.setRoot(chat)
            navigation.viewWillAppear()
            navigation.viewDidAppear()
        } else {
            val previous = makeCrossFadeCover()
            navigation.replaceRoot(chat)
            previous?.let(::fadeOut)
        }
        closeButtons.keys.retainAll(navigation.viewControllers.toSet())
        installCloseButton(chat)
        (chat as? AgentVC)?.onCloseAsRoot = { onClose?.invoke() }
    }

    /**
     * Takes the discussion and what it opened out of the column, for the feed to push them over
     * itself once it has no room for the column
     */
    fun takeViewControllers(): List<WViewController> {
        // A screen popping off the column ends with its pop rather than going over the feed
        val popping = navigation.viewControllers.lastOrNull()
            ?.takeIf { it.swipeTouchListener?.isPopInProgress == true }
        val chats = navigation.detachAll().filter { it !== popping }
        popping?.onDestroy()
        // Over the feed the discussion's leading button goes back to the feed, as Back does there
        chats.firstOrNull()?.let { chat ->
            closeButtons.remove(chat)?.apply {
                setImageDrawable(context.getDrawableCompat(R.drawable.ic_nav_back))
                contentDescription = LocaleController.getString("Back")
                setOnClickListener { chat.navigationController?.onBackPressed() }
            }
            (chat as? AgentVC)?.onCloseAsRoot = null
        }
        return chats
    }

    /** Ends the discussion and what it opened, as the column closes */
    fun destroy() {
        closeButtons.clear()
        navigation.viewWillDisappear()
        navigation.onDestroy()
    }

    override fun updateTheme() {
        separator.setBackgroundColor(WColor.Separator.color)
        navigation.updateTheme()
    }

    // The discussion's bar is laid out as the chat's view joins the column's navigation
    private fun installCloseButton(chat: WViewController) {
        val bar = chat.navigationBar ?: return
        if (chat in closeButtons) return
        val button = WImageButton(context).apply {
            setImageDrawable(context.getDrawableCompat(R.drawable.ic_close))
            updateColors(WColor.SecondaryText, WColor.BackgroundRipple)
            setPadding(CLOSE_BUTTON_PADDING.dp)
            contentDescription = LocaleController.getString("Close")
            setOnClickListener { onClose?.invoke() }
        }
        bar.addLeadingView(
            button,
            ConstraintLayout.LayoutParams(CLOSE_BUTTON_SIZE.dp, CLOSE_BUTTON_SIZE.dp)
        )
        closeButtons[chat] = button
    }

    // A picture of the discussion shown, over the one taking its place
    private fun makeCrossFadeCover(): View? {
        if (!canAgentNewsAnimate || width <= 0 || height <= 0) return null
        val cover = ImageView(context).apply { setImageBitmap(navigation.drawToBitmap()) }
        addView(cover, indexOfChild(separator), LayoutParams(MATCH_PARENT, MATCH_PARENT))
        return cover
    }

    private fun fadeOut(cover: View) {
        cover.animate().alpha(0f).setDuration(SWAP_MS).withEndAction { removeView(cover) }.start()
    }

    private companion object {
        const val CLOSE_BUTTON_SIZE = 40
        const val CLOSE_BUTTON_PADDING = 8

        // One discussion gives way to another this fast
        const val SWAP_MS = 200L

        // The width of the column's edge that a finger drags
        const val RESIZE_HANDLE_WIDTH = 16
    }
}

// In dp: the column takes this share of the screen within these bounds, and a drag of its edge leaves
// the feed beside it a phone's width at least, as the column keeps its own
private const val COLUMN_WIDTH_FRACTION = 0.42f
private const val COLUMN_MIN_WIDTH = 360
private const val COLUMN_MAX_WIDTH = 480
private const val FEED_MIN_WIDTH = 360

/**
 * The column's width in px beside a feed on a screen [screenWidth] px wide, or its [share] of the
 * screen that the user's drag of its edge chose
 */
internal fun agentNewsDiscussionColumnWidth(screenWidth: Int, share: Float?, density: Float): Int {
    if (share == null) {
        return (screenWidth * COLUMN_WIDTH_FRACTION).roundToInt()
            .coerceIn(
                (COLUMN_MIN_WIDTH * density).roundToInt(),
                (COLUMN_MAX_WIDTH * density).roundToInt()
            )
    }
    return agentNewsDiscussionColumnWidth(screenWidth, (screenWidth * share).roundToInt(), density)
}

/**
 * A width in px the user's drag proposes for the column, kept to what leaves both the column and
 * the feed their room
 */
internal fun agentNewsDiscussionColumnWidth(
    screenWidth: Int,
    proposedWidth: Int,
    density: Float
): Int {
    val minWidth = (COLUMN_MIN_WIDTH * density).roundToInt()
    val maxWidth = max(minWidth, screenWidth - (FEED_MIN_WIDTH * density).roundToInt())
    return proposedWidth.coerceIn(minWidth, maxWidth)
}
