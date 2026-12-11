import type { ApiPerpsAssetContext, ApiPerpsListedAsset, ApiPerpsLivePrice, OnApiUpdate } from '../types';
import type { HyperliquidMessage } from './hyperliquidSocket';

import { Big } from '../../lib/big.js';
import { bufferFromBase64 } from '../../util/casting';
import { logDebugError } from '../../util/logs';
import { SEC } from '../constants';
import { subscribeHyperliquid } from './hyperliquidSocket';
import { getPerpsAssets } from './perpsAssets';
import { getPerpsOpenInterestUsd } from './perpsPresentation';

type CoinPrice = { markPx?: string; midPx?: string | null };

type Fflate = typeof import('fflate');

/** Every coin of Hyperliquid, perps and spot. The first message has them all, then about once a second the changes. */
const SUBSCRIPTION = { type: 'fastAssetCtxs' };
const CATALOGUE_RETRY_DELAY = 30 * SEC;

/** The streamed prices by Hyperliquid coin, empty unless the stream is watched and connected */
const coinPrices = new Map<string, CoinPrice>();
let onUpdate: OnApiUpdate | undefined;
let unsubscribe: NoneToVoidFunction | undefined;
let isWatchWanted = false;
/** Loaded with the first watch, so the SDK bundle does not carry it for users who never open the markets */
let fflate: Fflate | undefined;
let unpublishedCoins = new Set<string>();
let catalogueRetryAt = 0;

export function initHyperliquidPrices(update: OnApiUpdate) {
  onUpdate = update;
}

/**
 * Streams the prices of every market, published as `updatePerpsPrices`, while the markets are on screen. Resolves once
 * the stream is subscribed or stopped.
 */
export async function watchHyperliquidPrices(isWatching: boolean) {
  isWatchWanted = isWatching;

  if (!isWatching) {
    unsubscribe?.();
    unsubscribe = undefined;
    dropPrices(true);
    return;
  }

  // Note: it's important to import `inflateSync` exactly this way, otherwise the tree-shaking won't work.
  fflate ??= await import('fflate');
  // The watch may have ended while the decompressor loaded
  if (!isWatchWanted) return;

  unsubscribe ??= subscribeHyperliquid(SUBSCRIPTION, {
    onMessage: handleMessage,
    onDisconnect: () => dropPrices(true),
  });
}

/** Stops the stream of a destroyed SDK, whose client is gone and takes no update */
export function destroyHyperliquidPrices() {
  isWatchWanted = false;
  unsubscribe?.();
  unsubscribe = undefined;
  dropPrices(false);
}

/** Drops the streamed prices and, if asked, publishes the catalogue ones in their place so no client keeps stale ones */
function dropPrices(isPublished: boolean) {
  const droppedCoins = new Set(coinPrices.keys());
  coinPrices.clear();
  unpublishedCoins.clear();
  catalogueRetryAt = 0;
  if (isPublished && droppedCoins.size) void publish(droppedCoins, true);
}

/** The market with its streamed prices, if any */
export function withHyperliquidPrice<T extends ApiPerpsListedAsset>(asset: T): T {
  const price = coinPrices.get(asset.name);
  if (!price) return asset;

  return { ...asset, context: { ...asset.context, ...price } };
}

export function getPerpsPercentChange24h({ markPx, prevDayPx }: ApiPerpsAssetContext): number | undefined {
  return Big(prevDayPx).gt(0) ? Number(Big(markPx).div(prevDayPx).minus(1).mul(100)) : undefined;
}

function handleMessage(message: HyperliquidMessage) {
  if (message.channel !== 'fastAssetCtxs' || typeof message.data !== 'string' || !fflate) return;

  let contexts: unknown;
  try {
    contexts = JSON.parse(fflate.strFromU8(fflate.inflateSync(bufferFromBase64(message.data))));
  } catch (err) {
    logDebugError('hyperliquidPrices', err);
    return;
  }
  if (!contexts || typeof contexts !== 'object') return;

  for (const [coin, context] of Object.entries(contexts as Record<string, unknown>)) {
    const change = readCoinPrice(context);
    if (!change) continue;
    coinPrices.set(coin, { ...coinPrices.get(coin), ...change });
    unpublishedCoins.add(coin);
  }

  if (unpublishedCoins.size && Date.now() >= catalogueRetryAt) {
    const changedCoins = unpublishedCoins;
    unpublishedCoins = new Set();
    void publish(changedCoins);
  }
}

async function publish(changedCoins: Set<string>, isReset = false) {
  let assets: ApiPerpsListedAsset[];
  try {
    assets = (await getPerpsAssets()).assetsByChain.hyperliquid ?? [];
  } catch (err) {
    logDebugError('hyperliquidPrices', err);
    // A later message publishes them, unless the prices dropped meanwhile
    if (!isReset && coinPrices.size) {
      catalogueRetryAt = Date.now() + CATALOGUE_RETRY_DELAY;
      for (const coin of changedCoins) unpublishedCoins.add(coin);
    }
    return;
  }

  const prices: Record<string, ApiPerpsLivePrice> = {};
  for (const asset of assets) {
    // The prices may have dropped while the catalogue was read
    if (!changedCoins.has(asset.name) || (!isReset && !coinPrices.has(asset.name))) continue;
    const { context } = withHyperliquidPrice(asset);
    prices[asset.id] = {
      markPx: context.markPx,
      midPx: context.midPx,
      percentChange24h: getPerpsPercentChange24h(context),
      openInterestUsd: getPerpsOpenInterestUsd({ ...asset, context }),
    };
  }

  if (Object.keys(prices).length) onUpdate?.({ type: 'updatePerpsPrices', prices });
}

/** The prices the context changes. `midPx` is null for a market without a two-sided book. */
function readCoinPrice(context: unknown): CoinPrice | undefined {
  const { markPx, midPx } = (context ?? {}) as { markPx?: unknown; midPx?: unknown };
  const price: CoinPrice = {};
  if (isPositiveDecimal(markPx)) price.markPx = markPx;
  // eslint-disable-next-line no-null/no-null -- The context of a market without a two-sided book has a null mid
  if (midPx === null || isPositiveDecimal(midPx)) price.midPx = midPx;
  return 'markPx' in price || 'midPx' in price ? price : undefined;
}

function isPositiveDecimal(value: unknown): value is string {
  return typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) && Big(value).gt(0);
}
