import type { AgentActionKind, AgentHintPoolItemV2 } from './protocol/types';
import type { AgentV2HintWalletState, AgentV2StarterHint } from './types';

export const EMPTY_CHAT_STARTER_HINT_LIMIT = 5;

/**
 * Picks one random hint per group, in the order the groups first appear in `items`. A hint is eligible when the
 * active account supports all its `requiredActions` and its `walletState`, if any, is the one the host reports.
 */
export function selectAgentV2StarterHints(
  items: readonly AgentHintPoolItemV2[],
  walletSupportedActions: readonly AgentActionKind[],
  walletState?: AgentV2HintWalletState,
  getRandom: () => number = Math.random,
): AgentV2StarterHint[] {
  const eligibleByGroup = new Map<AgentHintPoolItemV2['group'], AgentHintPoolItemV2[]>();
  items.forEach((item) => {
    const eligible = eligibleByGroup.get(item.group) ?? [];
    eligibleByGroup.set(item.group, eligible);
    if (isEligible(item, walletSupportedActions, walletState)) eligible.push(item);
  });
  return [...eligibleByGroup.values()].flatMap((eligible) => {
    if (!eligible.length) return [];
    const { id, group } = eligible[Math.floor(getRandom() * eligible.length)];
    return [{ id, group }];
  });
}

/**
 * Lists every eligible hint, for a list the user scrolls such as the search suggestions: first one random hint per
 * group, as `selectAgentV2StarterHints` picks them, then the other eligible hints in random order.
 */
export function listAgentV2StarterHints(
  items: readonly AgentHintPoolItemV2[],
  walletSupportedActions: readonly AgentActionKind[],
  walletState?: AgentV2HintWalletState,
  getRandom: () => number = Math.random,
): AgentV2StarterHint[] {
  const firstHints = selectAgentV2StarterHints(items, walletSupportedActions, walletState, getRandom);
  const firstIds = new Set(firstHints.map(({ id }) => id));
  const otherHints = items
    .filter((item) => !firstIds.has(item.id) && isEligible(item, walletSupportedActions, walletState))
    .map(({ id, group }) => ({ id, group }));
  // Fisher-Yates shuffle
  for (let index = otherHints.length - 1; index > 0; index--) {
    const swapIndex = Math.floor(getRandom() * (index + 1));
    [otherHints[index], otherHints[swapIndex]] = [otherHints[swapIndex], otherHints[index]];
  }
  return [...firstHints, ...otherHints];
}

function isEligible(
  { requiredActions, walletState: requiredWalletState }: AgentHintPoolItemV2,
  walletSupportedActions: readonly AgentActionKind[],
  walletState?: AgentV2HintWalletState,
) {
  return (!requiredActions || requiredActions.every((action) => walletSupportedActions.includes(action)))
    && (!requiredWalletState || requiredWalletState === walletState);
}
