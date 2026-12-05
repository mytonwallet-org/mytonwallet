import type { ApiTokenWithPrice } from '../api/types';
import type { UserToken } from '../global/types';

import { PRICELESS_TOKEN_HASHES, PRIORITY_TOKENS, TINY_TRANSFER_MAX_COST } from '../config';
import { buildTokenVisibilityOptions, getIsTokenDisabled, sortTokens } from './tokens';

function makeToken(overrides: Partial<UserToken> & Pick<UserToken, 'tokenId' | 'symbol'>): UserToken {
  return {
    amount: 0n,
    name: overrides.symbol,
    price: 0,
    priceUsd: 0,
    decimals: 9,
    change24h: 0,
    percentChange24h: 0,
    chain: 'ton',
    totalValue: '0',
    ...overrides,
  };
}

describe('sortTokens', () => {
  describe('empty wallet (no balances)', () => {
    it('orders priority tokens by PRIORITY_TOKENS sequence, non-priority after', () => {
      const priorityTokenIds = PRIORITY_TOKENS.map((t) => t.tokenId);
      const tokens = [
        makeToken({ tokenId: 'random', symbol: 'RND' }),
        ...PRIORITY_TOKENS
          .slice()
          .reverse()
          .map(({ tokenId, symbol }) => makeToken({ tokenId, symbol })),
      ];

      const sorted = sortTokens(tokens, []).map((t) => t.tokenId);

      expect(sorted).toEqual([...priorityTokenIds, 'random']);
    });

    it('sorts non-priority tokens alphabetically by symbol when all values are zero', () => {
      const tokens = [
        makeToken({ tokenId: 'zeta', symbol: 'ZETA' }),
        makeToken({ tokenId: 'alpha', symbol: 'ALPHA' }),
        makeToken({ tokenId: 'mike', symbol: 'MIKE' }),
      ];

      const sorted = sortTokens(tokens, []).map((t) => t.tokenId);

      expect(sorted).toEqual(['alpha', 'mike', 'zeta']);
    });
  });

  describe('wallet with balances', () => {
    it('sorts strictly by totalValue desc and ignores priority status', () => {
      const tokens = [
        makeToken({ tokenId: 'tron:native', symbol: 'TRX', amount: 100n, totalValue: '51.72' }),
        makeToken({ tokenId: 'solana:native', symbol: 'SOL', amount: 1n, totalValue: '23.77' }),
        makeToken({ tokenId: 'ton:native', symbol: 'TON', amount: 5n, totalValue: '8.56' }),
        makeToken({ tokenId: 'usdt-trc20', symbol: 'USDT', amount: 11n, totalValue: '11.38' }),
        makeToken({ tokenId: 'grm', symbol: 'GRM', amount: 2000n, totalValue: '2.42' }),
        makeToken({ tokenId: 'vip', symbol: 'VIP', amount: 9000n, totalValue: '2.38' }),
      ];

      const sorted = sortTokens(tokens, []).map((t) => t.tokenId);

      expect(sorted).toEqual(['tron:native', 'solana:native', 'usdt-trc20', 'ton:native', 'grm', 'vip']);
    });

    it('breaks ties on equal totalValue alphabetically by symbol', () => {
      const tokens = [
        makeToken({ tokenId: 'b', symbol: 'BETA', amount: 1n, totalValue: '10' }),
        makeToken({ tokenId: 'a', symbol: 'ALPHA', amount: 1n, totalValue: '10' }),
        makeToken({ tokenId: 'c', symbol: 'CHARLIE', amount: 1n, totalValue: '20' }),
      ];

      const sorted = sortTokens(tokens, []).map((t) => t.tokenId);

      expect(sorted).toEqual(['c', 'a', 'b']);
    });

    it('switches to value-based order as soon as a single token has a balance', () => {
      const tokens = [
        makeToken({ tokenId: 'ton:native', symbol: 'TON' }),
        makeToken({ tokenId: 'ethereum:native', symbol: 'ETH' }),
        makeToken({ tokenId: 'random', symbol: 'RND', amount: 1n, totalValue: '0.01' }),
      ];

      const sorted = sortTokens(tokens, []).map((t) => t.tokenId);

      expect(sorted).toEqual(['random', 'ethereum:native', 'ton:native']);
    });
  });

  describe('pinned tokens', () => {
    it('places pinned tokens first in pinnedItemIds order, regardless of value or priority', () => {
      const tokens = [
        makeToken({ tokenId: 'tron:native', symbol: 'TRX', amount: 1n, totalValue: '100' }),
        makeToken({ tokenId: 'grm', symbol: 'GRM', amount: 1n, totalValue: '5' }),
        makeToken({ tokenId: 'vip', symbol: 'VIP', amount: 1n, totalValue: '3' }),
        makeToken({ tokenId: 'ton:native', symbol: 'TON', amount: 1n, totalValue: '50' }),
      ];

      const sorted = sortTokens(tokens, ['vip', 'grm']).map((t) => t.tokenId);

      expect(sorted).toEqual(['vip', 'grm', 'tron:native', 'ton:native']);
    });

    it('keeps pinned-first behavior even on an empty wallet', () => {
      const tokens = [
        makeToken({ tokenId: 'ethereum:native', symbol: 'ETH' }),
        makeToken({ tokenId: 'ton:native', symbol: 'TON' }),
        makeToken({ tokenId: 'random', symbol: 'RND' }),
      ];

      const sorted = sortTokens(tokens, ['random']).map((t) => t.tokenId);

      expect(sorted).toEqual(['random', 'ethereum:native', 'ton:native']);
    });
  });

  it('returns a new array and does not mutate the input', () => {
    const tokens = [
      makeToken({ tokenId: 'b', symbol: 'B', amount: 1n, totalValue: '1' }),
      makeToken({ tokenId: 'a', symbol: 'A', amount: 1n, totalValue: '2' }),
    ];
    const snapshot = tokens.map((t) => t.tokenId);

    const sorted = sortTokens(tokens, []);

    expect(tokens.map((t) => t.tokenId)).toEqual(snapshot);
    expect(sorted).not.toBe(tokens);
  });
});

describe('getIsTokenDisabled', () => {
  const tokenId = 'ton-x';
  const token = { tokenId, decimals: 9, priceUsd: 1 } as ApiTokenWithPrice;
  const options = {
    accountSettings: {},
    areTokensWithNoCostHidden: false,
    shouldShowOnlyDefaultTokens: false,
    defaultEnabledTokenIds: new Set<string>(),
  };

  it('shows a token with a meaningful cost and hides an empty one', () => {
    expect(getIsTokenDisabled(tokenId, 1_000_000_000n, token, options)).toBe(false);
    expect(getIsTokenDisabled(tokenId, 0n, token, options)).toBe(true);
  });

  it('hides dust only when zero-cost tokens are hidden', () => {
    expect(getIsTokenDisabled(tokenId, 1n, token, options)).toBe(false);
    expect(getIsTokenDisabled(tokenId, 1n, token, { ...options, areTokensWithNoCostHidden: true })).toBe(true);
  });

  it('follows the user overrides', () => {
    const hidden = { ...options, accountSettings: { alwaysHiddenItemIds: [tokenId] } };
    const shown = { ...options, accountSettings: { alwaysShownItemIds: [tokenId] } };

    expect(getIsTokenDisabled(tokenId, 1_000_000_000n, token, hidden)).toBe(true);
    expect(getIsTokenDisabled(tokenId, 0n, token, shown)).toBe(false);
  });

  it('shows a priceless token that holds a balance', () => {
    const [codeHash] = PRICELESS_TOKEN_HASHES;
    const pricelessToken = { tokenId, decimals: 9, priceUsd: 0, codeHash } as ApiTokenWithPrice;
    const hideNoCost = { ...options, areTokensWithNoCostHidden: true };

    expect(getIsTokenDisabled(tokenId, 1n, pricelessToken, hideNoCost)).toBe(false);
    expect(getIsTokenDisabled(tokenId, 0n, pricelessToken, hideNoCost)).toBe(true);
  });

  it('shows only the default tokens of an empty wallet', () => {
    const emptyWallet = { ...options, shouldShowOnlyDefaultTokens: true, defaultEnabledTokenIds: new Set([tokenId]) };

    expect(getIsTokenDisabled(tokenId, 0n, token, emptyWallet)).toBe(false);
    expect(getIsTokenDisabled('ton-y', 1_000_000_000n, token, emptyWallet)).toBe(true);
  });
});

describe('buildTokenVisibilityOptions', () => {
  const accountId = '0-mainnet';
  const tokenId = 'ton-x';
  const tokensByTokenId = { [tokenId]: { tokenId, decimals: 9, priceUsd: 1 } as ApiTokenWithPrice };

  it('shows only the default tokens when every balance is dust and the wallet has no activity', () => {
    const options = buildTokenVisibilityOptions(accountId, { [tokenId]: 1n }, tokensByTokenId);

    expect(options.shouldShowOnlyDefaultTokens).toBe(true);
    expect(getIsTokenDisabled(tokenId, 1n, tokensByTokenId[tokenId], options)).toBe(true);
  });

  it('shows the full list once the wallet has activity', () => {
    const options = buildTokenVisibilityOptions(accountId, { [tokenId]: 1n }, tokensByTokenId, {}, false, true);

    expect(options.shouldShowOnlyDefaultTokens).toBe(false);
  });

  it('shows the full list when a balance is worth more than a tiny transfer', () => {
    const balance = BigInt(Math.round(TINY_TRANSFER_MAX_COST * 1e9)) + 1n;
    const options = buildTokenVisibilityOptions(accountId, { [tokenId]: balance }, tokensByTokenId);

    expect(options.shouldShowOnlyDefaultTokens).toBe(false);
  });
});
