import type { ApiCheckTransactionDraftResult } from '../../api/types';
import type { GlobalState } from '../types';

import { pick } from '../../util/iteratees';
import { isToAddressError } from '../helpers/errors';
import { replaceActivityId } from '../helpers/misc';
import { INITIAL_STATE } from '../initialState';
import {
  selectCurrentAccountState,
  selectCurrentTransferMaxAmount,
  selectTokenMatchingCurrentTransferAddressSlow,
} from '../selectors';

export function updateCurrentTransferByCheckResult(global: GlobalState, result: ApiCheckTransactionDraftResult) {
  const nextGlobal = updateCurrentTransfer(global, {
    toAddressName: result.addressName,
    toAddressError: isToAddressError(result.error) ? result.error : undefined,
    ...pick(result, [
      'isScam',
      'isMemoRequired',
      'diesel',
      'isToAddressNew',
      'resolvedAddress',
      'explainedFee',
    ]),
  });
  return preserveMaxTransferAmount(global, nextGlobal);
}

export function updateCurrentTransfer(global: GlobalState, update: Partial<GlobalState['currentTransfer']>) {
  return {
    ...global,
    currentTransfer: {
      ...global.currentTransfer,
      ...update,
    },
  };
}

/** The cleared form keeps the token of the open token screen, so Send there starts with that token */
export function clearCurrentTransfer(global: GlobalState) {
  const { currentTokenId } = selectCurrentAccountState(global) ?? {};

  return {
    ...global,
    currentTransfer: {
      ...INITIAL_STATE.currentTransfer,
      tokenId: currentTokenId ?? INITIAL_STATE.currentTransfer.tokenId,
    },
  };
}

/**
 * Preserves the maximum transfer amount, if it was selected.
 * Returns a modified version of `nextGlobal`.
 */
export function preserveMaxTransferAmount(prevGlobal: GlobalState, nextGlobal: GlobalState) {
  const previousMaxAmount = selectCurrentTransferMaxAmount(prevGlobal);
  const wasMaxAmountSelected = previousMaxAmount && prevGlobal.currentTransfer.amount === previousMaxAmount;
  if (!wasMaxAmountSelected) {
    return nextGlobal;
  }
  const nextMaxAmount = selectCurrentTransferMaxAmount(nextGlobal);
  return updateCurrentTransfer(nextGlobal, { amount: nextMaxAmount });
}

export function updateCurrentTransferLoading(global: GlobalState, isLoading: boolean): GlobalState {
  return {
    ...global,
    currentTransfer: {
      ...global.currentTransfer,
      isLoading,
    },
  };
}

export function setCurrentTransferAddress(global: GlobalState, toAddress: string | undefined) {
  global = updateCurrentTransfer(global, { toAddress, toAddressError: undefined });

  // Unless the user has filled the amount, the token should change to match the "to" address
  if (!global.currentTransfer.amount) {
    global = updateCurrentTransfer(global, {
      tokenId: selectTokenMatchingCurrentTransferAddressSlow(global),
    });
  }

  return global;
}

/** replaceMap: keys - old (removed) activity ids, value - new (added) activity ids */
export function replaceCurrentTransferId(global: GlobalState, replaceMap: Record<string, string>) {
  const { txId } = global.currentTransfer;
  const newTxId = replaceActivityId(txId, replaceMap);

  return newTxId === txId ? global : updateCurrentTransfer(global, { txId: newTxId });
}
