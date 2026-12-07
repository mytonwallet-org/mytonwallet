import React, { useEffect, useRef, useState } from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';
import { addActionHandler, getGlobal, setGlobal } from '../../global';

import type { AgentThreadListItemV2 } from '../../api/agentV2/protocol/types';
import type { ApiPerpsMarketAsset, ApiTokenWithPrice } from '../../api/types';
import type { AgentV2StarterHintsView } from '../agentV2/useAgentSuggestions';

import { MAIN_ACCOUNT_ID, TON_USDT_MAINNET } from '../../config';
import { INITIAL_STATE } from '../../global/initialState';
import { clearSearchHistory } from '../../global/reducers';
import { cloneDeep } from '../../util/iteratees';
import { pause, waitFor } from '../../util/schedulers';
import { openSite, openWebSearch } from '../../util/sites';
import { buildPerpsMarketFixture } from '../../../tests/helpers/perpsMarket';
import { callApi } from '../../api';
import useAgentSuggestions from '../agentV2/useAgentSuggestions';

import SearchPanel from './SearchPanel';
import { SEARCH_TRANSITION_DURATION_MS } from './SearchPanelAsync';

jest.mock('../../api', () => ({ callApi: jest.fn(() => Promise.resolve(undefined)) }));
jest.mock('../../util/sites', () => ({ openSite: jest.fn(), openWebSearch: jest.fn() }));
// The same function on every render, as `useLang` returns while the language stays
jest.mock('../../hooks/useLang', () => {
  const lang = Object.assign((key: string) => key, { code: 'en' });
  return { __esModule: true, default: () => lang };
});
jest.mock('../agentV2/useAgentSuggestions', () => ({
  ...jest.requireActual('../agentV2/useAgentSuggestions'), __esModule: true, default: jest.fn(),
}));
// The panel fades in for longer than a test takes to show its lists and change them within that time
jest.mock('./SearchPanelAsync', () => ({ SEARCH_TRANSITION_DURATION_MS: 600 }));

// Teact renders a change on the next frame, and the search runs once the typing pauses for 40 ms
const RENDER_DELAY_MS = 50;
const SECRET_WORDS = 'abandon ability able about above absent absorb abstract absurd abuse access accident'.split(' ');
const LOOKALIKE_TOKEN_ID = 'ton-lookalike';
const SWAP_SUGGESTIONS: AgentV2StarterHintsView = {
  starterHints: { catalogVersion: 'agent-starter-hints-v2', items: [{ id: 'action.swap', group: 'action' }] },
  hints: [{ id: 'action.swap', langCode: 'en', title: 'Swap tokens', subtitle: '', prompt: 'Swap tokens' }],
};

const closeSearch = jest.fn();
const suspendSearch = jest.fn();
const showTokenActivity = jest.fn();
const openAgent = jest.fn();
const openSearch = jest.fn();
const handleLoadingChange = jest.fn();
const handleAutocompleteChange = jest.fn();
const handleSelectedResultIdChange = jest.fn();

addActionHandler('closeSearch', () => {
  closeSearch();
});
addActionHandler('suspendSearch', () => {
  suspendSearch();
});
addActionHandler('showTokenActivity', (global, actions, payload) => {
  showTokenActivity(payload);
});
addActionHandler('switchToAgent', () => undefined);
addActionHandler('openSearch', (global, actions, payload) => {
  openSearch(payload);
});
addActionHandler('openAgent', (global, actions, payload) => {
  openAgent(payload);
});
addActionHandler('clearSearchHistory', clearSearchHistory);
addActionHandler('addSwapTokenInfo', () => undefined);
addActionHandler('setSearchEmptySectionMode', (global, actions, { section, mode }) => ({
  ...global,
  settings: {
    ...global.settings,
    searchEmptySectionModes: { ...global.settings.searchEmptySectionModes, [section]: mode },
  },
}));

let input: HTMLInputElement | undefined;

function Harness({ query }: { query: string }) {
  const inputRef = useRef<HTMLInputElement>();

  return (
    <div>
      <input ref={inputRef} />
      <SearchPanel
        query={query}
        inputRef={inputRef}
        resultsId="results"
        onLoadingChange={handleLoadingChange}
        onAutocompleteChange={handleAutocompleteChange}
        onSelectedResultIdChange={handleSelectedResultIdChange}
      />
    </div>
  );
}

describe('SearchPanel', () => {
  const originalScrollTo = Element.prototype.scrollTo;
  let root: HTMLDivElement;

  async function render(query: string) {
    TeactDOM.render(<Harness query={query} />, root);
    await pause(RENDER_DELAY_MS);
    input = root.querySelector('input')!;
  }

  function getRowTitles() {
    return [...root.querySelectorAll('[role="option"]')].map((row) => row.textContent);
  }

  function getSelectedRows() {
    return [...root.querySelectorAll('[role="option"][aria-selected="true"]')];
  }

  async function press(key: string) {
    input!.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
    await pause(RENDER_DELAY_MS);
  }

  function getButton(label: string) {
    return [...root.querySelectorAll('button')].find((button) => button.textContent === label)!;
  }

  function setLookalikePrice(priceUsd: number) {
    const global = getGlobal();
    const lookalike = global.tokenInfo.byTokenId[LOOKALIKE_TOKEN_ID];
    setGlobal({
      ...global,
      tokenInfo: { byTokenId: { ...global.tokenInfo.byTokenId, [LOOKALIKE_TOKEN_ID]: { ...lookalike, priceUsd } } },
    });
  }

  // The empty query with one recent token, so Tokens and Stocks shows its Recent list with the switch to Trending
  async function renderWithRecentToken() {
    const global = getGlobal();
    setGlobal({
      ...global,
      byAccountId: {
        [MAIN_ACCOUNT_ID]: { ...global.byAccountId[MAIN_ACCOUNT_ID], recentTokenIds: [LOOKALIKE_TOKEN_ID] },
      },
    });
    await render('');
    expect(await waitFor(() => getRowTitles().some((title) => title?.includes('Copy')), 10, 30)).toBe(true);
  }

  // The panel scrolls to the top for each query, and jsdom has no scrolling of an element
  beforeAll(() => {
    Element.prototype.scrollTo = jest.fn();
  });

  afterAll(() => {
    Element.prototype.scrollTo = originalScrollTo;
  });

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    jest.mocked(useAgentSuggestions).mockReturnValue(undefined);
    jest.mocked(callApi).mockImplementation(() => Promise.resolve(undefined));

    const global = cloneDeep(INITIAL_STATE);
    // A token that copies the name and the symbol of the trusted USDT, and the only one the wallet holds
    const lookalike: ApiTokenWithPrice = {
      ...TON_USDT_MAINNET, tokenId: LOOKALIKE_TOKEN_ID, name: 'Tether USD Copy', tokenAddress: 'EQ-lookalike',
      priceUsd: 0, percentChange24h: 0,
    };
    setGlobal({
      ...global,
      currentAccountId: MAIN_ACCOUNT_ID,
      accounts: {
        byId: { [MAIN_ACCOUNT_ID]: { title: 'Wallet', type: 'mnemonic', byChain: { ton: { address: 'UQ-wallet' } } } },
      },
      byAccountId: { [MAIN_ACCOUNT_ID]: { balances: { byTokenId: { [LOOKALIKE_TOKEN_ID]: 1_000_000n } } } },
      tokenInfo: { byTokenId: { ...global.tokenInfo.byTokenId, [LOOKALIKE_TOKEN_ID]: lookalike } },
    });
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await pause(RENDER_DELAY_MS);
    root.remove();
    jest.clearAllMocks();
  });

  it('shows the Agent\'s suggestions with the switch to the Recent chats for the empty query', async () => {
    jest.mocked(useAgentSuggestions).mockReturnValue(SWAP_SUGGESTIONS);
    await render('');

    expect(await waitFor(() => Boolean(root.querySelector('[role="group"]')), 10, 30)).toBe(true);
    expect(root.querySelector('[role="group"]')!.textContent).toBe('$universal_search_recent·Suggest');
    expect([...root.querySelectorAll('button')].map((button) => button.textContent)).toContain('Swap tokens');
  });

  it.each([
    [['settings'], true],
    [['agentChatMenu'], false],
  ] as const)('offers Contact Support only while the config lists Settings: %j', async (entryPoints, isOffered) => {
    jest.mocked(useAgentSuggestions).mockReturnValue(SWAP_SUGGESTIONS);
    jest.mocked(callApi).mockImplementation(((name: string) => Promise.resolve(
      name === 'getAgentV2SupportHandoffStatus' ? 'available' : undefined,
    )) as typeof callApi);
    const global = getGlobal();
    setGlobal({ ...global, restrictions: { ...global.restrictions, agentSupportEntryPoints: [...entryPoints] } });
    await render('');

    expect(await waitFor(() => Boolean(getButton('Swap tokens')), 10, 30)).toBe(true);
    // The availability the offer waits for has come
    await pause(RENDER_DELAY_MS);
    expect(Boolean(getButton('$agent_support_contact'))).toBe(isOffered);
  });

  it('makes the trusted USDT the best match over a held token that copies its name', async () => {
    await render('tether');

    expect(await waitFor(() => getRowTitles().length > 1, 10, 30)).toBe(true);
    expect(getRowTitles()[0]).toContain('Tether USD');
    expect(getRowTitles()[0]).not.toContain('Copy');
  });

  it('tells why a query with a secret gets no rows that send it, and a plain query gets no such note', async () => {
    await render(SECRET_WORDS.slice(0, 6).join(' '));
    const isNoteShown = () => Boolean(root.textContent?.includes('$search_request_blocked_by_security_policy'));
    expect(await waitFor(isNoteShown, 10, 30)).toBe(true);

    await render('tether');
    expect(await waitFor(() => getRowTitles().some((title) => title?.includes('Tether USD')), 10, 30)).toBe(true);
    expect(root.textContent).not.toContain('$search_request_blocked_by_security_policy');
  });

  it('opens nothing on Enter for a link made of a part of a secret phrase', async () => {
    await render(`${SECRET_WORDS.slice(0, 6).join('.')}.com`);
    await pause(RENDER_DELAY_MS);

    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    await pause(RENDER_DELAY_MS);

    expect(openSite).not.toHaveBeenCalled();
    expect(openWebSearch).not.toHaveBeenCalled();
    expect(closeSearch).not.toHaveBeenCalled();
    expect(suspendSearch).not.toHaveBeenCalled();
  });

  it('clears the recent searches from the header of their section', async () => {
    const global = getGlobal();
    const searchHistory = [{ query: 'staking rewards', date: 2 }, { query: 'staking apy', date: 1 }];
    setGlobal({
      ...global,
      byAccountId: { [MAIN_ACCOUNT_ID]: { ...global.byAccountId[MAIN_ACCOUNT_ID], searchHistory } },
    });
    await render('staking');
    expect(await waitFor(() => Boolean(getButton('Clear All')), 10, 30)).toBe(true);

    getButton('Clear All').click();

    expect(await waitFor(() => !getButton('Clear All'), 10, 30)).toBe(true);
    expect(getRowTitles().join()).not.toContain('staking apy');
    expect(getGlobal().byAccountId[MAIN_ACCOUNT_ID].searchHistory).toBeUndefined();
  });

  it('leaves the Enter that confirms a word of an input method to it', async () => {
    await render('example.com');
    expect(await waitFor(() => getRowTitles().length > 0, 10, 30)).toBe(true);

    // Safari sends it after `compositionend`, with `isComposing` already false
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, cancelable: true }));
    await pause(RENDER_DELAY_MS);
    expect(openSite).not.toHaveBeenCalled();

    await press('Enter');
    expect(openSite).toHaveBeenCalled();
  });

  it('drops the selection once its row leaves the list, so Enter opens nothing', async () => {
    const answerChatList = mockChatLists([makeChat('1', 3), makeChat('2', 2), makeChat('3', 1)]);
    const handleError = jest.fn();
    window.addEventListener('error', handleError);

    await render('');
    expect(await waitFor(() => getRowTitles()[2] === 'Chat 3', 10, 30)).toBe(true);
    await press('ArrowDown');
    await press('ArrowDown');
    await press('ArrowDown');
    expect(getSelectedRows().map((row) => row.textContent)).toEqual(['Chat 3']);

    await answerChatList([makeChat('4', 4)]);
    expect(await waitFor(() => getRowTitles()[0] === 'Chat 4', 10, 30)).toBe(true);
    await pause(RENDER_DELAY_MS);
    expect(getSelectedRows()).toEqual([]);

    await press('Enter');
    window.removeEventListener('error', handleError);
    expect(handleError).not.toHaveBeenCalled();
    expect(openAgent).not.toHaveBeenCalled();
    expect(suspendSearch).not.toHaveBeenCalled();
    expect(closeSearch).not.toHaveBeenCalled();
  });

  it('keeps the selection on its row when the list is reordered', async () => {
    const answerChatList = mockChatLists([makeChat('1', 3), makeChat('2', 2), makeChat('3', 1)]);

    await render('');
    expect(await waitFor(() => getRowTitles()[2] === 'Chat 3', 10, 30)).toBe(true);
    await press('ArrowDown');
    await press('ArrowDown');
    expect(getSelectedRows().map((row) => row.textContent)).toEqual(['Chat 2']);

    await answerChatList([makeChat('1', 3), makeChat('2', 4), makeChat('3', 1)]);
    expect(await waitFor(() => getRowTitles()[0] === 'Chat 2', 10, 30)).toBe(true);
    await pause(RENDER_DELAY_MS);
    expect(getSelectedRows().map((row) => row.textContent)).toEqual(['Chat 2']);

    // The arrows go on from the new place of the row
    await press('ArrowDown');
    expect(getSelectedRows().map((row) => row.textContent)).toEqual(['Chat 1']);

    await press('Enter');
    expect(openAgent).toHaveBeenCalledWith({ threadId: '1' });
  });

  it('keeps the selection on its row through a price update', async () => {
    // A held token with a price leads its section, so the update of the price leaves the row in its place
    setLookalikePrice(1);
    await render('tether');
    expect(await waitFor(() => getRowTitles().some((title) => title?.includes('Copy')), 10, 30)).toBe(true);

    const lookalikeIndex = getRowTitles().findIndex((title) => title?.includes('Copy'));
    for (let i = 0; i <= lookalikeIndex; i++) {
      await press('ArrowDown');
    }
    const selectedTitle = getSelectedRows()[0].textContent;
    expect(selectedTitle).toContain('Copy');

    setLookalikePrice(2);
    // The row shows the new value of the balance
    expect(await waitFor(() => getRowTitles()[lookalikeIndex] !== selectedTitle, 10, 30)).toBe(true);
    await pause(RENDER_DELAY_MS);
    expect(getSelectedRows().map((row) => row.textContent)).toEqual([getRowTitles()[lookalikeIndex]]);

    await press('Enter');
    expect(showTokenActivity).toHaveBeenCalledWith({ tokenId: LOOKALIKE_TOKEN_ID });
  });

  it('counts only the rows of the list a section switches to while the old one fades out', async () => {
    await renderWithRecentToken();
    await pause(SEARCH_TRANSITION_DURATION_MS);

    getButton('Trending').click();
    expect(await waitFor(() => Boolean(root.querySelector('.Transition_slide-from')), 10, 30)).toBe(true);
    await pause(RENDER_DELAY_MS);

    await press('ArrowUp');
    expect(root.querySelector('.Transition_slide-from')).not.toBeNull();
    const rows = [...root.querySelectorAll('[role="option"]:not(.Transition_slide-from *)')];
    expect(getSelectedRows()).toEqual([rows.at(-1)]);
    expect(handleSelectedResultIdChange).toHaveBeenLastCalledWith(rows.at(-1)!.id);

    // Trending ends with the stablecoins
    await press('Enter');
    expect(rows.at(-1)!.textContent).toContain(TON_USDT_MAINNET.name);
    expect(showTokenActivity).toHaveBeenCalledWith({ tokenId: TON_USDT_MAINNET.tokenId });
  });

  it.each([
    ['shows at once the suggestions that arrive while the panel fades in', 50, false],
    ['plays out the switch to the suggestions that arrive after the panel has appeared', 900, true],
  ])('%s', async (_, arrivalMs, isAnimated) => {
    jest.mocked(useAgentSuggestions).mockImplementation(() => {
      const [suggestions, setSuggestions] = useState<AgentV2StarterHintsView>();
      useEffect(() => {
        const timeout = setTimeout(() => setSuggestions(SWAP_SUGGESTIONS), arrivalMs);
        return () => clearTimeout(timeout);
      }, []);
      return suggestions;
    });
    await render('');

    const hasSuggestions = () => Boolean(getButton('Swap tokens'));
    expect(await waitFor(hasSuggestions, 40, 50)).toBe(true);

    expect(Boolean(root.querySelector('.Transition_slide-from'))).toBe(isAnimated);
  });

  it.each([
    ['finds a Futures market for an account that can read Futures', true, true],
    ['hides cached Futures markets when the flag is missing', true, false],
    ['finds no Futures market for an account without an Arbitrum address', false, true],
  ] as const)('%s', async (_, hasArbitrum, isFuturesEnabled) => {
    const bitcoin = {
      id: 'hyperliquid:hl:BTC', symbol: 'BTC', displayName: 'Bitcoin', chain: 'hyperliquid', context: { markPx: '1' },
    } as ApiPerpsMarketAsset;
    const global = getGlobal();
    const account = global.accounts!.byId[MAIN_ACCOUNT_ID];
    setGlobal({
      ...global,
      accounts: {
        byId: {
          [MAIN_ACCOUNT_ID]: {
            ...account, byChain: { ...account.byChain, ...(hasArbitrum && { arbitrum: { address: '0x1' } }) },
          },
        },
      },
      isFuturesEnabled,
      perps: { ...global.perps, market: buildPerpsMarketFixture([bitcoin]) },
    });

    await render('bitcoin');
    // `Ask Agent` shows the query once the sections of the query are ready
    expect(await waitFor(() => getRowTitles().includes('bitcoin'), 10, 30)).toBe(true);
    expect(getRowTitles().some((title) => title?.includes('Bitcoin'))).toBe(hasArbitrum && isFuturesEnabled);
  });

  it('gives each row an id and reports the one the arrows select', async () => {
    await render('tether');
    expect(await waitFor(() => getRowTitles().length > 1, 10, 30)).toBe(true);
    expect(root.querySelector('[role="listbox"]')!.id).toBe('results');

    await press('ArrowDown');
    await press('ArrowDown');
    expect(handleSelectedResultIdChange).toHaveBeenLastCalledWith('results-1');
    expect(getSelectedRows().map((row) => row.id)).toEqual(['results-1']);
  });
});

function makeChat(id: string, day: number) {
  return { thread: { id, title: `Chat ${id}`, lastActivityAt: `2026-11-0${day}T10:00:00Z` } } as AgentThreadListItemV2;
}

// The stored chats come at once. The fresh list comes once the request for it is made and the returned function
// answers it.
function mockChatLists(storedChats: AgentThreadListItemV2[]) {
  let answerList: (threads: AgentThreadListItemV2[]) => void = () => undefined;
  jest.mocked(callApi).mockImplementation(((name: string) => (name === 'getAgentV2CachedThreads'
    ? Promise.resolve(storedChats)
    : new Promise<unknown>((resolve) => {
      answerList = (threads) => resolve({ ok: true, value: { protocolVersion: 4, threads } });
    }))) as unknown as typeof callApi);

  return async (threads: AgentThreadListItemV2[]) => {
    expect(await waitFor(() => jest.mocked(callApi).mock.calls.some(([name]) => name === 'listAgentV2Threads'), 10, 50))
      .toBe(true);
    answerList(threads);
  };
}
