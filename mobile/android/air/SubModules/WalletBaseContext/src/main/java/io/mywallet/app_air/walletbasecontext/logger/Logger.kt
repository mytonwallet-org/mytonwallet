package io.mywallet.app_air.walletbasecontext.logger

import android.content.Context
import android.util.Log
import com.google.firebase.crashlytics.FirebaseCrashlytics
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.Locale
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

object Logger {
    enum class LogTag(val tag: String) {
        AIR_APPLICATION("Air"),
        LOCALIZATION("Localization"),
        ACCOUNT("Acc"),
        ACTIVITY_LOADER("ActLoader"),
        ACTIVITY_STORE("ActStore"),
        FPS_PERFORMANCE("FPS"),
        HomeVM("Home"),
        // DEEPLINK("Deeplink"),

        WALLET_CORE("WalletCore"),
        ENCLAVE("Enclave"),
        TON_CONNECT("TonConnect"),
        WALLET_PAY("WalletPay"),
        JS_DEBUG_ERROR("JSErr"),
        CONSOLE("console"),
        JS_WEBVIEW_BRIDGE("JSBridge"),
        PASSCODE_CONFIRM("PassConf"),
        SCREEN("Screen"),
        SECURE_STORAGE("SecStore"),
        LEDGER("Ledger"),
        SHIDDevice("SHID"),
        SEND("Send"),
        SWAP("Swap"),
        STAKING("Staking"),
        SETTINGS("Settings"),
        QR_SCAN("QRScan"),
        MEMORY("Memory")
    }

    enum class LogLevel(val str: String) {
        INFO("I"),
        DEBUG("D"),
        WARN("W"),
        ERROR("E")
    }

    data class LogEntry(
        val tag: String,
        val level: LogLevel,
        val message: LogMessage,
        val timestamp: Long
    ) {
        fun composedForFile(): String {
            val relativeTime = (timestamp - appStartTime) / 1000.0
            val messageStr = limitEntryLength(message.toString())
                .replace("\t", "\\t").replace("\n", "\\n")
            val relativeTimeStr = try {
                String.format(Locale.US, "%.6f", relativeTime)
            } catch (_: Throwable) {
                relativeTime.toString()
            }
            return "$relativeTimeStr\t${level.str}\t$tag\t$messageStr\n"
        }
    }

    // An entry keeps its start within this many characters: a failure that quotes a whole request, hundreds of
    // addresses long, would otherwise fill the file and the support logs with a few lines of megabytes each
    internal const val MAX_ENTRY_LENGTH = 10_000

    private const val MAX_BUFFER = 1_000_000
    private const val MAX_LOG_FILE = 5_000_000
    private const val NEWLINE = '\n'.code.toByte()

    private val appStartTime = System.currentTimeMillis()
    private val buffer = ByteArrayOutputStream()
    private val lock = ReentrantLock()
    private var logFile: File? = null
    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())

    private var crashlytics: FirebaseCrashlytics? = null

    fun initialize(context: Context) {
        val logsDir = File(context.filesDir, "logs").apply { mkdirs() }
        logFile = File(logsDir, "air-log.tsv")

        crashlytics = try {
            FirebaseCrashlytics.getInstance()
        } catch (_: Exception) {
            null
        }

        val oldHandler = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            e(
                LogTag.AIR_APPLICATION,
                LogMessage("Uncaught exception: ${Log.getStackTraceString(throwable)}")
            )
            synchronize()

            oldHandler?.uncaughtException(thread, throwable)
        }
    }

    // LOG METHODS /////////////////////////////////////////////////////////////////////////////////
    fun e(tag: LogTag, message: LogMessage) {
        Log.e(tag.tag, message.toString())
        log(tag, LogLevel.ERROR, message)
        crashlytics?.log(composeCrashlyticsEvent(LogLevel.ERROR, tag))
    }

    fun e(tag: LogTag, message: String) {
        e(tag, LogMessage(message))
    }

    fun w(tag: LogTag, message: LogMessage) {
        Log.w(tag.tag, message.toString())
        log(tag, LogLevel.WARN, message)
        crashlytics?.log(composeCrashlyticsEvent(LogLevel.WARN, tag))
    }

    fun w(tag: LogTag, message: String) {
        w(tag, LogMessage(message))
    }

    fun d(tag: LogTag, message: LogMessage) {
        Log.d(tag.tag, message.toString())
        log(tag, LogLevel.DEBUG, message)
    }

    fun d(tag: LogTag, message: String) {
        d(tag, LogMessage(message))
    }

    fun i(tag: LogTag, message: LogMessage) {
        Log.i(tag.tag, message.toString())
        log(tag, LogLevel.INFO, message)
    }

    fun i(tag: LogTag, message: String) {
        i(tag, LogMessage(message))
    }

    fun forceSynchronize() {
        scope.launch {
            synchronize()
        }
    }

    internal fun composeCrashlyticsEvent(level: LogLevel, tag: LogTag): String =
        "${level.str}/${tag.tag}"
    // //////////////////////////////////////////////////////////////////////////////////////////////

    private fun log(tag: LogTag, level: LogLevel, message: LogMessage) {
        scope.launch {
            val entry =
                LogEntry(tag.tag, level, message, System.currentTimeMillis())
            write(entry)
        }
    }

    private fun write(entry: LogEntry) {
        val data = entry.composedForFile().toByteArray(Charsets.UTF_8)

        lock.withLock {
            buffer.write(data)
            if (buffer.size() > MAX_BUFFER) {
                synchronize()
            }
        }
    }

    private fun synchronize() {
        lock.withLock {
            if (buffer.size() == 0) return
            val logFile = logFile ?: return

            try {
                if (logFile.exists() && logFile.length() > MAX_LOG_FILE) {
                    val data = logFile.readBytes()
                    val rowEnd = (MAX_LOG_FILE / 2 until data.size)
                        .firstOrNull { data[it] == NEWLINE }
                    val trimmed = data.copyOfRange(rowEnd?.plus(1) ?: data.size, data.size)
                    logFile.writeBytes(trimmed)
                }

                val outputStream = FileOutputStream(logFile, true)
                buffer.writeTo(outputStream)
                outputStream.flush()
                outputStream.close()

                buffer.reset()
            } catch (_: IOException) {
                logFile.writeBytes(buffer.toByteArray())
                buffer.reset()
            }
        }
    }

    fun readLogText(): String {
        synchronize()
        val file = logFile ?: return ""
        return try {
            file.readText(Charsets.UTF_8)
        } catch (_: Throwable) {
            ""
        }
    }
}

internal fun limitEntryLength(message: String): String =
    if (message.length <= Logger.MAX_ENTRY_LENGTH) {
        message
    } else {
        message.take(Logger.MAX_ENTRY_LENGTH) +
            "…[${message.length - Logger.MAX_ENTRY_LENGTH} chars truncated]"
    }
