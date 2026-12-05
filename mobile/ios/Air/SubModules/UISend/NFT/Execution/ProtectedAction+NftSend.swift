import ProtectedAction
import UIKit
import WalletContext

extension ProtectedAction
where HeaderView == NftSendingHeaderView,
      Result == SendSubmissionResult {
    static func nftSend(
        confirmed: ConfirmedNftSend
    ) -> Self {
        Self(
            account: confirmed.account,
            software: .custom { enclaveToken in
                await confirmed.submit(enclaveToken: enclaveToken)
            },
            hardware: {
                try await confirmed.makeLedgerOperation()
            },
            confirmation: .init(
                title: confirmed.protectedActionTitle,
                header: NftSendingHeaderView(
                    confirmed: confirmed
                ),
                prefersNavigationTitleWithCustomHeader: true,
                // As an NFT sent or burned in Activity
                successToast: SuccessToast(colors: confirmed.mode == .burn ? UIColor.air.redGradient : UIColor.air.blueGradient,
                                           title: confirmed.mode == .burn ? lang("Burned") : lang("Sent"))
            ),
            completion: .replace { _ in
                makeSuccessReplacement(confirmed: confirmed)
            }
        )
    }

    private static func makeSuccessReplacement(
        confirmed: ConfirmedNftSend
    ) -> Replacement {
        let viewController = NftSendSuccessViewController(
            confirmed: confirmed
        )
        viewController.navigationItem.hidesBackButton = true
        return Replacement(viewController: viewController) { [weak viewController] in
            viewController?.animateToCollapsed()
        }
    }
}
