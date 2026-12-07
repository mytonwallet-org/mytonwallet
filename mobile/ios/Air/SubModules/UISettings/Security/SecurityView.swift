
import Dependencies
import SwiftUI
import UIKit
import UIAgent
import UIPasscode
import UIComponents
import WalletCore
import WalletContext
import Perception


struct SecurityView: View {

    @Dependency(\.settingsStore) private var settingsStore
    private let accountContext = AccountContext(source: .current)
    private let biometryType: BiometryType?

    @State private var biometrics: Bool
    @State private var isUpdatingBiometrics = false
    @State private var autolockOption: MAutolockOption = AutolockStore.shared.autolockOption
    @State private var rememberPasscode: Bool
    @State private var rememberPasscodeUpdate: Task<Void, Never>?
    @AppStorage(ShakeAction.userDefaultsKey) private var shakeAction: ShakeAction = .reportProblem

    @MainActor
    init() {
        @Dependency(\.settingsStore) var settingsStore
        // Biometric availability uses synchronous IPC; keep it out of toggle-driven body updates.
        biometryType = BiometricHelper.biometryType
        // A key invalidated by enrollment changes stays configured; switching it on sets it up again
        _biometrics = State(
            initialValue: AuthSupport.status.configuredMethods.contains(.biometrics)
                && !AuthSupport.isBiometricRecoveryRequired
        )
        _rememberPasscode = State(initialValue: settingsStore.isAutoConfirmEnabled)
    }
    
    var body: some View {
        WithPerceptionTracking {
            InsetList(topPadding: 8, spacing: 24) {
                backupSection
                passcodeSection
                mfaSection
                autolockSection
                rememberPasscodeSection
                suspiciousActionsSection
                // A shake reports a problem only while in-app support is available
                if AgentSupportReport.isAvailable {
                    shakeToReportSection
                }
            }
        }
    }
    
    // MARK: - Backup
    
    @ViewBuilder
    var backupSection: some View {
        if AccountStore.account?.type == .mnemonic {
            InsetSection {
                InsetButtonCell(alignment: .leading, verticalPadding: 0, action: onBackup) {
                    HStack(spacing: 16) {
                        Image.airBundle("BackupIcon")
                        Text(lang("$back_up_auth"))
                        Spacer()
                        Image.airBundle("RightArrowIcon")
                            .foregroundStyle(Color.air.secondaryLabel)
                    }
                    .foregroundStyle(Color.air.primaryLabel)
                    .frame(height: 44)
                }
                .accessibilityIdentifier("security_back_up")
            } header: {
                Text(lang("$back_up_auth"))
            }
        }
    }
    
    func onBackup() {
        guard let vc = topWViewController() else { return }
        guard AccountStore.account?.isHardware != true else {
            return
        }
        Task { @MainActor in
            guard let enclaveToken = await requestEnclaveToken(on: vc) else {
                return
            }
            guard let accountId = AccountStore.accountId else {
                return
            }
            do {
                let mnemonic = try await Api.fetchMnemonic(accountId: accountId, enclaveToken: enclaveToken)
                vc.navigationController?.pushViewController(RecoveryPhraseVC(wordList: mnemonic), animated: true)
            } catch {
                vc.showAlert(error: error)
            }
        }
    }
    
    // MARK: - Passcode
    
    @ViewBuilder
    var passcodeSection: some View {
        InsetSection {
            if let biometryType {
                enableBiometrics(biometryType: biometryType)
            }
            changePasscode
        } header: {
            Text(lang("Passcode"))
        } footer: {
            Text(lang("The passcode will be changed for all your wallets."))
        }
    }
    
    func enableBiometrics(biometryType: BiometryType) -> some View {
        let biometricName: String
        switch biometryType {
        case .face: biometricName = lang("Face ID")
        case .touch: biometricName = lang("Touch ID")
        }
        
        return InsetDetailCell(verticalPadding: 0) {
            Text(biometricName)
                .frame(height: 44)
        } value: {
            Toggle(biometricName, isOn: $biometrics)
                .toggleStyle(.switch)
                .labelsHidden()
                .disabled(isUpdatingBiometrics)
                .accessibilityIdentifier("security_biometric_auth")
        }
        .onChange(of: biometrics) { isOn in
            guard !isUpdatingBiometrics else { return }

            isUpdatingBiometrics = true
            Task { @MainActor in
                defer { isUpdatingBiometrics = false }

                guard let enclaveToken = await requestEnclaveToken(on: topWViewController()) else {
                    biometrics.toggle()
                    return
                }
                do {
                    if isOn {
                        _ = try await AuthSupport.enableBiometrics(using: enclaveToken, sessionKind: .oneShot)
                    } else {
                        try await AuthSupport.disableBiometrics(using: enclaveToken)
                    }
                } catch AuthSupportBiometricsError.canceled {
                    biometrics.toggle()
                } catch AuthSupportBiometricsError.userDeniedBiometrics {
                    biometrics.toggle()
                } catch {
                    biometrics.toggle()
                    topWViewController()?.showAlert(error: error)
                }
            }
        }
    }

    @MainActor
    private func requestEnclaveToken(on viewController: UIViewController?) async -> EnclaveToken? {
        guard let viewController else {
            return nil
        }
        return await UnlockVC.presentAuthAsync(
            on: viewController,
            title: lang("Enter your Wallet Passcode")
        )
    }
    
    @ViewBuilder
    var changePasscode: some View {
        InsetButtonCell(alignment: .leading, action: onChangePasscode) {
            Text(lang("Change Passcode"))
        }
        .accessibilityIdentifier("security_change_passcode")
    }
    
    func onChangePasscode() {
        guard let vc = topWViewController() else { return }
        // The token outlives this screen: it is spent after the user has chosen a new passcode and
        // typed it a second time.
        UnlockVC.presentAuth(on: vc, sessionKind: .userPacedFlow, onDone: { enclaveToken in
            if let enclaveToken {
                vc.navigationController?.pushViewController(ChangePasscodeVC(step: .newPasscode(prevToken: enclaveToken)), animated: true)
            }
        }, cancellable: true)
    }

    // MARK: - MFA

    @ViewBuilder
    var mfaSection: some View {
        if shouldShowMfa {
            InsetSection {
                InsetButtonCell(alignment: .leading, verticalPadding: 0, action: onMfa) {
                    HStack(spacing: 16) {
                        MfaSettingsRowIcon()

                        HStack(spacing: 6) {
                            Text(lang("2FA with Telegram"))

                            Text("TON")
                                .textStyle(.badge, content: .technical)
                                .foregroundStyle(Color.air.secondaryLabel)
                                .padding(.horizontal, 3)
                                .padding(.bottom, 1)
                                .background(Color(.systemGray5), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                        }

                        Spacer(minLength: 0)

                        if accountContext.account.type == .mnemonic,
                           let state = accountContext.account.getChainInfo(chain: .ton)?.mfaRecovery, state.isRunning {
                            TimelineView(.periodic(from: .now, by: 1)) { _ in
                                Text(state.livePhase == .readyToFinish ? lang("Ready") : formatRecoveryTime(state, maxUnits: 1))
                                    .font(.footnote).foregroundStyle(Color.air.secondaryLabel)
                            }
                        }

                        Image.airBundle("RightArrowIcon")
                            .foregroundStyle(Color.air.secondaryLabel)
                    }
                    .foregroundStyle(Color.air.primaryLabel)
                    .frame(height: 52)
                }
                .accessibilityIdentifier("settings_item_mfa")
            } footer: {
                Text(lang("Confirm operations in Telegram as a second step."))
            }
        }
    }

    var shouldShowMfa: Bool {
        guard let account = AccountStore.account, account.supports(chain: .ton) else {
            return false
        }
        return (IS_GRAM_WALLET && accountContext.isMfaEnabled)
            || account.getChainInfo(chain: .ton)?.mfa != nil
    }

    func onMfa() {
        guard let vc = topWViewController() else { return }
        if accountContext.account.type == .mnemonic, accountContext.account.getChainInfo(chain: .ton)?.mfaRecovery?.isRunning == true {
            AppActions.showMfaRecovery(accountContext: accountContext)
        } else {
            vc.navigationController?.pushViewController(MfaVC(), animated: true)
        }
    }
    
    
    // MARK: - Auto-lock
    
    @ViewBuilder
    var autolockSection: some View {
        InsetSection {
            InsetPickerCell(
                lang("Lock the app after"),
                selection: $autolockOption,
                value: autolockOption.displayName,
                accessibilityIdentifier: "security_auto_lock"
            ) {
                ForEach(MAutolockOption.allCases) { option in
                    Text(option.displayName).tag(option)
                }
            }
        } header: {
            Text(lang("Auto-Lock"))
        }
        .onChange(of: autolockOption) { autolock in
            AutolockStore.shared.autolockOption = autolock
        }
    }

    // MARK: - Remember passcode

    var rememberPasscodeSection: some View {
        InsetSection {
            InsetCell {
                Toggle(lang("Remember Passcode"), isOn: $rememberPasscode)
                    .accessibilityIdentifier("security_remember_passcode")
            }
        } footer: {
            Text(L10n.appWillNotAskForSignatureForMinutesMinutesAfterLastEntry(minutes: 5))
        }
        .onChange(of: rememberPasscode) { isEnabled in
            let previousUpdate = rememberPasscodeUpdate
            rememberPasscodeUpdate = Task { @MainActor in
                // Finish session invalidation before applying a subsequent toggle.
                await previousUpdate?.value
                await settingsStore.setIsAutoConfirmEnabled(isEnabled)
            }
        }
    }

    // MARK: - Shake to report

    var shakeToReportSection: some View {
        InsetSection {
            InsetDetailCell(verticalPadding: 0) {
                Text(lang("$shake_to_report"))
                    .frame(height: 44)
            } value: {
                Toggle(lang("$shake_to_report"), isOn: isShakeToReportEnabled)
                    .toggleStyle(.switch)
                    .labelsHidden()
                    .accessibilityIdentifier("security_shake_to_report")
            }
        } footer: {
            Text(lang("$shake_to_report_description"))
        }
    }

    /// On while a shake reports a problem: turning it off keeps a shake from doing anything, which the debug menu can
    /// change
    private var isShakeToReportEnabled: Binding<Bool> {
        Binding(
            get: { shakeAction == .reportProblem },
            set: { shakeAction = $0 ? .reportProblem : .none }
        )
    }

    // MARK: - Suspicious actions

    @ViewBuilder
    var suspiciousActionsSection: some View {
        let settings = accountContext.settings
        let isAllowSuspiciousActions = settings.isAllowSuspiciousActions

        InsetSection {
            InsetDetailCell(verticalPadding: 0) {
                Text(lang("Allow Suspicious Actions"))
                    .frame(height: 44)
            } value: {
                Toggle(
                    lang("Allow Suspicious Actions"),
                    isOn: Binding(
                        get: { isAllowSuspiciousActions },
                        set: { settings.setIsAllowSuspiciousActions($0) }
                    )
                )
                .toggleStyle(.switch)
                .labelsHidden()
                .accessibilityIdentifier("security_allow_suspicious_actions")
            }
        } footer: {
            Text(lang("$allow_suspicious_actions_description"))
        }
    }
}
