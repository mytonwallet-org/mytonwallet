import SwiftNavigation
import UIComponents
import UIKit
import WalletContext
import WalletCore

/// What the toast tells the end of: a stored operation, or a confirmed action that reads its own status
struct OperationToastSubject {
    let id: String
    /// Reads observable state, so the end is told as it comes. Nil keeps what was read before.
    let read: @MainActor () -> OperationDisplayData?
    /// A tap on the toast opens the subject's details
    let open: @MainActor () -> Void
    /// Called once the subject is no longer followed
    var release: @MainActor () -> Void = {}
}

/// Follows what the user just confirmed once the toast after the confirmation has gone, and tells how it ended in a
/// toast at the bottom, as the app's toasts, which opens it. Meanwhile the banners of the screens show it.
@MainActor final class OperationToastController {
    static let shared = OperationToastController()

    private var followed: [String: (subject: OperationToastSubject, observation: ObserveToken)] = [:]

    private init() {}

    func show(_ operation: ApiOperation) {
        OperationsStore.shared.load(accountId: operation.accountId)
        let id = operation.id
        // The store may not have the operation yet
        show(OperationToastSubject(id: id, read: {
            OperationDisplayAdapter.make(OperationsStore.shared.operation(id: id) ?? operation)
        }, open: {
            AppActions.showOperation(id: id)
        }, release: {
            OperationsPresentation.shared.releaseToast(OperationsStore.shared.operation(id: id) ?? operation)
        }))
    }

    /// Following the same subject again starts over. False when there is nothing to follow.
    @discardableResult func show(_ subject: OperationToastSubject) -> Bool {
        guard subject.read() != nil else { return false }
        stopFollowing(id: subject.id)
        let observation = observe { [weak self] in
            guard let data = subject.read(), data.phase == .completed || data.phase == .failed else { return }
            // Out of the observation, which may still be starting
            Task { @MainActor in self?.end(subject, data: data) }
        }
        followed[subject.id] = (subject, observation)
        return true
    }

    /// Stops following everything, as when the app locks; the banners still show what runs
    func hide(animated _: Bool) {
        for id in Array(followed.keys) {
            stopFollowing(id: id)
        }
    }

    private func end(_ subject: OperationToastSubject, data: OperationDisplayData) {
        guard followed[subject.id] != nil else { return }
        stopFollowing(id: subject.id)
        OperationResultToasts.shared.tell(id: subject.id, data: data, open: subject.open)
    }

    private func stopFollowing(id: String) {
        guard let entry = followed.removeValue(forKey: id) else { return }
        entry.subject.release()
    }
}
