package io.mywallet.app_air.walletcore.helpers

import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.content.FileProvider
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlin.coroutines.cancellation.CancellationException
import kotlin.time.Duration.Companion.milliseconds
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONArray

private const val NATIVE_LOGS_FILENAME = "native-logs.tsv"
private const val DIAGNOSTICS_FILENAME = "diagnostics.json"
private const val SDK_LOGS_FILENAME = "sdk-logs.json"
private const val SDK_LOGS_ERROR_FILENAME = "sdk-logs-error.txt"
private const val DIAGNOSTICS_OMITTED = "{\"error\":\"diagnostics left out to fit the limit\"}\n"

object SupportLogsExport {
    private const val SDK_LOGS_TIMEOUT_MILLIS = 5_000L

    private val isExporting = AtomicBoolean(false)

    suspend fun share(context: Context) {
        if (!isExporting.compareAndSet(false, true)) return
        try {
            exportAndShare(context)
        } finally {
            isExporting.set(false)
        }
    }

    /**
     * Builds the archive of the app's logs: its own, the device's diagnostics and the SDK's. Over [maxByteSize], the
     * oldest lines of the app's own logs go until the archive fits, if it can.
     */
    suspend fun buildArchive(context: Context, maxByteSize: Long = Long.MAX_VALUE): File {
        val diagnostics = withContext(Dispatchers.IO) { collectDiagnostics(context) }
        val sdkLogs = collectSdkLogs()
        return withContext(Dispatchers.IO) {
            val archive = prepareArchiveFile(context)
            writeSupportLogsArchive(
                archive,
                Logger.readLogText(),
                diagnostics,
                sdkLogs.data,
                sdkLogs.error,
                maxByteSize
            )
            archive
        }
    }

    /** Opens the share sheet for the log archive [file], one of the app's own files, from [context]'s screen */
    fun shareArchive(context: Context, file: File) {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "application/zip"
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(intent, "Share logs"))
    }

    private suspend fun exportAndShare(context: Context) {
        try {
            val archive = buildArchive(context)
            withContext(Dispatchers.Main) { shareArchive(context, archive) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Logger.e(Logger.LogTag.AIR_APPLICATION, "Failed to share logs archive: $e")
        }
    }

    private fun collectDiagnostics(context: Context): String = try {
        SupportDiagnosticsReport.collect(context).toString(2) + "\n"
    } catch (e: Exception) {
        Logger.e(
            Logger.LogTag.AIR_APPLICATION,
            "Failed to collect diagnostics: ${e.javaClass.name}"
        )
        "{\"error\":\"diagnostics collection failed\"}\n"
    }

    private suspend fun collectSdkLogs(): SdkLogsCollection {
        if (!WalletCore.isBridgeReady) {
            return SdkLogsCollection(
                JSONArray(),
                "SDK bridge not ready"
            )
        }
        return try {
            val logs = withTimeout(SDK_LOGS_TIMEOUT_MILLIS.milliseconds) {
                WalletCore.call(ApiMethod.Other.GetLogs())
            }
            SdkLogsCollection(logs ?: JSONArray(), null)
        } catch (_: TimeoutCancellationException) {
            Logger.e(Logger.LogTag.AIR_APPLICATION, "Timed out collecting SDK logs")
            SdkLogsCollection(JSONArray(), "Timed out after ${SDK_LOGS_TIMEOUT_MILLIS}ms")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Logger.e(Logger.LogTag.AIR_APPLICATION, "Failed to collect SDK logs: $e")
            val error = if (e is JSWebViewBridge.ApiError) {
                "ApiError method=${e.methodName} parsed=${e.parsed} raw=${e.raw}"
            } else {
                Log.getStackTraceString(e)
            }
            SdkLogsCollection(JSONArray(), error)
        }
    }

    private fun prepareArchiveFile(context: Context): File {
        val logsDir = File(context.filesDir, "logs").apply { mkdirs() }
        val archivePrefix = if (ApplicationContextHolder.isGramApp) "gram-logs-" else "mw-logs-"
        logsDir.listFiles { file -> file.name.startsWith(archivePrefix) }
            ?.forEach { it.delete() }
        return File(logsDir, "$archivePrefix${System.currentTimeMillis()}.zip")
    }

    private class SdkLogsCollection(val data: JSONArray, val error: String?)
}

// The part of the logs kept on each pass is a little smaller than the archive's excess suggests, so the passes end soon
private const val NATIVE_LOGS_TRIM_MARGIN = 0.9

/**
 * Writes the logs archive to [archive]. While the archive is over [maxByteSize], the oldest whole lines of
 * [nativeLogs] go, the newest staying; once none are left, the oldest entries of [sdkLogs], then the start of
 * [sdkLogsError], and last [diagnostics] give way to a note, so the archive always fits and its JSON stays whole.
 */
internal fun writeSupportLogsArchive(
    archive: File,
    nativeLogs: String,
    diagnostics: String,
    sdkLogs: JSONArray,
    sdkLogsError: String?,
    maxByteSize: Long
) {
    var keptLogs = nativeLogs
    var keptSdkLogs = sdkLogs
    var keptError = sdkLogsError
    var keptDiagnostics = diagnostics
    while (true) {
        ZipOutputStream(archive.outputStream().buffered()).use { zip ->
            zip.putFile(NATIVE_LOGS_FILENAME, keptLogs)
            zip.putFile(DIAGNOSTICS_FILENAME, keptDiagnostics)
            zip.putFile(SDK_LOGS_FILENAME, keptSdkLogs.toString(2) + "\n")
            keptError?.let { zip.putFile(SDK_LOGS_ERROR_FILENAME, "$it\n") }
        }
        val size = archive.length()
        if (size <= maxByteSize) return
        val keptShare = maxByteSize.toDouble() / size * NATIVE_LOGS_TRIM_MARGIN
        fun keptLength(text: String) =
            (text.length * keptShare).toInt().coerceAtMost(text.length - 1)
        val error = keptError
        when {
            keptLogs.isNotEmpty() -> keptLogs = dropOldestLogLines(keptLogs, keptLength(keptLogs))

            keptSdkLogs.length() > 0 -> {
                val count = keptSdkLogs.length()
                val keptCount = (count * keptShare).toInt().coerceAtMost(count - 1)
                keptSdkLogs = JSONArray((count - keptCount until count).map(keptSdkLogs::get))
            }

            !error.isNullOrEmpty() -> keptError = error.takeLast(keptLength(error))

            keptDiagnostics != DIAGNOSTICS_OMITTED -> keptDiagnostics = DIAGNOSTICS_OMITTED

            // Only the archive's own entries are left
            else -> return
        }
    }
}

// The newest lines of [logs] within its last [keptLength] characters
private fun dropOldestLogLines(logs: String, keptLength: Int): String {
    val lineEnd = logs.indexOf('\n', logs.length - keptLength - 1)
    return if (lineEnd < 0) "" else logs.substring(lineEnd + 1)
}

private fun ZipOutputStream.putFile(name: String, content: String) {
    putNextEntry(ZipEntry(name))
    write(content.toByteArray(Charsets.UTF_8))
    closeEntry()
}
