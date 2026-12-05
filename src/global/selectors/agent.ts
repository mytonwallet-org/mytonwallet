import type { ApiAgentSupportEntryPoint } from '../../api/types';
import type { GlobalState } from '../types';

/**
 * The config lets the Agent hand chats to a support operator from one entry point at least. Settings reads it without
 * loading the Agent.
 */
export function selectIsAgentSupportEnabled(global: GlobalState) {
  const { agentSupportEntryPoints, isAgentSupportEnabled } = global.restrictions;
  return agentSupportEntryPoints ? agentSupportEntryPoints.length > 0 : isAgentSupportEnabled === true;
}

/** The config opens in-app support at `entryPoint`, which opens Telegram support otherwise */
export function selectIsAgentSupportEntryPointEnabled(global: GlobalState, entryPoint: ApiAgentSupportEntryPoint) {
  const { agentSupportEntryPoints, isAgentSupportEnabled } = global.restrictions;
  return agentSupportEntryPoints ? agentSupportEntryPoints.includes(entryPoint) : isAgentSupportEnabled === true;
}
