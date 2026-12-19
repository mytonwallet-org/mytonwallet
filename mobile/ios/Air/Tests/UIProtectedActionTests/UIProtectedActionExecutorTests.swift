import ProtectedAction
import SwiftUI
import Testing
import UIKit
@testable import UIProtectedAction
import WalletContext
import WalletCore

@Suite("Protected action executor", .serialized)
@MainActor
struct UIProtectedActionExecutorTests {
    @Test
    func `a possibly sent action reports the submission before its alert closes the flow`() async {
        var events: [SubmissionEvent] = []

        let outcome = await executeSubmitted(
            .indeterminate(error: TestError.failed, receipt: nil),
            events: { events.append($0) }
        )

        guard case .indeterminate = outcome else {
            Issue.record("Expected an indeterminate outcome, got \(outcome)")
            return
        }
        #expect(events == [.submittedWithFlowOpen, .feedback])
    }

    @Test
    func `a committed action reports the submission before its completion`() async {
        var events: [SubmissionEvent] = []

        let outcome = await executeSubmitted(
            .committed(ActionSubmissionReceipt(activityIds: ["activity"])),
            completion: .finish { _ in events.append(.completion) },
            events: { events.append($0) }
        )

        guard case .completed = outcome else {
            Issue.record("Expected a completed outcome, got \(outcome)")
            return
        }
        #expect(events == [.submittedWithFlowOpen, .completion])
    }

    @Test
    func `an action that was not sent does not report a submission`() async {
        var events: [SubmissionEvent] = []

        let outcome = await executeSubmitted(
            .notCommitted(DisplayError(text: "Rejected")),
            events: { events.append($0) }
        )

        guard case .failed = outcome else {
            Issue.record("Expected a failed outcome, got \(outcome)")
            return
        }
        #expect(events == [.feedback])
    }

    @Test
    func `invalid execution context reports a failure to the user`() async {
        let (presenter, window) = makeVisibleStack()
        defer { window.isHidden = true }
        let detachedOrigin = UIViewController()
        var presentedFeedback: [SubmissionFeedback] = []

        let outcome = await UIProtectedActionExecutor.execute(
            makeAction(),
            in: ExecutionContext(authorizationPresenter: presenter, flowOrigin: detachedOrigin),
            feedbackPresentation: { _, feedback in
                presentedFeedback.append(feedback)
                return true
            }
        )

        expectReportedConfigurationFailure(outcome, presentedFeedback)
    }

    @Test
    func `activity completion without sources reports a failure to the user`() async {
        let (presenter, window) = makeVisibleStack()
        defer { window.isHidden = true }
        var presentedFeedback: [SubmissionFeedback] = []

        let outcome = await UIProtectedActionExecutor.execute(
            makeAction(completion: .activity(ActivityCompletion(sources: [], context: .normal) { _, _ in false })),
            in: ExecutionContext(presenter),
            feedbackPresentation: { _, feedback in
                presentedFeedback.append(feedback)
                return true
            }
        )

        expectReportedConfigurationFailure(outcome, presentedFeedback)
    }

    @Test
    func `originating screen receives an invalid execution context without an alert`() async {
        let (presenter, window) = makeVisibleStack()
        defer { window.isHidden = true }
        var presentedFeedback: [SubmissionFeedback] = []

        let outcome = await UIProtectedActionExecutor.execute(
            makeAction(submissionPresentation: .originatingScreen(onAuthorized: {
                Issue.record("A misconfigured action must not be authorized")
            })),
            in: ExecutionContext(authorizationPresenter: presenter, flowOrigin: UIViewController()),
            feedbackPresentation: { _, feedback in
                presentedFeedback.append(feedback)
                return true
            }
        )

        guard case .failed(let error) = outcome else {
            Issue.record("Expected a failed outcome")
            return
        }
        #expect(error is InvariantError)
        #expect(presentedFeedback.isEmpty)
    }

    /// The origin is pushed over a root, so that `closeOriginatingFlow` pops it, as in a sheet
    private func executeSubmitted(
        _ submission: ActionSubmissionResult<ApiMfaProtectedResult>,
        completion: Completion<ApiMfaProtectedResult> = .dismissAuthorization,
        events record: @escaping (SubmissionEvent) -> Void
    ) async -> Outcome<ApiMfaProtectedResult> {
        let previousAuth = AuthSupport
        AuthSupport = RememberedSessionAuth.self
        defer { AuthSupport = previousAuth }
        let origin = UIViewController()
        let navigationController = UINavigationController(rootViewController: UIViewController())
        navigationController.setViewControllers(navigationController.viewControllers + [origin], animated: false)
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = navigationController
        window.isHidden = false
        defer { window.isHidden = true }

        return await UIProtectedActionExecutor.execute(
            ProtectedAction(
                account: MAccount(id: "0-mainnet", title: "Wallet", type: .mnemonic, byChain: [:]),
                software: .custom { _ in .resolved(submission) },
                hardware: nil,
                confirmation: Confirmation(title: "Confirm", header: TestHeader()),
                completion: completion,
                onSubmitted: {
                    let isFlowOpen = navigationController.viewControllers.contains(origin)
                    record(isFlowOpen ? .submittedWithFlowOpen : .submittedAfterFlowClosed)
                }
            ),
            in: ExecutionContext(origin),
            feedbackPresentation: { _, _ in
                record(.feedback)
                return true
            }
        )
    }

    private func makeVisibleStack() -> (presenter: UIViewController, window: UIWindow) {
        let presenter = UIViewController()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UINavigationController(rootViewController: presenter)
        window.isHidden = false
        return (presenter, window)
    }

    private func makeAction(
        completion: Completion<ApiMfaProtectedResult> = .dismissAuthorization,
        submissionPresentation: SubmissionPresentation = .authorizationScreen
    ) -> ProtectedAction<TestHeader, ApiMfaProtectedResult> {
        ProtectedAction(
            account: MAccount(id: "0-mainnet", title: "Wallet", type: .mnemonic, byChain: [:]),
            software: .custom { _ in
                Issue.record("A misconfigured action must not be submitted")
                return .resolved(.notCommitted(CancellationError()))
            },
            hardware: nil,
            confirmation: Confirmation(
                title: "Confirm",
                header: TestHeader(),
                submissionPresentation: submissionPresentation
            ),
            completion: completion
        )
    }

    private func expectReportedConfigurationFailure(
        _ outcome: Outcome<ApiMfaProtectedResult>,
        _ presentedFeedback: [SubmissionFeedback]
    ) {
        guard case .failed(let error) = outcome else {
            Issue.record("Expected a failed outcome")
            return
        }
        #expect(error is InvariantError)
        guard presentedFeedback.count == 1, case .notCommitted = presentedFeedback[0] else {
            Issue.record("Expected one not-committed feedback, got \(presentedFeedback)")
            return
        }
    }
}

private struct TestHeader: ConfirmationContent {
    var body: some View { EmptyView() }
    var compactRepresentation: some View { EmptyView() }
}

private enum SubmissionEvent: Equatable {
    case submittedWithFlowOpen
    case submittedAfterFlowClosed
    case feedback
    case completion
}

private enum TestError: Error {
    case failed
}

private enum RememberedSessionAuth: AuthSupportProtocol {
    static let isBiometricRecoveryRequired = false
    static let shouldOfferBiometricRecovery = false
    static let accountsSupportAppLock = true
    static let hasPendingMultichainUpgrade = false
    static let cooldownRemaining: TimeInterval? = nil
    static var status: AuthStatus {
        AuthStatus(
            requiresAuthorization: true,
            configuredMethods: [.passcode],
            authorizableMethods: [.passcode],
            configurableMethods: []
        )
    }

    static func rememberedToken() async -> EnclaveToken? { EnclaveToken("passcode:remembered") }
    static func invalidateSessions() async {}
    static func setPasscode(_ passcode: String, sessionKind: AuthSessionKind) async throws -> EnclaveToken { throw UnexpectedCall.error }
    static func changePasscode(to newPasscode: String, using authorizationToken: EnclaveToken) async throws { throw UnexpectedCall.error }
    static func enableBiometrics(using authorizationToken: EnclaveToken, sessionKind: AuthSessionKind) async throws -> EnclaveToken { throw UnexpectedCall.error }
    static func disableBiometrics(using authorizationToken: EnclaveToken) async throws { throw UnexpectedCall.error }
    static func recoverBiometrics(using authorizationToken: EnclaveToken, shouldEnable: Bool) async throws { throw UnexpectedCall.error }
    static func authorizeWithPasscode(_ passcode: String, sessionKind: AuthSessionKind, extraUsages: Int) async throws -> EnclaveToken? { throw UnexpectedCall.error }
    static func authorizeWithBiometrics(sessionKind: AuthSessionKind, extraUsages: Int) async throws -> EnclaveToken? { throw UnexpectedCall.error }

    private enum UnexpectedCall: Error { case error }
}
