import type { GlobalState } from '../types';

import { BROWSER_HISTORY_LIMIT } from '../../config';
import { pickTruthy, unique } from '../../util/iteratees';
import { selectCurrentAccountState } from '../selectors';
import { updateCurrentAccountState } from './misc';

const RECENT_TOKEN_IDS_LIMIT = 9;
const SEARCH_HISTORY_LIMIT = 10;

export function addRecentTokenId(global: GlobalState, tokenId: string) {
  const { recentTokenIds = [] } = selectCurrentAccountState(global) ?? {};
  if (recentTokenIds[0] === tokenId) return global;

  return updateCurrentAccountState(global, {
    recentTokenIds: unique([tokenId, ...recentTokenIds]).slice(0, RECENT_TOKEN_IDS_LIMIT),
  });
}

export function addSearchHistoryQuery(global: GlobalState, query: string, date: number) {
  const { searchHistory = [] } = selectCurrentAccountState(global) ?? {};
  const lowerCaseQuery = query.toLowerCase();

  // The same query in another case takes the place of the older one, so the history keeps how it was typed last
  return updateCurrentAccountState(global, {
    searchHistory: [
      { query, date },
      ...searchHistory.filter((entry) => entry.query.toLowerCase() !== lowerCaseQuery),
    ].slice(0, SEARCH_HISTORY_LIMIT),
  });
}

export function clearSearchHistory(global: GlobalState) {
  return updateCurrentAccountState(global, { searchHistory: undefined });
}

export function addSiteToBrowserHistory(global: GlobalState, url: string, date: number) {
  const { browserHistory = [], browserHistoryDatesByUrl = {} } = selectCurrentAccountState(global) ?? {};
  const newHistory = unique([url, ...browserHistory]).slice(0, BROWSER_HISTORY_LIMIT);

  // A site that leaves the history takes its date along, so the dates never outgrow the history
  return updateCurrentAccountState(global, {
    browserHistory: newHistory,
    browserHistoryDatesByUrl: { ...pickTruthy(browserHistoryDatesByUrl, newHistory), [url]: date },
  });
}
