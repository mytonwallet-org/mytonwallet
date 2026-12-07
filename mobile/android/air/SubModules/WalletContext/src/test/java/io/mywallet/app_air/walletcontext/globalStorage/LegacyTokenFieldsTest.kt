package io.mywallet.app_air.walletcontext.globalStorage

import org.junit.Assert.assertEquals
import org.junit.Test

class LegacyTokenFieldsTest {
    @Test
    fun renamesTokenFieldNamesButNotMapKeysThatContainSlug() {
        mapOf(
            "slug" to "tokenId",
            "tokenSlug" to "tokenId",
            "tokenInSlug" to "tokenInId",
            "idsBySlug" to "idsByTokenId",
            "recentTokenSlugsByAccountId" to "recentTokenIdsByAccountId",
            "pinnedSlugs" to "pinnedItemIds",
            "cmcSlug" to "cmcSlug",
            "https://example.com/slug" to "https://example.com/slug",
            "ton-slug" to "ton-slug",
            "0-mainnet" to "0-mainnet",
            "aSlug9xQ" to "aSlug9xQ",
            "Slugger" to "Slugger"
        ).forEach { (key, expected) -> assertEquals(key, expected, renameLegacyTokenField(key)) }
    }
}
