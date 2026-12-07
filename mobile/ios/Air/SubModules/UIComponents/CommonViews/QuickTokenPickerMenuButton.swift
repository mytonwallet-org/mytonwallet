import Dependencies
import SwiftUI
import UIKit
import WalletContext
import WalletCore

/// The token picker button with its `QuickTokenMenu` as a native menu: a tap opens the full picker, and a hold opens
/// the menu, where sliding to a token picks it
@available(iOS 26, *)
struct QuickTokenPickerMenuButton<Label: View>: View {
    let label: Label
    let menu: QuickTokenMenu
    let onTap: (() -> Void)?

    @Dependency(\.sensitiveData.isHidden) private var isSensitiveDataHidden
    /// Redraws the menu once the token icons it lacks have loaded
    @State private var loadedIconCount = 0

    var body: some View {
        let _ = loadedIconCount
        Menu {
            Section {
                // Toggles, so the system checks the chosen token and highlights its row as the menu opens
                ForEach(menu.tokens, id: \.tokenId) { token in
                    // A menu row takes its title, subtitle and picture as siblings, not as a label
                    Toggle(isOn: makeSelectionBinding(for: token)) {
                        Text(token.name)
                        Text(isSensitiveDataHidden ? "***" : TokenAmount(menu.balances[token.tokenId] ?? 0, token)
                            .formatted(.defaultAdaptive, roundHalfUp: false))
                        Image(uiImage: QuickTokenMenuIcon.getIcon(for: token))
                    }
                }
            }
            Section {
                Button(lang("All Tokens"), systemImage: "magnifyingglass", action: menu.onShowAll)
            }
        } label: {
            label
        } primaryAction: {
            onTap?()
        }
        .buttonStyle(.plain)
        .task(id: menu.tokens.map(\.tokenId)) {
            loadedIconCount = await QuickTokenMenuIcon.load(menu.tokens)
        }
    }

    /// On for the chosen token; turning another one on picks it, and turning the chosen one off does nothing
    private func makeSelectionBinding(for token: ApiToken) -> Binding<Bool> {
        Binding(
            get: { menu.selectedTokenId == token.tokenId },
            set: { isOn in
                guard isOn, menu.selectedTokenId != token.tokenId else { return }
                menu.onSelect(token)
            }
        )
    }
}

/// A token's icon for a menu row, as `WUIIconViewToken` draws it in the app's own menus: the token's circle with its
/// chain's badge cut into the corner. Every icon shares one canvas, badge or not, so the circles line up row to row.
@MainActor
private enum QuickTokenMenuIcon {
    static let size: CGFloat = 28

    /// Shared by every menu, so a menu opened later shows the icons an earlier one loaded
    private static var icons: [String: UIImage] = [:]
    private static let canvas = CGRect(
        x: 0,
        y: 0,
        width: size + QUICK_TOKEN_MENU_CHAIN_OFFSET.x,
        height: size + QUICK_TOKEN_MENU_CHAIN_OFFSET.y
    )

    static func getIcon(for token: ApiToken) -> UIImage {
        icons[token.tokenId] ?? placeholder
    }

    /// Loads the icons not loaded yet and returns how many of `tokens` have one
    static func load(_ tokens: [ApiToken]) async -> Int {
        for token in tokens where icons[token.tokenId] == nil {
            guard let image = await IconView.loadTokenImage(token) else { continue }
            icons[token.tokenId] = draw(image, chain: token.isNative ? nil : token.chain)
        }
        return tokens.filter { icons[$0.tokenId] != nil }.count
    }

    /// Holds the icon's place while it loads, so the titles do not shift when it appears
    private static let placeholder: UIImage = UIGraphicsImageRenderer(bounds: canvas).image { _ in
        UIColor.tertiarySystemFill.setFill()
        UIBezierPath(ovalIn: CGRect(x: 0, y: 0, width: size, height: size)).fill()
    }.withRenderingMode(.alwaysOriginal)

    private static func draw(_ image: UIImage, chain: ApiChain?) -> UIImage {
        let bounds = CGRect(x: 0, y: 0, width: size, height: size)
        let badge = CGRect(
            x: size - QUICK_TOKEN_MENU_CHAIN_SIZE + QUICK_TOKEN_MENU_CHAIN_OFFSET.x,
            y: size - QUICK_TOKEN_MENU_CHAIN_SIZE + QUICK_TOKEN_MENU_CHAIN_OFFSET.y,
            width: QUICK_TOKEN_MENU_CHAIN_SIZE,
            height: QUICK_TOKEN_MENU_CHAIN_SIZE
        )
        let renderer = UIGraphicsImageRenderer(bounds: canvas)
        let icon = renderer.image { context in
            UIBezierPath(ovalIn: bounds).addClip()
            image.draw(in: bounds)
            context.cgContext.resetClip()
            guard let chain else { return }
            context.cgContext.setBlendMode(.clear)
            let border = QUICK_TOKEN_MENU_CHAIN_BORDER_WIDTH
            UIBezierPath(ovalIn: badge.insetBy(dx: -border, dy: -border)).fill()
            context.cgContext.setBlendMode(.normal)
            chain.image.draw(in: badge)
        }
        return icon.withRenderingMode(.alwaysOriginal)
    }
}
