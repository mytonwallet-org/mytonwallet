import type { GlobalState } from '../types';

import { updateCurrentAccountId } from './misc';
import { clearCurrentSwap } from './swap';
import { clearCurrentTransfer } from './transfer';

export function updateCurrentSignature(global: GlobalState, update: Partial<GlobalState['currentSignature']>) {
  return {
    ...global,
    currentSignature: {
      ...global.currentSignature,
      ...update,
    },
  } as GlobalState;
}

export function clearCurrentSignature(global: GlobalState) {
  return {
    ...global,
    currentSignature: undefined,
  };
}

export function switchAccountAndClearGlobal(global: GlobalState, accountId: string) {
  let newGlobal = updateCurrentAccountId(global, accountId);
  newGlobal = clearCurrentTransfer(newGlobal);
  newGlobal = clearCurrentSwap(newGlobal);

  // The search closes together with the account it searched. A request that waits for the Agent's chats, as a question
  // the search asked or Settings' call of an operator, is dropped before it reaches another wallet. A temporary view
  // account opens and closes without this switch, so a search suspended over it stays. A card payment fixed from one
  // account's config is never sent from another.
  return { ...newGlobal, search: undefined, agentOpenRequest: undefined, currentMintCard: undefined };
}
