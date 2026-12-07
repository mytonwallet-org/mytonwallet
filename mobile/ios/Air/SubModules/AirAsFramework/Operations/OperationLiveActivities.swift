import ActivityKit
import Foundation
import UIComponents
import WalletContext
import WalletCore
import WalletCoreTypes

private let log = Log("OperationLiveActivities")

private let FINAL_STATE_DURATION: TimeInterval = 60

/// One Live Activity for each long operation that moves funds, such as a Futures order, the user starts while the app
/// runs. Activities left by an earlier launch are adopted, so they keep following their operations.
@available(iOS 16.2, *)
@MainActor
final class OperationLiveActivities {
    private typealias State = OperationActivityAttributes.ContentState
    private typealias Copy = OperationLiveActivityCopy

    private struct Tracked {
        var activityId: String
        var accountId: String
        var state: State
        var staleDate: Date?
    }

    static let shared = OperationLiveActivities()

    private let launchDate = Date()
    private var tracked: [String: Tracked] = [:]
    /// Operations whose activity the user removed, which then get no other
    private var dismissedIds: Set<String> = []
    private var pendingWork: Task<Void, Never>?

    private init() {}

    func adoptExisting() {
        for activity in Activity<OperationActivityAttributes>.activities
        where activity.activityState == .active || activity.activityState == .stale {
            track(activity, state: activity.content.state, staleDate: activity.content.staleDate)
            OperationsStore.shared.load(accountId: activity.attributes.accountId)
        }
    }

    /// `accountIds` tells an operation that is gone from one whose account hasn't loaded its operations yet. While
    /// `isPaused`, iOS is suspending the app, so an operation in progress asks to open the app.
    func update(operations: [String: [ApiOperation]], accountIds: Set<String>, isPaused: Bool, staleDate: Date?) {
        for (id, entry) in tracked {
            let list = operations[entry.accountId]
            let isGone = list?.contains { $0.id == id } != true && (list != nil || !accountIds.contains(entry.accountId))
            if isGone {
                end(id, state: entry.state, dismissalPolicy: .immediate)
            }
        }
        for operation in operations.values.joined() {
            guard let copy = makeCopy(operation) else { continue }
            let state = makeState(operation, copy: copy, isPaused: isPaused)
            let stateStaleDate = state.phase == .inProgress ? staleDate : nil
            let isFinal = operation.isFinished || operation.state == .needsAttention
            if let entry = tracked[operation.id] {
                if isFinal {
                    let dismissalPolicy: ActivityUIDismissalPolicy = operation.state == .cancelled
                        ? .immediate
                        : .after(Date(timeIntervalSinceNow: FINAL_STATE_DURATION))
                    end(operation.id, state: state, dismissalPolicy: dismissalPolicy)
                } else if entry.state != state || entry.staleDate != stateStaleDate {
                    tracked[operation.id]?.state = state
                    tracked[operation.id]?.staleDate = stateStaleDate
                    let activityId = entry.activityId
                    enqueue {
                        await Self.findActivity(id: activityId)?.update(ActivityContent(state: state, staleDate: stateStaleDate))
                    }
                }
            } else if operation.canContinueUnattended, !isPaused, !dismissedIds.contains(operation.id),
                      Double(operation.createdAt) / 1000 >= launchDate.timeIntervalSince1970 {
                request(operation, copy: copy, state: state, staleDate: stateStaleDate)
            }
        }
    }

    private func request(_ operation: ApiOperation, copy: Copy, state: State, staleDate: Date?) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let attributes = OperationActivityAttributes(
            operationId: operation.id,
            accountId: operation.accountId,
            title: copy.title,
            subtitle: copy.subtitle,
            amount: Self.makeAmount(copy.amount, isSensitiveDataHidden: AppStorageHelper.isSensitiveDataHidden),
            staleText: lang("$operation_live_activity_open_app")
        )
        do {
            let activity = try Activity.request(attributes: attributes, content: ActivityContent(state: state, staleDate: staleDate))
            track(activity, state: state, staleDate: staleDate)
        } catch {
            log.error("request: \(error, .public)")
        }
    }

    /// The lock screen shows the amount only while sensitive data isn't hidden. An activity keeps what it started with,
    /// as its attributes can't change.
    nonisolated static func makeAmount(_ amount: String, isSensitiveDataHidden: Bool) -> String {
        isSensitiveDataHidden ? "***" : PerpsFormatting.money(amount)
    }

    private func track(_ activity: Activity<OperationActivityAttributes>, state: State, staleDate: Date?) {
        let id = activity.attributes.operationId
        tracked[id] = Tracked(activityId: activity.id, accountId: activity.attributes.accountId, state: state, staleDate: staleDate)
        Task { [weak self] in
            for await activityState in activity.activityStateUpdates where activityState == .dismissed || activityState == .ended {
                self?.forgetEndedActivity(activity, operationId: id)
                return
            }
        }
    }

    /// The app forgets an activity when it ends one, so an activity still tracked here ended outside the app
    private func forgetEndedActivity(_ activity: Activity<OperationActivityAttributes>, operationId: String) {
        guard tracked[operationId]?.activityId == activity.id else { return }
        tracked[operationId] = nil
        dismissedIds.insert(operationId)
    }

    private func end(_ id: String, state: State, dismissalPolicy: ActivityUIDismissalPolicy) {
        guard let activityId = tracked.removeValue(forKey: id)?.activityId else { return }
        enqueue {
            await Self.findActivity(id: activityId)?.end(ActivityContent(state: state, staleDate: nil), dismissalPolicy: dismissalPolicy)
        }
    }

    /// A fresh lookup leaves the activity outside the main actor's isolation, so ActivityKit can take it
    private nonisolated static func findActivity(id: String) -> Activity<OperationActivityAttributes>? {
        Activity<OperationActivityAttributes>.activities.first { $0.id == id }
    }

    func waitForPendingWork() async {
        await pendingWork?.value
    }

    /// Runs ActivityKit calls one after another, so an earlier state never overwrites a later one
    private func enqueue(_ work: @escaping @MainActor () async -> Void) {
        let previous = pendingWork
        pendingWork = Task {
            await previous?.value
            await work()
        }
    }

    /// Nil for a kind that has no activity
    private func makeCopy(_ operation: ApiOperation) -> Copy? {
        if OperationDisplayAdapter.isPerpsOrder(operation), let order = operation.order,
           let display = OperationDisplayAdapter.make(operation, hidesAmounts: AppStorageHelper.isSensitiveDataHidden) {
            return Copy(title: display.title, subtitle: display.subtitle, amount: order.amount, completedText: display.title,
                        stepText: display.status)
        }
        return OperationAddons.addon(for: operation)?.liveActivityCopy(operation)
    }

    private func makeState(_ operation: ApiOperation, copy: Copy, isPaused: Bool) -> State {
        let steps = operation.steps.map { State.StepState(rawValue: $0.state) ?? .pending }
        switch operation.state {
        case .completed:
            return State(phase: .completed, stepText: copy.completedText, steps: steps)
        case .needsAuthorization:
            return State(phase: .needsAction, stepText: lang("$operation_live_activity_needs_confirmation"), steps: steps)
        case .needsAttention, .failed, .cancelled:
            return State(phase: .stopped, stepText: lang("$operation_live_activity_stopped"), steps: steps)
        case .running, .waiting, .unknown:
            if isPaused {
                return State(phase: .needsAction, stepText: lang("$operation_live_activity_open_app"), steps: steps)
            }
            return State(phase: .inProgress, stepText: copy.stepText, steps: steps)
        }
    }
}
