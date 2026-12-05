package io.mywallet.app_air.walletcontext.addons

/** What an addon keeps in the shared storages */
interface StorageAddon {
    /** Names its record of the migration state it reached, so it never changes */
    val storageId: String

    /** Its own step of the global storage migration that brings the storage to [toState], if it has one */
    fun migrateGlobalStorage(toState: Int) {}

    /** Repairs what builds without it left, once back, and says if it did; [wasRecorded] if it ran here before */
    fun restoreAfterAbsence(wasRecorded: Boolean): Boolean = true

    /** Cache keys cleared with the rest of the downloaded data */
    val downloadedCacheKeys: Set<String> get() = emptySet()

    /** Cache key prefixes followed by an account id, cleared with the downloaded data */
    val accountCachePrefixes: List<String> get() = emptyList()

    companion object {
        val all: List<StorageAddon> by lazy { Addons.load(StorageAddon::class.java) }
    }
}
