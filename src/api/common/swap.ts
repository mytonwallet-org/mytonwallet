import type {
  ApiAccountAny, ApiActivity, ApiChain, ApiPerpsEnrichActivitiesResult, ApiSwapActivity, ApiSwapHistoryItem,
} from '../types';
import type { PerpsDepositSource } from './activities/swapReconciler';
import { TOKEN_ADDRESS_FORMAT_BY_CHAIN } from '../types/misc';

import { SWAP_API_VERSION, TONCOIN } from '../../config';
import { throwIfAborted } from '../../util/abortSignal';
import { parseAccountId } from '../../util/account';
import { buildBackendSwapId, getActivityTokenIds, parseTxId } from '../../util/activities';
import { getOrderedAccountChains, getTokenIdsSupportingCexSwap } from '../../util/chain';
import { omitUndefined, unique } from '../../util/iteratees';
import legacyTokenIds from '../../util/legacyTokenIds.json';
import { logDebugError } from '../../util/logs';
import { getRelayableCexDepositHash } from '../../util/swap/cexDepositFee';
import { buildTokenId, parseTokenId } from '../../util/tokenId';
import { getChainByTokenId } from '../../util/tokens';
import { getPerpsWallet } from '../methods/perps';
import { labelPerpsDepositActivities, projectSwapActivities } from './activities/swapReconciler';
import { fetchStoredAccount } from './accounts';
import { callBackendGet, callBackendPost } from './backend';
import { getBackendConfigCache } from './cache';
import { getTokenByAddress, getTokenById } from './tokens';

type SwapHistoryAddressByChain = Partial<Record<ApiChain, string>>;

const BACKEND_DEX_CHAINS = new Set<ApiChain>([
  'ton',
  'ethereum',
  'base',
  'bnb',
  'polygon',
  'arbitrum',
  'avalanche',
  'optimism',
  'monad',
  'hyperliquid',
  'robinhood',
  'arc',
]);

export function getSwapHistoryAddressByChain(account: Pick<ApiAccountAny, 'byChain'>) {
  return getOrderedAccountChains(account.byChain).reduce((result, chain) => {
    const address = account.byChain[chain]?.address;
    if (address) result[chain] = address;
    return result;
  }, {} as SwapHistoryAddressByChain);
}

export async function swapGetHistory(address: string, params: {
  fromTimestamp?: number;
  toTimestamp?: number;
  status?: ApiSwapHistoryItem['status'];
  isCex?: boolean;
  asset?: string;
  hashes?: string[];
}, signal?: AbortSignal): Promise<ApiSwapHistoryItem[]> {
  const { swapVersion } = await getBackendConfigCache();

  const items = await callBackendPost<ApiSwapHistoryItem[]>(`/swap/history/${address}`, {
    ...params,
    swapVersion: swapVersion ?? SWAP_API_VERSION,
  }, { signal });

  return items.map(convertSwapItemToTrusted);
}

export async function swapGetHistoryByAddresses(addressByChain: SwapHistoryAddressByChain, params: {
  fromTimestamp?: number;
  toTimestamp?: number;
  isCex?: boolean;
  token?: string;
  hashes?: string[];
}, signal?: AbortSignal): Promise<ApiSwapHistoryItem[]> {
  const { swapVersion } = await getBackendConfigCache();

  const items = await callBackendPost<ApiSwapHistoryItem[]>('/swap/history/by-addresses', {
    ...params,
    addressByChain,
    swapVersion: swapVersion ?? SWAP_API_VERSION,
  }, { signal });

  return items.map(convertSwapItemToTrusted);
}

export async function swapGetHistoryItem(
  address: string,
  id: string,
  options: { authToken?: string; forceProviderRefresh?: boolean } = {},
): Promise<ApiSwapHistoryItem> {
  const { swapVersion } = await getBackendConfigCache();

  const item = await callBackendGet<ApiSwapHistoryItem>(`/swap/history/${address}/${id}`, {
    swapVersion: swapVersion ?? SWAP_API_VERSION,
    forceProviderRefresh: options.forceProviderRefresh || undefined,
  }, options.authToken ? { 'X-Auth-Token': options.authToken } : undefined);

  return convertSwapItemToTrusted(item);
}

export function swapItemToActivity(swap: ApiSwapHistoryItem, chain?: ApiChain): ApiSwapActivity {
  const from = getSwapItemTokenId(swap.from, chain);

  return {
    ...swap,
    id: buildBackendSwapId(swap.id),
    kind: 'swap',
    from,
    to: getSwapItemTokenId(swap.to, chain),
    shouldLoadDetails: !swap.cex || Boolean(getRelayableCexDepositHash({ ...swap, from })),
    // The swap kept for a Futures deposit never shows, also where a platform stores it without the SDK's projection
    ...(swap.perpsDeposit && { shouldHide: true }),
  };
}

export function getSwapItemTokenId(asset: string, legacyChain?: ApiChain) {
  if (parseTokenId(asset)) return asset;
  if (asset === 'TON' || asset === TONCOIN.symbol) return TONCOIN.tokenId;
  if (legacyChain && TOKEN_ADDRESS_FORMAT_BY_CHAIN[legacyChain]) {
    try {
      return buildTokenId(legacyChain, asset);
    } catch {
      // The legacy CEX wire can carry a currency ID rather than an address.
    }
  }
  return getTokenByAddress(asset)?.tokenId ?? asset;
}

/**
 * A Near Intents fill can land after the origin transfer, and the journal row is written before the
 * chain time, so the lookup reaches past both ends of the chain slice.
 */
const NEAR_DEPOSIT_ACTIVITY_WINDOW_MS = 10 * 60 * 1000;

/**
 * The Near Intents deposits of Futures the perps journal knows around a chain slice, each with the exchange it names.
 * `hasBackendSwap` tells that the backend keeps a swap for one of them, which the swap history then returns.
 */
// FIXME: move this as other reconcilers to backend as part of transportSDK implementation
async function fetchNearPerpsDeposits(accountId: string, fromTime: number, toTime: number, isLive: boolean) {
  let hasBackendSwap = false;
  const deposits: PerpsDepositSource[] = [];

  if (process.env.NO_EXTRA_FEATURES !== '1') {
    try {
      const { address } = await getPerpsWallet(accountId);
      const journal = await callBackendPost<ApiPerpsEnrichActivitiesResult>('/perps/enrichActivities', {
        chain: 'hyperliquid',
        address,
        startTime: Math.max(0, fromTime - NEAR_DEPOSIT_ACTIVITY_WINDOW_MS),
        endTime: toTime + NEAR_DEPOSIT_ACTIVITY_WINDOW_MS,
      });

      for (const { context } of journal?.contexts ?? []) {
        const {
          fundingSource, depositTxHash, correlationId, depositAddress, depositMemo, swapId,
        } = context;
        const isNearDeposit = fundingSource === 'nearIntents' || Boolean(depositAddress);
        if (!isNearDeposit || !depositTxHash) continue;

        hasBackendSwap ||= Boolean(swapId);
        // The journal reports a missing memo as `null`
        deposits.push({
          hash: depositTxHash,
          swap: depositAddress ? omitUndefined({
            swapId: correlationId || depositAddress,
            depositAddress,
            depositMemo: depositMemo || undefined,
            ...(isLive && swapId && { backendSwapId: swapId }),
          }) : undefined,
        });
      }
    } catch (err) {
      logDebugError('fetchNearPerpsDeposits', err);
    }
  }

  return { deposits, hasBackendSwap };
}

export function getSwapHistoryTokenFilter(tokenId: string) {
  if (tokenId.endsWith(':native') && tokenId !== TONCOIN.tokenId) {
    return Object.entries(legacyTokenIds).find(([, id]) => id === tokenId)?.[0] ?? tokenId;
  }
  return getBackendDexHistoryAssetFilter(tokenId);
}

export async function patchSwapItem(options: {
  address: string;
  swapId: string;
  authToken: string;
  msgHash?: string;
  msgHashNormalized?: string;
  /** `msgHash` is the hash of the body of a W5 request our relay delivers, not of a message */
  withW5Gasless?: boolean;
  error?: string;
}) {
  const {
    address, swapId, authToken, msgHash, msgHashNormalized, withW5Gasless, error,
  } = options;

  const { swapVersion } = await getBackendConfigCache();

  return callBackendPost<ApiSwapHistoryItem | undefined>(`/swap/history/${address}/${swapId}/update`, {
    swapVersion: swapVersion ?? SWAP_API_VERSION,
    msgHash,
    msgHashNormalized,
    withW5Gasless,
    error,
  }, {
    method: 'PATCH',
    authToken,
  });
}

/**
 * Merges backend swaps into a sorted slice of chain activities. History loads include rows of the slice's time window
 * as well as its hashes; live updates ask by hash alone and only admit rows with an identified source in the slice.
 * Cross-chain rows are read by every account address, backend DEX rows by the TON history address.
 * The perps journal of the same window names the Near Intents deposits of Futures: one the backend keeps a swap for
 * is followed by that swap, any other is only labelled. The label holds when the swap history gives no answer.
 */
export async function swapReplaceActivities(
  accountId: string,
  /** Must be sorted */
  activities: ApiActivity[],
  tokenId?: string,
  isToNow?: boolean,
  signal?: AbortSignal,
  mode: 'history' | 'live' = 'history',
): Promise<ApiActivity[]> {
  if (!activities.length || parseAccountId(accountId).network === 'testnet') {
    return activities;
  }

  let deposits: PerpsDepositSource[] = [];

  try {
    const addressByChain = getSwapHistoryAddressByChain(await fetchStoredAccount(accountId));
    const tonAddress = addressByChain.ton;

    const timestamps = activities.map(({ timestamp }) => timestamp);
    const fromTime = Math.min(...timestamps);
    const toTime = isToNow ? Date.now() : Math.max(...timestamps);
    const hashes = unique(activities.flatMap((activity) => [
      parseTxId(activity.id).hash,
      activity.externalMsgHashNorm,
    ].filter((hash): hash is string => Boolean(hash))));

    const isLive = mode === 'live';
    const journal = await fetchNearPerpsDeposits(accountId, fromTime, toTime, isLive);
    const { hasBackendSwap } = journal;
    deposits = journal.deposits;
    const sourceActivities = isLive ? labelPerpsDepositActivities(activities, deposits) : activities;
    // Both history endpoints answer with rows matching either the hashes or a time window, so a live lookup by hash
    // collapses the window to the current moment
    const now = Date.now();
    const timeFilter = isLive
      ? { fromTimestamp: now, toTimestamp: now }
      : { fromTimestamp: fromTime, toTimestamp: toTime };

    const [cexRows, dexRows] = await Promise.all([
      // A Futures deposit is paid in any token, so the swap kept for it is asked for past the token gate
      Object.keys(addressByChain).length && (hasBackendSwap || canHaveCexSwap(tokenId, activities))
        ? swapGetHistoryByAddresses(addressByChain, {
          ...timeFilter,
          token: tokenId ? getSwapHistoryTokenFilter(tokenId) : undefined,
          hashes,
          isCex: true,
        }, signal)
        : [],
      tonAddress && canHaveBackendDexSwap(tokenId, activities)
        ? swapGetHistory(tonAddress, {
          ...timeFilter,
          asset: tokenId ? getBackendDexHistoryAssetFilter(tokenId) : undefined,
          hashes,
          isCex: false,
        }, signal)
        : [],
    ]);

    const rowsById = new Map([
      ...cexRows,
      ...dexRows.filter((swap) => !swap.cex),
    ].map((swap) => [swap.id, swap]));

    if (isLive && tonAddress) {
      // The journal names these swaps by ID even before the provider knows the transfer's hash
      const missingIds = unique(sourceActivities.flatMap((activity) => (
        activity.extra?.perpsDeposit?.backendSwapId ?? []
      ))).filter((id) => !rowsById.has(id));
      await Promise.all(missingIds.map(async (id) => {
        try {
          rowsById.set(id, await swapGetHistoryItem(tonAddress, id));
        } catch (err) {
          throwIfAborted(signal);
          logDebugError('swapReplaceActivities', err);
        }
      }));
    }

    const swapRows = [...rowsById.values()].map((swap) => swapItemToActivity(swap));
    const projected = rowsById.size
      ? projectSwapActivities(sourceActivities, swapRows, isLive ? undefined : { fromTime, toTime })
      : sourceActivities;

    return labelPerpsDepositActivities(projected, deposits);
  } catch (err) {
    throwIfAborted(signal);
    logDebugError('swapReplaceActivities', err);
    // The deposits the journal named keep their label when the swap history gives no answer
    return labelPerpsDepositActivities(activities, deposits);
  }
}

export function canHaveBackendDexSwap(tokenId: string | undefined, activities: ApiActivity[]) {
  if (tokenId) return isBackendDexTokenId(tokenId);

  return activities.some((activity) => {
    return getActivityTokenIds(activity).some(isBackendDexTokenId);
  });
}

export function isBackendDexTokenId(tokenId: string) {
  return Boolean(parseTokenId(tokenId) && BACKEND_DEX_CHAINS.has(getChainByTokenId(tokenId)));
}

export function getBackendDexHistoryAssetFilter(tokenId: string) {
  if (tokenId === TONCOIN.tokenId) return 'TON';
  const token = getTokenById(tokenId);
  if (token?.tokenAddress) return token.tokenAddress;

  return token?.symbol ?? tokenId;
}

function canHaveCexSwap(tokenId: string | undefined, activities: ApiActivity[]): boolean {
  // In cross-chain swaps, only a few tokens are available.
  // It’s not optimal to request swap history for all the others.
  const tokenIdsSupportingCexSwap = getTokenIdsSupportingCexSwap();

  if (tokenId) {
    return tokenIdsSupportingCexSwap.has(tokenId);
  }

  return activities.some((activity) => {
    return getActivityTokenIds(activity).some((activityTokenId) => {
      return tokenIdsSupportingCexSwap.has(activityTokenId);
    });
  });
}

export function convertSwapItemToTrusted(swap: ApiSwapHistoryItem): ApiSwapHistoryItem {
  return {
    ...swap,
    status: swap.status === 'pending' ? 'pendingTrusted' : swap.status,
  };
}
