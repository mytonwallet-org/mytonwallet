import SwiftUI
import UIComponents
import UIKit
import WalletContext

@MainActor
public protocol HomeToolbarEditorHost: AnyObject {
    /// The stored configuration, which a drag changes
    var toolbarEditorConfiguration: HomeToolbarConfiguration { get }
    /// What the toolbar shows for a stored configuration, such as less the actions the account cannot use
    func getToolbarEditorDisplayedConfiguration(_ configuration: HomeToolbarConfiguration) -> HomeToolbarConfiguration
    func commitToolbarEditorConfiguration(_ configuration: HomeToolbarConfiguration)
    /// Whether the toolbar can be rearranged now
    var canEditToolbar: Bool { get }
    /// Whether the top bar's account button can be moved now, along the top bar alone while the toolbar cannot be
    /// rearranged, such as on the Agent tab, whose bar stands where the toolbar is
    var canEditTopBar: Bool { get }
    /// Whether the row under the wallet card can be rearranged now, also while the toolbar cannot, such as where it
    /// stands upright at the side of the screen
    var canEditCardRow: Bool { get }
    /// The view that dims the screen under the toolbar while it is rearranged, and the view it goes below
    var toolbarEditorDimmingAnchor: (container: UIView, sibling: UIView)? { get }
    /// The bottom bar's view in the dimming's container, which dims too while only the top bar can take the dragged
    /// item
    var toolbarEditorBarView: UIView? { get }
    /// A view beside the dimming's container, such as the iPad's sidebar, which dims along with the screen
    var toolbarEditorSideView: UIView? { get }
    /// The screen under the toolbar dims and brightens back. Whatever the host floats over that screen above the
    /// dimming steps aside meanwhile.
    func setToolbarEditorDimmed(_ isDimmed: Bool)
    /// The account button's place on a side of the top bar, in window coordinates, where the top bar can show it
    func getTopAccountFrame(isAtStart: Bool) -> CGRect?
    /// Hides the top bar's account button while its copy is dragged or lands
    func setTopAccountHeld(_ isHeld: Bool)
    /// While the account button is dragged the top bar keeps room for its free place at the end `isAtStart`. With
    /// `isActive` false the top bar shows what is stored.
    func setTopAccountDrag(isActive: Bool, isAtStart: Bool?)
    /// The tabs on the top bar as they stand on screen, in window coordinates, which stay bright while the account
    /// button can drop beside them
    var toolbarEditorTopBarFrame: CGRect? { get }
    /// Whether a hold on an account button also opens its menu. The button then lifts only once the finger moves
    /// sideways, away from the menu.
    var opensMenuOnAccountsHold: Bool { get }
    var toolbarEditorShelf: (any HomeToolbarEditorShelf)? { get }
    /// The row of actions under the wallet card, where a dragged action can drop too
    var toolbarEditorCardRow: (any HomeToolbarEditorCardRow)? { get }
    /// A hold on the account button that opened its menu is turning into a drag
    func toolbarEditorWillLiftAccounts()
}

/// Where the buttons the toolbar does not show are kept beside it, such as a grid of them in settings. A button
/// dragged off the toolbar drops there instead of on a Remove target, and the shelf shows the place it would take.
@MainActor
public protocol HomeToolbarEditorShelf: AnyObject {
    /// `item` is being dragged. The shelf keeps a place for it while a drop would leave it there, and closes the place
    /// while the toolbar would take it.
    func setDraggedItem(_ item: HomeToolbarItem, staysOnShelf: Bool)
    /// Where the dragged copy of `item` lands, in window coordinates. Without a place of its own to show, the item
    /// is absorbed into the frame.
    func getLandingFrame(for item: HomeToolbarItem) -> (frame: CGRect, isAbsorbed: Bool)
    /// The drag is over and the dragged copy is gone
    func endDrag()
}

public extension HomeToolbarEditorHost {
    var canEditTopBar: Bool { canEditToolbar }
    var canEditCardRow: Bool { canEditToolbar }
    var toolbarEditorShelf: (any HomeToolbarEditorShelf)? { nil }
    var toolbarEditorCardRow: (any HomeToolbarEditorCardRow)? { nil }
    var toolbarEditorDimmingAnchor: (container: UIView, sibling: UIView)? { nil }
    var toolbarEditorBarView: UIView? { nil }
    var toolbarEditorSideView: UIView? { nil }
    func setToolbarEditorDimmed(_ isDimmed: Bool) {}
    func getTopAccountFrame(isAtStart: Bool) -> CGRect? { nil }
    func setTopAccountHeld(_ isHeld: Bool) {}
    func setTopAccountDrag(isActive: Bool, isAtStart: Bool?) {}
    var toolbarEditorTopBarFrame: CGRect? { nil }
    var opensMenuOnAccountsHold: Bool { false }
    func toolbarEditorWillLiftAccounts() {}
}

/// Rearranges the home toolbar by dragging: a held button lifts off the toolbar as a piece of glass, the others
/// wiggle and make room where it would drop, and dropping it away from the toolbar removes it. An action lifted out
/// of the actions menu, and the account button lifted off the top bar, drop onto the toolbar the same way. An action
/// also drops into the row under the wallet card and lifts off it, each action standing in one place.
@MainActor
public final class HomeToolbarEditor: NSObject, UIGestureRecognizerDelegate {
    private enum Origin {
        case toolbar
        case topBar
        case cardRow
        case external
    }

    /// Where a drop now would leave the dragged item
    private enum Zone {
        case toolbar
        case cardRow
        case none
    }

    private struct Session {
        var item: HomeToolbarItem
        var origin: Origin
        /// A hold that also opened a menu waits for the finger to move before it lifts the button
        var isPending: Bool
        var startPoint: CGPoint
        var touchOffset = CGPoint.zero
        /// When the dragged glass began to slide under the finger, for a drag that took it by its edge
        var touchOffsetEaseStart: CFTimeInterval?
        var isInside: Bool
        var zone = Zone.none
        /// The account button can drop on the top bar
        var canDropOnTopBar = false
        /// The toolbar takes the item, which it does not while only the top bar can be rearranged
        var canDropOnToolbar = true
        /// The top bar's end where a drop now would leave the account button, `nil` while it would go to the toolbar
        var isTopDropAtStart: Bool?
        /// The place in the row under the card where a drop now would leave the item
        var cardRowIndex: Int?
        var isTopAtStart = false
        /// Over a toolbar that has no room for the item
        var isRefused = false
        /// A drop now would leave the item on the host's shelf
        var staysOnShelf = false
        /// The end of the toolbar where the dragged field stands as a circle, `true` for its start; `nil` while it is
        /// a field among the buttons
        var compactFieldEnd: Bool?
    }

    public weak var host: (any HomeToolbarEditorHost)?
    /// Lifts the toolbar's buttons. Add it to a view that contains the toolbar.
    public let holdRecognizer = UILongPressGestureRecognizer()
    /// Which of the field and the actions button can be dragged too: neither where a hold on them means something else
    public var draggableFixedItems: Set<HomeToolbarItem> = [.search]
    public var isDragging: Bool { session != nil }

    private let toolbar: UniversalSearchFieldView
    private var session: Session?
    /// Draws the held button of the row under the card as it looks there, for the glass that lifts off it
    private var cardRowStandIn: (() -> UIView?)?
    private var overlay: HomeToolbarEditOverlayView?
    private var dimmingView: UIView?
    private var sideDimmingView: UIView?
    private var dimmingHoleLink: CADisplayLink?
    private let selectionFeedback = UISelectionFeedbackGenerator()

    private static let pendingSlop: CGFloat = 10
    private static let toolbarZoneMargin: CGFloat = 40
    private static let cardRowZoneMargin: CGFloat = 24
    private static let touchOffsetEaseDuration: CFTimeInterval = 0.25
    /// How far past an end of the toolbar the field is pushed, with the finger how near that end, to turn into a
    /// circle there
    private static let compactFieldPush: CGFloat = 16
    private static let compactFieldEnterDistance: CGFloat = 40
    /// How far from the toolbar's end the finger takes the circle to turn back into a field, farther than it comes in
    /// so that the shape does not flicker at the edge
    private static let compactFieldExitDistance: CGFloat = 72

    public init(toolbar: UniversalSearchFieldView, host: any HomeToolbarEditorHost) {
        self.toolbar = toolbar
        self.host = host
        super.init()
        holdRecognizer.minimumPressDuration = 0.4
        holdRecognizer.delegate = self
        holdRecognizer.addTarget(self, action: #selector(handleHold(_:)))
        toolbar.onHomeEditInterruption = { [weak self] in self?.cancel() }
    }

    // MARK: - Starting a drag

    @objc private func handleHold(_ recognizer: UILongPressGestureRecognizer) {
        let point = recognizer.locationInWindow
        switch recognizer.state {
        case .began:
            guard let item = toolbar.getHomeItem(at: recognizer.location(in: toolbar)),
                  let frame = getToolbarItemFrame(item) else { return }
            // Where the account button's menu opens under the same hold, the drag waits to see where the finger goes
            let isPending = item == .accounts && host?.opensMenuOnAccountsHold == true
            session = Session(item: item, origin: .toolbar, isPending: isPending, startPoint: point, isInside: true)
            session?.touchOffset = CGPoint(x: frame.midX - point.x, y: frame.midY - point.y)
            // In the column the field is a circle wherever it goes, and turns into none at its ends
            if item == .search, !toolbar.isHomeColumn, let configuration = host?.toolbarEditorConfiguration,
               configuration.isSearchCompact {
                session?.compactFieldEnd = configuration.visibleItems.first == .search
            }
            if !isPending { lift(from: frame) }
        case .changed:
            moveDrag(to: point)
        case .ended:
            endDrag(at: point)
        default:
            cancel()
        }
    }

    /// Follows a hold on the top bar's account button. Forward every state of the hold's recognizer.
    public func handleTopAccountHold(_ recognizer: UIGestureRecognizer, isAtStart: Bool) {
        let point = recognizer.locationInWindow
        switch recognizer.state {
        case .began:
            guard session == nil, host?.canEditTopBar == true,
                  let frame = host?.getTopAccountFrame(isAtStart: isAtStart) else { return }
            let isPending = host?.opensMenuOnAccountsHold == true
            session = Session(item: .accounts, origin: .topBar, isPending: isPending, startPoint: point, isInside: false)
            session?.isTopAtStart = isAtStart
            session?.canDropOnToolbar = host?.canEditToolbar == true
            session?.touchOffset = CGPoint(x: frame.midX - point.x, y: frame.midY - point.y)
            if !isPending { lift(from: frame) }
        case .changed:
            moveDrag(to: point)
        case .ended:
            endDrag(at: point)
        default:
            cancel()
        }
    }

    /// Takes over an item that is already being dragged elsewhere, such as an action out of the actions menu.
    /// `standIn` shows the item as it looked there, at `frame` in window coordinates with corners of `cornerRadius`;
    /// it turns into the toolbar's glass. The caller reports the finger with `moveDrag` and `endDrag`.
    @discardableResult
    public func beginExternalDrag(
        item: HomeToolbarItem,
        standIn: UIView,
        frame: CGRect,
        cornerRadius: CGFloat,
        touch: CGPoint
    ) -> Bool {
        let canDropOnToolbar = host?.canEditToolbar == true
        guard session == nil, canDropOnToolbar || item.isAction && host?.canEditCardRow == true,
              let window = toolbar.window else { return false }
        session = Session(item: item, origin: .external, isPending: false, startPoint: touch, isInside: false)
        session?.canDropOnToolbar = canDropOnToolbar
        session?.touchOffset = CGPoint(x: frame.midX - touch.x, y: frame.midY - touch.y)
        let overlay = makeOverlay(in: window)
        showPlatter(on: overlay, item: item, standIn: standIn, frame: frame, cornerRadius: cornerRadius)
        // The finger ends up carrying the glass by its middle
        session?.touchOffsetEaseStart = CACurrentMediaTime()
        if usesShelf(for: item) {
            session?.staysOnShelf = true
            host?.toolbarEditorShelf?.setDraggedItem(item, staysOnShelf: true)
        }
        beginEdit(reservesSlot: false)
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        return true
    }

    /// Follows a hold on a button in the row under the wallet card. Forward every state of the hold's recognizer.
    /// `standIn` shows the button as it looks in the row; it turns into the toolbar's glass.
    public func handleCardRowHold(
        _ recognizer: UIGestureRecognizer,
        item: HomeToolbarItem,
        makeStandIn: @escaping () -> UIView?
    ) {
        handleCardRowHold(state: recognizer.state, point: recognizer.locationInWindow, item: item, makeStandIn: makeStandIn)
    }

    /// Follows a hold on a button in the row under the wallet card, given by every state of the hold and its point in
    /// window coordinates. A hold that also opens the button's menu lifts the button as the account button's does,
    /// once the finger heads away from the menu.
    public func handleCardRowHold(
        state: UIGestureRecognizer.State,
        point: CGPoint,
        item: HomeToolbarItem,
        makeStandIn: @escaping () -> UIView?,
        opensMenu: Bool = false
    ) {
        switch state {
        case .began:
            guard session == nil, host?.canEditCardRow == true,
                  let frame = host?.toolbarEditorCardRow?.getCardRowItemFrame(item) else { return }
            session = Session(item: item, origin: .cardRow, isPending: opensMenu, startPoint: point, isInside: false)
            session?.canDropOnToolbar = host?.canEditToolbar == true
            session?.touchOffset = CGPoint(x: frame.midX - point.x, y: frame.midY - point.y)
            // The row keeps the button's own place free, where a drop puts it back
            session?.cardRowIndex = host?.toolbarEditorConfiguration.cardItems.firstIndex(of: item)
            cardRowStandIn = makeStandIn
            if !opensMenu { lift(from: frame) }
        case .changed:
            moveDrag(to: point)
        case .ended:
            endDrag(at: point)
        default:
            cancel()
        }
    }

    private func lift(from frame: CGRect) {
        guard let session, let window = toolbar.window else { return }
        let overlay = makeOverlay(in: window)
        let standIn = session.origin == .cardRow ? cardRowStandIn?() : nil
        cardRowStandIn = nil
        let cornerRadius = session.origin == .cardRow
            ? Self.getCardRowCornerRadius(height: frame.height)
            : min(frame.width, frame.height) / 2
        showPlatter(on: overlay, item: session.item, standIn: standIn, frame: frame, cornerRadius: cornerRadius)
        if standIn != nil {
            // The finger ends up carrying the glass by its middle
            self.session?.touchOffsetEaseStart = CACurrentMediaTime()
        }
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        selectionFeedback.prepare()
        beginEdit(reservesSlot: session.origin == .toolbar)
        // The shelf shows where the button could go even while it has nothing on it
        if usesShelf(for: session.item) {
            host?.toolbarEditorShelf?.setDraggedItem(session.item, staysOnShelf: false)
        }
        let canDropOnTopBar = session.item == .accounts && host?.getTopAccountFrame(isAtStart: session.isTopAtStart) != nil
        if session.origin == .topBar || canDropOnTopBar {
            host?.setTopAccountHeld(true)
        }
        if canDropOnTopBar {
            // The top bar keeps its free place while the button is dragged, ringed while a drop would leave it there
            let isTopDropAtStart = session.isInside ? nil : session.isTopAtStart
            self.session?.canDropOnTopBar = true
            self.session?.isTopDropAtStart = isTopDropAtStart
            host?.setTopAccountDrag(isActive: true, isAtStart: session.isTopAtStart)
            overlay.showSlotTarget(
                host?.getTopAccountFrame(isAtStart: session.isTopAtStart),
                isTargeted: isTopDropAtStart != nil
            )
        } else if session.item.isHideable, session.origin == .toolbar || session.origin == .cardRow,
                  !usesShelf(for: session.item) {
            // Over the toolbar, or at the bottom of the screen while the toolbar stands at its side
            let bottom = window.bounds.maxY - window.safeAreaInsets.bottom
            let anchor = session.canDropOnToolbar && !toolbar.isHomeColumn
                ? toolbar.convert(toolbar.bounds, to: nil)
                : CGRect(x: 0, y: bottom, width: window.bounds.width, height: 0)
            overlay.showRemoveTarget(above: anchor)
        }
    }

    /// The glass lifts as a circle of a toolbar button's size, and the field as a capsule of its own width
    private func showPlatter(
        on overlay: HomeToolbarEditOverlayView,
        item: HomeToolbarItem,
        standIn: UIView?,
        frame: CGRect,
        cornerRadius: CGFloat
    ) {
        let size = HomeToolbarLayout.buttonSize
        overlay.showPlatter(
            content: toolbar.makeHomeItemContentCopy(item),
            isFillingPlatter: item == .search,
            standIn: standIn,
            frame: frame,
            cornerRadius: cornerRadius,
            liftedSize: item == .search ? CGSize(width: max(frame.width, size), height: size) : CGSize(width: size, height: size)
        )
    }

    /// The corners of a button under the card, as `WScalableButton` draws them
    private static func getCardRowCornerRadius(height: CGFloat) -> CGFloat {
        min(WScalableButton.preferredCornerRadius, height / 2)
    }

    /// Whether `item` goes to the host's shelf when it is not on the toolbar. The account button goes to the top bar.
    private func usesShelf(for item: HomeToolbarItem) -> Bool {
        host?.toolbarEditorShelf != nil && item.isHideable && item != .accounts
    }

    private func beginEdit(reservesSlot: Bool) {
        guard let session else { return }
        if session.canDropOnToolbar {
            toolbar.setHomeEdit(
                HomeToolbarEdit(item: session.item, order: toolbar.homeConfiguration.order, reservesSlot: reservesSlot),
                animated: true
            )
        }
        if session.item.isAction {
            host?.toolbarEditorCardRow?.setCardRowDrag(session.item, index: session.cardRowIndex)
        }
        showDimming()
    }

    // MARK: - Following the finger

    public func moveDrag(to point: CGPoint) {
        guard var session else { return }
        if session.isPending {
            let dx = point.x - session.startPoint.x
            let dy = point.y - session.startPoint.y
            guard hypot(dx, dy) >= Self.pendingSlop else { return }
            // A finger that heads for the menu picks from it
            if abs(dy) > abs(dx), session.origin == .toolbar ? dy < 0 : dy > 0 {
                self.session = nil
                cardRowStandIn = nil
                return
            }
            session.isPending = false
            self.session = session
            if session.origin == .cardRow {
                host?.toolbarEditorCardRow?.cardRowWillLift(session.item)
            } else {
                host?.toolbarEditorWillLiftAccounts()
            }
            let frame = switch session.origin {
            case .topBar: host?.getTopAccountFrame(isAtStart: session.isTopAtStart)
            case .cardRow: host?.toolbarEditorCardRow?.getCardRowItemFrame(session.item)
            case .toolbar, .external: getToolbarItemFrame(session.item)
            }
            guard let frame else {
                self.session = nil
                return
            }
            lift(from: frame)
            // Lifting fills in what the drag carries, such as the account button's place on the top bar
            guard let lifted = self.session else { return }
            session = lifted
        }
        guard let overlay else { return }
        var offset = session.touchOffset
        if let start = session.touchOffsetEaseStart {
            let remaining = max(0, 1 - (CACurrentMediaTime() - start) / Self.touchOffsetEaseDuration)
            offset = CGPoint(x: offset.x * remaining, y: offset.y * remaining)
        }
        overlay.movePlatter(to: CGPoint(x: point.x + offset.x, y: point.y + offset.y))
        let center = overlay.platterCenter
        let zone = getZone(center, for: session)
        let isInside = zone == .toolbar
        // Stored, so read once for the move
        let configuration = host?.toolbarEditorConfiguration
        let canHold = checkToolbarHold(session, in: configuration)
        let canRowHold = checkCardRowHold(session, in: configuration)
        var edit = toolbar.homeEdit ?? HomeToolbarEdit(item: session.item, order: toolbar.homeConfiguration.order, reservesSlot: false)
        let wasFieldCompact = session.compactFieldEnd != nil
        if isInside, canHold {
            if session.item == .search, !toolbar.isHomeColumn {
                session.compactFieldEnd = getCompactFieldEnd(session, finger: point)
            }
            if let isAtStart = session.compactFieldEnd {
                edit.order = HomeToolbarLayout.getCompactFieldOrder(edit.order, isAtStart: isAtStart)
            } else {
                edit.order = toolbar.getHomeOrder(moving: session.item, toward: toolbar.convert(center, from: nil))
            }
            if session.item == .search, !toolbar.isHomeColumn { edit.isFieldCompact = session.compactFieldEnd != nil }
            edit.reservesSlot = true
        } else {
            // The field and the actions button have nowhere else to go. The actions button's place goes back to its
            // own, at the end, where a drop away from the toolbar lands it.
            edit.reservesSlot = !session.item.isHideable
            if session.item == .actions {
                edit.order = edit.order.filter { $0 != .actions } + [.actions]
                if let configuration, configuration.isSearchCompact, configuration.visibleItems.last == .search {
                    edit.order = HomeToolbarLayout.getCompactFieldOrder(edit.order, isAtStart: false)
                }
            }
        }
        let isRowRefused = zone == .cardRow && !canRowHold
        let isRefused = isInside && !canHold || isRowRefused
        if isRefused != session.isRefused {
            session.isRefused = isRefused
            let row = isRowRefused ? host?.toolbarEditorCardRow?.cardRowFrame : nil
            let isRowKept = row != nil && checkCardRowKept(in: configuration)
            overlay.setFullHintShown(
                isRefused,
                above: row ?? toolbar.convert(toolbar.bounds, to: nil),
                title: lang(row == nil ? "$toolbar_full_title" : "$card_actions_full_title"),
                subtitle: lang(isRowKept ? "$card_actions_full_kept_hint" : "$toolbar_full_hint")
            )
            if isRefused { UINotificationFeedbackGenerator().notificationOccurred(.error) }
        }
        var hasChanged = false
        if session.canDropOnToolbar, edit != toolbar.homeEdit {
            toolbar.setHomeEdit(edit, animated: true)
            hasChanged = toolbar.homeEdit == edit
        }
        if session.item == .search, (session.compactFieldEnd != nil) != wasFieldCompact {
            reshapeFieldPlatter(isCompact: session.compactFieldEnd != nil, overlay: overlay)
            if session.touchOffsetEaseStart == nil { session.touchOffsetEaseStart = CACurrentMediaTime() }
            hasChanged = true
        }
        let cardRowIndex = zone == .cardRow && canRowHold
            ? host?.toolbarEditorCardRow?.getCardRowIndex(at: center)
            : nil
        if cardRowIndex != session.cardRowIndex {
            session.cardRowIndex = cardRowIndex
            host?.toolbarEditorCardRow?.setCardRowDrag(session.item, index: cardRowIndex)
            hasChanged = true
        }
        let staysOnShelf = usesShelf(for: session.item) && !(isInside && canHold) && cardRowIndex == nil
        if staysOnShelf != session.staysOnShelf {
            session.staysOnShelf = staysOnShelf
            host?.toolbarEditorShelf?.setDraggedItem(session.item, staysOnShelf: staysOnShelf)
            hasChanged = true
        }
        // The toolbar rings its own place for the item; the top bar's is drawn here
        if session.canDropOnTopBar {
            // The top bar keeps one place, at the end nearer the finger while the toolbar does not take the button,
            // and ringed then
            let isAtStart = (center.x < overlay.bounds.midX) != (toolbar.effectiveUserInterfaceLayoutDirection == .rightToLeft)
            let isTopDropAtStart = isInside && canHold ? nil : isAtStart
            if isTopDropAtStart != session.isTopDropAtStart {
                let wasAtStart = session.isTopAtStart
                session.isTopDropAtStart = isTopDropAtStart
                if let isTopDropAtStart { session.isTopAtStart = isTopDropAtStart }
                if session.isTopAtStart != wasAtStart {
                    host?.setTopAccountDrag(isActive: true, isAtStart: session.isTopAtStart)
                }
                hasChanged = true
            }
            overlay.showSlotTarget(
                host?.getTopAccountFrame(isAtStart: session.isTopAtStart),
                isTargeted: isTopDropAtStart != nil
            )
        } else if zone != session.zone {
            overlay.highlightRemoveTarget(zone == .none)
            hasChanged = hasChanged || overlay.hasRemoveTarget
        }
        session.isInside = isInside
        session.zone = zone
        self.session = session
        updateDimmingHole()
        if hasChanged {
            selectionFeedback.selectionChanged()
            selectionFeedback.prepare()
        }
    }

    /// The field turns into a circle at an end of the toolbar it is pushed past with the finger near that end, and
    /// back into a field as soon as the finger leads it away from there
    private func getCompactFieldEnd(_ session: Session, finger: CGPoint) -> Bool? {
        let point = toolbar.convert(finger, from: nil)
        let isRightToLeft = toolbar.effectiveUserInterfaceLayoutDirection == .rightToLeft
        let getDistance = { (isAtStart: Bool) -> CGFloat in
            isAtStart != isRightToLeft ? point.x : self.toolbar.bounds.width - point.x
        }
        if let isAtStart = session.compactFieldEnd {
            return getDistance(isAtStart) > Self.compactFieldExitDistance ? nil : isAtStart
        }
        guard let overlay, let isAtStart = toolbar.getCompactHomeFieldEnd(
            for: toolbar.convert(overlay.platterFrame, from: nil),
            push: Self.compactFieldPush
        ) else { return nil }
        return getDistance(isAtStart) < Self.compactFieldEnterDistance ? isAtStart : nil
    }

    /// The dragged field's glass takes the shape the field would drop as, the finger carrying it by its middle
    private func reshapeFieldPlatter(isCompact: Bool, overlay: HomeToolbarEditOverlayView) {
        let size = HomeToolbarLayout.buttonSize
        let width = isCompact ? size : max(size, toolbar.getHomeItemFrame(.search)?.width ?? size)
        overlay.reshapePlatter(to: CGSize(width: width, height: size))
    }

    // MARK: - Dropping

    public func endDrag(at point: CGPoint) {
        moveDrag(to: point)
        guard let session else { return }
        self.session = nil
        guard !session.isPending, let overlay, let host else {
            cancel()
            return
        }
        let item = session.item
        let zone = getZone(overlay.platterCenter, for: session)
        let isInside = zone == .toolbar
        var configuration = host.toolbarEditorConfiguration
        let canHold = checkToolbarHold(session, in: configuration)
        let topFrame = session.canDropOnTopBar && !(isInside && canHold)
            ? host.getTopAccountFrame(isAtStart: session.isTopAtStart)
            : nil
        if let topFrame {
            if isInside { UINotificationFeedbackGenerator().notificationOccurred(.error) }
            configuration.setShown(false, .accounts)
            configuration.isAccountsAtStart = session.isTopAtStart
            finishEdit(with: configuration)
            overlay.finish(.land(topFrame, cornerRadius: topFrame.height / 2)) { [weak self] in
                self?.host?.setTopAccountHeld(false)
            }
        } else if isInside, canHold {
            configuration.order = toolbar.homeEdit?.order ?? configuration.order
            if let isFieldCompact = toolbar.homeEdit?.isFieldCompact {
                configuration.isSearchCompact = isFieldCompact
            }
            configuration.setShown(true, item)
            finishEdit(with: configuration, landingItem: item)
            host.setTopAccountHeld(false)
            host.toolbarEditorShelf?.endDrag()
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            land(overlay, on: item)
        } else if let index = session.cardRowIndex {
            configuration.putOnCard(item, at: index)
            let frame = finishEdit(with: configuration, cardRowLandingItem: item)
            host.toolbarEditorShelf?.endDrag()
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            landOnCardRow(overlay, item: item, at: frame)
        } else if usesShelf(for: item), let shelf = host.toolbarEditorShelf {
            // Off the toolbar and the row, or over one with no room, the button's place is on the shelf
            let isRemoved = session.origin == .toolbar || session.origin == .cardRow
            if isRemoved {
                configuration.setShown(false, item)
                configuration.removeFromCard(item)
            }
            finishEdit(with: configuration)
            if isRemoved { UIImpactFeedbackGenerator(style: .rigid).impactOccurred() }
            let landing = shelf.getLandingFrame(for: item)
            // The glass turns into the action's tile
            let tile = ActionMenuTileView(item: item)
            let ending = landing.isAbsorbed
                ? HomeToolbarEditOverlayView.Ending.absorb(landing.frame)
                : .land(
                    landing.frame,
                    cornerRadius: ActionMenuTileView.getCornerRadius(width: landing.frame.width),
                    standIn: tile
                )
            overlay.finish(ending) { [weak shelf] in
                shelf?.endDrag()
            }
        } else if session.origin == .cardRow, zone == .none {
            configuration.removeFromCard(item)
            finishEdit(with: configuration)
            UIImpactFeedbackGenerator(style: .rigid).impactOccurred()
            overlay.finish(.remove)
        } else if session.origin == .cardRow {
            // Neither place has room, as the hint over it has been saying: the button goes back to the row
            let frame = finishEdit(with: configuration, cardRowLandingItem: item)
            landOnCardRow(overlay, item: item, at: frame)
        } else if isInside {
            // The toolbar has no room for another button, as the hint over it has been saying
            finishEdit(with: configuration)
            overlay.finish(.dissolve)
        } else if session.origin == .toolbar, item.isHideable, zone == .none {
            configuration.setShown(false, item)
            finishEdit(with: configuration)
            UIImpactFeedbackGenerator(style: .rigid).impactOccurred()
            overlay.finish(.remove)
        } else if session.origin == .toolbar {
            if item == .actions { configuration.order = toolbar.homeEdit?.order ?? configuration.order }
            finishEdit(with: configuration, landingItem: item)
            land(overlay, on: item)
        } else if session.origin == .topBar, let frame = host.getTopAccountFrame(isAtStart: session.isTopAtStart) {
            finishEdit(with: configuration)
            overlay.finish(.land(frame, cornerRadius: frame.height / 2)) { [weak self] in
                self?.host?.setTopAccountHeld(false)
            }
        } else {
            finishEdit(with: configuration)
            overlay.finish(.dissolve)
        }
    }

    public func cancel() {
        let hadSession = session != nil
        session = nil
        cardRowStandIn = nil
        guard let host else { return }
        if toolbar.homeEdit != nil {
            toolbar.endHomeEdit(
                with: host.getToolbarEditorDisplayedConfiguration(host.toolbarEditorConfiguration),
                animated: true
            )
        }
        hideDimming()
        if hadSession || overlay != nil {
            host.setTopAccountDrag(isActive: false, isAtStart: nil)
            host.setTopAccountHeld(false)
            host.toolbarEditorShelf?.endDrag()
            _ = host.toolbarEditorCardRow?.endCardRowDrag(landingItem: nil)
        }
        overlay?.finish(.dissolve)
        overlay = nil
    }

    /// Stores `configuration` and lets the toolbar and the row under the card settle into it. Returns where the copy
    /// of `cardRowLandingItem` lands in the row, whose button waits out of sight for it.
    @discardableResult
    private func finishEdit(
        with configuration: HomeToolbarConfiguration,
        landingItem: HomeToolbarItem? = nil,
        cardRowLandingItem: HomeToolbarItem? = nil
    ) -> CGRect? {
        guard let host else { return nil }
        toolbar.endHomeEdit(
            with: host.getToolbarEditorDisplayedConfiguration(configuration),
            landingItem: landingItem,
            animated: true
        )
        hideDimming()
        overlay = nil
        if configuration != host.toolbarEditorConfiguration {
            host.commitToolbarEditorConfiguration(configuration)
        }
        // The top bar settles into what was stored
        host.setTopAccountDrag(isActive: false, isAtStart: nil)
        return host.toolbarEditorCardRow?.endCardRowDrag(landingItem: cardRowLandingItem)
    }

    /// The dragged glass settles onto its button, which then shows its own content
    private func land(_ overlay: HomeToolbarEditOverlayView, on item: HomeToolbarItem) {
        guard let frame = getToolbarItemFrame(item) else {
            toolbar.finishHomeItemLanding()
            overlay.finish(.dissolve)
            return
        }
        overlay.finish(.land(frame, cornerRadius: frame.height / 2)) { [weak toolbar] in
            toolbar?.finishHomeItemLanding()
        }
    }

    /// The dragged glass takes the shape of `item`'s button in the row under the card, at `frame` in window
    /// coordinates, and turns into it
    private func landOnCardRow(_ overlay: HomeToolbarEditOverlayView, item: HomeToolbarItem, at frame: CGRect?) {
        guard let frame else {
            host?.toolbarEditorCardRow?.finishCardRowLanding()
            overlay.finish(.dissolve)
            return
        }
        let standIn = host?.toolbarEditorCardRow?.makeCardRowStandIn(item)
        let cornerRadius = Self.getCardRowCornerRadius(height: frame.height)
        overlay.finish(.land(frame, cornerRadius: cornerRadius, standIn: standIn)) { [weak self] in
            self?.host?.toolbarEditorCardRow?.finishCardRowLanding()
        }
    }

    // MARK: - Geometry

    private func getToolbarItemFrame(_ item: HomeToolbarItem) -> CGRect? {
        toolbar.getHomeItemFrame(item).map { toolbar.convert($0, to: nil) }
    }

    /// Which place a drop of the session's item at `point`, in window coordinates, goes to. Where the toolbar and the
    /// row under the card are both near, the nearer one takes it.
    private func getZone(_ point: CGPoint, for session: Session) -> Zone {
        let toolbarFrame = toolbar.convert(toolbar.bounds, to: nil)
        let zone = toolbarFrame.insetBy(dx: -Self.toolbarZoneMargin, dy: -Self.toolbarZoneMargin)
        // Across a column at the side of the screen, along its length; over a row at the bottom, at its height
        let isNearToolbar = session.canDropOnToolbar && (toolbar.isHomeColumn
            ? zone.contains(point)
            : point.y >= zone.minY && point.y <= zone.maxY)
        guard session.item.isAction, let rowFrame = host?.toolbarEditorCardRow?.cardRowFrame,
              point.y >= rowFrame.minY - Self.cardRowZoneMargin,
              point.y <= rowFrame.maxY + Self.cardRowZoneMargin else {
            return isNearToolbar ? .toolbar : .none
        }
        guard isNearToolbar else { return .cardRow }
        return abs(point.y - toolbarFrame.midY) < abs(point.y - rowFrame.midY) ? .toolbar : .cardRow
    }

    /// Counts every stored button, shown for this account or not, so the toolbar never holds more than it can show
    private func checkToolbarHold(_ session: Session, in configuration: HomeToolbarConfiguration?) -> Bool {
        session.origin == .toolbar || toolbar.canHoldHomeItem(session.item, in: configuration)
    }

    /// Counts every stored action, shown for this account or not, as the toolbar does
    private func checkCardRowHold(_ session: Session, in configuration: HomeToolbarConfiguration?) -> Bool {
        guard session.item.isAction, let configuration else { return false }
        return !configuration.isCardFull || configuration.cardItems.contains(session.item)
    }

    /// Whether actions the wallet can't use hold places under the card, which the row then doesn't show
    private func checkCardRowKept(in configuration: HomeToolbarConfiguration?) -> Bool {
        guard let configuration, let row = host?.toolbarEditorCardRow else { return false }
        return configuration.cardItems.contains { row.getCardRowItemFrame($0) == nil }
    }

    // MARK: - Chrome

    private func makeOverlay(in window: UIWindow) -> HomeToolbarEditOverlayView {
        overlay?.finish(.dissolve)
        let overlay = HomeToolbarEditOverlayView(frame: window.bounds)
        overlay.overrideUserInterfaceStyle = toolbar.traitCollection.userInterfaceStyle
        window.addSubview(overlay)
        self.overlay = overlay
        return overlay
    }

    private static let dimmingColor = UIColor { traits in
        UIColor.black.withAlphaComponent(traits.userInterfaceStyle == .dark ? 0.45 : 0.2)
    }

    private func showDimming() {
        guard dimmingView == nil, let anchor = host?.toolbarEditorDimmingAnchor else { return }
        let view = UIView(frame: anchor.container.bounds)
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.backgroundColor = Self.dimmingColor
        view.alpha = 0
        // Taps wait for the drag to end
        view.isUserInteractionEnabled = true
        if session?.canDropOnToolbar == false, let bar = host?.toolbarEditorBarView, bar.superview === anchor.container {
            // Only the top bar takes the item, so the bottom bar dims with the rest
            anchor.container.insertSubview(view, aboveSubview: bar)
        } else {
            anchor.container.insertSubview(view, belowSubview: anchor.sibling)
        }
        dimmingView = view
        updateDimmingHole()
        // The row moves as the home makes room for its free place, as the tabs and the toolbar do for theirs, and the
        // holes go with them frame by frame
        dimmingHoleLink = CADisplayLink.makeWeak(owner: self) { editor, _ in editor.updateDimmingHole() }
        host?.setToolbarEditorDimmed(true)
        // The sidebar beside the content dims too: its own column, the largest view around it that leaves out the
        // toolbar's screen, whatever the split view wraps the columns in
        let sideView: UIView? = host?.toolbarEditorSideView.flatMap { side in
            guard !anchor.container.isDescendant(of: side) else { return nil }
            var column = side
            while let parent = column.superview, !anchor.container.isDescendant(of: parent) {
                column = parent
            }
            guard let parent = column.superview else { return nil }
            let sideView = UIView(frame: column.frame)
            sideView.backgroundColor = Self.dimmingColor
            sideView.alpha = 0
            sideView.isUserInteractionEnabled = true
            parent.insertSubview(sideView, aboveSubview: column)
            return sideView
        }
        sideDimmingView = sideView
        UIView.animate(withDuration: 0.25, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
            view.alpha = 1
            sideView?.alpha = 1
        }
    }

    /// Every free place stays bright, in its own shape, as do the buttons under the card while a dragged action can
    /// drop there, and the top bar's tabs while the account button can drop beside them. A place on its way in or out
    /// is only as bright as it is shown. The toolbar's places stay dim where the dragged item can't drop on it.
    private func updateDimmingHole() {
        guard let dimmingView else { return }
        var holes = session?.canDropOnToolbar == false ? [] : toolbar.homePlaceScreenShapes
        if session?.item.isAction == true, let frames = host?.toolbarEditorCardRow?.cardRowPresentedSlotFrames {
            holes += frames.map { ($0, Self.getCardRowCornerRadius(height: $0.height), 1) }
        }
        if let session, session.item == .accounts, session.canDropOnTopBar {
            if let tabs = host?.toolbarEditorTopBarFrame { holes.append((tabs, tabs.height / 2, 1)) }
            if let place = overlay?.slotTargetShape { holes.append((place.frame, place.frame.height / 2, place.visibility)) }
        }
        holes = Self.mergeHoles(holes)
        guard !holes.isEmpty else {
            dimmingView.layer.mask = nil
            return
        }
        let path = UIBezierPath(rect: dimmingView.bounds)
        var partialHoles: [(path: CGPath, visibility: CGFloat)] = []
        for hole in holes {
            let frame = dimmingView.convert(hole.frame, from: nil)
            // The buttons' and the free place's own continuous corners, which a plain rounded rect's do not match
            let shape = RoundedRectangle(cornerRadius: hole.cornerRadius, style: .continuous).path(in: frame).cgPath
            path.append(UIBezierPath(cgPath: shape))
            if hole.visibility < 1 { partialHoles.append((shape, hole.visibility)) }
        }
        // The holes follow the row frame by frame, so the mask takes each path at once
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        let mask = dimmingView.layer.mask as? CAShapeLayer ?? CAShapeLayer()
        mask.fillRule = .evenOdd
        mask.frame = dimmingView.bounds
        mask.path = path.cgPath
        // A partly shown place lets the dimming through as much as it is hidden
        var fills = mask.sublayers as? [CAShapeLayer] ?? []
        while fills.count < partialHoles.count {
            let fill = CAShapeLayer()
            fill.fillColor = UIColor.black.cgColor
            mask.addSublayer(fill)
            fills.append(fill)
        }
        for (index, fill) in fills.enumerated() {
            let hole = index < partialHoles.count ? partialHoles[index] : nil
            fill.frame = mask.bounds
            fill.path = hole?.path
            fill.opacity = Float(1 - (hole?.visibility ?? 1))
        }
        dimmingView.layer.mask = mask
    }

    /// Places crossfading at one spot, as the free place handing over to the ring of a dragged button's gap, make one
    /// hole as bright as both together, between their shapes as far as each is shown: two holes laid over each other
    /// would cancel out where they overlap
    private static func mergeHoles(
        _ holes: [(frame: CGRect, cornerRadius: CGFloat, visibility: CGFloat)]
    ) -> [(frame: CGRect, cornerRadius: CGFloat, visibility: CGFloat)] {
        var merged: [(frame: CGRect, cornerRadius: CGFloat, visibility: CGFloat)] = []
        for hole in holes {
            let center = CGPoint(x: hole.frame.midX, y: hole.frame.midY)
            guard let index = merged.firstIndex(where: {
                $0.frame.contains(center) || hole.frame.contains(CGPoint(x: $0.frame.midX, y: $0.frame.midY))
            }) else {
                merged.append(hole)
                continue
            }
            let other = merged[index]
            let total = other.visibility + hole.visibility
            let share = total > 0 ? hole.visibility / total : 0.5
            let frame = CGRect(
                x: other.frame.minX + (hole.frame.minX - other.frame.minX) * share,
                y: other.frame.minY + (hole.frame.minY - other.frame.minY) * share,
                width: other.frame.width + (hole.frame.width - other.frame.width) * share,
                height: other.frame.height + (hole.frame.height - other.frame.height) * share
            )
            let cornerRadius = other.cornerRadius + (hole.cornerRadius - other.cornerRadius) * share
            merged[index] = (frame, cornerRadius, min(1, total))
        }
        return merged
    }

    private func hideDimming() {
        dimmingHoleLink?.invalidate()
        dimmingHoleLink = nil
        guard let view = dimmingView else { return }
        let sideView = sideDimmingView
        dimmingView = nil
        sideDimmingView = nil
        host?.setToolbarEditorDimmed(false)
        UIView.animate(withDuration: 0.3, delay: 0, options: [.beginFromCurrentState, .curveEaseInOut]) {
            view.alpha = 0
            sideView?.alpha = 0
        } completion: { _ in
            view.removeFromSuperview()
            sideView?.removeFromSuperview()
        }
    }

    // MARK: - UIGestureRecognizerDelegate

    public func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard session == nil, host?.canEditToolbar == true,
              let item = toolbar.getHomeItem(at: gestureRecognizer.location(in: toolbar)) else { return false }
        return item.isHideable || draggableFixedItems.contains(item)
    }

    public func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard host?.canEditToolbar == true,
              let item = toolbar.getHomeItem(at: touch.location(in: toolbar)) else { return false }
        return item.isHideable || draggableFixedItems.contains(item)
    }

    public func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
        !(otherGestureRecognizer is UIPanGestureRecognizer)
    }

    public func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
        // A finger resting on a button is not paging or scrolling what is around the toolbar
        otherGestureRecognizer is UIPanGestureRecognizer
    }
}

// MARK: - Overlay

/// What floats over the screen during a drag: the dragged glass, and rings around the places where it can drop
@MainActor
final class HomeToolbarEditOverlayView: UIView {
    enum Ending {
        /// Settles onto a frame in window coordinates, taking the shape of what stands there: its corners, and
        /// `standIn`, a view that draws it there, which the glass turns into
        case land(CGRect, cornerRadius: CGFloat, standIn: UIView? = nil)
        /// Shrinks into the remove target
        case remove
        /// Shrinks away into a frame in window coordinates
        case absorb(CGRect)
        /// Fades where it is
        case dissolve
    }

    private static let liftScale: CGFloat = 1.18
    /// A lifted field is wide, and grows by about as much as a lifted button does
    private static let wideLiftScale: CGFloat = 1.06
    private static let size = HomeToolbarLayout.buttonSize
    private static let morphDuration: TimeInterval = 0.4
    /// A platter this much wider than tall, such as the field's, lifts by the smaller scale
    private static let wideAspectRatio: CGFloat = 1.5
    private static let fadeDuration: TimeInterval = 0.25
    /// The lift's spring overshoots a little, as a picked-up button does
    private static let liftDamping: CGFloat = 0.62
    /// The landing's spring settles with less bounce
    private static let landingDamping: CGFloat = 0.78
    /// The stand-in starts to show once the glass is on its way
    private static let standInFadeDelay: TimeInterval = 0.05
    /// How far past the platter its shadow can reach
    private static let shadowReach: CGFloat = 60
    /// The spring a free place on the top bar moves with, as the bar's tabs do
    private static let slotDuration: TimeInterval = 0.42
    private static let slotDamping: CGFloat = 0.8

    /// Moves with the finger and scales up while lifted
    private let platter = UIView()
    private let platterShadow = UIView()
    /// Takes the shape of the place the item leaves or lands on, and the glass's shape in between, clipping what
    /// stands in for the item there
    private let platterBody = HomeToolbarPlatterBodyView()
    private let platterGlass = HomeToolbarEditGlassView()
    private var platterContent: UIView?
    private let removeTarget = HomeToolbarEditGlassView()
    /// The target's accent filling with its white content, which fades in over the accent content as one piece: glass
    /// changes its tint on its own clock, behind the text
    private let removeFill = UIView()
    private let removeContent = HomeToolbarRemoveContentView(color: .tintColor)
    private let removeHighlightedContent = HomeToolbarRemoveContentView(color: .white)
    /// The top bar's free place for the dragged account button, as the toolbar draws its own
    private let slotTarget = HomeFreePlaceView(style: .circle)
    private var slotFrame: CGRect?
    private var isRemoveHighlighted = false
    private let fullHint = HomeToolbarEditGlassView()
    private let fullHintTitleLabel = UILabel()
    private let fullHintSubtitleLabel = UILabel()

    private(set) var hasRemoveTarget = false
    var platterCenter: CGPoint { platter.center }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        autoresizingMask = [.flexibleWidth, .flexibleHeight]

        removeFill.backgroundColor = .tintColor
        removeFill.layer.cornerRadius = Self.size / 2
        removeFill.layer.cornerCurve = .continuous
        removeFill.alpha = 0
        for view in [removeContent, removeFill] {
            view.frame = removeTarget.contentView.bounds
            view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            removeTarget.contentView.addSubview(view)
        }
        removeHighlightedContent.frame = removeFill.bounds
        removeHighlightedContent.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        removeFill.addSubview(removeHighlightedContent)
        removeTarget.alpha = 0
        addSubview(removeTarget)
        fullHintTitleLabel.text = lang("$toolbar_full_title")
        fullHintTitleLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        fullHintTitleLabel.textColor = .label
        fullHintSubtitleLabel.text = lang("$toolbar_full_hint")
        fullHintSubtitleLabel.font = .systemFont(ofSize: 13)
        fullHintSubtitleLabel.textColor = .secondaryLabel
        for label in [fullHintTitleLabel, fullHintSubtitleLabel] {
            label.textAlignment = .center
            label.adjustsFontSizeToFitWidth = true
            label.minimumScaleFactor = 0.8
            fullHint.contentView.addSubview(label)
        }
        fullHint.alpha = 0
        addSubview(fullHint)
        slotTarget.alpha = 0
        addSubview(slotTarget)

        platter.bounds.size = CGSize(width: Self.size, height: Self.size)
        platterShadow.layer.shadowColor = UIColor.black.cgColor
        platterShadow.layer.shadowOpacity = 0
        platterShadow.layer.shadowRadius = 14
        platterShadow.layer.shadowOffset = CGSize(width: 0, height: 8)
        // The shadow keeps the lifted shape, in the middle of whatever shape the platter takes
        platterShadow.autoresizingMask = [.flexibleLeftMargin, .flexibleRightMargin, .flexibleTopMargin, .flexibleBottomMargin]
        platter.addSubview(platterShadow)
        platterBody.frame = platter.bounds
        platterBody.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        platterBody.clipsToBounds = true
        platterBody.layer.cornerCurve = .continuous
        platter.addSubview(platterBody)
        platterGlass.frame = platterBody.bounds
        platterGlass.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        platterBody.addSubview(platterGlass)
        addSubview(platter)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    // MARK: Platter

    /// Lifts the item at `frame`, in window coordinates, whose corners have `cornerRadius`. `standIn` shows what the
    /// item was there; the platter morphs from that shape into glass of `liftedSize`, with `content` on it. Content
    /// that `isFillingPlatter` takes the platter's shape; other content keeps its size in the middle.
    func showPlatter(
        content: UIView,
        isFillingPlatter: Bool,
        standIn: UIView?,
        frame: CGRect,
        cornerRadius: CGFloat,
        liftedSize: CGSize
    ) {
        platter.transform = .identity
        platter.bounds.size = frame.size
        platter.center = convert(CGPoint(x: frame.midX, y: frame.midY), from: nil)
        setBodyCornerRadius(cornerRadius)
        let liftedCornerRadius = min(liftedSize.width, liftedSize.height) / 2
        setShadowShape(size: liftedSize, cornerRadius: liftedCornerRadius)
        platterContent = content
        place(content, isFilling: isFillingPlatter)
        platterBody.addSubview(content)
        // The glyph goes from where the stand-in has it to where the glass has it, on both of them as they cross-fade
        var standInGlyphTransform = CGAffineTransform.identity
        if let standIn {
            standIn.bounds.size = frame.size
            place(standIn, isFilling: false)
            platterBody.addSubview(standIn)
            platterGlass.setMaterialized(false)
            content.alpha = 0
            content.transform = Self.getGlyphTransform(from: content, to: standIn) ?? .identity
            standInGlyphTransform = Self.getGlyphTransform(from: standIn, to: content) ?? .identity
        }
        let liftScale = liftedSize.width > liftedSize.height * Self.wideAspectRatio ? Self.wideLiftScale : Self.liftScale
        UIView.animate(withDuration: Self.morphDuration, delay: 0, usingSpringWithDamping: Self.liftDamping,
                       initialSpringVelocity: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.platter.bounds.size = liftedSize
            self.setBodyCornerRadius(liftedCornerRadius)
            self.platter.transform = CGAffineTransform(scaleX: liftScale, y: liftScale)
            self.platterShadow.layer.shadowOpacity = 0.2
            self.platter.layoutIfNeeded()
            content.transform = .identity
            standIn?.transform = standInGlyphTransform
        }
        if let standIn {
            UIView.animate(withDuration: Self.fadeDuration, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
                standIn.alpha = 0
                content.alpha = 1
                self.platterGlass.setMaterialized(true)
            } completion: { _ in
                standIn.removeFromSuperview()
            }
        }
    }

    /// The transform that puts the glyph of `view` over the glyph of `target`, both centred in the platter's body, or
    /// `nil` where either does not say where its glyph is
    private static func getGlyphTransform(from view: UIView, to target: UIView) -> CGAffineTransform? {
        guard let view = view as? HomeToolbarGlyphLocating, let target = target as? HomeToolbarGlyphLocating else { return nil }
        let glyph = view.glyphFrame
        let targetGlyph = target.glyphFrame
        guard glyph.width > 0, targetGlyph.width > 0 else { return nil }
        let scale = targetGlyph.width / glyph.width
        // A transform scales about the view's centre, taking the glyph's offset from it along
        let offset = CGPoint(x: glyph.midX - view.bounds.midX, y: glyph.midY - view.bounds.midY)
        let targetOffset = CGPoint(x: targetGlyph.midX - target.bounds.midX, y: targetGlyph.midY - target.bounds.midY)
        return CGAffineTransform(translationX: targetOffset.x - offset.x * scale, y: targetOffset.y - offset.y * scale)
            .scaledBy(x: scale, y: scale)
    }

    /// Centres `view` in the platter's body at its own size, or makes it take the body's shape
    private func place(_ view: UIView, isFilling: Bool) {
        view.translatesAutoresizingMaskIntoConstraints = true
        if isFilling {
            view.frame = platterBody.bounds
            view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        } else {
            // The body keeps it in its middle by its centre, which a transform carrying its glyph leaves alone
            view.autoresizingMask = []
            view.center = CGPoint(x: platterBody.bounds.midX, y: platterBody.bounds.midY)
        }
        view.layoutIfNeeded()
    }

    private func setBodyCornerRadius(_ cornerRadius: CGFloat) {
        platterBody.layer.cornerRadius = cornerRadius
        platterGlass.cornerRadius = cornerRadius
    }

    private func setShadowShape(size: CGSize, cornerRadius: CGFloat) {
        let bounds = CGRect(origin: .zero, size: size)
        platterShadow.bounds = bounds
        platterShadow.center = CGPoint(x: platter.bounds.midX, y: platter.bounds.midY)
        let shape = UIBezierPath(roundedRect: bounds, cornerRadius: cornerRadius)
        platterShadow.layer.shadowPath = shape.cgPath
        // The glass is see-through: the shadow shows around it only
        let shadowMask = CAShapeLayer()
        let shadowArea = UIBezierPath(rect: bounds.insetBy(dx: -Self.shadowReach, dy: -Self.shadowReach))
        shadowArea.append(shape)
        shadowMask.path = shadowArea.cgPath
        shadowMask.fillRule = .evenOdd
        platterShadow.layer.mask = shadowMask
    }

    func movePlatter(to point: CGPoint) {
        platter.center = convert(point, from: nil)
    }

    /// The lifted platter's frame in window coordinates
    var platterFrame: CGRect { convert(platter.frame, to: nil) }

    /// The lifted platter morphs into glass of `size`, such as the field turning into a circle and back
    func reshapePlatter(to size: CGSize) {
        guard size != platter.bounds.size else { return }
        let cornerRadius = min(size.width, size.height) / 2
        UIView.animate(withDuration: Self.morphDuration, delay: 0, usingSpringWithDamping: Self.liftDamping,
                       initialSpringVelocity: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.platter.bounds.size = size
            self.setBodyCornerRadius(cornerRadius)
            self.platter.layoutIfNeeded()
        }
        setShadowShape(size: size, cornerRadius: cornerRadius)
    }

    // MARK: Remove target

    func showRemoveTarget(above toolbarFrame: CGRect) {
        hasRemoveTarget = true
        let frame = convert(toolbarFrame, from: nil)
        removeTarget.bounds.size = CGSize(width: removeContent.preferredWidth, height: Self.size)
        // Centred on the toolbar, which on the iPad stands in the content beside the sidebar
        removeTarget.center = CGPoint(x: frame.midX, y: frame.minY - 72 - Self.size / 2)
        removeTarget.transform = CGAffineTransform(scaleX: 0.6, y: 0.6)
        UIView.animate(withDuration: 0.4, delay: 0, usingSpringWithDamping: 0.7, initialSpringVelocity: 0,
                       options: [.beginFromCurrentState]) {
            self.removeTarget.alpha = 1
            self.removeTarget.transform = .identity
        }
    }

    func highlightRemoveTarget(_ isHighlighted: Bool) {
        guard hasRemoveTarget, isHighlighted != isRemoveHighlighted else { return }
        isRemoveHighlighted = isHighlighted
        UIView.animate(withDuration: 0.35, delay: 0, usingSpringWithDamping: 0.65, initialSpringVelocity: 0,
                       options: [.beginFromCurrentState]) {
            self.removeFill.alpha = isHighlighted ? 1 : 0
            self.removeContent.alpha = isHighlighted ? 0 : 1
            self.removeTarget.transform = isHighlighted ? CGAffineTransform(scaleX: 1.12, y: 1.12) : .identity
        }
    }

    // MARK: Full hint

    /// Says that the place under the dragged item, at `placeFrame` in window coordinates, cannot take it
    func setFullHintShown(_ isShown: Bool, above placeFrame: CGRect, title: String, subtitle: String) {
        if isShown {
            fullHintTitleLabel.text = title
            fullHintSubtitleLabel.text = subtitle
            let frame = convert(placeFrame, from: nil)
            let maxWidth = bounds.width - 64
            let titleSize = fullHintTitleLabel.intrinsicContentSize
            let subtitleSize = fullHintSubtitleLabel.intrinsicContentSize
            let textWidth = min(maxWidth - 44, ceil(max(titleSize.width, subtitleSize.width)))
            let size = CGSize(width: textWidth + 44, height: ceil(titleSize.height + subtitleSize.height) + 2 + 22)
            fullHint.bounds.size = size
            // Centred on the place, as far as the screen lets it
            let margin = (bounds.width - maxWidth) / 2 + size.width / 2
            fullHint.center = CGPoint(
                x: min(max(frame.midX, margin), bounds.width - margin),
                y: frame.minY - 72 - size.height / 2
            )
            fullHintTitleLabel.frame = CGRect(x: 22, y: 11, width: textWidth, height: ceil(titleSize.height))
            fullHintSubtitleLabel.frame = CGRect(
                x: 22, y: fullHintTitleLabel.frame.maxY + 2, width: textWidth, height: ceil(subtitleSize.height)
            )
            if fullHint.alpha == 0 { fullHint.transform = CGAffineTransform(scaleX: 0.8, y: 0.8) }
        }
        UIView.animate(withDuration: 0.35, delay: 0, usingSpringWithDamping: 0.7, initialSpringVelocity: 0,
                       options: [.beginFromCurrentState]) {
            self.fullHint.alpha = isShown ? 1 : 0
            self.fullHint.transform = isShown ? .identity : CGAffineTransform(scaleX: 0.8, y: 0.8)
        }
    }

    // MARK: Slot target

    /// The free place on the top bar where it stands on screen, in window coordinates, and how much it is shown
    var slotTargetShape: (frame: CGRect, visibility: CGFloat)? {
        let layer = slotTarget.layer.presentation() ?? slotTarget.layer
        guard layer.opacity > 0 else { return nil }
        return (convert(layer.frame, to: nil), CGFloat(layer.opacity))
    }

    /// Shows the free place on the top bar for the account button at `frame` in window coordinates, ringed while a
    /// drop now would leave the button there. `nil` hides it.
    func showSlotTarget(_ frame: CGRect?, isTargeted: Bool = true) {
        let wasShown = slotFrame != nil
        // The ring comes and goes as on any other place a dragged button would drop at
        if wasShown, frame != nil { slotTarget.isTargeted = isTargeted }
        guard frame != slotFrame else { return }
        slotFrame = frame
        guard let frame else {
            slotTarget.isTargeted = false
            UIView.animate(withDuration: Self.fadeDuration, delay: 0, options: [.beginFromCurrentState, .curveEaseInOut]) {
                self.slotTarget.alpha = 0
            }
            return
        }
        let center = convert(CGPoint(x: frame.midX, y: frame.midY), from: nil)
        if !wasShown {
            UIView.performWithoutAnimation {
                slotTarget.bounds.size = frame.size
                slotTarget.center = center
                slotTarget.layoutIfNeeded()
                slotTarget.isTargeted = false
            }
        }
        // Moves with the top bar's own spring as its tabs make room
        UIView.animate(withDuration: Self.slotDuration, delay: 0, usingSpringWithDamping: Self.slotDamping,
                       initialSpringVelocity: 0, options: [.beginFromCurrentState]) {
            self.slotTarget.alpha = 1
            self.slotTarget.center = center
        }
        slotTarget.isTargeted = isTargeted
    }

    // MARK: Ending

    func finish(_ ending: Ending, completion: (() -> Void)? = nil) {
        UIView.animate(withDuration: 0.25, delay: 0, options: [.beginFromCurrentState, .curveEaseInOut]) {
            if case .remove = ending {} else { self.removeTarget.alpha = 0 }
            self.slotTarget.alpha = 0
            self.fullHint.alpha = 0
        }
        let remove = { [weak self] (_: Bool) in
            completion?()
            self?.removeFromSuperview()
        }
        guard UIView.areAnimationsEnabled, window != nil else {
            remove(true)
            return
        }
        switch ending {
        case .land(let frame, let cornerRadius, let standIn):
            // The glass turns into what stands in the place as it takes the place's shape, the glyph going across
            var contentGlyphTransform = CGAffineTransform.identity
            if let standIn {
                standIn.bounds.size = frame.size
                standIn.layoutIfNeeded()
                standIn.alpha = 0
                place(standIn, isFilling: false)
                platterBody.addSubview(standIn)
                if let content = platterContent {
                    standIn.transform = Self.getGlyphTransform(from: standIn, to: content) ?? .identity
                    contentGlyphTransform = Self.getGlyphTransform(from: content, to: standIn) ?? .identity
                }
            }
            UIView.animate(withDuration: Self.morphDuration, delay: 0, usingSpringWithDamping: Self.landingDamping,
                           initialSpringVelocity: 0, options: [.beginFromCurrentState], animations: {
                self.platter.center = self.convert(CGPoint(x: frame.midX, y: frame.midY), from: nil)
                self.platter.transform = .identity
                self.platter.bounds.size = frame.size
                self.setBodyCornerRadius(cornerRadius)
                self.platterShadow.layer.shadowOpacity = 0
                self.platter.layoutIfNeeded()
                standIn?.transform = .identity
                self.platterContent?.transform = contentGlyphTransform
            }, completion: remove)
            if let standIn {
                UIView.animate(withDuration: Self.fadeDuration, delay: Self.standInFadeDelay,
                               options: [.beginFromCurrentState, .curveEaseInOut]) {
                    standIn.alpha = 1
                    self.platterContent?.alpha = 0
                    self.platterGlass.setMaterialized(false)
                }
            }
        case .remove:
            UIView.animate(withDuration: 0.3, delay: 0, options: [.beginFromCurrentState, .curveEaseIn], animations: {
                self.platter.center = self.removeTarget.center
                self.platter.transform = CGAffineTransform(scaleX: 0.3, y: 0.3)
                self.platter.alpha = 0
                self.removeTarget.transform = CGAffineTransform(scaleX: 1.2, y: 1.2)
            }, completion: { _ in
                UIView.animate(withDuration: 0.25, delay: 0, options: [.curveEaseOut], animations: {
                    self.removeTarget.alpha = 0
                    self.removeTarget.transform = CGAffineTransform(scaleX: 0.6, y: 0.6)
                }, completion: remove)
            })
        case .absorb(let frame):
            UIView.animate(withDuration: 0.3, delay: 0, options: [.beginFromCurrentState, .curveEaseIn], animations: {
                self.platter.center = self.convert(CGPoint(x: frame.midX, y: frame.midY), from: nil)
                self.platter.transform = CGAffineTransform(scaleX: 0.3, y: 0.3)
                self.platter.alpha = 0
            }, completion: remove)
        case .dissolve:
            UIView.animate(withDuration: 0.25, delay: 0, options: [.beginFromCurrentState, .curveEaseOut], animations: {
                self.platter.transform = self.platter.transform.scaledBy(x: 0.5, y: 0.5)
                self.platter.alpha = 0
            }, completion: remove)
        }
    }
}

/// The Remove target's icon and title in one colour
@MainActor
private final class HomeToolbarRemoveContentView: UIView {
    private let stack: UIStackView

    var preferredWidth: CGFloat {
        ceil(stack.systemLayoutSizeFitting(UIView.layoutFittingCompressedSize).width) + 38
    }

    init(color: UIColor) {
        let icon = UIImageView(image: UIImage(
            systemName: "eye.slash",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)
        ))
        icon.tintColor = color
        let label = UILabel()
        label.text = lang("Hide")
        label.font = .systemFont(ofSize: 17, weight: .semibold)
        label.textColor = color
        stack = UIStackView(arrangedSubviews: [icon, label])
        super.init(frame: .zero)
        stack.spacing = 6
        stack.alignment = .center
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
}

/// A capsule of glass, or of blur material before iOS 26
@MainActor
private final class HomeToolbarEditGlassView: UIView {
    var contentView: UIView { effectView.contentView }
    /// The corners' radius, which an animation changes with it; `nil` keeps a capsule
    var cornerRadius: CGFloat? {
        didSet {
            guard cornerRadius != oldValue else { return }
            applyCornerRadius()
        }
    }
    private let effectView = UIVisualEffectView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        effectView.frame = bounds
        effectView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        if IOS_26_MODE_ENABLED, #available(iOS 26, iOSApplicationExtension 26, *) {
            effectView.cornerConfiguration = .capsule()
        } else {
            effectView.clipsToBounds = true
            effectView.layer.cornerCurve = .continuous
        }
        effectView.effect = makeEffect()
        addSubview(effectView)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        if !IOS_26_MODE_ENABLED {
            effectView.layer.cornerRadius = cornerRadius ?? bounds.height / 2
        }
    }

    private func applyCornerRadius() {
        if IOS_26_MODE_ENABLED, #available(iOS 26, iOSApplicationExtension 26, *) {
            effectView.cornerConfiguration = cornerRadius.map { .corners(radius: .fixed($0)) } ?? .capsule()
        } else {
            effectView.layer.cornerRadius = cornerRadius ?? bounds.height / 2
        }
    }

    /// Inside an animation the glass materializes with it
    func setMaterialized(_ isMaterialized: Bool) {
        effectView.effect = isMaterialized ? makeEffect() : nil
    }

    private func makeEffect() -> UIVisualEffect {
        if IOS_26_MODE_ENABLED, #available(iOS 26, iOSApplicationExtension 26, *) {
            return UIGlassEffect(style: .regular)
        }
        return UIBlurEffect(style: .systemMaterial)
    }
}

/// The platter's body keeps the views that do not take its shape in its middle by their centres: the transforms that
/// carry their glyphs across would throw off a frame that autoresizing moves
@MainActor
private final class HomeToolbarPlatterBodyView: UIView {
    override func layoutSubviews() {
        super.layoutSubviews()
        let center = CGPoint(x: bounds.midX, y: bounds.midY)
        for view in subviews where view.autoresizingMask.isEmpty {
            view.center = center
        }
    }
}
