import type { ApiBaseCurrency, ApiChain } from '../../api/types';
import type { TokenIdentity } from '../output/tokens';
import type { HeadlessRuntime, WalletProfile } from './runtime';
import type { ChainBalances } from './updateCache';

import { getChainConfig, getChainTitle } from '../../util/chain';
import { toBig } from '../../util/decimals';
import { toIsoTime } from '../output/serialize';
import { describeToken, formatTokenAmount } from '../output/tokens';
import { logDebugFailure } from './errors';

/** Balances observed this recently are served without asking the network again */
const FRESH_BALANCE_MS = 60_000;
/** Prices older than this are not used for valuation */
const FRESH_PRICE_MS = 10 * 60_000;
const VALUE_DECIMALS = 2;
const MAX_UNLISTED_ASSETS_PER_CHAIN = 50;

export type BalanceStatus = 'fresh' | 'stale' | 'unavailable';

export interface AssetBalance extends TokenIdentity {
  /** Absent while the token's decimals are not known; `amountRaw` is always exact */
  amount?: string;
  amountRaw: bigint;
  /** In the base currency; absent without a current price */
  value?: string;
}

export interface ChainBalanceView {
  chain: ApiChain;
  title: string;
  address: string;
  status: BalanceStatus;
  observedAt?: string;
  ageSeconds?: number;
  assets: AssetBalance[];
  /** Held assets left out of `assets`: unlisted tokens (unless asked for) and zero token balances */
  omittedAssetCount?: number;
  /** Operations this chain sent within the last minutes, which the balance may not show yet */
  recentOperationIds?: string[];
}

export interface BalancesView {
  baseCurrency: ApiBaseCurrency;
  /** The sum of the values of the assets that have one */
  totalValue: string;
  /** Whether every listed asset with a balance, on every requested chain, got a value */
  isValuationComplete: boolean;
  chains: ChainBalanceView[];
}

/**
 * The wallet's balances on the requested chains. Balances observed within a minute are served as they are, unless a
 * refresh is asked for or the chain sent an operation within the last minutes; the rest are fetched from the network
 * within the deadline, and a chain that cannot be fetched falls back to its last known balances. An unknown balance is
 * reported as unavailable, never as zero.
 */
export async function getBalancesView(
  runtime: HeadlessRuntime,
  wallet: WalletProfile,
  options: {
    chains?: ApiChain[];
    waitMs: number;
    baseCurrency: ApiBaseCurrency;
    shouldIncludeUnlisted: boolean;
    shouldRefresh?: boolean;
    recentOperationIds?: Partial<Record<ApiChain, string[]>>;
  },
): Promise<BalancesView> {
  const deadline = Date.now() + options.waitMs;
  const addresses = (await runtime.readAddresses(wallet))
    .filter(({ chain }) => !options.chains || options.chains.includes(chain));
  const { cache } = runtime;

  await runtime.prepareWallet(wallet);
  const sdk = runtime.getSdk();

  const staleChains = addresses.filter(({ chain }) => (
    options.shouldRefresh || options.recentOperationIds?.[chain] || !isFresh(cache.getChainBalances(chain))
  ));
  await Promise.all([
    ...staleChains.map(async ({ chain }) => {
      // The request time, not the arrival time: a push that lands while the request is out is newer
      const requestedAt = Date.now();
      const balances = await withDeadline(
        sdk.call('fetchWalletBalances', wallet.accountId, chain).catch((err: unknown) => {
          logDebugFailure(`Balances of ${chain} could not be fetched`, err);
          throw err;
        }),
        deadline,
      );
      if (balances) {
        cache.setChainBalances(chain, balances, 'pull', requestedAt);
      }
    }),
    cache.waitUntil(() => cache.hasTokenList && Boolean(cache.getCurrencyRates()), deadline),
  ]);

  const rate = cache.getCurrencyRates()?.[options.baseCurrency];
  let totalValue = toBig(0n, 0);
  let isValuationComplete = true;

  const chains = addresses.map(({ chain, address }): ChainBalanceView => {
    const entry = cache.getChainBalances(chain);
    const title = getChainTitle(chain);

    if (!entry) {
      isValuationComplete = false;
      return { chain, title, address, status: 'unavailable', assets: [] };
    }

    const allAssets = buildAssets(runtime, chain, entry, rate);
    for (const asset of allAssets) {
      if (asset.value !== undefined) {
        totalValue = totalValue.plus(asset.value);
      } else if (asset.isListed && asset.amountRaw !== 0n) {
        isValuationComplete = false;
      }
    }

    const assets = selectShownAssets(chain, allAssets, options.shouldIncludeUnlisted);

    return {
      chain,
      title,
      address,
      status: isFresh(entry) ? 'fresh' : 'stale',
      observedAt: toIsoTime(entry.observedAt),
      ageSeconds: Math.max(0, Math.round((Date.now() - entry.observedAt) / 1000)),
      assets,
      omittedAssetCount: allAssets.length - assets.length || undefined,
      recentOperationIds: options.recentOperationIds?.[chain],
    };
  });

  return {
    baseCurrency: options.baseCurrency,
    totalValue: totalValue.toFixed(VALUE_DECIMALS),
    isValuationComplete,
    chains,
  };
}

function buildAssets(
  runtime: HeadlessRuntime,
  chain: ApiChain,
  { balances }: ChainBalances,
  baseCurrencyRate: string | undefined,
): AssetBalance[] {
  const nativeTokenId = getChainConfig(chain).nativeToken.tokenId;
  // A known balance with no native entry is a zero native balance
  const entries = nativeTokenId in balances
    ? Object.entries(balances)
    : [[nativeTokenId, 0n] as const, ...Object.entries(balances)];

  return entries.map(([tokenId, amountRaw]) => {
    const cached = runtime.cache.getToken(tokenId);
    const identity = describeToken(chain, tokenId, cached?.token);
    const hasFreshPrice = cached?.pricedAt !== undefined && Date.now() - cached.pricedAt < FRESH_PRICE_MS;
    const canValue = identity.isListed && identity.decimals !== undefined && hasFreshPrice && baseCurrencyRate;

    return {
      ...identity,
      amount: formatTokenAmount(amountRaw, identity.decimals),
      amountRaw,
      value: canValue
        ? toBig(amountRaw, identity.decimals)
          .times(cached.token.priceUsd)
          .times(baseCurrencyRate)
          .toFixed(VALUE_DECIMALS)
        : undefined,
    };
  });
}

/**
 * The native asset always, listed tokens with a balance, and on request unlisted tokens with a balance. Anyone can
 * airdrop tokens to any address, so without this a few hundred spam tokens would bury the real balances.
 */
function selectShownAssets(chain: ApiChain, assets: AssetBalance[], shouldIncludeUnlisted: boolean) {
  const nativeTokenId = getChainConfig(chain).nativeToken.tokenId;
  const held = assets.filter((asset) => asset.tokenId === nativeTokenId || asset.amountRaw !== 0n);
  const unlisted = shouldIncludeUnlisted
    ? held.filter((asset) => !asset.isListed).slice(0, MAX_UNLISTED_ASSETS_PER_CHAIN)
    : [];

  return [...held.filter((asset) => asset.isListed), ...unlisted];
}

function isFresh(entry: ChainBalances | undefined) {
  return Boolean(entry && entry.source !== 'snapshot' && Date.now() - entry.observedAt < FRESH_BALANCE_MS);
}

function withDeadline<T>(promise: Promise<T>, deadline: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timeout = setTimeout(() => resolve(undefined), Math.max(0, deadline - Date.now()));

    promise.then(
      (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      () => {
        clearTimeout(timeout);
        resolve(undefined);
      },
    );
  });
}
