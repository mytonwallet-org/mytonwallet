package io.mywallet.app_air.uiagent.viewControllers.agent

data class AgentHint(
    val id: String,
    val title: String,
    val subtitle: String,
    val prompt: String,
    val catalogVersion: String? = null
) {
    val isSupportRequest: Boolean
        get() = id == AGENT_SUPPORT_HINT_ID
}
