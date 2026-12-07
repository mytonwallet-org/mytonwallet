let initialization: Promise<void> | undefined;

// Load the observer on first use. It follows global state only while a consumer needs it.
export function initAgentV2HostContext() {
  initialization ||= import('./agentV2/hostContextSync')
    .then(({ startAgentV2HostContextSync }) => {
      startAgentV2HostContextSync();
    }).catch((error: unknown) => {
      initialization = undefined;
      throw error;
    });
  return initialization;
}
