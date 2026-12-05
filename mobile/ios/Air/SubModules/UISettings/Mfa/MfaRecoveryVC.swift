import SwiftUI
import UIKit
import Perception
import ProtectedAction
import UIComponents
import WalletContext
import WalletCore

@MainActor
public final class MfaRecoveryVC: SettingsBaseVC {
    private let model: MfaRecoveryModel

    public init(accountContext: AccountContext) {
        model = MfaRecoveryModel(accountContext: AccountContext(accountId: accountContext.accountId))
        super.init(nibName: nil, bundle: nil)
    }

    public required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .air.groupedBackground
        addHostingController(MfaRecoveryView(model: model, onAction: { [weak self] action in
            self?.confirm(action)
        }, onDone: { [weak self] in
            self?.navigationController?.popViewController(animated: true)
        }), constraints: .fill)
    }

    private func confirm(_ action: MfaRecoveryAction) {
        guard navigationController?.topViewController === self, !model.isLoading else { return }
        let model = model
        let operation = ProtectedAction<MfaRecoveryConfirmation, ApiMfaProtectedResult>(
            account: model.accountContext.account,
            software: .single { token in
                try await model.submit(action, token: token)
                return ApiMfaProtectedResult()
            },
            hardware: nil,
            confirmation: .init(
                title: lang(action.title),
                header: MfaRecoveryConfirmation(action: action),
                biometricPolicy: .onAuthorizationScreen
            )
        )
        Task { await ProtectedActionExecutor.execute(operation, on: self) }
    }
}

private enum MfaRecoveryAction {
    case start, finish, cancel
    var title: String {
        switch self {
        case .start: return "Start Removal"
        case .finish: return "Finish Removal"
        case .cancel: return "Stop Removal"
        }
    }
    var subtitle: String {
        switch self {
        case .start: return "Continuing starts the 14-day wait."
        case .finish: return "Continuing unlinks your Telegram account and ends the second factor."
        case .cancel: return "Continuing stops the countdown. Starting over becomes available in 24 hours."
        }
    }
}

@MainActor
private final class MfaRecoveryModel: ObservableObject {
    let accountContext: AccountContext
    @Published var state: ApiMfaRecoveryState?
    @Published var error: String?
    @Published var isLoading = false
    @Published var hasFetched = false

    init(accountContext: AccountContext) {
        self.accountContext = accountContext
        state = accountContext.account.getChainInfo(chain: .ton)?.mfaRecovery
        hasFetched = state != nil
    }

    func refresh() async {
        guard !isLoading else { return }
        defer { hasFetched = true }
        do {
            state = try await Api.fetchMfaRecoveryState(accountId: accountContext.accountId)
            if let state {
                try await AccountStore.updateMfaRecovery(accountId: accountContext.accountId, recovery: state)
            }
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    func submit(_ action: MfaRecoveryAction, token: EnclaveToken) async throws {
        isLoading = true
        defer { isLoading = false }
        if action == .cancel {
            state = try await Api.cancelMfaRecovery(accountId: accountContext.accountId, enclaveToken: token)
        } else {
            state = try await Api.startOrFinishMfaRecovery(accountId: accountContext.accountId, enclaveToken: token, isFinishing: action == .finish)
        }
        error = nil
    }
}

private struct MfaRecoveryConfirmation: ConfirmationContent {
    let action: MfaRecoveryAction
    var body: some View {
        VStack(spacing: 24) {
            WUIAnimatedSticker("animation_guard", size: 160, loop: true)
            Text(lang(action.title)).textStyle(.screenTitle)
            Text(lang(action.subtitle)).foregroundStyle(Color.air.secondaryLabel)
                .multilineTextAlignment(.center)
        }
        .padding(24)
    }
    var compactRepresentation: some View { Text(lang(action.title)) }
}

private struct MfaRecoveryView: View {
    @ObservedObject var model: MfaRecoveryModel
    let onAction: (MfaRecoveryAction) -> Void
    let onDone: () -> Void
    private var phase: ApiMfaRecoveryState.Phase { model.state?.livePhase ?? .unknown }
    private var isReady: Bool { phase == .readyToFinish }
    private var title: String {
        switch phase {
        case .idle: return "Remove 2FA"
        case .inProgress: return "Removal Started"
        case .readyToFinish: return "Ready to Finish"
        case .cooldown: return "Removal Stopped"
        case .removed: return "2FA Removed"
        case .unknown: return "State Unavailable"
        }
    }
    private var subtitle: String {
        switch phase {
        case .idle: return "Your recovery phrase can remove Telegram confirmation. It takes 14 days."
        case .readyToFinish: return "The 14-day wait is over. Confirm once more and Telegram confirmation is gone."
        case .cooldown: return "Telegram confirmation stays on, and sending works again."
        case .removed: return "Your wallet works with the passcode and recovery phrase again."
        default: return "The 2FA service did not answer. Check your connection and try again."
        }
    }

    private var animationName: String {
        phase == .removed ? "duck_thumb" : phase == .inProgress || phase == .unknown ? "duck_wait" : "animation_guard"
    }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            WithPerceptionTracking {
                ScrollView {
                    VStack(spacing: 24) {
                        if !model.hasFetched {
                            ProgressView().padding(.top, 80)
                        } else {
                            WUIAnimatedSticker(animationName, size: 160, loop: true)
                                .id(animationName)
                            Text(lang(title)).textStyle(.screenTitle)
                            if phase == .inProgress, let state = model.state {
                                VStack(spacing: 4) {
                                    Text(L10n.timeLeft(time: formatRecoveryTime(state)))
                                        .textStyle(.bodyStrong)
                                    Text(L10n.unlocksDate(date: recoveryDate(state)))
                                        .font(.footnote).foregroundStyle(Color.air.secondaryLabel)
                                }
                            } else {
                                Text(lang(subtitle)).foregroundStyle(Color.air.secondaryLabel).multilineTextAlignment(.center)
                            }
                            details
                            if let error = model.error { Text(error).foregroundStyle(.red) }
                        }
                    }
                    .padding(.horizontal, 16).padding(.top, 32).frame(maxWidth: .infinity)
                }
                .safeAreaInset(edge: .bottom) { footer.padding(16).background(Color.air.groupedBackground) }
                .background(Color.air.groupedBackground)
            }
        }
        .task {
            while !Task.isCancelled {
                await model.refresh()
                do { try await Task.sleep(for: .seconds(10)) } catch { return }
            }
        }
    }

    @ViewBuilder private var details: some View {
        switch phase {
        case .idle:
            block("Info", "The 14-day wait is fixed by the blockchain.")
            block("Pause", "Sending is paused while you wait.")
            block("Chain", "Progress lives on the blockchain. Come back on any device.")
        case .inProgress, .readyToFinish:
            VStack(alignment: .leading, spacing: 0) {
                step("Request sent", nil, done: true, current: false, last: false)
                step("Funds stay locked for 14 days", isReady ? "The wait is over" : "Nothing is needed from you until the wait is over.", done: isReady, current: !isReady, last: false)
                step("Come back and confirm", "Removal is not automatic - you finish it here", done: false, current: isReady, last: true)
            }.padding(16).frame(maxWidth: .infinity, alignment: .leading).background(Color.air.groupedItem, in: RoundedRectangle(cornerRadius: 16))
        case .cooldown:
            if let state = model.state {
                block("Info", L10n.youCanStartTheRemovalOverOnDate(date: recoveryDate(state)))
            }
            block("Chain", "Did not start this removal? Someone else has your recovery phrase - move your funds to a wallet with a new one.")
        case .removed:
            block("Check", "Transfers, swaps and staking work as usual.")
            block("Telegram", "You can connect Telegram again at any time from Security settings.")
        case .unknown: EmptyView()
        }
    }

    private func block(_ icon: String, _ text: String) -> some View {
        HStack(spacing: 16) {
            Image.airBundle("MfaRecovery" + icon).frame(width: 32, height: 32)
            Text(lang(text)).foregroundStyle(Color.air.secondaryLabel).frame(maxWidth: .infinity, alignment: .leading)
        }.padding(16).background(Color.air.groupedItem, in: RoundedRectangle(cornerRadius: 16))
    }

    private func step(_ title: String, _ description: String?, done: Bool, current: Bool, last: Bool) -> some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(spacing: 2) {
                ZStack {
                    Circle().fill(done ? Color.accentColor : Color.air.groupedItem)
                    if done {
                        Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(.white)
                    } else {
                        Circle().strokeBorder(current ? Color.accentColor : Color.air.secondaryLabel, lineWidth: 2)
                    }
                }.frame(width: 22, height: 22)
                if !last { Rectangle().fill(Color.air.separator).frame(width: 2).frame(maxHeight: .infinity) }
            }.frame(width: 22)
            VStack(alignment: .leading, spacing: 2) {
                Text(lang(title)).font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(current ? Color.air.primaryLabel : Color.air.secondaryLabel)
                if let description { Text(lang(description)).font(.footnote).foregroundStyle(Color.air.secondaryLabel) }
            }.padding(.bottom, last ? 0 : 20)
        }.fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private var footer: some View {
        WithPerceptionTracking {
            VStack(spacing: 12) {
                if model.hasFetched {
                switch phase {
                case .idle:
                    action("Start Removal", .start)
                case .inProgress, .readyToFinish:
                    action("Finish Removal", .finish).disabled(!isReady)
                    Button(lang("Stop Removal, Keep 2FA")) { onAction(.cancel) }.buttonStyle(WUIButtonStyle(style: .secondary))
                    if !isReady { Button(lang("Back to Wallet")) { AppActions.showHome(popToRoot: true) } }
                case .cooldown, .removed:
                    Button(lang("Done"), action: onDone).buttonStyle(WUIButtonStyle(style: .primary))
                    if phase == .cooldown {
                        Button(lang("Create a New Wallet")) { AppActions.showAddWallet(network: model.accountContext.account.network, sourceView: nil) }
                            .buttonStyle(WUIButtonStyle(style: .secondary))
                    }
                case .unknown:
                    Button(lang("Try Again")) { Task { await model.refresh() } }.buttonStyle(WUIButtonStyle(style: .primary))
                }
                }
            }.disabled(model.isLoading).environment(\.isLoading, model.isLoading)
        }
    }
    private func action(_ title: String, _ action: MfaRecoveryAction) -> some View {
        Button(lang(title)) { onAction(action) }.buttonStyle(WUIButtonStyle(style: .primary))
    }
}

public struct MfaRecoveryWarning: View {
    let accountContext: AccountContext
    public init(accountContext: AccountContext) { self.accountContext = accountContext }
    public var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            WithPerceptionTracking {
                if accountContext.account.type == .mnemonic,
                   let state = accountContext.account.getChainInfo(chain: .ton)?.mfaRecovery, state.isRunning {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(lang(
                            state.isStartedHere == true
                                ? (state.livePhase == .readyToFinish ? "2FA Removal Almost Ready" : "2FA Removal in Progress")
                                : "Someone started removing your 2FA"
                        )).fontWeight(.semibold)
                        Text(
                            state.isStartedHere == true
                                ? (state.livePhase == .readyToFinish
                                    ? lang("The 14-day wait is over - finish it to unlink Telegram.")
                                    : L10n.completesDateNothingIsNeededFromYouUntilThen(date: recoveryDate(state)))
                                : (state.livePhase == .readyToFinish
                                    ? lang("The wait is over and it can be finished at any moment. If this was not you, stop it now and move your funds to a new wallet.")
                                    : L10n.completesDateIfThisWasNotYouYourRecoveryPhraseIsCompromisedStopItNowAndMoveYourFundsToANewWallet(date: recoveryDate(state)))
                        )
                        Button(lang(
                            state.isStartedHere == true && state.livePhase == .readyToFinish ? "Finish Removal" : "More Info"
                        )) {
                            AppActions.showMfaRecovery(accountContext: accountContext)
                        }.buttonStyle(.bordered).tint(.white)
                    }.font(.footnote).foregroundStyle(.white).padding(16)
                        .frame(maxWidth: .infinity, alignment: .leading).background(Color.red, in: RoundedRectangle(cornerRadius: 24))
                }
            }
        }
    }
}

private func recoveryDate(_ state: ApiMfaRecoveryState) -> String {
    Date(timeIntervalSince1970: state.blockedUntil).formatted(date: .abbreviated, time: .shortened)
}

func formatRecoveryTime(_ state: ApiMfaRecoveryState, maxUnits: Int = 2) -> String {
    let seconds = max(0, state.blockedUntil + ApiMfaRecoveryState.clockSkewSeconds - Date().timeIntervalSince1970)
    guard seconds >= 60 else { return lang("Less than a minute") }
    let formatter = DateComponentsFormatter()
    formatter.allowedUnits = [.day, .hour, .minute]
    formatter.unitsStyle = .full
    var components = DateComponents()
    let units: [(Calendar.Component, Int)] = [(.day, Int(seconds) / 86400), (.hour, Int(seconds) % 86400 / 3600), (.minute, Int(seconds) % 3600 / 60)]
    for (unit, value) in units.filter({ $0.1 > 0 }).prefix(maxUnits) { components.setValue(value, for: unit) }
    return formatter.string(from: components) ?? lang("Less than a minute")
}
