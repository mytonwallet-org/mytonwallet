package io.mywallet.app_air.uibrowser.search

import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.moshi.MApiPerpsListedAsset
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.PerpsStore

internal object FuturesSearch {
    fun canRead(account: MAccount?): Boolean =
        ConfigStore.isFuturesEnabled && PerpsStore.perpsAddress(account) != null

    /** Delisted markets, as the Futures tab hides them, unless the account holds one. */
    fun isListed(asset: MApiPerpsListedAsset, heldAssetIds: Set<String>): Boolean =
        asset.isDelisted != true || asset.id in heldAssetIds

    private data class Index(
        val documents: List<SearchDocument>,
        val entries: List<IndexedSearchDocument>
    )

    @Volatile
    private var index = Index(emptyList(), emptyList())

    fun match(
        query: UniversalSearchQuery,
        accountId: String,
        assets: Collection<MApiPerpsListedAsset>,
        heldAssetIds: Set<String>
    ): List<UniversalSearchHit> {
        val documents = assets.map { asset ->
            SearchDocument(
                id = "futures:${asset.id}",
                kind = SearchEntityKind.FUTURES_MARKET,
                fields = buildList {
                    add(SearchField(asset.symbol, SearchFieldKind.SYMBOL))
                    asset.displayName?.let { add(SearchField(it, SearchFieldKind.TITLE)) }
                    asset.label?.let { add(SearchField(it, SearchFieldKind.ALIAS)) }
                    asset.keywords?.forEach { add(SearchField(it, SearchFieldKind.KEYWORD)) }
                },
                signals = SearchSignals(
                    traits = if (asset.id in heldAssetIds) setOf(SearchTrait.HELD) else emptySet()
                ),
                payload = SearchTarget.FuturesMarket(accountId, asset.id)
            )
        }
        val indexed = index.takeIf { it.documents == documents }
            ?: Index(documents, documents.map(::IndexedSearchDocument)).also { index = it }
        return engine.search(query, indexed.entries)
    }

    fun trending(assets: Collection<MApiPerpsListedAsset>, limit: Int): List<String> =
        assets.asSequence()
            .map { it.id to it.volume24h }
            .filter { (_, volume) -> volume.isFinite() && volume > 0 }
            .sortedWith(compareByDescending<Pair<String, Double>> { it.second }.thenBy { it.first })
            .take(limit)
            .map { it.first }
            .toList()

    private val engine = UniversalSearchEngine()
}
