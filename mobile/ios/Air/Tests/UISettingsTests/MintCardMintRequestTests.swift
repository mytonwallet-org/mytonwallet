import Foundation
import Testing
import WalletContext
@testable import UISettings
@testable import WalletCore

private let MY_ADDRESS = "EQCFVNlRb-NHHDQfv3Q9xvDXBLJlay855_xREsq5ZDX6KN-w"
private let USDT_ADDRESS = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"

@MainActor
@Suite("Mint request pricing", .serialized)
struct MintCardMintRequestTests {
    /// MY as the backend token list describes it, a token cards are not paid in
    private var mycoin: ApiToken {
        ApiToken(tokenId: MYCOIN_TOKEN_ID, name: "My Wallet Coin", symbol: "MY", decimals: 9, chain: .ton, tokenAddress: MY_ADDRESS)
    }

    private var usdt: ApiToken {
        ApiToken(tokenId: TON_USDT_TOKEN_ID, name: "Tether USD", symbol: "USD₮", decimals: 6, chain: .ton, tokenAddress: USDT_ADDRESS)
    }

    private func tokenList(_ tokens: [ApiToken]) -> (String) -> ApiToken? {
        { tokenId in tokens.first { $0.tokenId == tokenId } }
    }

    private var allTokens: (String) -> ApiToken? { tokenList([mycoin, usdt]) }

    private func fundable(_ cards: ApiCardsInfo?) -> FundableCardsInfo {
        FundableCardsInfo(cards)
    }

    private func onSale(price: Double, tokenAddress: String? = USDT_ADDRESS, notMinted: Int = 8, all: Int = 611) -> ApiCardsInfo {
        ApiCardsInfo(byType: [.standard: ApiCardInfo(all: all, notMinted: notMinted, price: price, tokenAddress: tokenAddress)])
    }

    private func mintRequest(price: Double, tokenAddress: String? = USDT_ADDRESS) -> MintCardMintRequest? {
        MintCardMintRequest(cards: fundable(onSale(price: price, tokenAddress: tokenAddress)), type: .standard, tokenById: allTokens)
    }

    @Test
    func gaslessIsOnOnlyWhenTheConfigSaysTrue() throws {
        for (value, expected) in [(true as Any, true as Bool?), (false, false), ("yes", nil)] {
            let config = try JSONSerialization.decode(ApiAccountConfig.self, from: ["isMintGaslessEnabled": value] as [String: Any])
            #expect(config.isMintGaslessEnabled == expected)
        }
        #expect(try JSONSerialization.decode(ApiAccountConfig.self, from: [String: Any]()).isMintGaslessEnabled == nil)
    }

    @Test
    func aTierSoldOutRepricedOrRetokenedSinceThePressIsNoLongerOffered() throws {
        let request = try #require(mintRequest(price: 19.99))
        #expect(request.isStillOffered(by: fundable(onSale(price: 19.99)), tokenById: allTokens))
        #expect(!request.isStillOffered(by: fundable(onSale(price: 24.99)), tokenById: allTokens))
        #expect(!request.isStillOffered(by: fundable(onSale(price: 19.99, notMinted: 0)), tokenById: allTokens))
        #expect(!request.isStillOffered(by: fundable(nil), tokenById: allTokens))
        #expect(!request.isStillOffered(by: fundable(onSale(price: 19.99, tokenAddress: MY_ADDRESS)), tokenById: allTokens))
    }

    @Test
    func aTierPricedInUsdtSendsUsdt() throws {
        let request = try #require(mintRequest(price: 14.99))
        #expect(request.amount == 14_990_000)
        #expect(request.token.tokenId == TON_USDT_TOKEN_ID)
        #expect(request.token.symbol == "USD₮")
        #expect(request.tokenAddress == USDT_ADDRESS)
        #expect(request.cardType == .standard)
    }

    @Test
    func nativePriceUsesNanoAndRequiresTheFeeOnTopWithoutSwapping() throws {
        let json = #"{"standard":{"all":10,"notMinted":5,"price":1.250000001,"paymentTokenId":"ton:native"}}"#
        let cards = try JSONDecoder().decode(ApiCardsInfo.self, from: Data(json.utf8))
        let request = try #require(MintCardMintRequest(cards: fundable(cards), type: .standard, tokenById: tokenList([usdt, .TONCOIN])))
        #expect(request.token.tokenId == TONCOIN_TOKEN_ID)
        #expect(request.tokenAddress == nil)
        #expect(request.amount == 1_250_000_001)
        let price = MintCardPurchaseState(cardInfo: cards[.standard], token: .TONCOIN)
        #expect(price.title == L10n.upgradeForAmountCurrency(amount: "1.250000001", currency: "GRAM"))
        #expect(request.nextStep(balances: [:]) == .insufficientBalance)
        #expect(!request.isAwaitingSwap(balances: [:], until: .distantFuture))
        #expect(request.nextStep(balances: [TONCOIN_TOKEN_ID: 1_265_000_000]) == .insufficientFee)
        #expect(request.nextStep(balances: [TONCOIN_TOKEN_ID: 1_265_000_001]) == .submit)
        let submission = MintCardSubmission(account: .sampleMnemonic, request: request)
        let options = submission.transferOptions(enclaveToken: nil)
        let wire = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(options)) as? [String: Any])
        #expect(wire["tokenAddress"] == nil)
        #expect(wire["mintCardType"] as? String == "standard")
        #expect(wire["amount"] as? String == "bigint:1250000001")
        #expect(options.toAddress == MINT_CARD_ADDRESS)
        #expect(options.payload == .comment(text: MINT_CARD_COMMENT, shouldEncrypt: false))
        #expect(options.isGasless != true)
    }

    @Test
    func aCurrencyChangeCannotReuseTheSameBaseUnitAmount() throws {
        let json = #"{"all":10,"notMinted":5,"price":0.001,"paymentTokenId":"ton:native"}"#
        let card = try JSONDecoder().decode(ApiCardInfo.self, from: Data(json.utf8))
        let shown = try #require(MintCardPayment(cardInfo: card, token: .TONCOIN))
        let request = try #require(mintRequest(price: 1))
        #expect(shown.amount == request.amount)
        #expect(!request.matches(shown))
        let changed = fundable(ApiCardsInfo(byType: [.standard: card]))
        #expect(!request.isStillOffered(by: changed, tokenById: tokenList([usdt, .TONCOIN])))
    }

    @Test
    func roundsThePriceToTheExactAmountTheBackendMatches() throws {
        let examples: [(price: Double, usdt: BigInt)] = [
            (19.99, 19_990_000),
            (29.99, 29_990_000),
            (0.29, 290_000),
            (1799, 1_799_000_000),
            (16.99, 16_990_000),
        ]
        for example in examples {
            #expect(mintRequest(price: example.price)?.amount == example.usdt)
        }
    }

    @Test
    func refusesWhenTheTokenListLacksUsdt() {
        let usdtCards = fundable(onSale(price: 14.99))
        #expect(MintCardMintRequest(cards: usdtCards, type: .standard, tokenById: tokenList([mycoin])) == nil)
        #expect(MintCardMintRequest(cards: usdtCards, type: .standard, tokenById: { _ in nil }) == nil)
        // A lookup that answers with another token cannot price the tier in it
        #expect(MintCardMintRequest(cards: usdtCards, type: .standard, tokenById: { _ in mycoin }) == nil)
    }

    @Test
    func refusesATierThatNamesNoTokenOrMy() {
        for tokenAddress in [nil, MY_ADDRESS] {
            let cards = fundable(onSale(price: 14.99, tokenAddress: tokenAddress))
            #expect(MintCardMintRequest(cards: cards, type: .standard, tokenById: allTokens) == nil)
            #expect(MintCardMintRequest(cards: cards, type: .standard, tokenById: { _ in mycoin }) == nil)
        }
    }

    @Test
    func refusesAnyOtherJettonAddress() {
        let notcoin = "EQAvlWFDxGF2lXm67y4yzC17wYKD9A0guwPkMs1gOsM__NOT"
        let usdtRawForm = "0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe"
        for tokenAddress in ["", notcoin, usdtRawForm, "ton:\(USDT_ADDRESS)"] {
            let anyToken: (String) -> ApiToken? = { tokenId in
                ApiToken(tokenId: tokenId, name: "Any", symbol: "ANY", decimals: 9, chain: .ton, tokenAddress: tokenAddress)
            }
            #expect(mintRequest(price: 14.99, tokenAddress: tokenAddress) == nil)
            #expect(MintCardMintRequest(cards: fundable(onSale(price: 14.99, tokenAddress: tokenAddress)), type: .standard, tokenById: anyToken) == nil)
        }
    }

    /// The reason `FundableCardsInfo` exists. The debug preset prices the standard card at 50 USD₮
    /// against a live campaign charging 14.99 USD₮, and the backend refunds a payment it does not
    /// match minus the fee, so a transfer priced from the preset costs the tester real money.
    @Test
    func aWalletShowingThePresetStillPaysTheServerPrice() throws {
        let key = DebugPromotionPreset.cardMintingUserDefaultsKey
        let previous = UserDefaults.standard.object(forKey: key)
        UserDefaults.standard.set(true, forKey: key)
        defer {
            if let previous {
                UserDefaults.standard.set(previous, forKey: key)
            } else {
                UserDefaults.standard.removeObject(forKey: key)
            }
        }

        let store = AccountConfigStore()
        let accountId = UUID().uuidString
        store.walletCore(event: .updateAccountConfig(
            ApiUpdate.UpdateAccountConfig(accountId: accountId, accountConfig: ApiAccountConfig(cardsInfo: onSale(price: 14.99)))
        ))
        let config = store.for(accountId: accountId)

        let presetCard = try #require(config.cardsInfo?[.standard])
        #expect(presetCard.price == 50)
        #expect(presetCard.paymentTokenId == TON_USDT_TOKEN_ID)

        let request = try #require(MintCardMintRequest(cards: config.fundableCardsInfo, type: .standard, tokenById: allTokens))
        #expect(request.token.tokenId == TON_USDT_TOKEN_ID)
        #expect(request.tokenAddress == USDT_ADDRESS)
        #expect(request.amount == 14_990_000)
    }

    @Test
    func refusesAWalletTheServerSentNoCardsFor() {
        #expect(MintCardMintRequest(cards: fundable(nil), type: .standard, tokenById: allTokens) == nil)
        #expect(MintCardMintRequest(cards: fundable(ApiCardsInfo()), type: .standard, tokenById: allTokens) == nil)
    }

    @Test
    func refusesATierTheCampaignIsNotSelling() {
        #expect(MintCardMintRequest(cards: fundable(onSale(price: 14.99)), type: .gold, tokenById: allTokens) == nil)
        #expect(MintCardMintRequest(cards: fundable(onSale(price: 14.99, notMinted: 0)), type: .standard, tokenById: allTokens) == nil)
        #expect(MintCardMintRequest(cards: fundable(onSale(price: 14.99, all: 0)), type: .standard, tokenById: allTokens) == nil)
    }

    @Test
    func refusesAPriceThatCannotBecomeAnAmount() {
        for price in [0, -1, Double.nan, .infinity, 1e-12] {
            #expect(mintRequest(price: price) == nil)
        }
        // Half a unit of USD₮ rounds up to one, a smaller fraction rounds down to none
        #expect(mintRequest(price: 0.0000005)?.amount == 1)
        #expect(mintRequest(price: 0.0000004) == nil)
    }

    private func swapPrefill(_ step: MintCardUpgradeStep) -> (tokenId: String, amount: Double)? {
        guard case .swap(let buying) = step else { return nil }
        return (buying.type.tokenId, buying.doubleValue)
    }

    @Test
    func aShortfallInUsdtSwapsTonForTheMissingUsdtWithAReserve() throws {
        let request = try #require(mintRequest(price: 14.99))
        let balances: [String: BigInt] = [TON_USDT_TOKEN_ID: 10_990_000, MYCOIN_TOKEN_ID: 1_000_000_000_000, TONCOIN_TOKEN_ID: 1_000_000_000]
        // 4 USD₮ short, plus 5%
        #expect(request.nextStep(balances: balances) == .swap(buying: TokenAmount(4_200_000, usdt)))
        let prefill = try #require(swapPrefill(request.nextStep(balances: balances)))
        #expect(prefill.tokenId == TON_USDT_TOKEN_ID)
        #expect(prefill.amount == 4.2)
        // 14.99 USD₮ short, plus 5%
        let emptyPrefill = try #require(swapPrefill(request.nextStep(balances: [TONCOIN_TOKEN_ID: 1_000_000_000])))
        #expect(emptyPrefill.tokenId == TON_USDT_TOKEN_ID)
        #expect(emptyPrefill.amount == 15.7395)
    }

    @Test
    func enoughOfThePaymentTokenNeedsTonForTheFeeBeforeSubmitting() throws {
        let request = try #require(mintRequest(price: 14.99))
        #expect(request.nextStep(balances: [TON_USDT_TOKEN_ID: 14_990_000]) == .insufficientFee)
        #expect(request.nextStep(balances: [TON_USDT_TOKEN_ID: 14_990_000, TONCOIN_TOKEN_ID: 32_999_999]) == .insufficientFee)
        #expect(request.nextStep(balances: [TON_USDT_TOKEN_ID: 14_990_000, TONCOIN_TOKEN_ID: 33_000_000]) == .submit)
    }

    @Test
    func waitsForASentSwapOnlyWhileThePaymentTokenIsShortAndTheMinuteLasts() throws {
        let request = try #require(mintRequest(price: 14.99, tokenAddress: USDT_ADDRESS))
        let sentAt = Date(timeIntervalSince1970: 1_800_000_000)
        let deadline = sentAt.addingTimeInterval(60)
        let short: [String: BigInt] = [TON_USDT_TOKEN_ID: 10_990_000, TONCOIN_TOKEN_ID: 1_000_000_000]
        #expect(request.isAwaitingSwap(balances: short, until: deadline, now: sentAt))
        #expect(request.isAwaitingSwap(balances: short, until: deadline, now: sentAt.addingTimeInterval(59)))
        // The minute is over, even though the tokens never arrived
        #expect(!request.isAwaitingSwap(balances: short, until: deadline, now: deadline))
        // The swapped tokens arrived
        #expect(!request.isAwaitingSwap(balances: [TON_USDT_TOKEN_ID: 14_990_000], until: deadline, now: sentAt))
        // A swap left unsent sets no deadline
        #expect(!request.isAwaitingSwap(balances: short, until: nil, now: sentAt))
    }
}

/// What a wallet short of TON does once the SDK has checked the mint transfer with gasless allowed. The drafts are the
/// JSON the SDK returns: 0.03 USD₮ is what `/diesel/estimate` quotes for a jetton transfer.
@Suite("Gasless mint step")
struct MintCardGaslessStepTests {
    private static let availableDiesel: [String: Any] = [
        "status": "available", "amount": "bigint:30000", "nativeAmount": "bigint:18000000",
        "remainingFee": "bigint:0", "realFee": "bigint:3000000",
    ]
    /// The SDK sends the native amounts with every status; these steps read only the status
    private static func dieselWithoutAmount(_ status: String) -> [String: Any] {
        ["status": status, "nativeAmount": "bigint:0", "remainingFee": "bigint:0", "realFee": "bigint:0"]
    }
    private static let gaslessFee: [String: Any] = [
        "isGasless": true, "canTransferFullBalance": false,
        "fullFee": ["precision": "lessThan", "terms": ["token": "bigint:30000"], "nativeSum": "bigint:18000000"],
        "realFee": ["precision": "approximate", "terms": ["token": "bigint:30000"], "nativeSum": "bigint:3000000"],
    ]

    private func step(_ draft: [String: Any]) throws -> MintCardGaslessStep {
        MintCardGaslessStep(draft: try JSONSerialization.decode(ApiCheckTransactionDraftResult.self, from: draft))
    }

    @Test @MainActor
    func paysTheFeeInTheTokenWhenTheDieselIsAvailable() throws {
        guard case .submitGasless(let diesel, let fee) = try step(["diesel": Self.availableDiesel, "explainedFee": Self.gaslessFee])
        else { Issue.record("expected a gasless submit"); return }
        #expect(diesel.tokenAmount == 30_000)
        #expect(fee.realFee?.nativeSum == 3_000_000)

        let card = ApiCardInfo(all: 10, notMinted: 2, price: 19.99, tokenAddress: USDT_ADDRESS)
        let cards = FundableCardsInfo(ApiCardsInfo(byType: [.gold: card]))
        let usdt = ApiToken(tokenId: TON_USDT_TOKEN_ID, name: "Tether USD", symbol: "USD₮", decimals: 6, chain: .ton, tokenAddress: USDT_ADDRESS)
        let request = try #require(MintCardMintRequest(cards: cards, type: .gold, tokenById: { _ in usdt }))
        let submission = MintCardSubmission(account: .sampleMnemonic, request: request, diesel: diesel, explainedFee: fee)
        let options = submission.transferOptions(enclaveToken: nil)
        #expect(options.mintCardType == .gold)
        #expect(options.tokenAddress == USDT_ADDRESS)
        #expect(options.amount == 19_990_000)
        #expect(options.dieselAmount == 30_000)
        #expect(options.isGasless == true)
    }

    @Test
    func paysInStarsWhenTheSdkOffersThem() throws {
        var stars = Self.availableDiesel
        stars["status"] = "stars-fee"
        stars["amount"] = "bigint:2"
        guard case .submitGasless(let diesel, _) = try step(["diesel": stars, "explainedFee": Self.gaslessFee])
        else { Issue.record("expected a gasless submit"); return }
        #expect(diesel.starsAmount == 2)
        #expect(diesel.tokenAmount == nil)
    }

    @Test
    func namesTheFeeWhenTheTokenCoversTheCardButNotTheFee() throws {
        let result = try step(["diesel": Self.availableDiesel, "explainedFee": Self.gaslessFee, "error": "InsufficientBalance"])
        #expect(result == .insufficientForGaslessFee(fee: 30_000))
    }

    @Test
    func namesNoFeeWhenTheStarsFeeLeavesTheTokenShort() throws {
        var stars = Self.availableDiesel
        stars["status"] = "stars-fee"
        stars["amount"] = "bigint:2"
        #expect(try step(["diesel": stars, "explainedFee": Self.gaslessFee, "error": "InsufficientBalance"]) == .insufficientForGaslessFee(fee: nil))
    }

    @Test
    func asksToTopUpTonWhenNoDieselIsOffered() throws {
        #expect(try step(["diesel": Self.dieselWithoutAmount("not-available"), "error": "InsufficientBalance"]) == .insufficientFee)
    }

    @Test
    func goesOnWithTonWhenTheEmulationFindsItEnough() throws {
        #expect(try step(["diesel": Self.dieselWithoutAmount("not-available")]) == .submit)
    }

    @Test
    func sendsTheUserToAuthorizeOrWaitForThePreviousFee() throws {
        #expect(try step(["diesel": Self.dieselWithoutAmount("not-authorized"), "error": "InsufficientBalance"]) == .authorizeDiesel)
        #expect(try step(["diesel": Self.dieselWithoutAmount("pending-previous"), "error": "InsufficientBalance"]) == .awaitingPreviousDiesel)
    }

    @Test
    func surfacesAnotherError() throws {
        #expect(try step(["error": "ServerError"]) == .error(.serverError))
    }
}
