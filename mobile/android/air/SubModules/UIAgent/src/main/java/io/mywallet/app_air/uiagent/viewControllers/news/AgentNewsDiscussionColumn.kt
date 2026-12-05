package io.mywallet.app_air.uiagent.viewControllers.news

import android.annotation.SuppressLint
import android.content.Context
import android.view.Gravity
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

    // The close buttons the column put on its discussions' bars
    private val closeButtons = mutableMapOf<WViewController, WImageButton>()

    /** The close button's tap, which closes the column */
    var onClose: (() -> Unit)? = null

    init {
        id = generateViewId()
        addView(navigation, LayoutParams(MATCH_PARENT, MATCH_PARENT))
        addView(
            separator,
            LayoutParams(max(1, resources.displayMetrics.density.roundToInt() / 2), MATCH_PARENT)
                .apply { gravity = Gravity.START }
        )
        updateTheme()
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
    }
}
