import SwiftUI
import UIComponents
import WalletContext

struct ActionMenuItem: View {
    let item: SplitHomeActionItem

    var body: some View {
        VStack(spacing: 0) {
            ActionMenuIcon(item: item)
                .frame(width: 72, height: 72)
                .accessibilityHidden(true)

            Text(item.title)
                .textStyle(.callout)
                .foregroundStyle(Color.primary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity)
                .frame(height: 28)
                .padding(.top, 2)
                .padding(.bottom, 22)
        }
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(item.title)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(item.actionMenuAccessibilityIdentifier)
    }
}

private struct ActionMenuIcon: View {
    let item: SplitHomeActionItem

    var body: some View {
        ZStack {
            ActionMenuIconBackground(item: item)
            ActionMenuGlyph(item: item)
        }
    }
}

private struct ActionMenuIconBackground: View {
    let item: SplitHomeActionItem
    private let shape = RoundedRectangle(cornerRadius: 24, style: .continuous)

    var body: some View {
        if #available(iOS 26, iOSApplicationExtension 26, *) {
            sharedContent
                .glassEffect(.clear, in: shape.inset(by: 1))
        } else {
            sharedContent
        }
    }

    private var sharedContent: some View {
        Image.airBundle(item.toolbarItem.actionMenuBackgroundAssetName)
            .resizable()
            .renderingMode(.original)
            .frame(width: 67, height: 67)
            .clipShape(shape)
    }
}

#Preview {
    ActionMenuIcon(item: SplitHomeActionItem.buy)
}

private struct ActionMenuGlyph: View {
    let item: SplitHomeActionItem

    var body: some View {
        Image.airBundle(item.toolbarItem.actionMenuGlyphAssetName)
            .resizable()
            .renderingMode(.original)
            .aspectRatio(contentMode: .fit)
            .frame(width: item.toolbarItem.actionMenuGlyphSize.width, height: item.toolbarItem.actionMenuGlyphSize.height)
            .blendMode(.plusLighter)
    }
}

extension SplitHomeActionItem {
    var actionMenuAccessibilityIdentifier: String {
        switch self {
        case .buy: "home_sheet_action_buy"
        case .deposit: "home_sheet_action_fund"
        case .swap: "home_sheet_action_trade"
        case .sell: "home_sheet_action_sell"
        case .send: "home_sheet_action_send"
        case .earn: "home_sheet_action_earn"
        case .scan: "home_sheet_action_scan"
        }
    }
}
