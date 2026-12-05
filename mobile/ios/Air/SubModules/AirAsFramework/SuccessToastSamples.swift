#if DEBUG
import ProtectedAction
import SwiftUI
import UIAssets
import UIComponents
import UIKit
import UIPasscode
import UIToken
import WalletContext
import WalletCore

/// Long enough for the sheet to come up and show the passcode screen for a moment, before the action counts as committed
private let PASSCODE_DURATION: Duration = .seconds(2)
private let RECIPIENT = "recipient.ton"
private let DAPP = "Sample Dapp"

/// The end of each action that closes with the success toast, played with sample data over a sample of the action's
/// passcode screen, as the executor plays it once the action is committed. No action runs.
struct SuccessToastSamplesView: View {
    var body: some View {
        List {
            ForEach(SuccessToastSample.Action.allCases, id: \.self) { action in
                Button(action.rawValue) {
                    topViewController()?.dismiss(animated: true) {
                        SuccessToastSample.play(action)
                    }
                }
            }
        }
        .demoMenuList()
        .navigationTitle("End of an action")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// What an action's confirmation shows and how its end plays, as the action's own call site sets them
@MainActor struct SuccessToastSample {
    enum Action: String, CaseIterable {
        case sendToken = "Send a token"
        case sendNft = "Send an NFT"
        case sendNfts = "Send several NFTs"
        case burnNft = "Burn an NFT"
        case swap = "Swap"
        case stake = "Stake"
        case unstake = "Unstake"
        case claim = "Claim rewards"
        case dappTransfers = "Dapp transfer of several tokens"
        case perpsOpenLong = "Futures: open a long"
        case perpsOpenShort = "Futures: open a short"
        case perpsClose = "Futures: close a position"
        case perpsWithdrawal = "Futures: withdraw"
    }

    let title: String
    let header: AnyView
    let compactHeader: AnyView
    let toast: AnyView
    let colors: [UIColor]
    let toastTitle: String?

    init<Header: ConfirmationContent>(title: String, header: Header, colors: [UIColor], toastTitle: String?) {
        self.title = title
        self.header = AnyView(header)
        compactHeader = AnyView(header.compactRepresentation)
        toast = AnyView(header.toastRepresentation)
        self.colors = colors
        self.toastTitle = toastTitle
    }

    static func play(_ action: Action) {
        make(action).play(onTap: { open(action) })
    }

    func play(onTap: (() -> Void)?) {
        guard let presenter = topViewController() else { return }
        let sample = self
        let header = UIHostingController(rootView: sample.header)
        header.view.backgroundColor = .air.sheetBackground
        let compactHeader = UIHostingController(rootView: sample.compactHeader)
        compactHeader.view.backgroundColor = .air.sheetBackground
        // Entering the passcode authorizes nothing
        let unlock = UnlockVC(title: sample.title, customHeaderVC: header, compactHeaderVC: compactHeader, dissmissWhenAuthorized: false,
                              onAuthTask: { _, done in done() }, onDone: { _ in }, cancellable: true, biometricPassAllowed: false,
                              successCompletionDelay: 0)
        let navigation = WNavigationController(rootViewController: unlock)
        navigation.modalPresentationStyle = .pageSheet
        presenter.present(navigation, animated: true)
        Task {
            try? await Task.sleep(for: PASSCODE_DURATION)
            Haptics.play(.success)
            let content = SuccessToastOverlay.Content(header: header.view, headerContent: sample.header, screen: unlock.view,
                                                      colors: sample.colors, title: sample.toastTitle, toast: sample.toast,
                                                      accessibilityLabel: sample.toastTitle ?? sample.title)
            await SuccessToastOverlay.play(content, onCovered: { [weak navigation] in
                navigation?.dismiss(animated: true)
            }, onTap: onTap)
        }
    }

    /// What a tap on a sample's toast opens: the card of the action as a tap on its row in Activity opens it, made of
    /// the sample's own figures, as the sample has no activity of its own
    private static func open(_ action: Action) {
        let accountId = AccountStore.currentAccountId
        switch action {
        case .perpsOpenLong, .perpsOpenShort, .perpsClose:
            if let id = OperationSamples.publishCompletedPerpsOrder(kind: action == .perpsClose ? "close" : "open") {
                AppActions.showOperation(id: id)
            }
        default:
            guard let activity = makeActivity(action) else { return }
            // An unstake's toast keeps the payout time its flow knows
            let context: ActivityDetailsContext = action == .unstake ? .unstakeRequest(estimatedPayoutAt: .now + 36 * 60 * 60) : .normal
            AppActions.showActivityDetails(accountId: accountId, activity: activity, context: context)
        }
    }

    /// The sample's action as Activity lists it
    private static func makeActivity(_ action: Action) -> ApiActivity? {
        let ton = TokenStore.getToken(tokenId: ApiToken.TONCOIN.tokenId) ?? .TONCOIN
        let usdt = TokenStore.getToken(tokenId: ApiToken.TON_USDT.tokenId) ?? .TON_USDT
        let wallet = AccountStore.account?.getAddress(chain: .ton) ?? ""
        let id = "sample-toast-" + UUID().uuidString
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        func transfer(_ amount: BigInt, _ token: ApiToken, to other: String, isIncoming: Bool = false, type: ApiTransactionType? = nil,
                      nft: ApiNft? = nil) -> ApiActivity {
            .transaction(ApiTransactionActivity(
                id: id, kind: "transaction", externalMsgHashNorm: nil, timestamp: now, amount: isIncoming ? amount : -amount,
                fromAddress: isIncoming ? other : wallet, toAddress: isIncoming ? wallet : other, comment: nil, encryptedComment: nil,
                fee: 0, tokenId: token.tokenId, isIncoming: isIncoming, normalizedAddress: other, type: type, metadata: nil, nft: nft,
                status: .confirmed
            ))
        }
        switch action {
        case .sendToken: return transfer(10_500_000_000, ton, to: RECIPIENT)
        case .sendNft, .sendNfts: return transfer(0, ton, to: RECIPIENT, nft: ApiNft.sampleMwCard)
        case .burnNft: return transfer(0, ton, to: RECIPIENT, type: .burn, nft: ApiNft.sampleMwCard)
        case .stake: return transfer(25_000_000_000, ton, to: RECIPIENT, type: .stake)
        case .unstake: return transfer(15_000_000_000, ton, to: RECIPIENT, type: .unstakeRequest)
        case .claim: return transfer(3_250_000, usdt, to: RECIPIENT, isIncoming: true)
        case .dappTransfers: return transfer(10_500_000_000, ton, to: DAPP)
        case .perpsWithdrawal: return transfer(494_771_149, PerpsFormatting.hyperliquidUsdc, to: RECIPIENT, isIncoming: true, type: .perpsWithdraw)
        case .swap, .perpsOpenLong, .perpsOpenShort, .perpsClose: return nil
        }
    }

    private static func make(_ action: Action) -> SuccessToastSample {
        let ton = TokenStore.getToken(tokenId: ApiToken.TONCOIN.tokenId) ?? .TONCOIN
        let usdt = TokenStore.getToken(tokenId: ApiToken.TON_USDT.tokenId) ?? .TON_USDT
        switch action {
        case .sendToken:
            let subject = TokenAmount(10_500_000_000, ton).formatted(.defaultAdaptive, roundHalfUp: false)
            return .init(title: lang("Confirm Sending"),
                         header: SampleConfirmationHeader(assets: [.token(ton)], title: .amount(TokenAmount(-10_500_000_000, ton)),
                                                          caption: lang("Send to") + " " + RECIPIENT, subject: subject, destination: RECIPIENT),
                         colors: UIColor.air.blueGradient, toastTitle: lang("Sent"))
        case .sendNft:
            let card = ApiNft.sampleMwCard
            let name = card.name ?? ""
            return .init(title: lang("Confirm Sending"),
                         header: SampleConfirmationHeader(assets: [.nft(card)], title: .nftName(name),
                                                          caption: lang("Send to") + " " + RECIPIENT, subject: name, destination: RECIPIENT),
                         colors: UIColor.air.blueGradient, toastTitle: lang("Sent"))
        case .sendNfts:
            let cards = makeCards()
            let count = L10n.amountNfts(amount: cards.count)
            return .init(title: lang("Confirm Sending"),
                         header: SampleConfirmationHeader(assets: cards.map { .nft($0) }, title: .text(count, emphasized: String(cards.count)),
                                                          caption: lang("Send to") + " " + RECIPIENT, subject: count, destination: RECIPIENT),
                         colors: UIColor.air.blueGradient, toastTitle: lang("Sent"))
        case .burnNft:
            let card = ApiNft.sampleMwCard
            let name = card.name ?? ""
            return .init(title: lang("Confirm Burning"),
                         header: SampleConfirmationHeader(assets: [.nft(card)], title: .nftName(name), subject: name),
                         colors: UIColor.air.redGradient, toastTitle: lang("Burned"))
        case .swap:
            return .init(title: lang("Confirm Swap"),
                         header: SampleSwapHeader(from: TokenAmount(12_500_000_000, ton), to: TokenAmount(37_420_000, usdt)),
                         colors: UIColor.air.blueGradient, toastTitle: lang("Swapped"))
        case .stake:
            return makeEarn(title: lang("Confirm Staking"), amount: TokenAmount(25_000_000_000, ton), isIncoming: false,
                            caption: lang("Moving to staking balance"), colors: UIColor.air.indigoGradient, toastTitle: lang("Staked"))
        case .unstake:
            return makeEarn(title: lang("Confirm Unstaking"), amount: TokenAmount(15_000_000_000, ton), isIncoming: true,
                            caption: lang("Request for unstaking"), colors: UIColor.air.blueGradient, toastTitle: lang("Unstake Requested"))
        case .claim:
            return makeEarn(title: lang("Confirm Rewards Claim"), amount: TokenAmount(3_250_000, usdt), isIncoming: true,
                            caption: lang("Accumulated Rewards"), colors: UIColor.air.greenGradient, toastTitle: lang("Received"))
        case .dappTransfers:
            let count = L10n.manyTransactions(count: 2)
            return .init(title: lang("Confirm"),
                         header: SampleConfirmationHeader(assets: [.token(ton), .token(usdt)], title: .text(count, emphasized: "2"),
                                                          caption: lang("to") + " " + DAPP, subject: count, destination: DAPP, joiner: "·"),
                         colors: UIColor.air.blueGradient, toastTitle: lang("Sent"))
        case .perpsOpenLong:
            return makeTrade(.long, mode: .open, colors: UIColor.air.greenGradient)
        case .perpsOpenShort:
            return makeTrade(.short, mode: .open, colors: UIColor.air.redGradient)
        case .perpsClose:
            let closing = PerpsPositionClosing(invested: PerpsFormatting.money("100"), currentValue: PerpsFormatting.money("130"),
                                               entryPrice: PerpsFormatting.money("64845"))
            return makeTrade(.long, mode: .close(closing), colors: UIColor.air.greenGradient)
        case .perpsWithdrawal:
            return .init(title: lang("Confirm"),
                         header: PerpsWithdrawalConfirmationHeader(amount: TokenAmount(494_771_149, PerpsFormatting.hyperliquidUsdc),
                                                                   title: lang("You Receive"), accessibilityPrefix: "futures_withdrawal_authentication"),
                         // The withdrawal goes on after the passcode, as its banner then shows
                         colors: UIColor.air.greenGradient,
                         toastTitle: L10n.perpsWithdrawing(amount: "494.77 USDC"))
        }
    }

    private static func makeEarn(title: String, amount: TokenAmount, isIncoming: Bool, caption: String, colors: [UIColor],
                                 toastTitle: String) -> SuccessToastSample {
        .init(title: title,
              header: SampleConfirmationHeader(assets: [.token(amount.token)], title: .amount(amount, shouldShowPlus: isIncoming),
                                               caption: caption, subject: amount.formatted(.defaultAdaptive, roundHalfUp: false)),
              colors: colors, toastTitle: toastTitle)
    }

    private static func makeTrade(_ direction: PerpsTradeDirection, mode: PerpsOrderReviewDisplayData.Mode,
                                  colors: [UIColor]) -> SuccessToastSample {
        let token = PerpsStore.shared.asset(named: "BTC").map { PerpsFormatting.token($0) }
            ?? ApiToken(tokenId: "perps/sample-btc", name: "Bitcoin", symbol: "BTC", decimals: 8, chain: .hyperliquid)
        let margin = mode.operation == .close ? 130.0 : 100.0
        var data = PerpsOrderReviewDisplayData(token: token, direction: direction, leverage: 10, margin: .fromDouble(margin, .USD),
                                               positionSize: PerpsFormatting.money("1000"), price: PerpsFormatting.money("64845"),
                                               liquidationPrice: PerpsFormatting.money("58360"), paymentAmount: "100 USDC",
                                               paymentToken: PerpsFormatting.usdc)
        data.mode = mode
        // The order goes on after the passcode, so its toast says what it has set out to do
        var header = PerpsTradeConfirmationHeader(data: data)
        header.namesPositionInToast = false
        return .init(title: lang("Confirm"), header: header, colors: colors, toastTitle: data.startedTitle)
    }

    /// Three My Wallet Cards, whose pictures the cards' CDN serves
    private static func makeCards() -> [ApiNft] {
        [1634, 629, 170].compactMap { id in
            let object: [String: Any] = [
                "index": id, "name": "My Wallet Card #\(id)", "address": "EQSampleCard\(id)", "collectionName": "My Wallet Cards",
                "image": "https://static.mytonwallet.org/cards/v2/cards/\(id).webp", "isOnSale": false,
            ]
            return (try? JSONSerialization.data(withJSONObject: object)).flatMap { try? JSONDecoder().decode(ApiNft.self, from: $0) }
        }
    }
}

/// The header of an action that keeps its own header internal, drawn from the parts that header uses
private struct SampleConfirmationHeader: ConfirmationContent {
    enum Title {
        /// Signed by the amount, or with a plus when `shouldShowPlus`
        case amount(TokenAmount, shouldShowPlus: Bool = false)
        case text(String, emphasized: String?)
        case nftName(String)
    }

    let assets: [ConfirmationAsset]
    let title: Title
    var caption: String?
    /// What the compact header and the toast name, before `joiner` and `destination`
    let subject: String
    var destination: String?
    var joiner = lang("to")

    var body: some View {
        ConfirmationHero {
            ConfirmationAssetIcons(assets)
        } title: {
            switch title {
            case .amount(let amount, let shouldShowPlus):
                ConfirmationAmountTitle(amount, shouldShowPlus: shouldShowPlus, shouldShowMinus: true)
            case .text(let text, let emphasized):
                ConfirmationTitle(text, emphasized: emphasized)
            case .nftName(let name):
                ConfirmationTitle(nftName: name)
            }
        } caption: {
            if let caption {
                Text(caption)
                    .textStyle(.body, scaling: .dynamic)
            }
        }
    }

    var compactRepresentation: some View {
        CompactActionSummary {
            compactIcon
        } label: {
            makeLabel(.body, emphasized: .bodyEmphasized)
        }
    }

    var toastRepresentation: some View {
        SuccessToastSummary(makeLabel(.successToast, emphasized: .successToast)) {
            SuccessToastAssets(assets)
        }
    }

    @ViewBuilder
    private var compactIcon: some View {
        switch assets.first {
        case .token(let token)?:
            WUIIconViewToken(token: token, isWalletView: false, showldShowChain: false, size: 20, chainSize: 0,
                             chainBorderWidth: 0, chainHorizontalOffset: 0, chainVerticalOffset: 0)
        case .nft(let nft?)?:
            NftImage(nft: nft, animateIfPossible: false)
                .clipShape(RoundedRectangle(cornerRadius: 5))
        default:
            EmptyView()
        }
    }

    private func makeLabel(_ regular: WTextStyle, emphasized: WTextStyle) -> Text {
        let subject = Text(subject).textStyle(emphasized, content: .technical)
        guard let destination else { return subject }
        return subject
            + Text(verbatim: " \(joiner) ").textStyle(regular)
            + Text(destination).textStyle(emphasized, content: .technical)
    }
}

/// A swap's header, as the internal one of UISwap draws it
private struct SampleSwapHeader: ConfirmationContent {
    let from: TokenAmount
    let to: TokenAmount

    var body: some View {
        SwapOverviewView(fromAmount: from, toAmount: to)
            .padding(.bottom, 12)
    }

    var compactRepresentation: some View {
        CompactActionSummary {
            makeIcon(from.token)
        } label: {
            HStack(spacing: 4) {
                Text(from.formatted(.defaultAdaptive, roundHalfUp: false))
                    .textStyle(.bodyEmphasized, content: .technical)
                Image(systemName: "arrow.right")
                    .textStyle(.footnoteEmphasized, content: .technical)
                Text(to.formatted(.defaultAdaptive, roundHalfUp: false))
                    .textStyle(.bodyEmphasized, content: .technical)
                makeIcon(to.token)
                    .frame(width: 20, height: 20)
            }
        }
    }

    var toastRepresentation: some View {
        SuccessToastSummary(
            Text(from.formatted(.defaultAdaptive, roundHalfUp: false)).textStyle(.successToast, content: .technical)
            + Text(verbatim: " ") + Text(Image(systemName: "arrow.right")) + Text(verbatim: " ")
            + Text(to.formatted(.defaultAdaptive, roundHalfUp: false)).textStyle(.successToast, content: .technical)
        ) {
            SuccessToastAssets([.token(from.token), .token(to.token)])
        }
    }

    private func makeIcon(_ token: ApiToken) -> some View {
        WUIIconViewToken(token: token, isWalletView: false, showldShowChain: false, size: 20, chainSize: 0,
                         chainBorderWidth: 0, chainHorizontalOffset: 0, chainVerticalOffset: 0)
    }
}
#endif
