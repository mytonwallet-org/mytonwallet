import ProtectedAction
import SwiftUI
import UIComponents
import WalletContext
import WalletCore

struct NftSendingHeaderView: ConfirmationContent {
    let confirmed: ConfirmedNftSend

    var body: some View {
        ConfirmationHero {
            ConfirmationAssetIcons(confirmed.nfts.map { ConfirmationAsset.nft($0) })
        } title: {
            if confirmed.nfts.count == 1 {
                ConfirmationTitle(nftName: subject)
            } else {
                ConfirmationTitle(subject, emphasized: String(confirmed.nfts.count))
            }
        } caption: {
            if confirmed.mode == .send {
                TappableAddressLine(
                    title: lang("Send to"),
                    account: AccountContext(source: .accountId(confirmed.account.id)),
                    model: confirmed.addressViewModel
                )
            }
        }
    }

    @ViewBuilder
    var compactRepresentation: some View {
        let label = makeCompactLabel(.body, emphasized: .bodyEmphasized)
        if confirmed.nfts.count > 1 {
            CompactActionSummary {
                label
            }
        } else {
            CompactActionSummary {
                if let nft = confirmed.nfts.first {
                    NftImage(nft: nft, animateIfPossible: false)
                        .clipShape(.rect(cornerRadius: 5))
                }
            } label: {
                label
            }
        }
    }

    /// What was sent and where, or what was burned
    var toastRepresentation: some View {
        SuccessToastSummary(confirmed.mode == .burn
            ? Text(subject).textStyle(.successToast, content: .technical)
            : makeCompactLabel(.successToast, emphasized: .successToast)) {
            SuccessToastAssets(confirmed.nfts.map { ConfirmationAsset.nft($0) })
        }
    }

    private var subject: String {
        guard confirmed.nfts.count == 1 else { return L10n.amountNfts(amount: confirmed.nfts.count) }
        return confirmed.nfts[0].name?.nilIfEmpty ?? L10n.amountNfts(amount: 1)
    }

    private func makeCompactLabel(_ regular: WTextStyle, emphasized: WTextStyle) -> Text {
        if confirmed.mode == .burn {
            return Text(lang("Burn") + " ")
                .textStyle(regular)
                + Text(subject)
                    .textStyle(emphasized, content: .technical)
        }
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
