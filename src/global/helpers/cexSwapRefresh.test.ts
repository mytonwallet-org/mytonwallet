import type { ApiActivity, ApiSwapActivity, ApiTransactionActivity } from '../../api/types';
import type { AccountState } from '../types';

import {
  getIsCrossChainBackendSwap, getPolledBackendSwapIds, selectCexSwapRefreshContextActivities,
} from './cexSwapRefresh';

function makeTransaction(id: string): ApiTransactionActivity {
  return {
    kind: 'transaction',
    id,
    timestamp: 1,
    amount: 1n,
    fromAddress: 'from',
    toAddress: 'to',
    normalizedAddress: 'to',
    fee: 0n,
    tokenId: 'ton:native',
    isIncoming: true,
    status: 'completed',
  };
}

function makePendingCexSwap(id: string): ApiSwapActivity {
  return {
    kind: 'swap',
    id,
    timestamp: 1,
    from: 'ton:native',
    fromAmount: '1',
    fromAddress: 'from',
    to: 'tron-usdt',
    toAmount: '1',
    networkFee: '0',
    swapFee: '0',
    status: 'pendingTrusted',
    hashes: [],
    transactionIds: {},
    cex: { payinAddress: 'payin', payoutAddress: 'payout', status: 'waiting', transactionId: 'cex-id' },
  };
}

describe('CEX refresh context', () => {
  it('keeps active CEX, local and pending context ahead of a 250-item incoming batch', () => {
    const activeCex = makePendingCexSwap('active-cex');
    const local = makeTransaction('local');
    const pending = makeTransaction('pending');
    const incoming = Array.from({ length: 250 }, (_, index) => makeTransaction(`incoming-${index}`));
    const byId = Object.fromEntries([activeCex, local, pending].map((activity) => [activity.id, activity]));
    const activities: NonNullable<AccountState['activities']> = {
      byId,
      localActivityIds: [local.id],
      pendingActivityIds: { ton: [pending.id] },
      idsMain: ['older-raw'],
    };

    const context = selectCexSwapRefreshContextActivities(activities, [], incoming);

    expect(context).toHaveLength(250);
    expect(context.slice(0, 3).map(({ id }) => id)).toEqual([activeCex.id, local.id, pending.id]);
    expect(context.map(({ id }) => id)).toContain('incoming-0');
  });

  it('sends the stored version of a row that arrives again', () => {
    const stored: ApiTransactionActivity = { ...makeTransaction('known'), comment: 'stored' };
    const incoming: ApiTransactionActivity = { ...makeTransaction('known'), comment: 'incoming' };
    const fresh = makeTransaction('fresh');
    const activities: NonNullable<AccountState['activities']> = {
      byId: { [stored.id]: stored },
      idsMain: [stored.id],
    };

    const context = selectCexSwapRefreshContextActivities(activities, [], [incoming, fresh]);

    expect(context).toEqual([stored, fresh]);
  });

  it('retains recent main and token-history rows after priority context when capacity remains', () => {
    const activeCex = makePendingCexSwap('active-cex');
    const olderRaw = makeTransaction('older-raw');
    const activities: NonNullable<AccountState['activities']> = {
      byId: { [activeCex.id]: activeCex, [olderRaw.id]: olderRaw },
      idsMain: [olderRaw.id],
      idsByTokenId: { 'ton:native': [olderRaw.id] },
    };

    const context: ApiActivity[] = selectCexSwapRefreshContextActivities(activities, [activeCex]);

    expect(context.map(({ id }) => id)).toEqual([activeCex.id, olderRaw.id]);
  });

  it('retains a hidden CEX-owned source even when presentation indexes no longer contain it', () => {
    const activeCex = makePendingCexSwap('active-cex');
    const hiddenSource: ApiTransactionActivity = {
      ...makeTransaction('hidden-source'),
      shouldHide: true,
      extra: {
        reconciliation: {
          operationId: 'swap:active-cex',
          sourceActionIds: ['active-cex', 'hidden-source'],
          hiddenSourceActionIds: ['hidden-source'],
          reason: 'cex-swap',
        },
      },
    };
    const activities: NonNullable<AccountState['activities']> = {
      byId: { [activeCex.id]: activeCex, [hiddenSource.id]: hiddenSource },
      idsMain: [activeCex.id],
      idsByTokenId: {},
    };

    const context = selectCexSwapRefreshContextActivities(activities, [activeCex]);

    expect(context.map(({ id }) => id)).toEqual([activeCex.id, hiddenSource.id]);
  });
});

describe('CEX refresh context of a Futures deposit', () => {
  it('holds the transfer of a deposit still on its way, which the refreshed swap is matched to', () => {
    const deposit: ApiTransactionActivity = {
      ...makeTransaction('0xdeposit'),
      type: 'perps_deposit',
      isIncoming: false,
      extra: {
        perpsDeposit: {
          backendSwapId: '4242', swapId: 'a16d2003', depositAddress: '0xDepositAddress', status: 'pending',
        },
      },
    };
    // The store after a restart: the hidden swap is gone and the feed indexes are not loaded yet
    const activities: NonNullable<AccountState['activities']> = { byId: { [deposit.id]: deposit } };

    const context = selectCexSwapRefreshContextActivities(activities, []);

    expect(context.map(({ id }) => id)).toEqual([deposit.id]);
  });
});

describe('pending swap polling', () => {
  const crossChain: ApiSwapActivity = {
    ...makePendingCexSwap('vt-id:backend-swap'),
    cex: undefined,
    from: 'base:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    to: 'arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
  };

  it('polls backend cross-chain swaps besides CEX ones', () => {
    expect(getIsCrossChainBackendSwap(crossChain)).toBe(true);
  });

  it('skips same-chain and local swaps', () => {
    const sameChain = { ...crossChain, to: 'base:0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2' };
    expect(getIsCrossChainBackendSwap(sameChain)).toBe(false);
    expect(getIsCrossChainBackendSwap({ ...crossChain, id: 'vt-id:local' })).toBe(false);
  });
});

describe('getPolledBackendSwapIds', () => {
  function makeDeposit(id: string, status: 'pending' | 'completed' | 'refunded', backendSwapId: string) {
    return {
      ...makeTransaction(id),
      type: 'perps_deposit' as const,
      isIncoming: false,
      extra: { perpsDeposit: { backendSwapId, swapId: 'a16d2003', depositAddress: '0xDepositAddress', status } },
    };
  }

  function makeActivities(...list: ApiActivity[]): NonNullable<AccountState['activities']> {
    return { byId: Object.fromEntries(list.map((activity) => [activity.id, activity])) };
  }

  it('asks about the pending swaps the store holds', () => {
    const swap = makePendingCexSwap('7001::backend-swap');

    expect(getPolledBackendSwapIds(makeActivities(swap), [swap])).toEqual(['7001']);
  });

  it('asks about the swap of a Futures deposit still on its way, even when the store no longer holds that swap', () => {
    const deposit = makeDeposit('0xdeposit', 'pending', '4242');

    expect(getPolledBackendSwapIds(makeActivities(deposit), [])).toEqual(['4242']);
  });

  it('asks once about a swap known both as a row and through its deposit', () => {
    const swap = makePendingCexSwap('4242::backend-swap');
    const deposit = makeDeposit('0xdeposit', 'pending', '4242');

    expect(getPolledBackendSwapIds(makeActivities(swap, deposit), [swap])).toEqual(['4242']);
  });

  it.each(['completed', 'refunded'] as const)('stops asking once the deposit ended as %s', (status) => {
    const deposit = makeDeposit('0xdeposit', status, '4242');

    expect(getPolledBackendSwapIds(makeActivities(deposit), [])).toEqual([]);
  });
});
