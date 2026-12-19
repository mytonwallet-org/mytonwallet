import SwiftUI
import UIKit
import ProtectedAction
import UIComponents
import WalletContext
import WalletCore

private let executorLog = Log("ProtectedActionExecutor")
/// How long a success toast's `matchesActivity` waits for the action's activity, which a chain can take seconds to report
private let SUCCESS_TOAST_ACTIVITY_TIMEOUT: Duration = .seconds(30)

@MainActor
public enum UIProtectedActionExecutor: ProtectedActionExecuting {
    public static func execute<HeaderView: ConfirmationContent, Result: MfaProtectedActionResult>(
        _ action: ProtectedAction<HeaderView, Result>,
        in context: ExecutionContext
    ) async -> Outcome<Result> {
        await execute(
            action,
            in: context,
            feedbackPresentation: AuthorizationSupport.presentFeedbackAndWait
        )
    }

    static func execute<HeaderView: ConfirmationContent, Result: MfaProtectedActionResult>(
        _ action: ProtectedAction<HeaderView, Result>,
        in context: ExecutionContext,
        feedbackPresentation: @escaping AuthorizationUI.FeedbackPresentation
    ) async -> Outcome<Result> {
        let viewController = context.authorizationPresenter
        guard let executionSession = ExecutionSessionRegistry.shared.acquire(in: context) else {
            executorLog.error("Ignored concurrent protected action execution for the same presentation surface")
            return .cancelled
        }
        defer { executionSession.finish() }
        let authorizationUI = AuthorizationUI(
            fallbackAlertHost: viewController.navigationController ?? viewController,
            presentsNotCommittedFeedback: action.confirmation.submissionPresentation.onAuthorized == nil,
            feedbackPresentation: feedbackPresentation
        )
        if let error = executionSession.configurationError {
            return await failInvalidConfiguration(error, authorizationUI: authorizationUI)
        }
        guard executionSession.canPresentAuthorization else {
            executorLog.info("Protected action presenter is no longer visible")
            return .cancelled
        }
        let activityWaiter: ActivityWaiter?
        if case .activity(let completion) = action.completion {
            guard !completion.sources.isEmpty else {
                return await failInvalidConfiguration(
                    .invalidConfiguration("activity sources are empty"),
                    authorizationUI: authorizationUI
                )
            }
            activityWaiter = ActivityWaiter(
                accountId: action.account.id,
                sources: completion.sources,
                timeout: completion.timeout
            )
        } else if action.confirmation.successToast?.matchesActivity != nil {
            activityWaiter = ActivityWaiter(
                accountId: action.account.id,
                sources: [.local, .pendingOrConfirmed],
                timeout: SUCCESS_TOAST_ACTIVITY_TIMEOUT
            )
        } else {
            activityWaiter = nil
        }
        if let activityWaiter {
            authorizationUI.setSubmissionStartedHandler { [weak activityWaiter] in
                activityWaiter?.markSubmissionStarted()
            }
        }

        let authorization = await AuthorizationCoordinator.authorize(
            action: action,
            on: viewController,
            // A success toast draws from the confirmation, so it stays until the toast covers it
            completionBehavior: action.confirmation.successToast == nil
                ? action.completion.authorizationCompletionBehavior
                : .keepAuthorizationForReplacement,
            authorizationUI: authorizationUI,
            isPresentationValid: { executionSession.canPresentAuthorization }
        )

        switch authorization {
        case .cancelled(let cancellation):
            activityWaiter?.cancel()
            authorizationUI.clear()
            executorLog.info(
                "Protected action cancelled during \(cancellation.stage.rawValue, .public): \(cancellation.reason.rawValue, .public)"
            )
            return .cancelled

        case .failed(let error):
            activityWaiter?.cancel()
            logFailure(error)
            await authorizationUI.present(.notCommitted(error))
            authorizationUI.dismiss()
            return .failed(error)

        case .value(let submission, let shouldPresentCompletion):
            return await finish(
                submission,
                shouldPresentCompletion: shouldPresentCompletion,
                action: action,
                activityWaiter: activityWaiter,
                authorizationUI: authorizationUI,
                executionSession: executionSession
            )
        }
    }

    private static func finish<HeaderView: ConfirmationContent, Result: MfaProtectedActionResult>(
        _ submission: ActionSubmissionResult<Result>,
        shouldPresentCompletion: Bool,
        action: ProtectedAction<HeaderView, Result>,
        activityWaiter: ActivityWaiter?,
        authorizationUI: AuthorizationUI,
        executionSession: ExecutionSession
    ) async -> Outcome<Result> {
        if submission.preventsRetry {
            action.onSubmitted?()
        }
        if let outcome = await SubmissionFeedbackHandler.handle(
            submission,
            authorizationUI: authorizationUI,
            closeOriginatingFlow: executionSession.closeOriginatingFlow
        ) {
            activityWaiter?.cancel()
            logTerminalOutcome(outcome)
            return outcome
        }
        guard case .committed(let receipt) = submission else {
            let error = InvariantError.missingResult("terminal submission outcome")
            logInvariant(error)
            authorizationUI.dismiss()
            executionSession.closeOriginatingFlow()
            return .failed(error)
        }
        return await finishCommitted(
            receipt,
            shouldPresentCompletion: shouldPresentCompletion,
            action: action,
            activityWaiter: activityWaiter,
            authorizationUI: authorizationUI,
            executionSession: executionSession
        )
    }

    private static func finishCommitted<HeaderView: ConfirmationContent, Result: MfaProtectedActionResult>(
        _ receipt: ActionSubmissionReceipt<Result>,
        shouldPresentCompletion: Bool,
        action: ProtectedAction<HeaderView, Result>,
        activityWaiter: ActivityWaiter?,
        authorizationUI: AuthorizationUI,
        executionSession: ExecutionSession
    ) async -> Outcome<Result> {
        var didRequestCompletionCancellation = false
        authorizationUI.setCompletionCancellationHandler {
            didRequestCompletionCancellation = true
            activityWaiter?.cancel()
        }
        if Task.isCancelled
            || !shouldPresentCompletion
            || didRequestCompletionCancellation
            || !executionSession.isPresentationContextAlive
            // The success toast's window would stand above the lock screen
            || (action.confirmation.successToast != nil && WalletContextManager.delegate?.isAppUnlocked == false) {
            executorLog.info("Protected action committed with completion suppressed")
            activityWaiter?.cancel()
            finishCommittedWithoutPresentation(
                action.completion,
                receipt: receipt,
                authorizationUI: authorizationUI,
                executionSession: executionSession
            )
            return .completed(receipt)
        }

        if let successToast = action.confirmation.successToast {
            await finishWithSuccessToast(
                successToast,
                receipt: receipt,
                action: action,
                activityWaiter: activityWaiter,
                authorizationUI: authorizationUI,
                executionSession: executionSession
            )
            return .completed(receipt)
        }

        switch action.completion {
        case .dismissAuthorization:
            activityWaiter?.cancel()
            authorizationUI.clear()

        case .finish(let completion), .handoff(let completion):
            activityWaiter?.cancel()
            authorizationUI.beginCompletionPresentation()
            completion(receipt)
            authorizationUI.clear()

        case .replace(let makeReplacement):
            activityWaiter?.cancel()
            authorizationUI.beginCompletionPresentation()
            guard let replacement = makeReplacement(receipt),
                  await executionSession.replaceCompletion(with: replacement)
            else {
                let error = InvariantError.completionPresentationFailed("replacement")
                logInvariant(error)
                finishCommittedWithoutPresentation(
                    action.completion,
                    receipt: receipt,
                    authorizationUI: authorizationUI,
                    executionSession: executionSession
                )
                return .completed(receipt)
            }
            Haptics.play(.success)
            authorizationUI.clear()

        case .activity(let completion):
            guard let activityWaiter else {
                let error = InvariantError.invalidConfiguration("activity waiter is missing after commit")
                logInvariant(error)
                finishCommittedWithoutPresentation(
                    action.completion,
                    receipt: receipt,
                    authorizationUI: authorizationUI,
                    executionSession: executionSession
                )
                return .completed(receipt)
            }
            switch await activityWaiter.wait(
                receipt: receipt,
                matches: completion.matches,
                fallbackMatches: completion.fallbackMatches
            ) {
            case .activity(let activity):
                do {
                    authorizationUI.beginCompletionPresentation()
                    let presentation = try await AppActions.makeProtectedActionActivityDetailsPresentation(
                        accountId: action.account.id,
                        activity: activity,
                        context: completion.context
                    )
                    let replacement = Replacement(
                        viewController: presentation.viewController,
                        animateAlongside: presentation.animateAlongside
                    )
                    guard await executionSession.replaceCompletion(with: replacement) else {
                        throw InvariantError.completionPresentationFailed("activity")
                    }
                    Haptics.play(.success)
                    authorizationUI.clear()
                } catch {
                    executorLog.fault(
                        "Protected action committed, but activity completion failed: \(error, .public)"
                    )
                    finishCommittedWithoutPresentation(
                        action.completion,
                        receipt: receipt,
                        authorizationUI: authorizationUI,
                        executionSession: executionSession
                    )
                }

            case .timedOut:
                let error = InvariantError.activityTimedOut(
                    "account=\(action.account.id) title=\(action.confirmation.title)"
                )
                logInvariant(error)
                finishCommittedWithoutPresentation(
                    action.completion,
                    receipt: receipt,
                    authorizationUI: authorizationUI,
                    executionSession: executionSession
                )

            case .cancelled:
                executorLog.info(
                    "Protected action committed before activity observation was cancelled"
                )
                finishCommittedWithoutPresentation(
                    action.completion,
                    receipt: receipt,
                    authorizationUI: authorizationUI,
                    executionSession: executionSession
                )
            }
        }
        return .completed(receipt)
    }

    /// The header goes into a toast in place of the completion's screen, and the flow closes under the toast. The toast
    /// opens what that screen would have shown: the activity once it arrives, the replacement, the toast's own `open`, or
    /// the activity the toast's `matchesActivity` finds once it arrives.
    private static func finishWithSuccessToast<HeaderView: ConfirmationContent, Result: MfaProtectedActionResult>(
        _ successToast: SuccessToast,
        receipt: ActionSubmissionReceipt<Result>,
        action: ProtectedAction<HeaderView, Result>,
        activityWaiter: ActivityWaiter?,
        authorizationUI: AuthorizationUI,
        executionSession: ExecutionSession
    ) async {
        authorizationUI.beginCompletionPresentation()
        let accountId = action.account.id
        // The activity the action recorded, as a tap on its row in Activity opens it. It is in the store by the time of a
        // tap as a rule, and a moment later at worst.
        let recordedActivity: (() -> Void)? = receipt.activityIds.first.map { activityId in
            {
                _ = Task { @MainActor in
                    for _ in 0..<20 {
                        if let activity = await ActivityStore.getActivity(accountId: accountId, activityId: activityId) {
                            AppActions.showActivityDetails(accountId: accountId, activity: activity, context: .normal)
                            return
                        }
                        try? await Task.sleep(for: .milliseconds(250))
                    }
                }
            }
        }
        let open: (() -> Void)?
        switch action.completion {
        case .activity(let completion):
            open = makeActivityOpening(
                activityWaiter,
                receipt: receipt,
                accountId: accountId,
                context: completion.context.afterFlow,
                matches: completion.matches,
                fallbackMatches: completion.fallbackMatches
            )
        case .replace(let makeReplacement):
            activityWaiter?.cancel()
            open = recordedActivity ?? makeReplacement(receipt).map { replacement in
                {
                    guard let presenter = topViewController() else { return }
                    let navigationController = WNavigationController(rootViewController: replacement.viewController)
                    presenter.present(navigationController, animated: true, completion: replacement.animateAlongside)
                }
            } ?? successToast.open
        case .dismissAuthorization, .finish, .handoff:
            if let matchesActivity = successToast.matchesActivity {
                open = makeActivityOpening(
                    activityWaiter,
                    receipt: receipt,
                    accountId: accountId,
                    matches: { activity, receipt in receipt.correlates(with: activity) },
                    fallbackMatches: { activity, _ in matchesActivity(activity) }
                )
            } else {
                activityWaiter?.cancel()
                open = successToast.open ?? recordedActivity
            }
        }
        let content = SuccessToastOverlay.Content(
            header: authorizationUI.successSourceHeader,
            headerContent: AnyView(action.confirmation.headerView),
            // A remembered passcode or biometrics skip the passcode screen, and the flow's own screen is on top instead
            screen: authorizationUI.successScreen ?? topViewController()?.view,
            colors: successToast.colors,
            title: successToast.title,
            toast: AnyView(action.confirmation.headerView.toastRepresentation),
            accessibilityLabel: successToast.title ?? action.confirmation.title
        )
        Haptics.play(.success)
        await SuccessToastOverlay.play(content, onCovered: {
            finishCommittedWithoutPresentation(
                action.completion,
                receipt: receipt,
                authorizationUI: authorizationUI,
                executionSession: executionSession
            )
        }, onTap: open)
    }

    /// What a tap on the toast does for an activity that comes after the toast: opens it as a tap on its row in Activity
    /// does, once the waiter finds it, as the screen of details waited for it
    private static func makeActivityOpening<Result: MfaProtectedActionResult>(
        _ activityWaiter: ActivityWaiter?,
        receipt: ActionSubmissionReceipt<Result>,
        accountId: String,
        context: ActivityDetailsContext = .normal,
        matches: @escaping (ApiActivity, ActionSubmissionReceipt<Result>) -> Bool,
        fallbackMatches: ((ApiActivity, ActionSubmissionReceipt<Result>) -> Bool)?
    ) -> () -> Void {
        let activity = Task { @MainActor () -> ApiActivity? in
            guard let activityWaiter else { return nil }
            if case .activity(let activity) = await activityWaiter.wait(
                receipt: receipt,
                matches: matches,
                fallbackMatches: fallbackMatches
            ) {
                return activity
            }
            return nil
        }
        return {
            Task { @MainActor in
                guard let activity = await activity.value else { return }
                AppActions.showActivityDetails(accountId: accountId, activity: activity, context: context)
            }
        }
    }

    private static func finishCommittedWithoutPresentation<Result: MfaProtectedActionResult>(
        _ completion: Completion<Result>,
        receipt: ActionSubmissionReceipt<Result>,
        authorizationUI: AuthorizationUI,
        executionSession: ExecutionSession
    ) {
        authorizationUI.dismiss()
        completion.handleCommittedCompletionWithoutPresentation(
            receipt: receipt,
            closeOriginatingFlow: executionSession.closeOriginatingFlow
        )
    }

    private static func logFailure(_ error: any Error) {
        if let invariant = error as? InvariantError {
            logInvariant(invariant)
        } else {
            executorLog.error("Protected action failed: \(error, .public)")
        }
    }

    private static func logTerminalOutcome<Result: MfaProtectedActionResult>(
        _ outcome: Outcome<Result>
    ) {
        switch outcome {
        case .failed(let error):
            executorLog.error("Protected action was not committed: \(error, .public)")
        case .partiallyCommitted(_, let remainingWork):
            executorLog.error(
                "Protected action partially committed: completed=\(remainingWork.completedUnitCount, .public) total=\(remainingWork.totalUnitCount, .public) error=\(remainingWork.error, .public)"
            )
        case .indeterminate(let error, _):
            executorLog.fault(
                "Protected action commit state is indeterminate: \(error, .public)"
            )
        case .completed, .cancelled:
            assertionFailure("Unexpected terminal submission outcome")
        }
    }

    private static func failInvalidConfiguration<Result: MfaProtectedActionResult>(
        _ error: InvariantError,
        authorizationUI: AuthorizationUI
    ) async -> Outcome<Result> {
        logInvariant(error)
        await authorizationUI.present(.notCommitted(error))
        authorizationUI.dismiss()
        return .failed(error)
    }

    private static func logInvariant(_ error: InvariantError) {
        executorLog.fault("\(error.diagnosticDescription, .public)")
    }
}

extension Completion {
    func handleCommittedCompletionWithoutPresentation(
        receipt: ActionSubmissionReceipt<Result>,
        closeOriginatingFlow: () -> Void
    ) {
        switch self {
        case .finish(let finish), .handoff(let finish):
            finish(receipt)
        case .dismissAuthorization, .replace, .activity:
            closeOriginatingFlow()
        }
    }
}
