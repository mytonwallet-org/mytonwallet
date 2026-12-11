import type { ApiCurrencyRates, ApiTokenWithMaybePrice, ApiTokenWithPrice } from '../types';

import { DEFAULT_RETRIES, ETH_USDC_MAINNET } from '../../config';
import { HOUR } from '../../util/dateFormat';
import Deferred from '../../util/Deferred';
import { buildTokenId } from '../../util/tokenId';
import { callBackendGet } from './backend';
import {
  getTokensCache,
  pauseTokenUpdates,
  pickTokensForDetails,
  resetLastTokens,
  resumeTokenUpdates,
  sendUpdateTokens,
  tokensPreload,
  updateTokens,
  updateTokensFromBackend,
} from './tokens';

jest.mock('../db', () => ({
  tokenRepository: {
    bulkPut: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('./backend', () => ({
  callBackendGet: jest.fn().mockImplementation((path: string) => Promise.resolve(path === '/assets/prices'
    ? { catalogVersion: 'empty', prices: {} }
    : { version: 'empty', assets: [] })),
  callBackendPost: jest.fn().mockResolvedValue([]),
}));

const mockFetch = jest.fn();
jest.mock('../../util/ThrottledFetcher', () => ({
  fetchWithThrottledProvider: (...args: unknown[]) => mockFetch(...args),
  getProviderFetchRetryPolicy: () => undefined,
  getRetryAfterMs: () => undefined,
}));
jest.mock('../../util/abortSignal', () => ({
  ...jest.requireActual('../../util/abortSignal'),
  pauseWithAbortSignal: () => Promise.resolve(),
}));
jest.mock('../environment', () => ({ getEnvironment: () => ({ apiHeaders: {} }) }));
jest.mock('./other', () => ({ getClientId: () => 'token-catalog-test' }));

const CURRENCY_RATES: ApiCurrencyRates = { USD: '1', EUR: '0.9', RUB: '90', CNY: '7', BTC: '0.00001', TON: '0.3' };

function makeToken(
  tokenId: string,
  chain: ApiTokenWithPrice['chain'],
  tokenAddress: string,
  rest?: Partial<ApiTokenWithPrice>,
): ApiTokenWithPrice {
  return {
    tokenId,
    chain,
    tokenAddress,
    name: tokenId,
    symbol: tokenId.toUpperCase(),
    decimals: 18,
    priceUsd: 0,
    percentChange24h: 0,
    ...rest,
  };
}

describe('token details payload', () => {
  const held = makeToken(buildTokenId('ton', `0:${'1'.repeat(64)}`), 'ton', `0:${'1'.repeat(64)}`);
  const abandoned = makeToken(buildTokenId('ton', `0:${'2'.repeat(64)}`), 'ton', `0:${'2'.repeat(64)}`);
  const lp = makeToken(buildTokenId('ton', `0:${'3'.repeat(64)}`), 'ton', `0:${'3'.repeat(64)}`, { type: 'lp_token' });
  const unclassifiedLp = makeToken(buildTokenId('ton', `0:${'4'.repeat(64)}`), 'ton', `0:${'4'.repeat(64)}`);
  const published = makeToken(
    buildTokenId('ton', `0:${'5'.repeat(64)}`), 'ton', `0:${'5'.repeat(64)}`, { isFromBackend: true },
  );
  const native = makeToken('ton:native', 'ton', '', { tokenAddress: undefined });

  const backendTokenIds = new Set([published.tokenId]);
  const heldTokenIds = new Set([held.tokenId, lp.tokenId, unclassifiedLp.tokenId, native.tokenId]);
  const allTokens = [held, abandoned, lp, unclassifiedLp, published, native];

  it('requests the held tokens only, LP aside', () => {
    expect(pickTokensForDetails(allTokens, { backendTokenIds, heldTokenIds, maxCount: 100 }))
      .toEqual([held, unclassifiedLp]);
  });

  it('keeps requesting every non-published token when the held ones are unknown', () => {
    expect(pickTokensForDetails(allTokens, { backendTokenIds, maxCount: 100 }))
      .toEqual([held, abandoned, unclassifiedLp]);
  });

  it('requests a token the backend used to publish but stopped', () => {
    const delisted = {
      ...published, tokenId: buildTokenId('ton', `0:${'6'.repeat(64)}`), tokenAddress: `0:${'6'.repeat(64)}`,
    };

    expect(
      pickTokensForDetails([delisted], { backendTokenIds, maxCount: 100 }),
    )
      .toEqual([delisted]);
  });

  it('skips a locally imported token once the backend starts publishing it', () => {
    const adopted = makeToken(published.tokenId, 'ton', `0:${'7'.repeat(64)}`);

    expect(pickTokensForDetails([adopted], { backendTokenIds, maxCount: 100 })).toEqual([]);
  });

  it('never exceeds the cap', () => {
    expect(pickTokensForDetails(allTokens, { backendTokenIds, maxCount: 1 }))
      .toEqual([held]);
  });
});

describe('token updates', () => {
  beforeEach(pauseTokenUpdates);

  it('only sends repeated updates when explicitly requested', async () => {
    const cache = getTokensCache();
    const tokenId = 'ton-event-storm-regression';
    const token = makeToken(tokenId, 'ton', `0:${'8'.repeat(64)}`);
    const previousToken = cache.byTokenId[tokenId];
    const sendUpdate = jest.fn();

    delete cache.byTokenId[tokenId];

    try {
      await updateTokens([token], sendUpdate);
      expect(sendUpdate).toHaveBeenCalledTimes(1);

      sendUpdate.mockClear();
      await updateTokens([{ ...token, name: 'Updated name' }], sendUpdate);
      expect(sendUpdate).not.toHaveBeenCalled();

      await updateTokens([{ ...token, codeHash: 'hash' }], sendUpdate, [], true);
      expect(sendUpdate).toHaveBeenCalledTimes(1);
    } finally {
      if (previousToken) {
        cache.byTokenId[tokenId] = previousToken;
      } else {
        delete cache.byTokenId[tokenId];
      }
    }
  });

  it('keeps updates paused while the initial backend update is unavailable', () => {
    const onUpdate = jest.fn();

    sendUpdateTokens(onUpdate);

    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('coalesces updates until the initial backend update succeeds', () => {
    const firstOnUpdate = jest.fn();
    const latestOnUpdate = jest.fn();

    sendUpdateTokens(firstOnUpdate);
    sendUpdateTokens(latestOnUpdate);

    expect(firstOnUpdate).not.toHaveBeenCalled();
    expect(latestOnUpdate).not.toHaveBeenCalled();

    resumeTokenUpdates();

    expect(firstOnUpdate).not.toHaveBeenCalled();
    expect(latestOnUpdate).toHaveBeenCalledTimes(1);
    expect(latestOnUpdate).toHaveBeenCalledWith(expect.objectContaining({
      type: 'updateTokens',
      kind: 'fromCache',
    }));
  });

  it('sends updates immediately after the initial backend update succeeds', () => {
    const onUpdate = jest.fn();
    resumeTokenUpdates();

    sendUpdateTokens(onUpdate);

    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it('sends only the tokens changed since the previous fresh-price update', async () => {
    const onUpdate = jest.fn();
    const cache = getTokensCache();
    const tokenId = buildTokenId('ton', `0:${'9'.repeat(64)}`);
    const lastTokens = () => onUpdate.mock.calls[onUpdate.mock.calls.length - 1][0].tokens;

    tokensPreload.resolve();
    resumeTokenUpdates();
    await updateTokens([makeToken(tokenId, 'ton', `0:${'9'.repeat(64)}`, { priceUsd: 1 })]);
    await updateTokensFromBackend(onUpdate);
    expect(lastTokens()).toBe(cache.byTokenId);
    expect(onUpdate.mock.calls[0][0].kind).toBe('full');

    onUpdate.mockClear();
    await updateTokens(
      [makeToken(tokenId, 'ton', `0:${'9'.repeat(64)}`, { priceUsd: 2 })],
      () => sendUpdateTokens(onUpdate),
      [],
      true,
    );
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(Object.keys(lastTokens())).toEqual([tokenId]);
    expect(onUpdate.mock.calls[0][0].kind).toBe('partial');

    onUpdate.mockClear();
    sendUpdateTokens(onUpdate);
    expect(onUpdate).not.toHaveBeenCalled();

    resetLastTokens();
    sendUpdateTokens(onUpdate);
    expect(lastTokens()).toBe(cache.byTokenId);
    expect(onUpdate.mock.calls[0][0].kind).toBe('full');
  });

  it('sends removed token tokenIds in partial updates', async () => {
    const onUpdate = jest.fn();
    const cache = getTokensCache();
    const tokenId = buildTokenId('ton', `0:${'b'.repeat(64)}`);
    const previousToken = cache.byTokenId[tokenId];

    try {
      tokensPreload.resolve();
      resumeTokenUpdates();
      await updateTokens([makeToken(tokenId, 'ton', `0:${'b'.repeat(64)}`)]);
      await updateTokensFromBackend(onUpdate);
      onUpdate.mockClear();
      delete cache.byTokenId[tokenId];

      sendUpdateTokens(onUpdate);

      expect(onUpdate).toHaveBeenCalledWith({
        type: 'updateTokens',
        kind: 'partial',
        tokens: {},
        removedTokenIds: [tokenId],
      });
    } finally {
      if (previousToken) {
        cache.byTokenId[tokenId] = previousToken;
      } else {
        delete cache.byTokenId[tokenId];
      }
      resetLastTokens();
    }
  });
});

describe('token updates across a UI reconnect', () => {
  const cache = getTokensCache();
  const tokenId = buildTokenId('ton', `0:${'a'.repeat(64)}`);
  const previousToken = cache.byTokenId[tokenId];
  const closedOnUpdate = jest.fn();
  const onUpdate = jest.fn();
  const respond = (index: number, priceUsd: number) => {
    resolvers[index]({ catalogVersion: 'reconnect', prices: { [tokenId]: [priceUsd, 0] } });
  };
  let resolvers: ((prices: { catalogVersion: string; prices: Record<string, [number, number]> }) => void)[];
  let closedRequest: Promise<void>;
  let request: Promise<void>;

  beforeEach(() => {
    resolvers = [];
    (callBackendGet as jest.Mock).mockImplementation((path: string) => {
      if (path === '/assets/prices') return new Promise((resolve) => resolvers.push(resolve));
      return Promise.resolve({ version: 'reconnect', assets: [makeToken(tokenId, 'ton', `0:${'a'.repeat(64)}`)] });
    });
    tokensPreload.resolve();
    pauseTokenUpdates();
    closedRequest = updateTokensFromBackend(closedOnUpdate);
    pauseTokenUpdates();
    request = updateTokensFromBackend(onUpdate);
  });

  afterEach(() => {
    (callBackendGet as jest.Mock).mockImplementation((path: string) => Promise.resolve(path === '/assets/prices'
      ? { catalogVersion: 'empty', prices: {} }
      : { version: 'empty', assets: [] }));
    closedOnUpdate.mockClear();
    onUpdate.mockClear();
    if (previousToken) {
      cache.byTokenId[tokenId] = previousToken;
    } else {
      delete cache.byTokenId[tokenId];
    }
    resetLastTokens();
  });

  it('sends the full list to the new UI when the request of the closed one finishes first', async () => {
    respond(0, 1);
    await closedRequest;
    resumeTokenUpdates();
    respond(1, 1);
    await request;
    resumeTokenUpdates();

    expect(closedOnUpdate).not.toHaveBeenCalled();
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onUpdate.mock.calls[0][0].kind).toBe('full');
  });

  it('drops the response of the closed UI request when it arrives after the current one', async () => {
    respond(1, 2);
    await request;
    resumeTokenUpdates();
    respond(0, 1);
    await closedRequest;
    resumeTokenUpdates();
    sendUpdateTokens(onUpdate);

    expect(closedOnUpdate).not.toHaveBeenCalled();
    expect(cache.byTokenId[tokenId].priceUsd).toBe(2);
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onUpdate.mock.calls[0][0].tokens[tokenId].priceUsd).toBe(2);
  });
});

describe('backend token catalog and prices', () => {
  let sdk: typeof import('./tokens');
  let backend: typeof import('./backend');
  type Reply = { body: unknown; status?: number; error?: Error; pending?: Promise<void> };
  let replies: Record<string, Reply>;
  const token = makeToken('catalog-token', 'ton', 'catalog-address', { priceUsd: 2, percentChange24h: 3 });
  const { priceUsd, percentChange24h, ...catalogToken } = token;

  beforeEach(() => {
    jest.useFakeTimers();
    mockFetch.mockReset();
    jest.isolateModules(() => {
      sdk = jest.requireActual('./tokens');
      backend = jest.requireActual('./backend');
      jest.requireMock('./backend').callBackendGet.mockImplementation(backend.callBackendGet);
    });
    sdk.tokensPreload.resolve();
    replies = {
      '/assets/prices': { body: { catalogVersion: 'v1', prices: { [token.tokenId]: [priceUsd, percentChange24h] } } },
      '/assets/catalog': { body: { version: 'v1', assets: [catalogToken] } },
      '/assets': { body: [token] },
    };
    mockFetch.mockImplementation(async (url: string | URL) => {
      const reply = replies[new URL(url).pathname];
      if (!reply) throw new Error(`Unexpected backend URL: ${url}`);
      if (reply.error) throw reply.error;
      await reply.pending;
      const status = reply.status ?? 200;
      return {
        status,
        ok: status >= 200 && status < 300,
        json: () => Promise.resolve(JSON.parse(JSON.stringify(reply.body))),
        headers: { get: () => undefined },
      };
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('requests prices on every update and the unchanged catalog only once', async () => {
    replies['/assets/prices'].body = { ...replies['/assets/prices'].body as object, rates: CURRENCY_RATES };
    const onCurrencyRates = jest.fn();
    for (let i = 0; i < 4; i++) {
      await sdk.updateTokensFromBackend(jest.fn(), { langCode: 'en' }, onCurrencyRates);
    }

    expect(requestCount('/assets/prices')).toBe(4);
    expect(onCurrencyRates.mock.calls).toEqual(Array.from({ length: 4 }, () => [CURRENCY_RATES]));
    expect(requestCount('/assets/catalog')).toBe(1);
    expect(requestCount('/assets')).toBe(0);
    const urls = mockFetch.mock.calls.map(([url]) => new URL(url));
    expect(urls.filter((url) => url.pathname === '/assets/prices').every((url) => !url.search)).toBe(true);
    expect(urls.find((url) => url.pathname === '/assets/catalog')?.searchParams.get('langCode')).toBe('en');
  });

  it.each([
    undefined,
    'invalid',
    { USD: '1' },
    { ...CURRENCY_RATES, EUR: 0.9 },
  ])('reports unavailable currency rates for a missing or malformed prices field: %p', async (rates) => {
    replies['/assets/prices'].body = { ...replies['/assets/prices'].body as object, rates };
    const onCurrencyRates = jest.fn();

    await sdk.updateTokensFromBackend(jest.fn(), {}, onCurrencyRates);

    expect(onCurrencyRates.mock.calls).toEqual([[undefined]]);
  });

  it('rejects an undefined prices response without reporting valid rates', async () => {
    jest.requireMock('./backend').callBackendGet.mockResolvedValueOnce(undefined);
    const onCurrencyRates = jest.fn();

    await expect(sdk.updateTokensFromBackend(jest.fn(), {}, onCurrencyRates)).rejects.toThrow(TypeError);

    expect(onCurrencyRates).not.toHaveBeenCalled();
  });

  it('refreshes the catalog once for a new version and once for a new language', async () => {
    await sdk.fetchBackendTokens('en');
    replies['/assets/prices'].body = { catalogVersion: 'v2', prices: {} };
    replies['/assets/catalog'].body = { version: 'v2', assets: [catalogToken] };
    await sdk.fetchBackendTokens('en');
    await sdk.fetchBackendTokens('en');
    expect(requestCount('/assets/catalog')).toBe(2);

    replies['/assets/catalog'].body = { version: 'v2', assets: [{ ...catalogToken, localizedName: 'Localized' }] };
    expect((await sdk.fetchBackendTokens('ru'))[0].localizedName).toBe('Localized');
    await sdk.fetchBackendTokens('ru');
    expect(requestCount('/assets/catalog')).toBe(3);
    expect(mockFetch.mock.calls.map(([url]) => new URL(url))
      .filter((url) => url.pathname === '/assets/catalog').map((url) => url.searchParams.get('langCode')))
      .toEqual(['en', 'en', 'ru']);
    expect(requestCount('/assets')).toBe(0);
  });

  it('joins the legacy token fields and preserves UI handling of absent prices and null changes', async () => {
    const assets = [
      catalogToken, { ...catalogToken, tokenId: 'null-change' }, { ...catalogToken, tokenId: 'unpriced' },
    ];
    const legacyTokens: ApiTokenWithMaybePrice[] = [
      { ...token, precision: 2 },
      { ...assets[1], priceUsd: 4, percentChange24h: undefined, precision: 2 },
      { ...assets[2], priceUsd: undefined, percentChange24h: undefined },
    ];
    replies['/assets/catalog'].body = { version: 'v1', assets };
    replies['/assets/prices'].body = {
      catalogVersion: 'v1',
      // eslint-disable-next-line no-null/no-null
      prices: { [token.tokenId]: [2, 3], 'null-change': [4, null], 'unknown-tokenId': [99, 1] },
    };
    // JSON null from the legacy endpoint follows the same nullish merge path as an absent change
    replies['/assets'].body = legacyTokens.map((item) => (
      // eslint-disable-next-line no-null/no-null
      item.tokenId === 'null-change' ? { ...item, percentChange24h: null } : item
    ));

    const joined = await sdk.fetchBackendTokens();
    expect(joined).toStrictEqual(legacyTokens);
    const legacy = await backend.callBackendGet<ApiTokenWithPrice[]>('/assets');
    for (const item of legacy) {
      item.isFromBackend = true;
      item.isPriceFromBackend = item.priceUsd !== undefined;
    }
    await sdk.updateTokens([makeToken('null-change', 'ton', 'catalog-address', { percentChange24h: 7 })]);
    await sdk.updateTokens(legacy);
    const expected = legacy.map(({ tokenId }) => sdk.getTokensCache().byTokenId[tokenId]);
    await sdk.updateTokensFromBackend(jest.fn());
    expect(legacy.map(({ tokenId }) => sdk.getTokensCache().byTokenId[tokenId])).toEqual(expected);
    expect(sdk.getTokensCache().byTokenId['null-change'].percentChange24h).toBe(7);
    expect(sdk.getTokensCache().byTokenId.unpriced.isPriceFromBackend).toBe(false);
    expect(sdk.getTokensCache().byTokenId['unknown-tokenId']).toBeUndefined();
  });

  it.each(['/assets/prices', '/assets/catalog'])('uses legacy data for one hour after a 404 from %s', async (
    path,
  ) => {
    replies[path] = { body: { error: 'Not found' }, status: 404 };
    expect(await sdk.fetchBackendTokens('ru')).toEqual([token]);
    expect(requestCount(path)).toBe(1);
    const pricesCount = requestCount('/assets/prices');
    const catalogCount = requestCount('/assets/catalog');
    await jest.advanceTimersByTimeAsync(HOUR - 1);
    const onCurrencyRates = jest.fn();
    expect(await sdk.fetchBackendTokens('ru', onCurrencyRates)).toEqual([token]);
    expect(onCurrencyRates.mock.calls).toEqual([[undefined]]);
    expect(requestCount('/assets/prices')).toBe(pricesCount);
    expect(requestCount('/assets/catalog')).toBe(catalogCount);
    expect(requestCount('/assets')).toBe(2);

    replies['/assets/prices'] = { body: { catalogVersion: 'v2', prices: {} } };
    replies['/assets/catalog'] = { body: { version: 'v2', assets: [catalogToken] } };
    await jest.advanceTimersByTimeAsync(1);
    await sdk.fetchBackendTokens('ru');
    expect(requestCount('/assets/prices')).toBe(pricesCount + 1);
    expect(requestCount('/assets/catalog')).toBe(catalogCount + 1);
    expect(requestCount('/assets')).toBe(2);
  });

  it.each(['network', '500'])('keeps the cold catalog after a prices %s failure and settles preload', async (
    failure,
  ) => {
    replies['/assets/prices'] = failure === 'network'
      ? { body: {}, error: new Error('Offline') }
      : { body: { error: 'Server unavailable' }, status: 500 };
    sdk.pauseTokenUpdates();
    const onUpdate = jest.fn();
    const onCurrencyRates = jest.fn();
    await expect(sdk.updateTokensFromBackend(onUpdate, {}, onCurrencyRates)).rejects.toMatchObject({
      statusCode: failure === 'network' ? undefined : 500,
    });
    expect(onUpdate).not.toHaveBeenCalled();
    expect(onCurrencyRates).not.toHaveBeenCalled();
    expect(requestCount('/assets/prices')).toBe(DEFAULT_RETRIES);
    expect(requestCount('/assets/catalog')).toBe(1);
    expect(requestCount('/assets')).toBe(0);

    replies['/assets/prices'] = { body: { catalogVersion: 'v1', prices: {} } };
    await sdk.updateTokensFromBackend(onUpdate);
    expect(requestCount('/assets/prices')).toBe(DEFAULT_RETRIES + 1);
    expect(requestCount('/assets/catalog')).toBe(1);
  });

  it('shares an in-flight catalog between parallel updates', async () => {
    const pending = new Deferred();
    const requested = new Deferred();
    replies['/assets/catalog'].pending = pending.promise;
    replies['/assets/prices'].body = { ...replies['/assets/prices'].body as object, rates: CURRENCY_RATES };
    const onCurrencyRates = jest.fn();
    const fetch = mockFetch.getMockImplementation()!;
    mockFetch.mockImplementation((url: string | URL, ...args: unknown[]) => {
      if (new URL(url).pathname === '/assets/catalog') requested.resolve();
      return fetch(url, ...args);
    });
    const first = sdk.updateTokensFromBackend(jest.fn(), { langCode: 'en' }, onCurrencyRates);
    const second = sdk.updateTokensFromBackend(jest.fn(), { langCode: 'en' }, onCurrencyRates);
    await requested.promise;
    await jest.advanceTimersByTimeAsync(0);
    expect(requestCount('/assets/prices')).toBe(2);
    expect(requestCount('/assets/catalog')).toBe(1);
    expect(onCurrencyRates.mock.calls).toEqual([[CURRENCY_RATES], [CURRENCY_RATES]]);
    pending.resolve();
    await Promise.all([first, second]);
    expect(requestCount('/assets/catalog')).toBe(1);
  });

  it('starts a cold catalog request before the pending prices respond', async () => {
    const pending = new Deferred();
    replies['/assets/prices'].pending = pending.promise;
    const request = sdk.fetchBackendTokens('en');
    await jest.advanceTimersByTimeAsync(0);

    expect(requestCount('/assets/prices')).toBe(1);
    expect(requestCount('/assets/catalog')).toBe(1);

    pending.resolve();
    expect(await request).toEqual([{ ...token, precision: 2 }]);
  });

  it('uses legacy after prices return 404 even when the parallel catalog rejects later', async () => {
    const pending = new Deferred();
    const onUnhandledRejection = jest.fn();
    process.on('unhandledRejection', onUnhandledRejection);
    replies['/assets/prices'] = { body: { error: 'Not found' }, status: 404 };
    replies['/assets/catalog'].pending = pending.promise;

    try {
      const request = sdk.fetchBackendTokens('en');
      const result = expect(request).resolves.toEqual([token]);
      await jest.advanceTimersByTimeAsync(0);
      expect(requestCount('/assets/prices')).toBe(1);
      expect(requestCount('/assets/catalog')).toBe(1);
      pending.reject(new Error('Offline'));
      await result;
      await jest.advanceTimersByTimeAsync(0);

      expect(onUnhandledRejection).not.toHaveBeenCalled();
      expect(requestCount('/assets/catalog')).toBe(DEFAULT_RETRIES);
      expect(requestCount('/assets')).toBe(1);
      await sdk.fetchBackendTokens('en');
      expect(requestCount('/assets/prices')).toBe(1);
      expect(requestCount('/assets/catalog')).toBe(DEFAULT_RETRIES);
      expect(requestCount('/assets')).toBe(2);
    } finally {
      process.off('unhandledRejection', onUnhandledRejection);
    }
  });

  it('accepts a different catalog version and checks it again on the next call', async () => {
    replies['/assets/catalog'].body = { version: 'other-pod', assets: [catalogToken] };
    expect(await sdk.fetchBackendTokens()).toStrictEqual([{
      ...catalogToken, priceUsd: undefined, percentChange24h: undefined,
    }]);
    replies['/assets/catalog'].body = { version: 'v1', assets: [catalogToken] };
    await sdk.fetchBackendTokens();
    await sdk.fetchBackendTokens();
    expect(requestCount('/assets/catalog')).toBe(2);
  });

  it('uses a same-language catalog after a refresh failure and retries its version on the next call', async () => {
    await sdk.fetchBackendTokens('en');
    replies['/assets/prices'].body = { catalogVersion: 'v2', prices: { [token.tokenId]: [5, 6] } };
    replies['/assets/catalog'].error = new Error('Offline');
    expect(await sdk.fetchBackendTokens('en')).toStrictEqual([{
      ...catalogToken, priceUsd: undefined, percentChange24h: undefined,
    }]);
    expect(requestCount('/assets/catalog')).toBe(1 + DEFAULT_RETRIES);
    delete replies['/assets/catalog'].error;
    replies['/assets/catalog'].body = { version: 'v2', assets: [catalogToken] };
    await sdk.fetchBackendTokens('en');
    expect(requestCount('/assets/catalog')).toBe(2 + DEFAULT_RETRIES);
    expect(requestCount('/assets')).toBe(0);
  });

  it('loads the catalog of a new swap policy again on the next call when its load failed', async () => {
    replies['/assets/prices'].body = { ...replies['/assets/prices'].body as object, swapPolicyVersion: 'p1' };
    await sdk.fetchBackendTokens('en');
    replies['/assets/prices'].body = { ...replies['/assets/prices'].body as object, swapPolicyVersion: 'p2' };
    replies['/assets/catalog'].error = new Error('Offline');
    await sdk.fetchBackendTokens('en');
    expect(requestCount('/assets/catalog')).toBe(1 + DEFAULT_RETRIES);

    delete replies['/assets/catalog'].error;
    await sdk.fetchBackendTokens('en');
    expect(requestCount('/assets/catalog')).toBe(2 + DEFAULT_RETRIES);
    await sdk.fetchBackendTokens('en');
    expect(requestCount('/assets/catalog')).toBe(2 + DEFAULT_RETRIES);
  });

  it('sends the SDK entry price with catalog swap assets without changing their market price', async () => {
    replies['/assets/prices'].body = {
      catalogVersion: 'v1', prices: { [ETH_USDC_MAINNET.tokenId]: [0.999, 0] }, swapPolicyVersion: 'p1',
    };
    replies['/assets/catalog'].body = { version: 'v1', assets: [ETH_USDC_MAINNET] };
    const onUpdate = jest.fn();
    sdk.resumeTokenUpdates();

    await sdk.updateTokensFromBackend(onUpdate);

    expect(onUpdate).toHaveBeenCalledWith({
      type: 'updateSwapTokens',
      tokens: { [ETH_USDC_MAINNET.tokenId]: expect.objectContaining({ priceUsd: 0.999, priceUsdForTrade: 1 }) },
    });
  });

  it.each([undefined, 'en'])('rejects a catalog failure without a cached ru catalog (cached language: %s)', async (
    langCode,
  ) => {
    if (langCode) await sdk.fetchBackendTokens(langCode);
    replies['/assets/catalog'].error = new Error('Offline');
    const onUpdate = jest.fn();
    await expect(sdk.updateTokensFromBackend(onUpdate, { langCode: 'ru' })).rejects.toThrow('Offline');
    expect(onUpdate).not.toHaveBeenCalled();
    expect(requestCount('/assets')).toBe(0);
  });

  function requestCount(path: string) {
    return mockFetch.mock.calls.filter(([url]) => new URL(url).pathname === path).length;
  }
});
