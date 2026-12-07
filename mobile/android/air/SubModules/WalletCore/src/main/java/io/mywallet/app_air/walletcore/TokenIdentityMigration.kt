package io.mywallet.app_air.walletcore

import android.content.Context
import android.content.SharedPreferences
import io.mywallet.app_air.walletbasecontext.WBaseStorage
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletcontext.cacheStorage.WCacheStorage
import io.mywallet.app_air.walletcontext.globalStorage.TOKEN_IDENTITY_MIGRATION_PREFS
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

/** Only public cache/settings data crosses this migration boundary; secure storage is not read. */
internal object TokenIdentityMigration {
    suspend fun run(context: Context, bridge: JSWebViewBridge) {
        val journal = context.getSharedPreferences(
            TOKEN_IDENTITY_MIGRATION_PREFS,
            Context.MODE_PRIVATE
        )
        val pending = journal.getString("pending", "[]") ?: "[]"
        runOnce(
            isCompleted = journal.getBoolean("completed", false),
            pending = pending,
            onRetryFailure = { error ->
                Logger.e(
                    Logger.LogTag.AIR_APPLICATION,
                    "Token identity journal retry did not finish: ${error.stackTraceToString()}"
                )
            }
        ) { isRetry -> migrate(journal, bridge, pending, isRetry) }
    }

    /**
     * The first migration must finish before any store loads. Later launches only retry the journal of
     * deferred references, which the SDK drops after a few attempts, and a failed retry never blocks startup.
     */
    internal suspend fun runOnce(
        isCompleted: Boolean,
        pending: String,
        onRetryFailure: (Throwable) -> Unit,
        migrate: suspend (isRetry: Boolean) -> Unit
    ) {
        if (!isCompleted) return migrate(false)
        if (pending == "[]") return
        try {
            migrate(true)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            onRetryFailure(error)
        }
    }

    private suspend fun migrate(
        journal: SharedPreferences,
        bridge: JSWebViewBridge,
        pending: String,
        isRetry: Boolean
    ) {
        val snapshot = JSONObject()
            .put("global", WGlobalStorage.tokenIdentitySnapshot())
            .put("cache", WCacheStorage.tokenIdentitySnapshot())
            .put("widgets", WBaseStorage.tokenIdentitySnapshot())
        val source = snapshot.toString()
        val args = JSONArray().put(source).put(pending)
            .put(JSONObject(journal.getString("aliases", "{}") ?: "{}"))
            .put(isRetry)
            .toString()
        val response =
            JSONObject(
                bridge.callApiAsync<String>(
                    "migratePersistedTokenIdentifiers",
                    args,
                    String::class.java
                )
            )
        // The journal must be durable before any migrated store is written.
        check(
            journal.edit()
                .putString("pending", response.getJSONArray("deferred").toString())
                .putString("aliases", response.getJSONObject("aliases").toString())
                .commit()
        )
        val value = response.getJSONObject("value")
        WGlobalStorage.saveTokenIdentitySnapshot(value.getJSONObject("global"))
        WCacheStorage.saveTokenIdentitySnapshot(value.getJSONObject("cache"))
        WBaseStorage.saveTokenIdentitySnapshot(value.getJSONObject("widgets"))
        check(journal.edit().putBoolean("completed", true).commit())
    }
}
