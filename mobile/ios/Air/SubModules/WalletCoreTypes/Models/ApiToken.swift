//
//  ApiToken.swift
//  WalletCore
//
//  Created by Sina on 3/26/24.
//

import Foundation
import WalletContext

public struct ApiToken: Equatable, Hashable, Codable, Sendable {
    
    public let tokenId: String
    
    public var name: String
    public var localizedName: String?
    public var symbol: String
    public var decimals: Int
    public var chain: ApiChain = .ton
    public var type: ApiTokenType?
    public var tokenAddress: String?
    public var tokenWalletAddress: String?
    public var image: String?
    public var isPopular: Bool?
    public var keywords: [String]?
    public var cmcSlug: String?
    public var color: String?
    public var isGaslessEnabled: Bool?
    public var isStarsEnabled: Bool?
    public var isTiny: Bool?
    public var customPayloadApiUrl: String?
    public var codeHash: String?
    public var label: String?
    
    /* Means the token is fetched from the backend by default and already includes price
    and other details (`ApiTokenDetails`), so no separate requests are needed. */
    public var isFromBackend: Bool?

    /**
     Fractional digits for displaying the token amount, derived from USD price on the backend
     (`0` for cheap assets, `2` for mid-priced, `4` for assets priced ≥ $1000 such as BTC).
     */
    public var precision: Int?

    public var priceUsd: Double?
    public var priceUsdForTrade: Double?
    public var percentChange24h: Double?

    public init(tokenId: String, name: String, localizedName: String? = nil, symbol: String, decimals: Int, chain: ApiChain, type: ApiTokenType? = nil, tokenAddress: String? = nil, tokenWalletAddress: String? = nil, image: String? = nil, isPopular: Bool? = nil, keywords: [String]? = nil, cmcSlug: String? = nil, color: String? = nil, isGaslessEnabled: Bool? = nil, isStarsEnabled: Bool? = nil, isTiny: Bool? = nil, customPayloadApiUrl: String? = nil, codeHash: String? = nil, label: String? = nil, isFromBackend: Bool? = nil, precision: Int? = nil, priceUsd: Double? = nil, priceUsdForTrade: Double? = nil, percentChange24h: Double? = nil) {
        self.tokenId = tokenId
        self.name = name
        self.localizedName = localizedName
        self.symbol = symbol
        self.decimals = decimals
        self.chain = chain
        self.type = type
        self.tokenAddress = tokenAddress
        self.tokenWalletAddress = tokenWalletAddress
        self.image = image
        self.isPopular = isPopular
        self.keywords = keywords
        self.cmcSlug = cmcSlug
        self.color = color
        self.isGaslessEnabled = isGaslessEnabled
        self.isStarsEnabled = isStarsEnabled
        self.isTiny = isTiny
        self.customPayloadApiUrl = customPayloadApiUrl
        self.codeHash = codeHash
        self.label = label
        self.isFromBackend = isFromBackend
        self.precision = precision
        self.priceUsd = priceUsd
        self.priceUsdForTrade = priceUsdForTrade
        self.percentChange24h = percentChange24h
    }

    enum CodingKeys: CodingKey {
        case tokenId
        case name
        case localizedName
        case symbol
        case decimals
        case chain
        case type
        case tokenAddress
        case tokenWalletAddress
        case image
        case isPopular
        case keywords
        case cmcSlug
        case color
        case isGaslessEnabled
        case isStarsEnabled
        case isTiny
        case customPayloadApiUrl
        case codeHash
        case label
        case isFromBackend
        case precision
        case priceUsd
        case priceUsdForTrade
        case percentChange24h
        
        // support for ApiSwapAsset
        case blockchain
        
        // legacy
        case quote
        case minterAddress
    }
    
    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(self.tokenId, forKey: .tokenId)
        try container.encode(self.name, forKey: .name)
        try container.encodeIfPresent(self.localizedName, forKey: .localizedName)
        try container.encode(self.symbol, forKey: .symbol)
        try container.encode(self.decimals, forKey: .decimals)
        try container.encode(self.chain, forKey: .chain)
        try container.encodeIfPresent(self.type, forKey: .type)
        try container.encodeIfPresent(self.tokenAddress, forKey: .tokenAddress)
        try container.encodeIfPresent(self.tokenWalletAddress, forKey: .tokenWalletAddress)
        try container.encodeIfPresent(self.image, forKey: .image)
        try container.encodeIfPresent(self.isPopular, forKey: .isPopular)
        try container.encodeIfPresent(self.keywords, forKey: .keywords)
        try container.encodeIfPresent(self.cmcSlug, forKey: .cmcSlug)
        try container.encodeIfPresent(self.color, forKey: .color)
        try container.encodeIfPresent(self.isGaslessEnabled, forKey: .isGaslessEnabled)
        try container.encodeIfPresent(self.isStarsEnabled, forKey: .isStarsEnabled)
        try container.encodeIfPresent(self.isTiny, forKey: .isTiny)
        try container.encodeIfPresent(self.customPayloadApiUrl, forKey: .customPayloadApiUrl)
        try container.encodeIfPresent(self.codeHash, forKey: .codeHash)
        try container.encodeIfPresent(self.label, forKey: .label)
        try container.encodeIfPresent(self.isFromBackend, forKey: .isFromBackend)
        try container.encodeIfPresent(self.precision, forKey: .precision)
        try container.encodeIfPresent(self.priceUsd, forKey: .priceUsd)
        try container.encodeIfPresent(self.priceUsdForTrade, forKey: .priceUsdForTrade)
        try container.encodeIfPresent(self.percentChange24h, forKey: .percentChange24h)
    }
    
    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.tokenId = try container.decode(String.self, forKey: .tokenId)
        self.name = try container.decode(String.self, forKey: .name)
        self.localizedName = try container.decodeIfPresent(String.self, forKey: .localizedName)
        self.symbol = try container.decode(String.self, forKey: .symbol)
        self.decimals = try container.decode(Int.self, forKey: .decimals)
        
        if let chain = try? container.decodeIfPresent(ApiChain.self, forKey: .chain) {
            self.chain = chain
        } else if let blockchain = try? container.decodeIfPresent(ApiChain.self, forKey: .blockchain) {
            self.chain = blockchain
        } else {
            self.chain = FALLBACK_CHAIN
        }
        self.type = try container.decodeIfPresent(ApiTokenType.self, forKey: .type)
        
        var tokenAddress = try container.decodeIfPresent(String.self, forKey: .tokenAddress)
        if tokenAddress == nil {
            tokenAddress = try? container.decodeIfPresent(String.self, forKey: .minterAddress)
        }
        self.tokenAddress = tokenAddress
        self.tokenWalletAddress = try container.decodeIfPresent(String.self, forKey: .tokenWalletAddress)
        
        self.image = try container.decodeIfPresent(String.self, forKey: .image)
        self.isPopular = try container.decodeIfPresent(Bool.self, forKey: .isPopular)
        self.keywords = try container.decodeIfPresent([String].self, forKey: .keywords)
        self.cmcSlug = try container.decodeIfPresent(String.self, forKey: .cmcSlug)
        self.color = try container.decodeIfPresent(String.self, forKey: .color)
        self.isGaslessEnabled = try container.decodeIfPresent(Bool.self, forKey: .isGaslessEnabled)
        self.isStarsEnabled = try container.decodeIfPresent(Bool.self, forKey: .isStarsEnabled)
        self.isTiny = try container.decodeIfPresent(Bool.self, forKey: .isTiny)
        self.customPayloadApiUrl = try container.decodeIfPresent(String.self, forKey: .customPayloadApiUrl)
        self.codeHash = try container.decodeIfPresent(String.self, forKey: .codeHash)
        self.label = try container.decodeIfPresent(String.self, forKey: .label)
        self.isFromBackend = try container.decodeIfPresent(Bool.self, forKey: .isFromBackend)
        self.precision = try container.decodeIfPresent(Int.self, forKey: .precision)
        
        var quote = try? container.decodeIfPresent(ApiTokenPrice.self, forKey: .quote)
        if quote == nil {
            do {
                let priceUsd = try container.decode(Double.self, forKey: .priceUsd)
                let percentChange24h = try? container.decode(Double.self, forKey: .percentChange24h)
                quote = ApiTokenPrice(priceUsd: priceUsd, percentChange24h: percentChange24h)
            } catch {
            }
        }
        self.priceUsdForTrade = try? container.decodeIfPresent(Double.self, forKey: .priceUsdForTrade)
        self.priceUsd = quote?.priceUsd
        self.percentChange24h = quote?.percentChange24h
    }
    
    public init(any: Any) throws {
        let dict = try (any as? [String: Any]).orThrow()
        self.tokenId = try (dict["tokenId"] as? String).orThrow()
        self.name = try (dict["name"] as? String).orThrow()
        self.localizedName = dict["localizedName"] as? String
        self.symbol = try (dict["symbol"] as? String).orThrow()
        self.decimals = try (dict["decimals"] as? Int).orThrow()
        if let chainRaw = dict["chain"] as? String, let chain = ApiChain(rawValue: chainRaw) {
            self.chain = chain
        } else if let blockchainRaw = dict["blockchain"] as? String, let blockchain = ApiChain(rawValue: blockchainRaw) {
            self.chain = blockchain
        } else {
            self.chain = FALLBACK_CHAIN
        }
        self.type = (dict["type"] as? String).flatMap(ApiTokenType.init)
        self.tokenAddress = dict["tokenAddress"] as? String
        self.tokenWalletAddress = dict["tokenWalletAddress"] as? String
        self.image = dict["image"] as? String
        self.isPopular = dict["isPopular"] as? Bool
        self.keywords = dict["keywords"] as? [String]
        self.cmcSlug = dict["cmcSlug"] as? String
        self.color = dict["color"] as? String
        self.isGaslessEnabled = dict["isGaslessEnabled"] as? Bool
        self.isStarsEnabled = dict["isStarsEnabled"] as? Bool
        self.isTiny = dict["isTiny"] as? Bool
        self.customPayloadApiUrl = dict["customPayloadApiUrl"] as? String
        self.codeHash = dict["codeHash"] as? String
        self.label = dict["label"] as? String
        self.isFromBackend = dict["isFromBackend"] as? Bool
        self.precision = dict["precision"] as? Int
        self.priceUsd = dict["priceUsd"] as? Double
        self.priceUsdForTrade = dict["priceUsdForTrade"] as? Double
        self.percentChange24h = dict["percentChange24h"] as? Double
    }
}

extension ApiToken: Identifiable {
    public var id: String { tokenId }
}

public extension ApiToken {
    static func unknown(tokenId: String = "unknown", chain: ApiChain? = nil, decimals: Int = 9, tokenAddress: String? = nil) -> ApiToken {
        let tokenId = tokenId.isEmpty ? "unknown" : tokenId
        return ApiToken(
            tokenId: tokenId,
            name: "[Unknown]",
            symbol: "[Unknown]",
            decimals: decimals,
            chain: chain ?? getChainByTokenId(tokenId) ?? FALLBACK_CHAIN,
            tokenAddress: tokenAddress
        )
    }
}

public enum ApiTokenType: String, Equatable, Hashable, Codable, Sendable {
    case lp_token = "lp_token"
    case legacy_token = "legacy_token"
    case token_2022 = "token_2022"
}

extension ApiToken {
    
    public var chainId: String {
        chain.rawValue
    }
    
    public var isNative: Bool {
        tokenId == nativeTokenId
    }

    /// The tag token rows show beside the name, as the web app does: the label the token data supplies
    public var badgeLabel: String? {
        label?.nilIfEmpty
    }
    
    public var nativeTokenId: String {
        chain.nativeToken.tokenId
    }

    public var isStakedToken: Bool {
        return STAKED_TOKEN_IDS.contains(tokenId)
    }

    /// A balance or asset an add-on keeps at a venue, whose chain is the venue's own detail
    public var isVenueToken: Bool {
        Self.venueTokenIdPrefixes.all.contains { tokenId.hasPrefix($0) }
    }

    /// Token ID prefixes add-ons give their venue's balances and assets
    public static let venueTokenIdPrefixes = AddonHooks<String>()

    public var isRwaStock: Bool {
        keywords?.contains("rwa") == true
    }
    
    /// assumes keyword is lowercased and trimmed
    public func matchesSearch(_ keyword: String) -> Bool {
        if keyword.isEmpty { return true }
        if name.lowercased().contains(keyword) { return true }
        if localizedName?.lowercased().contains(keyword) == true { return true }
        if symbol.lowercased().contains(keyword) { return true }
        if label?.lowercased().contains(keyword) == true { return true }
        if chain.title.lowercased().contains(keyword) { return true }
        if chain.rawValue.lowercased().contains(keyword) { return true }
        if tokenAddress?.lowercased().contains(keyword) == true { return true }
        if let keywords, keywords.any({ $0.contains(keyword) }) {
            return true
        }
        return false
    }
    
    public var internalDeeplinkUrl: URL {
        URL(string: "\(SELF_PROTOCOL)token/\(tokenId)")!
    }
}

extension ApiToken {
    public var isPricelessToken: Bool {
        if let codeHash {
            return PRICELESS_TOKEN_HASHES.contains(codeHash)
        }
        return false
    }
}

private let TON_USDT_MAINNET_IMAGE = "https://imgproxy.mytonwallet.org/imgproxy/T3PB4s7oprNVaJkwqbGg54nexKE0zzKhcrPv8jcWYzU/rs:fill:200:200:1/g:no/aHR0cHM6Ly90ZXRoZXIudG8vaW1hZ2VzL2xvZ29DaXJjbGUucG5n.webp"
private let SOLANA_USDC_MAINNET_IMAGE = "https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v/logo.png"

extension ApiToken {
    
    public static let TONCOIN = ApiToken(
        tokenId: TONCOIN_TOKEN_ID,
        name: "Gram",
        symbol: "GRAM",
        decimals: 9,
        chain: .ton,
        cmcSlug: "toncoin"
    )

    public static let TRX = ApiToken(
        tokenId: TRX_TOKEN_ID,
        name: "TRON",
        symbol: "TRX",
        decimals: 6,
        chain: .tron,
        cmcSlug: "tron"
    )
    
    public static let SOLANA = ApiToken(
        tokenId: SOLANA_TOKEN_ID,
        name: "Solana",
        symbol: "SOL",
        decimals: 9,
        chain: .solana,
        cmcSlug: "solana"
    )

    public static let BITCOIN = ApiToken(
        tokenId: BITCOIN_TOKEN_ID,
        name: "Bitcoin",
        symbol: "BTC",
        decimals: 8,
        chain: .bitcoin,
        cmcSlug: "bitcoin"
    )

    public static let LITECOIN = ApiToken(
        tokenId: LITECOIN_TOKEN_ID,
        name: "Litecoin",
        symbol: "LTC",
        decimals: 8,
        chain: .litecoin,
        cmcSlug: "litecoin"
    )

    public static let BITCOINCASH = ApiToken(
        tokenId: BITCOINCASH_TOKEN_ID,
        name: "Bitcoin Cash",
        symbol: "BCH",
        decimals: 8,
        chain: .bitcoincash,
        cmcSlug: "bitcoin-cash"
    )

    public static let DOGECOIN = ApiToken(
        tokenId: DOGECOIN_TOKEN_ID,
        name: "Dogecoin",
        symbol: "DOGE",
        decimals: 8,
        chain: .dogecoin,
        cmcSlug: "dogecoin"
    )

    public static let ZCASH = ApiToken(
        tokenId: ZCASH_TOKEN_ID,
        name: "Zcash",
        symbol: "ZEC",
        decimals: 8,
        chain: .zcash,
        cmcSlug: "zcash"
    )

    public static let ETH = ApiToken(
        tokenId: ETH_TOKEN_ID,
        name: "Ethereum",
        symbol: "ETH",
        decimals: 18,
        chain: .ethereum
    )

    public static let BASE = ApiToken(
        tokenId: BASE_TOKEN_ID,
        name: "Base",
        symbol: "ETH",
        decimals: 18,
        chain: .base,
        label: "Base"
    )

    public static let BNB = ApiToken(
        tokenId: BNB_TOKEN_ID,
        name: "BNB",
        symbol: "BNB",
        decimals: 18,
        chain: .bnb
    )

   public static let POLYGON = ApiToken(
       tokenId: POLYGON_TOKEN_ID,
       name: "Polygon",
       symbol: "POL",
       decimals: 18,
       chain: .polygon
   )

    public static let ARBITRUM = ApiToken(
        tokenId: ARBITRUM_TOKEN_ID,
        name: "Arbitrum",
        symbol: "ETH",
        decimals: 18,
        chain: .arbitrum,
        label: "Arbitrum"
    )

    public static let OPTIMISM = ApiToken(
        tokenId: OPTIMISM_TOKEN_ID,
        name: "Optimism",
        symbol: "ETH",
        decimals: 18,
        chain: .optimism,
        label: "Optimism"
    )

   public static let MONAD = ApiToken(
       tokenId: MONAD_TOKEN_ID,
       name: "Monad",
       symbol: "MON",
       decimals: 18,
       chain: .monad
   )

   public static let AVALANCHE = ApiToken(
       tokenId: AVALANCHE_TOKEN_ID,
       name: "Avalanche",
       symbol: "AVAX",
       decimals: 18,
       chain: .avalanche
   )

    public static let HYPERLIQUID = ApiToken(
        tokenId: HYPERLIQUID_TOKEN_ID,
        name: "Hyperliquid",
        symbol: "HYPE",
        decimals: 18,
        chain: .hyperliquid
    )

    public static let ROBINHOOD = ApiToken(
        tokenId: ROBINHOOD_TOKEN_ID,
        name: "Robinhood",
        symbol: "ETH",
        decimals: 18,
        chain: .robinhood,
        label: "Robinhood"
    )

    public static let ARC = ApiToken(
        tokenId: ARC_TOKEN_ID,
        name: "Arc",
        symbol: "USDC",
        decimals: 18,
        chain: .arc,
        label: "Arc"
    )

    public static let MYCOIN = ApiToken(
        tokenId: MYCOIN_TOKEN_ID,
        name: "My Wallet Coin",
        symbol: "MY",
        decimals: 9,
        chain: .ton
    )
    
    public static let TON_USDT = ApiToken(
        tokenId: TON_USDT_TOKEN_ID,
        name: "Tether USD",
        symbol: "USD₮",
        decimals: 6,
        chain: .ton,
        tokenAddress: "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs",
        image: TON_USDT_MAINNET_IMAGE,
        label: "TON",
        priceUsd: 1
    )

    public static let TON_USDT_TESTNET = ApiToken(
        tokenId: TON_USDT_TESTNET_TOKEN_ID,
        name: "Tether USD",
        symbol: "USD₮",
        decimals: 6,
        chain: .ton,
        tokenAddress: "kQD0GKBM8ZbryVk2aESmzfU6b9b_8era_IkvBSELujFZPsyy",
        label: "TON",
        priceUsd: 1
    )

    public static let TRON_USDT = ApiToken(
        tokenId: TRON_USDT_TOKEN_ID,
        name: "Tether USD",
        symbol: "USDT",
        decimals: 6,
        chain: .tron,
        tokenAddress: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
        label: "TRC-20"
    )

    public static let TRON_USDT_TESTNET = ApiToken(
        tokenId: TRON_USDT_TESTNET_TOKEN_ID,
        name: "Tether USD",
        symbol: "USDT",
        decimals: 6,
        chain: .tron,
        tokenAddress: "TG3XXyExBkPp9nzdajDZsozEu4BkaSJozs",
        label: "TRC-20"
    )

    public static let SOLANA_USDT_MAINNET = ApiToken(
        tokenId: SOLANA_USDT_MAINNET_TOKEN_ID,
        name: "Tether USD",
        symbol: "USDT",
        decimals: 6,
        chain: .solana,
        tokenAddress: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
        image: TON_USDT_MAINNET_IMAGE,
        label: "SOL",
        priceUsd: 1
    )

    public static let SOLANA_USDC_MAINNET = ApiToken(
        tokenId: SOLANA_USDC_MAINNET_TOKEN_ID,
        name: "USD Coin",
        symbol: "USDC",
        decimals: 6,
        chain: .solana,
        tokenAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        image: SOLANA_USDC_MAINNET_IMAGE,
        label: "SOL",
        priceUsd: 1
    )

    public static let ETH_USDT_MAINNET = ApiToken(
        tokenId: ETH_USDT_MAINNET_TOKEN_ID,
        name: "Tether USD",
        symbol: "USDT",
        decimals: 6,
        chain: .ethereum,
        tokenAddress: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
        image: TON_USDT_MAINNET_IMAGE,
        label: "ERC-20",
        priceUsd: 1
    )

    public static let ETH_USDC_MAINNET = ApiToken(
        tokenId: ETH_USDC_MAINNET_TOKEN_ID,
        name: "USD Coin",
        symbol: "USDC",
        decimals: 6,
        chain: .ethereum,
        tokenAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
        image: SOLANA_USDC_MAINNET_IMAGE,
        label: "ERC-20",
        priceUsd: 1
    )

    public static let BASE_USDT_MAINNET = ApiToken(
        tokenId: BASE_USDT_MAINNET_TOKEN_ID,
        name: "Tether USD",
        symbol: "USDT",
        decimals: 6,
        chain: .base,
        tokenAddress: "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2",
        image: TON_USDT_MAINNET_IMAGE,
        label: "ERC-20",
        priceUsd: 1
    )

    public static let BASE_USDC_MAINNET = ApiToken(
        tokenId: BASE_USDC_MAINNET_TOKEN_ID,
        name: "USD Coin",
        symbol: "USDC",
        decimals: 6,
        chain: .base,
        tokenAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        image: SOLANA_USDC_MAINNET_IMAGE,
        label: "ERC-20",
        priceUsd: 1
    )

    public static let BSC_USDT_MAINNET = ApiToken(
        tokenId: BSC_USDT_MAINNET_TOKEN_ID,
        name: "Tether USD",
        symbol: "USDT",
        decimals: 18,
        chain: .bnb,
        tokenAddress: "0x55d398326f99059ff775485246999027b3197955",
        image: TON_USDT_MAINNET_IMAGE,
        label: "BEP-20",
        priceUsd: 1
    )

    public static let AVALANCHE_USDT_MAINNET = ApiToken(
        tokenId: AVALANCHE_USDT_MAINNET_TOKEN_ID,
        name: "Tether USD",
        symbol: "USDT",
        decimals: 6,
        chain: .avalanche,
        tokenAddress: "0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7",
        image: TON_USDT_MAINNET_IMAGE,
        label: "ERC-20",
        priceUsd: 1
    )

    public static let HYPERLIQUID_USDC_MAINNET = ApiToken(
        tokenId: HYPERLIQUID_USDC_MAINNET_TOKEN_ID,
        name: "USD Coin",
        symbol: "USDC",
        decimals: 6,
        chain: .hyperliquid,
        tokenAddress: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
        image: SOLANA_USDC_MAINNET_IMAGE,
        label: "ERC-20",
        priceUsd: 1
    )

    public static let STAKED_TON = ApiToken(
        tokenId: STAKED_TON_TOKEN_ID,
        name: "Staked Gram",
        symbol: "STAKED",
        decimals: 9,
        chain: .ton
    )

    public static let STAKED_MYCOIN = ApiToken(
        tokenId: STAKED_MYCOIN_TOKEN_ID,
        name: "Staked $MY",
        symbol: "stMY",
        decimals: 9,
        chain: .ton
    )
    
    
    public static let TON_USDE = ApiToken(
        tokenId: TON_USDE_TOKEN_ID,
        name: "Ethena USDe",
        symbol: "USDe",
        decimals: 6,
        chain: .ton,
        tokenAddress: "EQAIb6KmdfdDR7CN1GBqVJuP25iCnLKCvBlJ07Evuu2dzP5f",
        image: "https://imgproxy.toncenter.com/binMwUmcnFtjvgjp4wSEbsECXwfXUwbPkhVvsvpubNw/pr:small/aHR0cHM6Ly9tZXRhZGF0YS5sYXllcnplcm8tYXBpLmNvbS9hc3NldHMvVVNEZS5wbmc"
    )
    
    public static let TON_TSUSDE = ApiToken(
        tokenId: TON_TSUSDE_TOKEN_ID,
        name: "Ethena tsUSDe",
        symbol: "tsUSDe",
        decimals: 6,
        chain: .ton,
        tokenAddress: "EQDQ5UUyPHrLcQJlPAczd_fjxn8SLrlNQwolBznxCdSlfQwr",
        image: "https://cache.tonapi.io/imgproxy/vGZJ7erwsWPo7DpVG_V7ygNn7VGs0szZXcNLHB_l0ms/rs:fill:200:200:1/g:no/aHR0cHM6Ly9tZXRhZGF0YS5sYXllcnplcm8tYXBpLmNvbS9hc3NldHMvdHNVU0RlLnBuZw.webp"
    )
    
    public static let defaultTokens: [String: ApiToken] = [
        TONCOIN_TOKEN_ID: .TONCOIN,
        TRX_TOKEN_ID: .TRX,
        SOLANA_TOKEN_ID: .SOLANA,
        ROBINHOOD_TOKEN_ID: .ROBINHOOD,
        ARC_TOKEN_ID: .ARC,
        BITCOIN_TOKEN_ID: .BITCOIN,
        LITECOIN_TOKEN_ID: .LITECOIN,
        BITCOINCASH_TOKEN_ID: .BITCOINCASH,
        DOGECOIN_TOKEN_ID: .DOGECOIN,
        ZCASH_TOKEN_ID: .ZCASH,
        MYCOIN_TOKEN_ID: .MYCOIN,
        TON_USDE_TOKEN_ID: .TON_USDE,
        STAKED_TON_TOKEN_ID: .STAKED_TON,
        STAKED_MYCOIN_TOKEN_ID: .STAKED_MYCOIN,
        TON_TSUSDE_TOKEN_ID: .TON_TSUSDE,
        TON_USDT_TOKEN_ID: .TON_USDT,
        TRON_USDT_TOKEN_ID: .TRON_USDT,
        SOLANA_USDT_MAINNET_TOKEN_ID: .SOLANA_USDT_MAINNET,
    ]
}


// MARK: - ApiTokenPrice

public struct ApiTokenPrice: Equatable, Hashable, Codable, Sendable {
    public var priceUsd: Double
    public var percentChange24h: Double?
}

extension ApiToken {
    public var percentChange24hRounded: Double? {
        percentChange24h?.rounded(decimals: 2)
    }
}
