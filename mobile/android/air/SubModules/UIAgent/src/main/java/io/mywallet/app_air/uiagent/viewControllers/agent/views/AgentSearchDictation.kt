package io.mywallet.app_air.uiagent.viewControllers.agent.views

import android.annotation.SuppressLint
import android.content.Context
import android.os.SystemClock
import android.text.InputFilter
import android.view.Gravity
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewTreeObserver
import android.view.accessibility.AccessibilityManager
import android.view.animation.PathInterpolator
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.activity.OnBackPressedCallback
import androidx.core.view.isInvisible
import androidx.core.view.updateLayoutParams
import androidx.core.widget.doAfterTextChanged
import io.mywallet.app_air.uiagent.R
import io.mywallet.app_air.uiagent.agentV2.AgentDictationController
import io.mywallet.app_air.uiagent.agentV2.AgentDictationFailure
import io.mywallet.app_air.uiagent.agentV2.AgentDictationPhase
import io.mywallet.app_air.uiagent.agentV2.AgentDictationState
import io.mywallet.app_air.uiagent.agentV2.AndroidAgentDictationRecorder
import io.mywallet.app_air.uiagent.agentV2.LiveAgentV2Client
import io.mywallet.app_air.uiagent.agentV2.filterDraftEdit
import io.mywallet.app_air.uiagent.agentV2.getAgentDictationFailureText
import io.mywallet.app_air.uiagent.viewControllers.agent.requestMicrophonePermission
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.HapticType
import io.mywallet.app_air.uicomponents.helpers.Haptics
import io.mywallet.app_air.uicomponents.widgets.WFrameLayout
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.scaleIn
import io.mywallet.app_air.uicomponents.widgets.scaleOut
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2TranscriptionRequest
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.launch

private const val STRIP_HEIGHT = 48

// The field's content fades out under the recording, as the Agent's draft does
private const val INPUT_FADE_MS = 400L
private val TELEGRAM_CURVE = PathInterpolator(0.38f, 0.7f, 0.125f, 1f)

/** Lets the search [field] dictate its query into [input] as the Agent's field does; see [AgentSearchDictation] */
fun bindAgentSearchDictation(
    field: FrameLayout,
    input: EditText,
    isMicrophoneShownAtRest: Boolean
) {
    AgentSearchDictation(field, input, isMicrophoneShownAtRest)
}

/**
 * The Agent's dictation in a search field, as in the Agent's field with nothing to send. Holding the microphone at the
 * field's end records while held, and the circle follows the finger toward the cross at the field's start: letting go
 * there cancels, and anywhere else puts the transcript in the field as the query. A tap records hands-free, and the
 * circle is the stop then. While recording, the field shows the thread of light or what letting go does, and while
 * the recording becomes text, "Recognizing…" with the field's glow.
 *
 * The microphone shows while [input] has the focus and is empty, or whenever it is empty with
 * [isMicrophoneShownAtRest], as in the token pickers, the clear button taking its place once there is a query, as in
 * the system's search fields, and only once the user allowed the Agent, which the recording goes to. However a
 * recording ends, the input has the focus then if it had it as the recording started, so the microphone is there
 * again, and a recording started at rest leaves the keyboard away. Back, the input losing the focus, the app going to the background and the field leaving
 * the window cancel the recording.
 */
@SuppressLint("ViewConstructor")
internal class AgentSearchDictation(
    private val field: FrameLayout,
    private val input: EditText,
    private val isMicrophoneShownAtRest: Boolean
) : WFrameLayout(field.context),
    WThemedView,
    WalletCore.EventObserver {

    override val isTinted = true

    private val client = LiveAgentV2Client()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var consentJob: Job? = null
    private var state = AgentDictationState()

    // The input loses the focus or the field leaves the window, which ends a recording without taking the focus back
    private var isLeaving = false

    // A recording started at rest, as in a token picker, leaves the keyboard away as it ends
    private var wasFocusedAtStart = false

    private val microphone = ImageView(context).apply {
        scaleType = ImageView.ScaleType.CENTER
        isClickable = true
        isFocusable = true
        isEnabled = false
        contentDescription = LocaleController.getString("\$agent_dictation_start")
        setImageResource(R.drawable.ic_agent_microphone)
        scaleX = 0f
        scaleY = 0f
        visibility = INVISIBLE
    }
    private var isMicrophoneShown = false

    // The recording's cross at the field's start, where the search icon is: tapped, or reached by the held
    // microphone, it cancels the recording
    private val cancelButton = ImageView(context).apply {
        scaleType = ImageView.ScaleType.CENTER
        setImageResource(R.drawable.ic_agent_dictation_cancel)
        contentDescription = LocaleController.getString("Cancel")
        isClickable = true
        isFocusable = true
        scaleX = 0f
        scaleY = 0f
        visibility = GONE
        setOnClickListener { if (isCancelShown) dictation.cancel() }
    }
    private var isCancelShown = false
    private val strip = AgentDictationStrip(context)
    private val glow = AgentFieldGlowView(context)

    // The rim's bloom spills beyond the field, which clips what it holds, so the rim lies over the field in the
    // window's overlay and follows it there while it shows
    private val rim = AgentFieldGlowView(context, isRim = true)
    private var rimHost: ViewGroup? = null
    private val fieldLocation = IntArray(2)
    private val rimHostLocation = IntArray(2)
    private val rimFollower = ViewTreeObserver.OnPreDrawListener {
        if (rim.isLit) followField()
        true
    }

    private val focusListener = ViewTreeObserver.OnGlobalFocusChangeListener { oldFocus, newFocus ->
        if (oldFocus === input || newFocus === input) handleInputFocus(newFocus === input)
    }
    private val backCallback = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            dictation.cancel()
        }
    }

    private val dictation: AgentDictationController by lazy {
        AgentDictationController(
            scope = scope,
            recorderFactory = { AndroidAgentDictationRecorder(context) { dictation.cancel() } },
            requestPermission = {
                (context as? WWindow)?.topViewController?.requestMicrophonePermission() == true
            },
            transcribe = { audio ->
                client.transcribe(
                    AgentV2TranscriptionRequest(
                        audio,
                        lang = LocaleController.activeLanguage.langCode
                    )
                )
            },
            nowMs = SystemClock::elapsedRealtime,
            onStateChanged = ::render,
            onTranscript = ::setQuery,
            onFailure = ::showFailure,
            onRecordingStarted = { Haptics.play(this, HapticType.LIGHT_TAP) },
            onGestureFeedback = { Haptics.play(this, HapticType.LIGHT_TAP) },
            noSend = true
        )
    }

    // Grows out of the microphone while recording, over everything else
    private val recordingCircle = AgentDictationCircle(microphone).apply {
        // The microphone under the circle shows only what the circle leaves of it
        onCoverChanged = { cover -> microphone.alpha = 1 - cover }
        onStop = {
            if (state.phase == AgentDictationPhase.RECORDING && state.locked) dictation.finish()
        }
    }
    private val press = AgentDictationPress(
        microphone,
        getDictation = { dictation },
        shouldHoldDictation = { false }
    )

    init {
        // The recording takes the field's touches while it shows, so the input under it doesn't
        isClickable = true
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        visibility = GONE
        addView(
            strip,
            LayoutParams(MATCH_PARENT, STRIP_HEIGHT.dp, Gravity.CENTER_VERTICAL).apply {
                marginStart = STRIP_INSET.dp
                marginEnd = (FIELD_BUTTON_INSET + FIELD_BUTTON_SIZE + FIELD_TEXT_BUTTON_GAP).dp
            }
        )
        addView(
            cancelButton,
            LayoutParams(
                FIELD_BUTTON_SIZE.dp,
                FIELD_BUTTON_SIZE.dp,
                Gravity.START or Gravity.CENTER_VERTICAL
            ).apply { marginStart = FIELD_BUTTON_INSET.dp }
        )
        // While the field shows a recording, the query under it doesn't change
        input.filters = input.filters + InputFilter { _, _, _, original, start, end ->
            state.filterDraftEdit(original, start, end)
        }
        input.doAfterTextChanged { updateMicrophone() }
        updateTheme()
        field.addView(glow, 0, LayoutParams(MATCH_PARENT, MATCH_PARENT))
        field.addView(
            microphone,
            LayoutParams(
                FIELD_BUTTON_SIZE.dp,
                FIELD_BUTTON_SIZE.dp,
                Gravity.END or Gravity.CENTER_VERTICAL
            ).apply { marginEnd = FIELD_BUTTON_INSET.dp }
        )
        // Under the microphone, which keeps taking its own touches while the recording shows
        field.addView(
            this,
            field.indexOfChild(microphone),
            LayoutParams(MATCH_PARENT, MATCH_PARENT)
        )
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        (rootView as? ViewGroup)?.let { root ->
            rimHost = root
            root.overlay.add(rim)
        }
        viewTreeObserver.addOnPreDrawListener(rimFollower)
        viewTreeObserver.addOnGlobalFocusChangeListener(focusListener)
        (context as? WWindow)?.onBackPressedDispatcher?.addCallback(backCallback)
        WalletCore.registerObserver(this)
        readConsent()
        updateMicrophone()
    }

    override fun onDetachedFromWindow() {
        cancelLeaving()
        recordingCircle.detach()
        press.end()
        consentJob = null
        scope.coroutineContext.cancelChildren()
        WalletCore.unregisterObserver(this)
        backCallback.remove()
        viewTreeObserver.removeOnGlobalFocusChangeListener(focusListener)
        viewTreeObserver.removeOnPreDrawListener(rimFollower)
        rimHost?.overlay?.remove(rim)
        rimHost = null
        super.onDetachedFromWindow()
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        if (walletEvent == WalletEvent.AppBackground) dictation.onAppBackground()
    }

    private fun handleInputFocus(hasFocus: Boolean) {
        if (hasFocus) {
            readConsent()
        } else if (state.isActive) {
            cancelLeaving()
        }
        updateMicrophone()
    }

    private fun cancelLeaving() {
        isLeaving = true
        try {
            dictation.cancel()
        } finally {
            isLeaving = false
        }
    }

    /**
     * The microphone shows at once with the consent last known, and the consent is read again behind it, as the field
     * comes into the window and each time the input takes the focus, since the user may allow the Agent meanwhile
     */
    private fun readConsent() {
        consentJob?.cancel()
        consentJob = scope.launch {
            try {
                client.consent()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                return@launch
            }
            updateMicrophone()
        }
    }

    private fun render(newState: AgentDictationState) {
        val previous = state
        state = newState
        val isRecording = newState.phase == AgentDictationPhase.RECORDING
        val isRecognizing = newState.phase == AgentDictationPhase.RECOGNIZING
        // A recording that ends under the finger, as at its limit, hides the microphone, which then never hears the
        // finger lift: the hold ends here
        if (isRecognizing && press.isGesture) press.end()
        val isStripShown = isRecording || isRecognizing
        val hasStripBeenShown = previous.phase == AgentDictationPhase.RECORDING ||
            previous.phase == AgentDictationPhase.RECOGNIZING
        if (isStripShown != hasStripBeenShown) {
            fadeInput(isInputVisible = !isStripShown)
            input.isCursorVisible = !isStripShown
        }
        visibility = if (isStripShown) VISIBLE else GONE
        input.importantForAccessibility = if (isStripShown) {
            IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        } else {
            IMPORTANT_FOR_ACCESSIBILITY_AUTO
        }
        if (isRecognizing) followField()
        glow.setGlowing(isRecognizing)
        rim.setGlowing(isRecognizing)
        setCancelShown(isRecording)
        cancelButton.applyAgentDictationCancelColors(newState)
        // The held circle travels from the microphone to the cross and no further, and a hands-free recording's stop
        // stays where the microphone stands
        val fieldButtonCentre = (FIELD_BUTTON_INSET + FIELD_BUTTON_SIZE / 2).dp.toFloat()
        recordingCircle.setTravelBounds(
            cross = fieldButtonCentre,
            send = field.width - fieldButtonCentre,
            sendClearance = 0f
        )
        recordingCircle.update(newState)
        // The strip's hint keeps clear of the circle, and a hands-free recording's thread comes out of its stop
        strip.stopCenter = recordingCircle.restingDistance -
            (FIELD_BUTTON_INSET + FIELD_BUTTON_SIZE + FIELD_TEXT_BUTTON_GAP).dp
        strip.render(newState)
        backCallback.isEnabled = newState.isActive
        if (!previous.isActive && newState.isActive) wasFocusedAtStart = input.hasFocus()
        val hasEnded = previous.isActive && !newState.isActive
        if (hasEnded && !isLeaving && wasFocusedAtStart) input.requestFocus()
        updateMicrophone()
    }

    // The transcript replaces the query, with the caret after it
    private fun setQuery(text: String) {
        if (wasFocusedAtStart) input.requestFocus()
        input.setText(text)
        input.setSelection(input.length())
    }

    /** A recording produced no transcript: the circle turns red, and TalkBack hears why */
    private fun showFailure(failure: AgentDictationFailure) {
        Haptics.play(this, HapticType.ERROR)
        if (isAccessibilityEnabled()) {
            @Suppress("DEPRECATION")
            announceForAccessibility(getAgentDictationFailureText(failure))
        }
    }

    // The microphone stays under the recording circle, whose stop finishes a hands-free recording, and gives way to
    // the recognition's strip
    private fun updateMicrophone() {
        val isAllowed =
            client.isConsentKnownGiven && (isMicrophoneShownAtRest || input.hasFocus()) &&
                input.text.isNullOrEmpty()
        setMicrophoneShown(isAllowed && state.phase != AgentDictationPhase.RECOGNIZING)
        val isFinishing = state.phase == AgentDictationPhase.RECORDING && state.locked
        microphone.contentDescription = LocaleController.getString(
            if (isFinishing) "\$agent_dictation_finish" else "\$agent_dictation_start"
        )
    }

    private fun setMicrophoneShown(isShown: Boolean) {
        if (isMicrophoneShown == isShown) return
        isMicrophoneShown = isShown
        microphone.isEnabled = isShown
        if (isShown) {
            microphone.scaleIn(AnimationConstants.SUPER_QUICK_ANIMATION)
        } else {
            microphone.scaleOut(AnimationConstants.SUPER_QUICK_ANIMATION) {
                if (!isMicrophoneShown) microphone.visibility = INVISIBLE
            }
        }
    }

    // The cross grows in at the field's start, and the strip makes room for it
    private fun setCancelShown(isShown: Boolean) {
        if (isCancelShown == isShown) return
        isCancelShown = isShown
        strip.updateLayoutParams<LayoutParams> {
            marginStart = if (isShown) {
                (FIELD_BUTTON_INSET + FIELD_BUTTON_SIZE + FIELD_TEXT_BUTTON_GAP).dp
            } else {
                STRIP_INSET.dp
            }
        }
        if (isShown) {
            cancelButton.visibility = VISIBLE
            cancelButton.scaleIn(AnimationConstants.SUPER_QUICK_ANIMATION)
        } else {
            cancelButton.scaleOut(AnimationConstants.SUPER_QUICK_ANIMATION) {
                if (!isCancelShown) cancelButton.visibility = GONE
            }
        }
    }

    // The input fades out under the recording, and is back at once after it
    private fun fadeInput(isInputVisible: Boolean) {
        input.animate().cancel()
        if (isInputVisible || !isAttachedToWindow || !WGlobalStorage.getAreAnimationsActive()) {
            input.alpha = if (isInputVisible) 1f else 0f
            return
        }
        input.animate().alpha(0f).setDuration(INPUT_FADE_MS).setInterpolator(TELEGRAM_CURVE).start()
    }

    // The rim lies round the field, where the field is in the window
    private fun followField() {
        val host = rimHost ?: return
        val margin = AGENT_FIELD_RIM_MARGIN.dp.roundToInt()
        field.getLocationInWindow(fieldLocation)
        host.getLocationInWindow(rimHostLocation)
        val left = fieldLocation[0] - rimHostLocation[0] - margin
        val top = fieldLocation[1] - rimHostLocation[1] - margin
        val right = left + field.width + 2 * margin
        val bottom = top + field.height + 2 * margin
        if (rim.left != left || rim.top != top || rim.right != right || rim.bottom != bottom) {
            rim.layout(left, top, right, bottom)
        }
        rim.isInvisible = !field.isShown
        rim.alpha = field.alpha
    }

    private fun isAccessibilityEnabled(): Boolean =
        (context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager)
            ?.isEnabled == true

    override fun updateTheme() {
        microphone.setColorFilter(WColor.SecondaryText.color)
        cancelButton.applyAgentDictationCancelColors(state)
        strip.updateTheme()
        glow.updateTheme()
        rim.updateTheme()
        recordingCircle.updateTheme()
    }
}
