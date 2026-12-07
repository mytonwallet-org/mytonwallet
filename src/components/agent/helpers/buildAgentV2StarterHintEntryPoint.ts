import type { AgentV2StarterHintEntryPoint, AgentV2StarterHints } from '../../../api/agentV2/types';

/** The entry point of a question sent from one of `starterHints`; none for a hint they do not hold */
export default function buildAgentV2StarterHintEntryPoint(
  starterHints: AgentV2StarterHints, hintId: string,
): AgentV2StarterHintEntryPoint | undefined {
  const hint = starterHints.items.find(({ id }) => id === hintId);
  return hint && {
    kind: 'emptyState', surface: 'agentTab', hintId: hint.id, catalogVersion: starterHints.catalogVersion,
  };
}
