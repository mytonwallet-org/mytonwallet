import SwiftNavigation
import UIKit
import WalletContext
import WalletCore

private let log = Log("OperationsActivityController")

private let BACKGROUND_TASK_NAME = "Operations"

/// Keeps the app running after it leaves the foreground while an operation continues on its own, for as long as iOS
/// allows, and shows operations as Live Activities. A Live Activity only shows progress and keeps nothing running.
@MainActor
final class OperationsActivityController {
    static let shared = OperationsActivityController()

    private var observation: ObserveToken?
    private var lifecycleObservers: [NSObjectProtocol] = []
    private var operations: [String: [ApiOperation]] = [:]
    private var accountIds: Set<String> = []
    private var backgroundTask: UIBackgroundTaskIdentifier = .invalid
    /// iOS took the background time back, so none is requested until the app is active again
    private var hasBackgroundTimeExpired = false

    private init() {}

    func start() {
        guard observation == nil else { return }
        if #available(iOS 16.2, *) {
            OperationLiveActivities.shared.adoptExisting()
        }
        let center = NotificationCenter.default
        lifecycleObservers = [
            center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.update() }
            },
            center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.hasBackgroundTimeExpired = false
                    self?.update()
                }
            },
        ]
        observation = observe { [weak self] in
            let operations = OperationsStore.shared.operations
            let accountIds = Set(AccountStore.accountsById.keys)
            guard let self else { return }
            self.operations = operations
            self.accountIds = accountIds
            update()
        }
    }

    private func update() {
        let hasUnattendedOperation = operations.values.contains { $0.contains(where: \.canContinueUnattended) }
        let shouldHoldBackgroundTime = hasUnattendedOperation && !hasBackgroundTimeExpired
        if shouldHoldBackgroundTime {
            beginBackgroundTask()
        }
        if #available(iOS 16.2, *) {
            OperationLiveActivities.shared.update(
                operations: operations,
                accountIds: accountIds,
                isPaused: hasBackgroundTimeExpired,
                staleDate: makeStaleDate()
            )
        }
        if !shouldHoldBackgroundTime {
            endBackgroundTask()
        }
    }

    /// Held from the moment an operation can continue on its own, so the time is already granted when the app leaves the
    /// foreground. In the foreground it costs nothing; in the background iOS limits it to about 30 seconds.
    private func beginBackgroundTask() {
        guard backgroundTask == .invalid else { return }
        backgroundTask = UIApplication.shared.beginBackgroundTask(withName: BACKGROUND_TASK_NAME) { [weak self] in
            log.info("background time expired")
            self?.hasBackgroundTimeExpired = true
            self?.update()
        }
    }

    /// Lets the Live Activities receive the last state first, as a suspended app delivers nothing
    private func endBackgroundTask() {
        guard backgroundTask != .invalid else { return }
        let task = backgroundTask
        backgroundTask = .invalid
        Task {
            if #available(iOS 16.2, *) {
                await OperationLiveActivities.shared.waitForPendingWork()
            }
            UIApplication.shared.endBackgroundTask(task)
        }
    }

    /// When iOS is going to suspend the app, after which an activity can't follow the operation
    private func makeStaleDate() -> Date? {
        let application = UIApplication.shared
        guard application.applicationState == .background else { return nil }
        let remaining = application.backgroundTimeRemaining
        return remaining < .greatestFiniteMagnitude ? Date(timeIntervalSinceNow: remaining) : nil
    }
}
