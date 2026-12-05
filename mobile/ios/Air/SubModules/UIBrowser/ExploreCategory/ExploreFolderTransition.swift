import UIComponents
import UIKit
import WalletContext
import WalletCore

/// The width of the stroke inside the folder's plate, as `DappFolderView` draws it
private let PLATE_STROKE_WIDTH: CGFloat = 1

/// Opens a dapp folder into its category list and closes it back, as a folder opens on the Home Screen: the folder's
/// rounded plate grows from where the folder is into the list's screen, its icons fly to their rows inside it, and
/// Explore recedes behind it, blurred and dimmed, while the bar fades from one screen's contents to the other's
@MainActor
final class ExploreFolderTransition: NSObject, WNavigationInPlaceTransition {
    static var isEnabled: Bool {
        UIView.areAnimationsEnabled && AppStorageHelper.animations && !UIAccessibility.isReduceMotionEnabled
    }

    private enum Timing {
        /// The plate and the icons share the glass bounce at the response of the Settings morph as the folder opens, so the
        /// icons keep inside the plate, and the folder springs back into place as it closes
        static let plate = GlassSpring(duration: 0.37, bounce: 0.25)
        /// Closing, the icons bounce less than the plate, as they would otherwise fly past the folder's edges while it
        /// springs back
        static let iconReturn = GlassSpring(duration: 0.37, bounce: 0.15)
        /// Explore recedes and returns along with them, without bounce, so it never grows past its size
        static let recession = GlassSpring(duration: 0.37, bounce: 0)
        /// Spreads the icons' starts as the folder opens; closing, they all start with the shrinking plate to keep inside it
        static let flightStagger: TimeInterval = 0.015
        static let maxStaggerSteps = 8
        /// The glass of a row's icon, which the folder's icons lack, comes in under the flying icon once the plate has
        /// grown into the list's screen, as a view under a mask can't draw it
        static let iconGlass: TimeInterval = 0.4
        /// The plate turns from the folder's color into the list's background, or back, and the folder's outline fades
        /// with it
        static let plateTint: TimeInterval = 0.25
        static let rowsIn: (delay: TimeInterval, stagger: TimeInterval, duration: TimeInterval) = (0.08, 0.025, 0.28)
        static let rowDrift: CGFloat = 4
        static let rowsOut: TimeInterval = 0.15
        /// The outgoing bar contents fade under the plate as the folder opens; closing, they fade before the shrinking
        /// plate leaves them over Explore
        static let barOut: (opening: TimeInterval, closing: TimeInterval) = (0.2, 0.1)
        /// The incoming bar contents fade in as the plate reaches the bar, as quickly as the labels of the Settings morph
        static let barIn: (delay: TimeInterval, duration: TimeInterval) = (0.12, 0.16)
        /// Explore blurs and dims as the folder opens, or clears as it closes
        static let backdrop: TimeInterval = 0.3
        /// Keeps the plate and icon copies over the folder until SwiftUI draws the folder again
        static let overlayHold: TimeInterval = 0.1
    }

    /// The scale Explore recedes to behind the open folder
    private static let recededScale: CGFloat = 0.92
    private static let recededDimming: CGFloat = 0.1
    /// How close a flying icon comes to its row before the row takes over from it
    private static let iconSettleDistance: CGFloat = 0.25
    private static let fadeInKey = "ExploreFolderTransition.fadeIn"

    private struct Flight {
        let siteURL: String
        let icon: UIImageView
        let end: CGRect
        let endCornerRadius: CGFloat
        let endAlpha: CGFloat
        let hasRow: Bool
    }

    private let isOpening: Bool
    private let exploreVC: ExploreVC
    private let categoryVC: ExploreCategoryVC
    private weak var navigationBar: UINavigationBar?
    /// The navigation bar before the push or pop: UIKit swaps the bar's contents at once under a custom transition, so
    /// this picture of the outgoing ones leaves gradually while the incoming ones fade in
    private let outgoingBar: UIView?

    /// Call before the push or pop starts, while the navigation bar still shows the outgoing screen
    init(isOpening: Bool, exploreVC: ExploreVC, categoryVC: ExploreCategoryVC) {
        self.isOpening = isOpening
        self.exploreVC = exploreVC
        self.categoryVC = categoryVC
        navigationBar = exploreVC.navigationController?.navigationBar
        outgoingBar = navigationBar?.snapshotView(afterScreenUpdates: false)
    }

    private var flightStagger: TimeInterval { isOpening ? Timing.flightStagger : 0 }

    func transitionDuration(using transitionContext: (any UIViewControllerContextTransitioning)?) -> TimeInterval {
        max(Self.getSettleDuration(of: Timing.recession),
            Self.getSettleDuration(of: Timing.plate) + flightStagger * Double(Timing.maxStaggerSteps))
    }

    func animateTransition(using context: any UIViewControllerContextTransitioning) {
        guard let toVC = context.viewController(forKey: .to),
              let fromView = context.view(forKey: .from),
              let toView = context.view(forKey: .to) else {
            context.completeTransition(false)
            return
        }
        let container = context.containerView
        toView.frame = context.finalFrame(for: toVC)
        // The list lies over Explore both ways, growing out of the folder or shrinking back into it
        if isOpening {
            container.addSubview(toView)
        } else {
            container.insertSubview(toView, belowSubview: fromView)
        }
        toView.layoutIfNeeded()

        let exploreView = isOpening ? fromView : toView
        let listView = isOpening ? toView : fromView
        let categoryId = categoryVC.categoryId
        let folder = exploreVC.getFolderFrames(categoryId: categoryId, in: container)
        let plateFrame = folder.plate ?? CGRect(origin: container.bounds.center, size: .zero)
        let rowFrames = categoryVC.getIconFrames(in: container)
        let restoreBackdrop = animateBackdrop(exploreView: exploreView, listView: listView)

        let overlay = UIView(frame: container.bounds)
        overlay.isUserInteractionEnabled = false
        overlay.accessibilityElementsHidden = true
        container.addSubview(overlay)

        let flights = categoryVC.siteURLs.compactMap { siteURL -> Flight? in
            guard let folderIcon = folder.icons[siteURL] else { return nil }
            let rowFrame = rowFrames[siteURL]
            // An icon without a row fades where it is. Each end keeps the rounding it shows there: a folder rounds its
            // icons by a fixed radius whatever their size, which iPad's wider folders make larger than a row's.
            let list = rowFrame.map { (frame: $0, cornerRadius: ExploreCategoryCell.iconCornerRadius) } ?? folderIcon
            let start = isOpening ? folderIcon : list
            let end = isOpening ? list : folderIcon
            let icon = Self.makeIcon(image: categoryVC.getIconImage(siteURL: siteURL),
                                     frame: start.frame,
                                     cornerRadius: start.cornerRadius)
            icon.alpha = isOpening || rowFrame != nil ? 1 : 0
            overlay.addSubview(icon)
            return Flight(siteURL: siteURL,
                          icon: icon,
                          end: end.frame,
                          endCornerRadius: end.cornerRadius,
                          endAlpha: !isOpening || rowFrame != nil ? 1 : 0,
                          hasRow: rowFrame != nil)
        }
        exploreVC.setHiddenFolder(categoryId: categoryId)
        categoryVC.hiddenIconSiteURLs = Set(flights.map(\.siteURL))
        if isOpening {
            for row in categoryVC.visibleRows {
                row.cell.hideIconGlass()
            }
        }

        // The list shows through the plate, which starts in the folder's color and takes the list's as it grows into the
        // part of the list that shows: on iPad the list runs on under the sidebar beside it. The plate keeps its rounding
        // up to the screen's own, so it stays a card all the way. A list in a column of a wider window ends square, as
        // its corners inside the window are, and the window rounds its own corners.
        let folderPlate = listView.convert(plateFrame, from: container)
        let listPlate = Self.getShownBounds(of: listView)
        let screenCornerRadius = listView.window.map { window in
            let isFullWindow = window.convert(listPlate, from: listView).insetBy(dx: -1, dy: -1).contains(window.bounds)
            return isFullWindow ? AgentDisplayCornerRadius.getRadius(for: window) : 0
        } ?? 0
        let plate = UIView(frame: isOpening ? folderPlate : listPlate)
        plate.backgroundColor = .black
        plate.layer.cornerCurve = .continuous
        plate.layer.cornerRadius = isOpening ? DappFolderView.plateCornerRadius : screenCornerRadius
        listView.mask = plate
        let plateTint = UIView(frame: listView.bounds)
        plateTint.backgroundColor = .air.folderFill
        plateTint.isUserInteractionEnabled = false
        plateTint.alpha = isOpening ? 1 : 0
        listView.addSubview(plateTint)
        // The folder's color is close to Explore's background, so its shadow and stroke outline it. They come in as the
        // plate takes the folder's color, or leave as it opens, so the outline never pops in or out. Both ride on the
        // plate: the stroke over the list, the shadow under it along a path, since a shadow that changes size without
        // one is drawn offscreen on every frame.
        let plateStart = container.convert(plate.frame, from: listView)
        let plateEnd = container.convert(isOpening ? listPlate : folderPlate, from: listView)
        let edgeShadow = PlateShadowView(frame: container.bounds)
        edgeShadow.setPlate(plateStart, cornerRadius: plate.layer.cornerRadius)
        edgeShadow.alpha = isOpening ? 1 : 0
        container.insertSubview(edgeShadow, belowSubview: listView)
        let edgeStroke = Self.makePlateStroke(frame: plateStart,
                                              cornerRadius: plate.layer.cornerRadius,
                                              traits: container.traitCollection)
        edgeStroke.alpha = edgeShadow.alpha
        overlay.insertSubview(edgeStroke, at: 0)

        let group = DispatchGroup()
        let exploreTransform = exploreView.transform
        let recededTransform = exploreTransform.scaledBy(x: Self.recededScale, y: Self.recededScale)
        exploreView.transform = isOpening ? exploreTransform : recededTransform
        Self.animate(on: Timing.recession, group: group) {
            exploreView.transform = self.isOpening ? recededTransform : exploreTransform
        }
        Self.animate(on: Timing.plate, group: group) {
            plate.frame = self.isOpening ? listPlate : folderPlate
            plate.layer.cornerRadius = self.isOpening ? screenCornerRadius : DappFolderView.plateCornerRadius
            edgeStroke.frame = plateEnd
            edgeStroke.layer.cornerRadius = plate.layer.cornerRadius
        }
        edgeShadow.animatePlate(to: plateEnd,
                                cornerRadius: isOpening ? screenCornerRadius : DappFolderView.plateCornerRadius,
                                on: Timing.plate)
        UIView.animate(withDuration: Timing.plateTint, delay: 0, options: isOpening ? .curveEaseOut : .curveEaseIn) {
            plateTint.alpha = self.isOpening ? 0 : 1
            edgeShadow.alpha = self.isOpening ? 0 : 1
            edgeStroke.alpha = edgeShadow.alpha
        }
        let restoreNavigationBar = animateNavigationBar(exploreView: exploreView, listView: listView, group: group)
        animateRows()
        var iconsSettleTime: TimeInterval = 0
        for (index, flight) in flights.enumerated() {
            let delay = flightStagger * Double(min(index, Timing.maxStaggerSteps))
            if flight.hasRow {
                iconsSettleTime = max(iconsSettleTime,
                                      delay + Self.getSettleTime(from: flight.icon.frame, to: flight.end, on: Timing.plate))
            }
            Self.animate(on: isOpening ? Timing.plate : Timing.iconReturn, delay: delay, group: group) {
                flight.icon.frame = flight.end
                flight.icon.layer.cornerRadius = flight.endCornerRadius
                flight.icon.alpha = flight.endAlpha
            }
        }
        if isOpening {
            // The animations begin once this pass is drawn, which the list's first layout can hold up for a few frames, so
            // what follows them counts from then rather than from now
            NextFrameObserver.observe { [self] in
                // The list shows whole once the plate has grown into it, and its glass comes in then, under the icons
                // still flying into their rows, rather than once the plate's bounce has settled
                DispatchQueue.main.asyncAfter(deadline: .now() + Self.getArrivalTime(of: Timing.plate)) { [self] in
                    listView.mask = nil
                    for row in categoryVC.visibleRows {
                        row.cell.showIconGlass(over: Timing.iconGlass)
                    }
                }
                // The rows take over from the icons once these have settled
                DispatchQueue.main.asyncAfter(deadline: .now() + iconsSettleTime) { [self] in
                    for flight in flights where flight.hasRow {
                        flight.icon.removeFromSuperview()
                    }
                    categoryVC.hiddenIconSiteURLs = []
                }
            }
        }
        group.notify(queue: .main) { [self] in
            exploreView.transform = exploreTransform
            listView.mask = nil
            plateTint.removeFromSuperview()
            restoreNavigationBar()
            restoreBackdrop()
            exploreVC.setHiddenFolder(categoryId: nil)
            categoryVC.hiddenIconSiteURLs = []
            // The folder casts its own shadow again as it comes back, and two shadows would darken it for a moment
            edgeShadow.removeFromSuperview()
            if isOpening {
                overlay.removeFromSuperview()
            } else {
                // With the list gone, the stroke filled with the folder's color stands in for the plate
                edgeStroke.backgroundColor = .air.folderFill
                DispatchQueue.main.asyncAfter(deadline: .now() + Timing.overlayHold) {
                    overlay.removeFromSuperview()
                }
            }
            context.completeTransition(!context.transitionWasCancelled)
        }
    }

    /// Lets the outgoing bar contents go with their screen, under the plate as Explore recedes or above the list as
    /// it closes, and fades the incoming ones in. Returns what takes the outgoing ones away.
    private func animateNavigationBar(exploreView: UIView, listView: UIView, group: DispatchGroup) -> () -> Void {
        guard let bar = navigationBar, let barHost = bar.superview, let container = listView.superview,
              let outgoingBar else { return {} }
        outgoingBar.frame = container.convert(bar.frame, from: barHost)
        outgoingBar.isUserInteractionEnabled = false
        outgoingBar.accessibilityElementsHidden = true
        if isOpening {
            container.insertSubview(outgoingBar, aboveSubview: exploreView)
            // Recedes about the screen's center along with Explore
            let offset = outgoingBar.center - container.bounds.center
            let scale = Self.recededScale
            Self.animate(on: Timing.recession, group: group) {
                outgoingBar.transform = CGAffineTransform(translationX: (scale - 1) * offset.width,
                                                          y: (scale - 1) * offset.height)
                    .scaledBy(x: scale, y: scale)
            }
        } else {
            container.insertSubview(outgoingBar, aboveSubview: listView)
        }
        UIView.animate(withDuration: isOpening ? Timing.barOut.opening : Timing.barOut.closing,
                       delay: 0,
                       options: .curveEaseOut) {
            outgoingBar.alpha = 0
        }

        Self.fadeIn(bar.layer)
        if isOpening, let title = categoryVC.navigationItem.title {
            // UIKit draws the incoming title past masks on the bar's views and puts it in the bar only after this pass,
            // before the first frame, so the title gets a fade of its own then
            DispatchQueue.main.async {
                if let label = Self.findLabel(showing: title, in: bar) { Self.fadeIn(label.layer) }
            }
        }
        return { outgoingBar.removeFromSuperview() }
    }

    /// Fades `layer` in, along with the bar's incoming contents, through a mask that goes away after, so the opacity that
    /// UIKit manages on it stays untouched. A mask shows through by the alpha of what it draws, not by its own opacity,
    /// so the mask's color fades in.
    private static func fadeIn(_ layer: CALayer) {
        let mask = CALayer()
        mask.backgroundColor = UIColor.black.cgColor
        mask.frame = layer.bounds.insetBy(dx: -layer.bounds.width, dy: -layer.bounds.height)
        let fade = CABasicAnimation(keyPath: #keyPath(CALayer.backgroundColor))
        fade.fromValue = UIColor.black.withAlphaComponent(0).cgColor
        fade.beginTime = mask.convertTime(CACurrentMediaTime(), from: nil) + Timing.barIn.delay
        fade.duration = Timing.barIn.duration
        fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
        fade.fillMode = .backwards
        let previousMask = layer.mask
        CATransaction.begin()
        CATransaction.setCompletionBlock {
            if layer.mask === mask { layer.mask = previousMask }
        }
        mask.add(fade, forKey: fadeInKey)
        layer.mask = mask
        CATransaction.commit()
    }

    private static func findLabel(showing text: String, in view: UIView) -> UILabel? {
        var pending = [view]
        while let next = pending.popLast() {
            if let label = next as? UILabel, label.text == text, !label.isHidden {
                return label
            }
            pending.append(contentsOf: next.subviews)
        }
        return nil
    }

    /// Blurs and dims Explore as it recedes behind the open folder, as the Home Screen behind an open folder, or clears it
    /// as it returns. Explore's own background fills in around it as it shrinks. Returns what takes all of it away.
    private func animateBackdrop(exploreView: UIView, listView: UIView) -> () -> Void {
        guard let container = listView.superview else { return {} }
        let fill = UIView(frame: container.bounds)
        fill.backgroundColor = exploreView.backgroundColor ?? .air.groupedBackground
        container.insertSubview(fill, belowSubview: exploreView)

        // The blur covers the whole screen rather than Explore alone, so the edges of Explore shrinking under it, and what
        // it draws past them, such as the next banner, come out as soft as the rest
        let material = UIBlurEffect(style: .systemThinMaterial)
        let blur = UIVisualEffectView(effect: isOpening ? nil : material)
        blur.frame = container.bounds
        blur.isUserInteractionEnabled = false
        container.insertSubview(blur, belowSubview: listView)

        let dim = UIView(frame: container.bounds)
        dim.backgroundColor = .black
        dim.isUserInteractionEnabled = false
        dim.alpha = isOpening ? 0 : Self.recededDimming
        container.insertSubview(dim, belowSubview: listView)

        UIViewPropertyAnimator(duration: Timing.backdrop, curve: .easeOut) {
            blur.effect = self.isOpening ? material : nil
            dim.alpha = self.isOpening ? Self.recededDimming : 0
        }.startAnimation()
        return {
            fill.removeFromSuperview()
            blur.removeFromSuperview()
            dim.removeFromSuperview()
        }
    }

    /// Brings the text beside each flying icon in one row after another, and a row without a flying icon whole, or fades
    /// them out as the folder closes
    private func animateRows() {
        for (index, row) in categoryVC.visibleRows.enumerated() {
            let views = categoryVC.hiddenIconSiteURLs.contains(row.siteURL) ? row.cell.detailViews : [row.cell.contentView]
            for view in views {
                if isOpening {
                    BlurTransition.animateIn(view.layer,
                                             duration: Timing.rowsIn.duration,
                                             delay: Timing.rowsIn.delay + Timing.rowsIn.stagger * Double(index),
                                             drift: Timing.rowDrift,
                                             shouldSkipBlur: true)
                } else {
                    BlurTransition.animateOut(view.layer, duration: Timing.rowsOut, shouldSkipBlur: true)
                }
            }
        }
    }

    /// Runs `animations` on `spring`, which sets its own length, as SwiftUI's springs do; this works on iOS 16, where
    /// UIKit's `springDuration` animations don't
    private static func animate(on spring: GlassSpring,
                                delay: TimeInterval = 0,
                                group: DispatchGroup,
                                animations: @escaping () -> Void) {
        group.enter()
        let timing = UISpringTimingParameters(mass: 1,
                                              stiffness: spring.stiffness,
                                              damping: spring.damping,
                                              initialVelocity: .zero)
        let animator = UIViewPropertyAnimator(duration: 0, timingParameters: timing)
        animator.addAnimations(animations)
        animator.addCompletion { _ in group.leave() }
        animator.startAnimation(afterDelay: delay)
    }

    /// When `spring`, starting at rest, first reaches its target, or comes to rest short of it
    private static func getArrivalTime(of spring: GlassSpring) -> TimeInterval {
        let restTime = getSettleDuration(of: spring)
        var time: TimeInterval = 0
        while time < restTime, spring.advance(value: 0, velocity: 0, target: 1, time: time).value < 1 {
            time += 1.0 / 240
        }
        return min(time, restTime)
    }

    /// How long `spring` takes to come to rest
    private static func getSettleDuration(of spring: GlassSpring) -> TimeInterval {
        GlassSpringCurve(startTime: 0, from: 0, target: 1, spring: spring).restTime
    }

    /// How long an icon flying from `start` to `end` on `spring` takes to come within `iconSettleDistance` of `end`
    /// for good
    private static func getSettleTime(from start: CGRect, to end: CGRect, on spring: GlassSpring) -> TimeInterval {
        let distance = max(abs(end.minX - start.minX), abs(end.minY - start.minY), abs(end.width - start.width))
        return GlassSpringCurve(startTime: 0, from: 0, target: distance, spring: spring,
                                restThreshold: iconSettleDistance / max(distance, 1)).restTime
    }

    /// The part of `view` that shows beside columns over it, such as iPad's sidebar: the horizontal insets of its safe
    /// area beyond the window's own
    private static func getShownBounds(of view: UIView) -> CGRect {
        let windowInsets = view.window?.safeAreaInsets ?? .zero
        let insets = view.safeAreaInsets
        return view.bounds.inset(by: UIEdgeInsets(top: 0,
                                                  left: max(0, insets.left - windowInsets.left),
                                                  bottom: 0,
                                                  right: max(0, insets.right - windowInsets.right)))
    }

    private static func makeIcon(image: UIImage?, frame: CGRect, cornerRadius: CGFloat) -> UIImageView {
        let icon = UIImageView(image: image)
        icon.frame = frame
        icon.contentMode = .scaleAspectFill
        icon.backgroundColor = image == nil ? .air.groupedItem : nil
        icon.clipsToBounds = true
        icon.layer.cornerCurve = .continuous
        icon.layer.cornerRadius = cornerRadius
        return icon
    }

    /// The stroke inside the folder's plate, as `DappFolderView` draws it
    private static func makePlateStroke(frame: CGRect, cornerRadius: CGFloat, traits: UITraitCollection) -> UIView {
        let stroke = UIView(frame: frame)
        stroke.isUserInteractionEnabled = false
        stroke.layer.cornerCurve = .continuous
        stroke.layer.cornerRadius = cornerRadius
        stroke.layer.borderWidth = PLATE_STROKE_WIDTH
        stroke.layer.borderColor = UIColor.air.groupedItem.resolvedColor(with: traits).cgColor
        return stroke
    }
}

/// Calls back once the next frame is drawn, when the animations started before it begin
@MainActor
private final class NextFrameObserver: NSObject {
    private var link: CADisplayLink?
    private var action: (() -> Void)?

    static func observe(_ action: @escaping () -> Void) {
        let observer = NextFrameObserver()
        observer.action = action
        // The display link holds the observer until it fires
        let link = CADisplayLink(target: observer, selector: #selector(fire))
        observer.link = link
        link.add(to: .main, forMode: .common)
    }

    @objc private func fire() {
        link?.invalidate()
        link = nil
        action?()
        action = nil
    }
}

/// The light shadow that `ExploreScreenDappFoldersView` gives each folder, cast along paths, so it follows a plate that
/// changes size without being drawn offscreen. SwiftUI casts the shadow from each part of the folder apart, so the
/// plate and its stroke cast one each, and the edge is darker than a single shadow would make it.
private final class PlateShadowView: UIView {
    private let strokeShadowLayer = CALayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        strokeShadowLayer.frame = bounds
        layer.addSublayer(strokeShadowLayer)
        let style = ViewShadowStyle.light
        for shadowLayer in [layer, strokeShadowLayer] {
            shadowLayer.shadowColor = UIColor(style.color).cgColor
            shadowLayer.shadowOpacity = 1
            shadowLayer.shadowRadius = style.blurRadius
            shadowLayer.shadowOffset = CGSize(width: style.offset.dx, height: style.offset.dy)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func setPlate(_ plate: CGRect, cornerRadius: CGFloat) {
        let paths = Self.makePaths(plate: plate, cornerRadius: cornerRadius)
        layer.shadowPath = paths.plate
        strokeShadowLayer.shadowPath = paths.stroke
    }

    /// Moves the shadow to `plate` on `spring`, in step with the views that `ExploreFolderTransition` moves on it
    func animatePlate(to plate: CGRect, cornerRadius: CGFloat, on spring: GlassSpring) {
        let paths = Self.makePaths(plate: plate, cornerRadius: cornerRadius)
        Self.animateShadowPath(of: layer, to: paths.plate, on: spring)
        Self.animateShadowPath(of: strokeShadowLayer, to: paths.stroke, on: spring)
    }

    private static func animateShadowPath(of layer: CALayer, to path: CGPath, on spring: GlassSpring) {
        let animation = CASpringAnimation(keyPath: #keyPath(CALayer.shadowPath))
        animation.mass = 1
        animation.stiffness = spring.stiffness
        animation.damping = spring.damping
        animation.fromValue = layer.shadowPath
        animation.toValue = path
        animation.duration = animation.settlingDuration
        layer.shadowPath = path
        layer.add(animation, forKey: #keyPath(CALayer.shadowPath))
    }

    /// The plate's shape, and the ring of its stroke: the inner outline runs backwards, so the nonzero rule that a
    /// shadow path is filled with leaves the inside out
    private static func makePaths(plate: CGRect, cornerRadius: CGFloat) -> (plate: CGPath, stroke: CGPath) {
        let stroke = UIBezierPath(roundedRect: plate, cornerRadius: cornerRadius)
        stroke.append(UIBezierPath(roundedRect: plate.insetBy(dx: PLATE_STROKE_WIDTH, dy: PLATE_STROKE_WIDTH),
                                   cornerRadius: max(cornerRadius - PLATE_STROKE_WIDTH, 0))
            .reversing())
        return (UIBezierPath(roundedRect: plate, cornerRadius: cornerRadius).cgPath, stroke.cgPath)
    }
}

/// The mass-1 spring parameters of a `GlassSpring`, for UIKit and Core Animation springs that move in step with it
private extension GlassSpring {
    var stiffness: CGFloat { pow(2 * .pi / response, 2) }
    var damping: CGFloat { 2 * dampingRatio * stiffness.squareRoot() }
}
