import SwiftUI
import UIComponents
import WalletContext
import WalletCore

struct PerpsPositionMetricsView: View {
    let tokenName: String
    let positionSize: String
    let price: String
    let liquidationPrice: String?
    let paymentAmount: String
    var feeSummary: PerpsFeeSummaryRow? = nil
    var previous: PerpsPositionChange? = nil
    var paymentTitle: String = lang("You Pay")
    var paymentHint: String? = nil
    var isTradeSize = false
    /// The slippage the review lets the user pick, under the price
    var slippage: PerpsSlippagePicker? = nil
    /// How far the trade went from the reviewed price, under the price
    var fillSlippage: PerpsFillSlippage? = nil

    var body: some View {
        VStack(spacing: 20) {
            AssetInfoMetricRow(title: lang(isTradeSize ? "Trade Size" : "Position Size"),
                               info: isTradeSize ? nil : lang(previous == nil ? "$perps_position_size_details_hint" : "$perps_position_size_change_hint"), value: positionSize,
                               previousValue: isTradeSize ? nil : previous?.positionSize)
                .background(Color.air.groupedItem, in: .rect(cornerRadius: 26))
            VStack(spacing: 0) {
                AssetInfoMetricRow(title: L10n.perpsAssetPrice(asset: tokenName), value: price)
                if let slippage {
                    Divider().padding(.horizontal, 16)
                    slippage
                }
                if let fillSlippage {
                    Divider().padding(.horizontal, 16)
                    PerpsFillSlippageRow(slippage: fillSlippage)
                }
                Divider().padding(.horizontal, 16)
                AssetInfoMetricRow(title: lang("Liquidation Price"), info: lang("$perps_liquidation_price_hint"),
                                   value: liquidationPrice ?? "—", previousValue: liquidationPrice == nil ? nil : previous?.liquidationPrice)
            }
            .background(Color.air.groupedItem, in: .rect(cornerRadius: 26))
            VStack(spacing: 0) {
                AssetInfoMetricRow(title: paymentTitle, info: paymentHint, value: paymentAmount)
                if let feeSummary {
                    Divider().padding(.horizontal, 16)
                    feeSummary
                }
            }
            .background(Color.air.groupedItem, in: .rect(cornerRadius: 26))
        }
    }
}

/// The slippage of an order, which the review offers to pick from a menu
struct PerpsSlippagePicker: View {
    let selection: Double
    let isEnabled: Bool
    let onSelect: (Double) -> Void
    @ScaledMetric(relativeTo: .body) private var arrowWidth = 10

    var body: some View {
        HStack(spacing: 8) {
            HStack(spacing: 4) {
                Text(lang("Max. Slippage"))
                    .textStyle(.body)
                    .foregroundStyle(Color.air.secondaryLabel)
                AssetInfoHelpButton(title: lang("Max. Slippage"), message: lang("$perps_max_slippage_hint"))
            }
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            Spacer(minLength: 4)
            Menu {
                Picker(lang("Max. Slippage"), selection: Binding(get: { selection }, set: onSelect)) {
                    ForEach(PerpsFormatting.slippageOptions, id: \.self) { option in
                        Text(PerpsFormatting.slippage(option)).tag(option)
                    }
                }
            } label: {
                HStack(spacing: 4) {
                    Text(PerpsFormatting.slippage(selection))
                        .textStyle(.body, content: .technical)
                        .foregroundStyle(Color.air.primaryLabel)
                        .lineLimit(1)
                    Image.airBundle("inline.picker")
                        .textStyle(.body, content: .technical, scaling: .dynamic)
                        .imageScale(.medium)
                        .foregroundStyle(Color(uiColor: .tertiaryLabel))
                        .fixedSize()
                        .frame(width: arrowWidth)
                        .accessibilityHidden(true)
                }
                .frame(minHeight: 48)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .disabled(!isEnabled)
            .accessibilityLabel(lang("Max. Slippage"))
            .accessibilityValue(PerpsFormatting.slippage(selection))
            .accessibilityIdentifier("futures_review_slippage")
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 48)
    }
}

/// How far a trade went from the price the user confirmed
public struct PerpsFillSlippage: Equatable {
    public let value: String
    public let reviewedPrice: String
}

struct PerpsFillSlippageRow: View {
    let slippage: PerpsFillSlippage

    var body: some View {
        AssetInfoMetricRow(title: lang("Slippage"), info: L10n.perpsSlippageReceiptHint(price: slippage.reviewedPrice),
                           value: slippage.value)
            .accessibilityIdentifier("futures_metrics_slippage")
    }
}

struct PerpsFeeSummaryRow: View {
    let fee: String?
    var rows: [PerpsFeeRow] = []
    var isEstimated = false

    var body: some View {
        AssetInfoMetricRow(title: lang("Fee"), info: hint, value: fee ?? "—")
            .accessibilityIdentifier("futures_metrics_fee")
    }

    var hint: String {
        var sections: [String] = []
        if fee == nil {
            sections.append(lang("PerpsFeesAtExecution"))
        }
        if !rows.isEmpty {
            sections.append(rows.map { $0.title + ": " + $0.value }.joined(separator: "\n"))
        } else if fee != nil {
            sections.append(lang("$perps_fees_hint"))
        }
        if isEstimated {
            sections.append(lang("PerpsFeeEstimateHint"))
        }
        return sections.joined(separator: "\n\n")
    }
}

struct PerpsRemainingCollateralView: View {
    let remainingCollateral: String?

    var body: some View {
        if let remainingCollateral {
            AssetInfoMetricRow(title: lang("PerpsUnallocatedCollateral"), info: lang("PerpsUnallocatedCollateralHint"), value: remainingCollateral)
                .background(Color.air.groupedItem, in: .rect(cornerRadius: 26))
                .accessibilityIdentifier("futures_metrics_remaining_collateral")
        }
    }
}

/// The Arbitrum transaction that moved this trade's USDC.
struct PerpsTransferIDSection: View {
    let hash: String
    var chain: ApiChain = .arbitrum

    var body: some View {
        InsetSection(horizontalPadding: 0) {
            InsetDetailCell {
                Text(lang("Transfer ID"))
                    .foregroundStyle(Color.air.secondaryLabel)
                    .fixedSize()
                    .accessibilityHidden(true)
            } value: {
                TappableTransactionId(chain: chain, txId: hash, isTraceId: false)
                    .fixedSize()
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(lang("Transfer ID") + ", " + hash)
                    .accessibilityAddTraits(.isButton)
            }
        }
        .accessibilityIdentifier("futures_metrics_transfer_id")
    }
}
