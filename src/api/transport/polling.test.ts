import type { ApiAccountAny, ApiActivity, ApiChain, ApiNft, ApiUpdate } from '../types';
import type {
  AccountInitData,
  BackendTransportPushEventMap,
  TransportNftSliceResult,
  TransportSubscriptionHandlers,
} from './types';

import { balanceRefreshRequests } from '../common/polling/balanceRefresh';
import { setupTransportConnection } from './polling';

const mockSdk = {
  subscribe: jest.fn(),
  getAccountNfts: jest.fn(),
  fetchActivitySlice: jest.fn(),
  refreshWallet: jest.fn().mockResolvedValue(undefined),
};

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
  readPastEmptyActivityPages: (...args: unknown[]) => (
    jest.requireActual('./sidecar').readPastEmptyActivityPages(...args)
  ),
}));

// TON pages its NFTs with a pause between the pages
jest.mock('../../util/schedulers', () => ({
  ...jest.requireActual('../../util/schedulers'),
  pause: jest.fn().mockResolvedValue(undefined),
}));

const ACCOUNT_ID = '0-mainnet';
const ACCOUNT = { byChain: { ton: { address: 'UQTonWallet' } } } as unknown as ApiAccountAny;

const makeNft = (address: string) => ({ address, chain: 'ton' }) as ApiNft;

const makeActivitiesPush = (
  chain: ApiChain,
  activities: ApiActivity[],
): BackendTransportPushEventMap['activities'] => ({
  type: 'newActivities',
  accountId: ACCOUNT_ID,
  chain,
  activities,
});

const makeTransfer = (id: string, nftAddress?: string, isIncoming = false) => ({
  id,
  kind: 'transaction',
  tokenId: 'ton:native',
  type: nftAddress ? 'nftTransferred' : undefined,
  nftAddress,
  isIncoming,
}) as ApiActivity;

const makeInitData = (nftsByChain: AccountInitData['nftsByChain']): AccountInitData => ({
  accountId: ACCOUNT_ID,
  balancesByChain: { ton: { balances: { 'ton:native': 1n } } },
  nftsByChain,
  activities: { activities: [], hasMore: false },
});

const flushAsyncWork = () => new Promise<void>((resolve) => {
  setTimeout(resolve, 0);
});

function createNftPage() {
  let resolve!: (page: TransportNftSliceResult) => void;
  const promise = new Promise<TransportNftSliceResult>((resolvePage) => {
    resolve = resolvePage;
  });
  return { promise, resolve };
}

describe('setupTransportConnection', () => {
  const onUpdate = jest.fn<void, [ApiUpdate]>();
  let stop: NoneToVoidFunction;
  let onSubscribe: NonNullable<TransportSubscriptionHandlers['onSubscribe']>;
  let onInit: NonNullable<TransportSubscriptionHandlers['onInit']>;
  let onBeforeActivitiesPush: NonNullable<TransportSubscriptionHandlers['onBeforeActivitiesPush']>;
  let onNftsPush: NonNullable<TransportSubscriptionHandlers['onNftsPush']>;

  const getUpdateTypes = () => onUpdate.mock.calls.map(([update]) => update.type);
  const getNftUpdates = () => onUpdate.mock.calls.flatMap(([update]) => (update.type === 'updateNfts' ? [update] : []));

  beforeEach(() => {
    jest.clearAllMocks();
    mockSdk.subscribe.mockImplementation((_scope: unknown, handlers: TransportSubscriptionHandlers) => {
      onSubscribe = handlers.onSubscribe!;
      onInit = handlers.onInit!;
      onBeforeActivitiesPush = handlers.onBeforeActivitiesPush!;
      onNftsPush = handlers.onNftsPush!;
      return { destroy: jest.fn() };
    });

    stop = setupTransportConnection(ACCOUNT_ID, ACCOUNT, onUpdate);
  });

  afterEach(() => {
    stop();
  });

  it('subscribes only the account the user has open as the active one, with what its chains ask to send', () => {
    const chains = { ton: { versionAddresses: ['UQOtherVersion'] } };
    setupTransportConnection(ACCOUNT_ID, ACCOUNT, onUpdate, chains)();

    // The first subscription is the one of `beforeEach`, made as an inactive account is
    expect(mockSdk.subscribe.mock.calls.map(([{ isActive, chains: sentChains }]) => ({ isActive, sentChains })))
      .toEqual([{}, { isActive: true, sentChains: chains }]);
  });

  describe('of the account the user has open', () => {
    const onUpdatingStatusChange = jest.fn();

    beforeEach(() => {
      stop();
      stop = setupTransportConnection(ACCOUNT_ID, ACCOUNT, onUpdate, {}, onUpdatingStatusChange);
    });

    it('shows the balances and the activities updating from each subscribe until its snapshot is applied', async () => {
      onSubscribe();
      expect(onUpdatingStatusChange.mock.calls).toEqual([['balance', true], ['activities', true]]);

      await onInit(makeInitData({}));
      expect(onUpdatingStatusChange.mock.calls.slice(2)).toEqual([['balance', false], ['activities', false]]);

      // A subscribe after a reconnection
      onSubscribe();
      await onInit(makeInitData({}));
      expect(onUpdatingStatusChange.mock.calls.slice(4)).toEqual([
        ['balance', true], ['activities', true], ['balance', false], ['activities', false],
      ]);
    });

    it('shows the updating over once the subscription is destroyed before its snapshot', () => {
      onSubscribe();
      stop();

      expect(onUpdatingStatusChange.mock.calls.slice(2)).toEqual([['balance', false], ['activities', false]]);
    });
  });

  it('leaves the EVM wallets of a testnet account to the app, as the backend serves EVM on the mainnet only', () => {
    const account = {
      byChain: { ton: { address: 'UQTonWallet' }, ethereum: { address: '0xWallet' }, base: { address: '0xWallet' } },
    } as unknown as ApiAccountAny;
    setupTransportConnection('0-testnet', account, onUpdate)();
    setupTransportConnection('0-mainnet', account, onUpdate)();

    expect(mockSdk.subscribe.mock.calls.slice(1).map(([{ wallets }]) => wallets.map(({ chain }: any) => chain).sort()))
      .toEqual([['ton'], ['base', 'ethereum', 'ton']]);
  });

  it('gives the activities of a snapshot as those of its chains when the app reads the other chains', async () => {
    const account = {
      byChain: { ton: { address: 'UQTonWallet' }, ethereum: { address: '0xWallet' }, base: { address: '0xWallet' } },
    } as unknown as ApiAccountAny;
    const page = [makeTransfer('ton-hash')];
    const applySnapshotOf = async (accountId: string) => {
      stop();
      stop = setupTransportConnection(accountId, account, onUpdate);
      await onInit({ ...makeInitData({}), accountId, activities: { activities: page, hasMore: true } });
    };

    await applySnapshotOf('0-testnet');
    await applySnapshotOf('0-mainnet');

    expect(onUpdate.mock.calls.flatMap(([update]) => (update.type === 'initialAccountActivities' ? [update] : [])))
      .toEqual([
        { type: 'initialAccountActivities', accountId: '0-testnet', activities: page, hasMore: true, chains: ['ton'] },
        { type: 'initialAccountActivities', accountId: '0-mainnet', activities: page, hasMore: true },
      ]);
  });

  it('gives the page read from where a snapshot that shows nothing ran out, as the snapshot activities', async () => {
    const page = [makeTransfer('older-than-hidden-records')];
    mockSdk.fetchActivitySlice.mockResolvedValueOnce({ activities: page, hasMore: true });

    await onInit({ ...makeInitData({}), activities: { activities: [], hasMore: true, nextToTimestamp: 1_000 } });

    expect(mockSdk.fetchActivitySlice).toHaveBeenCalledWith({ accountId: ACCOUNT_ID, toTimestamp: 1_000 });
    expect(onUpdate.mock.calls.flatMap(([update]) => (update.type === 'initialAccountActivities' ? [update] : [])))
      .toEqual([{ type: 'initialAccountActivities', accountId: ACCOUNT_ID, activities: page, hasMore: true }]);
  });

  it('gives the activities of a snapshot as those of the chains it read them for, the others as failed', async () => {
    const account = {
      byChain: { ton: { address: 'UQTonWallet' }, tron: { address: 'TWallet' } },
    } as unknown as ApiAccountAny;
    const page = [makeTransfer('ton-hash')];
    stop();
    stop = setupTransportConnection(ACCOUNT_ID, account, onUpdate);
    const getActivityUpdates = () => onUpdate.mock.calls.flatMap(([update]) => (
      update.type === 'initialAccountActivities' || update.type === 'initialActivities' ? [update] : []
    ));

    await onInit({
      ...makeInitData({}),
      activities: { activities: page, hasMore: true },
      failedChains: ['tron'],
      failedActivityChains: ['tron'],
    });

    expect(getActivityUpdates()).toEqual([
      { type: 'initialAccountActivities', accountId: ACCOUNT_ID, activities: page, hasMore: true, chains: ['ton'] },
      // As a chain that failed to load reports, so that the history of the others does not wait for it
      { type: 'initialActivities', accountId: ACCOUNT_ID, chain: 'tron', mainActivities: [], byTokenId: {} },
    ]);

    onUpdate.mockClear();
    await onInit({
      ...makeInitData({}),
      activities: { activities: [], hasMore: true },
      failedChains: ['ton', 'tron'],
      failedActivityChains: ['ton', 'tron'],
    });

    // No page, and every chain reports as failed, so that the chains the wallet reads itself do not wait for them
    expect(getActivityUpdates()).toEqual(['ton', 'tron'].map((chain) => ({
      type: 'initialActivities', accountId: ACCOUNT_ID, chain, mainActivities: [], byTokenId: {},
    })));
  });

  it('gives the activities of a snapshot to the account when a chain failed only its balances or NFTs', async () => {
    const account = {
      byChain: { ton: { address: 'UQTonWallet' }, tron: { address: 'TWallet' } },
    } as unknown as ApiAccountAny;
    const page = [makeTransfer('ton-hash'), makeTransfer('tron-hash')];
    stop();
    stop = setupTransportConnection(ACCOUNT_ID, account, onUpdate);

    await onInit({ ...makeInitData({}), activities: { activities: page, hasMore: true }, failedChains: ['tron'] });

    expect(onUpdate.mock.calls.flatMap(([update]) => (
      update.type === 'initialAccountActivities' || update.type === 'initialActivities' ? [update] : []
    ))).toEqual([
      { type: 'initialAccountActivities', accountId: ACCOUNT_ID, activities: page, hasMore: true },
    ]);
  });

  it('asks the backend to read a wallet of the account again when a flow of the app asks for its balances', () => {
    // A wallet of another account, and a chain the account has no wallet of
    balanceRefreshRequests.runCallbacks('1-mainnet', 'ton');
    balanceRefreshRequests.runCallbacks(ACCOUNT_ID, 'arbitrum');
    expect(mockSdk.refreshWallet).not.toHaveBeenCalled();

    balanceRefreshRequests.runCallbacks(ACCOUNT_ID, 'ton');
    expect(mockSdk.refreshWallet.mock.calls).toEqual([[{ accountId: ACCOUNT_ID, chain: 'ton' }]]);

    stop();
    balanceRefreshRequests.runCallbacks(ACCOUNT_ID, 'ton');
    expect(mockSdk.refreshWallet).toHaveBeenCalledTimes(1);
  });

  it('finishes applying the snapshot before the rest of the NFT pages is loaded', async () => {
    const secondPage = createNftPage();
    mockSdk.getAccountNfts.mockReturnValue(secondPage.promise);
    let isSnapshotApplied = false;

    void Promise.resolve(onInit(makeInitData({ ton: { nfts: [makeNft('a')], hasMore: true } }))).then(() => {
      isSnapshotApplied = true;
    });
    await flushAsyncWork();

    // The pushes that follow the snapshot wait for this promise, not for the paging in flight
    expect(isSnapshotApplied).toBe(true);
    expect(mockSdk.getAccountNfts).toHaveBeenCalledTimes(1);
    expect(getUpdateTypes()).toEqual(['updateBalances', 'initialAccountActivities', 'updateNfts']);

    secondPage.resolve({ nfts: [makeNft('b')], hasMore: false });
    await flushAsyncWork();

    expect(getNftUpdates().map(({ nfts, isFullLoading }) => [nfts.map(({ address }) => address), isFullLoading]))
      .toEqual([[['a'], true], [['b'], true], [['a', 'b'], false]]);
    expect(getNftUpdates()[2]).toMatchObject({ streamedAddresses: ['a', 'b'] });
  });

  it('stops the NFT paging of a snapshot when the next one starts the chain over', async () => {
    const stalePage = createNftPage();
    mockSdk.getAccountNfts.mockReturnValueOnce(stalePage.promise);

    await onInit(makeInitData({ ton: { nfts: [makeNft('a')], hasMore: true } }));
    await flushAsyncWork();
    // The snapshot of a re-subscription: the wallet has received an NFT since
    await onInit(makeInitData({ ton: { nfts: [makeNft('a'), makeNft('c')], hasMore: false } }));
    await flushAsyncWork();

    expect(getNftUpdates().at(-1)).toMatchObject({ isFullLoading: false, streamedAddresses: ['a', 'c'] });
    onUpdate.mockClear();

    stalePage.resolve({ nfts: [makeNft('b')], hasMore: false });
    await flushAsyncWork();

    // Its final update would prune the NFT received since
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('keeps paging a chain the next snapshot carries no NFT page for', async () => {
    const secondPage = createNftPage();
    mockSdk.getAccountNfts.mockReturnValueOnce(secondPage.promise);

    await onInit(makeInitData({ ton: { nfts: [makeNft('a')], hasMore: true } }));
    await flushAsyncWork();
    // The NFT source of the chain failed while the snapshot was built
    await onInit(makeInitData({}));
    secondPage.resolve({ nfts: [makeNft('b')], hasMore: false });
    await flushAsyncWork();

    expect(getNftUpdates().at(-1)).toMatchObject({ isFullLoading: false, streamedAddresses: ['a', 'b'] });
  });

  it('applies an activity push that moves an NFT at once, though the NFTs of its chain still load', async () => {
    mockSdk.getAccountNfts.mockReturnValueOnce(createNftPage().promise);

    await onInit(makeInitData({ ton: { nfts: [makeNft('a')], hasMore: true } }));
    await flushAsyncWork();

    // The balances and the activities that come after it are applied at once too
    expect(onBeforeActivitiesPush(makeActivitiesPush('ton', [makeTransfer('1', 'c', true)]))).toBeUndefined();
  });

  it('keeps an NFT an activity brought while the NFTs of its chain loaded, though the pages lack it', async () => {
    const secondPage = createNftPage();
    mockSdk.getAccountNfts.mockReturnValueOnce(secondPage.promise);

    await onInit(makeInitData({ ton: { nfts: [makeNft('a')], hasMore: true } }));
    await flushAsyncWork();
    // The wallet receives `c` while the second page, read before, is in flight
    void onBeforeActivitiesPush({
      ...makeActivitiesPush('ton', [makeTransfer('1', 'c', true)]),
      nfts: { c: makeNft('c') },
    });
    secondPage.resolve({ nfts: [makeNft('b')], hasMore: false });
    await flushAsyncWork();

    expect(getNftUpdates().at(-1)).toMatchObject({ isFullLoading: false, streamedAddresses: ['a', 'b', 'c'] });
  });

  it('keeps the NFT an activity brought by its address, not by the key the push lists it under', async () => {
    const secondPage = createNftPage();
    mockSdk.getAccountNfts.mockReturnValueOnce(secondPage.promise);

    await onInit(makeInitData({ ton: { nfts: [makeNft('a')], hasMore: true } }));
    await flushAsyncWork();
    // The backend keys the NFTs of a push by chain and address, as one contract may hold a token on two chains
    void onBeforeActivitiesPush({
      ...makeActivitiesPush('ton', [makeTransfer('1', 'ton:c', true)]),
      nfts: { 'ton:c': makeNft('c') },
    });
    secondPage.resolve({ nfts: [makeNft('b')], hasMore: false });
    await flushAsyncWork();

    expect(getNftUpdates().at(-1)).toMatchObject({ isFullLoading: false, streamedAddresses: ['a', 'b', 'c'] });
  });

  it('keeps no NFT the activities sent away, failed to move, or moved on another chain', async () => {
    const secondPage = createNftPage();
    mockSdk.getAccountNfts.mockReturnValueOnce(secondPage.promise);

    await onInit(makeInitData({ ton: { nfts: [makeNft('a')], hasMore: true } }));
    await flushAsyncWork();
    void onBeforeActivitiesPush(makeActivitiesPush('ton', [
      makeTransfer('1', 'd'),
      { ...makeTransfer('2', 'e', true), status: 'failed' } as ApiActivity,
    ]));
    void onBeforeActivitiesPush(makeActivitiesPush('solana', [makeTransfer('3', 'f', true)]));
    secondPage.resolve({ nfts: [makeNft('b')], hasMore: false });
    await flushAsyncWork();

    expect(getNftUpdates().at(-1)).toMatchObject({ isFullLoading: false, streamedAddresses: ['a', 'b'] });
  });

  it('pages the NFTs of a chain on from the cursor of the page before, where the backend keeps it', async () => {
    mockSdk.getAccountNfts.mockResolvedValueOnce({ nfts: [makeNft('b')], hasMore: false, cursor: 'changes' });

    await onInit(makeInitData({ ton: { nfts: [makeNft('a')], hasMore: true, cursor: 'second-page' } }));
    await flushAsyncWork();

    expect(mockSdk.getAccountNfts.mock.calls).toEqual([
      [{ accountId: ACCOUNT_ID, chain: 'ton', cursor: 'second-page' }],
    ]);
    expect(getNftUpdates().at(-1)).toMatchObject({ isFullLoading: false, streamedAddresses: ['a', 'b'] });
  });

  it('applies an NFT push once the NFT load of its chain ends, and holds no other push meanwhile', async () => {
    const secondPage = createNftPage();
    mockSdk.getAccountNfts.mockReturnValueOnce(secondPage.promise);

    await onInit(makeInitData({ ton: { nfts: [makeNft('a')], hasMore: true, cursor: 'second-page' } }));
    await flushAsyncWork();
    // The wallet gives `a` away and receives `c` while the second page is in flight
    const held = onNftsPush({ accountId: ACCOUNT_ID, chain: 'ton', nfts: [makeNft('c')], removedAddresses: ['a'] });
    await flushAsyncWork();

    // The balances and the activities that come after it are applied meanwhile
    expect(held).toBeUndefined();
    expect(getUpdateTypes()).not.toContain('nftSent');

    secondPage.resolve({ nfts: [makeNft('b')], hasMore: false });
    await flushAsyncWork();

    // The update that ends the load prunes every NFT the pages lack, so the push is applied after it
    expect(onUpdate.mock.calls.slice(-3).map(([update]) => update)).toEqual([
      expect.objectContaining({ type: 'updateNfts', isFullLoading: false, streamedAddresses: ['a', 'b'] }),
      { type: 'nftSent', accountId: ACCOUNT_ID, chain: 'ton', nftAddress: 'a', newOwnerAddress: '' },
      { type: 'nftChanged', accountId: ACCOUNT_ID, chain: 'ton', nft: makeNft('c') },
    ]);
  });

  it('loads the NFTs of a chain again from the first page after a load that failed', async () => {
    mockSdk.getAccountNfts
      .mockRejectedValueOnce(new Error('The NFT sync has no list of the wallet to continue'))
      .mockResolvedValueOnce({ nfts: [makeNft('b')], hasMore: false, cursor: 'changes' });

    await onInit(makeInitData({ ton: { nfts: [makeNft('a')], hasMore: true, cursor: 'second-page' } }));
    await flushAsyncWork();

    expect(mockSdk.getAccountNfts.mock.calls).toEqual([
      [{ accountId: ACCOUNT_ID, chain: 'ton', cursor: 'second-page' }],
      [{ accountId: ACCOUNT_ID, chain: 'ton', offset: 0, limit: 500 }],
    ]);
    expect(getNftUpdates().at(-1)).toMatchObject({ isFullLoading: false, streamedAddresses: ['b'] });
  });

  it('loads the NFTs of a chain anew at once when a push resets them, dropping what the old load held', async () => {
    const oldSecondPage = createNftPage();
    mockSdk.getAccountNfts
      .mockReturnValueOnce(oldSecondPage.promise)
      .mockResolvedValueOnce({ nfts: [makeNft('b')], hasMore: false, cursor: 'new-changes' });

    await onInit(makeInitData({ ton: { nfts: [makeNft('a')], hasMore: true, cursor: 'second-page' } }));
    await flushAsyncWork();
    // The push the paging load holds is older than the list the reset reads
    void onNftsPush({ accountId: ACCOUNT_ID, chain: 'ton', nfts: [makeNft('c')], removedAddresses: [] });
    void onNftsPush({ accountId: ACCOUNT_ID, chain: 'ton', isReset: true });
    await flushAsyncWork();

    expect(mockSdk.getAccountNfts.mock.calls.at(-1)).toEqual([
      { accountId: ACCOUNT_ID, chain: 'ton', offset: 0, limit: 500 },
    ]);
    expect(getNftUpdates().at(-1)).toMatchObject({ isFullLoading: false, streamedAddresses: ['b'] });

    // The old load ends after the new one, and neither its pages nor its push are applied
    const updateCount = onUpdate.mock.calls.length;
    oldSecondPage.resolve({ nfts: [makeNft('d')], hasMore: false });
    await flushAsyncWork();

    expect(onUpdate.mock.calls.length).toBe(updateCount);
  });

  it('loads the NFTs of a chain anew when a push says they changed beyond what one push names', async () => {
    await onInit(makeInitData({ ton: { nfts: [makeNft('a')], hasMore: false, cursor: 'changes' } }));
    await flushAsyncWork();
    mockSdk.getAccountNfts.mockResolvedValueOnce({ nfts: [makeNft('b')], hasMore: false, cursor: 'new-changes' });

    await onNftsPush({ accountId: ACCOUNT_ID, chain: 'ton', isReset: true });
    await flushAsyncWork();

    expect(mockSdk.getAccountNfts.mock.calls).toEqual([
      [{ accountId: ACCOUNT_ID, chain: 'ton', offset: 0, limit: 500 }],
    ]);
    expect(getNftUpdates().at(-1)).toMatchObject({ chain: 'ton', isFullLoading: false, streamedAddresses: ['b'] });
  });
});
