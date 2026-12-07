
import Foundation
import ProtectedAction
import SwiftUI
import UIKit
import UIComponents
import WalletCore
import WalletContext

struct StakingConfirmHeaderView: ConfirmationContent {
    
    enum Mode {
        case stake
        case unstake
        case claim
    }
    
    var mode: Mode
    var tokenAmount: TokenAmount
    
    var body: some View {
        ConfirmationHero {
            ConfirmationAssetIcons([.token(tokenAmount.token)])
        } title: {
            ConfirmationAmountTitle(tokenAmount, shouldShowPlus: mode == .claim || mode == .unstake)
        } caption: {
            toView
        }
    }

    var compactRepresentation: some View {
        CompactActionSummary {
            WUIIconViewToken(
                token: tokenAmount.token,
                isWalletView: false,
                showldShowChain: false,
                size: 20,
                chainSize: 0,
                chainBorderWidth: 0,
                chainHorizontalOffset: 0,
                chainVerticalOffset: 0
            )
        } label: {
            makeCompactLabel(.body, emphasized: .bodyEmphasized)
        }
    }

    var toastRepresentation: some View {
        SuccessToastSummary(Text(tokenAmount.formatted(.defaultAdaptive, roundHalfUp: false)).textStyle(.successToast, content: .technical)) {
            SuccessToastAssets([.token(tokenAmount.token)])
        }
    }

    private func makeCompactLabel(_ regular: WTextStyle, emphasized: WTextStyle) -> Text {
        Text(compactAction + " ")
            .textStyle(regular)
            + Text(tokenAmount.formatted(.defaultAdaptive, roundHalfUp: false))
            .textStyle(emphasized, content: .technical)
    }

    private var compactAction: String {
        switch mode {
        case .stake:
            lang("Stake")
        case .unstake:
            lang("Unstake")
        case .claim:
            lang("Claim")
        }
    }
    
    @ViewBuilder
    var toView: some View {
        let hint = switch mode {
        case .stake:
            lang("Moving to staking balance")
        case .unstake:
            lang("Request for unstaking")
        case .claim:
            lang("Accumulated Rewards")
        }
        Text(hint)
            .textStyle(.body, scaling: .dynamic)
    }
}
