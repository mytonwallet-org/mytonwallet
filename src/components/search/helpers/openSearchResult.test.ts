import { getActions, getGlobal } from '../../../global';

import type { GlobalState } from '../../../global/types';
import type { SearchResult } from '../types';

import { processSelfDeeplink } from '../../../util/deeplink';
import { SELF_PROTOCOL } from '../../../util/deeplink/constants';
import { openSite, openWebSearch } from '../../../util/sites';
import { openSearchResult } from './openSearchResult';

import { getIsHomeToolbarHidden } from '../../../hooks/useHideHomeToolbar';

jest.mock('../../../global', () => ({
  ...jest.requireActual('../../../global'),
  getActions: jest.fn(),
  getGlobal: jest.fn(),
}));
jest.mock('../../../util/sites', () => ({ openSite: jest.fn(), openWebSearch: jest.fn() }));
jest.mock('../../../util/deeplink', () => ({ processSelfDeeplink: jest.fn() }));
jest.mock('../../../hooks/useHideHomeToolbar', () => ({ getIsHomeToolbarHidden: jest.fn() }));

const ACCOUNT_ID = 'account';
const SECRET_PHRASE = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
const SECRET_PHRASE_URL = `https://${SECRET_PHRASE.replaceAll(' ', '.')}.com/`;

const actions = {
  addSearchHistoryQuery: jest.fn(),
  switchAccount: jest.fn(),
  switchToWallet: jest.fn(),
  switchToAgent: jest.fn(),
  openAgent: jest.fn(),
  openNftCollection: jest.fn(),
  openMarketToken: jest.fn(),
  showTokenActivity: jest.fn(),
  openTemporaryViewAccount: jest.fn(),
  switchToFutures: jest.fn(),
  openFuturesMarket: jest.fn(),
  openSearch: jest.fn(),
  addSwapTokenInfo: jest.fn(),
};

function mockGlobal(global: Partial<GlobalState> = {}) {
  jest.mocked(getGlobal).mockReturnValue({ currentAccountId: ACCOUNT_ID, ...global } as GlobalState);
}

function buildWalletResult(accountId: string) {
  return { kind: 'wallet', accountId } as SearchResult;
}

describe('openSearchResult', () => {
  beforeEach(() => {
    jest.mocked(getActions).mockReturnValue(actions as unknown as ReturnType<typeof getActions>);
    jest.mocked(getIsHomeToolbarHidden).mockReturnValue(false);
    Object.values(actions).forEach((action) => action.mockReset());
    mockGlobal();
  });

  it('opens nothing to return from for the current wallet', () => {
    expect(openSearchResult(buildWalletResult(ACCOUNT_ID))).toBeUndefined();
    expect(actions.switchAccount).not.toHaveBeenCalled();
  });

  it('switches to another wallet without a screen to return from', () => {
    expect(openSearchResult(buildWalletResult('other'))).toBeUndefined();
    expect(actions.switchAccount).toHaveBeenCalledWith({ accountId: 'other' });
  });

  it('brings the wallet on screen from another section, for the current wallet and before switching to another', () => {
    mockGlobal({ isMarketOpen: true });
    openSearchResult(buildWalletResult(ACCOUNT_ID));
    expect(actions.switchToWallet).toHaveBeenCalledTimes(1);

    mockGlobal({ areSettingsOpen: true });
    openSearchResult(buildWalletResult('other'));
    expect(actions.switchToWallet).toHaveBeenCalledTimes(2);
    expect(actions.switchToWallet.mock.invocationCallOrder[1])
      .toBeLessThan(actions.switchAccount.mock.invocationCallOrder[0]);

    mockGlobal();
    openSearchResult(buildWalletResult(ACCOUNT_ID));
    expect(actions.switchToWallet).toHaveBeenCalledTimes(2);
  });

  it('returns from the in-app browser, but not from a page in a new tab', () => {
    const site = { kind: 'site', url: 'https://example.com', title: 'Example' } as SearchResult;

    jest.mocked(openSite).mockReturnValue(true);
    expect(openSearchResult(site)).toBe('browser');

    jest.mocked(openSite).mockReturnValue(false);
    expect(openSearchResult(site)).toBeUndefined();
  });

  it('brings a collection on screen from another section', () => {
    const collection = { kind: 'collection', collection: { chain: 'ton', address: 'EQ' } } as SearchResult;

    mockGlobal({ isExploreOpen: true });
    expect(openSearchResult(collection)).toBe('collection');
    expect(actions.switchToWallet).toHaveBeenCalledTimes(1);
    expect(actions.openNftCollection).toHaveBeenCalledWith({ chain: 'ton', address: 'EQ' });

    mockGlobal();
    openSearchResult(collection);
    expect(actions.switchToWallet).toHaveBeenCalledTimes(1);
  });

  it('gives a token the info of the swap, if it lacks its own, before showing it', () => {
    openSearchResult({ kind: 'token', token: { tokenId: 'ton:swap-only' } } as SearchResult);

    expect(actions.addSwapTokenInfo).toHaveBeenCalledWith({ tokenId: 'ton:swap-only' });
    expect(actions.addSwapTokenInfo.mock.invocationCallOrder[0])
      .toBeLessThan(actions.showTokenActivity.mock.invocationCallOrder[0]);
  });

  it('shows a token over the open Market, and over the wallet elsewhere', () => {
    const token = { kind: 'token', token: { tokenId: 'ton:native' } } as SearchResult;

    mockGlobal({ isMarketOpen: true });
    expect(openSearchResult(token)).toBe('token');
    expect(actions.switchToWallet).not.toHaveBeenCalled();
    expect(actions.openMarketToken).toHaveBeenCalledWith({ tokenId: 'ton:native' });

    mockGlobal({ isExploreOpen: true });
    openSearchResult(token);
    expect(actions.switchToWallet).toHaveBeenCalledTimes(1);
    expect(actions.showTokenActivity).toHaveBeenCalledWith({ tokenId: 'ton:native' });
  });

  it('opens Futures before the market, so the market belongs to Futures rather than to the wallet', () => {
    const market = { kind: 'futuresMarket', asset: { id: 'hyperliquid:hl:BTC' } } as SearchResult;

    expect(openSearchResult(market)).toBe('futuresMarket');
    expect(actions.openFuturesMarket).toHaveBeenCalledWith({ assetId: 'hyperliquid:hl:BTC' });
    expect(actions.switchToFutures.mock.invocationCallOrder[0])
      .toBeLessThan(actions.openFuturesMarket.mock.invocationCallOrder[0]);
  });

  it('returns from a chat only when no other screen hides the toolbar', () => {
    const chat = { kind: 'askAgent', query: 'What is TON?' } as SearchResult;

    expect(openSearchResult(chat)).toBe('agentChat');

    jest.mocked(getIsHomeToolbarHidden).mockReturnValue(true);
    expect(openSearchResult(chat)).toBeUndefined();
    expect(actions.openAgent).toHaveBeenCalledTimes(2);
  });

  it('asks a suggestion with the entry point of its hint', () => {
    const hintEntryPoint = {
      kind: 'emptyState', surface: 'agentTab', hintId: 'action.swap', catalogVersion: 'agent-starter-hints-v2',
    } as const;

    openSearchResult({ kind: 'askAgent', query: 'Swap tokens', hintEntryPoint });
    expect(actions.openAgent).toHaveBeenCalledWith({ message: 'Swap tokens', hintEntryPoint });
  });

  it('brings the wallet on screen before a view wallet opens over it from another section', () => {
    const wallet = { kind: 'externalWallet', chain: 'ton', address: 'UQ' } as SearchResult;

    mockGlobal({ isExploreOpen: true });
    expect(openSearchResult(wallet)).toBe('viewWallet');
    expect(actions.switchToWallet).toHaveBeenCalledTimes(1);
    expect(actions.switchToWallet.mock.invocationCallOrder[0])
      .toBeLessThan(actions.openTemporaryViewAccount.mock.invocationCallOrder[0]);
  });

  it('does not return to a view wallet that replaced another one', () => {
    const wallet = { kind: 'externalWallet', chain: 'ton', address: 'UQ' } as SearchResult;

    expect(openSearchResult(wallet)).toBe('viewWallet');

    mockGlobal({ currentTemporaryViewAccountId: 'temporary' });
    expect(openSearchResult(wallet)).toBeUndefined();
  });

  it('searches the web for a query and remembers it, but never for a secret phrase', () => {
    jest.mocked(openWebSearch).mockReset().mockReturnValue(true);

    expect(openSearchResult({ kind: 'searchWeb', query: 'ton' })).toBe('browser');
    expect(actions.addSearchHistoryQuery).toHaveBeenCalledWith({ query: 'ton' });
    expect(openWebSearch).toHaveBeenCalledWith('ton');
    actions.addSearchHistoryQuery.mockReset();
    jest.mocked(openWebSearch).mockClear();

    expect(openSearchResult({ kind: 'searchWeb', query: SECRET_PHRASE })).toBeUndefined();
    expect(openSearchResult({ kind: 'recentSearch', query: SECRET_PHRASE, searchedAt: 0 })).toBeUndefined();
    expect(actions.addSearchHistoryQuery).not.toHaveBeenCalled();
    expect(openWebSearch).not.toHaveBeenCalled();
  });

  it.each<SearchResult>([
    { kind: 'openWebsite', url: SECRET_PHRASE_URL, title: SECRET_PHRASE_URL },
    { kind: 'site', url: SECRET_PHRASE_URL, title: 'Stored site' },
    { kind: 'site', url: `https://example.com/?q=${SECRET_PHRASE.replaceAll(' ', '%2C')}`, title: 'Stored site' },
    { kind: 'app', url: SECRET_PHRASE_URL, name: 'Stored app' },
    { kind: 'openInApp', url: `${SELF_PROTOCOL}transfer/UQ?text=${SECRET_PHRASE.replaceAll(' ', '+')}` },
  ])('opens and stores no $kind link with a secret phrase', (result) => {
    jest.mocked(openSite).mockReset().mockReturnValue(true);
    jest.mocked(processSelfDeeplink).mockClear();

    expect(openSearchResult(result)).toBeUndefined();
    expect(openSite).not.toHaveBeenCalled();
    expect(processSelfDeeplink).not.toHaveBeenCalled();
  });

  it('searches the web for no part of a secret phrase, while a link stops only at a whole one', () => {
    const words = SECRET_PHRASE.split(' ').slice(0, 6).join(' ');
    const url = `https://example.com/${words.replaceAll(' ', '-')}`;
    jest.mocked(openSite).mockReset().mockReturnValue(true);
    jest.mocked(openWebSearch).mockReset();

    expect(openSearchResult({ kind: 'searchWeb', query: words })).toBeUndefined();
    expect(openWebSearch).not.toHaveBeenCalled();

    expect(openSearchResult({ kind: 'openWebsite', url, title: url })).toBe('browser');
    expect(openSearchResult({ kind: 'site', url, title: 'Stored site' })).toBe('browser');
  });
});
