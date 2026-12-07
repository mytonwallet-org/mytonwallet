import type { ApiCurrencyRates, ApiTokenWithPrice } from '../../api/types';
import type { HeadlessRuntime, WalletProfile } from './runtime';

import { getBalancesView } from './balances';
import { UpdateCache } from './updateCache';

const WALLET = { accountId: '0-mainnet', network: 'mainnet' } as WalletProfile;
const OPTIONS = { waitMs: 1_000, baseCurrency: 'USD', shouldIncludeUnlisted: false } as const;

describe('balances', () => {
  let cache: UpdateCache;
  let runtime: HeadlessRuntime;
  let fetchWalletBalances: jest.Mock;

  beforeEach(() => {
    cache = new UpdateCache();
    cache.trackAccount(WALLET.accountId);
    cache.handleUpdate({
      type: 'updateTokens',
      kind: 'full',
      tokens: {
        'ton:native': {
          tokenId: 'ton:native',
          symbol: 'GRAM',
          name: 'Gram',
          decimals: 9,
          chain: 'ton',
          priceUsd: 2,
          isPriceFromBackend: true,
          isFromBackend: true,
        } as ApiTokenWithPrice,
      },
    });
    cache.handleUpdate({ type: 'updateCurrencyRates', rates: { USD: '1' } as ApiCurrencyRates });
    // Read moments ago, before the wallet sent anything
    cache.setChainBalances('ton', { 'ton:native': 9_000_000_000n }, 'pull');

    fetchWalletBalances = jest.fn().mockResolvedValue({ 'ton:native': 5_000_000_000n });
    runtime = {
      cache,
      readAddresses: () => Promise.resolve([{ chain: 'ton', address: 'UQ...' }]),
      prepareWallet: () => Promise.resolve(),
      getSdk: () => ({ call: (_name: string, ...args: unknown[]) => fetchWalletBalances(...args) }),
    } as unknown as HeadlessRuntime;
  });

  it('should serve balances read within the last minute as they are', async () => {
    await expect(getBalancesView(runtime, WALLET, OPTIONS)).resolves.toMatchObject({
      chains: [{ chain: 'ton', status: 'fresh', assets: [{ amountRaw: 9_000_000_000n }] }],
    });
    expect(fetchWalletBalances).not.toHaveBeenCalled();
  });

  it('should read a chain afresh after it sent an operation, and name the operation', async () => {
    await expect(getBalancesView(runtime, WALLET, { ...OPTIONS, recentOperationIds: { ton: ['op-1'] } }))
      .resolves.toMatchObject({
        chains: [{ chain: 'ton', recentOperationIds: ['op-1'], assets: [{ amountRaw: 5_000_000_000n }] }],
      });
    expect(fetchWalletBalances).toHaveBeenCalledWith(WALLET.accountId, 'ton');
  });

  it('should read every chain afresh when asked to', async () => {
    await getBalancesView(runtime, WALLET, { ...OPTIONS, shouldRefresh: true });

    expect(fetchWalletBalances).toHaveBeenCalledTimes(1);
  });
});
