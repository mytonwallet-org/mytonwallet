package io.mywallet.app_air.uiagent.viewControllers.agent

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Test

class AgentSupportMessageGateTest {
    private class Chat(var draft: String) {
        /** The checks the SDK was asked for, each answered by its deferred result */
        val checks =
            mutableListOf<Pair<String, CompletableDeferred<List<AgentSupportMessageWarning>>>>()
        val warnings = mutableListOf<Pair<AgentSupportMessageWarning, () -> Unit>>()
        val sent = mutableListOf<String>()
        var failedCheckCount = 0

        val gate = AgentSupportMessageGate(
            scope = CoroutineScope(Dispatchers.Unconfined),
            findSecrets = { text ->
                CompletableDeferred<List<AgentSupportMessageWarning>>().also {
                    checks += text to it
                }.await()
            },
            draft = { draft },
            hasMedia = { false },
            warn = { warning, onConfirmed -> warnings += warning to onConfirmed },
            onCheckFailed = { failedCheckCount += 1 }
        )

        fun send() = gate.send(draft.trim(), isCurrent = { true }) { sent += it }
    }

    @Test
    fun aDraftEditedWhileItIsCheckedIsCheckedAgainBeforeItGoes() {
        val chat = Chat("Hello")
        chat.send()
        chat.draft = "Hello, my words are abandon ability able"
        chat.checks.single().second.complete(emptyList())

        assertEquals(
            listOf("Hello", "Hello, my words are abandon ability able"),
            chat.checks.map {
                it.first
            }
        )
        assertEquals(emptyList<String>(), chat.sent)
        chat.checks.last().second.complete(listOf(AgentSupportMessageWarning.SECRET_PHRASE))
        assertEquals(AgentSupportMessageWarning.SECRET_PHRASE, chat.warnings.single().first)
        assertEquals(emptyList<String>(), chat.sent)
        chat.warnings.single().second()
        assertEquals(listOf("Hello, my words are abandon ability able"), chat.sent)
    }

    @Test
    fun aMessageWhoseCheckFailsGoesNotUntilACheckOfItSucceeds() {
        val chat = Chat("My key is 5a7c")
        chat.send()
        chat.checks.single().second.completeExceptionally(
            IllegalStateException("The bridge is down")
        )

        assertEquals(1, chat.failedCheckCount)
        assertEquals(emptyList<String>(), chat.sent)
        chat.send()
        chat.checks.last().second.complete(listOf(AgentSupportMessageWarning.PRIVATE_KEY))
        assertEquals(AgentSupportMessageWarning.PRIVATE_KEY, chat.warnings.single().first)
        assertEquals(emptyList<String>(), chat.sent)
    }

    @Test
    fun aDraftLeftAsItWasGoesOnceCheckedAndNotAgainForASecondTap() {
        val chat = Chat("Hello")
        chat.send()
        chat.send()
        chat.checks.single().second.complete(emptyList())

        assertEquals(listOf("Hello"), chat.checks.map { it.first })
        assertEquals(emptyList<AgentSupportMessageWarning>(), chat.warnings.map { it.first })
        assertEquals(listOf("Hello"), chat.sent)
    }

    @Test
    fun aRecoveryPhraseAndAPrivateKeyAreEachConfirmedBeforeTheMessageGoes() {
        val chat = Chat("My words are abandon ability able and my key is 5a7c")
        chat.send()
        chat.checks.single().second.complete(
            listOf(AgentSupportMessageWarning.SECRET_PHRASE, AgentSupportMessageWarning.PRIVATE_KEY)
        )

        assertEquals(
            listOf(AgentSupportMessageWarning.SECRET_PHRASE),
            chat.warnings.map {
                it.first
            }
        )
        chat.warnings.last().second()
        assertEquals(
            listOf(
                AgentSupportMessageWarning.SECRET_PHRASE,
                AgentSupportMessageWarning.PRIVATE_KEY
            ),
            chat.warnings.map { it.first }
        )
        assertEquals(emptyList<String>(), chat.sent)
        chat.warnings.last().second()
        assertEquals(listOf("My words are abandon ability able and my key is 5a7c"), chat.sent)
    }
}
