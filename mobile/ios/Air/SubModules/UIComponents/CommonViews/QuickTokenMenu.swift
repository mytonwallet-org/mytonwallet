import ContextMenuKit
import SwiftUI
import UIKit
import WalletContext
import WalletCore

private let QUICK_TOKEN_MENU_WIDTH: CGFloat = 280
private let QUICK_TOKEN_MENU_TOKEN_COUNT = 5
/// Most popular first; the menu takes the first `QUICK_TOKEN_MENU_TOKEN_COUNT` that the screen accepts
private let QUICK_TOKEN_MENU_TOKENS: [QuickTokenMenuEntry] = [
    .native(.ton),
    .usdt(.ton),
    .native(.bitcoin),
    .native(.ethereum),
    .native(.solana),
    .native(.tron),
    .usdt(.tron),
    .usdc(.ethereum),
    .native(.bnb),
    .native(.dogecoin),
]
/// The chain badge on a token's icon in the menu's rows, as the app's other menus draw it
let QUICK_TOKEN_MENU_CHAIN_SIZE: CGFloat = 13
let QUICK_TOKEN_MENU_CHAIN_BORDER_WIDTH: CGFloat = 1
let QUICK_TOKEN_MENU_CHAIN_OFFSET = CGPoint(x: 2, y: 1)

/// Popular tokens that a held token picker button offers in place, without opening the full picker
public struct QuickTokenMenu {
    let tokens: [ApiToken]
    let selectedTokenId: String?
    let balances: [String: BigInt]
    let onSelect: (ApiToken) -> Void
    let onShowAll: () -> Void

    /// Keeps the popular tokens on the chains `isChainAllowed` accepts, as deployed on `network`
    public init(
        network: ApiNetwork,
        selectedTokenId: String?,
        balances: [String: BigInt],
        isChainAllowed: (ApiChain) -> Bool,
        onSelect: @escaping (ApiToken) -> Void,
        onShowAll: @escaping () -> Void
    ) {
        self.tokens = Array(
            QUICK_TOKEN_MENU_TOKENS
                .filter { isChainAllowed($0.chain) }
                .compactMap { $0.getTokenId(on: network).flatMap { TokenStore.tokens[$0] } }
                .prefix(QUICK_TOKEN_MENU_TOKEN_COUNT)
        )
        self.selectedTokenId = selectedTokenId
        self.balances = balances
        self.onSelect = onSelect
        self.onShowAll = onShowAll
    }

    @MainActor
    func makeConfiguration() -> ContextMenuConfiguration? {
        guard !tokens.isEmpty else { return nil }
        // The menu's own metrics, so the token rows line up with "All Tokens" and with the rows of the app's other menus
        let style = ContextMenuStyle(
            minWidth: QUICK_TOKEN_MENU_WIDTH,
            maxWidth: QUICK_TOKEN_MENU_WIDTH,
            maximumHeightRatio: 1.0,
            // Moves up rather than scrolls when the button sits low on the screen
            verticalPlacementBehavior: .screenBalanced,
            sourceSpacing: -44,
            glassTint: .strong,
            horizontalAlignment: .trailing
        )
        // A row picks its token before the menu folds back, so the button it folds into already shows it
        let dismissal = QuickTokenMenuDismissal()
        var items: [ContextMenuItem] = tokens.map { token in
            .custom(.swiftUI(
                id: "quick_token_\(token.tokenId)",
                preferredWidth: QUICK_TOKEN_MENU_WIDTH,
                sizing: .automatic(),
                interaction: .selectable(dismissesMenu: false, handler: {
                    // Picking the chosen token again would reset what the screen derived from it, such as Use All
                    if token.tokenId != selectedTokenId {
                        onSelect(token)
                    }
                    // One turn of the run loop lets the button lay out the new token first
                    DispatchQueue.main.async {
                        dismissal.dismiss?()
                    }
                })
            ) { context in
                dismissal.dismiss = { context.dismiss() }
                return QuickTokenMenuRow(
                    style: style,
                    token: token,
                    balance: balances[token.tokenId] ?? 0,
                    isSelected: token.tokenId == selectedTokenId
                )
            })
        }
        items.append(.separator)
        items.append(.action(ContextMenuAction(
            id: "quick_token_all",
            title: lang("All Tokens"),
            icon: .system("magnifyingglass"),
            handler: onShowAll
        )))
        // The panel covers the button and springs out of it, and folds back into the button where it stands, so the
        // chosen token appears in place
        return ContextMenuConfiguration(
            rootPage: ContextMenuPage(items: items),
            backdrop: .none,
            style: style
        )
    }
}

/// A popular token by its role on its chain, so it resolves to the deployment on the account's network
private enum QuickTokenMenuEntry {
    case native(ApiChain)
    case usdt(ApiChain)
    case usdc(ApiChain)

    var chain: ApiChain {
        switch self {
        case .native(let chain), .usdt(let chain), .usdc(let chain):
            chain
        }
    }

    /// Nil when the token has no deployment on `network`
    func getTokenId(on network: ApiNetwork) -> String? {
        switch self {
        case .native(let chain):
            chain.nativeToken.tokenId
        case .usdt(let chain):
            chain.usdtTokenId[network]?.nilIfEmpty
        case .usdc(let chain):
            chain.usdcTokenId[network]?.nilIfEmpty
        }
    }
}

@MainActor
private final class QuickTokenMenuDismissal {
    var dismiss: (() -> Void)?
}

/// Lays out like the menu's own rows with a title and a subtitle
private struct QuickTokenMenuRow: View {
    let style: ContextMenuStyle
    let token: ApiToken
    let balance: BigInt
    let isSelected: Bool

    var body: some View {
        HStack(spacing: style.iconSpacing) {
            WUIIconViewToken(
                token: token,
                isWalletView: false,
                showldShowChain: true,
                size: style.standardIconWidth,
                chainSize: QUICK_TOKEN_MENU_CHAIN_SIZE,
                chainBorderWidth: QUICK_TOKEN_MENU_CHAIN_BORDER_WIDTH,
                chainHorizontalOffset: QUICK_TOKEN_MENU_CHAIN_OFFSET.x,
                chainVerticalOffset: QUICK_TOKEN_MENU_CHAIN_OFFSET.y
            )
            .frame(width: style.standardIconWidth, height: style.standardIconWidth)
            .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 1) {
                Text(token.name)
                    .textStyle(.body)
                    .foregroundStyle(Color.air.primaryLabel)
                    .lineLimit(1)
                Text(TokenAmount(balance, token).formatted(.defaultAdaptive, roundHalfUp: false))
                    .textStyle(.supporting)
                    .foregroundStyle(Color.air.secondaryLabel)
                    .lineLimit(1)
                    .sensitiveDataInPlace(cols: 8, rows: 2, cellSize: 6, theme: .adaptive, cornerRadius: 4)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            if isSelected {
                Image(systemName: "checkmark")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Color.air.primaryLabel)
                    .accessibilityHidden(true)
            }
        }
        .padding(.leading, style.iconSideInset)
        .padding(.trailing, style.rowSideInset)
        .padding(.vertical, style.rowVerticalInset)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}
