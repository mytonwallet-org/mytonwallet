import type { ApiActivity } from '../types';

import {
  activitiesFromActionsPage,
  activitiesFromBackendRows,
  activitiesFromSocketMessage,
  backendRowsOf,
  fixtures,
  localSwapRowOf,
  meta,
  socketMessage,
  wallet2,
} from '../../../tests/helpers/swapReconcilerFixtures';
import { fetchActivityDetails, fetchPastActivities, reconcileActivityUpdate } from './activities';

jest.mock('../common/accounts', () => ({
  ...jest.requireActual('../common/accounts'),
  fetchStoredAccount: jest.fn(),
}));

jest.mock('./swap', () => ({
  fetchSwaps: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../transport/config', () => {
  const actual = jest.requireActual('../transport/config');
  actual.setIsBackendTransportEnabled(false);

  return { ...actual, isBackendTransportEnabled: jest.fn(() => false) };
});

jest.mock('../common/swap', () => ({
  ...jest.requireActual('../common/swap'),
  swapReplaceActivities: jest.fn((_accountId: string, activities: unknown[]) => activities),
  swapGetHistory: jest.fn().mockResolvedValue([]),
  swapGetHistoryByAddresses: jest.fn().mockResolvedValue([]),
}));

// Proxy returns a stable stub per chain key, so the mock survives additions and removals
// of chains in `CHAIN_CONFIG` without a manual list, and `expect(stub).toHaveBeenCalled()`
// keeps working across multiple accesses to the same chain.
jest.mock('../chains', () => {
  const stubsByChain = new Map<string, unknown>();
  return {
    __esModule: true,
    default: new Proxy({}, {
      get: (_target, chain: string) => {
        if (!stubsByChain.has(chain)) {
          stubsByChain.set(chain, {
            fetchActivitySlice: jest.fn().mockResolvedValue([]),
            fetchActivityDetails: jest.fn().mockResolvedValue(undefined),
            crosschain: {
              fetchCrossChainActivitySlice: jest.fn().mockResolvedValue([]),
            },
          });
        }
        return stubsByChain.get(chain);
      },
    }),
  };
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { fetchStoredAccount } = require('../common/accounts') as {
  fetchStoredAccount: jest.Mock;
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const chains = require('../chains').default as Record<string, {
  fetchActivitySlice: jest.Mock;
  fetchActivityDetails: jest.Mock;
  crosschain: { fetchCrossChainActivitySlice: jest.Mock };
}>;

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { fetchSwaps } = require('./swap') as { fetchSwaps: jest.Mock };

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { isBackendTransportEnabled, setIsBackendTransportEnabled } = require('../transport/config') as {
  isBackendTransportEnabled: jest.Mock;
  setIsBackendTransportEnabled: (value: boolean) => void;
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { swapReplaceActivities, swapGetHistory, swapGetHistoryByAddresses } = require('../common/swap') as {
  swapReplaceActivities: jest.Mock;
  swapGetHistory: jest.Mock;
  swapGetHistoryByAddresses: jest.Mock;
};

describe('fetchPastActivities', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  // Persisted `account.byChain` may outlive a chain being removed from CHAIN_CONFIG.
  // The slice fetcher must skip such stored keys; otherwise the whole slice rejects and
  // the past-activity loader silently returns undefined, leaving the UI on a skeleton.
  it('survives a stale chain key in account.byChain', async () => {
    fetchStoredAccount.mockResolvedValue({
      type: 'mnemonic',
      byChain: {
        ton: { address: 'EQ-test', publicKey: '00' },
        polygon: { address: '0x-test', publicKey: '00' },
      },
    });

    const result = await fetchPastActivities('0-mainnet', 50);

    expect(result).toBeDefined();
    expect(result!.activities).toEqual([]);
    expect(result!.hasMore).toBe(false);
  });

  it('trims the trace cut by the page limit so the next page loads it whole', async () => {
    fetchStoredAccount.mockResolvedValue({
      type: 'mnemonic',
      byChain: { ton: { address: 'EQ-test', publicKey: '00' } },
    });
    const page = activitiesFromActionsPage(fixtures.initialActions);
    chains.ton.fetchActivitySlice.mockResolvedValue(page);
    const boundaryTraceId = page.at(-1)!.id.split(':')[0];
    const boundaryCount = page.filter(({ id }) => id.startsWith(boundaryTraceId)).length;
    expect(boundaryCount).toBeGreaterThan(1);

    const result = await fetchPastActivities('0-mainnet', page.length);

    expect(result?.hasMore).toBe(true);
    expect(result?.activities).toHaveLength(page.length - boundaryCount);
    expect(result?.activities.some(({ id }) => id.startsWith(boundaryTraceId))).toBe(false);
  });

  it('reports where a chain\'s full slice stops, below which other chains\' activities may hide a gap', async () => {
    fetchStoredAccount.mockResolvedValue({
      type: 'mnemonic',
      byChain: { ton: { address: 'EQ-test', publicKey: '00' }, solana: { address: 'So-test', publicKey: '00' } },
    });
    chains.ton.fetchActivitySlice.mockResolvedValue([
      transferAt('ton', 'a', 1_150), transferAt('ton', 'b', 1_140), transferAt('ton', 'c', 1_120),
    ]);
    chains.solana.fetchActivitySlice.mockResolvedValue([
      transferAt('solana', 'd', 1_030), transferAt('solana', 'e', 1_020),
    ]);

    const result = await fetchPastActivities('0-mainnet', 3, undefined, 1_200);

    // TON's last activity went with the boundary trim, so its history below 1_140 is not loaded
    expect(result).toMatchObject({ hasMore: true, completeAfter: 1_140 });
    expect(result!.activities.map(({ id }) => id)).toEqual(expect.arrayContaining(['d:0', 'e:0']));
  });

  it('reports a shorter slice as loaded down to its oldest activity, for all activities and for a token', async () => {
    fetchStoredAccount.mockResolvedValue({
      type: 'mnemonic',
      byChain: { ton: { address: 'EQ-test', publicKey: '00' } },
    });
    chains.ton.fetchActivitySlice.mockResolvedValue([transferAt('ton', 'a', 1_150), transferAt('ton', 'b', 1_140)]);

    // A chain can drop entries it cannot show, so a short slice does not prove that its history ends there
    expect(await fetchPastActivities('0-mainnet', 3)).toMatchObject({ hasMore: false, completeAfter: 1_139 });
    expect(await fetchPastActivities('0-mainnet', 3, 'ton:native')).toMatchObject({ completeAfter: 1_139 });

    chains.ton.fetchActivitySlice.mockResolvedValue([
      transferAt('ton', 'a', 1_150), transferAt('ton', 'b', 1_140), transferAt('ton', 'c', 1_120),
    ]);

    expect(await fetchPastActivities('0-mainnet', 3, 'ton:native')).toMatchObject({ completeAfter: 1_140 });

    chains.ton.fetchActivitySlice.mockResolvedValue([]);

    expect((await fetchPastActivities('0-mainnet', 3))?.completeAfter).toBeUndefined();
  });

  it('reports a chain that failed to load along with the activities of the others', async () => {
    fetchStoredAccount.mockResolvedValue({
      type: 'mnemonic',
      byChain: { ton: { address: 'EQ-test', publicKey: '00' }, solana: { address: 'So-test', publicKey: '00' } },
    });
    chains.ton.fetchActivitySlice.mockResolvedValue([transferAt('ton', 'a', 1_150)]);
    chains.solana.fetchActivitySlice.mockRejectedValue(new Error('HTTP Error 502'));

    expect(await fetchPastActivities('0-mainnet', 3)).toMatchObject({
      activities: [expect.objectContaining({ id: 'a:0' })],
      hasFailedChain: true,
    });

    chains.solana.fetchActivitySlice.mockResolvedValue([]);

    expect((await fetchPastActivities('0-mainnet', 3))?.hasFailedChain).toBeUndefined();
  });

  it('passes the caller signal through chain and swap-history I/O', async () => {
    fetchStoredAccount.mockResolvedValue({
      type: 'mnemonic',
      byChain: { ton: { address: 'EQ-test', publicKey: '00' } },
    });
    chains.ton.fetchActivitySlice.mockResolvedValue([]);
    const controller = new AbortController();

    await fetchPastActivities('0-mainnet', 50, undefined, undefined, { signal: controller.signal });

    expect(chains.ton.fetchActivitySlice).toHaveBeenCalledWith(expect.objectContaining({
      signal: controller.signal,
    }));
    expect(swapReplaceActivities).toHaveBeenCalledWith('0-mainnet', [], undefined, undefined, controller.signal);
  });

  it('uses the cross-chain activity source for account-wide EVM history', async () => {
    fetchStoredAccount.mockResolvedValue({
      type: 'mnemonic',
      byChain: { ethereum: { address: '0x-test', publicKey: '00' } },
    });

    await fetchPastActivities('0-mainnet', 50);

    expect(chains.ethereum.crosschain.fetchCrossChainActivitySlice).toHaveBeenCalledWith({
      accountId: '0-mainnet',
      limit: 50,
      toTimestamp: undefined,
    });
    expect(chains.ethereum.fetchActivitySlice).not.toHaveBeenCalled();
  });

  it('uses the chain-specific activity source for token history', async () => {
    fetchStoredAccount.mockResolvedValue({ type: 'view', byChain: { ton: { address: 'EQ-test' } } });

    await fetchPastActivities('0-mainnet', 50, 'ton:native');

    expect(chains.ton.fetchActivitySlice).toHaveBeenCalledWith({
      accountId: '0-mainnet',
      limit: 50,
      tokenId: 'ton:native',
      toTimestamp: undefined,
    });
    expect(chains.ton.crosschain.fetchCrossChainActivitySlice).not.toHaveBeenCalled();
  });

  it('loads token history on a chain the account reaches through the wallet of its standard chain', async () => {
    fetchStoredAccount.mockResolvedValue({
      type: 'bip39',
      byChain: { ethereum: { address: '0x-test', index: 0 } },
    });
    const incoming = { id: '0xincoming', kind: 'transaction', tokenId: 'base:native', timestamp: 1 };
    chains.base.fetchActivitySlice.mockResolvedValue([incoming]);

    const result = await fetchPastActivities('0-mainnet', 60, 'base:native');

    expect(chains.base.fetchActivitySlice).toHaveBeenCalledWith({
      accountId: '0-mainnet',
      limit: 60,
      tokenId: 'base:native',
      toTimestamp: undefined,
    });
    expect(result?.activities).toEqual([incoming]);
  });

  it('returns empty token history for an account without a wallet in the token network', async () => {
    fetchStoredAccount.mockResolvedValue({ type: 'view', byChain: {} });

    await expect(fetchPastActivities('0-mainnet', 50, 'ton:native')).resolves.toEqual(
      { activities: [], hasMore: false },
    );
    expect(chains.ton.fetchActivitySlice).not.toHaveBeenCalled();
  });

  it('suppresses source failures for signalled callers unless requested', async () => {
    const error = new TypeError('fetch failed');
    fetchStoredAccount.mockRejectedValue(error);

    await expect(fetchPastActivities('0-mainnet', 50, undefined, undefined, {
      signal: new AbortController().signal,
    })).resolves.toBeUndefined();
  });

  it('surfaces source failures when requested', async () => {
    const error = new TypeError('fetch failed');
    fetchStoredAccount.mockRejectedValue(error);

    await expect(fetchPastActivities('0-mainnet', 50, undefined, undefined, {
      signal: new AbortController().signal,
      shouldThrowOnError: true,
    })).rejects.toBe(error);
  });
});

describe('fetchActivityDetails', () => {
  const [swapRow] = activitiesFromBackendRows([fixtures.nearIntentsBackend.swapRowVersions[0]]);
  const dexSwapRow = { ...swapRow, cex: undefined, shouldLoadDetails: true };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('stops waiting for details that no chain of the activity loads', async () => {
    const detailed = await fetchActivityDetails('0-mainnet', dexSwapRow);

    expect(detailed).toEqual({ ...dexSwapRow, shouldLoadDetails: undefined });
  });

  it('returns the details a chain loads', async () => {
    const chainDetails = { ...dexSwapRow, networkFee: '0.000005', shouldLoadDetails: undefined };
    chains.solana.fetchActivityDetails.mockResolvedValueOnce(chainDetails);

    await expect(fetchActivityDetails('0-mainnet', dexSwapRow)).resolves.toBe(chainDetails);
  });
});

describe('reconcileActivityUpdate', () => {
  const [case2Row] = backendRowsOf(fixtures.case2Backend.history);
  const pendingRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'pending'));

  beforeEach(() => {
    jest.clearAllMocks();
    fetchStoredAccount.mockResolvedValue({ type: 'mnemonic', byChain: { ton: { address: meta.wallet } } });
    swapGetHistory.mockResolvedValue([]);
    swapGetHistoryByAddresses.mockResolvedValue([]);
  });

  it('shows the swap row of a pending trace submitted elsewhere by looking its hash up in the backend', async () => {
    swapGetHistory.mockResolvedValue([case2Row]);

    const result = await reconcileActivityUpdate('0-mainnet', [], [], pendingRows);

    expect(swapGetHistory).toHaveBeenCalledWith(meta.wallet, expect.objectContaining({
      hashes: expect.arrayContaining([meta.case2ExternalMsgHashNorm]),
      isCex: false,
    }));
    expect(result.confirmedActivities.map(({ id, status }) => [id, status]))
      .toEqual([[`${meta.case2SwapId}::backend-swap`, 'pendingTrusted']]);
    expect(result.pendingActivities?.map(({ shouldHide }) => shouldHide)).toEqual([true, true]);
  });

  it('does not ask the backend when the local swap row already represents the pending trace', async () => {
    const result = await reconcileActivityUpdate('0-mainnet', [localSwapRowOf(case2Row)], [], pendingRows);

    expect(swapGetHistory).not.toHaveBeenCalled();
    expect(swapGetHistoryByAddresses).not.toHaveBeenCalled();
    expect(result.pendingActivities?.map(({ shouldHide }) => shouldHide)).toEqual([true, true]);
  });

  it('refreshes a pending CEX swap by its backend id when a raw transaction arrives', async () => {
    const [pendingRow] = activitiesFromBackendRows([fixtures.nearIntentsBackend.swapRowVersions[0]]);
    const [deposit] = activitiesFromSocketMessage(socketMessage(fixtures.nearIntentsWsActions, 'finalized'), wallet2);

    await reconcileActivityUpdate('0-mainnet', [], [deposit], undefined, { contextActivities: [pendingRow] });

    expect(fetchSwaps).toHaveBeenCalledWith(
      '0-mainnet',
      [{ id: '2545651', chain: 'ton' }],
      expect.arrayContaining([pendingRow, deposit]),
      { forceProviderRefresh: true },
    );
  });

  describe('under the backend transport', () => {
    beforeEach(() => {
      isBackendTransportEnabled.mockReturnValue(true);
      setIsBackendTransportEnabled(true);
    });

    afterEach(() => {
      isBackendTransportEnabled.mockReturnValue(false);
      setIsBackendTransportEnabled(false);
    });

    it('leaves a pushed swap row as the backend projected it and looks nothing up', async () => {
      const [backendRow] = activitiesFromBackendRows([case2Row]);
      // The backend hides the trace under the swap row and pushes the row alone
      const pushedRow: ApiActivity = {
        ...backendRow,
        status: 'completed',
        extra: {
          reconciliation: {
            operationId: `swap:${meta.case2SwapId}`,
            sourceActionIds: [backendRow.id, 'trace:1', 'trace:2'],
            hiddenSourceActionIds: ['trace:1', 'trace:2'],
            reason: 'ton-aggregated-swap',
          },
        },
      };

      const result = await reconcileActivityUpdate('0-mainnet', [localSwapRowOf(case2Row)], [pushedRow]);

      expect(swapGetHistory).not.toHaveBeenCalled();
      expect(swapGetHistoryByAddresses).not.toHaveBeenCalled();
      expect(fetchSwaps).not.toHaveBeenCalled();
      expect(result.patch.replacedIds).toEqual({ [`${meta.case2SwapId}::local`]: backendRow.id });
      expect(result.confirmedActivities.map(({ id, status }) => [id, status])).toEqual([[backendRow.id, 'completed']]);
      expect(result.confirmedActivities[0].extra?.reconciliation).toEqual(pushedRow.extra!.reconciliation);
    });

    it('projects an update of a chain the wallet reads itself as it does without the transport', async () => {
      const [pendingRow] = activitiesFromBackendRows([fixtures.nearIntentsBackend.swapRowVersions[0]]);
      // The backend serves EVM on the mainnet only, so the wallet polls the EVM chains of a testnet account itself
      const evmTransfer = transferAt('ethereum', 'evm-hash', pendingRow.timestamp + 1);

      await reconcileActivityUpdate('0-testnet', [], [evmTransfer], undefined, { contextActivities: [pendingRow] });

      expect(fetchSwaps).toHaveBeenCalledWith(
        '0-testnet',
        [{ id: '2545651', chain: 'ton' }],
        expect.arrayContaining([pendingRow, evmTransfer]),
        { forceProviderRefresh: true },
      );
    });

    it('projects an empty update of a chain the wallet reads itself as it does without the transport', async () => {
      const [swapRow] = activitiesFromBackendRows([case2Row]);
      const traceRows = pendingRows.map((activity) => ({ ...activity, shouldHide: undefined }));

      // The wallet polls the EVM chains of a testnet account itself, and a poll can bring nothing new
      const result = await reconcileActivityUpdate('0-testnet', [], [], [], {
        contextActivities: [swapRow, ...traceRows],
        chain: 'ethereum',
      });

      // The swap row the wallet holds claims its trace, as it does without the transport
      expect(result.patch.upsert.filter(({ shouldHide }) => shouldHide).map(({ id }) => id).sort())
        .toEqual(traceRows.map(({ id }) => id).sort());
    });
  });
});

function transferAt(chain: string, hash: string, timestamp: number) {
  return { kind: 'transaction', id: `${hash}:0`, tokenId: `${chain}:native`, timestamp } as ApiActivity;
}
