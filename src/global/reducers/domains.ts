import type { GlobalState } from '../types';

import { replaceActivityId } from '../helpers/misc';

export function updateCurrentDomainRenewal(
  global: GlobalState,
  update: Partial<GlobalState['currentDomainRenewal']>,
): GlobalState {
  return {
    ...global,
    currentDomainRenewal: {
      ...global.currentDomainRenewal,
      ...update,
    },
  };
}

export function updateCurrentDomainLinking(
  global: GlobalState,
  update: Partial<GlobalState['currentDomainLinking']>,
): GlobalState {
  return {
    ...global,
    currentDomainLinking: {
      ...global.currentDomainLinking,
      ...update,
    },
  };
}

/** replaceMap: keys - old (removed) activity ids, value - new (added) activity ids */
export function replaceCurrentDomainRenewalId(global: GlobalState, replaceMap: Record<string, string>) {
  const { txId } = global.currentDomainRenewal;
  const newTxId = replaceActivityId(txId, replaceMap);

  return newTxId === txId ? global : updateCurrentDomainRenewal(global, { txId: newTxId });
}
