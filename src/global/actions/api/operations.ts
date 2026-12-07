import type { ApiOperation } from '../../../api/types';

import { callApi } from '../../../api';
import { canContinueUnattended } from '../../helpers/operationState';
import { addActionHandler, getActions, getGlobal } from '../../index';
import { selectAccountState, selectCurrentAccountId } from '../../selectors';

/** A failed read is tried again after these delays, the last one repeating, while the app is in front */
const RETRY_DELAYS_MS = [2000, 5000, 15000, 30000];

/** Accounts whose operations were read since the app started; after that, `updateOperations` keeps them current */
const loadedAccountIds = new Set<string>();
const failedLoadCounts = new Map<string, number>();
const retryTimers = new Map<string, number>();
let isWatchingVisibility = false;

addActionHandler('loadOperations', async (global, actions, { accountId }) => {
  if (loadedAccountIds.has(accountId)) return;
  loadedAccountIds.add(accountId);
  watchVisibility();

  const operations = await callApi('operationsGetAll', accountId);
  if (!operations) {
    loadedAccountIds.delete(accountId);
    scheduleRetry(accountId);
    return;
  }
  failedLoadCounts.delete(accountId);

  // The SDK sends `updateOperations` only when an operation changes, so the list read here fills the state, unless an
  // update has arrived meanwhile with a newer one
  if (!selectAccountState(getGlobal(), accountId)?.operations) {
    actions.apiUpdate({ type: 'updateOperations', accountId, operations });
  }
  continueUnattended(operations);
});

addActionHandler('dismissOperation', async (global, actions, { id }) => {
  await callApi('operationsDismiss', id);
});

/** The SDK leaves an operation it is already running as it is, so asking again is harmless */
function continueUnattended(operations: ApiOperation[]) {
  operations
    .filter(canContinueUnattended)
    .forEach(({ id }) => {
      void callApi('operationsResume', id);
    });
}

/**
 * A saved Deposit and Buy is found only once its wallet's list is read, so a failed read is tried again while the app
 * is in front, and when it comes back otherwise
 */
function scheduleRetry(accountId: string) {
  const failedCount = (failedLoadCounts.get(accountId) ?? 0) + 1;
  failedLoadCounts.set(accountId, failedCount);
  window.clearTimeout(retryTimers.get(accountId));
  retryTimers.set(accountId, window.setTimeout(() => {
    retryTimers.delete(accountId);
    if (document.visibilityState === 'visible' && selectAccountState(getGlobal(), accountId)) {
      getActions().loadOperations({ accountId });
    }
  }, RETRY_DELAYS_MS[Math.min(failedCount, RETRY_DELAYS_MS.length) - 1]));
}

/**
 * Operations that need no signature continue when the app is in front again, as they can stop while it is hidden, and
 * a wallet whose list couldn't be read reads it again
 */
function watchVisibility() {
  if (isWatchingVisibility) return;
  isWatchingVisibility = true;

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;

    const global = getGlobal();
    const accountId = selectCurrentAccountId(global);
    if (accountId && !loadedAccountIds.has(accountId)) getActions().loadOperations({ accountId });

    Object.values(global.byAccountId).forEach(({ operations }) => {
      if (operations) continueUnattended(operations);
    });
  });
}
