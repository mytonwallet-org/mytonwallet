
import UIKit
import ContextMenuKit
import Perception
import UIComponents
import WalletCore
import WalletContext

private let actionsRowFadeDuration: TimeInterval = 0.3

@MainActor let actionsRowHeight = WScalableButton.preferredHeight

final class ActionsVC: WViewController, WalletCoreData.EventsObserver, HomeToolbarEditorCardRow {
    
    var actionsContainerView: ActionsContainerView { view as! ActionsContainerView }
    var actionsView: ActionsView { actionsContainerView.actionsView }
    /// A held button, for the toolbar's editor to lift: the hold's state and its point in window coordinates, the
    /// action, a view that draws the button for the lifted glass, and whether the hold also opens the button's menu
    var onHold: ((UIGestureRecognizer.State, CGPoint, HomeToolbarItem, @escaping () -> UIView?, Bool) -> Void)?
    /// Whether the toolbar's editor can lift a button now. A hold it would refuse does not begin, so the home still
    /// scrolls from the button.
    var canHold: (() -> Bool)? {
        get { actionsView.canHold }
        set { actionsView.canHold = newValue }
    }
    /// The row grew or shrank along with an animated change, such as a drag that opens and closes its free place.
    /// The home lays out with it at once, before a layout pass can apply the new height without animation.
    var onAnimatedHeightChange: (() -> Void)?
    
    @AccountContext var account: MAccount
    private let rowState = ActionsRowState()
    /// The action being dragged over the home screen, and its place among the stored actions where a drop would
    /// leave it in the row
    private var drag: (item: HomeToolbarItem, index: Int?)?
    private lazy var opacityAnimator = DisplayLinkAlphaAnimator(view: view)
    private var targetAlpha: CGFloat?

    /// The spring the row's buttons move with as its free place opens and closes, as the toolbar's do in a drag
    private static let layoutDuration: TimeInterval = 0.42
    private static let layoutDamping: CGFloat = 0.8
    
    init(accountSource: AccountSource) {
        self._account = AccountContext(source: accountSource)
        super.init(nibName: nil, bundle: nil)
    }
    
    @MainActor required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
    
    override func loadView() {
        view = ActionsContainerView()
    }
    
    override func viewDidLoad() {
        super.viewDidLoad()
        actionsView.accountContext = $account
        actionsView.onHold = { [weak self] state, point, item in
            guard let self else { return }
            onHold?(state, point, item, { [weak self] in self?.actionsView.makeStandIn(for: item) }, item == .send)
        }
        WalletCoreData.add(eventObserver: self)
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(toolbarSettingsDidChange),
            name: ToolbarSettings.didChangeNotification,
            object: nil
        )
        displayedAccountId = account.id
        updateItems()
        observeAccount()
    }

    private var displayedAccountId: String?

    private func observeAccount() {
        withPerceptionTracking {
            _ = account.id
        } onChange: { [weak self] in
            DispatchQueue.main.async {
                self?.accountChanged()
                self?.observeAccount()
            }
        }
    }

    private func accountChanged() {
        displayedAccountId = account.id
        updateItems(animated: true)
    }

    func switchAccountTo(_ accountId: String, animated: Bool = false) {
        guard $account.accountId != accountId || displayedAccountId != account.id else { return }
        $account.accountId = accountId
        // The context keeps its previous account until the store holds the new one, so the row records the resolved
        // account, and `accountChanged` updates it once the new account arrives
        displayedAccountId = account.id
        updateItems(animated: animated)
    }

    @objc private func toolbarSettingsDidChange() {
        updateItems(animated: true)
    }

    /// The card's actions from the toolbar settings that this account can take. A view account shows none. While an
    /// action is dragged it leaves its place, and the row keeps a free place for it while it has room.
    private func updateItems(animated: Bool = false) {
        let storedItems = getStoredItems()
        let items = storedItems.filter(availableActions.contains)
        let placeIndex = drag.flatMap { drag -> Int? in
            // An account that cannot take the action, such as a view account, has no place for it
            guard storedItems.count < HomeToolbarConfiguration.maxCardItemCount,
                  availableActions.contains(drag.item) else { return nil }
            guard let index = drag.index else { return items.count }
            return items.filter { (storedItems.firstIndex(of: $0) ?? 0) < index }.count
        }
        let height = calculatedHeight
        if items != rowState.items { rowState.items = items }
        let showsPlace = placeIndex != nil
        if showsPlace != rowState.showsPlace { rowState.showsPlace = showsPlace }
        if animated, calculatedHeight != height { onAnimatedHeightChange?() }
        actionsView.setItems(items)
        actionsView.setPlaceholder(index: placeIndex, isTargeted: drag?.index != nil)
        view.isUserInteractionEnabled = !items.isEmpty
        setActionButtonsAlpha(items.isEmpty && !showsPlace ? 0 : 1, animated: animated)
    }

    private var availableActions: [HomeToolbarItem] {
        account.isView ? [] : account.homeActions
    }

    /// The stored actions, less the dragged one
    private func getStoredItems() -> [HomeToolbarItem] {
        var items = ToolbarSettings.configuration().cardItems
        if let drag { items.removeAll { $0 == drag.item } }
        return items
    }

    private func animateRowLayout() {
        actionsView.setNeedsLayout()
        UIView.animate(withDuration: Self.layoutDuration, delay: 0, usingSpringWithDamping: Self.layoutDamping,
                       initialSpringVelocity: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.actionsView.layoutIfNeeded()
        }
    }

    private func setActionButtonsAlpha(_ targetAlpha: CGFloat, animated: Bool) {
        guard self.targetAlpha != targetAlpha else { return }
        self.targetAlpha = targetAlpha
        // UIKit opacity animations can leave the glass backgrounds hidden when interrupted.
        opacityAnimator.setAlpha(
            targetAlpha,
            animated: animated && view.window != nil && AppStorageHelper.animations && !UIAccessibility.isReduceMotionEnabled,
            duration: actionsRowFadeDuration
        )
    }
    
    var calculatedHeight: CGFloat {
        rowState.items.isEmpty && !rowState.showsPlace ? 0 : actionsRowHeight
    }

    // MARK: - HomeToolbarEditorCardRow

    var cardRowFrame: CGRect? {
        // A row scrolled under the header takes no drops
        guard view.window != nil, rowState.showsPlace || !rowState.items.isEmpty,
              actionsView.bounds.height >= actionsRowHeight / 2 else { return nil }
        return actionsView.convert(actionsView.bounds, to: nil)
    }

    var cardRowPresentedSlotFrames: [CGRect] {
        cardRowFrame == nil ? [] : actionsView.presentedSlotFrames
    }

    func getCardRowIndex(at point: CGPoint) -> Int {
        let storedItems = getStoredItems()
        let items = storedItems.filter(availableActions.contains)
        let index = actionsView.getInsertionIndex(at: actionsView.convert(point, from: nil))
        // A place among the shown buttons is the place before the stored action that follows it
        guard index < items.count else { return storedItems.count }
        return storedItems.firstIndex(of: items[index]) ?? storedItems.count
    }

    func getCardRowItemFrame(_ item: HomeToolbarItem) -> CGRect? {
        guard let button = actionsView.getButton(for: item), button.window != nil else { return nil }
        return button.convert(button.bounds, to: nil)
    }

    func setCardRowDrag(_ item: HomeToolbarItem, index: Int?) {
        drag = (item, index)
        actionsView.isJiggling = true
        updateItems(animated: true)
        // The buttons make room for the free place, also as the drag begins and fewer buttons narrow to fit it
        animateRowLayout()
    }

    func endCardRowDrag(landingItem: HomeToolbarItem?) -> CGRect? {
        guard drag != nil || landingItem != nil else { return nil }
        drag = nil
        actionsView.isJiggling = false
        actionsView.heldItem = landingItem
        updateItems(animated: true)
        animateRowLayout()
        return landingItem.flatMap(getCardRowItemFrame)
    }

    func finishCardRowLanding() {
        UIView.performWithoutAnimation {
            actionsView.heldItem = nil
            actionsView.layoutIfNeeded()
        }
    }

    func makeCardRowStandIn(_ item: HomeToolbarItem) -> UIView? {
        actionsView.makeStandIn(for: item)
    }

    func cardRowWillLift(_ item: HomeToolbarItem) {
        actionsView.dismissMenu()
    }

    nonisolated func walletCore(event: WalletCore.WalletCoreData.Event) {
        MainActor.assumeIsolated {
            switch event {
            case .configChanged:
                updateItems()
            default:
                break
            }
        }
    }
}

/// The actions the row shows, and whether it keeps a free place for a dragged one, which its height follows
@Perceptible @MainActor
private final class ActionsRowState {
    var items: [HomeToolbarItem] = []
    var showsPlace = false
}


final class ActionsContainerView: UIView {
    
    let actionsView = ActionsView()
    
    init() {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        addSubview(actionsView)
        NSLayoutConstraint.activate([
            actionsView.leadingAnchor.constraint(equalTo: leadingAnchor),
            actionsView.trailingAnchor.constraint(equalTo: trailingAnchor),
            actionsView.topAnchor.constraint(equalTo: topAnchor).withPriority(.defaultLow), // will be broken when pushed against the top
            actionsView.bottomAnchor.constraint(equalTo: bottomAnchor),
            heightAnchor.constraint(equalToConstant: actionsRowHeight),
        ])
        setContentHuggingPriority(.required, for: .vertical)
    }
    
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
}

final class ActionsView: HomeCardActionsRowView, UIGestureRecognizerDelegate {
    var accountContext: AccountContext?
    /// A held button, for the toolbar's editor to lift: every state of the hold, with its point in window coordinates
    var onHold: ((UIGestureRecognizer.State, CGPoint, HomeToolbarItem) -> Void)?
    var canHold: (() -> Bool)?
    private let holdRecognizer = UILongPressGestureRecognizer()
    private var heldButtonItem: HomeToolbarItem?
    private var sendMenuInteraction: ContextMenuInteraction?

    /// Longer than the hold that opens Send's menu, so the menu opens first
    private static let holdDuration: TimeInterval = 0.4
    
    init() {
        weak var weakSelf: ActionsView?
        super.init { item in weakSelf?.makeButton(item) ?? UIView() }
        weakSelf = self
        translatesAutoresizingMaskIntoConstraints = false
        clipsToBounds = false
        holdRecognizer.minimumPressDuration = Self.holdDuration
        holdRecognizer.delegate = self
        holdRecognizer.addTarget(self, action: #selector(handleHold(_:)))
        addGestureRecognizer(holdRecognizer)
    }
    
    required init(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func makeButton(_ item: HomeToolbarItem) -> UIView {
        let button = WScalableButton(
            title: item.cardTitle,
            image: item.cardImage,
            onTap: { [weak self] in self?.perform(item) }
        )
        button.accessibilityIdentifier = item.cardAccessibilityIdentifier
        if item == .send {
            attachSendMenu(to: button)
        }
        return button
    }

    /// As the account button's: the hold opens the menu, and the row's own hold lifts the button once the finger
    /// heads away from the menu
    private func attachSendMenu(to sendButton: UIView) {
        let sendMenuInteraction = ContextMenuInteraction(triggers: [.longPress]) { [weak self] _ in
            self?.makeSendMenuConfiguration()
        }
        sendMenuInteraction.attach(to: sendButton)
        self.sendMenuInteraction = sendMenuInteraction
    }

    func dismissMenu() {
        sendMenuInteraction?.cancelActivationGesture()
        sendMenuInteraction?.dismiss()
    }

    /// The button of `item` as it looks in the row, for the glass that lifts off it
    func makeStandIn(for item: HomeToolbarItem) -> UIView? {
        guard let button = getButton(for: item) else { return nil }
        let standIn = WScalableButton(title: item.cardTitle, image: item.cardImage)
        // The title as the row fitted it, so that the button looks the same as it comes back
        if let source = button as? WScalableButton {
            standIn.titleFont = source.titleFont
        }
        standIn.translatesAutoresizingMaskIntoConstraints = true
        standIn.frame = button.bounds
        standIn.layoutIfNeeded()
        return standIn
    }

    @objc private func handleHold(_ recognizer: UILongPressGestureRecognizer) {
        if recognizer.state == .began {
            heldButtonItem = getItem(at: recognizer.location(in: self))
        }
        guard let item = heldButtonItem else { return }
        onHold?(recognizer.state, recognizer.locationInWindow, item)
        if [.ended, .cancelled, .failed].contains(recognizer.state) {
            heldButtonItem = nil
        }
    }

    private func getItem(at point: CGPoint) -> HomeToolbarItem? {
        items.first { getButton(for: $0)?.frame.contains(point) == true }
    }

    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard gestureRecognizer === holdRecognizer else { return super.gestureRecognizerShouldBegin(gestureRecognizer) }
        return onHold != nil && canHold?() != false && getItem(at: gestureRecognizer.location(in: self)) != nil
    }

    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
        // Send's menu opens under the same hold
        !(otherGestureRecognizer is UIPanGestureRecognizer)
    }

    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
        // A finger resting on a button is not scrolling the home screen
        otherGestureRecognizer is UIPanGestureRecognizer
    }

    private func perform(_ item: HomeToolbarItem) {
        guard let accountContext else { return }
        switch item {
        case .fund: AppActions.showReceive(accountContext: accountContext, chain: nil)
        case .send: AppActions.showSend(accountContext: accountContext, prefilledValues: .init())
        case .earn: AppActions.showEarn(accountContext: accountContext, tokenId: nil)
        case .sell: AppActions.showSell(accountContext: accountContext, tokenId: nil)
        case .buy: AppActions.showBuyWithCard(accountContext: accountContext, chain: nil, push: nil)
        case .scan: AppActions.scanAndHandleQR(accountContext: accountContext)
        case .trade:
            Task {
                await AppActions.showSwap(accountContext: accountContext, defaultSellingToken: nil, defaultBuyingToken: nil, defaultSellingAmount: nil, push: nil)
            }
        case .search, .accounts, .actions:
            break
        }
    }

    private func makeSendMenuConfiguration() -> ContextMenuConfiguration? {
        guard let accountContext else { return nil }

        var items: [ContextMenuItem] = [
            .action(
                ContextMenuAction(
                    title: lang("Send"),
                    icon: .airBundle("MenuSend26"),
                    accessibilityIdentifier: "send_menu_send",
                    handler: {
                        AppActions.showSend(accountContext: accountContext, prefilledValues: .init())
                    }
                )
            ),
            .action(
                ContextMenuAction(
                    title: lang("Multisend"),
                    icon: .airBundle("MenuMultisend26"),
                    accessibilityIdentifier: "send_menu_multisend",
                    handler: {
                        AppActions.showMultisend()
                    }
                )
            ),
        ]

        if accountContext.account.homeActions.contains(.sell) {
            items.append(
                .action(
                    ContextMenuAction(
                        title: lang("Sell"),
                        icon: .airBundle("MenuSell26"),
                        accessibilityIdentifier: "send_menu_sell",
                        handler: {
                            AppActions.showSell(accountContext: accountContext, tokenId: nil)
                        }
                    )
                )
            )
        }

        // The screen stays clear around the menu
        return ContextMenuConfiguration(
            rootPage: ContextMenuPage(items: items),
            backdrop: .none,
            style: ContextMenuStyle(minWidth: 180.0, maxWidth: 280.0)
        )
    }
}
