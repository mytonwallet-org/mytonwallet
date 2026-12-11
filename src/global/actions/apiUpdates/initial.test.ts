import './initial';

import type { ApiBaseCurrency, ApiNft } from '../../../api/types';
import type { ApiUpdate } from '../../../api/types/updates';
import type { GlobalState } from '../../types';
import { AppState } from '../../types';

import { MW_CARDS_COLLECTION, TELEGRAM_GIFTS_SUPER_COLLECTION } from '../../../config';
import { callApi, callApiWithThrow } from '../../../api';
import { persistCache } from '../../cache';
import { getUpdateStartedAt, setUpdateStartedAt } from '../../helpers/updatingStatus';
import { addActionHandler, getGlobal, setGlobal } from '../../index';
import { applyOutgoingNftFromActivity } from '../../reducers';

jest.mock('../../../api', () => ({ callApi: jest.fn(), callApiWithThrow: jest.fn() }));
jest.mock('../../cache', () => ({ persistCache: jest.fn(() => true) }));

jest.mock('../../index', () => ({
  addActionHandler: jest.fn(),
  getGlobal: jest.fn(),
  setGlobal: jest.fn(),
}));

type ApiUpdateHandler = (
  global: GlobalState,
  actions: AnyLiteral,
  update: ApiUpdate,
) => void;

function getApiUpdateHandler() {
  const call = (addActionHandler as jest.Mock).mock.calls.find(([name]) => name === 'apiUpdate');
  return call![1] as ApiUpdateHandler;
}

function makeGlobal(currentAccountId: string): GlobalState {
  const account = { title: 'Test', type: 'mnemonic', byChain: {} };
  const accountIds = ['0-ton-mainnet', '0-ton-testnet'];
  return {
    currentAccountId,
    accounts: { byId: Object.fromEntries(accountIds.map((id) => [id, account])) },
    byAccountId: Object.fromEntries(accountIds.map((id) => [id, {}])),
    settings: {
      byAccountId: Object.fromEntries(accountIds.map((id) => [id, {}])),
      orderedAccountIds: accountIds,
    },
    pushNotifications: { enabledAccounts: [] },
    auth: {},
  } as unknown as GlobalState;
}

describe('updateAccount api update', () => {
  beforeEach(() => {
    (setGlobal as jest.Mock).mockClear();
  });

  it('applies account-level type changes to global account state', () => {
    const global = makeGlobal('0-ton-mainnet');

    getApiUpdateHandler()(global, {}, {
      type: 'updateAccount',
      accountId: '0-ton-mainnet',
      accountType: 'view',
    });

    const [updatedGlobal] = (setGlobal as jest.Mock).mock.calls.at(-1)!;
    expect((updatedGlobal as GlobalState).accounts!.byId['0-ton-mainnet'].type).toBe('view');
    expect((updatedGlobal as GlobalState).accounts!.byId['0-ton-testnet'].type).toBe('mnemonic');
  });
});

describe('updateNfts api update', () => {
  const ACCOUNT_ID = '0-ton-mainnet';
  const NFT_ADDRESS = 'EQAglL_g6q2AhMK_BT9jN1F-8jBlv2pOI30vRkPluU9kcXgV';

  function makeNft(partial: Partial<ApiNft> = {}): ApiNft {
    return {
      chain: 'ton',
      interface: 'default',
      index: 0,
      address: NFT_ADDRESS,
      isOnSale: false,
      metadata: {},
      ...partial,
    };
  }

  function dispatchUpdateNfts(global: GlobalState, nfts: ApiNft[], isFullLoading?: boolean) {
    getApiUpdateHandler()(global, { checkCardNftOwnership: jest.fn() }, {
      type: 'updateNfts', accountId: ACCOUNT_ID, chain: 'ton', nfts, isFullLoading,
    });
    const [updatedGlobal] = (setGlobal as jest.Mock).mock.calls.at(-1)!;
    return (updatedGlobal as GlobalState).byAccountId[ACCOUNT_ID].nfts!.byAddress![NFT_ADDRESS];
  }

  beforeEach(() => {
    (setGlobal as jest.Mock).mockClear();
    jest.mocked(callApi).mockClear();
    jest.mocked(callApiWithThrow).mockReset().mockResolvedValue(undefined);
    jest.mocked(persistCache).mockClear();
    jest.mocked(persistCache).mockReturnValue(true);
    jest.mocked(setGlobal).mockImplementation((global) => {
      jest.mocked(getGlobal).mockReturnValue(global);
    });
  });

  it('confirms full NFT coverage only after a successful stream, including an empty stream', () => {
    let global = makeGlobal(ACCOUNT_ID);
    const actions = { checkCardNftOwnership: jest.fn() };
    const updates: Array<Pick<Extract<ApiUpdate, { type: 'updateNfts' }>, 'isFullLoading' | 'streamedAddresses'>> = [
      { isFullLoading: true },
      { isFullLoading: false },
      { isFullLoading: false, streamedAddresses: [] },
      { isFullLoading: true },
    ];
    const expectedCompleteness = [false, false, true, false];
    updates.forEach((update, index) => {
      getApiUpdateHandler()(global, actions, {
        type: 'updateNfts', accountId: ACCOUNT_ID, chain: 'ton', nfts: [], ...update,
      });
      global = (setGlobal as jest.Mock).mock.calls.at(-1)![0] as GlobalState;
      expect(global.byAccountId[ACCOUNT_ID].nfts?.isFullLoadCompleteByChain?.ton).toBe(expectedCompleteness[index]);
    });
  });

  it('drops a stale unverified flag when the collection has become trusted', () => {
    const global = makeGlobal(ACCOUNT_ID);
    global.byAccountId[ACCOUNT_ID].nfts = {
      byAddress: { [NFT_ADDRESS]: makeNft({ isUnverified: true }) },
      orderedAddresses: [NFT_ADDRESS],
    };

    expect(dispatchUpdateNfts(global, [makeNft()], true).isUnverified).toBeUndefined();
  });

  it('keeps the unverified flag while the incoming batch still reports it', () => {
    const global = makeGlobal(ACCOUNT_ID);
    global.byAccountId[ACCOUNT_ID].nfts = {
      byAddress: { [NFT_ADDRESS]: makeNft({ isUnverified: true }) },
      orderedAddresses: [NFT_ADDRESS],
    };

    expect(dispatchUpdateNfts(global, [makeNft({ isUnverified: true })], true).isUnverified).toBe(true);
  });

  it('keeps the stored NFT data that the batch has no fresher version of', () => {
    const global = makeGlobal(ACCOUNT_ID);
    global.byAccountId[ACCOUNT_ID].nfts = {
      byAddress: { [NFT_ADDRESS]: makeNft({ isOnSale: true, name: 'From socket' }) },
      orderedAddresses: [NFT_ADDRESS],
    };

    const nft = dispatchUpdateNfts(global, [makeNft({ isOnSale: false, name: 'From batch' })], true);

    expect(nft).toMatchObject({ isOnSale: true, name: 'From socket' });
  });

  it('replaces fields from the final snapshot batch while keeping positions and other chains', () => {
    const global = makeGlobal(ACCOUNT_ID);
    const secondNft = makeNft({ address: 'second-nft' });
    const removedNft = makeNft({ address: 'removed-nft' });
    const otherChainNft = makeNft({ address: 'other-chain-nft', chain: 'tron' });
    global.byAccountId[ACCOUNT_ID].nfts = {
      byAddress: {
        [NFT_ADDRESS]: makeNft({ name: 'Old metadata', isHidden: true }),
        [secondNft.address]: secondNft,
        [removedNft.address]: removedNft,
        [otherChainNft.address]: otherChainNft,
      },
      orderedAddresses: [otherChainNft.address, secondNft.address, NFT_ADDRESS, removedNft.address],
    };
    const freshNft = makeNft({
      name: 'Fresh metadata', isOnSale: true, metadata: { attributes: [{ trait_type: 'State', value: 'Fresh' }] },
    });

    getApiUpdateHandler()(global, { checkCardNftOwnership: jest.fn() }, {
      type: 'updateNfts', accountId: ACCOUNT_ID, chain: 'ton', nfts: [freshNft, secondNft],
      isFullLoading: false, streamedAddresses: [NFT_ADDRESS, secondNft.address],
    });

    const [updatedGlobal] = (setGlobal as jest.Mock).mock.calls.at(-1)!;
    const { nfts } = (updatedGlobal as GlobalState).byAccountId[ACCOUNT_ID];
    expect(nfts?.byAddress).toEqual({
      [NFT_ADDRESS]: freshNft, [secondNft.address]: secondNft, [otherChainNft.address]: otherChainNft,
    });
    expect(nfts?.orderedAddresses).toEqual([otherChainNft.address, secondNft.address, NFT_ADDRESS]);
    expect(nfts?.isFullLoadCompleteByChain?.ton).toBe(true);
    expect(nfts?.isFullLoadingByChain?.ton).toBe(false);
  });

  it('replaces a stored NFT without metadata with the batch version', () => {
    const global = makeGlobal(ACCOUNT_ID);
    global.byAccountId[ACCOUNT_ID].nfts = {
      byAddress: { [NFT_ADDRESS]: makeNft({ isMetadataMissing: true }) },
      orderedAddresses: [NFT_ADDRESS],
    };

    const nft = dispatchUpdateNfts(global, [makeNft({ name: 'From batch' })], true);

    expect(nft).toMatchObject({ name: 'From batch' });
    expect(nft.isMetadataMissing).toBeUndefined();
  });

  it('restores an NFT put up for sale after its listing activity has removed it', () => {
    getApiUpdateHandler()(makeGlobal(ACCOUNT_ID), {}, {
      type: 'nftPutUpForSale', accountId: ACCOUNT_ID, nftAddress: NFT_ADDRESS, nft: makeNft({ isOnSale: true }),
    });
    const [updatedGlobal] = (setGlobal as jest.Mock).mock.calls.at(-1)!;
    const { nfts } = (updatedGlobal as GlobalState).byAccountId[ACCOUNT_ID];

    expect(nfts?.byAddress?.[NFT_ADDRESS]?.isOnSale).toBe(true);
    expect(nfts?.orderedAddresses).toEqual([NFT_ADDRESS]);
  });

  it('replaces a changed NFT and keeps its position', () => {
    const global = makeGlobal(ACCOUNT_ID);
    const otherNft = makeNft({ address: 'other-nft' });
    const oldNft = makeNft({
      name: 'Old metadata', isHidden: true, collectionAddress: MW_CARDS_COLLECTION,
      metadata: { mtwCardType: 'standard' },
    });
    global.settings.byAccountId[ACCOUNT_ID].cardBackgroundNft = oldNft;
    global.byAccountId[ACCOUNT_ID].nfts = {
      byAddress: {
        [otherNft.address]: otherNft,
        [NFT_ADDRESS]: oldNft,
      },
      orderedAddresses: [otherNft.address, NFT_ADDRESS],
    };
    const nft = makeNft({
      name: 'Fresh metadata', isOnSale: true, collectionAddress: MW_CARDS_COLLECTION,
      metadata: { mtwCardType: 'silver' },
    });

    getApiUpdateHandler()(global, {}, {
      type: 'nftChanged', accountId: ACCOUNT_ID, chain: 'ton', nft,
    });
    const [updatedGlobal] = (setGlobal as jest.Mock).mock.calls.at(-1)!;
    const { nfts } = (updatedGlobal as GlobalState).byAccountId[ACCOUNT_ID];

    expect(nfts?.byAddress?.[NFT_ADDRESS]).toEqual(nft);
    expect(nfts?.byAddress?.[otherNft.address]).toBe(otherNft);
    expect(nfts?.orderedAddresses).toBe(global.byAccountId[ACCOUNT_ID].nfts.orderedAddresses);
    expect((updatedGlobal as GlobalState).settings.byAccountId[ACCOUNT_ID].cardBackgroundNft).toBe(nft);
  });

  it('restores a listed NFT removed by its outgoing activity', () => {
    const global = makeGlobal(ACCOUNT_ID);
    const nft = makeNft();
    global.byAccountId[ACCOUNT_ID].nfts = {
      byAddress: { [NFT_ADDRESS]: nft },
      orderedAddresses: [NFT_ADDRESS],
    };
    const afterActivity = applyOutgoingNftFromActivity(global, ACCOUNT_ID, nft);
    expect(afterActivity.byAccountId[ACCOUNT_ID].nfts?.byAddress?.[NFT_ADDRESS]).toBeUndefined();
    const listedNft = makeNft({ isOnSale: true, name: 'Listed NFT' });

    getApiUpdateHandler()(afterActivity, {}, {
      type: 'nftChanged', accountId: ACCOUNT_ID, chain: 'ton', nft: listedNft,
    });
    const [updatedGlobal] = (setGlobal as jest.Mock).mock.calls.at(-1)!;
    const { nfts } = (updatedGlobal as GlobalState).byAccountId[ACCOUNT_ID];

    expect(nfts?.byAddress?.[NFT_ADDRESS]).toEqual(listedNft);
    expect(nfts?.orderedAddresses).toEqual([NFT_ADDRESS]);
  });

  it.each(['updateNfts', 'nftReceived', 'nftChanged'] as const)(
    'adds the Telegram Gifts tab when the first gift arrives through %s',
    (type) => {
      const nft = makeNft({ isTelegramGift: true });
      const actions = { addCollectionTab: jest.fn(), checkCardNftOwnership: jest.fn() };
      const update: ApiUpdate = type === 'updateNfts'
        ? { type, accountId: ACCOUNT_ID, chain: 'ton', nfts: [nft], isFullLoading: true }
        : type === 'nftReceived'
          ? { type, accountId: ACCOUNT_ID, nftAddress: nft.address, nft }
          : { type, accountId: ACCOUNT_ID, chain: 'ton', nft };

      getApiUpdateHandler()(makeGlobal(ACCOUNT_ID), actions, update);

      expect(actions.addCollectionTab).toHaveBeenCalledTimes(1);
      expect(actions.addCollectionTab).toHaveBeenCalledWith({
        collection: { address: TELEGRAM_GIFTS_SUPER_COLLECTION, chain: 'ton' }, isAuto: true,
      });
    },
  );
});

describe('updateAccountDomainData api update', () => {
  const ACCOUNT_ID = '0-ton-mainnet';
  const OTHER_NFT = 'EQAglL_g6q2AhMK_BT9jN1F-8jBlv2pOI30vRkPluU9kcXgV';
  const STORED_DOMAIN = 'EQBDMXqg2YcGmMnn5_bXG63y-hh_YNV0dx-ylx-vL3v_WZt4';
  const NEW_DOMAIN = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';

  function makeNft(address: string, partial: Partial<ApiNft> = {}): ApiNft {
    return {
      chain: 'ton',
      interface: 'default',
      index: 0,
      address,
      isOnSale: false,
      metadata: {},
      ...partial,
    };
  }

  function makeGlobalWithNfts() {
    const global = makeGlobal(ACCOUNT_ID);
    global.byAccountId[ACCOUNT_ID].nfts = {
      byAddress: {
        [OTHER_NFT]: makeNft(OTHER_NFT, { name: 'Gift' }),
        [STORED_DOMAIN]: makeNft(STORED_DOMAIN, { name: 'stored.ton', isUnverified: true }),
      },
      orderedAddresses: [OTHER_NFT, STORED_DOMAIN],
    };
    return global;
  }

  function dispatchDomainData(global: GlobalState, nfts: ApiNft[]) {
    getApiUpdateHandler()(global, {}, {
      type: 'updateAccountDomainData',
      accountId: ACCOUNT_ID,
      expirationByAddress: { [STORED_DOMAIN]: 1_800_000_000_000 },
      linkedAddressByAddress: { [STORED_DOMAIN]: 'UQDYzZmfsrGzhObKJUw4gzdeIxEai3jAFbiGKGwxvxHinf4K' },
      nfts: Object.fromEntries(nfts.map((nft) => [nft.address, nft])),
    });
    const [updatedGlobal] = (setGlobal as jest.Mock).mock.calls.at(-1)!;
    return (updatedGlobal as GlobalState).byAccountId[ACCOUNT_ID].nfts!;
  }

  beforeEach(() => {
    (setGlobal as jest.Mock).mockClear();
  });

  it('replaces a refreshed domain as a whole and keeps the other NFTs in place', () => {
    const nfts = dispatchDomainData(makeGlobalWithNfts(), [makeNft(STORED_DOMAIN, { name: 'stored.ton' })]);

    expect(nfts.byAddress![STORED_DOMAIN].isUnverified).toBeUndefined();
    expect(nfts.byAddress![OTHER_NFT].name).toBe('Gift');
    expect(nfts.orderedAddresses).toEqual([OTHER_NFT, STORED_DOMAIN]);
  });

  it('appends a new domain after the stored NFTs', () => {
    const nfts = dispatchDomainData(makeGlobalWithNfts(), [
      makeNft(NEW_DOMAIN, { name: 'new.ton' }),
      makeNft(STORED_DOMAIN, { name: 'stored.ton' }),
    ]);

    expect(nfts.byAddress![NEW_DOMAIN].name).toBe('new.ton');
    expect(nfts.orderedAddresses).toEqual([OTHER_NFT, STORED_DOMAIN, NEW_DOMAIN]);
  });

  it('keeps the expirations and linked addresses that come with the domains', () => {
    const nfts = dispatchDomainData(makeGlobalWithNfts(), [
      makeNft(STORED_DOMAIN, { name: 'stored.ton' }),
      makeNft(NEW_DOMAIN, { name: 'new.ton' }),
    ]);

    expect(nfts.dnsExpiration).toEqual({ [STORED_DOMAIN]: 1_800_000_000_000 });
    expect(nfts.linkedAddressByAddress).toEqual({
      [STORED_DOMAIN]: 'UQDYzZmfsrGzhObKJUw4gzdeIxEai3jAFbiGKGwxvxHinf4K',
    });
  });
});

describe('removeAccounts api update', () => {
  beforeEach(() => {
    (setGlobal as jest.Mock).mockClear();
  });

  function dispatchRemoveAccounts(global: GlobalState, accountIds: string[]) {
    const actions = { switchAccount: jest.fn() };
    getApiUpdateHandler()(global, actions, { type: 'removeAccounts', accountIds });
    const [updatedGlobal] = (setGlobal as jest.Mock).mock.calls.at(-1)!;
    return { actions, updatedGlobal: updatedGlobal as GlobalState };
  }

  it('re-selects a surviving account when the removed one was current', () => {
    const { actions, updatedGlobal } = dispatchRemoveAccounts(makeGlobal('0-ton-testnet'), ['0-ton-testnet']);

    expect(updatedGlobal.byAccountId).not.toHaveProperty('0-ton-testnet');
    expect(actions.switchAccount).toHaveBeenCalledWith({ accountId: '0-ton-mainnet', newNetwork: 'mainnet' });
  });

  it('skips a stale ordered id that no longer has an account when picking the survivor', () => {
    const global = makeGlobal('0-ton-testnet');
    // `orderedAccountIds` retains a ghost id from an account removed in an earlier session (never cleaned there).
    global.settings.orderedAccountIds = ['9-ton-mainnet', '0-ton-mainnet', '0-ton-testnet'];

    const { actions } = dispatchRemoveAccounts(global, ['0-ton-testnet']);

    expect(actions.switchAccount).toHaveBeenCalledWith({ accountId: '0-ton-mainnet', newNetwork: 'mainnet' });
  });

  it('does not switch when the current account survives', () => {
    const { actions, updatedGlobal } = dispatchRemoveAccounts(makeGlobal('0-ton-mainnet'), ['0-ton-testnet']);

    expect(updatedGlobal.currentAccountId).toBe('0-ton-mainnet');
    expect(actions.switchAccount).not.toHaveBeenCalled();
  });

  it('leaves no account selected after a full wipe', () => {
    const { actions, updatedGlobal } = dispatchRemoveAccounts(
      makeGlobal('0-ton-testnet'),
      ['0-ton-mainnet', '0-ton-testnet'],
    );

    expect(updatedGlobal.currentAccountId).toBeUndefined();
    expect(actions.switchAccount).not.toHaveBeenCalled();
  });
});

describe('migrateLegacyCoreApplication api update', () => {
  beforeEach(() => {
    (setGlobal as jest.Mock).mockClear();
    jest.mocked(callApi).mockClear();
    jest.mocked(callApiWithThrow).mockReset().mockResolvedValue(undefined);
    jest.mocked(persistCache).mockClear();
    jest.mocked(persistCache).mockReturnValue(true);
    jest.mocked(setGlobal).mockImplementation((global) => {
      jest.mocked(getGlobal).mockReturnValue(global);
    });
  });

  function makeEmptyGlobal(): GlobalState {
    return {
      auth: {}, appState: AppState.Auth,
      accounts: { byId: {} },
      byAccountId: {},
      settings: { byAccountId: {}, isTestnet: false },
      pushNotifications: { enabledAccounts: [] },
    } as unknown as GlobalState;
  }

  const update = {
    type: 'migrateLegacyCoreApplication',
    accounts: [
      { accountId: '0-ton-testnet', address: 'kQtest' },
    ],
    currentAccountId: '0-ton-testnet',
  } as ApiUpdate;

  async function dispatch(global: GlobalState, event: ApiUpdate = update) {
    const actions = {
      afterSignIn: jest.fn(),
      showError: jest.fn(),
      switchAccount: jest.fn(),
    };
    getApiUpdateHandler()(global, actions, event);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const updatedGlobal = (setGlobal as jest.Mock).mock.calls.at(-1)?.[0] as GlobalState | undefined;
    return { actions, updatedGlobal: updatedGlobal ?? global };
  }

  it('creates only the original network wallet', async () => {
    const { actions, updatedGlobal } = await dispatch(makeEmptyGlobal());

    expect(Object.keys(updatedGlobal.accounts!.byId)).toEqual(['0-ton-testnet']);
    expect(updatedGlobal.accounts?.byId['0-ton-testnet']).toMatchObject({
      type: 'mnemonic', byChain: { ton: { address: 'kQtest' } },
    });
    expect(callApiWithThrow).not.toHaveBeenCalled();
    expect(actions.afterSignIn).not.toHaveBeenCalled();
    getApiUpdateHandler()(updatedGlobal, actions, { type: 'legacyCoreMigrationReady', accountId: '0-ton-testnet' });
    expect(actions.afterSignIn).toHaveBeenCalled();
    expect(updatedGlobal.isLegacyCoreMigrationCompleted).toBe(true);
    expect(callApi).not.toHaveBeenCalled();
  });

  it('does not resurrect a deleted wallet or override later preferences after durable UI completion', async () => {
    const first = (await dispatch(makeEmptyGlobal())).updatedGlobal;
    delete first.accounts!.byId['0-ton-testnet'];
    first.accounts!.byId['2-ton-mainnet'] = {
      title: 'Later wallet', type: 'mnemonic', byChain: { ton: { address: 'EQlater' } },
    };
    first.currentAccountId = '2-ton-mainnet';
    (setGlobal as jest.Mock).mockClear();

    const { actions, updatedGlobal } = await dispatch(first);

    expect(Object.keys(updatedGlobal.accounts!.byId)).toEqual([
      '2-ton-mainnet',
    ]);
    expect(actions.showError).not.toHaveBeenCalled();
    expect(actions.switchAccount).not.toHaveBeenCalled();
    expect(actions.afterSignIn).not.toHaveBeenCalled();
    expect(callApi).not.toHaveBeenCalled();
  });

  it('keeps an existing UI account name and preferences when completing the handoff', async () => {
    const global = makeEmptyGlobal();
    const account = { title: 'My testnet savings', type: 'mnemonic' as const, byChain: { ton: { address: 'kQtest' } } };
    global.accounts!.byId['0-ton-testnet'] = account;
    global.currentAccountId = '0-ton-testnet';
    global.settings.byAccountId['0-ton-testnet'] = { pinnedItemIds: ['custom-token'] };
    const { actions, updatedGlobal } = await dispatch(global);
    expect(updatedGlobal.accounts!.byId['0-ton-testnet']).toEqual(account);
    expect(updatedGlobal.settings.byAccountId['0-ton-testnet']?.pinnedItemIds).toEqual(['custom-token']);
    expect(actions.switchAccount).not.toHaveBeenCalled();
    expect(updatedGlobal.isLegacyCoreMigrationCompleted).toBe(true);
  });

  it('repairs a missing original wallet while keeping the selected existing wallet', async () => {
    const global = makeEmptyGlobal();
    const current = { title: 'Selected wallet', type: 'mnemonic' as const, byChain: { ton: { address: 'EQother' } } };
    global.accounts!.byId['2-ton-mainnet'] = current;
    global.currentAccountId = '2-ton-mainnet';
    global.settings.byAccountId['2-ton-mainnet'] = { pinnedItemIds: ['custom-token'] };

    const { actions, updatedGlobal } = await dispatch(global, {
      type: 'migrateLegacyCoreApplication', currentAccountId: '0-ton-testnet',
      accounts: [
        { accountId: '0-ton-testnet', address: 'kQtest' },
        { accountId: '2-ton-mainnet', address: 'EQother' },
      ],
    });

    expect(updatedGlobal.accounts!.byId['0-ton-testnet']).toBeDefined();
    expect(updatedGlobal.accounts!.byId['2-ton-mainnet']).toEqual(current);
    expect(updatedGlobal.currentAccountId).toBe('2-ton-mainnet');
    expect(updatedGlobal.settings.isTestnet).toBe(false);
    expect(updatedGlobal.settings.byAccountId['2-ton-mainnet']?.pinnedItemIds).toEqual(['custom-token']);
    expect(actions.switchAccount).not.toHaveBeenCalled();
    expect(actions.afterSignIn).not.toHaveBeenCalled();
    expect(persistCache).toHaveBeenCalled();
    expect(callApi).not.toHaveBeenCalled();
  });

  it('activates the original wallet when the cached selection points at a missing account', async () => {
    const global = makeEmptyGlobal();
    global.accounts!.byId['0-ton-testnet'] = {
      title: 'Recovered wallet', type: 'mnemonic', byChain: { ton: { address: 'kQtest' } },
    };
    global.currentAccountId = '9-ton-mainnet';

    const { actions, updatedGlobal } = await dispatch(global);

    expect(callApiWithThrow).not.toHaveBeenCalled();
    expect(actions.afterSignIn).not.toHaveBeenCalled();
    getApiUpdateHandler()(updatedGlobal, actions, { type: 'legacyCoreMigrationReady', accountId: '0-ton-testnet' });
    expect(actions.afterSignIn).toHaveBeenCalled();
  });

  it('does not replace a conflicting UI account', async () => {
    const global = makeEmptyGlobal();
    global.accounts!.byId['0-ton-testnet'] = {
      title: 'Different wallet', type: 'mnemonic', byChain: { ton: { address: 'EQdifferent' } },
    };

    const { actions } = await dispatch(global);

    expect(setGlobal).not.toHaveBeenCalled();
    expect(actions.showError).toHaveBeenCalled();
    expect(actions.switchAccount).not.toHaveBeenCalled();
  });

  it('does not acknowledge the API migration until the repaired UI cache is durable', async () => {
    jest.mocked(persistCache).mockReturnValue(false);

    const { updatedGlobal } = await dispatch(makeEmptyGlobal());

    expect(callApi).not.toHaveBeenCalled();
    expect(updatedGlobal.isLegacyCoreMigrationCompleted).toBeUndefined();
  });

  it('leaves SDK confirmation to the initialization barrier after persisting UI completion', async () => {
    const { updatedGlobal } = await dispatch(makeEmptyGlobal());

    expect(persistCache).toHaveBeenCalled();
    expect(updatedGlobal.isLegacyCoreMigrationCompleted).toBe(true);
    expect(callApi).not.toHaveBeenCalled();
  });

  it('rolls back the in-memory marker when UI cache persistence throws', async () => {
    jest.mocked(persistCache).mockImplementationOnce(() => {
      throw new Error('quota exceeded');
    });

    const { actions, updatedGlobal } = await dispatch(makeEmptyGlobal());

    expect(updatedGlobal.isLegacyCoreMigrationCompleted).toBeUndefined();
    expect(callApi).not.toHaveBeenCalled();
    expect(actions.showError).toHaveBeenCalledWith({ error: 'Migration error' });
  });

  it.each(['removed', 'authChanged'])('ignores a late restore signal when the handoff was %s', async (change) => {
    const { actions, updatedGlobal } = await dispatch(makeEmptyGlobal());
    const later = change === 'removed' ? makeEmptyGlobal() : { ...updatedGlobal, auth: { ...updatedGlobal.auth } };
    getApiUpdateHandler()(later, actions, { type: 'legacyCoreMigrationReady', accountId: '0-ton-testnet' });
    expect(actions.afterSignIn).not.toHaveBeenCalled();
  });

  it('normalizes the network even when the account ID was already selected', async () => {
    const global = makeEmptyGlobal();
    global.currentAccountId = '0-ton-testnet';
    global.accounts!.byId['0-ton-testnet'] = {
      title: 'Testnet', type: 'mnemonic', byChain: { ton: { address: 'kQtest' } },
    };
    const { updatedGlobal } = await dispatch(global);
    expect(updatedGlobal.settings.isTestnet).toBe(true);
    expect(callApiWithThrow).not.toHaveBeenCalled();
    expect(persistCache).toHaveBeenCalled();
  });
});

describe('updateConfig api update', () => {
  beforeEach(() => {
    (setGlobal as jest.Mock).mockClear();
  });

  function makeGlobalWithRestrictions(allowedOnOffRampCurrencies?: ApiBaseCurrency[]): GlobalState {
    return {
      restrictions: { allowedOnOffRampCurrencies },
      settings: { byAccountId: {} },
    } as unknown as GlobalState;
  }

  function dispatchUpdateConfig(global: GlobalState, allowed?: string[]) {
    getApiUpdateHandler()(global, {}, {
      type: 'updateConfig',
      isLimited: false,
      isCopyStorageEnabled: false,
      isAppUpdateRequired: false,
      seasonalTheme: undefined,
      allowedOnOffRampCurrencies: allowed,
    } as ApiUpdate);
    const [updatedGlobal] = (setGlobal as jest.Mock).mock.calls.at(-1)!;
    return updatedGlobal as GlobalState;
  }

  it('closes an open Futures screen and trade when the next config omits the feature', () => {
    const global = {
      ...makeGlobalWithRestrictions(), isFuturesEnabled: true, isFuturesOpen: true,
      perps: { navigation: { screen: 'position' }, trade: { step: 'review' }, openedActivity: 'fill' },
    } as unknown as GlobalState;
    const updated = dispatchUpdateConfig(global);
    expect(updated.isFuturesEnabled).toBeFalsy();
    expect(updated.isFuturesOpen).toBeFalsy();
    expect(updated.perps).toMatchObject({
      navigation: { screen: 'home' }, trade: undefined, openedActivity: undefined,
    });
  });

  it.each([false, undefined])('stores the Agent support flag and clears a cached true with %s', (isEnabled) => {
    const update = {
      type: 'updateConfig' as const,
      isLimited: false,
      isCopyStorageEnabled: false,
      isAppUpdateRequired: false,
      seasonalTheme: undefined,
    };
    getApiUpdateHandler()(makeGlobalWithRestrictions(), {}, { ...update, isAgentSupportEnabled: true });
    const enabledGlobal = (setGlobal as jest.Mock).mock.calls.at(-1)![0] as GlobalState;
    expect(enabledGlobal.restrictions.isAgentSupportEnabled).toBe(true);

    getApiUpdateHandler()(enabledGlobal, {}, {
      ...update,
      ...(isEnabled === false ? { isAgentSupportEnabled: false } : {}),
    });
    const updatedGlobal = (setGlobal as jest.Mock).mock.calls.at(-1)![0] as GlobalState;
    expect(updatedGlobal.restrictions.isAgentSupportEnabled).toBe(isEnabled);
  });

  it.each([
    ['what the config says', undefined, true],
    ['what the developer chose, whatever the config says', false, false],
  ])('tells the SDK to use the transport by %s', (_label, developerChoice, expected) => {
    (callApi as jest.Mock).mockClear();
    const global = {
      ...makeGlobalWithRestrictions(),
      settings: { byAccountId: {}, developerSettingsOverrides: { isTransportEnabled: developerChoice } },
    } as unknown as GlobalState;

    getApiUpdateHandler()(global, {}, {
      type: 'updateConfig',
      isLimited: false,
      isCopyStorageEnabled: false,
      isAppUpdateRequired: false,
      seasonalTheme: undefined,
      isTransportEnabled: true,
    });

    expect(callApi).toHaveBeenCalledWith('setIsTransportEnabled', expected);
  });

  it('stores a config that does not turn the transport on as off, over the on it stored before', () => {
    (callApi as jest.Mock).mockClear();
    const global = { ...makeGlobalWithRestrictions(), byAccountId: {}, isTransportEnabled: true };

    const updated = dispatchUpdateConfig(global);

    expect(updated.isTransportEnabled).toBe(false);
    expect(callApi).toHaveBeenCalledWith('setIsTransportEnabled', false);
  });

  it('normalizes the allowed ramp currencies into upper-case known codes', () => {
    const updatedGlobal = dispatchUpdateConfig(makeGlobalWithRestrictions(undefined), ['usd', 'rub', 'xyz']);

    expect(updatedGlobal.restrictions.allowedOnOffRampCurrencies).toEqual(['USD', 'RUB']);
  });

  it('keeps the previous array reference when the list is unchanged', () => {
    const previous: ApiBaseCurrency[] = ['USD', 'RUB'];
    const updatedGlobal = dispatchUpdateConfig(makeGlobalWithRestrictions(previous), ['usd', 'rub']);

    expect(updatedGlobal.restrictions.allowedOnOffRampCurrencies).toBe(previous);
  });

  it('clears the field when the backend omits it', () => {
    const updatedGlobal = dispatchUpdateConfig(makeGlobalWithRestrictions(['USD']), undefined);

    expect(updatedGlobal.restrictions.allowedOnOffRampCurrencies).toBeUndefined();
  });

  it('treats a malformed payload as an absent field', () => {
    const updatedGlobal = dispatchUpdateConfig(makeGlobalWithRestrictions(['USD']), 'rub' as unknown as string[]);

    expect(updatedGlobal.restrictions.allowedOnOffRampCurrencies).toBeUndefined();
  });

  it('clears a stale isNftBuyingDisabled persisted by an older build', () => {
    const global = {
      restrictions: { isNftBuyingDisabled: true },
      settings: { byAccountId: {} },
    } as unknown as GlobalState;

    const updatedGlobal = dispatchUpdateConfig(global, undefined);

    expect(updatedGlobal.restrictions.isNftBuyingDisabled).toBe(false);
  });
});

describe('updateAccount api update', () => {
  const ACCOUNT_ID = '0-ton-mainnet';

  it('stores the TON wallet version on an existing chain', () => {
    const global = makeGlobal(ACCOUNT_ID);
    global.accounts!.byId[ACCOUNT_ID] = { ...global.accounts!.byId[ACCOUNT_ID], byChain: { ton: { address: 'UQ1' } } };
    (setGlobal as jest.Mock).mockClear();

    getApiUpdateHandler()(global, {}, { type: 'updateAccount', accountId: ACCOUNT_ID, chain: 'ton', version: 'W5' });

    const [updatedGlobal] = (setGlobal as jest.Mock).mock.calls.at(-1)!;
    expect((updatedGlobal as GlobalState).accounts!.byId[ACCOUNT_ID].byChain.ton)
      .toEqual({ address: 'UQ1', version: 'W5' });
  });

  it('stores the TON wallet version on a chain added to the account', () => {
    const global = makeGlobal(ACCOUNT_ID);
    global.accounts!.byId[ACCOUNT_ID] = { ...global.accounts!.byId[ACCOUNT_ID], byChain: {} };
    (setGlobal as jest.Mock).mockClear();

    getApiUpdateHandler()(global, {}, {
      type: 'updateAccount', accountId: ACCOUNT_ID, chain: 'ton', address: 'UQ1', version: 'W5',
    });

    const [updatedGlobal] = (setGlobal as jest.Mock).mock.calls.at(-1)!;
    expect((updatedGlobal as GlobalState).accounts!.byId[ACCOUNT_ID].byChain.ton)
      .toEqual({ address: 'UQ1', version: 'W5' });
  });
});

describe('updatingStatus api update', () => {
  const ACCOUNT_ID = '0-ton-mainnet';

  beforeEach(() => {
    (setGlobal as jest.Mock).mockClear();
  });

  function dispatchStatus(
    global: GlobalState, kind: 'balance' | 'activities', isUpdating: boolean, accountId = ACCOUNT_ID,
  ) {
    getApiUpdateHandler()(global, {}, { type: 'updatingStatus', kind, accountId, isUpdating });
  }

  it('leaves the global state as it is while a ready account updates', () => {
    const global = makeGlobal(ACCOUNT_ID);
    global.byAccountId[ACCOUNT_ID] = { isAppReady: true };

    [true, false, true, false].forEach((isUpdating) => {
      dispatchStatus(global, 'balance', isUpdating);
      dispatchStatus(global, 'activities', isUpdating);
    });

    expect(setGlobal).not.toHaveBeenCalled();
  });

  it('marks the app ready once the first balance update ends', () => {
    const global = makeGlobal(ACCOUNT_ID);

    dispatchStatus(global, 'balance', true);
    dispatchStatus(global, 'balance', false);

    expect(setGlobal).toHaveBeenCalledTimes(1);
    expect((setGlobal as jest.Mock).mock.calls[0][0].byAccountId[ACCOUNT_ID].isAppReady).toBe(true);
  });

  it('starts afresh an account added with the id of a removed one that reported a late update', () => {
    const accountId = '1-ton-mainnet';
    const now = jest.spyOn(Date, 'now');
    const global = makeGlobal(ACCOUNT_ID);

    // The SDK reports the start of an update after the account has been removed
    now.mockReturnValue(1_000);
    dispatchStatus(global, 'balance', true, accountId);

    global.accounts!.byId[accountId] = global.accounts!.byId[ACCOUNT_ID];
    now.mockReturnValue(5_000);
    dispatchStatus(global, 'balance', true, accountId);

    expect(getUpdateStartedAt(accountId, 'balance')).toBe(5_000);

    now.mockRestore();
    setUpdateStartedAt(accountId, 'balance', undefined);
  });
});
