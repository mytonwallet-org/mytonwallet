import UIKit
import UIComponents
import WalletContext

/// A chat screen whose composer the Agent list's question field turns into during a push or pop
@MainActor
public protocol AgentComposerHandoffTarget: AnyObject {
    /// The screen's composer rides the keyboard. Going back to the list, it stays with the screen, above the keyboard
    /// that leaves with it, as Telegram's input panel does, and the list's field doesn't stand in for it.
    var isComposerOnKeyboard: Bool { get }
    /// Hides the screen's own composer while the list's field stands in for it
    func setComposerHandoffHidden(_ isHidden: Bool)
    /// Where the composer's field rests, in `window`'s coordinates, for the list's field to land on
    func getComposerHandoffFrame(in window: UIWindow) -> CGRect?
    /// The screen's composer shows Stop in Send's place, which the list's field then shows as it stands in for it
    var isComposerStopShown: Bool { get }
    func stopComposerAnswer()
}

public extension AgentComposerHandoffTarget {
    var isComposerOnKeyboard: Bool { false }
    func getComposerHandoffFrame(in window: UIWindow) -> CGRect? { nil }
    var isComposerStopShown: Bool { false }
    func stopComposerAnswer() {}
}

/// The Agent list's bottom bar: the question field, with its microphone, beside the root toolbar's search circle, and
/// support's headset beside the field once the list has chats.
///
/// The root lays the bar over its toolbar and can host the bar's glass in the toolbar's glass container, so the field,
/// the headset's circle and the search circle are one piece of Liquid Glass that flows together where they meet.
/// `morphProgress` splits the toolbar's search field into the search circle and the question field while paging to
/// the Agent tab: the question field starts as the search field's glass and parts from the circle the search field
/// shrinks into, and the composer's trailing circle takes the trailing button's place, the plus giving way to the
/// headset, or merging into the field without it.
/// The bar follows the progress on a spring, so the pieces swell through the morph and settle with a slight bounce,
/// as in Telegram.
/// `expansion` widens the field to a thread composer's full width, for focus and for the push into a chat.
@MainActor
public final class AgentListBottomBar: UIView {
    public nonisolated static let height: CGFloat = 48
    /// Glass pieces of the bar and the toolbar closer than this flow into each other. The toolbars' resting gaps,
    /// 8 pt and more, stay apart.
    public nonisolated static let glassMergeSpacing: CGFloat = 6
    /// How much the bar's glass swells at the middle of the morph
    nonisolated static let morphSwell: CGFloat = 0.2
    /// The gap between the search circle and the field
    static let spacing: CGFloat = 12

    /// The widest the root toolbar gets on any tab: as wide as a chat's composer row, the chat's content column less
    /// `sideInset` on each side, so the field lands on the composer at its width. Only wide screens reach it.
    public static func getMaximumToolbarWidth(sideInset: CGFloat) -> CGFloat {
        AgentContentLayout.maxContentWidth - 2 * sideInset
    }
    /// Telegram's bar items' spring: the morph keeps pace with the page sliding in and settles with a little overshoot.
    /// Tied to the spring's progress, the swell peaks about 0.1 s in and dips 2.5% under the size as the spring
    /// overshoots, about 0.3 s in, as Telegram's glass does.
    private static let springResponse = GlassMotion.transition.response
    private static let springDamping = GlassMotion.transition.dampingRatio

    public var onEditingChange: ((Bool) -> Void)?
    /// Editing changes for the view that hosts the bar, which moves it with the keyboard
    public var onHostEditingChange: ((Bool) -> Void)?
    public var onSend: ((String) -> Void)?
    /// The progress the bar shows on each frame of its spring, for a host whose own pieces morph along
    public var onMorphFrame: ((CGFloat) -> Void)?
    /// The field grew or shrank with its text; it grows upward, past the bar's top
    var onFieldHeightChange: (() -> Void)?
    /// `hasQuestion` changed. It comes once the changes of a moment are in, so a recognized recording that turns into
    /// its transcript doesn't report a moment without a question.
    public var onQuestionChange: (() -> Void)?

    /// The field holds a question, being recorded or recognized or as text. The host keeps the field wide over the
    /// search circle's place meanwhile, the circle away past the leading edge, as Telegram's attachment button leaves
    /// while a voice message records. A touch on the microphone moves nothing until it is a tap or a hold.
    public var hasQuestion: Bool { composerView.showsQuestion }
    private var reportedHasQuestion = false
    private var isQuestionReportScheduled = false

    /// Telegram's input panel transition, 0.4 s on its list curve, for the search circle and the field to move for a
    /// question
    public static func makeQuestionAnimator() -> UIViewPropertyAnimator {
        UIViewPropertyAnimator(duration: 0.4, timingParameters: AgentComposerMetrics.makeTelegramCubicTiming())
    }

    /// The field's height; a field taller than the bar reaches above it
    public var fieldHeight: CGFloat { max(Self.height, composerView.inputHeight) }

    /// The field's glass in the bar's coordinates
    public var fieldFrame: CGRect {
        composerView.convert(composerView.inputBackgroundFrame, to: self)
    }

    let composerView = AgentComposerView(style: .bare)
    private let plusImageView = UIImageView()
    /// The shown progress, which follows the requested one on a spring and may overshoot it
    public private(set) var morphProgress: CGFloat = 1
    /// A limit blocks new questions: the field's content is at half its opacity and sends nothing, as a chat's composer
    var isInputBlockedByLimit = false {
        didSet {
            guard isInputBlockedByLimit != oldValue else { return }
            composerView.setSendEnabled(!draftText.isEmpty && !isInputBlockedByLimit)
            applyMorph()
        }
    }
    private var targetMorphProgress: CGFloat = 1
    private var morphVelocity: CGFloat = 0
    private var lastMorphFrameTime: CFTimeInterval?
    private lazy var morphClock = GlassMotionClock(frameRateRange: nil) { [weak self] _ in self?.stepMorph() }
    /// How much wider than its trailing button the toolbar's buttons are. The field starts beside them, as the
    /// toolbar's search field does, and grows over them as they fold into the trailing button.
    public var toolbarActionsWidth: CGFloat = 0 {
        didSet {
            if toolbarActionsWidth != oldValue { setNeedsLayout() }
        }
    }
    /// The space the toolbar's buttons before its search field take. The field starts after them, as the search field
    /// does, and grows over them as they fold into the search circle.
    public var toolbarLeadingInset: CGFloat = 0 {
        didSet {
            if toolbarLeadingInset != oldValue { setNeedsLayout() }
        }
    }
    /// The bar grows out of the toolbar folded into its search circle, or folds back into it, as on News: the field
    /// shrinks into the search circle, and the trailing circle, which has no plus to give way to, folds into it too
    /// unless `keepsTrailingCircle`
    public var isGrowingFromSearchCircle = false {
        didSet {
            if isGrowingFromSearchCircle { plusImageView.alpha = 0 }
            if isGrowingFromSearchCircle != oldValue { setNeedsLayout() }
        }
    }
    /// Folding into the search circle, the trailing circle stays at the row's trailing end, where a control of the
    /// page folded to, as News's scroll button, takes its place
    public var keepsTrailingCircle = false {
        didSet {
            if keepsTrailingCircle != oldValue { setNeedsLayout() }
        }
    }
    /// How far the field is widened to a thread composer's width, as `setExpansion` set it
    public private(set) var expansion: CGFloat = 0
    private weak var glassHost: UIView?

    public var isEditing: Bool { composerView.isTextInputActive }

    var draftText: String {
        composerView.draftText?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    /// The bar's glass that lives in the host's container and takes touches there
    public var hostedGlassViews: [UIView] {
        guard glassHost != nil, !isHidden, morphProgress > 0.99 else { return [] }
        return composerView.hostedGlassViews
    }

    public override var isHidden: Bool {
        didSet { composerView.isGlassHidden = isHidden }
    }

    public override var alpha: CGFloat {
        didSet { composerView.glassAlpha = alpha }
    }

    public override init(frame: CGRect) {
        super.init(frame: frame)
        clipsToBounds = false
        accessibilityIdentifier = "AgentThreadComposer"
        composerView.translatesAutoresizingMaskIntoConstraints = true
        composerView.setSendEnabled(false)
        composerView.onDraftTextChanged = { [weak self] in
            guard let self else { return }
            composerView.setSendEnabled(!draftText.isEmpty && !isInputBlockedByLimit)
            scheduleQuestionReport()
        }
        composerView.onDictationPhaseChanged = { [weak self] in self?.scheduleQuestionReport() }
        composerView.onSend = { [weak self] in self?.send() }
        composerView.onStop = { [weak self] in
            guard let self else { return }
            handoffTarget?.stopComposerAnswer()
            applyHandoffStop()
        }
        composerView.onBeginEditing = { [weak self] in
            self?.onEditingChange?(true)
            self?.onHostEditingChange?(true)
        }
        composerView.onEndEditing = { [weak self] in
            self?.onEditingChange?(false)
            self?.onHostEditingChange?(false)
        }
        composerView.onLayoutHeightChanged = { [weak self] in
            self?.setNeedsLayout()
            self?.onFieldHeightChange?()
        }
        addSubview(composerView)

        plusImageView.image = UIImage.airBundle("UniversalSearchPlus").withRenderingMode(.alwaysTemplate)
        plusImageView.tintColor = .label
        plusImageView.contentMode = .center
        plusImageView.isUserInteractionEnabled = false
        plusImageView.isAccessibilityElement = false
        addSubview(plusImageView)
        applyMorph()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: Self.height)
    }

    public override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        // Hosted glass takes its touches in the host's container
        guard glassHost == nil, morphProgress > 0.99 else { return false }
        return composerView.frame.insetBy(dx: 0, dy: -6).contains(point)
            || composerView.point(inside: convert(point, to: composerView), with: event)
    }

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { settleMorph() }
    }

    /// Places the field's and the trailing circle's glass in `host`, the content view of the toolbar's glass container,
    /// so they merge with the toolbar's glass. Nil gives the bar its own container again.
    public func setGlassHost(_ host: UIView?) {
        glassHost = host
        composerView.setGlassHost(host)
        setNeedsLayout()
        layoutIfNeeded()
    }

    /// 0: the field and the trailing circle are the root toolbar's search field and trailing button; 1: the Agent
    /// list's field and its headset or none
    public func setMorphProgress(_ progress: CGFloat) {
        let progress = min(1, max(0, progress))
        guard progress != targetMorphProgress else { return }
        targetMorphProgress = progress
        hasFolded = false
        guard window != nil, UIView.areAnimationsEnabled, !UIAccessibility.isReduceMotionEnabled else {
            settleMorph()
            return
        }
        if !morphClock.isRunning {
            lastMorphFrameTime = nil
            morphClock.start()
        }
    }

    /// 0: the list's field beside the search circle; 1: a thread composer's full-width field. A spring may carry it a
    /// little past either end.
    public func setExpansion(_ expansion: CGFloat) {
        let expansion = min(1.15, max(-0.15, expansion))
        guard expansion != self.expansion else { return }
        self.expansion = expansion
        // Widened to a chat's composer, the field keeps Send in place as a chat's does, or Stop where the chat shows it,
        // which comes in as Stop rather than out of the arrow
        let isChatComposer = expansion > 0.5
        if isChatComposer { applyHandoffStop() }
        composerView.isSendAlwaysShown = isChatComposer
        if !isChatComposer { applyHandoffStop() }
        setNeedsLayout()
    }

    /// Routes Stop to the chat whose composer the field stands in for
    public func setHandoffTarget(_ target: (any AgentComposerHandoffTarget)?) {
        handoffTarget = target
        UIView.performWithoutAnimation {
            applyHandoffStop()
        }
    }

    private weak var handoffTarget: (any AgentComposerHandoffTarget)?

    private func applyHandoffStop() {
        composerView.setStopAvailable(handoffTarget?.isComposerStopShown == true && expansion > 0.5)
    }

    /// Search opening over the list: 0 is the bar as it rests; 1 has the field flown off past the trailing edge and
    /// the trailing circle turned into the search's close cross, which the search's own button then takes over. A spring
    /// may carry it a little past either end.
    public func setSearchHandoff(_ progress: CGFloat) {
        let flight = min(1.1, max(-0.1, progress))
        composerView.fieldHandoffOffset = flight * (bounds.width + Self.height)
        composerView.actionGlyphSwap = max(0, progress)
    }

    public func focus() {
        composerView.setDraftText(composerView.draftText ?? "", focus: true)
    }

    func clearDraft() {
        composerView.clearDraft()
        composerView.setSendEnabled(false)
        scheduleQuestionReport()
    }

    private func scheduleQuestionReport() {
        guard !isQuestionReportScheduled else { return }
        isQuestionReportScheduled = true
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            isQuestionReportScheduled = false
            guard hasQuestion != reportedHasQuestion else { return }
            reportedHasQuestion = hasQuestion
            onQuestionChange?()
        }
    }

    public func resignEditing() {
        composerView.endEditing(true)
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        let width = bounds.width
        // Positions stop at the ends; only the swell carries the spring's overshoot, so the field never reaches past
        // the search field it comes out of while it settles
        let shown = shownMorphProgress
        let progress = min(1, max(0, shown))
        // The field starts where the toolbar's search field is, beside the trailing button the trailing circle stands
        // in for, and its leading edge parts from the circle the search field shrinks into
        let listX = Self.height + Self.spacing
        // Grown out of the search circle, as on News, the field starts as the circle and widens out of it
        let restingX = isGrowingFromSearchCircle
            ? listX * progress
            : max(listX * progress, toolbarLeadingInset * (1 - Self.getSearchCircleCollapse(at: progress)))
        let minX = restingX - restingX * expansion
        let maxX = width
        // The field rests on the bar's bottom, which the host places as it places its search field, above the
        // keyboard or not
        let fieldHeight = self.fieldHeight
        composerView.frame = getDirectionalFrame(CGRect(
            x: minX,
            y: bounds.maxY - fieldHeight,
            width: max(Self.height, maxX - minX),
            height: fieldHeight
        ))
        composerView.actionCircleHold = 1 - progress
        let collapse = Self.getSearchCircleCollapse(at: progress)
        // A chat's composer has no trailing circle: the headset merges into the field as it widens to the chat's.
        // Folding into the search circle, the circle merges into the field on the way, unless a control of the page
        // takes its place.
        let foldRelease = isGrowingFromSearchCircle && !keepsTrailingCircle ? 1 - progress : 0
        composerView.actionCircleRelease = max(expansion, foldRelease)
        // Folding into the search circle, the field shrinks into it from its trailing end, along with the morph rather
        // than ahead of it, so it neither shoots out of the circle nor reaches the trailing circle while both swell.
        // Otherwise it ends where the toolbar's search field does, before the buttons that fold into the trailing
        // button.
        composerView.fieldTrailingReserve = isGrowingFromSearchCircle
            ? width * (1 - progress)
            : toolbarActionsWidth * (1 - collapse)
        composerView.glassScale = Self.swell(at: min(1.15, max(-0.1, shown)))
        // Flying out past the edge, with no control of the page at its place to fold into, the trailing circle keeps
        // its size
        composerView.isActionGlassScaleKept = isGrowingFromSearchCircle && !keepsTrailingCircle
        composerView.layoutIfNeeded()
        composerView.layoutHostedGlass()
        plusImageView.frame = getDirectionalFrame(CGRect(
            x: width - Self.height,
            y: bounds.maxY - Self.height,
            width: Self.height,
            height: Self.height
        ))
    }

    /// How far the toolbar's search field has shrunk into the search circle at `progress` of the morph. It shrinks
    /// under the question field ahead of the field's leading edge, so the two stay one piece of glass through the first
    /// half of the morph and then part, the gap between them opening as the field settles.
    public nonisolated static func getSearchCircleCollapse(at progress: CGFloat) -> CGFloat {
        1 - pow(1 - min(1, max(0, progress)), 3.5)
    }

    /// How far the field's content and the trailing circle's glyph show at `progress` of the morph: they come in over
    /// the second half, as the field parts from the circle
    public nonisolated static func getActionContent(at progress: CGFloat) -> CGFloat {
        max(0, (min(1, max(0, progress)) - 0.45) / 0.55)
    }

    /// The swell of a morphing piece: largest midway, slightly under its size while the spring overshoots
    public nonisolated static func swell(at progress: CGFloat) -> CGFloat {
        let swell = 1 + morphSwell * 4 * progress * (1 - progress)
        return min(1 + morphSwell, max(0.9, swell))
    }

    private func getDirectionalFrame(_ frame: CGRect) -> CGRect {
        guard effectiveUserInterfaceLayoutDirection == .rightToLeft else { return frame }
        return CGRect(x: bounds.width - frame.maxX, y: frame.minY, width: frame.width, height: frame.height)
    }

    private func stepMorph() {
        let now = CACurrentMediaTime()
        let elapsed = lastMorphFrameTime.map { min(1.0 / 30, now - $0) } ?? 1.0 / 60
        lastMorphFrameTime = now
        let omega = 2 * .pi / Self.springResponse
        // Substeps keep the integration stable on long frames
        let steps = 4
        let dt = CGFloat(elapsed) / CGFloat(steps)
        for _ in 0..<steps {
            let acceleration = -omega * omega * (morphProgress - targetMorphProgress)
                - 2 * Self.springDamping * omega * morphVelocity
            morphVelocity += acceleration * dt
            morphProgress += morphVelocity * dt
        }
        // Once folded back into the toolbar's search field and button, the bar stays there: swinging past would hand
        // them back and forth between the bar and the toolbar. The spring runs on for the toolbar's pieces, which
        // settle with the same slight bounce as on the way in.
        if targetMorphProgress <= 0 && morphProgress <= 0 {
            hasFolded = true
        }
        let isAtRest = abs(morphProgress - targetMorphProgress) < 0.0005 && abs(morphVelocity) < 0.005
        if isAtRest {
            settleMorph()
            return
        }
        applyMorph()
    }

    /// The bar went back into the toolbar's search field and button during the current fold
    private var hasFolded = false

    /// The progress the bar's pieces and the host follow: after folding, it doesn't come back out of the toolbar
    private var shownMorphProgress: CGFloat {
        hasFolded ? min(0, morphProgress) : morphProgress
    }

    private func settleMorph() {
        morphClock.stop()
        morphVelocity = 0
        morphProgress = targetMorphProgress
        applyMorph()
    }

    private func applyMorph() {
        let shown = shownMorphProgress
        let progress = min(1, max(0, shown))
        // The field's own content appears in the second half, as the field parts from the circle; the plus shrinks
        // away on the trailing circle before the headset grows in with it, as the header capsules swap their
        // content
        let hidden = GlassMotion.matchScale
        let plusSwap = min(1, progress / 0.35)
        let plusScale = 1 + (hidden - 1) * plusSwap
        plusImageView.alpha = isGrowingFromSearchCircle ? 0 : 1 - plusSwap
        // The plus turns a little as it goes, and back as it returns
        plusImageView.transform = progress == 0
            ? .identity
            : CGAffineTransform(rotationAngle: .pi / 4 * progress).scaledBy(x: plusScale, y: plusScale)
        let content = Self.getActionContent(at: progress)
        composerView.contentAlpha = content * (isInputBlockedByLimit ? 0.5 : 1)
        composerView.actionContentScale = hidden + (1 - hidden) * content
        composerView.isHeightUpdateSuspended = targetMorphProgress < 1 || morphProgress < 0.99
        composerView.isUserInteractionEnabled = morphProgress > 0.99
        accessibilityElementsHidden = morphProgress < 0.99
        setNeedsLayout()
        layoutIfNeeded()
        onMorphFrame?(shown)
    }

    private func send() {
        let text = draftText
        guard !text.isEmpty else { return }
        onSend?(text)
    }
}
