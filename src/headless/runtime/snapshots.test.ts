import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ApiCurrencyRates, ApiTokenWithPrice } from '../../api/types';
import type { ProfilePaths } from './paths';
import type { HeadlessRuntime, WalletProfile } from './runtime';

import { getBalancesView } from './balances';
import { persistBalanceSnapshot, restoreBalanceSnapshot } from './snapshots';
import { UpdateCache } from './updateCache';

const WALLET = { accountId: '0-mainnet', network: 'mainnet' } as WalletProfile;
const OPTIONS = { waitMs: 10, baseCurrency: 'USD', shouldIncludeUnlisted: false } as const;
const JETTON_ID = 'ton:EQAvlWFDxGF2lXm67y4yzC17wYKD9A0guwPkMs1gOsM__NOT';
const LISTED_JETTON = {
  tokenId: JETTON_ID,
  symbol: 'NOT',
  name: 'Notcoin',
  decimals: 9,
  chain: 'ton',
  tokenAddress: 'EQAvlWFDxGF2lXm67y4yzC17wYKD9A0guwPkMs1gOsM__NOT',
  priceUsd: 0.01,
  percentChange24h: 0,
  isFromBackend: true,
  isPriceFromBackend: true,
} as ApiTokenWithPrice;
const BALANCES = { 'ton:native': 0n, [JETTON_ID]: 100_000_000_000n };

describe('balance snapshots', () => {
  let dir: string;
  let paths: ProfilePaths;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'headless-snapshots-'));
    paths = { snapshotFile: join(dir, 'balances.json') } as ProfilePaths;
  });

  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('should show a token the backend listed as stale and unvalued when the next process is offline', async () => {
    await runProcessThatSawTheListing();
    const cache = await startNextProcess();

    const offline = jest.fn().mockRejectedValue(new Error('offline'));
    const view = await getBalancesView(stubRuntime(cache, offline), WALLET, OPTIONS);

    expect(view).toMatchObject({
      isValuationComplete: false,
      chains: [{
        status: 'stale',
        assets: [{ tokenId: 'ton:native' }, { tokenId: JETTON_ID, isListed: true, amount: '100', value: undefined }],
      }],
    });
    expect(view.chains[0].omittedAssetCount).toBeUndefined();
  });

  it('should keep the listing through a process the backend did not answer', async () => {
    await runProcessThatSawTheListing();
    const cache = await startNextProcess();
    const { isFromBackend, isPriceFromBackend, ...foundOnChain } = LISTED_JETTON;
    const tokens = { [JETTON_ID]: { ...foundOnChain, priceUsd: 0 } };
    cache.handleUpdate({ type: 'updateTokens', kind: 'fromCache', tokens });
    cache.setChainBalances('ton', BALANCES, 'pull');

    const view = await getBalancesView(stubRuntime(cache, jest.fn()), WALLET, OPTIONS);
    expect(view.chains[0].assets).toMatchObject([{ tokenId: 'ton:native' }, { tokenId: JETTON_ID, isListed: true }]);

    await persistBalanceSnapshot(paths, WALLET.accountId, cache);
    const later = await startNextProcess();
    expect(later.getToken(JETTON_ID)?.token.isFromBackend).toBe(true);
  });

  async function runProcessThatSawTheListing() {
    const cache = new UpdateCache();
    cache.trackAccount(WALLET.accountId);
    cache.handleUpdate({ type: 'updateTokens', kind: 'full', tokens: { [JETTON_ID]: LISTED_JETTON } });
    cache.handleUpdate({ type: 'updateCurrencyRates', rates: { USD: '1' } as ApiCurrencyRates });
    cache.setChainBalances('ton', BALANCES, 'pull');
    await persistBalanceSnapshot(paths, WALLET.accountId, cache);
  }

  async function startNextProcess() {
    const cache = new UpdateCache();
    cache.trackAccount(WALLET.accountId);
    await restoreBalanceSnapshot(paths, WALLET.accountId, cache);
    return cache;
  }
});

function stubRuntime(cache: UpdateCache, fetchWalletBalances: jest.Mock) {
  return {
    cache,
    readAddresses: () => Promise.resolve([{ chain: 'ton', address: 'UQ...' }]),
    prepareWallet: () => Promise.resolve(),
    getSdk: () => ({ call: (_name: string, ...args: unknown[]) => fetchWalletBalances(...args) }),
  } as unknown as HeadlessRuntime;
}
