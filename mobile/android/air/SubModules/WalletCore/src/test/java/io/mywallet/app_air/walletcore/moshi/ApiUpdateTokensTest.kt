package io.mywallet.app_air.walletcore.moshi

import io.mywallet.app_air.walletcore.moshi.api.ApiTokenUpdateKind
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import org.junit.Assert.assertEquals
import org.junit.Test

class ApiUpdateTokensTest {
    @Test
    fun `decodes partial kind and models removals`() {
        val kind =
            MoshiBuilder
                .build()
                .adapter(ApiTokenUpdateKind::class.java)
                .fromJson("\"partial\"")
        val update = ApiUpdate.ApiUpdateTokens(
            kind = checkNotNull(kind),
            tokens = emptyMap(),
            removedTokenIds = listOf("removed")
        )

        assertEquals(ApiTokenUpdateKind.PARTIAL, update.kind)
        assertEquals(listOf("removed"), update.removedTokenIds)
    }
}
