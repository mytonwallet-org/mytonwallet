import ActivityKit
import Foundation

/// The Live Activity of a multi-step operation. The app writes every text, so the activity follows the app's language.
@available(iOS 16.1, *)
public struct OperationActivityAttributes: ActivityAttributes, Sendable {
    public struct ContentState: Codable, Hashable, Sendable {
        public enum Phase: String, Codable, Hashable, Sendable {
            /// The app works on a step on its own
            case inProgress
            /// The next step waits for the user in the app
            case needsAction
            case completed
            case stopped
        }

        public enum StepState: String, Codable, Hashable, Sendable {
            case pending
            case running
            case done
            case failed
        }

        public var phase: Phase
        public var stepText: String
        public var steps: [StepState]

        public init(phase: Phase, stepText: String, steps: [StepState]) {
            self.phase = phase
            self.stepText = stepText
            self.steps = steps
        }
    }

    public var operationId: String
    public var accountId: String
    public var title: String
    public var subtitle: String
    public var amount: String
    /// Replaces `stepText` of an operation in progress once the activity is stale, as the app no longer runs to update it
    public var staleText: String

    public init(operationId: String, accountId: String, title: String, subtitle: String, amount: String, staleText: String) {
        self.operationId = operationId
        self.accountId = accountId
        self.title = title
        self.subtitle = subtitle
        self.amount = amount
        self.staleText = staleText
    }
}
