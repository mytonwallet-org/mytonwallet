import Foundation
import Perception
import UIKit
import WalletContext

private let log = Log("OperationsStore")

private let RECENT_COMPLETION: Duration = .seconds(3)

/// The SDK's recorded multi-step operations of each loaded account. While the app is active, an operation that can
/// run on its own continues, such as one waiting for a deposit to arrive; one that has to sign waits for the user.
@Perceptible @MainActor public final class OperationsStore: WalletCoreData.EventsObserver {
    public static let shared = OperationsStore()
    public private(set) var operations: [String: [ApiOperation]] = [:]
    /// Operations seen completing while the app ran, for a moment after, so what shows them can say they are done
    public private(set) var recentlyCompletedIds: Set<String> = []
    @PerceptionIgnored private var loads: [String: Task<Void, Never>] = [:]
    @PerceptionIgnored private var activation: NSObjectProtocol?

    init() {
        WalletCoreData.addImmediately(eventObserver: self)
        activation = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.continueUnattended() }
        }
    }

    public func operation(id: String) -> ApiOperation? {
        operations.values.lazy.flatMap { $0 }.first { $0.id == id }
    }

    /// What the activity of a transfer that started a long operation shows in place of its own status, as a swap does:
    /// a clock while the operation runs and a cross once it stopped. Nil for any other activity, and once the operation
    /// completed or was cleared.
    public func activityStatus(_ activity: ApiActivity, accountId: String) -> ActivityAccessoryStatus? {
        guard case .transaction(let transaction) = activity, !transaction.isIncoming,
              let list = operations[accountId], !list.isEmpty else { return nil }
        // A sent activity carries the hash it had while local as its message hash
        let hashes = Set([activity.parsedTxId.hash, activity.externalMsgHashNorm].compactMap { $0 })
        guard let operation = list.first(where: { operation in
            operation.depositHash.map { hashes.contains($0) } ?? false
        }) else { return nil }
        switch operation.state {
        case .running, .waiting, .needsAuthorization, .unknown: return .pendingTrusted
        case .needsAttention, .failed: return .failed
        case .completed, .cancelled: return nil
        }
    }

    /// Reads the account's operations once, then follows `updateOperations`
    public func load(accountId: String) {
        guard loads[accountId] == nil else { return }
        loads[accountId] = Task { [weak self] in
            do {
                let list = try await Api.operationsGetAll(accountId: accountId)
                guard let self else { return }
                replace(accountId: accountId, with: list)
                continueUnattended()
            } catch {
                log.error("operationsGetAll: \(error, .public)")
                self?.loads[accountId] = nil
            }
        }
    }

    /// Continues from the step that stopped; a step that signs needs `enclaveToken`
    public func resume(_ operation: ApiOperation, enclaveToken: EnclaveToken?) async throws {
        apply(try await Api.operationsResume(id: operation.id, enclaveToken: enclaveToken))
    }

    /// Stops an unfinished operation, or forgets a finished one
    public func dismiss(_ operation: ApiOperation) async throws {
        try await Api.operationsDismiss(id: operation.id)
        // The SDK publishes the list without it later; what shows it goes at once
        operations[operation.accountId]?.removeAll { $0.id == operation.id }
    }

    /// The SDK leaves an operation it is already running as it is, so asking again is harmless
    private func continueUnattended() {
        for operation in operations.values.flatMap({ $0 }) where operation.canContinueUnattended {
            Task {
                do {
                    _ = try await Api.operationsResume(id: operation.id, enclaveToken: nil)
                } catch {
                    log.error("operationsResume: \(error, .public)")
                }
            }
        }
    }

    private func apply(_ operation: ApiOperation) {
        var list = operations[operation.accountId] ?? []
        if let index = list.firstIndex(where: { $0.id == operation.id }) {
            list[index] = operation
        } else {
            list.insert(operation, at: 0)
        }
        replace(accountId: operation.accountId, with: list)
    }

    private func replace(accountId: String, with list: [ApiOperation]) {
        let previous = operations[accountId] ?? []
        let completedIds = list.filter { operation in
            operation.state == .completed && previous.contains { $0.id == operation.id && !$0.isFinished }
        }.map(\.id)
        operations[accountId] = list
        guard !completedIds.isEmpty else { return }
        recentlyCompletedIds.formUnion(completedIds)
        Task { [weak self] in
            try? await Task.sleep(for: RECENT_COMPLETION)
            self?.recentlyCompletedIds.subtract(completedIds)
        }
    }

    public func walletCore(event: WalletCoreData.Event) {
        switch event {
        case .updateOperations(let update):
            replace(accountId: update.accountId, with: update.operations)
        case .accountDeleted(let accountId):
            operations[accountId] = nil
            loads[accountId] = nil
        case .accountsReset:
            operations = [:]
            loads = [:]
        default:
            break
        }
    }
}
