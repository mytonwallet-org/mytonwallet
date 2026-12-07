import SwiftNavigation
import UIComponents
import UIKit
import WalletContext
import WalletCore

/// Tells how a long operation of the current wallet ended when nothing on screen follows it, both one the user just
/// confirmed and one left running while the user went elsewhere: a toast at the bottom with the result, which opens
/// the operation and hides by itself
@MainActor final class OperationResultToasts {
    static let shared = OperationResultToasts()

    private var observation: ObserveToken?
    /// The state each operation was last seen in. An operation the app sees for the first time, as after a launch, has
    /// no earlier state, so an end it reached meanwhile makes no toast.
    private var states: [String: ApiOperation.State] = [:]
    /// The operations whose end a toast told, so each end is told once
    private var toldIds: Set<String> = []
    /// The last result told, which the next one waits for, so each keeps its time on screen
    private var lastToast: Task<Void, Never>?

    private init() {}

    func start() {
        guard observation == nil else { return }
        observation = observe { [weak self] in
            let operations = OperationsStore.shared.operations.values.flatMap { $0 }
            guard let self else { return }
            update(operations)
        }
    }

    private func update(_ operations: [ApiOperation]) {
        let previous = states
        states = Dictionary(operations.map { ($0.id, $0.state) }, uniquingKeysWith: { first, _ in first })
        // A Live Activity tells the end in the background
        guard UIApplication.shared.applicationState == .active else { return }
        for operation in operations where operation.accountId == AccountStore.currentAccountId {
            // An operation the user cleared before it ended makes no toast
            guard let state = previous[operation.id], Self.isUnderWay(state), !Self.isUnderWay(operation.state),
                  operation.state != .cancelled,
                  let data = OperationDisplayAdapter.make(operation, hidesAmounts: AppStorageHelper.isSensitiveDataHidden)
            else { continue }
            let id = operation.id
            tell(id: id, data: data, open: { AppActions.showOperation(id: id) })
        }
    }

    /// Tells the end once, unless a screen on top follows the operation to its end itself, or the app is away or locked
    func tell(id: String, data: OperationDisplayData, open: @escaping @MainActor () -> Void) {
        let isCompleted = data.phase == .completed
        guard isCompleted || data.phase == .failed, toldIds.insert(id).inserted else { return }
        lastToast = Task { [previous = lastToast] in
            await previous?.value
            // The toast after a confirmation covers the place of this one
            await SuccessToastOverlay.waitUntilGone()
            guard UIApplication.shared.applicationState == .active, AirLauncher.isAppUnlocked,
                  !Self.isFollowedOnScreen(id: id) else { return }
            Haptics.play(isCompleted ? .success : .error)
            let toast = ToastConfig(id: id, icon: .outcome(isSuccess: isCompleted), message: data.title, opensDetails: true,
                                    action: { open() })
            AppActions.showToast(toast)
            try? await Task.sleep(for: .seconds(toast.duration))
        }
    }

    /// A receipt or a status screen on top follows its own operation to the end itself
    private static func isFollowedOnScreen(id: String) -> Bool {
        (topWViewController() as? any OperationFollowingScreen)?.followedOperationId == id
    }

    /// Running on its own, or waiting for the user to continue it
    private static func isUnderWay(_ state: ApiOperation.State) -> Bool {
        switch state {
        case .running, .waiting, .needsAuthorization, .unknown: true
        case .needsAttention, .completed, .failed, .cancelled: false
        }
    }
}
