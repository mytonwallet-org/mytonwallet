package io.mywallet.app_air.uisettings.viewControllers.quantumProtection

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReserveKeyFailureTest {
    @Test
    fun unsupportedVersionStopsAtBothLookupsEvenWhenTranslationsCoincide() {
        for (isLookup in listOf(false, true)) {
            val failure = reserveKeyLookupFailure("ReserveKeyUnsupportedVersion", isLookup) { it }
            assertEquals("\$qp_unsupported_version", failure?.reason)
            assertFalse(requireNotNull(failure).canRetry)
            for (code in listOf("ReserveKeyMismatch", "ReserveKeyLookupFailed")) {
                val other = reserveKeyLookupFailure(code, isLookup) { failure.reason }
                assertTrue(requireNotNull(other).canRetry)
            }
        }
    }

    @Test
    fun wrappedTransportFailureStillAllowsRetry() {
        val failure = reserveKeyLookupFailure(null, true) { it }
        assertTrue(requireNotNull(failure).canRetry)
    }
}
