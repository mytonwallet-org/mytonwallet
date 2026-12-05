import SwiftUI
import UIKit
import WalletContext

/// The end of a confirmed action in place of a success screen. The confirmation goes under a veil, its pinpad sliding
/// down out of the way, and its header flies to the middle while the edge of the display glows in the colors of the
/// action's icon in Activity, as it glows while the Agent thinks, a wave of brighter light running down it as the header
/// lands. Then, as Telegram's gift flies from its sheet into the chat, the header's assets fly on into the toast that
/// opens at the bottom, landing in its picture as small pieces of them scatter, and the rest of the header fades. A tap
/// on the toast opens the details.
///
/// The overlay lives in a window of its own above the app, so the toast stays while the flow under the veil closes. The
/// veil covers the confirmation's own frame: a sheet across the window opens up into the whole window as the header
/// falls, while one in the middle, as on iPad, on iPhone Duo open and in a resized window, keeps its frame. The light
/// follows the edges of what the veil covers: the window's in any size and orientation, or the sheet's in the middle.
@MainActor
public enum SuccessToastOverlay {
    /// What the overlay shows. `header` and `screen` are views of the confirmation still on screen.
    public struct Content {
        let header: UIView?
        /// The header as the passcode screen shows it, which shows in the middle of the veil and goes into the toast
        /// when no passcode screen was there to take it from, as when a remembered passcode skips it
        let headerContent: AnyView?
        let screen: UIView?
        let colors: [UIColor]
        let title: String?
        let toast: AnyView
        let accessibilityLabel: String?

        /// `toast` is a `SuccessToastSummary`, which shows `title` above its text
        public init(header: UIView?, headerContent: AnyView? = nil, screen: UIView?, colors: [UIColor], title: String?,
                    toast: AnyView, accessibilityLabel: String? = nil) {
            self.header = header
            self.headerContent = headerContent
            self.screen = screen
            self.colors = colors
            self.title = title
            self.toast = toast
            self.accessibilityLabel = accessibilityLabel
        }
    }

    fileprivate static var current: SuccessToastWindow? {
        didSet {
            guard current == nil else { return }
            let resumed = waiters
            waiters = []
            resumed.forEach { $0.resume() }
        }
    }
    private static var waiters: [CheckedContinuation<Void, Never>] = []

    /// Takes the overlay away at once, as when the app locks, since its window is above the lock screen. The flow under
    /// the veil still closes.
    public static func dismiss() {
        current?.finish(animated: false)
    }

    /// Returns once no overlay is on screen, at once when there is none
    public static func waitUntilGone() async {
        while current != nil {
            await withCheckedContinuation { waiters.append($0) }
        }
    }

    /// Plays the transition. `onCovered` runs once the veil hides the confirmation, to close the flow under it, and
    /// `onTap` when the toast is tapped. Returns once the toast has settled.
    public static func play(_ content: Content, onCovered: @escaping () -> Void, onTap: (() -> Void)?) async {
        current?.finish(animated: false)
        guard let keyWindow = UIApplication.shared.anySceneKeyWindow, let scene = keyWindow.windowScene else {
            onCovered()
            return
        }
        let window = SuccessToastWindow(windowScene: scene, keyWindow: keyWindow, content: content, onTap: onTap)
        current = window
        await window.play(onCovered: onCovered)
    }
}

private enum Timing {
    // From the moment the action is committed, as on the page of the design
    static let flight: TimeInterval = 0.6
    /// The header's fall to the middle: quick at first, and slowing into its place in one motion
    static let fall = CAMediaTimingFunction(controlPoints: 0.22, 1, 0.36, 1)
    /// The bar above the header fades, and then the sheet opens up, so the bar's corners never stand over the opening
    /// veil's
    static let barFade: TimeInterval = 0.18
    /// Without the passcode screen's header to fly, as when a remembered passcode skips the passcode screen, the
    /// confirmation fades under the veil
    static let screenFade: TimeInterval = 0.3
    static let sheetOpening: TimeInterval = 0.55
    /// The wave of light runs down the edges as the header lands, and dies down at the bottom as the header is pulled
    /// there
    static let waveStart: TimeInterval = 0.35
    static let wave: TimeInterval = 1.3
    static let settle: TimeInterval = 0.85
    /// The flow has closed under the veil, and the toast takes its place on the screen that shows
    static let windUp: TimeInterval = 1.4
    /// The assets have stopped spinning and the wave has died down: they leave the header for the toast
    static let lift: TimeInterval = 1.66
    static let travel: TimeInterval = 0.62
    /// Between the flights of assets apart, as a swap's two coins
    static let stagger: TimeInterval = 0.06
    /// The toast starts opening this long before the assets land in it
    static let toastAhead: TimeInterval = 0.34
    static let veilOut: TimeInterval = 1.7
    /// The glow starts to fade, and is gone as the header is drawn into the toast
    static let glowOut: TimeInterval = 1.65
    static let toastLife: TimeInterval = 4
}

private final class SuccessToastWindow: UIWindow {
    private let content: SuccessToastOverlay.Content
    private let onTap: (() -> Void)?
    private let veil = UIView()
    /// A sheet across the window has opened up into the whole of it
    private var veilFillsWindow = false
    /// The faint light the wave down the edges casts across the screen as it passes
    private let sweep = UIView()
    private let sweepBand = CAGradientLayer()
    /// The confirmation as it stood, without its header: the bar above the header fades and the pinpad below it slides
    /// down
    private var screenParts: [UIView] = []
    /// The Agent's glow of the display's edge, in the action's colors
    private let glow = EdgeLightView()
    private let toast: SuccessToastView
    private var flyer: UIView?
    /// Where the header's assets stand in its live view, which fly on into the toast
    private let flight = ConfirmationAssetFlight()
    /// What stands on the assets, as stills over the header, by the asset's place, and the view that holds them, which
    /// moves as the header does
    private var attachmentStills: [Int: UIView] = [:]
    private var attachmentHolder: UIView?
    /// Keeps the header's live content alive while it flies, the stand-in's or the one in place of the passcode
    /// screen's, whose assets spin
    private var headerHost: UIHostingController<AnyView>?
    private var isSettled = false
    /// Once the toast takes its place, a tap opens what it shows, before it has settled
    private var isToastTappable = false
    private var isFinished = false
    private var hiding: Task<Void, Never>?
    private var following: Task<Void, Never>?
    private var laidOutSize: CGSize = .zero
    /// The confirmation's frame in the window as the transition starts, which the header falls to the middle of
    private var coverFrame: CGRect = .zero
    private weak var appWindow: UIWindow?
    /// The app as it stood with a sheet under the veil, kept in place while the sheet closes under it
    private var frozenApp: UIView?

    /// A tap would otherwise make it key, and the app finds the screens to present on through the key window
    override var canBecomeKey: Bool { false }

    init(windowScene: UIWindowScene, keyWindow: UIWindow, content: SuccessToastOverlay.Content, onTap: (() -> Void)?) {
        self.content = content
        self.onTap = onTap
        toast = SuccessToastView(content: AnyView(
            content.toast
                .environment(\.successToastTitle, content.title)
                .environment(\.successToastOpensDetails, onTap != nil)
        ))
        super.init(windowScene: windowScene)
        let first = content.colors.first ?? .systemBlue
        glow.colors = (first, content.colors.count > 1 ? content.colors[content.colors.count - 1] : first)
        // Above the app's screens, sheets and the toast of a long operation
        windowLevel = UIWindow.Level(rawValue: UIWindow.Level.normal.rawValue + 2)
        backgroundColor = .clear
        overrideUserInterfaceStyle = keyWindow.overrideUserInterfaceStyle
        tintColor = keyWindow.tintColor
        frame = keyWindow.frame
        toast.accessibilityLabel = content.accessibilityLabel
        toast.onTap = { [weak self] in self?.tap() }
        appWindow = keyWindow
        isHidden = false
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    /// While the transition plays, the app under it takes no touches; then only the toast does
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard !isFinished else { return nil }
        guard isSettled || isToastTappable else { return self }
        let hit = super.hitTest(point, with: event)
        if hit?.isDescendant(of: toast) == true { return hit }
        return isSettled ? nil : self
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        guard laidOutSize != .zero else { return }
        layOutToast()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard laidOutSize != .zero, bounds.size != laidOutSize else { return }
        // A turn or a resize: the light follows the new edges and the toast its new place, and the still of the app,
        // which can't follow, makes way for the app itself
        laidOutSize = bounds.size
        if let frozenApp {
            UIView.animate(withDuration: 0.2) { frozenApp.alpha = 0 }
        }
        if veilFillsWindow {
            veil.frame = bounds
        }
        glow.frame = bounds
        glow.build(in: self, cornerRadius: displayCornerRadius)
        layOutToast()
    }

    func play(onCovered: @escaping () -> Void) async {
        laidOutSize = bounds.size
        let isReduced = UIAccessibility.isReduceMotionEnabled
        veil.backgroundColor = content.screen?.backgroundColor ?? .air.sheetBackground
        veil.clipsToBounds = true
        let sheet = Self.findSheetCard(of: content.screen) == nil ? nil : Self.findPresentedRoot(of: content.screen)?.view
        let screenFrame: CGRect
        if let sheet {
            screenFrame = sheet.convert(sheet.bounds, to: nil)
            // The sheet's own corners: the roundest of the views that hold the controller it presents, which is the one
            // that clips it
            let rounding = sequence(first: sheet, next: { $0.superview }).prefix { !($0 is UIWindow) }
                .max { Self.getCornerRadius(of: $0) < Self.getCornerRadius(of: $1) }
            veil.layer.cornerRadius = rounding.map(Self.getCornerRadius) ?? 0
            veil.layer.maskedCorners = rounding?.layer.maskedCorners ?? veil.layer.maskedCorners
            veil.layer.cornerCurve = rounding?.layer.cornerCurve ?? .continuous
        } else {
            let frame = content.screen.map { $0.convert($0.bounds, to: nil) } ?? bounds
            screenFrame = frame.intersection(bounds).isNull ? bounds : frame
        }
        veil.frame = screenFrame
        let opensUp = sheet != nil && !isReduced && screenFrame.minX <= bounds.minX + 0.5 && screenFrame.maxX >= bounds.maxX - 0.5
        coverFrame = opensUp ? bounds : screenFrame

        // What the transition takes from the confirmation is drawn before the overlay shows anything: drawing renders
        // the screen, which would otherwise show the veil alone for a frame
        let sourceFlyer = isReduced ? nil : makeLiveFlyer() ?? makeFlyer()
        let header = sourceFlyer == nil ? nil : content.header
        let still = drawScreen(in: screenFrame, without: header)
        // The sheet's rounding as drawn, where the views don't tell it
        if sheet != nil, let still, let radius = Self.measureCornerRadius(of: still) {
            veil.layer.cornerRadius = radius
            veil.layer.cornerCurve = .circular
        }
        if let header, let still, let parts = makeScreenParts(from: still, below: header, in: screenFrame) {
            screenParts = [parts.bar, parts.pinpad]
        }
        addSubview(veil)
        screenParts.forEach(addSubview)
        // Without the passcode screen's header the confirmation as it stood fades over the veil, whatever the flow does
        // under it meanwhile
        let fadingScreen = screenParts.isEmpty ? still.map { UIImageView(image: $0) } : nil
        if let fadingScreen {
            fadingScreen.frame = screenFrame
            fadingScreen.layer.cornerRadius = veil.layer.cornerRadius
            fadingScreen.layer.maskedCorners = veil.layer.maskedCorners
            fadingScreen.layer.cornerCurve = veil.layer.cornerCurve
            fadingScreen.clipsToBounds = true
            addSubview(fadingScreen)
        }
        sweep.frame = coverFrame
        sweep.clipsToBounds = true
        sweep.isUserInteractionEnabled = false
        sweep.layer.addSublayer(sweepBand)
        addSubview(sweep)

        // The light runs along the edges of what the veil covers: the display's, or those of a sheet in the middle, cut to
        // its rounding
        glow.frame = coverFrame
        if coverFrame != bounds {
            glow.layer.cornerRadius = veil.layer.cornerRadius
            glow.layer.maskedCorners = veil.layer.maskedCorners
            glow.layer.cornerCurve = veil.layer.cornerCurve
            glow.layer.masksToBounds = true
        }
        addSubview(glow)
        glow.build(in: self, cornerRadius: coverFrame == bounds ? displayCornerRadius : veil.layer.cornerRadius)

        addSubview(toast)
        layOutToast()
        toast.prepareHidden()

        // Without the passcode screen's header, the header as that screen shows it comes up in the middle instead, and
        // flies into the toast all the same
        let standIn = isReduced || sourceFlyer != nil ? nil : makeStandInFlyer()
        let flyer = sourceFlyer ?? standIn
        self.flyer = flyer
        if let flyer { addSubview(flyer) }
        let veilOut = isReduced ? 0.35 : Timing.veilOut

        // The veil comes over the confirmation at once, so the flow can close under it. The confirmation as it stood
        // leaves over the veil: the bar above the header fades, and the pinpad slides down out of the header's way. Without
        // them the confirmation fades under the veil.
        let screenFade: TimeInterval = isReduced ? 0.12 : Timing.screenFade
        if let fadingScreen {
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 1
            fade.toValue = 0
            fade.duration = screenFade
            fade.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            fadingScreen.layer.opacity = 0
            CATransaction.begin()
            CATransaction.setCompletionBlock { fadingScreen.removeFromSuperview() }
            fadingScreen.layer.add(fade, forKey: "fade")
            CATransaction.commit()
        } else if screenParts.isEmpty {
            veil.alpha = 0
            UIView.animate(withDuration: screenFade, delay: 0, options: [.curveEaseInOut]) { self.veil.alpha = 1 }
        } else if let sourceFlyer {
            let headerTravel = coverFrame.midY + sourceFlyer.bounds.height / 2 - sourceFlyer.center.y
            UIView.animate(withDuration: Timing.barFade) { self.screenParts[0].alpha = 0 }
            animatePinpadAway(screenParts[1], headerTravel: headerTravel)
        }
        // A sheet would slide away with the confirmation and the app under it would change, so a still of the app as it
        // stands covers them until the veil goes. The still shows the sheet under the veil's color, so the confirmation
        // never shows again as the veil fades over it; one that opened up goes once the veil has filled the window. It
        // comes once the confirmation has faded under the veil, so its cover never cuts the fade short.
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(screenParts.isEmpty ? screenFade : 0.15))
            if sheet != nil, let frozenApp = appWindow?.snapshotView(afterScreenUpdates: false) {
                frozenApp.frame = bounds
                let cover = UIView(frame: screenFrame)
                cover.backgroundColor = veil.backgroundColor
                cover.layer.cornerRadius = veil.layer.cornerRadius
                cover.layer.maskedCorners = veil.layer.maskedCorners
                cover.layer.cornerCurve = veil.layer.cornerCurve
                frozenApp.addSubview(cover)
                insertSubview(frozenApp, at: 0)
                self.frozenApp = frozenApp
                if opensUp {
                    Task { @MainActor [weak self] in
                        try? await Task.sleep(for: .seconds(Timing.barFade + Timing.sheetOpening))
                        guard let self, self.frozenApp === frozenApp else { return }
                        frozenApp.removeFromSuperview()
                        self.frozenApp = nil
                    }
                } else {
                    UIView.animate(withDuration: 0.3, delay: veilOut - 0.15, options: [.curveEaseInOut]) { frozenApp.alpha = 0 }
                }
            }
            onCovered()
        }
        // The sheet opens up into the whole window as the header falls, its top corners straightening into the display's
        if opensUp {
            veilFillsWindow = true
            UIView.animate(withDuration: Timing.sheetOpening, delay: Timing.barFade, usingSpringWithDamping: 1, initialSpringVelocity: 0,
                           options: []) {
                self.veil.frame = self.bounds
                self.veil.layer.cornerRadius = self.displayCornerRadius
            }
        }
        // The light comes with the flight, runs down the edges as the header lands, and goes as the header is drawn
        // into the toast
        glow.play(fadingOutAt: Timing.glowOut, waveAt: Timing.waveStart, waveDuration: isReduced ? 0 : Timing.wave)
        if !isReduced { runSweep(delay: Timing.waveStart, duration: Timing.wave) }

        if let sourceFlyer { animateFall(sourceFlyer) }
        if let standIn { animateAppearance(standIn) }
        if !isReduced { spinAssets() }
        if isReduced { toast.animateFade(delay: 0.6) }
        UIView.animate(withDuration: 0.3, delay: veilOut, options: [.curveEaseInOut]) { self.veil.alpha = 0 }

        // Once the flow has closed, the toast takes its place on the screen that shows, and the header's assets fly
        // there as they stop spinning
        try? await Task.sleep(for: .seconds(isReduced ? 0.55 : Timing.windUp))
        guard !isFinished else { return }
        layOutToast()
        isToastTappable = true
        // E2E cases tap the toast as soon as they find its id, so the id comes once a tap works
        toast.accessibilityIdentifier = "success_toast"
        let settling: TimeInterval
        if isReduced {
            settling = 0.35
        } else {
            try? await Task.sleep(for: .seconds(Timing.lift - Timing.windUp))
            guard !isFinished else { return }
            settling = flyIntoToast()
        }

        try? await Task.sleep(for: .seconds(settling))
        guard !isFinished else { return }
        flyer?.removeFromSuperview()
        attachmentHolder?.removeFromSuperview()
        sweep.removeFromSuperview()
        screenParts.forEach { $0.removeFromSuperview() }
        screenParts = []
        veil.removeFromSuperview()
        frozenApp?.removeFromSuperview()
        frozenApp = nil
        isSettled = true
        followScreen()
        if onTap != nil {
            ToastShine.play(over: toast, cornerRadius: SuccessToastView.cornerRadius, delay: 0.1)
        }
        UIAccessibility.post(notification: .announcement, argument: content.accessibilityLabel)
        hiding = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(Timing.toastLife))
            guard !Task.isCancelled else { return }
            self?.finish(animated: true)
        }
    }

    func finish(animated: Bool) {
        guard !isFinished else { return }
        isFinished = true
        isSettled = false
        hiding?.cancel()
        following?.cancel()
        let close = { [weak self] in
            guard let self else { return }
            isHidden = true
            if SuccessToastOverlay.current === self { SuccessToastOverlay.current = nil }
        }
        guard animated else {
            close()
            return
        }
        // As the Agent's overlay toast leaves: fading as it shrinks back on Telegram's spring
        UIView.animate(withDuration: 0.25, delay: 0, options: [.curveEaseOut, .beginFromCurrentState]) {
            self.toast.setShown(false)
        } completion: { _ in
            close()
        }
        let shrink = ToastController.makeScaleAnimation(from: 1, to: ToastController.overlayHiddenScale)
        shrink.fillMode = .forwards
        shrink.isRemovedOnCompletion = false
        toast.layer.add(shrink, forKey: "scale")
    }

    private func tap() {
        let onTap = onTap
        finish(animated: true)
        onTap?()
    }

    /// The controller presented over the app that shows `screen`, or nil for a screen of the app itself
    private static func findPresentedRoot(of screen: UIView?) -> UIViewController? {
        let controller = screen.flatMap { screen in
            sequence(first: screen as UIResponder, next: { $0.next }).lazy.compactMap { $0 as? UIViewController }.first
        }
        guard var root = controller else { return nil }
        while let parent = root.parent { root = parent }
        return root.presentingViewController == nil ? nil : root
    }

    /// The view a sheet shows `screen` in, as its presentation controller places it, or nil for a screen that fills its
    /// window
    private static func findSheetCard(of screen: UIView?) -> UIView? {
        guard let root = findPresentedRoot(of: screen),
              ![.fullScreen, .overFullScreen].contains(root.modalPresentationStyle),
              let card = root.presentationController?.presentedView, card.window != nil else { return nil }
        return card
    }

    /// The rounding of the display, which the opened sheet takes, as the Agent's glow does
    private var displayCornerRadius: CGFloat {
        AgentDisplayCornerRadius.getRadius(for: self)
    }

    /// Where the Agent's overlay toast rests: 12 pt inside the safe area at the sides, and where the app's toasts rest
    /// on the screen that shows, above its toolbar or panel. A wide screen, such as an iPad's, keeps it as wide as on a
    /// large phone, in its middle.
    private func layOutToast() {
        let frame = restingFrame()
        toast.bounds.size = frame.size
        toast.center = CGPoint(x: frame.midX, y: frame.midY)
    }

    private func restingFrame() -> CGRect {
        var safeArea = bounds.inset(by: safeAreaInsets)
        var bottom = safeArea.maxY - ToastController.spacingAboveSafeArea
        let screen = topViewController()?.visibleContentViewController
        // In the middle of the screen it rests over, as the column beside the sidebar on iPad, as the app's toasts are
        if let view = screen?.viewIfLoaded, view.window != nil {
            let column = view.convert(view.safeAreaLayoutGuide.layoutFrame, to: nil).intersection(safeArea)
            if !column.isNull, column.width > 0 {
                safeArea.origin.x = column.minX
                safeArea.size.width = column.width
            }
        }
        if let screen = screen as? WViewController, let resting = screen.toastController.restingBottom() {
            bottom = min(bottom, resting)
        } else if let view = screen?.viewIfLoaded, view.window != nil {
            if let guide = ToastController.findBarGuide?(view), let owner = guide.owningView, owner.window != nil {
                bottom = min(bottom, owner.convert(guide.layoutFrame, to: nil).minY - ToastController.spacingAboveBar)
            } else {
                bottom = min(bottom, view.convert(view.safeAreaLayoutGuide.layoutFrame, to: nil).maxY - ToastController.spacingAboveSafeArea)
            }
        }
        let width = min(safeArea.width - 24, 480)
        let height = toast.preferredHeight(width: width)
        return CGRect(x: safeArea.midX - width / 2, y: bottom - height, width: width, height: height)
    }

    /// The settled toast keeps to the screen under it, as when the position it rested over goes back to Futures home
    /// after a close, gliding to the toast's place there
    private func followScreen() {
        following?.cancel()
        following = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(100))
                guard let self, !isFinished else { return }
                let frame = restingFrame()
                guard abs(frame.midY - toast.center.y) > 0.5 || frame.size != toast.bounds.size else { continue }
                UIView.animate(withDuration: 0.35, delay: 0, usingSpringWithDamping: 1, initialSpringVelocity: 0,
                               options: [.beginFromCurrentState, .allowUserInteraction]) {
                    self.toast.bounds.size = frame.size
                    self.toast.center = CGPoint(x: frame.midX, y: frame.midY)
                }
            }
        }
    }

    private func makeFlyer() -> UIView? {
        guard let header = content.header, header.window != nil, !header.bounds.isEmpty else { return nil }
        let frame = header.convert(header.bounds, to: nil)
        // Only the header's content flies, without the panel behind it
        let background = header.backgroundColor
        header.backgroundColor = .clear
        let format = UIGraphicsImageRendererFormat(for: header.traitCollection)
        format.opaque = false
        let image = UIGraphicsImageRenderer(bounds: header.bounds, format: format).image { _ in
            header.drawHierarchy(in: header.bounds, afterScreenUpdates: true)
        }
        header.backgroundColor = background
        let snapshot = UIImageView(image: image)
        // Swelling and shrinking from its bottom edge, as the live header does
        snapshot.layer.anchorPoint = CGPoint(x: 0.5, y: 1)
        snapshot.bounds = CGRect(origin: .zero, size: frame.size)
        snapshot.center = CGPoint(x: frame.midX, y: frame.maxY)
        return snapshot
    }

    /// The app's window within `frame` as it shows, with `header` painted over in the veil's color. Drawn as the screen
    /// stands rather than hiding the header first, which would show the screen without it for a frame.
    private func drawScreen(in frame: CGRect, without header: UIView?) -> UIImage? {
        guard let appWindow, !frame.isEmpty else { return nil }
        let format = UIGraphicsImageRendererFormat(for: appWindow.traitCollection)
        return UIGraphicsImageRenderer(bounds: frame, format: format).image { context in
            appWindow.drawHierarchy(in: appWindow.bounds, afterScreenUpdates: false)
            // In the screen's own appearance, which a dynamic color doesn't take while being drawn into an image
            if let header, let color = veil.backgroundColor?.resolvedColor(with: header.traitCollection) {
                color.setFill()
                context.fill(header.convert(header.bounds, to: nil))
            }
        }
    }

    /// The rounding of a sheet's top corners as drawn: how far along the diagonal from the top left corner of `image`,
    /// which shows the sheet's frame, the sheet begins, as a circular corner of radius r begins 0.29 r in
    /// How round a view's top left corner is drawn: its layer's rounding, or on iOS 26 its corner configuration's
    private static func getCornerRadius(of view: UIView) -> CGFloat {
        if #available(iOS 26, *) { return max(view.layer.cornerRadius, view.effectiveRadius(corner: .topLeft)) }
        return view.layer.cornerRadius
    }

    private static func measureCornerRadius(of image: UIImage) -> CGFloat? {
        guard let cgImage = image.cgImage else { return nil }
        let side = min(Int(48 * image.scale), cgImage.width, cgImage.height)
        guard side > 2, let corner = cgImage.cropping(to: CGRect(x: 0, y: 0, width: side, height: side)) else { return nil }
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        let isDrawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
            guard let context = CGContext(data: buffer.baseAddress, width: side, height: side, bitsPerComponent: 8,
                                          bytesPerRow: side * 4, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            context.draw(corner, in: CGRect(x: 0, y: 0, width: side, height: side))
            return true
        }
        guard isDrawn else { return nil }
        // The bitmap's first row is the image's top one
        func distance(_ a: (x: Int, y: Int), _ b: (x: Int, y: Int)) -> Int {
            (0..<3).reduce(0) { sum, channel in
                sum + abs(Int(pixels[(a.y * side + a.x) * 4 + channel]) - Int(pixels[(b.y * side + b.x) * 4 + channel]))
            }
        }
        // The corner shows what is behind the sheet, and 48 pt along the top edge, under the bar's buttons, the sheet
        // itself; the sheet starts where the diagonal comes closer to the sheet than to what is behind it
        let behind = (x: 0, y: 0)
        let sheet = (x: side - 1, y: min(Int(2 * image.scale), side - 1))
        guard distance(behind, sheet) > 12,
              let start = (0..<side).first(where: { distance(($0, $0), sheet) < distance(($0, $0), behind) }) else { return nil }
        return CGFloat(start) / image.scale / (1 - 1 / 2.0.squareRoot())
    }

    /// The confirmation without its header, cut where the header ends: the bar above the header, and the pinpad below it,
    /// each with the sheet's corners on its side
    private func makeScreenParts(from image: UIImage, below header: UIView, in screenFrame: CGRect) -> (bar: UIView, pinpad: UIView)? {
        let headerBottom = min(max(header.convert(header.bounds, to: nil).maxY, screenFrame.minY), screenFrame.maxY)
        guard let cgImage = image.cgImage else { return nil }
        func makePart(from minY: CGFloat, to maxY: CGFloat, corners: CACornerMask) -> UIView? {
            let pixels = CGRect(x: 0, y: (minY - screenFrame.minY) * image.scale, width: screenFrame.width * image.scale,
                                height: (maxY - minY) * image.scale).integral
            guard let part = cgImage.cropping(to: pixels) else { return nil }
            let view = UIImageView(image: UIImage(cgImage: part, scale: image.scale, orientation: .up))
            view.frame = CGRect(x: screenFrame.minX, y: minY, width: screenFrame.width, height: maxY - minY)
            view.layer.cornerRadius = veil.layer.cornerRadius
            view.layer.maskedCorners = veil.layer.maskedCorners.intersection(corners)
            view.layer.cornerCurve = veil.layer.cornerCurve
            view.clipsToBounds = true
            return view
        }
        guard let bar = makePart(from: screenFrame.minY, to: headerBottom, corners: [.layerMinXMinYCorner, .layerMaxXMinYCorner]),
              let pinpad = makePart(from: headerBottom, to: screenFrame.maxY, corners: [.layerMinXMaxYCorner, .layerMaxXMaxYCorner])
        else { return nil }
        return (bar, pinpad)
    }

    /// A faint, unshaped light of the action's colors goes down the screen as the light runs down the sides, keeping to
    /// its height and its strength, and dies down with it at the bottom
    private func runSweep(delay: TimeInterval, duration: TimeInterval) {
        guard !sweep.bounds.isEmpty else { return }
        let first = content.colors.first ?? .systemBlue
        // Far wider than the screen and fading as light does, with no edge or shape of its own to show
        sweepBand.type = .radial
        sweepBand.startPoint = CGPoint(x: 0.5, y: 0.5)
        sweepBand.endPoint = CGPoint(x: 1, y: 1)
        let stops = (0...10).map { Double($0) / 10 }
        // One color all the way out, so no ring shows where one would give way to the other
        sweepBand.colors = stops.map { stop in first.withAlphaComponent(0.08 * exp(-4 * stop * stop)).cgColor }
        sweepBand.locations = stops.map { NSNumber(value: $0) }
        sweepBand.bounds = CGRect(x: 0, y: 0, width: sweep.bounds.width * 3, height: bounds.height * 0.9)
        sweepBand.position = CGPoint(x: sweep.bounds.midX, y: -bounds.height)
        sweepBand.opacity = 0
        let samples = 60
        let states = (0...samples).map { EdgeLightView.trace(at: Double($0) / Double(samples)) }
        let run = CAKeyframeAnimation(keyPath: "position.y")
        run.values = states.map { state in
            min(max(EdgeLightView.distance(state.share, in: bounds.size), 0), bounds.height) - sweep.frame.minY
        }
        let swell = CAKeyframeAnimation(keyPath: "opacity")
        swell.values = states.map { Float($0.strength) }
        for animation in [run, swell] {
            animation.calculationMode = .cubic
        }
        let group = CAAnimationGroup()
        group.animations = [run, swell]
        for animation in [run, swell, group] {
            animation.duration = duration
        }
        group.beginTime = CACurrentMediaTime() + delay
        sweepBand.add(group, forKey: "sweep")
    }

    /// The pinpad slides down as the header falls, at the header's pace but further, so the header never comes over it,
    /// and fades as it goes
    private func animatePinpadAway(_ pinpad: UIView, headerTravel: CGFloat) {
        let start = pinpad.center
        let distance = max(headerTravel, 0) + pinpad.bounds.height * 0.35
        pinpad.center.y += distance
        pinpad.alpha = 0
        let slide = CABasicAnimation(keyPath: "position.y")
        slide.fromValue = start.y
        slide.toValue = pinpad.center.y
        slide.duration = Timing.settle
        slide.timingFunction = Timing.fall
        pinpad.layer.add(slide, forKey: "slide")
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 1
        fade.toValue = 0
        fade.duration = 0.35
        fade.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        pinpad.layer.add(fade, forKey: "fade")
    }

    /// The header as the passcode screen shows it, at the middle of the veil where the header falls to
    private func makeStandInFlyer() -> UIView? {
        guard let host = makeHeaderHost() else { return nil }
        let width = coverFrame.width
        let height = ceil(host.sizeThatFits(in: CGSize(width: width, height: .greatestFiniteMagnitude)).height)
        headerHost = host
        host.view.layer.anchorPoint = CGPoint(x: 0.5, y: 1)
        host.view.bounds = CGRect(x: 0, y: 0, width: width, height: height)
        host.view.center = CGPoint(x: coverFrame.midX, y: coverFrame.midY + height / 2)
        return host.view
    }

    /// The header as the passcode screen hosts it, live in place of the one there and laid out in its size, so its
    /// assets can spin as it flies; nil over the compact header a small screen shows, which is a different view
    private func makeLiveFlyer() -> UIView? {
        guard let header = content.header, header.window != nil, !header.bounds.isEmpty, let host = makeHeaderHost() else {
            return nil
        }
        let frame = header.convert(header.bounds, to: nil)
        let height = host.sizeThatFits(in: CGSize(width: frame.width, height: .greatestFiniteMagnitude)).height
        guard height <= frame.height + 2 else { return nil }
        headerHost = host
        host.view.layer.anchorPoint = CGPoint(x: 0.5, y: 1)
        host.view.bounds = CGRect(origin: .zero, size: frame.size)
        host.view.center = CGPoint(x: frame.midX, y: frame.maxY)
        return host.view
    }

    /// As the passcode screen hosts the header, its assets still until `spinAssets`
    private func makeHeaderHost() -> UIHostingController<AnyView>? {
        guard let headerContent = content.headerContent else { return nil }
        let host = UIHostingController(rootView: makeHeaderRoot(headerContent, spin: nil))
        if #available(iOS 16.4, *) { host.safeAreaRegions = [] }
        host.view.backgroundColor = .clear
        host.view.isUserInteractionEnabled = false
        return host
    }

    /// The same view with the assets spinning comes in place of the still one, so SwiftUI animates the change rather
    /// than putting up a new view
    private func makeHeaderRoot(_ headerContent: AnyView, spin: TimeInterval?) -> AnyView {
        AnyView(
            headerContent
                .environment(\.confirmationAssetsSpin, spin)
                .environment(\.confirmationAssetFlight, flight)
                .coordinateSpace(name: ConfirmationAssetFlight.coordinateSpace)
        )
    }

    /// The header's assets spin as it flies, once its first frame is on screen, so they turn from where they stand
    private func spinAssets() {
        guard let headerContent = content.headerContent, let host = headerHost else { return }
        host.view.layoutIfNeeded()
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .milliseconds(20))
            // Ending as the light along the edges does
            let duration = Timing.waveStart + Timing.wave - 0.02
            guard let self else { return }
            liftAttachments()
            headerHost?.rootView = makeHeaderRoot(headerContent, spin: duration)
        }
    }

    /// The stand-in comes up in place over the veil, as the header lands from its fall
    private func animateAppearance(_ flyer: UIView) {
        flyer.alpha = 0
        flyer.transform = CGAffineTransform(scaleX: 0.9, y: 0.9)
        // As the confirmation fades under the veil, so the two never stand over each other
        UIView.animate(withDuration: Timing.flight, delay: Timing.screenFade - 0.05, usingSpringWithDamping: 0.75, initialSpringVelocity: 0) {
            flyer.alpha = 1
            flyer.transform = .identity
        }
    }

    /// The header's fall to the middle, where it waits
    private func animateFall(_ flyer: UIView) {
        let start = flyer.center
        flyer.center = CGPoint(x: coverFrame.midX, y: coverFrame.midY + flyer.bounds.height / 2)
        let fall = CABasicAnimation(keyPath: "position")
        fall.fromValue = start
        fall.toValue = flyer.center
        fall.timingFunction = Timing.fall
        // It swells a little on the way and is back to its size as it comes to rest, so it doesn't move again after
        let swell = CAKeyframeAnimation(keyPath: "transform.scale")
        swell.values = [1, 1.06, 1]
        swell.keyTimes = [0, 0.4, 1]
        swell.timingFunctions = [CAMediaTimingFunction(name: .easeOut), CAMediaTimingFunction(name: .easeInEaseOut)]
        for animation in [fall, swell] {
            animation.duration = Timing.settle
        }
        flyer.layer.add(fall, forKey: "fall")
        flyer.layer.add(swell, forKey: "swell")
    }

    /// The header goes into the toast as Telegram's gift goes from its sheet into the chat: its assets leave it and fly
    /// into the toast's picture as the toast opens around it, small pieces of them scattering as they land, while the
    /// rest of the header fades. A header without assets to fly, as a still of a small screen's compact one, shrinks
    /// into the toast. Returns how long until the toast has settled.
    private func flyIntoToast() -> TimeInterval {
        let stills = makeAssetStills()
        let pictureFrame = toast.picture.frame ?? CGRect(x: 16, y: toast.bounds.midY - 13, width: 26, height: 26)
        let pictureCenter = CGPoint(x: pictureFrame.midX, y: pictureFrame.midY)
        guard let flyer, !stills.isEmpty else {
            if let holder = attachmentHolder {
                UIView.animate(withDuration: 0.2) { holder.alpha = 0 }
            }
            toast.revealPicture()
            if let flyer { collapse(flyer) }
            let delay: TimeInterval = flyer == nil ? 0 : 0.2
            toast.open(from: CGPoint(x: toast.bounds.midX, y: toast.bounds.midY), delay: delay, textDelay: delay + 0.18)
            return delay + 0.55
        }
        // Assets apart, as a swap's two coins, land each in its place in the picture, and a row of them in the whole of it
        let assetFrames = toast.picture.assetFrames
        let targets = stills.indices.map { index in
            let frame = stills.count > 1 && assetFrames.count >= stills.count ? assetFrames[index] ?? pictureFrame : pictureFrame
            return toast.convert(frame, to: self)
        }
        stills.forEach(addSubview)
        // What stood on an asset flies off with it, fading on the way
        for (index, attachment) in attachmentStills {
            guard let still = stills.first(where: { $0.indices.contains(index) }), let holder = attachment.superview else {
                continue
            }
            attachment.frame = holder.convert(attachment.frame, to: still)
            still.addSubview(attachment)
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 1
            fade.toValue = 0
            fade.duration = 0.25
            fade.beginTime = CACurrentMediaTime() + 0.05
            fade.fillMode = .backwards
            attachment.layer.opacity = 0
            attachment.layer.add(fade, forKey: "fade")
        }
        // The header's own assets hide under the stills, which stand where they do, and the rest of it fades
        flight.isLifted = true
        UIView.animate(withDuration: 0.22, delay: 0, options: [.curveEaseOut]) { flyer.alpha = 0 }
        for (index, still) in stills.enumerated() {
            animateFlight(still, to: targets[index], delay: Double(index) * Timing.stagger)
            animateRow(in: still, to: targets[index], delay: Double(index) * Timing.stagger)
        }
        let landing = Timing.travel + Double(stills.count - 1) * Timing.stagger
        toast.open(from: pictureCenter, delay: landing - Timing.toastAhead, textDelay: landing - 0.06)
        // The toast gives as the assets land, the stills with it, timed by Core Animation now, so it comes then however busy
        // the app is closing the flow
        let landingTime = CACurrentMediaTime() + landing
        toast.give(at: landingTime)
        stills.forEach { SuccessToastView.addGive(to: $0.layer, at: landingTime) }
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(landing))
            self?.land(stills, at: targets)
        }
        return landing + 0.3
    }

    /// Stills of the header's assets as they stand once their spin has ended, in the window: each asset apart on its
    /// own, and overlapping ones, as a row of NFTs, together with their rings
    private func makeAssetStills() -> [AssetStill] {
        guard let host = headerHost, host.view === flyer, !flight.frames.isEmpty else { return [] }
        let view = host.view!
        let offset = getHeaderOffset(in: host)
        var groups: [(frame: CGRect, indices: [Int])] = []
        for index in flight.frames.keys.sorted() {
            guard let frame = flight.frames[index]?.offsetBy(dx: offset.x, dy: offset.y), !frame.isEmpty else { continue }
            if let last = groups.last, last.frame.insetBy(dx: 1, dy: 1).intersects(frame) {
                groups[groups.count - 1] = (last.frame.union(frame), last.indices + [index])
            } else {
                groups.append((frame, [index]))
            }
        }
        return groups.map { group in
            // Room around the asset for what is drawn past its frame, as a token's chain or the ring of overlapping ones
            let margin = max(2, min(group.frame.width, group.frame.height) * 0.15)
            let area = group.frame.insetBy(dx: -margin, dy: -margin)
            let still = AssetStill(image: drawHeader(view, in: area))
            still.margin = margin
            still.indices = group.indices
            still.frame = view.convert(area, to: self)
            // A row the toast's picture has all of lands each asset in its own place in it
            if group.indices.count > 1, toast.picture.assetFrames.count == flight.frames.count {
                let row = group.indices.compactMap { index -> AssetStill.RowAsset? in
                    guard let frame = flight.frames[index], let cornerRadius = flight.cornerRadii[index] else { return nil }
                    let place = frame.offsetBy(dx: offset.x - area.minX, dy: offset.y - area.minY)
                    return AssetStill.RowAsset(index: index, frame: place, cornerRadius: cornerRadius)
                }
                if row.count == group.indices.count { still.row = row }
            }
            return still
        }
    }

    /// Before the assets spin, what stands on them is taken out of the header into stills over it, which fall with the
    /// header but don't spin, as a position's leverage, and a token's chain keeps the ring of the sheet's color that
    /// cuts it out of the coin as the coin leaves. The header's own then hide under them.
    private func liftAttachments() {
        guard let host = headerHost, !flight.attachments.isEmpty else { return }
        let view = host.view!
        let offset = getHeaderOffset(in: host)
        // Over the header, in its frame, and moving as it does, apart from it so that stills of the header leave them out
        let holder = UIView()
        holder.isUserInteractionEnabled = false
        holder.layer.anchorPoint = view.layer.anchorPoint
        holder.bounds = view.bounds
        holder.center = view.center
        holder.transform = view.transform
        holder.alpha = view.alpha
        for key in view.layer.animationKeys() ?? [] {
            if let animation = view.layer.animation(forKey: key) { holder.layer.add(animation, forKey: key) }
        }
        insertSubview(holder, aboveSubview: view)
        attachmentHolder = holder
        let ringColor = veil.backgroundColor?.resolvedColor(with: traitCollection)
        for (index, frame) in flight.attachments where !frame.isEmpty {
            // Cut to its own round shape on the sheet's color, so no piece of the coin around it stays, and a pill's
            // stroke, drawn half past its frame, keeps its width
            let isRound = abs(frame.width - frame.height) < 1
            let shape = frame.offsetBy(dx: offset.x, dy: offset.y).insetBy(dx: isRound ? 0 : -1, dy: isRound ? 0 : -1)
            let still = UIView(frame: shape)
            still.backgroundColor = ringColor
            still.layer.cornerRadius = min(shape.width, shape.height) / 2
            still.clipsToBounds = true
            let picture = UIImageView(image: drawHeader(view, in: shape))
            picture.frame = still.bounds
            still.addSubview(picture)
            holder.addSubview(still)
            attachmentStills[index] = still
        }
        flight.areAttachmentsLifted = true
    }

    /// Where the header lies in its host: in the middle where the host is larger
    private func getHeaderOffset(in host: UIHostingController<AnyView>) -> CGPoint {
        let bounds = host.view.bounds
        let fitting = host.sizeThatFits(in: CGSize(width: bounds.width, height: .greatestFiniteMagnitude))
        return CGPoint(x: max(0, (bounds.width - fitting.width) / 2), y: max(0, (bounds.height - fitting.height) / 2))
    }

    /// The header as it shows on screen, without making it lay out and draw again in the middle of its animations
    private func drawHeader(_ view: UIView, in area: CGRect) -> UIImage {
        let format = UIGraphicsImageRendererFormat(for: view.traitCollection)
        format.opaque = false
        return UIGraphicsImageRenderer(bounds: area, format: format).image { _ in
            view.drawHierarchy(in: view.bounds, afterScreenUpdates: false)
        }
    }

    /// A toss into the toast: up a little and down along a curve, swelling as it leaves, tilting as it goes and shrinking
    /// into its place in the picture
    private func animateFlight(_ still: AssetStill, to target: CGRect, delay: TimeInterval) {
        let start = still.center
        let end = CGPoint(x: target.midX, y: target.midY)
        let scale = target.height / max(still.bounds.height - still.margin * 2, 1)
        let rise = min(56, abs(end.y - start.y) * 0.18)
        let control = CGPoint(x: start.x + (end.x - start.x) * 0.15, y: min(start.y, end.y) - rise)
        let path = UIBezierPath()
        path.move(to: start)
        path.addQuadCurve(to: end, controlPoint: control)
        still.center = end
        still.layer.transform = CATransform3DMakeScale(scale, scale, 1)

        let position = CAKeyframeAnimation(keyPath: "position")
        position.path = path.cgPath
        position.calculationMode = .paced
        position.timingFunction = CAMediaTimingFunction(controlPoints: 0.45, 0, 0.2, 1)
        let size = CAKeyframeAnimation(keyPath: "transform.scale")
        size.values = [1, 1.06, scale]
        size.keyTimes = [0, 0.2, 1]
        size.timingFunctions = [CAMediaTimingFunction(name: .easeOut), CAMediaTimingFunction(controlPoints: 0.5, 0, 0.25, 1)]
        let tilt = CAKeyframeAnimation(keyPath: "transform.rotation.z")
        tilt.values = [0, -0.2, 0.08, 0]
        tilt.keyTimes = [0, 0.4, 0.8, 1]
        tilt.timingFunctions = Array(repeating: CAMediaTimingFunction(name: .easeInEaseOut), count: 3)
        let group = CAAnimationGroup()
        group.animations = [position, size, tilt]
        for animation in [position, size, tilt, group] {
            animation.duration = Timing.travel
        }
        group.beginTime = CACurrentMediaTime() + delay
        group.fillMode = .backwards
        still.layer.add(group, forKey: "flight")
    }

    /// The assets of a row part in their still as it flies, each cut to its own shape inside its ring and away where the
    /// next one lies on it, and close up into the picture's row as the still shrinks into it, their spacing, rounding and
    /// the gaps between them changing into the picture's on the way. A row the picture lays out wider than the header,
    /// where a still would show what lies under the next asset, flies as it is.
    private func animateRow(in still: AssetStill, to target: CGRect, delay: TimeInterval) {
        let picture = toast.picture
        guard still.row.count > 1, let image = still.image, let pictureFrame = picture.frame else { return }
        // Points in the still per point in the toast, as the still shrinks into the picture
        let scale = max(still.bounds.height - still.margin * 2, 1) / max(target.height, 1)
        let middle = CGPoint(x: still.bounds.midX, y: still.bounds.midY)
        // Where each asset ends in the still, its corner radius there, and how far the next one stands from it
        var ends: [(center: CGPoint, cornerRadius: CGFloat, step: CGSize)] = []
        for (position, asset) in still.row.enumerated() {
            guard let frame = picture.assetFrames[asset.index], let cornerRadius = picture.assetCornerRadii[asset.index] else {
                return
            }
            var step = CGSize.zero
            if position + 1 < still.row.count {
                guard let next = picture.assetFrames[still.row[position + 1].index] else { return }
                step = CGSize(width: (next.minX - frame.minX) * scale, height: (next.minY - frame.minY) * scale)
                let start = still.row[position + 1].frame.origin - asset.frame.origin
                guard abs(step.width) <= abs(start.width) + 0.5, abs(step.height) <= abs(start.height) + 0.5 else { return }
            }
            let center = CGPoint(x: middle.x + (frame.midX - pictureFrame.midX) * scale,
                                 y: middle.y + (frame.midY - pictureFrame.midY) * scale)
            ends.append((center, cornerRadius * scale, step))
        }
        still.picture.isHidden = true
        let ring = ConfirmationAssetIcons.ringWidth
        // The picture's gaps, of which the next asset's own ring, which it keeps hidden on the way, already makes some
        let gap = SuccessToastAssets.gap * scale - ring
        let beginTime = CACurrentMediaTime() + delay
        for (position, asset) in still.row.enumerated() {
            let part = UIView(frame: asset.frame)
            part.isUserInteractionEnabled = false
            // Its own shape inside the ring, which shows the sheet's color in the header and nothing over the toast
            let shape = CAShapeLayer()
            shape.frame = part.bounds
            let inside = part.bounds.insetBy(dx: ring, dy: ring)
            shape.path = Self.makeRoundedPath(inside, cornerRadius: ends[position].cornerRadius - ring)
            addShrink(to: shape, "path", from: Self.makeRoundedPath(inside, cornerRadius: asset.cornerRadius - ring),
                      to: shape.path!, at: beginTime)
            part.layer.mask = shape
            // The whole still behind it, lined up with the still, as it shows this asset over the one before
            let content = UIImageView(image: image)
            content.frame = CGRect(origin: CGPoint(x: -asset.frame.minX, y: -asset.frame.minY), size: still.bounds.size)
            part.addSubview(content)
            if position + 1 < still.row.count {
                // Away where the next one lies on it, in the still's own points
                let next = still.row[position + 1]
                let startFrame = next.frame
                let endFrame = CGRect(origin: asset.frame.origin + ends[position].step, size: next.frame.size)
                    .insetBy(dx: -gap, dy: -gap)
                let around = CAShapeLayer()
                around.frame = content.bounds
                around.fillRule = .evenOdd
                around.path = Self.makeRoundedPath(endFrame, cornerRadius: ends[position + 1].cornerRadius + gap,
                                                   cutFrom: content.bounds)
                addShrink(to: around, "path",
                          from: Self.makeRoundedPath(startFrame, cornerRadius: next.cornerRadius, cutFrom: content.bounds),
                          to: around.path!, at: beginTime)
                content.layer.mask = around
            }
            still.addSubview(part)
            let start = part.layer.position
            part.layer.position = ends[position].center
            addShrink(to: part.layer, "position", from: NSValue(cgPoint: start), to: NSValue(cgPoint: ends[position].center),
                      at: beginTime)
        }
    }

    /// Keeps `from` while the still swells as it leaves, then changes into `to` as the still shrinks into its place
    private func addShrink(to layer: CALayer, _ keyPath: String, from: Any, to: Any, at beginTime: CFTimeInterval) {
        let animation = CAKeyframeAnimation(keyPath: keyPath)
        animation.values = [from, from, to]
        animation.keyTimes = [0, 0.2, 1]
        animation.timingFunctions = [CAMediaTimingFunction(name: .linear), CAMediaTimingFunction(controlPoints: 0.5, 0, 0.25, 1)]
        animation.duration = Timing.travel
        animation.beginTime = beginTime
        animation.fillMode = .backwards
        layer.add(animation, forKey: keyPath)
    }

    /// `rect` rounded by `cornerRadius`, or all of `bounds` but it, built alike for any radius, so that one path changes
    /// smoothly into another
    private static func makeRoundedPath(_ rect: CGRect, cornerRadius: CGFloat, cutFrom bounds: CGRect? = nil) -> CGPath {
        let radius = max(0, min(max(cornerRadius, 0.01), rect.width / 2 - 0.01, rect.height / 2 - 0.01))
        let path = CGMutablePath()
        if let bounds { path.addRect(bounds) }
        path.addRoundedRect(in: rect, cornerWidth: radius, cornerHeight: radius)
        return path
    }

    /// The assets have landed: the picture shows under the stills, which stand exactly over it and give with the toast,
    /// and they go a few frames later, once it has drawn, so neither fades nor moves as one takes the other's place
    private func land(_ stills: [AssetStill], at targets: [CGRect]) {
        guard !isFinished else { return }
        toast.revealPicture()
        let images = stills.compactMap { still in
            // The asset alone, with as little room around it as the pieces were cut from at first
            still.image.flatMap { Self.crop($0, by: still.margin - 2) }
        }
        let union = targets.dropFirst().reduce(targets[0]) { $0.union($1) }
        scatter(Self.makePieces(of: images), from: CGPoint(x: union.midX, y: union.midY), spread: union.width)
        Haptics.play(.lightTap)
        // Once the picture has drawn the stills fade over it, taking what the picture doesn't show, as a token's chain
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(50))
            UIView.animate(withDuration: 0.15, delay: 0, options: [.curveEaseOut]) {
                stills.forEach { $0.alpha = 0 }
            } completion: { _ in
                stills.forEach { $0.removeFromSuperview() }
            }
        }
    }

    /// Small pieces of the assets' pictures, in their own colors, flying out from under them where they land, over the
    /// toast's panel, and falling away, as Telegram's gift scatters as it lands in the chat
    private func scatter(_ pieces: [(image: CGImage, scale: CGFloat)], from point: CGPoint, spread: CGFloat) {
        guard !pieces.isEmpty else { return }
        let emitter = CAEmitterLayer()
        emitter.emitterPosition = toast.convert(point, from: self)
        emitter.emitterShape = .circle
        emitter.emitterSize = CGSize(width: spread * 0.6, height: spread * 0.6)
        emitter.beginTime = CACurrentMediaTime()
        emitter.emitterCells = pieces.map { piece in
            let cell = CAEmitterCell()
            cell.contents = piece.image
            cell.contentsScale = piece.scale
            // About 4 pt across, shrinking away as it falls
            let size = 4 / (CGFloat(piece.image.width) / piece.scale)
            cell.scale = size
            cell.scaleRange = size * 0.3
            cell.scaleSpeed = -size * 0.9
            cell.birthRate = 30
            cell.lifetime = 0.6
            cell.lifetimeRange = 0.2
            cell.velocity = 55
            cell.velocityRange = 25
            cell.emissionRange = .pi * 2
            cell.alphaSpeed = -1.2
            cell.spinRange = 6
            return cell
        }
        toast.addUnderContent(emitter)
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(60))
            emitter.birthRate = 0
            try? await Task.sleep(for: .seconds(1))
            emitter.removeFromSuperlayer()
        }
    }

    /// `image` without `inset` points around it
    private static func crop(_ image: UIImage, by inset: CGFloat) -> UIImage? {
        guard let cgImage = image.cgImage else { return nil }
        let pixels = max(0, inset) * image.scale
        let rect = CGRect(x: 0, y: 0, width: cgImage.width, height: cgImage.height).insetBy(dx: pixels, dy: pixels).integral
        return cgImage.cropping(to: rect).map { UIImage(cgImage: $0, scale: image.scale, orientation: .up) }
    }

    /// Five small squares cut from inside each picture, around its middle, where a round icon has color
    private static func makePieces(of images: [UIImage]) -> [(image: CGImage, scale: CGFloat)] {
        images.flatMap { image -> [(image: CGImage, scale: CGFloat)] in
            guard let cgImage = image.cgImage else { return [] }
            let width = CGFloat(cgImage.width)
            let height = CGFloat(cgImage.height)
            let reach = min(width, height)
            let side = max(4, (reach / 6).rounded())
            let turn = CGFloat.random(in: 0..<(2 * .pi))
            return (0..<5).compactMap { index in
                let angle = turn + CGFloat(index) / 5 * 2 * .pi
                let distance = reach * 0.22 * CGFloat.random(in: 0.3...1)
                let rect = CGRect(x: width / 2 + cos(angle) * distance - side / 2,
                                  y: height / 2 + sin(angle) * distance - side / 2, width: side, height: side).integral
                return cgImage.cropping(to: rect).map { (image: $0, scale: image.scale) }
            }
        }
    }

    /// A header without assets to fly shrinks into the toast as it opens, fading
    private func collapse(_ flyer: UIView) {
        let scale = min(1, toast.bounds.height / max(flyer.bounds.height, 1)) * 0.9
        let start = flyer.layer.position
        // The flyer swells and shrinks from its bottom edge
        let end = CGPoint(x: toast.center.x, y: toast.center.y + flyer.bounds.height * scale / 2)
        flyer.layer.position = end
        flyer.layer.transform = CATransform3DMakeScale(scale, scale, 1)
        flyer.layer.opacity = 0
        let position = CABasicAnimation(keyPath: "position")
        position.fromValue = start
        position.toValue = end
        let size = CABasicAnimation(keyPath: "transform.scale")
        size.fromValue = 1
        size.toValue = scale
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 1
        fade.toValue = 0
        let group = CAAnimationGroup()
        group.animations = [position, size, fade]
        group.duration = 0.45
        group.timingFunction = CAMediaTimingFunction(controlPoints: 0.5, 0, 0.75, 0.4)
        flyer.layer.add(group, forKey: "collapse")
    }
}

/// The edge's light as the Agent's glow draws it, standing still, moved by Core Animation alone, so it stays smooth while
/// the app closes the flow under it. The calm light comes and goes, and brighter light comes in over the top edge as
/// one and runs down both sides; near the bottom it hands on to two lines that run in from the corners along the
/// bottom edge, slow down to meet in its middle, and die down there.
private final class EdgeLightView: UIView {
    var colors: (UIColor, UIColor) = (.systemBlue, .systemBlue)
    private let calm = CALayer()
    private let bright = CALayer()
    /// Where the brighter light shows: a band across the whole width going down, which fades out near the bottom, and
    /// two bands going in along the bottom, which fade in there, so neither cuts the light off
    private let lines = CALayer()
    private let down = CALayer()
    private let downFade = CAGradientLayer()
    private let downBand = CAGradientLayer()
    private let along = CALayer()
    private let alongFade = CAGradientLayer()
    private let alongBands = [CAGradientLayer(), CAGradientLayer()]

    /// The bands' light spreads this far either way at full strength: down the sides in shares of the height, along
    /// the bottom in shares of the width
    private static let downSpread: CGFloat = 0.08
    private static let alongSpread: CGFloat = 0.12
    /// How far above the bottom edge the light along the bottom takes over from the light down the sides, in points
    private static let handover: CGFloat = 70

    init() {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        layer.addSublayer(calm)
        layer.addSublayer(bright)
        bright.mask = lines
        calm.opacity = 0
        bright.opacity = 0
        lines.addSublayer(down)
        lines.addSublayer(along)
        down.mask = downFade
        along.mask = alongFade
        down.addSublayer(downBand)
        alongBands.forEach(along.addSublayer)
        // A bell of light across each band, three spreads either way
        let stops = (0...12).map { Double($0) / 12 }
        let bell = stops.map { stop in
            let distance = (stop - 0.5) * 6
            return UIColor.black.withAlphaComponent(exp(-distance * distance / 2)).cgColor
        }
        for band in [downBand] + alongBands {
            band.colors = bell
            band.locations = stops.map { NSNumber(value: $0) }
        }
        for band in alongBands {
            band.startPoint = CGPoint(x: 0, y: 0.5)
            band.endPoint = CGPoint(x: 1, y: 0.5)
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    /// How far along its way the light is, as a share of it from above the top edge to the middle of the bottom one, and
    /// how strong it is, `progress` of the way through: it speeds up, slows down for the lines to meet, and dies down
    /// there
    static func trace(at progress: Double) -> (share: Double, strength: Double) {
        func ease(_ value: Double) -> Double {
            let value = min(max(value, 0), 1)
            // Smootherstep: no jolt as it sets off nor as the lines meet
            return value * value * value * (value * (value * 6 - 15) + 10)
        }
        return (ease(progress / 0.75), ease(progress / 0.15) * (1 - ease((progress - 0.75) / 0.25)))
    }

    /// The share of the way as the distance down from the top edge, in points, which goes on as the distance in from
    /// the bottom corners past the handover
    static func distance(_ share: Double, in size: CGSize) -> CGFloat {
        let start = -size.height * downSpread * 3
        let end = size.height - handover + size.width / 2
        return start + CGFloat(share) * (end - start)
    }

    /// Draws the light calm and bright along its own edges, rounded by `cornerRadius`: the window's, or a sheet's in its
    /// middle
    func build(in window: UIWindow, cornerRadius: CGFloat) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for (container, boost) in [(calm, Float(0)), (bright, Float(1.6))] {
            container.frame = bounds
            container.sublayers = AgentEdgeGlowStill.draw(size: bounds.size, cornerRadius: cornerRadius, in: window,
                                                          colors: colors, boost: boost).map { strip in
                let layer = CALayer()
                layer.frame = strip.frame
                layer.contents = strip.image
                return layer
            }
        }
        let height = bounds.height
        for layer: CALayer in [lines, down, downFade, along, alongFade] {
            layer.frame = bounds
        }
        // The light down the sides fades out over the handover, and the light along the bottom fades in over it
        let handover = Self.handover
        downFade.colors = [UIColor.black.cgColor, UIColor.black.cgColor, UIColor.clear.cgColor]
        downFade.locations = [0, NSNumber(value: Double((height - handover - 40) / height)),
                              NSNumber(value: Double((height - handover + 20) / height))]
        alongFade.colors = [UIColor.clear.cgColor, UIColor.clear.cgColor, UIColor.black.cgColor]
        alongFade.locations = [0, NSNumber(value: Double((height - handover - 60) / height)),
                               NSNumber(value: Double((height - handover) / height))]
        downBand.bounds = CGRect(x: 0, y: 0, width: bounds.width, height: height * Self.downSpread * 6)
        for band in alongBands {
            band.bounds = CGRect(x: 0, y: 0, width: bounds.width * Self.alongSpread * 6, height: handover + 60)
        }
        place(at: Self.distance(0, in: bounds.size))
        CATransaction.commit()
    }

    /// The bands when the light is `distance` along its way
    private func makePositions(at distance: CGFloat) -> (down: CGPoint, left: CGPoint, right: CGPoint) {
        let bottomY = bounds.height - alongBands[0].bounds.height / 2
        let inward = distance - (bounds.height - Self.handover)
        return (CGPoint(x: bounds.midX, y: distance), CGPoint(x: inward, y: bottomY),
                CGPoint(x: bounds.width - inward, y: bottomY))
    }

    private func place(at distance: CGFloat) {
        let positions = makePositions(at: distance)
        downBand.position = positions.down
        alongBands[0].position = positions.left
        alongBands[1].position = positions.right
    }

    /// The calm light comes in over 0.7 s and goes over 0.4 s from `fadeOut`; the bright light runs from `waveStart`, if
    /// it has a duration
    func play(fadingOutAt fadeOut: TimeInterval, waveAt waveStart: TimeInterval, waveDuration: TimeInterval) {
        let total = fadeOut + 0.4
        let light = CAKeyframeAnimation(keyPath: "opacity")
        light.values = [0, 1, 1, 0]
        light.keyTimes = [0, 0.7 / total, fadeOut / total, 1].map { NSNumber(value: $0) }
        light.timingFunctions = Array(repeating: CAMediaTimingFunction(name: .easeInEaseOut), count: 3)
        light.duration = total
        calm.add(light, forKey: "light")
        guard waveDuration > 0 else { return }
        let samples = 90
        let states = (0...samples).map { Self.trace(at: Double($0) / Double(samples)) }
        let positions = states.map { makePositions(at: Self.distance($0.share, in: bounds.size)) }
        let beginTime = CACurrentMediaTime() + waveStart
        for (band, path) in [(downBand, positions.map(\.down)), (alongBands[0], positions.map(\.left)),
                             (alongBands[1], positions.map(\.right))] {
            let run = CAKeyframeAnimation(keyPath: "position")
            run.values = path.map { NSValue(cgPoint: $0) }
            run.calculationMode = .cubic
            run.duration = waveDuration
            run.beginTime = beginTime
            band.add(run, forKey: "run")
        }
        let swell = CAKeyframeAnimation(keyPath: "opacity")
        swell.values = states.map { Float($0.strength) }
        swell.calculationMode = .cubic
        swell.duration = waveDuration
        swell.beginTime = beginTime
        bright.add(swell, forKey: "swell")
    }
}

/// The toast: the app's toast, as Telegram's undo overlay, with what the action did. It has no button of its own: a tap
/// anywhere on it opens the details.
private final class SuccessToastView: UIView {
    var onTap: (() -> Void)?
    /// Where the picture stands, which the header's assets fly into, hidden until they land
    let picture: SuccessToastPicture
    private let host: UIHostingController<AnyView>
    /// The toast's panel, glass or blur as the app's toasts have it. It opens from a round drop around the picture in
    /// UIKit's own animation of its frame and rounding, which both keep their look in.
    private let surface = ToastSurface()
    private var isOpening = false
    /// The rounding and least height of `ToastView`
    static let cornerRadius: CGFloat = ToastView.cornerRadius
    private static let minimumHeight: CGFloat = 50
    private static let shadowOpacity: Float = 0.2

    init(content: AnyView) {
        let picture = SuccessToastPicture()
        self.picture = picture
        // White on the dark panel: a summary drawn in the accent color takes white instead
        host = UIHostingController(rootView: AnyView(
            content
                .environment(\.colorScheme, .dark)
                .tint(.white)
                .accentColor(.white)
                .environment(\.successToastPicture, picture)
                .coordinateSpace(name: SuccessToastPicture.coordinateSpace)
        ))
        super.init(frame: .zero)
        surface.cornerRadius = Self.cornerRadius
        addSubview(surface)
        if #available(iOS 16.4, *) { host.safeAreaRegions = [] }
        host.view.backgroundColor = .clear
        host.view.isUserInteractionEnabled = false
        addSubview(host.view)
        if !ToastSurface.isGlass {
            layer.shadowColor = UIColor.black.cgColor
            layer.shadowOpacity = Self.shadowOpacity
            layer.shadowRadius = Self.cornerRadius
            layer.shadowOffset = CGSize(width: 0, height: 1)
        }
        isAccessibilityElement = true
        accessibilityTraits = .button
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(handleTap)))
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    func preferredHeight(width: CGFloat) -> CGFloat {
        let fitting = host.sizeThatFits(in: CGSize(width: width, height: .greatestFiniteMagnitude))
        return max(Self.minimumHeight, ceil(fitting.height))
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        host.view.frame = bounds
        if !isOpening { surface.frame = bounds }
        if !ToastSurface.isGlass {
            layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: Self.cornerRadius).cgPath
        }
    }

    func prepareHidden() {
        layoutIfNeeded()
        isOpening = true
        surface.isHidden = true
        host.view.alpha = 0
        picture.isHidden = true
        picture.isTextHidden = true
        // The shadow follows the panel's bounds, so it comes once the panel has opened
        layer.shadowOpacity = 0
    }

    /// Opens from a round drop around `center` into the panel, as the glass of the system's controls grows, the text
    /// fading in after `textDelay`
    func open(from center: CGPoint, delay: TimeInterval, textDelay: TimeInterval) {
        let diameter: CGFloat = 40
        UIView.performWithoutAnimation {
            surface.isHidden = false
            surface.frame = CGRect(x: center.x - diameter / 2, y: center.y - diameter / 2, width: diameter, height: diameter)
            surface.cornerRadius = diameter / 2
            surface.setMaterialized(false)
        }
        UIView.animate(withDuration: 0.6, delay: delay, usingSpringWithDamping: 0.78, initialSpringVelocity: 0,
                       options: [.allowUserInteraction]) {
            self.surface.frame = self.bounds
            self.surface.cornerRadius = Self.cornerRadius
            self.surface.setMaterialized(true)
        } completion: { _ in
            self.isOpening = false
            self.setNeedsLayout()
        }
        // The text fades in alone: the picture shows at once where the assets land, with nothing over it
        host.view.alpha = 1
        withAnimation(.easeOut(duration: 0.3).delay(max(textDelay, 0))) { picture.isTextHidden = false }
        guard !ToastSurface.isGlass else { return }
        let shadow = CABasicAnimation(keyPath: "shadowOpacity")
        shadow.fromValue = 0
        shadow.toValue = Self.shadowOpacity
        shadow.beginTime = CACurrentMediaTime() + delay + 0.35
        shadow.duration = 0.25
        shadow.fillMode = .backwards
        layer.shadowOpacity = Self.shadowOpacity
        layer.add(shadow, forKey: "shadow")
    }

    func revealPicture() {
        picture.isHidden = false
    }

    /// Over the panel and under the picture and the text
    func addUnderContent(_ sublayer: CALayer) {
        layer.insertSublayer(sublayer, below: host.view.layer)
    }

    /// Gives a little under the assets landing in it, and comes back up
    func give(at time: CFTimeInterval) {
        Self.addGive(to: layer, at: time)
    }

    /// 3 pt down and back from `time`, in the media time of Core Animation
    static func addGive(to layer: CALayer, at time: CFTimeInterval) {
        let dip = CAKeyframeAnimation(keyPath: "position.y")
        dip.values = [0, 3, 0]
        dip.keyTimes = [0, 0.35, 1]
        dip.timingFunctions = [CAMediaTimingFunction(name: .easeOut), CAMediaTimingFunction(name: .easeInEaseOut)]
        dip.duration = 0.4
        dip.isAdditive = true
        dip.beginTime = time
        layer.add(dip, forKey: "give")
    }

    /// Shows or hides the toast, in an animation block to fade it, as the app's toasts come and go
    func setShown(_ isShown: Bool) {
        if ToastSurface.isGlass {
            surface.setMaterialized(isShown)
            host.view.alpha = isShown ? 1 : 0
        } else {
            alpha = isShown ? 1 : 0
        }
    }

    func animateFade(delay: TimeInterval) {
        isOpening = false
        surface.isHidden = false
        surface.cornerRadius = Self.cornerRadius
        picture.isHidden = false
        picture.isTextHidden = false
        setNeedsLayout()
        layer.shadowOpacity = ToastSurface.isGlass ? 0 : Self.shadowOpacity
        setShown(false)
        UIView.animate(withDuration: 0.3, delay: delay, options: []) {
            self.setShown(true)
        }
    }

    @objc private func handleTap() {
        onTap?()
    }
}

/// A still of assets flying from the header into the toast: the assets' places in the header's row, and the room around
/// them in the still
private final class AssetStill: UIView {
    /// An asset of a row of overlapping ones: its place in the row, its frame in the still and its corner radius there
    struct RowAsset {
        let index: Int
        let frame: CGRect
        let cornerRadius: CGFloat
    }

    let picture: UIImageView
    var indices: [Int] = []
    var margin: CGFloat = 0
    /// The assets of a row of overlapping ones, which the toast's picture shows each in its place
    var row: [RowAsset] = []

    var image: UIImage? { picture.image }

    init(image: UIImage) {
        picture = UIImageView(image: image)
        super.init(frame: picture.frame)
        isUserInteractionEnabled = false
        picture.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(picture)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }
}
