import { addCallback } from '../../lib/teact/teactn';

import type { ApiUpdatingStatus } from '../../api/types';
import type { GlobalState } from '../types';

type UpdatingStatusKind = ApiUpdatingStatus['kind'];

// The polling reports several updates a second, and only `useUpdateIndicator` reads them, once a second. Kept in
// the global state, each report would map every container again.
const startedAtByAccountId = new Map<string, Partial<Record<UpdatingStatusKind, number>>>();
let accountsById: Record<string, unknown> | undefined;

// An update the SDK stops together with its account never reports its end. The start times go with the accounts
// that leave the global state, so an account added later with the same id starts afresh.
addCallback((global: GlobalState) => {
  if (global.accounts?.byId === accountsById) return;

  accountsById = global.accounts?.byId;
  startedAtByAccountId.forEach((_, accountId) => {
    if (!accountsById?.[accountId]) startedAtByAccountId.delete(accountId);
  });
});

export function getUpdateStartedAt(accountId: string, kind: UpdatingStatusKind) {
  return startedAtByAccountId.get(accountId)?.[kind];
}

export function setUpdateStartedAt(accountId: string, kind: UpdatingStatusKind, startedAt: number | undefined) {
  startedAtByAccountId.set(accountId, { ...startedAtByAccountId.get(accountId), [kind]: startedAt });
}
