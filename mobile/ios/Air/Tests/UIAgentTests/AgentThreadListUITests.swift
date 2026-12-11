import ContextMenuKit
import XCTest
import UIKit
@testable import UIAgent
@testable import UIComponents
import WalletContext
import WalletCore
import WalletResources

@MainActor
final class AgentThreadListUITests: XCTestCase {
    func testThreadCellHidesPreviewUsedAsTitleAndRestoresItAfterReuse() throws {
        _ = WalletResourcesBundle.bundle.load()
        let cell = AgentThreadCell(frame: CGRect(x: 0, y: 0, width: 402, height: 88))
        let labels = descendants(cell).compactMap { $0 as? UILabel }
        let previewLabel = try XCTUnwrap(labels.first { $0.numberOfLines == 2 })
        let preview = "Your portfolio includes TON and BTC."
        let titles: [String?] = [nil, "", "My portfolio", nil, "My portfolio"]

        for title in titles {
            cell.prepareForReuse()
            cell.configure(with: try makeThreadListItem(title: title, preview: preview))

            let hasTitle = title?.isEmpty == false
            XCTAssertEqual(previewLabel.isHidden, !hasTitle)
            XCTAssertEqual(previewLabel.text, hasTitle ? preview : nil)
            XCTAssertEqual(labels.filter { !$0.isHidden && $0.text == preview }.count, 1)
            XCTAssertEqual(cell.accessibilityLabel?.components(separatedBy: preview).count, 2)
            if hasTitle {
                XCTAssertTrue(labels.contains { !$0.isHidden && $0.text == title })
                XCTAssertTrue(cell.accessibilityLabel?.hasPrefix("My portfolio, ") == true)
            } else {
                XCTAssertTrue(cell.accessibilityLabel?.hasPrefix(preview) == true)
            }
        }

        let digest = ApiAgentV2ThreadDigestCard(
            id: "en:2026-11-11T18:00:00Z", windowEnd: "2026-11-11T18:00:00Z", total: 0, top: []
        )
        for title in [nil, "", "My portfolio"] as [String?] {
            cell.prepareForReuse()
            cell.configure(with: try makeThreadListItem(title: title, preview: preview, digest: digest))

            let expected = title?.nilIfEmpty ?? AgentV2Model.formatDigestDiscussionTitle(windowEnd: digest.windowEnd)
            XCTAssertEqual(cell.titleLabel.text, expected)
            XCTAssertFalse(previewLabel.isHidden)
            XCTAssertEqual(previewLabel.text, preview)
            XCTAssertTrue(cell.accessibilityLabel?.hasPrefix("\(expected), \(preview)") == true)
        }
    }

    /// A chat with support goes by that name unless the user named it, has the headset, no label, and Telegram's online
    /// marker while an operator is in it
    func testThreadCellShowsAChatWithSupportAsTheSupportChat() throws {
        _ = WalletResourcesBundle.bundle.load()
        let cell = AgentThreadCell(frame: CGRect(x: 0, y: 0, width: 402, height: 88))
        let supportTitle = lang("$agent_support_chat_title")
        let cases: [(ApiAgentV2ThreadSupport.State?, Bool)] = [(.operator, true), (.waiting, false), (.closed, false), (nil, false)]

        for (state, isOnline) in cases {
            cell.configure(with: try makeThreadListItem(
                title: "Transfer", preview: "Where is my transfer?", support: state.map { .init(state: $0) }
            ))
            cell.layoutIfNeeded()

            let title = state == nil ? "Transfer" : supportTitle
            XCTAssertTrue(cell.accessibilityLabel?.hasPrefix("\(title), Where is my transfer?, ") == true)
            // Support isn't named again after the title that names it
            XCTAssertFalse(cell.accessibilityLabel?.contains("\(title), \(lang("$agent_support_label"))") == true)
            XCTAssertEqual(cell.avatarView.isOnline, isOnline)
            XCTAssertEqual(cell.avatarView.onlineDotView.isHidden, !isOnline)
            // The headset is the system's symbol; the Agent's mark is a drawn picture
            let mark = descendants(cell.avatarView).compactMap { $0 as? UIImageView }.first { !$0.isHidden }?.image
            XCTAssertEqual(mark?.isSymbolImage, state != nil)
        }

        let supportLabel = lang("$agent_support_label")
        let customCases: [(ApiAgentV2ThreadSupport.State?, String)] = [
            (.operator, "My refund, \(supportLabel), Where is my transfer?, "),
            (.waiting, "My refund, \(supportLabel), Where is my transfer?, "),
            (.closed, "My refund, Where is my transfer?, "),
            (nil, "My refund, Where is my transfer?, "),
        ]
        for (state, prefix) in customCases {
            cell.configure(with: try makeThreadListItem(
                title: "My refund", preview: "Where is my transfer?", hasCustomTitle: true, support: state.map { .init(state: $0) }
            ))
            XCTAssertTrue(cell.accessibilityLabel?.hasPrefix(prefix) == true)
            cell.prepareForReuse()
        }
    }

    /// Telegram's marker sits on the avatar's edge at its bottom trailing corner, its ring cut out of the avatar
    func testOnlineMarkerSitsOnTheAvatarsEdgeAndCutsItsRing() {
        let avatar = AgentThreadAvatarView()
        avatar.frame = CGRect(x: 0, y: 0, width: 60, height: 60)
        avatar.configureSupport(seed: "thread")
        avatar.setOnline(true, animated: false)
        avatar.layoutIfNeeded()

        XCTAssertEqual(avatar.onlineDotView.frame.size, CGSize(width: 10, height: 10))
        // Telegram's 14 pt marker on its 60 pt avatar stands 2 pt in from the avatar's bottom and trailing sides
        XCTAssertEqual(avatar.onlineDotView.center.x, 60 - 2 - 7, accuracy: 0.5)
        XCTAssertEqual(avatar.onlineDotView.center.y, 60 - 2 - 7, accuracy: 0.5)
        let mask = avatar.subviews.first?.layer.mask as? CAShapeLayer
        XCTAssertTrue(mask?.path?.contains(CGPoint(x: 30, y: 30), using: .evenOdd) == true)
        XCTAssertFalse(mask?.path?.contains(avatar.onlineDotView.center, using: .evenOdd) == true)

        avatar.setOnline(false, animated: false)
        XCTAssertNil(avatar.subviews.first?.layer.mask)
        XCTAssertTrue(avatar.onlineDotView.isHidden)
    }

    /// Contact Support confirmed before consent waits for the server's chats; leaving the list drops it.
    func testContactSupportWaitingForTheChatsIsDroppedOnceTheListIsLeft() async throws {
        let presentation = AgentTestConsentSheetPresentation.install(in: self)
        _ = WalletResourcesBundle.bundle.load()
        let supportClient = FakeAgentV2Client()
        supportClient.isAgentSupportEnabled = true
        let client = try ThreadListUIClient()
        client.heldResponseCount = 1
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        var hasConsent = false
        var sheets: [UIAlertController] = []
        var supportChatCount = 0
        let controller = AgentThreadListVC(
            model: model,
            preloader: AgentPreloader(client: supportClient),
            loadConsent: { hasConsent },
            acceptConsent: { hasConsent = true },
            makeThreadChat: { _, _ in UIViewController() },
            makeNewChat: { _, _ in UIViewController() },
            makeSupportChat: {
                supportChatCount += 1
                return UIViewController()
            },
            hasWalletAccount: { true },
            presentConfirmation: { alert, _ in sheets.append(alert) },
            loadSuggestions: { [] }
        )
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = makeKeyWindow(showing: navigation)
        defer {
            client.pendingResponse?.resume(returning: client.response)
            client.pendingResponse = nil
            window.isHidden = true
        }
        let suggestions = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentHintsSectionView }.first)
        try await waitUntil { client.pendingResponse != nil }
        let skeleton = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentThreadListSkeletonView }.first)
        // The list shows its skeleton on its next update while the server's chats are held
        try await waitUntil { skeleton.isShowing }
        XCTAssertTrue(suggestions.isHidden || suggestions.alpha == 0)
        controller.bottomBar.focus()
        try await waitUntil { suggestions.getButton(for: .supportRequest)?.isEnabled == true }
        let support = try XCTUnwrap(descendants(suggestions).compactMap { $0 as? AgentSuggestionButton }.last)
        support.sendActions(for: .touchUpInside)
        performAlertAction(titled: lang("$agent_support_confirm_action"), in: try XCTUnwrap(sheets.last))
        try await waitUntil { client.pendingResponse != nil }
        XCTAssertTrue(presentation.presentedSheets.isEmpty)

        let pushed = UIViewController()
        navigation.pushViewController(pushed, animated: false)
        try await waitUntil { navigation.topViewController === pushed }
        client.pendingResponse?.resume(returning: client.response)
        client.pendingResponse = nil
        try await waitUntil { model.serverListState == .loaded }
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(supportChatCount, 0)
        XCTAssertTrue(navigation.topViewController === pushed)
    }

    func testContactSupportSheetSendsNothingOnceTheConfigTakesItsOwnEntryPointAway() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let supportClient = FakeAgentV2Client()
        supportClient.isAgentSupportEnabled = true
        let client = try ThreadListUIClient()
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        var chatCount = 0
        var sheets: [UIAlertController] = []
        let controller = AgentThreadListVC(
            model: model,
            preloader: AgentPreloader(client: supportClient),
            loadConsent: { true },
            acceptConsent: {},
            makeThreadChat: { _, _ in
                chatCount += 1
                return UIViewController()
            },
            makeNewChat: { _, _ in
                chatCount += 1
                return UIViewController()
            },
            makeSupportChat: {
                chatCount += 1
                return UIViewController()
            },
            hasWalletAccount: { true },
            presentConfirmation: { alert, _ in sheets.append(alert) },
            loadSuggestions: { [] }
        )
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = makeKeyWindow(showing: navigation)
        defer { window.isHidden = true }
        let suggestions = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentHintsSectionView }.first)
        try await waitUntil { model.serverListState == .loaded }
        controller.bottomBar.focus()
        try await waitUntil { suggestions.getButton(for: .supportRequest)?.isEnabled == true }
        let support = try XCTUnwrap(descendants(suggestions).compactMap { $0 as? AgentSuggestionButton }.last)
        support.sendActions(for: .touchUpInside)
        let sheet = try XCTUnwrap(sheets.last)
        XCTAssertEqual(AgentSupportRequest.findCallAction(in: sheet)?.isEnabled, true)

        // The config moves in-app support from the suggestions to the headset beside the field
        supportClient.supportEntryPoints = [.settings, .agentChatListHeadset]
        controller.walletCore(event: .configChanged)
        // Support can still be asked for, from the headset
        try await waitUntil { controller.bottomBar.composerView.isSupportEnabled }
        XCTAssertEqual(AgentSupportRequest.findCallAction(in: sheet)?.isEnabled, false)
        // The sheet goes as Cancel takes it, giving the keyboard back
        XCTAssertTrue(controller.bottomBar.isEditing)
        performAlertAction(titled: lang("$agent_support_confirm_action"), in: sheet)
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(chatCount, 0)
    }

    func testContactSupportHintShowsBeforeTheSuggestionsLoad() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let supportClient = FakeAgentV2Client()
        supportClient.isAgentSupportEnabled = true
        let client = try ThreadListUIClient()
        client.response = try makeThreadListResponse(count: 0)
        client.shouldHoldFirstResponse = true
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let hint = AgentHint(id: "hint:0", title: "Suggestion", subtitle: "Learn", prompt: "Tell me the news")
        var pendingSuggestions: CheckedContinuation<[AgentHint], Never>?
        let controller = AgentThreadListVC(
            model: model,
            preloader: AgentPreloader(client: supportClient),
            loadConsent: { false },
            acceptConsent: {},
            loadSuggestions: { await withCheckedContinuation { pendingSuggestions = $0 } }
        )
        let window = makeKeyWindow(showing: ThreadListTestNavigationController(rootViewController: controller))
        defer {
            client.pendingResponse?.resume(returning: client.response)
            client.pendingResponse = nil
            pendingSuggestions?.resume(returning: [])
            window.isHidden = true
        }
        let suggestions = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentHintsSectionView }.first)
        try await waitUntil { client.pendingResponse != nil }
        let skeleton = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentThreadListSkeletonView }.first)
        // The list shows its skeleton on its next update while the server's chats are held
        try await waitUntil { skeleton.isShowing }
        XCTAssertTrue(suggestions.isHidden || suggestions.alpha == 0)
        client.pendingResponse?.resume(returning: client.response)
        client.pendingResponse = nil
        func titles() -> [String?] {
            descendants(suggestions).compactMap { ($0 as? AgentSuggestionButton)?.accessibilityLabel }
        }

        // Contact Support shows while the suggestions load, and they come before it
        try await waitUntil {
            pendingSuggestions != nil && suggestions.getButton(for: .supportRequest)?.isEnabled == true
        }
        XCTAssertEqual(titles(), [lang("$agent_support_contact")])
        pendingSuggestions?.resume(returning: [hint])
        pendingSuggestions = nil
        try await waitUntil { titles().count == 2 }
        XCTAssertEqual(titles(), ["Suggestion", lang("$agent_support_contact")])
    }

    func testSupportEntryFollowsConfigWhileSuggestionsStayOnScreen() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let hint = AgentHint(id: "hint:0", title: "Suggestion", subtitle: "Learn", prompt: "Tell me the news")
        for hints in [[], [hint]] {
            let supportClient = FakeAgentV2Client()
            // The list loads its chats without consent too, and shows the suggestions while it has none
            let client = try ThreadListUIClient()
            client.response = try makeThreadListResponse(count: 0)
            let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
            var suggestionLoadCount = 0
            let controller = AgentThreadListVC(
                model: model,
                preloader: AgentPreloader(client: supportClient),
                loadConsent: { false },
                acceptConsent: {},
                loadSuggestions: {
                    suggestionLoadCount += 1
                    return hints
                }
            )
            let window = makeKeyWindow(showing: ThreadListTestNavigationController(rootViewController: controller))
            defer { window.isHidden = true }
            let suggestions = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentHintsSectionView }.first)
            func titles() -> [String?] {
                descendants(suggestions).compactMap { ($0 as? AgentSuggestionButton)?.accessibilityLabel }
            }
            try await waitUntil { suggestionLoadCount == 1 && titles() == hints.map(\.title) }
            controller.view.layoutIfNeeded()
            XCTAssertEqual(suggestions.isHidden, hints.isEmpty)
            if hints.isEmpty { XCTAssertEqual(suggestions.bounds.height, 0) }

            supportClient.isAgentSupportEnabled = true
            controller.walletCore(event: .configChanged)
            XCTAssertEqual(titles(), hints.map(\.title) + [lang("$agent_support_contact")])
            XCTAssertFalse(suggestions.isHidden)

            supportClient.isAgentSupportEnabled = false
            controller.walletCore(event: .configChanged)
            controller.view.layoutIfNeeded()
            XCTAssertEqual(titles(), hints.map(\.title))
            XCTAssertEqual(suggestions.isHidden, hints.isEmpty)
            if hints.isEmpty { XCTAssertEqual(suggestions.bounds.height, 0) }
            XCTAssertEqual(suggestionLoadCount, 1)
        }
    }

    func testEmptyThreadCellShowsNewChatWithoutPreview() throws {
        _ = WalletResourcesBundle.bundle.load()
        let cell = AgentThreadCell(frame: CGRect(x: 0, y: 0, width: 402, height: 88))
        let labels = descendants(cell).compactMap { $0 as? UILabel }
        let previewLabel = try XCTUnwrap(labels.first { $0.numberOfLines == 2 })
        let titles: [String?] = [nil, ""]

        for title in titles {
            cell.configure(with: try makeThreadListItem(title: title, preview: ""))

            XCTAssertTrue(previewLabel.isHidden)
            XCTAssertNil(previewLabel.text)
            XCTAssertTrue(labels.contains { !$0.isHidden && $0.text == lang("New Chat") })
            XCTAssertTrue(cell.accessibilityLabel?.hasPrefix(lang("New Chat")) == true)
        }
    }

    func testThreadRowShowsTheAgentsStepInPlaceOfThePreviewLikeTelegramsTypingStatus() throws {
        _ = WalletResourcesBundle.bundle.load()
        let cell = AgentThreadCell(frame: CGRect(x: 0, y: 0, width: 402, height: 92))
        let item = try makeThreadListItem(title: "My portfolio", preview: "Preview")
        cell.configure(with: item)
        cell.layoutIfNeeded()
        XCTAssertNil(cell.activityText)
        XCTAssertEqual(cell.previewLabel.alpha, 1)
        // The animated status joins the row only while it shows
        XCTAssertNil(cell.activityView.superview)
        XCTAssertFalse(cell.activityIndicatorView.isAnimating)

        let analyzing = lang("$agent_activity_analyzing_request")
        cell.configure(with: item, activity: analyzing)
        cell.layoutIfNeeded()
        XCTAssertEqual(cell.activityText, analyzing)
        XCTAssertEqual(cell.activityLabel.text, analyzing)
        XCTAssertTrue(cell.activityView.superview === cell.contentView)
        XCTAssertEqual(cell.previewLabel.alpha, 0)
        XCTAssertEqual(cell.activityView.alpha, 1)
        XCTAssertTrue(cell.activityIndicatorView.isAnimating)
        let font = try XCTUnwrap(cell.activityLabel.attributedText?.attribute(.font, at: 0, effectiveRange: nil) as? UIFont)
        XCTAssertEqual(font.pointSize, 15)
        // Telegram's layout: the dots start 3 pt before the preview, the text 24 pt after them, on the preview's first line
        let dotsFrame = cell.activityIndicatorView.convert(cell.activityIndicatorView.bounds, to: cell.contentView)
        let labelFrame = cell.activityLabel.convert(cell.activityLabel.bounds, to: cell.contentView)
        XCTAssertEqual(dotsFrame.minX, AgentThreadRowMetrics.textLeading - 3, accuracy: 0.5)
        XCTAssertEqual(labelFrame.minX, AgentThreadRowMetrics.textLeading + 21, accuracy: 0.5)
        XCTAssertEqual(labelFrame.minY, AgentThreadRowMetrics.previewTop, accuracy: 0.5)
        XCTAssertEqual(labelFrame.height, AgentThreadRowMetrics.previewLineHeight, accuracy: 0.5)
        XCTAssertEqual(dotsFrame.midY, labelFrame.midY, accuracy: 0.5)
        XCTAssertLessThanOrEqual(labelFrame.maxX, cell.bounds.width - AgentThreadRowMetrics.horizontalInset + 0.5)
        XCTAssertEqual(cell.accessibilityLabel?.contains(analyzing), true)
        XCTAssertEqual(cell.accessibilityLabel?.contains("Preview"), false)

        cell.setActivity(lang("$agent_activity_writing"), animated: false)
        XCTAssertEqual(cell.activityLabel.text, lang("$agent_activity_writing"))
        cell.setActivity(nil, animated: false)
        XCTAssertEqual(cell.previewLabel.alpha, 1)
        XCTAssertNil(cell.activityView.superview)
        XCTAssertFalse(cell.activityIndicatorView.isAnimating)
        XCTAssertEqual(cell.accessibilityLabel?.contains("Preview"), true)

        cell.configure(with: item, activity: analyzing)
        cell.prepareForReuse()
        XCTAssertNil(cell.activityText)
        XCTAssertNil(cell.activityView.superview)
        XCTAssertEqual(cell.previewLabel.alpha, 1)
    }

    func testThreadAvatarDrawsItsEmojiAtTelegramsSize() throws {
        _ = WalletResourcesBundle.bundle.load()
        for side: CGFloat in [AgentThreadRowMetrics.avatarSize, 26] {
            let avatar = AgentThreadAvatarView()
            avatar.frame = CGRect(x: 0, y: 0, width: side, height: side)
            avatar.configure(seed: "thread", emoji: "📊")
            avatar.layoutIfNeeded()
            let emoji = try XCTUnwrap(descendants(avatar).compactMap { $0 as? AgentAvatarEmojiLabel }.first)
            XCTAssertFalse(emoji.isHidden)
            XCTAssertEqual(emoji.text, "📊")
            XCTAssertEqual(emoji.font.pointSize, side * 26 / 60, accuracy: 0.001)
            XCTAssertEqual(emoji.frame, avatar.bounds)
        }
    }

    func testChatRowsOfferRenamePinAndDeleteWithoutConsent() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let model = AgentThreadListModel(client: try ThreadListUIClient(), newsClient: ThreadListNewsClient())
        let (_, _, window, collection) = try await showLoadedList(of: model, hasConsent: false)
        defer { window.isHidden = true }
        collection.layoutIfNeeded()
        let cell = try XCTUnwrap(collection.cellForItem(at: IndexPath(item: 0, section: 0)) as? AgentThreadCell)
        XCTAssertNotNil(cell.contextMenuConfigurationProvider?())
        XCTAssertEqual(cell.accessibilityCustomActions?.map(\.name), [lang("Unpin"), lang("Rename"), lang("Delete")])
    }

    func testRunUpdatesShowTheAgentsStepOnTheThreadRowUntilTheAnswerCompletes() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        let model = AgentThreadListModel(
            client: client,
            newsClient: ThreadListNewsClient(),
            preloader: AgentPreloader(client: LiveAgentV2Client())
        )
        let (controller, _, window, collection) = try await showLoadedList(of: model)
        defer { window.isHidden = true }
        collection.layoutIfNeeded()
        let cell = try XCTUnwrap(collection.cellForItem(at: IndexPath(item: 0, section: 0)) as? AgentThreadCell)
        XCTAssertNil(cell.activityText)
        let threadId = client.thread.id

        controller.walletCore(event: .agentV2(try runUpdate("runStarted", threadId: threadId, extra: ["threadRevision": 2])))
        XCTAssertEqual(cell.activityText, lang("$agent_activity_analyzing_request"))
        XCTAssertEqual(model.getActivityText(threadId: threadId), lang("$agent_activity_analyzing_request"))

        controller.walletCore(event: .agentV2(try runUpdate("runActivityChanged", threadId: threadId, extra: [
            "event": ["protocolVersion": 2, "runId": "run-1", "sequence": 1, "code": "web.searching", "status": "active"],
        ])))
        XCTAssertEqual(cell.activityText, lang("$agent_activity_web_searching"))

        controller.walletCore(event: .agentV2(try runUpdate("textDelta", threadId: threadId, extra: [
            "messageId": "answer", "delta": "Your",
        ])))
        XCTAssertEqual(cell.activityText, lang("$agent_activity_writing"))

        controller.walletCore(event: .agentV2(try runUpdate("messageCompleted", threadId: threadId, extra: [
            "messageId": "answer", "finishReason": "complete",
        ])))
        // The row keeps the status until the list has the answer's preview, rather than showing the question again
        XCTAssertEqual(cell.activityText, lang("$agent_activity_writing"))

        // A step reported after the answer completed does not change the status
        controller.walletCore(event: .agentV2(try runUpdate("runActivityChanged", threadId: threadId, extra: [
            "event": ["protocolVersion": 2, "runId": "run-1", "sequence": 2, "code": "answer.writing", "status": "completed"],
        ])))
        XCTAssertEqual(cell.activityText, lang("$agent_activity_writing"))

        await model.refresh()
        XCTAssertNil(cell.activityText)
        XCTAssertEqual(cell.previewLabel.alpha, 1)
        XCTAssertNil(model.getActivityText(threadId: threadId))
    }

    func testPinnedHeadersAndTheTopChromeShareTheListBackgroundThroughTabPaging() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.response = try makeThreadListResponse(count: 10)
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let (controller, _, window, collection) = try await showLoadedList(of: model, rowCount: 10)
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        XCTAssertTrue(collection.supplementaryView(
            forElementKind: UICollectionView.elementKindSectionHeader,
            at: IndexPath(item: 0, section: 0)
        ) is AgentThreadSectionHeaderView)
        // Without Liquid Glass's edge effect, a solid band from the top of the screen to the safe area, where the pinned
        // headers continue it
        let chrome = try XCTUnwrap(controller.navigationBarBackground)
        XCTAssertEqual(chrome.isHidden, AgentThreadListVC.shouldUseScrollEdgeEffect)
        XCTAssertGreaterThan(controller.view.safeAreaInsets.top, 0)
        XCTAssertEqual(chrome.frame.minY, 0, accuracy: 0.5)
        XCTAssertEqual(chrome.frame.width, controller.view.bounds.width, accuracy: 0.5)
        XCTAssertEqual(chrome.frame.maxY, controller.view.safeAreaInsets.top, accuracy: 0.5)
        XCTAssertFalse(chrome is UIVisualEffectView)
        XCTAssertTrue(chrome.subviews.isEmpty)
        // Scrolled down, the day header stays at the top of the visible list
        let visibleTop = collection.adjustedContentInset.top
        collection.setContentOffset(CGPoint(x: 0, y: -visibleTop + 150), animated: false)
        collection.layoutIfNeeded()
        let pinnedHeader = try XCTUnwrap(collection.supplementaryView(
            forElementKind: UICollectionView.elementKindSectionHeader,
            at: IndexPath(item: 0, section: 0)
        ))
        XCTAssertEqual(pinnedHeader.frame.minY, collection.contentOffset.y + visibleTop, accuracy: 0.5)
        collection.setContentOffset(CGPoint(x: 0, y: -visibleTop), animated: false)
        collection.layoutIfNeeded()
        let traits = controller.traitCollection

        func resolve(_ color: UIColor?) -> UIColor? { color?.resolvedColor(with: traits) }
        for progress: CGFloat in [1, 0, 0.5, 1] {
            controller.setTabTransitionProgress(progress)
            let expected = controller.getBackgroundColor(for: progress).resolvedColor(with: traits)
            let visibleHeader = try XCTUnwrap(collection.supplementaryView(
                forElementKind: UICollectionView.elementKindSectionHeader,
                at: IndexPath(item: 0, section: 0)
            ))
            XCTAssertEqual(resolve(chrome.backgroundColor), expected)
            if AgentThreadListVC.shouldUseScrollEdgeEffect {
                XCTAssertEqual(visibleHeader.backgroundColor, .clear)
            } else {
                XCTAssertEqual(resolve(visibleHeader.backgroundColor), expected)
            }
            XCTAssertEqual(resolve(controller.view.backgroundColor), expected)
        }
    }

    /// A row of the SDK's copy of the list opens its chat as one whose summary is cached, and the same row of the
    /// loaded list as an ordinary chat
    func testCachedRowsOpenTheirChatsWithACachedSummary() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.cachedItems = client.response.threads
        client.heldResponseCount = 1
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        var openedSummaryKinds: [Bool] = []
        let controller = AgentThreadListVC(
            model: model,
            loadConsent: { true },
            acceptConsent: {},
            makeThreadChat: { _, isSummaryCached in
                openedSummaryKinds.append(isSummaryCached)
                return UIViewController()
            },
            makeNewChat: { _, _ in UIViewController() },
            loadSuggestions: { [] }
        )
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.rootViewController = navigation
        window.makeKeyAndVisible()
        defer { window.isHidden = true }

        try await waitUntil { model.isShowingCachedThreads }
        window.layoutIfNeeded()
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        try await waitUntil { collection.numberOfSections == 1 && collection.numberOfItems(inSection: 0) == 1 }
        controller.collectionView(collection, didSelectItemAt: IndexPath(item: 0, section: 0))
        try await waitUntil { navigation.transitionCoordinator == nil }
        navigation.popViewController(animated: false)
        try await waitUntil { navigation.topViewController === controller }

        client.pendingResponse?.resume(returning: client.response)
        client.pendingResponse = nil
        try await waitUntil { !model.isShowingCachedThreads && !model.isLoading }
        controller.collectionView(collection, didSelectItemAt: IndexPath(item: 0, section: 0))
        XCTAssertEqual(openedSummaryKinds, [true, false])
    }

    /// A toast, such as the denied microphone's, stands above the question field, as the chat's toasts stand above its
    /// composer
    func testToastStandsAboveTheQuestionField() throws {
        _ = WalletResourcesBundle.bundle.load()
        let model = AgentThreadListModel(client: try ThreadListUIClient(), newsClient: ThreadListNewsClient())
        let controller = AgentThreadListVC(model: model, loadConsent: { false }, acceptConsent: {}, loadSuggestions: { [] })
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.rootViewController = ThreadListTestNavigationController(rootViewController: controller)
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        window.layoutIfNeeded()

        controller.showToast(ToastConfig(message: "Toast", duration: 5))
        let toastView = try XCTUnwrap(controller.view.subviews.compactMap { $0 as? ToastView }.first)
        controller.view.layoutIfNeeded()
        let fieldTop = controller.bottomBar.convert(controller.bottomBar.fieldFrame, to: controller.view).minY
        XCTAssertEqual(toastView.frame.maxY, fieldTop - AgentVCLayout.toastSpacingToComposer, accuracy: 0.5)
    }

    /// While the root that hosts the question field has it away from the list's window, a toast rests above the safe
    /// area instead of on the field
    func testToastRestsAboveTheSafeAreaWhileTheHostedFieldIsAway() throws {
        _ = WalletResourcesBundle.bundle.load()
        let model = AgentThreadListModel(client: try ThreadListUIClient(), newsClient: ThreadListNewsClient())
        let controller = AgentThreadListVC(model: model, loadConsent: { false }, acceptConsent: {}, loadSuggestions: { [] })
        controller.setBottomBarHostedExternally(true)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.rootViewController = ThreadListTestNavigationController(rootViewController: controller)
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        XCTAssertNil(controller.bottomBar.window)

        controller.showToast(ToastConfig(message: "Toast", duration: 5))
        let toastView = try XCTUnwrap(controller.view.subviews.compactMap { $0 as? ToastView }.first)
        controller.view.layoutIfNeeded()
        XCTAssertEqual(toastView.frame.maxY, controller.view.safeAreaLayoutGuide.layoutFrame.maxY - 8, accuracy: 0.5)
    }

    func testListSelectionAndNewQuestionShareNavigation() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let threadChat = UIViewController()
        let newChat = UIViewController()
        var selectedThreadId: String?
        var newQuestion: String?
        let controller = AgentThreadListVC(
            model: model,
            loadConsent: { true },
            acceptConsent: {},
            makeThreadChat: { thread, _ in
                selectedThreadId = thread.id
                return threadChat
            },
            makeNewChat: { question, _ in
                newQuestion = question
                return newChat
            },
            loadSuggestions: { [] }
        )
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.rootViewController = navigation
        window.makeKeyAndVisible()
        defer { window.isHidden = true }

        try await waitUntil { !model.isLoading && model.items.count == 1 }
        window.layoutIfNeeded()
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        try await waitUntil { collection.numberOfSections == 1 && collection.numberOfItems(inSection: 0) == 1 }
        XCTAssertFalse(collection.isHidden)
        XCTAssertFalse(descendants(controller.view).contains { $0 is UISearchBar })
        XCTAssertNil(controller.navigationItem.rightBarButtonItem)
        XCTAssertGreaterThan(collection.bounds.height, 300)
        collection.layoutIfNeeded()
        // The chats alone: News has a tab of its own
        XCTAssertTrue(collection.cellForItem(at: IndexPath(item: 0, section: 0)) is AgentThreadCell)

        // Chats are found through the app-wide search, so the list never filters its own
        XCTAssertTrue(client.queries.allSatisfy { $0 == nil })

        controller.collectionView(collection, didSelectItemAt: IndexPath(item: 0, section: 0))
        XCTAssertEqual(selectedThreadId, "portfolio-thread")
        XCTAssertTrue(navigation.topViewController === threadChat)
        try await waitUntil { navigation.transitionCoordinator == nil }
        navigation.popViewController(animated: false)
        try await waitUntil { navigation.topViewController === controller }

        // Without a hosting root the list lays out its own question field, a bare composer with dictation
        let bar = controller.bottomBar
        XCTAssertTrue(bar.superview === controller.view)
        XCTAssertFalse(bar.isHidden)
        let composer = try XCTUnwrap(descendants(bar).compactMap { $0 as? AgentComposerView }.first)
        XCTAssertTrue(composer === bar.composerView)
        XCTAssertEqual(composer.style, .bare)
        XCTAssertEqual(descendants(controller.view).compactMap { $0 as? AgentComposerView }.count, 1)
        XCTAssertNotNil(composer.dictationController)
        let microphone = try XCTUnwrap(descendants(composer).compactMap { $0 as? AgentDictationButton }.first)
        XCTAssertFalse(microphone.isHidden)
        XCTAssertTrue(microphone.isEnabled)
        let microphoneGesture = try XCTUnwrap(microphone.gestureRecognizers?.compactMap { $0 as? UILongPressGestureRecognizer }.first)
        XCTAssertTrue(microphoneGesture.isEnabled)
        let send = try XCTUnwrap(descendants(composer).compactMap { $0 as? UIButton }.first {
            $0.accessibilityLabel == lang("Send")
        })
        XCTAssertTrue(send.isHidden)
        XCTAssertFalse(send.isEnabled)
        composer.setDraftText("  Explain my portfolio  ", focus: false)
        XCTAssertFalse(send.isHidden)
        XCTAssertTrue(send.isEnabled)
        XCTAssertFalse(microphone.isHidden, "The microphone stays in the field, beside Send")
        XCTAssertEqual(bar.draftText, "Explain my portfolio")
        composer.onSend?()
        XCTAssertEqual(newQuestion, "Explain my portfolio")
        XCTAssertTrue(navigation.topViewController === newChat)
        XCTAssertTrue(composer.draftText?.isEmpty != false)
        XCTAssertFalse(send.isEnabled)
    }

    func testConsentIsRecheckedAfterAnotherChatAcceptsIt() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        var hasConsent = false
        var consentLoads = 0
        let controller = AgentThreadListVC(
            model: model,
            loadConsent: {
                consentLoads += 1
                return hasConsent
            },
            acceptConsent: {},
            loadSuggestions: { [] }
        )
        controller.loadViewIfNeeded()
        try await waitUntil { consentLoads == 1 }
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(client.queries.count, 1, "Chats load without consent")
        XCTAssertFalse(descendants(controller.view).contains { $0 is AgentConsentView }, "Nor does it ask for consent")

        hasConsent = true
        controller.viewWillAppear(false)
        try await waitUntil { consentLoads == 2 && model.items.count == 1 }

        XCTAssertEqual(consentLoads, 2)
    }

    /// The top tabs mount the list into a hidden page before it is chosen, already in the window: the refresh timer
    /// runs only while the list is on screen
    func testListPreparedOutOfSightRefreshesOnlyWhileOnScreen() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        let list = AgentThreadListVC(
            model: AgentThreadListModel(client: client, newsClient: ThreadListNewsClient()),
            loadConsent: { true },
            acceptConsent: {},
            loadSuggestions: { [] },
            refreshInterval: 0.05
        )
        let pager = WPagerViewController(pages: [
            .init(id: "wallet", makeViewController: { UIViewController() }),
            .init(id: "agent", makeViewController: { list }),
        ], preloadsPages: true)
        let window = makeKeyWindow(showing: pager)
        defer { window.isHidden = true }

        try await waitUntil { list.viewIfLoaded?.window != nil }
        try await Task.sleep(for: .milliseconds(100))
        let hiddenRequestCount = client.queries.count
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(client.queries.count, hiddenRequestCount, "Out of sight the list doesn't refresh")

        pager.select(index: 1, animated: false)
        try await waitUntil { client.queries.count >= hiddenRequestCount + 3 }

        pager.select(index: 0, animated: false)
        try await Task.sleep(for: .milliseconds(100))
        let requestCount = client.queries.count
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(client.queries.count, requestCount, "Nor does it refresh once it has left the screen")
    }

    /// While the list on screen shows a chat that support has, it follows the support stream, so an operator's reply
    /// reaches its row at once: a change of support loads the chats, once for changes in a row, and the list lets the
    /// stream go when it leaves the screen
    func testListFollowsTheSupportStreamWhileItShowsAChatSupportHas() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let agentClient = FakeAgentV2Client()
        let client = try ThreadListUIClient()
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let list = AgentThreadListVC(
            model: model,
            preloader: AgentPreloader(client: agentClient),
            loadConsent: { true },
            acceptConsent: {},
            loadSuggestions: { [] }
        )
        let navigation = ThreadListTestNavigationController(rootViewController: list)
        let window = makeKeyWindow(showing: navigation)
        defer { window.isHidden = true }
        try await waitUntil { model.hasLoaded }
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(agentClient.supportEventsRequests, [], "A list without a chat that support has opens no stream")

        var thread = client.thread
        thread.support = ApiAgentV2ThreadSupport(state: .waiting)
        let item = ApiAgentV2ThreadListItem(thread: thread, preview: "Contact support.")
        client.response = try JSONDecoder().decode(
            ApiAgentV2ThreadListResponse.self,
            from: JSONSerialization.data(withJSONObject: [
                "protocolVersion": 2,
                "threads": JSONSerialization.jsonObject(with: JSONEncoder().encode([item])),
            ])
        )
        list.walletCore(event: .applicationWillEnterForeground)
        try await waitUntil { agentClient.supportEventsRequests == [true] }

        let queryCount = client.queries.count
        list.walletCore(event: .agentV2(.supportChanged(threadId: thread.id)))
        list.walletCore(event: .agentV2(.supportChanged(threadId: thread.id)))
        try await waitUntil { client.queries.count > queryCount }
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(client.queries.count, queryCount + 1, "Changes in a row load the chats once")

        navigation.pushViewController(UIViewController(), animated: false)
        try await waitUntil { agentClient.supportEventsRequests == [true, false] }
    }

    /// A reset of the accounts deletes the consent: the app forgets that it knew it, and a list on screen through the
    /// reset reads it again, as a new list does
    func testAccountsResetForgetsTheKnownConsent() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let agentClient = FakeAgentV2Client()
        agentClient.isConsentKnownGiven = true
        var hasConsent = true
        var consentLoads = 0
        func makeList(client: ThreadListUIClient) -> AgentThreadListVC {
            AgentThreadListVC(
                model: AgentThreadListModel(client: client, newsClient: ThreadListNewsClient()),
                loadConsent: {
                    consentLoads += 1
                    return hasConsent
                },
                acceptConsent: {},
                isConsentKnownGiven: { agentClient.isConsentKnownGiven },
                loadSuggestions: { [] }
            )
        }
        let shownList = makeList(client: try ThreadListUIClient())
        shownList.loadViewIfNeeded()
        try await waitUntil { consentLoads == 1 }

        hasConsent = false
        AgentPreloader(client: agentClient).walletCore(event: .accountsReset)
        XCTAssertFalse(agentClient.isConsentKnownGiven)
        shownList.walletCore(event: .accountsReset)
        try await waitUntil { consentLoads == 2 }

        let newListClient = try ThreadListUIClient()
        let newList = makeList(client: newListClient)
        newList.loadViewIfNeeded()
        newList.viewWillAppear(false)
        try await waitUntil { consentLoads == 3 }
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(newListClient.queries.count, 1, "Chats load after the consent is reset")
    }

    /// The first load uses the skeleton without consent; a later refresh keeps the loaded rows on screen.
    func testListOnScreenKeepsItsRowsWithoutTheSkeletonWhileItsChatsLoad() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.shouldHoldFirstResponse = true
        client.response = try makeThreadListResponse(count: 2)
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        var hasConsent = false
        let controller = AgentThreadListVC(
            model: model, loadConsent: { hasConsent }, acceptConsent: {}, loadSuggestions: { [] }
        )
        let window = makeKeyWindow(showing: ThreadListTestNavigationController(rootViewController: controller))
        defer {
            client.pendingResponse?.resume(returning: client.response)
            client.pendingResponse = nil
            window.isHidden = true
        }
        try await waitUntil { client.pendingResponse != nil }
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        let skeleton = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentThreadListSkeletonView }.first)
        let suggestions = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentHintsSectionView }.first)
        controller.view.layoutIfNeeded()
        XCTAssertFalse(model.hasLoaded)
        XCTAssertTrue(skeleton.isShowing)
        XCTAssertTrue(suggestions.isHidden || suggestions.alpha == 0)
        XCTAssertEqual(collection.alpha, 0)
        XCTAssertEqual(collection.numberOfSections, 0)

        client.pendingResponse?.resume(returning: client.response)
        client.pendingResponse = nil
        try await waitUntil {
            let titles = self.descendants(collection).compactMap { ($0 as? AgentThreadCell)?.titleLabel.text }
            return titles.contains("Chat 0") && titles.contains("Chat 1")
        }
        XCTAssertFalse(skeleton.isShowing)
        XCTAssertEqual(collection.alpha, 1)
        XCTAssertTrue(suggestions.isHidden || suggestions.alpha == 0)

        client.heldResponseCount = 1
        hasConsent = true
        controller.viewWillAppear(false)
        try await waitUntil { client.pendingResponse != nil }
        XCTAssertTrue(model.hasLoaded)
        XCTAssertFalse(skeleton.isShowing, "A reload keeps the list")
        XCTAssertEqual(collection.alpha, 1)
        XCTAssertTrue(descendants(collection).contains { $0 is AgentThreadCell && !$0.isHidden }, "The chats stay")
        client.pendingResponse?.resume(returning: client.response)
        client.pendingResponse = nil
        try await waitUntil { !model.isLoading }
    }

    /// Without consent the list shows its suggestions and field and asks nothing until the first question: Send, a
    /// suggestion and the microphone each open the consent sheet. Closing it sends nothing and keeps the typed question;
    /// Allow records consent and sends the question once, and later questions don't ask.
    func testFirstQuestionAsksForConsentInASheet() async throws {
        let presentation = AgentTestConsentSheetPresentation.install(in: self)
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.response = try makeThreadListResponse(count: 0)
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let hint = AgentHint(id: "hint:0", title: "Suggestion", subtitle: "Learn", prompt: "Tell me the news")
        var hasConsent = false
        var accepts = 0
        var questions: [String?] = []
        let controller = AgentThreadListVC(
            model: model,
            loadConsent: { hasConsent },
            acceptConsent: {
                accepts += 1
                hasConsent = true
            },
            makeNewChat: { question, _ in
                questions.append(question)
                return UIViewController()
            },
            loadSuggestions: { [hint] }
        )
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = makeKeyWindow(showing: navigation)
        defer { window.isHidden = true }
        let suggestions = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentHintsSectionView }.first)
        try await waitUntil { self.descendants(suggestions).contains { $0 is AgentSuggestionButton } }
        XCTAssertTrue(presentation.presentedSheets.isEmpty, "No sheet before an action")
        try await waitUntil { model.serverListState == .loaded }
        XCTAssertEqual(client.queries.count, 1, "The chat list does not need consent")

        func closeSheet() async throws {
            let sheet = try await waitForConsentSheet(over: controller, in: self)
            XCTAssertTrue(sheet.accessibilityPerformEscape())
            try await waitUntil { presentation.presentedViewController(of: controller) == nil }
        }

        // Send, closed: the sheet takes the keyboard, and closed, the field gets it back with the question
        let bar = controller.bottomBar
        bar.composerView.setDraftText("Explain my portfolio", focus: true)
        XCTAssertTrue(bar.isEditing)
        bar.composerView.onSend?()
        let sendSheet = try await waitForConsentSheet(over: controller, in: self)
        XCTAssertFalse(bar.isEditing, "The keyboard leaves all of the sheet in sight")
        XCTAssertTrue(sendSheet.accessibilityPerformEscape())
        try await waitUntil { presentation.presentedViewController(of: controller) == nil }
        XCTAssertTrue(questions.isEmpty)
        XCTAssertEqual(bar.draftText, "Explain my portfolio", "The question stays in the field")
        XCTAssertTrue(bar.isEditing, "With the keyboard back")
        bar.resignEditing()

        // A suggestion, closed
        let button = try XCTUnwrap(descendants(suggestions).compactMap { $0 as? AgentSuggestionButton }.first)
        button.sendActions(for: .touchUpInside)
        try await closeSheet()
        XCTAssertTrue(questions.isEmpty)

        // The microphone, closed: nothing records
        bar.composerView.clearDraft()
        let microphone = try XCTUnwrap(descendants(bar).compactMap { $0 as? AgentDictationButton }.first)
        XCTAssertTrue(microphone.accessibilityActivate())
        try await closeSheet()
        XCTAssertEqual(bar.composerView.dictationController?.state.phase, .idle)
        XCTAssertEqual(accepts, 0)

        // Send, allowed: sent once
        bar.composerView.setDraftText("Explain my portfolio", focus: false)
        bar.composerView.onSend?()
        let sheet = try await waitForConsentSheet(over: controller, in: self)
        sheet.consentView.onContinue?()
        sheet.consentView.onContinue?()
        try await waitUntil { questions.count == 1 }
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(questions, ["Explain my portfolio"], "Sent once")
        XCTAssertEqual(accepts, 1)
        XCTAssertEqual(presentation.presentedSheets.count, 4, "Send, the suggestion, the microphone and Send again asked")

        // Later questions don't ask
        try await waitUntil { navigation.transitionCoordinator == nil }
        navigation.popToRootViewController(animated: false)
        bar.composerView.setDraftText("Another question", focus: false)
        bar.composerView.onSend?()
        XCTAssertEqual(questions, ["Explain my portfolio", "Another question"])
        XCTAssertEqual(presentation.presentedSheets.count, 4, "Later questions don't ask")
        XCTAssertEqual(accepts, 1)
    }

    func testQuestionHintSendsItsTextAfterConsentIsAllowed() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let presentation = AgentTestConsentSheetPresentation.install(in: self)
        let client = try ThreadListUIClient()
        client.response = try makeThreadListResponse(count: 0)
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let hint = AgentHint(id: "hint:0", title: "Suggestion", subtitle: "Learn", prompt: "Tell me the news")
        var hasConsent = false
        var accepts = 0
        var questions: [String?] = []
        let controller = AgentThreadListVC(
            model: model,
            loadConsent: { hasConsent },
            acceptConsent: {
                accepts += 1
                hasConsent = true
            },
            makeNewChat: { question, _ in
                questions.append(question)
                return UIViewController()
            },
            loadSuggestions: { [hint] }
        )
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = makeKeyWindow(showing: navigation)
        defer { window.isHidden = true }
        try await waitUntil { model.serverListState == .loaded }
        let suggestions = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentHintsSectionView }.first)
        try await waitUntil { self.descendants(suggestions).contains { $0 is AgentSuggestionButton } }
        let button = try XCTUnwrap(descendants(suggestions).compactMap { $0 as? AgentSuggestionButton }.first)
        button.sendActions(for: .touchUpInside)
        let sheet = try await waitForConsentSheet(over: controller, in: self)
        XCTAssertTrue(questions.isEmpty)
        sheet.consentView.onContinue?()
        try await waitUntil { questions.count == 1 }
        XCTAssertEqual(questions, ["Tell me the news"])
        XCTAssertEqual(accepts, 1)
        XCTAssertEqual(presentation.presentedSheets.count, 1)
    }

    /// Contact Support uses the server's chats without consent and opens the most recently active support chat.
    /// With consent and no active support chat, it opens a new request and explains that addresses will be sent.
    func testContactSupportHintWaitsForTheServersChatsAndOpensTheChatSupportHas() async throws {
        let presentation = AgentTestConsentSheetPresentation.install(in: self)
        _ = WalletResourcesBundle.bundle.load()
        let supportClient = FakeAgentV2Client()
        supportClient.isAgentSupportEnabled = true
        let preloader = AgentPreloader(client: supportClient)
        let client = try ThreadListUIClient()
        client.shouldHoldFirstResponse = true
        client.response = try JSONDecoder().decode(ApiAgentV2ThreadListResponse.self, from: JSONSerialization.data(withJSONObject: [
            "protocolVersion": 2,
            "threads": try [
                makeSupportListItem(id: "ordinary", minute: 59, state: nil),
                makeSupportListItem(id: "operator-support", minute: 40, state: .operator),
                makeSupportListItem(id: "waiting-support", minute: 50, state: .waiting),
                makeSupportListItem(id: "closed-support", minute: 57, state: .closed),
            ].map { try JSONSerialization.jsonObject(with: JSONEncoder().encode($0)) }
        ]))
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let hint = AgentHint(id: "hint:0", title: "Suggestion", subtitle: "Learn", prompt: "Tell me the news")
        var hasConsent = false
        var openedThreadIds: [String] = []
        var supportChatCount = 0
        var sheets: [UIAlertController] = []
        let controller = AgentThreadListVC(
            model: model,
            preloader: preloader,
            loadConsent: { hasConsent },
            acceptConsent: { hasConsent = true },
            makeThreadChat: { thread, _ in
                openedThreadIds.append(thread.id)
                return UIViewController()
            },
            makeNewChat: { _, _ in UIViewController() },
            makeSupportChat: {
                supportChatCount += 1
                return UIViewController()
            },
            hasWalletAccount: { true },
            presentConfirmation: { alert, _ in sheets.append(alert) },
            loadSuggestions: { [hint] }
        )
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = makeKeyWindow(showing: navigation)
        defer {
            client.pendingResponse?.resume(returning: client.response)
            client.pendingResponse = nil
            window.isHidden = true
        }
        let suggestions = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentHintsSectionView }.first)
        try await waitUntil { client.pendingResponse != nil }
        let skeleton = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentThreadListSkeletonView }.first)
        // The list shows its skeleton on its next update while the server's chats are held
        try await waitUntil { skeleton.isShowing }
        XCTAssertTrue(suggestions.isHidden || suggestions.alpha == 0)
        controller.bottomBar.focus()
        try await waitUntil {
            self.descendants(suggestions).compactMap { $0 as? AgentSuggestionButton }.count == 2
                && suggestions.getButton(for: .supportRequest)?.isEnabled == true
        }
        let buttons = descendants(suggestions).compactMap { $0 as? AgentSuggestionButton }
        XCTAssertEqual(buttons.map(\.accessibilityLabel), ["Suggestion", lang("$agent_support_contact")])
        let support = try XCTUnwrap(buttons.last)
        XCTAssertEqual(support.accessibilityIdentifier, "agent_support_hint")
        XCTAssertTrue(support.isEnabled, "The hint can be confirmed while the server's chats load")

        // Calling support does not ask for Agent consent
        support.sendActions(for: .touchUpInside)
        let noWallet = try XCTUnwrap(sheets.last)
        XCTAssertEqual(noWallet.title, lang("$agent_support_confirm_title"))
        XCTAssertEqual(noWallet.message, lang("$agent_support_confirm_separate_chat_text_no_wallet"))
        performAlertAction(titled: lang("$agent_support_confirm_action"), in: noWallet)
        client.pendingResponse?.resume(returning: client.response)
        client.pendingResponse = nil
        try await waitUntil { openedThreadIds == ["waiting-support"] }
        XCTAssertTrue(presentation.presentedSheets.isEmpty)
        XCTAssertFalse(hasConsent)
        XCTAssertEqual(supportChatCount, 0)
        openedThreadIds.removeAll()

        // The SDK's copy stands in while the server's list comes, and the request waits for the server's list
        client.cachedItems = [try makeSupportListItem(id: "cached-support", minute: 58, state: .operator)]
        client.heldResponseCount = 1
        let freshModel = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        hasConsent = false
        let freshController = AgentThreadListVC(
            model: freshModel,
            preloader: preloader,
            loadConsent: { hasConsent },
            acceptConsent: { hasConsent = true },
            isConsentKnownGiven: { hasConsent },
            makeThreadChat: { thread, _ in
                openedThreadIds.append(thread.id)
                return UIViewController()
            },
            makeNewChat: { _, _ in UIViewController() },
            makeSupportChat: {
                supportChatCount += 1
                return UIViewController()
            },
            hasWalletAccount: { true },
            presentConfirmation: { alert, _ in sheets.append(alert) },
            loadSuggestions: { [] }
        )
        window.rootViewController = ThreadListTestNavigationController(rootViewController: freshController)
        try await waitUntil { freshController.bottomBar.window != nil }
        freshController.bottomBar.focus()
        let freshSuggestions = try XCTUnwrap(descendants(freshController.view).compactMap { $0 as? AgentHintsSectionView }.first)
        try await waitUntil { freshSuggestions.getButton(for: .supportRequest)?.isEnabled == true }
        let freshSupport = try XCTUnwrap(descendants(freshSuggestions).compactMap { $0 as? AgentSuggestionButton }.last)
        freshSupport.sendActions(for: .touchUpInside)
        performAlertAction(titled: lang("$agent_support_confirm_action"), in: try XCTUnwrap(sheets.last))
        try await waitUntil { freshModel.isShowingCachedThreads && client.pendingResponse != nil }
        for _ in 0..<10 { await Task.yield() }
        XCTAssertTrue(openedThreadIds.isEmpty, "The SDK's copy doesn't choose the chat")
        client.pendingResponse?.resume(returning: client.response)
        client.pendingResponse = nil
        try await waitUntil { !openedThreadIds.isEmpty }
        XCTAssertEqual(openedThreadIds, ["waiting-support"])
        XCTAssertEqual(supportChatCount, 0)

        XCTAssertTrue(presentation.presentedSheets.isEmpty)
        // With consent, the confirmation tells of the addresses
        hasConsent = true
        freshController.viewWillAppear(false)
        try await waitUntil { freshController.navigationController?.transitionCoordinator == nil }
        freshController.navigationController?.popToRootViewController(animated: false)
        client.response = try makeThreadListResponse(count: 1)
        await freshModel.refresh()
        try await waitUntil { freshModel.supportThread == nil }
        freshController.bottomBar.focus()
        let consentedSupport = try XCTUnwrap(descendants(freshSuggestions).compactMap { $0 as? AgentSuggestionButton }.last)
        try await waitUntil { consentedSupport.isEnabled }
        consentedSupport.sendActions(for: .touchUpInside)
        let withAddresses = try XCTUnwrap(sheets.last)
        XCTAssertEqual(withAddresses.message, lang("$agent_support_confirm_separate_chat_text"))
        performAlertAction(titled: lang("$agent_support_confirm_action"), in: withAddresses)
        try await waitUntil { supportChatCount == 1 }
        XCTAssertEqual(openedThreadIds, ["waiting-support"])
    }

    func testSettingsSupportRequestIsDroppedWhenTheListIsLeftBeforeItsChatsLoad() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.shouldHoldFirstResponse = true
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        var supportChatCount = 0
        let supportClient = FakeAgentV2Client()
        supportClient.isAgentSupportEnabled = true
        let controller = AgentThreadListVC(
            model: model,
            preloader: AgentPreloader(client: supportClient),
            loadConsent: { true },
            acceptConsent: {},
            makeSupportChat: {
                supportChatCount += 1
                return UIViewController()
            },
            loadSuggestions: { [] }
        )
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = makeKeyWindow(showing: navigation)
        defer {
            client.pendingResponse?.resume(returning: client.response)
            window.isHidden = true
        }
        try await waitUntil { client.pendingResponse != nil }

        controller.requestSupport()
        controller.beginAppearanceTransition(false, animated: false)
        controller.endAppearanceTransition()
        client.pendingResponse?.resume(returning: client.response)
        client.pendingResponse = nil
        try await waitUntil { model.serverListState == .loaded }
        controller.beginAppearanceTransition(true, animated: false)
        controller.endAppearanceTransition()
        await model.refresh()
        XCTAssertEqual(supportChatCount, 0, "Returning after the list loads must not call support")
        XCTAssertTrue(navigation.topViewController === controller)
    }

    func testSettingsSupportRequestIsDroppedWhenTheChatsFailToLoad() async throws {
        let presentation = AgentTestConsentSheetPresentation.install(in: self)
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.listError = ThreadListUITestError.unavailable
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        var supportChatCount = 0
        let supportClient = FakeAgentV2Client()
        supportClient.isAgentSupportEnabled = true
        let controller = AgentThreadListVC(
            model: model,
            preloader: AgentPreloader(client: supportClient),
            loadConsent: { false },
            acceptConsent: {},
            makeSupportChat: {
                supportChatCount += 1
                return UIViewController()
            },
            loadSuggestions: { [] }
        )
        controller.requestSupport()
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = makeKeyWindow(showing: navigation)
        defer { window.isHidden = true }
        try await waitUntil { model.serverListState == .failed }

        client.listError = nil
        await model.refresh()
        XCTAssertEqual(model.serverListState, .loaded)
        XCTAssertEqual(supportChatCount, 0, "A successful retry must not call support for an earlier request")
        XCTAssertTrue(navigation.topViewController === controller)

        controller.requestSupport()
        try await waitUntil { supportChatCount == 1 }
        XCTAssertTrue(presentation.presentedSheets.isEmpty)
    }

    func testProblemReportScreenshotGoesToTheChatItsRequestOpensAndToNoLaterChat() async throws {
        _ = AgentTestConsentSheetPresentation.install(in: self)
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.listError = ThreadListUITestError.unavailable
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        var supportChats: [ReportReceivingChat] = []
        let supportClient = FakeAgentV2Client()
        supportClient.isAgentSupportEnabled = true
        let controller = AgentThreadListVC(
            model: model,
            preloader: AgentPreloader(client: supportClient),
            loadConsent: { false },
            acceptConsent: {},
            makeSupportChat: {
                let chat = ReportReceivingChat()
                supportChats.append(chat)
                return chat
            },
            loadSuggestions: { [] }
        )
        let abandoned = UIImage()
        controller.requestSupport(screenshot: abandoned)
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = makeKeyWindow(showing: navigation)
        defer { window.isHidden = true }
        try await waitUntil { model.serverListState == .failed }
        client.listError = nil
        await model.refresh()

        controller.requestSupport()
        try await waitUntil { supportChats.count == 1 }
        XCTAssertNil(supportChats[0].supportReportScreenshot, "A report whose request ended must not reach a later chat")

        navigation.popToRootViewController(animated: false)
        let reported = UIImage()
        controller.requestSupport(screenshot: reported)
        try await waitUntil { supportChats.count == 2 }
        XCTAssertTrue(supportChats[1].supportReportScreenshot === reported)
    }

    func testSettingsSupportConfirmationUsesKnownConsentAndOmitsAddressesOnlyWhenConsentIsMissing() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let results: [Result<Bool, Error>] = [.success(true), .success(false), .failure(URLError(.notConnectedToInternet))]
        for isConsentKnownGiven in [true, false] {
            for result in results {
                let client = FakeAgentV2Client()
                client.isAgentSupportEnabled = true
                client.isConsentKnownGiven = isConsentKnownGiven
                switch result {
                case .success(let hasConsent): client.hasConsent = hasConsent
                case .failure(let error): client.consentError = error
                }
                let presenter = UIViewController()
                let window = makeKeyWindow(showing: presenter)
                defer {
                    presenter.dismiss(animated: false)
                    window.isHidden = true
                }
                let confirm = {
                    AgentThreadListVC.confirmSupportRequest(
                        over: presenter, client: client, hasWalletAccount: { true }, onConfirm: { _ in }
                    )
                }
                confirm()
                confirm()
                try await waitUntil { presenter.presentedViewController is UIAlertController }
                let alert = try XCTUnwrap(presenter.presentedViewController as? UIAlertController)
                // Consent that failed to load may still be given, so the question names the addresses
                let includesAddresses = isConsentKnownGiven || (try? result.get()) != false
                XCTAssertEqual(alert.message, lang(includesAddresses
                    ? "$agent_support_confirm_separate_chat_text"
                    : "$agent_support_confirm_separate_chat_text_no_wallet"))
                XCTAssertEqual(client.consentRequestCount, isConsentKnownGiven ? 0 : 1)
            }
        }
    }

    func testSettingsSupportConfirmationShowsWithoutTheReplyTimeWhenTheServerIsSlow() async throws {
        _ = WalletResourcesBundle.bundle.load()
        for isServerSlow in [false, true] {
            let client = FakeAgentV2Client()
            client.isAgentSupportEnabled = true
            client.isConsentKnownGiven = true
            client.supportReplyTimeResult = ApiAgentV2SupportReplyTime(isOnShift: true, replyMinutes: 5, backAt: nil)
            client.blocksSupportReplyTime = isServerSlow
            let presenter = UIViewController()
            let window = makeKeyWindow(showing: presenter)
            defer {
                client.resumeSupportReplyTime()
                presenter.dismiss(animated: false)
                window.isHidden = true
            }
            AgentThreadListVC.confirmSupportRequest(
                over: presenter, client: client, hasWalletAccount: { true }, onConfirm: { _ in }
            )
            try await waitUntil { presenter.presentedViewController is UIAlertController }
            let alert = try XCTUnwrap(presenter.presentedViewController as? UIAlertController)
            let question = lang("$agent_support_confirm_separate_chat_text")
            XCTAssertEqual(
                alert.message,
                isServerSlow ? question : "\(question)\n\n\(L10n.agentSupportReplyMinutes(minutes: 5))"
            )
        }
    }

    func testSettingsSupportConfirmationClosesWhenTheConfigLeavesSupportOutAndStaysClosed() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = FakeAgentV2Client()
        client.isAgentSupportEnabled = true
        client.isConsentKnownGiven = true
        let presenter = PresentationRecordingViewController()
        let window = makeKeyWindow(showing: presenter)
        defer { window.isHidden = true }
        AgentThreadListVC.confirmSupportRequest(
            over: presenter, client: client, hasWalletAccount: { true }, onConfirm: { _ in }
        )
        try await waitUntil { presenter.presentedViewController is UIAlertController }
        XCTAssertEqual(presenter.presentationCount, 1)

        client.isAgentSupportEnabled = false
        WalletCoreData.notify(event: .configChanged)
        try await waitUntil { presenter.dismissalCount == 1 }
        client.isAgentSupportEnabled = true
        WalletCoreData.notify(event: .configChanged)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(presenter.presentationCount, 1)
        XCTAssertEqual(presenter.dismissalCount, 1)
    }

    func testProblemReportPromisesItsScreenshotOnlyWhereSupportTakesFiles() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let screenshot = UIImage()
        let statuses: [ApiAgentV2SupportAttachmentsStatus?] = [.available, .disabled, nil]
        for status in statuses {
            let client = FakeAgentV2Client()
            client.isAgentSupportEnabled = true
            client.isConsentKnownGiven = true
            client.supportAttachmentsStatusResult = status
            let presenter = UIViewController()
            let window = makeKeyWindow(showing: presenter)
            defer {
                presenter.dismiss(animated: false)
                window.isHidden = true
            }
            var confirmed: [UIImage?] = []
            AgentThreadListVC.confirmSupportRequest(
                over: presenter, client: client, hasWalletAccount: { true }, screenshot: screenshot
            ) { confirmed.append($0) }
            try await waitUntil { presenter.presentedViewController is UIAlertController }
            let alert = try XCTUnwrap(presenter.presentedViewController as? UIAlertController)
            let isAccepted = status == .available
            XCTAssertEqual(alert.title, lang("$agent_support_report_title"))
            XCTAssertEqual(alert.message?.contains(lang("$agent_support_report_screenshot")), isAccepted)

            performAlertAction(titled: lang("$agent_support_report_action"), in: alert)
            XCTAssertEqual(confirmed.count, 1)
            XCTAssertTrue(isAccepted ? confirmed.first! === screenshot : confirmed.first! == nil)
        }
    }

    func testSettingsSupportRequestWaitingForConsentIsDroppedWhenTheConfigLeavesSupportOut() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = FakeAgentV2Client()
        client.isAgentSupportEnabled = true
        client.isConsentKnownGiven = false
        client.blocksConsent = true
        let presenter = PresentationRecordingViewController()
        let window = makeKeyWindow(showing: presenter)
        defer {
            client.resumeConsent()
            window.isHidden = true
        }
        AgentThreadListVC.confirmSupportRequest(
            over: presenter, client: client, hasWalletAccount: { true }, onConfirm: { _ in }
        )
        try await waitUntil { client.consentRequestCount == 1 }

        // Support leaves the config and comes back while the consent is read
        client.isAgentSupportEnabled = false
        WalletCoreData.notify(event: .configChanged)
        try await Task.sleep(for: .milliseconds(100))
        client.isAgentSupportEnabled = true
        WalletCoreData.notify(event: .configChanged)
        try await Task.sleep(for: .milliseconds(100))
        // The closed request no longer holds Support back, and only the new one asks once the reads end
        AgentThreadListVC.confirmSupportRequest(
            over: presenter, client: client, hasWalletAccount: { true }, onConfirm: { _ in }
        )
        try await waitUntil { client.consentRequestCount == 2 }
        client.resumeConsent()
        try await waitUntil { presenter.presentedViewController is UIAlertController }
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(presenter.presentationCount, 1)
    }

    private func makeSupportListItem(
        id: String,
        minute: Int,
        state: ApiAgentV2ThreadSupport.State?
    ) throws -> ApiAgentV2ThreadListItem {
        let date = String(format: "2026-10-19T10:%02d:00Z", minute)
        var thread: [String: Any] = [
            "id": id, "revision": 1, "createdAt": "2026-10-19T09:00:00Z", "updatedAt": date, "lastActivityAt": date,
            "messageCount": 2, "title": id,
        ]
        if let state {
            thread["support"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(ApiAgentV2ThreadSupport(state: state)))
        }
        return try JSONDecoder().decode(
            ApiAgentV2ThreadListItem.self,
            from: JSONSerialization.data(withJSONObject: ["thread": thread, "preview": "Message"])
        )
    }

    func testThreadRowRevealsRenamePinAndDeleteFromItsTrailingEdge() throws {
        _ = WalletResourcesBundle.bundle.load()
        let cell = AgentThreadCell(frame: CGRect(x: 0, y: 0, width: 402, height: 92))
        cell.configure(with: try makeThreadListItem(title: "My portfolio", preview: "Preview", isPinned: true))
        cell.layoutIfNeeded()
        let buttons = descendants(cell).compactMap { $0 as? AgentThreadSwipeButton }
        XCTAssertEqual(buttons.map(\.accessibilityLabel), [lang("Rename"), lang("Unpin"), lang("Delete")])
        XCTAssertTrue(buttons.allSatisfy { !$0.isDescendant(of: cell.contentView) })
        XCTAssertTrue(buttons.allSatisfy { $0.alpha == 0 && !$0.isUserInteractionEnabled })
        XCTAssertFalse(cell.isShowingSwipeActions)
        XCTAssertEqual(cell.contentView.transform, .identity)
        XCTAssertFalse(cell.pinView.isHidden)
        XCTAssertEqual(cell.accessibilityCustomActions?.map(\.name), [lang("Unpin"), lang("Rename"), lang("Delete")])

        var actions: [String] = []
        cell.renameAction = { actions.append("rename") }
        cell.pinAction = { actions.append("pin") }
        cell.deleteAction = { actions.append("delete") }
        for button in buttons {
            button.sendActions(for: .touchUpInside)
        }
        XCTAssertEqual(actions, ["rename", "pin", "delete"])
        XCTAssertFalse(cell.isShowingSwipeActions)

        cell.configure(with: try makeThreadListItem(title: "My portfolio", preview: "Preview"))
        cell.layoutIfNeeded()
        XCTAssertEqual(buttons[1].accessibilityLabel, lang("Pin"))
        XCTAssertTrue(cell.pinView.isHidden)
        cell.prepareForReuse()
        XCTAssertNil(cell.renameAction)
        XCTAssertNil(cell.pinAction)
        XCTAssertNil(cell.deleteAction)
        XCTAssertNil(cell.onSwipeBegan)
    }

    func testShortSwipeOpensTheActionsAndALongOneStretchesDeleteAndRunsItOnRelease() {
        var motion = AgentThreadSwipeMotion()
        motion.configure(AgentThreadSwipeParameters(width: 402, count: 3, displayScale: 3))
        XCTAssertEqual(motion.parameters.openDistance, 190)
        XCTAssertEqual(motion.parameters.confirmationDistance, 373)

        motion.begin()
        motion.change(translation: -50, velocity: 0, distanceFromCommitEdge: 380, isReduceMotionEnabled: true)
        XCTAssertEqual(motion.body.value, -pow(50, 0.7), accuracy: 0.001)
        motion.change(translation: 120, velocity: 0, distanceFromCommitEdge: 280, isReduceMotionEnabled: true)
        XCTAssertFalse(motion.isArmed)
        XCTAssertFalse(motion.end(translation: 120, velocity: 0, isCancelled: false, animated: false))
        XCTAssertEqual(motion.state, .open)
        XCTAssertEqual(motion.body.value, 190)
        let open = motion.buttonGeometry
        XCTAssertEqual(open.map(\.center), [35, 95, 155])
        XCTAssertEqual(open.map(\.width), [50, 50, 50])
        XCTAssertEqual(open.map(\.opacity), [1, 1, 1])
        // Past the open distance the other actions fade from full opacity, without a jump, to 30% where delete arms
        let justPast = AgentThreadSwipeButtonGeometry.calculate(reveal: 191, parameters: motion.parameters)
        XCTAssertEqual(justPast[1].opacity, 1 - 0.7 / 183, accuracy: 0.001)
        let halfway = AgentThreadSwipeButtonGeometry.calculate(reveal: 190 + 183 / 2, parameters: motion.parameters)
        XCTAssertEqual(halfway[2].opacity, 0.65, accuracy: 0.001)

        motion.begin()
        motion.change(translation: 190, velocity: 0, distanceFromCommitEdge: 20, isReduceMotionEnabled: true)
        XCTAssertTrue(motion.isArmed)
        XCTAssertGreaterThan(motion.body.value, 373)
        let armed = motion.buttonGeometry
        XCTAssertEqual(armed[0].width, 50 + motion.body.value - 190, accuracy: 0.001)
        XCTAssertEqual(armed[0].center, 10 + armed[0].width / 2, accuracy: 0.001)
        XCTAssertEqual(armed[0].opacity, 1)
        XCTAssertEqual(armed[1].opacity, 0.3, accuracy: 0.001)
        XCTAssertTrue(motion.end(translation: 190, velocity: 0, isCancelled: false, animated: false))
    }

    func testSwipeNearTheLeadingEdgeArmsDeleteEarlyAndACancelledSwipeDoesNotRunIt() {
        var motion = AgentThreadSwipeMotion()
        motion.configure(AgentThreadSwipeParameters(width: 402, count: 3, displayScale: 3))

        motion.begin()
        motion.change(translation: 300, velocity: 0, distanceFromCommitEdge: 200, isReduceMotionEnabled: true)
        XCTAssertFalse(motion.isArmed)
        motion.change(translation: 300, velocity: 0, distanceFromCommitEdge: 30, isReduceMotionEnabled: true)
        XCTAssertTrue(motion.isArmed)
        XCTAssertEqual(motion.body.value, 373, accuracy: 0.001)
        XCTAssertFalse(motion.end(translation: 300, velocity: 0, isCancelled: true, animated: false))
        XCTAssertEqual(motion.state, .open)
    }

    func testSwipeSettlesOnASpringAndCloses() {
        var motion = AgentThreadSwipeMotion()
        motion.configure(AgentThreadSwipeParameters(width: 402, count: 3, displayScale: 3))
        motion.settle(to: motion.parameters.openDistance, velocity: 0, animated: true)
        XCTAssertTrue(motion.isOpenOrOpening)
        XCTAssertEqual(motion.state, .settling(isOpening: true))
        for _ in 0..<600 where !motion.isAtRest {
            motion.advance(by: 1 / 120)
        }
        XCTAssertEqual(motion.state, .open)
        XCTAssertEqual(motion.body.value, 190)
        XCTAssertEqual(motion.surfaceOpacity.value, 1)

        motion.settle(to: 0, velocity: 0, animated: true)
        XCTAssertFalse(motion.isOpenOrOpening)
        for _ in 0..<600 where !motion.isAtRest {
            motion.advance(by: 1 / 120)
        }
        XCTAssertEqual(motion.state, .closed)
        XCTAssertEqual(motion.buttonGeometry.map(\.opacity), [0, 0, 0])
    }

    func testRowSeparatorStartsAtTheTextAndALiftedRowHidesIt() throws {
        _ = WalletResourcesBundle.bundle.load()
        let cell = AgentThreadCell(frame: CGRect(x: 0, y: 0, width: 402, height: 92))
        cell.configure(with: try makeThreadListItem(title: "My portfolio", preview: "Preview"))
        cell.layoutIfNeeded()
        let separator = cell.separatorView
        XCTAssertEqual(separator.alpha, 0)
        XCTAssertTrue(separator.backgroundColor == UIColor.separator || separator.backgroundColor == UIColor.air.separator)
        // As in Telegram's chat list, the line between rows starts at the text's leading edge
        XCTAssertEqual(separator.frame.minX, AgentThreadRowMetrics.textLeading)
        XCTAssertEqual(separator.frame.maxX, cell.bounds.width - AgentThreadRowMetrics.horizontalInset, accuracy: 0.001)
        XCTAssertEqual(separator.frame.maxY, cell.bounds.height, accuracy: 0.001)
        XCTAssertEqual(
            separator.frame.height,
            AgentThreadRowMetrics.getSeparatorThickness(displayScale: cell.traitCollection.displayScale),
            accuracy: 0.001
        )

        cell.isBottomSeparatorShown = true
        XCTAssertEqual(separator.alpha, 1)
        cell.liftProgress = 0.25
        XCTAssertEqual(separator.alpha, 0.75, accuracy: 0.001)
        cell.liftProgress = 0
        cell.isBottomSeparatorShown = false
        XCTAssertEqual(separator.alpha, 0)
    }

    func testMenuLiftsTheRowIntoACardInsetFromTheScreenEdges() throws {
        _ = WalletResourcesBundle.bundle.load()
        let cell = AgentThreadCell(frame: CGRect(x: 0, y: 0, width: 402, height: 92))
        cell.configure(with: try makeThreadListItem(title: "My portfolio", preview: "Preview"))
        cell.isBottomSeparatorShown = true
        cell.layoutIfNeeded()
        let card = try XCTUnwrap(cell.contentView.subviews.first)
        XCTAssertEqual(card.alpha, 0)
        XCTAssertEqual(cell.avatarView.frame.minX, 16)
        XCTAssertEqual(cell.timeLabel.frame.maxX, 386)

        cell.setMenuCardVisible(true, animated: true)
        cell.layoutIfNeeded()
        XCTAssertEqual(card.frame, CGRect(x: 16, y: 0, width: 370, height: 92))
        XCTAssertEqual(card.alpha, 1)
        XCTAssertEqual(card.layer.cornerRadius, AgentThreadMenuMetrics.cardCornerRadius)
        XCTAssertEqual(cell.avatarView.frame.minX, 32)
        XCTAssertEqual(cell.timeLabel.frame.maxX, 370)
        XCTAssertEqual(cell.separatorView.alpha, 0)

        cell.setMenuCardVisible(false, animated: true)
        cell.layoutIfNeeded()
        XCTAssertEqual(card.alpha, 0)
        XCTAssertEqual(cell.avatarView.frame.minX, 16)
        XCTAssertEqual(cell.separatorView.alpha, 1)
    }

    func testRowMenuOffersRenamePinThenDeleteAndRenameOpensTheRenameDialog() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let (controller, navigation, window, collection) = try await showLoadedList(of: model)
        defer {
            navigation.dismiss(animated: false)
            window.isHidden = true
        }
        collection.layoutIfNeeded()
        let cell = try XCTUnwrap(collection.cellForItem(at: IndexPath(item: 0, section: 0)) as? AgentThreadCell)
        let menu = try XCTUnwrap(cell.contextMenuConfigurationProvider?())
        let titles = menu.rootPage.items.map { item -> String? in
            guard case .action(let action) = item else { return nil }
            return action.title
        }
        XCTAssertEqual(titles, [lang("Rename"), lang("Unpin"), nil, lang("Delete")])
        XCTAssertEqual(menu.style.sourceSpacing, AgentThreadMenuMetrics.menuSpacing)
        XCTAssertEqual(menu.style.panelCornerRadius, AgentThreadMenuMetrics.menuCornerRadius)
        guard case let .untintedBlur(radius, dimAlpha) = menu.backdrop else {
            return XCTFail("The menu blurs the list behind the lifted row")
        }
        XCTAssertEqual(radius, AgentThreadMenuMetrics.backdropBlurRadius)
        XCTAssertEqual(dimAlpha, AgentThreadMenuMetrics.backdropDimAlpha)
        // No line follows the last row of a section, and the row here is alone in its section
        XCTAssertFalse(cell.isBottomSeparatorShown)

        cell.renameAction?()
        let alert = try XCTUnwrap(controller.presentedViewController as? UIAlertController)
        XCTAssertEqual(alert.preferredStyle, .alert)
        XCTAssertEqual(alert.title, lang("Rename Chat"))
        let field = try XCTUnwrap(alert.textFields?.first)
        XCTAssertEqual(field.text, "My portfolio")
        XCTAssertEqual(field.placeholder, lang("New Chat"))
        XCTAssertEqual(field.autocapitalizationType, .sentences)
        XCTAssertEqual(field.clearButtonMode, .whileEditing)
        XCTAssertEqual(field.returnKeyType, .done)
        XCTAssertEqual(alert.actions.map(\.title), [lang("Cancel"), lang("Save")])
        XCTAssertEqual(alert.actions.first?.style, .cancel)
        XCTAssertTrue(alert.preferredAction === alert.actions.last)
    }

    /// A paste into the rename dialog's nearly full title puts in only what fits and keeps the title's end, however
    /// UIKit tells the field of it: asking first with the paste's range and text, or once the text has changed with the
    /// caret still where the paste began
    func testPasteIntoANearlyFullChatTitleKeepsItsEnd() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let model = AgentThreadListModel(client: try ThreadListUIClient(), newsClient: ThreadListNewsClient())
        let (controller, navigation, window, collection) = try await showLoadedList(of: model)
        defer {
            navigation.dismiss(animated: false)
            window.isHidden = true
        }
        collection.layoutIfNeeded()
        let cell = try XCTUnwrap(collection.cellForItem(at: IndexPath(item: 0, section: 0)) as? AgentThreadCell)
        cell.renameAction?()
        let alert = try XCTUnwrap(controller.presentedViewController as? UIAlertController)
        let field = try XCTUnwrap(alert.textFields?.first)
        let title = String(repeating: "a", count: 77) + "Z"
        func type(_ text: String, caret: Int) {
            field.text = text
            let position = field.position(from: field.beginningOfDocument, offset: caret)!
            field.selectedTextRange = field.textRange(from: position, to: position)
            field.sendActions(for: .editingChanged)
        }
        func getCaret() -> Int? {
            field.selectedTextRange.map { field.offset(from: field.beginningOfDocument, to: $0.end) }
        }

        type(title, caret: title.utf16.count)
        let delegate = try XCTUnwrap(field.delegate)
        let start = NSRange(location: 0, length: 0)
        XCTAssertEqual(delegate.textField?(field, shouldChangeCharactersIn: start, replacementString: "1234"), false)
        XCTAssertEqual(field.text, "12" + title)
        XCTAssertEqual(getCaret(), 2)

        type(title, caret: title.utf16.count)
        type("1234" + title, caret: 0)
        XCTAssertEqual(field.text, "12" + title)
        XCTAssertEqual(getCaret(), 2)
    }

    func testRootCanHostTheQuestionFieldAndHandItBack() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let model = AgentThreadListModel(client: try ThreadListUIClient(), newsClient: ThreadListNewsClient())
        let controller = AgentThreadListVC(model: model, loadConsent: { false }, acceptConsent: {}, loadSuggestions: { [] })
        controller.loadViewIfNeeded()
        XCTAssertTrue(controller.bottomBar.superview === controller.view)
        XCTAssertFalse(controller.bottomBar.isHidden)
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertFalse(controller.bottomBar.isHidden, "Without consent the field stays, to ask at the first question")

        controller.setBottomBarHostedExternally(true)
        XCTAssertNil(controller.bottomBar.superview)
        controller.setBottomBarHostedExternally(false)
        XCTAssertTrue(controller.bottomBar.superview === controller.view)
    }

    func testFailedConsentCheckShowsTheChatsWithoutPresentingConsentOrHidingTheQuestionField() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let model = AgentThreadListModel(client: try ThreadListUIClient(), newsClient: ThreadListNewsClient())
        var consentReadCount = 0
        var hasConsent = false
        var supportChatCount = 0
        let supportClient = FakeAgentV2Client()
        supportClient.isAgentSupportEnabled = true
        let controller = AgentThreadListVC(
            model: model,
            preloader: AgentPreloader(client: supportClient),
            loadConsent: {
                consentReadCount += 1
                guard hasConsent else { throw URLError(.notConnectedToInternet) }
                return true
            },
            acceptConsent: {},
            makeSupportChat: {
                supportChatCount += 1
                return UIViewController()
            },
            loadSuggestions: { [] }
        )
        controller.requestSupport()
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = makeKeyWindow(showing: navigation)
        defer { window.isHidden = true }
        try await waitUntil { consentReadCount == 1 }
        XCTAssertFalse(controller.bottomBar.isHidden)
        XCTAssertFalse(descendants(controller.view).contains { $0 is AgentConsentView })
        // The chats need no consent, so they load as they do without it
        try await waitUntil { model.serverListState == .loaded }
        XCTAssertEqual(model.items.map(\.thread.id), ["portfolio-thread"])

        hasConsent = true
        controller.walletCore(event: .applicationWillEnterForeground)
        try await waitUntil { consentReadCount == 2 && model.serverListState == .loaded }
        // The second read finds the consent given, with which the headset beside the field offers support
        try await waitUntil { controller.bottomBar.composerView.isSupportOffered }
        XCTAssertEqual(supportChatCount, 0, "A later consent check must not revive the support request")
        XCTAssertTrue(navigation.topViewController === controller)
    }

    func testDelayedConsentDoesNotRevealExternallyHostedFoldedBar() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let model = AgentThreadListModel(client: try ThreadListUIClient(), newsClient: ThreadListNewsClient())
        var consentResponse: CheckedContinuation<Bool, Never>?
        let controller = AgentThreadListVC(
            model: model,
            loadConsent: { await withCheckedContinuation { consentResponse = $0 } },
            acceptConsent: {},
            loadSuggestions: { [] }
        )
        // Preloading starts consent without ever showing the Agent page.
        controller.setBottomBarHostedExternally(true)
        controller.loadViewIfNeeded()
        try await waitUntil { consentResponse != nil }
        XCTAssertNil(controller.view.window)

        // The root owns this bar, folds it to the plus, and hides it on another page.
        let toolbarContainer = UIView(frame: CGRect(x: 0, y: 0, width: 402, height: 48))
        let bar = controller.bottomBar
        toolbarContainer.addSubview(bar)
        bar.frame = CGRect(x: 28, y: 0, width: 346, height: 48)
        bar.setMorphProgress(0)
        bar.isHidden = true
        bar.layoutIfNeeded()
        let plus = try XCTUnwrap(bar.subviews.compactMap { $0 as? UIImageView }.first)
        XCTAssertEqual(plus.alpha, 1)
        XCTAssertEqual(bar.composerView.contentAlpha, 0)

        // Navigation has already hidden the root toolbar when the bridge responds.
        consentResponse?.resume(returning: true)
        consentResponse = nil
        try await waitUntil { !model.items.isEmpty }
        XCTAssertNil(controller.view.window)
        XCTAssertEqual(plus.alpha, 1)
        XCTAssertTrue(bar.isHidden, "Late consent must not override the root toolbar's visibility")
    }

    /// A list that goes from the screen while the microphone's consent read is under way doesn't record when the read
    /// finds the consent, whether it is back by then or not, and it still shows its chats; shown, it records at once
    func testRecordingDoesNotStartInAListLeftWhileItsConsentIsRead() async throws {
        _ = WalletResourcesBundle.bundle.load()
        for isBack in [false, true] {
            let model = AgentThreadListModel(client: try ThreadListUIClient(), newsClient: ThreadListNewsClient())
            var consentReads = 0
            var consentResponse: CheckedContinuation<Bool, Never>?
            let controller = AgentThreadListVC(
                model: model,
                loadConsent: {
                    consentReads += 1
                    guard consentReads > 1 else { return false }
                    return await withCheckedContinuation { consentResponse = $0 }
                },
                acceptConsent: {},
                loadSuggestions: { [] }
            )
            let navigation = ThreadListTestNavigationController(rootViewController: controller)
            let window = makeKeyWindow(showing: navigation)
            defer { window.isHidden = true }
            var recordingStarts = 0
            let composer = controller.bottomBar.composerView
            composer.dictationController = AgentDictationController(
                scheduler: AgentDictationTestScheduler(),
                requestPermission: { true },
                makeRecorder: {
                    recordingStarts += 1
                    return AgentDictationTestRecorder()
                },
                transcribe: { _ in .init(outcome: .noSpeech) },
                haptic: {},
                gestureFeedback: {},
                observeLifecycle: false
            )
            try await waitUntil { consentReads == 1 }
            for _ in 0..<20 { await Task.yield() }

            XCTAssertEqual(composer.shouldStartDictation?(), false)
            try await waitUntil { consentResponse != nil }
            navigation.pushViewController(UIViewController(), animated: false)
            try await waitUntil {
                window.layoutIfNeeded()
                return controller.view.window == nil
            }
            if isBack {
                navigation.popViewController(animated: false)
                try await waitUntil {
                    window.layoutIfNeeded()
                    return controller.view.window != nil
                }
            }
            consentResponse?.resume(returning: true)
            consentResponse = nil
            try await waitUntil { !model.items.isEmpty }
            for _ in 0..<20 { await Task.yield() }
            try await Task.sleep(for: .milliseconds(50))
            XCTAssertEqual(recordingStarts, 0, "isBack: \(isBack)")
            XCTAssertEqual(composer.dictationController?.state.phase, .idle, "isBack: \(isBack)")
            XCTAssertEqual(composer.shouldStartDictation?(), true, "isBack: \(isBack): with consent, it records at once")
        }
    }

    func testLoadingListPreservesExternallyHostedBarVisibility() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let model = AgentThreadListModel(client: try ThreadListUIClient(), newsClient: ThreadListNewsClient())
        let controller = AgentThreadListVC(model: model, loadConsent: { true }, acceptConsent: {}, loadSuggestions: { [] })
        // The root may install and show the bar before loading the selected Agent page.
        controller.setBottomBarHostedExternally(true)
        controller.bottomBar.isHidden = false
        controller.loadViewIfNeeded()
        XCTAssertFalse(controller.bottomBar.isHidden)
        try await waitUntil { !model.items.isEmpty }
        XCTAssertFalse(controller.bottomBar.isHidden)
    }

    func testConsentShowsLocalBarAndReturningOwnershipRestoresItsVisibility() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let model = AgentThreadListModel(client: try ThreadListUIClient(), newsClient: ThreadListNewsClient())
        let controller = AgentThreadListVC(model: model, loadConsent: { true }, acceptConsent: {}, loadSuggestions: { [] })
        controller.loadViewIfNeeded()
        XCTAssertFalse(controller.bottomBar.isHidden)
        try await waitUntil { !model.items.isEmpty }
        XCTAssertFalse(controller.bottomBar.isHidden)

        controller.setBottomBarHostedExternally(true)
        controller.bottomBar.isHidden = true
        controller.setBottomBarHostedExternally(false)
        XCTAssertTrue(controller.bottomBar.superview === controller.view)
        XCTAssertFalse(controller.bottomBar.isHidden)
    }

    func testListBottomBarComesOutOfTheToolbarSearchFieldAndWidensForAChat() {
        _ = WalletResourcesBundle.bundle.load()
        let width: CGFloat = 346
        let bar = AgentListBottomBar(frame: CGRect(x: 0, y: 0, width: width, height: AgentListBottomBar.height))
        bar.layoutIfNeeded()
        let field = bar.composerView
        XCTAssertEqual(field.style, .bare)
        XCTAssertEqual(field.frame.minX, AgentListBottomBar.height + AgentListBottomBar.spacing, accuracy: 0.5)
        XCTAssertEqual(field.frame.maxX, width, accuracy: 0.5)
        XCTAssertTrue(field.isUserInteractionEnabled)
        XCTAssertEqual(field.contentAlpha, 1, accuracy: 0.001)

        bar.setMorphProgress(0)
        XCTAssertEqual(field.frame.minX, 0, accuracy: 0.5)
        XCTAssertEqual(field.frame.maxX, width, accuracy: 0.5)
        // The toolbar's search field, beside its trailing button
        XCTAssertEqual(
            field.inputBackgroundFrame.width,
            width - AgentListBottomBar.height - AgentListBottomBar.spacing,
            accuracy: 0.5
        )
        XCTAssertEqual(field.contentAlpha, 0)
        XCTAssertFalse(field.isUserInteractionEnabled)
        XCTAssertTrue(bar.accessibilityElementsHidden)
        XCTAssertFalse(bar.point(inside: CGPoint(x: width - 10, y: AgentListBottomBar.height / 2), with: nil))

        bar.setMorphProgress(1)
        bar.setExpansion(1)
        bar.layoutIfNeeded()
        XCTAssertEqual(field.frame.minX, 0, accuracy: 0.5)
        XCTAssertEqual(field.frame.maxX, width, accuracy: 0.5)
        XCTAssertTrue(field.isUserInteractionEnabled)
        XCTAssertFalse(bar.accessibilityElementsHidden)
    }

    @MainActor
    func testListBottomBarCircleStandsInForTheToolbarButtonAndItsGlassMovesIntoTheHost() throws {
        _ = WalletResourcesBundle.bundle.load()
        let width: CGFloat = 346
        let host = UIView(frame: CGRect(x: 0, y: 0, width: width, height: AgentListBottomBar.height))
        let container = UIView(frame: host.frame)
        container.addSubview(host)
        let bar = AgentListBottomBar(frame: host.frame)
        container.addSubview(bar)
        bar.composerView.dictationController = AgentDictationController(
            scheduler: AgentDictationTestScheduler(),
            requestPermission: { true },
            makeRecorder: { AgentDictationTestRecorder() },
            transcribe: { _ in .init(outcome: .noSpeech) },
            haptic: {},
            gestureFeedback: {},
            observeLifecycle: false
        )
        bar.layoutIfNeeded()
        let composer = bar.composerView
        let reserve = AgentComposerMetrics.actionCircleSize + AgentComposerMetrics.actionCircleSpacing
        // Without support to offer, the field takes the trailing circle's place; offered, the headset's circle has it
        XCTAssertEqual(composer.inputBackgroundFrame.width, composer.bounds.width, accuracy: 0.5)
        composer.isSupportOffered = true
        bar.layoutIfNeeded()
        XCTAssertEqual(composer.inputBackgroundFrame.width, composer.bounds.width - reserve, accuracy: 0.5)
        composer.isSupportOffered = false

        // In the toolbar, the circle stands in for its trailing button
        bar.setMorphProgress(0)
        XCTAssertEqual(composer.inputBackgroundFrame.width, composer.bounds.width - reserve, accuracy: 0.5)
        bar.setMorphProgress(1)

        let hostGlass = UIView()
        host.addSubview(hostGlass)
        bar.setGlassHost(host)
        XCTAssertFalse(bar.point(inside: CGPoint(x: width - 10, y: AgentListBottomBar.height / 2), with: nil))
        XCTAssertEqual(bar.hostedGlassViews.count, 2)
        for glass in bar.hostedGlassViews {
            XCTAssertTrue(glass.superview === host)
        }
        // The host's own glass stays above, for its field's content to show where the bar's field grows out of it
        XCTAssertTrue(host.subviews.last === hostGlass)
        let field = try XCTUnwrap(bar.hostedGlassViews.first)
        XCTAssertEqual(field.frame.minX, composer.frame.minX, accuracy: 0.5)
        XCTAssertEqual(field.frame.width, composer.inputBackgroundFrame.width, accuracy: 0.5)

        bar.isHidden = true
        XCTAssertTrue(bar.hostedGlassViews.isEmpty)
        XCTAssertTrue(field.isHidden)
        bar.isHidden = false
        bar.setGlassHost(nil)
        XCTAssertTrue(field.isDescendant(of: composer))
    }

    func testFocusedQuestionFieldShowsSuggestionsThatStartANewChat() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let supportClient = FakeAgentV2Client()
        supportClient.isAgentSupportEnabled = true
        let client = try ThreadListUIClient()
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        func makeHints(_ pick: Int) -> [AgentHint] {
            (0..<2).map {
                AgentHint(
                    id: "hint:\(pick):\($0)", title: "Suggestion \(pick) \($0)", subtitle: "Learn",
                    prompt: "Tell me the news \(pick) \($0)", catalogVersion: "agent-starter-hints-v2"
                )
            }
        }
        var suggestionLoadCount = 0
        let newChat = UIViewController()
        var newQuestion: String?
        var newEntryPoint: ApiAgentV2EntryPoint?
        let controller = AgentThreadListVC(
            model: model,
            preloader: AgentPreloader(client: supportClient),
            loadConsent: { true },
            acceptConsent: {},
            makeNewChat: { question, entryPoint in
                newQuestion = question
                newEntryPoint = entryPoint
                return newChat
            },
            loadSuggestions: {
                suggestionLoadCount += 1
                return makeHints(suggestionLoadCount)
            }
        )
        let hints = makeHints(1)
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = makeKeyWindow(showing: navigation)
        defer { window.isHidden = true }
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        let suggestions = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentHintsSectionView }.first)
        try await waitUntil { !model.isLoading && !model.items.isEmpty }
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(suggestionLoadCount, 0, "Hidden suggestions are picked once they show")
        XCTAssertTrue(suggestions.isHidden)
        XCTAssertEqual(collection.alpha, 1)
        XCTAssertFalse(collection.accessibilityElementsHidden)
        // With chats, the headset beside the field offers support; the suggestions offer it while composing
        XCTAssertTrue(controller.bottomBar.composerView.isSupportOffered)

        controller.bottomBar.onEditingChange?(true)

        XCTAssertFalse(controller.bottomBar.composerView.isSupportOffered)
        XCTAssertFalse(suggestions.isHidden)
        XCTAssertTrue(suggestions.isUserInteractionEnabled)
        XCTAssertEqual(suggestions.alpha, 1)
        XCTAssertEqual(collection.alpha, 0)
        XCTAssertTrue(collection.accessibilityElementsHidden)
        // The suggestions stand 26 pt above the field, wherever the field is
        controller.view.layoutIfNeeded()
        let barFrame = controller.bottomBar.convert(controller.bottomBar.bounds, to: controller.view)
        XCTAssertEqual(suggestions.frame.maxY, barFrame.minY - 26, accuracy: 0.5)
        func titles() -> [String?] {
            descendants(suggestions).compactMap { ($0 as? AgentSuggestionButton)?.accessibilityLabel }
        }
        // Contact Support follows the suggestions
        try await waitUntil { titles() == hints.map(\.title) + [lang("$agent_support_contact")] }
        XCTAssertEqual(suggestionLoadCount, 1)

        // Typing and a background refresh keep the pick shown
        controller.bottomBar.composerView.setDraftText("Tell me", focus: false)
        controller.bottomBar.composerView.clearDraft()
        await model.refresh()
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(suggestionLoadCount, 1)
        XCTAssertEqual(titles(), hints.map(\.title) + [lang("$agent_support_contact")])

        let buttons = descendants(suggestions).compactMap { $0 as? AgentSuggestionButton }
        buttons[1].sendActions(for: .touchUpInside)
        XCTAssertEqual(newQuestion, hints[1].prompt)
        XCTAssertEqual(newEntryPoint, .emptyState(hintId: hints[1].id, catalogVersion: "agent-starter-hints-v2"))
        XCTAssertTrue(navigation.topViewController === newChat)

        controller.bottomBar.onEditingChange?(false)
        XCTAssertFalse(suggestions.isUserInteractionEnabled)
        XCTAssertEqual(collection.alpha, 1)
        XCTAssertFalse(collection.accessibilityElementsHidden)

        // Shown again, the suggestions are a new pick
        try await waitUntil { navigation.transitionCoordinator == nil }
        navigation.popToRootViewController(animated: false)
        controller.bottomBar.onEditingChange?(true)
        try await waitUntil { titles() == makeHints(2).map(\.title) + [lang("$agent_support_contact")] }
        XCTAssertEqual(suggestionLoadCount, 2)

        // The config keeping support off hides the headset, which could not call an operator
        controller.bottomBar.onEditingChange?(false)
        try await waitUntil { controller.bottomBar.composerView.isSupportOffered }
        supportClient.isAgentSupportEnabled = false
        controller.walletCore(event: .configChanged)
        XCTAssertFalse(controller.bottomBar.composerView.isSupportOffered)
    }

    func testAnswerBroughtByALoadUnderWayEndsTheRowsStatusAsTheRowMoves() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        let model = AgentThreadListModel(
            client: client,
            newsClient: ThreadListNewsClient(),
            preloader: AgentPreloader(client: LiveAgentV2Client())
        )
        let (controller, _, window, collection) = try await showLoadedList(of: model)
        defer { window.isHidden = true }
        let threadId = client.thread.id
        controller.walletCore(event: .agentV2(try runUpdate("runStarted", threadId: threadId, extra: ["threadRevision": 2])))

        // A load is under way when the answer completes, and it already has the answer
        client.heldResponseCount = 2
        controller.walletCore(event: .agentV2(.threadChanged(threadId: threadId, thread: client.thread)))
        try await waitUntil { client.pendingResponse != nil }
        controller.walletCore(event: .agentV2(try runUpdate("messageCompleted", threadId: threadId, extra: [
            "messageId": "answer", "finishReason": "complete",
        ])))
        XCTAssertEqual(model.getActivityText(threadId: threadId), lang("$agent_activity_analyzing_request"))
        client.response = try JSONDecoder().decode(ApiAgentV2ThreadListResponse.self, from: Data("""
        {
            "protocolVersion": 2,
            "threads": [{
                "thread": {
                    "id": "portfolio-thread",
                    "revision": 3,
                    "createdAt": "2026-10-19T10:00:00Z",
                    "updatedAt": "2026-10-19T10:05:00Z",
                    "lastActivityAt": "2026-10-19T10:05:00Z",
                    "messageCount": 4,
                    "title": "My portfolio",
                    "icon": "📊",
                    "isPinned": true
                },
                "preview": "TON is up 3% today."
            }]
        }
        """.utf8))
        client.pendingResponse?.resume(returning: client.response)
        client.pendingResponse = nil

        // The answer's preview takes the status's place in that load, before the refresh the answer asked for
        try await waitUntil { client.pendingResponse != nil }
        XCTAssertNil(model.getActivityText(threadId: threadId))
        collection.layoutIfNeeded()
        let cell = try XCTUnwrap(collection.cellForItem(at: IndexPath(item: 0, section: 0)) as? AgentThreadCell)
        XCTAssertNil(cell.activityText)
        client.pendingResponse?.resume(returning: client.response)
        client.pendingResponse = nil
        try await waitUntil { !model.isLoading && client.pendingResponse == nil }
    }

    func testThreadChangeDuringRefreshQueuesAnotherRefresh() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.shouldHoldFirstResponse = true
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let controller = AgentThreadListVC(model: model, loadConsent: { true }, acceptConsent: {}, loadSuggestions: { [] })
        controller.loadViewIfNeeded()
        try await waitUntil { client.queries.count == 1 && client.pendingResponse != nil }

        controller.walletCore(event: .agentV2(.threadChanged(threadId: client.thread.id, thread: client.thread)))
        client.pendingResponse?.resume(returning: client.response)
        client.pendingResponse = nil
        try await waitUntil { client.queries.count == 2 && !model.isLoading }

        XCTAssertEqual(model.items.map { $0.thread.id }, ["portfolio-thread"])
    }

    func testEmptyChatsKeepSuggestionsVisibleWithoutFocus() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.response = try JSONDecoder().decode(ApiAgentV2ThreadListResponse.self, from: Data("""
        {"protocolVersion":4,"threads":[]}
        """.utf8))
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let hint = AgentHint(id: "starter", title: "Explain TON", subtitle: "", prompt: "Explain TON")
        let controller = AgentThreadListVC(model: model, loadConsent: { true }, acceptConsent: {}, loadSuggestions: { [hint] })
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.rootViewController = navigation
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        try await waitUntil {
            model.hasLoaded && !model.isLoading && collection.numberOfSections == 0
        }
        collection.layoutIfNeeded()

        let suggestions = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentHintsSectionView }.first)
        try await waitUntil { !suggestions.isHidden && suggestions.alpha == 1 }
        XCTAssertFalse(controller.bottomBar.isEditing)
        XCTAssertEqual(collection.alpha, 1)
        XCTAssertFalse(collection.accessibilityElementsHidden)
        XCTAssertTrue(suggestions.isUserInteractionEnabled)
        XCTAssertFalse(descendants(controller.view).contains { ($0 as? UILabel)?.text == lang("Ask a question to start a new chat.") })
        controller.bottomBar.onEditingChange?(false)
        XCTAssertFalse(suggestions.isHidden)
        XCTAssertTrue(suggestions.isUserInteractionEnabled)
    }

    /// Chats that failed to load leave, in place of the suggestions that would say there are none, the failure with
    /// Retry in the middle of the list, which loads them
    func testFailedLoadWithoutChatsShowsTheFailureAndRetryLoadsTheChats() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.listError = ThreadListUITestError.unavailable
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let hint = AgentHint(id: "starter", title: "Explain TON", subtitle: "", prompt: "Explain TON")
        let controller = AgentThreadListVC(model: model, loadConsent: { true }, acceptConsent: {}, loadSuggestions: { [hint] })
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.rootViewController = navigation
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        let failure = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentLoadErrorView }.first)
        try await waitUntil {
            model.hasLoadFailed && !model.isLoading && collection.numberOfSections == 0
        }
        window.layoutIfNeeded()
        collection.layoutIfNeeded()

        XCTAssertFalse(failure.isHidden)
        XCTAssertEqual(failure.alpha, 1)
        XCTAssertEqual(failure.label.text, lang("$agent_chats_unavailable"))
        XCTAssertFalse(failure.retryButton.isHidden)
        XCTAssertEqual(failure.frame.midX, collection.frame.midX, accuracy: 1)
        let suggestions = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentHintsSectionView }.first)
        XCTAssertTrue(suggestions.isHidden)
        let skeleton = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentThreadListSkeletonView }.first)
        XCTAssertFalse(skeleton.isShowing)

        client.listError = nil
        let retry = failure.retryButton
        let action = try XCTUnwrap(retry.actions(forTarget: failure, forControlEvent: .touchUpInside)?.first)
        failure.perform(NSSelectorFromString(action), with: retry)
        try await waitUntil {
            !model.hasLoadFailed && !model.isLoading && collection.numberOfSections == 1
        }
        XCTAssertTrue(failure.isHidden)
        XCTAssertEqual(model.items.map { $0.thread.id }, ["portfolio-thread"])
    }

    /// A page that failed to load leaves the chats in place and ends the list with a chat's failure line, which waits
    /// for its Retry rather than asking again as the rows come on screen
    func testFailedPageEndsTheListWithAFailureLineWhoseRetryLoadsIt() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.response = try makeThreadListResponse(count: 1, nextCursor: "older")
        client.pageError = ThreadListUITestError.unavailable
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let controller = AgentThreadListVC(model: model, loadConsent: { true }, acceptConsent: {}, loadSuggestions: { [] })
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.rootViewController = navigation
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        let lastRow = IndexPath(item: 0, section: 0)
        let lineIndexPath = IndexPath(item: 0, section: 1)
        try await waitUntil {
            collection.layoutIfNeeded()
            return model.hasPageLoadFailed && !model.isLoading && collection.numberOfSections == 2
                && collection.cellForItem(at: lineIndexPath) != nil
        }

        let line = try XCTUnwrap(collection.cellForItem(at: lineIndexPath) as? AgentSystemMessageCell)
        XCTAssertEqual(line.accessibilityIdentifier, "AgentThreadListPageFailure")
        let caption = try XCTUnwrap(descendants(line).compactMap { $0 as? UITextView }.first { !$0.isHidden })
        XCTAssertTrue(caption.text.hasPrefix(lang("$agent_chats_unavailable")), caption.text)
        XCTAssertTrue(caption.text.hasSuffix(lang("Retry")), caption.text)
        XCTAssertEqual(model.items.map { $0.thread.id }, ["thread-0"])
        XCTAssertEqual(client.cursors, [nil, "older"])
        XCTAssertTrue(descendants(controller.view).compactMap { $0 as? AgentLoadErrorView }.allSatisfy(\.isHidden))

        let row = try XCTUnwrap(collection.cellForItem(at: lastRow))
        controller.collectionView(collection, willDisplay: row, forItemAt: lastRow)
        for _ in 0..<10 { await Task.yield() }
        XCTAssertEqual(client.cursors, [nil, "older"])

        client.pageError = nil
        client.olderResponse = try makeThreadListResponse(count: 1, firstIndex: 1)
        let retryURL = try XCTUnwrap(URL(string: "agent-control:retry-load"))
        _ = line.textView(caption, shouldInteractWith: retryURL, in: NSRange(location: 0, length: 1))
        try await waitUntil {
            !model.hasPageLoadFailed && !model.isLoading && collection.numberOfSections == 1
        }
        XCTAssertEqual(model.items.map { $0.thread.id }, ["thread-0", "thread-1"])
        XCTAssertEqual(client.cursors, [nil, "older", "older"])
    }

    func testRefreshingChatsKeepsTheListHiddenWhileComposing() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let (controller, _, window, collection) = try await showLoadedList(of: model)
        defer { window.isHidden = true }
        controller.bottomBar.focus()
        try await waitUntil { controller.bottomBar.isEditing }
        XCTAssertEqual(collection.alpha, 0)

        await model.refresh()
        window.layoutIfNeeded()
        XCTAssertTrue(controller.bottomBar.isEditing)
        XCTAssertEqual(collection.alpha, 0)
        XCTAssertTrue(collection.accessibilityElementsHidden)

        controller.bottomBar.resignEditing()
        try await waitUntil { !controller.bottomBar.isEditing }
        XCTAssertEqual(collection.alpha, 1)
        XCTAssertFalse(collection.accessibilityElementsHidden)
    }

    func testCachedListAppearsWithoutASkeletonWhileTheServerIsPending() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.cachedItems = client.response.threads
        client.shouldHoldCachedThreads = true
        client.shouldHoldFirstResponse = true
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let controller = AgentThreadListVC(model: model, loadConsent: { true }, acceptConsent: {}, loadSuggestions: { [] })
        let window = makeKeyWindow(showing: ThreadListTestNavigationController(rootViewController: controller))
        defer {
            client.pendingCachedThreads?.resume()
            client.pendingResponse?.resume(returning: client.response)
            window.isHidden = true
        }
        try await waitUntil { client.pendingCachedThreads != nil && client.pendingResponse != nil }
        controller.view.layoutIfNeeded()
        let skeleton = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentThreadListSkeletonView }.first)
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        XCTAssertFalse(skeleton.isShowing, "The initial cache read must finish before showing placeholders")

        client.pendingCachedThreads?.resume()
        client.pendingCachedThreads = nil
        try await waitUntil { model.isShowingCachedThreads }
        controller.view.layoutIfNeeded()
        XCTAssertFalse(skeleton.isShowing)
        XCTAssertNil(opacityAnimation(on: skeleton.layer), "Cached rows must not crossfade from a skeleton")
        XCTAssertEqual(collection.alpha, 1)
        XCTAssertEqual(collection.numberOfSections, 1)
        XCTAssertEqual(collection.numberOfItems(inSection: 0), 1)
        XCTAssertTrue(model.isLoading, "Cached rows appear before the server responds")
    }

    func testEmptyCacheShowsLoadingThenTheOfflineError() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.cachedItems = []
        client.shouldHoldCachedThreads = true
        client.shouldHoldFirstResponse = true
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let controller = AgentThreadListVC(model: model, loadConsent: { true }, acceptConsent: {}, loadSuggestions: { [] })
        let window = makeKeyWindow(showing: ThreadListTestNavigationController(rootViewController: controller))
        defer {
            client.pendingCachedThreads?.resume()
            client.pendingResponse?.resume(returning: client.response)
            window.isHidden = true
        }
        try await waitUntil { client.pendingCachedThreads != nil && client.pendingResponse != nil }
        let skeleton = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentThreadListSkeletonView }.first)
        XCTAssertFalse(skeleton.isShowing)

        client.pendingCachedThreads?.resume()
        client.pendingCachedThreads = nil
        try await waitUntil { skeleton.isShowing }
        XCTAssertFalse(model.hasLoaded)

        client.pendingResponse?.resume(throwing: URLError(.notConnectedToInternet))
        client.pendingResponse = nil
        try await waitUntil { model.hasLoadFailed }
        XCTAssertFalse(skeleton.isShowing)
        XCTAssertTrue(descendants(controller.view).compactMap { $0 as? AgentLoadErrorView }.contains { !$0.isHidden })
    }

    func testLoadingListKeepsTheSkeletonVisible() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.shouldHoldFirstResponse = true
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let controller = AgentThreadListVC(model: model, loadConsent: { true }, acceptConsent: {}, loadSuggestions: { [] })
        let window = makeKeyWindow(showing: ThreadListTestNavigationController(rootViewController: controller))
        defer {
            client.pendingResponse?.resume(returning: client.response)
            client.pendingResponse = nil
            window.isHidden = true
        }
        try await waitUntil { client.pendingResponse != nil }
        controller.view.layoutIfNeeded()
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        let skeleton = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentThreadListSkeletonView }.first)
        skeleton.layoutIfNeeded()

        XCTAssertFalse(model.hasLoaded)
        XCTAssertTrue(skeleton.isShowing)
        XCTAssertEqual(effectiveOpacity(of: skeleton), 1, accuracy: 0.001,
                       "Hiding the collection must not hide the skeleton through its ancestor hierarchy")
        XCTAssertEqual(effectiveOpacity(of: collection), 0, accuracy: 0.001)
        XCTAssertEqual(collection.numberOfSections, 0)
        let firstRowTop = collection.frame.minY + collection.adjustedContentInset.top
        XCTAssertEqual(skeleton.frame.minY, firstRowTop, accuracy: 0.5)
        let shapeLayers = (skeleton.layer.sublayers ?? []).compactMap { $0 as? CAShapeLayer }
        let shapes: CGPath = try XCTUnwrap(shapeLayers.first?.path)
        let avatarCenter = CGPoint(
            x: AgentThreadRowMetrics.horizontalInset + AgentThreadRowMetrics.avatarSize / 2,
            y: AgentThreadRowMetrics.avatarTop + AgentThreadRowMetrics.avatarSize / 2
        )
        XCTAssertTrue(shapes.contains(avatarCenter), "The first row has an avatar placeholder")

        controller.bottomBar.focus()
        try await waitUntil { controller.bottomBar.isEditing && skeleton.isHidden }
        XCTAssertFalse(skeleton.isShowing, "Loading rows must also stay away while a new question is being composed")
        XCTAssertEqual(collection.alpha, 0)
        controller.bottomBar.resignEditing()
        try await waitUntil { !controller.bottomBar.isEditing }
        XCTAssertTrue(skeleton.isShowing)
        XCTAssertEqual(collection.alpha, 0)
    }

    func testLoadedListCrossfadesWithItsSkeleton() async throws {
        _ = WalletResourcesBundle.bundle.load()
        try XCTSkipIf(UIAccessibility.isReduceMotionEnabled, "This checks the animated reveal")
        let client = try ThreadListUIClient()
        client.shouldHoldFirstResponse = true
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let controller = AgentThreadListVC(model: model, loadConsent: { true }, acceptConsent: {}, loadSuggestions: { [] })
        let window = makeKeyWindow(showing: ThreadListTestNavigationController(rootViewController: controller))
        defer {
            client.pendingResponse?.resume(returning: client.response)
            client.pendingResponse = nil
            window.isHidden = true
        }
        try await waitUntil { client.pendingResponse != nil }
        controller.view.layoutIfNeeded()
        let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
        let skeleton = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? AgentThreadListSkeletonView }.first)
        XCTAssertEqual(effectiveOpacity(of: skeleton), 1, accuracy: 0.001)
        XCTAssertEqual(collection.alpha, 0)

        client.pendingResponse?.resume(returning: client.response)
        client.pendingResponse = nil
        try await waitUntil { model.hasLoaded && !model.isLoading }
        let fadeIn = try XCTUnwrap(opacityAnimation(on: collection.layer), "Loaded rows must fade in")
        let fadeOut = try XCTUnwrap(opacityAnimation(on: skeleton.layer), "Skeleton rows must fade out")
        XCTAssertEqual((fadeIn.fromValue as? NSNumber)?.doubleValue, 0)
        XCTAssertEqual((fadeIn.toValue as? NSNumber)?.floatValue ?? collection.layer.opacity, 1)
        XCTAssertEqual((fadeOut.fromValue as? NSNumber)?.doubleValue, 1)
        XCTAssertEqual((fadeOut.toValue as? NSNumber)?.floatValue ?? skeleton.layer.opacity, 0)
        XCTAssertEqual(fadeIn.duration, 0.3, accuracy: 0.001)
        XCTAssertEqual(fadeOut.duration, fadeIn.duration, accuracy: 0.001)
        XCTAssertEqual(fadeOut.beginTime, fadeIn.beginTime, accuracy: 0.02)
        XCTAssertEqual(fadeOut.timingFunction, fadeIn.timingFunction)

        XCTAssertNotNil(opacityAnimation(on: collection.layer))
        XCTAssertNotNil(opacityAnimation(on: skeleton.layer))
        try await Task.sleep(for: .milliseconds(100))
        let rowOpacity = try XCTUnwrap(collection.layer.presentation()?.opacity)
        let skeletonOpacity = try XCTUnwrap(skeleton.layer.presentation()?.opacity)
        XCTAssertGreaterThan(rowOpacity, 0)
        XCTAssertLessThan(rowOpacity, 1)
        XCTAssertGreaterThan(skeletonOpacity, 0)
        XCTAssertLessThan(skeletonOpacity, 1)
        XCTAssertEqual(rowOpacity + skeletonOpacity, 1, accuracy: 0.12)
        XCTAssertFalse(skeleton.isHidden)

        try await waitUntil { skeleton.isHidden }
        XCTAssertEqual(effectiveOpacity(of: collection), 1, accuracy: 0.001)
        XCTAssertEqual(effectiveOpacity(of: skeleton), 0)
        collection.layoutIfNeeded()
        XCTAssertTrue(collection.cellForItem(at: IndexPath(item: 0, section: 0)) is AgentThreadCell)
    }

    func testChatMovingUpWithANewMessageLeavesTheRowsOnScreenInPlaceAsInTelegram() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.response = try makeThreadListResponse(count: 30)
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let (_, _, window, collection) = try await showLoadedList(of: model, rowCount: 30)
        defer { window.isHidden = true }
        collection.layoutIfNeeded()

        let topInset = collection.adjustedContentInset.top
        collection.contentOffset.y = -topInset + 600
        collection.layoutIfNeeded()
        func getScreenFrames() -> [(id: String, frame: CGRect)] {
            let visibleTop = collection.contentOffset.y + collection.adjustedContentInset.top
            return collection.indexPathsForVisibleItems.compactMap { indexPath -> (id: String, frame: CGRect)? in
                guard indexPath.section == 0, let frame = collection.layoutAttributesForItem(at: indexPath)?.frame,
                      frame.maxY > visibleTop else { return nil }
                return ("thread-\(indexPath.item)", frame.offsetBy(dx: 0, dy: -collection.contentOffset.y))
            }.sorted { $0.frame.minY < $1.frame.minY }
        }
        let before = getScreenFrames()
        XCTAssertGreaterThan(before.count, 3)
        let moving = before[0]
        let movingIndex = try XCTUnwrap(Int(moving.id.dropFirst("thread-".count)))

        // The top chat on screen gets a new message and goes to the top of the list, above the screen
        client.response = try makeThreadListResponse(count: 30, latest: movingIndex)
        await model.refresh()
        collection.layoutIfNeeded()

        let moved = try XCTUnwrap(collection.layoutAttributesForItem(at: IndexPath(item: 0, section: 0))?.frame)
        XCTAssertLessThanOrEqual(moved.maxY, collection.contentOffset.y + topInset)
        // The rows under it close up its place on screen, and the rest stay as they were
        let nextFrame = try XCTUnwrap(collection.layoutAttributesForItem(at: IndexPath(item: movingIndex + 1, section: 0))?.frame)
        XCTAssertEqual(nextFrame.minY - collection.contentOffset.y, max(moving.frame.minY, topInset), accuracy: 0.5)
        let laterFrame = try XCTUnwrap(collection.layoutAttributesForItem(at: IndexPath(item: movingIndex + 2, section: 0))?.frame)
        XCTAssertEqual(laterFrame.minY - nextFrame.minY, before[2].frame.minY - before[1].frame.minY, accuracy: 0.5)

        // At the top of the list, the rows make way for the chat coming in above them
        collection.contentOffset.y = -topInset
        collection.layoutIfNeeded()
        client.response = try makeThreadListResponse(count: 30, latest: 5)
        await model.refresh()
        collection.layoutIfNeeded()
        XCTAssertEqual(collection.contentOffset.y, -topInset, accuracy: 0.5)
        let first = try XCTUnwrap(collection.cellForItem(at: IndexPath(item: 0, section: 0)) as? AgentThreadCell)
        XCTAssertEqual(first.titleLabel.text, "Chat 5")
    }

    /// A chat started while the list is away, under the chat, is in the list from the first frame it is back: the SDK's
    /// report of its first message puts its row in the list at once, and a load that doesn't have it yet keeps it
    func testChatStartedWhileTheListIsAwayIsInItFromItsFirstFrameBack() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let (controller, navigation, window, collection) = try await showLoadedList(of: model)
        defer { window.isHidden = true }
        navigation.pushViewController(UIViewController(), animated: false)
        try await waitUntil {
            window.layoutIfNeeded()
            return controller.view.window == nil
        }
        let queryCount = client.queries.count

        let started = try makeThread(id: "new-thread", title: "New question", lastActivityAt: "2026-10-19T11:00:00Z")
        controller.walletCore(event: .agentV2(.threadChanged(threadId: started.id, thread: started)))
        XCTAssertEqual(model.items.first { $0.thread.id == started.id }?.thread, started, "In the list's model at once")
        XCTAssertEqual(collection.numberOfSections, 2, "Pinned and the new chat's day")
        try await waitUntil { client.queries.count > queryCount && !model.isLoading }
        XCTAssertTrue(model.items.contains { $0.thread.id == started.id }, "A load the server answers without it keeps it")

        navigation.popViewController(animated: false)
        window.layoutIfNeeded()
        collection.layoutIfNeeded()
        let titles = collection.visibleCells.compactMap { ($0 as? AgentThreadCell)?.titleLabel.text }
        XCTAssertTrue(titles.contains("New question"), "Its row shows from the first frame back")
    }

    /// On screen at the top of the list, a chat coming in moves the rows below it on the list's spring as it fades in,
    /// or the list cross-fades with Reduce Motion; a change to what a row shows reconfigures it in place
    func testChatComingInOnScreenMovesTheRowsAndAChangeReconfiguresTheRowInPlace() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.response = try makeThreadListResponse(count: 3)
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let (controller, _, window, collection) = try await showLoadedList(of: model, rowCount: 3)
        defer { window.isHidden = true }
        collection.layoutIfNeeded()
        func findCell(titled title: String) -> AgentThreadCell? {
            collection.visibleCells.compactMap { $0 as? AgentThreadCell }.first { $0.titleLabel.text == title }
        }
        let firstRow = try XCTUnwrap(findCell(titled: "Chat 0"))
        let firstRowY = firstRow.frame.minY

        let started = try makeThread(id: "new-thread", title: "New question", lastActivityAt: "2026-10-19T10:59:00Z")
        controller.walletCore(event: .agentV2(.threadChanged(threadId: started.id, thread: started)))
        collection.layoutIfNeeded()
        let newRow = try XCTUnwrap(findCell(titled: "New question"), "The new chat comes in at the top")
        XCTAssertLessThan(newRow.frame.minY, firstRow.frame.minY)
        XCTAssertGreaterThan(firstRow.frame.minY, firstRowY, "The rows below make way")
        if UIAccessibility.isReduceMotionEnabled {
            XCTAssertFalse(collection.layer.animationKeys()?.isEmpty ?? true, "The list cross-fades")
        } else {
            XCTAssertTrue(firstRow.layer.animationKeys()?.contains { $0.hasPrefix("position") } == true,
                          "A row below moves on the spring")
            XCTAssertFalse(newRow.layer.animationKeys()?.isEmpty ?? true, "The new row comes in animated")
        }
        try await Task.sleep(for: .milliseconds(600))

        // A new title for a row on screen changes the row where it is
        let renamedRow = try XCTUnwrap(findCell(titled: "Chat 1"))
        let thread = try XCTUnwrap(model.items.first { $0.thread.id == "thread-1" }?.thread)
        let renamed = try makeThread(id: thread.id, title: "Renamed", lastActivityAt: thread.lastActivityAt, revision: thread.revision + 1)
        controller.walletCore(event: .agentV2(.threadChanged(threadId: renamed.id, thread: renamed)))
        collection.layoutIfNeeded()
        XCTAssertTrue(findCell(titled: "Renamed") === renamedRow, "The same row, reconfigured")
        XCTAssertNil(renamedRow.layer.animationKeys()?.first { $0.hasPrefix("position") || $0.hasPrefix("opacity") },
                     "Not inserted again")
    }

    /// As the SDK's list does, the list has a chat while the user has written in it and it has messages: a chat cleared
    /// of its messages leaves the list at once, and loads the server answers from before the clearing don't bring it
    /// back, until it is written in again. A news discussion left with its post alone leaves it too, and a change that
    /// keeps a chat in the list updates its row in place.
    func testClearedChatOrUntouchedDiscussionLeavesTheListAndALoadDoesNotBringItBack() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.response = try makeThreadListResponse(count: 3)
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let (controller, _, window, collection) = try await showLoadedList(of: model, rowCount: 3)
        defer { window.isHidden = true }
        func isListed(_ id: String) -> Bool { model.items.contains { $0.thread.id == id } }
        let listed = try XCTUnwrap(model.items.first { $0.thread.id == "thread-1" }?.thread)

        let cleared = try makeThread(
            id: listed.id, title: "Chat 1", lastActivityAt: listed.lastActivityAt, revision: listed.revision + 1, messageCount: 0
        )
        let queryCount = client.queries.count
        controller.walletCore(event: .agentV2(.threadChanged(threadId: cleared.id, thread: cleared)))
        XCTAssertFalse(isListed(listed.id), "A cleared chat leaves the list")
        collection.layoutIfNeeded()
        XCTAssertEqual(collection.numberOfItems(inSection: 0), 2)
        // The server still has it as it was before the clearing
        try await waitUntil { client.queries.count > queryCount && !model.isLoading }
        XCTAssertFalse(isListed(listed.id), "The load the change started doesn't bring it back")
        await model.refresh()
        XCTAssertFalse(isListed(listed.id), "Nor does a later one")
        let stale = try makeThread(id: listed.id, title: "Chat 1", lastActivityAt: listed.lastActivityAt, revision: listed.revision)
        controller.walletCore(event: .agentV2(.threadChanged(threadId: stale.id, thread: stale)))
        XCTAssertFalse(isListed(listed.id), "Nor a report from before the clearing")

        let rewritten = try makeThread(
            id: listed.id, title: "Chat 1", lastActivityAt: "2026-10-19T10:58:00Z", revision: listed.revision + 2, messageCount: 1
        )
        controller.walletCore(event: .agentV2(.threadChanged(threadId: rewritten.id, thread: rewritten)))
        XCTAssertTrue(isListed(listed.id), "Written in again, it comes back")
        await model.refresh()
        XCTAssertTrue(isListed(listed.id), "And stays through a load the server answers from before")

        // A news discussion with the user's message gone, its post alone left
        let discussion = try makeThread(
            id: "discussion", title: "News of the day", lastActivityAt: "2026-10-19T10:57:00Z", messageCount: 3,
            isNewsDiscussion: true
        )
        controller.walletCore(event: .agentV2(.threadChanged(threadId: discussion.id, thread: discussion)))
        XCTAssertTrue(isListed(discussion.id), "Written in, a discussion is in the list")
        let untouched = try makeThread(
            id: discussion.id, title: "News of the day", lastActivityAt: discussion.lastActivityAt, revision: 2, messageCount: 1,
            isNewsDiscussion: true
        )
        controller.walletCore(event: .agentV2(.threadChanged(threadId: untouched.id, thread: untouched)))
        XCTAssertFalse(isListed(discussion.id), "With its post alone it leaves the list")
        await model.refresh()
        XCTAssertFalse(isListed(discussion.id))

        // A chat that keeps its messages changes in place
        try await Task.sleep(for: .milliseconds(600))
        collection.layoutIfNeeded()
        let row = try XCTUnwrap(collection.visibleCells.compactMap { $0 as? AgentThreadCell }.first { $0.titleLabel.text == "Chat 0" })
        let chat = try XCTUnwrap(model.items.first { $0.thread.id == "thread-0" }?.thread)
        let renamed = try makeThread(
            id: chat.id, title: "Renamed", lastActivityAt: chat.lastActivityAt, revision: chat.revision + 1, messageCount: 2
        )
        controller.walletCore(event: .agentV2(.threadChanged(threadId: renamed.id, thread: renamed)))
        collection.layoutIfNeeded()
        XCTAssertEqual(model.items.first { $0.thread.id == chat.id }?.thread, renamed)
        XCTAssertTrue(collection.visibleCells.compactMap { $0 as? AgentThreadCell }.first { $0.titleLabel.text == "Renamed" } === row)
    }

    private func makeThread(
        id: String,
        title: String,
        lastActivityAt: String,
        revision: Int = 1,
        messageCount: Int = 1,
        isNewsDiscussion: Bool = false
    ) throws -> ApiAgentV2ThreadSummary {
        var thread: [String: Any] = [
            "id": id,
            "revision": revision,
            "createdAt": "2026-10-19T09:00:00Z",
            "updatedAt": lastActivityAt,
            "lastActivityAt": lastActivityAt,
            "messageCount": messageCount,
            "title": title,
            "isPinned": false,
        ]
        if isNewsDiscussion {
            thread["news"] = ["eventId": 7, "headline": "News of the day", "publishedAt": "2026-10-19T09:00:00Z"]
        }
        return try JSONDecoder().decode(ApiAgentV2ThreadSummary.self, from: JSONSerialization.data(withJSONObject: thread))
    }

    func testDayChangeUpdatesRetainedHeadersWithoutFetchingOrMovingRows() async throws {
        _ = WalletResourcesBundle.bundle.load()
        let client = try ThreadListUIClient()
        client.response = try makeThreadListResponse(count: 30)
        let model = AgentThreadListModel(client: client, newsClient: ThreadListNewsClient())
        let calendar = LocalizationSupport.shared.calendar
        let day = calendar.startOfDay(for: AgentV2DateParser.date(client.thread.lastActivityAt))
        let nextDay = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: day))
        var now = nextDay.addingTimeInterval(-1)
        let (_, _, window, collection) = try await showLoadedList(of: model, rowCount: 30, getCurrentDate: { now })
        defer { window.isHidden = true }
        collection.contentOffset.y = -collection.adjustedContentInset.top + 600
        collection.layoutIfNeeded()
        let indexPath = IndexPath(item: 0, section: 0)
        let header = try XCTUnwrap(collection.supplementaryView(
            forElementKind: UICollectionView.elementKindSectionHeader, at: indexPath
        ))
        let label = try XCTUnwrap(descendants(header).compactMap { $0 as? UILabel }.first)
        XCTAssertEqual(label.text, lang("Today"))
        let offset = collection.contentOffset
        let cells = collection.visibleCells
        let threadRequestCount = client.queries.count

        now = nextDay
        NotificationCenter.default.post(name: UIApplication.significantTimeChangeNotification, object: UIApplication.shared)
        collection.layoutIfNeeded()
        XCTAssertEqual(label.text, lang("Yesterday"))
        XCTAssertTrue(header === collection.supplementaryView(
            forElementKind: UICollectionView.elementKindSectionHeader, at: indexPath
        ))
        XCTAssertEqual(collection.contentOffset, offset)
        XCTAssertEqual(Set(collection.visibleCells.map(ObjectIdentifier.init)), Set(cells.map(ObjectIdentifier.init)))

        // Let any refresh task scheduled by the notification reach its client before checking the request counts
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(client.queries.count, threadRequestCount)

        // Ordinary model updates also retain the same day's header across midnight
        now = try XCTUnwrap(calendar.date(byAdding: .day, value: 1, to: nextDay))
        await model.refresh()
        collection.layoutIfNeeded()
        XCTAssertEqual(label.text, AgentThreadDateFormatting.headerText(for: day, relativeTo: now))
        XCTAssertEqual(collection.contentOffset, offset)
    }

    /// `count` chats, the first the latest, or `latest` latest of all
    private func makeThreadListResponse(
        count: Int,
        latest: Int? = nil,
        firstIndex: Int = 0,
        nextCursor: String? = nil
    ) throws -> ApiAgentV2ThreadListResponse {
        let threads = (firstIndex..<firstIndex + count).map { index -> [String: Any] in
            let minute = index == latest ? 59 : 50 - index
            let date = String(format: "2026-10-19T10:%02d:00Z", max(0, minute))
            return [
                "thread": [
                    "id": "thread-\(index)",
                    "revision": 1,
                    "createdAt": "2026-10-19T09:00:00Z",
                    "updatedAt": date,
                    "lastActivityAt": date,
                    "messageCount": 2,
                    "title": "Chat \(index)",
                    "isPinned": false,
                ] as [String: Any],
                "preview": "Message \(index)",
            ]
        }
        var json: [String: Any] = ["protocolVersion": 2, "threads": threads]
        json["nextCursor"] = nextCursor
        let data = try JSONSerialization.data(withJSONObject: json)
        return try JSONDecoder().decode(ApiAgentV2ThreadListResponse.self, from: data)
    }

    private func makeThreadListItem(
        title: String?,
        preview: String?,
        isPinned: Bool = false,
        hasCustomTitle: Bool = false,
        support: ApiAgentV2ThreadSupport? = nil,
        digest: ApiAgentV2ThreadDigestCard? = nil
    ) throws -> ApiAgentV2ThreadListItem {
        var thread: [String: Any] = [
            "id": "portfolio-thread",
            "revision": 1,
            "createdAt": "2026-10-19T10:00:00Z",
            "updatedAt": "2026-10-19T10:00:00Z",
            "lastActivityAt": "2026-10-19T10:00:00Z",
            "messageCount": 2,
            "isPinned": isPinned,
            "title": title as Any? ?? NSNull()
        ]
        if hasCustomTitle {
            thread["hasCustomTitle"] = true
        }
        if let support {
            thread["support"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(support))
        }
        if let digest {
            thread["digest"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(digest))
        }
        let data = try JSONSerialization.data(withJSONObject: [
            "thread": thread,
            "preview": preview as Any? ?? NSNull()
        ])
        return try JSONDecoder().decode(ApiAgentV2ThreadListItem.self, from: data)
    }

    private func runUpdate(_ kind: String, threadId: String, extra: [String: Any] = [:]) throws -> ApiAgentV2ClientUpdate {
        var update: [String: Any] = ["kind": kind, "clientRunId": "client-1", "runId": "run-1", "threadId": threadId]
        update.merge(extra) { _, new in new }
        return try JSONDecoder().decode(ApiAgentV2ClientUpdate.self, from: JSONSerialization.data(withJSONObject: update))
    }

    /// Shows the list of `model` on the test phone's screen and waits until its `rowCount` chats are on it
    private func showLoadedList(
        of model: AgentThreadListModel,
        rowCount: Int = 1,
        hasConsent: Bool = true,
        getCurrentDate: @escaping () -> Date = { .now }
    ) async throws -> (AgentThreadListVC, ThreadListTestNavigationController, UIWindow, UICollectionView) {
        let controller = AgentThreadListVC(
            model: model, loadConsent: { hasConsent }, acceptConsent: {}, loadSuggestions: { [] },
            getCurrentDate: getCurrentDate
        )
        let navigation = ThreadListTestNavigationController(rootViewController: controller)
        let window: UIWindow
        if let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first {
            window = UIWindow(windowScene: scene)
            window.frame = CGRect(x: 0, y: 0, width: 402, height: 874)
            window.rootViewController = navigation
            window.makeKeyAndVisible()
        } else {
            window = makeKeyWindow(showing: navigation)
        }
        do {
            let collection = try XCTUnwrap(descendants(controller.view).compactMap { $0 as? UICollectionView }.first)
            try await waitUntil {
                window.layoutIfNeeded()
                navigation.view.layoutIfNeeded()
                controller.view.layoutIfNeeded()
                collection.layoutIfNeeded()
                guard !model.isLoading, collection.numberOfSections == (rowCount == 0 ? 0 : 1),
                      rowCount == 0 || collection.numberOfItems(inSection: 0) == rowCount else { return false }
                // A diffable snapshot is ready before UIKit has necessarily created its visible cells.
                return rowCount == 0 || collection.cellForItem(at: IndexPath(item: 0, section: 0)) != nil
            }
            return (controller, navigation, window, collection)
        } catch {
            window.isHidden = true
            throw error
        }
    }

    private func waitUntil(
        file: StaticString = #filePath,
        line: UInt = #line,
        _ predicate: @escaping () -> Bool
    ) async throws {
        for _ in 0..<100 {
            if predicate() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("Thread list did not settle within 2 seconds", file: file, line: line)
        throw ThreadListUITestError.timedOut
    }

    private func descendants(_ view: UIView) -> [UIView] {
        view.subviews.flatMap { [$0] + descendants($0) }
    }

    private func effectiveOpacity(of view: UIView) -> CGFloat {
        var opacity: CGFloat = 1
        var current: UIView? = view
        while let ancestor = current {
            if ancestor.isHidden { return 0 }
            opacity *= ancestor.alpha
            current = ancestor.superview
        }
        return opacity
    }

    private func opacityAnimation(on layer: CALayer) -> CABasicAnimation? {
        layer.animationKeys()?.compactMap { layer.animation(forKey: $0) as? CABasicAnimation }
            .first { $0.keyPath == "opacity" }
    }
}

@MainActor
private final class ThreadListTestNavigationController: UINavigationController {
    override func pushViewController(_ viewController: UIViewController, animated: Bool) {
        super.pushViewController(viewController, animated: false)
    }
}

private enum ThreadListUITestError: Error {
    case timedOut
    case unavailable
}

/// Counts the sheets presented over it and the dismissals asked of it
private final class PresentationRecordingViewController: UIViewController {
    private(set) var presentationCount = 0
    private(set) var dismissalCount = 0

    override func present(_ viewController: UIViewController, animated: Bool, completion: (() -> Void)? = nil) {
        presentationCount += 1
        super.present(viewController, animated: animated, completion: completion)
    }

    override func dismiss(animated: Bool, completion: (() -> Void)? = nil) {
        dismissalCount += 1
        super.dismiss(animated: animated, completion: completion)
    }
}

@MainActor
private final class ThreadListUIClient: AgentThreadListClient {
    var response: ApiAgentV2ThreadListResponse
    var thread: ApiAgentV2ThreadSummary { response.threads[0].thread }
    var queries: [String?] = []
    var shouldHoldFirstResponse = false
    /// How many of the next responses wait in `pendingResponse` until resumed
    var heldResponseCount = 0
    var pendingResponse: CheckedContinuation<ApiAgentV2ThreadListResponse, Error>?
    /// Fails the first page
    var listError: Error?
    /// Fails further pages
    var pageError: Error?
    /// The page after the first
    var olderResponse: ApiAgentV2ThreadListResponse?
    var cursors: [String?] = []

    init() throws {
        response = try JSONDecoder().decode(ApiAgentV2ThreadListResponse.self, from: Data("""
        {
            "protocolVersion": 2,
            "threads": [{
                "thread": {
                    "id": "portfolio-thread",
                    "revision": 1,
                    "createdAt": "2026-10-19T10:00:00Z",
                    "updatedAt": "2026-10-19T10:00:00Z",
                    "lastActivityAt": "2026-10-19T10:00:00Z",
                    "messageCount": 2,
                    "title": "My portfolio",
                    "icon": "📊",
                    "isPinned": true
                },
                "preview": "Your portfolio includes TON and BTC."
            }]
        }
        """.utf8))
    }

    /// The SDK's copy of the first page
    var cachedItems: [ApiAgentV2ThreadListItem]?
    var shouldHoldCachedThreads = false
    var pendingCachedThreads: CheckedContinuation<Void, Never>?
    func cachedThreads() async -> [ApiAgentV2ThreadListItem]? {
        if shouldHoldCachedThreads {
            await withCheckedContinuation { pendingCachedThreads = $0 }
        }
        return cachedItems
    }

    func listThreads(cursor: String?, limit: Int?, query: String?) async throws -> ApiAgentV2ThreadListResponse {
        queries.append(query)
        cursors.append(cursor)
        if cursor == nil, let listError { throw listError }
        if cursor != nil {
            if let pageError { throw pageError }
            if let olderResponse { return olderResponse }
        }
        if shouldHoldFirstResponse, queries.count == 1 {
            return try await withCheckedThrowingContinuation { pendingResponse = $0 }
        }
        if heldResponseCount > 0 {
            heldResponseCount -= 1
            return try await withCheckedThrowingContinuation { pendingResponse = $0 }
        }
        return response
    }

    func updateThread(id: String, update: ApiAgentV2ThreadUpdate) async throws -> ApiAgentV2ThreadUpdateResponse {
        fatalError("This UI flow does not update threads")
    }

    func deleteThread(id: String) async throws -> ApiAgentV2ThreadDeleteResponse {
        fatalError("This UI flow does not delete threads")
    }
}

/// A chat with support as the list opens it, which keeps the screenshot of the report that opened it
private final class ReportReceivingChat: UIViewController, AgentSupportReportReceiving {
    var supportReportScreenshot: UIImage?
}
