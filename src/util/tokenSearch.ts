import type { UserSwapToken, UserToken } from '../global/types';
import type { LangFn } from './langProvider';
import type { SearchDocument, SearchField, SearchFieldValue, SearchHit } from './search/searchEngine';

import { buildSearchFields, compareSearchHits, searchDocuments } from './search/searchEngine';
import getChainNetworkName from './swap/getChainNetworkName';
import { getDisplayOrderedChains, getTrustedUsdtTokenIds } from './chain';
import { getChainByTokenId, getIsNativeToken, getTokenName } from './tokens';

export type TokenType = UserToken | UserSwapToken;

enum TrustTier {
  Unknown,
  Established,
  Curated,
}

const HELD_PRIORITY = 1400;
const TRACKED_PRIORITY = 1300;
const POPULAR_PRIORITY = 600;

// Fields are built once per token object, since token objects survive between keystrokes. Price and balance updates
// replace the token objects, so the fields of a token ID are also kept while its values stay the same: the search engine
// prepares each fields array once. A language switch replaces the `lang` function, which resets the caches.
let fieldsByToken = new WeakMap<TokenType, SearchField[]>();
let fieldsByTokenId = new Map<string, { key: string; fields: SearchField[] }>();
let fieldsCacheLang: LangFn | undefined;

/** Filters and ranks tokens with an approach inspired by the iOS token search (`WalletCoreTokenSearch`) */
export function findTokensByQuery<T extends TokenType>(
  lang: LangFn,
  tokens: T[],
  query: string,
  trackedTokenIds?: string[],
): T[] {
  const documents = tokens.map((token) => buildTokenSearchDocument(lang, token, token.tokenId, token, trackedTokenIds));

  return searchDocuments(documents, query, (a, b) => compareTokenHits(a, b, a.document.payload, b.document.payload))
    .map(({ document }) => document.payload);
}

/** The document of a token, ranked as held, tracked or popular, and then by its balance */
export function buildTokenSearchDocument<T>(
  lang: LangFn,
  token: TokenType,
  id: string,
  payload: T,
  trackedTokenIds?: string[],
): SearchDocument<T> {
  return {
    id,
    typePriority: getTokenTypePriority(token, trackedTokenIds),
    balanceValue: getTokenBalanceValue(token),
    fields: getTokenSearchFields(lang, token),
    payload,
  };
}

function getTokenTypePriority(token: TokenType, trackedTokenIds?: string[]) {
  if (token.amount > 0n) return HELD_PRIORITY;
  if (trackedTokenIds?.includes(token.tokenId)) return TRACKED_PRIORITY;

  return getIsPopular(token) ? POPULAR_PRIORITY : 0;
}

function getTokenBalanceValue(token: TokenType) {
  return Math.max(0, Number(token.totalValue)) || 0;
}

export function getTokenSearchFields(lang: LangFn, token: TokenType) {
  if (lang !== fieldsCacheLang) {
    fieldsByToken = new WeakMap();
    fieldsByTokenId = new Map();
    fieldsCacheLang = lang;
  }

  let fields = fieldsByToken.get(token);
  if (fields) return fields;

  fields = buildFields(lang, token);
  const key = fields.map(({ kind, value }) => `${kind}:${value}`).join('\n');
  const cached = fieldsByTokenId.get(token.tokenId);
  if (cached?.key === key) {
    fields = cached.fields;
  } else {
    fieldsByTokenId.set(token.tokenId, { key, fields });
  }

  fieldsByToken.set(token, fields);

  return fields;
}

function buildFields(lang: LangFn, token: TokenType) {
  const values: SearchFieldValue[] = [
    [getTokenName(lang, token), 'title'],
    [token.name, 'alias'],
    [token.localizedName, 'alias'],
    [token.symbol, 'symbol'],
    [token.tokenId, 'identifier'],
    [token.tokenAddress, 'address'],
    [token.label, 'alias'],
    [getChainNetworkName(token.chain), 'keyword'],
    [token.chain, 'keyword'],
    ...(token.keywords ?? []).map((keyword): SearchFieldValue => [keyword, 'keyword']),
  ];

  return buildSearchFields(values);
}

/**
 * Ranks the hits by the rules of `compareSearchHits` with three more for the tokens they found: a trusted USDT, then a
 * coin of a network, outranks equally relevant look-alikes, even ones the user holds, and among hits that tie up to the
 * balance a more trusted token goes first. Returns a positive number when `a` ranks above `b`.
 *
 * A hit without a token ranks as an unknown token. So a search of several kinds of results keeps one consistent order:
 * its tokens come in the order of `findTokensByQuery`, and no other result can lift a look-alike above trusted USDT.
 */
export function compareTokenHits(a: SearchHit<unknown>, b: SearchHit<unknown>, tokenA?: TokenType, tokenB?: TokenType) {
  return a.group - b.group
    || a.wordMatchCount - b.wordMatchCount
    || a.matchedTermCount - b.matchedTermCount
    || getTrustedUsdtPriority(tokenA) - getTrustedUsdtPriority(tokenB)
    || Number(getIsNativeToken(tokenA?.tokenId)) - Number(getIsNativeToken(tokenB?.tokenId))
    || a.matchKind - b.matchKind
    || a.document.typePriority - b.document.typePriority
    || (a.document.balanceValue ?? 0) - (b.document.balanceValue ?? 0)
    || getTrustTier(tokenA) - getTrustTier(tokenB)
    // Every criterion above ties here, so the common order compares only the matched field and the id
    || compareSearchHits(a, b);
}

function getTrustedUsdtPriority(token?: TokenType) {
  if (!token || !getTrustedUsdtTokenIds().has(token.tokenId)) return 0;

  const chains = getDisplayOrderedChains();

  return chains.length - chains.indexOf(getChainByTokenId(token.tokenId));
}

function getTrustTier(token?: TokenType) {
  if (!token) return TrustTier.Unknown;
  if (getIsPopular(token)) return TrustTier.Curated;

  return token.priceUsd > 0 ? TrustTier.Established : TrustTier.Unknown;
}

function getIsPopular(token: TokenType) {
  return 'isPopular' in token && token.isPopular;
}
