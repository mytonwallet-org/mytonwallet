import Foundation

private let SUPPORT_STREAM_POLLING_INTERVAL: TimeInterval = 60
private let SUPPORT_CHANGE_DEBOUNCE: TimeInterval = 0.15

struct AgentV2SupportDeliveryState: Equatable {
    enum RefreshKind: Equatable {
        case poll
        case signal
        case stream
    }

    var threadId: String?
    var isRequested = false
    var isOpen = false
    var hasOpened = false
    var lastHistoryLoadedAt: TimeInterval?
    var nextPollAt: TimeInterval?
    var signalRefreshAt: TimeInterval?
    var refreshKind: RefreshKind?
}

enum AgentV2SupportDeliveryEvent {
    case context(
        threadId: String?,
        isActive: Bool,
        isVisible: Bool,
        hasSupport: Bool,
        lastHistoryLoadedAt: TimeInterval?
    )
    case streamState(isOpen: Bool)
    case supportChanged(threadId: String)
    case tick
}

func reduceAgentV2SupportDeliveryState(
    _ state: AgentV2SupportDeliveryState,
    event: AgentV2SupportDeliveryEvent,
    now: TimeInterval,
    pollingInterval: TimeInterval = 15
) -> AgentV2SupportDeliveryState {
    var current = state
    current.refreshKind = nil
    if case let .context(threadId, isActive, isVisible, hasSupport, lastHistoryLoadedAt) = event {
        let previous = threadId == state.threadId ? current : AgentV2SupportDeliveryState()
        let isRequested = threadId?.isEmpty == false && isActive && isVisible && hasSupport
        var result = isRequested ? previous : AgentV2SupportDeliveryState()
        result.threadId = threadId
        result.lastHistoryLoadedAt = lastHistoryLoadedAt
        result.isRequested = isRequested
        result.nextPollAt = isRequested ? previous.nextPollAt ?? now + pollingInterval : nil
        return result
    }
    guard current.isRequested else { return current }
    switch event {
    case .context:
        return current
    case .supportChanged(let threadId):
        if threadId == current.threadId {
            current.signalRefreshAt = now + SUPPORT_CHANGE_DEBOUNCE
        }
        return current
    case .streamState(let isOpen):
        guard isOpen != current.isOpen else { return current }
        let hasFreshHistory = current.lastHistoryLoadedAt.map { now - $0 < pollingInterval } ?? false
        let isFirstOpen = isOpen && !current.hasOpened
        if isOpen && current.hasOpened {
            current.refreshKind = .stream
        }
        current.isOpen = isOpen
        current.hasOpened = current.hasOpened || isOpen
        current.nextPollAt = isFirstOpen ? (hasFreshHistory ? current.lastHistoryLoadedAt! : now) + pollingInterval
            : now + (isOpen ? SUPPORT_STREAM_POLLING_INTERVAL : pollingInterval)
        return current
    case .tick:
        let hasPendingSignal = current.signalRefreshAt.map { now >= $0 } ?? false
        let shouldRefresh = hasPendingSignal || (current.nextPollAt.map { now >= $0 } ?? false)
        guard shouldRefresh else { return current }
        if hasPendingSignal {
            current.signalRefreshAt = nil
        }
        current.nextPollAt = now + (current.isOpen ? SUPPORT_STREAM_POLLING_INTERVAL : pollingInterval)
        current.refreshKind = hasPendingSignal ? .signal : .poll
        return current
    }
}
