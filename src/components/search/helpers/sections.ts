import type { SearchHit } from '../../../util/search/searchEngine';
import type { SearchResult, SearchSection, SearchSectionKey } from '../types';
import type { SearchLinkResult } from './links';

import { getIsMultiwordQuery, RelevanceGroup } from '../../../util/search/searchEngine';
import { getHasSentSecret } from '../../../util/secretPhrase';
import { buildLinkResult, getIsOpeningLink } from './links';

export const MAX_SECTION_RESULTS = 9;

// The order of the sections after the best match, as on iOS with the Agent's chats first
const SECTION_ORDER: SearchSectionKey[] = [
  'chats',
  'tokens',
  'collectibles',
  'apps',
  'futures',
  'addon',
  'wallets',
  'actions',
  'settings',
  'recentSearches',
  'sites',
  'askAgent',
  'searchWeb',
];

const SECTION_BY_RESULT_KIND: Record<SearchResult['kind'], SearchSectionKey> = {
  token: 'tokens',
  nft: 'collectibles',
  collection: 'collectibles',
  app: 'apps',
  futuresMarket: 'futures',
  addonItem: 'addon',
  addonSearch: 'addon',
  wallet: 'wallets',
  externalWallet: 'wallets',
  action: 'actions',
  setting: 'settings',
  chat: 'chats',
  askAgent: 'askAgent',
  recentSearch: 'recentSearches',
  site: 'sites',
  searchWeb: 'searchWeb',
  // The links come only as the best match
  openWebsite: 'sites',
  openInApp: 'sites',
};

/**
 * Lays the ranked hits out in sections of up to 9 results. The best match comes first and leaves its own section.
 *
 * `Ask Agent` and `Search in Google` follow any query, so a query without hits shows only these two rows.
 * A multiword query without a best match among the hits makes `Ask Agent` the best match instead.
 * A query with a secret, as `getHasSentSecret` finds it, gets neither row, so the secret never reaches the search
 * engine or the Agent.
 *
 * `chats` are the Agent's own search results for the query. The section keeps their order, while their hits only
 * compete with the other results for the best match.
 *
 * `foundAddonItems` are the items the addon found for the query, which come later than the rest. They follow the hits
 * among the items the addon shows at once in their own order, after the ones it shows as well. The section ends with a
 * way to the addon's own search. An addon item is never the best match, as it would take `Enter` from under the user.
 *
 * A held token with a price that matches every query word as a word or better leads Tokens and Stocks, ahead of the
 * tokens that match the query more exactly, as on iOS. The best match keeps the order of the hits, so a held look-alike
 * of trusted USDT can lead the section but never take the best match. A held token that only resembles the query, or
 * an airdrop without a price, keeps its place.
 *
 * A Futures market gives the best match to a token that matches the query as a word or better, even a less exact
 * match, as Wrapped BTC for `btc` next to the BTC market.
 *
 * A query that is a link keeps only the apps and sites that open the same page, and with none of them the link itself
 * is the best match: `Open Website`, or `Open in App` for a deeplink of the app, which also drops `Search in Google`.
 *
 * While the typed address or domain is being looked up, the best match waits for the result. A lookup that is not
 * `isWalletSkeletonPending` any more shows a `View Wallet` skeleton in its place.
 */
export function buildSearchSections(
  hits: SearchHit<SearchResult>[],
  query: string,
  chats?: SearchResult[],
  isResolvingWallet = false,
  isWalletSkeletonPending = false,
  foundAddonItems?: SearchResult[],
): SearchSection[] {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) return [];

  const link = buildLinkResult(trimmedQuery);
  const shownHits = link ? hits.filter(({ document }) => getIsOpeningLink(document.payload, link)) : hits;
  const isMultiword = getIsMultiwordQuery(trimmedQuery);
  const isOutgoing = !getHasSentSecret(trimmedQuery);
  const askAgent: SearchResult = { kind: 'askAgent', query: trimmedQuery };
  const bestMatch = isResolvingWallet
    ? undefined
    : findBestMatch(shownHits, isMultiword, link) ?? (isMultiword && isOutgoing ? askAgent : undefined);

  // A section shows a few rows at once, so a held token, such as USDT0 for `usdt`, leads the tokens that match the query
  // more exactly but sit on no balance
  const sectionHits = [...shownHits.filter(getIsHeldWordMatch), ...shownHits.filter((hit) => !getIsHeldWordMatch(hit))];
  const resultsByKey = new Map<SearchSectionKey, SearchResult[]>();
  for (const { document: { payload } } of sectionHits) {
    if (payload === bestMatch) continue;

    const key = SECTION_BY_RESULT_KIND[payload.kind];
    const results = resultsByKey.get(key);
    if (!results) {
      resultsByKey.set(key, [payload]);
    } else if (results.length < MAX_SECTION_RESULTS) {
      results.push(payload);
    }
  }

  const chatResults = link ? undefined : chats?.filter((chat) => chat !== bestMatch).slice(0, MAX_SECTION_RESULTS);
  if (chatResults?.length) resultsByKey.set('chats', chatResults);

  const itemResults = link ? undefined : joinItems(resultsByKey.get('addon'), foundAddonItems);
  if (itemResults?.length) {
    resultsByKey.set('addon', isOutgoing
      ? [...itemResults, { kind: 'addonSearch', query: trimmedQuery }]
      : itemResults);
  }

  if (bestMatch !== askAgent && isOutgoing) resultsByKey.set('askAgent', [askAgent]);
  if (bestMatch?.kind === 'site') resultsByKey.delete('recentSearches');
  if (link?.kind !== 'openInApp' && isOutgoing) {
    resultsByKey.set('searchWeb', [{ kind: 'searchWeb', query: trimmedQuery }]);
  }

  const sections: SearchSection[] = [];
  if (isResolvingWallet) {
    if (!isWalletSkeletonPending) sections.push({ key: 'viewWallet', results: [], isLoading: true });
  } else if (bestMatch) {
    sections.push({ key: 'bestMatch', results: [bestMatch] });
  }

  for (const key of SECTION_ORDER) {
    const results = resultsByKey.get(key);
    if (results) sections.push({ key, results });
  }

  return sections;
}

// A multiword query needs a result that matches every word as a word or its start, not a mere fragment
function findBestMatch(hits: SearchHit<SearchResult>[], isMultiword: boolean, link?: SearchLinkResult) {
  if (link) return hits[0]?.document.payload ?? link;

  const candidates = hits.filter(({ document, isEveryWordMatched, group }) => (
    document.payload.kind !== 'addonItem'
    && (!isMultiword || (isEveryWordMatched && group >= RelevanceGroup.Term))
  ));

  return preferTokenOverFuturesMarket(candidates)?.document.payload;
}

function getIsHeldWordMatch({ document: { payload }, isEveryWordMatched, group }: SearchHit<SearchResult>) {
  return payload.kind === 'token'
    && payload.token.amount > 0n
    && payload.token.priceUsd > 0
    && isEveryWordMatched
    && group >= RelevanceGroup.Term;
}

function joinItems(shownItems: SearchResult[] = [], foundItems: SearchResult[] = []) {
  const otherItems = foundItems.filter((item) => !shownItems.includes(item));

  return [
    ...shownItems,
    ...otherItems.filter(getIsFeaturedItem),
    ...otherItems.filter((item) => !getIsFeaturedItem(item)),
  ].slice(0, MAX_SECTION_RESULTS);
}

function getIsFeaturedItem(result: SearchResult) {
  return result.kind === 'addonItem' && Boolean(result.isFeatured);
}

function preferTokenOverFuturesMarket(hits: SearchHit<SearchResult>[]) {
  const first = hits[0];
  if (first?.document.payload.kind !== 'futuresMarket') return first;

  return hits.find(({ document, group }) => document.payload.kind === 'token' && group >= RelevanceGroup.Term) ?? first;
}
