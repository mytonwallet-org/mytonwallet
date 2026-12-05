package io.mywallet.app_air.uiagent.viewControllers.agent

import java.lang.reflect.InvocationHandler
import java.lang.reflect.Proxy

// `AgentVM` holds delegates weakly, so a delegate a suspended test no longer names can be
// collected mid-test; this keeps each one until the test instance goes away
internal class RetainedAgentDelegates {
    private val retained = mutableListOf<AgentVM.Delegate>()

    fun create(handler: InvocationHandler): AgentVM.Delegate {
        val delegate = Proxy.newProxyInstance(
            AgentVM.Delegate::class.java.classLoader,
            arrayOf(AgentVM.Delegate::class.java),
            handler
        ) as AgentVM.Delegate
        retained += delegate
        return delegate
    }
}
