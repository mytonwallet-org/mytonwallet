import type { UserSwapToken } from '../../../global/types';

import { buildTradeSections } from './buildTradeSections';

const STABLE_TOKEN_IDS = new Set(['tron-usdt', 'ton-usdt']);
const isStablecoin = (tokenId: string) => STABLE_TOKEN_IDS.has(tokenId);

function makeToken(tokenId: string, amount: bigint, totalValue: string, isPopular = false): UserSwapToken {
  return {
    tokenId,
    amount,
    totalValue,
    isPopular,
    symbol: tokenId,
    name: tokenId,
    price: 0,
    priceUsd: 0,
    decimals: 9,
    chain: 'ton',
  };
}

const usdtTron = makeToken('tron-usdt', 500n, '500');
const bitcoin = makeToken('bitcoin', 1n, '648');
const ton = makeToken('ton:native', 0n, '0', true);
const usdtTon = makeToken('ton-usdt', 0n, '0', true);
const ethereum = makeToken('ethereum', 0n, '0', true);
const solana = makeToken('solana', 0n, '0');

const userTokens = [usdtTron, ton, bitcoin];
const popularTokens = [ton, usdtTon, ethereum];
const swapTokens = [usdtTron, ton, usdtTon, ethereum, bitcoin, solana];

function tokenIds(tokens: UserSwapToken[]) {
  return tokens.map((token) => token.tokenId);
}

describe('buildTradeSections', () => {
  it('lists the owned tokens by value and the rest by name when selling', () => {
    const sections = buildTradeSections({
      direction: 'sell', category: 'all', userTokens, popularTokens, swapTokens, isStablecoin,
    });

    expect(tokenIds(sections.my)).toEqual(['bitcoin', 'tron-usdt']);
    expect(tokenIds(sections.stablecoins)).toEqual(['ton-usdt']);
    expect(tokenIds(sections.tokens)).toEqual(['ethereum', 'ton:native']);
  });

  it('leaves the traded token out of every section', () => {
    const sections = buildTradeSections({
      direction: 'sell',
      category: 'all',
      screenTokenId: 'ton:native',
      userTokens: [...userTokens, makeToken('ton:native', 5n, '20', true)],
      popularTokens,
      swapTokens,
      isStablecoin,
    });

    expect(tokenIds(sections.my)).toEqual(['bitcoin', 'tron-usdt']);
    expect(tokenIds(sections.tokens)).toEqual(['ethereum']);
  });

  it('lists only the owned tokens when buying', () => {
    const sections = buildTradeSections({
      direction: 'buy', category: 'all', userTokens, popularTokens, swapTokens, isStablecoin,
    });

    expect(tokenIds(sections.my)).toEqual(['bitcoin', 'tron-usdt']);
    expect(sections.stablecoins).toEqual([]);
    expect(sections.tokens).toEqual([]);
  });

  it('lists the tokens without a balance below the funded ones when asked', () => {
    const unpriced = makeToken('jetton', 7n, '0');
    const sections = buildTradeSections({
      direction: 'buy',
      category: 'all',
      userTokens: [ton, unpriced, ethereum, bitcoin],
      popularTokens,
      swapTokens,
      isStablecoin,
      shouldListEmptyTokens: true,
    });

    expect(tokenIds(sections.my)).toEqual(['bitcoin', 'jetton', 'ethereum', 'ton:native']);
  });

  it('keeps only the fiat section on the fiat tab', () => {
    const sections = buildTradeSections({
      direction: 'sell', category: 'fiat', userTokens, popularTokens, swapTokens, isStablecoin,
    });

    expect(sections.my).toEqual([]);
    expect(sections.stablecoins).toEqual([]);
    expect(sections.tokens).toEqual([]);
  });

  it('narrows the owned tokens to stablecoins on the stablecoins tab', () => {
    const sections = buildTradeSections({
      direction: 'sell', category: 'stablecoins', userTokens, popularTokens, swapTokens, isStablecoin,
    });

    expect(tokenIds(sections.my)).toEqual(['tron-usdt']);
    expect(tokenIds(sections.stablecoins)).toEqual(['ton-usdt']);
    expect(sections.tokens).toEqual([]);
  });

  it('folds stablecoins into the popular tokens on the tokens tab', () => {
    const sections = buildTradeSections({
      direction: 'sell', category: 'tokens', userTokens, popularTokens, swapTokens, isStablecoin,
    });

    expect(tokenIds(sections.my)).toEqual(['bitcoin', 'tron-usdt']);
    expect(sections.stablecoins).toEqual([]);
    expect(tokenIds(sections.tokens)).toEqual(['ethereum', 'ton-usdt', 'ton:native']);
  });

  it('lists every match in the search order when searching', () => {
    const matches = [solana, usdtTon, ton, usdtTron, bitcoin];
    const sections = buildTradeSections({
      direction: 'sell',
      category: 'all',
      userTokens: [usdtTron, bitcoin],
      popularTokens: matches,
      swapTokens: matches,
      isStablecoin,
      isSearch: true,
    });

    expect(tokenIds(sections.my)).toEqual(['tron-usdt', 'bitcoin']);
    expect(tokenIds(sections.stablecoins)).toEqual(['ton-usdt']);
    expect(tokenIds(sections.tokens)).toEqual(['solana', 'ton:native']);
  });
});
