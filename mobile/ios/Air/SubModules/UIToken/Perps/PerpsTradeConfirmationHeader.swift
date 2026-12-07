import ProtectedAction
import SwiftUI
import UIComponents
import WalletContext
import WalletCore

/// The reviewed quote shown above ProtectedAction's authentication.
public struct PerpsTradeConfirmationHeader: ConfirmationContent {
    public let data: PerpsOrderReviewDisplayData
    /// Whether the toast after the passcode names the position, which a title such as "Closing BTC Long 10x" already does
    public var namesPositionInToast = true

    public init(data: PerpsOrderReviewDisplayData) { self.data = data }

    public var body: some View {
        VStack(spacing: 12) {
            PerpsPositionSummaryView(token: data.token, direction: data.direction, leverage: data.leverage,
                                     margin: data.margin, previousMargin: data.mode.previous?.margin,
                                     showsPlus: data.mode.operation == .close, amountTone: data.summaryTone,
                                     accessibilityPrefix: "futures_authentication")
            Text(data.mode.title)
                .font17h22()
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 40)
        .frame(maxWidth: .infinity, minHeight: 238)
    }

    public var compactRepresentation: some View {
        HStack(spacing: 12) {
            TokenHeroView(token: data.token, size: 48, shouldShowChain: false)
            VStack(alignment: .leading, spacing: 4) {
                Text(data.mode.title).textStyle(.bodyStrong)
                Text(amountDescription)
                    .textStyle(.body, content: data.margin.optionalAmount == nil ? .default : .technical)
                    .foregroundStyle(data.summaryTone.color)
            }
            Spacer(minLength: 0)
        }
    }

    public var toastRepresentation: some View {
        let summary = namesPositionInToast ? "\(data.token.symbol) \(positionSide) · \(amountDescription)" : amountDescription
        return SuccessToastSummary(Text(verbatim: summary)) {
            SuccessToastAssets([.token(data.token)])
        }
    }

    /// The side and leverage as the badge on the token's icon names them, such as "10x Long"
    private var positionSide: String {
        let direction = lang(data.direction == .long ? "Long" : "Short")
        guard data.leverage > 0 else { return direction }
        return L10n.perpsLeverageDirection(leverage: data.leverage.formatted(.number.locale(.forNumberFormatters)),
                                           direction: direction)
    }

    private var amountDescription: String {
        guard data.margin.optionalAmount != nil else { return lang("Unavailable") }
        let amount = data.margin.formatted(.defaultAdaptive, showPlus: data.mode.operation == .close)
        guard let previous = data.mode.previous?.margin, previous.optionalAmount != nil else { return amount }
        let previousAmount = previous.formatted(.defaultAdaptive)
        return previousAmount == amount ? amount : previousAmount + " → " + amount
    }
}
