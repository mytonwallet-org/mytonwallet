import Foundation
import Testing
@testable import WalletCore

@Suite("TokenStore Merge")
struct TokenStoreMergeTests {
    @Test
    func `SDK entry price survives both decoders and cache serialization`() throws {
        let payload: [String: Any] = [
            "tokenId": ApiToken.TON_USDT.tokenId, "name": "Tether USD", "symbol": "USDT", "decimals": 6, "chain": "ton",
            "priceUsd": 0.999, "priceUsdForTrade": 1.0,
        ]
        let data = try JSONSerialization.data(withJSONObject: payload)
        let token = try JSONDecoder().decode(ApiToken.self, from: data)
        #expect(token.priceUsd == 0.999)
        #expect(token.priceUsdForTrade == 1)
        #expect(try ApiToken(any: payload) == token)
        #expect(try JSONDecoder().decode(ApiToken.self, from: JSONEncoder().encode(token)) == token)
    }

    @Test
    func `a malformed price leaves the token without prices instead of failing its update`() throws {
        let payload: [String: Any] = [
            "tokenId": ApiToken.TON_USDT.tokenId, "name": "Tether USD", "symbol": "USDT", "decimals": 6, "chain": "ton",
            "priceUsd": "0.999", "priceUsdForTrade": "0.999",
        ]
        let token = try JSONDecoder().decode(ApiToken.self, from: JSONSerialization.data(withJSONObject: payload))
        #expect(token.priceUsd == nil)
        #expect(token.priceUsdForTrade == nil)
    }

    @Test(arguments: [true, false])
    func `entry price follows the selected market quote`(arePricesFresh: Bool) {
        var cached = makeToken(localizedName: nil, image: nil, priceUsd: 0.999)
        cached.priceUsdForTrade = 1
        var incoming = makeToken(localizedName: nil, image: nil, priceUsd: 0.98)
        incoming.priceUsdForTrade = 0.98

        let merged = TokenStore._merge(cached: cached, incoming: incoming, arePricesFresh: arePricesFresh)

        #expect(merged.priceUsd == (arePricesFresh ? 0.98 : 0.999))
        #expect(merged.priceUsdForTrade == (arePricesFresh ? 0.98 : 1))
    }

    @Test
    func `fresh legacy quote clears an entry price belonging to an older quote`() {
        var cached = makeToken(localizedName: nil, image: nil, priceUsd: 0.999)
        cached.priceUsdForTrade = 1
        let incoming = makeToken(localizedName: nil, image: nil, priceUsd: 0.98)

        let merged = TokenStore._merge(cached: cached, incoming: incoming, arePricesFresh: true)

        #expect(merged.priceUsd == 0.98)
        #expect(merged.priceUsdForTrade == nil)
    }

    @Test
    func `incoming missing localized name clears cached language value`() {
        let cached = makeToken(localizedName: "Тезер", image: "https://example.com/token.png")
        let incoming = makeToken(localizedName: nil, image: nil)

        let merged = TokenStore._merge(cached: cached, incoming: incoming, arePricesFresh: true)

        #expect(merged.localizedName == nil)
        #expect(merged.image == cached.image)
    }

    @Test
    func `incoming localized name replaces cached language value`() {
        let cached = makeToken(localizedName: "Тезер", image: nil)
        let incoming = makeToken(localizedName: "泰达币", image: nil)

        let merged = TokenStore._merge(cached: cached, incoming: incoming, arePricesFresh: true)

        #expect(merged.localizedName == "泰达币")
    }

    @Test
    func `incoming empty localized name clears cached language value`() {
        let cached = makeToken(localizedName: "Тезер", image: "https://example.com/token.png")
        let incoming = makeToken(localizedName: "", image: nil)

        let merged = TokenStore._merge(cached: cached, incoming: incoming, arePricesFresh: true)

        #expect(merged.localizedName == nil)
        #expect(merged.image == cached.image)
    }

    @Test
    func `stale incoming prices preserve cached values`() {
        let cached = makeToken(localizedName: nil, image: nil, priceUsd: 2.5, percentChange24h: 4.2)
        let incoming = makeToken(localizedName: nil, image: nil, priceUsd: 3.1, percentChange24h: 0)

        let merged = TokenStore._merge(cached: cached, incoming: incoming, arePricesFresh: false)

        #expect(merged.priceUsd == cached.priceUsd)
        #expect(merged.percentChange24h == cached.percentChange24h)
    }

    @Test
    func `fresh incoming prices replace cached values`() {
        let cached = makeToken(localizedName: nil, image: nil, priceUsd: 2.5, percentChange24h: 4.2)
        let incoming = makeToken(localizedName: nil, image: nil, priceUsd: 2.7, percentChange24h: -1.3)

        let merged = TokenStore._merge(cached: cached, incoming: incoming, arePricesFresh: true)

        #expect(merged.priceUsd == incoming.priceUsd)
        #expect(merged.percentChange24h == incoming.percentChange24h)
    }

    @Test
    func `stale incoming prices fill missing cached values`() {
        let cached = makeToken(localizedName: nil, image: nil, priceUsd: nil, percentChange24h: nil)
        let incoming = makeToken(localizedName: nil, image: nil, priceUsd: 3.1, percentChange24h: 0)

        let merged = TokenStore._merge(cached: cached, incoming: incoming, arePricesFresh: false)

        #expect(merged.priceUsd == incoming.priceUsd)
        #expect(merged.percentChange24h == incoming.percentChange24h)
    }

    @Test
    func `partial update keeps unchanged tokens and removes explicit tokenIds`() {
        let retained = makeToken(tokenId: "retained", localizedName: nil, image: nil)
        let changed = makeToken(tokenId: "changed", localizedName: nil, image: nil, priceUsd: 1)
        let incoming = makeToken(tokenId: "changed", localizedName: nil, image: nil, priceUsd: 2)
        let removed = makeToken(tokenId: "removed", localizedName: nil, image: nil)

        let result = TokenStore._mergingTokenUpdate(
            currentTokens: [retained.tokenId: retained, changed.tokenId: changed, removed.tokenId: removed],
            newTokens: [incoming.tokenId: incoming],
            kind: .partial,
            removedTokenIds: [removed.tokenId]
        )

        #expect(result[retained.tokenId] == retained)
        #expect(result[changed.tokenId]?.priceUsd == incoming.priceUsd)
        #expect(result[removed.tokenId] == nil)
    }

    @Test(arguments: [ApiUpdate.UpdateTokens.Kind.full, .fromCache])
    func `complete snapshot drops tokens omitted from the incoming list`(kind: ApiUpdate.UpdateTokens.Kind) {
        let retained = makeToken(tokenId: "retained", localizedName: nil, image: nil)
        let omitted = makeToken(tokenId: "omitted", localizedName: nil, image: nil)

        let result = TokenStore._mergingTokenUpdate(
            currentTokens: [retained.tokenId: retained, omitted.tokenId: omitted],
            newTokens: [retained.tokenId: retained],
            kind: kind,
            removedTokenIds: []
        )

        #expect(result[retained.tokenId] == retained)
        #expect(result[omitted.tokenId] == nil)
    }

    @Test(arguments: [ApiUpdate.UpdateTokens.Kind.full, .fromCache])
    func `incomplete initial snapshot retains omitted tokens but honors explicit removals`(kind: ApiUpdate.UpdateTokens.Kind) {
        let held = makeToken(tokenId: "held", localizedName: nil, image: "cached-image", priceUsd: 12.5)
        let removed = makeToken(tokenId: "removed", localizedName: nil, image: nil)

        let result = TokenStore._mergingTokenUpdate(
            currentTokens: [held.tokenId: held, removed.tokenId: removed, ApiToken.TONCOIN.tokenId: .TONCOIN],
            newTokens: [:],
            kind: kind,
            removedTokenIds: [removed.tokenId, ApiToken.TONCOIN.tokenId],
            isIncomplete: true
        )

        #expect(result[held.tokenId] == held)
        #expect(result[removed.tokenId] == nil)
        #expect(result[ApiToken.TONCOIN.tokenId] == .TONCOIN)

        let complete = TokenStore._mergingTokenUpdate(
            currentTokens: result,
            newTokens: [:],
            kind: .full,
            removedTokenIds: []
        )
        #expect(complete[held.tokenId] == nil)
    }

    @Test(arguments: [ApiUpdate.UpdateTokens.Kind.full, .partial])
    func `placeholder price retains cached quote and a later fresh zero replaces it`(kind: ApiUpdate.UpdateTokens.Kind) {
        let cached = makeToken(localizedName: nil, image: nil, priceUsd: 1, percentChange24h: 2)
        let placeholder = makeToken(localizedName: nil, image: "new-image", priceUsd: 0, percentChange24h: 0)
        let initial = TokenStore._mergingTokenUpdate(
            currentTokens: [cached.tokenId: cached],
            newTokens: [placeholder.tokenId: placeholder],
            kind: kind,
            removedTokenIds: [],
            isIncomplete: kind == .full,
            unpricedTokenIds: [placeholder.tokenId]
        )

        #expect(initial[cached.tokenId]?.priceUsd == 1)
        #expect(initial[cached.tokenId]?.percentChange24h == 2)
        #expect(initial[cached.tokenId]?.image == "new-image")

        let priced = TokenStore._mergingTokenUpdate(
            currentTokens: initial,
            newTokens: [placeholder.tokenId: placeholder],
            kind: .partial,
            removedTokenIds: []
        )
        #expect(priced[cached.tokenId]?.priceUsd == 0)
        #expect(priced[cached.tokenId]?.percentChange24h == 0)
    }

    @Test
    func `fresh update with missing quote fields retains cached values`() {
        let cached = makeToken(localizedName: nil, image: nil, priceUsd: 1, percentChange24h: 2)
        let incoming = makeToken(localizedName: nil, image: nil, priceUsd: nil, percentChange24h: nil)

        let merged = TokenStore._merge(cached: cached, incoming: incoming, arePricesFresh: true)

        #expect(merged.priceUsd == 1)
        #expect(merged.percentChange24h == 2)
    }

    @Test
    func `cache update preserves existing prices`() {
        let cached = makeToken(
            tokenId: "cached",
            localizedName: nil,
            image: nil,
            priceUsd: 2.5,
            percentChange24h: 4.2
        )
        let incoming = makeToken(
            tokenId: "cached",
            localizedName: nil,
            image: nil,
            priceUsd: 3.1,
            percentChange24h: 0
        )

        let result = TokenStore._mergingTokenUpdate(
            currentTokens: [cached.tokenId: cached],
            newTokens: [incoming.tokenId: incoming],
            kind: .fromCache,
            removedTokenIds: []
        )

        #expect(result[cached.tokenId]?.priceUsd == cached.priceUsd)
        #expect(result[cached.tokenId]?.percentChange24h == cached.percentChange24h)
    }

    private func makeToken(
        tokenId: String = "usdt",
        localizedName: String?,
        image: String?,
        priceUsd: Double? = 1,
        percentChange24h: Double? = nil
    ) -> ApiToken {
        ApiToken(
            tokenId: tokenId,
            name: "Tether USD",
            localizedName: localizedName,
            symbol: "USDT",
            decimals: 6,
            chain: .ton,
            image: image,
            priceUsd: priceUsd,
            percentChange24h: percentChange24h
        )
    }
}
