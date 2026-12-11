import type { ApiFuturesActivity, ApiSwapActivity, ApiTransactionActivity } from '../../api/types';
import type { GlobalState } from '../types';

import { TRC20_USDT_MAINNET, TRX } from '../../config';
import { INITIAL_STATE } from '../initialState';
import {
  addInitialAccountActivities,
  addInitialActivities,
  addNewActivities,
  addPastActivities,
  applyActivitiesPatch,
  removeActivities,
  removeFuturesActivities,
  replaceCurrentActivityId,
  updateActivity,
} from './activities';

const ACCOUNT_ID = 'test-account';

function buildGlobal(): GlobalState {
  return {
    ...INITIAL_STATE,
    currentAccountId: ACCOUNT_ID,
    accounts: {
      byId: {
        [ACCOUNT_ID]: {
          title: 'Test',
          type: 'mnemonic',
          byChain: {
            ton: { address: 'ton-address' },
            solana: { address: 'solana-address' },
          },
        },
      },
    },
    byAccountId: {
      [ACCOUNT_ID]: {},
    },
  } as GlobalState;
}

function makeActivity(
  id: string,
  tokenId: string,
  timestamp: number,
  status: ApiTransactionActivity['status'] = 'completed',
): ApiTransactionActivity {
  return {
    id,
    kind: 'transaction',
    amount: 1n,
    fee: 0n,
    fromAddress: 'from',
    toAddress: 'to',
    normalizedAddress: 'to',
    tokenId,
    isIncoming: true,
    status,
    timestamp,
  };
}

/** A transfer the backend sent hidden under the perps operation it funds */
function hideUnderFutures<T extends ApiTransactionActivity>(transfer: T) {
  return {
    ...transfer,
    shouldHide: true,
    extra: {
      reconciliation: {
        operationId: 'perps:journal-1',
        sourceActionIds: ['journal-1::backend-perps', transfer.id],
        hiddenSourceActionIds: [transfer.id],
        reason: 'perps-transfer' as const,
      },
    },
  };
}

describe('approval history cache', () => {
  const approval: ApiTransactionActivity = {
    ...makeActivity('approval', TRC20_USDT_MAINNET.tokenId, 100),
    type: 'approval',
    amount: 2n ** 256n - 1n,
    isApprovalUnlimited: true,
  };
  const contractCall: ApiTransactionActivity = {
    ...makeActivity(approval.id, TRX.tokenId, approval.timestamp),
    type: 'callContract',
    amount: 0n,
  };

  it.each([true, false])('preserves initial approval when TRX arrives first: %s', (isTrxFirst) => {
    const byTokenId = isTrxFirst
      ? { [TRX.tokenId]: [contractCall], [approval.tokenId]: [approval] }
      : { [approval.tokenId]: [approval], [TRX.tokenId]: [contractCall] };

    let global = buildGlobal();
    global.accounts!.byId[ACCOUNT_ID].byChain = { tron: { address: 'tron-address' } };
    global = addInitialActivities(global, ACCOUNT_ID, [approval], byTokenId, 'tron', false);

    expect(global.byAccountId[ACCOUNT_ID].activities!.byId[approval.id]).toEqual(approval);
    expect(global.byAccountId[ACCOUNT_ID].activities!.idsMain).toEqual([approval.id]);
  });

  it('keeps the approval when TRX history is loaded after the main feed', () => {
    let global = addPastActivities(buildGlobal(), ACCOUNT_ID, undefined, [approval]);
    global = addPastActivities(global, ACCOUNT_ID, TRX.tokenId, [contractCall]);

    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.byId[approval.id]).toEqual(approval);
    expect(activities.idsMain).toEqual([approval.id]);
    expect(activities.idsByTokenId![TRX.tokenId]).toEqual([approval.id]);
  });

  it('accepts a token transfer that replaces an approval for the same hash', () => {
    const transfer = { ...approval, type: undefined, isApprovalUnlimited: undefined, amount: -10n };
    let global = addPastActivities(buildGlobal(), ACCOUNT_ID, undefined, [approval]);
    global = addPastActivities(global, ACCOUNT_ID, approval.tokenId, [transfer]);

    expect(global.byAccountId[ACCOUNT_ID].activities!.byId[approval.id]).toEqual(transfer);
  });

  it('does not replace an approval with a stale contract details response', () => {
    const global = addPastActivities(buildGlobal(), ACCOUNT_ID, undefined, [approval]);
    const updated = updateActivity(global, ACCOUNT_ID, contractCall);

    expect(updated.byAccountId[ACCOUNT_ID].activities!.byId[approval.id]).toEqual(approval);
  });

  it('applies an explicit SDK patch without overriding its classification', () => {
    const global = addPastActivities(buildGlobal(), ACCOUNT_ID, undefined, [approval]);
    const updated = applyActivitiesPatch(global, ACCOUNT_ID, { upsert: [contractCall], removeIds: [] });

    expect(updated.byAccountId[ACCOUNT_ID].activities!.byId[approval.id]).toEqual(contractCall);
  });

  it('accepts a refreshed allowance and an unrelated contract call', () => {
    const revokedApproval = { ...approval, amount: 0n, isApprovalUnlimited: false };
    const otherCall = { ...contractCall, id: 'other-call' };
    let global = addPastActivities(buildGlobal(), ACCOUNT_ID, undefined, [approval]);
    global = addPastActivities(global, ACCOUNT_ID, approval.tokenId, [revokedApproval]);
    global = addPastActivities(global, ACCOUNT_ID, TRX.tokenId, [otherCall]);

    expect(global.byAccountId[ACCOUNT_ID].activities!.byId).toEqual({
      [approval.id]: revokedApproval,
      [otherCall.id]: otherCall,
    });
  });
});

describe('addInitialAccountActivities', () => {
  it('takes the snapshot as the pending list of every chain', () => {
    let global = buildGlobal();
    const stalePending = makeActivity('ton-stale', 'ton:native', 300, 'pending');
    const keptPending = makeActivity('sol-kept', 'solana:native', 200, 'pending');
    global = addNewActivities(global, ACCOUNT_ID, [stalePending], 'ton');
    global = addNewActivities(global, ACCOUNT_ID, [keptPending], 'solana');

    const newPending = makeActivity('sol-new', 'solana:native', 400, 'pending');
    const hiddenPending = { ...makeActivity('sol-hidden', 'solana:native', 350, 'pending'), shouldHide: true };
    const settled = makeActivity('ton-100', 'ton:native', 100);
    global = addInitialAccountActivities(
      global,
      ACCOUNT_ID,
      [newPending, hiddenPending, keptPending, settled],
      false,
    );

    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.byId['ton-stale']).toBeUndefined();
    expect(activities.idsMain).toEqual(['sol-new', 'sol-hidden', 'sol-kept', 'ton-100']);
    expect(activities.idsByTokenId?.['ton:native']).toBeUndefined();
    // A hidden activity is in no pending index
    expect(activities.pendingActivityIds).toEqual({ solana: ['sol-new', 'sol-kept'] });
  });

  it('keeps a pending transfer hidden under a perps operation in the pending list', () => {
    let global = buildGlobal();
    const futuresTransfer = hideUnderFutures(makeActivity('ton-perps', 'ton:native', 300, 'pending'));

    global = addInitialAccountActivities(global, ACCOUNT_ID, [futuresTransfer], false);

    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.idsMain).toEqual(['ton-perps']);
    // The next pending list of the chain replaces it like any other pending activity
    expect(activities.pendingActivityIds).toEqual({ ton: ['ton-perps'] });
  });

  it('stops tracking a pending activity the snapshot carries as settled', () => {
    let global = buildGlobal();
    global = addNewActivities(global, ACCOUNT_ID, [makeActivity('sol-1', 'solana:native', 200, 'pending')], 'solana');

    global = addInitialAccountActivities(global, ACCOUNT_ID, [makeActivity('sol-1', 'solana:native', 200)], false);

    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.byId['sol-1'].status).toBe('completed');
    expect(activities.idsMain).toEqual(['sol-1']);
    expect(activities.pendingActivityIds).toEqual({});
  });
});

describe('a DEX swap that settled while a request was in flight', () => {
  const reconciliation = (hiddenSourceActionIds: string[]) => ({
    operationId: 'swap:1',
    sourceActionIds: ['1::backend-swap', ...hiddenSourceActionIds],
    hiddenSourceActionIds,
    reason: 'ton-aggregated-swap' as const,
  });
  const completed = makeTonSwap('1::backend-swap', 1, {
    status: 'completed',
    toAmount: '0.11',
    shouldLoadDetails: true,
    extra: { reconciliation: reconciliation(['final:1']) },
  });
  const readBeforeRequest = makeTonSwap('1::backend-swap', 1, {
    status: 'pendingTrusted', extra: { reconciliation: reconciliation(['pending:1']) },
  });

  it('keeps its settlement and takes the fees the details request loaded', () => {
    const details = { ...readBeforeRequest, networkFee: '0.02', ourFee: '0.001', shouldLoadDetails: undefined };
    const global = addPastActivities(buildGlobal(), ACCOUNT_ID, undefined, [completed]);

    const updated = updateActivity(global, ACCOUNT_ID, details);

    expect(updated.byAccountId[ACCOUNT_ID].activities!.byId[completed.id]).toEqual({
      ...completed, networkFee: '0.02', ourFee: '0.001', shouldLoadDetails: undefined,
    });
  });

  it('stays settled when the SDK patch built before it settled arrives', () => {
    const global = addPastActivities(buildGlobal(), ACCOUNT_ID, undefined, [completed]);

    const updated = applyActivitiesPatch(global, ACCOUNT_ID, { upsert: [readBeforeRequest], removeIds: [] });

    expect(updated.byAccountId[ACCOUNT_ID].activities!.byId[completed.id]).toEqual(completed);
    expect(updated.byAccountId[ACCOUNT_ID].activities!.idsMain).toEqual([completed.id]);
  });
});

describe('updateActivity', () => {
  it('takes the loaded details of a transaction and keeps the status it reached meanwhile', () => {
    const completed = makeActivity('transfer', 'toncoin', 1);
    const detailsOfPending = { ...makeActivity('transfer', 'toncoin', 1, 'pendingTrusted'), fee: 5n };
    const global = addPastActivities(buildGlobal(), ACCOUNT_ID, undefined, [completed]);

    const updated = updateActivity(global, ACCOUNT_ID, detailsOfPending);

    expect(updated.byAccountId[ACCOUNT_ID].activities!.byId[completed.id])
      .toEqual({ ...detailsOfPending, status: 'completed' });
  });
});

describe('addInitialActivities', () => {
  it('keeps exhausted one-item histories from different chains', () => {
    let global = buildGlobal();
    const tonActivity = makeActivity('ton-100', 'ton:native', 100);
    const solanaActivity = makeActivity('sol-200', 'solana:native', 200);

    global = addInitialActivities(global, ACCOUNT_ID, [tonActivity], {}, 'ton', false);

    expect(global.byAccountId[ACCOUNT_ID].activities?.idsMain).toBeUndefined();

    global = addInitialActivities(global, ACCOUNT_ID, [solanaActivity], {}, 'solana', false);

    expect(global.byAccountId[ACCOUNT_ID].activities?.idsMain).toEqual(['sol-200', 'ton-100']);
    expect(global.byAccountId[ACCOUNT_ID].activities?.isMainHistoryEndReached).toBe(true);
  });

  it('keeps exhausted chain items below the paginating chain boundary', () => {
    // An exhausted chain has no more history to load; trimming its old items would hide
    // data we already know is complete and never re-include it on subsequent pagination.
    let global = buildGlobal();
    const tonActivities = [
      makeActivity('ton-1000', 'ton:native', 1000),
      makeActivity('ton-900', 'ton:native', 900),
    ];
    const solanaActivity = makeActivity('sol-800', 'solana:native', 800);

    global = addInitialActivities(global, ACCOUNT_ID, tonActivities, {}, 'ton', true);
    global = addInitialActivities(global, ACCOUNT_ID, [solanaActivity], {}, 'solana', false);

    expect(global.byAccountId[ACCOUNT_ID].activities?.idsMain)
      .toEqual(['ton-1000', 'ton-900', 'sol-800']);
    expect(global.byAccountId[ACCOUNT_ID].activities?.isMainHistoryEndReached).toBeUndefined();
  });

  it('trims paginating chain items below the boundary', () => {
    // Paginating chains must be trimmed below the boundary because intermediate items
    // from any other paginating chain might still be unloaded.
    let global = buildGlobal();
    const tonActivity = makeActivity('ton-1000', 'ton:native', 1000);
    const solanaActivities = [
      makeActivity('sol-950', 'solana:native', 950),
      makeActivity('sol-800', 'solana:native', 800),
    ];

    global = addInitialActivities(global, ACCOUNT_ID, [tonActivity], {}, 'ton', true);
    global = addInitialActivities(global, ACCOUNT_ID, solanaActivities, {}, 'solana', true);

    expect(global.byAccountId[ACCOUNT_ID].activities?.idsMain).toEqual(['ton-1000']);
  });

  it('recovers end-of-history when a failed chain later reports an empty history', () => {
    // A failed initial load emits an empty update without `mainHistoryHasMore`. When the chain
    // recovers and reports an empty history with `mainHistoryHasMore=false`, that update carries
    // new information and must not be skipped - otherwise an empty wallet keeps the loading
    // spinner forever instead of showing the empty state.
    let global = buildGlobal();

    global = addInitialActivities(global, ACCOUNT_ID, [], {}, 'ton', false);
    global = addInitialActivities(global, ACCOUNT_ID, [], {}, 'solana', undefined);

    expect(global.byAccountId[ACCOUNT_ID].activities?.idsMain).toEqual([]);
    expect(global.byAccountId[ACCOUNT_ID].activities?.isMainHistoryEndReached).toBeUndefined();

    global = addInitialActivities(global, ACCOUNT_ID, [], {}, 'solana', false);

    expect(global.byAccountId[ACCOUNT_ID].activities?.isMainHistoryEndReached).toBe(true);
  });

  it('skips uninformative empty re-emits of an already loaded chain', () => {
    let global = buildGlobal();

    global = addInitialActivities(global, ACCOUNT_ID, [], {}, 'ton', false);
    global = addInitialActivities(global, ACCOUNT_ID, [], {}, 'solana', false);

    expect(global.byAccountId[ACCOUNT_ID].activities?.isMainHistoryEndReached).toBe(true);

    const prevGlobal = global;
    // A failed re-emit (no `mainHistoryHasMore`) must not degrade the reached state
    global = addInitialActivities(global, ACCOUNT_ID, [], {}, 'solana', undefined);
    expect(global).toBe(prevGlobal);

    // A repeated successful empty emit carries no new information either
    global = addInitialActivities(global, ACCOUNT_ID, [], {}, 'solana', false);
    expect(global).toBe(prevGlobal);
  });
});

describe('addPastActivities main feed', () => {
  it('re-includes previously trimmed items when all chains exhaust', () => {
    // Items hidden by the initial pagination boundary must reappear once the boundary
    // collapses (here: when main-feed pagination signals all chains are exhausted).
    let global = buildGlobal();
    const tonActivity = makeActivity('ton-1000', 'ton:native', 1000);
    const solanaActivities = [
      makeActivity('sol-950', 'solana:native', 950),
      makeActivity('sol-800', 'solana:native', 800),
    ];

    global = addInitialActivities(global, ACCOUNT_ID, [tonActivity], {}, 'ton', true);
    global = addInitialActivities(global, ACCOUNT_ID, solanaActivities, {}, 'solana', true);

    expect(global.byAccountId[ACCOUNT_ID].activities?.idsMain).toEqual(['ton-1000']);

    const morePastTon = [makeActivity('ton-700', 'ton:native', 700)];

    global = addPastActivities(global, ACCOUNT_ID, undefined, morePastTon, true);

    expect(global.byAccountId[ACCOUNT_ID].activities?.idsMain)
      .toEqual(['ton-1000', 'sol-950', 'sol-800', 'ton-700']);
    expect(global.byAccountId[ACCOUNT_ID].activities?.isMainHistoryEndReached).toBe(true);
  });
});

describe('addNewActivities', () => {
  it('corrects a cached false LI.FI completion when fresh backend history is pending', () => {
    const backendPending: ApiSwapActivity = {
      id: '2462348::backend-swap',
      kind: 'swap',
      from: 'base:usdt',
      fromAmount: '1',
      fromAddress: '0x0000000000000000000000000000000000000001',
      to: 'arbitrum:usdc',
      toAmount: '2',
      networkFee: '0',
      swapFee: '0',
      status: 'pendingTrusted',
      timestamp: 1000,
      hashes: [],
      transactionIds: {},
      lifi: { quotedTo: 'arbitrum:usdc', quotedToAmount: '2' },
    };
    let global = buildGlobal();
    global = addNewActivities(global, ACCOUNT_ID, [{ ...backendPending, status: 'completed' }]);
    global = addNewActivities(global, ACCOUNT_ID, [backendPending]);

    expect(global.byAccountId[ACCOUNT_ID].activities!.byId[backendPending.id].status)
      .toBe('pendingTrusted');
  });

  it('does not regress a completed activity to pending after a late pending update', () => {
    let global = buildGlobal();
    const completedActivity = makeActivity('same-id', 'ton:native', 1000, 'completed');
    const latePendingActivity = makeActivity('same-id', 'ton:native', 1000, 'pending');

    global = addNewActivities(global, ACCOUNT_ID, [completedActivity], 'ton');
    global = addNewActivities(global, ACCOUNT_ID, [latePendingActivity], 'ton');

    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.byId['same-id'].status).toBe('completed');
    expect(activities.pendingActivityIds?.ton ?? []).not.toContain('same-id');
  });

  it('indexes visible cross-chain CEX swap upserts by both source and target token histories', () => {
    let global = buildGlobal();
    const swapActivity: ApiSwapActivity = {
      id: '2462348::backend-swap',
      kind: 'swap',
      from: 'ton:native',
      fromAmount: '16.400000000000000000',
      fromAddress: 'ton-address',
      to: 'tron:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
      toAmount: '28.854382000000000000',
      networkFee: '0',
      swapFee: '0',
      status: 'completed',
      timestamp: 1779718745117,
      hashes: [],
      transactionIds: {},
      cex: {
        payinAddress: 'payin-address',
        payoutAddress: 'payout-address',
        status: 'finished',
        transactionId: '2462348',
      },
    };

    global = addNewActivities(global, ACCOUNT_ID, [swapActivity]);

    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.idsByTokenId?.['ton:native']).toContain(swapActivity.id);
    expect(activities.idsByTokenId?.['tron:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t']).toContain(swapActivity.id);
  });

  it('does not infer source visibility from reconciliation metadata', () => {
    let global = buildGlobal();
    const source = makeTonSwap('trace:1', 1000);
    const aggregate = makeTonSwap('trace:0', 1001, {
      extra: {
        reconciliation: {
          sourceActionIds: ['trace:0', source.id],
          hiddenSourceActionIds: [source.id],
          reason: 'ton-aggregated-swap',
        },
      },
    });

    global = addNewActivities(global, ACCOUNT_ID, [source], 'ton');
    global = addNewActivities(global, ACCOUNT_ID, [aggregate], 'ton');

    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.byId[source.id].shouldHide).toBeUndefined();
    expect(activities.byId[source.id].extra?.reconciliation).toBeUndefined();
  });

  it('stores an explicit SDK visibility projection without re-deriving it', () => {
    let global = buildGlobal();
    const hiddenSource = makeTonSwap('trace:1', 1000, {
      shouldHide: true,
      extra: {
        reconciliation: {
          sourceActionIds: ['trace:0', 'trace:1'],
          hiddenSourceActionIds: ['trace:1'],
          reason: 'ton-aggregated-swap',
        },
      },
    });

    global = addNewActivities(global, ACCOUNT_ID, [hiddenSource], 'ton');

    const stored = global.byAccountId[ACCOUNT_ID].activities!.byId[hiddenSource.id];
    expect(stored.shouldHide).toBe(true);
    expect(stored.extra?.reconciliation).toEqual(hiddenSource.extra?.reconciliation);
  });

  it('does not override an explicit SDK removal for a local representative', () => {
    let global = buildGlobal();
    const local = makeTonSwap('swap-id::local', 1000, {
      status: 'pendingTrusted',
      extra: {
        reconciliation: {
          operationId: 'swap:swap-id',
          sourceActionIds: ['swap-id::local', 'trace:1'],
          hiddenSourceActionIds: ['trace:1'],
          reason: 'local-intent',
        },
      },
    });

    global = addNewActivities(global, ACCOUNT_ID, [local], 'ton');
    global = removeActivities(global, ACCOUNT_ID, [local.id]);

    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.byId[local.id]).toBeUndefined();
    expect(activities.idsMain).not.toContain(local.id);
  });
});

describe('applyActivitiesPatch', () => {
  it('stores SDK upserts exactly without re-running status or metadata reconciliation', () => {
    let global = buildGlobal();
    const existing = {
      ...makeActivity('same-id', 'ton:native', 1000, 'completed'),
      extra: {
        reconciliation: {
          operationId: 'operation-2',
          sourceActionIds: ['same-id', 'old-source'],
          hiddenSourceActionIds: ['old-source'],
          reason: 'cex-swap' as const,
        },
      },
    };
    const authoritative = {
      ...existing,
      status: 'pending' as const,
      extra: {
        reconciliation: {
          operationId: 'operation-2',
          sourceActionIds: ['same-id', 'new-source'],
          hiddenSourceActionIds: ['new-source'],
          reason: 'cex-swap' as const,
        },
      },
    };

    global = addNewActivities(global, ACCOUNT_ID, [existing], 'ton');
    global = applyActivitiesPatch(global, ACCOUNT_ID, { upsert: [authoritative], removeIds: [] });

    expect(global.byAccountId[ACCOUNT_ID].activities!.byId[existing.id]).toBe(authoritative);
  });

  it('keeps hidden upserts by id while removing them from presentation and pending indexes', () => {
    let global = buildGlobal();
    const source = makeActivity('pending-source', 'ton:native', 1000, 'pending');
    const hiddenSource = {
      ...source,
      shouldHide: true,
    };

    global = addNewActivities(global, ACCOUNT_ID, [source], 'ton');
    global = {
      ...global,
      byAccountId: {
        ...global.byAccountId,
        [ACCOUNT_ID]: {
          ...global.byAccountId[ACCOUNT_ID],
          activities: {
            ...global.byAccountId[ACCOUNT_ID].activities!,
            mainActivityIdsByChain: { ton: [source.id] },
          },
        },
      },
    };
    global = applyActivitiesPatch(global, ACCOUNT_ID, { upsert: [hiddenSource], removeIds: [] });

    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.byId[source.id]).toBe(hiddenSource);
    expect(activities.idsMain).not.toContain(source.id);
    expect(activities.idsByTokenId?.['ton:native'] ?? []).not.toContain(source.id);
    expect(activities.mainActivityIdsByChain?.ton ?? []).not.toContain(source.id);
    expect(activities.pendingActivityIds?.ton ?? []).not.toContain(source.id);
  });

  it('keeps the chain transfer hidden under a perps operation in the indexes', () => {
    let global = buildGlobal();
    const transfer = makeActivity('perps-transfer', 'ton:native', 1000, 'pending');
    const hiddenTransfer = hideUnderFutures(transfer);

    global = addNewActivities(global, ACCOUNT_ID, [transfer], 'ton');
    global = applyActivitiesPatch(global, ACCOUNT_ID, { upsert: [hiddenTransfer], removeIds: [] });

    // A wallet without Futures lists the transfer in place of the operation, so the lists hold both
    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.byId[transfer.id]).toBe(hiddenTransfer);
    expect(activities.idsMain).toContain(transfer.id);
    expect(activities.idsByTokenId?.['ton:native']).toContain(transfer.id);
    expect(activities.pendingActivityIds?.ton).toContain(transfer.id);
  });

  it('keeps the transfer the SDK predicted for a perps operation among the local ones', () => {
    let global = buildGlobal();
    const predicted = makeActivity('message-hash::local', 'ton:native', 1000, 'pending');
    const hiddenLocal = hideUnderFutures(predicted);

    global = addNewActivities(global, ACCOUNT_ID, [predicted]);
    global = applyActivitiesPatch(global, ACCOUNT_ID, { upsert: [hiddenLocal], removeIds: [] });

    // The next update finds it there: to give it back if the operation stops short, or to replace it with the
    // transfer the chain reports
    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.byId[predicted.id]).toBe(hiddenLocal);
    expect(activities.localActivityIds).toContain(predicted.id);
    expect(activities.idsMain).toContain(predicted.id);
  });

  it('takes a hidden perps row out of the indexes like any other hidden activity', () => {
    let global = buildGlobal();
    const row = {
      kind: 'perps',
      id: 'journal-1::backend-perps',
      timestamp: 1000,
      status: 'pendingTrusted',
      direction: 'deposit',
      stage: 'pending',
      source: 'bridge',
      tokenId: 'ton:native',
      amount: '5',
      hashes: [],
    } as ApiFuturesActivity;
    const failedRow = {
      ...row,
      status: 'failed',
      shouldHide: true,
      extra: {
        reconciliation: {
          operationId: 'perps:journal-1',
          sourceActionIds: [row.id],
          hiddenSourceActionIds: [],
          reason: 'perps-transfer',
        },
      },
    } as ApiFuturesActivity;

    global = addNewActivities(global, ACCOUNT_ID, [row]);
    global = applyActivitiesPatch(global, ACCOUNT_ID, { upsert: [failedRow], removeIds: [] });

    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.byId[row.id]).toBe(failedRow);
    expect(activities.idsMain).not.toContain(row.id);
  });

  it('indexes visible SDK upserts and keeps newest activity references authoritative', () => {
    let global = buildGlobal();
    const canonical = makeActivity('canonical', 'ton:native', 1000, 'completed');

    global = applyActivitiesPatch(global, ACCOUNT_ID, { upsert: [canonical], removeIds: [] });

    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.byId[canonical.id]).toBe(canonical);
    expect(activities.idsMain).toContain(canonical.id);
    expect(activities.idsByTokenId?.['ton:native']).toContain(canonical.id);
    expect(activities.newestActivitiesByTokenId?.['ton:native']).toBe(canonical);
  });
});

describe('replaceCurrentActivityId', () => {
  it('keeps only SDK-provided aliases for presentation identity', () => {
    let global = buildGlobal();
    global.byAccountId[ACCOUNT_ID] = {
      currentActivityId: 'local-id',
      activities: {
        byId: {},
        activityIdReplacements: { 'older-local-id': 'local-id' },
      },
    };

    global = replaceCurrentActivityId(global, ACCOUNT_ID, { 'local-id': 'chain-id' });

    expect(global.byAccountId[ACCOUNT_ID].currentActivityId).toBe('chain-id');
    expect(global.byAccountId[ACCOUNT_ID].activities?.activityIdReplacements).toEqual({
      'older-local-id': 'local-id',
      'local-id': 'chain-id',
    });
  });
});

function makeTonSwap(
  id: string,
  timestamp: number,
  overrides: Partial<ApiSwapActivity> = {},
): ApiSwapActivity {
  return {
    id,
    kind: 'swap',
    from: 'ton:native',
    fromAmount: '0.2',
    fromAddress: 'ton-address',
    to: 'ton:EQCSxGZPHqa3TtnODgMan8CEM0jf6HpY-uon_NMeFgjKqkEY',
    toAmount: '0.1',
    networkFee: '0.1',
    swapFee: '0',
    status: 'confirmed',
    timestamp,
    hashes: [],
    transactionIds: {},
    ...overrides,
  };
}

describe('removeFuturesActivities', () => {
  function makeFuturesRow(id: string, patch: Partial<ApiFuturesActivity> = {}) {
    return {
      kind: 'perps',
      id,
      timestamp: 1000,
      status: 'pendingTrusted',
      direction: 'deposit',
      stage: 'pending',
      source: 'bridge',
      tokenId: 'ton:native',
      amount: '5',
      hashes: [],
      ...patch,
    } as ApiFuturesActivity;
  }

  it('forgets the backend and the local perps rows, which nothing follows without the transport', () => {
    let global = buildGlobal();
    const transfer = hideUnderFutures(makeActivity('0xburn', 'ton:native', 900));
    const backendRow = makeFuturesRow('journal-1::backend-perps', { extra: transfer.extra });
    // A withdrawal on its way, which only the backend row of the transport would settle
    const localRow = makeFuturesRow('journal-2::local', { direction: 'withdraw', stage: 'withdrawPending' });

    global = addNewActivities(global, ACCOUNT_ID, [transfer, backendRow, localRow]);
    global = removeFuturesActivities(global);

    const activities = global.byAccountId[ACCOUNT_ID].activities!;
    expect(activities.byId[backendRow.id]).toBeUndefined();
    expect(activities.byId[localRow.id]).toBeUndefined();
    expect(activities.idsMain).toEqual([transfer.id]);
    expect(activities.byId[transfer.id].shouldHide).toBeFalsy();
  });
});
