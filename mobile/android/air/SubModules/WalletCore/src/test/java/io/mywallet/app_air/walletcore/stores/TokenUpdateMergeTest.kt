package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletcore.moshi.api.ApiTokenUpdateKind
import org.junit.Assert.assertEquals
import org.junit.Test

class TokenUpdateMergeTest {
    @Test
    fun `partial update merges changed tokens and removes explicit tokenIds`() {
        val result = mergeTokenUpdateMaps(
            current = mapOf("retained" to 1, "changed" to 1, "removed" to 1),
            incoming = mapOf("changed" to 2),
            presentTokenIds = setOf("changed"),
            kind = ApiTokenUpdateKind.PARTIAL,
            removedTokenIds = listOf("removed")
        )

        assertEquals(mapOf("retained" to 1, "changed" to 2), result)
    }

    @Test
    fun `full update drops omitted tokens but retains protected ones`() {
        val result = mergeTokenUpdateMaps(
            current = mapOf("retained" to 1, "omitted" to 1, "protected" to 1),
            incoming = mapOf("retained" to 2),
            presentTokenIds = setOf("retained"),
            kind = ApiTokenUpdateKind.FULL,
            removedTokenIds = listOf("protected"),
            protectedTokenIds = setOf("protected")
        )

        assertEquals(mapOf("retained" to 2, "protected" to 1), result)
    }

    @Test
    fun `incomplete full update keeps omitted tokens`() {
        val result = mergeTokenUpdateMaps(
            current = mapOf("retained" to 1, "omitted" to 1),
            incoming = mapOf("retained" to 2),
            presentTokenIds = setOf("retained"),
            kind = ApiTokenUpdateKind.FULL,
            removedTokenIds = emptyList(),
            isIncomplete = true
        )

        assertEquals(mapOf("retained" to 2, "omitted" to 1), result)
    }
}
