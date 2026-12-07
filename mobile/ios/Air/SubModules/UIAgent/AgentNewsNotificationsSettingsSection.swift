import Perception
import SwiftUI
import UIComponents
import UIKit
import WalletContext
import WalletCore

/// News's notification choice and the digest's time in Settings → Notifications. They go through the model to
/// `AgentNewsNotificationSettings.shared` and its shared pending state, so a choice still being applied shows when the
/// section opens again.
public struct AgentNewsNotificationsSettingsSection: View {
    @State private var holder = ModelHolder()
    @State private var isTimeWheelShown = false
    @Environment(\.accessibilityReduceMotion) private var isReduceMotionEnabled

    public init() {}

    public var body: some View {
        WithPerceptionTracking {
            let model = holder.model
            VStack(spacing: 24) {
                InsetSection {
                    ForEach(AgentDigestSettingsModel.modes, id: \.self) { mode in
                        WithPerceptionTracking {
                            ModeRow(
                                title: AgentDigestSettingsModel.title(of: mode),
                                hint: model.hint(of: mode),
                                isSelected: model.mode == mode
                            ) {
                                Task { await holder.model.selectMode(mode) }
                            }
                            .accessibilityIdentifier("notifications_news_mode_\(mode.rawValue)")
                        }
                    }
                } header: {
                    Text(lang("News"))
                }
                InsetSection {
                    timeRow(time: AgentDigestSettingsModel.formatTime(model.digestTime))
                    if isTimeWheelShown {
                        DigestTimeWheel(time: model.digestTime) { selectTime(component: $0, value: $1) }
                            .frame(height: 180)
                            .transition(.opacity)
                    }
                } footer: {
                    Text(lang("$agent_digest_time_hint"))
                }
            }
        }
        .onAppear { holder.takeCallbacks() }
        .onDisappear { holder.clearCallbacks() }
    }

    /// The time's row, which opens and closes the time wheel under it
    private func timeRow(time: String) -> some View {
        InsetButtonCell(action: toggleTimeWheel) {
            HStack(spacing: 8) {
                Text(lang("$agent_digest_time"))
                    .foregroundStyle(Color.air.primaryLabel)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(verbatim: time)
                    .foregroundStyle(isTimeWheelShown ? Color.accentColor : Color.air.secondaryLabel)
            }
        }
        .accessibilityLabel(lang("$agent_digest_time"))
        .accessibilityValue(time)
        .accessibilityAddTraits(isTimeWheelShown ? .isSelected : [])
        .accessibilityIdentifier("notifications_digest_time")
    }

    private func toggleTimeWheel() {
        withAnimation(isReduceMotionEnabled ? nil : .easeInOut(duration: 0.3)) {
            isTimeWheelShown.toggle()
        }
    }

    /// The wheel's hour is its first column, and its minute the second
    private func selectTime(component: Int, value: Int) {
        let model = holder.model
        Task {
            if component == 0 {
                await model.selectHour(value)
            } else {
                await model.selectMinute(value)
            }
        }
    }
}

/// The section's model. Each time the section shows it takes a new one, which takes the model's callbacks over, so the
/// errors of its choices show while it is on the screen.
@MainActor
private final class ModelHolder {
    private(set) lazy var model = makeModel()

    func takeCallbacks() {
        model = makeModel()
    }

    func clearCallbacks() {
        model.clearCallbacks()
    }

    private func makeModel() -> AgentDigestSettingsModel {
        AgentDigestSettingsModel(settings: AgentNewsNotificationSettings.shared)
    }
}

/// A notification choice: its title, its hint if it has one, and the checkmark of the current choice, which moves to a
/// choice the moment it is tapped
private struct ModeRow: View {
    var title: String
    var hint: String?
    var isSelected: Bool
    var action: () -> Void

    var body: some View {
        InsetButtonCell(verticalPadding: 10, action: action) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: title)
                        .foregroundStyle(Color.air.primaryLabel)
                    if let hint {
                        Text(verbatim: hint)
                            .textStyle(.footnote, scaling: .dynamic)
                            .foregroundStyle(Color.air.secondaryLabel)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "checkmark")
                    .foregroundStyle(Color.accentColor)
                    .opacity(isSelected ? 1 : 0)
                    .accessibilityHidden(true)
            }
        }
        .accessibilityLabel([title, hint].compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

/// The system's time wheel with the hours and the quarter hours
private struct DigestTimeWheel: UIViewRepresentable {
    var time: AgentDigestSettingsModel.DigestTime
    var onSelect: (_ component: Int, _ value: Int) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onSelect: onSelect)
    }

    func makeUIView(context: Context) -> UIPickerView {
        let picker = UIPickerView()
        picker.dataSource = context.coordinator
        picker.delegate = context.coordinator
        picker.accessibilityIdentifier = "notifications_digest_time_picker"
        selectRows(in: picker, animated: false)
        return picker
    }

    func updateUIView(_ picker: UIPickerView, context: Context) {
        context.coordinator.onSelect = onSelect
        selectRows(in: picker, animated: picker.window != nil)
    }

    /// The wheel takes the row's whole width, its band of the selected time running from edge to edge, rather than the
    /// narrower width it fits in
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UIPickerView, context: Context) -> CGSize? {
        guard let width = proposal.width else { return nil }
        return CGSize(width: width, height: proposal.height ?? uiView.intrinsicContentSize.height)
    }

    /// The wheel follows the time only when it changes elsewhere, so it never fights the finger turning it
    private func selectRows(in picker: UIPickerView, animated: Bool) {
        let rows = [
            AgentDigestSettingsModel.hours.firstIndex(of: time.hour) ?? 0,
            AgentDigestSettingsModel.minutes.firstIndex(of: time.minute) ?? 0,
        ]
        for (component, row) in rows.enumerated() where picker.selectedRow(inComponent: component) != row {
            picker.selectRow(row, inComponent: component, animated: animated)
        }
    }

    @MainActor
    final class Coordinator: NSObject, UIPickerViewDataSource, UIPickerViewDelegate {
        private static let componentWidth: CGFloat = 64

        var onSelect: (_ component: Int, _ value: Int) -> Void

        init(onSelect: @escaping (_ component: Int, _ value: Int) -> Void) {
            self.onSelect = onSelect
        }

        func numberOfComponents(in pickerView: UIPickerView) -> Int {
            2
        }

        func pickerView(_ pickerView: UIPickerView, numberOfRowsInComponent component: Int) -> Int {
            Self.values(ofComponent: component).count
        }

        func pickerView(_ pickerView: UIPickerView, titleForRow row: Int, forComponent component: Int) -> String? {
            AgentDigestSettingsModel.formatWheelValue(Self.values(ofComponent: component)[row])
        }

        func pickerView(_ pickerView: UIPickerView, widthForComponent component: Int) -> CGFloat {
            Self.componentWidth
        }

        func pickerView(_ pickerView: UIPickerView, didSelectRow row: Int, inComponent component: Int) {
            onSelect(component, Self.values(ofComponent: component)[row])
        }

        private static func values(ofComponent component: Int) -> [Int] {
            component == 0 ? AgentDigestSettingsModel.hours : AgentDigestSettingsModel.minutes
        }
    }
}
