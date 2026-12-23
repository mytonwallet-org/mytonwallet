import type { ApiAccountAny, ApiNft, ApiUpdate, ApiUpdateNfts } from '../types';
import type { AccountInitData, TransportNftSliceResult, TransportSubscriptionHandlers } from './types';

import { setupTransportConnection } from './polling';

const mockSdk = {
  subscribe: jest.fn(),
  getAccountNfts: jest.fn(),
};

/** Stands for IndexedDB, which keeps the stored lists across the starts of a test */
let mockDb: Record<string, unknown> = {};
let mockAccounts: Record<string, unknown> = {};
/** A read of the database answers once this settles */
let mockDbReadGate = Promise.resolve();

jest.mock('idb-keyval', () => ({
  createStore: () => undefined,
  get: async (key: string) => {
    await mockDbReadGate;
    return mockDb[key];
  },
  set: (key: string, value: unknown) => {
    mockDb[key] = value;
    return Promise.resolve();
  },
}));

jest.mock('../storages', () => ({
  getCurrentStorage: () => ({
    getItem: (key: string) => Promise.resolve(key === 'accounts' ? mockAccounts : undefined),
  }),
}));

jest.mock('./config', () => {
  const actual = jest.requireActual('./config');
  actual.setIsBackendTransportEnabled(true);

  return actual;
});

jest.mock('./BackendTransportSdk', () => ({
  getBackendTransportSdk: () => mockSdk,
}));

jest.mock('./sidecar', () => ({
  ingestOffCatalogTokens: jest.fn().mockResolvedValue(undefined),
  applyActivitySidecars: ({ activities, hasMore }: AccountInitData['activities']) => ({ activities, hasMore }),
}));

jest.mock('../../util/schedulers', () => ({
  ...jest.requireActual('../../util/schedulers'),
  pause: jest.fn().mockResolvedValue(undefined),
}));

const ACCOUNT_ID = '0-mainnet';
const ACCOUNT = { byChain: { ton: { address: 'UQTonWallet' } } } as unknown as ApiAccountAny;

const makeNft = (address: string) => ({ address, chain: 'ton', name: address }) as ApiNft;

const makeInitData = (nftAddresses: string[]): AccountInitData => ({
  accountId: ACCOUNT_ID,
  balancesByChain: {},
  nftsByChain: { ton: { nfts: nftAddresses.map(makeNft), hasMore: false } },
  activities: { activities: [], hasMore: false },
});

const flushAsyncWork = () => new Promise<void>((resolve) => {
  setTimeout(resolve, 0);
});

function deferNextPage() {
  let finishPage!: (page: TransportNftSliceResult) => void;
  mockSdk.getAccountNfts.mockReturnValueOnce(new Promise<TransportNftSliceResult>((resolve) => {
    finishPage = resolve;
  }));
  return finishPage;
}

describe('the NFTs of the account the user has open, kept between the starts', () => {
  const onUpdate = jest.fn<void, [ApiUpdate]>();
  let onInit: NonNullable<TransportSubscriptionHandlers['onInit']>;
  let onNftsPush: NonNullable<TransportSubscriptionHandlers['onNftsPush']>;
  let stop: NoneToVoidFunction | undefined;

  const getNftUpdates = () => onUpdate.mock.calls.flatMap(([update]) => (update.type === 'updateNfts' ? [update] : []));
  const describeNftUpdate = ({ nfts, isFullLoading, streamedAddresses }: ApiUpdateNfts) => ({
    addresses: nfts.map(({ address }) => address),
    isFullLoading,
    streamedAddresses,
  });

  function start(activeChains: Parameters<typeof setupTransportConnection>[3] = {}) {
    stop?.();
    onUpdate.mockClear();
    stop = setupTransportConnection(ACCOUNT_ID, ACCOUNT, onUpdate, activeChains);
  }

  beforeEach(() => {
    mockDb = {};
    mockAccounts = { [ACCOUNT_ID]: ACCOUNT };
    mockDbReadGate = Promise.resolve();
    mockSdk.getAccountNfts.mockReset();
    mockSdk.subscribe.mockImplementation((_scope: unknown, handlers: TransportSubscriptionHandlers) => {
      onInit = handlers.onInit!;
      onNftsPush = handlers.onNftsPush!;
      return { destroy: jest.fn() };
    });
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
  });

  it('shows the NFTs of the last complete load before the backend answers, adding to what the app holds', async () => {
    start();
    await flushAsyncWork();
    await onInit(makeInitData(['a', 'b']));
    await flushAsyncWork();

    start();
    await flushAsyncWork();

    expect(getNftUpdates().map(describeNftUpdate)).toEqual([
      { addresses: ['a', 'b'], isFullLoading: true, streamedAddresses: undefined },
    ]);
  });

  it('prunes the NFTs it showed that the backend no longer lists, and keeps that list for the next start', async () => {
    start();
    await flushAsyncWork();
    await onInit(makeInitData(['a', 'b']));
    await flushAsyncWork();

    start();
    await flushAsyncWork();
    await onInit(makeInitData(['b', 'c']));
    await flushAsyncWork();
    expect(getNftUpdates().at(-1)).toMatchObject({ isFullLoading: false, streamedAddresses: ['b', 'c'] });

    start();
    await flushAsyncWork();
    expect(getNftUpdates().map(describeNftUpdate)[0]).toEqual(
      { addresses: ['b', 'c'], isFullLoading: true, streamedAddresses: undefined },
    );
  });

  it('shows no kept NFTs of a chain the backend has already started to load', async () => {
    start();
    await flushAsyncWork();
    await onInit(makeInitData(['a', 'b']));
    await flushAsyncWork();

    let openDbRead!: NoneToVoidFunction;
    mockDbReadGate = new Promise((resolve) => {
      openDbRead = resolve;
    });
    start();
    await onInit(makeInitData(['c']));
    openDbRead();
    await flushAsyncWork();

    expect(getNftUpdates().map(describeNftUpdate)).toEqual([
      { addresses: ['c'], isFullLoading: true, streamedAddresses: undefined },
      { addresses: ['c'], isFullLoading: false, streamedAddresses: ['c'] },
    ]);
  });

  it('reopens the cache with held removals and metadata changes applied in order', async () => {
    const finishPage = deferNextPage();
    start();
    const snapshot = makeInitData(['a']);
    await onInit({ ...snapshot, nftsByChain: { ton: { ...snapshot.nftsByChain.ton!, hasMore: true } } });
    await flushAsyncWork();

    const updated = { ...makeNft('b'), name: 'Updated b' };
    await onNftsPush({
      accountId: ACCOUNT_ID, chain: 'ton', removedAddresses: ['a', 'b'], nfts: [updated, makeNft('c')],
    });
    await onNftsPush({ accountId: ACCOUNT_ID, chain: 'ton', removedAddresses: ['c'], nfts: [makeNft('d')] });
    finishPage({ nfts: [makeNft('b'), makeNft('c')], hasMore: false });
    await flushAsyncWork();

    start();
    await flushAsyncWork();
    expect(getNftUpdates()).toEqual([expect.objectContaining({ nfts: [updated, makeNft('d')], isFullLoading: true })]);
  });

  it('replaces a nonempty cache when the last NFT is removed during pagination', async () => {
    start();
    await onInit(makeInitData(['a']));
    await flushAsyncWork();

    const finishPage = deferNextPage();
    const snapshot = makeInitData(['a']);
    await onInit({ ...snapshot, nftsByChain: { ton: { ...snapshot.nftsByChain.ton!, hasMore: true } } });
    await onNftsPush({ accountId: ACCOUNT_ID, chain: 'ton', removedAddresses: ['a'], nfts: [] });
    finishPage({ nfts: [], hasMore: false });
    await flushAsyncWork();

    start();
    await flushAsyncWork();
    expect(getNftUpdates()).toEqual([]);
  });

  it('does not replace the cache when a superseded load with held changes finishes', async () => {
    const finishPage = deferNextPage();
    start();
    const snapshot = makeInitData(['a']);
    await onInit({ ...snapshot, nftsByChain: { ton: { ...snapshot.nftsByChain.ton!, hasMore: true } } });
    await onNftsPush({ accountId: ACCOUNT_ID, chain: 'ton', removedAddresses: ['a'], nfts: [makeNft('c')] });
    await onInit(makeInitData(['d']));
    await flushAsyncWork();

    finishPage({ nfts: [makeNft('b')], hasMore: false });
    await flushAsyncWork();

    start();
    await flushAsyncWork();
    expect(getNftUpdates()).toEqual([expect.objectContaining({ nfts: [makeNft('d')], isFullLoading: true })]);
  });

  it('keeps no list of an account removed while its NFTs loaded', async () => {
    start();
    await flushAsyncWork();
    mockAccounts = {};
    await onInit(makeInitData(['a']));
    await flushAsyncWork();

    start();
    await flushAsyncWork();

    expect(getNftUpdates()).toEqual([]);
  });
});
