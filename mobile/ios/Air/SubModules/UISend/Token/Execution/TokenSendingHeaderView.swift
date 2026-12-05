import ProtectedAction
import SwiftUI
import UIComponents
import WalletContext
import WalletCore

struct TokenSendingHeaderView: ConfirmationContent {
    let confirmed: ConfirmedTokenSend

    var body: some View {
        ConfirmationHero {
            ConfirmationAssetIcons([.token(confirmed.token)])
        } title: {
            ConfirmationAmountTitle(TokenAmount(-confirmed.amount, confirmed.token), shouldShowMinus: true)
                .heroSensitiveData()
        } caption: {
            TappableAddressLine(
                title: lang("Send to"),
                account: AccountContext(source: .accountId(confirmed.account.id)),
                model: confirmed.addressViewModel
            )
        }
    }

    var compactRepresentation: some View {
        CompactActionSummary {
            WUIIconViewToken(
                token: confirmed.token,
                isWalletView: false,
                showldShowChain: false,
                size: 20,
                chainSize: 0,
                chainBorderWidth: 0,
                chainHorizontalOffset: 0,
                chainVerticalOffset: 0
            )
        } label: {
            makeDestinationLabel(.body, emphasized: .bodyEmphasized)
        }
    }

    var toastRepresentation: some View {
        SuccessToastSummary(makeDestinationLabel(.successToast, emphasized: .successToast)) {
            SuccessToastAssets([.token(confirmed.token)])
        }
    }

    private func makeDestinationLabel(_ regular: WTextStyle, emphasized: WTextStyle) -> Text {
        let subject = TokenAmount(
            confirmed.amount,
            confirmed.token
        ).formatted(.defaultAdaptive, roundHalfUp: false)
        let destination = confirmed.addressViewModel.name
            ?? confirmed.addressViewModel.address.map {
                formatStartEndAddress($0)
            }
            ?? ""
        return Text(subject)
            .textStyle(emphasized, content: .technical)
            + Text(" \(lang("to")) ")
                .textStyle(regular)
            + Text(destination)
                .textStyle(emphasized, content: .technical)
    }
}
