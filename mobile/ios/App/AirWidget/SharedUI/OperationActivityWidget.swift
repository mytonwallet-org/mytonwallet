import ActivityKit
import SwiftUI
import WalletCoreTypes
import WidgetKit

private typealias Phase = OperationActivityAttributes.ContentState.Phase
private typealias StepState = OperationActivityAttributes.ContentState.StepState

struct OperationActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: OperationActivityAttributes.self) { context in
            OperationActivityLockScreenView(attributes: context.attributes, display: OperationActivityDisplay(context))
        } dynamicIsland: { context in
            let display = OperationActivityDisplay(context)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    OperationActivityIndicator(display: display, size: 36)
                        .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(context.attributes.amount)
                        .font(.headline)
                        .monospacedDigit()
                        .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(spacing: 2) {
                        Text(context.attributes.title)
                            .font(.headline)
                        Text(context.attributes.subtitle)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    .lineLimit(1)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(display.stepText)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(display.tint)
                        OperationStepsBar(display: display)
                    }
                    .padding(.horizontal, 4)
                }
            } compactLeading: {
                OperationActivityIndicator(display: display, size: 20)
            } compactTrailing: {
                Text(context.attributes.amount)
                    .font(.caption.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(display.tint)
            } minimal: {
                OperationActivityIndicator(display: display, size: 20)
            }
            .keylineTint(display.tint)
        }
    }
}

/// What the activity shows; a stale activity of an operation in progress asks to open the app, as the app is suspended
private struct OperationActivityDisplay {
    var phase: Phase
    var stepText: String
    var steps: [StepState]

    init(_ context: ActivityViewContext<OperationActivityAttributes>) {
        let isPaused = context.isStale && context.state.phase == .inProgress
        phase = isPaused ? .needsAction : context.state.phase
        stepText = isPaused ? context.attributes.staleText : context.state.stepText
        steps = context.state.steps
    }

    var tint: Color {
        switch phase {
        case .inProgress: .accentColor
        case .needsAction: .orange
        case .completed: .green
        case .stopped: .red
        }
    }

    var symbol: String? {
        switch phase {
        case .inProgress: nil
        case .needsAction: "exclamationmark.circle.fill"
        case .completed: "checkmark.circle.fill"
        case .stopped: "xmark.circle.fill"
        }
    }

    /// A running step counts as half done
    var progress: Double {
        guard !steps.isEmpty else { return 0 }
        let doneCount = steps.filter { $0 == .done }.count
        let runningCount = steps.filter { $0 == .running }.count
        return (Double(doneCount) + Double(runningCount) / 2) / Double(steps.count)
    }
}

private struct OperationActivityLockScreenView: View {
    var attributes: OperationActivityAttributes
    var display: OperationActivityDisplay

    var body: some View {
        HStack(spacing: 14) {
            OperationActivityIndicator(display: display, size: 40)
            VStack(alignment: .leading, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(attributes.title)
                            .font(.headline)
                            .lineLimit(1)
                        Spacer(minLength: 0)
                        Text(attributes.amount)
                            .font(.headline)
                            .monospacedDigit()
                    }
                    Text(attributes.subtitle)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
                Text(display.stepText)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(display.tint)
                OperationStepsBar(display: display)
            }
        }
        .padding(16)
    }
}

private struct OperationActivityIndicator: View {
    var display: OperationActivityDisplay
    var size: CGFloat

    var body: some View {
        if let symbol = display.symbol {
            Image(systemName: symbol)
                .resizable()
                .scaledToFit()
                .foregroundStyle(display.tint)
                .frame(width: size, height: size)
        } else {
            ZStack {
                Circle()
                    .stroke(display.tint.opacity(0.25), lineWidth: size / 8)
                Circle()
                    .trim(from: 0, to: display.progress)
                    .stroke(display.tint, style: StrokeStyle(lineWidth: size / 8, lineCap: .round))
                    .rotationEffect(.degrees(-90))
            }
            .padding(size / 16)
            .frame(width: size, height: size)
        }
    }
}

private struct OperationStepsBar: View {
    var display: OperationActivityDisplay

    var body: some View {
        HStack(spacing: 4) {
            ForEach(Array(display.steps.enumerated()), id: \.offset) { _, step in
                Capsule()
                    .fill(makeColor(for: step))
                    .frame(height: 4)
            }
        }
    }

    private func makeColor(for step: StepState) -> Color {
        switch step {
        case .done: display.tint
        case .running: display.tint.opacity(0.5)
        case .failed: .red
        case .pending: .gray.opacity(0.3)
        }
    }
}

#if DEBUG
private extension OperationActivityAttributes {
    static var preview: OperationActivityAttributes {
        OperationActivityAttributes(
            operationId: "preview",
            accountId: "preview",
            title: "Buying Yes",
            subtitle: "Will the Fed cut interest rates at its December meeting?",
            amount: "$25.00",
            staleText: "Open the app to continue"
        )
    }
}

private extension OperationActivityAttributes.ContentState {
    static let depositing = Self(phase: .inProgress, stepText: "Depositing", steps: [.running, .pending, .pending])
    static let waiting = Self(phase: .inProgress, stepText: "Waiting for deposit", steps: [.done, .running, .pending])
    static let needsConfirmation = Self(phase: .needsAction, stepText: "Needs your confirmation", steps: [.done, .done, .pending])
    static let bought = Self(phase: .completed, stepText: "Bought", steps: [.done, .done, .done])
    static let stopped = Self(phase: .stopped, stepText: "Stopped", steps: [.done, .done, .failed])
}

#Preview("Lock Screen", as: .content, using: OperationActivityAttributes.preview) {
    OperationActivityWidget()
} contentStates: {
    OperationActivityAttributes.ContentState.depositing
    OperationActivityAttributes.ContentState.waiting
    OperationActivityAttributes.ContentState.needsConfirmation
    OperationActivityAttributes.ContentState.bought
    OperationActivityAttributes.ContentState.stopped
}

#Preview("Expanded", as: .dynamicIsland(.expanded), using: OperationActivityAttributes.preview) {
    OperationActivityWidget()
} contentStates: {
    OperationActivityAttributes.ContentState.waiting
    OperationActivityAttributes.ContentState.bought
}

#Preview("Compact", as: .dynamicIsland(.compact), using: OperationActivityAttributes.preview) {
    OperationActivityWidget()
} contentStates: {
    OperationActivityAttributes.ContentState.waiting
    OperationActivityAttributes.ContentState.needsConfirmation
}

#Preview("Minimal", as: .dynamicIsland(.minimal), using: OperationActivityAttributes.preview) {
    OperationActivityWidget()
} contentStates: {
    OperationActivityAttributes.ContentState.waiting
    OperationActivityAttributes.ContentState.bought
}
#endif
