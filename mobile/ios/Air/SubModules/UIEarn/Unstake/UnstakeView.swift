
import Foundation
import SwiftUI
import UIComponents
import WalletCore
import WalletContext
import Perception

struct UnstakeView: View {
    
    var model: UnstakeModel
    
    var body: some View {
        WithPerceptionTracking {
            @Perception.Bindable var model = model
            InsetList(topPadding: 0) {
                AmountSection(model: model)

                UnstakeInfoSection(model: model)
                    .padding(.top, -8)
            }
            .backportScrollEdgeEffectHidden(for: .top)
            .contentShape(.rect)
            .onTapGesture {
                model.onBackgroundTapped()
            }
            .onChange(of: model.amount) { amount in
                if let amount, model.switchedToBaseCurrencyInput == false {
                    model.updateBaseCurrencyAmount(amount)
                }
            }
            .onChange(of: model.amountInBaseCurrency) { baseCurrencyAmount in
                if let baseCurrencyAmount, model.switchedToBaseCurrencyInput == true {
                    model.updateAmountFromBaseCurrency(baseCurrencyAmount)
                }
            }
        }
    }
}


fileprivate struct AmountSection: View {
    
    var model: UnstakeModel
    
    var body: some View {
        WithPerceptionTracking {
            @Perception.Bindable var model = model   
            TokenAmountEntrySection(
                amount: $model.amount,
                token: displayToken,
                balance: model.maxAmount,
                insufficientFunds: model.insufficientFunds,
                isFeeError: model.insufficientFee,
                amountInBaseCurrency: $model.amountInBaseCurrency,
                switchedToBaseCurrencyInput: $model.switchedToBaseCurrencyInput,
                fee: model.fee,
                explainedFee: nil,
                isFocused: $model.isAmountFieldFocused,
                onTokenSelect: nil,
                onUseAll: { model.onUseAll() },
                amountIdentifier: "stake_amount_input",
                tokenPickerIdentifier: "stake_token",
                useAllIdentifier: "stake_max_button"
            )
        }
    }
    
    /// even when withdrawing "staked", show normal token
    var displayToken: ApiToken {
        if model.stakedTokenId == STAKED_TON_TOKEN_ID ||
            model.stakedTokenId == STAKED_MYCOIN_TOKEN_ID ||
            model.stakedTokenId == TON_TSUSDE_TOKEN_ID {
            model.baseToken
        } else {
            model.stakedToken
        }
    }
}


fileprivate struct UnstakeInfoSection: View {
    
    var model: UnstakeModel
    
    var body: some View {
        WithPerceptionTracking {
            InsetSection {
                InsetCell {
                    HStack {
                        Text(lang("Receiving"))
                            .font17h22()
                            .foregroundStyle(Color.air.secondaryLabel)
                        Spacer()
                        receivingBadge
                    }
                }
                if case .liquid(let liquid) = model.stakingState, liquid.instantAvailable > 0 {
                    let amnt = TokenAmount(liquid.instantAvailable, TokenStore.tokens[TONCOIN_TOKEN_ID]!)
                    InsetCell {
                        HStack {
                            Text(lang("Instant Withdrawal"))
                                .font17h22()
                                .foregroundStyle(Color.air.secondaryLabel)
                            Spacer()
                            Text(L10n.upToAmountLowercase(amount: amnt.formatted(.defaultAdaptive, roundHalfUp: false)))
                        }
                        .padding(.top, -1)
                    }
                }
            } header: {
                Text(lang("Details"))
            } footer: {}
        }
    }
    
    
    @ViewBuilder
    var receivingBadge: some View {
        switch model.withdrawalType {
        case .loading:
            ProgressView().progressViewStyle(.circular)
        case .instant:
            HStack(spacing: 4) {
                Image(systemName: "bolt.fill")
                    .foregroundStyle(gradient)
                    .imageScale(.small)
                Text(lang("Instantly"))
                    .textStyle(.body, scaling: .dynamic)
            }
        case .timed(let remaining):
            HStack(spacing: 4) {
                Image(systemName: "clock.fill")
                    .textStyle(.calloutStrong, content: .technical)
                    .foregroundColor(.air.secondaryLabel)
                    .imageScale(.small)
                Text(formatTimeToWait(remaining))
                    .textStyle(.body, scaling: .dynamic)
            }

        }
    }
    
    var gradient: LinearGradient {
        LinearGradient(colors: [
            Color("EarnGradientColorLeft", bundle: AirBundle),
            Color("EarnGradientColorRight", bundle: AirBundle),
        ], startPoint: .top, endPoint: .bottom)
    }

    func formatTimeToWait(_ remaining: TimeInterval) -> String {
        return Duration.seconds(remaining).formatted(.units(
            allowed: [.days, .hours, .minutes],
            width: .wide,
            maximumUnitCount: 2,
            fractionalPart: .hide
        ).locale(LocalizationSupport.shared.locale))
    }
 }
