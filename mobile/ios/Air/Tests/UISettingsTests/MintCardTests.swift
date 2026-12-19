import Testing
import UIKit
import WalletContext
import WalletCore
import WalletResources
@testable import UISettings

private let MY_ADDRESS = "EQCFVNlRb-NHHDQfv3Q9xvDXBLJlay855_xREsq5ZDX6KN-w"
private let USDT_ADDRESS = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"

@MainActor
@Suite("Mint card sheet", .serialized)
struct MintCardTests {
    init() {
        _ = WalletResourcesBundle.bundle.load()
    }

    private var mycoin: ApiToken {
        ApiToken(tokenId: MYCOIN_TOKEN_ID, name: "My Wallet Coin", symbol: "MY", decimals: 9, chain: .ton, tokenAddress: MY_ADDRESS)
    }

    private var usdt: ApiToken {
        ApiToken(tokenId: TON_USDT_TOKEN_ID, name: "Tether USD", symbol: "USD₮", decimals: 6, chain: .ton, tokenAddress: USDT_ADDRESS)
    }

    private var tokens: [String: ApiToken] {
        [MYCOIN_TOKEN_ID: mycoin, TON_USDT_TOKEN_ID: usdt]
    }

    @Test
    func discountDecodesOptionallyWithoutChangingTheServerPrice() throws {
        for discountJSON in ["", #", "discount": null"#, #", "discount": {"percent": 35, "isApplied": true}"#,
                             #", "discount": {"percent": 35, "isApplied": false}"#] {
            let card = try JSONDecoder().decode(ApiCardInfo.self, from: Data(
                "{\"all\":100,\"notMinted\":68,\"price\":1250,\"tokenAddress\":\"\(USDT_ADDRESS)\"\(discountJSON)}".utf8
            ))
            #expect(card.price == 1250)
            #expect(card.discount?.percent == (discountJSON.contains("percent") ? 35 : nil))
            if let discount = card.discount {
                #expect(discount.isApplied == discountJSON.contains("true"))
            }
            #expect(try JSONDecoder().decode(ApiCardInfo.self, from: JSONEncoder().encode(card)) == card)
            var withoutDiscount = card
            withoutDiscount.discount = nil
            #expect(MintCardPurchaseState(cardInfo: card, token: usdt).title == MintCardPurchaseState(cardInfo: withoutDiscount, token: usdt).title)
        }
    }

    @Test
    func discountTracksLiveConfigAndSelectionWithoutMovingTheFooter() {
        let view = MintCardView(frame: CGRect(x: 0, y: 0, width: 402, height: 500))
        var cards = DebugPromotionPreset.cardMintingCardsInfo
        view.configure(cardsInfo: cards, tokens: tokens)
        view.layoutIfNeeded()
        #expect(view.discountNotice.isHidden)
        let buttonFrame = view.upgradeButton.frame

        for isApplied in [true, false] {
            cards.byType[.standard]?.discount = .init(percent: 35, isApplied: isApplied)
            view.configure(cardsInfo: cards, tokens: tokens)
            view.layoutIfNeeded()
            let percent = "\(localizedIntegerString(35))%"
            let expected = isApplied
                ? L10n.congratsYourFirstCardComesAtPercentOff(card: lang("Standard Card"), percent: percent)
                : L10n.mostActiveUsersGetPercentOffTheirFirstCardTradeOrStakeToQualifyForNextTime(percent: percent, card: lang("Standard Card"))
            #expect(view.discountLabel.text == expected)
            #expect(!view.discountNotice.isHidden)
            #expect(view.discountLabel.isAccessibilityElement)
            #expect(view.upgradeButton.frame == buttonFrame)
            let scrollFrame = view.scrollView.frame
            let benefitsFrame = view.benefits.frame
            view.scrollView.contentOffset.y = 20
            for _ in 0..<4 {
                view.select(offset: 1, animated: false)
                view.layoutIfNeeded()
                // A tier without a discount has no notice and no room for one
                #expect(view.discountNotice.isHidden)
                #expect(view.footerBackground.frame.minY == view.upgradeButton.frame.minY - 48)
                #expect(view.scrollView.frame == scrollFrame)
                #expect(view.scrollView.contentOffset.y == 20)
                #expect(isStationary(view.benefits.frame.origin, benefitsFrame.origin))
            }
            view.select(offset: 1, animated: false)
            // Unseen until it rises in, which takes a shown screen
            #expect(view.discountNotice.alpha == (MintCardTransition.isMotionAllowed ? 0 : 1))
        }
        cards.byType[.standard]?.discount = nil
        view.configure(cardsInfo: cards, tokens: tokens)
        #expect(view.discountNotice.isHidden)
    }

    @Test
    func soldOutTierHidesItsDiscount() {
        let view = MintCardView(frame: CGRect(x: 0, y: 0, width: 402, height: 500))
        var cards = DebugPromotionPreset.cardMintingCardsInfo
        cards.byType[.standard]?.discount = .init(percent: 50, isApplied: true)
        view.configure(cardsInfo: cards, tokens: tokens)
        view.layoutIfNeeded()
        #expect(!view.discountNotice.isHidden)

        // Before the sale starts no cards are left either, and the discount still applies once it opens
        cards.byType[.standard]?.notMinted = 0
        cards.byType[.standard]?.startsAt = "2099-01-01T00:00:00Z"
        view.configure(cardsInfo: cards, tokens: tokens)
        view.layoutIfNeeded()
        #expect(!view.discountNotice.isHidden)

        cards.byType[.standard]?.startsAt = nil
        view.configure(cardsInfo: cards, tokens: tokens)
        view.layoutIfNeeded()
        #expect(view.upgradeButton.accessibilityLabel == lang("Unavailable"))
        #expect(view.discountNotice.isHidden)
    }

    @Test
    func discountWrapsOnResizeAndReleasesSpaceWhenHidden() {
        let view = MintCardView(frame: CGRect(x: 0, y: 0, width: 600, height: 874))
        var cards = DebugPromotionPreset.cardMintingCardsInfo
        cards.byType[.standard]?.discount = .init(percent: 50, isApplied: false)
        view.configure(cardsInfo: cards, tokens: tokens)
        for width in [600.0, 320, 402] {
            view.select(offset: -view.selectedPage, animated: false)
            view.frame.size.width = width
            view.layoutIfNeeded()
            #expect(view.discountNotice.frame.minX >= 16)
            #expect(view.discountNotice.frame.maxX <= width - 16)
            #expect(view.discountNotice.frame.maxY == view.upgradeButton.frame.minY - 8)
            #expect(view.scrollView.frame == view.bounds)
            #expect(view.footerBackground.frame.minY == view.discountNotice.frame.minY - 48)
            let discountInset = view.scrollView.contentInset.bottom
            let requiredHeight = view.discountLabel.sizeThatFits(CGSize(width: view.discountLabel.bounds.width, height: .greatestFiniteMagnitude)).height
            #expect(view.discountLabel.bounds.height >= requiredHeight)
            view.select(offset: 1, animated: false)
            view.layoutIfNeeded()
            #expect(view.discountNotice.isHidden)
            #expect(view.footerBackground.frame.minY == view.upgradeButton.frame.minY - 48)
            #expect(view.scrollView.contentInset.bottom < discountInset)
        }
    }

    @Test
    func everyBenefitCanScrollAboveTheFooterWithAndWithoutDiscount() {
        for (width, height) in [(320.0, 568.0), (393, 780), (402, 802), (600, 874)] {
            let view = MintCardView(frame: CGRect(x: 0, y: 0, width: width, height: height))
            var cards = DebugPromotionPreset.cardMintingCardsInfo
            for discount in [ApiCardInfo.Discount?.none, .init(percent: 50, isApplied: true), .init(percent: 50, isApplied: false)] {
                cards.byType[.standard]?.discount = discount
                view.configure(cardsInfo: cards, tokens: tokens)
                for _ in MintCardTypeInfo.ordered {
                    view.layoutIfNeeded()
                    let bottomOffset = max(0, view.scrollView.contentSize.height + view.scrollView.contentInset.bottom - view.scrollView.bounds.height)
                    view.scrollView.contentOffset.y = bottomOffset
                    let benefitsBottom = view.benefits.convert(CGPoint(x: 0, y: view.benefits.bounds.maxY), to: view).y
                    #expect(benefitsBottom <= view.footerBackground.frame.minY - 16 + 0.5)
                    #expect(!view.footerBackground.isUserInteractionEnabled)
                    view.select(offset: 1, animated: false)
                }
            }
        }
    }

    @Test
    func returningToTopCannotOverscroll() {
        let view = MintCardView(frame: CGRect(x: 0, y: 0, width: 402, height: 500))
        view.layoutIfNeeded()
        for topInset in [0.0, 24] {
            view.scrollView.contentInset.top = topInset
            view.scrollView.contentOffset.y = 60
            #expect(view.scrollView.contentOffset.y == 60)
            view.scrollView.contentOffset.y = -topInset - 40
            view.scrollView.layoutIfNeeded()
            let offset = view.scrollView.contentOffset.y
            #expect(offset == CGFloat(-topInset))
        }
    }

    @Test
    func projectedStopsWithinFiftyPointsSnapToTop() {
        let view = MintCardView(frame: CGRect(x: 0, y: 0, width: 402, height: 500))
        view.layoutIfNeeded()
        for topInset: CGFloat in [0, 24] {
            view.scrollView.contentInset.top = topInset
            for currentOffset: CGFloat in [10, 100] {
                view.scrollView.contentOffset.y = currentOffset
                for distance: CGFloat in [-20, 0, 49.9, 50, 50.1, 100] {
                    for velocity: CGFloat in [-1, 0, 1] {
                        var target = CGPoint(x: 7, y: -topInset + distance)
                        view.scrollViewWillEndDragging(view.scrollView, withVelocity: CGPoint(x: 0, y: velocity), targetContentOffset: &target)
                        #expect(target.x == 7)
                        #expect(target.y == (distance <= 50 ? -topInset : -topInset + distance))
                    }
                }
            }
        }
    }

    @Test
    func bottomOverscrollSurvivesLayoutButIsCorrectedAfterResize() {
        let view = MintCardView(frame: CGRect(x: 0, y: 0, width: 402, height: 500))
        view.layoutIfNeeded()
        let bottom = view.scrollView.contentSize.height + view.scrollView.contentInset.bottom - view.scrollView.bounds.height
        #expect(bottom > 0)
        #expect(view.scrollView.bounces)
        #expect(!view.scrollView.alwaysBounceVertical)
        view.scrollView.contentOffset.y = bottom + 40
        view.setNeedsLayout()
        view.layoutIfNeeded()
        #expect(view.scrollView.contentOffset.y == bottom + 40)

        view.frame.size.height = 1000
        view.layoutIfNeeded()
        let resizedBottom = max(0, view.scrollView.contentSize.height + view.scrollView.contentInset.bottom - view.scrollView.bounds.height)
        #expect(view.scrollView.contentOffset.y == resizedBottom)
    }

    @Test
    func swipeRequiresIntentAndSupportsFlicksAndRTL() {
        for rtl in [false, true] {
            let forward = rtl ? -1 : 1
            #expect(MintCardPagingGesture.selectionOffset(translation: -30, velocity: 0, width: 400, isRTL: rtl) == 0)
            #expect(MintCardPagingGesture.selectionOffset(translation: -80, velocity: 0, width: 400, isRTL: rtl) == forward)
            #expect(MintCardPagingGesture.selectionOffset(translation: -20, velocity: -500, width: 400, isRTL: rtl) == forward)
            #expect(MintCardPagingGesture.selectionOffset(translation: 80, velocity: 0, width: 400, isRTL: rtl) == -forward)
            #expect(MintCardPagingGesture.selectionOffset(translation: -800, velocity: -2000, width: 400, isRTL: rtl) == forward)
            #expect(MintCardPagingGesture.selectionOffset(translation: -80, velocity: 0, width: 0, isRTL: rtl) == 0)
        }
    }

    @Test
    func changingCardsKeepsContentAndFooterStationary() {
        for width in [320.0, 402, 600] {
            let view = MintCardView(frame: CGRect(x: 0, y: 0, width: width, height: 500))
            view.configure(cardsInfo: DebugPromotionPreset.cardMintingCardsInfo, tokens: tokens)
            view.layoutIfNeeded()
            let benefits = view.benefits
            let button = view.upgradeButton
            let benefitsFrame = benefits.frame
            let buttonFrame = button.frame
            view.scrollView.contentOffset.y = 20
            for _ in 0..<10 {
                view.select(offset: 1, animated: false)
                view.layoutIfNeeded()
                #expect(view.benefits === benefits)
                #expect(view.upgradeButton === button)
                #expect(isStationary(benefits.frame.origin, benefitsFrame.origin))
                #expect(button.frame == buttonFrame)
                #expect(benefits.transform == .identity)
                #expect(view.scrollView.contentOffset == CGPoint(x: 0, y: 20))
                #expect(view.backgroundColor == MintCardTypeInfo.at(page: view.selectedPage).surfaceColor)
                #expect(button.superview === view)
            }
            #expect(view.selectedPage == 0)
            view.select(offset: -1, animated: false)
            #expect(MintCardTypeInfo.at(page: view.selectedPage).type == .black)
        }
    }

    @Test
    func blackCardTitleStaysReadableAcrossPurchaseStates() throws {
        for style in [UIUserInterfaceStyle.light, .dark] {
            let view = MintCardView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
            view.overrideUserInterfaceStyle = style
            var cards = DebugPromotionPreset.cardMintingCardsInfo
            view.configure(cardsInfo: cards, tokens: tokens)
            view.select(offset: 4, animated: false)
            let button = view.upgradeButton

            func expectTitleBrightness(_ expected: CGFloat) throws {
                view.layoutIfNeeded()
                button.layoutIfNeeded()
                let title = try #require(button.titleLabel?.attributedText)
                #expect(title.string == button.accessibilityLabel)
                let color = try #require(title.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? UIColor)
                var white: CGFloat = 0
                var alpha: CGFloat = 0
                #expect(color.resolvedColor(with: view.traitCollection).getWhite(&white, alpha: &alpha))
                #expect(abs(white - expected) < 0.01)
                #expect(alpha > 0.99)
            }

            #expect(button.isEnabled)
            try expectTitleBrightness(0)
            cards.byType[.black]?.notMinted = 0
            view.configure(cardsInfo: cards, tokens: tokens)
            #expect(!button.isEnabled)
            try expectTitleBrightness(1)
            cards.byType[.black]?.startsAt = Date.now.addingTimeInterval(3600).formatted(.iso8601)
            view.configure(cardsInfo: cards, tokens: tokens)
            #expect(!button.isEnabled)
            try expectTitleBrightness(1)
            cards = DebugPromotionPreset.cardMintingCardsInfo
            view.configure(cardsInfo: cards, tokens: tokens)
            try expectTitleBrightness(0)
            view.isSubmitting = true
            #expect(!button.isEnabled)
            try expectTitleBrightness(1)
            view.isSubmitting = false
            #expect(button.isEnabled)
            try expectTitleBrightness(0)
        }
    }

    @Test
    func purchaseTracksSelectionAndCannotRepeatWhileSubmitting() {
        let view = MintCardView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        var purchases: [ApiMwCardType] = []
        view.onUpgrade = { type, _ in purchases.append(type) }
        #expect(!view.upgradeButton.isEnabled)
        view.configure(cardsInfo: DebugPromotionPreset.cardMintingCardsInfo, tokens: tokens)
        #expect(view.upgradeButton.isEnabled)
        view.select(offset: 2, animated: false)
        view.upgradeButton.sendActions(for: .touchUpInside)
        #expect(purchases == [.gold])
        view.isSubmitting = true
        view.select(offset: 1, animated: false)
        view.upgradeButton.sendActions(for: .touchUpInside)
        #expect(view.selectedPage == 2)
        #expect(!view.upgradeButton.isEnabled)
        #expect(purchases == [.gold])
        view.isSubmitting = false
        var soldOut = DebugPromotionPreset.cardMintingCardsInfo
        soldOut.byType[.gold]?.notMinted = 0
        view.configure(cardsInfo: soldOut, tokens: tokens)
        view.upgradeButton.sendActions(for: .touchUpInside)
        #expect(!view.upgradeButton.isEnabled)
        #expect(purchases == [.gold])
    }

    @Test
    func openingBeforePricingArrivesKeepsSelectionAndEnablesPurchaseWhenReady() {
        let view = MintCardView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        view.configure(cardsInfo: nil, tokens: tokens)
        view.select(offset: 2, animated: false)
        var purchases: [ApiMwCardType] = []
        view.onUpgrade = { type, _ in purchases.append(type) }
        #expect(!view.upgradeButton.isEnabled)
        view.upgradeButton.sendActions(for: .touchUpInside)
        #expect(purchases.isEmpty)

        view.configure(cardsInfo: DebugPromotionPreset.cardMintingCardsInfo, tokens: tokens)
        #expect(view.selectedPage == 2)
        #expect(view.upgradeButton.isEnabled)
        view.upgradeButton.sendActions(for: .touchUpInside)
        #expect(purchases == [.gold])
    }

    @Test
    func unavailablePricesAndTokensDisablePurchase() throws {
        var card = try #require(DebugPromotionPreset.cardMintingCardsInfo[.standard])
        #expect(MintCardPurchaseState(cardInfo: card, token: usdt).isEnabled)
        for price in [0, -1, Double.nan, Double.infinity, 0.00000001] {
            card.price = price
            #expect(!MintCardPurchaseState(cardInfo: card, token: usdt).isEnabled)
        }
        card.price = 10
        #expect(!MintCardPurchaseState(cardInfo: card, token: mycoin).isEnabled)
        #expect(!MintCardPurchaseState(cardInfo: card, token: nil).isEnabled)
        #expect(!MintCardPurchaseState(cardInfo: nil, token: usdt).isEnabled)
        #expect(MintCardPurchaseState(cardInfo: card, token: usdt).isEnabled)
        // A tier that names no token or MY is not paid in MY or in anything else
        for tokenAddress in [nil, MY_ADDRESS] {
            card.tokenAddress = tokenAddress
            #expect(MintCardPurchaseState(cardInfo: card, token: mycoin).title == lang("Unavailable"))
            #expect(!MintCardPurchaseState(cardInfo: card, token: mycoin).isEnabled)
            #expect(!MintCardPurchaseState(cardInfo: card, token: usdt).isEnabled)
        }
        for tokenAddress in ["", "EQAvlWFDxGF2lXm67y4yzC17wYKD9A0guwPkMs1gOsM__NOT"] {
            card.tokenAddress = tokenAddress
            let anyToken = ApiToken(tokenId: "ton:\(tokenAddress)", name: "Any", symbol: "ANY", decimals: 9, chain: .ton, tokenAddress: tokenAddress)
            #expect(MintCardPurchaseState(cardInfo: card, token: anyToken).title == lang("Unavailable"))
            #expect(!MintCardPurchaseState(cardInfo: card, token: anyToken).isEnabled)
        }
        card.tokenAddress = USDT_ADDRESS
        card.all = 0
        #expect(!MintCardPurchaseState(cardInfo: card, token: usdt).isEnabled)
    }

    @Test
    func changingOnlyThePaymentTokenUpdatesTheVisiblePriceAndTap() throws {
        let view = MintCardView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        var cards = DebugPromotionPreset.cardMintingCardsInfo
        let tokens = [TONCOIN_TOKEN_ID: ApiToken.TONCOIN, TON_USDT_TOKEN_ID: usdt]
        view.configure(cardsInfo: cards, tokens: tokens)
        #expect(view.upgradeButton.accessibilityLabel == L10n.upgradeForAmountCurrency(amount: "50", currency: "USD₮"))
        let json = #"{"all":10000,"notMinted":6428,"price":50,"paymentTokenId":"ton:native"}"#
        cards.byType[.standard] = try JSONDecoder().decode(ApiCardInfo.self, from: Data(json.utf8))
        view.configure(cardsInfo: cards, tokens: tokens)
        #expect(view.upgradeButton.accessibilityLabel == L10n.upgradeForAmountCurrency(amount: "50", currency: "GRAM"))
        var tapped: MintCardPayment?
        view.onUpgrade = { _, payment in tapped = payment }
        view.upgradeButton.sendActions(for: .touchUpInside)
        #expect(tapped?.token.tokenId == TONCOIN_TOKEN_ID)
        #expect(tapped?.amount == 50_000_000_000)
    }

    @Test
    func eachTierShowsItsPriceInUsdtAndWaitsForUsdt() {
        let view = MintCardView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        var cards = DebugPromotionPreset.cardMintingCardsInfo
        cards.byType[.standard]?.price = 19.99
        cards.byType[.silver]?.tokenAddress = nil
        cards.byType[.gold]?.tokenAddress = MY_ADDRESS
        view.configure(cardsInfo: cards, tokens: tokens)
        #expect(view.upgradeButton.accessibilityLabel == L10n.upgradeForAmountCurrency(amount: "19.99", currency: "USD₮"))
        #expect(view.upgradeButton.isEnabled)
        view.select(offset: 1, animated: false)
        #expect(view.upgradeButton.accessibilityLabel == lang("Unavailable"))
        #expect(!view.upgradeButton.isEnabled)
        view.select(offset: 1, animated: false)
        #expect(view.upgradeButton.accessibilityLabel == lang("Unavailable"))
        #expect(!view.upgradeButton.isEnabled)
        view.select(offset: 1, animated: false)
        #expect(view.upgradeButton.accessibilityLabel == L10n.upgradeForAmountCurrency(amount: "500", currency: "USD₮"))
        #expect(view.upgradeButton.isEnabled)

        view.select(offset: -3, animated: false)
        view.configure(cardsInfo: cards, tokens: [MYCOIN_TOKEN_ID: mycoin])
        #expect(view.upgradeButton.accessibilityLabel == lang("Unavailable"))
        #expect(!view.upgradeButton.isEnabled)
        view.configure(cardsInfo: cards, tokens: tokens)
        #expect(view.selectedPage == 0)
        #expect(view.upgradeButton.accessibilityLabel == L10n.upgradeForAmountCurrency(amount: "19.99", currency: "USD₮"))
        #expect(view.upgradeButton.isEnabled)
    }

    @Test
    func countdownDecodesUTCAndNeverGoesNegative() throws {
        let card = try JSONDecoder().decode(ApiCardInfo.self, from: Data(
            #"{"all":10,"notMinted":0,"price":100,"startsAt":"2027-01-15T08:00:00Z"}"#.utf8
        ))
        let start = try #require(card.mintCountdownDate)
        #expect(start.timeIntervalSince1970 == 1_800_000_000)
        for (seconds, expected) in [
            (85_512.0, "23:45:12"), (86_399, "23:59:59"),
            (90_061, "1d 01h 01m"),
            (0.1, "00:00:01"), (0, "00:00:00"), (-10, "00:00:00"),
        ] {
            let purchase = MintCardPurchaseState(cardInfo: card, token: usdt, now: start.addingTimeInterval(-seconds))
            #expect(purchase.title == L10n.mintStartsInTime(time: expected))
            #expect(!purchase.isEnabled)
        }
        let legacyCard = try JSONDecoder().decode(ApiCardInfo.self, from: Data(
            #"{"all":10,"notMinted":0,"price":100}"#.utf8
        ))
        #expect(legacyCard.startsAt == nil)
        #expect(MintCardPurchaseState(cardInfo: legacyCard, token: usdt).title == lang("Unavailable"))
    }

    @Test
    func countdownCountsCalendarUnitsInUTCAndClampsMonthEnds() throws {
        let cases: [(now: String, startsAt: String, countdown: MintCardCountdown, text: String)] = [
            ("2026-12-17T15:00:00Z", "2027-01-17T15:00:00Z", .init(months: 1), "1mo 0d"),
            ("2027-01-31T00:00:00Z", "2027-03-01T00:00:00Z", .init(months: 1, days: 1), "1mo 1d"),
            ("2026-12-17T15:00:00Z", "2028-02-20T18:04:05Z", .init(years: 1, months: 2, days: 3, hours: 3, minutes: 4, seconds: 5), "1y 2mo"),
            ("2028-02-29T00:00:00Z", "2029-02-28T00:00:00Z", .init(years: 1), "1y 0mo"),
            ("2026-12-17T00:00:00Z", "2027-12-22T00:00:00Z", .init(years: 1, days: 5), "1y 0mo"),
            ("2027-01-31T00:00:00Z", "2027-02-28T00:00:00Z", .init(months: 1), "1mo 0d"),
            ("2027-01-01T00:00:00Z", "2027-01-01T01:01:01Z", .init(hours: 1, minutes: 1, seconds: 1), "01:01:01"),
            ("2027-01-01T00:00:00.800Z", "2027-01-01T00:01:00Z", .init(minutes: 1), "00:01:00"),
            ("2027-01-01T00:00:05Z", "2027-01-01T00:00:00Z", .init(), "00:00:00"),
            ("2027-01-01T00:00:00Z", "2027-01-04T05:00:00Z", .init(days: 3, hours: 5), "3d 05h 00m"),
        ]
        for (now, startsAt, countdown, text) in cases {
            let actual = MintCardCountdown(now: try utcDate(now), startsAt: try utcDate(startsAt))
            #expect(actual == countdown, "\(now) → \(startsAt)")
            #expect(actual.text(locale: Locale(identifier: "en")) == text)
        }
    }

    @Test
    func countdownTextUsesTheDigitsOfTheLanguage() {
        let countdown = MintCardCountdown(years: 1, months: 2, days: 3, hours: 3, minutes: 4, seconds: 5)
        // Unit labels come from the app language; the digits follow the locale
        let persian = countdown.text(locale: Locale(identifier: "fa"))
        #expect(persian.hasPrefix("۱") && persian.contains(" ۲") && !persian.contains { $0.isASCII && $0.isNumber })
        #expect(MintCardCountdown(hours: 3, minutes: 4, seconds: 5).text(locale: Locale(identifier: "fa")) == "۰۳:۰۴:۰۵")
        for value in [countdown, MintCardCountdown(days: 3, hours: 5, minutes: 4), MintCardCountdown(seconds: 5)] {
            #expect(!value.text(locale: Locale(identifier: "ar@numbers=arab")).contains { $0.isASCII && $0.isNumber })
        }
    }

    @Test
    func countdownTextShowsTwoLargestUnitsAndNeverCarries() {
        let english = Locale(identifier: "en")
        #expect(MintCardCountdown(days: 30, hours: 23, minutes: 59, seconds: 59).text(locale: english) == "30d 23h 59m")
        #expect(MintCardCountdown(days: 1).text(locale: english) == "1d 00h 00m")
        #expect(MintCardCountdown(months: 1, days: 30).text(locale: english) == "1mo 30d")
        #expect(MintCardCountdown(months: 11, days: 30, hours: 23, minutes: 59, seconds: 59).text(locale: english) == "11mo 30d")
        #expect(MintCardCountdown(years: 2, months: 11, days: 30).text(locale: english) == "2y 11mo")
    }

    @Test
    func countdownStageFollowsTheLargestNonzeroUnit() {
        #expect(MintCardCountdown(years: 1).stage == .years)
        #expect(MintCardCountdown(months: 1, days: 30).stage == .months)
        #expect(MintCardCountdown(days: 1).stage == .days)
        #expect(MintCardCountdown(hours: 23, minutes: 59, seconds: 59).stage == .time)
    }

    @Test
    func countdownParsesFractionalSecondsAndOffsetsAndIgnoresInvalidDates() throws {
        var card = try #require(DebugPromotionPreset.cardMintingCardsInfo[.standard])
        card.notMinted = 0
        for (startsAt, expected) in [
            ("2027-01-15T08:00:00.125Z", 1_800_000_000.125),
            ("2027-01-15T10:00:00+02:00", 1_800_000_000.0),
            ("2027-01-15T10:00:00.125+02:00", 1_800_000_000.125),
        ] {
            card.startsAt = startsAt
            #expect(card.mintCountdownDate?.timeIntervalSince1970 == expected)
            let decoded = try JSONDecoder().decode(ApiCardInfo.self, from: JSONEncoder().encode(card))
            #expect(decoded.startsAt == startsAt)
            #expect(decoded.mintCountdownDate == card.mintCountdownDate)
        }
        for startsAt in ["", "invalid-date"] {
            card.startsAt = startsAt
            #expect(card.mintCountdownDate == nil)
            #expect(MintCardPurchaseState(cardInfo: card, token: usdt).title == lang("Unavailable"))
        }
    }

    @Test
    func countdownRequiresExactlyZeroAvailableCards() throws {
        var card = try #require(DebugPromotionPreset.cardMintingCardsInfo[.standard])
        card.startsAt = Date.now.addingTimeInterval(3600).formatted(.iso8601)
        for available in [-1, 1, 10] {
            card.notMinted = available
            #expect(card.mintCountdownDate == nil)
            let purchase = MintCardPurchaseState(cardInfo: card, token: usdt)
            #expect(purchase.isEnabled == (available > 0))
        }
        card.notMinted = 0
        #expect(card.mintCountdownDate != nil)
        #expect(!MintCardPurchaseState(cardInfo: card, token: usdt).isEnabled)
        card.startsAt = nil
        #expect(card.mintCountdownDate == nil)
    }

    @Test
    func openSheetTracksCountdownStockAndStartTimeChanges() throws {
        let view = MintCardView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        var cards = DebugPromotionPreset.cardMintingCardsInfo
        view.select(offset: 2, animated: false)
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        cards.byType[.gold]?.notMinted = 0
        cards.byType[.gold]?.startsAt = "2027-01-15T08:00:05Z"
        view.configure(cardsInfo: cards, tokens: tokens)
        view.refreshCountdown(now: now)
        #expect(view.upgradeButton.accessibilityLabel == L10n.mintStartsInTime(time: "00:00:05"))
        #expect(!view.upgradeButton.isEnabled)
        let availability = try #require(view.hero.accessibilityElements?.compactMap { $0 as? MintCardAvailabilityView }.first)
        #expect(availability.accessibilityLabel == MintCardAvailabilityView.totalText(cards[.gold]!.all))

        cards.byType[.gold]?.startsAt = "2027-01-15T08:00:10Z"
        view.configure(cardsInfo: cards, tokens: tokens)
        view.refreshCountdown(now: now)
        #expect(view.upgradeButton.accessibilityLabel == L10n.mintStartsInTime(time: "00:00:10"))
        view.refreshCountdown(now: now.addingTimeInterval(20))
        #expect(view.upgradeButton.accessibilityLabel == L10n.mintStartsInTime(time: "00:00:00"))
        #expect(!view.upgradeButton.isEnabled)

        cards.byType[.gold]?.notMinted = 1
        view.configure(cardsInfo: cards, tokens: tokens)
        #expect(view.upgradeButton.isEnabled)
        #expect(availability.accessibilityLabel?.contains(L10n.amountLeft(amount: localizedIntegerString(1))) == true)
        cards.byType[.gold]?.notMinted = 0
        cards.byType[.gold]?.startsAt = nil
        cards.byType[.gold]?.isAwaitingWave = true
        view.configure(cardsInfo: cards, tokens: tokens)
        #expect(!view.upgradeButton.isEnabled)
        #expect(availability.accessibilityLabel == L10n.amountLeft(amount: localizedIntegerString(0)))

        cards.byType[.gold]?.isAwaitingWave = false
        view.configure(cardsInfo: cards, tokens: tokens)
        #expect(view.upgradeButton.accessibilityLabel == lang("Unavailable"))
        #expect(!view.upgradeButton.isEnabled)
        #expect(availability.accessibilityLabel == lang("This card has been sold out"))
        #expect(view.selectedPage == 2)
    }

    @Test
    func visibleCountdownReportsEachStartOnceWhenItIsReached() throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let view = MintCardView(frame: window.bounds)
        window.addSubview(view)
        var reached: [Date] = []
        view.onMintStartReached = { reached.append($0) }
        var cards = DebugPromotionPreset.cardMintingCardsInfo
        cards.byType[.standard]?.notMinted = 0
        cards.byType[.standard]?.startsAt = Date.now.addingTimeInterval(3600).formatted(.iso8601)
        view.configure(cardsInfo: cards, tokens: tokens)
        view.setPlaybackActive(true)
        let startsAt = try #require(cards[.standard]?.mintCountdownDate)
        view.refreshCountdown(now: startsAt.addingTimeInterval(-1))
        #expect(reached.isEmpty)

        view.refreshCountdown(now: startsAt)
        view.refreshCountdown(now: startsAt.addingTimeInterval(1))
        view.setPlaybackActive(false)
        view.setPlaybackActive(true)
        view.refreshCountdown(now: startsAt.addingTimeInterval(2))
        #expect(reached == [startsAt])

        cards.byType[.standard]?.startsAt = Date.now.addingTimeInterval(7200).formatted(.iso8601)
        view.configure(cardsInfo: cards, tokens: tokens)
        let nextStartsAt = try #require(cards[.standard]?.mintCountdownDate)
        view.refreshCountdown(now: nextStartsAt)
        #expect(reached == [startsAt, nextStartsAt])

        view.setPlaybackActive(false)
        cards.byType[.standard]?.startsAt = Date.now.addingTimeInterval(10_800).formatted(.iso8601)
        view.configure(cardsInfo: cards, tokens: tokens)
        view.refreshCountdown(now: try #require(cards[.standard]?.mintCountdownDate))
        #expect(reached.count == 2)
    }

    @Test
    func countdownWithoutWindowDoesNotReportItsStart() throws {
        let view = MintCardView(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        var reached: [Date] = []
        view.onMintStartReached = { reached.append($0) }
        var cards = DebugPromotionPreset.cardMintingCardsInfo
        cards.byType[.standard]?.notMinted = 0
        cards.byType[.standard]?.startsAt = Date.now.addingTimeInterval(3600).formatted(.iso8601)
        view.configure(cardsInfo: cards, tokens: tokens)
        view.setPlaybackActive(true)
        view.refreshCountdown(now: try #require(cards[.standard]?.mintCountdownDate))
        #expect(reached.isEmpty)
    }

    @Test
    func startReachedForAnInactiveAccountIsReportedOnceItBecomesActive() throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let view = MintCardView(frame: window.bounds)
        window.addSubview(view)
        var reached: [Date] = []
        var isActive = false
        view.onMintStartReached = { reached.append($0) }
        view.canRequestConfigAtMintStart = { isActive }
        var cards = DebugPromotionPreset.cardMintingCardsInfo
        cards.byType[.standard]?.notMinted = 0
        cards.byType[.standard]?.startsAt = Date.now.addingTimeInterval(3600).formatted(.iso8601)
        view.configure(cardsInfo: cards, tokens: tokens)
        view.setPlaybackActive(true)
        let startsAt = try #require(cards[.standard]?.mintCountdownDate)

        view.refreshCountdown(now: startsAt)
        #expect(reached.isEmpty)

        isActive = true
        view.refreshCountdown(now: startsAt.addingTimeInterval(1))
        #expect(reached == [startsAt])
    }

    @Test
    func selectingACardWhoseStartHasPassedReportsIt() throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let view = MintCardView(frame: window.bounds)
        window.addSubview(view)
        var reached: [Date] = []
        view.onMintStartReached = { reached.append($0) }
        var cards = DebugPromotionPreset.cardMintingCardsInfo
        cards.byType[.standard]?.notMinted = 0
        cards.byType[.standard]?.startsAt = Date.now.addingTimeInterval(-10).formatted(.iso8601)
        view.select(offset: 2, animated: false)
        view.configure(cardsInfo: cards, tokens: tokens)
        view.setPlaybackActive(true)
        #expect(reached.isEmpty)

        view.select(offset: -2, animated: false)
        #expect(view.selectedPage == 0)
        #expect(reached == [try #require(cards[.standard]?.mintCountdownDate)])
    }

    @Test
    func visibleCountdownTicksAndRefreshesAfterResuming() async throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let view = MintCardView(frame: window.bounds)
        window.addSubview(view)
        var cards = DebugPromotionPreset.cardMintingCardsInfo
        cards.byType[.standard]?.notMinted = 0
        cards.byType[.standard]?.startsAt = Date.now.addingTimeInterval(30).formatted(.iso8601)
        view.configure(cardsInfo: cards, tokens: tokens)
        view.setPlaybackActive(true)
        let initialTitle = view.upgradeButton.accessibilityLabel
        try await Task.sleep(for: .milliseconds(1200))
        #expect(view.upgradeButton.accessibilityLabel != initialTitle)

        view.setPlaybackActive(false)
        let pausedTitle = view.upgradeButton.accessibilityLabel
        try await Task.sleep(for: .milliseconds(1200))
        #expect(view.upgradeButton.accessibilityLabel == pausedTitle)
        view.setPlaybackActive(true)
        #expect(view.upgradeButton.accessibilityLabel != pausedTitle)
        view.removeFromSuperview()
        let detachedTitle = view.upgradeButton.accessibilityLabel
        try await Task.sleep(for: .milliseconds(1200))
        #expect(view.upgradeButton.accessibilityLabel == detachedTitle)
    }

    @Test
    func voiceOverCanCycleCardsWithoutHijackingVerticalScrolling() {
        let view = MintCardView(frame: .zero)
        #expect(!view.accessibilityScroll(.up))
        #expect(view.accessibilityScroll(.next))
        #expect(view.selectedPage == 1)
        #expect(view.accessibilityScroll(.previous))
        #expect(view.selectedPage == 0)
        view.semanticContentAttribute = .forceRightToLeft
        #expect(view.accessibilityScroll(.right))
        #expect(view.selectedPage == 1)
    }

    @Test
    func noticeRingTurnsOnlyWhileAnimationsAreOn() {
        let motion = TestMotionSetting()
        let ring = motion.makeRing()
        let hidden = motion.makeRing()
        ring.start(animated: true)
        #expect(isMoving(ring))
        motion.isAllowed = false
        #expect(!isMoving(ring))
        #expect(ring.opacity == 1)
        motion.isAllowed = true
        #expect(isMoving(ring))
        #expect(!isMoving(hidden))
        ring.stop()
        #expect(!isMoving(ring))
        #expect(ring.opacity == 1)
    }

    @Test
    func noticeRingHoldsStillWhilePaused() {
        let motion = TestMotionSetting()
        let ring = motion.makeRing()
        let hidden = motion.makeRing()
        ring.start(animated: true)
        ring.isPaused = true
        #expect(!isMoving(ring))
        #expect(ring.opacity == 1)
        // A settings change while the sheet is hidden keeps the lights still
        motion.isAllowed = false
        motion.isAllowed = true
        #expect(!isMoving(ring))
        ring.isPaused = false
        #expect(isMoving(ring))
        hidden.isPaused = true
        hidden.isPaused = false
        #expect(!isMoving(hidden))
        #expect(hidden.opacity == 0)
        motion.isAllowed = false
        ring.isPaused = true
        ring.isPaused = false
        #expect(!isMoving(ring))
    }

    @Test
    func noticeRingTurnsAgainWithoutFadingInAgain() {
        let motion = TestMotionSetting()
        let ring = motion.makeRing()
        ring.start(animated: true)
        ring.isPaused = true
        ring.isPaused = false
        #expect(isMoving(ring))
        #expect((ring.animationKeys() ?? []).isEmpty)
        motion.isAllowed = false
        motion.isAllowed = true
        #expect(isMoving(ring))
        #expect((ring.animationKeys() ?? []).isEmpty)
    }

    private func isMoving(_ layer: CALayer) -> Bool {
        ([layer] + (layer.sublayers ?? [])).contains { $0.animationKeys()?.isEmpty == false }
    }
}

/// The motion setting of one test, told through a notification center of its own, so tests that run at the same time
/// never see it change
@MainActor
private final class TestMotionSetting {
    private let notificationCenter = NotificationCenter()

    var isAllowed = true {
        didSet { notificationCenter.post(name: AppStorageHelper.animationsChangedNotification, object: nil) }
    }

    func makeRing() -> MintNoticeRingLayer {
        MintNoticeRingLayer(isMotionAllowed: { [unowned self] in isAllowed }, notificationCenter: notificationCenter)
    }
}

/// Layout recomputes the origin through different floating-point steps (418 can come back as 417.99999999999994), so
/// a stationary view is one that moved by far less than a pixel.
private func isStationary(_ origin: CGPoint, _ reference: CGPoint) -> Bool {
    abs(origin.x - reference.x) < 0.001 && abs(origin.y - reference.y) < 0.001
}

private func utcDate(_ value: String) throws -> Date {
    try Date.ISO8601FormatStyle(includingFractionalSeconds: value.contains(".")).parse(value)
}
