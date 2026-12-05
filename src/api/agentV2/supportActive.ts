import type { AgentThreadSummaryV2 } from './protocol/types';

/**
 * Whether the thread's support request waits for an operator or has one: what the user writes there goes to support,
 * as the SDK and the chats both decide
 */
export function getIsAgentV2SupportActive(thread?: Pick<AgentThreadSummaryV2, 'support'>) {
  return thread?.support?.state === 'waiting' || thread?.support?.state === 'operator';
}
