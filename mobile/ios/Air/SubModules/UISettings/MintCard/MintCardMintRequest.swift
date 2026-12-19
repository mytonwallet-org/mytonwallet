import Foundation
import WalletContext
import WalletCore

private let NETWORK_FEE = BigInt(15_000_000)
private let JETTON_TRANSFER_AMOUNT = BigInt(18_000_000)
private let SWAP_AMOUNT_RESERVE_MULTIPLIER = BigInt(105)
/// How long the mint waits for the tokens of a top-up swap it sent before letting the user open another one
let MINT_CARD_SWAP_WAIT: TimeInterval = 60

/// How one tier is paid: its token, the jetton address the transfer names and the price in the token's smallest
/// units. The button label and the transfer price a tier with this same rule. They can still read different card
/// data: the label follows `AccountConfig.cardsInfo`, which the debug preset may replace, and the transfer follows
/// `FundableCardsInfo`.
struct MintCardPayment: Equatable {
    let token: ApiToken
    let tokenAddress: String?
    let amount: BigInt

    /// `nil` when the tier is not payable, `token` is not its payment token or the price is not a positive amount of it
    init?(cardInfo: ApiCardInfo, token: ApiToken?) {
        guard let tokenId = cardInfo.paymentTokenId,
              let token, token.tokenId == tokenId, token.chain == .ton,
              token.decimals == (tokenId == TONCOIN_TOKEN_ID ? 9 : 6),
              token.tokenAddress == nil || token.tokenAddress == cardInfo.tokenAddress,
              let amount = cardInfo.priceAmount(decimals: token.decimals)
        else { return nil }
        self.token = token
        self.tokenAddress = cardInfo.tokenAddress
        self.amount = amount
    }
}

/// Everything a mint transfer needs, fixed when the button is pressed. `MintCardPayment` decides the token, the
/// address and the amount.
///
/// It takes `FundableCardsInfo` rather than an `ApiCardsInfo`, so the debug promo preset cannot be
/// handed to it: the preset lives in `AccountConfig.cardsInfo`, which the sheet renders from, and
/// only WalletCore can produce the fundable copy. A refactor that reaches for the card property
/// nearest to hand gets a type error here rather than a transfer priced from invented numbers.
/// The token is the one the same server card names, looked up with `tokenById`.
struct MintCardMintRequest: Equatable, Sendable {
    let cardType: ApiMwCardType
    let token: ApiToken
    let tokenAddress: String?
    let amount: BigInt

    init?(cards: FundableCardsInfo, type: ApiMwCardType, tokenById: (String) -> ApiToken?) {
        guard let cardInfo = cards[type],
              cardInfo.all > 0, cardInfo.notMinted > 0,
              let tokenId = cardInfo.paymentTokenId,
              let payment = MintCardPayment(cardInfo: cardInfo, token: tokenById(tokenId))
        else { return nil }
        self.cardType = type
        self.token = payment.token
        self.tokenAddress = payment.tokenAddress
        self.amount = payment.amount
    }

    func matches(_ payment: MintCardPayment) -> Bool {
        token.tokenId == payment.token.tokenId && amount == payment.amount
    }

    /// Whether `cards` still sell this tier for the same amount of the same token, as when the request was made
    func isStillOffered(by cards: FundableCardsInfo, tokenById: (String) -> ApiToken?) -> Bool {
        guard let current = MintCardMintRequest(cards: cards, type: cardType, tokenById: tokenById) else { return false }
        return current.amount == amount && current.tokenAddress == tokenAddress
    }

    func nextStep(balances: [String: BigInt]) -> MintCardUpgradeStep {
        let balance = balances[token.tokenId] ?? 0
        if token.tokenId == TONCOIN_TOKEN_ID {
            guard balance >= amount else { return .insufficientBalance }
            return balance >= amount + NETWORK_FEE ? .submit : .insufficientFee
        }
        if balance < amount {
            return .swap(buying: TokenAmount((amount - balance) * SWAP_AMOUNT_RESERVE_MULTIPLIER / 100, token))
        }
        guard (balances[TONCOIN_TOKEN_ID] ?? 0) >= NETWORK_FEE + JETTON_TRANSFER_AMOUNT else { return .insufficientFee }
        return .submit
    }

    /// Whether the button waits for the tokens of a top-up swap that may still be on their way: until `deadline`,
    /// while the payment token is short. A press would otherwise open another swap.
    func isAwaitingSwap(balances: [String: BigInt], until deadline: Date?, now: Date = .now) -> Bool {
        guard tokenAddress != nil, let deadline, now < deadline else { return false }
        return (balances[token.tokenId] ?? 0) < amount
    }
}

/// What pressing the button leads to, given the balances at that moment
enum MintCardUpgradeStep: Equatable {
    /// Buy the payment token with TON: the shortfall plus a 5% reserve
    case swap(buying: TokenAmount)
    case insufficientBalance
    case insufficientFee
    case submit
}

/// What a wallet short of TON does next, once the SDK has checked the transfer with gasless allowed
enum MintCardGaslessStep: Equatable {
    /// Pay the fee in the payment token, or in Telegram stars
    case submitGasless(diesel: ApiFetchEstimateDieselResult, explainedFee: ExplainedTransferFee)
    /// The TON falls short of the fixed estimate the button checks first, but the emulated transfer finds it enough:
    /// the fee goes in TON
    case submit
    case authorizeDiesel
    case awaitingPreviousDiesel
    /// The payment token covers the card but not the card and its fee together. `nil` for a fee in stars, which takes
    /// no token: the token then falls short of the card itself.
    case insufficientForGaslessFee(fee: BigInt?)
    case insufficientFee
    case error(ApiAnyDisplayError)

    init(draft: ApiCheckTransactionDraftResult) {
        let diesel = draft.diesel
        switch diesel?.status {
        case .notAuthorized:
            self = .authorizeDiesel
            return
        case .pendingPrevious:
            self = .awaitingPreviousDiesel
            return
        default:
            break
        }
        guard let diesel, let explainedFee = draft.explainedFee, explainedFee.isGasless,
              diesel.status == .available || diesel.status == .starsFee else {
            switch draft.error {
            case nil: self = .submit
            case .insufficientBalance: self = .insufficientFee
            case let error?: self = .error(error)
            }
            return
        }
        if draft.error == .insufficientBalance {
            self = .insufficientForGaslessFee(fee: diesel.tokenAmount)
            return
        }
        self = .submitGasless(diesel: diesel, explainedFee: explainedFee)
    }
}
