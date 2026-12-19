
import SwiftUI
import UIComponents
import WalletContext
import WalletCore


struct ActivityDetailsTransactionHeader: View {
    
    var account: AccountContext
    var transaction: ApiTransactionActivity
    var token: ApiToken
    var amountDisplayMode: ApiActivity.AmountDisplayMode
    var onTokenTapped: ((ApiToken) -> Void)?
    var isTransactionConfirmation: Bool

    @State private var amountIsRevealed = false
    
    private var amount: TokenAmount {
        TokenAmount(transaction.amount, token)
    }

    private var showsDiamond: Bool {
        TokenHeroView.showsDiamond(for: token)
            && transaction.type == nil
            && transaction.nft == nil
            && transaction.status != .failed
            && !ApiActivity.transaction(transaction).isScamTransaction
    }
    
    var body: some View {
        VStack(spacing: 12) {
            iconView
                .zIndex(1)
            if amountDisplayMode != .hide {
                amountView
            }
            if transaction.reserveKeyRegistration != nil {
                reserveKeyNote
            }
            toView
        }
    }
    
    @ViewBuilder
    var iconView: some View {
        ZStack {
            if showsDiamond {
                TelegramDiamondView(size: 80)
            }
            ActivityIconView(activity: .transaction(transaction), size: 80, accessorySize: 30,
                             isTransactionConfirmation: isTransactionConfirmation, hideMainIcon: showsDiamond)
                .frame(width: 80, height: 80)
                .allowsHitTesting(false)
        }
    }
    
    private var reserveKeyTitle: String {
        if getIsActivityPendingForUser(.transaction(transaction)) {
            return "$qp_pending"
        }
        return transaction.status == .failed ? "$qp_history_not_added" : "$qp_history_added"
    }

    /// The record moves no money, so the sheet says what it did in place of an amount
    private var reserveKeyNote: some View {
        VStack(spacing: 4) {
            Text(lang(reserveKeyTitle))
                .textStyle(.title2Strong, scaling: .dynamic)
            // A failed transfer may still have cost a fee
            if transaction.status != .failed {
                Text(lang("$qp_fact_same"))
                    .textStyle(.body, scaling: .dynamic)
                    .foregroundStyle(Color.air.secondaryLabel)
            }
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 24)
    }

    @ViewBuilder
    var amountView: some View {
        Button {
            onTokenTapped?(token)
        } label: {
            AmountIconRow(text: amountAttributedText, showsIcon: !showsDiamond) { text in
                text.heroSensitiveData(color: amountColor, isRevealed: $amountIsRevealed)
            } icon: {
                TokenIconView(token: token, accessorySize: 12)
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("transaction_amount")
    }

    private var amountColor: UIColor {
        transaction.type == .stake ? .air.textPurple : .label
    }

    private var amountAttributedText: NSAttributedString {
        let shouldShowSign = amountDisplayMode == .normal
        let isStake = transaction.type == .stake
        let fractionColor: UIColor = isStake ? .air.textPurple : abs(amount.doubleValue) >= 10 ? UIColor.air.secondaryLabel : UIColor.label
        let symbolColor: UIColor = isStake ? .air.textPurple : UIColor.air.secondaryLabel
        if amountDisplayMode == .approval, transaction.isApprovalUnlimited == true {
            return unlimitedApprovalAmountText(amountColor: amountColor, symbolColor: symbolColor)
        }
        return amount.formatAttributed(
            format: .init(
                preset: transaction.activityAmountPreset,
                showPlus: shouldShowSign ? transaction.isIncoming : false,
                showMinus: shouldShowSign ? !transaction.isIncoming : false,
                roundHalfUp: false
            ),
            integerFont: .compactRounded(ofSize: 34, weight: .bold),
            fractionFont: .compactRounded(ofSize: 28, weight: .bold),
            symbolFont: .compactRounded(ofSize: 28, weight: .bold),
            integerColor: amountColor,
            fractionColor: fractionColor,
            symbolColor: symbolColor
        )
    }

    private func unlimitedApprovalAmountText(amountColor: UIColor, symbolColor: UIColor) -> NSAttributedString {
        let result = NSMutableAttributedString(string: "∞", attributes: [
            .font: UIFont.compactRounded(ofSize: 34, weight: .bold),
            .foregroundColor: amountColor,
        ])
        result.append(NSAttributedString(string: " \(token.symbol)", attributes: [
            .font: UIFont.compactRounded(ofSize: 28, weight: .bold),
            .foregroundColor: symbolColor,
        ]))
        return result
    }
    
    @ViewBuilder
    var toView: some View {
        if ApiActivity.transaction(transaction).shouldShowTransactionAddress(in: .details) {
            TappableAddressLine(
                title: transaction.type == .approval
                    ? (transaction.isIncoming ? lang("Owner") : lang("Spender"))
                    : (transaction.isIncoming ? lang("Received from") : lang("Sent to")),
                account: account,
                model: .fromTransaction(transaction, chain: token.chain, addressKind: .peer)
            )
        }
    }
}

struct SIconView<Content: View, Attachment: View>: View {
    
    var accessorySize: CGFloat?
    var content: Content
    var attachment: Attachment
    
    init(accessorySize: CGFloat?, @ViewBuilder content: () -> Content, @ViewBuilder attachment: () -> Attachment) {
        self.accessorySize = accessorySize
        self.content = content()
        self.attachment = attachment()
    }
    
    var body: some View {
        content
            .aspectRatio(1, contentMode: .fit)
            .clipShape(.circle)
            .overlay(alignment: .bottomTrailing) {
                if let accessorySize {
                    
                    let borderWidth = borderWidthForAccessorySize(accessorySize)
                    let horizontalOffset = horizontalOffsetForAccessorySize(accessorySize)
                    let verticalOffset = verticalOffsetForAccessorySize(accessorySize)
                    
                    attachment
                        .clipShape(.circle)
                        .background {
                            Circle()
                                .fill(Color.air.sheetBackground)
                                .padding(-borderWidth)
                        }
                        .frame(width: accessorySize, height: accessorySize)
                        .offset(x: horizontalOffset, y: verticalOffset)
                }
            }
    }
    
    func borderWidthForAccessorySize(_ accessorySize: CGFloat) -> CGFloat {
        accessorySize <= 16 ? 1.0 : accessorySize < 50 ? 1.667 : 2.667
    }
    
    func horizontalOffsetForAccessorySize(_ accessorySize: CGFloat) -> CGFloat {
        2.0
    }

    func verticalOffsetForAccessorySize(_ accessorySize: CGFloat) -> CGFloat {
        accessorySize <= 16 ? 0 : 2
    }
}

struct TokenIconView: View {
    
    var token: ApiToken
    var accessorySize: CGFloat?
    
    var body: some View {
        SIconView(accessorySize: accessorySize) {
            WUIIconViewToken(
                token: token,
                isWalletView: false,
                showldShowChain: false,
                size: 28,
                chainSize: 0,
                chainBorderWidth: 0,
                chainHorizontalOffset: 0,
                chainVerticalOffset: 0
            )
            .frame(width: 28, height: 28)
        } attachment: {
            if !token.isNative {
                Image.airBundle("chain_\(token.chain.rawValue)")
                    .resizable()
            }
        }
    }
}
