import UIKit
import UIComponents
import WalletContext
import WalletCore

@MainActor
final class AgentRootVC: WViewController, WalletCoreData.EventsObserver, AgentSupportReportReceiving {
    /// The screenshot of the problem report that opened this chat, which the chat takes once it loads
    var supportReportScreenshot: UIImage?

    private let client: AgentV2Client
    private let thread: ApiAgentV2ThreadSummary?
    private let preloader: AgentPreloader?
    private let sessionGeneration: Int?
    private let skeletonView = AgentMessagesSkeletonView()
    private let composerView = AgentComposerView()
    /// The placeholder composer rests where the chat's composer will
    private lazy var composerBottomConstraint = composerView.bottomAnchor.constraint(
        equalTo: view.bottomAnchor,
        constant: composerBottomConstant
    )
    private var composerBottomConstant: CGFloat {
        AgentComposerMetrics.threadVerticalInset - AgentComposerMetrics.getFieldBottomInset(safeAreaBottom: view.safeAreaInsets.bottom)
    }
    private let chatTitleView = NavigationTitleView()
    /// A chat that couldn't load shows the failure in its middle with Retry, as the News feed does
    private let loadErrorView = AgentLoadErrorView()
    private let contentLayoutGuide = UILayoutGuide()
    private let backSwipe = AgentChatBackSwipe()
    private var transitionTask: Task<Void, Never>?
    private var preparingModel: AgentV2Model?
    private var isTransferringModel = false
    private var isModelPrepared = false
    private var selectedThreadId: String?
    private var isThreadDeleted = false
    /// The cached summary's unread state is unknown, so its history is only an offline fallback
    private let isSummaryCached: Bool

    convenience init(
        client: AgentV2Client = LiveAgentV2Client(),
        preloader: AgentPreloader? = nil
    ) {
        self.init(
            client: client, thread: nil, preloader: preloader, isSummaryCached: false
        )
    }

    convenience init(thread: ApiAgentV2ThreadSummary, preloader: AgentPreloader, isSummaryCached: Bool = false) {
        self.init(
            client: preloader.client, thread: thread, preloader: preloader, isSummaryCached: isSummaryCached
        )
    }

    private init(
        client: AgentV2Client,
        thread: ApiAgentV2ThreadSummary?,
        preloader: AgentPreloader?,
        isSummaryCached: Bool
    ) {
        self.client = client
        self.thread = thread
        self.isSummaryCached = isSummaryCached
        self.preloader = preloader
        sessionGeneration = preloader?.sessionGeneration
        selectedThreadId = thread?.id
        super.init(nibName: nil, bundle: nil)
        WalletCoreData.addImmediately(eventObserver: self)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        transitionTask?.cancel()
        if let preparingModel {
            Task { @MainActor in preparingModel.releasePresentation() }
        }
    }

    override func didMove(toParent parent: UIViewController?) {
        super.didMove(toParent: parent)
        if parent != nil {
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                if self.isThreadDeleted {
                    AgentEntryPoint.removeDeletedChat(self)
                } else {
                    self.presentPreparedModelIfPossible()
                }
            }
        }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        DispatchQueue.main.async { [weak self] in
            self?.presentPreparedModelIfPossible()
        }
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        composerBottomConstraint.constant = composerBottomConstant
    }

    override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        AgentChatNavigation.installThreadsButton(in: self)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        backSwipe.install(for: self)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        backSwipe.restore()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = AgentV2Model.chatTitle(thread: thread)
        view.backgroundColor = .air.background
        navigationItem.rightBarButtonItems = makeNavigationPlaceholders()
        chatTitleView.setTitle(
            AgentV2Model.chatTitleText(thread: thread),
            icon: AgentV2Model.chatIcon(thread: thread),
            animated: false
        )
        // A chat that support has keeps the header and field it shows once loaded
        let supportState = AgentSupportPresentation.getState(for: thread?.support)
        chatTitleView.setSubtitle(AgentSupportPresentation.getSubtitle(for: supportState))
        composerView.placeholder = AgentSupportPresentation.getComposerPlaceholder(for: supportState)

        // A chat that is not cached yet shows Telegram's bubble skeleton under the same chrome it will have
        skeletonView.translatesAutoresizingMaskIntoConstraints = false
        skeletonView.isHidden = thread == nil
        composerView.translatesAutoresizingMaskIntoConstraints = false
        composerView.isSendAlwaysShown = true
        composerView.isUserInteractionEnabled = false
        composerView.accessibilityElementsHidden = true
        view.addSubview(skeletonView)
        view.addSubview(composerView)
        if #available(iOS 17.0, *) {
            view.keyboardLayoutGuide.usesBottomSafeArea = false
        }
        let composerBottom = composerBottomConstraint
        let composerWidth = composerView.widthAnchor.constraint(equalTo: view.safeAreaLayoutGuide.widthAnchor)
        composerWidth.priority = .defaultHigh
        NSLayoutConstraint.activate([
            skeletonView.topAnchor.constraint(equalTo: view.topAnchor),
            skeletonView.leadingAnchor.constraint(equalTo: composerView.leadingAnchor),
            skeletonView.trailingAnchor.constraint(equalTo: composerView.trailingAnchor),
            skeletonView.bottomAnchor.constraint(equalTo: composerView.topAnchor, constant: -4),
            composerView.centerXAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerXAnchor),
            composerView.widthAnchor.constraint(lessThanOrEqualToConstant: AgentContentLayout.maxContentWidth),
            composerView.widthAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.widthAnchor),
            composerWidth,
            composerBottom,
        ])
        AgentChatNavigation.installHeader(in: self, titleView: chatTitleView)
        view.addLayoutGuide(contentLayoutGuide)
        NSLayoutConstraint.activate([
            contentLayoutGuide.topAnchor.constraint(equalTo: view.topAnchor),
            contentLayoutGuide.bottomAnchor.constraint(equalTo: composerView.topAnchor),
            contentLayoutGuide.leadingAnchor.constraint(equalTo: composerView.leadingAnchor),
            contentLayoutGuide.trailingAnchor.constraint(equalTo: composerView.trailingAnchor),
        ])
        loadErrorView.onRetry = { [weak self] in
            // The failure stays, its Retry dimmed, while the chat loads again, rather than giving way to the skeleton
            self?.loadErrorView.isRetrying = true
            self?.loadAgent()
        }
        loadErrorView.install(in: view, column: contentLayoutGuide, centerY: contentLayoutGuide.centerYAnchor)
        loadAgent()
    }

    private func loadAgent() {
        guard !isThreadDeleted else { return }
        transitionTask?.cancel()
        transitionTask = Task { [weak self] in
            guard let self else { return }
            await self.showAgent()
            self.transitionTask = nil
        }
    }

    private func showAgent() async {
        composerView.isHidden = false
        skeletonView.isHidden = thread == nil || loadErrorView.isRetrying
        // The placeholder shown from the start stays: a header transition may be drawing over it, hiding it, and a new
        // one would show its glass under the transition's
        if AgentChatNavigation.findButton(in: navigationItem.rightBarButtonItem)?.accessibilityIdentifier
            != AgentChatNavigation.menuButtonIdentifier {
            navigationItem.rightBarButtonItems = makeNavigationPlaceholders()
        }
        do {
            let selectedThread: ApiAgentV2ThreadSummary
            if let thread {
                selectedThread = thread
            } else {
                selectedThread = try await client.createThread().thread
                guard !Task.isCancelled, isSessionCurrent else { return }
                AgentSearchProvider.shared.notifyConversationChanged()
            }
            selectedThreadId = selectedThread.id
            let model: AgentV2Model
            if let preloader {
                guard let acquiredModel = preloader.acquireModel(thread: selectedThread, isSummaryCached: isSummaryCached) else {
                    closeDeletedThread()
                    return
                }
                model = acquiredModel
            } else {
                model = AgentV2Model(client: client, thread: selectedThread)
            }
            model.retainPresentation()
            preparingModel = model
            // A chat with unread messages opens at the first of them, which only its loaded history places. Its cached
            // history shows only when the history fails to load, under the failure with Retry.
            let isCacheAllowed = thread != nil && !isSummaryCached && !AgentThreadReadState.shared.isUnread(selectedThread)
            if isCacheAllowed {
                await model.waitForInitialContent()
            } else {
                await model.waitForInitialLoad()
            }
            guard !Task.isCancelled, isSessionCurrent else {
                releasePreparingModel()
                return
            }
            isModelPrepared = true
            presentPreparedModelIfPossible()
        } catch {
            guard !Task.isCancelled, isSessionCurrent else { return }
            skeletonView.isHidden = true
            loadErrorView.show(AgentV2Copy.loadErrorText(error))
        }
    }

    /// The chat's "…" button while the chat loads, which an existing chat shows from the start, as the loaded chat
    /// does. A new chat that offers Contact Support shows it too, as its loaded header has it for the menu's first item,
    /// so it doesn't move in.
    private func makeNavigationPlaceholders() -> [UIBarButtonItem] {
        let isSupportVisible = AgentSupportRequest.isEntryVisible(client: client, support: thread?.support)
        guard thread != nil || isSupportVisible else { return [] }
        return [AgentChatNavigation.makeMenuItem(menu: nil)]
    }

    private var isSessionCurrent: Bool {
        !isThreadDeleted && sessionGeneration == preloader?.sessionGeneration
    }

    func walletCore(event: WalletCoreData.Event) {
        if case .configChanged = event {
            guard isViewLoaded else { return }
            // A new chat has the menu only while it offers Contact Support
            let placeholders = makeNavigationPlaceholders()
            if placeholders.isEmpty != (navigationItem.rightBarButtonItems ?? []).isEmpty {
                navigationItem.rightBarButtonItems = placeholders
            }
            return
        }
        guard case .agentThreadDeleted(let threadId) = event, selectedThreadId == threadId else { return }
        closeDeletedThread()
    }

    private func closeDeletedThread() {
        isThreadDeleted = true
        transitionTask?.cancel()
        preparingModel?.stop()
        releasePreparingModel()
        AgentEntryPoint.removeDeletedChat(self)
    }

    private func presentPreparedModelIfPossible() {
        guard !isTransferringModel, isModelPrepared, isSessionCurrent,
              let model = preparingModel,
              let navigationController,
              let index = navigationController.viewControllers.firstIndex(of: self) else { return }
        // A chat that loads while it is pushed or popped takes its place once the screens settle: replacing it
        // midway would swap the header the transition is moving to and jump the messages into place
        if let coordinator = navigationController.transitionCoordinator {
            coordinator.animate(alongsideTransition: nil) { [weak self] _ in
                DispatchQueue.main.async { self?.presentPreparedModelIfPossible() }
            }
            return
        }
        guard AgentHeaderTransitionTracker.isIdle else {
            AgentHeaderTransitionTracker.runWhenIdle { [weak self] in self?.presentPreparedModelIfPossible() }
            return
        }
        isTransferringModel = true
        var viewControllers = navigationController.viewControllers
        let loadedChat = AgentVC(model: model)
        loadedChat.supportReportScreenshot = supportReportScreenshot
        viewControllers[index] = loadedChat
        preloader?.keepRecent(model)
        releasePreparingModel()
        let chat = viewControllers[index]
        let replace = { navigationController.setViewControllers(viewControllers, animated: false) }
        // The real surfaces take over the placeholder geometry in the same frame. Keeping a fading copy underneath
        // would leave stationary bubbles for the growing messages to cross.
        guard view.window != nil, navigationController.topViewController === self, !UIAccessibility.isReduceMotionEnabled,
              !skeletonView.isHidden, let container = navigationController.view else {
            replace()
            return
        }
        let placeholders = skeletonView.placeholdersInWindow()
        replace()
        container.layoutIfNeeded()
        if let chat = chat as? AgentVC, chat.view.isDescendant(of: container) {
            chat.revealMessagesFromSkeleton(placeholders: placeholders)
        }
    }

    private func releasePreparingModel() {
        preparingModel?.releasePresentation()
        preparingModel = nil
        isModelPrepared = false
    }
}

extension AgentRootVC: AgentComposerHandoffTarget {
    func setComposerHandoffHidden(_ isHidden: Bool) {
        composerView.alpha = isHidden ? 0 : 1
    }
}

extension AgentRootVC: AgentChatNavigationHandoff {
    var navigationHandoffLeadingView: UIView? {
        AgentChatNavigation.findCircle(in: navigationItem.leftBarButtonItem)
    }

    var navigationHandoffTrailingView: UIView? {
        AgentChatNavigation.findCircle(in: navigationItem.rightBarButtonItem)
    }

    func setNavigationHandoffHidden(_ isHidden: Bool) {
        AgentChatNavigation.setButtonsHidden(isHidden, in: navigationItem)
    }
}
