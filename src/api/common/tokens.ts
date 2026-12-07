import { Address } from '@ton/core';

import {
  type ApiChain,
  type ApiCurrencyRates,
  type ApiTokenPriceDetails,
  type ApiTokenUpdateKind,
  type ApiTokenWithMaybePrice,
  type ApiTokenWithPrice,
  type OnApiUpdate,
} from '../types';

import { CURRENCIES } from '../../config';
import { throwIfAborted } from '../../util/abortSignal';
import { areDeepEqual } from '../../util/areDeepEqual';
import { pricePrecisionFromUsdPrice } from '../../util/assetPrecision';
import { getChainConfig, getSupportedChains, getTokenInfo } from '../../util/chain';
import { isUsableRate } from '../../util/currencyRates';
import { HOUR } from '../../util/dateFormat';
import Deferred from '../../util/Deferred';
import isEmptyObject from '../../util/isEmptyObject';
import { buildCollectionByKey, isLiteralObject, omitUndefined } from '../../util/iteratees';
import { logDebugError } from '../../util/logs';
import { buildTokenId } from '../../util/tokenId';
import { tokenRepository } from '../db';
import { ApiServerError } from '../errors';
import { callBackendGet, callBackendPost } from './backend';
import { getHeldTokenIds } from './heldTokens';

/** A backstop for the token details payload, which is normally bounded by the number of the tokens on the device */
const MAX_POST_TOKENS = 1500;
const LEGACY_ASSETS_RETRY_DELAY = HOUR;

type BackendTokenCatalog = {
  version: string;
  assets: Omit<ApiTokenWithPrice, 'priceUsd' | 'percentChange24h'>[];
};
type BackendTokenPrices = {
  catalogVersion: string;
  prices: Record<string, [number, number | null]>;
  rates?: ApiCurrencyRates;
};

let backendTokenCatalog: (BackendTokenCatalog & { langCode?: string }) | undefined;
const backendCatalogRequests = new Map<string, Promise<BackendTokenCatalog>>();
let legacyAssetsUntil = 0;

export type TokenDetailsOptions = {
  langCode?: string;
  /** Limits the payload to the tokens the polled wallets hold. Off for the runtimes that poll no wallet. */
  shouldNarrowToHeldTokens?: boolean;
};

type TokenDetailsUpdate = Partial<ApiTokenPriceDetails> & Pick<ApiTokenWithPrice, 'tokenId' | 'isPriceFromBackend'>;
export const tokensPreload = new Deferred();
/** TokenIds of the last backend catalog, reused when the details are requested outside `updateTokensFromBackend` */
let backendTokenIds = new Set<string>();
let isTokenUpdatePaused = false;
let arePricesFresh = false;
// Initial discovery may not cover tokens persisted separately by the client.
// Cache replays and explicit refreshes after the first fresh send retain normal full-snapshot semantics.
let hasSentFreshTokens = false;
let pendingTokenUpdate: OnApiUpdate | undefined;
const tokensCache: {
  byTokenId: Record<string, ApiTokenWithPrice>;
} = {
  byTokenId: { ...getTokenInfo() },
};
/** Address index for chain-agnostic lookups; ambiguous addresses never select an arbitrary chain */
const tokenIdsByAddressKey = new Map<string, Set<string>>();
Object.values(tokensCache.byTokenId).forEach(indexTokenAddress);
// getTokenInfo fills absent prices with zero; retain which values are placeholders before that conversion.
const unpricedTokenIds = new Set(getSupportedChains().flatMap((chain) => (
  getChainConfig(chain).tokenInfo.filter((token) => token.priceUsd === undefined).map((token) => token.tokenId)
)));
let lastUnpricedTokenIds: Set<string> | undefined;
/**
 * The tokens as the UI last received them, so that a refresh sends only what changed since. Sending the whole cache
 * costs the UI thread megabytes of structured clone on every price tick.
 *
 * The snapshot is not saved while the prices are stale: the UI then keeps its own prices and ignores the sent ones
 * (see `updateTokens` in `global/reducers/misc.ts`). After such a send the worker does not know what the UI really
 * holds, so the next send goes in full.
 *
 */
let lastTokensByTokenId: Record<string, ApiTokenWithPrice> | undefined;
/**
 * Counts the UI connections. A backend request outlives the UI that started it, and its callback then delivers into
 * a closed port without an error, so such a request must not record its send as received by the current UI.
 */
let uiGeneration = 0;

export async function loadTokensCache() {
  try {
    const tokens = await tokenRepository.all();
    await updateTokens(tokens);
  } finally {
    tokensPreload.resolve();
  }
}

export function fetchBackendTokenDetails(assets: string[], langCode?: string): Promise<ApiTokenPriceDetails[]> {
  return callBackendPost<ApiTokenPriceDetails[]>(buildTokenDetailsPath(langCode), { assets });
}

/**
 * Picks the tokens to ask `POST /assets` about. The catalog covers the enabled tokens, so the request is
 * for the rest: the rug pulled, the disabled and whatever the backend does not publish.
 */
export function pickTokensForDetails(tokens: ApiTokenWithPrice[], options: {
  /** TokenIds returned by the backend catalog */
  backendTokenIds: Set<string>;
  /** When given, the payload is limited to the tokens the polled wallets hold */
  heldTokenIds?: Set<string>;
  maxCount: number;
}) {
  const { backendTokenIds, heldTokenIds, maxCount } = options;
  const result: ApiTokenWithPrice[] = [];

  for (const token of tokens) {
    if (!token.tokenAddress || backendTokenIds.has(token.tokenId)) continue;
    // `type` arrives from this very endpoint, so an unclassified LP token is still requested once. Afterwards it is
    // dropped: an LP token has no price of its own and the UI treats it as a service token.
    if (token.type === 'lp_token') continue;
    if (heldTokenIds && !heldTokenIds.has(token.tokenId)) continue;

    result.push(token);

    if (result.length >= maxCount) break;
  }

  return result;
}

/** Loads backend tokens, tops them up with the details of the tokens the catalog doesn't cover, and caches both */
export async function updateTokensFromBackend(
  onUpdate: OnApiUpdate,
  options: TokenDetailsOptions = {},
  onCurrencyRates?: (rates: ApiCurrencyRates | undefined) => void,
) {
  const { langCode } = options;
  const generation = uiGeneration;

  const tokens = await fetchBackendTokens(langCode, (rates) => {
    if (generation === uiGeneration) onCurrencyRates?.(rates);
  });

  for (const token of tokens) {
    token.isFromBackend = true;
    token.isPriceFromBackend = token.priceUsd !== undefined;
  }

  await tokensPreload.promise;

  backendTokenIds = new Set(tokens.map((token) => token.tokenId));

  // A failed top-up must not discard the catalog, which is the part the UI waits for
  const nonBackendTokenDetails = await fetchNonBackendTokenDetails(options).catch((err) => {
    logDebugError('fetchNonBackendTokenDetails', err);
    return undefined;
  });

  // The UI this request was started for is gone; the current one gets the result from its own request, which may
  // have already cached a newer response than this one
  if (generation !== uiGeneration) return;

  const update = updateTokens(tokens, () => {
    if (generation !== uiGeneration) return;
    arePricesFresh = true;
    sendUpdateTokens(onUpdate);
  }, nonBackendTokenDetails, true);
  await update;
}

export async function fetchBackendTokens(
  langCode?: string,
  onCurrencyRates?: (rates: ApiCurrencyRates | undefined) => void,
): Promise<ApiTokenWithMaybePrice[]> {
  if (Date.now() < legacyAssetsUntil) {
    onCurrencyRates?.(undefined);
    return callBackendGet<ApiTokenWithPrice[]>('/assets', { langCode });
  }

  try {
    let catalog = backendTokenCatalog?.langCode === langCode ? backendTokenCatalog : undefined;
    const pricesRequest = callBackendGet<BackendTokenPrices>('/assets/prices');
    const catalogRequest = !catalog ? fetchBackendTokenCatalog(langCode).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    ) : undefined;

    const { catalogVersion, prices, rates } = await pricesRequest;
    onCurrencyRates?.(isCurrencyRates(rates) ? rates : undefined);
    if (Date.now() < legacyAssetsUntil) {
      onCurrencyRates?.(undefined);
      return callBackendGet<ApiTokenWithPrice[]>('/assets', { langCode });
    }
    const catalogResult = catalogRequest ? await catalogRequest : { value: catalog! };
    if ('error' in catalogResult) throw catalogResult.error;
    catalog = catalogResult.value;

    if (!catalogRequest && catalog.version !== catalogVersion) {
      try {
        catalog = { ...await fetchBackendTokenCatalog(langCode, catalogVersion), langCode };
      } catch (err) {
        if (err instanceof ApiServerError && err.statusCode === 404) throw err;
        logDebugError('fetchBackendTokenCatalog', err);
      }
    }

    const hasMatchingVersion = catalog.version === catalogVersion;
    return catalog.assets.map((token) => {
      const priceUsd = hasMatchingVersion ? prices[token.tokenId]?.[0] : undefined;
      return {
        ...token,
        priceUsd,
        // A missing change keeps the cached value, or becomes zero for a newly discovered token
        percentChange24h: hasMatchingVersion ? prices[token.tokenId]?.[1] ?? undefined : undefined,
        // Catalog may omit precision; derive only then so an explicit backend value is kept
        ...(priceUsd !== undefined && token.precision === undefined && {
          precision: pricePrecisionFromUsdPrice(priceUsd),
        }),
      };
    });
  } catch (err) {
    if (err instanceof ApiServerError && err.statusCode === 404) {
      legacyAssetsUntil = Date.now() + LEGACY_ASSETS_RETRY_DELAY;
    }
    if (Date.now() >= legacyAssetsUntil) throw err;
    onCurrencyRates?.(undefined);
    return callBackendGet<ApiTokenWithPrice[]>('/assets', { langCode });
  }
}

function isCurrencyRates(rates: unknown): rates is ApiCurrencyRates {
  return isLiteralObject(rates) && Object.keys(CURRENCIES).every((currency) => isUsableRate(rates[currency]));
}

async function fetchBackendTokenCatalog(langCode: string | undefined, version?: string): Promise<BackendTokenCatalog> {
  const key = JSON.stringify([langCode, version]);
  const pending = backendCatalogRequests.get(key);
  if (pending) return pending;

  const request = callBackendGet<BackendTokenCatalog>('/assets/catalog', { langCode }).then((catalog) => {
    backendTokenCatalog = { ...catalog, langCode };
    return catalog;
  });
  backendCatalogRequests.set(key, request);
  try {
    return await request;
  } catch (err) {
    if (err instanceof ApiServerError && err.statusCode === 404) {
      legacyAssetsUntil = Date.now() + LEGACY_ASSETS_RETRY_DELAY;
    }
    throw err;
  } finally {
    backendCatalogRequests.delete(key);
  }
}

export async function fetchNonBackendTokenDetails(
  options: TokenDetailsOptions = {},
): Promise<TokenDetailsUpdate[] | undefined> {
  const { langCode, shouldNarrowToHeldTokens } = options;
  // POST is used to retrieve data because the addresses may not fit into a URL
  const requestedTokens = pickTokensForDetails(Object.values(tokensCache.byTokenId), {
    backendTokenIds,
    heldTokenIds: shouldNarrowToHeldTokens ? getHeldTokenIds() : undefined,
    maxCount: MAX_POST_TOKENS,
  });

  if (!requestedTokens.length) return undefined;

  const details = await fetchBackendTokenDetails(requestedTokens.map((token) => token.tokenId), langCode);
  const detailsByTokenId = buildCollectionByKey(details, 'tokenId');
  const updates: TokenDetailsUpdate[] = [...details];
  // A successful omission releases price ownership without discarding the last quote. Failed requests never get here.
  for (const { tokenId, isPriceFromBackend } of requestedTokens) {
    if (isPriceFromBackend && !backendTokenIds.has(tokenId) && detailsByTokenId[tokenId]?.priceUsd === undefined) {
      updates.push({ tokenId, isPriceFromBackend: false });
    }
  }

  return updates;
}

function buildTokenDetailsPath(langCode?: string) {
  if (!langCode) {
    return '/assets';
  }

  return `/assets?${new URLSearchParams({ langCode }).toString()}`;
}

export async function updateTokens(
  tokens: ApiTokenWithMaybePrice[],
  sendUpdate?: NoneToVoidFunction,
  tokenDetails?: TokenDetailsUpdate[],
  shouldSendUpdate?: boolean,
) {
  const tokensForDb: ApiTokenWithPrice[] = [];
  const detailsByTokenId = buildCollectionByKey(tokenDetails ?? [], 'tokenId');

  for (const { tokenId, ...details } of tokenDetails ?? []) {
    const cachedToken = tokensCache.byTokenId[tokenId] as ApiTokenWithPrice | undefined;
    if (cachedToken) {
      const token = {
        ...cachedToken,
        ...details,
        ...(details.priceUsd !== undefined && { isPriceFromBackend: true }),
      };
      cacheToken(token);
      tokensForDb.push(token);
      if (details.priceUsd !== undefined) unpricedTokenIds.delete(tokenId);
    }
  }

  for (const token of tokens) {
    const { tokenId } = token;
    const cachedToken = tokensCache.byTokenId[tokenId] as ApiTokenWithPrice | undefined;
    const mergedToken = mergeTokenWithCache(token, detailsByTokenId, cachedToken);

    if (cachedToken === undefined) {
      shouldSendUpdate = true;
      unpricedTokenIds.add(tokenId);
    }
    if (token.priceUsd !== undefined || detailsByTokenId[tokenId]?.priceUsd !== undefined) {
      unpricedTokenIds.delete(
        tokenId,
      );
    }

    cacheToken(mergedToken);
    if (token.tokenAddress) {
      tokensForDb.push(mergedToken);
    }
  }

  await tokenRepository.bulkPut(tokensForDb);

  if (shouldSendUpdate && sendUpdate) {
    sendUpdate();
  }
}

function mergeTokenWithCache(
  token: ApiTokenWithMaybePrice,
  detailsByTokenId: Record<string, TokenDetailsUpdate>,
  cachedToken?: ApiTokenWithPrice,
): ApiTokenWithPrice {
  if (cachedToken) {
    const priceSource = cachedToken.isPriceFromBackend && !token.isPriceFromBackend ? cachedToken : token;
    // Metadata from backend takes priority (e.g., image)
    return {
      ...omitUndefined(token.isFromBackend ? cachedToken : token),
      ...omitUndefined(token.isFromBackend ? token : cachedToken),
      ...(token.isFromBackend && { localizedName: token.localizedName }),
      priceUsd: priceSource.priceUsd ?? cachedToken.priceUsd,
      percentChange24h: priceSource.percentChange24h ?? cachedToken.percentChange24h,
      // For the scenario where the token was cached previously, but now it's disabled
      ...omitUndefined((detailsByTokenId[token.tokenId] as TokenDetailsUpdate | undefined) ?? {}),
      ...(token.tokenId in detailsByTokenId && { isFromBackend: undefined }),
    };
  } else if (token.tokenId in detailsByTokenId) {
    return {
      ...token,
      ...detailsByTokenId[token.tokenId],
      priceUsd: detailsByTokenId[token.tokenId]?.priceUsd ?? token.priceUsd ?? 0,
      percentChange24h: detailsByTokenId[token.tokenId]?.percentChange24h ?? token.percentChange24h ?? 0,
      isFromBackend: undefined,
      ...(detailsByTokenId[token.tokenId]?.priceUsd !== undefined && { isPriceFromBackend: true }),
    };
  } else {
    return {
      ...token,
      priceUsd: token.priceUsd ?? 0,
      percentChange24h: token.percentChange24h ?? 0,
    };
  }
}

function cacheToken(token: ApiTokenWithPrice) {
  tokensCache.byTokenId[token.tokenId] = token;
  indexTokenAddress(token);
}

function indexTokenAddress({ tokenId, tokenAddress }: ApiTokenWithPrice) {
  if (!tokenAddress) return;

  const addressKey = buildTokenAddressKey(tokenAddress);
  const tokenIds = tokenIdsByAddressKey.get(addressKey);
  if (tokenIds) {
    tokenIds.add(tokenId);
  } else {
    tokenIdsByAddressKey.set(addressKey, new Set([tokenId]));
  }
}

export function getTokensCache() {
  return tokensCache;
}

/** Note that this function may return `undefined` if the token is not found (e.g. pTON) */
export function getTokenById(tokenId: string): ApiTokenWithPrice | undefined {
  return tokensCache.byTokenId[tokenId];
}

export function getTokenByAddress(tokenAddress: string, chain?: ApiChain) {
  if (chain) return getTokenById(buildTokenId(chain, tokenAddress));

  const addressKey = buildTokenAddressKey(tokenAddress);
  const matches = [...tokenIdsByAddressKey.get(addressKey) ?? []].flatMap((tokenId) => {
    const token = getTokenById(tokenId);
    return token?.tokenAddress && buildTokenAddressKey(token.tokenAddress) === addressKey ? [token] : [];
  });

  const matchedToken = matches[0];
  if (!matchedToken || matches.some((token) => token.chain !== matchedToken.chain)) return undefined;

  return matchedToken;
}

export function sendUpdateTokens(onUpdate: OnApiUpdate) {
  if (isTokenUpdatePaused) {
    pendingTokenUpdate = onUpdate;
    return;
  }

  const kind: ApiTokenUpdateKind = !arePricesFresh ? 'fromCache' : lastTokensByTokenId ? 'partial' : 'full';
  const isIncomplete = !hasSentFreshTokens;
  const { tokens, removedTokenIds } = kind === 'partial'
    ? pickChangedTokens(tokensCache.byTokenId, lastTokensByTokenId!)
    : { tokens: tokensCache.byTokenId, removedTokenIds: undefined };
  lastTokensByTokenId = arePricesFresh ? { ...tokensCache.byTokenId } : undefined;
  lastUnpricedTokenIds = arePricesFresh ? new Set(unpricedTokenIds) : undefined;
  if (arePricesFresh) hasSentFreshTokens = true;

  if (kind === 'partial' && isEmptyObject(tokens) && !removedTokenIds?.length) return;

  const includedUnpricedTokenIds = Object.keys(tokens).filter((tokenId) => unpricedTokenIds.has(tokenId));
  onUpdate({
    type: 'updateTokens',
    kind,
    tokens,
    ...(isIncomplete && { isIncomplete }),
    ...(includedUnpricedTokenIds.length && { unpricedTokenIds: includedUnpricedTokenIds }),
    ...(removedTokenIds?.length && { removedTokenIds }),
  });
}

/** Forgets what the UI holds, so that a new UI connection receives the complete token list first */
export function resetLastTokens() {
  lastTokensByTokenId = undefined;
  lastUnpricedTokenIds = undefined;
}

function pickChangedTokens(
  tokensByTokenId: Record<string, ApiTokenWithPrice>,
  sentByTokenId: Record<string, ApiTokenWithPrice>,
) {
  const tokens: Record<string, ApiTokenWithPrice> = {};

  for (const tokenId in tokensByTokenId) {
    const token = tokensByTokenId[tokenId];
    const sentToken = sentByTokenId[tokenId];
    const hasNewPrice = unpricedTokenIds.has(tokenId) !== lastUnpricedTokenIds?.has(tokenId);
    if (!sentToken || hasNewPrice || (sentToken !== token && !areDeepEqual(sentToken, token))) {
      tokens[tokenId] = token;
    }
  }

  const removedTokenIds = Object.keys(sentByTokenId).filter((tokenId) => !(tokenId in tokensByTokenId));

  return { tokens, removedTokenIds };
}

/** Called when a UI connects: holds the sends until its first backend request settles */
export function pauseTokenUpdates() {
  uiGeneration += 1;
  isTokenUpdatePaused = true;
  arePricesFresh = false;
  resetLastTokens();
  pendingTokenUpdate = undefined;
}

export function resumeTokenUpdates() {
  isTokenUpdatePaused = false;

  const onUpdate = pendingTokenUpdate;
  pendingTokenUpdate = undefined;
  if (onUpdate) {
    sendUpdateTokens(onUpdate);
  }
}

/** Caches discovered assets under their complete identities, independently of catalog or discovery order */
export async function updateFetchedTokens(tokens: Omit<ApiTokenWithMaybePrice, 'tokenId'>[], options: {
  signal?: AbortSignal;
  sendUpdate?: NoneToVoidFunction;
  shouldSendUpdate?: boolean;
} = {}) {
  const { signal, sendUpdate, shouldSendUpdate } = options;
  throwIfAborted(signal);
  const tokensWithTokenIds = tokens.map((token): ApiTokenWithMaybePrice => ({
    ...token,
    tokenId: buildTokenId(token.chain, token.tokenAddress),
  }));
  await updateTokens(tokensWithTokenIds, sendUpdate, undefined, shouldSendUpdate);

  return tokensWithTokenIds;
}

function buildTokenAddressKey(address: string) {
  if (Address.isFriendly(address) || Address.isRaw(address)) {
    return Address.parse(address).toString({ bounceable: true, testOnly: false, urlSafe: true });
  }
  return address.startsWith('0x') ? address.toLowerCase() : address;
}
