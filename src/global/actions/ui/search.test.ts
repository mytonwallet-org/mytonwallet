import './search';

import type { GlobalState, OpenableSection } from '../../types';

import { SECOND } from '../../../util/dateFormat';
import { buildPerpsMarketFixture } from '../../../../tests/helpers/perpsMarket';
import { addActionHandler, getGlobal } from '../../index';
import { INITIAL_STATE } from '../../initialState';

jest.mock('../../index', () => ({
  addActionHandler: jest.fn(),
  getGlobal: jest.fn(),
  setGlobal: jest.fn(),
  getActions: jest.fn(() => ({})),
}));

type ActionHandler = (global: GlobalState, actions: AnyLiteral, payload?: AnyLiteral) => GlobalState | undefined;

const QUERY = 'wallet';
const RESUMED_SEARCH = { isOpen: true, query: QUERY, isResumed: true };
const ACCOUNT_ID = '0-mainnet';

function getHandler(name: string): ActionHandler {
  const call = (addActionHandler as jest.Mock).mock.calls.find(([actionName]) => actionName === name);
  return call![1] as ActionHandler;
}

function runAction(name: string, global: Partial<GlobalState>, actions: AnyLiteral = {}, payload?: AnyLiteral) {
  return getHandler(name)(global as GlobalState, actions, payload);
}

describe('search suspension', () => {
  let actions: Record<string, jest.Mock>;

  beforeEach(() => {
    jest.useFakeTimers();
    actions = {
      closeSearch: jest.fn(),
      switchToWallet: jest.fn(),
      switchToAgent: jest.fn(),
      switchToExplore: jest.fn(),
      switchToMarket: jest.fn(),
      switchToFutures: jest.fn(),
      switchToSettings: jest.fn(),
      switchToPortfolio: jest.fn(),
      loadExploreSites: jest.fn(),
    };
  });

  afterEach(() => {
    // Ends a pending closing timer, so it cannot close the search of the next test
    runAction('closeSearch', {});
    jest.useRealTimers();
  });

  // The store then holds the suspended search, which its closing timer reads
  function suspendSearch(
    shouldRestoreFocus?: boolean,
    global: Partial<GlobalState> = {},
    originSection?: OpenableSection,
  ) {
    const suspended = runAction(
      'suspendSearch',
      { ...global, search: { isOpen: true } },
      actions,
      {
        query: QUERY, resultScreen: 'token', originSection, shouldRestoreFocus,
      },
    )!;
    jest.mocked(getGlobal).mockReturnValue(suspended);

    return suspended;
  }

  function getSwitchedActionNames() {
    return Object.keys(actions).filter((name) => name.startsWith('switchTo') && actions[name].mock.calls.length);
  }

  it('hides the search and keeps its query, the screen of the result and both sections', () => {
    expect(suspendSearch(true, { isMarketOpen: true }, 'explore').search).toEqual({
      isOpen: false,
      query: QUERY,
      suspendedAt: Date.now(),
      resultScreen: 'token',
      section: 'market',
      originSection: 'explore',
      shouldRestoreFocus: true,
    });
  });

  it('returns from a setting to the section the search was opened in', () => {
    // The search was opened over the wallet
    const suspended = suspendSearch(undefined, { areSettingsOpen: true });

    expect(runAction('resumeSearch', suspended, actions)!.search).toEqual(RESUMED_SEARCH);
    expect(getSwitchedActionNames()).toEqual(['switchToWallet']);
  });

  it('returns from a chat to the section the search was opened in', () => {
    const suspended = suspendSearch(undefined, { isAgentOpen: true }, 'explore');

    expect(runAction('resumeSearch', suspended, actions)!.search).toEqual(RESUMED_SEARCH);
    expect(getSwitchedActionNames()).toEqual(['switchToExplore']);
  });

  it('returns from a Futures market to the wallet the search was opened over', () => {
    const suspended = suspendSearch(undefined, { isFuturesOpen: true });

    expect(suspended.search!.section).toBe('futures');
    expect(runAction('resumeSearch', suspended, actions)!.search).toEqual(RESUMED_SEARCH);
    expect(getSwitchedActionNames()).toEqual(['switchToWallet']);
  });

  it('returns from a token to Futures the search was opened in', () => {
    const suspended = suspendSearch(undefined, {}, 'futures');

    expect(runAction('resumeSearch', suspended, actions)!.search).toEqual(RESUMED_SEARCH);
    expect(getSwitchedActionNames()).toEqual(['switchToFutures']);
  });

  it('stays in the section of a result that opened where the search was', () => {
    const suspended = suspendSearch(undefined, { areSettingsOpen: true }, 'settings');

    expect(runAction('resumeSearch', suspended, actions)!.search).toEqual(RESUMED_SEARCH);
    expect(getSwitchedActionNames()).toEqual([]);
  });

  it('closes the search on a return into another section', () => {
    const suspended = suspendSearch(undefined, { isAgentOpen: true });

    expect(runAction('resumeSearch', { ...suspended, isAgentOpen: undefined }, actions)!.search).toBeUndefined();
    expect(runAction('resumeSearch', suspended, actions)!.search).toEqual(RESUMED_SEARCH);
  });

  it('leaves alone a search that its closing timer does not belong to, as after an account switch', () => {
    const suspended = suspendSearch();
    // The account switch drops the search without this action, and the search opens again
    jest.mocked(getGlobal).mockReturnValue({ ...suspended, search: { isOpen: true } });

    jest.advanceTimersByTime(10 * SECOND);
    expect(actions.closeSearch).not.toHaveBeenCalled();
  });

  it('shows the search again with the same query on a return within 10 seconds', () => {
    const suspended = suspendSearch();
    jest.advanceTimersByTime(10 * SECOND - 1);

    expect(runAction('resumeSearch', suspended, actions)!.search).toEqual(RESUMED_SEARCH);

    jest.advanceTimersByTime(SECOND);
    expect(actions.closeSearch).not.toHaveBeenCalled();
  });

  it('gives the focus back to the field on a return when it had the focus', () => {
    const resumed = runAction('resumeSearch', suspendSearch(true), actions)!;

    expect(resumed.search).toEqual({ ...RESUMED_SEARCH, shouldRestoreFocus: true });
  });

  it('closes the search 10 seconds after the suspension', () => {
    suspendSearch();

    jest.advanceTimersByTime(10 * SECOND - 1);
    expect(actions.closeSearch).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(actions.closeSearch).toHaveBeenCalledTimes(1);
  });

  it('closes the search on a return after 10 seconds, even when the closing timer is late', () => {
    const suspended = suspendSearch();
    jest.setSystemTime(Date.now() + 10 * SECOND);

    expect(runAction('resumeSearch', suspended, actions)!.search).toBeUndefined();
  });

  it('keeps a search opened again after the suspension', () => {
    suspendSearch();
    runAction('openSearch', INITIAL_STATE, actions);

    jest.advanceTimersByTime(10 * SECOND);
    expect(actions.closeSearch).not.toHaveBeenCalled();
  });

  it('does not suspend a closed search', () => {
    expect(runAction('suspendSearch', {}, actions, { query: QUERY })).toBeUndefined();

    jest.advanceTimersByTime(10 * SECOND);
    expect(actions.closeSearch).not.toHaveBeenCalled();
  });

  it('does not resume a search that was not suspended', () => {
    expect(runAction('resumeSearch', { search: { isOpen: true } }, actions)).toBeUndefined();
  });
});

describe('openSearch', () => {
  function openSearch({
    hasArbitrum = true, market = buildPerpsMarketFixture(), ...overrides
  }: { hasArbitrum?: boolean; market?: GlobalState['perps']['market'] } & Partial<GlobalState> = {}) {
    const actions = { loadPerpsMarket: jest.fn(), loadExploreSites: jest.fn() };
    const global = {
      ...INITIAL_STATE,
      isFuturesEnabled: true,
      currentAccountId: ACCOUNT_ID,
      accounts: {
        byId: {
          [ACCOUNT_ID]: {
            type: 'mnemonic',
            byChain: { ton: { address: 'UQ' }, ...(hasArbitrum && { arbitrum: { address: '0x1' } }) },
          },
        },
      },
      perps: { ...INITIAL_STATE.perps, market },
      ...overrides,
    } as GlobalState;

    const { search } = runAction('openSearch', global, actions)!;

    return { ...actions, search };
  }

  it('loads a stale Futures catalog once for an account that can read Futures', () => {
    expect(openSearch().loadPerpsMarket).toHaveBeenCalledTimes(1);
    expect(openSearch({ hasArbitrum: false }).loadPerpsMarket).not.toHaveBeenCalled();
  });

  it('keeps a fresh Futures catalog', () => {
    const market = { ...buildPerpsMarketFixture(), assetsFetchedAt: Date.now() };

    expect(openSearch({ market }).loadPerpsMarket).not.toHaveBeenCalled();
  });
});

describe('addSearchHistoryQuery', () => {
  it('ignores a query of spaces', () => {
    expect(runAction('addSearchHistoryQuery', {}, {}, { query: '  ' })).toBeUndefined();
  });
});

describe('setSearchEmptySectionMode', () => {
  it('keeps the modes of the other sections', () => {
    const settings = { searchEmptySectionModes: { chats: 'suggested' } } as GlobalState['settings'];

    const result = runAction('setSearchEmptySectionMode', { settings }, {}, { section: 'tokens', mode: 'recent' })!;

    expect(result.settings.searchEmptySectionModes).toEqual({ chats: 'suggested', tokens: 'recent' });
  });
});

describe('addSwapTokenInfo', () => {
  const SWAP_ASSET = {
    name: 'Swap Coin', symbol: 'SWC', chain: 'ton', tokenId: 'ton-swap-coin', decimals: 9, isPopular: false,
    priceUsd: 2,
  };

  it('gives a token known only to the swap the swap\'s data, and leaves the rest as they are', () => {
    const known = { ...SWAP_ASSET, tokenId: 'ton-known', priceUsd: 5, percentChange24h: 1 };
    const otherChainAsset = { ...SWAP_ASSET, tokenId: 'other-coin', chain: 'other' };
    const global = {
      tokenInfo: { byTokenId: { 'ton-known': known } },
      swapTokenInfo: {
        byTokenId: {
          'ton-swap-coin': SWAP_ASSET,
          'ton-known': { ...SWAP_ASSET, tokenId: 'ton-known' },
          'other-coin': otherChainAsset,
        },
      },
    } as unknown as Partial<GlobalState>;

    const { tokenInfo } = runAction('addSwapTokenInfo', global, {}, { tokenId: 'ton-swap-coin' })!;
    expect(tokenInfo.byTokenId['ton-swap-coin']).toEqual({ ...SWAP_ASSET, percentChange24h: 0 });
    expect(runAction('addSwapTokenInfo', global, {}, { tokenId: 'ton-known' })).toBeUndefined();
    expect(runAction('addSwapTokenInfo', global, {}, { tokenId: 'ton-unknown' })).toBeUndefined();
    expect(runAction('addSwapTokenInfo', global, {}, { tokenId: 'other-coin' })).toBeUndefined();
  });
});
