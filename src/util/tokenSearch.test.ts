import type { UserSwapToken } from '../global/types';
import type { LangFn } from './langProvider';

import { TON_USDT_MAINNET, TRC20_USDT_MAINNET } from '../config';
import { findTokensByQuery, getTokenSearchFields } from './tokenSearch';

const lang = ((key: string) => key) as unknown as LangFn;

function makeToken(tokenId: string, overrides: Partial<UserSwapToken> = {}): UserSwapToken {
  return {
    tokenId,
    name: tokenId,
    symbol: tokenId.toUpperCase(),
    chain: 'ethereum',
    amount: 0n,
    price: 0,
    priceUsd: 0,
    decimals: 18,
    totalValue: '0',
    isPopular: false,
    ...overrides,
  };
}

function findTokenIds(tokens: UserSwapToken[], query: string, trackedTokenIds?: string[]) {
  return findTokensByQuery(lang, tokens, query, trackedTokenIds).map(({ tokenId }) => tokenId);
}

it('ranks a coin, then an exact name, then a name prefix, then a substring', () => {
  const tokens = [
    makeToken('robinhood-coin', { name: 'Coinbase', symbol: 'COIN', chain: 'robinhood' }),
    makeToken('ethereum-based1', { name: 'Based one', symbol: 'BASED1' }),
    makeToken('base-cbeth', { name: 'Coinbase Wrapped Staked ETH', symbol: 'cbETH', chain: 'base', label: 'Base' }),
    makeToken('base:native', { name: 'Ethereum', symbol: 'ETH', chain: 'base', label: 'Base' }),
  ];

  expect(findTokenIds(tokens, 'Base')).toEqual(['base:native', 'base-cbeth', 'ethereum-based1', 'robinhood-coin']);
});

it('puts a coin above an equally relevant held look-alike', () => {
  const tokens = [
    makeToken('ton-lookalike-eth', { name: 'Ether', symbol: 'ETH', chain: 'ton', amount: 1n }),
    makeToken('ethereum:native', { name: 'Ethereum', symbol: 'ETH', chain: 'ethereum' }),
    makeToken('ton-lookalike-toncoin', { name: 'Toncoin', symbol: 'TONCOIN', chain: 'ton', amount: 1n }),
    makeToken('ton:native', { name: 'Toncoin', symbol: 'TON', chain: 'ton' }),
  ];

  expect(findTokenIds(tokens, 'eth')[0]).toBe('ethereum:native');
  expect(findTokenIds(tokens, 'toncoin')[0]).toBe('ton:native');
});

it('puts held, then tracked, then popular tokens first among equal matches', () => {
  const tokens = [
    makeToken('a-usdt', { symbol: 'USDT' }),
    makeToken('b-usdt', { symbol: 'USDT', isPopular: true }),
    makeToken('c-usdt', { symbol: 'USDT' }),
    makeToken('d-usdt', { symbol: 'USDT', amount: 1n }),
  ];

  expect(findTokenIds(tokens, 'usdt', ['c-usdt'])).toEqual(['d-usdt', 'c-usdt', 'b-usdt', 'a-usdt']);
});

it('puts trusted USDT in the display chain order above an equally relevant held look-alike', () => {
  const tokens = [
    makeToken('ton-lookalike', { symbol: 'USDT', chain: 'ton', amount: 1n }),
    makeToken(TRC20_USDT_MAINNET.tokenId, { symbol: 'USDT', chain: 'tron' }),
    makeToken(TON_USDT_MAINNET.tokenId, { symbol: 'USDT', chain: 'ton' }),
    makeToken('ton:native', { name: 'Toncoin', symbol: 'TON', chain: 'ton' }),
  ];

  expect(findTokenIds(tokens, 'usdt')).toEqual([TON_USDT_MAINNET.tokenId, TRC20_USDT_MAINNET.tokenId, 'ton-lookalike']);
  expect(findTokenIds(tokens, 'ton')[0]).toBe('ton:native');
});

it('finds the trusted USD₮ by `usdt` and puts it above a held look-alike', () => {
  const tokens = [
    makeToken('ton-lookalike', { symbol: 'USDT', chain: 'ton', amount: 1n }),
    makeToken(TON_USDT_MAINNET.tokenId, { symbol: TON_USDT_MAINNET.symbol, chain: 'ton' }),
  ];

  expect(findTokenIds(tokens, 'usdt')).toEqual([TON_USDT_MAINNET.tokenId, 'ton-lookalike']);
});

it('breaks full ties by tokenId', () => {
  const tokens = ['c-dai', 'a-dai', 'b-dai'].map((tokenId) => makeToken(tokenId, { symbol: 'DAI' }));

  expect(findTokenIds(tokens, 'dai')).toEqual(['a-dai', 'b-dai', 'c-dai']);
});

it('recovers one typo, including in the leading characters', () => {
  const tokens = [makeToken('bitcoin', { name: 'Bitcoin', symbol: 'BTC' })];

  expect(findTokenIds(tokens, 'xitcoin')).toEqual(['bitcoin']);
  expect(findTokenIds(tokens, 'bitcon')).toEqual(['bitcoin']);
  expect(findTokenIds(tokens, 'bitcoiin')).toEqual(['bitcoin']);
  expect(findTokenIds(tokens, 'bitocin')).toEqual([]);
});

it('requires stop words of a multiword query to match whole words', () => {
  const tokens = [
    makeToken('ton:native', { name: 'Toncoin', symbol: 'TON', chain: 'ton' }),
    makeToken('isle', { name: 'Isle', symbol: 'ISL' }),
  ];

  expect(findTokenIds(tokens, 'what is toncoin')).toEqual(['ton:native']);
  expect(findTokenIds(tokens, 'is')).toEqual(['isle']);
});

it('matches a long unbroken query only as an exact address', () => {
  const address = 'EQBynBO23ywHy_CgarY9NK9FTz0yDsG82PtcbSTQgGoXwiuA';
  const tokens = [makeToken('ton-jetton', { name: 'Jetton', chain: 'ton', tokenAddress: address })];

  expect(findTokenIds(tokens, address)).toEqual(['ton-jetton']);
  expect(findTokenIds(tokens, address.slice(0, 30))).toEqual([]);
});

it('matches Cyrillic queries through transliteration', () => {
  const tokens = [
    makeToken('ton:native', { name: 'Toncoin', symbol: 'TON', chain: 'ton' }),
    makeToken('bitcoin', { name: 'Bitcoin', symbol: 'BTC' }),
  ];

  expect(findTokenIds(tokens, 'тон')).toEqual(['ton:native']);
  expect(findTokenIds(tokens, 'биткоин')).toEqual(['bitcoin']);
});

it('finds nothing for a query without letters or digits', () => {
  expect(findTokenIds([makeToken('ton:native')], ' $ ')).toEqual([]);
});

it('keeps the fields of a token whose price or balance update replaces the token object', () => {
  const token = makeToken('ton:native', { name: 'Toncoin', symbol: 'TON', chain: 'ton' });
  const fields = getTokenSearchFields(lang, token);

  expect(getTokenSearchFields(lang, { ...token, price: 3.2, amount: 5n })).toBe(fields);
  expect(getTokenSearchFields(lang, { ...token, name: 'Gram' })).not.toBe(fields);
});
