package io.mywallet.app_air.walletcore.stores

import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletcore.moshi.MApiTokenDetails

@JsonClass(generateAdapter = true)
internal data class TokenDetailsCache(
    val entriesByLanguage: Map<String, Map<String, TokenDetailsCacheEntry>> = emptyMap(),
    val recentTokenIdsByAccountId: Map<String, List<String>> = emptyMap()
) {
    fun cachedDetails(
        language: String,
        tokenId: String,
        now: Long,
        validity: Long
    ): MApiTokenDetails? = entriesByLanguage[language]
        ?.get(tokenId)
        ?.takeIf { it.isValid(now, validity) }
        ?.details

    fun remember(
        accountId: String,
        tokenIds: List<String>,
        limit: Int,
        promoteExisting: Boolean
    ): TokenDetailsCache {
        val existing = recentTokenIdsByAccountId[accountId].orEmpty()
        val candidates = if (promoteExisting) {
            tokenIds + existing
        } else {
            tokenIds.filterNot { it in existing } + existing
        }
        val remembered = candidates
            .asSequence()
            .filter { it.isNotBlank() }
            .distinct()
            .take(limit)
            .toList()
        if (remembered == existing) return this

        val updatedRecents = recentTokenIdsByAccountId.toMutableMap().apply {
            if (remembered.isEmpty()) remove(accountId) else put(accountId, remembered)
        }
        return copy(
            entriesByLanguage = pruneEntries(updatedRecents),
            recentTokenIdsByAccountId = updatedRecents
        )
    }

    fun store(language: String, details: MApiTokenDetails, fetchedAt: Long): TokenDetailsCache {
        if (details.tokenId !in referencedTokenIds()) return this
        val languageEntries = entriesByLanguage[language].orEmpty()
        val entry = TokenDetailsCacheEntry(details, fetchedAt)
        if (languageEntries[details.tokenId] == entry) return this

        return copy(
            entriesByLanguage = entriesByLanguage.toMutableMap().apply {
                put(
                    language,
                    languageEntries.toMutableMap().apply { put(details.tokenId, entry) }
                )
            }
        )
    }

    fun removeAccount(accountId: String): TokenDetailsCache {
        if (accountId !in recentTokenIdsByAccountId) return this
        val updatedRecents = recentTokenIdsByAccountId - accountId
        return copy(
            entriesByLanguage = pruneEntries(updatedRecents),
            recentTokenIdsByAccountId = updatedRecents
        )
    }

    fun sanitized(
        validAccountIds: Set<String>,
        limit: Int,
        now: Long,
        validity: Long
    ): TokenDetailsCache {
        val updatedRecents = recentTokenIdsByAccountId
            .filterKeys { it in validAccountIds }
            .mapValues { (_, tokenIds) ->
                tokenIds.filter { it.isNotBlank() }.distinct().take(limit)
            }
            .filterValues { it.isNotEmpty() }
        val referencedTokenIds = updatedRecents.values.flatten().toSet()
        val updatedEntries = entriesByLanguage.mapValuesNotNull { (_, entries) ->
            entries.filter { (tokenId, entry) ->
                tokenId in referencedTokenIds && entry.isValid(now, validity)
            }.takeUnless { it.isEmpty() }
        }
        return copy(
            entriesByLanguage = updatedEntries,
            recentTokenIdsByAccountId = updatedRecents
        )
    }

    fun removingExpired(now: Long, validity: Long): TokenDetailsCache {
        val updatedEntries = entriesByLanguage.mapValuesNotNull { (_, entries) ->
            entries.filterValues { it.isValid(now, validity) }.takeUnless { it.isEmpty() }
        }
        return if (updatedEntries == entriesByLanguage) {
            this
        } else {
            copy(entriesByLanguage = updatedEntries)
        }
    }

    private fun referencedTokenIds(): Set<String> =
        recentTokenIdsByAccountId.values.flatten().toSet()

    private fun pruneEntries(
        recentTokenIds: Map<String, List<String>>
    ): Map<String, Map<String, TokenDetailsCacheEntry>> {
        val referencedTokenIds = recentTokenIds.values.flatten().toSet()
        return entriesByLanguage.mapValuesNotNull { (_, entries) ->
            entries.filterKeys { it in referencedTokenIds }.takeUnless { it.isEmpty() }
        }
    }
}

@JsonClass(generateAdapter = true)
internal data class TokenDetailsCacheEntry(val details: MApiTokenDetails, val fetchedAt: Long) {
    fun isValid(now: Long, validity: Long): Boolean = fetchedAt <= now && now - fetchedAt < validity
}

private inline fun <K, V, R : Any> Map<out K, V>.mapValuesNotNull(
    transform: (Map.Entry<K, V>) -> R?
): Map<K, R> = buildMap {
    for (entry in this@mapValuesNotNull) {
        transform(entry)?.let { put(entry.key, it) }
    }
}
