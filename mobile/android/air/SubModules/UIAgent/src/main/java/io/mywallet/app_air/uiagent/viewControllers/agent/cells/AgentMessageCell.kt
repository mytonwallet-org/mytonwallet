package io.mywallet.app_air.uiagent.viewControllers.agent.cells

import android.animation.AnimatorSet
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.Path
import android.graphics.PointF
import android.text.SpannableStringBuilder
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.animation.AccelerateDecelerateInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.animation.doOnEnd
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.core.view.accessibility.AccessibilityViewCommand
import androidx.core.view.doOnPreDraw
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import androidx.dynamicanimation.animation.FloatValueHolder
import androidx.dynamicanimation.animation.SpringAnimation
import androidx.dynamicanimation.animation.SpringForce
import io.mywallet.app_air.icons.R as IconsR
import io.mywallet.app_air.uiagent.agentV2.AgentTextLinks
import io.mywallet.app_air.uiagent.agentV2.buildAgentV2MessageBlocks
import io.mywallet.app_air.uiagent.agentV2.getAgentAnalyzingRequestText
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentAnswerFeedback
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentAttachmentUpload
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentDeeplink
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentMessage
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentMessageRole
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentSupportUploadFailure
import io.mywallet.app_air.uiagent.viewControllers.agent.MarkdownParser
import io.mywallet.app_air.uiagent.viewControllers.agent.agentCodeColor
import io.mywallet.app_air.uiagent.viewControllers.agent.agentIncomingBubbleColor
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AGENT_BUBBLE_TAIL_WIDTH
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AGENT_EASE_OUT
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AGENT_MESSAGE_AUTHOR_TEXT_TOP
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AGENT_MESSAGE_AUTHOR_TOP
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AGENT_OPERATOR_AVATAR_COLUMN
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentBubbleDrawable
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentMessageAttachmentsView
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentMessageAuthorView
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentMorphClock
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentOperatorAvatarPlace
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentReactionAnimations
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentReactionBadgeView
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentReactionCloudView
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentReactionFlightView
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentReactionFrame
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentRichMessageView
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentTailMorph
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentTypingAnswerMorph
import io.mywallet.app_air.uiagent.viewControllers.agent.views.AgentTypingIndicatorView
import io.mywallet.app_air.uiagent.viewControllers.agent.views.RICH_BLOCK_SPACING
import io.mywallet.app_air.uiagent.viewControllers.agent.views.StreamingRevealLabel
import io.mywallet.app_air.uiagent.viewControllers.agent.views.agentReactionBadgeCenter
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.commonViews.toast.ToastManager
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.getLocationInWindow
import io.mywallet.app_air.uicomponents.extensions.setPaddingDpLocalized
import io.mywallet.app_air.uicomponents.helpers.ClipboardHelpers
import io.mywallet.app_air.uicomponents.helpers.HapticType
import io.mywallet.app_air.uicomponents.helpers.Haptics
import io.mywallet.app_air.uicomponents.helpers.PopupHelpers
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.helpers.spans.ExtraHitLinkMovementMethod
import io.mywallet.app_air.uicomponents.viewControllers.mediaViewer.MediaViewerVC
import io.mywallet.app_air.uicomponents.widgets.INavigationPopup
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WFrameLayout
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.frameAsPath
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.walletbasecontext.APP_SCHEME
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.Vec2i
import io.mywallet.app_air.walletbasecontext.utils.x
import io.mywallet.app_air.walletbasecontext.utils.y
import io.mywallet.app_air.walletcontext.DeeplinkOpenSource
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.AnimUtils.Companion.lerp
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import kotlin.math.roundToInt

private const val MYTONWALLET_SCHEME_PREFIX = "mytonwallet://"
private const val MTW_SCHEME_PREFIX = "mtw://"

private const val TEXT_SIZE = 17f
private const val LINE_HEIGHT = 22f
private const val MIN_BUBBLE_WIDTH = 44
private const val MIN_BUBBLE_HEIGHT = 40

// Half the 12 dp between rows
private const val ROW_MARGIN = 6f

// The margin toward the neighbouring message of a run, so the two stand 2 dp apart as Telegram's merged messages do
private const val RUN_ROW_MARGIN = 1f

// The tail's tip keeps this far from the screen's edge, the body 8 dp farther, and the text 14 dp into the body
private const val TAIL_TIP_INSET = 10f
private const val BUBBLE_TEXT_INSET = 14
private const val TAIL_SIDE_TEXT_INSET = BUBBLE_TEXT_INSET + AGENT_BUBBLE_TAIL_WIDTH
private const val BUBBLE_TEXT_VERTICAL_INSET = 10

// The action buttons under an answer: Demibold 16/20, 3 dp under the bubble and each other
private const val ACTION_TEXT_SIZE = 16f
private const val ACTION_LINE_HEIGHT = 20f
private const val ACTION_GAP = 3

// Pictures stand 3 dp inside the bubble, files as far as its text, 8 dp from its top and bottom; a caption follows 6 dp
// under them
private const val ATTACHMENT_IMAGE_INSET = 3
private const val ATTACHMENT_FILE_VERTICAL_INSET = 8
private const val ATTACHMENT_CAPTION_GAP = 6

// Why a message's files failed to upload, under its bubble after a red mark
private const val UPLOAD_FAILURE_TOP = 4
private const val UPLOAD_FAILURE_BADGE = 16
private const val UPLOAD_FAILURE_GAP = 4
private const val UPLOAD_FAILURE_TEXT_SIZE = 13f

// How close a bubble may come to the side opposite its sender's
private const val OUTGOING_OPPOSITE_INSET = 50f

// The Agent's answers stand without a bubble, their text between the screen's margins, as ChatGPT
// shows its answers
private const val INCOMING_TEXT_INSET = 16f

// An operator's messages keep their bubbles, as in a messenger, which come this close to the other
// side
private const val OPERATOR_OPPOSITE_INSET = 56f

// The actions under an answer stand on their own, rounded all around
private const val ACTION_RADIUS = 12f

@SuppressLint("ViewConstructor")
class AgentMessageCell internal constructor(
    context: Context,
    private val textCache: AgentMessageTextCache
) : WCell(
    context,
    LayoutParams(MATCH_PARENT, WRAP_CONTENT)
) {
    companion object {
        private val pendingDeeplinkAnimationIds = mutableSetOf<String>()

        // Answers whose status has come in once; scrolled back into view, the status is simply there
        private val revealedTypingMessageIds = LinkedHashSet<String>()
        private const val REVEALED_TYPING_LIMIT = 64

        // As long as iOS's and Classic's questions take to rise from under the field
        private const val RISE_DURATION_MS = 300L
    }

    // The first like's and the first dislike's toasts, each once on this install. A toast still waiting holds this cell,
    // so it lives no longer than the cell does.
    private val reactionToasts = AgentReactionToasts(
        isShown = { feedback, isOperator ->
            WGlobalStorage.getIsAgentFeedbackToastShown(
                feedback == AgentAnswerFeedback.LIKE,
                isOperator
            )
        },
        markShown = { feedback, isOperator ->
            WGlobalStorage.setAgentFeedbackToastShown(
                feedback == AgentAnswerFeedback.LIKE,
                isOperator
            )
        }
    )

    private val contentContainer = LinearLayout(context).apply {
        id = generateViewId()
        orientation = LinearLayout.VERTICAL
    }

    private val authorView = AgentMessageAuthorView(context).apply { visibility = GONE }

    // How far under the bubble's top an answer's text starts, in dp: lower under its author
    private var textTopInset = BUBBLE_TEXT_VERTICAL_INSET

    // A tap or a long press opens the message's menu, as in Telegram; a tap on a link keeps to the link
    private val bubbleContainer = WFrameLayout(context)
    val skeletonRevealView: View get() = bubbleContainer

    /** The row is the user's question, whose bubble grows out of its placeholder as the chat loads */
    val isQuestion: Boolean get() = isOutgoingCell
    private var bubbleDrawable: AgentBubbleDrawable? = null
    private val tailMorph = AgentTailMorph(this)
    private val messageLabel = StreamingRevealLabel(context).apply {
        id = UIComponentsR.id.agent_message_text
        setStyle(adaptiveFontSize(TEXT_SIZE))
        setLineHeight(LINE_HEIGHT)
        isSingleLine = false
        maxLines = Int.MAX_VALUE
        ellipsize = null
        useCustomEmoji = true
        movementMethod = ExtraHitLinkMovementMethod(2.dp, 2.dp)
    }
    private val richMessageView = AgentRichMessageView(context).apply {
        visibility = GONE
    }

    // The pictures, videos and files of a message to or from support, over its text
    private val attachmentsView = AgentMessageAttachmentsView(context).apply {
        visibility = GONE
        onOpenAttachment = { attachment ->
            currentMessage?.id?.let {
                this@AgentMessageCell.onOpenAttachment?.invoke(it, attachment.id)
            }
        }
        onCancelUpload = { this@AgentMessageCell.onCancelUpload?.invoke() }
        onRetryUpload = { this@AgentMessageCell.onRetryUpload?.invoke() }
    }

    // Why the message's files failed to upload; a tap sends it again when it can go again
    private val uploadFailureLabel = WLabel(context).apply {
        setStyle(UPLOAD_FAILURE_TEXT_SIZE)
        gravity = Gravity.CENTER_VERTICAL
        compoundDrawablePadding = UPLOAD_FAILURE_GAP.dp
        visibility = GONE
        setOnClickListener {
            if (uploadFailure?.canRetry == true) this@AgentMessageCell.onRetryUpload?.invoke()
        }
    }
    private var uploadFailure: AgentSupportUploadFailure? = null
    private val typingIndicator = AgentTypingIndicatorView(context).apply {
        id = UIComponentsR.id.agent_typing_indicator
        visibility = GONE
    }
    private val deeplinkContainer = LinearLayout(context).apply {
        id = UIComponentsR.id.agent_message_actions
        orientation = LinearLayout.VERTICAL
    }
    private val copyLongClickListener = OnLongClickListener { source ->
        val link = (source as? TextView)?.let(menuTouch::linkAt)
        if (link != null) {
            requestLinkMenu(source, link, menuTouch.take(bubbleContainer))
            true
        } else if (isCopyable) {
            requestCopyMenu(menuTouch.take(bubbleContainer))
            true
        } else {
            false
        }
    }
    private val copyClickListener = OnClickListener { view ->
        if (uploadFailure?.canRetry == true) {
            onRetryUpload?.invoke()
            return@OnClickListener
        }
        val isOnLink = (view as? TextView)?.let(menuTouch::isOnLink) == true
        if (isCopyable && !isOnLink && canOpenMenuOnTap()) {
            requestCopyMenu(menuTouch.take(bubbleContainer))
        }
    }

    private val menuTouch = AgentMenuTouch()

    // The reaction's emoji on the bubble's bottom trailing corner; a tap on it opens the menu, as a long press does
    private val reactionBadge = AgentReactionBadgeView(context).apply {
        id = generateViewId()
        setMessageMenuTapListener {
            if (canOpenMenuOnTap()) requestCopyMenu(menuTouch.take(this))
        }
    }

    // The reaction on its way from the menu's cloud to the corner emoji
    private var reactionFlight: AgentReactionFlightView? = null

    /** Whether a tap may open the menu now; the chat says no to a tap that stops its scroll */
    var canOpenMenuOnTap: () -> Boolean = { true }

    /** How the chat opens the menu, which may wait for the keyboard to go */
    var menuPresenter: AgentMenuPresenter? = null

    /** Rows where the menu leaves the bubble undimmed */
    var menuRows: AgentMenuRows = { getAgentListRows(this) }

    internal val messageId: String?
        get() = currentMessage?.id

    /** What a sent question's bubble shows as it appears: the bubble with what hangs from it */
    internal val sentAppearanceView: View
        get() = contentContainer

    /** The sent question's bubble, which a morph into it goes to */
    internal val sentBubbleView: View
        get() = bubbleContainer

    /** The sent question's text, which a flight or a morph into the bubble goes to */
    internal val sentTextView: TextView
        get() = messageLabel

    /**
     * Starts the flight or the morph of the question this cell shows into its bubble, which calls
     * `onEnd` as the bubble takes over, in place of the row opening; none leaves the row to open
     */
    internal var startSentMorph: ((AgentMessageCell, onEnd: () -> Unit) -> AgentMorphClock?)? = null

    init {
        bubbleContainer.addView(messageLabel, FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        bubbleContainer.addView(
            richMessageView,
            FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT)
        )
        bubbleContainer.addView(
            attachmentsView,
            FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.TOP or Gravity.START)
        )
        // The author heads the bubble, as Telegram names a member at the start of their messages in a group
        bubbleContainer.addView(
            authorView,
            FrameLayout.LayoutParams(
                WRAP_CONTENT,
                WRAP_CONTENT,
                Gravity.TOP or Gravity.START
            ).apply {
                topMargin = AGENT_MESSAGE_AUTHOR_TOP.dp
            }
        )
        contentContainer.addView(
            bubbleContainer,
            LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT)
        )
        contentContainer.addView(
            uploadFailureLabel,
            LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                gravity = Gravity.END
                topMargin = UPLOAD_FAILURE_TOP.dp
            }
        )
        contentContainer.addView(
            deeplinkContainer,
            LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
        )
        addView(contentContainer, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(typingIndicator, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(reactionBadge, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        AgentReactionAnimations.preload(context)
        bubbleContainer.setOnLongClickListener(copyLongClickListener)
        bubbleContainer.setMessageMenuTapListener(copyClickListener)
        messageLabel.setOnLongClickListener(copyLongClickListener)
        messageLabel.setMessageMenuTapListener(copyClickListener)
        messageLabel.onRevealFinished = {
            updateMenuAccess()
            val presentTables = pendingTablePresentation
            pendingTablePresentation = null
            when {
                presentTables != null -> presentTables()
                pendingRichMessageId == currentMessage?.id -> showRichMessage(animate = true)
                else -> notifyContentSettled()
            }
        }
        messageLabel.onSizeTransitionFrame = {
            onSizeTransitionFrame?.invoke(height)
        }
    }

    var onOpenUrl: ((String) -> Unit)? = null

    /** A tap on a picture or a video of the message */
    var onOpenAttachment: ((messageId: String, attachmentId: String) -> Unit)? = null

    /** A tap on the cross of a file of the message on its way, or of one that failed for good */
    var onCancelUpload: (() -> Unit)? = null

    /** A tap on the message whose files failed to upload, which can go again */
    var onRetryUpload: (() -> Unit)? = null
    var onAction: ((String) -> Unit)? = null
    var onReportProblem: (() -> Unit)? = null
    var onEdit: (() -> Unit)? = null
    var canEditMessage: () -> Boolean = { false }
    var onRegenerate: (() -> Unit)? = null
    var canRegenerateMessage: () -> Boolean = { false }
    var canReportProblem: () -> Boolean = { false }

    /**
     * Sets the rating of the answer [messageId], whose menu this cell opened, or withdraws it with null; `onSettled`
     * learns whether the server keeps that rating
     */
    var onRate: (
        (messageId: String, AgentAnswerFeedback?, onSettled: (isSaved: Boolean) -> Unit) -> Unit
    )? = null
    var onPopupVisibilityChanged: ((visible: Boolean) -> Unit)? = null

    var onCopied: (() -> Unit)? = null

    /** Shows [text], the explanation of the first [feedback] the user chose, in a toast with its animation */
    var onReactionToast: ((feedback: AgentAnswerFeedback, text: String) -> Unit)? = null
    var onSizeTransitionFrame: ((previousHeight: Int) -> Unit)? = null
    var onInsertAnimationStarted: ((targetHeight: Int) -> Unit)? = null
    var onInsertAnimationFinished: (() -> Unit)? = null

    // Fires after message content and its controls finish their reveal
    var onContentSettled: (() -> Unit)? = null
    val isContentSettling: Boolean
        get() = isInsertAnimationPending || insertAnimation != null || sentMorph != null ||
            riseAnimator != null ||
            messageLabel.isRevealAnimating || deeplinkAnimator != null ||
            pendingRichMessageId != null || richTransitionAnimator?.isRunning == true ||
            typingMorph != null

    private fun notifyContentSettled() {
        if (isContentSettling) return
        val callback = onContentSettled
        onContentSettled = null
        callback?.invoke()
    }

    private var insertAnimation: SpringAnimation? = null
    private var sentMorph: AgentMorphClock? = null
    private var riseAnimator: ValueAnimator? = null

    // How far below its place a question whose row is still to open rises from, once it opens
    private var pendingRiseOffset: (() -> Float)? = null
    private var insertAnimationOnFinished: (() -> Unit)? = null
    private var isInsertAnimationPending = false
    private var insertAnimationTargetHeight = 0
    internal val layoutTargetHeight: Int
        get() = insertAnimationTargetHeight.takeIf { it > 0 } ?: height
    private var isStreamingCell = false
    private var renderedBubbleShape: Pair<Boolean, Boolean>? = null
    private var currentMessage: AgentMessage? = null
    private var isOutgoingCell = false
    private var isOperatorCell = false
    private var isContinuedInRunCell = false
    private var isContinuingRunCell = false

    /** An operator's message, which leaves room beside it for their avatar, and where its bubble stands in the cell */
    internal val operatorAvatarPlace: AgentOperatorAvatarPlace?
        get() {
            val message = currentMessage ?: return null
            if (message.role != AgentMessageRole.OPERATOR || !isLaidOut) return null
            val author = message.operator ?: return null
            val bubbleTop = contentContainer.top + bubbleContainer.top
            return AgentOperatorAvatarPlace(
                author = author,
                isRunStart = !isContinuingRunCell,
                isRunEnd = !isContinuedInRunCell,
                bubbleTop = bubbleTop,
                bubbleBottom = bubbleTop + bubbleContainer.height,
                alpha = contentContainer.alpha
            )
        }
    private var renderedDeeplinks: List<AgentDeeplink> = emptyList()
    private var renderedDeeplinkTint = 0
    private var renderedDeeplinkMaxWidth = 0
    private var deeplinkAnimator: AnimatorSet? = null
    private var pendingRichMessageId: String? = null

    // An answer's Markdown tables stand above the text still arriving after them while it streams: the label's key for
    // that text, which changes as the tables take more lines, and how far under the bubble's top the text starts
    private var streamedTablesKey: String? = null
    private var streamedTablesTextTop = 0

    // Switch between plain text and table blocks after the current text finishes revealing.
    private var pendingTablePresentation: (() -> Unit)? = null
    private var richTransitionAnimator: ValueAnimator? = null
    private var typingMorph: AgentTypingAnswerMorph? = null
    private var isRenderingEnabled = true
    private var richContentWidth = 0
    private var renderedRichKey: RichRenderKey? = null
    private var shownTextKey: AgentMessageTextCache.TextKey? = null

    private data class RichRenderKey(
        val messageId: String,
        val blocks: List<MarkdownParser.Block>,
        val contentWidth: Int,
        val codeColor: Int,
        val textColor: Int,
        val separatorColor: Int,
        val detectsUrls: Boolean,
        val isStreaming: Boolean
    )

    // The menu, and with it the reactions, waits until the answer is written out: its stream has ended and its text has
    // finished appearing
    private val isCopyable: Boolean
        get() {
            val msg = currentMessage ?: return false
            return msg.hasText && !isStreamingCell && !messageLabel.isRevealAnimating
        }

    private fun updateMenuAccess() {
        bubbleContainer.isHapticFeedbackEnabled = isCopyable
        // TalkBack offers the message's menu as "More actions"
        ViewCompat.replaceAccessibilityAction(
            bubbleContainer,
            AccessibilityNodeInfoCompat.AccessibilityActionCompat.ACTION_LONG_CLICK,
            LocaleController.getString("More actions").takeIf { isCopyable },
            if (isCopyable) {
                AccessibilityViewCommand { _, _ ->
                    requestCopyMenu(touch = null)
                    true
                }
            } else {
                null
            }
        )
    }

    fun setRenderingActive(active: Boolean) {
        isRenderingEnabled = active
        messageLabel.setRenderingActive(active)
        richMessageView.setRenderingActive(active)
        typingIndicator.setRenderingActive(active)
        updateRenderingAnimations()
    }

    private fun updateRenderingAnimations() {
        val active = isRenderingEnabled && isAttachedToWindow
        if (active) {
            insertAnimation?.start()
            scheduleInsertAnimation()
        } else {
            // Retain the spring's value and velocity until rendering resumes
            insertAnimation?.cancel()
        }
        sentMorph?.setPaused(!active)
        typingMorph?.setPaused(!active)
        for (animator in arrayOf(richTransitionAnimator, deeplinkAnimator, riseAnimator)) {
            if (active) animator?.resume() else animator?.pause()
        }
    }

    /**
     * [hasFollowupsBelow]: suggestions hang from the bubble, which then has no tail. [areActionsDisabled]: inactive
     * actions show without responding to taps, as unavailable suggestions do. [hasAuthor]: an incoming message names
     * its author over the bubble. [isContinuedInRun], [isContinuingRun]: the next or the previous message is of its
     * run, as Telegram merges a sender's messages; only the last of a run has a tail.
     */
    fun configure(
        message: AgentMessage,
        recyclerWidth: Int,
        publishesAnswerLinks: Boolean,
        shouldAnimate: Boolean = false,
        hasFollowupsBelow: Boolean = false,
        areActionsDisabled: Boolean = false,
        hasAuthor: Boolean = false,
        isContinuedInRun: Boolean = false,
        isContinuingRun: Boolean = false
    ) {
        val previousMessageId = currentMessage?.id
        if (previousMessageId != message.id) {
            onContentSettled = null
            insertAnimationTargetHeight = 0
            cancelTypingMorph()
            resetRichMessagePresentation()
        }
        currentMessage = message
        isContinuedInRunCell = isContinuedInRun
        isContinuingRunCell = isContinuingRun
        val isOutgoing = message.role == AgentMessageRole.USER
        isOutgoingCell = isOutgoing
        // An operator's bubbles stand past their avatar's column
        val isOperator = message.role == AgentMessageRole.OPERATOR
        isOperatorCell = isOperator
        val isAuthorShown = hasAuthor && !isOutgoing
        authorView.isVisible = isAuthorShown
        if (isAuthorShown) authorView.configure(message.operator)
        (authorView.layoutParams as FrameLayout.LayoutParams).let { authorParams ->
            // In an operator's bubble the author stands where its text does
            val marginStart = if (isOperator) TAIL_SIDE_TEXT_INSET.dp else 0
            val marginEnd = if (isOperator) BUBBLE_TEXT_INSET.dp else 0
            if (authorParams.marginStart != marginStart || authorParams.marginEnd != marginEnd) {
                authorParams.marginStart = marginStart
                authorParams.marginEnd = marginEnd
                authorView.layoutParams = authorParams
            }
        }
        textTopInset =
            if (isAuthorShown) AGENT_MESSAGE_AUTHOR_TEXT_TOP else BUBBLE_TEXT_VERTICAL_INSET
        (richMessageView.layoutParams as FrameLayout.LayoutParams).let { richParams ->
            val topMargin = (textTopInset - BUBBLE_TEXT_VERTICAL_INSET).dp
            if (richParams.topMargin != topMargin) {
                richParams.topMargin = topMargin
                richMessageView.layoutParams = richParams
            }
        }
        // The role id sits on the cell, which stays visible when an answer has
        // no bubble, and marks an answer that is still streaming apart.
        id = when {
            isOutgoing -> UIComponentsR.id.agent_message_user
            message.isStreaming -> UIComponentsR.id.agent_message_streaming
            else -> UIComponentsR.id.agent_message_assistant
        }
        val detectsUrls = !message.isPlainText && (isOutgoing || !publishesAnswerLinks)
        val showTyping = (message.isStreaming || message.isStopping) && !message.hasText
        val wasStreaming = isStreamingCell
        val shouldAnimateInsert = shouldAnimate && !wasStreaming
        isInsertAnimationPending = shouldAnimateInsert
        isStreamingCell = message.isStreaming
        val hasDeeplinks = message.deeplinks.isNotEmpty()
        val wasShowingTypingForSameMessage = previousMessageId == message.id &&
            typingIndicator.isVisible && typingMorph == null
        if (message.isStreaming) {
            pendingDeeplinkAnimationIds.add(message.id)
        }
        val animateDeeplinks = hasDeeplinks && !message.isStreaming &&
            pendingDeeplinkAnimationIds.contains(message.id)
        if (!message.isStreaming && !hasDeeplinks) {
            pendingDeeplinkAnimationIds.remove(message.id)
        }
        val showDeeplinks = hasDeeplinks && !message.isStreaming

        if (showTyping) {
            cancelTypingMorph()
            messageLabel.visibility = GONE
            typingIndicator.visibility = VISIBLE
            typingIndicator.setStopped(message.isStopping)
            typingIndicator.setStatus(
                message.activityText ?: getAgentAnalyzingRequestText(),
                isAnimated = previousMessageId == message.id
            )
            if (revealedTypingMessageIds.add(message.id)) {
                if (revealedTypingMessageIds.size > REVEALED_TYPING_LIMIT) {
                    revealedTypingMessageIds.remove(revealedTypingMessageIds.first())
                }
                typingIndicator.revealStatus()
            }
            bubbleContainer.alpha = 0f
        } else {
            messageLabel.visibility = VISIBLE
            if (!wasShowingTypingForSameMessage && typingMorph == null) {
                typingIndicator.visibility = GONE
                bubbleContainer.alpha = 1f
            }
        }
        val avatarColumn = if (isOperator) AGENT_OPERATOR_AVATAR_COLUMN.toFloat() else 0f
        val incomingTextWidth =
            (recyclerWidth - (2 * INCOMING_TEXT_INSET + avatarColumn).dp.roundToInt())
                .coerceAtLeast(1)
        // As wide as the bubble may be between its margins, so the text wraps where the bubble
        // ends; an answer's text runs between the screen's margins
        val messageMaxWidth = when {
            isOutgoing -> {
                val inset = TAIL_TIP_INSET + OUTGOING_OPPOSITE_INSET
                (recyclerWidth - inset.dp.roundToInt()).coerceAtLeast(1)
            }

            isOperator -> {
                val inset = TAIL_TIP_INSET + avatarColumn + OPERATOR_OPPOSITE_INSET
                (recyclerWidth - inset.dp.roundToInt()).coerceAtLeast(1)
            }

            else -> incomingTextWidth
        }
        val richBlocks = if (
            message.role == AgentMessageRole.ASSISTANT &&
            (!message.isStreaming || message.tableReferences.isNotEmpty())
        ) {
            richBlocksFor(message)
        } else {
            null
        }
        // An answer's Markdown tables show as tables from their first rows while it streams, as Classic shows them, and
        // keep their place once it ends until the text after them has revealed
        val streamedTables = if (
            message.role == AgentMessageRole.ASSISTANT && !message.isPlainText &&
            message.tableReferences.isEmpty() &&
            (
                message.isStreaming || pendingTablePresentation != null ||
                    streamedTablesKey?.startsWith("${message.id}#") == true
                )
        ) {
            MarkdownParser.splitStreamingTables(
                message.formatText(),
                isComplete = !message.isStreaming
            )
        } else {
            null
        }

        updateBubbleBackground(
            isOutgoing = isOutgoing,
            hasActions = !isOutgoing && showDeeplinks,
            hasTail = !hasFollowupsBelow && !isContinuedInRun,
            isSameMessage = previousMessageId == message.id
        )
        bubbleDrawable?.let {
            it.isContinuingRun = isContinuingRun
            it.isContinuedInRun = isContinuedInRun
        }
        val topMargin = if (isContinuingRun) RUN_ROW_MARGIN else ROW_MARGIN
        val bottomMargin = if (isContinuedInRun) RUN_ROW_MARGIN else ROW_MARGIN
        if (isOutgoing) {
            messageLabel.setTextColor(WColor.TextOnTint.color)
            messageLabel.setPaddingDpLocalized(
                BUBBLE_TEXT_INSET,
                BUBBLE_TEXT_VERTICAL_INSET,
                TAIL_SIDE_TEXT_INSET,
                BUBBLE_TEXT_VERTICAL_INSET
            )
            messageLabel.maxWidth = messageMaxWidth
            deeplinkContainer.visibility = GONE

            setConstraints {
                constrainedWidth(contentContainer.id, true)
                toTop(contentContainer, topMargin)
                toBottom(contentContainer, bottomMargin)
                toEnd(contentContainer, TAIL_TIP_INSET)
                toStart(contentContainer, OUTGOING_OPPOSITE_INSET)
                setHorizontalBias(contentContainer.id, 1f)
            }
        } else {
            messageLabel.setTextColor(WColor.PrimaryText.color)
            messageLabel.setPaddingDpLocalized(
                if (isOperator) TAIL_SIDE_TEXT_INSET else 0,
                textTopInset,
                if (isOperator) BUBBLE_TEXT_INSET else 0,
                BUBBLE_TEXT_VERTICAL_INSET
            )
            messageLabel.maxWidth = messageMaxWidth

            setupDeeplinks(
                if (showDeeplinks) message.deeplinks else emptyList(),
                incomingTextWidth,
                animateDeeplinks
            )
            for (index in 0 until deeplinkContainer.childCount) {
                deeplinkContainer.getChildAt(index).apply {
                    isEnabled = !areActionsDisabled
                    isClickable = !areActionsDisabled
                }
            }

            setConstraints {
                constrainedWidth(contentContainer.id, true)
                toTop(contentContainer, topMargin)
                toBottom(contentContainer, bottomMargin)
                if (isOperator) {
                    toStart(contentContainer, TAIL_TIP_INSET + avatarColumn)
                    toEnd(contentContainer, OPERATOR_OPPOSITE_INSET)
                } else {
                    toStart(contentContainer, INCOMING_TEXT_INSET)
                    toEnd(contentContainer, INCOMING_TEXT_INSET)
                }
                setHorizontalBias(contentContainer.id, 0f)
                constrainedWidth(typingIndicator.id, true)
                toTop(typingIndicator, ROW_MARGIN)
                // Its icon and text line up with the answers' text
                toStart(typingIndicator, INCOMING_TEXT_INSET)
                toEnd(typingIndicator, 10f)
                setHorizontalBias(typingIndicator.id, 0f)
            }
        }

        if (!showTyping) {
            val codeColor =
                if (isOutgoing) {
                    WColor.TextOnTint.color.colorWithAlpha(
                        204
                    )
                } else {
                    agentCodeColor
                }
            val linkColor = if (isOutgoing) WColor.TextOnTint.color.colorWithAlpha(204) else null
            if (streamedTables != null && streamedTables.settledLineCount > 0) {
                showStreamedTables(
                    message,
                    streamedTables,
                    richBlocks,
                    messageMaxWidth,
                    codeColor,
                    linkColor,
                    detectsUrls
                )
            } else {
                pendingTablePresentation = null
                streamedTablesKey = null
                streamedTablesTextTop = 0
                if (richBlocks == null || message.tableReferences.isEmpty()) {
                    val source = streamedTables?.arrivingText ?: message.formatText()
                    val textKey = if (message.isStreaming) {
                        null
                    } else {
                        AgentMessageTextCache.TextKey(
                            message.id,
                            source,
                            codeColor,
                            linkColor,
                            detectsUrls,
                            messageLabel.textSize
                        )
                    }
                    // The same finished text keeps its layout
                    if (textKey == null || textKey != shownTextKey) {
                        val text =
                            makeMessageText(
                                message,
                                source,
                                textKey,
                                codeColor,
                                linkColor,
                                detectsUrls
                            )
                        messageLabel.setTextWithReveal(
                            text,
                            isStreaming = message.isStreaming && !isOutgoing && richBlocks == null,
                            key = message.id
                        )
                        shownTextKey = textKey
                    }
                } else {
                    messageLabel.finishReveal(message.id)
                }

                if (richBlocks == null) {
                    showPlainMessage()
                } else {
                    configureRichMessage(
                        message.id,
                        richBlocks,
                        messageMaxWidth,
                        codeColor,
                        detectsUrls,
                        isStreaming = message.isStreaming
                    )
                    if (messageLabel.isRevealAnimating && message.tableReferences.isEmpty()) {
                        pendingRichMessageId = message.id
                    } else if (richTransitionAnimator == null) {
                        showRichMessage(animate = false)
                    }
                }
            }
        }

        bubbleContainer.isVisible = message.hasVisibleBubble
        bubbleContainer.minimumHeight = MIN_BUBBLE_HEIGHT.dp
        bubbleContainer.minimumWidth = MIN_BUBBLE_WIDTH.dp
        // A very short question sits in the middle of its bubble; a caption starts under the pictures
        val labelGravity = if (isOutgoing && message.attachments.isEmpty()) {
            Gravity.CENTER_HORIZONTAL
        } else {
            Gravity.START
        }
        (messageLabel.layoutParams as FrameLayout.LayoutParams).let { labelParams ->
            if (labelParams.gravity != labelGravity) {
                labelParams.gravity = labelGravity
                messageLabel.layoutParams = labelParams
            }
        }
        layoutAttachments(message, isOutgoing, messageMaxWidth)

        updateReaction(message, isSameMessage = previousMessageId == message.id)
        updateMenuAccess()
        if (!showTyping && wasShowingTypingForSameMessage) morphFromTypingIndicator()

        if (shouldAnimateInsert) {
            setInsertAppearance(alpha = 0f, scale = 0.8f)
            updateLayoutParams { height = 1 }
            scheduleInsertAnimation()
        } else {
            finishInsertAnimation()
            setInsertAppearance(alpha = 1f, scale = 1f)
            updateLayoutParams { height = WRAP_CONTENT }
            if (onInsertAnimationStarted != null) {
                notifyInsertAnimationStarted(measureExpandedHeight())
            }
            notifyInsertAnimationFinished()
        }
    }

    /**
     * Shows how the message's files upload, with a cross that cancels, or, once they failed, a red mark with why under
     * the bubble; null for a message with no files on their way
     */
    internal fun setAttachmentUpload(upload: AgentAttachmentUpload?) {
        attachmentsView.setUpload(upload)
        val failure = upload?.failure
        if (failure == uploadFailure) return
        uploadFailure = failure
        uploadFailureLabel.visibility = if (failure == null) GONE else VISIBLE
        if (failure == null) return
        uploadFailureLabel.text = failure.text
        uploadFailureLabel.setTextColor(WColor.Red.color)
        uploadFailureLabel.isClickable = failure.canRetry
        val badge = ContextCompat.getDrawable(context, IconsR.drawable.ic_warning_red_14)?.apply {
            setBounds(0, 0, UPLOAD_FAILURE_BADGE.dp, UPLOAD_FAILURE_BADGE.dp)
        }
        uploadFailureLabel.setCompoundDrawablesRelative(badge, null, null, null)
    }

    /** Where the picture [attachmentId] of the message flies to the viewer from */
    internal fun makeAttachmentImageSource(attachmentId: String): MediaViewerVC.Source? =
        attachmentsView.makeImageSource(attachmentId, menuRows())

    // The pictures, videos and files stand at the bubble's top, its text, if any, under them as their caption
    private fun layoutAttachments(message: AgentMessage, isOutgoing: Boolean, bubbleMaxWidth: Int) {
        val attachments = message.attachments
        val labelParams = messageLabel.layoutParams as FrameLayout.LayoutParams
        if (attachments.isEmpty()) {
            attachmentsView.visibility = GONE
            setMessageTextTop(streamedTablesTextTop)
            return
        }
        val hasMedia = attachments.any { it.isMedia }
        val sideInset = if (hasMedia) ATTACHMENT_IMAGE_INSET else BUBBLE_TEXT_INSET
        val startInset = if (isOutgoing) sideInset else sideInset + AGENT_BUBBLE_TAIL_WIDTH
        val endInset = if (isOutgoing) sideInset + AGENT_BUBBLE_TAIL_WIDTH else sideInset
        val verticalInset =
            if (hasMedia) ATTACHMENT_IMAGE_INSET else ATTACHMENT_FILE_VERTICAL_INSET
        val top = if (authorView.isVisible) AGENT_MESSAGE_AUTHOR_TEXT_TOP else verticalInset
        val maxWidth = (bubbleMaxWidth - (startInset + endInset).dp).coerceAtLeast(1)
        val height = attachmentsView.configure(attachments, maxWidth, isOutgoing)
        attachmentsView.visibility = VISIBLE
        attachmentsView.updateLayoutParams<FrameLayout.LayoutParams> {
            topMargin = top.dp
            bottomMargin = verticalInset.dp
            marginStart = startInset.dp
            marginEnd = endInset.dp
        }
        val hasCaption = message.text.isNotEmpty()
        messageLabel.visibility = if (hasCaption) VISIBLE else GONE
        // The caption wraps where the pictures and videos end
        if (hasMedia) {
            messageLabel.maxWidth =
                minOf(bubbleMaxWidth, attachmentsView.gridWidth + (startInset + endInset).dp)
        }
        labelParams.topMargin =
            top.dp + height + ATTACHMENT_CAPTION_GAP.dp - messageLabel.paddingTop
        messageLabel.layoutParams = labelParams
    }

    /** Suggestions came to hang from the bubble, or went */
    fun setHasFollowupsBelow(hasFollowupsBelow: Boolean) {
        val drawable = bubbleDrawable ?: return
        tailMorph.update(
            drawable,
            hasTail = !hasFollowupsBelow && !isContinuedInRunCell,
            canAnimate = true
        )
    }

    // The user's and an operator's messages keep their bubbles, and the Agent's answers have none
    private val bubbleColor: Int
        get() = when {
            isOutgoingCell -> WColor.Tint.color
            isOperatorCell -> agentIncomingBubbleColor
            else -> Color.TRANSPARENT
        }

    // An answer has no bubble, so its link's preview shows on the fill an operator's bubble has
    private val linkPreviewColor: Int
        get() = bubbleColor.takeIf { Color.alpha(it) > 0 } ?: agentIncomingBubbleColor

    /** Keeps the bubble's drawable across rebinds of a message, so its tail can move into its corner and back */
    private fun updateBubbleBackground(
        isOutgoing: Boolean,
        hasActions: Boolean,
        hasTail: Boolean,
        isSameMessage: Boolean
    ) {
        val current = bubbleDrawable
        val canReuse = current != null && isSameMessage &&
            renderedBubbleShape == (isOutgoing to hasActions)
        if (!canReuse) {
            tailMorph.cancel()
            bubbleDrawable =
                AgentBubbleDrawable(isOutgoing, hasActions, isTailless = !hasTail).also {
                    it.setBubbleColor(bubbleColor)
                    bubbleContainer.background = it
                }
            renderedBubbleShape = isOutgoing to hasActions
            return
        }
        val drawable = checkNotNull(current)
        drawable.setBubbleColor(bubbleColor)
        tailMorph.update(drawable, hasTail, canAnimate = true)
    }

    private fun setInsertAppearance(alpha: Float, scale: Float) {
        for (view in arrayOf(contentContainer, typingIndicator)) {
            if (view !== typingIndicator || typingMorph == null) view.alpha = alpha
            view.scaleX = scale
            view.scaleY = scale
        }
    }

    // The typing row turns into the answer that takes its place, as on iOS
    private fun morphFromTypingIndicator() {
        if (!WGlobalStorage.getAreAnimationsActive() || !isAttachedToWindow) {
            finishTypingMorph()
            return
        }
        val content = if (richMessageView.isVisible && !messageLabel.isVisible) {
            richMessageView
        } else {
            messageLabel
        }
        var morph: AgentTypingAnswerMorph? = null
        morph = AgentTypingAnswerMorph(
            cell = this,
            row = typingIndicator,
            bubble = bubbleContainer,
            content = content,
            textInset = PointF(0f, textTopInset.dp.toFloat())
        ) {
            // A morph that ends as it starts calls back before it is kept
            if (morph != null && typingMorph !== morph) return@AgentTypingAnswerMorph
            typingMorph = null
            finishTypingMorph()
            notifyContentSettled()
        }
        if (morph.isFinished) return
        typingMorph = morph
        updateRenderingAnimations()
    }

    private fun cancelTypingMorph() {
        val morph = typingMorph ?: return
        typingMorph = null
        morph.cancel()
        finishTypingMorph()
    }

    private fun finishTypingMorph() {
        typingIndicator.visibility = GONE
        typingIndicator.alpha = 1f
        bubbleContainer.alpha = 1f
    }

    private fun showPlainMessage() {
        pendingRichMessageId = null
        cancelRichTransition()
        richMessageView.visibility = GONE
        richMessageView.alpha = 1f
        messageLabel.alpha = 1f
        if (!typingIndicator.isVisible) messageLabel.visibility = VISIBLE
        bubbleContainer.updateLayoutParams<LinearLayout.LayoutParams> {
            width = WRAP_CONTENT
            height = WRAP_CONTENT
        }
        renderedRichKey = null
    }

    private fun resetRichMessagePresentation() {
        showPlainMessage()
        richMessageView.removeAllViews()
        richContentWidth = 0
        streamedTablesKey = null
        streamedTablesTextTop = 0
        pendingTablePresentation = null
    }

    /**
     * Shows [blocks] in the rich view, unless it shows them already; true when it did. The tables of an answer
     * streamed in, [areTablesStreamed], reveal their cells' text as it comes.
     */
    private fun configureRichMessage(
        messageId: String,
        blocks: List<MarkdownParser.Block>,
        contentWidth: Int,
        codeColor: Int,
        detectsUrls: Boolean,
        isStreaming: Boolean,
        areTablesStreamed: Boolean = false
    ): Boolean {
        richContentWidth = contentWidth
        val renderKey = RichRenderKey(
            messageId = messageId,
            blocks = blocks,
            contentWidth = richContentWidth,
            codeColor = codeColor,
            textColor = WColor.PrimaryText.color,
            separatorColor = WColor.Separator.color,
            detectsUrls = detectsUrls,
            isStreaming = isStreaming
        )
        if (renderedRichKey == renderKey) return false
        cancelRichTransition()
        richMessageView.configure(
            blocks,
            richContentWidth,
            codeColor,
            onOpenUrl,
            detectsUrls,
            copyLongClickListener,
            copyClickListener,
            ::copyCode,
            isStreaming = isStreaming,
            fontSize = adaptiveFontSize(TEXT_SIZE),
            textLineHeight = LINE_HEIGHT,
            tableRevealKey = messageId.takeIf { areTablesStreamed }
        )
        renderedRichKey = renderKey
        return true
    }

    /**
     * Shows the answer's tables, with the text before them, as blocks, and the text after them in the label under
     * them, which reveals as it arrives. Once the answer ends and that text has revealed, the answer's [finalBlocks]
     * take their place, which show the same.
     */
    private fun showStreamedTables(
        message: AgentMessage,
        tables: MarkdownParser.StreamingTables,
        finalBlocks: List<MarkdownParser.Block>?,
        contentWidth: Int,
        codeColor: Int,
        linkColor: Int?,
        detectsUrls: Boolean
    ) {
        val key = "${message.id}#${tables.settledLineCount}"
        val blocks = MarkdownParser.parseBlocks(tables.settledText.trim('\n', '\r'))
        val intro = blocks.firstOrNull() as? MarkdownParser.Block.Text
        if (streamedTablesKey == null && intro != null && messageLabel.isRevealAnimating) {
            messageLabel.setTextWithReveal(
                makeMessageText(message, intro.value, null, codeColor, linkColor, detectsUrls),
                isStreaming = false,
                key = message.id
            )
            if (messageLabel.isRevealAnimating) {
                pendingTablePresentation = {
                    showStreamedTables(
                        message,
                        tables,
                        finalBlocks,
                        contentWidth,
                        codeColor,
                        linkColor,
                        detectsUrls
                    )
                }
                return
            }
        }
        if (key != streamedTablesKey) {
            // The text after the tables reveals from its start, without the progress of the lines they took
            messageLabel.finishReveal(streamedTablesKey ?: message.id)
            streamedTablesKey = key
        }
        val previousHeight = height
        val hasTextAfter = tables.arrivingText.isNotBlank()
        // The last table's last row arrives until text comes after it
        val hasTablesChanged = configureRichMessage(
            message.id,
            blocks,
            contentWidth,
            codeColor,
            detectsUrls,
            isStreaming = message.isStreaming && !hasTextAfter,
            areTablesStreamed = true
        )
        pendingRichMessageId = null
        cancelRichTransition()
        richMessageView.visibility = VISIBLE
        richMessageView.alpha = 1f
        messageLabel.alpha = 1f
        bubbleContainer.updateLayoutParams<LinearLayout.LayoutParams> {
            width = WRAP_CONTENT
            height = WRAP_CONTENT
        }
        if (hasTextAfter) {
            messageLabel.setTextWithReveal(
                makeMessageText(
                    message,
                    tables.arrivingText,
                    null,
                    codeColor,
                    linkColor,
                    detectsUrls
                ),
                isStreaming = message.isStreaming,
                key = key
            )
        }
        shownTextKey = null
        messageLabel.visibility = if (hasTextAfter) VISIBLE else GONE
        streamedTablesTextTop = measureStreamedTablesTextTop()
        if (message.attachments.isEmpty()) setMessageTextTop(streamedTablesTextTop)
        if (hasTablesChanged) onSizeTransitionFrame?.invoke(previousHeight)

        pendingTablePresentation = null
        if (message.isStreaming || finalBlocks == null) return
        val finish = {
            pendingTablePresentation = null
            streamedTablesKey = null
            streamedTablesTextTop = 0
            messageLabel.finishReveal(key)
            setMessageTextTop(0)
            configureRichMessage(
                message.id,
                finalBlocks,
                contentWidth,
                codeColor,
                detectsUrls,
                isStreaming = false,
                areTablesStreamed = true
            )
            showRichMessage(animate = false)
        }
        if (hasTextAfter && messageLabel.isRevealAnimating) {
            pendingRichMessageId = message.id
            pendingTablePresentation = finish
        } else {
            finish()
        }
    }

    private fun setMessageTextTop(top: Int) {
        val params = messageLabel.layoutParams as FrameLayout.LayoutParams
        if (params.topMargin != top) {
            params.topMargin = top
            messageLabel.layoutParams = params
        }
    }

    // Under the tables, as far below them as the answer's blocks stand apart
    private fun measureStreamedTablesTextTop(): Int {
        val maximumWidth =
            richContentWidth + richMessageView.paddingLeft + richMessageView.paddingRight
        richMessageView.measure(
            MeasureSpec.makeMeasureSpec(maximumWidth, MeasureSpec.AT_MOST),
            MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
        )
        val richTop = (richMessageView.layoutParams as FrameLayout.LayoutParams).topMargin
        return richTop + richMessageView.measuredHeight - richMessageView.paddingBottom +
            RICH_BLOCK_SPACING.dp - messageLabel.paddingTop
    }

    private fun richBlocksFor(message: AgentMessage): List<MarkdownParser.Block>? {
        val key = AgentMessageTextCache.BlocksKey(
            message.id,
            message.text,
            message.answerTables,
            message.tableReferences,
            message.links
        )
        return textCache.getBlocks(key) {
            buildAgentV2MessageBlocks(key.source, key.tables, key.references, key.links)
                .takeIf { blocks -> blocks.any { it !is MarkdownParser.Block.Text } }
        }
    }

    // Each label gets its own copy because it adds emoji to it
    private fun makeMessageText(
        message: AgentMessage,
        source: String,
        key: AgentMessageTextCache.TextKey?,
        codeColor: Int,
        linkColor: Int?,
        detectsUrls: Boolean
    ): CharSequence {
        if (message.isPlainText) return source
        fun parse() = MarkdownParser.parse(
            source,
            codeColor,
            linkColor,
            onOpenUrl,
            detectsUrls,
            textSize = messageLabel.textSize,
            isStreaming = message.isStreaming && message.role != AgentMessageRole.USER
        )
        if (key == null) return parse()
        return SpannableStringBuilder(textCache.getText(key, ::parse))
    }

    private fun copyCode(code: String) {
        if (ClipboardHelpers.copyToClipboard(context, "Code", code)) {
            Haptics.play(this, HapticType.LIGHT_TAP)
            onCopied?.invoke()
        }
    }

    private fun showRichMessage(animate: Boolean) {
        pendingRichMessageId = null
        val messageId = currentMessage?.id
        if (messageId == null || renderedRichKey?.messageId != messageId) {
            notifyContentSettled()
            return
        }
        cancelRichTransition()

        val maximumWidth = richContentWidth + richMessageView.paddingLeft +
            richMessageView.paddingRight
        richMessageView.measure(
            MeasureSpec.makeMeasureSpec(maximumWidth, MeasureSpec.AT_MOST),
            MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
        )
        val targetWidth = richMessageView.measuredWidth
        val targetHeight = maxOf(richMessageView.measuredHeight, bubbleContainer.minimumHeight)
        val shouldAnimate = animate && WGlobalStorage.getAreAnimationsActive() &&
            bubbleContainer.width > 0 && bubbleContainer.height > 0

        if (!shouldAnimate) {
            val previousHeight = height
            richMessageView.visibility = VISIBLE
            richMessageView.alpha = 1f
            messageLabel.visibility = GONE
            messageLabel.alpha = 1f
            bubbleContainer.updateLayoutParams<LinearLayout.LayoutParams> {
                width = WRAP_CONTENT
                height = WRAP_CONTENT
            }
            onSizeTransitionFrame?.invoke(previousHeight)
            notifyContentSettled()
            return
        }

        val startWidth = bubbleContainer.width
        val startHeight = bubbleContainer.height
        richMessageView.visibility = VISIBLE
        richMessageView.alpha = 0f
        messageLabel.visibility = VISIBLE
        messageLabel.alpha = 1f
        bubbleContainer.updateLayoutParams<LinearLayout.LayoutParams> {
            width = startWidth
            height = startHeight
        }

        val animator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            interpolator = AccelerateDecelerateInterpolator()
            addUpdateListener { valueAnimator ->
                val previousHeight = this@AgentMessageCell.height
                val progress = valueAnimator.animatedValue as Float
                richMessageView.alpha = progress
                messageLabel.alpha = 1f - progress
                bubbleContainer.updateLayoutParams<LinearLayout.LayoutParams> {
                    width = lerp(startWidth.toFloat(), targetWidth.toFloat(), progress).toInt()
                    height = lerp(startHeight.toFloat(), targetHeight.toFloat(), progress).toInt()
                }
                onSizeTransitionFrame?.invoke(previousHeight)
            }
        }
        richTransitionAnimator = animator
        animator.doOnEnd {
            if (richTransitionAnimator !== animator) return@doOnEnd
            richTransitionAnimator = null
            richMessageView.alpha = 1f
            messageLabel.visibility = GONE
            messageLabel.alpha = 1f
            bubbleContainer.updateLayoutParams<LinearLayout.LayoutParams> {
                width = WRAP_CONTENT
                height = WRAP_CONTENT
            }
            notifyContentSettled()
        }
        animator.start()
        updateRenderingAnimations()
    }

    private fun cancelRichTransition() {
        val animator = richTransitionAnimator ?: return
        richTransitionAnimator = null
        animator.cancel()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        updateRenderingAnimations()
        if (renderedRichKey != null && !isStreamingCell &&
            !messageLabel.isRevealAnimating && pendingRichMessageId == null &&
            richTransitionAnimator == null
        ) {
            showRichMessage(animate = false)
        }
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        layoutReactionBadge()
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        reactionBadge.finishAnimations()
        deeplinkAnimator?.pause()
        cancelRichTransition()
        cancelTypingMorph()
        isInsertAnimationPending = false
        finishInsertAnimation()
        setInsertAppearance(alpha = 1f, scale = 1f)
        updateLayoutParams { height = WRAP_CONTENT }
        richMessageView.alpha = 1f
        messageLabel.alpha = 1f
    }

    private fun notifyInsertAnimationStarted(targetHeight: Int) {
        val callback = onInsertAnimationStarted
        onInsertAnimationStarted = null
        callback?.invoke(targetHeight)
    }

    private fun notifyInsertAnimationFinished() {
        val callback = onInsertAnimationFinished
        onInsertAnimationFinished = null
        callback?.invoke()
    }

    private fun normalizeAgentUrl(url: String): String {
        // Server may emit deeplinks under the wrong scheme; rewrite to the active app scheme.
        return when {
            url.startsWith(MYTONWALLET_SCHEME_PREFIX) ->
                "$APP_SCHEME://" + url.removePrefix(MYTONWALLET_SCHEME_PREFIX)

            APP_SCHEME != "mtw" && url.startsWith(MTW_SCHEME_PREFIX) ->
                "$APP_SCHEME://" + url.removePrefix(MTW_SCHEME_PREFIX)

            else -> url
        }
    }

    private fun setupDeeplinks(deeplinks: List<AgentDeeplink>, maxWidth: Int, animate: Boolean) {
        if (deeplinks.isEmpty()) {
            cancelDeeplinkAnimation()
            renderedDeeplinks = emptyList()
            deeplinkContainer.removeAllViews()
            deeplinkContainer.visibility = GONE
            return
        }
        val accentColor = WColor.Tint.color
        if (deeplinks == renderedDeeplinks && accentColor == renderedDeeplinkTint &&
            maxWidth == renderedDeeplinkMaxWidth
        ) {
            deeplinkContainer.visibility = VISIBLE
            return
        }
        renderedDeeplinks = deeplinks
        renderedDeeplinkTint = accentColor
        renderedDeeplinkMaxWidth = maxWidth
        cancelDeeplinkAnimation()
        deeplinkContainer.removeAllViews()
        deeplinkContainer.visibility = VISIBLE
        val shouldAnimate = animate && WGlobalStorage.getAreAnimationsActive()
        if (shouldAnimate) {
            setDeeplinkClipping(enabled = false)
        } else if (animate) {
            currentMessage?.id?.let { pendingDeeplinkAnimationIds.remove(it) }
        }
        val labelMaxWidth = maxWidth - 34.dp
        val labelAnimators = mutableListOf<ValueAnimator>()

        for ((index, deeplink) in deeplinks.withIndex()) {
            val topRadius = ACTION_RADIUS.dp
            val bottomRadius = ACTION_RADIUS.dp

            val accentColor = WColor.Tint.color

            val label = WLabel(context).apply {
                id = UIComponentsR.id.agent_action_button
                setStyle(ACTION_TEXT_SIZE, WFont.Medium)
                setLineHeight(ACTION_LINE_HEIGHT)
                text = deeplink.title
                setTextColor(accentColor)
                gravity = Gravity.CENTER
                setPadding(16.dp, 10.dp, 16.dp, 10.dp)
                setMaxWidth(labelMaxWidth)
                isSingleLine = false

                val bgColor = (accentColor and 0x00FFFFFF) or 0x1A000000
                background = WRippleDrawable.create(
                    topRadius,
                    topRadius,
                    bottomRadius,
                    bottomRadius
                ).apply {
                    backgroundColor = bgColor
                    rippleColor = (accentColor and 0x00FFFFFF) or 0x33000000
                }
                isClickable = true

                setOnClickListener {
                    val actionId = deeplink.actionId
                    val url = deeplink.url
                    when {
                        actionId != null -> onAction?.invoke(actionId)

                        url != null -> WalletCore.notifyEvent(
                            WalletEvent.OpenUrl(
                                normalizeAgentUrl(url),
                                source = DeeplinkOpenSource.AGENT
                            )
                        )
                    }
                }
            }
            val lp = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
            lp.topMargin = ACTION_GAP.dp
            deeplinkContainer.addView(label, lp)

            if (shouldAnimate) {
                label.alpha = 0f
                label.translationY = 8f.dp
                labelAnimators.add(
                    ValueAnimator.ofFloat(0f, 1f).apply {
                        duration = AnimationConstants.VERY_QUICK_ANIMATION
                        startDelay = AnimationConstants.VERY_QUICK_ANIMATION + index * 50L
                        interpolator = AccelerateDecelerateInterpolator()
                        addUpdateListener {
                            val progress = it.animatedValue as Float
                            label.alpha = progress
                            label.translationY = 8f.dp * (1f - progress)
                        }
                    }
                )
            }
        }

        if (shouldAnimate) {
            animateDeeplinkExpansion(maxWidth, labelAnimators)
        }
    }

    private fun cancelDeeplinkAnimation() {
        val animator = deeplinkAnimator ?: return
        deeplinkAnimator = null
        animator.cancel()
        setDeeplinkClipping(enabled = true)
        deeplinkContainer.updateLayoutParams { height = WRAP_CONTENT }
    }

    private fun setDeeplinkClipping(enabled: Boolean) {
        deeplinkContainer.clipChildren = enabled
        deeplinkContainer.clipToPadding = enabled
        contentContainer.clipChildren = enabled
        contentContainer.clipToPadding = enabled
        clipChildren = enabled
    }

    private fun animateDeeplinkExpansion(maxWidth: Int, labelAnimators: List<ValueAnimator>) {
        deeplinkContainer.measure(
            MeasureSpec.makeMeasureSpec(maxWidth, MeasureSpec.AT_MOST),
            MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
        )
        val targetHeight = deeplinkContainer.measuredHeight
        deeplinkContainer.updateLayoutParams { height = 0 }
        val expansionAnimator = ValueAnimator.ofInt(0, targetHeight).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            interpolator = AccelerateDecelerateInterpolator()
            addUpdateListener { animator ->
                deeplinkContainer.updateLayoutParams { height = animator.animatedValue as Int }
            }
            doOnEnd {
                deeplinkContainer.updateLayoutParams { height = WRAP_CONTENT }
            }
        }
        val animatedMessageId = currentMessage?.id
        val animator = AnimatorSet().apply {
            playTogether(labelAnimators + expansionAnimator)
            doOnEnd {
                if (deeplinkAnimator !== this) return@doOnEnd
                deeplinkAnimator = null
                setDeeplinkClipping(enabled = true)
                animatedMessageId?.let { pendingDeeplinkAnimationIds.remove(it) }
                notifyContentSettled()
            }
        }
        deeplinkAnimator = animator
        animator.start()
        updateRenderingAnimations()
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        menuTouch.track(this, event)
        return super.dispatchTouchEvent(event)
    }

    private fun requestCopyMenu(touch: Vec2i?) {
        val messageId = currentMessage?.id ?: return
        presentAgentMenu(
            menuPresenter,
            bubbleContainer,
            touch,
            isStillShown = { isAttachedToWindow && currentMessage?.id == messageId },
            open = ::showCopyMenu
        )
    }

    private fun requestLinkMenu(source: View, url: String, touch: Vec2i?) {
        val label = source as? TextView ?: return
        val messageId = currentMessage?.id ?: return
        presentAgentMenu(
            menuPresenter,
            source,
            touch,
            isStillShown = { isAttachedToWindow && currentMessage?.id == messageId }
        ) { anchor ->
            AgentLinkMenu.present(
                source = label,
                url = url,
                touch = anchor,
                items = listOf(
                    WMenuPopup.Item(
                        io.mywallet.app_air.icons.R.drawable.ic_world_30,
                        LocaleController.getString("Open")
                    ) {
                        onOpenUrl?.invoke(url)
                    },
                    WMenuPopup.Item(
                        io.mywallet.app_air.icons.R.drawable.ic_copy_30,
                        LocaleController.getString("Copy Link")
                    ) {
                        if (ClipboardHelpers.copyToClipboard(context, "Link", url)) {
                            ToastManager.show(
                                ToastManager.Toast(text = LocaleController.getString("Link Copied"))
                            )
                        }
                    }
                ),
                bubbleColor = { linkPreviewColor },
                isStillShown = { isAttachedToWindow && currentMessage?.id == messageId },
                onVisibilityChanged = { onPopupVisibilityChanged?.invoke(it) }
            )
        }
    }

    /** Opens the message's menu from the finger at [touch], a window point, as Telegram does; null opens it at the bubble */
    private fun showCopyMenu(touch: Vec2i?) {
        val message = currentMessage ?: return
        val dateHeader = buildAgentMessageMenuHeader(context, message.date)
        val canRate = !isOutgoingCell && !isStreamingCell && message.isComplete &&
            message.sdkMessageId != null && onRate != null
        lateinit var popup: INavigationPopup
        val rows = menuRows()
        var placed: AgentMenuPlacement? = null
        var cloud: AgentReactionCloudView? = null
        val menuItems = listOfNotNull(
            dateHeader,
            WMenuPopup.Item(
                io.mywallet.app_air.icons.R.drawable.ic_copy_30,
                LocaleController.getString("Copy")
            ) {
                val text = currentMessage?.let {
                    if (it.isPlainText) it.text else AgentTextLinks.copyText(it.formatText())
                }
                if (text != null && ClipboardHelpers.copyToClipboard(
                        context,
                        "Message",
                        text
                    )
                ) {
                    Haptics.play(this@AgentMessageCell, HapticType.LIGHT_TAP)
                    onCopied?.invoke()
                }
            },
            WMenuPopup.Item(
                io.mywallet.app_air.icons.R.drawable.ic_pen,
                LocaleController.getString("Edit")
            ) {
                onEdit?.invoke()
            }.takeIf { isOutgoingCell && canEditMessage() },
            WMenuPopup.Item(
                io.mywallet.app_air.icons.R.drawable.ic_regenerate,
                LocaleController.getString("Regenerate")
            ) {
                onRegenerate?.invoke()
            }.takeIf { !isOutgoingCell && canRegenerateMessage() },
            WMenuPopup.Item(
                io.mywallet.app_air.icons.R.drawable.ic_flag_30,
                LocaleController.getString("Report a Problem")
            ) {
                onReportProblem?.invoke()
            }.takeIf { !isOutgoingCell && !isStreamingCell && canReportProblem() }
        )
        onPopupVisibilityChanged?.invoke(true)
        popup = WMenuPopup.present(
            bubbleContainer,
            menuItems,
            positioning = WMenuPopup.Positioning.BELOW,
            backdropStyle = WMenuPopup.BackdropStyle.Dimmed,
            // The corner emoji shows over the dim with the bubble, without the chat around it
            windowBackgroundStyle = buildAgentMenuBackdrop(
                buildBubbleCutoutPath(),
                rows,
                lifted = reactionBadge.liftEmoji(rows)
            ),
            onWillDismiss = {
                onPopupVisibilityChanged?.invoke(false)
                cloud?.animateOut()
            },
            onDidDismiss = { cloud?.animateOut() },
            placement = buildAgentMenuPlacement(
                this,
                bubbleContainer,
                touch,
                hasCloud = canRate,
                visibleTop = rows.first
            ) { placed = it }
        )
        val menuPlacement = placed ?: return
        val cloudPlacement = menuPlacement.cloud ?: return
        val shownCloud = AgentReactionCloudView(
            context,
            message.feedback,
            isRightToLeft,
            cloudPlacement.bumpCenterX
        ) { option ->
            // Choosing the answer's reaction again takes it back
            val feedback = option.takeUnless { it == message.feedback }
            val chosenCloud = cloud
            val toast = reactionToasts.await(
                message.id,
                feedback,
                message.operator != null,
                ::showFirstReactionToast
            )
            if (feedback != null && chosenCloud != null) {
                startFlight(message.id, feedback, chosenCloud, toast)
            }
            onRate?.invoke(message.id, feedback) { isSaved ->
                if (isSaved) toast?.confirmSave() else toast?.cancel()
            }
            // Without a flight, the tap of its hit plays as the emoji appears on the corner; a withdraw is silent
            if (feedback != null && reactionFlight == null) {
                Haptics.play(this@AgentMessageCell, HapticType.LIGHT_TAP)
                toast?.land()
            }
            popup.dismiss()
        }
        cloud = shownCloud
        val menuSurface = (dateHeader.config as? WMenuPopup.Item.Config.CustomView)
            ?.customView
            ?.findMenuSurface()
        showReactionCloud(shownCloud, cloudPlacement.frame, menuPlacement, menuSurface)
    }

    private val isRightToLeft: Boolean get() = layoutDirection == LAYOUT_DIRECTION_RTL

    /**
     * Shows the reaction cloud at [frame], a window rect, over the open menu at [menu], and moves it with [menuSurface]
     * as the menu appears and goes
     */
    private fun showReactionCloud(
        cloud: AgentReactionCloudView,
        frame: AgentReactionFrame,
        menu: AgentMenuPlacement,
        menuSurface: View?
    ) {
        val host = PopupHelpers.popupHost ?: return
        val hostLocation = host.getLocationInWindow()
        host.addView(
            cloud,
            FrameLayout.LayoutParams(
                frame.right - frame.left,
                frame.bottom - frame.top,
                Gravity.TOP or Gravity.LEFT
            ).apply {
                leftMargin = frame.left - hostLocation.x - host.paddingLeft
                topMargin = frame.top - hostLocation.y - host.paddingTop
            }
        )
        // The menu's surface rests where the menu was placed, less the host's padding
        menuSurface?.let {
            cloud.follow(
                it,
                (menu.left - host.paddingLeft).toFloat(),
                (menu.top - host.paddingTop).toFloat()
            )
        }
        cloud.animateIn()
    }

    /**
     * The chosen [feedback] flies from the [cloud] to the corner of the answer [messageId], as Telegram's does, with
     * motion. The corner keeps what it shows until the icon lands; then the icon goes on there as the emoji.
     */
    private fun startFlight(
        messageId: String,
        feedback: AgentAnswerFeedback,
        cloud: AgentReactionCloudView,
        toast: AgentReactionToasts.Awaited?
    ) {
        cancelReactionFlight()
        val host = PopupHelpers.popupHost ?: return
        if (!WGlobalStorage.getAreAnimationsActive() || findReactionBadgeCenter() == null) return
        val source = cloud.release(feedback) ?: return
        lateinit var flight: AgentReactionFlightView
        flight = AgentReactionFlightView(
            feedback,
            host,
            source,
            target = ::findReactionBadgeCenter,
            onHit = {
                if (isLanding(flight, messageId)) {
                    reactionBadge.makeWay(feedback)
                    toast?.land()
                }
            }
        ) { landReaction(flight, messageId) }
        reactionFlight = flight
    }

    // A reaction the user chose has landed on the corner and is saved: the first like and the first dislike explain
    // themselves
    private fun showFirstReactionToast(feedback: AgentAnswerFeedback, key: String) {
        onReactionToast?.invoke(feedback, LocaleController.getString(key))
    }

    private fun isLanding(flight: AgentReactionFlightView, messageId: String): Boolean =
        reactionFlight === flight && currentMessage?.id == messageId

    // The reaction that went on as the corner emoji has played: the corner shows it at rest
    private fun landReaction(flight: AgentReactionFlightView, messageId: String) {
        if (!isLanding(flight, messageId)) return
        reactionFlight = null
        reactionBadge.show(flight.feedback)
    }

    // A reaction called off on its way leaves the corner with the reaction the corner was to show, at rest
    private fun cancelReactionFlight() {
        val flight = reactionFlight ?: return
        reactionFlight = null
        flight.cancel()
        reactionBadge.show(reactionBadge.feedback)
    }

    /** The centre of the corner emoji in the window */
    private fun findReactionBadgeCenter(): PointF? {
        if (!isAttachedToWindow || !bubbleContainer.isShown) return null
        val bubble = bubbleContainer.getLocationInWindow()
        val (x, y) = agentReactionBadgeCenter(
            bubble.x,
            bubble.x + bubbleContainer.width,
            bubble.y + bubbleContainer.height,
            isRightToLeft,
            resources.displayMetrics.density
        )
        return PointF(x.toFloat(), y.toFloat())
    }

    /**
     * Shows the answer's reaction on its corner: at once for another message or one off the screen, else as it
     * changed. A reaction the user just chose waits for its flight from the cloud.
     */
    private fun updateReaction(message: AgentMessage, isSameMessage: Boolean) {
        val feedback = message.shownReaction
        updateReactionDescription(feedback)
        if (!isSameMessage || reactionFlight?.feedback != feedback) cancelReactionFlight()
        val change = agentReactionChange(
            shown = reactionBadge.feedback,
            next = feedback,
            isSameMessage = isSameMessage,
            isOnScreen = isAttachedToWindow,
            canAnimate = WGlobalStorage.getAreAnimationsActive(),
            flying = reactionFlight?.feedback
        )
        when (change) {
            AgentReactionChange.NONE -> Unit
            AgentReactionChange.SHOW -> reactionBadge.show(feedback)
            AgentReactionChange.FADE -> reactionBadge.fade(feedback)
            AgentReactionChange.AWAIT_LANDING -> reactionBadge.awaitLanding(feedback!!)
            AgentReactionChange.SWAP -> reactionBadge.swap(feedback!!)
            AgentReactionChange.WITHDRAW -> reactionBadge.withdraw()
        }
    }

    // The bubble's text says which reaction the answer carries
    private fun updateReactionDescription(feedback: AgentAnswerFeedback?) {
        val description = feedback?.let {
            LocaleController.getString(
                when (it) {
                    AgentAnswerFeedback.LIKE -> "Liked"
                    AgentAnswerFeedback.DISLIKE -> "Disliked"
                }
            )
        }
        ViewCompat.setStateDescription(messageLabel, description)
        richMessageView.getChildAt(0)?.let { ViewCompat.setStateDescription(it, description) }
    }

    // The emoji's centre sits on the bubble's bottom trailing corner
    private fun layoutReactionBadge() {
        val bubbleLeft = contentContainer.left + bubbleContainer.left
        val bubbleTop = contentContainer.top + bubbleContainer.top
        val (x, y) = agentReactionBadgeCenter(
            bubbleLeft,
            bubbleLeft + bubbleContainer.width,
            bubbleTop + bubbleContainer.height,
            isRightToLeft,
            resources.displayMetrics.density
        )
        val left = (x - reactionBadge.emojiCenterX).roundToInt()
        val top = (y - reactionBadge.emojiCenterY).roundToInt()
        reactionBadge.layout(
            left,
            top,
            left + reactionBadge.measuredWidth,
            top + reactionBadge.measuredHeight
        )
    }

    // An answer without a bubble comes out of the dim as a rounded card, without a tail
    private fun buildBubbleCutoutPath(): Path = (bubbleContainer.background as? AgentBubbleDrawable)
        ?.takeIf { Color.alpha(bubbleColor) > 0 }
        ?.buildCutoutPath(bubbleContainer)
        ?: bubbleContainer.frameAsPath(roundRadius = 21f.dp)

    private fun scheduleInsertAnimation() {
        if (!isInsertAnimationPending || !isRenderingEnabled || !isAttachedToWindow) return
        doOnPreDraw {
            if (isInsertAnimationPending && isRenderingEnabled) startInsertAnimation()
        }
    }

    private fun startInsertAnimation() {
        // Finishing an appearance under way forgets the rise asked for before this one starts
        val riseOffset = pendingRiseOffset
        finishInsertAnimation()

        val targetHeight = measureExpandedHeight()
        insertAnimationTargetHeight = targetHeight
        notifyInsertAnimationStarted(targetHeight)
        insertAnimationOnFinished = onInsertAnimationFinished
        onInsertAnimationFinished = null
        if (playSentMorph()) return
        riseOffset?.let { getOffset ->
            isInsertAnimationPending = false
            startRise(getOffset())
            return
        }
        val startHeight = (targetHeight * 0.3f).toInt().coerceAtLeast(1)
        updateLayoutParams { height = startHeight }

        insertAnimation = SpringAnimation(FloatValueHolder(startHeight.toFloat())).apply {
            setStartValue(startHeight.toFloat())
            spring = SpringForce(targetHeight.toFloat()).apply {
                stiffness = 500f
                dampingRatio = SpringForce.DAMPING_RATIO_NO_BOUNCY
            }
            addUpdateListener { _, value, _ ->
                updateLayoutParams { height = value.toInt() }
                val appearStart = targetHeight * 0.7f
                val fraction =
                    ((value - appearStart) / (targetHeight - appearStart)).coerceIn(0f, 1f)
                setInsertAppearance(lerp(0f, 1f, fraction), lerp(0.8f, 1f, fraction))
            }
            addEndListener { _, canceled, _, _ ->
                if (!canceled) finishInsertAnimation()
            }
            start()
        }
        isInsertAnimationPending = false
    }

    /**
     * A question that left the field, or a tapped suggestion, turns into its bubble in its row,
     * open at once. Returns whether it does.
     */
    private fun playSentMorph(): Boolean {
        val start = startSentMorph ?: return false
        startSentMorph = null
        setInsertAppearance(alpha = 0f, scale = 1f)
        updateLayoutParams { height = WRAP_CONTENT }
        var morph: AgentMorphClock? = null
        morph = start(this) {
            if (morph != null && sentMorph === morph) finishInsertAnimation()
        }
        val started = morph
        if (started == null) {
            setInsertAppearance(alpha = 0f, scale = 0.8f)
            return false
        }
        isInsertAnimationPending = false
        sentMorph = started
        if (started.isFinished) finishInsertAnimation()
        return true
    }

    /**
     * A question with nothing to come out of, which the chat has no room to bring up, rises into its place from under
     * the field as it fades in, in place of its row opening, as iOS's and Classic's chats bring it in. [getOffset] says
     * how far below its place it starts. Returns whether it does.
     */
    internal fun riseIntoPlace(getOffset: () -> Float): Boolean {
        val hasMorph = sentMorph != null || startSentMorph != null
        if (!WGlobalStorage.getAreAnimationsActive() || hasMorph) return false
        if (isInsertAnimationPending) {
            pendingRiseOffset = getOffset
            return true
        }
        val opening = insertAnimation ?: return false
        insertAnimation = null
        opening.cancel()
        startRise(getOffset())
        return true
    }

    private fun startRise(offset: Float) {
        updateLayoutParams { height = WRAP_CONTENT }
        setInsertAppearance(alpha = 1f, scale = 1f)
        translationY = offset
        alpha = 0f
        riseAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = RISE_DURATION_MS
            interpolator = AGENT_EASE_OUT
            addUpdateListener {
                val progress = it.animatedValue as Float
                translationY = offset * (1f - progress)
                alpha = progress
            }
            doOnEnd { animator -> if (riseAnimator === animator) finishInsertAnimation() }
            start()
        }
    }

    private fun finishInsertAnimation() {
        val animation = insertAnimation
        val morph = sentMorph
        val rise = riseAnimator
        pendingRiseOffset = null
        if (animation == null && morph == null && rise == null) return
        insertAnimation = null
        sentMorph = null
        riseAnimator = null
        animation?.cancel()
        morph?.cancel()
        rise?.cancel()
        translationY = 0f
        alpha = 1f
        setInsertAppearance(alpha = 1f, scale = 1f)
        updateLayoutParams { height = WRAP_CONTENT }
        insertAnimationTargetHeight = 0
        val onFinished = insertAnimationOnFinished
        insertAnimationOnFinished = null
        onFinished?.invoke()
        notifyContentSettled()
    }

    private fun measureExpandedHeight(): Int {
        measure(
            MeasureSpec.makeMeasureSpec((parent as? View)?.width ?: width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
        )
        return measuredHeight
    }
}
