package io.mywallet.app_air.uiagent.agentV2

import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2OperatorAuthor
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2PersistedMessage
import org.junit.Assert.assertEquals
import org.junit.Test

class AgentV2PresentationTest {
    @Test
    fun anOperatorsReplyShowsWithoutTheBlankLinesAndSpacesAroundIt() {
        val reply = mapAgentV2Message(
            AgentV2PersistedMessage(
                "reply",
                "thread",
                "operator",
                "complete",
                createdAt = "2026-10-20T00:00:02Z",
                text = "\n\n  Hello,\n\nhow can I help?  \n",
                author = AgentV2OperatorAuthor("operator", "Sam")
            )
        )

        assertEquals("Hello,\n\nhow can I help?", reply?.text)
    }
}
