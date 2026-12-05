import ContextMenuKit
import UIComponents
import UIKit
import UIUniversalSearch
import WalletContext
import WalletCore

/// Settings' picture of the home screen's places for buttons: the top bar with its tabs, the actions under the wallet
/// card and the toolbar, each under its caption, above the actions that stand in none of them. A tap on a button
/// offers its other places, its badge takes it away, and a held button drags to any place.
@MainActor
final class ToolbarsPreviewView: UIView, HomeToolbarEditorHost, HomeToolbarEditorCardRow, UIGestureRecognizerDelegate {
    /// The height the view needs has changed; the view is animating to it
    var onHeightChange: (() -> Void)?

    let toolbar = UniversalSearchFieldView(configuration: .init(placeholder: lang("Search"), showsMicrophone: false))
    private(set) lazy var editor = HomeToolbarEditor(toolbar: toolbar, host: self)

    private let stageView = UIView()
    private let captionLabels = [lang("Top Bar"), lang("Under the Card"), lang("Bottom Bar")].map { text in
        let label = UILabel()
        label.text = text
        label.font = .systemFont(ofSize: 13)
        label.textColor = .air.secondaryLabel
        label.isAccessibilityElement = false
        return label
    }
    private let tabsView = ToolbarsPreviewTabsView()
    private let accountButton = WalletAccountButton()
    /// The account button's free place on the top bar while the button is on the toolbar
    private let accountPlaceView = HomeFreePlaceView(style: .circle)
    /// While the tabs are held, the ringed place they go down to
    private let tabsPlaceView = HomeFreePlaceView(style: .field)
    private lazy var cardRow = HomeCardActionsRowView { [weak self] item in
        self?.makeCardButton(item) ?? UIView()
    }
    private var toolbarBadges: [HomeToolbarItem: ToolbarsBadgeView] = [:]
    private let separatorView = UIView()
    private let tray = ToolbarsActionsTray()
    private let accountHoldRecognizer = UILongPressGestureRecognizer()
    private let accountTapRecognizer = UITapGestureRecognizer()
    private let tabsTapRecognizer = UITapGestureRecognizer()
    private let tabsHoldRecognizer = UILongPressGestureRecognizer()
    /// The held tabs: where the hold began and where the tabs stood then, in the stage's coordinates
    private var tabsDrag: (start: CGPoint, center: CGPoint)?
    /// The end of the top bar the account button goes to as the held tabs move to the other one
    private var isTabsDragAccountAtStart: Bool?
    private let cardHoldRecognizer = UILongPressGestureRecognizer()
    private var storedConfiguration = ToolbarSettings.configuration()
    /// Shows the bottom bar alone, for the split layout, which has no top bar and keeps its own row under the card
    private var isBarOnly = false

    /// The arrangement as shown: the bar alone keeps the actions under the phone's card in the tray, and has no
    /// account button
    private var configuration: HomeToolbarConfiguration {
        getShownConfiguration(storedConfiguration)
    }
    private var isAccountDragged = false
    /// What the toolbar's editor drags; the free places it cannot take step aside meanwhile
    private var draggedItem: HomeToolbarItem?
    /// The end of the top bar the dragged account button would drop at; nil while it would go to the toolbar
    private var isAccountDropAtStart: Bool?
    /// The action dragged over the row under the card, and the place it would take there
    private var cardDrag: (item: HomeToolbarItem, index: Int?)?
    private var heldCardItem: HomeToolbarItem?
    private var menuInteraction: ContextMenuInteraction?

    private static let horizontalInset: CGFloat = 12
    private static let topInset: CGFloat = 12
    private static let captionHeight: CGFloat = 18
    private static let captionSpacing: CGFloat = 6
    private static let placeSpacing: CGFloat = 16
    private static let topBarHeight: CGFloat = 44
    private static let topBarSpacing: CGFloat = 10
    private static let cardRowHeight = WScalableButton.preferredHeight
    private static let traySpacing: CGFloat = 16
    /// Below the tray's labels, on top of the bottom inset
    private static let trayBottomSpacing: CGFloat = 12
    private static let bottomInset: CGFloat = 4
    /// How far a badge's centre stands in from the corner of a toolbar button's square
    private static let toolbarBadgeInset: CGFloat = 7
    private static let holdDuration: TimeInterval = 0.25
    private static let badgeFadeDuration: TimeInterval = 0.2
    private static let tabsLiftScale: CGFloat = 1.04
    /// The spring held tabs lift and settle with
    private static let tabsDragDuration: TimeInterval = 0.35
    private static let tabsDragDamping: CGFloat = 0.75

    /// The tops of the three places in the stage
    private static let topBarTop = captionHeight + captionSpacing
    private static let cardRowTop = topBarTop + topBarHeight + placeSpacing + captionHeight + captionSpacing
    private static let toolbarTop = cardRowTop + cardRowHeight + placeSpacing + captionHeight + captionSpacing

    init() {
        super.init(frame: .zero)

        addSubview(stageView)
        captionLabels.forEach(stageView.addSubview)
        tabsPlaceView.isUserInteractionEnabled = false
        tabsPlaceView.alpha = 0
        stageView.addSubview(tabsPlaceView)
        stageView.addSubview(tabsView)
        accountButton.translatesAutoresizingMaskIntoConstraints = true
        accountButton.isAccessibilityElement = false
        stageView.addSubview(accountButton)
        // As the toolbar's, the top bar's free place stands at the trailing end
        accountPlaceView.addAction(UIAction { [weak self] _ in
            self?.moveAccountsToTop(isAtStart: false)
        }, for: .touchUpInside)
        stageView.addSubview(accountPlaceView)

        cardRow.isAccessibilityElement = false
        cardRow.placeholderView.isUserInteractionEnabled = true
        cardRow.placeholderView.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            showCardPlaceMenu(from: cardRow.placeholderView)
        }, for: .touchUpInside)
        stageView.addSubview(cardRow)
        cardHoldRecognizer.minimumPressDuration = Self.holdDuration
        cardHoldRecognizer.delegate = self
        cardHoldRecognizer.addTarget(self, action: #selector(handleCardHold(_:)))
        cardRow.addGestureRecognizer(cardHoldRecognizer)

        // The stage supplies the frame; the toolbar's own constraints still need that width
        toolbar.translatesAutoresizingMaskIntoConstraints = true
        toolbar.setHomeConfiguration(configuration, animated: false)
        toolbar.setPresentation(.homeToolbar, animated: false)
        toolbar.accessibilityElementsHidden = true
        toolbar.onHomeItemTap = { [weak self] item in self?.showToolbarItemMenu(item) }
        toolbar.onAccountsTap = { [weak self] in
            guard let self else { return }
            showAccountMenu(from: toolbar.accountsButton)
        }
        // The badges move with the buttons they belong to, and the free places follow what is dragged
        toolbar.onHomeConfigurationLayoutChange = { [weak self] in
            self?.layoutToolbarBadges()
            self?.updateDraggedItem()
        }
        toolbar.onHomeItemLanded = { [weak self] in
            UIView.animate(withDuration: Self.badgeFadeDuration) { self?.layoutToolbarBadges() }
        }
        toolbar.onHomeFreePlaceTap = { [weak self] sourceView in self?.showToolbarPlaceMenu(from: sourceView) }
        stageView.addSubview(toolbar)
        editor.draggableFixedItems = [.search, .actions]
        editor.holdRecognizer.minimumPressDuration = Self.holdDuration
        toolbar.addGestureRecognizer(editor.holdRecognizer)

        accountHoldRecognizer.minimumPressDuration = Self.holdDuration
        accountHoldRecognizer.delegate = self
        accountHoldRecognizer.addTarget(self, action: #selector(handleAccountHold(_:)))
        stageView.addGestureRecognizer(accountHoldRecognizer)
        accountTapRecognizer.delegate = self
        accountTapRecognizer.addTarget(self, action: #selector(handleAccountTap))
        stageView.addGestureRecognizer(accountTapRecognizer)
        tabsTapRecognizer.delegate = self
        tabsTapRecognizer.addTarget(self, action: #selector(handleTabsTap))
        stageView.addGestureRecognizer(tabsTapRecognizer)
        tabsHoldRecognizer.minimumPressDuration = Self.holdDuration
        tabsHoldRecognizer.delegate = self
        tabsHoldRecognizer.addTarget(self, action: #selector(handleTabsHold(_:)))
        stageView.addGestureRecognizer(tabsHoldRecognizer)
        tabsTapRecognizer.require(toFail: tabsHoldRecognizer)

        separatorView.backgroundColor = .air.separator
        addSubview(separatorView)

        tray.onLayoutChange = { [weak self] in self?.animateLayout() }
        tray.onTap = { [weak self] item, sourceView in self?.place(item, from: sourceView) }
        tray.onPlace = { [weak self] item, isOnCard in
            if isOnCard { self?.putUnderCard(item) } else { self?.add(item) }
        }
        tray.onDragBegin = { [weak self] item, standIn, frame, touch in
            self?.editor.beginExternalDrag(
                item: item,
                standIn: standIn,
                frame: frame,
                cornerRadius: ActionMenuTileView.getCornerRadius(width: frame.width),
                touch: touch
            ) ?? false
        }
        tray.onDragMove = { [weak self] point in self?.editor.moveDrag(to: point) }
        tray.onDragEnd = { [weak self] point in
            guard let self else { return }
            if let point { editor.endDrag(at: point) } else { editor.cancel() }
        }
        addSubview(tray)

        updateContent()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func configure(account: MAccount?) {
        accountButton.configure(account: account)
        toolbar.accountsButton.configure(account: account)
    }

    func setConfiguration(_ configuration: HomeToolbarConfiguration, animated: Bool) {
        guard !editor.isDragging else { return }
        let hasChanged = configuration != storedConfiguration
        storedConfiguration = configuration
        toolbar.setHomeConfiguration(self.configuration, animated: animated && window != nil)
        updateContent()
        guard hasChanged else { return }
        if animated, window != nil {
            animateLayout()
        } else {
            setNeedsLayout()
            notifyHeightChange()
        }
    }

    func getPreferredHeight(width: CGFloat) -> CGFloat {
        let trayHeight = tray.getHeight(width: width)
        let trayPart = trayHeight > 0 ? Self.traySpacing * 2 + trayHeight + Self.trayBottomSpacing : Self.traySpacing
        return Self.topInset + stageHeight + trayPart + Self.bottomInset
    }

    private var toolbarTop: CGFloat { isBarOnly ? Self.topBarTop : Self.toolbarTop }
    private var stageHeight: CGFloat { toolbarTop + HomeToolbarLayout.buttonSize }

    private func getShownConfiguration(_ stored: HomeToolbarConfiguration) -> HomeToolbarConfiguration {
        guard isBarOnly else { return stored }
        return HomeToolbarConfiguration(
            order: stored.order,
            hiddenItems: stored.hiddenItems.union([.accounts]),
            sharesBackground: stored.sharesBackground,
            actionsOrder: stored.actionsOrder,
            isAccountsAtStart: stored.isAccountsAtStart,
            cardItems: [],
            isSearchCompact: stored.isSearchCompact
        )
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        updateBarOnly()
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        updateBarOnly()
    }

    /// The split layout, as the window's regular width brings it, shows the bottom bar alone
    private func updateBarOnly() {
        let isBarOnly = window?.traitCollection.horizontalSizeClass == .regular
        guard isBarOnly != self.isBarOnly, !editor.isDragging else { return }
        self.isBarOnly = isBarOnly
        for view in [captionLabels[0], captionLabels[1], tabsView, tabsPlaceView, accountButton, accountPlaceView, cardRow] {
            view.isHidden = isBarOnly
        }
        toolbar.setHomeConfiguration(configuration, animated: false)
        updateContent()
        setNeedsLayout()
        notifyHeightChange()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        stageView.frame = CGRect(
            x: Self.horizontalInset, y: Self.topInset,
            width: bounds.width - Self.horizontalInset * 2, height: stageHeight
        )
        let content = stageView.bounds
        let placeTops = [Self.topBarTop, Self.cardRowTop, toolbarTop]
        for (label, top) in zip(captionLabels, placeTops) {
            label.frame = CGRect(
                x: content.minX + 4, y: top - Self.captionSpacing - Self.captionHeight,
                width: content.width - 8, height: Self.captionHeight
            )
            label.textAlignment = isRightToLeft ? .right : .left
        }

        // The top bar: the tabs leave room for the account button on its side. While the button is on the toolbar or
        // dragged, its free place stands at the end a drop would leave it, the trailing one while that is the toolbar.
        // Only the account button stands on the top bar, so the place and its room step aside while anything else is
        // dragged.
        let isOnTop = !configuration.showsAccounts
        let reserve = Self.topBarHeight + Self.topBarSpacing
        let isAccountAtStart = isTabsDragAccountAtStart ?? configuration.isAccountsAtStart
        let isAccountPlaceKept = (draggedItem ?? .accounts) == .accounts && (isAccountDragged || !isOnTop)
        // While the button is dragged the editor draws its place, as on the home screen
        let isAccountPlaceShown = isAccountPlaceKept && !isAccountDragged
        let isAccountPlaceAtStart = isAccountDropAtStart ?? (isOnTop && isAccountAtStart)
        let isReservedAtStart: Bool? = isAccountPlaceKept
            ? isAccountPlaceAtStart
            : isOnTop ? isAccountAtStart : nil
        let reservesStart = isReservedAtStart == true
        let reservesEnd = isReservedAtStart == false
        var tabsFrame = CGRect(x: content.minX, y: Self.topBarTop, width: content.width, height: Self.topBarHeight)
        let (leftReserve, rightReserve) = isRightToLeft ? (reservesEnd, reservesStart) : (reservesStart, reservesEnd)
        if leftReserve {
            tabsFrame.origin.x += reserve
            tabsFrame.size.width -= reserve
        }
        if rightReserve { tabsFrame.size.width -= reserve }
        // The held tabs keep their lift and follow the finger from where their place is
        tabsView.bounds.size = tabsFrame.size
        tabsView.center = CGPoint(x: tabsFrame.midX, y: tabsFrame.midY)
        updateTabsDragTransform()
        let isTabsPlaceShown = tabsDrag != nil
        if isTabsPlaceShown, tabsPlaceView.alpha == 0 {
            UIView.performWithoutAnimation {
                tabsPlaceView.frame = tabsFrame
                tabsPlaceView.layoutIfNeeded()
            }
        }
        tabsPlaceView.frame = tabsFrame
        tabsPlaceView.alpha = isTabsPlaceShown ? 1 : 0
        tabsPlaceView.isTargeted = isTabsPlaceShown
        accountButton.frame = getAccountSlot(isAtStart: isAccountAtStart)
        accountButton.setToolbarAppearance(showsBackground: isOnTop, showsContent: isOnTop)
        accountButton.isUserInteractionEnabled = false
        let accountPlaceFrame = getAccountSlot(isAtStart: isAccountPlaceAtStart)
        if isAccountPlaceShown, accountPlaceView.alpha == 0 {
            UIView.performWithoutAnimation {
                accountPlaceView.frame = accountPlaceFrame
                accountPlaceView.layoutIfNeeded()
            }
        } else {
            accountPlaceView.frame = accountPlaceFrame
        }
        accountPlaceView.alpha = isAccountPlaceShown ? 1 : 0

        cardRow.frame = CGRect(x: content.minX, y: Self.cardRowTop, width: content.width, height: Self.cardRowHeight)
        cardRow.layoutIfNeeded()

        toolbar.frame = CGRect(
            x: content.minX, y: toolbarTop,
            width: content.width, height: HomeToolbarLayout.buttonSize
        )
        layoutToolbarBadges()

        separatorView.frame = CGRect(
            x: 16, y: stageView.frame.maxY + Self.traySpacing,
            width: bounds.width - 32, height: 1 / max(1, traitCollection.displayScale)
        )
        // The tray of actions not added shows only while it has some, or a drag could leave one there
        separatorView.alpha = tray.isShown ? 1 : 0
        tray.alpha = tray.isShown ? 1 : 0
        tray.frame = CGRect(
            x: 0, y: separatorView.frame.maxY + Self.traySpacing,
            width: bounds.width, height: tray.getHeight(width: bounds.width)
        )
        tray.layoutIfNeeded()
        tray.updateAccessibility(canPutUnderCard: !isBarOnly && !configuration.isCardFull) { item in
            toolbar.canHoldHomeItem(item, in: configuration)
        }
    }

    private func getAccountSlot(isAtStart: Bool) -> CGRect {
        let content = stageView.bounds
        let isOnLeft = isAtStart != (effectiveUserInterfaceLayoutDirection == .rightToLeft)
        return CGRect(
            x: isOnLeft ? content.minX : content.maxX - Self.topBarHeight, y: Self.topBarTop,
            width: Self.topBarHeight, height: Self.topBarHeight
        )
    }

    private func updateDraggedItem() {
        let item = toolbar.homeEdit?.item
        guard item != draggedItem else { return }
        draggedItem = item
        updateCardRow()
        animateLayout()
    }

    /// A badge sits on the corner of each action on the toolbar, and steps aside while the toolbar is rearranged
    private func layoutToolbarBadges() {
        let isEditing = toolbar.homeEdit != nil
        for (item, badge) in toolbarBadges {
            guard let frame = toolbar.getHomeItemFrame(item).map({ toolbar.convert($0, to: stageView) }) else {
                badge.alpha = 0
                continue
            }
            let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
            let inset = Self.toolbarBadgeInset
            let center = CGPoint(x: isRightToLeft ? frame.maxX - inset : frame.minX + inset, y: frame.minY + inset)
            // A badge that was away comes up where its button stands, and goes along with the button otherwise
            if badge.alpha == 0 {
                UIView.performWithoutAnimation { badge.center = center }
            } else {
                badge.center = center
            }
            badge.alpha = isEditing || toolbar.checkHomeItemLanding(item) ? 0 : 1
        }
    }

    // MARK: - Content

    private func updateContent() {
        updateCardRow()
        updateToolbarBadges()
        // The toolbar's free place shows while something can be added there
        let canAdd = configuration.actionsOrder.contains { !configuration.isShown($0) }
            || !isBarOnly && !configuration.showsAccounts
        toolbar.setHomeFreePlaceShown(canAdd, animated: window != nil)
        tray.order = configuration.actionsOrder
        tray.items = configuration.actionsOrder.filter { !configuration.isShown($0) && !configuration.cardItems.contains($0) }
        updateAccessibility()
    }

    /// The row shows the stored actions and a free place for one more. While an action is dragged it leaves its own
    /// place, and the free place stands where the action would drop.
    private func updateCardRow() {
        var items = configuration.cardItems
        if let cardDrag { items.removeAll { $0 == cardDrag.item } }
        cardRow.setItems(items)
        // Only an action stands under the card, so the place steps aside while anything else is dragged
        let hasRoom = items.count < HomeToolbarConfiguration.maxCardItemCount && draggedItem?.isAction != false
        cardRow.setPlaceholder(
            index: hasRoom ? cardDrag?.index ?? items.count : nil,
            isTargeted: cardDrag?.index != nil
        )
    }

    private func updateToolbarBadges() {
        let items = Set(configuration.visibleItems.filter(\.isAction))
        for (item, badge) in toolbarBadges where !items.contains(item) {
            badge.removeFromSuperview()
            toolbarBadges[item] = nil
        }
        for item in items where toolbarBadges[item] == nil {
            let badge = ToolbarsBadgeView(symbol: "minus")
            badge.alpha = 0
            badge.addAction(UIAction { [weak self] _ in self?.update { $0.setShown(false, item) } }, for: .touchUpInside)
            stageView.addSubview(badge)
            toolbarBadges[item] = badge
        }
        setNeedsLayout()
    }

    private func makeCardButton(_ item: HomeToolbarItem) -> UIView {
        let button = ToolbarsCardButton(item: item)
        button.onTap = { [weak self, weak button] in
            guard let self, let button else { return }
            showCardItemMenu(item, from: button)
        }
        button.onRemove = { [weak self] in self?.update { $0.removeFromCard(item) } }
        return button
    }

    private func updateAccessibility() {
        stageView.isAccessibilityElement = true
        stageView.accessibilityLabel = lang("Toolbars and Buttons")
        stageView.accessibilityValue = [
            configuration.cardItems.map(\.cardTitle).joined(separator: ", "),
            configuration.visibleItems.map(\.title).joined(separator: ", "),
        ].filter { !$0.isEmpty }.joined(separator: "; ")
        let cardActions = configuration.cardItems.map { item in
            UIAccessibilityCustomAction(name: "\(lang("Hide")): \(item.cardTitle)") { [weak self] _ in
                self?.update { $0.removeFromCard(item) }
                return true
            }
        }
        let toolbarActions = configuration.visibleItems.filter(\.isAction).map { item in
            UIAccessibilityCustomAction(name: "\(lang("Hide")): \(item.title)") { [weak self] _ in
                self?.update { $0.setShown(false, item) }
                return true
            }
        }
        guard !isBarOnly else {
            stageView.accessibilityCustomActions = toolbarActions
            return
        }
        let accountActions = [
            (lang("On the Left"), true), (lang("On the Right"), false),
        ].map { title, isLeft in
            UIAccessibilityCustomAction(name: "\(HomeToolbarItem.accounts.title): \(title)") { [weak self] _ in
                self?.moveAccountsToTop(isLeft: isLeft)
                return true
            }
        }
        let tabsAction = UIAccessibilityCustomAction(name: lang("Tabs")) { [weak self] _ in
            self?.handleTabsTap()
            return true
        }
        stageView.accessibilityCustomActions = cardActions + toolbarActions + accountActions + [tabsAction]
    }

    // MARK: - Placing

    /// An action from the tray goes to the only place with room for it, and asks where while both have room
    private func place(_ item: HomeToolbarItem, from sourceView: UIView) {
        let canPutUnderCard = !isBarOnly && !configuration.isCardFull
        let canAdd = toolbar.canHoldHomeItem(item, in: configuration)
        if canPutUnderCard != canAdd {
            if canPutUnderCard { putUnderCard(item) } else { add(item) }
            return
        }
        showMenu(
            from: sourceView,
            cornerRadius: ToolbarsActionsTray.tileCornerRadius,
            items: (isBarOnly ? [] : [makePutUnderCardAction(item)]) + [makeAddAction(item)]
        )
    }

    private func putUnderCard(_ item: HomeToolbarItem) {
        guard !configuration.isCardFull || configuration.cardItems.contains(item) else {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            return
        }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        update { $0.putOnCard(item, at: $0.cardItems.count) }
    }

    private func add(_ item: HomeToolbarItem) {
        guard toolbar.canHoldHomeItem(item, in: configuration) else {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            return
        }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        // A tapped button goes where the toolbar's free place stands
        update { $0.addToToolbar(item) }
    }

    private func moveAccountsToTop(isLeft: Bool) {
        moveAccountsToTop(isAtStart: isLeft != (effectiveUserInterfaceLayoutDirection == .rightToLeft))
    }

    private func moveAccountsToTop(isAtStart: Bool) {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        update { configuration in
            configuration.setShown(false, .accounts)
            configuration.isAccountsAtStart = isAtStart
        }
    }

    private func update(_ change: (inout HomeToolbarConfiguration) -> Void) {
        var configuration = ToolbarSettings.configuration()
        change(&configuration)
        ToolbarSettings.setConfiguration(configuration)
        setConfiguration(configuration, animated: true)
    }

    // MARK: - Menus

    private func showCardItemMenu(_ item: HomeToolbarItem, from sourceView: UIView) {
        showMenu(from: sourceView, cornerRadius: WScalableButton.preferredCornerRadius, items: [
            makeAddAction(item),
            makeHideAction { [weak self] in self?.update { $0.removeFromCard(item) } },
        ])
    }

    private func showToolbarItemMenu(_ item: HomeToolbarItem) {
        guard item.isAction, let sourceView = toolbar.getHomeItemSourceView(for: item) else { return }
        let hideAction = makeHideAction { [weak self] in self?.update { $0.setShown(false, item) } }
        showMenu(
            from: sourceView,
            cornerRadius: HomeToolbarLayout.buttonSize / 2,
            items: (isBarOnly ? [] : [makePutUnderCardAction(item)]) + [hideAction]
        )
    }

    /// Offers the places the account button can go to, but the one it stands at
    private func showAccountMenu(from sourceView: UIView) {
        let isOnTop = !configuration.showsAccounts
        let isAtLeft = configuration.isAccountsAtStart != (effectiveUserInterfaceLayoutDirection == .rightToLeft)
        let sides = [(lang("On the Left"), "arrow.left", true), (lang("On the Right"), "arrow.right", false)]
        var items = sides.filter { !isOnTop || $0.2 != isAtLeft }.map { title, symbol, isLeft in
            ContextMenuItem.action(ContextMenuAction(
                title: title,
                icon: .system(symbol),
                handler: { [weak self] in self?.moveAccountsToTop(isLeft: isLeft) }
            ))
        }
        if isOnTop {
            let canAdd = toolbar.canHoldHomeItem(.accounts, in: configuration)
            items.append(.action(ContextMenuAction(
                title: lang("To the Bottom Bar"),
                subtitle: canAdd ? nil : lang("No Room"),
                icon: .system("arrow.down"),
                isEnabled: canAdd,
                handler: { [weak self] in self?.add(.accounts) }
            )))
        }
        showMenu(from: sourceView, cornerRadius: Self.topBarHeight / 2, items: items)
    }

    /// The free place under the card offers the actions that stand elsewhere, those on no place first
    private func showCardPlaceMenu(from sourceView: UIView) {
        let actions = configuration.actionsOrder.filter { !configuration.cardItems.contains($0) }
        let notAdded = actions.filter { !configuration.isShown($0) }
        let onToolbar = actions.filter(configuration.isShown)
        let items = (notAdded + onToolbar).map { item in
            ContextMenuItem.action(ContextMenuAction(
                title: item.title,
                subtitle: configuration.isShown(item) ? lang("Bottom Bar") : nil,
                icon: .image(item.makeToolbarImage() ?? UIImage(), renderingMode: .template),
                handler: { [weak self] in self?.putUnderCard(item) }
            ))
        }
        showMenu(from: sourceView, cornerRadius: WScalableButton.preferredCornerRadius, items: items)
    }

    /// The toolbar's free place offers what can stand there and is elsewhere: the actions on no place first, then
    /// those under the card and the account button on the top bar
    private func showToolbarPlaceMenu(from sourceView: UIView) {
        let actions = configuration.actionsOrder.filter { !configuration.isShown($0) }
        let notAdded = actions.filter { !configuration.cardItems.contains($0) }
        let underCard = actions.filter(configuration.cardItems.contains)
        var items = (notAdded + underCard).map { item in
            ContextMenuItem.action(ContextMenuAction(
                title: item.title,
                subtitle: configuration.cardItems.contains(item) ? lang("Under the Card") : nil,
                icon: .image(item.makeToolbarImage() ?? UIImage(), renderingMode: .template),
                handler: { [weak self] in self?.add(item) }
            ))
        }
        if !isBarOnly, !configuration.showsAccounts {
            items.append(.action(ContextMenuAction(
                title: HomeToolbarItem.accounts.title,
                subtitle: lang("Top Bar"),
                // Drawn as the actions are, with the glyph of Settings, which the avatar opens
                icon: .image(UIImage.airBundle("ToolbarSettings"), renderingMode: .template),
                handler: { [weak self] in self?.add(.accounts) }
            )))
        }
        showMenu(from: sourceView, cornerRadius: HomeToolbarLayout.buttonSize / 2, items: items)
    }

    private func makePutUnderCardAction(_ item: HomeToolbarItem) -> ContextMenuItem {
        let hasRoom = !configuration.isCardFull
        return .action(ContextMenuAction(
            title: lang("$put_under_card"),
            subtitle: hasRoom ? nil : lang("No Room"),
            icon: .system("arrow.up"),
            isEnabled: hasRoom,
            accessibilityIdentifier: "appearance.toolbar.putUnderCard",
            handler: { [weak self] in self?.putUnderCard(item) }
        ))
    }

    private func makeAddAction(_ item: HomeToolbarItem) -> ContextMenuItem {
        let hasRoom = toolbar.canHoldHomeItem(item, in: configuration)
        return .action(ContextMenuAction(
            title: lang("To the Bottom Bar"),
            subtitle: hasRoom ? nil : lang("No Room"),
            icon: .system("arrow.down"),
            isEnabled: hasRoom,
            accessibilityIdentifier: "appearance.toolbar.addToBottomBar",
            handler: { [weak self] in self?.add(item) }
        ))
    }

    /// The button goes off its place to the tray, as the drag target of the same name does
    private func makeHideAction(_ handler: @escaping () -> Void) -> ContextMenuItem {
        .action(ContextMenuAction(title: lang("Hide"), icon: .system("eye.slash"), handler: handler))
    }

    private func showMenu(from sourceView: UIView, cornerRadius: CGFloat, items: [ContextMenuItem]) {
        showMenu(from: sourceView, cornerRadius: cornerRadius) {
            ContextMenuConfiguration(
                rootPage: ContextMenuPage(items: items),
                backdrop: .defaultBlurred(),
                style: ContextMenuStyle(minWidth: 200, maxWidth: 280)
            )
        }
    }

    /// - Parameter presentationMode: With `.zoomPopover` the source itself grows into the menu, and `cornerRadius`
    ///   is unused
    /// - Parameter growingView: What grows into a `.zoomPopover` menu, such as the source's glass, which flows into the
    ///   menu's glass as on home
    private func showMenu(
        from sourceView: UIView,
        cornerRadius: CGFloat,
        presentationMode: ContextMenuPresentationMode = .overlay,
        growingView: UIView? = nil,
        makeConfiguration: @escaping () -> ContextMenuConfiguration
    ) {
        guard !editor.isDragging else { return }
        menuInteraction?.detach()
        // The source shows through the menu's backdrop cut to its own shape, which a badge on its corner would stick
        // out of, so its badges step aside while the menu is open
        let badges = sourceView.subviews.compactMap { $0 as? ToolbarsBadgeView }.filter { $0.alpha > 0 }
        UIView.animate(withDuration: Self.badgeFadeDuration) {
            badges.forEach { $0.alpha = 0 }
        }
        let interaction = ContextMenuInteraction(
            triggers: [],
            presentationMode: presentationMode,
            sourcePortal: presentationMode == .zoomPopover ? nil : ContextMenuSourcePortal(
                mask: .roundedAttachmentRect(cornerRadius: cornerRadius, cornerCurve: .continuous)
            ),
            activationViewProvider: growingView.map { view in { _ in view } },
            onDidDismiss: { [weak self] in
                self?.menuInteraction?.detach()
                self?.menuInteraction = nil
                UIView.animate(withDuration: Self.badgeFadeDuration) {
                    badges.forEach { $0.alpha = 1 }
                }
            }
        ) { _ in
            makeConfiguration()
        }
        interaction.attach(to: sourceView)
        menuInteraction = interaction
        UISelectionFeedbackGenerator().selectionChanged()
        interaction.present()
    }

    // MARK: - Layout changes

    private func animateLayout() {
        setNeedsLayout()
        UIView.animate(withDuration: 0.42, delay: 0, usingSpringWithDamping: 0.8, initialSpringVelocity: 0,
                       options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.layoutIfNeeded()
        }
        notifyHeightChange()
    }

    private func notifyHeightChange() {
        // SwiftUI measures and updates this view during its own update pass
        DispatchQueue.main.async { [weak self] in
            self?.onHeightChange?()
        }
    }

    // MARK: - Touches

    @objc private func handleAccountHold(_ recognizer: UILongPressGestureRecognizer) {
        editor.handleTopAccountHold(recognizer, isAtStart: configuration.isAccountsAtStart)
    }

    @objc private func handleAccountTap() {
        showAccountMenu(from: accountButton)
    }

    /// The tabs grow into the menu that reorders them and shows or hides them, as a hold on them does on home
    @objc private func handleTabsTap() {
        showMenu(
            from: tabsView,
            cornerRadius: Self.topBarHeight / 2,
            presentationMode: .zoomPopover,
            growingView: tabsView.glassSourceView
        ) {
            ContextMenuConfiguration(
                rootPage: AppTabsArrangement.arranger.makeTabsMenuPage(canHideTabs: true, onSelect: nil),
                backdrop: .none,
                popoverUsesSourceViewBounds: true,
                popoverDisablesInteractiveDismissal: true,
                style: ContextMenuStyle(minWidth: 340, maxWidth: 340, subtitleNumberOfLines: 2)
            )
        }
    }

    /// The held tabs follow the finger, and the account button goes to the end of the top bar they leave
    @objc private func handleTabsHold(_ recognizer: UILongPressGestureRecognizer) {
        let point = recognizer.location(in: stageView)
        switch recognizer.state {
        case .began:
            tabsDrag = (point, tabsView.center)
            // Over the rows below, where the finger can take them
            stageView.bringSubviewToFront(tabsView)
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            animateTabsDrag()
        case .changed:
            guard let tabsDrag, !configuration.showsAccounts else {
                updateTabsDragTransform()
                return
            }
            let centerX = tabsDrag.center.x + point.x - tabsDrag.start.x
            // Past the top bar's middle the tabs take the other end, which the account button leaves
            let isOnLeft = centerX < stageView.bounds.midX
            let side = isOnLeft == (effectiveUserInterfaceLayoutDirection == .rightToLeft)
            if side != (isTabsDragAccountAtStart ?? configuration.isAccountsAtStart) {
                isTabsDragAccountAtStart = side
                UISelectionFeedbackGenerator().selectionChanged()
                animateLayout()
            } else {
                updateTabsDragTransform()
            }
        default:
            let side = isTabsDragAccountAtStart
            tabsDrag = nil
            isTabsDragAccountAtStart = nil
            if let side, side != configuration.isAccountsAtStart {
                update { $0.isAccountsAtStart = side }
            }
            animateTabsDrag()
        }
    }

    /// Lifts the held tabs over their place, or puts them down in it
    private func animateTabsDrag() {
        setNeedsLayout()
        UIView.animate(withDuration: Self.tabsDragDuration, delay: 0, usingSpringWithDamping: Self.tabsDragDamping,
                       initialSpringVelocity: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.layoutIfNeeded()
            self.updateTabsDragTransform()
        }
    }

    /// The held tabs stand lifted under the finger, wherever it goes, and settle back on the top bar
    private func updateTabsDragTransform() {
        guard let tabsDrag else {
            tabsView.transform = .identity
            return
        }
        let point = tabsHoldRecognizer.location(in: stageView)
        let offsetX = tabsDrag.center.x + point.x - tabsDrag.start.x - tabsView.center.x
        let offsetY = tabsDrag.center.y + point.y - tabsDrag.start.y - tabsView.center.y
        tabsView.transform = CGAffineTransform(translationX: offsetX, y: offsetY)
            .scaledBy(x: Self.tabsLiftScale, y: Self.tabsLiftScale)
    }

    @objc private func handleCardHold(_ recognizer: UILongPressGestureRecognizer) {
        if recognizer.state == .began {
            heldCardItem = getCardItem(at: recognizer.location(in: cardRow))
        }
        guard let item = heldCardItem else { return }
        editor.handleCardRowHold(recognizer, item: item, makeStandIn: { [weak self] in
            self?.makeCardRowStandIn(item)
        })
        if [.ended, .cancelled, .failed].contains(recognizer.state) {
            heldCardItem = nil
        }
    }

    private func getCardItem(at point: CGPoint) -> HomeToolbarItem? {
        cardRow.items.first { cardRow.getButton(for: $0)?.frame.contains(point) == true }
    }

    // MARK: - HomeToolbarEditorHost

    var toolbarEditorConfiguration: HomeToolbarConfiguration { ToolbarSettings.configuration() }
    var canEditToolbar: Bool { window != nil }
    var toolbarEditorShelf: (any HomeToolbarEditorShelf)? { tray }
    var toolbarEditorCardRow: (any HomeToolbarEditorCardRow)? { isBarOnly ? nil : self }

    func getToolbarEditorDisplayedConfiguration(_ configuration: HomeToolbarConfiguration) -> HomeToolbarConfiguration {
        getShownConfiguration(configuration)
    }

    func commitToolbarEditorConfiguration(_ configuration: HomeToolbarConfiguration) {
        ToolbarSettings.setConfiguration(configuration)
        storedConfiguration = configuration
        updateContent()
        animateLayout()
    }

    func getTopAccountFrame(isAtStart: Bool) -> CGRect? {
        guard window != nil, !isBarOnly else { return nil }
        return stageView.convert(getAccountSlot(isAtStart: isAtStart), to: nil)
    }

    func setTopAccountHeld(_ isHeld: Bool) {
        accountButton.alpha = isHeld ? 0 : 1
    }

    func setTopAccountDrag(isActive: Bool, isAtStart: Bool?) {
        let side = isActive ? isAtStart : nil
        guard isActive != isAccountDragged || side != isAccountDropAtStart else { return }
        isAccountDragged = isActive
        isAccountDropAtStart = side
        animateLayout()
    }

    // MARK: - HomeToolbarEditorCardRow

    var cardRowFrame: CGRect? {
        window == nil ? nil : cardRow.convert(cardRow.bounds, to: nil)
    }

    func getCardRowIndex(at point: CGPoint) -> Int {
        cardRow.getInsertionIndex(at: cardRow.convert(point, from: nil))
    }

    func getCardRowItemFrame(_ item: HomeToolbarItem) -> CGRect? {
        guard window != nil, let button = cardRow.getButton(for: item) else { return nil }
        return button.convert(button.bounds, to: nil)
    }

    func setCardRowDrag(_ item: HomeToolbarItem, index: Int?) {
        cardDrag = (item, index)
        cardRow.isJiggling = true
        updateCardRow()
        animateLayout()
    }

    func endCardRowDrag(landingItem: HomeToolbarItem?) -> CGRect? {
        guard cardDrag != nil || landingItem != nil else { return nil }
        cardDrag = nil
        cardRow.isJiggling = false
        cardRow.heldItem = landingItem
        updateCardRow()
        animateLayout()
        return landingItem.flatMap(getCardRowItemFrame)
    }

    var cardRowPresentedSlotFrames: [CGRect] {
        cardRow.presentedSlotFrames
    }

    func makeCardRowStandIn(_ item: HomeToolbarItem) -> UIView? {
        guard let button = cardRow.getButton(for: item) as? ToolbarsCardButton else { return nil }
        let standIn = ToolbarsCardButton(item: item, showsBadge: false)
        // The title as the row fitted it, so that the button looks the same as it comes back
        standIn.titleFont = button.titleFont
        standIn.frame = button.bounds
        standIn.layoutIfNeeded()
        return standIn
    }

    func finishCardRowLanding() {
        UIView.performWithoutAnimation {
            cardRow.heldItem = nil
            cardRow.layoutIfNeeded()
        }
    }

    // MARK: - UIGestureRecognizerDelegate

    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        // The bar alone has no top bar or row under the card to hold
        guard !isBarOnly || gestureRecognizer === editor.holdRecognizer else { return false }
        guard gestureRecognizer === cardHoldRecognizer else { return true }
        return !editor.isDragging && getCardItem(at: gestureRecognizer.location(in: cardRow)) != nil
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        if gestureRecognizer === cardHoldRecognizer {
            return getCardItem(at: touch.location(in: cardRow)) != nil
        }
        if gestureRecognizer === tabsTapRecognizer || gestureRecognizer === tabsHoldRecognizer {
            return !editor.isDragging && tabsView.frame.contains(touch.location(in: stageView))
        }
        return !configuration.showsAccounts && accountButton.frame.contains(touch.location(in: stageView))
    }

    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
        // A finger resting on a button is not scrolling the settings
        gestureRecognizer !== accountTapRecognizer && gestureRecognizer !== tabsTapRecognizer
            && otherGestureRecognizer is UIPanGestureRecognizer
    }
}

// MARK: - Badges and buttons

/// A small round badge on a button's corner, with a minus that takes the button away or a plus that places it
@MainActor
private final class ToolbarsBadgeView: UIControl {
    private static let size: CGFloat = 18
    private static let hitOutset: CGFloat = 11
    private static let glyphSize: CGFloat = 9

    /// A plus, which adds, is green; a minus, which takes away, is gray
    init(symbol: String) {
        super.init(frame: CGRect(x: 0, y: 0, width: Self.size, height: Self.size))
        backgroundColor = symbol == "plus" ? .systemGreen : .systemGray
        layer.cornerRadius = Self.size / 2
        let imageView = UIImageView(image: UIImage(
            systemName: symbol,
            withConfiguration: UIImage.SymbolConfiguration(pointSize: Self.glyphSize, weight: .bold)
        ))
        imageView.tintColor = .white
        imageView.contentMode = .center
        imageView.frame = bounds
        imageView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(imageView)
        isAccessibilityElement = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        bounds.insetBy(dx: -Self.hitOutset, dy: -Self.hitOutset).contains(point)
    }

    override var isHighlighted: Bool {
        didSet { alpha = isHighlighted ? Self.highlightedAlpha : 1 }
    }

    private static let highlightedAlpha: CGFloat = 0.6
}

/// An action as the row under the card shows it, with a badge that takes it away
@MainActor
private final class ToolbarsCardButton: UIView, ButtonsToolbarItem, HomeToolbarGlyphLocating {
    var onTap: (() -> Void)?
    var onRemove: (() -> Void)?

    /// The same glass as the bars' in the picture, under the button's content
    private let glassView = ToolbarsGlassView(maximumCornerRadius: WScalableButton.preferredCornerRadius, isInteractive: false)
    private let button: WScalableButton
    private let badge = ToolbarsBadgeView(symbol: "minus")

    /// How far the badge's centre stands in from the button's corner
    private static let badgeInset: CGFloat = 5

    init(item: HomeToolbarItem, showsBadge: Bool = true) {
        button = WScalableButton(title: item.cardTitle, image: item.cardImage, style: .plain)
        super.init(frame: .zero)
        glassView.isUserInteractionEnabled = false
        addSubview(glassView)
        button.translatesAutoresizingMaskIntoConstraints = true
        button.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        button.accessibilityIdentifier = "appearance.toolbar.card.\(item.rawValue)"
        button.onTap = { [weak self] in self?.onTap?() }
        addSubview(button)
        badge.isHidden = !showsBadge
        badge.addAction(UIAction { [weak self] _ in self?.onRemove?() }, for: .touchUpInside)
        addSubview(badge)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        glassView.frame = bounds
        button.frame = bounds
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        let inset = Self.badgeInset
        badge.center = CGPoint(x: isRightToLeft ? bounds.maxX - inset : bounds.minX + inset, y: bounds.minY + inset)
    }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        // The badge reaches past the button's corner
        if !badge.isHidden, badge.point(inside: convert(point, to: badge), with: event) { return badge }
        return super.hitTest(point, with: event)
    }

    func onToolbarLayout(layoutContext: ButtonsToolbarLayoutContext) {
        button.onToolbarLayout(layoutContext: layoutContext)
    }

    var glyphFrame: CGRect {
        button.convert(button.glyphFrame, to: self)
    }

    var titleFont: UIFont {
        get { button.titleFont }
        set { button.titleFont = newValue }
    }
}

// MARK: - Top bar tabs

/// The top bar's tabs as a still picture, in the order and with the tabs the app shows
@MainActor
private final class ToolbarsPreviewTabsView: UIView {
    /// The tabs' glass, which grows into their menu
    var glassSourceView: UIView? { glassView.glassSourceView }
    /// Interactive as home's tabs, whose glass the system morphs into the menu
    private let glassView = ToolbarsGlassView(maximumCornerRadius: nil, isInteractive: true)
    private let clipView = UIView()
    private let selectionView = UIView()
    private var labels: [UILabel] = []

    private static let tabWidth: CGFloat = 84
    private static let tabInset: CGFloat = 4

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        addSubview(glassView)
        clipView.clipsToBounds = true
        clipView.layer.cornerCurve = .continuous
        glassView.contentView.addSubview(clipView)
        selectionView.backgroundColor = UIColor.label.withAlphaComponent(0.08)
        selectionView.layer.cornerCurve = .continuous
        clipView.addSubview(selectionView)
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(updateTitles),
            name: AppTabsArrangement.didChangeNotification,
            object: nil
        )
        updateTitles()
    }

    @objc private func updateTitles() {
        let titles = AppTabsArrangement.arranger.shownTabTitles
        guard titles != labels.map({ $0.text ?? "" }) else { return }
        labels.forEach { $0.removeFromSuperview() }
        labels = titles.enumerated().map { index, title in
            let label = UILabel()
            label.text = title
            label.font = .systemFont(ofSize: 15, weight: .medium)
            label.textAlignment = .center
            label.textColor = index == 0 ? tintColor : .air.secondaryLabel
            clipView.addSubview(label)
            return label
        }
        setNeedsLayout()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        glassView.frame = bounds
        clipView.frame = bounds
        clipView.layer.cornerRadius = bounds.height / 2
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        // As with the real ones, tabs that fit share the whole capsule, and the others keep their width and run off
        // the far end, where the real ones scroll
        let room = bounds.width - Self.tabInset * 2
        let count = CGFloat(labels.count)
        let tabWidth = count > 0 && count * Self.tabWidth <= room ? room / count : Self.tabWidth
        for (index, label) in labels.enumerated() {
            let x = Self.tabInset + CGFloat(index) * tabWidth
            label.frame = CGRect(
                x: isRightToLeft ? bounds.width - x - tabWidth : x, y: 0,
                width: tabWidth, height: bounds.height
            )
        }
        selectionView.frame = labels.first?.frame.insetBy(dx: 0, dy: 4) ?? .zero
        selectionView.layer.cornerRadius = selectionView.bounds.height / 2
    }

    override func tintColorDidChange() {
        super.tintColorDidChange()
        labels.first?.textColor = tintColor
    }
}

// MARK: - Not added

/// The actions that stand in no place, as the actions menu draws them, each with a plus. A tap places an action, and
/// a held one lifts to be dropped in any place. Without actions the tray shows only while a button is dragged, which
/// can drop here: the tray keeps a free place for it, ringed where a drop would leave it.
@MainActor
private final class ToolbarsActionsTray: UIView, UIGestureRecognizerDelegate, HomeToolbarEditorShelf {
    static let tileCornerRadius: CGFloat = 18

    /// The tray needs another size or arrangement, which its owner animates
    var onLayoutChange: (() -> Void)?
    /// A tap on an action, whose tile is the view given
    var onTap: ((HomeToolbarItem, UIView) -> Void)?
    /// VoiceOver places an action under the card or on the toolbar
    var onPlace: ((HomeToolbarItem, _ isOnCard: Bool) -> Void)?
    /// A held action lifts as `standIn`, at a frame and under a finger in window coordinates
    var onDragBegin: ((HomeToolbarItem, UIView, CGRect, CGPoint) -> Bool)?
    var onDragMove: ((CGPoint) -> Void)?
    /// `nil` for a drag the system took away
    var onDragEnd: ((CGPoint?) -> Void)?

    /// The order the actions stand in, as in the actions menu
    var order: [HomeToolbarItem] = HomeToolbarItem.actionItems
    /// The actions in no place
    var items: [HomeToolbarItem] = [] {
        didSet {
            if items != oldValue { reloadTiles() }
        }
    }

    private let titleLabel = UILabel()
    private let placeView = HomeFreePlaceView(style: .tile(cornerRadius: ToolbarsActionsTray.tileCornerRadius))
    private var tiles: [HomeToolbarItem: ToolbarsTrayTile] = [:]
    /// The button being dragged, and whether a drop now would leave it here
    private var drag: (item: HomeToolbarItem, staysOnShelf: Bool)?
    /// A held action of the tray is being dragged
    private var isTrackingHold = false

    private static let horizontalInset: CGFloat = 16
    private static let titleHeight: CGFloat = 20
    private static let gridTop: CGFloat = 32
    private static let columns = 4
    private static let rowHeight: CGFloat = ToolbarsTrayTile.height
    private static let rowSpacing: CGFloat = 14
    private static let holdDuration: TimeInterval = 0.25

    /// The tray as a drop now would leave it: without a button a place is taking, and with one it is giving up
    private var displayedItems: [HomeToolbarItem] {
        guard let drag else { return items }
        var shown = Set(items)
        if drag.staysOnShelf { shown.insert(drag.item) } else { shown.remove(drag.item) }
        return order.filter(shown.contains)
    }

    /// Whether the tray shows: while it has actions, or a dragged button could drop here
    var isShown: Bool { !items.isEmpty || drag != nil }

    /// The places the tray lays out in their fixed order: its actions, and while a button is dragged the place it
    /// would take here, wherever a drop now would leave it
    private var slotItems: [HomeToolbarItem] {
        guard let drag else { return items }
        let shown = Set(items).union([drag.item])
        return order.filter(shown.contains)
    }

    private var slotCount: Int { slotItems.count }

    override init(frame: CGRect) {
        super.init(frame: frame)
        titleLabel.text = lang("Not Added")
        titleLabel.font = .systemFont(ofSize: 15, weight: .semibold)
        titleLabel.textColor = .label
        titleLabel.accessibilityTraits = .header
        addSubview(titleLabel)
        placeView.isUserInteractionEnabled = false
        placeView.alpha = 0
        addSubview(placeView)

        let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
        tap.delegate = self
        addGestureRecognizer(tap)
        let hold = UILongPressGestureRecognizer(target: self, action: #selector(handleHold(_:)))
        hold.minimumPressDuration = Self.holdDuration
        hold.delegate = self
        addGestureRecognizer(hold)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func getHeight(width: CGFloat) -> CGFloat {
        guard isShown else { return 0 }
        let count = max(1, slotCount)
        let rows = CGFloat((count + Self.columns - 1) / Self.columns)
        return Self.gridTop + rows * Self.rowHeight + (rows - 1) * Self.rowSpacing
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        titleLabel.frame = CGRect(
            x: Self.horizontalInset, y: 0,
            width: bounds.width - Self.horizontalInset * 2, height: Self.titleHeight
        )
        titleLabel.textAlignment = isRightToLeft ? .right : .left
        let slotItems = slotItems
        let slotCount = slotItems.count
        for (item, tile) in tiles {
            guard let index = slotItems.firstIndex(of: item) else {
                tile.alpha = 0
                continue
            }
            tile.frame = getSlotFrame(index: index, count: slotCount)
            // A dragged button's place stays empty until its copy has landed on it
            tile.alpha = item == drag?.item ? 0 : 1
        }
        layoutPlace(slotItems: slotItems)
    }

    /// The free place stands in the dragged button's place, ringed while a drop now would leave it there
    private func layoutPlace(slotItems: [HomeToolbarItem]) {
        guard let drag else {
            placeView.alpha = 0
            return
        }
        let index = slotItems.firstIndex(of: drag.item) ?? 0
        let slotCount = slotItems.count
        let slot = getSlotFrame(index: index, count: slotCount)
        let size = ToolbarsTrayTile.tileSize
        let frame = CGRect(x: slot.midX - size / 2, y: slot.minY, width: size, height: size)
        if placeView.alpha == 0 {
            UIView.performWithoutAnimation {
                placeView.frame = frame
                placeView.layoutIfNeeded()
            }
        } else {
            placeView.frame = frame
        }
        placeView.alpha = 1
        placeView.isTargeted = drag.staysOnShelf
    }

    /// The frame of the place at `index` among `count` places. The places fill rows of four; a short last row stands
    /// centred.
    private func getSlotFrame(index: Int, count: Int) -> CGRect {
        let columnWidth = (bounds.width - Self.horizontalInset * 2) / CGFloat(Self.columns)
        let row = index / Self.columns
        let rowCount = min(Self.columns, count - row * Self.columns)
        let rowStart = Self.horizontalInset + (CGFloat(Self.columns - rowCount) * columnWidth) / 2
        let column = index % Self.columns
        let position = effectiveUserInterfaceLayoutDirection == .rightToLeft ? rowCount - 1 - column : column
        return CGRect(
            x: rowStart + CGFloat(position) * columnWidth,
            y: Self.gridTop + CGFloat(row) * (Self.rowHeight + Self.rowSpacing),
            width: columnWidth, height: Self.rowHeight
        )
    }

    private func reloadTiles() {
        let needed = Set(items).union(drag.map { [$0.item] } ?? [])
        for (item, tile) in tiles where !needed.contains(item) {
            tile.removeFromSuperview()
            tiles[item] = nil
        }
        let slotItems = slotItems
        for item in needed where tiles[item] == nil {
            let tile = ToolbarsTrayTile(item: item)
            tile.onActivate = { [weak self, weak tile] in
                guard let self, let tile else { return }
                onTap?(item, tile.tileView)
            }
            tile.alpha = 0
            // A new tile comes up in its place rather than from the tray's corner
            if let index = slotItems.firstIndex(of: item) {
                tile.frame = getSlotFrame(index: index, count: slotItems.count)
            }
            addSubview(tile)
            tiles[item] = tile
        }
        setNeedsLayout()
    }

    func updateAccessibility(canPutUnderCard: Bool, canAddToBar: (HomeToolbarItem) -> Bool) {
        for (item, tile) in tiles {
            var actions: [UIAccessibilityCustomAction] = []
            if canPutUnderCard {
                actions.append(UIAccessibilityCustomAction(name: lang("$put_under_card")) { [weak self] _ in
                    self?.onPlace?(item, true)
                    return true
                })
            }
            if canAddToBar(item) {
                actions.append(UIAccessibilityCustomAction(name: lang("To the Bottom Bar")) { [weak self] _ in
                    self?.onPlace?(item, false)
                    return true
                })
            }
            tile.accessibilityCustomActions = actions
        }
    }

    private func getItem(at point: CGPoint) -> HomeToolbarItem? {
        displayedItems.first { item in
            guard let tile = tiles[item], tile.alpha > 0 else { return false }
            return tile.convert(tile.tileView.frame, to: self).insetBy(dx: -8, dy: -8).contains(point)
        }
    }

    // MARK: HomeToolbarEditorShelf

    func setDraggedItem(_ item: HomeToolbarItem, staysOnShelf: Bool) {
        drag = (item, staysOnShelf)
        reloadTiles()
        onLayoutChange?()
    }

    func getLandingFrame(for item: HomeToolbarItem) -> (frame: CGRect, isAbsorbed: Bool) {
        superview?.layoutIfNeeded()
        if let tile = tiles[item], displayedItems.contains(item) {
            return (tile.tileView.convert(tile.tileView.bounds, to: nil), false)
        }
        return (titleLabel.convert(titleLabel.bounds, to: nil), true)
    }

    func endDrag() {
        guard let item = drag?.item else { return }
        drag = nil
        // The landed copy is gone in the same frame, so the tile takes its place at once
        UIView.performWithoutAnimation {
            tiles[item]?.alpha = items.contains(item) ? 1 : 0
        }
        reloadTiles()
        onLayoutChange?()
    }

    // MARK: Touches

    @objc private func handleTap(_ recognizer: UITapGestureRecognizer) {
        guard let item = getItem(at: recognizer.location(in: self)), let tile = tiles[item] else { return }
        onTap?(item, tile.tileView)
    }

    @objc private func handleHold(_ recognizer: UILongPressGestureRecognizer) {
        let point = recognizer.location(in: nil)
        switch recognizer.state {
        case .began:
            guard let item = getItem(at: recognizer.location(in: self)), let tile = tiles[item] else { return }
            let standIn = ActionMenuTileView(item: item)
            let frame = tile.tileView.convert(tile.tileView.bounds, to: nil)
            isTrackingHold = onDragBegin?(item, standIn, frame, point) == true
        case .changed:
            if isTrackingHold { onDragMove?(point) }
        case .ended, .cancelled, .failed:
            guard isTrackingHold else { return }
            isTrackingHold = false
            onDragEnd?(recognizer.state == .ended ? point : nil)
        default:
            break
        }
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        drag == nil && getItem(at: touch.location(in: self)) != nil
    }

    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
        // A finger resting on an action is not scrolling the settings
        gestureRecognizer is UILongPressGestureRecognizer && otherGestureRecognizer is UIPanGestureRecognizer
    }
}

/// An action's tile in the tray: its colored square from the actions menu with a plus on the corner, over its title
@MainActor
private final class ToolbarsTrayTile: UIView {
    static let height: CGFloat = tileSize + titleSpacing + titleHeight
    static let tileSize: CGFloat = 52
    private static let titleSpacing: CGFloat = 6
    private static let titleHeight: CGFloat = 16
    /// How far the badge's centre stands in from the tile's corner
    private static let badgeInset: CGFloat = 3

    /// VoiceOver activated the tile, which takes no touches of its own
    var onActivate: (() -> Void)?

    let tileView: ActionMenuTileView
    private let badge = ToolbarsBadgeView(symbol: "plus")
    private let titleLabel = UILabel()

    init(item: HomeToolbarItem) {
        tileView = ActionMenuTileView(item: item)
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        addSubview(tileView)
        addSubview(badge)
        titleLabel.text = item.title
        titleLabel.font = .systemFont(ofSize: 12)
        titleLabel.textColor = .label
        titleLabel.textAlignment = .center
        titleLabel.adjustsFontSizeToFitWidth = true
        titleLabel.minimumScaleFactor = 0.8
        addSubview(titleLabel)
        isAccessibilityElement = true
        accessibilityLabel = item.title
        accessibilityHint = lang("Add")
        accessibilityTraits = .button
        accessibilityIdentifier = "appearance.toolbar.add.\(item.rawValue)"
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        tileView.frame = CGRect(x: bounds.midX - Self.tileSize / 2, y: 0, width: Self.tileSize, height: Self.tileSize)
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        let inset = Self.badgeInset
        // At the leading corner, as every badge of the picture
        badge.center = CGPoint(
            x: isRightToLeft ? tileView.frame.maxX - inset : tileView.frame.minX + inset,
            y: tileView.frame.minY + inset
        )
        titleLabel.frame = CGRect(
            x: 0, y: tileView.frame.maxY + Self.titleSpacing,
            width: bounds.width, height: Self.titleHeight
        )
    }

    override func accessibilityActivate() -> Bool {
        onActivate?()
        return true
    }
}

/// A piece of glass, or of blur material before iOS 26
@MainActor
private final class ToolbarsGlassView: UIView {
    var contentView: UIView { effectView.contentView }
    /// The system glass itself, which the system can morph into another glass; `nil` without it
    var glassSourceView: UIView? {
        guard #available(iOS 26, *), effectView.effect is UIGlassEffect else { return nil }
        return effectView
    }
    private let effectView = UIVisualEffectView()
    private let maximumCornerRadius: CGFloat?

    /// - Parameter maximumCornerRadius: The corners of a view too tall to be a capsule; `nil` keeps it a capsule
    init(maximumCornerRadius: CGFloat?, isInteractive: Bool) {
        self.maximumCornerRadius = maximumCornerRadius
        super.init(frame: .zero)
        if IOS_26_MODE_ENABLED, #available(iOS 26, *) {
            let effect = UIGlassEffect(style: .regular)
            effect.isInteractive = isInteractive
            effectView.effect = effect
        } else {
            effectView.effect = UIBlurEffect(style: .systemMaterial)
            effectView.clipsToBounds = true
            effectView.layer.cornerCurve = .continuous
        }
        addSubview(effectView)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        effectView.frame = bounds
        let radius = min(maximumCornerRadius ?? .greatestFiniteMagnitude, bounds.height / 2)
        if IOS_26_MODE_ENABLED, #available(iOS 26, *) {
            effectView.cornerConfiguration = .corners(radius: .fixed(radius))
        } else {
            effectView.layer.cornerRadius = radius
        }
    }
}
