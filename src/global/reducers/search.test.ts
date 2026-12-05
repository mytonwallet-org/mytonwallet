import type { Account, AccountState, GlobalState } from '../types';

import { BROWSER_HISTORY_LIMIT } from '../../config';
import { INITIAL_STATE } from '../initialState';
import { addRecentTokenId, addSearchHistoryQuery, addSiteToBrowserHistory } from './search';
import { switchAccountAndClearGlobal } from './wallet';

const ACCOUNT_ID = '0-mainnet';

function buildGlobal(accountState: AccountState = {}): GlobalState {
  return {
    ...INITIAL_STATE,
    currentAccountId: ACCOUNT_ID,
    accounts: { byId: { [ACCOUNT_ID]: { type: 'mnemonic', byChain: {} } as unknown as Account } },
    byAccountId: { [ACCOUNT_ID]: accountState },
  };
}

function buildList(length: number, buildItem: (index: number) => string) {
  return Array.from({ length }, (_, index) => buildItem(index));
}

describe('addRecentTokenId', () => {
  it('puts the opened token first and keeps it once', () => {
    const result = addRecentTokenId(buildGlobal({ recentTokenIds: ['a', 'b', 'c'] }), 'b');

    expect(result.byAccountId[ACCOUNT_ID].recentTokenIds).toEqual(['b', 'a', 'c']);
  });

  it('keeps the 9 newest tokens', () => {
    const tokenIds = buildList(9, (index) => `token-${index}`);

    const result = addRecentTokenId(buildGlobal({ recentTokenIds: tokenIds }), 'new');

    expect(result.byAccountId[ACCOUNT_ID].recentTokenIds).toEqual(['new', ...tokenIds.slice(0, 8)]);
  });

  it('leaves the state as it is when the token is already the newest', () => {
    const global = buildGlobal({ recentTokenIds: ['a', 'b'] });

    expect(addRecentTokenId(global, 'a')).toBe(global);
  });
});

describe('addSearchHistoryQuery', () => {
  it('replaces the same query typed in another case with the new one', () => {
    const global = buildGlobal({
      searchHistory: [{ query: 'Toncoin', date: 2 }, { query: 'WALLET', date: 1 }],
    });

    const result = addSearchHistoryQuery(global, 'wallet', 3);

    expect(result.byAccountId[ACCOUNT_ID].searchHistory).toEqual([
      { query: 'wallet', date: 3 },
      { query: 'Toncoin', date: 2 },
    ]);
  });

  it('keeps the 10 newest queries', () => {
    const searchHistory = buildList(10, (index) => `query ${index}`).map((query, index) => ({ query, date: index }));

    const result = addSearchHistoryQuery(buildGlobal({ searchHistory }), 'new', 10);

    expect(result.byAccountId[ACCOUNT_ID].searchHistory).toEqual([
      { query: 'new', date: 10 },
      ...searchHistory.slice(0, 9),
    ]);
  });
});

describe('addSiteToBrowserHistory', () => {
  it('moves a visited site to the top and updates its visit date', () => {
    const global = buildGlobal({
      browserHistory: ['https://a.com', 'https://b.com'],
      browserHistoryDatesByUrl: { 'https://a.com': 1, 'https://b.com': 2 },
    });

    const result = addSiteToBrowserHistory(global, 'https://b.com', 3);

    expect(result.byAccountId[ACCOUNT_ID].browserHistory).toEqual(['https://b.com', 'https://a.com']);
    expect(result.byAccountId[ACCOUNT_ID].browserHistoryDatesByUrl).toEqual({
      'https://a.com': 1,
      'https://b.com': 3,
    });
  });

  it('drops the visit date of a site that leaves the history', () => {
    const browserHistory = buildList(BROWSER_HISTORY_LIMIT, (index) => `https://site-${index}.com`);
    const oldestUrl = browserHistory[BROWSER_HISTORY_LIMIT - 1];
    const global = buildGlobal({ browserHistory, browserHistoryDatesByUrl: { [oldestUrl]: 1 } });

    const result = addSiteToBrowserHistory(global, 'https://new.com', 2);

    expect(result.byAccountId[ACCOUNT_ID].browserHistory).toHaveLength(BROWSER_HISTORY_LIMIT);
    expect(result.byAccountId[ACCOUNT_ID].browserHistoryDatesByUrl).toEqual({ 'https://new.com': 2 });
  });
});

describe('switchAccountAndClearGlobal', () => {
  it('closes the search, also a suspended one', () => {
    const global = { ...buildGlobal(), search: { isOpen: false, query: 'wallet', suspendedAt: 1 } };

    expect(switchAccountAndClearGlobal(global, '1-mainnet').search).toBeUndefined();
  });

  it('drops a question to the Agent that waits for its chats', () => {
    const global = { ...buildGlobal(), agentOpenRequest: { message: 'Swap TON to USDT' } };

    expect(switchAccountAndClearGlobal(global, '1-mainnet').agentOpenRequest).toBeUndefined();
  });
});
