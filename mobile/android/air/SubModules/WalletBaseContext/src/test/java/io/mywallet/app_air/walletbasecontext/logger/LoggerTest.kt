package io.mywallet.app_air.walletbasecontext.logger

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LoggerTest {
    @Test
    fun crashlyticsEventsContainOnlySeverityAndSubsystem() {
        assertEquals(
            "E/Swap",
            Logger.composeCrashlyticsEvent(Logger.LogLevel.ERROR, Logger.LogTag.SWAP)
        )
        assertEquals(
            "W/JSBridge",
            Logger.composeCrashlyticsEvent(
                Logger.LogLevel.WARN,
                Logger.LogTag.JS_WEBVIEW_BRIDGE
            )
        )
    }

    @Test
    fun anOversizedEntryKeepsItsStartAndSaysHowMuchWentMissing() {
        val message = "a".repeat(Logger.MAX_ENTRY_LENGTH + 1_234)

        val limited = limitEntryLength(message)

        assertTrue(limited.startsWith("a".repeat(Logger.MAX_ENTRY_LENGTH)))
        assertEquals(
            "…[1234 chars truncated]",
            limited.removePrefix("a".repeat(Logger.MAX_ENTRY_LENGTH))
        )
        assertEquals("short", limitEntryLength("short"))
    }
}
