import UIKit
import WalletContext
import WalletCore

/// Contact Support: the chat a request goes to, and the sheet that asks before it goes
@MainActor
enum AgentSupportRequest {
    /// The server's chats a request chooses from, as many as the chat list's first page has
    static let threadPageSize = 30

    /// The message a request sends as the user's: Contact Support as a sentence
    nonisolated static var messageText: String {
        lang("$agent_support_contact_message")
    }

    /// The config opens in-app support from `entryPoint`, which opens Telegram support otherwise
    static func isEntryPointVisible(_ entryPoint: AgentSupportEntryPoint, client: AgentV2Client) -> Bool {
        client.isAgentSupportEnabled(at: entryPoint) && AgentV2HostContextProvider.supportsSupportHandoff
    }

    /// Telegram support, for a request the Agent can't hand to an operator
    static func openTelegramSupport() {
        UIApplication.shared.open(SupportDiagnostics.supportURL)
    }

    /// Settings' Support request, which search's Contact Support makes too, follows the settings entry point; a shake's
    /// report goes wherever in-app support opens
    static func isRequestVisible(isProblemReport: Bool, client: AgentV2Client) -> Bool {
        isProblemReport ? isEntryVisible(client: client) : isEntryPointVisible(.settings, client: client)
    }

    static func isEntryVisible(client: AgentV2Client, support: ApiAgentV2ThreadSupport? = nil) -> Bool {
        client.isAgentSupportEnabled
            && AgentV2HostContextProvider.supportsSupportHandoff
            && !AgentSupportPresentation.getState(for: support).isActive
    }

    @MainActor
    final class AvailabilityCheck {
        private var task: Task<Void, Never>?
        private var hasFailed = false
        private(set) var isAllowed: Bool?
        /// When support replies, read with the status
        private(set) var replyTime: ApiAgentV2SupportReplyTime?

        var isUnavailable: Bool { isAllowed == false || hasFailed }
        var canRequest: Bool { isAllowed == true && !hasFailed && task == nil }

        deinit { task?.cancel() }

        func refresh(client: AgentV2Client, onSettled: @escaping () -> Void) {
            guard AgentSupportRequest.isEntryVisible(client: client) else {
                cancel()
                return
            }
            guard task == nil else { return }
            task = Task { [weak self, client] in
                let isAllowed: Bool?
                do {
                    isAllowed = try await client.supportHandoffStatus() != .disabled
                } catch {
                    isAllowed = nil
                }
                // The SDK reads it from the capabilities the status has just read
                let replyTime = try? await client.supportReplyTime()
                guard !Task.isCancelled, let self else { return }
                task = nil
                self.replyTime = replyTime
                hasFailed = isAllowed == nil
                if let isAllowed { self.isAllowed = isAllowed }
                onSettled()
            }
        }

        func cancel() {
            task?.cancel()
            task = nil
            isAllowed = nil
            hasFailed = false
        }
    }

    static func makeStarterHints(_ hints: [AgentHint], isSupportVisible: Bool) -> [AgentHint] {
        let supportHint: [AgentHint] = isSupportVisible ? [.supportRequest] : []
        return Array(hints.prefix(5 - supportHint.count)) + supportHint
    }

    /// The chat support has that was active last: a request from the starter hints opens it rather than a new one
    static func findSupportThread(in threads: [ApiAgentV2ThreadSummary]) -> ApiAgentV2ThreadSummary? {
        threads
            .filter { AgentSupportPresentation.getState(for: $0.support).isActive }
            .max { AgentV2DateParser.date($0.lastActivityAt) < AgentV2DateParser.date($1.lastActivityAt) }
    }

    /// Asks before a chat goes to a support operator. Call runs `onConfirm` only while `canConfirm` holds, which can
    /// change while the sheet shows; Cancel sends nothing and runs `onCancel`, as Learn more does before it opens the
    /// privacy policy. `isSeparateChat` is a request from outside a chat, as the chat list's, which the operator answers
    /// in the chat support has or a new one. `isProblemReport` asks whether to report a problem, and
    /// `isScreenshotAttached` tells that a shake's screenshot goes with it.
    static func makeConfirmation(
        hasWalletAddresses: Bool,
        isSeparateChat: Bool = false,
        isProblemReport: Bool = false,
        isScreenshotAttached: Bool = false,
        replyTime: ApiAgentV2SupportReplyTime? = nil,
        canConfirm: @escaping () -> Bool,
        onCancel: @escaping () -> Void = {},
        onConfirm: @escaping () -> Void
    ) -> UIAlertController {
        let message = switch (isSeparateChat, hasWalletAddresses) {
        case (false, true): lang("$agent_support_confirm_text")
        case (false, false): lang("$agent_support_confirm_text_no_wallet")
        case (true, true): lang("$agent_support_confirm_separate_chat_text")
        case (true, false): lang("$agent_support_confirm_separate_chat_text_no_wallet")
        }
        let alert = UIAlertController(
            title: lang(isProblemReport ? "$agent_support_report_title" : "$agent_support_confirm_title"),
            message: [
                isScreenshotAttached ? "\(message) \(lang("$agent_support_report_screenshot"))" : message,
                replyTime.flatMap(formatReplyTime),
            ].compactMap { $0 }.joined(separator: "\n\n"),
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: lang("Cancel"), style: .cancel) { _ in onCancel() })
        alert.addAction(UIAlertAction(title: lang("Learn more"), style: .default) { _ in
            onCancel()
            guard let url = URL(string: APP_PRIVACY_POLICY_URL) else { return }
            AppActions.openInBrowser(url, title: lang("Privacy Policy"), injectDappConnect: false)
        })
        let action = lang(isProblemReport ? "$agent_support_report_action" : "$agent_support_confirm_action")
        let call = UIAlertAction(title: action, style: .default) { _ in
            guard canConfirm() else { return }
            onConfirm()
        }
        alert.addAction(call)
        alert.preferredAction = call
        return alert
    }

    /// When support replies, as the sheet tells it; nil for a reply time it cannot tell
    static func formatReplyTime(_ replyTime: ApiAgentV2SupportReplyTime) -> String? {
        if replyTime.isOnShift {
            return replyTime.replyMinutes.map { L10n.agentSupportReplyMinutes(minutes: $0) }
        }
        return replyTime.backAt.map { backAt in
            L10n.agentSupportBackAt(time: BaseAgentModel.formattedTime(
                Date(timeIntervalSince1970: backAt / 1000),
                locale: LocalizationSupport.shared.locale
            ))
        }
    }

    /// The Call button of a sheet `makeConfirmation` made
    static func findCallAction(in alert: UIAlertController?) -> UIAlertAction? {
        alert?.preferredAction
    }
}
