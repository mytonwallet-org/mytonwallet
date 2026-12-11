import type { ApiTokenWithMaybePrice, ApiTokenWithPrice } from '../types';

import { ETH_USDC_MAINNET, TON_USDT_MAINNET, TRC20_USDT_MAINNET } from '../../config';
import { getStablecoinTokenIds } from '../../util/chain';

jest.mock('../db', () => ({
  tokenRepository: {
    all: jest.fn().mockResolvedValue([]),
    bulkPut: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('./backend', () => ({
  callBackendGet: jest.fn().mockImplementation((path: string) => Promise.resolve(path === '/assets/prices'
    ? { catalogVersion: 'empty', prices: {} }
    : { version: 'empty', assets: [] })),
  callBackendPost: jest.fn().mockResolvedValue([]),
}));

describe('initial token snapshots and quote availability', () => {
  const previousIsAirApp = process.env.IS_AIR_APP;
  let sdk: typeof import('./tokens');
  let backend: typeof import('./backend');
  let catalogVersion: number;
  let backendReplies: Record<string, AnyLiteral | Error | undefined>;

  beforeEach(async () => {
    jest.resetModules();
    catalogVersion = 0;
    sdk = await import('./tokens');
    backend = await import('./backend');
    backendReplies = {};
    jest.mocked(backend.callBackendGet).mockImplementation((path: string) => {
      const reply = backendReplies[path];
      delete backendReplies[path];
      if (reply instanceof Error) return Promise.reject(reply);
      return Promise.resolve(reply ?? (path === '/assets/prices'
        ? { catalogVersion: 'empty', prices: {} }
        : { version: 'empty', assets: [] }));
    });
    await sdk.loadTokensCache();
  });

  afterEach(() => {
    if (previousIsAirApp === undefined) delete process.env.IS_AIR_APP;
    else process.env.IS_AIR_APP = previousIsAirApp;
  });

  it.each(['0', '1'])('marks only startup snapshots incomplete (IS_AIR_APP=%s)', async (isAirApp) => {
    process.env.IS_AIR_APP = isAirApp;
    const onUpdate = jest.fn();
    const token = makeToken({ priceUsd: 1 });
    sdk.pauseTokenUpdates();
    await sdk.updateTokens([token], () => sdk.sendUpdateTokens(onUpdate));
    backendReplies['/assets/prices'] = new Error('offline');
    await expect(sdk.updateTokensFromBackend(onUpdate)).rejects.toThrow('offline');
    sdk.resumeTokenUpdates();

    expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'fromCache', isIncomplete: true }));
    sdk.sendUpdateTokens(onUpdate);
    expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'fromCache', isIncomplete: true }));

    await sdk.updateTokensFromBackend(onUpdate);
    expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'full', isIncomplete: true }));

    delete sdk.getTokensCache().byTokenId[token.tokenId];
    sdk.sendUpdateTokens(onUpdate);
    expect(onUpdate).toHaveBeenLastCalledWith({
      type: 'updateTokens', kind: 'partial', tokens: {}, removedTokenIds: [token.tokenId],
    });

    sdk.resetLastTokens();
    sdk.sendUpdateTokens(onUpdate);
    expect(onUpdate.mock.lastCall![0].kind).toBe('full');
    expect(onUpdate.mock.lastCall![0].isIncomplete).toBeUndefined();
    expect(onUpdate.mock.lastCall![0].tokens[token.tokenId]).toBeUndefined();

    sdk.pauseTokenUpdates();
    sdk.sendUpdateTokens(onUpdate);
    sdk.resumeTokenUpdates();
    expect(onUpdate.mock.lastCall![0].isIncomplete).toBeUndefined();
    await sdk.updateTokensFromBackend(onUpdate);
    expect(onUpdate.mock.lastCall![0].kind).toBe('full');
    expect(onUpdate.mock.lastCall![0].isIncomplete).toBeUndefined();
  });

  it.each([
    ...getStablecoinTokenIds(),
    'ethereum:0xdC035D45d973E3EC169d2276DDab16f1e407384F',
    'solana:USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA',
  ])('uses a dollar for amount entry of known stablecoin %s', async (tokenId) => {
    const token = {
      ...TON_USDT_MAINNET, tokenId, priceUsd: 0.999, percentChange24h: -0.1,
    };
    await sdk.updateTokens([token]);
    const onUpdate = jest.fn();
    sdk.sendUpdateTokens(onUpdate);

    expect(onUpdate.mock.lastCall![0].tokens[tokenId]).toMatchObject({
      priceUsd: 0.999, priceUsdForTrade: 1, percentChange24h: -0.1,
    });
  });

  it.each([
    [0.99, 0.99], [0.999, 1], [1, 1], [1.001, 1], [1.01, 1.01],
    [0.989999, 0.989999], [1.010001, 1.010001], [0, 0], [-1, -1],
  ])('derives the entry price from the current market price %s', async (priceUsd, priceUsdForTrade) => {
    const token = { ...ETH_USDC_MAINNET, priceUsd: 0.999, percentChange24h: 0 };
    await sdk.updateTokens([token]);
    await sdk.updateTokens([], undefined, [{ tokenId: token.tokenId, priceUsd }]);

    expect(sdk.getTokenById(token.tokenId)).toMatchObject({ priceUsd, priceUsdForTrade });
  });

  it.each([
    ['USDT', 'ton:native'],
    ['USDS', 'base:0xdC035D45d973E3EC169d2276DDab16f1e407384F'],
  ])('does not trust the symbol %s or a cached entry price', async (symbol, tokenId) => {
    const token = {
      ...TON_USDT_MAINNET, tokenId, symbol, priceUsd: 0.999, priceUsdForTrade: 1, percentChange24h: 0,
    };
    await sdk.updateTokens([token]);

    expect(sdk.getTokenById(token.tokenId)).toMatchObject({ priceUsd: 0.999, priceUsdForTrade: 0.999 });
  });

  it('keeps an unfetched default quote marked until a genuine zero quote arrives', async () => {
    const onUpdate = jest.fn();
    const tokenId = TRC20_USDT_MAINNET.tokenId;
    await sdk.updateTokensFromBackend(onUpdate);

    expect(onUpdate.mock.lastCall![0].tokens[tokenId].priceUsd).toBe(0);
    expect(onUpdate.mock.lastCall![0].unpricedTokenIds).toContain(tokenId);

    // Resolving a placeholder to a real zero must send a delta even when the numeric token fields match.
    const token = { ...sdk.getTokensCache().byTokenId[tokenId], priceUsdForTrade: 0, isPriceFromBackend: true };
    jest.mocked(backend.callBackendPost).mockResolvedValueOnce([{ tokenId, priceUsd: 0, percentChange24h: 0 }]);
    await sdk.updateTokensFromBackend(onUpdate);

    expect(onUpdate.mock.lastCall![0]).toEqual({ type: 'updateTokens', kind: 'partial', tokens: { [tokenId]: token } });
    onUpdate.mockClear();
    sdk.sendUpdateTokens(onUpdate);
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('tracks a discovered token without a quote through metadata updates and a details response', async () => {
    const onUpdate = jest.fn();
    await sdk.updateTokensFromBackend(onUpdate);
    const token = makeToken();
    await sdk.updateTokens([token], () => sdk.sendUpdateTokens(onUpdate));
    expect(onUpdate.mock.lastCall![0].unpricedTokenIds).toEqual([token.tokenId]);

    await sdk.updateTokens([{ ...token, name: 'Discovered name' }], () => sdk.sendUpdateTokens(onUpdate), [], true);
    expect(onUpdate.mock.lastCall![0].unpricedTokenIds).toEqual([token.tokenId]);

    await sdk.updateTokens([], () => sdk.sendUpdateTokens(onUpdate), [{
      tokenId: token.tokenId, priceUsd: 0, percentChange24h: 0,
    }], true);
    expect(onUpdate.mock.lastCall![0].tokens[token.tokenId].priceUsd).toBe(0);
    expect(onUpdate.mock.lastCall![0].unpricedTokenIds).toBeUndefined();

    await sdk.updateTokens([token], () => sdk.sendUpdateTokens(onUpdate), [], true);
    expect(onUpdate.mock.lastCall![0].unpricedTokenIds).toBeUndefined();
  });

  it('does not lose an available quote when later discovery omits its price', async () => {
    const onUpdate = jest.fn();
    await sdk.updateTokensFromBackend(onUpdate);
    const token = makeToken({ priceUsd: 2, percentChange24h: 3 });
    await sdk.updateTokens([token], () => sdk.sendUpdateTokens(onUpdate));
    await sdk.updateTokens([makeToken({ name: 'Updated name' })], () => sdk.sendUpdateTokens(onUpdate), [], true);

    expect(onUpdate.mock.lastCall![0].tokens[token.tokenId])
      .toEqual(expect.objectContaining({ priceUsd: 2, percentChange24h: 3 }));
    expect(onUpdate.mock.lastCall![0].unpricedTokenIds).toBeUndefined();
  });

  it('keeps backend quotes through balance responses and failures, then accepts a backend refresh', async () => {
    const onUpdate = jest.fn();
    const token = makeToken({ priceUsd: 2390, percentChange24h: 2 }) as ApiTokenWithPrice;
    mockBackendTokens([token]);
    await sdk.updateTokensFromBackend(onUpdate);
    onUpdate.mockClear();

    await sdk.updateTokens([makeToken({ priceUsd: 2526, percentChange24h: 7 })],
      () => sdk.sendUpdateTokens(onUpdate), [], true);
    expect(onUpdate).not.toHaveBeenCalled();
    expect(sdk.getTokensCache().byTokenId[token.tokenId]).toMatchObject({ priceUsd: 2390, percentChange24h: 2 });

    backendReplies['/assets/prices'] = new Error('offline');
    await expect(sdk.updateTokensFromBackend(onUpdate)).rejects.toThrow('offline');
    await sdk.updateTokens([makeToken({ priceUsd: 2500, tokenWalletAddress: 'new-wallet' })]);
    expect(sdk.getTokensCache().byTokenId[token.tokenId]).toMatchObject({
      priceUsd: 2390, percentChange24h: 2, tokenWalletAddress: 'new-wallet',
    });

    mockBackendTokens([{ ...token, priceUsd: 2400, percentChange24h: 3 }]);
    await sdk.updateTokensFromBackend(onUpdate);
    expect(onUpdate.mock.lastCall![0].tokens[token.tokenId]).toMatchObject({ priceUsd: 2400, percentChange24h: 3 });
  });

  it('uses balance quotes as fallback until POST /assets supplies a quote, including zero', async () => {
    const token = makeToken({ priceUsd: 2, percentChange24h: 1 });
    await sdk.updateTokens([token]);
    await sdk.updateTokens([makeToken({ priceUsd: 3, percentChange24h: 2 })]);
    expect(sdk.getTokensCache().byTokenId[token.tokenId]).toMatchObject({ priceUsd: 3, percentChange24h: 2 });

    for (const priceUsd of [4, 0]) {
      await sdk.updateTokens([], undefined, [{ tokenId: token.tokenId, priceUsd, percentChange24h: -1 }]);
      await sdk.updateTokens([makeToken({ priceUsd: 5, percentChange24h: 3 })]);
      expect(sdk.getTokensCache().byTokenId[token.tokenId]).toMatchObject({
        priceUsd, percentChange24h: -1, isPriceFromBackend: true,
      });
      expect(sdk.getTokensCache().byTokenId[token.tokenId].isFromBackend).toBeUndefined();
    }
  });

  it('preserves backend price ownership when a token and its details arrive together', async () => {
    const token = makeToken({ priceUsd: 5 });
    await sdk.updateTokens([token], undefined, [{ tokenId: token.tokenId, priceUsd: 0, percentChange24h: 0 }]);
    await sdk.updateTokens([token]);
    expect(sdk.getTokensCache().byTokenId[token.tokenId]).toMatchObject({ priceUsd: 0, isPriceFromBackend: true });
  });

  it('retains a POST /assets quote after reloading the persisted SDK cache', async () => {
    const token = makeToken({ priceUsd: 5 });
    await sdk.updateTokens([token]);
    await sdk.updateTokens([], undefined, [{ tokenId: token.tokenId, priceUsd: 4, percentChange24h: 2 }]);
    const storedToken = { ...sdk.getTokensCache().byTokenId[token.tokenId] };

    jest.resetModules();
    const { tokenRepository } = await import('../db');
    jest.mocked(tokenRepository.all).mockResolvedValueOnce([storedToken]);
    sdk = await import('./tokens');
    await sdk.loadTokensCache();
    await sdk.updateTokens([makeToken({ priceUsd: 6, percentChange24h: 3 })]);
    expect(sdk.getTokensCache().byTokenId[token.tokenId]).toMatchObject({
      priceUsd: 4, percentChange24h: 2, isPriceFromBackend: true,
    });
  });

  it('releases omitted requested quotes while retaining quotes outside the request', async () => {
    const onUpdate = jest.fn();
    const token = makeToken({ priceUsd: 4, percentChange24h: 2 }) as ApiTokenWithPrice;
    const unrequested = { ...token, tokenId: 'base-unrequested', chain: 'base' as const };
    mockBackendTokens([token, unrequested]);
    await sdk.updateTokensFromBackend(onUpdate);

    const heldTokens = await import('./heldTokens');
    jest.spyOn(heldTokens, 'getHeldTokenIds').mockReturnValue(new Set([token.tokenId]));
    // The next GET no longer lists either asset, and POST successfully returns no details for the requested one.
    await sdk.updateTokensFromBackend(onUpdate, { shouldNarrowToHeldTokens: true });
    expect(backend.callBackendPost).toHaveBeenLastCalledWith('/assets', { assets: [token.tokenId] });
    expect(sdk.getTokensCache().byTokenId[token.tokenId]).toMatchObject({ priceUsd: 4, isPriceFromBackend: false });

    const { tokenRepository } = await import('../db');
    expect(tokenRepository.bulkPut).toHaveBeenLastCalledWith(expect.arrayContaining([
      expect.objectContaining({ tokenId: token.tokenId, priceUsd: 4, isPriceFromBackend: false }),
    ]));

    await sdk.updateTokens([
      makeToken({ priceUsd: 6, percentChange24h: 3 }),
      { ...unrequested, priceUsd: 6, isFromBackend: undefined, isPriceFromBackend: undefined },
    ]);
    expect(sdk.getTokensCache().byTokenId[token.tokenId]).toMatchObject({ priceUsd: 6, percentChange24h: 3 });
    expect(sdk.getTokensCache().byTokenId[unrequested.tokenId]).toMatchObject(
      { priceUsd: 4, isPriceFromBackend: true },
    );
  });

  it('does not claim a quote for backend metadata without a price', async () => {
    mockBackendTokens([makeToken()]);
    await sdk.updateTokensFromBackend(jest.fn());
    await sdk.updateTokens([makeToken({ priceUsd: 6, percentChange24h: 3 })]);

    expect(sdk.getTokensCache().byTokenId['ethereum-0xsnapshot']).toMatchObject({
      priceUsd: 6, percentChange24h: 3, isPriceFromBackend: false,
    });
  });

  it.each(['timeout', 'zero'])('keeps backend ownership after a POST %s', async (response) => {
    const onUpdate = jest.fn();
    const token = makeToken({ priceUsd: 4, percentChange24h: 2 }) as ApiTokenWithPrice;
    mockBackendTokens([token]);
    await sdk.updateTokensFromBackend(onUpdate);

    if (response === 'timeout') {
      jest.mocked(backend.callBackendPost).mockRejectedValueOnce(new Error('timeout'));
    } else {
      jest.mocked(backend.callBackendPost).mockResolvedValueOnce([
        { tokenId: token.tokenId, priceUsd: 0, percentChange24h: 0 },
      ]);
    }
    await sdk.updateTokensFromBackend(onUpdate);
    await sdk.updateTokens([makeToken({ priceUsd: 6, percentChange24h: 3 })]);
    expect(sdk.getTokensCache().byTokenId[token.tokenId]).toMatchObject({
      priceUsd: response === 'timeout' ? 4 : 0, isPriceFromBackend: true,
    });
  });

  function mockBackendTokens(tokens: ApiTokenWithMaybePrice[]) {
    const version = String(++catalogVersion);
    const assets = tokens.map(({ priceUsd, percentChange24h, ...token }) => token);
    const prices = Object.fromEntries(tokens.filter((token) => token.priceUsd! > 0)
      // eslint-disable-next-line no-null/no-null
      .map(({ tokenId, priceUsd, percentChange24h }) => [tokenId, [priceUsd, percentChange24h ?? null]]));
    backendReplies['/assets/prices'] = { catalogVersion: version, prices };
    backendReplies['/assets/catalog'] = { version, assets };
  }
});

function makeToken(rest?: Partial<ApiTokenWithPrice>): ApiTokenWithMaybePrice {
  return {
    tokenId: 'ethereum-0xsnapshot', chain: 'ethereum', tokenAddress: '0xSnapshot',
    name: 'Snapshot', symbol: 'SNAP', decimals: 18,
    priceUsd: undefined, percentChange24h: undefined, ...rest,
  };
}
