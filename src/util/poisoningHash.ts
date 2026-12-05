import type { ApiActivity, ApiTransaction } from '../api/types';
import type { GlobalState } from '../global/types';

import { TRANSACTION_ADDRESS_SHIFT } from '../config';
import { getIsActivityPending } from './activities';
import { shortenAddress } from './shortenAddress';

const cache = new Map<string, {
  timestamp: number;
  amount: bigint;
  address: string;
}>();

function getKey(address: string) {
  return shortenAddress(address, TRANSACTION_ADDRESS_SHIFT)!;
}

function addToCache(address: string, amount: bigint, timestamp: number) {
  const key = getKey(address);

  cache.set(key, {
    address,
    amount,
    timestamp,
  });
}

function getFromCache(address: string) {
  const key = getKey(address);

  return cache.get(key);
}

function updatePoisoningCache(tx: ApiTransaction) {
  if (tx.type === 'approval') return;

  const {
    fromAddress,
    toAddress,
    isIncoming,
    amount,
    timestamp,
  } = tx;

  const address = isIncoming ? fromAddress : toAddress;
  const cached = getFromCache(address);

  if (!cached || cached.timestamp > timestamp || (cached.timestamp === timestamp && cached.amount < amount)) {
    addToCache(address, amount, timestamp);
  }
}

export function updatePoisoningCacheFromActivities(activities: readonly ApiActivity[]) {
  activities.forEach((activity) => {
    // A transfer is known once the chain confirms it, whatever it still waits for
    if (activity.kind === 'transaction' && !getIsActivityPending(activity)) {
      updatePoisoningCache(activity);
    }
  });
}

export function updatePoisoningCacheFromGlobalState(global: GlobalState) {
  const { currentAccountId, byAccountId } = global;

  // Since the `global` can be restored from the cache, it may not contain data for the current account
  if (!currentAccountId || !byAccountId[currentAccountId]) return;

  const { byId, newestActivitiesByTokenId } = byAccountId[currentAccountId].activities || {};

  if (byId) {
    updatePoisoningCacheFromActivities(Object.values(byId));
  }

  if (newestActivitiesByTokenId) {
    updatePoisoningCacheFromActivities(Object.values(newestActivitiesByTokenId));
  }
}

export function getIsTransactionWithPoisoning(tx: ApiTransaction) {
  // The sender of an outgoing transaction is the wallet itself, so matching it against the cache can only
  // ever produce a false positive that hides the user's own transfer.
  if (!tx.isIncoming || tx.type === 'approval') return false;

  const { fromAddress: address } = tx;

  const cached = getFromCache(address);

  return cached && cached.address !== address;
}

export function clearPoisoningCache() {
  cache.clear();
}
