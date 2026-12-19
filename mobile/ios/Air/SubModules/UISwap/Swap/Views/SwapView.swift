import SwiftUI
import UIComponents
import WalletCore
import Perception

private let bottomButtonScrollPadding: CGFloat = 114

struct SwapView: View {
    
    var swapModel: SwapModel
    var isSensitiveDataHidden: Bool
    var showsSelectors = true
    var notice: String?
    var onSelectorsAppear: (() -> Void)?
    
    var body: some View {
        WithPerceptionTracking {
            ScrollView {
                VStack(spacing: 16) {
                    if showsSelectors {
                        SwapSelectorsView(
                            model: swapModel.input,
                            hasAmountError: swapModel.hasAmountError,
                            hasInsufficientFunds: swapModel.hasInsufficientFunds,
                            onAppear: onSelectorsAppear ?? swapModel.input.focusInitialInput
                        )
                            .padding(.top, 8)
                    }
                    if let notice {
                        WarningView(text: notice, kind: .info)
                    }
                    
                    SwapWarning(displayImpactWarning: swapModel.displayImpactWarning)
                    
                    switch swapModel.detailsSection {
                    case .dex:
                        SwapDetailsView(
                            model: swapModel.detailsVM,
                            slippage: swapModel.slippage,
                            isFeeError: swapModel.hasInsufficientFee,
                            onSlippageCommit: { swapModel.commitSlippage($0) }
                        )
                        .transition(.opacity)
                    case .cex(let swapType):
                        SwapCexDetailsView(
                            inputModel: swapModel.input,
                            swapEstimate: swapModel.estimateState.cexEstimate,
                            swapType: swapType,
                            isFeeError: swapModel.hasInsufficientFee
                        )
                    }
                    if let hint = swapModel.hint {
                        SwapHintView(hint: hint) {
                            swapModel.performHintAction(hint)
                        }
                    } else if let hint = swapModel.quoteHint,
                              hint.type == "oneToOneOffer" || hint.type == "oneToOneUnavailable",
                              let title = hint.title, let description = hint.description {
                        SwapPromoHint(title: title, description: description, isOffer: hint.type == "oneToOneOffer")
                            .id(hint)
                    } else if let text = swapModel.getQuoteHintText() {
                        WarningView(text: text, kind: .warning)
                    }
                    if let estimateDebugSummary = swapModel.estimateDebugSummary {
                        Text(estimateDebugSummary)
                            .font(.system(.caption2, design: .monospaced))
                            .foregroundStyle(Color.air.secondaryLabel)
                            .multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                            .background(
                                Color.air.secondaryFill,
                                in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                            )
                    }
                }
                .padding(.horizontal, 16)
                .animation(.snappy, value: swapModel.estimateState.dexEstimate)
                .animation(.snappy, value: swapModel.estimateState.cexEstimate)
                .animation(.snappy, value: swapModel.detailsSection)
            }
            .backportScrollEdgeEffectHidden(for: .top)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                Color.clear
                    .frame(height: bottomButtonScrollPadding)
                    .accessibilityHidden(true)
            }
        }
    }
}

private struct SwapPromoHint: View {
    let title: String
    let description: String
    let isOffer: Bool

    @State private var isExpanded = false

    var body: some View {
        let color = isOffer ? Color.air.positiveAmount : Color.air.secondaryLabel
        DisclosureGroup(isExpanded: $isExpanded) {
            Text(verbatim: description)
                .frame(maxWidth: .infinity, alignment: .leading)
        } label: {
            Text(verbatim: title)
                .textStyle(.footnoteStrong, scaling: .dynamic)
        }
        .font13()
        .foregroundStyle(color)
        .tint(color)
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background { WarningBackground(color: color, isCompact: true) }
    }
}
