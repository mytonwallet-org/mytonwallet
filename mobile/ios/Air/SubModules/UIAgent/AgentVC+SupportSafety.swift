import UIKit
import WalletContext
import WalletCore

private let SUPPORT_SAFETY_NOTICE_SHOWN_KEY = "agent-support-safety-notice-shown"

/// The user is warned about pictures and videos sent to support once per app session
@MainActor private var isSupportMediaWarningConfirmed = false

/// Whoever poses as support asks for the recovery phrase or keys, so a chat with support warns before they go
extension AgentVC {
    /// Calls `send` once the user confirms what may give their wallet away: a recovery phrase in `text`, which the SDK
    /// removes before the message goes, a private key, which it keeps, since a transaction hash is written the same
    /// way, and pictures or videos, which may show a phrase. A check that fails sends nothing, as the key it may have
    /// missed would go unwarned, and leaves the draft for Send to check again.
    func confirmSupportMessage(text: String?, then send: @escaping @MainActor () -> Void) {
        guard supportMessageCheck == nil else { return }
        supportMessageCheck = Task { [weak self] in
            let secrets = await Self.findSecrets(in: text)
            guard let self else { return }
            supportMessageCheck = nil
            guard let secrets else {
                AppActions.showError(error: DisplayError(text: lang("$agent_error_generic")))
                return
            }
            let (hasSecretPhrase, hasPrivateKey) = secrets
            let confirmMedia: @MainActor () -> Void = { [weak self] in
                guard let self, !isSupportMediaWarningConfirmed,
                      pendingSupportAttachments.contains(where: { $0.kind == .image || $0.kind == .video }) else {
                    send()
                    return
                }
                presentSupportMessageWarning(
                    title: lang("$agent_support_media_warning_title"),
                    message: lang("$agent_support_media_warning"),
                    confirmTitle: lang("Send"),
                    onConfirm: {
                        isSupportMediaWarningConfirmed = true
                        send()
                    }
                )
            }
            let confirmPrivateKey: @MainActor () -> Void = { [weak self] in
                guard let self, hasPrivateKey else {
                    confirmMedia()
                    return
                }
                presentSupportMessageWarning(
                    title: lang("$agent_support_private_key_warning_title"),
                    message: lang("$agent_support_private_key_warning"),
                    confirmTitle: lang("$agent_support_send_anyway"),
                    isConfirmDestructive: true,
                    onConfirm: confirmMedia
                )
            }
            guard hasSecretPhrase else {
                confirmPrivateKey()
                return
            }
            presentSupportMessageWarning(
                title: lang("$agent_support_secret_phrase_warning_title"),
                message: lang("$agent_support_secret_phrase_warning"),
                confirmTitle: lang("$agent_support_send_anyway"),
                isConfirmDestructive: true,
                onConfirm: confirmPrivateKey
            )
        }
    }

    /// The first chat with support that shows on this install tells, after its last message, that support never asks
    /// for the recovery phrase or keys
    func placeSupportSafetyNoticeIfVisible(userDefaults: UserDefaults = .standard) {
        guard isNavigationTitleVisible, model.supportState.isActive, !model.hasSupportSafetyNotice,
              (model as? AgentV2Model)?.hasLoadedHistory == true,
              !userDefaults.bool(forKey: SUPPORT_SAFETY_NOTICE_SHOWN_KEY) else { return }
        userDefaults.set(true, forKey: SUPPORT_SAFETY_NOTICE_SHOWN_KEY)
        model.placeSupportSafetyNotice(text: lang("$agent_support_safety_notice"))
    }

    /// Whether the text holds a recovery phrase and a private key, as the SDK finds them; nil when it can't tell
    static func findSecrets(
        in text: String?,
        hasSecretPhrase: @escaping @Sendable (String) async throws -> Bool = {
            try await Api.getHasAgentV2SecretPhrase($0)
        },
        hasPrivateKey: @escaping @Sendable (String) async throws -> Bool = {
            try await Api.getHasAgentV2PrivateKey($0)
        }
    ) async -> (hasSecretPhrase: Bool, hasPrivateKey: Bool)? {
        guard let text = BaseAgentModel.normalizedText(from: text) else { return (false, false) }
        async let isSecretPhraseFound = hasSecretPhrase(text)
        async let isPrivateKeyFound = hasPrivateKey(text)
        do {
            return try await (isSecretPhraseFound, isPrivateKeyFound)
        } catch {
            return nil
        }
    }

    private func presentSupportMessageWarning(
        title: String,
        message: String,
        confirmTitle: String,
        isConfirmDestructive: Bool = false,
        onConfirm: @escaping @MainActor () -> Void
    ) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: lang("Cancel"), style: .cancel))
        let confirm = UIAlertAction(title: confirmTitle, style: isConfirmDestructive ? .destructive : .default) { _ in
            onConfirm()
        }
        alert.addAction(confirm)
        if !isConfirmDestructive {
            alert.preferredAction = confirm
        }
        present(alert, animated: true)
    }
}
