import ProtectedAction
import SwiftUI
import UIComponents
import UIKit
import WalletContext
import WalletCore

@MainActor
func executeMintCard(_ submission: MintCardSubmission, on viewController: WViewController) async {
    let action = ProtectedAction.mintCard(submission: submission) { [weak viewController] submittedAt, priorOutcomeIds in
        Task { @MainActor in
            await ActivityStore.markCardMintSubmitted(
                accountId: submission.account.id,
                since: submittedAt,
                priorOutcomeIds: priorOutcomeIds
            )
            let showToast = {
                AppActions.showToast(
                    icon: .symbolImage("checkmark"),
                    message: lang("$mint_card_result").replacingOccurrences(of: "**", with: ""),
                    duration: 5
                )
            }
            Haptics.play(.success)
            if let viewController, viewController.presentingViewController != nil {
                viewController.dismiss(animated: true, completion: showToast)
            } else {
                showToast()
            }
        }
    }
    _ = await ProtectedActionExecutor.execute(action, on: viewController)
}

struct MintCardSubmission: Sendable {
    let account: MAccount
    let request: MintCardMintRequest
    /// Set when the fee is paid gaslessly, in the payment token or in Telegram stars
    var diesel: ApiFetchEstimateDieselResult? = nil
    var explainedFee: ExplainedTransferFee? = nil

    var cardName: String {
        MintCardTypeInfo.ordered.first(where: { $0.type == request.cardType })
            .map { lang($0.displayNameKey) }
            ?? request.cardType.rawValue.capitalized
    }

    func submit(enclaveToken: EnclaveToken?) async throws -> MintCardSubmissionResult {
        // Taken before sending, so that the minted card can never look older than the payment for it
        let submittedAt = Date.now
        // Before sending, so that a card or refund coming while the payment is sent is not taken for an earlier mint's
        let priorOutcomeIds = await ActivityStore.cardMintPriorOutcomeIds(accountId: account.id)
        let transfer = try await Api.submitTransfer(
            chain: .ton,
            options: transferOptions(enclaveToken: enclaveToken)
        )
        return MintCardSubmissionResult(transfer: transfer, submittedAt: submittedAt, priorOutcomeIds: priorOutcomeIds)
    }

    @MainActor
    func hardwareOperation() -> HardwareOperation<MintCardSubmissionResult> {
        .single {
            let result = try await submit(enclaveToken: nil)
            if let error = result.transfer.error {
                throw SdkError.apiReturnedError(error: error, context: result.transfer)
            }
            if result.mfaRequestHash != nil {
                throw DisplayError(text: lang("Unexpected error"))
            }
            return ActionSubmissionReceipt(
                payload: result,
                activityIds: result.protectedActionActivityIds
            )
        }
    }

    func transferOptions(enclaveToken: EnclaveToken?) -> ApiSubmitTransferOptions {
        ApiSubmitTransferOptions(
            accountId: account.id,
            toAddress: MINT_CARD_ADDRESS,
            amount: request.amount,
            payload: .comment(text: MINT_CARD_COMMENT, shouldEncrypt: false),
            stateInit: nil,
            tokenAddress: request.tokenAddress,
            realFee: explainedFee?.realFee?.nativeSum,
            isGasless: diesel != nil ? true : nil,
            dieselAmount: diesel?.tokenAmount,
            isGaslessWithStars: diesel.map { $0.status == .starsFee },
            gaslessTransaction: diesel?.transaction,
            enclaveToken: enclaveToken,
            fee: explainedFee?.fullFee?.nativeSum,
            noFeeCheck: diesel != nil ? true : nil,
            mintCardType: request.cardType
        )
    }
}

/// The mint transfer's result with the time it was sent, from which the minted card is looked for
struct MintCardSubmissionResult: MfaProtectedActionResult {
    let transfer: ApiSubmitTransferResult
    let submittedAt: Date
    /// The cards and refunds known before sending, which belong to earlier mints
    let priorOutcomeIds: Set<String>

    var mfaRequestHash: String? { transfer.mfaRequestHash }
    var protectedActionError: String? { transfer.protectedActionError }
    var protectedActionActivityIds: [String] { [transfer.activityId].compactMap { $0 } }

    func handleMfaConfirmation(accountId: String, request: ApiMfaRequest) async throws {
        try await transfer.handleMfaConfirmation(accountId: accountId, request: request)
    }
}

private extension ProtectedAction
where HeaderView == MintCardConfirmationView,
      Result == MintCardSubmissionResult {
    static func mintCard(submission: MintCardSubmission, onCommitted: @escaping @MainActor (Date, Set<String>) -> Void) -> Self {
        Self(
            account: submission.account,
            software: .single { enclaveToken in
                try await submission.submit(enclaveToken: enclaveToken)
            },
            hardware: {
                submission.hardwareOperation()
            },
            confirmation: .init(
                title: lang("Confirm Upgrading"),
                header: MintCardConfirmationView(submission: submission),
                prefersNavigationTitleWithCustomHeader: true
            ),
            completion: .handoff { receipt in
                onCommitted(receipt.payload?.submittedAt ?? .now, receipt.payload?.priorOutcomeIds ?? [])
            }
        )
    }
}

private struct MintCardConfirmationView: ConfirmationContent {
    let submission: MintCardSubmission

    var body: some View {
        ConfirmationHero {
            ConfirmationAssetIcons([.token(submission.request.token)])
        } title: {
            ConfirmationAmountTitle(TokenAmount(submission.request.amount, submission.request.token), preset: nil)
        } caption: {
            Text(submission.cardName)
                .textStyle(.body)
                .foregroundStyle(Color.air.secondaryLabel)
        }
    }

    var compactRepresentation: some View {
        CompactActionSummary {
            WUIIconViewToken(
                token: submission.request.token,
                isWalletView: false,
                showldShowChain: false,
                size: 20,
                chainSize: 0,
                chainBorderWidth: 0,
                chainHorizontalOffset: 0,
                chainVerticalOffset: 0
            )
        } label: {
            Text(submission.cardName)
                .textStyle(.bodyEmphasized)
        }
    }
}
