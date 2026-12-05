import Perception
import WalletContext
import WalletCore

/// The device's MyPulse notification choice and the digest's time, which Settings → Notifications changes
@MainActor
protocol AgentDigestNotificationSettings: AnyObject {
    var mode: AgentNewsNotificationSettings.Mode { get }
    var digestHour: Int { get }
    var digestMinute: Int { get }
    func setMode(_ mode: AgentNewsNotificationSettings.Mode) async -> AgentNewsNotificationSettings.Outcome
    func setDigestTime(hour: Int, minute: Int) async -> AgentNewsNotificationSettings.Outcome
}

extension AgentNewsNotificationSettings: AgentDigestNotificationSettings {}

/// The state of News's notification settings in Settings → Notifications. A notification choice and a time show at
/// once. A choice or a time picked while another is applied goes next, also after Settings opens again, the last one
/// picked winning; a choice the settings turn down gives way to the one they keep.
@MainActor
final class AgentDigestSettingsModel {
    static let hours = Array(0..<24)
    static let minutes = AgentNewsNotificationSettings.digestMinutes
    static let modes: [AgentNewsNotificationSettings.Mode] = [.off, .digest, .news]

    var mode: AgentNewsNotificationSettings.Mode { pendingState.queuedMode ?? pendingMode ?? settings.mode }
    var digestTime: DigestTime {
        pendingState.queuedTime ?? pendingState.time ?? DigestTime(hour: settings.digestHour, minute: settings.digestMinute)
    }
    var digestHour: Int { digestTime.hour }
    var digestMinute: Int { digestTime.minute }
    /// The choice being applied
    var pendingMode: AgentNewsNotificationSettings.Mode? { pendingState.mode }
    /// A time is being applied
    var isApplyingTime: Bool { pendingState.time != nil }

    private let settings: AgentDigestNotificationSettings
    private let pendingState: PendingState

    init(
        settings: AgentDigestNotificationSettings,
        pendingState: PendingState = .shared,
        showError: @escaping () -> Void = { AppActions.showError(error: ApiAnyDisplayError.unexpected) }
    ) {
        self.settings = settings
        self.pendingState = pendingState
        self.pendingState.owner = self
        self.pendingState.showError = showError
    }

    func clearCallbacks() {
        guard pendingState.owner === self else { return }
        pendingState.owner = nil
        pendingState.showError = nil
    }

    func selectMode(_ mode: AgentNewsNotificationSettings.Mode) async {
        guard mode != self.mode else { return }
        guard pendingMode == nil else {
            pendingState.queuedMode = mode
            return
        }
        var nextMode: AgentNewsNotificationSettings.Mode? = mode
        while let mode = nextMode {
            pendingState.queuedMode = nil
            pendingState.mode = mode
            let outcome = await settings.setMode(mode)
            nextMode = pendingState.queuedMode
            // Only the last choice's failure is told: an earlier one is already replaced
            if nextMode == nil, outcome == .failed { pendingState.showError?() }
        }
        pendingState.mode = nil
    }

    func selectHour(_ hour: Int) async {
        await selectTime(DigestTime(hour: hour, minute: digestMinute))
    }

    func selectMinute(_ minute: Int) async {
        await selectTime(DigestTime(hour: digestHour, minute: minute))
    }

    /// The settings keep a new time also when applying it fails, and apply it again at the next start, so the kept
    /// time shows next to the error
    private func selectTime(_ time: DigestTime) async {
        guard time != digestTime else { return }
        guard !isApplyingTime else {
            pendingState.queuedTime = time
            return
        }
        var nextTime: DigestTime? = time
        while let time = nextTime {
            pendingState.queuedTime = nil
            pendingState.time = time
            let outcome = await settings.setDigestTime(hour: time.hour, minute: time.minute)
            nextTime = pendingState.queuedTime
            if nextTime == nil, outcome == .failed { pendingState.showError?() }
        }
        pendingState.time = nil
    }

    static func formatTime(_ time: DigestTime) -> String {
        String(format: "%02d:%02d", time.hour, time.minute)
    }

    /// An hour or a minute alone, as the time wheel shows it
    static func formatWheelValue(_ value: Int) -> String {
        String(format: "%02d", value)
    }

    static func title(of mode: AgentNewsNotificationSettings.Mode) -> String {
        switch mode {
        case .off: lang("$agent_digest_notifications_off")
        case .digest: lang("$agent_digest_notifications_daily")
        case .news: lang("$agent_digest_notifications_every")
        }
    }

    /// Only the digest's choice has a hint, which tells its time
    func hint(of mode: AgentNewsNotificationSettings.Mode) -> String? {
        switch mode {
        case .digest: L10n.agentDigestNotificationsDailyHint(time: Self.formatTime(digestTime))
        case .off, .news: nil
        }
    }

    struct DigestTime: Equatable {
        let hour: Int
        let minute: Int
    }

    /// Perceptible, so Settings' section follows a choice being applied
    @Perceptible
    @MainActor
    final class PendingState {
        static let shared = PendingState()

        var mode: AgentNewsNotificationSettings.Mode?
        var queuedMode: AgentNewsNotificationSettings.Mode?
        var time: DigestTime?
        var queuedTime: DigestTime?
        @PerceptionIgnored weak var owner: AgentDigestSettingsModel?
        @PerceptionIgnored var showError: (() -> Void)?
    }
}
