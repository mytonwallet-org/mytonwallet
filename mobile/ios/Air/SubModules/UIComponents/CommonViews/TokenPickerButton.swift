//
//  WButton.swift
//  UIComponents
//
//  Created by Sina on 3/30/23.
//

import ContextMenuKit
import SwiftUI
import WalletContext
import WalletCore


public struct TokenPickerButton: View {

    public enum Style {
        case regular
        case large
    }

    public var style: Style
    public var token: ApiToken?
    public var inBaseCurrency: Bool
    public var onTap: (() -> ())?
    /// Opens in place on a hold
    public var quickTokenMenu: QuickTokenMenu?
    
    public init(
        token: ApiToken?,
        inBaseCurrency: Bool,
        style: Style = .regular,
        quickTokenMenu: QuickTokenMenu? = nil,
        onTap: (() -> Void)?
    ) {
        self.style = style
        self.token = token
        self.inBaseCurrency = inBaseCurrency
        self.quickTokenMenu = quickTokenMenu
        self.onTap = onTap
    }
    
    public var body: some View {
        Group {
            if #available(iOS 26, *), IOS_26_MODE_ENABLED, let quickTokenMenu {
                QuickTokenPickerMenuButton(
                    label: makeQuickMenuLabel(quickTokenMenu),
                    menu: quickTokenMenu,
                    onTap: onTap
                )
            } else if let quickTokenMenu {
                // The menu's source takes the tap too, so the hold that opens the menu doesn't end as a tap
                makeLabel(for: token)
                    .contentShape(.capsule)
                    .contextMenuSource(
                        triggers: .longPress,
                        presentationMode: .overlay,
                        primaryAction: { onTap?() }
                    ) {
                        quickTokenMenu.makeConfiguration()
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isButton)
                    .accessibilityAction { onTap?() }
            } else {
                Button(action: { onTap?() }) {
                    makeLabel(for: token)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.trailing, onTap == nil ? 2 : 0)
        .animation(.snappy, value: inBaseCurrency)
        .animation(.snappy, value: token)
    }

    /// As wide as the widest token the menu offers, with the capsule on its trailing side. After a pick, until about a
    /// second after the menu folds back, the system shows the button clipped to the width it had as the menu opened; a
    /// button that keeps its width shows the new token's capsule in full.
    private func makeQuickMenuLabel(_ menu: QuickTokenMenu) -> some View {
        ZStack(alignment: .trailing) {
            ForEach(menu.tokens, id: \.tokenId) { token in
                makeLabelContent(for: token)
                    .hidden()
            }
            makeLabel(for: token)
        }
    }

    private func makeLabel(for token: ApiToken?) -> some View {
        makeLabelContent(for: token)
            .background(Color.air.secondaryFill, in: .capsule)
    }

    private func makeLabelContent(for token: ApiToken?) -> some View {
        HStack(spacing: style == .large ? 9 : 6) {
            if inBaseCurrency {
                Text(lang("in"))
                    .textStyle(.footnote, scaling: .dynamic)
                    .foregroundStyle(.secondary)
                    .transition(.scale.combined(with: .opacity).combined(with: .offset(x: 20)))
            }
            WUIIconViewToken(
                token: token,
                isWalletView: false,
                showldShowChain: true,
                size: style == .large ? 28 : 20,
                chainSize: style == .large ? 12 : 8,
                chainBorderWidth: style == .large ? 1 : 0.667,
                chainHorizontalOffset: style == .large ? 2 : 3,
                chainVerticalOffset: 1
            )
                .frame(width: style == .large ? 28 : 20, height: style == .large ? 28 : 20)
                
            HStack(spacing: 2) {
                Text(token?.symbol ?? lang("Select Token"))
                    .textStyle(
                        .bodyStrong,
                        content: .technical,
                        scaling: .dynamic
                    )
                
                if onTap != nil {
                    Image("SendPickToken", bundle: AirBundle)
                        .textStyle(
                            .footnote,
                            content: .technical,
                            scaling: .dynamic
                        )
                        .foregroundStyle(.secondary)
                }
            }
            
        }
        .padding(.trailing, onTap == nil ? 2 : 0)
        .fixedSize()
        .padding(.leading, style == .large ? 6 : 10)
        .padding(.trailing, style == .large ? 8 : 10)
        .padding(.vertical, style == .large ? 6 : 8)
    }
}
