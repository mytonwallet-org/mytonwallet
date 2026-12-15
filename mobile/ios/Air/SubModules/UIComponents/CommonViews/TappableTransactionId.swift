
import ContextMenuKit
import SwiftUI
import UIKit
import WalletCore
import WalletContext

public struct TappableTransactionId: View {
    
    var chain: ApiChain
    var txId: String
    var isTraceId: Bool
    
    public init(chain: ApiChain, txId: String, isTraceId: Bool) {
        self.chain = chain
        self.txId = txId
        self.isTraceId = isTraceId
    }
    
    public var body: some View {
        
        let tx: Text = Text(
            formatStartEndAddress(txId)
        )
        HStack(alignment: .firstTextBaseline, spacing: 3) {
            tx
            Image.airBundle("ArrowUpDownSmall")
                .foregroundColor(Color.air.secondaryLabel)
                .opacity(0.8)
                .offset(y: 1)
                .accessibilityHidden(true)
        }
        .contextMenuSource {
            makeMenuConfiguration()
        }
        .foregroundStyle(Color.air.primaryLabel)
    }

    private func makeMenuConfiguration() -> ContextMenuConfiguration {
        ContextMenuConfiguration(
            rootPage: ContextMenuPage(items: [
                .action(
                    ContextMenuAction(
                        title: lang("Copy"),
                        icon: .airBundle("SendCopy"),
                        handler: {
                            UIPasteboard.general.string = txId
                            AppActions.showToast(icon: .animatedCopy, message: lang("Transaction ID Copied"))
                            Haptics.play(.lightTap)
                        }
                    )
                ),
                .action(
                    ContextMenuAction(
                        title: lang("Open in Explorer"),
                        icon: .airBundle("SendGlobe"),
                        handler: {
                            let url = ExplorerHelper.txUrl(chain: chain, txHash: txId, isTraceId: isTraceId)
                            AppActions.openInBrowser(url, traceId: isTraceId ? txId : nil)
                        }
                    )
                ),
            ]),
            backdrop: .none
        )
    }
}

    
public struct SwapProviderTransactionId: View {
    
    var id: String
    var trackingUrl: URL?
    var copyTitle: String
    var copiedMessage: String

    public init(
        id: String,
        trackingUrl: URL? = nil,
        copyTitle: String = lang("Copy Swap ID"),
        copiedMessage: String = lang("Swap ID Copied")
    ) {
        self.id = id
        self.trackingUrl = trackingUrl
        self.copyTitle = copyTitle
        self.copiedMessage = copiedMessage
    }
    
    public var body: some View {
        
        let tx: Text = Text(
            formatStartEndAddress(id)
        )
        HStack(alignment: .firstTextBaseline, spacing: 3) {
            tx
            Image.airBundle("ArrowUpDownSmall")
                .foregroundColor(Color.air.secondaryLabel)
                .opacity(0.8)
                .offset(y: 1)
                .accessibilityHidden(true)
        }
        .foregroundStyle(Color.air.primaryLabel)
        .contextMenuSource {
            makeMenuConfiguration()
        }
    }

    private func makeMenuConfiguration() -> ContextMenuConfiguration {
        var items: [ContextMenuItem] = [
            .action(
                ContextMenuAction(
                    title: copyTitle,
                    icon: .airBundle("SendCopy"),
                    handler: {
                        UIPasteboard.general.string = id
                        AppActions.showToast(icon: .animatedCopy, message: copiedMessage)
                        Haptics.play(.lightTap)
                    }
                )
            )
        ]

        if let trackingUrl {
            items.append(
                .action(
                    ContextMenuAction(
                        title: lang("Open in Explorer"),
                        icon: .airBundle("SendGlobe"),
                        handler: {
                            AppActions.openInBrowser(trackingUrl)
                        }
                    )
                )
            )
        }

        return ContextMenuConfiguration(
            rootPage: ContextMenuPage(items: items),
            backdrop: .none
        )
    }
}

public struct CopyableAddressText: View {

    var address: String
    var copyToastMessage: String

    public init(address: String, copyToastMessage: String) {
        self.address = address
        self.copyToastMessage = copyToastMessage
    }

    public var body: some View {
        let addressFont = WTypography.uiFont(.body, content: .technical)
        HStack(alignment: .firstTextBaseline, spacing: 3) {
            Text(formatAddressAttributed(
                address,
                startEnd: true,
                primaryFont: addressFont,
                secondaryFont: addressFont
            ))
            Image.airBundle("ArrowUpDownSmall")
                .foregroundColor(Color.air.secondaryLabel)
                .opacity(0.8)
                .offset(y: 1)
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .contentShape(.rect)
        .foregroundStyle(Color.air.primaryLabel)
        .contextMenuSource {
            makeMenuConfiguration()
        }
    }

    private func makeMenuConfiguration() -> ContextMenuConfiguration {
        ContextMenuConfiguration(
            rootPage: ContextMenuPage(items: [
                .action(
                    ContextMenuAction(
                        title: lang("Copy Address"),
                        icon: .airBundle("SendCopy"),
                        handler: {
                            UIPasteboard.general.string = address
                            AppActions.showToast(icon: .animatedCopy, message: copyToastMessage)
                            Haptics.play(.lightTap)
                        }
                    )
                ),
            ]),
            backdrop: .none
        )
    }
}
