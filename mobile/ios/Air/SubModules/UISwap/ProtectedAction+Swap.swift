import ProtectedAction
import UIKit
import WalletContext
import WalletCore

extension ProtectedAction where HeaderView == SwapConfirmHeaderView, Result == SwapExecutionResult {

    static func swap(
        model: SwapModel,
        presentCrosschainResult: Bool,
        payoutAddress: String?,
        onSubmitted: @escaping @MainActor () -> Void
    ) -> Self? {
        guard let snapshot = model.makeConfirmationSnapshot(payoutAddress: payoutAddress) else {
            return nil
        }
        let isBatchTx = SwapBatchTxPolicy.isBatchTx(
            estimate: snapshot.estimateState.dexEstimate,
            sellingToken: snapshot.confirmation.selling.token
        )
        let context: ActivityDetailsContext = snapshot.swapType.route == .dex
            ? .onchainSwapConfirmation
            : .swapConfirmation
        let completion: Completion<SwapExecutionResult>
        if presentCrosschainResult {
            completion = .replace { receipt in
                Self.makeCrosschainResultReplacement(receipt: receipt)
            }
        } else {
            completion = .activity(
                ActivityCompletion(
                    sources: [.local, .pendingOrConfirmed],
                    context: context,
                    matches: { activity, receipt in
                        SwapExecutionResult.matches(activity: activity, receipt: receipt)
                    }
                )
            )
        }
        return Self(
            account: snapshot.account.account,
            software: .single { [weak model] enclaveToken in
                guard let model else { throw CancellationError() }
                return try await model.performSwap(snapshot: snapshot, enclaveToken: enclaveToken)
            },
            hardware: nil,
            confirmation: .init(
                title: lang("Confirm Swap"),
                header: SwapConfirmHeaderView(
                    fromAmount: snapshot.confirmation.selling,
                    toAmount: snapshot.confirmation.buying,
                    batchNotice: isBatchTx ? lang("$swap_batch_tx_duration_hint") : nil
                ),
                // The duration notice stays on this screen. Biometrics still run here.
                requiresFreshAuthentication: isBatchTx,
                prefersNavigationTitleWithCustomHeader: false,
                successToast: SuccessToast(colors: UIColor.air.blueGradient, title: context.displayTitle)
            ),
            completion: completion,
            onSubmitted: onSubmitted
        )
    }

    private static func makeCrosschainResultReplacement(
        receipt: ActionSubmissionReceipt<SwapExecutionResult>
    ) -> Replacement? {
        guard let swap = receipt.payload?.activity?.swap else { return nil }
        let crosschainSwapVC = CrosschainToWalletVC(swap: swap, accountId: nil)
        return Replacement(viewController: crosschainSwapVC)
    }
}

extension SwapExecutionResult {
    static func matches(
        activity candidate: ApiActivity,
        receipt: ActionSubmissionReceipt<Self>
    ) -> Bool {
        guard candidate.swap != nil else { return false }
        return receipt.correlates(with: candidate)
            || receipt.payload?.matches(activity: candidate) == true
    }

    func matches(activity candidate: ApiActivity) -> Bool {
        guard candidate.swap != nil else { return false }
        if let activity {
            return candidate.id == activity.id
        }
        if let swapId {
            return candidate.parsedTxId.hash == swapId
        }
        return false
    }
}
