import Foundation
import WalletContext

public struct ApiCardInfo: Equatable, Hashable, Codable, Sendable {
    public struct Discount: Equatable, Hashable, Codable, Sendable {
        public var percent: Int
        public var isApplied: Bool

        public init(percent: Int, isApplied: Bool) {
            self.percent = percent
            self.isApplied = isApplied
        }
    }

    public var all: Int
    public var notMinted: Int
    public var isAwaitingWave: Bool? = nil
    /// In units of the payment token, already discounted when `discount.isApplied`
    public var price: Double
    /// Mint start time as an ISO 8601 UTC date-time string.
    public var startsAt: String? = nil
    public var discount: Discount? = nil
    public var tokenAddress: String? = nil
    var declaredPaymentTokenId: String? = nil

    private enum CodingKeys: String, CodingKey {
        case all
        case notMinted
        case isAwaitingWave
        case price
        case startsAt
        case discount
        case tokenAddress
        case declaredPaymentTokenId = "paymentTokenId"
    }
}

extension ApiCardInfo {
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        all = try container.decode(Int.self, forKey: .all)
        notMinted = try container.decode(Int.self, forKey: .notMinted)
        isAwaitingWave = try? container.decodeIfPresent(Bool.self, forKey: .isAwaitingWave)
        price = try container.decode(Double.self, forKey: .price)
        startsAt = try container.decodeIfPresent(String.self, forKey: .startsAt)
        discount = try container.decodeIfPresent(Discount.self, forKey: .discount)
        // Even a null or malformed second field makes the payment ambiguous after decoding
        guard !container.contains(.tokenAddress) || !container.contains(.declaredPaymentTokenId) else { return }
        tokenAddress = try? container.decode(String.self, forKey: .tokenAddress)
        declaredPaymentTokenId = try? container.decode(String.self, forKey: .declaredPaymentTokenId)
    }

    public static let paymentTokenAddress = String(TON_USDT_TOKEN_ID.dropFirst("\(TON_CHAIN):".count))

    public var paymentTokenId: String? {
        if let declaredPaymentTokenId {
            return declaredPaymentTokenId == TONCOIN_TOKEN_ID && tokenAddress == nil ? TONCOIN_TOKEN_ID : nil
        }
        return tokenAddress == Self.paymentTokenAddress ? TON_USDT_TOKEN_ID : nil
    }

    /// `price` in the smallest units of a token with `decimals`, rounded half-up from the shortest decimal form of the
    /// number, so 19.99 with 6 decimals is 19_990_000. The backend accepts exactly this amount and refunds any other.
    /// `nil` unless the result is positive.
    public func priceAmount(decimals: Int) -> BigInt? {
        guard price.isFinite, price > 0, decimals >= 0,
              let value = Decimal(string: String(price), locale: Locale(identifier: "en_US_POSIX")) else { return nil }
        var scaled = value * pow(Decimal(10), decimals)
        var rounded = Decimal()
        NSDecimalRound(&rounded, &scaled, 0, .plain)
        guard let amount = BigInt(NSDecimalNumber(decimal: rounded).stringValue), amount > 0 else { return nil }
        return amount
    }
}

public struct ApiCardsInfo: Equatable, Hashable, Codable, Sendable {
    public var byType: [ApiMwCardType: ApiCardInfo]

    public init(byType: [ApiMwCardType: ApiCardInfo] = [:]) {
        self.byType = byType
    }

    public subscript(_ type: ApiMwCardType) -> ApiCardInfo? {
        byType[type]
    }

    public init(from decoder: Decoder) throws {
        let rawValues = try [String: ApiCardInfo](from: decoder)
        self.byType = rawValues.reduce(into: [:]) { result, item in
            guard let type = ApiMwCardType(rawValue: item.key) else { return }
            result[type] = item.value
        }
    }

    public func encode(to encoder: Encoder) throws {
        let rawValues = byType.reduce(into: [String: ApiCardInfo]()) { result, item in
            result[item.key.rawValue] = item.value
        }
        try rawValues.encode(to: encoder)
    }
}

public struct ApiAccountConfig: Equatable, Hashable, Codable, Sendable {
    public var cardsInfo: ApiCardsInfo?
    public var activePromotion: ApiPromotion?
    public var isMfaEnabled: Bool?
    /// Whether a wallet short of TON may pay for a card gaslessly, with the network fee taken in the payment token.
    /// A switch for the mint alone, on top of the token's own gasless support. `nil` means no.
    public var isMintGaslessEnabled: Bool?

    private enum CodingKeys: String, CodingKey {
        case cardsInfo
        case activePromotion
        case isMfaEnabled
        case isMintGaslessEnabled
    }

    public init(
        cardsInfo: ApiCardsInfo? = nil,
        activePromotion: ApiPromotion? = nil,
        isMfaEnabled: Bool? = nil,
        isMintGaslessEnabled: Bool? = nil
    ) {
        self.cardsInfo = cardsInfo
        self.activePromotion = activePromotion
        self.isMfaEnabled = isMfaEnabled
        self.isMintGaslessEnabled = isMintGaslessEnabled
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.cardsInfo = try? container.decodeIfPresent(ApiCardsInfo.self, forKey: .cardsInfo)
        self.activePromotion = try? container.decodeIfPresent(ApiPromotion.self, forKey: .activePromotion)
        self.isMfaEnabled = try? container.decodeIfPresent(Bool.self, forKey: .isMfaEnabled)
        // Anything but `true` keeps gasless off, without failing the config
        self.isMintGaslessEnabled = (try? container.decodeIfPresent(Bool.self, forKey: .isMintGaslessEnabled)) ?? nil
    }
}

public struct ApiPromotion: Equatable, Hashable, Codable, Sendable {
    public enum Kind: String, Equatable, Hashable, Codable, Sendable, CaseIterable {
        case cardOverlay
        case infoBanner
        case foreignStaking
    }

    public struct CardOverlay: Equatable, Hashable, Codable, Sendable {
        public enum OnClickAction: String, Equatable, Hashable, Codable, Sendable, CaseIterable {
            case openPromotionModal
            case openMintCardModal
        }

        public struct MascotIcon: Equatable, Hashable, Codable, Sendable {
            public var url: String
            public var top: CGFloat
            public var right: CGFloat
            public var height: CGFloat
            public var width: CGFloat
            public var rotation: CGFloat
        }

        public var mascotIcon: MascotIcon?
        public var onClickAction: OnClickAction
    }

    public struct Modal: Equatable, Hashable, Codable, Sendable {
        public struct ActionButton: Equatable, Hashable, Codable, Sendable {
            public var title: String
            public var url: String
        }

        public var backgroundImageUrl: String
        public var backgroundFallback: String
        public var heroImageUrl: String?
        public var title: String
        public var titleColor: String?
        public var description: String
        public var descriptionColor: String?
        public var availabilityIndicator: String?
        public var actionButton: ActionButton?
    }

    public struct InfoBanner: Equatable, Hashable, Codable, Sendable {
        public struct ActionButton: Equatable, Hashable, Codable, Sendable {
            public enum OnClickAction: String, Equatable, Hashable, Codable, Sendable {
                case openAppStore
                case openMintCardModal
                case openInAppBrowser
                case openEarn
                case unstakeForeign
                case openSystemUpdate
                case quantumProtection
            }

            public var title: String
            public var onClickAction: OnClickAction
            public var chain: ApiChain?
            public var providerName: String?
            public var url: String?

            public var isOfficeAction: Bool {
                switch onClickAction {
                case .openAppStore, .openMintCardModal, .openInAppBrowser: true
                default: false
                }
            }

            public var browserURL: URL? {
                guard onClickAction == .openInAppBrowser, let url, url.utf8.count <= 1024,
                      url.utf8.allSatisfy({ (33...126).contains($0) }), !url.contains("\\"),
                      url.hasPrefix("https://"), let target = URL(string: url),
                      let host = target.host, host.count <= 253,
                      url.dropFirst(8).prefix(while: { !"/?#".contains($0) }) == host,
                      host.range(of: #"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+mywallet\.io$"#, options: .regularExpression) != nil
                        || ["tonscan.org", "testnet.tonscan.org", "tonviewer.com", "testnet.tonviewer.com", "actonscan.com"].contains(host)
                else { return nil }
                return target
            }

            public init(title: String, onClickAction: OnClickAction, chain: ApiChain? = nil, providerName: String? = nil) {
                self.title = title
                self.onClickAction = onClickAction
                self.chain = chain
                self.providerName = providerName
            }
        }

        public var title: String
        /// Office sends plain text. The other banners allow inline emphasis.
        public var description: String
        public var actionButton: ActionButton
        public var textValues: [String: String]?

        public init(title: String, description: String, actionButton: ActionButton, textValues: [String: String]? = nil) {
            self.title = title
            self.description = description
            self.actionButton = actionButton
            self.textValues = textValues
        }
    }

    public let id: String
    public let kind: Kind
    public let cardOverlay: CardOverlay?
    public let modal: Modal?
    public let infoBanner: InfoBanner?
    public let linkedBannerId: String?

    public init(id: String, cardOverlay: CardOverlay, modal: Modal? = nil) {
        self.id = id
        self.kind = .cardOverlay
        self.cardOverlay = cardOverlay
        self.modal = modal
        self.infoBanner = nil
        self.linkedBannerId = nil
    }

    public init(id: String, infoBanner: InfoBanner, linkedBannerId: String? = nil) {
        self.id = id
        self.kind = linkedBannerId == nil ? .infoBanner : .foreignStaking
        self.cardOverlay = nil
        self.modal = nil
        self.infoBanner = infoBanner
        self.linkedBannerId = linkedBannerId
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let id = try container.decode(String.self, forKey: .id)
        switch try container.decode(Kind.self, forKey: .kind) {
        case .cardOverlay:
            self.init(
                id: id,
                cardOverlay: try container.decode(CardOverlay.self, forKey: .cardOverlay),
                modal: try container.decodeIfPresent(Modal.self, forKey: .modal)
            )
        case .infoBanner:
            self.init(id: id, infoBanner: try container.decode(InfoBanner.self, forKey: .infoBanner))
        case .foreignStaking:
            self.init(
                id: id,
                infoBanner: try container.decode(InfoBanner.self, forKey: .infoBanner),
                linkedBannerId: try container.decode(String.self, forKey: .linkedBannerId)
            )
        }
    }
}

public enum DebugPromotionPreset {
    public static let userDefaultsKey = "debug_showAirPromotionPreset"
    public static let cardMintingUserDefaultsKey = "debug_showCardMintingPromotionPreset"

    public static var isEnabled: Bool {
        airPromotionIsEnabled || cardMintingPromotionIsEnabled
    }

    private static let cachedAirPromotion = CachedUserDefault<Bool>(key: userDefaultsKey)
    private static let cachedCardMintingPromotion = CachedUserDefault<Bool>(key: cardMintingUserDefaultsKey)

    public static var airPromotionIsEnabled: Bool {
        #if DEBUG
        IS_DEBUG_OR_TESTFLIGHT && cachedAirPromotion.value
        #else
        false
        #endif
    }

    /// Compiled out of release builds, exactly like `airPromotionIsEnabled`.
    /// `IS_DEBUG_OR_TESTFLIGHT` alone is not enough: it is true for any TestFlight build, and this
    /// preset fakes both the tier availability and the price, so a tester on a real device would
    /// pay real tokens for a tier the live campaign does not hold and get refunded minus the fee.
    /// The mint screen stays reachable for testers without it - `showUpgradeCard` also opens on a
    /// non-nil `cardsInfo`, which the server sends whenever a wallet has a price for the campaign.
    public static var cardMintingPromotionIsEnabled: Bool {
        #if DEBUG
        IS_DEBUG_OR_TESTFLIGHT && cachedCardMintingPromotion.value
        #else
        false
        #endif
    }

    public static var activePromotion: ApiPromotion? {
        if cardMintingPromotionIsEnabled {
            return cardMintingPromotion
        }
        if airPromotionIsEnabled {
            return airPromotion
        }
        return nil
    }

    public static var cardsInfoOverride: ApiCardsInfo? {
        cardMintingPromotionIsEnabled ? cardMintingCardsInfo : nil
    }

    public static let airPromotion = ApiPromotion(
        id: "securityCheckup-2026",
        cardOverlay: .init(
            mascotIcon: .init(
                url: "https://static.mytonwallet.org/icons/promotion-air-mascot.webp",
                top: 31,
                right: 9,
                height: 107.1,
                width: 71.4,
                rotation: -2
            ),
            onClickAction: .openPromotionModal
        ),
        modal: .init(
            backgroundImageUrl: "https://static.mytonwallet.org/icons/promotion-air-bg.webp",
            backgroundFallback: "linear-gradient(135deg, #71AAEF 0%, #3F79CF 33.85%, #2E74B5 70.83%, #2160A1 100%)",
            heroImageUrl: "https://static.mytonwallet.org/icons/promotion-air-hero.webp",
            title: "Keep Your Wallet Protected",
            titleColor: "#FFFFFF",
            description: "Review your recovery phrase backup and keep biometric confirmation enabled for faster, safer approvals.",
            descriptionColor: "rgba(255, 255, 255, 0.75)",
            availabilityIndicator: nil,
            actionButton: .init(
                title: "Open Security Guide",
                url: "https://help.mytonwallet.io"
            )
        )
    )

    public static let airAccountConfig = ApiAccountConfig(activePromotion: airPromotion)

    public static let cardMintingPromotion = ApiPromotion(
        id: "cardMinting-2026",
        cardOverlay: .init(
            mascotIcon: .init(
                url: "https://static.mytonwallet.org/cards/v2/cards/1806.webp",
                top: 17,
                right: 5,
                height: 86,
                width: 86,
                rotation: -7
            ),
            onClickAction: .openMintCardModal
        ),
        modal: nil
    )

    public static let cardMintingCardsInfo = ApiCardsInfo(byType: [
        .standard: ApiCardInfo(all: 10_000, notMinted: 6_428, price: 50, tokenAddress: ApiCardInfo.paymentTokenAddress),
        .silver: ApiCardInfo(all: 5_000, notMinted: 2_341, price: 100, tokenAddress: ApiCardInfo.paymentTokenAddress),
        .gold: ApiCardInfo(all: 2_500, notMinted: 874, price: 250, tokenAddress: ApiCardInfo.paymentTokenAddress),
        .platinum: ApiCardInfo(all: 1_000, notMinted: 216, price: 500, tokenAddress: ApiCardInfo.paymentTokenAddress),
        .black: ApiCardInfo(all: 250, notMinted: 18, price: 1_000, tokenAddress: ApiCardInfo.paymentTokenAddress),
    ])
}

public enum DebugMfaEnabledOverride {
    public static let userDefaultsKey = "debug_forceMfaEnabled"
    private static let cachedValue = CachedUserDefault<Bool>(key: userDefaultsKey)

    public static var isEnabled: Bool {
        cachedValue.value
    }
}
