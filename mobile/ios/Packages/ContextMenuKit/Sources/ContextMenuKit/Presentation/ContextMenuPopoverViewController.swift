import UIKit

@available(iOS 26.0, *)
@MainActor
class ContextMenuPopoverViewController: UIViewController, ContextMenuNavigationViewDelegate, ContextMenuPresentationSession, UIPopoverPresentationControllerDelegate {
    private static let externalSelectionActivationDistance: CGFloat = 4.0
    // UIKit's dismissal completion trails the visual exit. Release the ContextMenuKit session sooner.
    private static let dismissalReadinessDelay: TimeInterval = 0.3

    private let configuration: ContextMenuConfiguration
    private let popoverSourceItem: UIBarButtonItem
    private weak var sourceView: UIView?
    private let sourceUserInterfaceLayoutDirection: UIUserInterfaceLayoutDirection
    private let maximumContentHorizontalInsets: UIEdgeInsets
    private var isDismissingMenu = false
    private var didNotifyDismissal = false
    private var dismissalReadinessWorkItem: DispatchWorkItem?
    private var pendingDismissalAction: (() -> Void)?
    private var initialExternalSelectionPoint: CGPoint?
    private var didMoveFromInitialExternalSelectionPoint = false
    private var isReplacingContent = false
    private var defaultPopoverLayoutMargins: UIEdgeInsets = .zero
    private var outsideDismissalControl: ContextMenuPopoverOutsideControl?
    private weak var outsideDismissalPresentationController: UIPopoverPresentationController?
    private var previousPassthroughViews: [UIView]?
    private var backgroundMaterialView: UIVisualEffectView?
    // Takes the popover's corners, which UIKit chooses, to read their radius
    private let cornerProbeView = UIView()

    private var usesAnchoredDismissal: Bool {
        self.modalPresentationStyle == .popover && self.configuration.popoverDisablesInteractiveDismissal
    }

    private lazy var customRowContext = ContextMenuCustomRowContext(dismissHandler: { [weak self] in
        self?.dismissMenu()
    })
    private lazy var navigationView = ContextMenuNavigationView(
        rootPage: self.configuration.rootPage,
        style: self.configuration.style,
        sourceUserInterfaceStyle: self.overrideUserInterfaceStyle,
        sourceUserInterfaceLayoutDirection: self.sourceUserInterfaceLayoutDirection,
        customRowContext: self.customRowContext,
        surface: .systemPresentation
    )

    var onWillDismiss: (() -> Void)?
    var onDidDismiss: (() -> Void)?

    init(
        configuration: ContextMenuConfiguration,
        sourceView: UIView,
        sourceUserInterfaceStyle: UIUserInterfaceStyle,
        sourceUserInterfaceLayoutDirection: UIUserInterfaceLayoutDirection,
        modalPresentationStyle: UIModalPresentationStyle = .popover,
        maximumContentHorizontalInsets: UIEdgeInsets = UIEdgeInsets(
            top: 0,
            left: 16,
            bottom: 0,
            right: 16
        )
    ) {
        self.configuration = configuration
        let popoverSourceItem = UIBarButtonItem(customView: sourceView)
        if configuration.popoverUsesSourceViewBounds {
            popoverSourceItem.width = sourceView.bounds.width
        }
        self.popoverSourceItem = popoverSourceItem
        self.sourceView = sourceView
        self.sourceUserInterfaceLayoutDirection = sourceUserInterfaceLayoutDirection
        self.maximumContentHorizontalInsets = maximumContentHorizontalInsets

        super.init(nibName: nil, bundle: nil)

        self.overrideUserInterfaceStyle = sourceUserInterfaceStyle
        self.modalPresentationStyle = modalPresentationStyle
        self.isModalInPresentation = self.usesAnchoredDismissal
        self.navigationView.delegate = self

        self.presentationController?.delegate = self

        if modalPresentationStyle == .popover, let popoverPresentationController {
            popoverPresentationController.delegate = self
            if configuration.popoverPointsAtSource {
                popoverPresentationController.sourceView = sourceView
                popoverPresentationController.sourceRect = sourceView.bounds
                popoverPresentationController.permittedArrowDirections = [.down, .up]
            } else {
                popoverPresentationController.sourceItem = self.popoverSourceItem
            }
            self.defaultPopoverLayoutMargins = popoverPresentationController.popoverLayoutMargins
        }

        self.updatePreferredContentSize()
        self.registerForSourceTraitChanges()
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()

        self.view.backgroundColor = .clear
        self.view.isOpaque = false
        if let material = self.configuration.popoverBackgroundMaterial {
            let background = UIVisualEffectView(effect: UIBlurEffect(style: material))
            background.isUserInteractionEnabled = false
            background.cornerConfiguration = .corners(radius: .containerConcentric())
            background.clipsToBounds = true
            self.view.addSubview(background)
            self.backgroundMaterialView = background
        }
        self.navigationView.requestLayout = { [weak self] in
            self?.updatePreferredContentSize()
        }
        self.cornerProbeView.isUserInteractionEnabled = false
        self.cornerProbeView.cornerConfiguration = .uniformCorners(radius: .containerConcentric())
        self.view.addSubview(self.cornerProbeView)
        self.view.addSubview(self.navigationView)
    }

    override func viewWillLayoutSubviews() {
        super.viewWillLayoutSubviews()
        self.updatePopoverLayoutMargins()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        self.installOutsideDismissalControlIfNeeded()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        self.installOutsideDismissalControlIfNeeded()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard !self.isReplacingContent else { return }

        self.installOutsideDismissalControlIfNeeded()

        self.backgroundMaterialView?.frame = self.view.bounds
        self.cornerProbeView.frame = self.navigationContentFrame
        let menuCornerRadius = self.cornerProbeView.effectiveRadius(corner: .topLeft)
        // Without a resolved shape the highlight keeps the style's panel radius
        self.navigationView.menuCornerRadius = menuCornerRadius > self.configuration.style.highlightHorizontalInset
            ? menuCornerRadius
            : nil
        let contentFrame = self.navigationContentFrame
        self.navigationView.transform = .identity
        self.navigationView.bounds = CGRect(origin: .zero, size: contentFrame.size)
        self.navigationView.center = CGPoint(x: contentFrame.midX, y: contentFrame.midY)
        self.navigationView.transform = self.navigationContentTransform
        self.navigationView.applyPanelLayout(panelSize: contentFrame.size)
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        self.removeOutsideDismissalControl()

        if self.isBeingDismissed || self.presentingViewController == nil {
            self.finishDismissalIfNeeded()
        }
    }

    override func accessibilityPerformEscape() -> Bool {
        guard self.usesAnchoredDismissal, !self.isReplacingContent else {
            return super.accessibilityPerformEscape()
        }
        self.dismissMenu()
        return true
    }

    private var canDismissFromOutsideTap: Bool {
        self.usesAnchoredDismissal && !self.isDismissingMenu && !self.didNotifyDismissal
            && !self.isReplacingContent && self.presentedViewController == nil
    }

    private var currentPresentationController: UIPresentationController? {
        self.activePresentationController ?? self.presentationController
    }

    private var popoverContentAndChromeView: UIView {
        guard let presentedView = self.currentPresentationController?.presentedView,
              let window = self.view.window,
              presentedView.window === window,
              self.view.isDescendant(of: presentedView),
              !self.view.bounds.isEmpty else {
            return self.view
        }
        let presentedRect = presentedView.convert(presentedView.bounds, to: window)
        let contentRect = self.view.convert(self.view.bounds, to: window)
        // Exclude the popup's chrome from outside taps, without treating its full-screen host as content.
        guard presentedRect.insetBy(dx: -0.5, dy: -0.5).contains(contentRect),
              presentedRect.width < window.bounds.width - 0.5,
              presentedRect.height < window.bounds.height - 0.5 else {
            return self.view
        }
        return presentedView
    }

    private func installOutsideDismissalControlIfNeeded() {
        guard self.canDismissFromOutsideTap,
              let containerView = self.currentPresentationController?.containerView,
              !(containerView is UIWindow),
              let window = self.view.window,
              containerView.window === window,
              self.view.isDescendant(of: containerView) else { return }
        if let control = self.outsideDismissalControl, control.superview === containerView {
            control.frame = containerView.bounds
            return
        }
        self.removeOutsideDismissalControl()

        // An empty popover container can pass outside hits to the presenting screen.
        // Give those touches a presentation-scoped target beneath the popup chrome.
        let control = ContextMenuPopoverOutsideControl(frame: containerView.bounds)
        control.backgroundColor = .clear
        control.isOpaque = false
        control.isAccessibilityElement = false
        control.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        control.contentViewProvider = { [weak self] in self?.popoverContentAndChromeView }
        control.addTarget(self, action: #selector(self.handleOutsideDismissal(_:)), for: .touchUpInside)
        containerView.insertSubview(control, at: 0)
        self.outsideDismissalControl = control
        if let popover = self.currentPresentationController as? UIPopoverPresentationController {
            self.outsideDismissalPresentationController = popover
            self.previousPassthroughViews = popover.passthroughViews
            // UIKit must deliver outside touches to the dismissal control, while the
            // presenting screen remains covered by that control.
            popover.passthroughViews = [control]
        }
    }

    private func removeOutsideDismissalControl() {
        if let popover = self.outsideDismissalPresentationController,
           let control = self.outsideDismissalControl,
           let passthroughViews = popover.passthroughViews,
           passthroughViews.count == 1, passthroughViews.first === control {
            popover.passthroughViews = self.previousPassthroughViews
        }
        self.outsideDismissalPresentationController = nil
        self.previousPassthroughViews = nil
        self.outsideDismissalControl?.removeFromSuperview()
        self.outsideDismissalControl = nil
    }

    @objc private func handleOutsideDismissal(_ control: UIControl) {
        guard control === self.outsideDismissalControl, self.canDismissFromOutsideTap else { return }
        self.dismissMenu()
    }

    func beginExternalSelection(at pointInWindow: CGPoint) {
        if self.initialExternalSelectionPoint == nil {
            self.initialExternalSelectionPoint = pointInWindow
        }
    }

    func updateExternalSelection(at pointInWindow: CGPoint) {
        if self.initialExternalSelectionPoint == nil {
            self.initialExternalSelectionPoint = pointInWindow
        }
        guard self.isViewLoaded,
              self.view.window != nil,
              let initialExternalSelectionPoint = self.initialExternalSelectionPoint else {
            return
        }

        if !self.didMoveFromInitialExternalSelectionPoint {
            let distance = abs(pointInWindow.y - initialExternalSelectionPoint.y)
            if distance > Self.externalSelectionActivationDistance {
                self.didMoveFromInitialExternalSelectionPoint = true
                self.navigationView.beginExternalSelection(at: pointInWindow)
            }
        } else {
            self.navigationView.updateExternalSelection(at: pointInWindow)
        }
    }

    func endExternalSelection(performAction: Bool) {
        defer {
            self.initialExternalSelectionPoint = nil
            self.didMoveFromInitialExternalSelectionPoint = false
        }
        guard self.didMoveFromInitialExternalSelectionPoint else {
            return
        }
        self.navigationView.endExternalSelection(performAction: performAction)
    }

    func navigationView(_ navigationView: ContextMenuNavigationView, didActivate action: ContextMenuActivation) {
        guard !self.isDismissingMenu, !self.isReplacingContent else { return }
        if action.dismissesMenu {
            self.dismissMenu(action: action.handler)
        } else {
            action.handler?()
        }
    }

    func adaptivePresentationStyle(
        for controller: UIPresentationController
    ) -> UIModalPresentationStyle {
        .none
    }

    func adaptivePresentationStyle(
        for controller: UIPresentationController,
        traitCollection: UITraitCollection
    ) -> UIModalPresentationStyle {
        .none
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        self.finishDismissalIfNeeded()
    }

    func presentationControllerWillDismiss(_ presentationController: UIPresentationController) {
        guard self.beginDismissal(action: nil) else {
            return
        }
        guard let transitionCoordinator = presentationController.presentingViewController.transitionCoordinator,
              transitionCoordinator.isInteractive else {
            self.scheduleDismissalReadiness()
            return
        }
        transitionCoordinator.notifyWhenInteractionChanges { [weak self] context in
            if context.isCancelled {
                self?.cancelDismissalIfNeeded()
            } else {
                self?.scheduleDismissalReadiness()
            }
        }
    }

    private func updatePreferredContentSize() {
        guard !self.isReplacingContent else { return }
        let preferredSize = self.navigationView.preferredPanelSize(
            constrainedTo: self.maximumContentSize()
        )
        guard preferredSize != self.preferredContentSize else {
            return
        }
        self.preferredContentSize = preferredSize
        self.updatePopoverLayoutMargins()
        self.navigationController?.preferredContentSize = preferredSize
        self.sheetPresentationController?.invalidateDetents()
        self.viewIfLoaded?.setNeedsLayout()
    }

    private func updatePopoverLayoutMargins() {
        guard self.configuration.popoverVerticalAlignment == .sourceTop,
              let popoverPresentationController,
              let sourceView,
              let window = sourceView.window else {
            return
        }
        let sourceTop = sourceView.convert(sourceView.bounds, to: window).minY
        var margins = self.defaultPopoverLayoutMargins
        let availableBottom = window.bounds.maxY - window.safeAreaInsets.bottom - margins.bottom
        if sourceTop + self.preferredContentSize.height <= availableBottom {
            // UIKit applies popover margins inside the window's safe area.
            margins.top = max(margins.top, sourceTop - window.bounds.minY - window.safeAreaInsets.top)
        }
        if popoverPresentationController.popoverLayoutMargins != margins {
            popoverPresentationController.popoverLayoutMargins = margins
        }
    }

    var navigationContentFrame: CGRect {
        self.view.bounds
    }

    var navigationContentTransform: CGAffineTransform {
        .identity
    }

    func finishMenuForContentReplacement() {
        self.isReplacingContent = true
        self.navigationView.clearSelections()
        self.view.isUserInteractionEnabled = false
        self.view.accessibilityElementsHidden = true
        self.finishDismissalIfNeeded()
    }

    private func maximumContentSize() -> CGSize {
        let windowBounds = self.sourceView?.window?.bounds ?? UIScreen.main.bounds
        let safeAreaInsets = self.sourceView?.window?.safeAreaInsets ?? .zero
        let availableWidth = max(
            1.0,
            windowBounds.width
                - safeAreaInsets.left
                - safeAreaInsets.right
                - self.maximumContentHorizontalInsets.left
                - self.maximumContentHorizontalInsets.right
        )
        let availableHeight = max(
            1.0,
            windowBounds.height - safeAreaInsets.top - safeAreaInsets.bottom
        )
        return CGSize(
            width: min(self.configuration.style.maxWidth, availableWidth),
            height: max(120.0, availableHeight * self.configuration.style.maximumHeightRatio)
        )
    }

    func dismiss() {
        if self.isBeingPresented, let transitionCoordinator,
           transitionCoordinator.animate(alongsideTransition: nil, completion: { [weak self] _ in
               self?.dismissMenu()
           }) {
            return
        }
        self.dismissMenu()
    }

    private func dismissMenu(action: (() -> Void)? = nil) {
        guard self.beginDismissal(action: action) else {
            return
        }

        self.dismiss(animated: true) { [weak self] in
            self?.finishDismissalIfNeeded()
        }
        self.scheduleDismissalReadiness()
    }

    private func beginDismissal(action: (() -> Void)?) -> Bool {
        guard !self.isDismissingMenu else {
            return false
        }
        self.isDismissingMenu = true
        self.pendingDismissalAction = action
        self.initialExternalSelectionPoint = nil
        self.didMoveFromInitialExternalSelectionPoint = false
        self.navigationView.clearSelections()
        self.view.isUserInteractionEnabled = false
        return true
    }

    private func scheduleDismissalReadiness() {
        guard !self.didNotifyDismissal, self.dismissalReadinessWorkItem == nil else {
            return
        }
        let workItem = DispatchWorkItem { [weak self] in
            self?.finishDismissalIfNeeded()
        }
        self.dismissalReadinessWorkItem = workItem
        DispatchQueue.main.asyncAfter(
            deadline: .now() + Self.dismissalReadinessDelay,
            execute: workItem
        )
    }

    private func cancelDismissalIfNeeded() {
        guard !self.didNotifyDismissal else {
            return
        }
        self.dismissalReadinessWorkItem?.cancel()
        self.dismissalReadinessWorkItem = nil
        self.pendingDismissalAction = nil
        self.isDismissingMenu = false
        self.view.isUserInteractionEnabled = true
    }

    private func finishDismissalIfNeeded() {
        guard !self.didNotifyDismissal else {
            return
        }
        self.removeOutsideDismissalControl()
        self.dismissalReadinessWorkItem?.cancel()
        self.dismissalReadinessWorkItem = nil
        self.didNotifyDismissal = true
        let onWillDismiss = self.onWillDismiss
        self.onWillDismiss = nil
        onWillDismiss?()
        let onDidDismiss = self.onDidDismiss
        self.onDidDismiss = nil
        onDidDismiss?()
        self.performPendingDismissalActionIfNeeded()
    }

    private func performPendingDismissalActionIfNeeded() {
        let action = self.pendingDismissalAction
        self.pendingDismissalAction = nil
        action?()
    }

    private func registerForSourceTraitChanges() {
        guard self.configuration.userInterfaceStyle == nil, let sourceView else {
            return
        }
        sourceView.registerForTraitChanges(
            [UITraitUserInterfaceStyle.self],
            target: self,
            action: #selector(self.handleSourceTraitChange(_:previousTraitCollection:))
        )
    }

    @objc private func handleSourceTraitChange(_ sourceView: UIView, previousTraitCollection: UITraitCollection) {
        guard previousTraitCollection.userInterfaceStyle != sourceView.traitCollection.userInterfaceStyle else {
            return
        }
        let userInterfaceStyle = ContextMenuVisuals.resolvedUserInterfaceStyle(for: sourceView.traitCollection)
        self.overrideUserInterfaceStyle = userInterfaceStyle
        self.navigationView.updateUserInterfaceStyle(userInterfaceStyle)
    }
}

@available(iOS 26.0, *)
@MainActor
private final class ContextMenuPopoverOutsideControl: UIControl {
    var contentViewProvider: (() -> UIView?)?

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        guard super.point(inside: point, with: event) else { return false }
        guard let contentView = self.contentViewProvider?(), contentView.window === self.window else { return true }
        return !contentView.bounds.contains(self.convert(point, to: contentView))
    }
}
