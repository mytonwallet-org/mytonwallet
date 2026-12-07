import UIKit
import WalletContext
import WalletCore

/// The Agent's dictation in a search field, recording as the Agent's field does: holding the field's microphone records
/// while held, the circle following the finger along the field, and a tap records hands-free, the circle then being the
/// stop. The field shows the cross at its start, what letting go does, a hands-free recording's thread of light, and the
/// recognition with the glow, and the transcript becomes the query. There is nothing to send, so letting go of the held
/// microphone anywhere short of the cross puts the text in the field.
///
/// It stands over the field's content, which the field hides while `isRecordingShown`. The microphone shows while the
/// field allows it, once the user has allowed the Agent, which transcribes the recording, and while no recording is
/// under way. The consent read last, by any search field, holds until the field reads it again.
@MainActor
public final class SearchFieldDictationView: UIView {
    /// The transcript, which replaces the query
    public var onTranscript: ((String) -> Void)?
    /// `isMicrophoneShown` or `isRecordingShown` changed
    public var onAppearanceChange: (() -> Void)?
    /// The recording or its recognition ended other than by `cancel()`, with its transcript or without, having started
    /// while the field was edited, for the field to keep that focus. One started at rest leaves the keyboard away.
    public var onEnd: (() -> Void)?
    private var wasEditedAtStart = false

    /// The field allows its microphone, as while it is edited. The consent is read again each time it does, as it can
    /// be given in the Agent meanwhile.
    public var isMicrophoneAllowed = false {
        didSet {
            guard isMicrophoneAllowed != oldValue else { return }
            if isMicrophoneAllowed {
                isConsentGiven = Self.isConsentKnownGiven
                readConsent()
            }
            updateAppearance()
        }
    }

    public private(set) var isMicrophoneShown = false
    /// The recording stands over the field's content, while the finger holds the microphone, while recording
    /// hands-free and while recognizing
    public private(set) var isRecordingShown = false

    let controller: AgentDictationController
    private let microphone: UIView
    private weak var overlayHost: UIView?
    /// The field's text input: while no cross stands before the strip, as while recognizing, the strip starts where
    /// the input's text does, as the Agent's field's does
    public weak var textField: UITextField?
    private let loadConsent: @MainActor () async -> Bool
    private static var isConsentKnownGiven = false
    private var isConsentGiven = false
    /// `cancel()` ends the recording, as the field stops being edited, which then doesn't take the focus back
    private var isCancelling = false
    private var consentTask: Task<Void, Never>?
    private var state = AgentDictationState()
    private let cancelButton = UIButton(type: .custom)
    private let cancelCircleView = UIView()
    private let cancelGlyphView = UIImageView(image: AgentVoiceRecordingMetrics.cancelImage)
    private let stripView = AgentDictationStripView()
    private let glowView = AgentFieldGlowView(part: .lights)
    private let rimView = AgentFieldGlowView(part: .rim)
    private let touchView = AgentDictationTouchView()
    private let press = UILongPressGestureRecognizer()

    /// The corner radius of a capsule field, which the glow keeps to at any height
    public static let capsuleCornerRadius = CGFloat.greatestFiniteMagnitude

    /// Stands over `content`, which holds the field's own content, and records through the field's `microphone`. The
    /// recognition's glowing rim, which keeps to `field`'s shape, and the recording circle stand in `overlayHost`,
    /// above the field.
    public convenience init(field: UIView, content: UIView, overlayHost: UIView, microphone: UIView, cornerRadius: CGFloat) {
        self.init(
            field: field,
            content: content,
            overlayHost: overlayHost,
            microphone: microphone,
            cornerRadius: cornerRadius,
            controller: AgentDictationController(),
            loadConsent: { (try? await Api.getAgentV2Consent()) == true }
        )
    }

    init(
        field: UIView,
        content: UIView,
        overlayHost: UIView,
        microphone: UIView,
        cornerRadius: CGFloat,
        controller: AgentDictationController,
        loadConsent: @escaping @MainActor () async -> Bool
    ) {
        self.controller = controller
        self.microphone = microphone
        self.overlayHost = overlayHost
        self.loadConsent = loadConsent
        super.init(frame: content.bounds)
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        isHidden = true
        setupViews(cornerRadius: cornerRadius)
        glowView.frame = content.bounds
        glowView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        // Over the field's own background, which the field's content, hidden while recognizing, leaves in sight
        content.addSubview(glowView)
        content.addSubview(self)
        rimView.field = field
        overlayHost.addSubview(rimView)
        overlayHost.addSubview(touchView)

        press.minimumPressDuration = 0
        press.allowableMovement = .greatestFiniteMagnitude
        press.addTarget(self, action: #selector(handlePress(_:)))
        microphone.addGestureRecognizer(press)
        (microphone as? UIControl)?.addTarget(self, action: #selector(microphoneActivated), for: .touchUpInside)

        controller.onStateChanged = { [weak self] state in
            self?.update(state)
        }
        controller.onTranscript = { [weak self] text in
            self?.onTranscript?(text)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// Ends a recording or a recognition under way without a transcript, as when the field stops being edited
    public func cancel() {
        isCancelling = true
        controller.cancel()
        isCancelling = false
    }

    private func setupViews(cornerRadius: CGFloat) {
        glowView.cornerRadius = cornerRadius
        rimView.cornerRadius = cornerRadius

        cancelCircleView.isUserInteractionEnabled = false
        cancelCircleView.layer.cornerRadius = AgentVoiceRecordingMetrics.fieldButtonSize.height / 2
        cancelCircleView.layer.cornerCurve = .continuous
        cancelGlyphView.contentMode = .center
        cancelCircleView.addSubview(cancelGlyphView)
        cancelButton.addSubview(cancelCircleView)
        cancelButton.accessibilityLabel = lang("Cancel")
        cancelButton.accessibilityIdentifier = "search_dictation_cancel"
        cancelButton.addTarget(self, action: #selector(cancelPressed), for: .touchUpInside)
        cancelButton.isEnabled = false
        cancelButton.alpha = 0
        addSubview(stripView)
        addSubview(cancelButton)
        touchView.onStop = { [weak self] in
            self?.controller.finish()
        }
        applyCancelAppearance()
    }

    /// A recording ends with the field's screen, which can close without the field being edited, as the token picker
    /// does on a pick
    public override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil {
            cancel()
        }
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        layoutRecording()
    }

    /// The Agent's cross stands at the field's start, as far from it as from the field's top and bottom; the strip runs
    /// from after it, or from where the field's text starts while it is gone, to the field's end, its hint and voice
    /// keeping clear of the circle over the microphone
    private func layoutRecording() {
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        func directionalFrame(_ frame: CGRect) -> CGRect {
            guard isRightToLeft else { return frame }
            return CGRect(x: bounds.width - frame.maxX, y: frame.minY, width: frame.width, height: frame.height)
        }
        let height = bounds.height
        let cancelSize = AgentVoiceRecordingMetrics.fieldButtonSize
        let cancelInset = max(0, (height - cancelSize.height) / 2)
        // A touch target out to the field's edges around it
        let cancelTarget = CGRect(x: 0, y: 0, width: cancelInset + cancelSize.width + cancelInset, height: height)
        cancelButton.frame = directionalFrame(cancelTarget)
        cancelCircleView.frame = CGRect(origin: CGPoint(x: cancelInset, y: cancelInset), size: cancelSize)
        cancelGlyphView.frame = cancelCircleView.bounds
        let stripStart = cancelButton.isEnabled ? cancelInset + cancelSize.width + Self.cancelSpacing : textStart
        stripView.frame = directionalFrame(CGRect(x: stripStart, y: 0, width: max(0, bounds.width - stripStart), height: height))

        guard let overlayHost else { return }
        UIView.performWithoutAnimation {
            rimView.frame = convert(bounds, to: overlayHost)
                .insetBy(dx: -AgentFieldGlowView.rimMargin, dy: -AgentFieldGlowView.rimMargin)
        }
        let anchor = microphone.convert(CGPoint(x: microphone.bounds.midX, y: microphone.bounds.midY), to: overlayHost)
        touchView.setAnchor(anchor)
        // The held circle travels from the microphone to the cross, and letting go past halfway to it cancels. There is
        // nothing to send, so letting go anywhere short of that puts the transcript in the field.
        let cancelX = cancelButton.convert(CGPoint(x: cancelButton.bounds.midX, y: 0), to: overlayHost).x
        touchView.horizontalTravel = min(0, cancelX - anchor.x)...max(0, cancelX - anchor.x)
        controller.cancelZoneTravel = Double(abs(cancelX - anchor.x) / 2)
        controller.sendZoneTravel = .infinity
        let circleRadius = state.phase == .handsFree
            ? AgentVoiceRecordingMetrics.fieldButtonSize.height / 2
            : AgentVoiceRecordingMetrics.circleDiameter / 2
        let stripAnchor = stripView.convert(anchor, from: overlayHost)
        stripView.trailingClearance = max(0, isRightToLeft
            ? stripAnchor.x + circleRadius + Self.stripSpacing
            : stripView.bounds.width - (stripAnchor.x - circleRadius - Self.stripSpacing))
        stripView.stopCenter = stripAnchor.x
    }

    private func update(_ state: AgentDictationState) {
        let previousPhase = self.state.phase
        let wasDictating = isDictating
        self.state = state
        updateAppearance()
        isHidden = !isRecordingShown
        stripView.update(state)
        setCancelShown(state.phase == .holding && state.isHeld || state.phase == .handsFree)
        applyCancelAppearance()
        layoutRecording()
        touchView.update(state)
        let isGlowing = state.phase == .recognizing
        glowView.setGlowing(isGlowing, animated: window != nil)
        rimView.setGlowing(isGlowing, animated: window != nil)
        if !wasDictating, isDictating {
            wasEditedAtStart = textField?.isFirstResponder ?? true
        }
        if wasDictating, !isDictating, !isCancelling, wasEditedAtStart {
            onEnd?()
        }
        guard state.phase != previousPhase else { return }
        switch state.phase {
        case .handsFree:
            UIAccessibility.post(notification: .layoutChanged, argument: touchView)
        case .recognizing:
            UIAccessibility.post(notification: .layoutChanged, argument: stripView.statusAccessibilityElement)
        case .failed:
            if state.failure == .microphoneDenied {
                showDictationMicrophoneDeniedAlert()
            } else if let failure = state.failure, UIAccessibility.isVoiceOverRunning {
                UIAccessibility.post(notification: .announcement, argument: failure.accessibilityAnnouncement)
            }
        case .idle, .holding:
            break
        }
    }

    /// Recording or recognizing
    private var isDictating: Bool {
        switch state.phase {
        case .holding, .handsFree, .recognizing: true
        case .idle, .failed: false
        }
    }

    private func updateAppearance() {
        let phase = state.phase
        let isRecordingShown = phase == .holding && state.isHeld || phase == .handsFree || phase == .recognizing
        let isMicrophoneShown = isMicrophoneAllowed && isConsentGiven && !isRecordingShown
        guard isRecordingShown != self.isRecordingShown || isMicrophoneShown != self.isMicrophoneShown else { return }
        self.isRecordingShown = isRecordingShown
        self.isMicrophoneShown = isMicrophoneShown
        onAppearanceChange?()
    }

    private func readConsent() {
        consentTask?.cancel()
        let loadConsent = loadConsent
        consentTask = Task { [weak self] in
            let isGiven = await loadConsent()
            guard let self, !Task.isCancelled else { return }
            consentTask = nil
            Self.isConsentKnownGiven = isGiven
            isConsentGiven = isGiven
            updateAppearance()
        }
    }

    /// Where the field's text starts, from the field's leading edge
    private var textStart: CGFloat {
        guard let textField else { return 0 }
        let text = convert(textField.textRect(forBounds: textField.bounds), from: textField)
        return effectiveUserInterfaceLayoutDirection == .rightToLeft ? bounds.width - text.maxX : text.minX
    }

    /// The cross fades in as the touch turns out a tap or a hold, and goes once the recording is recognized, the strip
    /// making room for it and taking the room back
    private func setCancelShown(_ isShown: Bool) {
        guard isShown != cancelButton.isEnabled else { return }
        cancelButton.isEnabled = isShown
        let alpha: CGFloat = isShown ? 1 : 0
        setNeedsLayout()
        guard window != nil, UIView.areAnimationsEnabled else {
            cancelButton.alpha = alpha
            return
        }
        UIView.animate(withDuration: Self.fadeDuration, delay: 0, options: [.beginFromCurrentState]) {
            self.cancelButton.alpha = alpha
            self.layoutIfNeeded()
        }
    }

    /// The cross turns red while letting go of the held microphone would cancel, and is grey otherwise
    private func applyCancelAppearance() {
        let isHighlighted = state.phase == .holding && state.isHeld && state.holdZone == .cancel
        cancelCircleView.backgroundColor = isHighlighted ? .systemRed : AgentVoiceRecordingMetrics.fieldButtonBackgroundColor
        cancelGlyphView.tintColor = isHighlighted ? .white : .label
    }

    @objc private func handlePress(_ press: UILongPressGestureRecognizer) {
        controller.track(press, isRightToLeft: effectiveUserInterfaceLayoutDirection == .rightToLeft)
    }

    /// VoiceOver activates the microphone without a touch, which records hands-free
    @objc private func microphoneActivated() {
        guard state.phase == .idle || state.phase == .failed else { return }
        controller.startHandsFree()
    }

    @objc private func cancelPressed() {
        controller.cancel()
    }

    /// Between the cross and the hint after it, as in the Agent's field
    private static let cancelSpacing: CGFloat = 10
    /// Between the strip's hint and the circle
    private static let stripSpacing: CGFloat = 8
    private static let fadeDuration: TimeInterval = 0.2
}
