import Perception
import SwiftUI
import UIComponents
import WalletContext

struct PerpsOrderReviewView: View {
    let state: PerpsOrderReviewState

    private var liquidationPriceRow: AssetInfoMetricRow {
        AssetInfoMetricRow(title: lang("Liquidation Price"), info: lang("$perps_liquidation_price_hint"),
                           value: state.data.liquidationPrice ?? "—",
                           previousValue: state.data.liquidationPrice == nil ? nil : state.data.mode.previous?.liquidationPrice)
    }

    var body: some View {
        WithPerceptionTracking {
            VStack(spacing: 20) {
                PerpsPositionSummaryView(token: state.data.token, direction: state.data.direction,
                                         leverage: state.data.leverage, margin: state.data.margin,
                                         previousMargin: state.data.mode.previous?.margin,
                                         showsPlus: state.data.mode.operation == .close, amountTone: state.data.summaryTone,
                                         accessibilityPrefix: "futures_review")
                switch state.data.status {
                case .positionChanged:
                    TradeNoticeView(title: "", message: lang("PerpsPositionChanged"))
                        .accessibilityIdentifier("futures_review_unavailable")
                case .unavailable(let message):
                    TradeNoticeView(title: "", message: message, isWarning: true)
                        .accessibilityIdentifier("futures_review_unavailable")
                case .ready, .loading:
                    if state.data.arePricesUpdated {
                        // The row Futures home shows for data it couldn't update, as on Android and Classic
                        StatusRow(.init(symbol: "arrow.clockwise", title: lang("$perps_review_updated_title"),
                                        detail: lang("$perps_review_updated_message"), tone: .warning, accessory: .plain))
                            .accessibilityIdentifier("futures_review_updated")
                            .transition(.opacity)
                    }
                }
                if case .close(let closing) = state.data.mode {
                    closingDetails(closing)
                } else {
                    PerpsPositionMetricsView(tokenName: state.data.token.name, positionSize: state.data.positionSize,
                                             price: state.data.price, liquidationPriceRow: liquidationPriceRow,
                                             paymentAmount: state.data.paymentAmount, previous: state.data.mode.previous,
                                             paymentTitle: lang(state.data.mode.operation == .reduce ? "You Receive" : "You Pay"),
                                             paymentHint: state.data.paymentHint, slippage: slippagePicker)
                    riskNotice
                    if let accountNotice = state.data.accountNotice {
                        TradeNoticeView(title: "", message: accountNotice, isWarning: false)
                            .accessibilityIdentifier("futures_review_account_mode")
                    }
                }
                PerpsRemainingCollateralView(remainingCollateral: state.data.remainingCollateral)
            }
            .padding(.bottom, 4)
            .contentTransition(.numericText())
            .alignedToHostTop()
        }
    }

    private func closingDetails(_ closing: PerpsPositionClosing) -> some View {
        VStack(spacing: 20) {
            InsetSection(dividersTrailingInset: 16, horizontalPadding: 0) {
                AssetInfoMetricRow(title: lang("Invested"), info: lang("$perps_invested_hint"), value: closing.invested)
                AssetInfoMetricRow(title: lang("Current Value"), info: lang("$perps_current_value_hint"), value: closing.currentValue)
            }
            InsetSection(dividersTrailingInset: 16, horizontalPadding: 0) {
                AssetInfoMetricRow(title: L10n.perpsPriceWhenOpened(asset: state.data.token.name), value: closing.entryPrice)
                AssetInfoMetricRow(title: L10n.perpsPriceNow(asset: state.data.token.name), value: state.data.price)
                if let slippagePicker { slippagePicker }
            }
            InsetSection(dividersTrailingInset: 16, horizontalPadding: 0) {
                AssetInfoMetricRow(title: lang("You Receive"), info: state.data.paymentHint, value: state.data.paymentAmount)
                    .accessibilityIdentifier("futures_review_payment")
            }
        }
    }

    private var slippagePicker: PerpsSlippagePicker? {
        state.data.slippage.map { slippage in
            PerpsSlippagePicker(selection: slippage, isEnabled: state.canChangeSlippage) { state.onSlippageChange($0) }
        }
    }

    private var riskNotice: some View {
        HStack(spacing: 12) {
            Image("PerpsLiquidationWarning", bundle: AirBundle)
                .resizable()
                .frame(width: 40, height: 40)
                .accessibilityHidden(true)
            Text(lang("$perps_liquidation_acknowledgment"))
                .textStyle(.footnote)
                .foregroundStyle(Color.air.primaryLabel)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 14)
        .background(Color.air.groupedItem, in: .rect(cornerRadius: 26))
        .accessibilityIdentifier("futures_review_risk")
    }
}

struct PerpsOrderReviewFooter: View {
    let state: PerpsOrderReviewState

    var body: some View {
        WithPerceptionTracking {
            TradeContinueButton(configuration: .init(title: .text(lang("Confirm")), isEnabled: state.canConfirm,
                                                      showLoading: state.data.status == .loading),
                                tintColor: AirTintColor, accessibilityIdentifier: "futures_review_confirm") {
                state.confirm()
            }
            .frame(height: 52)
        }
    }
}
