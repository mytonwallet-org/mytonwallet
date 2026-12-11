import SwiftUI
import UIComponents
import WalletCore
import WalletContext
import Perception

struct SwapCexDetailsView: View {

    var inputModel: SwapInputModel
    var swapEstimate: ApiSwapCexEstimateResponse?
    var swapType: SwapType
    var isFeeError: Bool
    
    var sellingToken: ApiToken? { inputModel.sellingToken }
    var buyingToken: ApiToken? { inputModel.buyingToken }
    var exchangeRate: SwapRate? { displayExchangeRate }
    var displayEstimate: ApiSwapCexEstimateResponse? { swapEstimate }

    var displayExchangeRate: SwapRate? {
        if let est = swapEstimate, let sellingToken, let buyingToken {
            return ExchangeRateHelpers.getSwapRate(
                fromAmount: est.fromAmount.value,
                toAmount: est.toAmount.value,
                fromToken: sellingToken,
                toToken: buyingToken
            )
        }
        return nil
    }

    @State private var isExpanded = false

    var feeDetails: ExplainedTransferFee? {
        guard let swapEstimate, let sellingToken,
              let nativeToken = TokenStore.tokens[sellingToken.nativeTokenId] else {
            return nil
        }
        let explainedFee = explainSwapFee(.init(
            swapType: swapType,
            tokenIn: sellingToken,
            networkFee: swapEstimate.networkFee,
            realNetworkFee: swapEstimate.realNetworkFee,
            dieselStatus: swapEstimate.dieselStatus,
            dieselFee: swapEstimate.dieselFee,
            nativeTokenInBalance: inputModel.$account.balances[nativeToken.tokenId]
        ))
        return explainedFee.networkFeeDetails
    }
    
    var body: some View {
        WithPerceptionTracking {
            if exchangeRate != nil || feeDetails != nil {
                SwapDetailsContainer(isExpanded: $isExpanded) {
                    pricePerCoinRow
                    blockchainFeeRow
                    providerRow
                }
                .transition(.opacity)
                .onAppear { if isFeeError { isExpanded = true } }
                .onChange(of: isFeeError) { if $0 { isExpanded = true } }
            }
        }
    }
    
    @ViewBuilder
    var pricePerCoinRow: some View {
        SwapExchangeRateRow(exchangeRate: exchangeRate)
    }
    
    @ViewBuilder
    var providerRow: some View {
        if let providerName = swapEstimate?.resolvedProviderName {
            SwapDetailCell {
                Text(lang("Provider"))
                    .foregroundStyle(Color.air.secondaryLabel)
            } value: {
                Button {
                    AppActions.showThirdPartyProviders()
                } label: {
                    HStack(spacing: 4) {
                        Text(providerName)
                        Image(systemName: "chevron.right")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Color.air.secondaryLabel)
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityHint(lang("Third-Party Provider Terms"))
            }
        }
    }

    @ViewBuilder
    var blockchainFeeRow: some View {
        if let sellingToken, let feeDetails, let nativeToken = TokenStore.tokens[sellingToken.nativeTokenId] {
            SwapBlockchainFeeRow(nativeToken: nativeToken, feeDetails: feeDetails) {
                FeeView(
                    token: sellingToken,
                    nativeToken: nativeToken,
                    fee: isFeeError ? feeDetails.fullFee : feeDetails.realFee ?? feeDetails.fullFee,
                    explainedTransferFee: feeDetails,
                    includeLabel: false,
                    showDetailsButton: false,
                    isError: isFeeError
                )
            }
        }
    }
}
