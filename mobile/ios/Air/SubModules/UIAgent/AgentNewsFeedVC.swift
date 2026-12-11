import ContextMenuKit
import Perception
import UIKit
import UIComponents
import WalletContext
import WalletCore

@MainActor
public final class AgentNewsFeedVC: WViewController, WalletCoreData.EventsObserver {
    /// Telegram's stuck date header (`ListView.updateHeaderItemsFlashing`, `ChatMessageDateHeaderNodeImpl`): it shows
    /// while the list is dragged or decelerates from a drag and for 0.3 s after, fading in over 0.3 s and out over
    /// 0.4 s, and stays while it stands less than half a header from its own place
    private enum StickyDayMetrics {
        static let holdDuration: TimeInterval = 0.3
        static let fadeInDuration: TimeInterval = 0.3
        static let fadeOutDuration: TimeInterval = 0.4
        static let hidingDistanceFactor: CGFloat = 0.5
        static let headerHeight = AgentDateCapsuleView.height + 2 * AgentDateCapsuleView.verticalSpacing
        /// How far under the header the capsule stands stuck
        static let restingSpacing = AgentNewsPinnedDigestBar.bottomSpacing + AgentDateCapsuleView.verticalSpacing
    }

    /// Older news load as the user scrolls down with at most this many rows, day lines and the "caught up" line among
    /// them, between the last row on screen and the feed's oldest, as Android's `AGENT_HISTORY_LOAD_THRESHOLD` counts
    /// them
    static let loadOlderRowThreshold = 5
    /// How long newer posts wait for their pictures before they slide in without them
    static let newerPicturesTimeout: TimeInterval = 2

    /// Where a view's rows stood as the feed switched away from it: at the newest, or at a post
    private enum ViewPosition {
        case newest
        case at(AgentListAnchor<ItemID>)
    }

    enum ItemID: Hashable {
        case day(Date)
        case unread
        case news(Int)
        case digest(String)
        /// The chat's failure line with Retry, after the news shown when the feed failed to refresh
        case failure

        var isPost: Bool {
            switch self {
            case .news, .digest:
                return true
            case .day, .unread, .failure:
                return false
            }
        }
    }

    /// What the feed needs once a snapshot is in the list to measure its rows, place the bar and keep or open its
    /// position
    private struct AppliedSnapshot {
        let reconfiguredIds: [ItemID]
        let isRevealingFromSkeleton: Bool
        let shouldStickToBottom: Bool
        /// Newer posts come in above the feed's top, kept out of sight until the feed slides down to them
        let slidesNewerIn: Bool
        let anchor: AgentListAnchor<ItemID>?
        let isSwitchingView: Bool
        let view: ApiAgentV2NewsFeedView
    }

    private let model: AgentNewsFeedModel
    private let preloader: AgentPreloader
    private let openInBrowser: (URL) -> Void
    private let openExternalUrl: (URL) -> Void
    private let showLinkError: (DisplayError) -> Void
    private let makeNewsChatViewController: (ApiAgentV2NewsFeedItem, String, @escaping (ApiAgentV2ThreadSummary) -> Void) -> UIViewController
    /// The discussion of a news item the feed hasn't loaded, from a digest's headline
    private let loadNewsChatViewController: (Int) async throws -> UIViewController
    /// The discussion of the feed's digest, whose thread comes with its first message, with the feed's view the card
    /// was in
    private let makeDigestChatViewController: (
        ApiAgentV2NewsFeedDigest, ApiAgentV2NewsFeedView, @escaping (ApiAgentV2ThreadSummary) -> Void
    ) -> UIViewController
    /// The chat's column: as wide as the screen up to the content's maximum width, centred
    private let contentLayoutGuide = UILayoutGuide()
    /// The top of the tab's toolbar, or where a chat's field rests above the bottom edge without one. The feed has no
    /// field, so what a chat keeps above its field the feed keeps above this line: the latest news. The scroll button
    /// stands above it when the feed has no host toolbar.
    private let fieldLineGuide = UILayoutGuide()
    private lazy var fieldLineConstraint = fieldLineGuide.topAnchor.constraint(equalTo: view.bottomAnchor)
    /// How far above the feed's bottom the tab's toolbar starts, once the tab has measured it
    private var toolbarBottomInset: CGFloat?
    private var navigationBarBackground: UIView?
    /// Stands in for the feed until its first page loads
    private let skeletonView = AgentMessagesSkeletonView(style: .newsPosts)
    /// The card whose picture flies into a new discussion, hidden until the feed is off screen
    private weak var flightSourceCell: (any AgentNewsFlightSource)?
    /// Starts where the stuck day capsule has gone under the header's switch or the pinned digests' bar, and fades the
    /// capsule out on its way there as the next day's capsule pushes it up, as a Telegram date goes under the header
    private let stickyDayContainer = UIView()
    private let stickyDayMask = CAGradientLayer()
    /// The capsule of the day at the feed's top, stuck under the header while that day's news scroll under it
    let stickyDayCapsule = AgentDateCapsuleView(isBlurred: true)
    private lazy var stickyDayTopConstraint = stickyDayCapsule.topAnchor.constraint(equalTo: stickyDayContainer.topAnchor)
    private lazy var stickyDayContainerTopConstraint = stickyDayContainer.topAnchor.constraint(
        equalTo: view.safeAreaLayoutGuide.topAnchor
    )
    /// The day whose capsule stands stuck under the header, which its own row in the list leaves to it while the capsule
    /// shows
    private var stuckDay: Date?
    private var isStuckDayCapsuleShown = false
    /// How far the stuck capsule stands from its own place in the list, in date headers, as Telegram measures it
    private var stuckDayDistanceFactor: CGFloat = 0
    /// The feed's days in the rows' order: oldest first in the chat's order, newest first in the posts'
    private var days: [Date] = []
    /// The posts a day's line or the "New" divider follows, which leave their hairline to it
    private var dividerFollowedIds: Set<ItemID> = []
    /// The posts that came since the user last read the feed, which show the unread dot
    private var unreadRowIds: Set<ItemID> = []
    /// The long posts the user expanded, which show whole
    private var expandedEventIds: Set<Int> = []
    private var isDraggingList = false
    private var isDeceleratingAfterDrag = false
    /// The list's offset at its last scroll, which tells which way it moves
    private var lastContentOffsetY: CGFloat = 0
    /// The posts hide the host's tabs as the user's finger scrolls down to older news and show them as it scrolls back
    /// up, the tabs following the finger; `progress` is how far they have gone, 1 for hidden. As the finger lets go,
    /// or the list reaches the newest, they settle, which the host animates.
    var onChromeProgressChange: ((_ progress: CGFloat, _ isSettling: Bool) -> Void)?
    private(set) var chromeProgress: CGFloat = 0
    /// How far the posts scroll while the tabs go all the way
    var chromeTravel: CGFloat = 56
    /// A fling at least this fast settles the chrome the fling's way, in points per millisecond
    private static let chromeFlingVelocity: CGFloat = 0.5
    /// The most of the chrome's way it follows the finger in one scroll; a quicker move goes there on the spring
    private static let chromeStepLimit: CGFloat = 0.25
    /// The sources' menu stands this close to the link's icon it comes out of
    private static let sourcesMenuSpacing: CGFloat = 4
    /// How far the tab's header has risen into the place of the host's hidden tabs
    private var headerLift: CGFloat = 0
    /// Keeps the stuck capsule shown a moment after the list stops
    private var stickyDayHold: DispatchWorkItem?
    /// Rows that take their own heights as they come into view move the capsules in the list without a scroll
    private var contentSizeObservation: NSKeyValueObservation?
    /// The digests as Telegram's pinned messages, which the tab lays out in its header
    let pinnedDigestBar = AgentNewsPinnedDigestBar()
    /// The feed has digests for the bar to show, or has none, in the tab's header
    var onPinnedDigestsAvailabilityChange: ((Bool) -> Void)?
    /// The feed switched between all news and the digests alone
    var onViewChange: ((ApiAgentV2NewsFeedView) -> Void)?
    /// Opens a discussion beside the feed, while the host has room for it; without, the feed pushes its discussions
    var showDiscussionBeside: ((UIViewController) -> Void)?
    /// The feed's digests, the oldest first, and the one the bar shows
    private var pinnedDigests: [ApiAgentV2NewsFeedDigest] = []
    private var pinnedDigestIndex: Int?
    /// The bar shows the digest a tap on it or the scroll button chose, until the user scrolls the list
    private var isPinnedDigestHeld = false
    /// The failure with Retry for a feed that has nothing to show, or its message when it loaded without news
    private let loadErrorView = AgentLoadErrorView()
    let scrollToBottomButton = AgentScrollToBottomButton()
    let collectionView = AgentCollectionView(frame: .zero, collectionViewLayout: AgentNewsFeedVC.makeLayout())
    lazy var listScrollAnimator = AgentListScrollAnimator(collectionView: collectionView)
    private var dataSource: UICollectionViewDiffableDataSource<Int, ItemID>!
    private var itemsById: [Int: ApiAgentV2NewsFeedItem] = [:]
    /// The news the rows were last configured with
    private var previousItemsById: [Int: ApiAgentV2NewsFeedItem] = [:]
    private var startedDiscussionIds: Set<Int> = []
    private var digestsById: [String: ApiAgentV2NewsFeedDigest] = [:]
    private var previousDigestsById: [String: ApiAgentV2NewsFeedDigest] = [:]
    private var refreshTask: Task<Void, Never>?
    private var paginationTask: Task<Void, Never>?
    private var hasPerformedInitialScroll = false
    /// The view whose rows the list shows, whose look its digests take
    private var shownView: ApiAgentV2NewsFeedView?
    /// Where the other view's rows stood, kept while the feed is open, so a switch back returns there
    private var viewPositions: [ApiAgentV2NewsFeedView: ViewPosition] = [:]
    private var isApplyingSnapshot = false
    /// A card's height changed while a snapshot was being applied
    private var needsCardMeasure = false
    private var needsSnapshotUpdate = false
    /// The pictures of newer posts load before the posts slide in, so they come with them; each picture is waited for
    /// once
    private var isPreloadingNewerPictures = false
    private var preloadedPictureURLs: Set<URL> = []
    private var isRestoringPosition = false
    private var lastKnownNearBottom = true
    private var isVisible = false
    private var isOpeningDiscussion = false
    private var headlineTask: Task<Void, Never>?
    private var retainedDiscussion: AgentV2Model?

    var currentView: ApiAgentV2NewsFeedView { model.view }

    /// Shows all news or the digests alone, where that view's rows stood when the feed last left it
    func setView(_ view: ApiAgentV2NewsFeedView) {
        guard model.view != view else { return }
        refreshTask?.cancel()
        paginationTask?.cancel()
        paginationTask = nil
        if isViewLoaded { listScrollAnimator.stop() }
        if hasPerformedInitialScroll, !dataSource.snapshot().itemIdentifiers.isEmpty {
            viewPositions[model.view] = isNearBottom() ? .newest : paginationAnchor().map(ViewPosition.at) ?? .newest
        }
        hasPerformedInitialScroll = false
        lastKnownNearBottom = true
        isPinnedDigestHeld = false
        // The tab opens on all news each time, so the choice isn't kept
        model.setView(view, isRemembered: false)
        onViewChange?(view)
        if isVisible { refresh() }
    }

    init(
        model: AgentNewsFeedModel,
        preloader: AgentPreloader = .shared,
        openInBrowser: @escaping (URL) -> Void = { AppActions.openInBrowser($0, title: nil, injectDappConnect: false) },
        openExternalUrl: @escaping (URL) -> Void = { UIApplication.shared.open($0) },
        showLinkError: @escaping (DisplayError) -> Void = { AppActions.showError(error: $0) },
        makeNewsChatViewController: ((ApiAgentV2NewsFeedItem, String, @escaping (ApiAgentV2ThreadSummary) -> Void) -> UIViewController)? = nil,
        loadNewsChatViewController: ((Int) async throws -> UIViewController)? = nil,
        makeDigestChatViewController: (
            (
                ApiAgentV2NewsFeedDigest, ApiAgentV2NewsFeedView, @escaping (ApiAgentV2ThreadSummary) -> Void
            ) -> UIViewController
        )? = nil
    ) {
        self.model = model
        // The discussions open over the feed, as a news card's do, so Back returns to it
        self.loadNewsChatViewController = loadNewsChatViewController ?? {
            try await AgentEntryPoint.makeNewsChatViewController(eventId: $0, client: LiveAgentNewsFeedClient(), preloader: preloader)
        }
        self.makeDigestChatViewController = makeDigestChatViewController ?? {
            AgentVC(
                model: preloader.acquireDigestModel(digest: $0, onThreadCreated: $2),
                feedDigest: AgentV2Model.digestPreview(for: $0),
                feedView: $1
            )
        }
        self.preloader = preloader
        self.openInBrowser = openInBrowser
        self.openExternalUrl = openExternalUrl
        self.showLinkError = showLinkError
        self.makeNewsChatViewController = makeNewsChatViewController ?? {
            AgentEntryPoint.makeNewsChatViewController(item: $0, locale: $1, preloader: preloader, onThreadCreated: $2)
        }
        super.init(nibName: nil, bundle: nil)
        title = lang("News")
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        refreshTask?.cancel()
        paginationTask?.cancel()
        headlineTask?.cancel()
        if let retainedDiscussion {
            Task { @MainActor in retainedDiscussion.releasePresentation() }
        }
    }

    /// The posts one right under another, a hairline between them, in a chat's column on a wide screen, where the list
    /// still scrolls beside the column
    static func makeLayout() -> UICollectionViewCompositionalLayout {
        UICollectionViewCompositionalLayout { _, environment in
            let size = NSCollectionLayoutSize(widthDimension: .fractionalWidth(1), heightDimension: .estimated(180))
            let item = NSCollectionLayoutItem(layoutSize: size)
            let group = NSCollectionLayoutGroup.horizontal(layoutSize: size, subitems: [item])
            let section = NSCollectionLayoutSection(group: group)
            let width = environment.container.effectiveContentSize.width
            let sideInset = max(0, (width - AgentContentLayout.maxContentWidth) / 2)
            section.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: sideInset, bottom: 0, trailing: sideInset)
            return section
        }
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        configureViews()
        configureDataSource()
        contentSizeObservation = collectionView.observe(\.contentSize) { [weak self] _, _ in
            MainActor.assumeIsolated {
                // A snapshot being applied places the capsule once it is in
                guard let self, !self.isApplyingSnapshot else { return }
                self.updateStickyDay()
            }
        }
        model.onChange = { [weak self] in
            guard let self else { return }
            preloader.updateNewsDiscussions(from: model.items)
            updateFeed()
        }
        observeDigestTime()
        WalletCoreData.addImmediately(eventObserver: self)
        for name in [UIApplication.significantTimeChangeNotification, NSLocale.currentLocaleDidChangeNotification, NSNotification.Name.NSSystemTimeZoneDidChange] {
            NotificationCenter.default.addObserver(self, selector: #selector(reconfigureDayLines), name: name, object: nil)
        }
        updateFeed()
    }

    public override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        isVisible = true
        restoreFlightSource()
        refreshDiscussionState()
        refresh()
    }

    /// A new digest time, set in Settings or anywhere else, brings that time's digests; a hidden feed takes them
    /// as it appears again, when it refreshes
    private func observeDigestTime() {
        withPerceptionTracking {
            _ = model.digestSettings.digestHour
            _ = model.digestSettings.digestMinute
        } onChange: { [weak self] in
            DispatchQueue.main.async {
                guard let self else { return }
                if self.isVisible { self.refresh() }
                self.observeDigestTime()
            }
        }
    }

    /// A discussion can start while its post is unchanged, or its thread summary can arrive after the post.
    func refreshDiscussionState() {
        if isVisible { updateFeed() }
    }

    public override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        fieldLineConstraint.constant = -fieldBottomInset
        view.setNeedsLayout()
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // The skeleton's posts start where the first post does, under the header and the newest day's line
        skeletonView.topInset = collectionView.adjustedContentInset.top
            + AgentNewsStreamDayCell.getHeight(compatibleWith: collectionView.traitCollection)
        updateBottomInset()
        updateStickyDayPlace()
        updateStickyDay()
    }

    /// Where the line under the feed stands: at the tab's toolbar's top, which the tab measures, or without a toolbar
    /// where a chat's field rests
    private var fieldBottomInset: CGFloat {
        toolbarBottomInset ?? AgentComposerMetrics.getFieldBottomInset(safeAreaBottom: view.safeAreaInsets.bottom)
    }

    /// Keeps the posts at their newest, under the header, as `change` moves the list's top, if they rest there
    func keepingNewest(_ change: () -> Void) {
        // The user's own scroll goes on from where it is
        let isScrolledByUser = isDraggingList || collectionView.isDecelerating
        let isAtNewest = hasPerformedInitialScroll && !isScrolledByUser && isNearBottom()
        change()
        guard isAtNewest else { return }
        view.layoutIfNeeded()
        collectionView.contentOffset.y = topContentOffsetY
    }

    /// The header's backdrop in the tab's color, which follows the tabs' paging
    func setHeaderBackgroundColor(_ color: UIColor) {
        guard let navigationBarBackground else { return }
        updateCustomNavigationBarBackground(navigationBarBackground, color: color)
    }

    /// Raises the band under the tab's header and the capsule stuck under it by `lift`, as the header rises into the
    /// place of the host's hidden tabs, so neither stands below it. Called inside the header's animation, it moves them
    /// with it.
    func setHeaderLift(_ lift: CGFloat) {
        headerLift = lift
        if let navigationBarBackground {
            setCustomNavigationBarBackgroundExtension(navigationBarBackground, -lift)
        }
        updateStickyDayPlace()
        view.layoutIfNeeded()
        updateStickyDay()
    }

    /// The tab's toolbar starts `inset` above the feed's bottom; nil, without a toolbar under the feed, puts the line
    /// where a chat's field rests.
    func setFieldBottomInset(_ inset: CGFloat?) {
        guard toolbarBottomInset != inset else { return }
        if let inset, let shown = toolbarBottomInset, abs(shown - inset) < 0.5 { return }
        toolbarBottomInset = inset
        fieldLineConstraint.constant = -fieldBottomInset
        view.setNeedsLayout()
    }

    /// The latest news ends as far above the line as a chat's latest message ends above its field. The space is the
    /// list's inset, as a chat's under its latest message, so a scroll to the latest news rests where the list ends.
    private func updateBottomInset() {
        let target = fieldBottomInset + AgentVCLayout.bottomMessageSpacing
        let baseline = collectionView.adjustedContentInset.bottom - collectionView.contentInset.bottom
        let inset = max(0, target - baseline)
        guard abs(collectionView.contentInset.bottom - inset) > 0.5 else { return }
        let wasNearBottom = hasPerformedInitialScroll && lastKnownNearBottom
        collectionView.contentInset.bottom = inset
        collectionView.verticalScrollIndicatorInsets.bottom = target - baseline
        if wasNearBottom {
            revealLastItemSettlingRowHeights()
        }
    }

    public override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        performInitialScrollIfNeeded()
    }

    public override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        isVisible = false
        model.cancelPrefetch()
        refreshTask?.cancel()
        refreshTask = nil
        paginationTask?.cancel()
        paginationTask = nil
        headlineTask?.cancel()
        headlineTask = nil
    }

    public override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        isOpeningDiscussion = false
    }

    public override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        restoreFlightSource()
    }

    public func walletCore(event: WalletCoreData.Event) {
        switch event {
        case .agentThreadDeleted(let threadId):
            if retainedDiscussion?.threadId == threadId {
                releaseDiscussion()
            }
            model.removeDiscussion(threadId: threadId)
        case .accountsReset:
            releaseDiscussion()
        case .applicationWillEnterForeground where isVisible:
            refresh()
        default:
            break
        }
    }

    /// A tap on the current tab goes to the latest news, as in a chat
    public override func scrollToTop(animated: Bool) {
        model.finishRequestedDigestSearch()
        scrollToLatest(animated: animated)
    }



    private func configureViews() {
        // The tab's background shows through the feed, following the tabs' paging as the header does
        view.backgroundColor = .clear
        view.addLayoutGuide(contentLayoutGuide)

        collectionView.translatesAutoresizingMaskIntoConstraints = false
        view.addLayoutGuide(fieldLineGuide)
        fieldLineConstraint.constant = -fieldBottomInset
        // A card's discussion button lights up the moment it is touched, as Telegram's comments button does
        collectionView.delaysContentTouches = false
        // Clear, so the skeleton fades under the posts
        collectionView.backgroundColor = .clear
        collectionView.alwaysBounceVertical = true
        collectionView.showsVerticalScrollIndicator = false
        collectionView.delegate = self
        collectionView.accessibilityIdentifier = "AgentNewsFeed"
        view.addSubview(collectionView)
        skeletonView.translatesAutoresizingMaskIntoConstraints = false
        skeletonView.isHidden = !model.entries.isEmpty
        view.insertSubview(skeletonView, belowSubview: collectionView)
        if #available(iOS 26.0, *) {
            collectionView.bottomEdgeEffect.isHidden = true
        }
        // The edge effect under the tab's header and the root's tabs
        navigationBarBackground = AgentChatNavigation.installHeaderBackground(in: self, scrollView: collectionView)
        // Above the header's backdrop, whose fade would dim the stuck capsule, and below the navigation bar's buttons
        stickyDayContainer.translatesAutoresizingMaskIntoConstraints = false
        stickyDayContainer.isUserInteractionEnabled = false
        stickyDayContainer.clipsToBounds = true
        stickyDayContainer.accessibilityElementsHidden = true
        stickyDayMask.colors = [UIColor.clear.cgColor, UIColor.black.cgColor]
        stickyDayContainer.layer.mask = stickyDayMask
        stickyDayCapsule.alpha = 0
        stickyDayContainer.addSubview(stickyDayCapsule)
        view.insertSubview(stickyDayContainer, aboveSubview: navigationBarBackground ?? collectionView)
        scrollToBottomButton.translatesAutoresizingMaskIntoConstraints = false
        scrollToBottomButton.isPointingUp = true
        scrollToBottomButton.accessibilityIdentifier = "AgentNewsScrollToBottom"
        scrollToBottomButton.addTarget(self, action: #selector(scrollToBottomButtonPressed), for: .touchUpInside)
        view.addSubview(scrollToBottomButton)
        let contentWidth = contentLayoutGuide.widthAnchor.constraint(equalTo: view.safeAreaLayoutGuide.widthAnchor)
        contentWidth.priority = UILayoutPriority(999)

        loadErrorView.onRetry = { [weak self] in self?.refresh() }
        loadErrorView.install(in: view, column: contentLayoutGuide, centerY: collectionView.centerYAnchor)

        pinnedDigestBar.isHidden = true
        pinnedDigestBar.onTap = { [weak self] in self?.goToPinnedDigest() }

        NSLayoutConstraint.activate([
            skeletonView.topAnchor.constraint(equalTo: view.topAnchor),
            skeletonView.bottomAnchor.constraint(equalTo: fieldLineGuide.topAnchor),
            fieldLineConstraint,
            fieldLineGuide.heightAnchor.constraint(equalToConstant: 0),
            fieldLineGuide.leadingAnchor.constraint(equalTo: contentLayoutGuide.leadingAnchor),
            fieldLineGuide.trailingAnchor.constraint(equalTo: contentLayoutGuide.trailingAnchor),
            skeletonView.leadingAnchor.constraint(equalTo: contentLayoutGuide.leadingAnchor),
            skeletonView.trailingAnchor.constraint(equalTo: contentLayoutGuide.trailingAnchor),
            contentLayoutGuide.topAnchor.constraint(equalTo: view.topAnchor),
            contentLayoutGuide.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            contentLayoutGuide.centerXAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerXAnchor),
            contentLayoutGuide.leadingAnchor.constraint(greaterThanOrEqualTo: view.safeAreaLayoutGuide.leadingAnchor),
            contentLayoutGuide.trailingAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.trailingAnchor),
            contentLayoutGuide.widthAnchor.constraint(lessThanOrEqualToConstant: AgentContentLayout.maxContentWidth),
            contentWidth,
            // The list is as wide as a chat's, so it scrolls beside the column too, as on an iPad
            collectionView.topAnchor.constraint(equalTo: view.topAnchor),
            collectionView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            collectionView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            collectionView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            // In the toolbar's row, at its trailing end across from its search circle
            scrollToBottomButton.trailingAnchor.constraint(
                equalTo: contentLayoutGuide.trailingAnchor,
                constant: -AgentComposerMetrics.threadHorizontalInset
            ),
            scrollToBottomButton.bottomAnchor.constraint(equalTo: fieldLineGuide.topAnchor),
            scrollToBottomButton.widthAnchor.constraint(equalToConstant: AgentScrollToBottomButton.size),
            scrollToBottomButton.heightAnchor.constraint(equalToConstant: AgentScrollToBottomButton.size),
            // The list's area under the header's switch, where a stuck capsule shows
            stickyDayContainerTopConstraint,
            stickyDayContainer.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            stickyDayContainer.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            stickyDayContainer.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            stickyDayTopConstraint,
            // Centred in the column, as the capsules in the list are
            stickyDayCapsule.centerXAnchor.constraint(equalTo: contentLayoutGuide.centerXAnchor),
            stickyDayCapsule.leadingAnchor.constraint(
                greaterThanOrEqualTo: contentLayoutGuide.leadingAnchor,
                constant: AgentDateCapsuleView.minimumColumnInset
            ),
        ])
    }

    private func configureDataSource() {
        let failureRegistration = UICollectionView.CellRegistration<AgentSystemMessageCell, ItemID> { [weak self] cell, _, _ in
            guard let self else { return }
            let line = self.makeFailureLine()
            cell.configure(with: line) { [weak self] _ in self?.refresh() }
            cell.contextMenuConfigurationProvider = { [weak self, weak cell] in
                guard let self, let text = cell?.contextMenuCopyText else { return nil }
                return self.makeLineMenu(for: line, copyText: text)
            }
        }
        typealias StreamNewsRegistration = UICollectionView.CellRegistration<AgentNewsStreamCell, Int>
        typealias StreamDigestRegistration = UICollectionView.CellRegistration<AgentNewsStreamCell, String>
        let streamNewsRegistration = StreamNewsRegistration { [weak self] cell, _, id in
            guard let self, let item = self.itemsById[id], let locale = self.model.locale else { return }
            cell.configure(with: item, isDiscussionStarted: self.startedDiscussionIds.contains(id))
            cell.setSeparatorHidden(self.dividerFollowedIds.contains(.news(id)))
            cell.setUnread(self.unreadRowIds.contains(.news(id)))
            cell.setExpanded(self.expandedEventIds.contains(id))
            cell.expandAction = { [weak self, weak cell] in
                self?.expandedEventIds.insert(id)
                cell?.setExpanded(true)
                self?.updateCardLayout()
            }
            cell.contextMenuConfigurationProvider = { [weak self, weak cell] in
                self?.makeContextMenu(for: item, locale: locale, sourceView: cell)
            }
            cell.sourcesMenuConfigurationProvider = { [weak self] in self?.makeSourcesMenu(for: item) }
            cell.onPreferredHeightChanged = { [weak self] in self?.updateCardLayout() }
            cell.onPictureTap = { [weak self] _ in self?.openPicture(eventId: id) }
            cell.discussionAction = { [weak self] in self?.openDiscussion(eventId: id, locale: locale) }
            cell.shareAction = { [weak self] sourceView in
                let content = AgentNewsFeedContent.make(for: item)
                guard let items = content.makeShareItems(locale: locale) else { return }
                self?.share(items, sourceView: sourceView)
            }
        }
        let streamDigestRegistration = StreamDigestRegistration { [weak self] cell, _, id in
            guard let self, let digest = self.digestsById[id] else { return }
            cell.configure(with: digest, isInDigestsView: self.model.view == .digests)
            cell.setSeparatorHidden(self.dividerFollowedIds.contains(.digest(id)))
            cell.setUnread(self.unreadRowIds.contains(.digest(id)))
            cell.contextMenuConfigurationProvider = { [weak self] in
                self?.makeDigestContextMenu(for: digest)
            }
            cell.onPreferredHeightChanged = { [weak self] in self?.updateCardLayout() }
            cell.headlineAction = { [weak self] eventId in self?.openHeadline(eventId: eventId) }
            cell.discussionAction = { [weak self] in self?.openDigestDiscussion(id: id) }
        }
        // The newest day's line over the first post goes without the hairline, as no post stands above it
        let streamDayRegistration = UICollectionView.CellRegistration<AgentNewsStreamDayCell, Date> {
            [weak self] cell, _, day in
            cell.configure(title: AgentThreadDateFormatting.formatDay(for: day), isLineHidden: day == self?.days.first)
            cell.setTitleHidden(day == self?.stuckDay && self?.isStuckDayCapsuleShown == true)
            cell.accessibilityIdentifier = "AgentNewsDate"
        }
        // Under the posts that came since the user last read the feed, which are above it, newest first
        typealias StreamCaughtUpRegistration = UICollectionView.CellRegistration<AgentNewsStreamDayCell, ItemID>
        let streamCaughtUpRegistration = StreamCaughtUpRegistration { cell, _, _ in
            cell.configure(title: lang("$agent_news_all_caught_up"))
            cell.accessibilityIdentifier = "AgentNewsUnreadDivider"
        }
        dataSource = UICollectionViewDiffableDataSource(collectionView: collectionView) { collection, indexPath, id in
            switch id {
            case .news(let eventId):
                collection.dequeueConfiguredReusableCell(using: streamNewsRegistration, for: indexPath, item: eventId)
            case .digest(let id):
                collection.dequeueConfiguredReusableCell(using: streamDigestRegistration, for: indexPath, item: id)
            case .day(let day):
                collection.dequeueConfiguredReusableCell(using: streamDayRegistration, for: indexPath, item: day)
            case .unread:
                collection.dequeueConfiguredReusableCell(using: streamCaughtUpRegistration, for: indexPath, item: id)
            case .failure:
                collection.dequeueConfiguredReusableCell(using: failureRegistration, for: indexPath, item: id)
            }
        }
    }

    /// The failure as a chat shows it, with Retry as a link after the text
    private func makeFailureLine() -> AgentMessage {
        AgentMessage(
            role: .assistant,
            text: model.error.map(Self.errorText) ?? "",
            isStreaming: false,
            controls: [AgentMessageControl(id: "retry-load", title: lang("Retry"), isEnabled: !model.isLoading)],
            renderingPolicy: .agentV2Safe,
            systemStyle: .failure
        )
    }

    /// A chat's menu of the failure line: Copy, centred under the line
    private func makeLineMenu(for line: AgentMessage, copyText: String) -> ContextMenuConfiguration? {
        let items = AgentMessageMenuItems.makeItems(
            for: line,
            copyText: copyText,
            canEdit: false,
            canRegenerate: false,
            canReportProblem: false,
            edit: {},
            regenerate: {},
            reportProblem: {}
        )
        guard !items.isEmpty else { return nil }
        return AgentMessageMenu.makeConfiguration(
            items: items,
            date: line.timestamp,
            isOutgoing: false,
            isCentered: true,
            contentAreaInWindow: getVisibleCardsRectInWindow()
        )
    }

    /// "Today" turns into "Yesterday" at midnight, and the capsules follow the language, as a chat's date lines do
    @objc private func reconfigureDayLines(_ notification: Notification) {
        // The digests come at the digest time of the device's time zone
        if isVisible, model.view == .digests, notification.name == NSNotification.Name.NSSystemTimeZoneDidChange {
            refresh()
        }
        guard let dataSource else { return }
        var snapshot = dataSource.snapshot()
        let dayIDs = snapshot.itemIdentifiers.filter { id in
            if case .day = id { return true }
            return false
        }
        if let stuckDay {
            stickyDayCapsule.text = AgentThreadDateFormatting.formatDay(for: stuckDay)
        }
        guard !dayIDs.isEmpty else { return }
        snapshot.reconfigureItems(dayIDs)
        dataSource.apply(snapshot, animatingDifferences: false)
    }

    private func refresh() {
        refreshTask?.cancel()
        refreshTask = Task { [weak self] in
            guard let self else { return }
            await model.refresh()
        }
    }

    @objc func scrollToBottomButtonPressed() {
        // A scroll the user asks for is never taken over by the scroll to the requested digest
        model.finishRequestedDigestSearch()
        isPinnedDigestHeld = true
        // The bar shows the digest of the feed's end at once, as Telegram's panel does as its chat goes to its end
        movePinnedDigest(to: getPinnedDigestIndex(lineY: topContentOffsetY + collectionView.adjustedContentInset.top))
        // The tabs come back on their spring as the list sets off for its newest, rather than at once on the frame its
        // scroll jumps near them
        setChromeProgress(0, isSettling: true)
        scrollToLatest(animated: true)
    }

    private func updateFeed() {
        let entries = model.entries
        finishRequestedDigestSearchIfNeeded()
        let isRevealingFromSkeleton = !skeletonView.isHidden && !entries.isEmpty && view.window != nil
            && dataSource.snapshot().numberOfItems == 0 && !UIAccessibility.isReduceMotionEnabled
        // The posts fade in as the skeleton fades out under them
        skeletonView.setVisible(entries.isEmpty && model.error == nil && !model.hasLoaded, animated: view.window != nil)
        // With news to show, a failure is the chat's failure line under them
        if !entries.isEmpty {
            loadErrorView.show(nil)
        } else if let error = model.error {
            loadErrorView.show(Self.errorText(error), isRetrying: model.isLoading)
        } else {
            let emptyKey = model.view == .digests ? "$agent_news_digests_empty" : "$agent_news_empty"
            loadErrorView.showMessage(model.hasLoaded ? lang(emptyKey) : nil)
        }
        let newItemsById = Dictionary(uniqueKeysWithValues: model.items.map { ($0.eventId, $0) })
        let newStartedDiscussionIds = Set(model.items.lazy.filter { self.isDiscussionStarted(for: $0) }.map(\.eventId))
        let newDigestsById = Dictionary(uniqueKeysWithValues: model.digests.map { ($0.id, $0) })
        var ids: [ItemID] = []
        var previousDay: Date?
        var newDays: [Date] = []
        var newUnreadRowIds: Set<ItemID> = []
        var isUnread = false
        for entry in entries {
            let deliveredAt = AgentV2DateParser.date(entry.deliveredAt)
            let day = LocalizationSupport.shared.calendar.startOfDay(for: deliveredAt)
            if previousDay != day {
                ids.append(.day(day))
                newDays.append(day)
                previousDay = day
            }
            // The rows from the "caught up" line on came since the user last read the feed
            switch entry {
            case .news(let item):
                if item.eventId == model.unreadEventId {
                    ids.append(.unread)
                    isUnread = true
                }
                ids.append(.news(item.eventId))
                if isUnread { newUnreadRowIds.insert(.news(item.eventId)) }
            case .digest(let digest):
                if digest.id == model.unreadDigestId {
                    ids.append(.unread)
                    isUnread = true
                }
                ids.append(.digest(digest.id))
                if isUnread { newUnreadRowIds.insert(.digest(digest.id)) }
            }
        }
        if model.error != nil, !entries.isEmpty {
            ids.append(.failure)
        }
        ids = Self.makeNewestFirst(ids)
        newDays.reverse()
        let newDividerFollowedIds = Self.getRowsFollowedByDividers(ids)
        var snapshot = NSDiffableDataSourceSnapshot<Int, ItemID>()
        snapshot.appendSections([0])
        snapshot.appendItems(ids)
        // Only the rows whose news changed are configured again, as a chat reconfigures only the messages that change
        let currentIds = dataSource.snapshot().itemIdentifiers
        let previousIds = Set(currentIds)
        var reconfiguredIds = ids.filter { id in
            guard previousIds.contains(id) else { return false }
            switch id {
            case .news(let eventId):
                return previousItemsById[eventId] != newItemsById[eventId]
                    || startedDiscussionIds.contains(eventId) != newStartedDiscussionIds.contains(eventId)
            case .digest(let id):
                return previousDigestsById[id] != newDigestsById[id] || shownView != model.view
            case .failure:
                return true
            case .day, .unread:
                return false
            }
        }
        // Posts a divider comes to follow, or no longer follows, take or give up their hairline, and posts that become
        // unread or read their dot. The line of the day that stops being the newest takes its hairline back, and that
        // of the day that becomes the newest leaves it, as a view switch can bring an older newest day.
        let newestDayIds = days.first == newDays.first
            ? []
            : [days.first, newDays.first].compactMap { $0 }.map(ItemID.day)
        let dividerChangedIds = ids.filter { id in
            previousIds.contains(id) && !reconfiguredIds.contains(id)
                && (dividerFollowedIds.contains(id) != newDividerFollowedIds.contains(id)
                    || unreadRowIds.contains(id) != newUnreadRowIds.contains(id)
                    || newestDayIds.contains(id))
        }
        reconfiguredIds += dividerChangedIds
        let isSwitchingView = shownView.map { $0 != model.view } ?? false
        guard ids != currentIds || !reconfiguredIds.isEmpty else {
            updatePinnedDigests()
            // A view switch to the same rows applies no snapshot, whose completion would scroll the feed into place
            performInitialScrollIfNeeded()
            return
        }
        guard !isApplyingSnapshot else {
            needsSnapshotUpdate = true
            return
        }
        let anchor = hasPerformedInitialScroll ? paginationAnchor() : nil
        let rowsAbove = Self.getRowsInsertedAbove(currentIds, in: ids)
        // Newer news come in above the rows on screen, which the feed shows when it is at its top. Older pages come in
        // under its oldest rows, away from its top, so the feed keeps to its top while they load, as it does while the
        // refresh's prefetch loads them and the newer posts wait for their pictures. A finger on the list, or the list
        // still moving after it, keeps the posts where they are, a pull past the top included, and newer ones wait
        // above them for the scroll button.
        let isMovedByUser = collectionView.isTracking || collectionView.isDecelerating
        let stickToBottom = hasPerformedInitialScroll && lastKnownNearBottom && !listScrollAnimator.isRunning
            && !isMovedByUser
        // Newer posts that come above the feed's top while it shows its top slide in there with the posts under them,
        // as Telegram's list brings in rows
        let slidesNewerIn = stickToBottom && !isSwitchingView && !isRevealingFromSkeleton && anchor != nil
            && view.window != nil && UIView.areAnimationsEnabled && !UIAccessibility.isReduceMotionEnabled
            && !rowsAbove.isEmpty
        // A retry that brings newer posts takes the failure's line away at once, without waiting for their pictures
        let isFailureCleared = currentIds.contains(.failure) && !ids.contains(.failure)
        if slidesNewerIn, !isFailureCleared,
           waitForNewerPictures(of: rowsAbove, items: newItemsById, digests: newDigestsById) {
            return
        }
        snapshot.reconfigureItems(reconfiguredIds)
        itemsById = newItemsById
        startedDiscussionIds = newStartedDiscussionIds
        digestsById = newDigestsById
        days = newDays
        dividerFollowedIds = newDividerFollowedIds
        unreadRowIds = newUnreadRowIds
        previousItemsById = itemsById
        previousDigestsById = digestsById
        shownView = model.view
        isApplyingSnapshot = true
        let applied = AppliedSnapshot(
            reconfiguredIds: reconfiguredIds,
            isRevealingFromSkeleton: isRevealingFromSkeleton,
            shouldStickToBottom: stickToBottom,
            slidesNewerIn: slidesNewerIn,
            anchor: anchor,
            isSwitchingView: isSwitchingView,
            view: model.view
        )
        // The other view's posts, and posts coming out of the skeleton, open where they open, with the bar, in the same
        // update, so the list never draws them at the previous offset, or at its top, before the snapshot's completion
        if isSwitchingView || isRevealingFromSkeleton {
            dataSource.apply(snapshot, animatingDifferences: false)
            finishApplying(applied)
            return
        }
        dataSource.apply(snapshot, animatingDifferences: false) { [weak self] in
            self?.finishApplying(applied)
        }
        // Newer news are in the list once the snapshot is applied, above the post on screen. The post is kept in place
        // in the same update, so the list never draws them pushing it down before the snapshot's completion. Newer
        // posts sliding in wait there too, out of sight above the feed's top, until the feed slides down to them. A
        // completion that already ran has placed them, and maybe started the slide, so they stay where it left them.
        if hasPerformedInitialScroll, isApplyingSnapshot, !stickToBottom || slidesNewerIn, let anchor {
            restoreAnchor(anchor)
            updateStickyDay()
        }
    }

    /// Starts loading the pictures of the newer posts in `rows` that aren't in memory, and updates the feed once
    /// they have loaded, failed or taken too long. Returns whether the feed waits for them.
    private func waitForNewerPictures(
        of rows: [ItemID],
        items: [Int: ApiAgentV2NewsFeedItem],
        digests: [String: ApiAgentV2NewsFeedDigest]
    ) -> Bool {
        if isPreloadingNewerPictures { return true }
        // A news item's picture, and a digest's headlines' thumbnails
        let urls = rows.flatMap { id -> [URL] in
            switch id {
            case .news(let eventId):
                return [items[eventId]?.imageUrl?.nilIfEmpty.flatMap(URL.init(string:))].compactMap { $0 }
            case .digest(let digestId):
                return digests[digestId]?.top.compactMap { $0.imageUrl?.nilIfEmpty.flatMap(URL.init(string:)) } ?? []
            case .day, .unread, .failure:
                return []
            }
        }.filter { !preloadedPictureURLs.contains($0) && !WImageView.isImageInMemory(url: $0) }
        guard !urls.isEmpty else { return false }
        preloadedPictureURLs.formUnion(urls)
        isPreloadingNewerPictures = true
        WImageView.preloadImages(urls: urls, timeout: Self.newerPicturesTimeout) { [weak self] in
            guard let self else { return }
            isPreloadingNewerPictures = false
            updateFeed()
        }
        return true
    }

    /// The rows `ids` brings above the newest post of `currentIds`, while it still has that post; older rows under it
    /// don't count
    private static func getRowsInsertedAbove(_ currentIds: [ItemID], in ids: [ItemID]) -> [ItemID] {
        guard let firstPostId = currentIds.first(where: \.isPost),
              let index = ids.firstIndex(of: firstPostId) else { return [] }
        let currentIdSet = Set(currentIds)
        return ids[..<index].filter { !currentIdSet.contains($0) }
    }

    /// The posts a day's line or the "caught up" line follows in `ids`
    private static func getRowsFollowedByDividers(_ ids: [ItemID]) -> Set<ItemID> {
        var rows: Set<ItemID> = []
        for (id, next) in zip(ids, ids.dropFirst()) {
            switch next {
            case .day, .unread:
                rows.insert(id)
            case .news, .digest, .failure:
                break
            }
        }
        return rows
    }

    /// The rows newest first, as the feed's posts show them: the newest day first, each day's line over its rows, the
    /// "caught up" line under the news that came after it, and the failure line on top
    private static func makeNewestFirst(_ ids: [ItemID]) -> [ItemID] {
        var rows: [ItemID] = []
        var dayRows: [ItemID] = []
        for id in ids.reversed() {
            switch id {
            case .failure:
                continue
            case .day:
                rows += [id] + dayRows
                dayRows = []
            default:
                dayRows.append(id)
            }
        }
        return (ids.contains(.failure) ? [.failure] : []) + dayRows + rows
    }

    private func finishApplying(_ applied: AppliedSnapshot) {
        collectionView.layoutIfNeeded()
        // Posts configured again in place, and those whose picture gave way meanwhile, are measured again
        if !applied.reconfiguredIds.isEmpty || needsCardMeasure {
            needsCardMeasure = false
            measureRowsAgain()
            collectionView.layoutIfNeeded()
        }
        // The bar comes before the feed opens where it opens, which then lies under it
        updatePinnedDigests()
        isApplyingSnapshot = false
        if !hasPerformedInitialScroll {
            // Rows of the view switched away from leave the feed's opening to the rows of the view switched to
            if applied.view == model.view {
                performInitialScrollIfNeeded()
                if applied.isRevealingFromSkeleton {
                    revealPostsFromSkeleton()
                }
            }
        } else {
            if !revealRequestedDigestIfNeeded() {
                // A finger that came down meanwhile, or another scroll that started, keeps the posts in place
                let canSlide = !collectionView.isTracking && !collectionView.isDecelerating
                    && !listScrollAnimator.isRunning
                if applied.slidesNewerIn, canSlide, let anchor = applied.anchor {
                    restoreAnchor(anchor)
                    scrollToLatest(animated: true)
                } else if applied.slidesNewerIn, let anchor = applied.anchor {
                    restoreAnchor(anchor)
                } else if applied.shouldStickToBottom {
                    revealLastItemSettlingRowHeights()
                } else if let anchor = applied.anchor {
                    restoreAnchor(anchor)
                }
            }
            // Rows that came or a jump to the requested digest can put another digest above the rows on screen
            if !isPinnedDigestHeld {
                updatePinnedDigestForScrollPosition()
            }
        }
        updateNearBottomState()
        updateStickyDay()
        finishRequestedDigestSearchIfNeeded()
        markVisibleDigestsReached()
        enqueuePendingFeedUpdate()
    }

    private func enqueuePendingFeedUpdate() {
        guard needsSnapshotUpdate || needsCardMeasure else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, !isApplyingSnapshot else { return }
            if needsSnapshotUpdate {
                needsSnapshotUpdate = false
                updateFeed()
            }
            if needsCardMeasure, !isApplyingSnapshot {
                updateCardLayout()
            }
        }
    }

    /// Scrolls once to the digest the feed was opened for, once its post is in the feed
    private func revealRequestedDigestIfNeeded() -> Bool {
        guard model.isSeekingRequestedDigest, let id = model.requestedDigestId,
              let indexPath = dataSource.indexPath(for: .digest(id)) else { return false }
        model.finishRequestedDigestSearch()
        revealItemAtTop(indexPath)
        model.markDigestReached(id)
        return true
    }

    private func finishRequestedDigestSearchIfNeeded() {
        guard model.isSeekingRequestedDigest, hasPerformedInitialScroll, model.hasLoaded,
              !model.isLoading, !model.isLoadingMore, !model.canLoadRequestedDigest,
              !model.digests.contains(where: { $0.id == model.requestedDigestId }) else { return }
        model.finishRequestedDigestSearch()
    }

    private func markVisibleDigestsReached() {
        guard isVisible, hasPerformedInitialScroll, !isApplyingSnapshot, !isRestoringPosition else { return }
        let visibleRect = collectionView.bounds.inset(by: collectionView.adjustedContentInset)
        for attributes in collectionView.collectionViewLayout.layoutAttributesForElements(in: visibleRect) ?? [] {
            guard attributes.representedElementCategory == .cell,
                  case .digest(let id) = dataSource.itemIdentifier(for: attributes.indexPath),
                  attributes.frame.intersects(visibleRect) else { continue }
            model.markDigestReached(id)
        }
    }

    private func revealPostsFromSkeleton() {
        AgentSkeletonReveal.revealRows(
            in: collectionView,
            isRightToLeft: view.effectiveUserInterfaceLayoutDirection == .rightToLeft
        ) { _, _ in .fade }
    }

    /// Opens at the newest posts, or at the digest asked for. Cached news is applied before the feed is on screen, so
    /// this waits until the feed has its size and insets in the window.
    private func performInitialScrollIfNeeded() {
        guard !hasPerformedInitialScroll, !isApplyingSnapshot, collectionView.window != nil,
              !dataSource.snapshot().itemIdentifiers.isEmpty else { return }
        hasPerformedInitialScroll = true
        isRestoringPosition = true
        defer {
            isRestoringPosition = false
            markVisibleDigestsReached()
        }
        view.layoutIfNeeded()
        collectionView.layoutIfNeeded()
        // A requested digest already in the feed opens it there, otherwise it opens at the newest, above the line under
        // the new ones, while older pages load. A view switched back to returns where it was.
        if !revealRequestedDigestIfNeeded() {
            if case .at(let anchor) = viewPositions.removeValue(forKey: model.view),
               dataSource.indexPath(for: anchor.itemID) != nil {
                restoreAnchor(anchor)
            } else {
                revealLastItemSettlingRowHeights()
            }
        }
        lastKnownNearBottom = isNearBottom()
        updateScrollToBottomButtonVisibility(animated: false)
        // The bar shows the digest above the rows the feed opens at, rather than moving to it from the one it chose
        // before the feed was there
        if let current = pinnedDigestIndex {
            let index = getPinnedDigestIndexForScrollPosition()
            if index != current { showPinnedDigest(at: index, transition: nil) }
        }
    }

    /// Keeps the post a chat's way, without the feed's reaction to scrolling while it does
    private func restoreAnchor(_ anchor: AgentListAnchor<ItemID>) {
        let wasRestoringPosition = isRestoringPosition
        isRestoringPosition = true
        defer { isRestoringPosition = wasRestoringPosition }
        restorePaginationAnchor(anchor)
    }

    /// Measures the posts on screen again and gives the list their new heights, as a chat measures a row it changes in
    /// place. UIKit measures a post as it first shows it, not when the feed configures it again in place or its picture
    /// gives way, and invalidating the layout would measure every row from the estimate again, those off screen too.
    private func measureRowsAgain() {
        let layout = collectionView.collectionViewLayout
        for cell in collectionView.visibleCells where cell is AgentNewsStreamCell {
            guard let indexPath = collectionView.indexPath(for: cell),
                  let original = layout.layoutAttributesForItem(at: indexPath),
                  let preferred = original.copy() as? UICollectionViewLayoutAttributes else { continue }
            // Lays the post out at its row's width, which its text wraps at
            _ = cell.preferredLayoutAttributesFitting(preferred)
            preferred.size.height = cell.systemLayoutSizeFitting(
                CGSize(width: original.size.width, height: UIView.layoutFittingCompressedSize.height),
                withHorizontalFittingPriority: .required,
                verticalFittingPriority: .fittingSizeLevel
            ).height
            guard abs(preferred.size.height - original.size.height) > 0.5 else { continue }
            layout.invalidateLayout(with: layout.invalidationContext(
                forPreferredLayoutAttributes: preferred,
                withOriginalAttributes: original
            ))
        }
    }

    private func updateCardLayout() {
        // A snapshot being applied measures the posts once it is in
        guard !isApplyingSnapshot, !isRestoringPosition else {
            needsCardMeasure = true
            return
        }
        needsCardMeasure = false
        let anchor = paginationAnchor()
        let wasAtBottom = lastKnownNearBottom && !listScrollAnimator.isRunning
        isRestoringPosition = true
        defer {
            isRestoringPosition = false
            markVisibleDigestsReached()
            enqueuePendingFeedUpdate()
        }
        measureRowsAgain()
        collectionView.layoutIfNeeded()
        if wasAtBottom {
            revealLastItemSettlingRowHeights()
        } else if let anchor {
            restoreAnchor(anchor)
        }
        updateNearBottomState()
        updateStickyDay()
    }

    /// The bar shows once the feed has a digest and goes with the last one. It keeps the digest it shows as pages load,
    /// and otherwise shows the one above the rows on screen.
    private func updatePinnedDigests() {
        let previousId = pinnedDigestIndex.map { pinnedDigests[$0].id }
        let digests = model.entries.compactMap { entry -> ApiAgentV2NewsFeedDigest? in
            guard case .digest(let digest) = entry else { return nil }
            return digest
        }
        // A view switched to before its first page keeps the digests shown, so the header's bar doesn't blink away
        // while the page loads
        guard !digests.isEmpty || model.hasLoaded || pinnedDigests.isEmpty else { return }
        pinnedDigests = digests
        guard !pinnedDigests.isEmpty else {
            pinnedDigestIndex = nil
            // Until the first page loads, the bar stands in the digests' place with their skeletons, and while older
            // pages may still bring a digest, so the header doesn't collapse and open again
            let isLoading = (model.entries.isEmpty && model.error == nil && !model.hasLoaded)
                || model.isLookingForDigests
            setPinnedDigestBarVisible(isLoading, isPlaceholder: isLoading)
            return
        }
        let index = previousId.flatMap { id in pinnedDigests.firstIndex { $0.id == id } }
            ?? getPinnedDigestIndexForScrollPosition()
        showPinnedDigest(at: index, transition: nil)
        setPinnedDigestBarVisible(true, isPlaceholder: false)
    }

    private func updatePinnedDigestForScrollPosition() {
        movePinnedDigest(to: getPinnedDigestIndexForScrollPosition())
    }

    private func movePinnedDigest(to index: Int) {
        guard let current = pinnedDigestIndex, index != current else { return }
        showPinnedDigest(at: index, transition: index < current ? .older : .newer)
    }

    private func getPinnedDigestIndexForScrollPosition() -> Int {
        getPinnedDigestIndex(lineY: collectionView.contentOffset.y + collectionView.adjustedContentInset.top)
    }

    /// The nearest digest above the rows under the header's line at `lineY`, as Telegram shows the pinned message above
    /// them, or the newest of all when none is above
    private func getPinnedDigestIndex(lineY: CGFloat) -> Int {
        let lastIndex = pinnedDigests.count - 1
        let rect = CGRect(x: 0, y: lineY, width: collectionView.bounds.width, height: collectionView.bounds.height)
        guard let topItem = collectionView.collectionViewLayout.layoutAttributesForElements(in: rect)?
            .filter({ $0.representedElementCategory == .cell && $0.frame.maxY > lineY })
            .map(\.indexPath.item)
            .min() else { return lastIndex }
        let isCurrent = { (digest: ApiAgentV2NewsFeedDigest) in
            guard let item = self.dataSource.indexPath(for: .digest(digest.id))?.item else { return false }
            return item < topItem
        }
        return pinnedDigests.firstIndex(where: isCurrent) ?? lastIndex
    }

    /// The bar's stripe and its text's slide follow the rows: the newest digest is the stripe's first segment and comes
    /// from above, as the posts go newest first
    private func showPinnedDigest(at index: Int, transition: AgentNewsPinnedDigestBar.Transition?) {
        pinnedDigestIndex = index
        let digest = pinnedDigests[index]
        let shownTransition: AgentNewsPinnedDigestBar.Transition? = switch transition {
        case .newer?: .older
        case .older?: .newer
        case nil: nil
        }
        pinnedDigestBar.setContent(
            .init(
                // The digest's day, as "November 10"
                title: AgentThreadDateFormatting.formatDayText(for: AgentV2DateParser.date(digest.deliveredAt)),
                text: digest.top.map(\.headline).joined(separator: " · "),
                index: pinnedDigests.count - 1 - index,
                count: pinnedDigests.count
            ),
            transition: shownTransition
        )
    }

    /// The bar shows in the tab's header once the feed has a digest, or holds its skeletons while the feed looks for
    /// one, above the list rather than over it
    private func setPinnedDigestBarVisible(_ isVisible: Bool, isPlaceholder: Bool) {
        guard pinnedDigestBar.isHidden == isVisible || pinnedDigestBar.isPlaceholder != isPlaceholder else { return }
        pinnedDigestBar.isPlaceholder = isPlaceholder
        pinnedDigestBar.isHidden = !isVisible
        onPinnedDigestsAvailabilityChange?(isVisible)
    }

    /// Goes to the digest the bar shows, as a tap on Telegram's pinned message does, and the bar moves on to the one
    /// before it, and from the oldest back to the newest
    private func goToPinnedDigest() {
        guard let index = pinnedDigestIndex else { return }
        scrollToDigest(id: pinnedDigests[index].id)
        let previous = index == 0 ? pinnedDigests.count - 1 : index - 1
        showPinnedDigest(at: previous, transition: previous < index ? .older : .newer)
    }

    /// Scrolls to the digest of `id` as Telegram's pinned panel goes to its message, and holds the bar on it until the
    /// user scrolls
    private func scrollToDigest(id: String) {
        model.finishRequestedDigestSearch()
        isPinnedDigestHeld = true
        collectionView.isScrollingToLatest = false
        listScrollAnimator.scroll(
            to: { [weak self] in
                guard let self, let indexPath = dataSource.indexPath(for: .digest(id)),
                      let frame = collectionView.layoutAttributesForItem(at: indexPath)?.frame else { return nil }
                return getPinnedDigestOffsetY(for: frame)
            },
            settleJump: { [weak self] in
                guard let self, let indexPath = dataSource.indexPath(for: .digest(id)) else { return }
                revealPinnedDigest(indexPath)
            }
        ) { [weak self] _ in
            guard let self else { return }
            lastKnownNearBottom = isNearBottom()
            updateScrollToBottomButtonVisibility(animated: true)
        }
    }

    /// Where Telegram puts a message its pinned panel goes to: in the middle of the list under the stuck day capsule
    /// when it fits there, otherwise with its top just under the capsule
    private func getPinnedDigestOffsetY(for frame: CGRect) -> CGFloat {
        let top = collectionView.adjustedContentInset.top + StickyDayMetrics.headerHeight
        let available = collectionView.bounds.height - top - occlusionBottomInset
        return clampedContentOffsetY(frame.minY - top - max(0, (available - frame.height) / 2))
    }

    /// Puts the digest of `indexPath` in its place at once, as the rows laid out on the way settle their heights
    private func revealPinnedDigest(_ indexPath: IndexPath) {
        for _ in 0...collectionView.numberOfItems(inSection: indexPath.section) {
            collectionView.layoutIfNeeded()
            guard let frame = collectionView.layoutAttributesForItem(at: indexPath)?.frame else { return }
            let offsetY = getPinnedDigestOffsetY(for: frame)
            guard abs(collectionView.contentOffset.y - offsetY) > 0.5 else { return }
            collectionView.setContentOffset(CGPoint(x: collectionView.contentOffset.x, y: offsetY), animated: false)
        }
    }

    /// Checks again whether the latest news is in reach and shows or hides the scroll button by it, as a chat does
    /// after it applies its rows. Rows can change without a scroll, and the scroll that keeps a row in place runs no
    /// such check.
    private func updateNearBottomState() {
        guard hasPerformedInitialScroll else { return }
        lastKnownNearBottom = isNearBottom()
        updateScrollToBottomButtonVisibility(animated: false)
    }

    /// The capsule goes under the tab's header, and rises with it as it rises into the place of the host's tabs
    private func updateStickyDayPlace() {
        let top = -headerLift
        if abs(stickyDayContainerTopConstraint.constant - top) > 0.01 {
            stickyDayContainerTopConstraint.constant = top
        }
        let height = max(stickyDayContainer.bounds.height, 1)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        stickyDayMask.frame = stickyDayContainer.bounds
        stickyDayMask.startPoint = CGPoint(x: 0.5, y: 0)
        stickyDayMask.endPoint = CGPoint(x: 0.5, y: min(1, StickyDayMetrics.restingSpacing / height))
        CATransaction.commit()
    }

    /// Keeps the capsule of the day at the feed's top stuck under the header while that day's news scroll under it, and
    /// lets the next day's capsule push it up and out, as a Telegram chat does with its date headers. Telegram's 34 pt
    /// header is the capsule with 6 pt above and below it, which the list's rows also leave around a capsule.
    private func updateStickyDay() {
        guard hasPerformedInitialScroll, stickyDayContainer.bounds.height > 0, dataSource != nil else {
            setStuckDay(nil)
            return
        }
        let containerTop = collectionView.convert(stickyDayContainer.bounds.origin, from: stickyDayContainer).y
        let stickY = containerTop + StickyDayMetrics.restingSpacing
        let firstDayBelowIndex = findFirstDayIndex(atOrBelow: stickY)
        var stuck: (day: Date, minY: CGFloat)?
        for index in (0..<firstDayBelowIndex).reversed() {
            guard let minY = getDayCapsuleMinY(at: index) else { continue }
            stuck = (days[index], minY)
            break
        }
        let nextDayMinY = (firstDayBelowIndex..<days.count).lazy.compactMap(getDayCapsuleMinY(at:)).first
        guard let stuck,
              let lastIndexPath = lastItemIndexPath,
              let lastFrame = collectionView.layoutAttributesForItem(at: lastIndexPath)?.frame else {
            setStuckDay(nil)
            return
        }
        // The day's rows end a row's spacing above the next day's capsule, or with the feed
        let dayEndY = nextDayMinY.map { $0 - AgentVCLayout.rowSpacing } ?? lastFrame.maxY
        let capsuleHeight = getStickyDayCapsuleHeight()
        let capsuleY = min(stickY, dayEndY - AgentDateCapsuleView.verticalSpacing - capsuleHeight)
        let topConstant = capsuleY - containerTop
        if abs(stickyDayTopConstraint.constant - topConstant) > 0.01 {
            stickyDayTopConstraint.constant = topConstant
        }
        stuckDayDistanceFactor = min(1, max(0, (capsuleY - stuck.minY) / StickyDayMetrics.headerHeight))
        setStuckDay(stuck.day)
    }

    /// The index of the first day whose row starts at `y` or below, found by halves, as the days' rows stand in the
    /// order of `days`. A day the layout has no row for is passed over.
    private func findFirstDayIndex(atOrBelow y: CGFloat) -> Int {
        var lowerBound = 0
        var upperBound = days.count
        while lowerBound < upperBound {
            let middle = (lowerBound + upperBound) / 2
            guard let found = findDayCapsuleMinY(in: middle..<upperBound) else {
                upperBound = middle
                continue
            }
            if found.minY < y {
                lowerBound = found.index + 1
            } else {
                upperBound = middle
            }
        }
        return lowerBound
    }

    private func findDayCapsuleMinY(in indices: Range<Int>) -> (index: Int, minY: CGFloat)? {
        for index in indices {
            if let minY = getDayCapsuleMinY(at: index) {
                return (index, minY)
            }
        }
        return nil
    }

    /// Where the day's capsule stands in the list. A post's day line has its title in its middle, so the capsule stuck
    /// in its place covers the title exactly and takes over from it with no jump.
    private func getDayCapsuleMinY(at index: Int) -> CGFloat? {
        guard let indexPath = dataSource.indexPath(for: .day(days[index])),
              let frame = collectionView.layoutAttributesForItem(at: indexPath)?.frame else { return nil }
        return frame.midY - getStickyDayCapsuleHeight() / 2
    }

    private func getStickyDayCapsuleHeight() -> CGFloat {
        stickyDayCapsule.bounds.height > 0 ? stickyDayCapsule.bounds.height : AgentDateCapsuleView.height
    }

    private func setStuckDay(_ day: Date?) {
        guard day != stuckDay else {
            updateStickyDayVisibility(animated: true)
            return
        }
        let previousDay = stuckDay
        if let stuckDay {
            setDayCapsuleHidden(false, for: stuckDay)
        }
        stuckDay = day
        if let day {
            stickyDayCapsule.text = AgentThreadDateFormatting.formatDay(for: day)
        }
        // The stuck capsule takes the place of the row's at once, as Telegram's header is one view that sticks. The
        // posts' newest day's capsule shows only away from its line's place, so it fades in and out.
        let isNewestDay = days.first.map { [day, previousDay].contains($0) } == true
        updateStickyDayVisibility(animated: isNewestDay)
    }

    private func setDayCapsuleHidden(_ isHidden: Bool, for day: Date) {
        guard let indexPath = dataSource.indexPath(for: .day(day)) else { return }
        (collectionView.cellForItem(at: indexPath) as? AgentNewsStreamDayCell)?.setTitleHidden(isHidden)
    }

    /// A stuck capsule shows while the user scrolls and a moment after, and while it stands within half a header of its
    /// own place; otherwise it fades away and leaves the news clear. The posts' newest day's capsule shows only while
    /// the user scrolls with the capsule away from its place, so the day's own line names it as the feed rests at its
    /// top.
    private func updateStickyDayVisibility(animated: Bool) {
        let isScrolledByUser = isDraggingList || isDeceleratingAfterDrag || stickyDayHold != nil
        let isNearItsPlace = stuckDayDistanceFactor < StickyDayMetrics.hidingDistanceFactor
        let isShown = if stuckDay == nil {
            false
        } else if stuckDay == days.first {
            isScrolledByUser && !isNearItsPlace
        } else {
            isScrolledByUser || isNearItsPlace
        }
        let alpha: CGFloat = isShown ? 1 : 0
        isStuckDayCapsuleShown = isShown
        guard stickyDayCapsule.alpha != alpha else {
            updateStuckDayTitle()
            return
        }
        guard animated else {
            stickyDayCapsule.layer.removeAllAnimations()
            stickyDayCapsule.alpha = alpha
            updateStuckDayTitle()
            return
        }
        UIView.animate(
            withDuration: isShown ? StickyDayMetrics.fadeInDuration : StickyDayMetrics.fadeOutDuration,
            delay: 0,
            options: [.beginFromCurrentState, .curveEaseInOut, .allowUserInteraction]
        ) {
            self.stickyDayCapsule.alpha = alpha
            self.updateStuckDayTitle()
        }
    }

    /// The stuck day's own line in the list writes the day whenever the capsule doesn't stand over it, so a line at
    /// its place is never a separator with a gap
    private func updateStuckDayTitle() {
        guard let stuckDay else { return }
        setDayCapsuleHidden(isStuckDayCapsuleShown, for: stuckDay)
    }

    /// Keeps the stuck capsule shown for Telegram's moment after the list stops, then lets it fade
    private func holdStickyDay() {
        stickyDayHold?.cancel()
        let hold = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.stickyDayHold = nil
            self.updateStickyDayVisibility(animated: true)
        }
        stickyDayHold = hold
        DispatchQueue.main.asyncAfter(deadline: .now() + StickyDayMetrics.holdDuration, execute: hold)
    }

    private func openDiscussion(eventId: Int, locale: String) {
        guard !isOpeningDiscussion, let navigationController,
              let item = model.items.first(where: { $0.eventId == eventId }) else { return }
        isOpeningDiscussion = true
        let thread = item.discussion.flatMap { findDiscussionThread(threadId: $0.threadId) }
        let controller: UIViewController
        if let thread {
            guard let discussion = preloader.acquireModel(thread: thread, news: (item, locale)) else {
                isOpeningDiscussion = false
                return
            }
            retainDiscussion(discussion)
            controller = AgentVC(model: discussion)
        } else {
            controller = makeNewsChatViewController(item, locale) { [weak self] thread in
                guard let self else { return }
                self.model.markDiscussion(eventId: eventId, thread: thread)
                self.retainDiscussion(thread: thread)
            }
            if let discussion = preloader.newsModel(eventId: eventId) {
                retainDiscussion(discussion)
                // Not the feed's own refresh, which the push cancels as the feed leaves the screen
                discussion.refreshFollowupsIfNeeded { [weak self] in await self?.model.refreshNews() }
            }
        }
        if !isDiscussionStarted(for: item) {
            // A discussion the user hasn't written in yet starts with the news as the Agent's post, also when its thread
            // was made on an earlier visit; the card flies into that place
            prepareFlight(from: .news(eventId), into: controller)
        }
        push(controller)
    }

    /// Flies the card of `itemID` into the post of the chat `controller` opens, as it pushes over the feed
    private func prepareFlight(from itemID: ItemID, into controller: UIViewController) {
        guard showDiscussionBeside == nil, let agentVC = controller as? AgentVC,
              let indexPath = dataSource.indexPath(for: itemID),
              let cell = collectionView.cellForItem(at: indexPath) as? AgentNewsFlightSource,
              let window = view.window,
              let flight = cell.makeFlightSnapshot(),
              agentVC.prepareNewsPostArrival(
                  snapshot: flight.view,
                  from: flight.frame,
                  contentTop: collectionView.getContentTopInWindow(),
                  in: window,
                  navigationHost: navigationController,
                  // The feed's band runs under the tab's header too, and slides away with the tab rather than carrying
                  // over the chat's shorter header
                  sourceHeaderBackground: nil
              ) else { return }
        cell.setFlightSourceHidden(true)
        flightSourceCell = cell
    }

    /// Pushes a chat the feed opens, or shows it beside the feed while the host has room. A pushed chat's opening stays
    /// held until the feed appears again; a push the navigation turns down, as during another transition, releases it
    /// at once, so the tap can be repeated.
    private func push(_ controller: UIViewController) {
        if let showDiscussionBeside {
            showDiscussionBeside(controller)
            isOpeningDiscussion = false
            return
        }
        guard let navigationController else {
            isOpeningDiscussion = false
            return
        }
        navigationController.pushViewController(controller, animated: true)
        if navigationController.topViewController !== controller {
            isOpeningDiscussion = false
        }
    }

    /// Opens the digest's discussion in the feed, as a news item's: its thread once it has one with messages, otherwise a
    /// new visit that starts it
    private func openDigestDiscussion(id: String) {
        guard !isOpeningDiscussion, navigationController != nil, let digest = digestsById[id] else { return }
        isOpeningDiscussion = true
        let controller: UIViewController
        let preview = AgentV2Model.digestPreview(for: digest)
        // The post takes the card's look in the feed's view, in a discussion the user has written in too
        if let thread = digest.discussion.flatMap({ findDiscussionThread(threadId: $0.threadId) }),
           let discussion = preloader.acquireModel(thread: thread, digest: preview) {
            retainDiscussion(discussion)
            controller = AgentVC(model: discussion, feedDigest: preview, feedView: model.view)
        } else {
            controller = makeDigestChatViewController(digest, model.view) { [weak self] thread in
                guard let self else { return }
                self.model.markDigestDiscussion(id: id, thread: thread)
                self.retainDiscussion(thread: thread)
            }
            if let discussion = preloader.digestModel(id: id) {
                retainDiscussion(discussion)
            }
        }
        // As a news card, the digest flies into the post of a discussion the user hasn't written in yet
        if !isDigestDiscussionStarted(threadId: digest.discussion?.threadId) {
            prepareFlight(from: .digest(id), into: controller)
        }
        push(controller)
    }

    /// The thread of a discussion with messages in it, which opens as it is; nil for one to open as a new visit. A loaded
    /// discussion whose post waits for its history has them.
    private func findDiscussionThread(threadId: String) -> ApiAgentV2ThreadSummary? {
        if let discussion = preloader.model(threadId: threadId) {
            let hasMessages = discussion.hasMessages || discussion.hasActiveRun || discussion.isAwaitingDiscussionPost
            return hasMessages ? discussion.thread : nil
        }
        guard let summary = model.findThread(threadId), summary.messageCount > 0 else { return nil }
        return summary
    }

    /// Opens a digest headline's news item over the feed: as its card does when the feed has it, otherwise once the
    /// item's discussion loads, with its post, and its history when the user has written in it
    private func openHeadline(eventId: Int) {
        if let locale = model.locale, model.items.contains(where: { $0.eventId == eventId }) {
            openDiscussion(eventId: eventId, locale: locale)
            return
        }
        guard !isOpeningDiscussion, isVisible, let navigationController,
              let source = navigationController.visibleViewController,
              sequence(first: self as UIViewController, next: \.parent).contains(where: { $0 === source }) else { return }
        isOpeningDiscussion = true
        headlineTask = Task { [weak self, weak navigationController, weak source, loadNewsChatViewController] in
            let result: Result<UIViewController, Error>
            do {
                try Task.checkCancellation()
                let controller = try await loadNewsChatViewController(eventId)
                try await AgentVC.waitForDiscussionPost(in: controller)
                result = .success(controller)
            } catch {
                result = .failure(error)
            }
            guard !Task.isCancelled, let self else { return }
            headlineTask = nil
            guard isVisible, viewIfLoaded?.window != nil, let navigationController, let source,
                  self.navigationController === navigationController,
                  navigationController.visibleViewController === source, source.presentedViewController == nil else {
                isOpeningDiscussion = false
                return
            }
            switch result {
            case .success(let controller):
                push(controller)
            case .failure(let error):
                isOpeningDiscussion = false
                if !(error is CancellationError) { AppActions.showError(error: error) }
            }
        }
    }

    /// A news item's discussion counts once the user has written in it, by the SDK's shared rule. A message sent in
    /// the discussion counts at once, before the chat list loads its thread again.
    private func isDiscussionStarted(for item: ApiAgentV2NewsFeedItem) -> Bool {
        isDiscussionStarted(threadId: item.discussion?.threadId)
    }

    private func isDiscussionStarted(threadId: String?) -> Bool {
        guard let threadId else { return false }
        if let discussion = preloader.model(threadId: threadId), discussion.isStarted { return true }
        return model.findThread(threadId)?.isStarted == true
    }

    /// A digest's discussion counts once the user has written in it, by its chat when the app has loaded it, which knows
    /// its messages, otherwise by the chat list's copy of its thread
    private func isDigestDiscussionStarted(threadId: String?) -> Bool {
        guard let threadId else { return false }
        if let discussion = preloader.model(threadId: threadId), discussion.hasMessages {
            return discussion.hasUserMessages
        }
        return model.findThread(threadId)?.isStarted == true
    }

    private func restoreFlightSource() {
        flightSourceCell?.setFlightSourceHidden(false)
        flightSourceCell = nil
    }

    private func retainDiscussion(thread: ApiAgentV2ThreadSummary) {
        guard let discussion = preloader.acquireModel(thread: thread) else { return }
        retainDiscussion(discussion)
    }

    private func retainDiscussion(_ discussion: AgentV2Model) {
        guard retainedDiscussion !== discussion else { return }
        releaseDiscussion()
        discussion.retainPresentation()
        retainedDiscussion = discussion
        let onStop = discussion.onStop
        discussion.onStop = { [weak self, weak discussion] in
            onStop?()
            guard let self, let discussion, self.retainedDiscussion === discussion else { return }
            self.releaseDiscussion()
        }
    }

    private func releaseDiscussion() {
        let discussion = retainedDiscussion
        retainedDiscussion = nil
        discussion?.releasePresentation()
    }

    /// The menu of the post in the item's discussion
    private func makeContextMenu(for item: ApiAgentV2NewsFeedItem, locale: String, sourceView: UIView?) -> ContextMenuConfiguration {
        let items = AgentMessageMenuItems.makeItems(
            for: AgentNewsFeedContent.make(for: item),
            locale: locale,
            openSource: { [weak self] url in self?.openSource(url: url) },
            share: { [weak self, weak sourceView] activityItems in self?.share(activityItems, sourceView: sourceView) }
        )
        return AgentMessageMenu.makeConfiguration(
            items: items,
            date: AgentV2DateParser.date(item.deliveredAt),
            isOutgoing: false,
            contentAreaInWindow: getVisibleCardsRectInWindow()
        )
    }

    /// The menu of a post's sources, which comes out of its sources button, each source opening its link
    private func makeSourcesMenu(for item: ApiAgentV2NewsFeedItem) -> ContextMenuConfiguration? {
        let sources = AgentNewsPostView.Content.makeSources(item.sources)
        guard !sources.isEmpty else { return nil }
        return ContextMenuConfiguration(
            rootPage: ContextMenuPage(items: sources.map { source in
                .action(ContextMenuAction(title: source.name) { [weak self] in self?.openSource(url: source.url) })
            }),
            backdrop: .none,
            style: ContextMenuStyle(sourceSpacing: Self.sourcesMenuSpacing)
        )
    }

    /// A digest's menu: Copy, which gives its title and its headlines one per line, as its post's menu does
    private func makeDigestContextMenu(for digest: ApiAgentV2NewsFeedDigest) -> ContextMenuConfiguration {
        let text = AgentTextLinks.newsCopyText(
            headline: lang("$agent_digest_title"),
            body: AgentNewsPostView.Content.makeDigestText(digest.top),
            sourceURL: nil
        )
        let items = [AgentMessageMenuItems.makeItem(.copy) { AgentClipboard.copy(text) }]
        return AgentMessageMenu.makeConfiguration(
            items: items,
            date: AgentV2DateParser.date(digest.deliveredAt),
            isOutgoing: false,
            contentAreaInWindow: getVisibleCardsRectInWindow()
        )
    }

    /// The feed between its header and its bottom edge, or the scroll button over it, in the window's coordinates, as
    /// a chat's menu keeps the pressed message clear of its scroll button
    private func getVisibleCardsRectInWindow() -> CGRect? {
        var bottom = collectionView.bounds.maxY - occlusionBottomInset
        if scrollToBottomButton.isButtonVisible, !scrollToBottomButton.isHidden {
            bottom = min(bottom, collectionView.convert(scrollToBottomButton.bounds, from: scrollToBottomButton).minY)
        }
        return AgentMessageMenu.getVisibleArea(of: collectionView, bottom: bottom)
    }

    /// Opens the feed's pictures in the media viewer at the one of `eventId`, in the feed's order, as the web does
    private func openPicture(eventId: Int) {
        guard let window = view.window else { return }
        let items = model.items.reversed().filter { $0.imageUrl.flatMap(URL.init(string:)) != nil }
        guard let index = items.firstIndex(where: { $0.eventId == eventId }) else { return }
        let posts = items.map { item in
            AgentNewsPictureViewer.Post(
                content: AgentNewsFeedContent.make(for: item),
                date: AgentV2DateParser.date(item.deliveredAt),
                image: getPictureView(eventId: item.eventId)?.image,
                locale: model.locale
            )
        }
        AgentNewsPictureViewer.present(posts: posts, index: index, in: window, openSource: { [weak self] url in
            self?.openSource(url: url)
        }, source: { [weak self] index in
            self?.getPictureView(eventId: items[index].eventId)
        })
    }

    /// The picture of the post of `eventId` while it shows it on screen
    private func getPictureView(eventId: Int) -> UIImageView? {
        guard let indexPath = dataSource.indexPath(for: .news(eventId)),
              let imageView = (collectionView.cellForItem(at: indexPath) as? AgentNewsStreamCell)?.pictureView else {
            return nil
        }
        return imageView.isHidden || imageView.image == nil ? nil : imageView
    }

    private func openSource(url: String?) {
        AgentTextLinks.openNewsSource(
            url,
            openInBrowser: openInBrowser,
            openExternalUrl: openExternalUrl,
            showLinkError: showLinkError
        )
    }

    private func share(_ activityItems: [Any], sourceView: UIView?) {
        let controller = UIActivityViewController(activityItems: activityItems, applicationActivities: nil)
        presentActivityViewController(controller, sourceView: sourceView)
    }

    static func copyText(for item: ApiAgentV2NewsFeedItem) -> String {
        AgentNewsFeedContent.make(for: item).copyText
    }

    static func errorText(_ error: Error) -> String {
        if AgentV2Copy.isConnectionError(error) { return AgentV2Copy.loadError(.networkError) }
        if (error as? ApiAgentV2MutationError)?.code == .newsUnavailable
            || (error as? SdkError)?.backendMessage == "news_unavailable" {
            return lang("$agent_news_unavailable")
        }
        return lang("$agent_error_generic")
    }
}

extension AgentNewsFeedVC: AgentChatListScrolling {
    var isLatestRowAtTop: Bool { true }

    var lastItemIndexPath: IndexPath? {
        guard collectionView.numberOfSections > 0 else { return nil }
        let itemCount = collectionView.numberOfItems(inSection: 0)
        return itemCount > 0 ? IndexPath(item: itemCount - 1, section: 0) : nil
    }

    var occlusionBottomInset: CGFloat {
        collectionView.adjustedContentInset.bottom
    }

    var headingContentOffsetY: CGFloat {
        collectionView.contentOffset.y
    }

    /// The button waits for the feed to open where it opens
    var isScrollToBottomButtonHeld: Bool {
        !hasPerformedInitialScroll
    }

    func listDidEndScrollingToLatest() {
        lastKnownNearBottom = isNearBottom()
        updatePinnedDigestForScrollPosition()
    }

    /// The feed keeps its posts in place rather than its date lines
    func getAnchorItemID(at indexPath: IndexPath) -> ItemID? {
        switch dataSource.itemIdentifier(for: indexPath) {
        case .news(let eventId): .news(eventId)
        case .digest(let id): .digest(id)
        default: nil
        }
    }

    func getIndexPath(forAnchorItemID itemID: ItemID) -> IndexPath? {
        dataSource.indexPath(for: itemID)
    }
}

extension AgentNewsFeedVC: UICollectionViewDelegate {
    public func scrollViewShouldScrollToTop(_ scrollView: UIScrollView) -> Bool {
        model.finishRequestedDigestSearch()
        return true
    }

    public func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        // The user's own scroll is never taken over by the scroll to the requested digest
        model.finishRequestedDigestSearch()
        isPinnedDigestHeld = false
        collectionView.isScrollingToLatest = false
        listScrollAnimator.stop()
        stickyDayHold?.cancel()
        stickyDayHold = nil
        isDraggingList = true
        isDeceleratingAfterDrag = false
        updateStickyDayVisibility(animated: true)
        loadOlderNewsIfNeeded()
    }

    public func scrollViewWillEndDragging(
        _ scrollView: UIScrollView,
        withVelocity velocity: CGPoint,
        targetContentOffset: UnsafeMutablePointer<CGPoint>
    ) {
        settleChrome(velocity: velocity.y, targetOffsetY: targetContentOffset.pointee.y)
    }

    public func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        isDraggingList = false
        isDeceleratingAfterDrag = decelerate
        guard !decelerate else { return }
        holdStickyDay()
        updateScrollToBottomButtonVisibility(animated: true)
    }

    public func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) {
        if isDeceleratingAfterDrag {
            isDeceleratingAfterDrag = false
            holdStickyDay()
        }
        updateScrollToBottomButtonVisibility(animated: true)
    }

    public func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) {
        updateScrollToBottomButtonVisibility(animated: true)
    }

    /// A tap anywhere on a post opens its discussion, as Threads opens a post. Its buttons, its picture, a digest's
    /// headlines and a collapsed post's Expand keep their own taps.
    public func collectionView(_ collectionView: UICollectionView, shouldSelectItemAt indexPath: IndexPath) -> Bool {
        collectionView.cellForItem(at: indexPath) is AgentNewsStreamCell
    }

    public func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        collectionView.deselectItem(at: indexPath, animated: false)
        (collectionView.cellForItem(at: indexPath) as? AgentNewsStreamCell)?.discussionAction?()
    }

    /// A day's row prefetched before its day stuck or came unstuck shows its capsule as the stuck day now asks
    public func collectionView(_ collectionView: UICollectionView, willDisplay cell: UICollectionViewCell, forItemAt indexPath: IndexPath) {
        (cell as? AgentNewsStreamCell)?.isOnScreen = true
        markVisibleDigestsReached()
        guard case .day(let day) = dataSource.itemIdentifier(for: indexPath) else { return }
        (cell as? AgentNewsStreamDayCell)?.setTitleHidden(day == stuckDay && isStuckDayCapsuleShown)
    }

    public func collectionView(
        _ collectionView: UICollectionView, didEndDisplaying cell: UICollectionViewCell, forItemAt indexPath: IndexPath
    ) {
        (cell as? AgentNewsStreamCell)?.isOnScreen = false
    }

    public func scrollViewDidScroll(_ scrollView: UIScrollView) {
        let isMovingUp = scrollView.contentOffset.y < lastContentOffsetY
        updateChromeProgress(delta: scrollView.contentOffset.y - lastContentOffsetY)
        lastContentOffsetY = scrollView.contentOffset.y
        // A snapshot being applied places the capsule once it is in
        if !isApplyingSnapshot {
            updateStickyDay()
        }
        guard hasPerformedInitialScroll, !isRestoringPosition, !isApplyingSnapshot else { return }
        markVisibleDigestsReached()
        lastKnownNearBottom = isNearBottom()
        updateScrollToBottomButtonVisibility(animated: true)
        // The bar follows the user's own scrolling, and keeps what a tap on it chose while the list goes there
        if scrollView.isTracking || scrollView.isDecelerating {
            updatePinnedDigestForScrollPosition()
        }
        // Older news are below
        if !isMovingUp, isDraggingList || isDeceleratingAfterDrag {
            loadOlderNewsIfNeeded()
        }
    }

    /// The tabs follow the user's finger, and come back whenever the list reaches its newest
    private func updateChromeProgress(delta: CGFloat) {
        guard hasPerformedInitialScroll, !isRestoringPosition, !isApplyingSnapshot else { return }
        if isNearBottom() {
            setChromeProgress(0, isSettling: true)
            return
        }
        guard isDraggingList else { return }
        let progress = min(1, max(0, chromeProgress + delta / max(1, chromeTravel)))
        // A quick swipe would take the tabs away in a frame or two, so they go on the spring instead
        setChromeProgress(progress, isSettling: abs(progress - chromeProgress) > Self.chromeStepLimit)
    }

    /// As the finger lets go, the tabs settle to the state they are closer to, or the way a fling goes. They stay while
    /// the list goes to its newest.
    private func settleChrome(velocity: CGFloat, targetOffsetY: CGFloat) {
        guard hasPerformedInitialScroll else { return }
        let isHidden = if targetOffsetY <= topContentOffsetY + AgentVCLayout.nearBottomThreshold {
            false
        } else if abs(velocity) >= Self.chromeFlingVelocity {
            velocity > 0
        } else {
            chromeProgress > 0.5
        }
        setChromeProgress(isHidden ? 1 : 0, isSettling: true)
    }

    /// The posts are away from the latest news, which the scroll button goes to
    var isAwayFromLatest: Bool {
        hasPerformedInitialScroll && !isNearBottom()
    }

    /// The tab brought its tabs back, as another tab takes the screen or a chat opens over the feed: a drag starts
    /// over from there
    func resetChromeProgress() {
        chromeProgress = 0
    }

    private func setChromeProgress(_ progress: CGFloat, isSettling: Bool) {
        guard progress != chromeProgress else { return }
        chromeProgress = progress
        onChromeProgressChange?(progress, isSettling)
    }

    /// Loads older news once the rows on screen are `loadOlderRowThreshold` rows from the feed's oldest or closer, as
    /// Android does as a drag starts and as the user scrolls toward them
    private func loadOlderNewsIfNeeded() {
        guard hasPerformedInitialScroll, !isRestoringPosition, !isApplyingSnapshot,
              paginationTask == nil, !model.isLoading, !model.isLoadingMore, model.nextCursor != nil,
              isNearOldestRows(), paginationAnchor() != nil else { return }
        paginationTask = Task { [weak self] in
            guard let self else { return }
            await model.loadMore()
            paginationTask = nil
        }
    }

    /// The last row above the toolbar is `loadOlderRowThreshold` rows from the feed's last or closer
    private func isNearOldestRows() -> Bool {
        guard let lastVisibleItem = getLastVisibleItem() else { return false }
        return lastVisibleItem >= collectionView.numberOfItems(inSection: 0) - 1 - Self.loadOlderRowThreshold
    }

    /// The last row that reaches above the field, as Android's `findLastVisibleItemPosition` finds it
    private func getLastVisibleItem() -> Int? {
        let visibleBottom = collectionView.contentOffset.y + collectionView.bounds.height
            - collectionView.adjustedContentInset.bottom
        let visibleRect = CGRect(x: 0, y: collectionView.contentOffset.y, width: collectionView.bounds.width,
                                 height: max(0, visibleBottom - collectionView.contentOffset.y))
        return collectionView.collectionViewLayout.layoutAttributesForElements(in: visibleRect)?
            .filter { $0.representedElementCategory == .cell && $0.frame.minY < visibleBottom }
            .map(\.indexPath.item)
            .max()
    }

}
