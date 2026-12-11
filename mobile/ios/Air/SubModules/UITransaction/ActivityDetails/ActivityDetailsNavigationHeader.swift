import SwiftUI
import UIKit
import UIComponents
import WalletContext
import WalletCore
import Kingfisher
import Dependencies
import Perception

struct ActivityDetailsNavigationHeader: View {
    
    var viewModel: ActivityDetailsViewModel
    
    var body: some View {
        WithPerceptionTracking {
            switch viewModel.context {
            case .normal, .external, .unstakeRequest:
                NavigationHeader {
                    HStack(spacing: 4) {
                        if viewModel.isScam {
                            Image.airBundle("ScamBadge")
                        }
                        Text(viewModel.activity.displayTitleResolved)
                            .accessibilityIdentifier("transaction_title")
                        ActivityStatusBadge(status: status)
                    }
                } subtitle: {
                    if case .unstakeRequest(let estimatedPayoutAt) = viewModel.context, let payout = payoutSubtitle(estimatedPayoutAt) {
                        payout
                    } else {
                        Text(confirmationSubtitle ?? viewModel.activity.timestamp.dateTimeString)
                            .textStyle(.footnote, content: .technical)
                    }
                }

            case .sendConfirmation, .swapConfirmation, .onchainSwapConfirmation, .stakeConfirmation, .unstakeConfirmation, .unstakeRequestConfirmation:
                NavigationHeader {
                    if let title = viewModel.context.displayTitle {
                        Text(title)
                            .accessibilityIdentifier("transaction_title")
                    }
                } subtitle: {
                    if case .unstakeRequestConfirmation(let estimatedPayoutAt?) = viewModel.context {
                        payoutSubtitle(estimatedPayoutAt)
                    }
                }
            }
        }
    }
    
    /// When the unstake requested pays out, while the request may still do so
    private func payoutSubtitle(_ estimatedPayoutAt: Date) -> Text? {
        guard let transaction = viewModel.activity.transaction,
              transaction.type == .unstakeRequest, transaction.status != .failed else { return nil }
        let time = estimatedPayoutAt.formatted(.localizedDateTime.month(.abbreviated).day().hour().minute())
        return Text("\(lang("Estimated Time")) · \(time)")
            .textStyle(.footnote, content: .technical)
    }

    var confirmationSubtitle: String? {
        guard case .transaction(let tx) = viewModel.activity,
              tx.isPendingUtxo,
              let confirmations = tx.confirmations,
              let maxConfirmations = tx.maxConfirmations,
              maxConfirmations > 0,
              confirmations < maxConfirmations else {
            return nil
        }

        return L10n.utxoConfirmations(
            count: localizedIntegerString(max(0, confirmations)),
            max: maxConfirmations
        )
    }

    var status: ActivityDisplayStatus? {
        switch viewModel.activity {
        case .transaction(let tx):
            if tx.status == .failed {
                return .failed
            }
        case .swap(let swap):
            switch swap.displayStatus(accountChains: viewModel.accountContext.account.supportedChains, at: viewModel.currentDate) {
            case .hold:
                return .hold
            case .expired:
                return .expired
            case .refunded:
                return .refunded
            case .failed:
                return .failed
            case .waitingForPayment:
                return .waitingForPayment
            case .pending:
                return .inProgress
            case .completed:
                return nil
            }
        case .perps:
            break
        }
        return nil
    }
}
