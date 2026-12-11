import type { ApiActivity, ApiSwapActivity, ApiTransactionActivity } from '../types';
import type { TransportActivitySliceResult } from './types';

import { setIsBackendTransportEnabled } from './config';
import { fetchActivityDetailsViaDataSource, fetchActivitySliceViaDataSource } from './dispatch';

const mockFetchActivitySlice = jest.fn<Promise<TransportActivitySliceResult>, [AnyLiteral]>();
const mockFetchActivityDetails = jest.fn<Promise<ApiActivity>, [AnyLiteral]>();

jest.mock('./BackendTransportSdk', () => ({
  getBackendTransportSdk: () => ({
    fetchActivitySlice: mockFetchActivitySlice,
    fetchActivityDetails: mockFetchActivityDetails,
  }),
}));

const ACCOUNT_ID = '0-mainnet';

describe('fetchActivitySliceViaDataSource', () => {
  beforeEach(() => {
    mockFetchActivitySlice.mockReset();
    setIsBackendTransportEnabled(true);
  });

  afterEach(() => {
    setIsBackendTransportEnabled(false);
  });

  it('sends the backend the slice it asks for without the signal, which no socket can carry', async () => {
    mockFetchActivitySlice.mockResolvedValue({ activities: [], hasMore: false });

    await fetchActivitySliceViaDataSource(
      { accountId: ACCOUNT_ID, limit: 20, signal: new AbortController().signal },
      ['ton'],
      jest.fn(),
    );

    expect(mockFetchActivitySlice).toHaveBeenCalledWith({ accountId: ACCOUNT_ID, limit: 20 });
  });

  it('reads on from where a page that shows nothing ran out, as no activity of it names the next page', async () => {
    const shown: ApiTransactionActivity = {
      id: 'shown',
      kind: 'transaction',
      timestamp: 500,
      amount: 1n,
      fromAddress: 'TSender',
      toAddress: 'TWallet',
      tokenId: 'tron:native',
      isIncoming: true,
      normalizedAddress: 'TSender',
      fee: 0n,
      status: 'completed',
    };
    mockFetchActivitySlice
      .mockResolvedValueOnce({ activities: [], hasMore: true, nextToTimestamp: 2_000 })
      .mockResolvedValueOnce({ activities: [], hasMore: true, nextToTimestamp: 1_000 })
      .mockResolvedValueOnce({ activities: [shown], hasMore: false });

    const slice = await fetchActivitySliceViaDataSource({ accountId: ACCOUNT_ID, limit: 20 }, ['tron'], jest.fn());

    expect(slice).toMatchObject({ activities: [{ id: 'shown' }], hasMore: false });
    expect(mockFetchActivitySlice).toHaveBeenLastCalledWith({ accountId: ACCOUNT_ID, limit: 20, toTimestamp: 1_000 });
  });

  it('gives up the read once its caller cancels it, though the backend has not answered', async () => {
    mockFetchActivitySlice.mockReturnValue(new Promise(() => undefined));
    const controller = new AbortController();

    const read = fetchActivitySliceViaDataSource(
      { accountId: ACCOUNT_ID, signal: controller.signal },
      ['ton'],
      jest.fn(),
    );
    controller.abort();

    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('fetchActivityDetailsViaDataSource', () => {
  const activity: ApiTransactionActivity = {
    id: 'activity',
    kind: 'transaction',
    timestamp: 1,
    amount: -1n,
    fromAddress: 'EQWallet',
    toAddress: 'EQLookalike',
    tokenId: 'ton:native',
    isIncoming: false,
    normalizedAddress: 'EQLookalike',
    fee: 0n,
    status: 'completed',
    shouldLoadDetails: true,
  };

  beforeEach(() => {
    setIsBackendTransportEnabled(true);
  });

  afterEach(() => {
    setIsBackendTransportEnabled(false);
  });

  // A CEX swap whose far side is an asset of a chain the wallet does not support, which the swap catalog keeps
  it.each([
    ['to', 'from the backend with the transport on', true],
    ['to', 'from the chain with the transport off', false],
    ['from', 'from the backend with the transport on', true],
    ['from', 'from the chain with the transport off', false],
  ])('loads the details of a swap %s a chain the wallet has not %s', async (direction, _, isTransportEnabled) => {
    setIsBackendTransportEnabled(isTransportEnabled);
    const [from, to] = direction === 'to' ? ['ton:native', 'cardano:native'] : ['cardano:native', 'ton:native'];
    const swap = { id: 'swap', kind: 'swap', timestamp: 1, from, to, status: 'completed' } as ApiSwapActivity;
    const fetchFromChainSdk = jest.fn().mockResolvedValue({ ...swap, networkFee: '0.01' });
    mockFetchActivityDetails.mockResolvedValue({ ...swap, networkFee: '0.02' });

    const details = await fetchActivityDetailsViaDataSource(ACCOUNT_ID, swap, undefined, fetchFromChainSdk);

    expect(details).toMatchObject({ networkFee: isTransportEnabled ? '0.02' : '0.01' });
  });

  it('marks the activity the backend flags as a scam, as it does in the history', async () => {
    mockFetchActivityDetails.mockResolvedValue({ ...activity, isScam: true, fee: 5n, shouldLoadDetails: undefined });

    const details = await fetchActivityDetailsViaDataSource(ACCOUNT_ID, activity, undefined, jest.fn());

    expect(details).toMatchObject({ fee: 5n, metadata: { isScam: true } });
  });
});

describe('an SDK that no app switched to the transport, as the headless runtime is', () => {
  beforeEach(() => {
    mockFetchActivitySlice.mockReset();
  });

  it('reads the history from the chains, with no subscription to wait for', async () => {
    const fetchFromChainSdk = jest.fn().mockResolvedValue({ activities: [], hasMore: false });

    // The modules as a runtime starts them, before any switch of the transport
    await jest.isolateModulesAsync(async () => {
      const { fetchActivitySliceViaDataSource: fetchSlice } = await import('./dispatch');
      await fetchSlice({ accountId: ACCOUNT_ID, limit: 20 }, ['ton'], fetchFromChainSdk);
    });

    expect(fetchFromChainSdk).toHaveBeenCalledWith({ accountId: ACCOUNT_ID, limit: 20 });
    expect(mockFetchActivitySlice).not.toHaveBeenCalled();
  });
});
