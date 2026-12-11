import type { BackendTransportPushEventMap } from '../../transport/types';
import type {
  ApiAccountWithChain,
  ApiJettonStakingState,
  ApiLiquidStakingState,
  ApiNft,
  ApiNominatorsStakingState,
  ApiTonWallet,
  ApiUpdate,
  ApiVestingInfo,
} from '../../types';
import { ApiCommonError } from '../../types';

import { DEFAULT_NOMINATORS_STAKING_STATE, MYCOIN_MAINNET, MYCOIN_STAKING_POOL } from '../../../config';
import { fetchStoredWallet, updateStoredWallet } from '../../common/accounts';
import { getAccountCache } from '../../common/cache';
import { MINUTE } from '../../constants';
import { setIsBackendTransportEnabled } from '../../transport/config';
import { getWalletFromAddress } from './auth';
import { getTransportSubscription, pollStaking, setupActivePolling } from './polling';

import { getBackendTransportSdk } from '../../transport/BackendTransportSdk';

const mockListenersByEvent = new Map<string, Set<(update: any) => void>>();

/** Stands for the connection to the backend: the tests push the events the backend sends through it */
const mockSocket = {
  ensureConnected: jest.fn().mockResolvedValue(undefined),
  onPush: jest.fn((event: string, listener: (update: any) => void) => {
    if (!mockListenersByEvent.has(event)) mockListenersByEvent.set(event, new Set());
    mockListenersByEvent.get(event)!.add(listener);
    return () => {
      mockListenersByEvent.get(event)!.delete(listener);
    };
  }),
  onConnect: jest.fn(() => () => {}),
  onDisconnect: jest.fn(() => () => {}),
  request: jest.fn().mockResolvedValue({ states: [], totalProfit: 0n }),
  subscribe: jest.fn().mockResolvedValue({
    accountId: '0-ton-mainnet',
    balancesByChain: {},
    nftsByChain: {},
    activities: { activities: [], hasMore: false },
  }),
  unsubscribe: jest.fn().mockResolvedValue(undefined),
};

jest.mock('../../transport/socket', () => ({
  BackendTransportSocket: jest.fn(() => mockSocket),
}));
jest.mock('../../common/accounts', () => ({
  fetchStoredWallet: jest.fn(),
  updateStoredWallet: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../common/cache', () => ({ getStakingCommonCache: jest.fn(), getAccountCache: jest.fn(() => ({})) }));
jest.mock('./staking', () => ({
  getBackendStakingState: jest.fn(),
  getStakingStates: jest.fn(),
  adaptTransportStakingStates: jest.requireActual('./staking').adaptTransportStakingStates,
}));
jest.mock('../../methods/perps', () => ({ getPerpsWallet: jest.fn(), perpsGetActivities: jest.fn() }));
jest.mock('./auth', () => ({ getWalletFromAddress: jest.fn() }));

const ACCOUNT_ID = '0-ton-mainnet';
const UNKNOWN_POOL = 'EQD2_4d91M4TVbEBVyBF8J1UwpMJc361LKVCz6bBlffMW05o';
const ADDRESS = 'UQTonWallet';
const ACCOUNT = { type: 'mnemonic', byChain: { ton: { address: ADDRESS } } } as unknown as ApiAccountWithChain<'ton'>;

const mockFetchStoredWallet = jest.mocked(fetchStoredWallet);
const mockUpdateStoredWallet = jest.mocked(updateStoredWallet);

function pushFromBackend<E extends keyof BackendTransportPushEventMap>(
  event: E,
  update: BackendTransportPushEventMap[E],
) {
  for (const listener of mockListenersByEvent.get(event) ?? []) listener(update);
}

describe('TON polling under the backend transport', () => {
  const onUpdate = jest.fn<void, [ApiUpdate]>();
  let stop: NoneToVoidFunction | undefined;

  const start = () => {
    stop = setupActivePolling(ACCOUNT_ID, ACCOUNT, onUpdate, jest.fn(), {});
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockListenersByEvent.clear();
    setIsBackendTransportEnabled(true);
    mockFetchStoredWallet.mockResolvedValue({
      address: ADDRESS, publicKey: 'key', isInitialized: true,
    } as ApiTonWallet);
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    setIsBackendTransportEnabled(false);
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('shows the domain the backend sends for the wallet', () => {
    start();

    pushFromBackend('ton:account', { accountId: ACCOUNT_ID, domain: 'wallet.ton', isInitialized: true });

    expect(onUpdate.mock.calls).toEqual([
      [{ type: 'updateAccount', accountId: ACCOUNT_ID, chain: 'ton', domain: 'wallet.ton' }],
    ]);
  });

  it('stores that the wallet is initialized once the backend sees its contract deployed', async () => {
    mockFetchStoredWallet.mockResolvedValue({ address: ADDRESS, publicKey: 'key' } as ApiTonWallet);
    start();

    pushFromBackend('ton:account', { accountId: ACCOUNT_ID, domain: false, isInitialized: false });
    await jest.advanceTimersByTimeAsync(0);
    expect(mockUpdateStoredWallet).not.toHaveBeenCalled();

    pushFromBackend('ton:account', { accountId: ACCOUNT_ID, domain: false, isInitialized: true });
    await jest.advanceTimersByTimeAsync(0);

    expect(mockUpdateStoredWallet.mock.calls).toEqual([[ACCOUNT_ID, 'ton', { isInitialized: true }]]);
  });

  describe('of a wallet whose key comes with the deployed contract', () => {
    const KEYED_WALLET = {
      address: ADDRESS, publicKey: '11'.repeat(32), version: 'v4R2', isInitialized: true,
    } as ApiTonWallet;
    const KEYLESS_ACCOUNT = {
      type: 'view',
      byChain: { ton: { address: ADDRESS, isInitialized: false } },
    } as unknown as ApiAccountWithChain<'ton'>;

    beforeEach(() => {
      mockFetchStoredWallet.mockResolvedValue({ address: ADDRESS, isInitialized: false } as ApiTonWallet);
    });

    afterEach(() => {
      jest.mocked(getWalletFromAddress).mockReset();
    });

    it('stores the deployed wallet with its key once a lookup that failed succeeds on a later try', async () => {
      jest.mocked(getWalletFromAddress)
        .mockResolvedValueOnce({ error: ApiCommonError.Unexpected })
        .mockResolvedValueOnce({ wallet: KEYED_WALLET });
      stop = setupActivePolling(ACCOUNT_ID, KEYLESS_ACCOUNT, onUpdate, jest.fn(), {});

      pushFromBackend('ton:account', { accountId: ACCOUNT_ID, domain: false, isInitialized: true });
      await jest.advanceTimersByTimeAsync(0);
      expect(mockUpdateStoredWallet).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(MINUTE);

      expect(mockUpdateStoredWallet.mock.calls).toEqual([
        [ACCOUNT_ID, 'ton', { isInitialized: true, publicKey: KEYED_WALLET.publicKey, version: 'v4R2' }],
      ]);
      expect(getWalletFromAddress).toHaveBeenCalledTimes(2);
    });

    it('stops looking the key up once the polling stops', async () => {
      jest.mocked(getWalletFromAddress).mockResolvedValueOnce({ error: ApiCommonError.Unexpected });
      stop = setupActivePolling(ACCOUNT_ID, KEYLESS_ACCOUNT, onUpdate, jest.fn(), {});

      pushFromBackend('ton:account', { accountId: ACCOUNT_ID, domain: false, isInitialized: true });
      await jest.advanceTimersByTimeAsync(0);
      stop();
      stop = undefined;
      await jest.advanceTimersByTimeAsync(10 * MINUTE);

      expect(getWalletFromAddress).toHaveBeenCalledTimes(1);
    });
  });

  it('shows the domains the backend sends for the wallet', () => {
    const domains = {
      expirationByAddress: { EQDomain: 1_800_000_000_000 },
      linkedAddressByAddress: { EQDomain: 'EQLinkedWallet' },
      nfts: { EQDomain: { address: 'EQDomain', chain: 'ton' } as ApiNft },
    };
    start();

    pushFromBackend('ton:domains', { accountId: ACCOUNT_ID, ...domains });

    expect(onUpdate.mock.calls).toEqual([
      [{ type: 'updateAccountDomainData', accountId: ACCOUNT_ID, ...domains }],
    ]);
  });

  it('shows the staking the backend sends for the wallet', () => {
    const staking = { states: [], totalProfit: 3n, shouldUseNominators: false };
    start();

    pushFromBackend('ton:staking', { accountId: ACCOUNT_ID, ...staking });

    expect(onUpdate.mock.calls).toEqual([[{ type: 'updateStaking', accountId: ACCOUNT_ID, ...staking }]]);
  });

  it('refuses the staking the backend sends with a nominators pool the app does not know', () => {
    const nominators: ApiNominatorsStakingState = { ...DEFAULT_NOMINATORS_STAKING_STATE, pool: UNKNOWN_POOL };
    start();

    pushFromBackend('ton:staking', {
      accountId: ACCOUNT_ID, states: [nominators], totalProfit: 0n, shouldUseNominators: true,
    });

    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('leaves out of the staking the backend sends a jetton pool the app does not know', () => {
    const knownPool = { type: 'jetton', pool: MYCOIN_STAKING_POOL, tokenAddress: MYCOIN_MAINNET.minterAddress };
    const unknownPool = { type: 'jetton', pool: UNKNOWN_POOL, tokenAddress: MYCOIN_MAINNET.minterAddress };
    const states = [knownPool, unknownPool] as ApiJettonStakingState[];
    start();

    pushFromBackend('ton:staking', { accountId: ACCOUNT_ID, states, totalProfit: 0n, shouldUseNominators: false });

    expect(onUpdate.mock.calls).toEqual([[{
      type: 'updateStaking', accountId: ACCOUNT_ID, states: [knownPool], totalProfit: 0n, shouldUseNominators: false,
    }]]);
  });

  it('offers no instant unstake while the stake this device made an hour ago is in its validation period', () => {
    jest.mocked(getAccountCache).mockReturnValueOnce({ stakedAt: Date.now() - 60 * MINUTE });
    const liquid = { type: 'liquid', id: 'liquid', instantAvailable: 5n } as ApiLiquidStakingState;
    start();

    pushFromBackend('ton:staking', {
      accountId: ACCOUNT_ID, states: [liquid], totalProfit: 0n, shouldUseNominators: false,
    });

    expect(jest.mocked(getAccountCache).mock.calls).toEqual([[ACCOUNT_ID, ADDRESS]]);
    expect(onUpdate.mock.calls).toEqual([[{
      type: 'updateStaking',
      accountId: ACCOUNT_ID,
      states: [{ ...liquid, instantAvailable: 0n }],
      totalProfit: 0n,
      shouldUseNominators: false,
    }]]);
  });

  it('asks the backend for no staking by itself', async () => {
    start();
    await jest.advanceTimersByTimeAsync(10 * 60_000);

    expect(mockSocket.request).not.toHaveBeenCalled();
  });

  it('asks the backend to read the staking of the wallet again when a staking action asks for it', async () => {
    // The backend knows the wallet of the account from its subscription
    const subscription = getBackendTransportSdk('mainnet').subscribe(
      { accountId: ACCOUNT_ID, wallets: [{ chain: 'ton', address: ADDRESS }], isActive: true },
      { onUpdate },
    );
    start();
    await jest.advanceTimersByTimeAsync(0);

    pollStaking(ACCOUNT_ID);
    await jest.advanceTimersByTimeAsync(0);
    subscription.destroy();

    expect(mockSocket.request.mock.calls).toEqual([['refreshWallet', { accountId: ACCOUNT_ID, chain: 'ton' }]]);
  });

  it('shows the vestings the backend sends for the wallet', () => {
    const vestingInfo = [{ id: 7, title: 'Airdrop', initialAmount: 10, parts: [] }] as unknown as ApiVestingInfo[];
    start();

    pushFromBackend('ton:vesting', { accountId: ACCOUNT_ID, vestingInfo });

    expect(onUpdate.mock.calls).toEqual([[{ type: 'updateVesting', accountId: ACCOUNT_ID, vestingInfo }]]);
  });

  describe('of a wallet whose key has wallets of other versions', () => {
    const KEY_ACCOUNT = {
      type: 'mnemonic',
      byChain: { ton: { address: ADDRESS, publicKey: '11'.repeat(32), version: 'v4R2', isInitialized: true } },
    } as unknown as ApiAccountWithChain<'ton'>;

    const makeWalletInfo = (address: string, balance = 0n) => ({ address, balance, isInitialized: false, seqno: 0 });

    it('shows the wallets the backend sends for the addresses of the subscription, each under a version', async () => {
      const { versionAddresses } = getTransportSubscription(ACCOUNT_ID, KEY_ACCOUNT)!;
      const [fundedAddress] = versionAddresses;
      stop = setupActivePolling(ACCOUNT_ID, KEY_ACCOUNT, onUpdate, jest.fn(), {});

      pushFromBackend('ton:walletVersions', {
        accountId: ACCOUNT_ID,
        wallets: Object.fromEntries(versionAddresses.map((address) => (
          [address, makeWalletInfo(address, address === fundedAddress ? 5n : 0n)]
        ))),
      });
      await jest.advanceTimersByTimeAsync(0);

      const [[update]] = onUpdate.mock.calls;
      if (update.type !== 'updateWalletVersions') throw new Error(`Unexpected update: ${update.type}`);
      // The address of the Telegram Wallet version has no trace on the chain, so no such wallet is listed
      expect(update.versions.map(({ version }) => version).sort()).toEqual(['W5', 'v3R1', 'v3R2']);
      expect(versionAddresses).toEqual(expect.arrayContaining(update.versions.map(({ address }) => address)));
      expect(update.versions.filter(({ balance }) => balance === 5n).map(({ address }) => address))
        .toEqual([fundedAddress]);
      expect(update).toMatchObject({ accountId: ACCOUNT_ID, currentVersion: 'v4R2' });
    });

    it('names the addresses of the other versions once the key arrives with the deployed contract', async () => {
      const keyedWallet = { ...KEY_ACCOUNT.byChain.ton, isInitialized: true };
      const keylessAccount = {
        type: 'view',
        byChain: { ton: { address: ADDRESS, isInitialized: false } },
      } as unknown as ApiAccountWithChain<'ton'>;
      const keyedAccount = { ...keylessAccount, byChain: { ton: keyedWallet } };
      const { versionAddresses } = getTransportSubscription(ACCOUNT_ID, keyedAccount)!;
      const scope = { accountId: ACCOUNT_ID, wallets: [{ chain: 'ton' as const, address: ADDRESS }], isActive: true };
      const subscription = getBackendTransportSdk('mainnet').subscribe({ ...scope, chains: {} }, { onUpdate });
      mockFetchStoredWallet.mockResolvedValueOnce({ address: ADDRESS, isInitialized: false } as ApiTonWallet);
      jest.mocked(getWalletFromAddress).mockResolvedValueOnce({ wallet: keyedWallet });
      stop = setupActivePolling(ACCOUNT_ID, keylessAccount, onUpdate, jest.fn(), {});
      await jest.advanceTimersByTimeAsync(0);
      mockSocket.subscribe.mockClear();

      pushFromBackend('ton:account', { accountId: ACCOUNT_ID, domain: false, isInitialized: true });
      await jest.advanceTimersByTimeAsync(0);
      expect(mockSocket.subscribe.mock.calls).toEqual([[{ ...scope, chains: { ton: { versionAddresses } } }]]);

      pushFromBackend('ton:walletVersions', {
        accountId: ACCOUNT_ID,
        wallets: Object.fromEntries(versionAddresses.map((address) => [address, makeWalletInfo(address)])),
      });
      await jest.advanceTimersByTimeAsync(0);
      subscription.destroy();

      expect(onUpdate.mock.calls.filter(([{ type }]) => type === 'updateWalletVersions')).toEqual([[
        expect.objectContaining({ accountId: ACCOUNT_ID, currentVersion: 'v4R2', versions: expect.any(Array) }),
      ]]);
    });

    it('names no address of another version for a wallet whose key is unknown, and shows it has none', () => {
      const keylessAccount = {
        type: 'view',
        byChain: { ton: { address: ADDRESS, isInitialized: true } },
      } as unknown as ApiAccountWithChain<'ton'>;

      expect(getTransportSubscription(ACCOUNT_ID, keylessAccount)).toBeUndefined();

      stop = setupActivePolling(ACCOUNT_ID, keylessAccount, onUpdate, jest.fn(), {});

      expect(onUpdate.mock.calls).toEqual([
        [{ type: 'updateWalletVersions', accountId: ACCOUNT_ID, currentVersion: undefined, versions: [] }],
      ]);
    });
  });

  it('takes no event of the wallet once the polling stops', () => {
    start();
    stop!();

    pushFromBackend('ton:account', { accountId: ACCOUNT_ID, domain: 'wallet.ton', isInitialized: true });

    expect(onUpdate).not.toHaveBeenCalled();
  });
});
