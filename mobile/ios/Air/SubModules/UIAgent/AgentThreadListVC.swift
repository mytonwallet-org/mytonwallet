import Combine
import ContextMenuKit
import Dependencies
import Perception
import UIKit
import UIComponents
import WalletContext
import WalletCore

private let SUPPORT_REPLY_TIME_TIMEOUT: Duration = .milliseconds(500)

private enum AgentThreadListLayout {
    static let refreshInterval: TimeInterval = 30
    /// While the support stream brings support's changes, the timer only covers what it may miss
    static let supportStreamRefreshInterval: TimeInterval = 60
    /// One operator action can change a chat several times in a row, which one list load shows
    static let supportChangeDebounce: Duration = .milliseconds(300)
    static let rowMoveDuration: TimeInterval = 0.45
    /// A deleted chat's place holds while most of its dust drifts off, as the web holds a removed message's, so the
    /// rows that stay don't run into it
    static let dissolvedGapCloseDelay: TimeInterval = 0.6
    static let reducedMotionCrossfadeDuration: TimeInterval = 0.25
    static let sectionSpacing: CGFloat = 6
    /// The suggestions sit 26 pt above the question field, as on an empty chat
    static let suggestionsToField: CGFloat = 26
    /// Before the field is on screen, the suggestions assume it 12 pt above the keyboard
    static let suggestionsBottomToKeyboard: CGFloat = 12 + AgentListBottomBar.height + suggestionsToField
    /// The field the list lays out itself rests this far above the safe area's bottom
    static let localBottomBarBottomInset: CGFloat = 8
}

@MainActor
public final class AgentThreadListVC: WViewController, WalletCoreData.EventsObserver {
    /// The settings' request whose consent is being read, which keeps another from asking until it closes
    private static var preparingSupportConfirmation: SupportConfirmationCloser?
    /// Closes the settings' sheet once the config leaves support out, as the list's own sheet closes
    private static var supportConfirmationCloser: SupportConfirmationCloser?

    /// The question field. The root hosts it over its toolbar; without a host the list lays it out itself.
    public let bottomBar = AgentListBottomBar()

    private let model: AgentThreadListModel
    private let client: AgentV2Client
    private let loadConsent: () async throws -> Bool
    private let acceptConsent: () async throws -> Void
    /// The consent as the app last read or gave it, as a chat's consent sheet gave it while the list was away
    private let isConsentKnownGiven: () -> Bool
    /// Makes the chat of a row; the flag tells that the row is the SDK's copy of the list
    private let makeThreadChat: (ApiAgentV2ThreadSummary, Bool) -> UIViewController
    private let makeNewChat: (String?, ApiAgentV2EntryPoint?) -> UIViewController
    /// Makes a new chat that asks for a support operator
    private let makeSupportChat: () -> UIViewController
    /// The user has a wallet, whose addresses an operator gets with the chat
    private let hasWalletAccount: () -> Bool
    /// Shows the support sheet over the list
    private let presentConfirmation: (UIAlertController, UIViewController) -> Void
    private let loadSuggestions: () async throws -> [AgentHint]
    private let supportAvailability = AgentSupportRequest.AvailabilityCheck()
    private let getCurrentDate: () -> Date
    private let refreshInterval: TimeInterval
    /// Telegram's placeholder rows while the chats load, behind the list so it fades with it
    private let skeletonView = AgentThreadListSkeletonView()
    /// The failure with Retry in place of the suggestions, when the chats failed to load and the list has none to show
    private let loadErrorView = AgentLoadErrorView()
    /// The list's column between the header and the bottom edge, which the failure stands in the middle of
    private let contentLayoutGuide = UILayoutGuide()
    private let paginationIndicator = UIActivityIndicatorView(style: .medium)
    private let suggestionsView = AgentHintsSectionView()
    private var collectionView: UICollectionView!
    private typealias ListSnapshot = NSDiffableDataSourceSnapshot<AgentThreadListSection.ID, String>
    private var dataSource: UICollectionViewDiffableDataSource<AgentThreadListSection.ID, String>!
    /// The list's background above the safe area, solid so the pinned day header continues it to the top of the screen
    private(set) var navigationBarBackground: UIView?
    /// With Liquid Glass, the blurring band the header and the pinned day headers sit on. It lies in the list between
    /// the rows and the day headers, and reaches under the day header's place once the list has scrolled past the
    /// first day header, whether a day header is pinned there or the next one is on its way: the system's edge
    /// effect let the band go altogether in that handover.
    private(set) var headerBackdrop: UIView?
    private var suggestionsHeightConstraint: NSLayoutConstraint!
    private var suggestionsToFieldConstraint: NSLayoutConstraint?
    private var suggestionsNavigationBottomConstraint: NSLayoutConstraint?
    private var localBottomBarConstraints: [NSLayoutConstraint] = []
    private var consentTask: Task<Void, Never>?
    private var refreshTask: Task<Void, Never>?
    private var loadMoreTask: Task<Void, Never>?
    private var suggestionsTask: Task<Void, Never>?
    private var refreshTimer: Timer?
    /// While the list shows a chat that support has, it follows the support stream, so an operator's reply comes to its
    /// row at once rather than with the next refresh
    private let supportEventsConsumerId = UUID().uuidString
    private var isFollowingSupportEvents = false
    private var isSupportStreamOpen = false
    private var isInBackground = false
    private var supportEventsRequestTask: Task<Void, Never>?
    private var supportChangeTask: Task<Void, Never>?
    /// Between `viewDidAppear` and `viewDidDisappear`. The top tabs mount the list into a hidden page in the window
    /// before it is chosen, so `view.window` does not mean the list is on screen.
    private var isOnScreen = false
    private var conversationChangedSubscription: AnyCancellable?
    private var sections: [AgentThreadListSection] = []
    private var itemsById: [String: ApiAgentV2ThreadListItem] = [:]
    private var suggestions: [AgentHint] = []
    /// The list has gone from the screen since it last came
    private var hasLeftScreen = false
    /// Contact Support was confirmed and waits for the server's chats to choose the chat it goes to, with the list's
    /// `disappearanceCount` then: a list the user left since drops it, as a question asked meanwhile
    private var pendingSupportRequestDisappearanceCount: Int?
    /// The settings asked for support, which the list asks about once it can
    private var isSupportRequestPending = false
    /// The screenshot of the problem report whose request is under way, for the chat it opens alone
    private var supportReportScreenshot: UIImage?
    /// The pending support request was asked for with Contact Support among the suggestions, which its bubble grows out
    /// of in the new chat
    private var isPendingSupportRequestFromSuggestion = false
    private weak var supportConfirmation: UIAlertController?
    /// The suggestion or headset the support sheet opened from, which the config can take away while the sheet asks
    private var supportConfirmationEntryPoint: AgentSupportEntryPoint?
    /// What the sheet's Cancel does, which a sheet closed for its entry point's sake does too
    private var supportConfirmationCancel: (() -> Void)?
    private var hasConsent = false
    private var hasLoadedConsent = false
    /// The consent was read, rather than the list shown without it after a failed read
    private var hasReadConsent = false
    // The Agent's capacity and the user's daily quota, which hold new questions back as they do in a chat
    private var availability = ApiAgentV2AvailabilityState(state: .available)
    private var userQuota: ApiAgentV2UserQuota?
    private var limitExpiryTask: Task<Void, Never>?
    /// How many times the list has gone from the screen, so a recording asked for before it went doesn't start after
    private var disappearanceCount = 0
    private var needsRefresh = false
    private var isShowingSuggestions = false
    private var isComposing = false
    /// The suggestion whose question grows into a new chat's bubble, out of sight in the list until the list shows again
    private weak var sentSuggestionButton: AgentSuggestionButton?
    /// A question sent while composing continues in a chat that takes the list's place; the list keeps its compose
    /// state under it, though the field gives up the keyboard first
    private var shouldKeepSuggestionsForComposedChat = false
    private var isBottomBarHostedExternally = false
    private var tabTransitionProgress: CGFloat = 1
    /// The next list change moves rows the way Telegram moves a chat it pins
    private var shouldMoveRowsOnSpring = false
    /// Chats the user deleted: the change that removes one moves the rows on the same spring, as Telegram's list
    /// closes up a removed chat's place
    private var deletingThreadIds: Set<String> = []
    /// A deleted chat's row turns to dust here, over the list, as Telegram's deleted messages do
    private var rowDissolveView: DustDissolveView?
    /// A tap beside the new chat's suggestions ends composing and closes the keyboard
    private lazy var composeDismissTap: UITapGestureRecognizer = {
        let tap = UITapGestureRecognizer(target: self, action: #selector(endComposing))
        tap.cancelsTouchesInView = false
        tap.delegate = self
        return tap
    }()

    public convenience init(userDefaults: UserDefaults = .standard) {
        let client = LiveAgentV2Client()
        self.init(
            model: AgentThreadListModel(readState: AgentNewsReadState(userDefaults: userDefaults)),
            loadConsent: { try await client.consent() },
            acceptConsent: { try await client.acceptConsent() },
            isConsentKnownGiven: { client.isConsentKnownGiven }
        )
    }

    /// Without `makeNewChat` and `loadSuggestions`, the list opens new chats and loads suggestions with `preloader`
    init(
        model: AgentThreadListModel,
        preloader: AgentPreloader = .shared,
        loadConsent: @escaping () async throws -> Bool,
        acceptConsent: @escaping () async throws -> Void,
        isConsentKnownGiven: @escaping () -> Bool = { false },
        makeThreadChat: @escaping (ApiAgentV2ThreadSummary, Bool) -> UIViewController = {
            AgentEntryPoint.makeRootViewController(thread: $0, isSummaryCached: $1)
        },
        makeNewChat: ((String?, ApiAgentV2EntryPoint?) -> UIViewController)? = nil,
        makeSupportChat: @escaping () -> UIViewController = {
            AgentEntryPoint.makeSupportChatViewController()
        },
        hasWalletAccount: @escaping () -> Bool = { AccountStore.account != nil },
        presentConfirmation: @escaping (UIAlertController, UIViewController) -> Void = { $1.present($0, animated: true) },
        loadSuggestions: (() async throws -> [AgentHint])? = nil,
        getCurrentDate: @escaping () -> Date = { .now },
        refreshInterval: TimeInterval = AgentThreadListLayout.refreshInterval
    ) {
        self.model = model
        client = preloader.client
        self.loadConsent = loadConsent
        self.acceptConsent = acceptConsent
        self.isConsentKnownGiven = isConsentKnownGiven
        self.makeThreadChat = makeThreadChat
        self.makeNewChat = makeNewChat ?? {
            AgentEntryPoint.makeNewChatViewController(query: $0, entryPoint: $1, preloader: preloader)
        }
        self.makeSupportChat = makeSupportChat
        self.hasWalletAccount = hasWalletAccount
        self.presentConfirmation = presentConfirmation
        self.loadSuggestions = loadSuggestions ?? {
            let response = try await preloader.client.loadStarterHints(for: AccountStore.account)
            return AgentV2Copy.starterHints(response)
        }
        self.getCurrentDate = getCurrentDate
        self.refreshInterval = refreshInterval
        super.init(nibName: nil, bundle: nil)
        title = lang("Agent")
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        consentTask?.cancel()
        refreshTask?.cancel()
        loadMoreTask?.cancel()
        suggestionsTask?.cancel()
        refreshTimer?.invalidate()
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        configureViews()
        configureDataSource()
        configureBottomBar()
        model.onChange = { [weak self] in
            self?.updateList()
            self?.updateSupportEventsFollowing()
        }
        model.onError = { error in AppActions.showError(error: error) }
        model.onActivityChange = { [weak self] threadIds in self?.updateActivities(threadIds: threadIds) }
        WalletCoreData.addImmediately(eventObserver: self)
        conversationChangedSubscription = AgentSearchProvider.shared.conversationChanged.sink { [weak self] in
            self?.refresh()
        }
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleThreadReadStateChange),
            name: AgentThreadReadState.didChangeNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleSignificantTimeChange),
            name: UIApplication.significantTimeChangeNotification,
            object: nil
        )
        checkConsent()
    }

    @objc private func handleSignificantTimeChange() {
        updateList()
    }

    /// A chat got or lost its unread dot; the visible rows show it at once
    @objc private func handleThreadReadStateChange() {
        guard isViewLoaded, let collectionView else { return }
        for case let cell as AgentThreadCell in collectionView.visibleCells {
            guard let indexPath = collectionView.indexPath(for: cell),
                  let id = dataSource.itemIdentifier(for: indexPath),
                  let item = itemsById[id], !isLeaving(id) else { continue }
            cell.configure(
                with: item, activity: model.getActivityText(threadId: id),
                isUnread: model.isUnread(item.thread), now: getCurrentDate()
            )
        }
    }

    public override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        refreshSupportAvailability()
        suggestionsView.isActive = true
        sentSuggestionButton?.alpha = 1
        sentSuggestionButton = nil
        // Back from a chat the question started, the list shows its threads again unless its field is editing
        shouldKeepSuggestionsForComposedChat = false
        setFieldPlaceholder(for: .none)
        if isComposing, !bottomBar.isEditing {
            setSuggestionsVisible(false, animated: false)
        }
        if hasLeftScreen, isShowingSuggestions { pickSuggestions() }
        hasLeftScreen = false
        if hasConsent {
            updateList()
            refresh()
            loadInputLimits()
        } else if isConsentKnownGiven() {
            // Given in a chat while the list was away: the list shows its chats from its first frame back
            consentTask?.cancel()
            consentTask = nil
            showList()
        } else if consentTask == nil {
            checkConsent()
        }
    }

    public override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if let constraint = suggestionsNavigationBottomConstraint {
            constraint.isActive = false
            suggestionsNavigationBottomConstraint = nil
            if isShowingSuggestions { attachSuggestionsToField() }
        }
        isOnScreen = true
        if supportAvailability.isAllowed == nil { refreshSupportAvailability() }
        startRefreshTimer()
        updateSupportEventsFollowing()
        confirmPendingSupportRequest()
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        updateHeaderBackdrop()
        layoutSkeleton()
    }

    /// Loading covers every row from the list's first visible position
    private func layoutSkeleton() {
        guard !skeletonView.isHidden else { return }
        let top = collectionView.adjustedContentInset.top
        let skeletonFrame = CGRect(
            x: collectionView.frame.minX,
            y: collectionView.frame.minY + top,
            width: collectionView.bounds.width,
            height: max(0, collectionView.bounds.height - top)
        )
        if skeletonView.frame != skeletonFrame { skeletonView.frame = skeletonFrame }
    }

    public override func viewWillDisappear(_ animated: Bool) {
        keepSuggestionsInPlaceForNavigation()
        super.viewWillDisappear(animated)
        disappearanceCount += 1
        isSupportRequestPending = false
        supportAvailability.cancel()
        suggestionsView.isActive = false
        bottomBar.composerView.dictationController?.cancel()
    }

    public override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        isOnScreen = false
        hasLeftScreen = true
        refreshTimer?.invalidate()
        refreshTimer = nil
        updateSupportEventsFollowing()
    }

    public override func scrollToTop(animated: Bool) {
        collectionView.setContentOffset(CGPoint(x: 0, y: -collectionView.adjustedContentInset.top), animated: animated)
    }

    public func walletCore(event: WalletCoreData.Event) {
        switch event {
        case .agentV2(let update):
            model.handleAgentUpdate(update)
            switch update {
            case .runtimeReady:
                supportAvailability.cancel()
                if isOnScreen { refreshSupportAvailability() }
                // A new SDK runtime starts with no stream asked for, so a list still following support asks again
                if isFollowingSupportEvents {
                    setSupportStreamOpen(false)
                    requestSupportEvents(true)
                }
            case .supportChanged:
                guard isFollowingSupportEvents else { break }
                supportChangeTask?.cancel()
                supportChangeTask = Task { [weak self] in
                    try? await Task.sleep(for: AgentThreadListLayout.supportChangeDebounce)
                    guard let self, !Task.isCancelled, isFollowingSupportEvents else { return }
                    refresh()
                }
            case .supportEventsState(let isOpen):
                guard isFollowingSupportEvents, isOpen != isSupportStreamOpen else { break }
                setSupportStreamOpen(isOpen)
                // The stream does not replay what changed before it opened, so the list loads once
                if isOpen { refresh() }
            case .availabilityChanged(let state):
                availability = state
                updateInputLimit()
            case .userQuotaChanged(let quota):
                userQuota = quota
                updateInputLimit()
            default:
                break
            }
            // The list stays current while it is away, so a chat started or written in shows in it from the first
            // frame it is back, before a load brings the chat's preview from the server
            if case .threadChanged(_, let thread) = update {
                if !hasConsent, isConsentKnownGiven() {
                    consentTask?.cancel()
                    consentTask = nil
                    showList()
                }
                model.applyThreadChange(thread)
            }
            switch update {
            case .threadChanged, .messageCompleted:
                // A completed answer keeps its row's status until a load brings the answer's preview
                refresh()
            default:
                break
            }
        case .agentThreadDeleted(let threadId):
            model.removeThread(id: threadId)
        case .configChanged:
            refreshSupportAvailability()
        case .accountsReset:
            model.handleAccountsReset()
            // The reset deletes the consent with the wallets, so the list reads it again
            hasConsent = false
            consentTask?.cancel()
            consentTask = nil
            checkConsent()
        case .applicationDidEnterBackground:
            isInBackground = true
            updateSupportEventsFollowing()
        case .applicationWillEnterForeground:
            isInBackground = false
            updateSupportEventsFollowing()
            if isOnScreen { refreshSupportAvailability() }
            // A consent lookup that failed is tried again, as when the screen comes back
            if !hasReadConsent, consentTask == nil, view.window != nil {
                checkConsent()
            }
            refresh()
        default:
            break
        }
    }

    // MARK: - Root integration

    /// Lets the root host the bottom bar. Without a host the list installs the bar in its own view.
    public func setBottomBarHostedExternally(_ isHosted: Bool) {
        guard isBottomBarHostedExternally != isHosted else { return }
        isBottomBarHostedExternally = isHosted
        guard isViewLoaded else { return }
        if isHosted {
            NSLayoutConstraint.deactivate(localBottomBarConstraints)
            localBottomBarConstraints = []
            if bottomBar.superview === view { bottomBar.removeFromSuperview() }
        } else {
            bottomBar.setGlassHost(nil)
            installBottomBarLocally()
        }
    }

    /// Paging progress toward this tab, 0 away from it and 1 on it. The list's white background fades in from the
    /// grouped background of the neighbouring tabs.
    public func setTabTransitionProgress(_ progress: CGFloat) {
        tabTransitionProgress = min(1, max(0, progress))
        guard isViewLoaded else { return }
        let color = getBackgroundColor(for: tabTransitionProgress)
        view.backgroundColor = color
        applyChromeBackground(color)
    }

    public func getBackgroundColor(for progress: CGFloat) -> UIColor {
        UIColor { traits in
            let from = UIColor.air.groupedBackground.resolvedColor(with: traits)
            let to = UIColor.air.background.resolvedColor(with: traits)
            return from.interpolate(to: to, progress: progress)
        }
    }

    // MARK: - Setup

    private func configureViews() {
        view.backgroundColor = getBackgroundColor(for: tabTransitionProgress)

        var configuration = UICollectionLayoutListConfiguration(appearance: .plain)
        configuration.headerMode = .supplementary
        configuration.backgroundColor = .clear
        configuration.headerTopPadding = 0
        // Rows draw the section separators themselves, so a row lifted into a swipe or menu card can hide its own
        configuration.showsSeparators = false
        let layout = UICollectionViewCompositionalLayout { [weak self] sectionIndex, environment in
            var sectionConfiguration = configuration
            if let self, self.sections.indices.contains(sectionIndex),
               self.sections[sectionIndex].id == .pageFailure {
                sectionConfiguration.headerMode = .none
            }
            let section = NSCollectionLayoutSection.list(using: sectionConfiguration, layoutEnvironment: environment)
            // Sections stand a little apart instead of a line between them
            section.contentInsets = NSDirectionalEdgeInsets(
                top: 0, leading: 0, bottom: AgentThreadListLayout.sectionSpacing, trailing: 0
            )
            // Day headers stay at the top while their rows scroll beneath
            for header in section.boundarySupplementaryItems {
                header.contentInsets = .zero
                header.pinToVisibleBounds = true
                header.zIndex = 2
            }
            return section
        }
        collectionView = UICollectionView(frame: .zero, collectionViewLayout: layout)
        collectionView.translatesAutoresizingMaskIntoConstraints = false
        collectionView.backgroundColor = .clear
        collectionView.delegate = self
        collectionView.alwaysBounceVertical = true
        // Rows light up as the finger lands, as in the token list
        collectionView.delaysContentTouches = false
        collectionView.keyboardDismissMode = .interactive
        collectionView.accessibilityIdentifier = "AgentThreadList"
        collectionView.isHidden = true
        if #available(iOS 26.0, *) {
            // The list draws the band under the header itself; see `headerBackdrop`
            collectionView.topEdgeEffect.isHidden = true
            collectionView.bottomEdgeEffect.isHidden = true
        }

        skeletonView.setVisible(false, animated: false)

        paginationIndicator.translatesAutoresizingMaskIntoConstraints = false
        paginationIndicator.hidesWhenStopped = true

        suggestionsView.translatesAutoresizingMaskIntoConstraints = false
        suggestionsView.layer.shadowOpacity = 0
        suggestionsView.alpha = 0
        suggestionsView.isHidden = true

        view.addSubview(collectionView)
        view.addSubview(skeletonView)
        view.addLayoutGuide(contentLayoutGuide)
        loadErrorView.onRetry = { [weak self] in self?.refresh() }
        loadErrorView.install(in: view, column: contentLayoutGuide, centerY: contentLayoutGuide.centerYAnchor)
        configureNavigationItemWithTransparentBackground()
        let navigationBarBackground = UIView()
        navigationBarBackground.translatesAutoresizingMaskIntoConstraints = false
        navigationBarBackground.isUserInteractionEnabled = false
        navigationBarBackground.backgroundColor = getBackgroundColor(for: tabTransitionProgress)
        navigationBarBackground.isHidden = Self.shouldUseScrollEdgeEffect
        view.addSubview(navigationBarBackground)
        self.navigationBarBackground = navigationBarBackground
        if Self.shouldUseScrollEdgeEffect {
            let backdrop = addCustomNavigationBarBackground(
                color: getBackgroundColor(for: tabTransitionProgress),
                navItemTransparent: false,
                inside: collectionView
            )
            // Over the rows, under the pinned day headers
            backdrop.layer.zPosition = AgentThreadSectionHeaderView.zPosition - 1
            backdrop.alpha = 0
            headerBackdrop = backdrop
        }
        view.addSubview(suggestionsView)
        view.addSubview(paginationIndicator)

        suggestionsHeightConstraint = suggestionsView.heightAnchor.constraint(equalToConstant: 0)
        let suggestionsAboveKeyboard = suggestionsView.bottomAnchor.constraint(
            equalTo: view.keyboardLayoutGuide.topAnchor,
            constant: -AgentThreadListLayout.suggestionsBottomToKeyboard
        )
        // The field itself places the suggestions once it is on screen; see `attachSuggestionsToField()`
        suggestionsAboveKeyboard.priority = .defaultLow
        let contentWidth = collectionView.widthAnchor.constraint(equalTo: view.safeAreaLayoutGuide.widthAnchor)
        contentWidth.priority = .defaultHigh
        NSLayoutConstraint.activate([
            collectionView.topAnchor.constraint(equalTo: view.topAnchor),
            collectionView.centerXAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerXAnchor),
            collectionView.widthAnchor.constraint(lessThanOrEqualToConstant: AgentContentLayout.maxContentWidth),
            collectionView.widthAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.widthAnchor),
            contentWidth,
            collectionView.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            contentLayoutGuide.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            contentLayoutGuide.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            contentLayoutGuide.leadingAnchor.constraint(equalTo: collectionView.leadingAnchor),
            contentLayoutGuide.trailingAnchor.constraint(equalTo: collectionView.trailingAnchor),

            navigationBarBackground.topAnchor.constraint(equalTo: view.topAnchor),
            navigationBarBackground.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            navigationBarBackground.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            navigationBarBackground.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),

            suggestionsView.leadingAnchor.constraint(equalTo: collectionView.leadingAnchor),
            suggestionsView.trailingAnchor.constraint(equalTo: collectionView.trailingAnchor),
            suggestionsAboveKeyboard,
            suggestionsHeightConstraint,

            paginationIndicator.centerXAnchor.constraint(equalTo: collectionView.centerXAnchor),
            paginationIndicator.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -12),
        ])
    }

    private func configureBottomBar() {
        let dictationController = AgentDictationController()
        bottomBar.composerView.dictationController = dictationController
        dictationController.onTranscript = { [weak self] text in
            self?.bottomBar.composerView.revealDictatedText(text)
        }
        bottomBar.onSend = { [weak self] text in self?.sendQuestion(text, from: .field) }
        bottomBar.composerView.onSupport = { [weak self] in self?.confirmSupportRequest(from: .agentChatListHeadset) }
        bottomBar.composerView.shouldStartDictation = { [weak self] in
            self?.checkDictationConsent() ?? true
        }
        bottomBar.onEditingChange = { [weak self] isEditing in
            guard let self else { return }
            if isEditing {
                shouldKeepSuggestionsForComposedChat = false
            } else if shouldKeepSuggestionsForComposedChat {
                return
            }
            setSuggestionsVisible(isEditing, animated: true)
        }
        bottomBar.onFieldHeightChange = { [weak self] in
            self?.updateSuggestionsToFieldSpacing()
        }
        // The root may host the field over this view, where a toast resting on the keyboard would sit under its glass
        toastController.keepAbove(bottomBar.composerView.inputTopGuide, spacing: AgentVCLayout.toastSpacingToComposer)
        view.addGestureRecognizer(composeDismissTap)
        if !isBottomBarHostedExternally {
            installBottomBarLocally()
        }
    }

    private func installBottomBarLocally() {
        guard bottomBar.superview !== view else { return }
        bottomBar.removeFromSuperview()
        // The list's bar always shows here, whatever a host that held it did with it
        bottomBar.isHidden = false
        bottomBar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(bottomBar)
        let bottom = bottomBar.bottomAnchor.constraint(
            equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -AgentThreadListLayout.localBottomBarBottomInset
        )
        bottom.priority = .defaultHigh
        localBottomBarConstraints = [
            bottomBar.leadingAnchor.constraint(equalTo: collectionView.leadingAnchor, constant: 28),
            bottomBar.trailingAnchor.constraint(equalTo: collectionView.trailingAnchor, constant: -28),
            bottomBar.bottomAnchor.constraint(lessThanOrEqualTo: view.keyboardLayoutGuide.topAnchor, constant: -12),
            bottom,
            bottomBar.heightAnchor.constraint(equalToConstant: AgentListBottomBar.height),
        ]
        NSLayoutConstraint.activate(localBottomBarConstraints)
    }

    private func configureDataSource() {
        let cellRegistration = UICollectionView.CellRegistration<AgentThreadCell, String> { [weak self] cell, indexPath, id in
            guard let self, let item = self.itemsById[id] else { return }
            // A cell whose deleted chat turned to dust shows again with the chat it takes next
            cell.contentView.isHidden = false
            cell.configure(
                with: item,
                activity: self.model.getActivityText(threadId: id),
                isUnread: self.model.isUnread(item.thread),
                now: self.getCurrentDate()
            )
            self.configureSeparator(of: cell, at: indexPath)
            cell.contextMenuConfigurationProvider = { [weak self] in
                self?.makeContextMenu(threadId: id)
            }
            cell.renameAction = { [weak self] in self?.showRename(threadId: id) }
            cell.pinAction = { [weak self] in self?.togglePinned(threadId: id) }
            cell.deleteAction = { [weak self] in self?.showDeleteConfirmation(threadId: id) }
            cell.onSwipeBegan = { [weak self, weak cell] in
                self?.closeSwipedRows(except: cell)
            }
        }
        let headerRegistration = UICollectionView.SupplementaryRegistration<AgentThreadSectionHeaderView>(
            elementKind: UICollectionView.elementKindSectionHeader
        ) { [weak self] header, _, indexPath in
            guard let self, self.sections.indices.contains(indexPath.section) else { return }
            header.configure(title: self.sections[indexPath.section].title)
            // A header whose title turned to dust shows again with the section it takes next
            header.isTitleHidden = false
            if Self.shouldUseScrollEdgeEffect {
                header.backgroundColor = .clear
            } else {
                header.backgroundColor = self.getBackgroundColor(for: self.tabTransitionProgress)
            }
        }
        // A chat's failure line, as the feed ends with one when it fails to refresh
        let failureRegistration = UICollectionView.CellRegistration<AgentSystemMessageCell, String> { [weak self] cell, _, _ in
            guard let self else { return }
            cell.configure(with: self.makePageFailureLine()) { [weak self] _ in self?.loadMore() }
            cell.accessibilityIdentifier = "AgentThreadListPageFailure"
        }
        dataSource = UICollectionViewDiffableDataSource(collectionView: collectionView) { collectionView, indexPath, id in
            switch id {
            case AgentThreadListSection.pageFailureItemId:
                return collectionView.dequeueConfiguredReusableCell(using: failureRegistration, for: indexPath, item: id)
            default:
                return collectionView.dequeueConfiguredReusableCell(using: cellRegistration, for: indexPath, item: id)
            }
        }
        dataSource.supplementaryViewProvider = { collectionView, _, indexPath in
            collectionView.dequeueConfiguredReusableSupplementary(using: headerRegistration, for: indexPath)
        }
    }

    /// What the failure of the chats says: without a network, that the device has no connection
    private var loadFailureText: String {
        model.loadErrorCode == .networkError ? AgentV2Copy.loadError(.networkError) : lang("$agent_chats_unavailable")
    }

    /// The failure with Retry as a link after the text, which waits while the list loads
    private func makePageFailureLine() -> AgentMessage {
        AgentMessage(
            role: .assistant,
            text: loadFailureText,
            isStreaming: false,
            controls: [AgentMessageControl(id: "retry-load", title: lang("Retry"), isEnabled: !model.isLoading)],
            renderingPolicy: .agentV2Safe,
            systemStyle: .failure
        )
    }

    /// Liquid Glass puts the header and the pinned day headers on the system's translucent, blurring top edge effect
    static var shouldUseScrollEdgeEffect: Bool {
        if #available(iOS 26.0, *), IOS_26_MODE_ENABLED { return true }
        return false
    }

    /// Without the edge effect, the top chrome and the pinned headers share the list's background, so they read as one
    /// solid band
    private func applyChromeBackground(_ color: UIColor) {
        navigationBarBackground?.backgroundColor = color
        if let headerBackdrop { updateCustomNavigationBarBackground(headerBackdrop, color: color) }
        guard !Self.shouldUseScrollEdgeEffect, let collectionView else { return }
        for header in collectionView.visibleSupplementaryViews(ofKind: UICollectionView.elementKindSectionHeader) {
            header.backgroundColor = color
        }
    }

    /// Shows the changed answering status on the visible rows; other rows pick it up when they are configured
    private func updateActivities(threadIds: Set<String>) {
        guard isViewLoaded, let collectionView else { return }
        for case let cell as AgentThreadCell in collectionView.visibleCells {
            guard let indexPath = collectionView.indexPath(for: cell),
                  let id = dataSource.itemIdentifier(for: indexPath),
                  threadIds.contains(id), !isLeaving(id) else { continue }
            cell.setActivity(model.getActivityText(threadId: id), animated: view.window != nil)
        }
    }

    /// The row of a chat being deleted, or gone from the list, keeps its status and unread dot, which its deletion
    /// clears just before the row leaves, so it turns to dust as it stood
    private func isLeaving(_ threadId: String) -> Bool {
        deletingThreadIds.contains(threadId) || !model.items.contains { $0.thread.id == threadId }
    }

    /// As in Telegram's chat list, a line separates the rows of a section, and none follows its last row. The line
    /// above a row lifted into a card or highlighted gives way, as its own does.
    private func configureSeparator(of cell: AgentThreadRowCell, at indexPath: IndexPath) {
        cell.isBottomSeparatorShown = sections.indices.contains(indexPath.section)
            && indexPath.item < sections[indexPath.section].itemIdentifiers.count - 1
        cell.followingRowEmphasis = getFollowingRowEmphasis(after: indexPath)
        cell.onEmphasisChange = { [weak self, weak cell] emphasis in
            guard let self, let cell, let indexPath = self.collectionView.indexPath(for: cell), indexPath.item > 0,
                  let previous = self.collectionView.cellForItem(at: IndexPath(item: indexPath.item - 1, section: indexPath.section))
                    as? AgentThreadRowCell else { return }
            previous.followingRowEmphasis = emphasis
        }
    }

    private func getFollowingRowEmphasis(after indexPath: IndexPath) -> CGFloat {
        let next = IndexPath(item: indexPath.item + 1, section: indexPath.section)
        return (collectionView.cellForItem(at: next) as? AgentThreadRowCell)?.emphasis ?? 0
    }

    // MARK: - Consent

    /// Chats load without consent; the first question, hint or recording asks for it in a sheet
    private func checkConsent() {
        consentTask = Task { [weak self] in
            guard let self else { return }
            do {
                let isAllowed = try await loadConsent()
                guard !Task.isCancelled else { return }
                consentTask = nil
                hasReadConsent = true
                if isAllowed {
                    showList()
                } else {
                    showListWithoutConsent()
                }
            } catch {
                guard !Task.isCancelled else { return }
                consentTask = nil
                if isSupportRequestPending {
                    isSupportRequestPending = false
                    AppActions.showError(error: error)
                }
                // The chats need no consent, so a failed lookup shows them as they show without it; what goes to the
                // Agent reads the consent again
                showListWithoutConsent()
            }
        }
    }

    private func showListWithoutConsent() {
        hasLoadedConsent = true
        collectionView.isHidden = false
        updateList()
        refresh()
        if isOnScreen { startRefreshTimer() }
    }

    /// Runs `action` once the Agent has consent, asking in the consent sheet first when it doesn't
    private func performWithConsent(
        onCancel: @escaping @MainActor () -> Void = {},
        action: @escaping @MainActor () -> Void
    ) {
        AgentConsentPrompt.run(
            from: self,
            isGiven: hasConsent,
            load: loadConsent,
            accept: acceptConsent,
            onGiven: { [weak self] in
                guard let self, !self.hasConsent else { return }
                self.showList()
            },
            onCancel: onCancel,
            action: action
        )
    }

    /// A recording goes to the Agent's transcription, so it starts once the Agent has consent: after the sheet, it
    /// starts hands-free, as the finger that held the microphone has let go. A list that went from the screen while
    /// the consent was read doesn't record, back or not.
    private func checkDictationConsent() -> Bool {
        guard !hasConsent else { return true }
        let disappearanceCount = disappearanceCount
        performWithConsent(action: { [weak self] in
            guard let self, self.disappearanceCount == disappearanceCount else { return }
            self.bottomBar.composerView.startDictationHandsFree()
        })
        return false
    }

    // MARK: - Limits

    private var inputLimitErrorCode: ApiAgentV2ErrorCode? {
        AgentV2Coordinator.inputLimitErrorCode(availability: availability, userQuota: userQuota)
    }

    private var userQuotaResetDate: Date? {
        userQuota.map { AgentV2DateParser.date($0.resetAt) }
    }

    /// Asks the server for the limits, which come back as updates
    private func loadInputLimits() {
        Task {
            async let availability: Void? = try? Api.getAgentV2Availability()
            async let userQuota: Void? = try? Api.getAgentV2UserQuota()
            _ = await (availability, userQuota)
        }
    }

    /// Dims the field while a limit blocks new questions, and brings it back as the limit resets
    private func updateInputLimit() {
        bottomBar.isInputBlockedByLimit = inputLimitErrorCode != nil
        limitExpiryTask?.cancel()
        let now = Date()
        let resetDates = [
            availability.resetAt.map { Date(timeIntervalSince1970: $0 / 1_000) },
            userQuotaResetDate,
        ].compactMap { $0 }.filter { $0 > now }
        guard let resetDate = resetDates.min() else {
            limitExpiryTask = nil
            return
        }
        limitExpiryTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(resetDate.timeIntervalSince(now)))
            guard !Task.isCancelled else { return }
            self?.updateInputLimit()
        }
    }

    private func showList() {
        hasConsent = true
        hasLoadedConsent = true
        hasReadConsent = true
        collectionView.isHidden = false
        updateList()
        refresh()
        loadInputLimits()
        if isOnScreen { startRefreshTimer() }
    }

    // MARK: - Refresh

    private func startRefreshTimer() {
        refreshTimer?.invalidate()
        guard hasLoadedConsent else { return }
        // The list stays current while it is on screen, without pull to refresh
        let interval = isSupportStreamOpen ? AgentThreadListLayout.supportStreamRefreshInterval : refreshInterval
        let timer = Timer(timeInterval: interval, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.isOnScreen, UIApplication.shared.applicationState == .active else { return }
                self.refresh()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        refreshTimer = timer
    }

    private func updateSupportEventsFollowing() {
        let shouldFollow = hasLoadedConsent && isOnScreen && !isInBackground && model.items.contains {
            $0.thread.support?.state == .waiting || $0.thread.support?.state == .operator
        }
        guard shouldFollow != isFollowingSupportEvents else { return }
        isFollowingSupportEvents = shouldFollow
        // A list that follows again learns the stream's state from its request
        if !shouldFollow {
            supportChangeTask?.cancel()
            supportChangeTask = nil
            setSupportStreamOpen(false)
        }
        requestSupportEvents(shouldFollow)
    }

    /// The requests go in order, so the stream ends as the latest one asks
    private func requestSupportEvents(_ isRequested: Bool) {
        let previous = supportEventsRequestTask
        let consumerId = supportEventsConsumerId
        supportEventsRequestTask = Task { [client] in
            await previous?.value
            await client.setSupportEventsRequested(consumerId: consumerId, isRequested: isRequested)
        }
    }

    /// The timer's wait depends on the stream's state, so a change of the state starts the wait again
    private func setSupportStreamOpen(_ isOpen: Bool) {
        guard isOpen != isSupportStreamOpen else { return }
        isSupportStreamOpen = isOpen
        if refreshTimer != nil { startRefreshTimer() }
    }

    /// Loads the chats
    private func refresh() {
        guard hasLoadedConsent else { return }
        if refreshTask != nil {
            needsRefresh = true
            return
        }
        refreshTask = Task { [weak self] in
            guard let self else { return }
            repeat {
                needsRefresh = false
                await model.refresh()
            } while needsRefresh && !Task.isCancelled
            refreshTask = nil
        }
    }

    /// A list on screen, as the suggestions before consent, stays as it is while its chats load, rather than giving way
    /// to the skeleton, which only a list with nothing to show yet has
    private var isKeepingShownList: Bool {
        hasLoadedConsent && !model.hasLoaded && dataSource.snapshot().numberOfItems > 0
    }

    /// The list loads its chats with nothing to show, not even the SDK's copy of them, and has the skeleton. While the
    /// copy is read the list shows nothing, so a list with a copy opens on its chats.
    private var isLoadingWithoutCopy: Bool {
        hasLoadedConsent && !model.hasLoaded && !isKeepingShownList && model.hasReadCachedThreads
    }

    private func updateList() {
        guard isViewLoaded else { return }
        let isKeepingShownList = isKeepingShownList
        sections = model.hasLoaded || isKeepingShownList
            ? model.sections(relativeTo: getCurrentDate())
            : []
        itemsById = Dictionary(model.items.map { ($0.thread.id, $0) }, uniquingKeysWith: { _, item in item })
        let oldSnapshot = dataSource.snapshot()
        let existingIds = Set(oldSnapshot.itemIdentifiers)
        var snapshot = ListSnapshot()
        snapshot.appendSections(sections.map(\.id))
        for section in sections {
            snapshot.appendItems(section.itemIdentifiers, toSection: section.id)
        }
        snapshot.reconfigureItems(snapshot.itemIdentifiers.filter { existingIds.contains($0) })
        let removedIds = existingIds.subtracting(snapshot.itemIdentifiers)
        let deletedIds = deletingThreadIds.intersection(removedIds)
        let shouldRemoveDeletedRows = !deletedIds.isEmpty
        deletingThreadIds.subtract(removedIds)
        let isAnimated = view.window != nil
        if isAnimated {
            dissolveRows(of: deletedIds)
            dissolveTitlesOfSections(emptiedBy: deletedIds, from: oldSnapshot, to: snapshot)
        }
        let isShowingSkeleton = isLoadingWithoutCopy
        let listAlpha: CGFloat = bottomBar.isEditing || shouldKeepSuggestionsForComposedChat ? 0 : 1
        let shouldRevealFromSkeleton = isAnimated && !isShowingSkeleton && skeletonView.isShowing
            && !UIAccessibility.isReduceMotionEnabled
        // A chat coming in, leaving or moving while the top of the list is on screen moves the rows as Telegram's list
        // does, a new day's header with them; scrolled down, the rows on screen stay where they are
        let isChangingRowsAtTop = isAnimated && oldSnapshot.numberOfItems > 0
            && !shouldRevealFromSkeleton && collectionView.alpha > 0.01
            && isListAtTop && Self.hasRowChanges(from: oldSnapshot, to: snapshot)
        if shouldRevealFromSkeleton {
            shouldMoveRowsOnSpring = false
            dataSource.apply(snapshot, animatingDifferences: false)
            collectionView.layoutIfNeeded()
            UIView.animate(withDuration: AgentThreadListSkeletonView.fadeDuration, delay: 0,
                           options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseInOut]) {
                self.collectionView.alpha = listAlpha
            }
        } else if isChangingRowsAtTop, UIAccessibility.isReduceMotionEnabled {
            // With Reduce Motion the list cross-fades into its new rows
            shouldMoveRowsOnSpring = false
            UIView.transition(
                with: collectionView,
                duration: AgentThreadListLayout.reducedMotionCrossfadeDuration,
                options: [.transitionCrossDissolve, .allowUserInteraction, .beginFromCurrentState]
            ) {
                self.dataSource.apply(snapshot, animatingDifferences: false)
            }
        } else if isAnimated, shouldRemoveDeletedRows, rowDissolveView != nil, !UIAccessibility.isReduceMotionEnabled {
            // A deleted chat's place holds while most of its dust drifts off, so the rows that stay don't run into it
            shouldMoveRowsOnSpring = false
            let positionsBefore = getShownPositions()
            dataSource.apply(snapshot, animatingDifferences: false)
            closeDissolvedGap(from: positionsBefore)
        } else if isAnimated, shouldMoveRowsOnSpring || shouldRemoveDeletedRows || isChangingRowsAtTop,
                  !UIAccessibility.isReduceMotionEnabled {
            // Telegram moves a pinned or unpinned chat to its place on its list's spring, the other rows making way,
            // and closes up a deleted chat's place on it
            shouldMoveRowsOnSpring = false
            UIView.animate(
                withDuration: AgentThreadListLayout.rowMoveDuration,
                delay: 0,
                usingSpringWithDamping: 1,
                initialSpringVelocity: 0,
                options: [.allowUserInteraction, .beginFromCurrentState]
            ) {
                self.dataSource.apply(snapshot, animatingDifferences: true)
            }
        } else {
            shouldMoveRowsOnSpring = false
            applyKeepingRowsOnScreen(snapshot, from: oldSnapshot)
        }
        updateVisibleSectionHeaders()
        // The failure stays, its Retry dimmed, while the list loads again
        loadErrorView.show(
            hasLoadedConsent && model.hasLoadFailed && model.items.isEmpty ? loadFailureText : nil,
            isRetrying: model.isLoading
        )
        setSuggestionsVisible(bottomBar.isEditing || shouldKeepSuggestionsForComposedChat, animated: isAnimated)
        if isShowingSkeleton {
            collectionView.layer.removeAllAnimations()
            collectionView.alpha = 0
            skeletonView.setVisible(listAlpha > 0, animated: false)
            collectionView.layoutIfNeeded()
            layoutSkeleton()
        } else if hasLoadedConsent {
            if !shouldRevealFromSkeleton { collectionView.alpha = listAlpha }
            skeletonView.setVisible(false, animated: view.window != nil)
        }
        if model.isLoading, !model.items.isEmpty, model.nextCursor != nil, loadMoreTask != nil {
            paginationIndicator.startAnimating()
        } else {
            paginationIndicator.stopAnimating()
        }
        updateSupportRequestAvailability()
        resolvePendingSupportRequest()
    }

    private func updateVisibleSectionHeaders() {
        // Reconfiguring items keeps their supplementary views, whose day titles depend on the current date
        let kind = UICollectionView.elementKindSectionHeader
        for indexPath in collectionView.indexPathsForVisibleSupplementaryElements(ofKind: kind) {
            guard sections.indices.contains(indexPath.section),
                  let header = collectionView.supplementaryView(forElementKind: kind, at: indexPath) as? AgentThreadSectionHeaderView else { continue }
            header.configure(title: sections[indexPath.section].title)
        }
    }

    /// Applies a change that came with the chats themselves, such as a chat moving up with a new message, at once, as
    /// Telegram's list does. At the top of the list the rows make way for a chat coming in above them; scrolled down,
    /// the rows on screen stay where they are, those under a chat that left closing up its place, and a drag or a
    /// fling goes on as it was.
    private func applyKeepingRowsOnScreen(_ snapshot: ListSnapshot, from oldSnapshot: ListSnapshot) {
        guard Self.hasRowChanges(from: oldSnapshot, to: snapshot), view.window != nil else {
            dataSource.apply(snapshot, animatingDifferences: false)
            return
        }
        collectionView.layoutIfNeeded()
        let anchor = findRowAnchor(for: snapshot, from: oldSnapshot)
        dataSource.apply(snapshot, animatingDifferences: false)
        guard let anchor else { return }
        collectionView.layoutIfNeeded()
        guard let indexPath = dataSource.indexPath(for: anchor.id),
              let frame = collectionView.layoutAttributesForItem(at: indexPath)?.frame else { return }
        var offset = frame.minY - anchor.y
        if !collectionView.isTracking, !collectionView.isDecelerating {
            // At rest the list doesn't bounce back on its own
            let inset = collectionView.adjustedContentInset
            let maxOffset = max(-inset.top, collectionView.contentSize.height + inset.bottom - collectionView.bounds.height)
            offset = min(maxOffset, max(-inset.top, offset))
        }
        guard abs(offset - collectionView.contentOffset.y) > 0.25 else { return }
        // Setting the offset itself, unlike `setContentOffset(_:animated:)`, keeps the drag or the fling going
        UIView.performWithoutAnimation {
            collectionView.contentOffset.y = offset
        }
    }

    /// The first row on screen that stays in place, with where on screen its top stays: up by the part of the screen
    /// the chats that left above it took. Nil at the top of the list, where the rows make way for chats coming in
    /// above them.
    private func findRowAnchor(for snapshot: ListSnapshot, from oldSnapshot: ListSnapshot) -> (id: String, y: CGFloat)? {
        let visibleTop = collectionView.contentOffset.y + collectionView.adjustedContentInset.top
        guard visibleTop > 0.5 else { return nil }
        var leavingIds = Set<String>()
        for change in snapshot.itemIdentifiers.difference(from: oldSnapshot.itemIdentifiers).inferringMoves() {
            if case .remove(_, let id, _) = change { leavingIds.insert(id) }
        }
        let rows = collectionView.indexPathsForVisibleItems.compactMap { indexPath -> (id: String, frame: CGRect)? in
            guard let id = dataSource.itemIdentifier(for: indexPath),
                  let frame = collectionView.layoutAttributesForItem(at: indexPath)?.frame,
                  frame.maxY > visibleTop else { return nil }
            return (id, frame)
        }.sorted { $0.frame.minY < $1.frame.minY }
        guard let anchor = rows.first(where: { !leavingIds.contains($0.id) }) else { return nil }
        let closedUp = rows.lazy
            .filter { leavingIds.contains($0.id) && $0.frame.minY < anchor.frame.minY }
            .reduce(CGFloat(0)) { $0 + $1.frame.maxY - max($1.frame.minY, visibleTop) }
        return (anchor.id, anchor.frame.minY - closedUp - collectionView.contentOffset.y)
    }

    /// The list shows its top, where rows coming in above push the others down
    private var isListAtTop: Bool {
        collectionView.contentOffset.y + collectionView.adjustedContentInset.top <= 0.5
    }

    /// Rows or sections come, go or move, rather than only change what they show
    private static func hasRowChanges(from oldSnapshot: ListSnapshot, to snapshot: ListSnapshot) -> Bool {
        snapshot.sectionIdentifiers != oldSnapshot.sectionIdentifiers
            || groupRowsBySection(of: snapshot) != groupRowsBySection(of: oldSnapshot)
    }

    private static func groupRowsBySection(of snapshot: ListSnapshot) -> [[String]] {
        snapshot.sectionIdentifiers.map { snapshot.itemIdentifiers(inSection: $0) }
    }

    /// Fades in the rows and section headers on screen that weren't in the list before, over the placeholders fading
    /// out under them
    private func revealRows(exceptItems existingIds: Set<String>, sections existingSections: Set<AgentThreadListSection.ID>) {
        let now = CACurrentMediaTime()
        func fadeIn(_ view: UIView) {
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 0
            fade.toValue = view.layer.opacity
            fade.duration = AgentThreadListSkeletonView.fadeDuration
            fade.beginTime = view.layer.convertTime(now, from: nil)
            fade.fillMode = .backwards
            fade.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            view.layer.add(fade, forKey: "agentSkeletonReveal")
        }
        for indexPath in collectionView.indexPathsForVisibleItems {
            guard let id = dataSource.itemIdentifier(for: indexPath), !existingIds.contains(id),
                  let cell = collectionView.cellForItem(at: indexPath) else { continue }
            fadeIn(cell)
        }
        let headerKind = UICollectionView.elementKindSectionHeader
        for indexPath in collectionView.indexPathsForVisibleSupplementaryElements(ofKind: headerKind) {
            guard sections.indices.contains(indexPath.section), !existingSections.contains(sections[indexPath.section].id),
                  let header = collectionView.supplementaryView(forElementKind: headerKind, at: indexPath) else { continue }
            fadeIn(header)
        }
    }

    // MARK: - Question field

    /// Shows a chat started while the list composes a question in the list's place, as the host's header continues
    /// into the chat's. Returns false when the host can't, and the list pushes the chat.
    public var presentComposedChat: ((UIViewController) -> Bool)?

    /// Where a question the list sends was asked
    private enum QuestionOrigin {
        case field
        case suggestion(AgentHint)

        var isField: Bool {
            if case .field = self { return true }
            return false
        }

        var entryPoint: ApiAgentV2EntryPoint? {
            guard case .suggestion(let hint) = self else { return nil }
            return .emptyState(hintId: hint.id, catalogVersion: hint.catalogVersion)
        }
    }

    /// Asks for consent first when the Agent doesn't have it: closing the sheet keeps the question in the field and
    /// sends nothing. The sheet takes the keyboard, so all of it shows; closed, a question typed in the field gets the
    /// keyboard back.
    private func sendQuestion(_ query: String, from origin: QuestionOrigin) {
        guard !query.isEmpty, navigationController != nil else { return }
        if let code = inputLimitErrorCode {
            bottomBar.composerView.showToast(ToastConfig(message: AgentV2Copy.error(code, resetAt: userQuotaResetDate)))
            return
        }
        let wasEditing = origin.isField && bottomBar.isEditing
        performWithConsent(onCancel: { [weak self] in
            if wasEditing { self?.bottomBar.focus() }
        }, action: { [weak self] in
            self?.startChat(query: query, from: origin)
        })
    }

    private func startChat(query: String, from origin: QuestionOrigin) {
        guard let navigationController else { return }
        let isComposing = self.isComposing
        // The question grows into the new chat's first bubble as the chat comes in, out of the field's text or the
        // suggestion tapped, which leaves the list meanwhile
        let sentSource = makeSentSource(from: origin)
        bottomBar.clearDraft()
        let chat = makeNewChat(query, origin.entryPoint)
        (chat as? AgentVC)?.openingSentSource = sentSource
        shouldKeepSuggestionsForComposedChat = isComposing && presentComposedChat != nil
        if shouldKeepSuggestionsForComposedChat {
            // The suggestions fade as they go down with the field, while the chat takes the list's place; the list's
            // threads stay away until the chat closes
            suggestionsView.isUserInteractionEnabled = false
            fadeSuggestionsAway()
        }
        // The host takes the keyboard from the field itself as it shows the chat in the list's place
        if shouldKeepSuggestionsForComposedChat, presentComposedChat?(chat) == true { return }
        bottomBar.resignEditing()
        if shouldKeepSuggestionsForComposedChat {
            shouldKeepSuggestionsForComposedChat = false
            setSuggestionsVisible(bottomBar.isEditing, animated: true)
        }
        navigationController.pushViewController(chat, animated: true)
    }

    /// What a question sent from `origin` grows out of, in the window: the field's text, or the suggestion's pill,
    /// which goes out of sight in the list
    private func makeSentSource(from origin: QuestionOrigin) -> AgentSentMessageSource? {
        guard let window = view.window else { return nil }
        switch origin {
        case .field:
            // A question of more than ten lines shows without the flight, as in a chat
            guard AgentSentMessageMorph.canFly(bottomBar.composerView.draftText, chatWidth: window.bounds.width) else {
                return nil
            }
            return bottomBar.composerView.makeSentTextPictureSource(in: window)
        case .suggestion(let hint):
            guard let button = suggestionsView.getButton(for: hint),
                  let source = AgentSentMessageSource.makeSuggestion(of: button, in: window) else { return nil }
            sentSuggestionButton?.alpha = 1
            sentSuggestionButton = button
            button.alpha = 0
            return source
        }
    }

    /// The chat takes the list's place in a crossfade of the whole screen, which would cut the suggestions' own fade
    /// short: a picture of them fades over it instead, in the window, going down with the field. A suggestion whose
    /// question grows into the chat is out of the picture, which is taken as the suggestions show after it went.
    private func fadeSuggestionsAway() {
        let suggestions = suggestionsView
        let duration: CFTimeInterval = 0.25
        guard let window = view.window, !suggestions.isHidden, suggestions.alpha > 0.01,
              !UIAccessibility.isReduceMotionEnabled,
              let picture = suggestions.snapshotView(afterScreenUpdates: sentSuggestionButton != nil) else {
            UIView.animate(withDuration: duration, delay: 0, options: [.beginFromCurrentState, .curveEaseOut, .allowUserInteraction]) {
                suggestions.alpha = 0
            }
            return
        }
        picture.frame = suggestions.convert(suggestions.bounds, to: window)
        picture.isUserInteractionEnabled = false
        picture.accessibilityElementsHidden = true
        window.addSubview(picture)
        suggestions.alpha = 0
        let field = bottomBar
        let fieldTop = field.convertAsShown(to: window).minY
        let start = CACurrentMediaTime()
        // The clock keeps itself until the picture is gone
        var clock: GlassMotionClock?
        clock = GlassMotionClock(frameRateRange: nil) { [weak picture, weak field, weak window] _ in
            let progress = min(1, (CACurrentMediaTime() - start) / duration)
            if let picture, let window {
                picture.alpha = 1 - (1 - (1 - progress) * (1 - progress))
                if let field {
                    let offset = field.convertAsShown(to: window).minY - fieldTop
                    picture.transform = CGAffineTransform(translationX: 0, y: max(0, offset))
                }
            }
            guard progress >= 1 || picture == nil else { return }
            picture?.removeFromSuperview()
            clock?.stop()
            clock = nil
        }
        clock?.start()
    }

    /// The suggestions coming on screen are a new pick, for the wallet as it is then
    private func pickSuggestions() {
        suggestionsTask?.cancel()
        suggestions = []
        suggestionsTask = Task { [weak self] in
            guard let self else { return }
            let loaded = (try? await loadSuggestions()) ?? []
            guard !Task.isCancelled else { return }
            suggestionsTask = nil
            suggestions = loaded
            configureSuggestions()
        }
        configureSuggestions()
    }

    /// Contact Support takes the last suggestion slot when shown
    private func configureSuggestions() {
        let isSupportVisible = AgentSupportRequest.isEntryVisible(client: client)
            && AgentSupportRequest.isEntryPointVisible(.agentChatListHint, client: client)
            && supportAvailability.isAllowed == true
        let hints = AgentSupportRequest.makeStarterHints(suggestions, isSupportVisible: isSupportVisible)
        suggestionsView.configure(with: hints) { [weak self] hint in
            guard let self else { return }
            if hint.isSupportRequest {
                confirmSupportRequest(from: .agentChatListHint)
            } else {
                sendQuestion(hint.prompt, from: .suggestion(hint))
            }
        }
        suggestionsHeightConstraint.constant = AgentHintsSectionView.calculateContentHeight(for: hints.count)
        suggestionsView.isHidden = !isShowingSuggestions || hints.isEmpty
        if isSupportRequestUnavailable {
            // A request the user has confirmed goes to Telegram support while the Agent can't hand it to an operator
            if isSupportRequestPending { AgentSupportRequest.openTelegramSupport() }
            isSupportRequestPending = false
            pendingSupportRequestDisappearanceCount = nil
            supportReportScreenshot = nil
            supportConfirmation?.dismiss(animated: false)
            supportConfirmation = nil
            releaseSuggestionsKeptForSupport()
        }
        updateSupportRequestAvailability()
    }

    // MARK: - Contact Support

    private var isSupportRequestUnavailable: Bool {
        !AgentSupportRequest.isEntryVisible(client: client) || supportAvailability.isUnavailable
    }

    private func refreshSupportAvailability() {
        supportAvailability.refresh(client: client) { [weak self] in
            self?.configureSuggestions()
            self?.resolvePendingSupportRequest()
        }
        configureSuggestions()
    }

    /// Contact Support can be asked for once the consent is known and, with consent, the server's chats have loaded
    private var canRequestSupport: Bool {
        !isSupportRequestUnavailable
            && supportAvailability.canRequest
            && hasLoadedConsent
            && (!hasConsent || model.serverListState == .loaded)
    }

    private func updateSupportRequestAvailability() {
        suggestionsView.isSupportRequestEnabled = canRequestSupport
        updateComposerSupportOffer(isShowingSuggestions: isShowingSuggestions)
        bottomBar.composerView.isSupportEnabled = canRequestSupport
        confirmPendingSupportRequest()
        if let supportConfirmation,
           supportConfirmationEntryPoint.map({ !AgentSupportRequest.isEntryPointVisible($0, client: client) }) == true {
            supportConfirmation.dismiss(animated: false)
            supportConfirmationCancel?()
        }
        AgentSupportRequest.findCallAction(in: supportConfirmation)?.isEnabled = canConfirmSupportRequest
    }

    /// The support sheet's Call goes while support can be asked for from the entry point the sheet opened from
    private var canConfirmSupportRequest: Bool {
        guard canRequestSupport, let entryPoint = supportConfirmationEntryPoint else { return canRequestSupport }
        return AgentSupportRequest.isEntryPointVisible(entryPoint, client: client)
    }

    /// The headset shows while the handoff status loads, but never while the config keeps support off: the check
    /// does not run then and leaves the status unknown
    private func updateComposerSupportOffer(isShowingSuggestions: Bool) {
        bottomBar.composerView.isSupportOffered = AgentSupportRequest.isEntryPointVisible(.agentChatListHeadset, client: client)
            && hasConsent
            && supportAvailability.isAllowed != false && !model.items.isEmpty && !isShowingSuggestions
    }

    /// Asks over `presenter`, as the settings' Support does before it takes the user to the Agent, whether to call an
    /// operator. Call runs `onConfirm`. With `screenshot`, the sheet asks whether to report a problem, and `onConfirm`
    /// gets the screenshot for the chat with support to put in its field, or nil when support takes no files, which
    /// the sheet then doesn't promise.
    public static func confirmSupportRequest(
        over presenter: UIViewController,
        screenshot: UIImage? = nil,
        onConfirm: @escaping (_ screenshot: UIImage?) -> Void
    ) {
        confirmSupportRequest(over: presenter, client: LiveAgentV2Client(), screenshot: screenshot, onConfirm: onConfirm)
    }

    static func confirmSupportRequest(
        over presenter: UIViewController,
        client: AgentV2Client,
        hasWalletAccount: @escaping () -> Bool = { AccountStore.account != nil },
        screenshot: UIImage? = nil,
        onConfirm: @escaping (_ screenshot: UIImage?) -> Void
    ) {
        guard preparingSupportConfirmation?.isClosed != false, presenter.presentedViewController == nil else { return }
        let closer = SupportConfirmationCloser(client: client)
        supportConfirmationCloser = closer
        let presentConfirmation = {
            (hasWalletAddresses: Bool, replyTime: ApiAgentV2SupportReplyTime?, attachedScreenshot: UIImage?) in
            let alert = AgentSupportRequest.makeConfirmation(
                hasWalletAddresses: hasWalletAddresses,
                isSeparateChat: true,
                isProblemReport: screenshot != nil,
                isScreenshotAttached: attachedScreenshot != nil,
                replyTime: replyTime,
                canConfirm: { AgentSupportRequest.isRequestVisible(isProblemReport: screenshot != nil, client: client) },
                onConfirm: { onConfirm(attachedScreenshot) }
            )
            presenter.present(alert, animated: true)
            closer.alert = alert
        }
        let isProblemReport = screenshot != nil
        preparingSupportConfirmation = closer
        Task { @MainActor in
            defer {
                if preparingSupportConfirmation === closer { preparingSupportConfirmation = nil }
            }
            // A shake asks nothing while the server takes no new requests, or can't say whether it does
            if isProblemReport {
                do {
                    guard try await client.supportHandoffStatus() != .disabled else { return }
                } catch {
                    return
                }
            }
            // Its screenshot goes only where support takes files: elsewhere the report goes without it
            var isScreenshotAccepted = false
            if isProblemReport {
                isScreenshotAccepted = (try? await client.supportAttachmentsStatus()) == .available
            }
            let hasConsent = client.isConsentKnownGiven ? true : try? await client.consent()
            // The SDK reads it from the capabilities it keeps, so the sheet waits little for a server it must ask
            let replyTimeTask = Task { try? await client.supportReplyTime() }
            let replyTime = await replyTimeTask.value(timeout: SUPPORT_REPLY_TIME_TIMEOUT) ?? nil
            guard !closer.isClosed, presenter.presentedViewController == nil,
                  AgentSupportRequest.isRequestVisible(isProblemReport: isProblemReport, client: client)
            else { return }
            let attachedScreenshot = isScreenshotAccepted ? screenshot : nil
            presentConfirmation((hasConsent ?? true) && hasWalletAccount(), replyTime, attachedScreenshot)
        }
    }

    /// Calls an operator the user has already agreed to, as the settings' Support asks before it shows the list, once
    /// support can be asked for and the list is on screen. A problem report's `screenshot` goes to the chat this request
    /// opens, and nowhere if it opens none.
    public func requestSupport(screenshot: UIImage? = nil) {
        supportReportScreenshot = nil
        guard !isSupportRequestUnavailable else {
            AgentSupportRequest.openTelegramSupport()
            return
        }
        supportReportScreenshot = screenshot
        isSupportRequestPending = true
        isPendingSupportRequestFromSuggestion = false
        if isViewLoaded {
            refreshSupportAvailability()
            if !hasLoadedConsent, consentTask == nil { checkConsent() }
        }
        // The list may have just come on screen with the Agent's tab, popped to in the same pass: the chat comes in once
        // the list's screen has settled, over it as from the list, the list's field turning into the chat's
        DispatchQueue.main.async { [weak self] in
            self?.confirmPendingSupportRequest()
        }
    }

    private func confirmPendingSupportRequest() {
        guard isSupportRequestPending else { return }
        guard model.serverListState != .failed else {
            isSupportRequestPending = false
            supportReportScreenshot = nil
            AppActions.showError(error: DisplayError(text: lang("$agent_chats_unavailable")))
            return
        }
        guard canRequestSupport, viewIfLoaded?.window != nil,
              presentedViewController == nil else { return }
        isSupportRequestPending = false
        startSupportRequest()
    }

    /// The sheet asks first, as Contact Support does. Over a new chat's suggestions it keeps them in place, the keyboard
    /// away, so Call takes the user on from where they were, as a question does, and Cancel gives the keyboard back.
    /// It closes, and Call sends nothing, once the config takes `entryPoint` away.
    private func confirmSupportRequest(from entryPoint: AgentSupportEntryPoint) {
        guard canRequestSupport, presentedViewController == nil else { return }
        let wasComposing = isComposing && bottomBar.isEditing
        if wasComposing {
            shouldKeepSuggestionsForComposedChat = true
            // Given up before the sheet, the keyboard doesn't come back as the sheet goes
            bottomBar.resignEditing()
        }
        let restoreComposing = { [weak self] in
            guard let self, wasComposing, shouldKeepSuggestionsForComposedChat else { return }
            bottomBar.focus()
        }
        let alert = AgentSupportRequest.makeConfirmation(
            hasWalletAddresses: hasConsent && hasWalletAccount(),
            isSeparateChat: true,
            replyTime: supportAvailability.replyTime,
            canConfirm: { [weak self] in self?.canConfirmSupportRequest == true },
            onCancel: restoreComposing
        ) { [weak self] in
            self?.isPendingSupportRequestFromSuggestion = true
            self?.supportReportScreenshot = nil
            self?.startSupportRequest()
        }
        supportConfirmation = alert
        supportConfirmationEntryPoint = entryPoint
        supportConfirmationCancel = restoreComposing
        presentConfirmation(alert, self)
    }

    private func startSupportRequest() {
        pendingSupportRequestDisappearanceCount = disappearanceCount
        resolvePendingSupportRequest()
    }

    /// Opens the chat support has, active last, or a new chat that asks for support, once the server's chats have
    /// loaded: the SDK's copy may lack the chat support has. A list that fails to load drops the request, and a shake's
    /// screenshot goes to the chat the request opens alone.
    private func resolvePendingSupportRequest() {
        guard !isSupportRequestUnavailable else {
            pendingSupportRequestDisappearanceCount = nil
            supportReportScreenshot = nil
            return
        }
        guard supportAvailability.canRequest else { return }
        guard let requestDisappearanceCount = pendingSupportRequestDisappearanceCount else { return }
        guard requestDisappearanceCount == disappearanceCount else {
            pendingSupportRequestDisappearanceCount = nil
            supportReportScreenshot = nil
            return
        }
        switch model.serverListState {
        case .loading:
            return
        case .failed:
            pendingSupportRequestDisappearanceCount = nil
            supportReportScreenshot = nil
            releaseSuggestionsKeptForSupport()
        case .loaded:
            pendingSupportRequestDisappearanceCount = nil
            guard let navigationController else {
                supportReportScreenshot = nil
                releaseSuggestionsKeptForSupport()
                return
            }
            let chat = model.supportThread.map { makeThreadChat($0, false) } ?? makeSupportChat()
            (chat as? AgentSupportReportReceiving)?.supportReportScreenshot = supportReportScreenshot
            supportReportScreenshot = nil
            if model.supportThread == nil, isPendingSupportRequestFromSuggestion {
                // The request's bubble grows out of Contact Support as the new chat comes in
                let source = makeSupportRequestSource()
                (chat as? AgentVC)?.openingSentSource = source
            }
            let supportState = model.supportThread.map { AgentSupportPresentation.getState(for: $0.support) }
            setFieldPlaceholder(for: supportState ?? .waiting)
            // Over a new chat's suggestions, the chat takes the list's place as a question's chat does
            if shouldKeepSuggestionsForComposedChat, model.supportThread == nil, presentComposedChat != nil {
                suggestionsView.isUserInteractionEnabled = false
                fadeSuggestionsAway()
                if presentComposedChat?(chat) == true { return }
            }
            bottomBar.resignEditing()
            releaseSuggestionsKeptForSupport()
            keepSuggestionsInPlaceForNavigation()
            navigationController.pushViewController(chat, animated: true)
        }
    }

    /// The suggestions kept behind the support sheet follow the field again, once no chat takes their place
    private func releaseSuggestionsKeptForSupport() {
        guard shouldKeepSuggestionsForComposedChat else { return }
        shouldKeepSuggestionsForComposedChat = false
        setSuggestionsVisible(bottomBar.isEditing, animated: true)
    }

    /// Contact Support among the suggestions, which the request's bubble grows out of in the new chat, as a suggestion's
    /// question does; it goes out of sight in the list
    private func makeSupportRequestSource() -> AgentSentMessageSource? {
        guard let window = view.window, let button = suggestionsView.getButton(for: .supportRequest),
              let source = AgentSentMessageSource.makeSuggestion(of: button, in: window) else { return nil }
        sentSuggestionButton?.alpha = 1
        sentSuggestionButton = button
        button.alpha = 0
        return source
    }

    /// Pins the suggestions above the question field wherever its host places it, so they move with it as the
    /// keyboard comes and goes. The field may live in another view, which the constraint reaches through their common
    /// ancestor; it goes away with the field when the field leaves that hierarchy.
    private func attachSuggestionsToField() {
        guard suggestionsNavigationBottomConstraint == nil else { return }
        if let constraint = suggestionsToFieldConstraint, constraint.isActive { return }
        guard let window = view.window, bottomBar.window === window else { return }
        let constraint = suggestionsView.bottomAnchor.constraint(equalTo: bottomBar.topAnchor)
        suggestionsToFieldConstraint = constraint
        updateSuggestionsToFieldSpacing()
        constraint.isActive = true
        UIView.performWithoutAnimation { view.layoutIfNeeded() }
    }

    /// UIKit moves the departing screen into its transition container. The external toolbar stays behind, so its
    /// cross-hierarchy constraint no longer holds the suggestions; they keep their place inside the moving screen.
    private func keepSuggestionsInPlaceForNavigation() {
        guard isBottomBarHostedExternally, isShowingSuggestions, !shouldKeepSuggestionsForComposedChat,
              suggestionsNavigationBottomConstraint == nil, suggestionsView.bounds.height > 0 else { return }
        let bottomInset = view.bounds.maxY - suggestionsView.frame.maxY
        suggestionsToFieldConstraint?.isActive = false
        let constraint = suggestionsView.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -bottomInset)
        suggestionsNavigationBottomConstraint = constraint
        constraint.isActive = true
    }

    /// A field taller than the bar, with several lines of text, reaches above it
    private func updateSuggestionsToFieldSpacing() {
        guard let constraint = suggestionsToFieldConstraint else { return }
        let constant = -AgentThreadListLayout.suggestionsToField - (bottomBar.fieldHeight - AgentListBottomBar.height)
        guard constraint.constant != constant else { return }
        constraint.constant = constant
        guard constraint.isActive, isShowingSuggestions, view.window != nil else { return }
        UIView.animate(withDuration: 0.25, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.view.layoutIfNeeded()
        }
    }

    /// An empty list shows the suggestions, or its failure when the chats failed to load; composing gives the
    /// suggestions the whole screen
    private func setSuggestionsVisible(_ isEditing: Bool, animated: Bool) {
        let shouldHideList = isEditing
        let isKeepingShownList = isKeepingShownList
        let isLoadingList = isLoadingWithoutCopy
        // A list on screen keeps its suggestions while the chats load
        let isEmpty = model.hasLoaded && model.items.isEmpty && !model.hasLoadFailed
            || isKeepingShownList && isShowingSuggestions && !isComposing
        let isVisible = hasLoadedConsent && (isEditing || isEmpty)
        // Beside the field the headset offers support once the list has chats, grey until support can be called; without
        // them and while a question is written, the suggestions offer it
        updateComposerSupportOffer(isShowingSuggestions: isVisible)
        if isLoadingList { skeletonView.setVisible(!shouldHideList, animated: animated) }
        if isVisible { attachSuggestionsToField() }
        guard isShowingSuggestions != isVisible || isComposing != shouldHideList else { return }
        let wasShowingSuggestions = isShowingSuggestions
        isComposing = shouldHideList
        isShowingSuggestions = isVisible
        if isVisible {
            if !wasShowingSuggestions { pickSuggestions() }
            closeSwipedRows(except: nil)
        }
        suggestionsView.isHidden = suggestionsHeightConstraint.constant == 0
        suggestionsView.isUserInteractionEnabled = isVisible
        collectionView.accessibilityElementsHidden = shouldHideList
        loadErrorView.accessibilityElementsHidden = shouldHideList
        let updates = {
            self.collectionView.alpha = shouldHideList || isLoadingList ? 0 : 1
            self.loadErrorView.alpha = shouldHideList ? 0 : 1
            self.suggestionsView.alpha = isVisible ? 1 : 0
            self.suggestionsView.transform = isVisible ? .identity : CGAffineTransform(translationX: 0, y: 24)
        }
        guard animated, !UIAccessibility.isReduceMotionEnabled else {
            updates()
            suggestionsView.isHidden = !isVisible || suggestionsHeightConstraint.constant == 0
            return
        }
        if isVisible, !wasShowingSuggestions {
            suggestionsView.transform = CGAffineTransform(translationX: 0, y: 24)
        }
        UIView.animate(withDuration: 0.3, delay: 0, usingSpringWithDamping: 1, initialSpringVelocity: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            updates()
        } completion: { [weak self] _ in
            guard let self, !self.isShowingSuggestions else { return }
            self.suggestionsView.isHidden = true
        }
    }

    // MARK: - Thread actions

    private func closeSwipedRows(except cell: AgentThreadCell?) {
        for case let visible as AgentThreadCell in collectionView.visibleCells where visible !== cell {
            visible.closeSwipeActions(animated: true)
        }
    }

    private func makeContextMenu(threadId: String) -> ContextMenuConfiguration? {
        guard let thread = itemsById[threadId]?.thread else { return nil }
        let isPinned = thread.isPinned == true
        var style = ContextMenuStyle.default
        style.sourceSpacing = AgentThreadMenuMetrics.menuSpacing
        style.panelCornerRadius = AgentThreadMenuMetrics.menuCornerRadius
        return ContextMenuConfiguration(
            rootPage: ContextMenuPage(items: [
                .action(ContextMenuAction(title: lang("Rename"), icon: .system("pencil.line")) { [weak self] in
                    self?.showRename(threadId: threadId)
                }),
                .action(ContextMenuAction(
                    title: lang(isPinned ? "Unpin" : "Pin"), icon: .system(isPinned ? "pin.slash" : "pin")
                ) { [weak self] in
                    self?.togglePinned(threadId: threadId)
                }),
                .separator,
                .action(ContextMenuAction(
                    title: lang("Delete"), icon: .system("trash"), role: .destructive
                ) { [weak self] in
                    self?.showDeleteConfirmation(threadId: threadId)
                })
            ]),
            backdrop: .untintedBlur(
                radius: AgentThreadMenuMetrics.backdropBlurRadius,
                dimAlpha: AgentThreadMenuMetrics.backdropDimAlpha
            ),
            backdropTintColor: AgentThreadMenuMetrics.backdropTint,
            style: style
        )
    }

    private func togglePinned(threadId: String) {
        guard let thread = itemsById[threadId]?.thread else { return }
        shouldMoveRowsOnSpring = true
        Task { [model] in await model.setPinned(thread, isPinned: thread.isPinned != true) }
    }

    private func showRename(threadId: String) {
        guard let thread = itemsById[threadId]?.thread, presentedViewController == nil else { return }
        let alert = UIAlertController(title: lang("Rename Chat"), message: nil, preferredStyle: .alert)
        alert.addTextField { field in
            field.text = AgentChatTitleLimit.limiting(thread.title ?? "")
            field.placeholder = lang("New Chat")
            field.autocapitalizationType = .sentences
            field.clearButtonMode = .whileEditing
            field.returnKeyType = .done
            // The count of the title's characters near the server's limit, which a longer title is cut at
            let counter = UILabel()
            counter.font = .preferredFont(forTextStyle: .footnote)
            counter.adjustsFontForContentSizeCategory = true
            counter.textColor = .secondaryLabel
            field.rightView = counter
            field.rightViewMode = .always
            let updateCounter = { [weak counter] (field: UITextField) in
                counter?.text = AgentChatTitleLimit.counterText(for: field.text ?? "")
                counter?.sizeToFit()
            }
            updateCounter(field)
            AgentChatTitleFieldLimiter.attach(to: field, onChange: updateCounter)
        }
        alert.addAction(UIAlertAction(title: lang("Cancel"), style: .cancel))
        let save = UIAlertAction(title: lang("Save"), style: .default) { [weak alert, model] _ in
            let title = alert?.textFields?.first?.text ?? ""
            Task { await model.rename(thread, title: title) }
        }
        alert.addAction(save)
        alert.preferredAction = save
        alert.view.tintColor = .tintColor
        present(alert, animated: true)
    }

    /// Hands the rows of the deleted chats `threadIds` on screen to the dissolve view, which turns them to dust where they
    /// stand, or fades them out with Reduce Motion, and hides their cells as the rows that stay close the gap
    private func dissolveRows(of threadIds: Set<String>) {
        for threadId in threadIds {
            guard let indexPath = dataSource.indexPath(for: threadId),
                  let cell = collectionView.cellForItem(at: indexPath) else { continue }
            let visibleFrame = cell.frame.intersection(collectionView.bounds)
            guard !visibleFrame.isNull, visibleFrame.width >= 1, visibleFrame.height >= 1 else { continue }
            let image = makeRowImage(of: cell, in: visibleFrame.offsetBy(dx: -cell.frame.minX, dy: -cell.frame.minY))
            let dissolveView = rowDissolveView ?? makeRowDissolveView()
            dissolveView.dissolve(image, at: collectionView.convert(visibleFrame, to: dissolveView))
            cell.contentView.isHidden = true
        }
    }

    /// The row as it shows, drawn from its layers, as the dust takes 8-bit sRGB. The layers leave out the Metal top of
    /// a chat's status, which is drawn from the screen over them.
    private func makeRowImage(of cell: UICollectionViewCell, in rect: CGRect) -> UIImage {
        let format = UIGraphicsImageRendererFormat.preferred()
        format.scale = max(1, cell.traitCollection.displayScale)
        format.opaque = false
        format.preferredRange = .standard
        let top = (cell as? AgentThreadCell)?.activityIndicatorView
        return UIGraphicsImageRenderer(bounds: rect, format: format).image { context in
            cell.layer.render(in: context.cgContext)
            guard let top, top.isAnimating, top.window != nil, getShownAlpha(of: top, in: cell) > 0.01 else { return }
            top.drawHierarchy(in: top.convert(top.bounds, to: cell), afterScreenUpdates: false)
        }
    }

    private func getShownAlpha(of view: UIView, in ancestor: UIView) -> CGFloat {
        var alpha: CGFloat = 1
        var current: UIView? = view
        while let shown = current, shown !== ancestor {
            if shown.isHidden { return 0 }
            alpha *= shown.alpha
            current = shown.superview
        }
        return alpha
    }

    /// A section whose chats on screen were all deleted goes with them, its title, a day or Pinned, turning to dust
    /// with its last rows rather than fading out as the rows that stay close the gap
    private func dissolveTitlesOfSections(
        emptiedBy threadIds: Set<String>,
        from oldSnapshot: ListSnapshot,
        to snapshot: ListSnapshot
    ) {
        guard !threadIds.isEmpty else { return }
        let keptSections = Set(snapshot.sectionIdentifiers)
        let kind = UICollectionView.elementKindSectionHeader
        for (index, sectionId) in oldSnapshot.sectionIdentifiers.enumerated() where !keptSections.contains(sectionId) {
            let items = oldSnapshot.itemIdentifiers(inSection: sectionId)
            guard !items.isEmpty, items.allSatisfy(threadIds.contains),
                  let header = collectionView.supplementaryView(
                      forElementKind: kind, at: IndexPath(item: 0, section: index)
                  ) as? AgentThreadSectionHeaderView else { continue }
            let title = header.titleView
            let visibleFrame = title.convert(title.bounds, to: collectionView).intersection(collectionView.bounds)
            guard !title.isHidden, !visibleFrame.isNull, visibleFrame.width >= 1, visibleFrame.height >= 1 else { continue }
            let image = title.makeLayerImage(
                of: collectionView.convert(visibleFrame, to: title),
                scale: max(1, title.traitCollection.displayScale),
                range: .standard
            )
            let dissolveView = rowDissolveView ?? makeRowDissolveView()
            dissolveView.dissolve(image, at: collectionView.convert(visibleFrame, to: dissolveView))
            header.isTitleHidden = true
        }
    }

    private enum ShownElement: Hashable {
        case row(String)
        case header(AgentThreadListSection.ID)
    }

    /// Where the rows and day headers on screen stand, from the top of the list's bounds
    private func getShownPositions() -> [ShownElement: CGFloat] {
        var positions: [ShownElement: CGFloat] = [:]
        for (element, view) in getShownElements() {
            positions[element] = view.frame.minY - collectionView.contentOffset.y
        }
        return positions
    }

    private func getShownElements() -> [(ShownElement, UIView)] {
        let snapshot = dataSource.snapshot()
        var elements: [(ShownElement, UIView)] = []
        for indexPath in collectionView.indexPathsForVisibleItems {
            guard let id = dataSource.itemIdentifier(for: indexPath),
                  let cell = collectionView.cellForItem(at: indexPath) else { continue }
            elements.append((.row(id), cell))
        }
        let kind = UICollectionView.elementKindSectionHeader
        for indexPath in collectionView.indexPathsForVisibleSupplementaryElements(ofKind: kind) {
            guard snapshot.sectionIdentifiers.indices.contains(indexPath.section),
                  let header = collectionView.supplementaryView(forElementKind: kind, at: indexPath) else { continue }
            elements.append((.header(snapshot.sectionIdentifiers[indexPath.section]), header))
        }
        return elements
    }

    /// Moves the rows and headers that stay from where they stood, `positionsBefore`, to where they are now, once the
    /// dust has had its time, on the list's curve. A row that has just come into view moves with the one above it.
    private func closeDissolvedGap(from positionsBefore: [ShownElement: CGFloat]) {
        collectionView.layoutIfNeeded()
        let offset = collectionView.contentOffset.y
        let now = CACurrentMediaTime()
        // Each deletion has its own key, so a gap closing on one that is still closing adds to it
        let key = "agentDissolvedGap." + UUID().uuidString
        var shift: CGFloat = 0
        for (element, view) in getShownElements().sorted(by: { $0.1.frame.minY < $1.1.frame.minY }) {
            if let before = positionsBefore[element] {
                shift = before - (view.frame.minY - offset)
            }
            guard abs(shift) > 0.5 else { continue }
            let animation = CABasicAnimation(keyPath: "position")
            animation.isAdditive = true
            animation.fromValue = NSValue(cgPoint: CGPoint(x: 0, y: shift))
            animation.toValue = NSValue(cgPoint: .zero)
            animation.beginTime = view.layer.convertTime(now, from: nil) + AgentThreadListLayout.dissolvedGapCloseDelay
            animation.fillMode = .backwards
            animation.duration = AgentThreadListLayout.rowMoveDuration
            animation.timingFunction = CAMediaTimingFunction(controlPoints: 0.23, 1, 0.32, 1)
            view.layer.add(animation, forKey: key)
        }
    }

    private func makeRowDissolveView() -> DustDissolveView {
        let dissolveView = DustDissolveView(frame: collectionView.frame)
        dissolveView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        dissolveView.onEmpty = { [weak self, weak dissolveView] in
            guard let self, let dissolveView, rowDissolveView === dissolveView else { return }
            dissolveView.removeFromSuperview()
            rowDissolveView = nil
        }
        view.insertSubview(dissolveView, aboveSubview: collectionView)
        rowDissolveView = dissolveView
        return dissolveView
    }

    private func showDeleteConfirmation(threadId: String) {
        guard let thread = itemsById[threadId]?.thread, presentedViewController == nil else { return }
        let alert = UIAlertController(
            title: lang("Delete Chat?"),
            message: lang("$agent_delete_chat_confirmation"),
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: lang("Cancel"), style: .cancel))
        alert.addAction(UIAlertAction(title: lang("Delete"), style: .destructive) { [weak self, model] _ in
            self?.deletingThreadIds.insert(thread.id)
            Task { [weak self] in
                await model.delete(thread)
                // A chat whose deletion failed stays, and its row shows its status and unread dot again
                guard let self, self.deletingThreadIds.remove(thread.id) != nil else { return }
                self.handleThreadReadStateChange()
            }
        })
        present(alert, animated: true)
    }
}

extension AgentThreadListVC: UIGestureRecognizerDelegate {
    @objc private func endComposing() {
        guard isComposing else { return }
        bottomBar.resignEditing()
        view.window?.endEditing(true)
    }

    /// Suggestions and the spinning top keep their own touches; anywhere else on the new chat's screen ends composing
    public func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard gestureRecognizer === composeDismissTap else { return true }
        guard isComposing else { return false }
        var view = touch.view
        while let current = view, current !== self.view {
            if current is UIControl || current is AgentSpinningTopView || current === bottomBar {
                return false
            }
            view = current.superview
        }
        return true
    }
}

extension AgentThreadListVC: UICollectionViewDelegate {
    public func scrollViewDidScroll(_ scrollView: UIScrollView) {
        updateHeaderBackdrop()
        layoutSkeleton()
    }

    /// The band shows once rows pass under the header, and reaches under the day header's place once the list has
    /// scrolled past the first day header's own place
    private func updateHeaderBackdrop() {
        guard let headerBackdrop, isViewLoaded, let collectionView else { return }
        // The visible list's top in the list's content, 0 at rest
        let top = collectionView.contentOffset.y + collectionView.adjustedContentInset.top
        let alpha = min(1, max(0, top / Self.headerBackdropFadeDistance))
        if headerBackdrop.alpha != alpha { headerBackdrop.alpha = alpha }
        let isExtended = getFirstDayHeaderRestingMinY().map { top >= $0 - 0.5 } ?? false
        let extensionHeight = isExtended ? Self.headerBackdropDayHeaderExtension : 0
        setCustomNavigationBarBackgroundExtension(headerBackdrop, extensionHeight)
    }

    /// How far the rows scroll under the header before its band is fully there
    private static let headerBackdropFadeDistance: CGFloat = 12
    /// The band reaches this far further down under a day header, past it a little, so the header sits on the band's
    /// denser part and the rows fade out under it
    private static let headerBackdropDayHeaderExtension: CGFloat = AgentThreadSectionHeaderView.height + 16

    /// Where the first day header sits in the list when it isn't pinned: right above its section's first row
    private func getFirstDayHeaderRestingMinY() -> CGFloat? {
        guard collectionView.numberOfSections > 0, collectionView.numberOfItems(inSection: 0) > 0,
              let firstRow = collectionView.layoutAttributesForItem(at: IndexPath(item: 0, section: 0)) else {
            return nil
        }
        return firstRow.frame.minY - AgentThreadSectionHeaderView.height
    }

    public func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        collectionView.deselectItem(at: indexPath, animated: true)
        guard let id = dataSource.itemIdentifier(for: indexPath) else { return }
        if let cell = collectionView.cellForItem(at: indexPath) as? AgentThreadCell, cell.isShowingSwipeActions {
            cell.closeSwipeActions(animated: true)
            return
        }
        view.endEditing(true)
        guard let thread = itemsById[id]?.thread else { return }
        let chat = makeThreadChat(thread, model.isShowingCachedThreads)
        setFieldPlaceholder(for: AgentSupportPresentation.getState(for: thread.support))
        guard let navigationController else { return }
        // The row stays lit until the chat has slid in
        let row = collectionView.cellForItem(at: indexPath) as? AgentThreadRowCell
        row?.isHighlightHeld = true
        keepSuggestionsInPlaceForNavigation()
        navigationController.pushViewController(chat, animated: true)
        let accepted = navigationController.transitionCoordinator?.animate(alongsideTransition: nil) { [weak row] _ in
            row?.isHighlightHeld = false
        } ?? false
        if !accepted { row?.isHighlightHeld = false }
    }

    /// The field takes the placeholder of the chat it widens into at once, as the chat's composer shows it
    private func setFieldPlaceholder(for supportState: AgentSupportState) {
        bottomBar.composerView.placeholder = AgentSupportPresentation.getComposerPlaceholder(for: supportState)
    }

    /// The next page loads as the last rows come on screen; one that failed loads again from its failure line's Retry
    public func collectionView(_ collectionView: UICollectionView, willDisplay cell: UICollectionViewCell, forItemAt indexPath: IndexPath) {
        guard model.nextCursor != nil, !model.isLoading, !model.hasPageLoadFailed,
              let id = dataSource.itemIdentifier(for: indexPath),
              model.items.suffix(5).contains(where: { $0.thread.id == id }) else { return }
        loadMore()
    }

    private func loadMore() {
        guard loadMoreTask == nil else { return }
        loadMoreTask = Task { [weak self] in
            guard let self else { return }
            await model.loadMore()
            loadMoreTask = nil
            updateList()
        }
    }

    public func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        closeSwipedRows(except: nil)
    }
}

/// A day or "Pinned" header of the thread list. It stays at the top while its rows scroll by.
final class AgentThreadSectionHeaderView: UICollectionReusableView {
    static let height: CGFloat = 39
    private static let titleTop: CGFloat = 8
    private static let titleHeight: CGFloat = 22

    private let label = UILabel()

    override init(frame: CGRect) {
        super.init(frame: frame)
        label.translatesAutoresizingMaskIntoConstraints = false
        label.accessibilityTraits = .header
        addSubview(label)
        let height = heightAnchor.constraint(equalToConstant: Self.height)
        height.priority = UILayoutPriority(999)
        NSLayoutConstraint.activate([
            height,
            label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: AgentThreadRowMetrics.horizontalInset),
            label.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -AgentThreadRowMetrics.horizontalInset),
            label.topAnchor.constraint(equalTo: topAnchor, constant: Self.titleTop),
            label.heightAnchor.constraint(equalToConstant: Self.titleHeight),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// Above the band the list draws under the header, which lies over the rows
    override func apply(_ layoutAttributes: UICollectionViewLayoutAttributes) {
        super.apply(layoutAttributes)
        layer.zPosition = AgentThreadSectionHeaderView.zPosition
    }

    static let zPosition: CGFloat = 2

    /// The title, drawn into the dust it turns to as its section's last chat is deleted
    var titleView: UIView { label }

    /// Hidden while the title turns to dust, until the header shows a section again
    var isTitleHidden: Bool {
        get { label.isHidden }
        set { label.isHidden = newValue }
    }

    func configure(title: String) {
        label.attributedText = NSAttributedString(string: title, attributes: [
            .font: UIFont.systemFont(ofSize: 17, weight: .semibold),
            .foregroundColor: AgentThreadRowMetrics.headerTextColor,
        ])
    }
}

/// Keeps a chat's title being edited within the server's limit as Android's length filter does: an edit puts in only
/// what fits, and the title around it stays whole. Text composed with the keyboard's marked text is cut once committed.
@MainActor
private final class AgentChatTitleFieldLimiter: NSObject, UITextFieldDelegate {
    private let onChange: (UITextField) -> Void
    /// The title as the last edit left it, which a committed composition is told apart from
    private var committedText: String
    private var isInsertingFittingText = false

    /// Limits the edits of `field`, which keeps the limiter, and calls `onChange` after each
    static func attach(to field: UITextField, onChange: @escaping (UITextField) -> Void) {
        let limiter = AgentChatTitleFieldLimiter(text: field.text ?? "", onChange: onChange)
        field.delegate = limiter
        field.addAction(UIAction { action in
            guard let field = action.sender as? UITextField else { return }
            limiter.handleEditingChanged(field)
        }, for: .editingChanged)
    }

    private init(text: String, onChange: @escaping (UITextField) -> Void) {
        committedText = text
        self.onChange = onChange
    }

    /// UIKit asks with the range an edit replaces and its text, a paste's included, so the caret plays no part
    func textField(
        _ textField: UITextField, shouldChangeCharactersIn range: NSRange, replacementString string: String
    ) -> Bool {
        guard !isInsertingFittingText, textField.markedTextRange == nil else { return true }
        let fitting = AgentChatTitleLimit.fitting(string, replacing: range, in: textField.text ?? "")
        guard fitting != string else { return true }
        if !fitting.isEmpty,
           let start = textField.position(from: textField.beginningOfDocument, offset: range.location),
           let end = textField.position(from: start, offset: range.length),
           let textRange = textField.textRange(from: start, to: end) {
            isInsertingFittingText = true
            textField.replace(textRange, withText: fitting)
            isInsertingFittingText = false
        }
        return false
    }

    /// Cuts what a committed composition, or any edit UIKit didn't ask about, put in past the limit
    private func handleEditingChanged(_ field: UITextField) {
        if field.markedTextRange == nil {
            if let limited = AgentChatTitleLimit.limiting(field.text ?? "", editedFrom: committedText) {
                field.text = limited.title
                if let caret = field.position(from: field.beginningOfDocument, offset: limited.editEnd) {
                    field.selectedTextRange = field.textRange(from: caret, to: caret)
                }
            }
            committedText = field.text ?? ""
        }
        onChange(field)
    }
}

/// Ends a request asking whether to call an operator once the config leaves support out: its sheet closes, and one
/// still waiting for the consent never shows, even once support comes back
@MainActor
private final class SupportConfirmationCloser: WalletCoreData.EventsObserver {
    weak var alert: UIAlertController?
    private(set) var isClosed = false
    private let client: AgentV2Client

    init(client: AgentV2Client) {
        self.client = client
        WalletCoreData.addImmediately(eventObserver: self)
    }

    func walletCore(event: WalletCoreData.Event) {
        guard case .configChanged = event, !AgentSupportRequest.isEntryVisible(client: client) else { return }
        isClosed = true
        alert?.presentingViewController?.dismiss(animated: false)
        alert = nil
    }
}
