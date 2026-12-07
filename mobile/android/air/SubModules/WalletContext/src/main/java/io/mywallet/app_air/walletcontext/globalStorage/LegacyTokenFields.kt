package io.mywallet.app_air.walletcontext.globalStorage

import org.json.JSONArray
import org.json.JSONObject

private val itemFields = mapOf(
    "pinnedSlugs" to "pinnedItemIds",
    "alwaysHiddenSlugs" to "alwaysHiddenItemIds",
    "alwaysShownSlugs" to "alwaysShownItemIds"
)
private val unchangedFields = setOf("cmcSlug", "cmcSlugs")

// A field name, as opposed to a map key such as an address, hash or URL that happens to contain "slug"
private val legacyTokenField = Regex("^(?:slugs?|[a-z][A-Za-z]*Slugs?(?:[A-Z][A-Za-z]*)?)$")

/** Runs once after the historical storage schema migrations, before native decoding. */
internal fun renameLegacyTokenFields(value: Any): Any = when (value) {
    is JSONArray -> JSONArray().apply {
        for (index in 0 until value.length()) put(renameLegacyTokenFields(value.get(index)))
    }

    is JSONObject -> JSONObject().apply {
        for (key in value.keys()) {
            put(renameLegacyTokenField(key), renameLegacyTokenFields(value.get(key)))
        }
    }

    else -> value
}

internal fun renameLegacyTokenField(key: String): String {
    if (key in unchangedFields || !legacyTokenField.matches(key)) return key
    return itemFields[key]
        ?: key.replace("tokenInSlug", "tokenInId").replace("tokenOutSlug", "tokenOutId")
            .replace("TokenSlugs", "TokenIds").replace("TokenSlug", "TokenId")
            .replace("tokenSlug", "tokenId").replace("Slugs", "TokenIds")
            .replace("Slug", "TokenId").replace("slug", "tokenId")
}
