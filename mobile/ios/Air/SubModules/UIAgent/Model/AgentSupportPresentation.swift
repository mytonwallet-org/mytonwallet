import Foundation
import WalletContext
import WalletCore

/// What live support changes in the chat, as Classic shows it: the authors over the answers once an operator has
/// joined, and the header's subtitle and the field's placeholder while support has the chat
@MainActor
enum AgentSupportPresentation {
    /// An operator has joined the chat: a reply of theirs or the line of their joining is in it
    static func checkAuthorsShown(in messages: [AgentV2NativeMessage]) -> Bool {
        messages.contains { $0.role == .operator || $0.supportEvent?.isOperatorJoined == true }
    }

    /// The answers that name their author, as Telegram names a member at the start of each group of their messages: an
    /// operator's first of each run, as operators may take turns, and the agent's first after another author's or after
    /// a line about support, the user's messages in between changing nothing for it
    static func getAuthorHeadIDs(in messages: [AgentV2NativeMessage], calendar: Calendar = .current) -> Set<String> {
        let continuing = getRunJoins(in: messages, calendar: calendar).continuing
        var headIDs: Set<String> = []
        var previousAuthor: String?
        for message in messages {
            switch message.role {
            case .user:
                continue
            case .event:
                previousAuthor = nil
            case .operator:
                if !continuing.contains(message.id) { headIDs.insert(message.id) }
                previousAuthor = "operator"
            case .assistant:
                if previousAuthor != "agent" { headIDs.insert(message.id) }
                previousAuthor = "agent"
            }
        }
        return headIDs
    }

    /// Messages in a row of one author, the user's or one operator's, each within ten minutes of the one before and on
    /// its day, as Telegram merges them: `continued` holds those the next message of their run follows, which have no
    /// tail and stand close to it, and `continuing` those that follow one of their run
    static func getRunJoins(
        in messages: [AgentV2NativeMessage],
        calendar: Calendar = .current
    ) -> (continued: Set<String>, continuing: Set<String>) {
        var continued: Set<String> = []
        var continuing: Set<String> = []
        for (previous, next) in zip(messages, messages.dropFirst()) {
            guard let author = getRunAuthor(of: previous), author == getRunAuthor(of: next),
                  abs(next.createdAt.timeIntervalSince(previous.createdAt)) < runInterval,
                  calendar.isDate(previous.createdAt, inSameDayAs: next.createdAt) else { continue }
            continued.insert(previous.id)
            continuing.insert(next.id)
        }
        return (continued, continuing)
    }

    /// Telegram's window for merging a sender's messages
    private static let runInterval: TimeInterval = 10 * 60

    private static func getRunAuthor(of message: AgentV2NativeMessage) -> String? {
        switch message.role {
        case .user: "user"
        case .operator: "operator:" + (message.operatorAuthor?.operatorId ?? "")
        case .assistant, .event: nil
        }
    }

    /// The chat's support as its list row knows it, without the operator's name
    static func getState(for support: ApiAgentV2ThreadSupport?) -> AgentSupportState {
        switch support?.state {
        case .waiting?: .waiting
        case .operator?: .operator(nil)
        case .closed?: .closed
        case nil: .none
        }
    }

    /// The line under the chat's title, which names support itself: the operator, or the wait for one
    static func getSubtitle(for state: AgentSupportState) -> String? {
        switch state {
        case .waiting:
            lang("$agent_support_waiting")
        case .operator(let author?):
            author.name
        case .operator(nil), .none, .closed:
            nil
        }
    }

    /// A request for logs of `eventMessageID` among `messages` reads as shared once a message of the user's after it
    /// with logs is stored, and waits while one is being prepared or sent (`isSending` of its id); a message that
    /// failed offers it again
    static func getLogsRequestState(
        messages: [AgentV2NativeMessage],
        eventMessageID: String,
        canShare: Bool,
        isPreparing: Bool,
        isSending: (String) -> Bool
    ) -> AgentLogsRequestState {
        guard canShare else { return .hidden }
        let start = messages.firstIndex { $0.id == eventMessageID }.map { $0 + 1 } ?? 0
        let sharedLogs = messages[start...].filter { message in
            message.role == .user && message.attachments.contains { $0.kind == .logs }
        }
        if sharedLogs.contains(where: { !$0.id.hasPrefix("local-") }) { return .shared }
        if isPreparing || sharedLogs.contains(where: { isSending($0.id) }) { return .sharing }
        return .shareable
    }

    static func getComposerPlaceholder(for state: AgentSupportState) -> String {
        state.isActive ? lang("$agent_support_placeholder") : lang("Ask anything")
    }
}
