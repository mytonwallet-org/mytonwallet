//
//  TokenStore.swift
//  MyWalletAir
//
//  Created by Sina on 10/30/24.
//

import Foundation
import WalletContext
import Perception
import Dependencies
import WalletCoreTypes

public var TokenStore: _TokenStore { _TokenStore.shared }
/// Price history by token tokenId and period raw value
private typealias PriceHistoryCache = [String: [String: ApiPriceHistory]]
private let TOKEN_DETAILS_CACHE_VALIDITY: TimeInterval = 15 * 60
private let TOKEN_DETAILS_PRELOAD_LIMIT = 20
private let TOKEN_DETAILS_CACHE_LIMIT_PER_ACCOUNT = 50
private let log = Log("TokenStore")

struct TokenDetailsRequest: Sendable {
    let id: UUID
    let task: Task<ApiTokenDetails?, Error>
}

private struct TokenDetailsPreloadSnapshot: Sendable {
    let accountId: String
    let tokens: [ApiToken]
}

private struct TokenDetailsPreloadRequest: Sendable {
    let id: UUID
    let task: Task<Void, Never>
}

private struct TokenDetailsPreloadState: Sendable {
    var isPending = false
    var request: TokenDetailsPreloadRequest?
}

private struct TokenDetailsPersistenceRequest: Sendable {
    let id: UUID
    let task: Task<Void, Never>
}

@Perceptible
public final class _TokenStore: Sendable {

    public static let shared = _TokenStore()
    
    private let _baseCurrency: UnfairLock<MBaseCurrency?> = .init(initialState: nil)
    private let _tokens: UnfairLock<[String: ApiToken]> = .init(initialState: _TokenStore.defaultTokens)
    private let _swapAssets: UnfairLock<[ApiToken]?> = .init(initialState: nil)
    private let _swapPairs: UnfairLock<[String: [MPair]]> = .init(initialState: [:])
    private let _currencyRates: UnfairLock<[String: MDouble]> = .init(initialState: [:])
    private let _tokenDetails: UnfairLock<TokenDetailsCache> = .init(initialState: TokenDetailsCache())
    private let tokenDetailsRequests: UnfairLock<[String: TokenDetailsRequest]> = .init(initialState: [:])
    private let isAppForeground: UnfairLock<Bool> = .init(initialState: true)

    private let sharedCache = SharedCache()

    @PerceptionIgnored
    private let updateTokensTask: UnfairLock<Task<Void, Never>?> = .init(initialState: nil)
    @PerceptionIgnored
    private let tokenDetailsPreloadState: UnfairLock<TokenDetailsPreloadState> = .init(initialState: .init())
    @PerceptionIgnored
    private let tokenDetailsMaintenanceTask: UnfairLock<Task<Void, Never>?> = .init(initialState: nil)
    @PerceptionIgnored
    private let tokenDetailsPersistenceRequest: UnfairLock<TokenDetailsPersistenceRequest?> = .init(initialState: nil)
    @PerceptionIgnored
    private let tokenDetailsDiskAccess: UnfairLock<Void> = .init(initialState: ())
    
    private init() {}

    public private(set) var baseCurrency: MBaseCurrency {
        get { _baseCurrency.withLock { $0 } ?? DEFAULT_PRICE_CURRENCY }
        set { _baseCurrency.withLock { $0 = newValue } }
    }
    
    public private(set) var currencyRates: [String: MDouble] {
        get { _currencyRates.withLock { $0 } }
        set { _currencyRates.withLock { $0 = newValue } }
    }
    
    public private(set) var tokens: [String: ApiToken] {
        get { _tokens.withLock { $0 } }
        set {
            withMutation(keyPath: \._tokens) {
                _tokens.withLock { $0 = newValue }
            }
        }
    }
    
    public subscript(_ tokenId: String) -> ApiToken? {
        access(keyPath: \._tokens)
        return _tokens.withLock { $0[tokenId] }
    }

    public private(set) var swapAssets: [ApiToken]? {
        get { _swapAssets.withLock { $0 } }
        set { _swapAssets.withLock { $0 = newValue } }
    }

    public var swapPairs: [String: [MPair]] {
        get { _swapPairs.withLock { $0 } }
        set { _swapPairs.withLock { $0 = newValue } }
    }
    
    public var baseCurrencyRate: Double {
        return currencyRates[baseCurrency.rawValue]?.value ?? 1.0
    }
    
    private func loadTokensFromCache() {
        self.baseCurrency = AppStorageHelper.tokensCurrency() ?? DEFAULT_PRICE_CURRENCY
        if let ratesDict = AppStorageHelper.currencyRatesDict() {
            self.currencyRates = ratesDict
        }
        if var tokensDict = AppStorageHelper.tokensDict() {
            tokensDict.merge(Self.defaultTokens) { old, _ in old }
            self.tokens = tokensDict
            WalletCoreData.notify(event: .tokensChanged)
        } else {
            self.tokens = Self.defaultTokens
            // do not notify
        }
    }
    
    private func loadSwapAssetsFromCache() {
        guard let assets = AppStorageHelper.swapAssetsArray() else { return }
        guard !assets.contains(where: { $0.chain == .ton && !$0.isNative && $0.tokenAddress?.nilIfEmpty == nil }) else {
            log.error("ignoring invalid swap assets cache")
            return
        }
        swapAssets = assets.sorted {
            $0.displayName(strippingLabelWhenShown: false) < $1.displayName(strippingLabelWhenShown: false)
        }
        WalletCoreData.notify(event: .swapTokensChanged)
    }
    
    public func loadFromCache() {
        loadTokensFromCache()
        loadSwapAssetsFromCache()
        loadTokenDetailsFromCache()
        loadPriceHistoryFromCache()
        scheduleSharedCacheUpdate()
        WalletCoreData.add(eventObserver: self)
        startTokenDetailsMaintenance()
        scheduleTokenDetailsPreload()
    }
    
    func start() async {
        await enqueueTokenUpdate(priority: .userInitiated) { [self] in
            loadFromCache()
        }.value
    }

    /// Consult the current catalog when opening a legacy link, after the wallet has unlocked.
    public func resolveTokenLink(_ reference: String) -> String {
        let id = LegacyTokenReference.resolve(reference)
        guard !id.contains(":"), !id.isEmpty, id != "native" else { return id }
        let parts = id.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)

        func matches(_ token: ApiToken) -> Bool {
            if case .other = token.chain, token.tokenId == "\(token.chain.rawValue):\(id)" { return true }
            guard parts.count == 2, parts[0] == token.chain.rawValue, !parts[1].isEmpty,
                  let separator = token.tokenId.firstIndex(of: ":") else { return false }
            let address = String(token.tokenId[token.tokenId.index(after: separator)...])
            guard address != "native" else { return false }

            func matchesAddress(_ address: String) -> Bool {
                let key = address.filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.lowercased()
                return parts[1] == key.prefix(10) || parts[1] == key
            }
            return matchesAddress(address) || (token.tokenAddress != address && token.tokenAddress.map(matchesAddress) == true)
        }

        var owners = Set(tokens.values.lazy.filter(matches).map(\.tokenId))
        if let swapAssets { owners.formUnion(swapAssets.lazy.filter(matches).map(\.tokenId)) }
        guard owners.count == 1, let owner = owners.first else { return id }
        return owner
    }

    public func getToken(tokenId: String) -> ApiToken? {
        tokens[tokenId] ?? TokenStore.swapAssets?.first(where: { swapAsset in
            swapAsset.tokenId == tokenId
        })
    }
    
    public func getToken(tokenIdOrAddress: String) -> ApiToken? {
        tokens[tokenIdOrAddress] ?? tokens.values.first(where: { token in
            token.tokenAddress == tokenIdOrAddress
        }) ?? TokenStore.swapAssets?.first(where: { swapAsset in
            swapAsset.tokenId == tokenIdOrAddress || swapAsset.tokenAddress == tokenIdOrAddress
        })
    }

    public func getDisplayToken(tokenIdOrAddress: String) -> ApiToken {
        getToken(tokenIdOrAddress: tokenIdOrAddress) ?? .unknown(tokenId: tokenIdOrAddress)
    }
    
    public func getNativeToken(chain: ApiChain) -> ApiToken {
        tokens[chain.nativeToken.tokenId]!
    }
    
    private func process(
        newTokens: [String: ApiToken],
        kind: ApiUpdate.UpdateTokens.Kind,
        removedTokenIds: [String],
        isIncomplete: Bool,
        unpricedTokenIds: Set<String>
    ) {
        assert(!Thread.isMainThread)
        var tokens = _mergingTokenUpdate(
            currentTokens: self.tokens,
            newTokens: newTokens,
            kind: kind,
            removedTokenIds: removedTokenIds,
            isIncomplete: isIncomplete,
            unpricedTokenIds: unpricedTokenIds
        )
        _applyFixups(tokens: &tokens)
        guard self.tokens != tokens else {
            return
        }
        self.tokens = tokens
        WalletCoreData.notify(event: .tokensChanged)
        if tokens.count > 0 {
            AppStorageHelper.save(baseCurrency: self.baseCurrency, tokens: tokens, currencyRates: self.currencyRates)
        }
        scheduleSharedCacheUpdate()
    }

    func _mergingTokenUpdate(
        currentTokens: [String: ApiToken],
        newTokens: [String: ApiToken],
        kind: ApiUpdate.UpdateTokens.Kind,
        removedTokenIds: [String],
        isIncomplete: Bool = false,
        unpricedTokenIds: Set<String> = []
    ) -> [String: ApiToken] {
        var tokens = currentTokens
        let defaultTokenIds = Set(Self.defaultTokens.keys)

        if kind.isFull && !isIncomplete {
            let retainedTokenIds = Set(newTokens.keys).union(defaultTokenIds)
            tokens = tokens.filter { retainedTokenIds.contains($0.key) }
        }
        for tokenId in removedTokenIds where !defaultTokenIds.contains(tokenId) {
            tokens[tokenId] = nil
        }
        for (tokenId, newToken) in newTokens {
            tokens[tokenId] = _merge(
                cached: currentTokens[tokenId],
                incoming: newToken,
                arePricesFresh: kind.arePricesFresh && !unpricedTokenIds.contains(tokenId)
            )
        }

        return tokens
    }
    
    func _merge(cached: ApiToken?, incoming: ApiToken, arePricesFresh: Bool) -> ApiToken {
        guard let cached else { return incoming }

        let merged = ApiToken(
            tokenId: incoming.tokenId,
            name: incoming.name.nilIfEmpty ?? cached.name,
            // A missing localized name clears any value cached for the previous language.
            localizedName: incoming.localizedName?.nilIfEmpty,
            symbol: incoming.symbol.nilIfEmpty ?? cached.symbol,
            decimals: incoming.decimals.nilIfZero ?? cached.decimals,
            chain: incoming.chain,
            type: incoming.type ?? cached.type,
            tokenAddress: incoming.tokenAddress?.nilIfEmpty ?? cached.tokenAddress,
            tokenWalletAddress: incoming.tokenWalletAddress?.nilIfEmpty ?? cached.tokenWalletAddress,
            image: incoming.image?.nilIfEmpty ?? cached.image,
            isPopular: incoming.isPopular ?? cached.isPopular,
            keywords: incoming.keywords?.nilIfEmpty ?? cached.keywords,
            cmcSlug: incoming.cmcSlug?.nilIfEmpty ?? cached.cmcSlug,
            color: incoming.color?.nilIfEmpty ?? cached.color,
            isGaslessEnabled: incoming.isGaslessEnabled ?? cached.isGaslessEnabled,
            isStarsEnabled: incoming.isStarsEnabled ?? cached.isStarsEnabled,
            isTiny: incoming.isTiny ?? cached.isTiny,
            customPayloadApiUrl: incoming.customPayloadApiUrl?.nilIfEmpty ?? cached.customPayloadApiUrl,
            codeHash: incoming.codeHash?.nilIfEmpty ?? cached.codeHash,
            label: incoming.label?.nilIfEmpty ?? cached.label,
            isFromBackend: incoming.isFromBackend ?? cached.isFromBackend,
            precision: incoming.precision ?? cached.precision,
            priceUsd: arePricesFresh ? incoming.priceUsd ?? cached.priceUsd : cached.priceUsd ?? incoming.priceUsd,
            percentChange24h: arePricesFresh
                ? incoming.percentChange24h ?? cached.percentChange24h
                : cached.percentChange24h ?? incoming.percentChange24h
        )
        return merged
    }
    
    private func _applyFixups(tokens: inout [String: ApiToken]) {
        // Set potentially missing images
        if tokens[STAKED_MYCOIN_TOKEN_ID]?.image?.nilIfEmpty == nil {
            let image = tokens[MYCOIN_TOKEN_ID]!.image
            tokens[STAKED_MYCOIN_TOKEN_ID]?.image = image
        }
        if tokens[TRON_USDT_TOKEN_ID]?.image?.nilIfEmpty == nil {
            let image = tokens[TON_USDT_TOKEN_ID]!.image
            tokens[TRON_USDT_TOKEN_ID]?.image = image
        }
        if tokens[BSC_USDT_MAINNET_TOKEN_ID]?.image?.nilIfEmpty == nil {
            let image = tokens[TON_USDT_TOKEN_ID]!.image
            tokens[BSC_USDT_MAINNET_TOKEN_ID]?.image = image
        }
        if tokens[AVALANCHE_USDT_MAINNET_TOKEN_ID]?.image?.nilIfEmpty == nil {
            let image = tokens[TON_USDT_TOKEN_ID]!.image
            tokens[AVALANCHE_USDT_MAINNET_TOKEN_ID]?.image = image
        }
        if tokens[HYPERLIQUID_USDC_MAINNET_TOKEN_ID]?.image?.nilIfEmpty == nil {
            let image = tokens[SOLANA_USDC_MAINNET_TOKEN_ID]!.image
            tokens[HYPERLIQUID_USDC_MAINNET_TOKEN_ID]?.image = image
        }
    }
    
    // MARK: Base currency
    
    public func setBaseCurrency(currency: MBaseCurrency) async throws {
        await MainActor.run {
            AppStorageHelper.save(selectedCurrency: currency.rawValue)
        }
        self.baseCurrency = currency
        clearHistoryData()
        AppStorageHelper.save(baseCurrency: currency, tokens: tokens, currencyRates: self.currencyRates)
        WalletCoreData.notify(event: .baseCurrencyChanged(to: currency))
        scheduleSharedCacheUpdate()
    }
    
    public func getCurrencyRate(_ currency: MBaseCurrency) -> Double {
        _currencyRates.withLock { $0[currency.rawValue]?.value } ?? currency.fallbackExchangeRate
    }
    
    // MARK: -
    
    public func clean() {
        self.tokens = Self.defaultTokens
        self.swapAssets = nil
        self.swapPairs = [:]
        clearTokenDetailsCache()
    }

    /// Resets downloaded token data to bundled defaults, preserving the selected base currency.
    public func clearCache() async {
        // Queue the reset behind pending updates and their disk writes so they cannot restore stale data.
        await enqueueTokenUpdate(priority: .userInitiated) { [self] in
            clean()
            currencyRates = [:]
            clearHistoryData()
            AppStorageHelper.clearTokenCaches()
            AppStorageHelper.save(baseCurrency: baseCurrency, tokens: tokens, currencyRates: currencyRates)
            await sharedCache.update(from: self)
            startTokenDetailsMaintenance()
            WalletCoreData.notify(event: .tokensChanged)
            WalletCoreData.notify(event: .swapTokensChanged)
        }.value
    }

    @discardableResult
    private func enqueueTokenUpdate(priority: TaskPriority, _ operation: @escaping @Sendable () async -> Void) -> Task<Void, Never> {
        updateTokensTask.withLock { task in
            let previous = task
            let next = Task.detached(priority: priority) {
                await previous?.value
                await operation()
            }
            task = next
            return next
        }
    }

    internal static let defaultTokens: [String: ApiToken] = [
        TONCOIN_TOKEN_ID: .TONCOIN,
        TRX_TOKEN_ID: .TRX,
        SOLANA_TOKEN_ID: .SOLANA,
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
        TON_USDT_TESTNET_TOKEN_ID: .TON_USDT_TESTNET,
        TRON_USDT_TOKEN_ID: .TRON_USDT,
        TRON_USDT_TESTNET_TOKEN_ID: .TRON_USDT_TESTNET,
        SOLANA_USDT_MAINNET_TOKEN_ID: .SOLANA_USDT_MAINNET,
        SOLANA_USDC_MAINNET_TOKEN_ID: .SOLANA_USDC_MAINNET,
        ETH_TOKEN_ID: .ETH,
        ETH_USDT_MAINNET_TOKEN_ID: .ETH_USDT_MAINNET,
        ETH_USDC_MAINNET_TOKEN_ID: .ETH_USDC_MAINNET,
        BASE_TOKEN_ID: .BASE,
        BASE_USDT_MAINNET_TOKEN_ID: .BASE_USDT_MAINNET,
        BASE_USDC_MAINNET_TOKEN_ID: .BASE_USDC_MAINNET,
        BNB_TOKEN_ID: .BNB,
        BSC_USDT_MAINNET_TOKEN_ID: .BSC_USDT_MAINNET,
        POLYGON_TOKEN_ID: .POLYGON,
        ARBITRUM_TOKEN_ID: .ARBITRUM,
        OPTIMISM_TOKEN_ID: .OPTIMISM,
        MONAD_TOKEN_ID: .MONAD,
        AVALANCHE_TOKEN_ID: .AVALANCHE,
        AVALANCHE_USDT_MAINNET_TOKEN_ID: .AVALANCHE_USDT_MAINNET,
        HYPERLIQUID_TOKEN_ID: .HYPERLIQUID,
        HYPERLIQUID_USDC_MAINNET_TOKEN_ID: .HYPERLIQUID_USDC_MAINNET,
        ROBINHOOD_TOKEN_ID: .ROBINHOOD,
        ARC_TOKEN_ID: .ARC,
    ]

    // MARK: - Cached price history

    private let _priceHistory: UnfairLock<PriceHistoryCache> = .init(initialState: [:])
    private let priceHistoryDiskAccess: UnfairLock<Void> = .init(initialState: ())

    public func cachedPriceHistory(tokenId: String, period: ApiPriceHistoryPeriod) -> ApiPriceHistory? {
        guard let history = _priceHistory.withLock({ $0[tokenId]?[period.rawValue] }),
              Self.isPriceHistoryFresh(history, period: period) else { return nil }
        return history
    }

    public func setPriceHistory(tokenId: String, period: ApiPriceHistoryPeriod, history: ApiPriceHistory, baseCurrency: MBaseCurrency) -> Bool {
        let isAccepted = _baseCurrency.withLock { currentCurrency in
            guard (currentCurrency ?? DEFAULT_PRICE_CURRENCY) == baseCurrency else { return false }
            _priceHistory.withLock { $0[tokenId, default: [:]][period.rawValue] = history.points.isEmpty ? nil : history }
            return true
        }
        guard isAccepted else { return false }
        Task.detached(priority: .utility) { [self] in persistPriceHistory() }
        return true
    }

    private func clearHistoryData() {
        _priceHistory.withLock { $0 = [:] }
        priceHistoryDiskAccess.withLock { _ in
            AppStorageHelper.save(priceHistoryCache: [:])
        }
    }

    private func loadPriceHistoryFromCache() {
        guard let cache = AppStorageHelper.priceHistoryCache() else { return }
        let freshCache = cache.compactMapValues { periods in
            let freshPeriods = periods.filter { rawPeriod, history in
                ApiPriceHistoryPeriod(rawValue: rawPeriod).map { Self.isPriceHistoryFresh(history, period: $0) } ?? false
            }
            return freshPeriods.isEmpty ? nil : freshPeriods
        }
        _priceHistory.withLock { $0 = freshCache }
    }

    private func persistPriceHistory() {
        priceHistoryDiskAccess.withLock { _ in
            AppStorageHelper.save(priceHistoryCache: _priceHistory.withLock { $0 })
        }
    }

    private static func isPriceHistoryFresh(_ history: ApiPriceHistory, period: ApiPriceHistoryPeriod) -> Bool {
        guard let lastTimestamp = history.points.last?.first else { return false }
        return Date.now.timeIntervalSince1970 - lastTimestamp <= period.maxCacheAge
    }

    // MARK: - Cached token details

    public func cachedTokenDetails(tokenId: String) -> TokenDetailsCacheEntry? {
        let language = LocalizationSupport.shared.langCode
        let now = Date()
        return _tokenDetails.withLock {
            $0.cachedEntry(
                language: language,
                tokenId: tokenId,
                now: now,
                validity: TOKEN_DETAILS_CACHE_VALIDITY
            )
        }
    }

    public func setCachedTokenDetails(tokenId: String, details: ApiTokenDetails?) {
        storeCachedTokenDetails(
            accountId: AccountStore.currentAccountId,
            tokenId: tokenId,
            details: details
        )
    }

    public func refreshTokenDetails(accountId: String, token: ApiToken) async throws -> ApiTokenDetails? {
        let language = LocalizationSupport.shared.langCode
        rememberTokenDetails(accountId: accountId, tokenIds: [token.tokenId], promoteExisting: true)
        return try await requestTokenDetails(language: language, token: token)
    }

    private func storeCachedTokenDetails(accountId: String, tokenId: String, details: ApiTokenDetails?) {
        let language = LocalizationSupport.shared.langCode
        rememberTokenDetails(accountId: accountId, tokenIds: [tokenId], promoteExisting: true)
        updateTokenDetailsCache {
            $0.storing(
                language: language,
                tokenId: tokenId,
                details: details,
                fetchedAt: .now
            )
        }
    }

    private func loadTokenDetailsFromCache() {
        guard let loadedCache = AppStorageHelper.tokenDetailsCache() else { return }
        let sanitizedCache = loadedCache.sanitized(
            validAccountIds: Set(AccountStore.accountsById.keys),
            limit: TOKEN_DETAILS_CACHE_LIMIT_PER_ACCOUNT,
            now: .now,
            validity: TOKEN_DETAILS_CACHE_VALIDITY
        )
        _tokenDetails.withLock { $0 = sanitizedCache }
        if sanitizedCache != loadedCache {
            scheduleTokenDetailsPersistence()
        }
    }

    private func rememberTokenDetails(accountId: String, tokenIds: [String], promoteExisting: Bool) {
        updateTokenDetailsCache {
            $0.remembering(
                accountId: accountId,
                tokenIds: tokenIds,
                limit: TOKEN_DETAILS_CACHE_LIMIT_PER_ACCOUNT,
                promoteExisting: promoteExisting
            ).removingExpired(now: .now, validity: TOKEN_DETAILS_CACHE_VALIDITY)
        }
    }

    private func requestTokenDetails(language: String, token: ApiToken) async throws -> ApiTokenDetails? {
        let request = tokenDetailsRequests.withLock { requests in
            Self.startTokenDetailsRequests(language: language, tokens: [token], requests: &requests)[token.tokenId]!
        }
        return try await resolveTokenDetailsRequest(language: language, tokenId: token.tokenId, request: request)
    }

    private func requestTokenDetails(language: String, tokens: [ApiToken]) async throws {
        let requests = tokenDetailsRequests.withLock { requests in
            Self.startTokenDetailsRequests(language: language, tokens: tokens, requests: &requests)
        }
        try await withThrowingTaskGroup(of: Void.self) { group in
            for (tokenId, request) in requests {
                group.addTask {
                    _ = try await self.resolveTokenDetailsRequest(language: language, tokenId: tokenId, request: request)
                }
            }
            try await group.waitForAll()
        }
    }

    static func startTokenDetailsRequests(
        language: String,
        tokens: [ApiToken],
        requests: inout [String: TokenDetailsRequest],
        fetch: @escaping @Sendable ([String]) async throws -> [String: ApiTokenDetails] = {
            try await Api.fetchTokenDetails(tokens: $0)
        }
    ) -> [String: TokenDetailsRequest] {
        var seenTokenIds = Set<String>()
        let uniqueTokens = tokens.filter { seenTokenIds.insert($0.tokenId).inserted }
        let newTokens = uniqueTokens.filter { requests["\(language):\($0.tokenId)"] == nil }
        if !newTokens.isEmpty {
            let batchTask = Task.detached(priority: .utility) {
                try await fetch(newTokens.map(\.tokenId))
            }
            for token in newTokens {
                requests["\(language):\(token.tokenId)"] = TokenDetailsRequest(
                    id: UUID(),
                    task: Task.detached(priority: .utility) {
                        try await batchTask.value[token.tokenId]
                    }
                )
            }
        }
        return Dictionary(uniqueKeysWithValues: uniqueTokens.map { token in
            (token.tokenId, requests["\(language):\(token.tokenId)"]!)
        })
    }

    private func resolveTokenDetailsRequest(
        language: String,
        tokenId: String,
        request: TokenDetailsRequest
    ) async throws -> ApiTokenDetails? {
        let requestKey = "\(language):\(tokenId)"
        do {
            let details = try await request.task.value
            if finishTokenDetailsRequest(key: requestKey, id: request.id) {
                updateTokenDetailsCache {
                    $0.storing(
                        language: language,
                        tokenId: tokenId,
                        details: details,
                        fetchedAt: .now
                    )
                }
            }
            return details
        } catch {
            _ = finishTokenDetailsRequest(key: requestKey, id: request.id)
            throw error
        }
    }

    private func finishTokenDetailsRequest(key: String, id: UUID) -> Bool {
        tokenDetailsRequests.withLock { requests in
            guard requests[key]?.id == id else { return false }
            requests[key] = nil
            return true
        }
    }

    private func updateTokenDetailsCache(
        _ transform: @Sendable (TokenDetailsCache) -> TokenDetailsCache
    ) {
        let didUpdate = _tokenDetails.withLock { cache in
            let updatedCache = transform(cache)
            if updatedCache != cache {
                cache = updatedCache
                return true
            }
            return false
        }
        if didUpdate {
            scheduleTokenDetailsPersistence()
        }
    }

    private func scheduleTokenDetailsPreload() {
        guard DebugTokenInfoMock.preset == .disabled,
              isAppForeground.withLock({ $0 })
        else { return }
        tokenDetailsPreloadState.withLock { state in
            state.isPending = true
            guard state.request == nil else { return }
            let id = UUID()
            let task = Task { [weak self] in
                guard let self else { return }
                await self.runTokenDetailsPreloadWorker(id: id)
            }
            state.request = TokenDetailsPreloadRequest(id: id, task: task)
        }
    }

    private func runTokenDetailsPreloadWorker(id: UUID) async {
        while !Task.isCancelled {
            do {
                try await Task.sleep(for: .seconds(0.3))
            } catch {
                break
            }
            let shouldRun = tokenDetailsPreloadState.withLock { state in
                guard state.request?.id == id else { return false }
                state.isPending = false
                return true
            }
            guard shouldRun else { return }

            await preloadTokenDetails()

            let shouldRunAgain = tokenDetailsPreloadState.withLock { state in
                guard state.request?.id == id else { return false }
                if state.isPending {
                    return true
                }
                state.request = nil
                return false
            }
            if !shouldRunAgain { return }
        }
        tokenDetailsPreloadState.withLock { state in
            guard state.request?.id == id else { return }
            state = TokenDetailsPreloadState()
        }
    }

    private func cancelTokenDetailsPreload() {
        tokenDetailsPreloadState.withLock { state in
            state.request?.task.cancel()
            state = TokenDetailsPreloadState()
        }
    }

    private func preloadTokenDetails() async {
        guard !Task.isCancelled,
              DebugTokenInfoMock.preset == .disabled,
              isAppForeground.withLock({ $0 }),
              let snapshot = await tokenDetailsPreloadSnapshot()
        else { return }

        rememberTokenDetails(
            accountId: snapshot.accountId,
            tokenIds: snapshot.tokens.map(\.tokenId),
            promoteExisting: false
        )
        let uncachedTokens = snapshot.tokens.filter { cachedTokenDetails(tokenId: $0.tokenId) == nil }
        guard !uncachedTokens.isEmpty,
              !Task.isCancelled,
              DebugTokenInfoMock.preset == .disabled,
              isAppForeground.withLock({ $0 }),
              AccountStore.accountId == snapshot.accountId
        else { return }
        do {
            try await requestTokenDetails(
                language: LocalizationSupport.shared.langCode,
                tokens: uncachedTokens
            )
        } catch {}
    }

    @MainActor
    private func tokenDetailsPreloadSnapshot() -> TokenDetailsPreloadSnapshot? {
        guard let accountId = AccountStore.accountId,
              let tokenBalances = BalanceDataStore.walletTokensData(accountId: accountId)?.allTokenBalances
        else { return nil }

        var seenTokenIds = Set<String>()
        let tokens = tokenBalances.compactMap { tokenBalance -> ApiToken? in
            guard !tokenBalance.isStaking,
                  seenTokenIds.insert(tokenBalance.tokenId).inserted
            else { return nil }
            return self.tokens[tokenBalance.tokenId]
        }.prefix(TOKEN_DETAILS_PRELOAD_LIMIT)
        return TokenDetailsPreloadSnapshot(accountId: accountId, tokens: Array(tokens))
    }

    private func startTokenDetailsMaintenance() {
        tokenDetailsMaintenanceTask.withLock { task in
            guard task == nil else { return }
            task = Task.detached(priority: .background) { [weak self] in
                while !Task.isCancelled {
                    do {
                        try await Task.sleep(for: .seconds(60))
                    } catch {
                        return
                    }
                    guard let self, self.isAppForeground.withLock({ $0 }) else { continue }
                    self.scheduleTokenDetailsPreload()
                }
            }
        }
    }

    private func scheduleTokenDetailsPersistence() {
        guard isAppForeground.withLock({ $0 }) else {
            flushTokenDetailsPersistence()
            return
        }
        tokenDetailsPersistenceRequest.withLock { request in
            request?.task.cancel()
            let id = UUID()
            let task = Task.detached(priority: .background) { [weak self] in
                do {
                    try await Task.sleep(for: .seconds(0.2))
                    try Task.checkCancellation()
                    guard let self else { return }
                    self.persistTokenDetails(id: id)
                } catch {}
            }
            request = TokenDetailsPersistenceRequest(id: id, task: task)
        }
    }

    private func persistTokenDetails(id: UUID) {
        guard !Task.isCancelled else { return }
        let cache = _tokenDetails.withLock { $0 }
        guard !Task.isCancelled else { return }
        tokenDetailsDiskAccess.withLock { _ in
            guard !Task.isCancelled,
                  tokenDetailsPersistenceRequest.withLock({ $0?.id == id })
            else { return }
            AppStorageHelper.save(tokenDetailsCache: cache)
        }
        tokenDetailsPersistenceRequest.withLock { request in
            if request?.id == id {
                request = nil
            }
        }
    }

    private func flushTokenDetailsPersistence() {
        tokenDetailsPersistenceRequest.withLock { request in
            request?.task.cancel()
            request = nil
        }
        tokenDetailsDiskAccess.withLock { _ in
            let cache = _tokenDetails.withLock { $0 }
            AppStorageHelper.save(tokenDetailsCache: cache)
        }
    }

    private func clearTokenDetailsCache() {
        cancelTokenDetailsPreload()
        tokenDetailsMaintenanceTask.withLock {
            $0?.cancel()
            $0 = nil
        }
        tokenDetailsRequests.withLock { requests in
            requests.values.forEach { $0.task.cancel() }
            requests.removeAll()
        }
        _tokenDetails.withLock { $0 = TokenDetailsCache() }
        flushTokenDetailsPersistence()
    }

    // MARK: - Shared Cache

    private func scheduleSharedCacheUpdate() {
        Task.detached(priority: .background) { [self] in
            await sharedCache.update(from: self)
        }
    }
}

private extension SharedCache {
    // Read the latest state on the writer actor, including any reset since the update was scheduled.
    func update(from store: _TokenStore) {
        update(tokens: store.tokens, baseCurrency: store.baseCurrency, rates: store.currencyRates)
    }
}

extension _TokenStore: WalletCoreData.EventsObserver {
    
    public func walletCore(event: WalletCoreData.Event) {
        switch event {
        case .updateCurrencyRates(let update):
            let oldBaseCurrencyRate = self.baseCurrencyRate
            self.currencyRates = update.rates
            if self.baseCurrencyRate != oldBaseCurrencyRate {
                WalletCoreData.notify(event: .tokensChanged)
            }
            scheduleSharedCacheUpdate()

        case .updateTokens(let dict):
            guard
                let kindString = dict["kind"] as? String,
                let kind = ApiUpdate.UpdateTokens.Kind(rawValue: kindString)
            else {
                log.fault("updateTokens missing or invalid kind")
                return
            }
            let removedTokenIds = dict["removedTokenIds"] as? [String] ?? []
            let isIncomplete = dict["isIncomplete"] as? Bool == true
            let unpricedTokenIds = Set(dict["unpricedTokenIds"] as? [String] ?? [])
            nonisolated(unsafe) let dict = dict
            enqueueTokenUpdate(priority: .low) {
                do {
                    let tokens = try (dict["tokens"] as? [String: Any]).orThrow().mapValues { try ApiToken(any: $0) }
                    await Task.yield()
                    try Task.checkCancellation()

                    self.process(
                        newTokens: tokens,
                        kind: kind,
                        removedTokenIds: removedTokenIds,
                        isIncomplete: isIncomplete,
                        unpricedTokenIds: unpricedTokenIds
                    )

                } catch is CancellationError {
                } catch {
                    log.fault("failed to decode updateTokens \(error, .public)")
                }
            }

        case .baseCurrencyChanged(to: let currency):
            if self.baseCurrency != currency {
                self.baseCurrency = currency
                clearHistoryData()
                WalletCoreData.notify(event: .tokensChanged)
                scheduleSharedCacheUpdate()
            }
            scheduleTokenDetailsPreload()

        case .updateSwapTokens(let update):
            enqueueTokenUpdate(priority: .background) {
                let tokens: [ApiToken] = update.tokens.values.sorted {
                    $0.displayName(strippingLabelWhenShown: false) < $1.displayName(strippingLabelWhenShown: false)
                }
                AppStorageHelper.save(swapAssetsArray: tokens)
                self.swapAssets = tokens
                WalletCoreData.notify(event: .swapTokensChanged)
            }

        case .tokensChanged, .assetsAndActivityDataUpdated:
            scheduleTokenDetailsPreload()

        case .balanceChanged(let accountId):
            if accountId == AccountStore.accountId {
                scheduleTokenDetailsPreload()
            }

        case .accountChanged:
            scheduleTokenDetailsPreload()

        case .accountDeleted(let accountId):
            updateTokenDetailsCache { $0.removingAccount(accountId) }

        case .applicationWillEnterForeground:
            isAppForeground.withLock { $0 = true }
            scheduleTokenDetailsPreload()

        case .applicationDidEnterBackground:
            isAppForeground.withLock { $0 = false }
            cancelTokenDetailsPreload()
            flushTokenDetailsPersistence()

        case .accountsReset:
            clearTokenDetailsCache()

        default:
            break
        }
    }
}

extension _TokenStore: DependencyKey {
    public static var liveValue: _TokenStore { shared }
}

extension DependencyValues {
    public var tokenStore: _TokenStore {
        self[_TokenStore.self]
    }
}



extension AppStorageHelper {
    // MARK: - Tokens dict
    private static let tokensCurrencyKey = "cache.tokens.currency"
    private static let tokensKey = "cache.tokensById"
    private static let currencyRatesKey = "cache.currencyRates"
    private static let tokenDetailsCacheURL = URL.cachesDirectory
        .appending(components: "air", "token-details-by-id.json")
    private static let priceHistoryCacheURL = URL.cachesDirectory
        .appending(components: "air", "price-history-by-token-id.json")
    
    fileprivate static func save(baseCurrency: MBaseCurrency, tokens: [String: ApiToken], currencyRates: [String: MDouble]) {
        UserDefaults.standard.set(baseCurrency.rawValue, forKey: tokensCurrencyKey)
        if let data = try? JSONEncoder().encode(tokens) {
            UserDefaults.standard.set(data, forKey: AppStorageHelper.tokensKey)
        }
        if let data = try? JSONEncoder().encode(currencyRates) {
            UserDefaults.standard.set(data, forKey: AppStorageHelper.currencyRatesKey)
        }
    }
    
    fileprivate static func tokensCurrency() -> MBaseCurrency? {
        if let data = UserDefaults.standard.string(forKey: tokensCurrencyKey) {
            return MBaseCurrency(rawValue: data)
        }
        return nil
    }
    
    fileprivate static func tokensDict() -> [String: ApiToken]? {
        if let data = UserDefaults.standard.data(forKey: AppStorageHelper.tokensKey),
           let tokens = try? JSONDecoder().decode([String:ApiToken].self, from: data) {
            return tokens
        }
        return nil
    }
    
    fileprivate static func currencyRatesDict() -> [String: MDouble]? {
        if let data = UserDefaults.standard.data(forKey: AppStorageHelper.currencyRatesKey),
           let currencyRates = try? JSONDecoder().decode([String: MDouble].self, from: data) {
            return currencyRates
        }
        return nil
    }

    fileprivate static func save(tokenDetailsCache: TokenDetailsCache) {
        guard !tokenDetailsCache.recentTokenIdsByAccountId.isEmpty else {
            try? FileManager.default.removeItem(at: tokenDetailsCacheURL)
            return
        }
        do {
            try FileManager.default.createDirectory(
                at: tokenDetailsCacheURL.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            let data = try JSONEncoder().encode(tokenDetailsCache)
            try data.write(to: tokenDetailsCacheURL, options: .atomic)
        } catch {
            log.error("failed to save token details cache \(error, .public)")
        }
    }

    fileprivate static func tokenDetailsCache() -> TokenDetailsCache? {
        guard FileManager.default.fileExists(atPath: tokenDetailsCacheURL.path()) else { return nil }
        do {
            let data = try Data(contentsOf: tokenDetailsCacheURL)
            return try JSONDecoder().decode(TokenDetailsCache.self, from: data)
        } catch {
            try? FileManager.default.removeItem(at: tokenDetailsCacheURL)
            log.error("failed to decode token details cache \(error, .public)")
            return nil
        }
    }
    
    fileprivate static func save(priceHistoryCache: PriceHistoryCache) {
        guard !priceHistoryCache.isEmpty else {
            try? FileManager.default.removeItem(at: priceHistoryCacheURL)
            return
        }
        do {
            try FileManager.default.createDirectory(
                at: priceHistoryCacheURL.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            let data = try JSONEncoder().encode(priceHistoryCache)
            try data.write(to: priceHistoryCacheURL, options: .atomic)
        } catch {
            log.error("failed to save price history cache \(error, .public)")
        }
    }

    fileprivate static func priceHistoryCache() -> PriceHistoryCache? {
        guard FileManager.default.fileExists(atPath: priceHistoryCacheURL.path()) else { return nil }
        do {
            let data = try Data(contentsOf: priceHistoryCacheURL)
            return try JSONDecoder().decode(PriceHistoryCache.self, from: data)
        } catch {
            try? FileManager.default.removeItem(at: priceHistoryCacheURL)
            log.error("failed to decode price history cache \(error, .public)")
            return nil
        }
    }

    // MARK: - SwapAssets dict
    private static let swapAssetsArrayKey = "cache.swapAssetsById"

    fileprivate static func clearTokenCaches() {
        for key in [tokensKey, currencyRatesKey, swapAssetsArrayKey] {
            UserDefaults.standard.removeObject(forKey: key)
        }
    }
    public static func save(swapAssetsArray: [ApiToken]) {
        if let data = try? JSONEncoder().encode(swapAssetsArray) {
            UserDefaults.standard.set(data, forKey: AppStorageHelper.swapAssetsArrayKey)
        }
    }
    fileprivate static func swapAssetsArray() -> [ApiToken]? {
        guard let data = UserDefaults.standard.data(forKey: swapAssetsArrayKey) else { return nil }
        return try? JSONDecoder().decode([ApiToken].self, from: data)
    }
}
