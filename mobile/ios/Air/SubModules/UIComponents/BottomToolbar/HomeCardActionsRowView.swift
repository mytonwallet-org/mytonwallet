import UIKit
import WalletContext

/// The actions under the wallet card, centred. Fewer buttons than a full row grow up to the preferred width. The row
/// can keep one free place among them, where a dragged action would drop; a row without buttons shows it as one wide
/// place.
@MainActor
open class HomeCardActionsRowView: UIView {
    /// How long a button that leaves the row takes to fade
    private static let removalDuration: TimeInterval = 0.2
    public var spacing: CGFloat = ButtonsToolbar.preferredSpacing {
        didSet {
            if spacing != oldValue { setNeedsLayout() }
        }
    }
    public private(set) var items: [HomeToolbarItem] = []
    /// The free place's index among the buttons, `nil` for none
    public private(set) var placeholderIndex: Int?
    /// A button that keeps its place out of sight, such as the one a dragged copy is landing on
    public var heldItem: HomeToolbarItem? {
        didSet {
            if heldItem != oldValue { setNeedsLayout() }
        }
    }
    public let placeholderView = HomeFreePlaceView(style: .cardButton)
    /// While a drag rearranges the places for buttons, the row's buttons wiggle with the toolbar's
    public var isJiggling = false {
        didSet {
            if isJiggling != oldValue { updateJiggle() }
        }
    }

    private let makeButton: (HomeToolbarItem) -> UIView
    private var buttons: [HomeToolbarItem: UIView] = [:]
    /// Views that came up since the last layout, which appear where they stand rather than slide there
    private var appearingViews: [UIView] = []

    public init(makeButton: @escaping (HomeToolbarItem) -> UIView) {
        self.makeButton = makeButton
        super.init(frame: .zero)
        placeholderView.alpha = 0
        // A host that offers what to add there takes taps on it
        placeholderView.isUserInteractionEnabled = false
        addSubview(placeholderView)
    }

    @available(*, unavailable)
    public required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// The buttons the row shows and its free place, as they stand on screen now in window coordinates, partway through
    /// an animation that moves them
    public var presentedSlotFrames: [CGRect] {
        guard let window else { return [] }
        let windowLayer = window.layer.presentation() ?? window.layer
        let views = items.compactMap { buttons[$0] } + (placeholderIndex == nil ? [] : [placeholderView])
        // The place goes along with an animation that moves or resizes it; its size leaves out the wiggle's rotation
        return views.map { view in
            let layer = view.layer.presentation() ?? view.layer
            let center = layer.superlayer.map { $0.convert(layer.position, to: windowLayer) } ?? layer.position
            let size = layer.bounds.size
            return CGRect(x: center.x - size.width / 2, y: center.y - size.height / 2, width: size.width, height: size.height)
        }
    }

    public func setItems(_ items: [HomeToolbarItem]) {
        guard items != self.items else { return }
        self.items = items
        for (item, button) in buttons where !items.contains(item) {
            buttons[item] = nil
            appearingViews.removeAll { $0 === button }
            UIView.animate(withDuration: Self.removalDuration, delay: 0, options: [.beginFromCurrentState]) {
                button.alpha = 0
            } completion: { _ in
                button.removeFromSuperview()
            }
        }
        for item in items where buttons[item] == nil {
            let button = makeButton(item)
            // The row lays its buttons out by frame
            button.translatesAutoresizingMaskIntoConstraints = true
            button.alpha = 0
            insertSubview(button, belowSubview: placeholderView)
            buttons[item] = button
            appearingViews.append(button)
        }
        updateJiggle()
        setNeedsLayout()
    }

    private func updateJiggle() {
        let layers = items.compactMap { buttons[$0]?.layer }
        HomeEditJiggle.set(isJiggling, on: layers, angle: HomeEditJiggle.cardRowAngle)
    }

    /// Keeps a free place at `index` among the buttons, ringed while `isTargeted`; `nil` closes it
    public func setPlaceholder(index: Int?, isTargeted: Bool = false) {
        // A place still fading out slides to its new place instead
        if placeholderIndex == nil, index != nil, (placeholderView.layer.presentation()?.opacity ?? 0) == 0 {
            appearingViews.append(placeholderView)
        }
        placeholderIndex = index
        placeholderView.isTargeted = index != nil && isTargeted
        setNeedsLayout()
    }

    public func getButton(for item: HomeToolbarItem) -> UIView? {
        buttons[item]
    }

    /// The place among the buttons, with a free place added, that is nearest to `point` in the row's coordinates
    public func getInsertionIndex(at point: CGPoint) -> Int {
        let frames = getSlotFrames(count: items.count + 1)
        return frames.indices.min { abs(frames[$0].midX - point.x) < abs(frames[$1].midX - point.x) } ?? items.count
    }

    /// The width of a button. As in other rows of buttons, fewer buttons, with the free place among them, grow up to
    /// the preferred width while they fit.
    public var itemWidth: CGFloat {
        let count = CGFloat(max(1, items.count + (placeholderIndex == nil ? 0 : 1)))
        return getItemWidth(count: count)
    }

    private func getItemWidth(count: CGFloat) -> CGFloat {
        let available = max(0, (bounds.width - spacing * (count - 1)) / count)
        let displayScale = max(1, traitCollection.displayScale)
        return (min(available, ButtonsToolbar.preferredItemWidth) * displayScale).rounded(.down) / displayScale
    }

    open override func layoutSubviews() {
        super.layoutSubviews()
        let itemWidth = itemWidth
        let shownButtons = items.compactMap { buttons[$0] }
        fitTitles(of: shownButtons, itemWidth: itemWidth)

        var slots = shownButtons
        if let placeholderIndex {
            slots.insert(placeholderView, at: min(placeholderIndex, slots.count))
        }
        for (view, frame) in zip(slots, getSlotFrames(count: slots.count)) {
            place(view, at: frame)
        }
        if shownButtons.isEmpty, placeholderIndex != nil {
            // A row without buttons offers the whole row of a full one
            let count = CGFloat(HomeToolbarConfiguration.maxCardItemCount)
            let width = getItemWidth(count: count) * count + spacing * (count - 1)
            place(placeholderView, at: CGRect(x: (bounds.width - width) / 2, y: 0, width: width, height: bounds.height))
        }
        placeholderView.isWide = shownButtons.isEmpty
        placeholderView.alpha = placeholderIndex == nil ? 0 : 1
        for (item, button) in buttons {
            button.alpha = item == heldItem ? 0 : 1
        }
        appearingViews.removeAll()
    }

    private func place(_ view: UIView, at frame: CGRect) {
        if appearingViews.contains(where: { $0 === view }) {
            UIView.performWithoutAnimation {
                view.frame = frame
                view.layoutIfNeeded()
            }
        } else {
            view.frame = frame
        }
    }

    /// `count` places in a row, in reading order
    private func getSlotFrames(count: Int) -> [CGRect] {
        let itemWidth = getItemWidth(count: CGFloat(max(1, count)))
        let total = CGFloat(count) * itemWidth + CGFloat(max(0, count - 1)) * spacing
        let start = (bounds.width - total) / 2
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        return (0..<count).map { index in
            let position = CGFloat(isRightToLeft ? count - 1 - index : index)
            return CGRect(x: start + position * (itemWidth + spacing), y: 0, width: itemWidth, height: bounds.height)
        }
    }

    /// Every title takes the size that fits the longest one
    private func fitTitles(of buttons: [UIView], itemWidth: CGFloat) {
        let items = buttons.compactMap { $0 as? ButtonsToolbarItem }
        let context = ButtonsToolbarLayoutContext(font: nil, itemWidth: itemWidth, pass: .draft)
        items.forEach { $0.onToolbarLayout(layoutContext: context) }
        context.pass = .finalizing
        items.forEach { $0.onToolbarLayout(layoutContext: context) }
    }
}

/// The row of actions under the wallet card. An action dragged from anywhere can drop there while the row has room,
/// and one held in the row lifts off it the same way a toolbar button does.
@MainActor
public protocol HomeToolbarEditorCardRow: AnyObject {
    /// The row's frame in window coordinates, also while it has no buttons; `nil` while it is off screen
    var cardRowFrame: CGRect? { get }
    /// The frames of the row's buttons and its free place in window coordinates as they show now, partway through
    /// an animation that moves them
    var cardRowPresentedSlotFrames: [CGRect] { get }
    /// The place a dragged action would take among the row's stored actions, for a finger at `point` in window
    /// coordinates
    func getCardRowIndex(at point: CGPoint) -> Int
    /// The frame of `item`'s button, in window coordinates
    func getCardRowItemFrame(_ item: HomeToolbarItem) -> CGRect?
    /// `item` is being dragged: the row closes its place and keeps a free place for it, at `index` and ringed while a
    /// drop would leave it there, at the end otherwise. A full row keeps none.
    func setCardRowDrag(_ item: HomeToolbarItem, index: Int?)
    /// The drag is over and the row shows what is stored. `landingItem`'s button waits out of sight for its copy,
    /// which lands at the returned frame in window coordinates.
    func endCardRowDrag(landingItem: HomeToolbarItem?) -> CGRect?
    /// The copy has landed on its button
    func finishCardRowLanding()
    /// A view that draws `item`'s button as the row shows it, at the size of its place, for the dragged glass to turn
    /// into as it lands there
    func makeCardRowStandIn(_ item: HomeToolbarItem) -> UIView?
    /// A hold on `item` that opened its menu is turning into a drag
    func cardRowWillLift(_ item: HomeToolbarItem)
}

public extension HomeToolbarEditorCardRow {
    func cardRowWillLift(_ item: HomeToolbarItem) {}
}
