package io.mywallet.app_air.uiagent.viewControllers.threadList

import org.junit.Assert.assertEquals
import org.junit.Test

class AgentChatTitleLimitTest {
    @Test
    fun `a chat title takes no more than the server's 80 characters`() {
        // An emoji is two UTF-16 units and one character to the server
        assertEquals("😀".repeat(80), AgentChatTitleLimit.limit("😀".repeat(100)))
        assertEquals("Fees", AgentChatTitleLimit.limit("Fees"))
    }
}
