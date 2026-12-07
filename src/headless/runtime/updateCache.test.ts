import type { ApiTokenWithPrice } from '../../api/types';

import { UpdateCache } from './updateCache';

const USDT = {
  tokenId: 'tron:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
  symbol: 'USDT',
  name: 'Tether USD',
  decimals: 6,
  chain: 'tron',
  priceUsd: 1,
  percentChange24h: 0,
  isPriceFromBackend: true,
} as ApiTokenWithPrice;

describe('UpdateCache', () => {
  let now: number;
  let cache: UpdateCache;

  beforeEach(() => {
    now = 1_000_000;
    cache = new UpdateCache(() => now);
    cache.trackAccount('0-mainnet');
  });

  it('should keep balances of the tracked account only', () => {
    cache.handleUpdate({
      type: 'updateBalances', accountId: '1-mainnet', chain: 'ton', balances: { 'ton:native': 5n },
    });
    cache.handleUpdate({
      type: 'updateBalances', accountId: '0-mainnet', chain: 'ton', balances: { 'ton:native': 7n },
    });

    expect(cache.getChainBalances('ton')).toEqual({ balances: { 'ton:native': 7n }, observedAt: now, source: 'push' });
  });

  it('should not let an older observation replace a newer one', () => {
    cache.setChainBalances('ton', { 'ton:native': 2n }, 'push', 2_000);
    cache.setChainBalances('ton', { 'ton:native': 1n }, 'pull', 1_000);

    expect(cache.getChainBalances('ton')?.balances).toEqual({ 'ton:native': 2n });
  });

  it('should forget balances when another account is tracked', () => {
    cache.setChainBalances('ton', { 'ton:native': 2n }, 'push');
    cache.trackAccount('1-mainnet');

    expect(cache.getChainBalances('ton')).toBeUndefined();
  });

  it('should date only fetched prices that the backend gave', () => {
    cache.handleUpdate({ type: 'updateTokens', kind: 'fromCache', tokens: { [USDT.tokenId]: USDT } });
    expect(cache.getToken(USDT.tokenId)?.pricedAt).toBeUndefined();
    expect(cache.hasTokenList).toBe(true);

    cache.handleUpdate({ type: 'updateTokens', kind: 'partial', tokens: { [USDT.tokenId]: USDT } });
    expect(cache.getToken(USDT.tokenId)?.pricedAt).toBe(now);

    cache.handleUpdate({
      type: 'updateTokens',
      kind: 'partial',
      tokens: { [USDT.tokenId]: { ...USDT, isPriceFromBackend: false } },
    });
    expect(cache.getToken(USDT.tokenId)?.pricedAt).toBeUndefined();

    cache.handleUpdate({ type: 'updateTokens', kind: 'partial', tokens: {}, removedTokenIds: [USDT.tokenId] });
    expect(cache.getToken(USDT.tokenId)).toBeUndefined();
  });

  it('should keep restored token metadata from replacing reported tokens', () => {
    cache.handleUpdate({ type: 'updateTokens', kind: 'full', tokens: { [USDT.tokenId]: USDT } });
    cache.restoreTokens([{ ...USDT, symbol: 'OLD' }]);

    expect(cache.getToken(USDT.tokenId)?.token.symbol).toBe('USDT');
  });

  it('should keep a restored listing through cached token reports until the backend answers', () => {
    cache.restoreTokens([{ ...USDT, isFromBackend: true }]);

    cache.handleUpdate({ type: 'updateTokens', kind: 'fromCache', tokens: { [USDT.tokenId]: USDT } });
    expect(cache.getToken(USDT.tokenId)).toMatchObject({ token: { isFromBackend: true }, pricedAt: undefined });

    cache.handleUpdate({ type: 'updateTokens', kind: 'full', tokens: { [USDT.tokenId]: USDT } });
    expect(cache.getToken(USDT.tokenId)?.token.isFromBackend).toBeUndefined();
  });

  it('should resolve a wait once the condition holds, or with false at the deadline', async () => {
    jest.useFakeTimers();
    try {
      const waitForRates = cache.waitUntil(() => Boolean(cache.getCurrencyRates()), now + 1_000);
      cache.handleUpdate({ type: 'updateCurrencyRates', rates: { USD: '1' } as any });
      await expect(waitForRates).resolves.toBe(true);

      const waitForTon = cache.waitUntil(() => Boolean(cache.getChainBalances('ton')), now + 1_000);
      jest.advanceTimersByTime(1_000);
      await expect(waitForTon).resolves.toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });
});
