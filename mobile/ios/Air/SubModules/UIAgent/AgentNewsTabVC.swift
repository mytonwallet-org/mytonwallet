import UIKit
import UIComponents
import WalletContext
import WalletCore

/// The News tab: News's feed of posts, newest first, under a header of its pinned digests and the switch to the
/// digests alone
@MainActor
public final class AgentNewsTabVC: WViewController, WalletCoreData.EventsObserver {
    /// Back on the tab after this long in another tab or app, News opens as a new visit; a shorter look away keeps the
    /// reader's place, as Telegram keeps a chat's
    static let newVisitAwayInterval: TimeInterval = 15 * 60
    /// The tab is this wide at least for a discussion's column beside its feed, as an iPad's split view column in
    /// landscape, without the part a sidebar over it covers
    static let discussionColumnMinScreenWidth: CGFloat = 800
    /// One discussion gives way to another in the column this fast
    private static let discussionSwapDuration: TimeInterval = 0.2
    /// The width of the column's edge that a finger or the pointer drags, its separator in the middle
    private static let discussionColumnResizeHandleWidth: CGFloat = 16

    /// Hides the host's tabs as far as `progress` goes, 1 for hidden, while the posts scroll down, as Threads hides its
    /// bars, and shows them as the posts scroll back up. A settling change is animated, the rest follows the user's
    /// finger. Returns how far the host has hidden them, 0 where it keeps them.
    public var onChromeProgressChange: ((_ progress: CGFloat, _ isSettling: Bool) -> CGFloat)?
    /// How far the header rises into the tabs' place while they are hidden
    public var collapsedHeaderLift: CGFloat = 0 {
        didSet { updateFeedChromeTravel() }
    }
    /// The top of the host's toolbar in the window, where the feed's posts end and its scroll button stands beside the
    /// toolbar's search circle
    public var getToolbarTopInWindow: (() -> CGFloat?)?
    /// The line in the window on which a pushed screen's bar holds its items, where the header stands while the host
    /// hides its bar. Nil leaves the header at the tab's top.
    public var getHeaderLineInWindow: (() -> CGFloat?)?
    /// The feed is away from its latest news, so its scroll button shows while the tab is on the screen, at the
    /// toolbar's row's trailing end
    public var isScrollButtonWanted: Bool {
        feed?.isAwayFromLatest == true
    }
    /// How much of the tab's trailing side the column of a discussion beside the feed takes, 0 without one
    public private(set) var discussionColumnWidth: CGFloat = 0
    /// The column beside the feed opened, closed or changed its width, which a host's toolbar keeps clear of. Called
    /// inside the column's animation.
    public var onDiscussionColumnWidthChange: ((CGFloat) -> Void)?

    /// The tabs have paged News off the screen, which takes the toolbar's scroll button with it
    private var isPagedAway = false
    /// A host stands News's scroll button in its toolbar's row
    private var isScrollButtonInToolbar = false
    private lazy var toolbarScrollButton: AgentScrollToBottomButton = {
        let button = AgentScrollToBottomButton()
        button.isPointingUp = true
        button.accessibilityIdentifier = "AgentNewsScrollToBottom"
        button.addAction(UIAction { [weak self] _ in self?.feed?.scrollToBottomButtonPressed() }, for: .touchUpInside)
        return button
    }()
    /// The user's chats, which tell the feed which of its discussions the user has written in
    private let threads: AgentThreadListModel
    private let preloader: AgentPreloader
    private let getCurrentDate: () -> Date
    private let header = AgentNewsHeaderView()
    private(set) var feed: AgentNewsFeedVC?
    /// The feed's side of the tab: the whole tab, or what the discussion's column leaves of it
    private let feedColumn = UILayoutGuide()
    private lazy var feedColumnTrailingConstraint = feedColumn.trailingAnchor.constraint(
        equalTo: view.safeAreaLayoutGuide.trailingAnchor
    )
    private var feedTrailingConstraint: NSLayoutConstraint?
    /// The column beside the feed where a discussion opens on a wide screen
    private var discussionColumn: AgentNewsDiscussionColumn?
    private var discussionColumnTrailingConstraint: NSLayoutConstraint?
    private var discussionColumnWidthConstraint: NSLayoutConstraint?
    private var hasRoomForDiscussionColumn = false
    /// The column's share of the tab's shown width that the user's drag of its edge chose, which it keeps as the tab
    /// resizes and when it opens again. Nil keeps the column's own width.
    private var discussionColumnShare: CGFloat?
    /// Over the column's edge, wider than its separator, a drag of which resizes the column and the feed beside it, as
    /// an iPad's sidebar is resized
    private lazy var discussionColumnResizeHandle: UIView = {
        let handle = UIView()
        handle.translatesAutoresizingMaskIntoConstraints = false
        handle.accessibilityIdentifier = "AgentNewsDiscussionColumnResizeHandle"
        handle.addGestureRecognizer(
            UIPanGestureRecognizer(target: self, action: #selector(handleDiscussionColumnResizePan(_:)))
        )
        return handle
    }()
    private var discussionColumnResizeStartWidth: CGFloat = 0
    /// The bottom inset a host gave the tab for its toolbar, which the tab passes on to the feed: the toolbar keeps to
    /// the feed, and the chat beside it runs to the foot of the screen
    private var feedBottomInset: CGFloat = 0
    /// Held by the empty bar for a moment, as its items are, to find the line they stand on. A bar holding an item
    /// takes the touches across it, so the item goes once the line is found.
    private lazy var barLineProbe: UIView = {
        let probe = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
        probe.isUserInteractionEnabled = false
        probe.isAccessibilityElement = false
        return probe
    }()
    private lazy var barLineProbeItem: UIBarButtonItem = {
        let item = UIBarButtonItem(customView: barLineProbe)
        if #available(iOS 26.0, *) {
            item.hidesSharedBackground = true
        }
        return item
    }()
    /// How far under the empty bar's top its items stand, for the bar's height it was found at: the line doesn't move
    /// as a window resizes the bar's width
    private var barLine: (offset: CGFloat, barHeight: CGFloat)?
    private var isBarLineRetryScheduled = false
    private lazy var headerTopConstraint = header.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor)
    /// The line the header stands on, from the tab's safe top, or nil while it stands under the bar
    private var headerLineTop: CGFloat?
    private var chromeProgress: CGFloat = 0
    private var tabTransitionProgress: CGFloat = 1
    /// The digest a notification asked for before the feed was made, which the feed opens at
    private var requestedDigestId: String?
    /// When the user left the tab for another tab or app, rather than for a chat over it, which decides whether News
    /// opens as a new visit when the tab shows again
    private var leftAt: Date?
    /// Between `viewDidAppear` and `viewDidDisappear`. The top tabs mount the tab into a hidden page in the window
    /// before it is chosen, so `view.window` does not mean the tab is on screen.
    private var isOnScreen = false
    private var threadsTask: Task<Void, Never>?

    public convenience init(userDefaults: UserDefaults = .standard) {
        self.init(threads: AgentThreadListModel(readState: AgentNewsReadState(userDefaults: userDefaults)))
    }

    init(
        threads: AgentThreadListModel,
        preloader: AgentPreloader = .shared,
        getCurrentDate: @escaping () -> Date = { .now }
    ) {
        self.threads = threads
        self.preloader = preloader
        self.getCurrentDate = getCurrentDate
        super.init(nibName: nil, bundle: nil)
        title = lang("News")
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        threadsTask?.cancel()
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = getBackgroundColor(for: tabTransitionProgress)
        view.accessibilityIdentifier = "AgentNewsTab"
        // Shown on its own, as when the tab is hidden, the bar only closes the screen, which the header's pinned
        // digests head
        navigationItem.titleView = UIView()
        addCloseNavigationItemIfNeeded()
        header.translatesAutoresizingMaskIntoConstraints = false
        header.onCollapseChange = { [weak self] in self?.updateTopInsetForHeaderCollapse() }
        header.onToggleDigests = { [weak self] in
            guard let feed = self?.feed else { return }
            feed.setView(feed.currentView == .digests ? .all : .digests)
        }
        view.addSubview(header)
        view.addLayoutGuide(feedColumn)
        // Over the posts' column on a wide screen
        let headerWidth = header.widthAnchor.constraint(equalTo: feedColumn.widthAnchor)
        headerWidth.priority = UILayoutPriority(999)
        NSLayoutConstraint.activate([
            feedColumn.topAnchor.constraint(equalTo: view.topAnchor),
            feedColumn.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            feedColumn.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            feedColumnTrailingConstraint,
            headerTopConstraint,
            header.centerXAnchor.constraint(equalTo: feedColumn.centerXAnchor),
            header.leadingAnchor.constraint(greaterThanOrEqualTo: feedColumn.leadingAnchor),
            header.trailingAnchor.constraint(lessThanOrEqualTo: feedColumn.trailingAnchor),
            header.widthAnchor.constraint(lessThanOrEqualToConstant: AgentContentLayout.maxContentWidth),
            headerWidth,
        ])
        threads.onChange = { [weak self] in self?.feed?.refreshDiscussionState() }
        installFeed(requestedDigestId: requestedDigestId)
        requestedDigestId = nil
        WalletCoreData.addImmediately(eventObserver: self)
    }

    public override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        openNewVisitIfAwayLong()
        refreshThreads()
        updateToolbarScrollButton(animated: animated)
    }

    public override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        isOnScreen = true
    }

    public override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        expandChrome()
        // A chat pushed over the tab covers the toolbar's row, which the scroll button leaves
        updateToolbarScrollButton(animated: animated)
    }

    public override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        isOnScreen = false
        // Another tab took the screen, rather than a chat pushed over the tab
        if isAtNavigationTop { leftAt = getCurrentDate() }
    }

    public override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        updateTopInset()
    }

    public override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        forwardBottomInsetToFeed()
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        updateTopInset()
        updateDiscussionColumnRoom()
        updateFeedToolbarInset()
    }

    public func walletCore(event: WalletCoreData.Event) {
        switch event {
        case .applicationDidEnterBackground where isOnScreen:
            leftAt = getCurrentDate()
        case .applicationWillEnterForeground where isOnScreen:
            // The new feed registers an observer, so install it after the current event has finished dispatching.
            DispatchQueue.main.async { [weak self] in
                guard let self, isOnScreen else { return }
                openNewVisitIfAwayLong()
            }
        default:
            break
        }
    }

    /// Opens a discussion in the column beside the feed while the tab has room for it, as on an iPad's wide screen, in
    /// place of the discussion the column held. Returns false without room, for the discussion to be pushed over the
    /// tab.
    @discardableResult
    public func showDiscussion(_ chat: UIViewController) -> Bool {
        guard isViewLoaded else { return false }
        updateDiscussionColumnRoom()
        guard hasRoomForDiscussionColumn else { return false }
        if let discussionColumn, discussionColumnWidth > 0 {
            UIView.transition(
                with: discussionColumn.view,
                duration: Self.discussionSwapDuration,
                options: [.transitionCrossDissolve, .allowUserInteraction]
            ) {
                discussionColumn.show(chat)
            }
            return true
        }
        // A closing column still exists until its animation completes. Replace it so that completion cannot remove
        // the newly selected discussion.
        removeDiscussionColumn()
        let column = installDiscussionColumn()
        column.show(chat)
        view.layoutIfNeeded()
        setDiscussionColumnOpen(true, animated: view.window != nil)
        return true
    }

    /// Closes the column beside the feed, which gives the feed its room back
    public func closeDiscussion(animated: Bool, completion: (() -> Void)? = nil) {
        guard discussionColumnWidth > 0 else {
            completion?()
            return
        }
        setDiscussionColumnOpen(false, animated: animated && view.window != nil, completion: completion)
    }

    /// Detaches the open discussion's navigation path so the host can move it onto its replacement navigation stack.
    public func takeDiscussionViewControllersForLayoutChange() -> [UIViewController] {
        guard let column = discussionColumn else { return [] }
        let controllers = discussionColumnWidth > 0 ? column.takeViewControllers() : []
        removeDiscussionColumn()
        return controllers
    }

    /// A tap on the current tab goes to the newest news
    public override func scrollToTop(animated: Bool) {
        feed?.scrollToTop(animated: animated)
    }

    /// Opens the digest a notification asked for, as a new visit at it
    public func openNewsDigest(id: String) {
        // The digest's visit is the new one, which coming back to the tab doesn't replace
        leftAt = nil
        guard isViewLoaded else {
            requestedDigestId = id
            return
        }
        installFeed(requestedDigestId: id)
    }

    /// The host's tabs come back, as another tab takes the screen
    public func expandChrome() {
        feed?.resetChromeProgress()
        setChromeProgress(0, isSettling: true)
    }

    /// Paging progress toward this tab, 0 away from it and 1 on it. The tab's white background fades in from the
    /// grouped background of the neighbouring tabs.
    public func setTabTransitionProgress(_ progress: CGFloat) {
        tabTransitionProgress = min(1, max(0, progress))
        guard isViewLoaded else { return }
        let color = getBackgroundColor(for: tabTransitionProgress)
        view.backgroundColor = color
        feed?.setHeaderBackgroundColor(color)
    }

    /// The host's scroll button follows News onto and off the screen as the tabs switch.
    public func setPagedAway(_ isAway: Bool) {
        guard isAway != isPagedAway else { return }
        isPagedAway = isAway
        updateToolbarScrollButton(animated: isAway)
    }

    /// News's scroll button for a host to stand in its toolbar's row, outside the tabs' sliding pages, so it stays in
    /// place while they page rather than sliding or being cut off with News's page. Taking it hides the feed's own
    /// button, which it stands in for.
    public func makeToolbarScrollButton() -> AgentScrollToBottomButton {
        isScrollButtonInToolbar = true
        if let feed { connectScrollButton(of: feed) }
        return toolbarScrollButton
    }

    /// The toolbar's button shows for the feed's while News is on the screen
    private func connectScrollButton(of feed: AgentNewsFeedVC) {
        guard isScrollButtonInToolbar else { return }
        feed.scrollToBottomButton.isShownElsewhere = true
        feed.scrollToBottomButton.onVisibilityChange = { [weak self] _, animated in
            self?.updateToolbarScrollButton(animated: animated)
        }
        updateToolbarScrollButton(animated: false)
    }

    private func updateToolbarScrollButton(animated: Bool) {
        guard isScrollButtonInToolbar else { return }
        // As the host asks, from where the posts are, so the button is there before the feed's has been told
        let isVisible = isScrollButtonWanted && !isPagedAway && isAtNavigationTop
        toolbarScrollButton.setButtonVisible(isVisible, animated: animated)
    }

    public func getBackgroundColor(for progress: CGFloat) -> UIColor {
        UIColor { traits in
            let from = UIColor.air.groupedBackground.resolvedColor(with: traits)
            let to = UIColor.air.background.resolvedColor(with: traits)
            return from.interpolate(to: to, progress: progress)
        }
    }

    /// Puts News's feed on the tab in place of the one it had: the feed opens at the newest news, or at the digest
    /// `requestedDigestId`
    private func installFeed(requestedDigestId: String?) {
        uninstallFeed()
        let model = threads.makeNewsFeedModel(requestedDigestId: requestedDigestId)
        let feed = AgentNewsFeedVC(model: model, preloader: preloader)
        feed.onPinnedDigestsAvailabilityChange = { [weak self] isAvailable in
            self?.header.setPinnedDigestsAvailable(isAvailable)
        }
        feed.onViewChange = { [weak self] view in
            self?.header.setDigestsSelected(view == .digests)
        }
        feed.onChromeProgressChange = { [weak self] progress, isSettling in
            self?.setChromeProgress(progress, isSettling: isSettling)
        }
        header.setDigestsSelected(false)
        header.setPinnedDigestsAvailable(false)
        header.hostPinnedBar(feed.pinnedDigestBar)
        // The feed runs under the header, which covers its top as a chat's header covers its messages
        feed.additionalSafeAreaInsets.top = feedTopInset
        feed.additionalSafeAreaInsets.bottom = feedBottomInset
        addChild(feed)
        feed.view.translatesAutoresizingMaskIntoConstraints = false
        // The feed runs under the root's tabs too, which the feed's header backdrop fades it under
        view.insertSubview(feed.view, belowSubview: header)
        let feedTrailingConstraint = feed.view.trailingAnchor.constraint(
            equalTo: discussionColumn?.view.leadingAnchor ?? view.trailingAnchor
        )
        self.feedTrailingConstraint = feedTrailingConstraint
        NSLayoutConstraint.activate([
            feed.view.topAnchor.constraint(equalTo: view.topAnchor),
            feed.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            feedTrailingConstraint,
            feed.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        feed.didMove(toParent: self)
        connectDiscussionColumn(of: feed)
        feed.setHeaderBackgroundColor(getBackgroundColor(for: tabTransitionProgress))
        self.feed = feed
        updateFeedChromeTravel()
        updateFeedToolbarInset()
        connectScrollButton(of: feed)
    }

    private func uninstallFeed() {
        expandChrome()
        guard let feed else { return }
        feed.willMove(toParent: nil)
        feed.view.removeFromSuperview()
        feed.removeFromParent()
        self.feed = nil
    }

    private func openNewVisitIfAwayLong() {
        guard let leftAt else { return }
        self.leftAt = nil
        guard getCurrentDate().timeIntervalSince(leftAt) >= Self.newVisitAwayInterval else { return }
        installFeed(requestedDigestId: nil)
    }

    /// The tab, or the screen that holds it, is its navigation's top screen, as when another tab takes its place rather
    /// than a chat pushed over it
    private var isAtNavigationTop: Bool {
        guard let top = navigationController?.topViewController else { return true }
        return sequence(first: self as UIViewController, next: \.parent).contains { $0 === top }
    }

    /// The chats load each time the tab shows, so a discussion the user wrote in elsewhere opens with its messages
    private func refreshThreads() {
        guard threadsTask == nil else { return }
        threadsTask = Task { [weak self] in
            await self?.threads.refresh()
            self?.threadsTask = nil
        }
    }

    private func setChromeProgress(_ progress: CGFloat, isSettling: Bool) {
        let progress = onChromeProgressChange?(progress, isSettling) ?? 0
        guard progress != chromeProgress else { return }
        chromeProgress = progress
        let lift = collapsedHeaderLift * progress
        let changes = {
            self.header.transform = CGAffineTransform(translationX: 0, y: -lift)
            self.feed?.setHeaderLift(lift)
        }
        guard isSettling, view.window != nil, !UIAccessibility.isReduceMotionEnabled else {
            changes()
            return
        }
        GlassMotion.transition.animate(animations: changes)
    }

    /// The posts scroll as far as the header rises while the tabs go, so the header moves with them
    private func updateFeedChromeTravel() {
        guard collapsedHeaderLift > 0 else { return }
        feed?.chromeTravel = collapsedHeaderLift
    }

    /// The feed opens its discussions in the column beside it while the tab has room for one, and pushes them otherwise
    private func connectDiscussionColumn(of feed: AgentNewsFeedVC) {
        feed.showDiscussionBeside = hasRoomForDiscussionColumn ? { [weak self] in self?.showDiscussion($0) } : nil
    }

    /// The tab has room for a discussion beside its feed as its navigation's root on a wide screen, as an iPad's split
    /// view column. A column the tab loses the room for gives its discussion to the navigation, over the feed.
    private func updateDiscussionColumnRoom() {
        let hasRoom = navigationController?.viewControllers.first === self && !isPresentationModal
            && traitCollection.horizontalSizeClass == .regular
            && shownWidth >= Self.discussionColumnMinScreenWidth
        if hasRoom != hasRoomForDiscussionColumn {
            hasRoomForDiscussionColumn = hasRoom
            if let feed { connectDiscussionColumn(of: feed) }
            if !hasRoom, discussionColumnWidth > 0 {
                // Out of the layout pass that found the room gone
                DispatchQueue.main.async { [weak self] in self?.moveDiscussionOverFeed() }
            }
        }
        guard hasRoom else { return }
        setDiscussionColumnWidth(
            AgentNewsDiscussionColumn.getWidth(forScreenWidth: shownWidth, share: discussionColumnShare)
        )
    }

    /// Resizes the open column to the width the user's drag of its edge proposes, as far as the column and the feed
    /// keep their room, and keeps its share of the tab for later
    func resizeDiscussionColumn(toProposedWidth proposedWidth: CGFloat) {
        guard discussionColumnWidth > 0 else { return }
        let screenWidth = shownWidth
        let columnWidth = AgentNewsDiscussionColumn.getWidth(forScreenWidth: screenWidth, proposed: proposedWidth)
        discussionColumnShare = columnWidth / screenWidth
        setDiscussionColumnWidth(columnWidth)
    }

    @objc private func handleDiscussionColumnResizePan(_ pan: UIPanGestureRecognizer) {
        switch pan.state {
        case .began:
            discussionColumnResizeStartWidth = discussionColumnWidth
        case .changed:
            // The column stands at the trailing side, which a right-to-left layout puts on the left
            let isRightToLeft = view.effectiveUserInterfaceLayoutDirection == .rightToLeft
            let translation = pan.translation(in: view).x
            resizeDiscussionColumn(
                toProposedWidth: discussionColumnResizeStartWidth + (isRightToLeft ? translation : -translation)
            )
        default:
            break
        }
    }

    /// The open column takes its new width at once, as the feed beside it
    private func setDiscussionColumnWidth(_ columnWidth: CGFloat) {
        guard let width = discussionColumnWidthConstraint, discussionColumnWidth > 0, width.constant != columnWidth
        else { return }
        width.constant = columnWidth
        discussionColumnWidth = columnWidth
        onDiscussionColumnWidthChange?(columnWidth)
    }

    /// The tab's width that shows: a split view's sidebar stands over its leading side, which the safe area leaves out
    private var shownWidth: CGFloat {
        view.bounds.inset(by: view.safeAreaInsets).width
    }

    private func installDiscussionColumn() -> AgentNewsDiscussionColumn {
        let column = AgentNewsDiscussionColumn()
        addChild(column)
        column.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(column.view)
        let width = AgentNewsDiscussionColumn.getWidth(forScreenWidth: shownWidth, share: discussionColumnShare)
        // Off the trailing edge until it opens
        let trailing = column.view.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: width)
        let widthConstraint = column.view.widthAnchor.constraint(equalToConstant: width)
        let handle = discussionColumnResizeHandle
        view.addSubview(handle)
        NSLayoutConstraint.activate([
            column.view.topAnchor.constraint(equalTo: view.topAnchor),
            column.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            trailing,
            widthConstraint,
            handle.topAnchor.constraint(equalTo: column.view.topAnchor),
            handle.bottomAnchor.constraint(equalTo: column.view.bottomAnchor),
            handle.centerXAnchor.constraint(equalTo: column.view.leadingAnchor),
            handle.widthAnchor.constraint(equalToConstant: Self.discussionColumnResizeHandleWidth),
        ])
        column.didMove(toParent: self)
        discussionColumn = column
        updateTopInset()
        discussionColumnTrailingConstraint = trailing
        discussionColumnWidthConstraint = widthConstraint
        bindFeedTrailing(toColumn: column.view)
        return column
    }

    /// The column slides in from the trailing edge as the feed narrows beside it, or slides out as the feed widens
    /// back, without a bounce that would swing the feed's width
    private func setDiscussionColumnOpen(_ isOpen: Bool, animated: Bool, completion: (() -> Void)? = nil) {
        guard let column = discussionColumn, let trailing = discussionColumnTrailingConstraint,
              let width = discussionColumnWidthConstraint else { return }
        trailing.constant = isOpen ? 0 : width.constant
        discussionColumnWidth = isOpen ? width.constant : 0
        let changes = {
            self.onDiscussionColumnWidthChange?(self.discussionColumnWidth)
            self.view.layoutIfNeeded()
        }
        let finish = { [weak self] in
            if let self, !isOpen, discussionColumn === column {
                removeDiscussionColumn()
            }
            completion?()
        }
        guard animated, !UIAccessibility.isReduceMotionEnabled else {
            changes()
            finish()
            return
        }
        GlassMotion.materialize.animate(animations: changes) { _ in finish() }
    }

    private func removeDiscussionColumn() {
        guard let column = discussionColumn else { return }
        bindFeedTrailing(toColumn: nil)
        discussionColumnResizeHandle.removeFromSuperview()
        column.willMove(toParent: nil)
        column.view.removeFromSuperview()
        column.removeFromParent()
        discussionColumn = nil
        discussionColumnTrailingConstraint = nil
        discussionColumnWidthConstraint = nil
        if discussionColumnWidth != 0 {
            discussionColumnWidth = 0
            onDiscussionColumnWidthChange?(0)
        }
    }

    /// The feed and its header end where the discussion's column begins, or at the tab's own end without one
    private func bindFeedTrailing(toColumn column: UIView?) {
        feedTrailingConstraint?.isActive = false
        feedColumnTrailingConstraint.isActive = false
        if let feed {
            feedTrailingConstraint = feed.view.trailingAnchor.constraint(
                equalTo: column?.leadingAnchor ?? view.trailingAnchor
            )
            feedTrailingConstraint?.isActive = true
        }
        feedColumnTrailingConstraint = feedColumn.trailingAnchor.constraint(
            equalTo: column?.leadingAnchor ?? view.safeAreaLayoutGuide.trailingAnchor
        )
        feedColumnTrailingConstraint.isActive = true
    }

    /// Without room for the column, its discussion goes over the feed, as on a narrow screen, where Back returns to
    /// the feed
    private func moveDiscussionOverFeed() {
        guard !hasRoomForDiscussionColumn, let navigationController else { return }
        let chats = takeDiscussionViewControllersForLayoutChange()
        guard !chats.isEmpty else { return }
        navigationController.setViewControllers(navigationController.viewControllers + chats, animated: false)
    }

    /// The feed starts under the header: right under it while it stands under the bar, so under the bar itself once
    /// the header collapses, and under the bar's place while it stands on the bar's line, which stays the same whether
    /// the header shows its row or not
    private var feedTopInset: CGFloat {
        guard let headerLineTop else { return header.currentHeight }
        return headerLineTop + AgentNewsHeaderView.height / 2
    }

    /// The feed's top follows the header as it collapses or opens, and moves with it on the screen. Posts resting at
    /// their newest stay there, under the header, rather than keep their place.
    private func updateTopInsetForHeaderCollapse() {
        guard isViewLoaded else { return }
        let changes = {
            if let feed = self.feed {
                feed.keepingNewest { self.updateTopInset() }
            } else {
                self.updateTopInset()
            }
        }
        guard view.window != nil, UIView.areAnimationsEnabled, !UIAccessibility.isReduceMotionEnabled else {
            changes()
            return
        }
        view.layoutIfNeeded()
        UIView.animate(
            withDuration: AgentNewsHeaderView.collapseDuration,
            delay: 0,
            options: [.beginFromCurrentState, .allowUserInteraction]
        ) {
            changes()
            self.view.layoutIfNeeded()
        }
    }

    /// As its navigation's root beside a split view's sidebar, the header takes the place of the bar, empty there, on
    /// the line the bar's items stand on, as the sidebar's button and the bar of the chat beside the feed do. An empty
    /// bar lets the touches through to the header. A root whose bar is hidden, as beside a vertical bar, has its header
    /// on that line too, as a chat's header over it is. With the sidebar hidden the bar holds UIKit's button that shows
    /// it, and the header stands under the bar. The safe area never reaches above the window's own, nor a child's above
    /// its parent's, so the tab's reaches the window's, the header moves by its constraint and the chat's column only
    /// moves down.
    private func updateTopInset() {
        // Off the screen, as under a discussion pushed over the host, the header keeps the host's line
        if getHeaderLineInWindow != nil, view.window == nil { return }
        var topInset: CGFloat = 0
        var headerLineTop: CGFloat?
        var columnTopInset: CGFloat = 0
        if let window = view.window, let lineInWindow = getHeaderLineInWindow?() {
            let safeTop = view.safeAreaInsets.top - additionalSafeAreaInsets.top
            let line = view.convert(CGPoint(x: 0, y: lineInWindow), from: window).y
            headerLineTop = line - safeTop
            columnTopInset = getDiscussionColumnTopInset(lineY: line, safeTop: safeTop)
        } else if let navigationController, navigationController.viewControllers.first === self, !isPresentationModal,
           navigationController.isNavigationBarHidden || isSidebarBeside, let lineOffset = getBarLineOffset() {
            let bar = navigationController.navigationBar
            // A hidden bar, as beside a vertical bar, leaves the top to the header, which stands where its items would
            topInset = navigationController.isNavigationBarHidden ? 0 : -bar.bounds.height
            let safeTop = view.safeAreaInsets.top - additionalSafeAreaInsets.top + topInset
            let line = safeTop + lineOffset
            headerLineTop = line - safeTop
            columnTopInset = getDiscussionColumnTopInset(lineY: line, safeTop: safeTop)
        }
        self.headerLineTop = headerLineTop
        // A collapsed header keeps its row's top, so the row doesn't slide as it fades
        let headerTop = headerLineTop.map { $0 - AgentNewsHeaderView.height / 2 } ?? 0
        if additionalSafeAreaInsets.top != topInset {
            additionalSafeAreaInsets.top = topInset
        }
        if headerTopConstraint.constant != headerTop {
            headerTopConstraint.constant = headerTop
        }
        let feedTop = feedTopInset
        if let feed, feed.additionalSafeAreaInsets.top != feedTop {
            feed.additionalSafeAreaInsets.top = feedTop
        }
        if let discussionColumn, discussionColumn.additionalSafeAreaInsets.top != columnTopInset {
            discussionColumn.additionalSafeAreaInsets.top = columnTopInset
        }
    }

    /// The split view's sidebar shows beside the tab, so the tab's bar holds no button
    private var isSidebarBeside: Bool {
        guard let split = splitViewController else { return false }
        return !split.isCollapsed && split.displayMode != .secondaryOnly
    }

    /// The line of the empty bar's items, from its top: found again whenever the bar's height changes, by an item the
    /// bar holds while it lays out
    private func getBarLineOffset() -> CGFloat? {
        guard let bar = navigationController?.navigationBar else { return nil }
        if let barLine, barLine.barHeight == bar.bounds.height { return barLine.offset }
        let items = navigationItem.leftBarButtonItems
        navigationItem.leftBarButtonItems = [barLineProbeItem]
        bar.setNeedsLayout()
        bar.layoutIfNeeded()
        if barLineProbe.window != nil {
            barLine = (bar.convert(barLineProbe.bounds, from: barLineProbe).midY, bar.bounds.height)
        } else if !isBarLineRetryScheduled {
            // A bar not in the window yet is looked at once more on the next turn of the run loop
            isBarLineRetryScheduled = true
            DispatchQueue.main.async { [weak self] in
                self?.isBarLineRetryScheduled = false
                self?.view.setNeedsLayout()
            }
        }
        navigationItem.leftBarButtonItems = items
        return barLine?.offset
    }

    /// Moves the chat beside the feed down until its close button stands on the line, as far as the line is below the
    /// tab's safe area's top. The button stands as far under the column's safe area's top as the chat's bar puts it.
    private func getDiscussionColumnTopInset(lineY: CGFloat, safeTop: CGFloat) -> CGFloat {
        guard let discussionColumn, let closeButton = discussionColumn.closeButtonView, closeButton.window != nil else {
            return discussionColumn?.additionalSafeAreaInsets.top ?? 0
        }
        let closeY = view.convert(closeButton.bounds, from: closeButton).midY
        let columnSafeTop = discussionColumn.view.frame.minY + discussionColumn.view.safeAreaInsets.top
        return max(0, lineY - (closeY - columnSafeTop) - safeTop)
    }

    /// The tab passes the bottom inset a host's toolbar gives it on to the feed, by the change the host made, so the
    /// host's own bookkeeping of the inset holds
    private func forwardBottomInsetToFeed() {
        let change = additionalSafeAreaInsets.bottom
        guard change != 0 else { return }
        additionalSafeAreaInsets.bottom = 0
        feedBottomInset += change
        feed?.additionalSafeAreaInsets.bottom = feedBottomInset
    }

    private func updateFeedToolbarInset() {
        guard let feed, let window = view.window, let toolbarTop = getToolbarTopInWindow?() else {
            feed?.setFieldBottomInset(nil)
            return
        }
        let top = view.convert(CGPoint(x: 0, y: toolbarTop), from: window).y
        feed.setFieldBottomInset(max(0, view.bounds.maxY - top))
    }
}
