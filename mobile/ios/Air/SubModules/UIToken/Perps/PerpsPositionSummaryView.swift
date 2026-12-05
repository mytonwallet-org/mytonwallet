import SwiftUI
import UIComponents
import WalletContext
import WalletCore

struct PerpsPositionSummaryView: View {
    let token: ApiToken
    let direction: PerpsTradeDirection
    let leverage: Int
    let margin: BaseCurrencyAmount
    var previousMargin: BaseCurrencyAmount? = nil
    var showsPlus = false
    var amountTone: PerpsValue.Tone = .neutral
    var shouldHideUnavailableAmount = false
    var spacing: CGFloat = 24
    var backgroundColor: Color = .air.headerBackground
    var onOpenMarket: (() -> Void)?
    let accessibilityPrefix: String

    private var secondaryAmountColor: UIColor {
        amountTone == .neutral ? .air.secondaryLabel : amountTone.uiColor
    }

    var body: some View {
        VStack(spacing: spacing) {
            assetIcon
                .overlay(alignment: .bottom) {
                    Text(leverage > 0 ? L10n.perpsLeverageDirection(
                        leverage: leverage.formatted(.number.locale(.forNumberFormatters)),
                        direction: lang(direction == .long ? "Long" : "Short")) : lang(direction == .long ? "Long" : "Short"))
                        .textStyle(.subheadlineEmphasized)
                        .lineLimit(1)
                        .fixedSize()
                        .foregroundStyle(.white)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(direction == .long ? Color.air.positiveAmount : Color.air.negativeAmount, in: .capsule)
                        .overlay(Capsule().stroke(backgroundColor, lineWidth: 2))
                        .confirmationAssetAttachment()
                        .offset(y: 12)
                        .allowsHitTesting(false)
                        .accessibilityIdentifier(accessibilityPrefix + "_direction")
                }
            if !shouldHideUnavailableAmount || margin.optionalAmount != nil {
                HStack(spacing: 8) {
                    if margin.optionalAmount != nil, let previousMargin, previousMargin.optionalAmount != nil,
                       previousMargin.formatted(.defaultAdaptive) != margin.formatted(.defaultAdaptive) {
                        amount(previousMargin, previous: true)
                        Text("→")
                            .font(.system(size: 30, weight: .bold, design: .rounded))
                            .foregroundStyle(Color.air.secondaryLabel)
                    }
                    amount(margin, previous: false)
                }
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .accessibilityIdentifier(accessibilityPrefix + "_margin")
            }
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private var assetIcon: some View {
        let icon = TokenHeroView(token: token, size: 80, shouldShowChain: false)
            .confirmationAssetSpin(turns: 3)
        if let onOpenMarket {
            Button(action: onOpenMarket) { icon.contentShape(.circle) }
                .buttonStyle(.plain)
                .accessibilityLabel(L10n.perpsMarketTitle(asset: token.name))
                .accessibilityIdentifier(accessibilityPrefix + "_market")
        } else {
            icon.accessibilityHidden(true)
        }
    }

    @ViewBuilder private func amount(_ value: BaseCurrencyAmount, previous: Bool) -> some View {
        if value.optionalAmount != nil {
            knownAmount(value, previous: previous)
        } else {
            Text("—")
                .font(Font(UIFont.compactRounded(ofSize: 34, weight: .bold)))
                .foregroundStyle(Color.air.secondaryLabel)
                .accessibilityLabel(lang("Unavailable"))
        }
    }

    private func knownAmount(_ value: BaseCurrencyAmount, previous: Bool) -> some View {
        HStack(spacing: 4) {
            if value.amount < 0 || (!previous && showsPlus && value.amount > 0) {
                Text(value.amount < 0 ? "−" : "+")
                    .font(.system(size: 31, weight: .bold, design: .rounded))
                    .foregroundStyle(Color(secondaryAmountColor))
            }
            // Keep the sign outside AmountText so the currency symbol remains at the start of its numeric run.
            AmountText(amount: value, format: .init(preset: .defaultAdaptive, showMinus: false),
                       integerFont: .compactRounded(ofSize: 34, weight: .bold),
                       fractionFont: .compactRounded(ofSize: 28, weight: .bold),
                       symbolFont: .compactRounded(ofSize: 31, weight: .bold),
                       integerColor: amountTone.uiColor, fractionColor: secondaryAmountColor, symbolColor: secondaryAmountColor)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(value.formatted(.defaultAdaptive, showPlus: !previous && showsPlus))
    }
}
