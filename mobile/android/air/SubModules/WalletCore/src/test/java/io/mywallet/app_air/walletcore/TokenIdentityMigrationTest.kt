package io.mywallet.app_air.walletcore

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TokenIdentityMigrationTest {
    @Test
    fun firstMigrationFailureStopsStartupButJournalRetryDoesNot() = runBlocking {
        val calls = mutableListOf<Boolean>()
        val failures = mutableListOf<Throwable>()
        val migrate: suspend (Boolean) -> Unit = { isRetry ->
            calls += isRetry
            error("bridge failed")
        }

        val firstFailure = runCatching {
            TokenIdentityMigration.runOnce(false, "[]", { failures += it }, migrate)
        }
        TokenIdentityMigration.runOnce(true, "[]", { failures += it }, migrate)
        TokenIdentityMigration.runOnce(true, """[{"path":["a"],"value":"x"}]""", {
            failures += it
        }, migrate)

        assertTrue(firstFailure.isFailure)
        assertEquals(listOf(false, true), calls)
        assertEquals(1, failures.size)
    }
}
