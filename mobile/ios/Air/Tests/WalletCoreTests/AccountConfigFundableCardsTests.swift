import Foundation
import Testing
import WalletContext
@testable import WalletCore

private let MY_ADDRESS = "EQCFVNlRb-NHHDQfv3Q9xvDXBLJlay855_xREsq5ZDX6KN-w"
private let USDT_ADDRESS = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"

@MainActor
@Suite("Account config fundable cards", .serialized)
struct AccountConfigFundableCardsTests {
    private let serverCards = ApiCardsInfo(byType: [
        .standard: ApiCardInfo(all: 611, notMinted: 8, price: 14.99),
    ])

    private func withCardMintingPreset<T>(_ enabled: Bool, _ body: () throws -> T) rethrows -> T {
        let key = DebugPromotionPreset.cardMintingUserDefaultsKey
        let previous = UserDefaults.standard.object(forKey: key)
        UserDefaults.standard.set(enabled, forKey: key)
        defer {
            if let previous {
                UserDefaults.standard.set(previous, forKey: key)
            } else {
                UserDefaults.standard.removeObject(forKey: key)
            }
        }
        return try body()
    }

    private func config(withServerCards cards: ApiCardsInfo?) -> AccountConfig {
        let store = AccountConfigStore()
        let accountId = UUID().uuidString
        store.walletCore(event: .updateAccountConfig(
            ApiUpdate.UpdateAccountConfig(accountId: accountId, accountConfig: ApiAccountConfig(cardsInfo: cards))
        ))
        store.refreshDebugOverrides()
        return store.for(accountId: accountId)
    }

    @Test
    func debugPresetRendersItsOwnCardsWhileTheFundableCopyStaysOnTheServerPayload() {
        let withoutPreset = withCardMintingPreset(false) { config(withServerCards: serverCards) }
        #expect(withoutPreset.cardsInfo == serverCards)
        #expect(withoutPreset.fundableCardsInfo.cards == serverCards)

        let withPreset = withCardMintingPreset(true) { config(withServerCards: serverCards) }
        #expect(withPreset.cardsInfo == DebugPromotionPreset.cardMintingCardsInfo)
        #expect(withPreset.fundableCardsInfo.cards == serverCards)
        #expect(withPreset.fundableCardsInfo[.standard]?.price == 14.99)
    }

    @Test
    func aWalletWithoutServerCardsKeepsAnEmptyFundableCopyUnderThePreset() {
        let config = withCardMintingPreset(true) { config(withServerCards: nil) }
        #expect(config.cardsInfo == DebugPromotionPreset.cardMintingCardsInfo)
        #expect(config.fundableCardsInfo.cards == nil)
        #expect(config.fundableCardsInfo[.standard] == nil)
    }

    @Test
    func aLaterServerPayloadReplacesTheFundableCopyWhileThePresetKeepsRendering() {
        withCardMintingPreset(true) {
            let store = AccountConfigStore()
            let accountId = UUID().uuidString
            store.walletCore(event: .updateAccountConfig(
                ApiUpdate.UpdateAccountConfig(accountId: accountId, accountConfig: ApiAccountConfig(cardsInfo: serverCards))
            ))
            let soldOut = ApiCardsInfo(byType: [.standard: ApiCardInfo(all: 611, notMinted: 0, price: 14.99)])
            store.walletCore(event: .updateAccountConfig(
                ApiUpdate.UpdateAccountConfig(accountId: accountId, accountConfig: ApiAccountConfig(cardsInfo: soldOut))
            ))
            let config = store.for(accountId: accountId)
            #expect(config.fundableCardsInfo.cards == soldOut)
            #expect(config.cardsInfo == DebugPromotionPreset.cardMintingCardsInfo)
        }
    }

    @Test
    func theServerPaymentTokenReachesTheFundableCopyWhileThePresetKeepsRendering() {
        withCardMintingPreset(true) {
            let store = AccountConfigStore()
            let accountId = UUID().uuidString
            let usdtCards = ApiCardsInfo(byType: [.standard: ApiCardInfo(all: 611, notMinted: 8, price: 14.99, tokenAddress: USDT_ADDRESS)])
            store.walletCore(event: .updateAccountConfig(
                ApiUpdate.UpdateAccountConfig(accountId: accountId, accountConfig: ApiAccountConfig(cardsInfo: usdtCards))
            ))
            let config = store.for(accountId: accountId)
            #expect(config.fundableCardsInfo[.standard]?.tokenAddress == USDT_ADDRESS)
            #expect(config.fundableCardsInfo[.standard]?.paymentTokenId == TON_USDT_TOKEN_ID)
            #expect(config.cardsInfo == DebugPromotionPreset.cardMintingCardsInfo)

            store.walletCore(event: .updateAccountConfig(
                ApiUpdate.UpdateAccountConfig(accountId: accountId, accountConfig: ApiAccountConfig(cardsInfo: serverCards))
            ))
            let updated = store.for(accountId: accountId)
            #expect(updated.fundableCardsInfo[.standard]?.tokenAddress == nil)
            #expect(updated.fundableCardsInfo[.standard]?.paymentTokenId == nil)
        }
    }

    @Test
    func anAddressAloneCanOnlyNameUsdt() throws {
        let json = #"""
        {"cardsInfo":{
          "standard":{"all":10,"notMinted":5,"price":19.99},
          "silver":{"all":10,"notMinted":5,"price":29.99,"tokenAddress":null},
          "gold":{"all":10,"notMinted":5,"price":0.29,"tokenAddress":"EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"},
          "platinum":{"all":10,"notMinted":5,"price":1799,"tokenAddress":""},
          "black":{"all":10,"notMinted":5,"price":16.99,"tokenAddress":123}
        },"isMfaEnabled":true}
        """#
        let config = try JSONDecoder().decode(ApiAccountConfig.self, from: Data(json.utf8))
        #expect(config.isMfaEnabled == true)
        let cards = try #require(config.cardsInfo)
        #expect(cards[.standard]?.tokenAddress == nil)
        #expect(cards[.standard]?.paymentTokenId == nil)
        #expect(cards[.silver]?.tokenAddress == nil)
        #expect(cards[.silver]?.paymentTokenId == nil)
        #expect(cards[.gold]?.tokenAddress == USDT_ADDRESS)
        #expect(cards[.gold]?.paymentTokenId == TON_USDT_TOKEN_ID)
        #expect(cards[.platinum]?.tokenAddress == "")
        #expect(cards[.platinum]?.paymentTokenId == nil)
        #expect(cards[.black]?.price == 16.99)
        #expect(cards[.black]?.tokenAddress == nil)
        #expect(cards[.black]?.paymentTokenId == nil)
        #expect(try JSONDecoder().decode(ApiCardsInfo.self, from: JSONEncoder().encode(cards)) == cards)

        var card = ApiCardInfo(all: 10, notMinted: 5, price: 19.99, tokenAddress: USDT_ADDRESS)
        #expect(card.paymentTokenId == TON_USDT_TOKEN_ID)
        for tokenAddress in [
            MY_ADDRESS,
            "EQAvlWFDxGF2lXm67y4yzC17wYKD9A0guwPkMs1gOsM__NOT",
            "0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe",
            TON_USDT_TOKEN_ID,
        ] {
            card.tokenAddress = tokenAddress
            #expect(card.paymentTokenId == nil)
        }
    }

    @Test
    func nativeAndLegacyCardPaymentsAreMutuallyExclusiveEvenAfterCaching() throws {
        let json = #"""
        {
          "standard":{"all":10,"notMinted":5,"price":1.25,"paymentTokenId":"ton:native"},
          "silver":{"all":10,"notMinted":5,"price":1,"paymentTokenId":"ton:native","tokenAddress":null},
          "gold":{"all":10,"notMinted":5,"price":2,"paymentTokenId":"ton:native","tokenAddress":"\#(USDT_ADDRESS)"},
          "platinum":{"all":10,"notMinted":5,"price":3,"paymentTokenId":"eth:native","tokenAddress":"\#(USDT_ADDRESS)"},
          "black":{"all":10,"notMinted":5,"price":4,"paymentTokenId":null,"tokenAddress":"\#(USDT_ADDRESS)"}
        }
        """#
        let cards = try JSONDecoder().decode(ApiCardsInfo.self, from: Data(json.utf8))
        let cached = try JSONDecoder().decode(ApiCardsInfo.self, from: JSONEncoder().encode(cards))
        for snapshot in [cards, cached] {
            #expect(snapshot[.standard]?.paymentTokenId == TONCOIN_TOKEN_ID)
            for type: ApiMwCardType in [.silver, .gold, .platinum, .black] {
                #expect(snapshot[type]?.paymentTokenId == nil)
            }
        }
    }

    @Test
    func thePaymentTokenAddressIsTheUsdtMaster() {
        #expect(ApiCardInfo.paymentTokenAddress == USDT_ADDRESS)
    }

    @Test
    func priceAmountRoundsHalfUpFromTheShortestDecimalForm() {
        let examples: [(price: Double, decimals: Int, amount: BigInt?)] = [
            (19.99, 6, 19_990_000),
            (19.99, 9, 19_990_000_000),
            (29.99, 6, 29_990_000),
            (0.29, 6, 290_000),
            (1799, 6, 1_799_000_000),
            (16.99, 9, 16_990_000_000),
            (1.0000005, 6, 1_000_001),
            (1.0000004, 6, 1_000_000),
            (0.0000004, 6, nil),
            (0, 6, nil),
            (-19.99, 6, nil),
            (.nan, 6, nil),
            (.infinity, 6, nil),
        ]
        for example in examples {
            let card = ApiCardInfo(all: 10, notMinted: 5, price: example.price)
            #expect(card.priceAmount(decimals: example.decimals) == example.amount)
        }
    }
}
