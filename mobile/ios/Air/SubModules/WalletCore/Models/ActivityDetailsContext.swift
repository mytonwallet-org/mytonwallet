import Foundation
import WalletContext

public enum ActivityDetailsContext: Equatable {
    case normal
    case external
    case sendConfirmation
    case swapConfirmation
    case onchainSwapConfirmation
    case stakeConfirmation
    case unstakeConfirmation
    case unstakeRequestConfirmation(estimatedPayoutAt: Date?)
    /// An unstake request opened from the toast after it, as from its row, with the payout time only its flow knows
    case unstakeRequest(estimatedPayoutAt: Date)

    /// The context of the details a toast opens once the flow that confirmed the action has closed
    public var afterFlow: Self {
        if case .unstakeRequestConfirmation(let estimatedPayoutAt?) = self { return .unstakeRequest(estimatedPayoutAt: estimatedPayoutAt) }
        return .normal
    }

    public var isTransactionConfirmation: Bool {
        switch self {
        case .normal, .external, .unstakeRequest: false
        case .sendConfirmation, .swapConfirmation, .onchainSwapConfirmation, .stakeConfirmation, .unstakeConfirmation, .unstakeRequestConfirmation: true
        }
    }
    
    public var displayTitle: String? {
        switch self {
        case .normal, .external, .unstakeRequest: nil
        case .sendConfirmation: lang("Sent")
        case .swapConfirmation: lang("Swap Placed")
        case .onchainSwapConfirmation: lang("Swapped")
        case .stakeConfirmation: lang("Staked")
        case .unstakeConfirmation: lang("Unstaked")
        case .unstakeRequestConfirmation: lang("Unstake Requested")
        }
    }
}
