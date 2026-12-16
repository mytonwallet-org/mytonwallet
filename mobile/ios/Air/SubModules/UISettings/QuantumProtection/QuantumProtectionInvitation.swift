import UIComponents
import WalletContext
import WalletCore

private let INVITATION_MIN_BALANCE = BigInt(10_000_000)
let QUANTUM_PROTECTION_BANNER_ID = "quantum-protection"

extension AccountContext {
    /// The invitation is for a wallet that can pay for the record, has not published one and has not closed the banner
    @MainActor var mayInviteToQuantumProtection: Bool {
        guard reserveKeyStatus == .notPrepared else { return false }
        guard !settings.dismissedHomeBannerIds.contains(QUANTUM_PROTECTION_BANNER_ID) else { return false }
        guard (balances[TONCOIN_TOKEN_ID] ?? 0) >= INVITATION_MIN_BALANCE else { return false }
        return account.supportsReserveKeys
    }

    /// Either SDK answer can take the invitation away, so it waits for both
    @MainActor public var shouldInviteToQuantumProtection: Bool {
        mayInviteToQuantumProtection && isKnownWithoutReserveKeyRecord
    }

    @MainActor public var quantumProtectionInvitation: ApiPromotion? {
        guard shouldInviteToQuantumProtection else { return nil }
        return ApiPromotion(
            id: QUANTUM_PROTECTION_BANNER_ID,
            infoBanner: .init(
                title: lang("$qp_banner_title"),
                description: lang("$qp_banner_text"),
                actionButton: .init(title: lang("Prepare Wallet"), onClickAction: .quantumProtection)
            )
        )
    }
}
