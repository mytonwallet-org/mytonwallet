package io.mywallet.app_air.walletcontext.globalStorage

/**
 * [ids] with the tabs of the [stored] order that [isKnown] doesn't know, each after the tab it followed, so the tab of
 * an addon a build lacks keeps its place, and its being shown, for a build that has it
 */
fun keepingUnknownTabs(
    ids: List<String>,
    stored: List<String>?,
    isKnown: (String) -> Boolean
): List<String> {
    if (stored == null) return ids
    val result = ids.toMutableList()
    stored.forEachIndexed { index, id ->
        if (isKnown(id) || id in result) return@forEachIndexed
        val previous = stored.subList(0, index).lastOrNull { it in result }
        result.add(previous?.let { result.indexOf(it) + 1 } ?: 0, id)
    }
    return result
}
