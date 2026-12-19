import SwiftUI
import UIKit
import WalletCore

@MainActor
public protocol ConfirmationContent: View {
    associatedtype CompactRepresentation: View
    associatedtype ToastRepresentation: View = CompactRepresentation

    @ViewBuilder var compactRepresentation: CompactRepresentation { get }
    /// What the toast says after the action, as `SuccessToastSummary` lays it out; the compact representation for a
    /// confirmation without a success toast
    @ViewBuilder var toastRepresentation: ToastRepresentation { get }
}

public extension ConfirmationContent where ToastRepresentation == CompactRepresentation {
    var toastRepresentation: CompactRepresentation { compactRepresentation }
}

@MainActor
public struct ProtectedAction<HeaderView: ConfirmationContent, Result: MfaProtectedActionResult> {
    public let account: MAccount
    public let software: SoftwareOperation<Result>
    public let hardware: (() async throws -> HardwareOperation<Result>)?
    public let confirmation: Confirmation<HeaderView>
    public let completion: Completion<Result>
    /// Called once the action may have been sent, before the executor shows the outcome or closes the flow
    public let onSubmitted: (@MainActor () -> Void)?

    public init(
        account: MAccount,
        software: SoftwareOperation<Result>,
        hardware: (() async throws -> HardwareOperation<Result>)?,
        confirmation: Confirmation<HeaderView>,
        completion: Completion<Result> = .dismissAuthorization,
        onSubmitted: (@MainActor () -> Void)? = nil
    ) {
        self.account = account
        self.software = software
        self.hardware = hardware
        self.confirmation = confirmation
        self.completion = completion
        self.onSubmitted = onSubmitted
    }

    public init(
        account: MAccount,
        software: SoftwareOperation<Result>,
        hardware: HardwareOperation<Result>,
        confirmation: Confirmation<HeaderView>,
        completion: Completion<Result> = .dismissAuthorization,
        onSubmitted: (@MainActor () -> Void)? = nil
    ) {
        self.account = account
        self.software = software
        self.hardware = { hardware }
        self.confirmation = confirmation
        self.completion = completion
        self.onSubmitted = onSubmitted
    }
}

@MainActor
public struct Confirmation<HeaderView: ConfirmationContent> {
    public let title: String
    public let headerView: HeaderView
    public let presentationStyle: PresentationStyle
    public let biometricPolicy: BiometricPolicy
    public let requiresFreshAuthentication: Bool
    public let prefersNavigationTitleWithCustomHeader: Bool
    public let submissionPresentation: SubmissionPresentation
    /// The end in place of a success screen; nil keeps the completion's own screen
    public let successToast: SuccessToast?

    public init(
        title: String,
        header: HeaderView,
        presentationStyle: PresentationStyle = .push,
        biometricPolicy: BiometricPolicy = .onAuthorizationScreen,
        requiresFreshAuthentication: Bool = false,
        prefersNavigationTitleWithCustomHeader: Bool = true,
        submissionPresentation: SubmissionPresentation = .authorizationScreen,
        successToast: SuccessToast? = nil
    ) {
        self.title = title
        self.headerView = header
        self.presentationStyle = presentationStyle
        self.biometricPolicy = biometricPolicy
        self.requiresFreshAuthentication = requiresFreshAuthentication
        self.prefersNavigationTitleWithCustomHeader = prefersNavigationTitleWithCustomHeader
        self.submissionPresentation = submissionPresentation
        self.successToast = successToast
    }
}

/// A committed action ends with its header drawn into a toast, in the light of the action's colors, and the toast opens
/// what the completion would have shown: the activity, the replacement screen, `open` or the activity `matchesActivity`
/// finds.
@MainActor
public struct SuccessToast {
    /// The gradient of the action's icon in Activity, as `UIColor.air.blueGradient`
    public let colors: [UIColor]
    /// What the action did, as the screen of success titled it, such as "Sent", above the header's toast representation;
    /// nil for an order whose outcome comes later
    public let title: String?
    /// What a tap on the toast opens when the completion leaves nothing to open, such as the operation of an order
    public let open: (() -> Void)?
    /// For an action whose activity only Activity reveals, such as a dapp's transfer: a tap on the toast opens the first
    /// activity observed after the submission began that this matches, once it arrives, in place of `open`
    public let matchesActivity: ((ApiActivity) -> Bool)?

    public init(colors: [UIColor], title: String?, open: (() -> Void)? = nil,
                matchesActivity: ((ApiActivity) -> Bool)? = nil) {
        self.colors = colors
        self.title = title
        self.open = open
        self.matchesActivity = matchesActivity
    }
}

/// Which screen shows the wait for the submission and an attempt that was not committed
@MainActor
public enum SubmissionPresentation {
    /// The passcode screen keeps its spinner until the submission resolves, and an attempt that was not committed raises
    /// an alert over it
    case authorizationScreen
    /// The passcode screen closes once the passcode is accepted, which `onAuthorized` reports, and an attempt that was
    /// not committed reaches the caller alone, as `Outcome.failed`
    case originatingScreen(onAuthorized: @MainActor () -> Void)

    public var onAuthorized: (@MainActor () -> Void)? {
        if case .originatingScreen(let onAuthorized) = self { onAuthorized } else { nil }
    }
}

public enum BiometricPolicy: Sendable, Equatable {
    case onAuthorizationScreen
    case beforePresentation
    case disabled
}

public enum ActivitySource: Hashable, Sendable {
    case local
    case pendingOrConfirmed
}

@MainActor
public struct ActivityCompletion<Result: MfaProtectedActionResult> {
    public let sources: Set<ActivitySource>
    public let timeout: Duration
    public let context: ActivityDetailsContext
    /// Exact correlation that may consume an activity observed before the latest submission step.
    public let matches: (ApiActivity, ActionSubmissionReceipt<Result>) -> Bool
    /// Heuristic correlation, restricted to activities observed after the latest submission step began.
    public let fallbackMatches: ((ApiActivity, ActionSubmissionReceipt<Result>) -> Bool)?

    public init(
        sources: Set<ActivitySource> = [.local],
        timeout: Duration = .seconds(10),
        context: ActivityDetailsContext,
        matches: @escaping (ApiActivity, ActionSubmissionReceipt<Result>) -> Bool,
        fallbackMatches: ((ApiActivity, ActionSubmissionReceipt<Result>) -> Bool)? = nil
    ) {
        self.sources = sources
        self.timeout = timeout
        self.context = context
        self.matches = matches
        self.fallbackMatches = fallbackMatches
    }
}

@MainActor
public enum Completion<Result: MfaProtectedActionResult> {
    case dismissAuthorization
    case finish((ActionSubmissionReceipt<Result>) -> Void)
    case handoff((ActionSubmissionReceipt<Result>) -> Void)
    case replace((ActionSubmissionReceipt<Result>) -> Replacement?)
    case activity(ActivityCompletion<Result>)
}

@MainActor
public enum Outcome<Result: MfaProtectedActionResult> {
    case completed(ActionSubmissionReceipt<Result>)
    case partiallyCommitted(
        receipt: ActionSubmissionReceipt<Result>,
        remainingWork: ActionRemainingWork
    )
    case indeterminate(error: any Error, receipt: ActionSubmissionReceipt<Result>?)
    case cancelled
    case failed(any Error)
}

public enum PresentationStyle: Sendable {
    case push
    case sheet
}
