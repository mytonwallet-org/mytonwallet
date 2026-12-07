import type { ApiSwapActivity, ApiTransactionActivity } from '../../api/types';

import { areActivitiesSortedAndUnique, sortActivities } from './order';

const MINUTE = 60_000;
const MIDNIGHT = Date.UTC(2026, 11, 2);

function makeTransaction(
  id: string,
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
    tokenId: 'ton:native',
    isIncoming: true,
    status,
    timestamp,
  };
}

function makeSwap(id: string, timestamp: number, extra?: ApiSwapActivity['extra']): ApiSwapActivity {
  return {
    id,
    kind: 'swap',
    from: 'ton:native',
    fromAmount: '1',
    fromAddress: 'ton-address',
    to: 'solana:native',
    toAmount: '1',
    networkFee: '0',
    swapFee: '0',
    status: 'pendingTrusted',
    timestamp,
    hashes: [],
    transactionIds: {},
    extra,
  };
}

function makeSubmittedSwap(backendId: string, timestamp: number) {
  const id = `${backendId}::local`;
  return makeSwap(id, timestamp, {
    reconciliation: {
      operationId: `swap:${backendId}`,
      sourceActionIds: [id],
      hiddenSourceActionIds: [],
      reason: 'local-intent',
    },
  });
}

function ids(activities: readonly { id: string }[]) {
  return activities.map(({ id }) => id);
}

describe('sortActivities', () => {
  it('orders swaps in progress by time whichever row stands for each of them', () => {
    const submittedSwap = makeSubmittedSwap('1', MIDNIGHT + 31 * MINUTE);
    const crossChainSwap = makeSwap('2::backend-swap', MIDNIGHT + 40 * MINUTE + 1);
    const received = makeTransaction('received', MIDNIGHT + 40 * MINUTE);

    const sorted = sortActivities([submittedSwap, crossChainSwap, received]);

    expect(ids(sorted)).toEqual([crossChainSwap.id, received.id, submittedSwap.id]);
    expect(areActivitiesSortedAndUnique(sorted)).toBe(true);
  });

  it('keeps a submitted swap where its backend row stands', () => {
    const newer = makeTransaction('newer', MIDNIGHT + 40 * MINUTE);
    const older = makeTransaction('older', MIDNIGHT + 20 * MINUTE);
    const timestamp = MIDNIGHT + 31 * MINUTE;

    const withSubmittedRow = sortActivities([makeSubmittedSwap('1', timestamp), newer, older]);
    const withBackendRow = sortActivities([makeSwap('1::backend-swap', timestamp), newer, older]);

    expect(ids(withSubmittedRow)).toEqual(['newer', '1::local', 'older']);
    expect(ids(withBackendRow)).toEqual(['newer', '1::backend-swap', 'older']);
  });

  it('keeps the activities awaiting the blockchain above the newer confirmed ones', () => {
    const confirmed = makeTransaction('confirmed', MIDNIGHT + 40 * MINUTE);
    const pendingTransfer = makeTransaction('pending', MIDNIGHT + 31 * MINUTE, 'pending');
    const localTransfer = makeTransaction('transfer::local', MIDNIGHT + 30 * MINUTE, 'pendingTrusted');
    const dappSwap = makeSwap('dapp::local', MIDNIGHT + 29 * MINUTE);

    const sorted = sortActivities([confirmed, dappSwap, localTransfer, pendingTransfer]);

    expect(ids(sorted)).toEqual([pendingTransfer.id, localTransfer.id, dappSwap.id, confirmed.id]);
  });
});
