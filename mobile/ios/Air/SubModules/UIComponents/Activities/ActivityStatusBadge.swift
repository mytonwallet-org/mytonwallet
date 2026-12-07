import SwiftUI
import WalletContext

/// The status beside the title of an action's details while it is under way or once it failed, as Activity shows a swap
public struct ActivityStatusBadge: View {
    public var status: ActivityDisplayStatus?

    public init(status: ActivityDisplayStatus?) {
        self.status = status
    }

    public var body: some View {
        if let status {
            Text(status.displayString)
                .textStyle(.captionStrong)
                .padding(.horizontal, 3)
                .padding(.vertical, 2.5)
                .background {
                    RoundedRectangle(cornerRadius: 4)
                        .opacity(0.1)
                }
                .padding(.vertical, -2.5)
                .foregroundStyle(status.color)
        }
    }
}

public enum ActivityDisplayStatus: Sendable {
    case inProgress
    case expired
    case refunded
    case failed
    case hold
    case waitingForPayment
}

extension ActivityDisplayStatus {
    public var displayString: String {
        switch self {
        case .inProgress: lang("In Progress")
        case .expired: lang("Expired")
        case .refunded: lang("Refunded")
        case .failed: lang("Failed")
        case .hold: lang("On Hold")
        case .waitingForPayment: lang("Waiting For Payment")
        }
    }

    public var color: Color {
        switch self {
        case .expired, .refunded, .failed: .red
        case .hold: .orange
        case .inProgress, .waitingForPayment: .secondary
        }
    }
}
