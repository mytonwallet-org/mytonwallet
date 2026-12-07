import Perception
import ProtectedAction
import SwiftUI
import UIComponents
import WalletContext
import WalletCore

struct DappConfirmationHeaderView: ConfirmationContent {
    enum Action {
        case connect
        case signData
        case send(ApiUpdate.DappSendTransactions)
    }

    enum Asset {
        case token(TokenAmount)
        case nft(ApiNftTransferPayload)
    }

    let dapp: ApiDapp
    let action: Action

    var body: some View {
        WithPerceptionTracking {
            if let swapPayload {
                VStack(spacing: 16) {
                    SwapOverviewView(
                        fromAmount: TokenAmount(swapPayload.amount, TokenStore.getNativeToken(chain: .ton)),
                        toAmount: swapPayload.minimumReceived,
                        hideToAmount: true
                    )
                    destination
                }
                .frame(maxWidth: .infinity)
                .frame(minHeight: 172)
                .padding(16)
                .multilineTextAlignment(.center)
            } else {
                ConfirmationHero {
                    if case .connect = action {
                        DappIcon(iconUrl: dapp.iconUrl)
                            .frame(width: 80, height: 80)
                            .clipShape(.rect(cornerRadius: 16))
                            .accessibilityHidden(true)
                    } else if !assets.isEmpty {
                        ConfirmationAssetIcons(confirmationAssets)
                    }
                } title: {
                    summary
                } caption: {
                    destination
                }
            }
        }
    }

    var compactRepresentation: some View {
        WithPerceptionTracking {
            CompactActionSummary {
                DappIcon(iconUrl: dapp.iconUrl)
                    .clipShape(.rect(cornerRadius: 5))
            } label: {
                Text(compactSummary)
                    .textStyle(.bodyEmphasized)
                    + Text(" · ")
                    + Text(dapp.name).textStyle(.bodyEmphasized)
            }
        }
    }

    /// The assets a transfer moves, or the dapp's icon for anything else
    var toastRepresentation: some View {
        WithPerceptionTracking {
            SuccessToastSummary(
                Text(compactSummary).textStyle(.successToast)
                + Text(" · ")
                + Text(dapp.name).textStyle(.successToast)
            ) {
                if assets.isEmpty {
                    DappIcon(iconUrl: dapp.iconUrl)
                        .frame(width: 26, height: 26)
                        .clipShape(.rect(cornerRadius: 8, style: .continuous))
                } else {
                    SuccessToastAssets(confirmationAssets)
                }
            }
        }
    }

    var assets: [Asset] {
        guard case .send(let request) = action, request.shouldHideTransfers != true else { return [] }
        guard !request.transactions.contains(where: { $0.isDangerous }) else { return [] }
        return request.transactions.map { transaction in
            if let payload = transaction.nftTransferPayload {
                return .nft(payload)
            }
            return .token(TokenAmount(transaction.effectiveAmount, transaction.getToken(chain: request.operationChain)))
        }
    }

    var swapPayload: ApiDedustNativeSwapPayload? {
        guard case .send(let request) = action,
              request.shouldHideTransfers != true, request.transactions.count == 1,
              !request.combinedInfo.isDangerous, !request.combinedInfo.isScam,
              case .dedustNativeSwap(let payload) = request.transactions[0].payload else { return nil }
        return payload
    }

    /// The assets as the confirmation and its toast draw them
    private var confirmationAssets: [ConfirmationAsset] {
        assets.map { asset -> ConfirmationAsset in
            switch asset {
            case .token(let amount): return .token(amount.token)
            case .nft(let payload): return .nft(payload.nft)
            }
        }
    }

    @ViewBuilder
    private var summary: some View {
        if case .connect = action {
            ConfirmationTitle(dapp.name)
        } else if assets.count == 1, let asset = assets.first {
            switch asset {
            case .token(let amount):
                ConfirmationAmountTitle(TokenAmount(-abs(amount.amount), amount.token), shouldShowMinus: true)
            case .nft(let payload):
                ConfirmationTitle(nftName: nftName(payload))
            }
        } else {
            ConfirmationTitle(summaryTitle, emphasized: assets.isEmpty ? nil : String(assets.count))
        }
    }

    private var summaryTitle: String {
        switch action {
        case .connect: lang("Connect")
        case .signData: lang("Sign Data")
        case .send:
            if swapPayload != nil {
                lang("Swap")
            } else {
                assets.isEmpty ? lang("Unknown Transfer") : L10n.manyTransactions(count: assets.count)
            }
        }
    }

    var compactSummary: String {
        if let swapPayload {
            let from = TokenAmount(swapPayload.amount, TokenStore.getNativeToken(chain: .ton)).formatted(.defaultAdaptive, roundHalfUp: false)
            return "\(lang("Swap")) · \(from)"
        }
        if assets.count == 1, let asset = assets.first {
            switch asset {
            case .token(let amount): return amount.formatted(.defaultAdaptive, roundHalfUp: false)
            case .nft(let payload): return nftName(payload)
            }
        }
        return summaryTitle
    }

    private func nftName(_ payload: ApiNftTransferPayload) -> String {
        payload.nft?.name?.nilIfEmpty ?? payload.nftName?.nilIfEmpty ?? lang("NFT")
    }

    @ViewBuilder
    private var destination: some View {
        if case .connect = action {
            Text(lang("Connect"))
                .foregroundStyle(Color.air.secondaryLabel)
                .textStyle(.body)
                .frame(minHeight: 22)
        } else {
            dappDestination
        }
    }

    private var dappDestination: some View {
        HStack(spacing: 6) {
            if let prefix = destinationPrefix {
                Text(prefix)
                    .fixedSize()
            }
            HStack(spacing: 4) {
                DappIcon(iconUrl: dapp.iconUrl)
                    .frame(width: 18, height: 18)
                    .clipShape(.rect(cornerRadius: 6))
                    .accessibilityHidden(true)
                Text(dapp.name)
                    .foregroundStyle(Color.air.secondaryLabel)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
        }
        .textStyle(.body)
        .frame(minHeight: 22)
    }

    private var destinationPrefix: String? {
        switch action {
        case .connect: nil
        case .signData: lang("$dapp_sign_data_for_prefix")
        case .send(let request):
            if swapPayload != nil {
                "\(lang("Swap")) ·"
            } else {
                request.transactions.count <= 1 ? nil : lang("to")
            }
        }
    }
}
