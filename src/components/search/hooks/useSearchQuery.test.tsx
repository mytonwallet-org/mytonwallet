import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import type { GlobalState } from '../../../global/types';

import { pause } from '../../../util/schedulers';
import useSearchQuery from './useSearchQuery';

import { getIsPortrait } from '../../../hooks/useDeviceScreen';

const mockOpenSearch = jest.fn();
const mockCloseSearch = jest.fn();
jest.mock('../../../global', () => ({
  ...jest.requireActual('../../../global'),
  getActions: () => ({ openSearch: mockOpenSearch, closeSearch: mockCloseSearch }),
}));
jest.mock('../../../hooks/useDeviceScreen', () => ({ getIsPortrait: jest.fn() }));

// Teact renders a state change on the next frame
const FRAME_MS = 60;
const QUERY = 'ton';

let query: string;
let setQuery: (query: string) => void;
let renderedQueries: string[] = [];

function Harness({ search }: { search?: GlobalState['search'] }) {
  [query, setQuery] = useSearchQuery(true, search);
  renderedQueries.push(query);
  return undefined;
}

describe('useSearchQuery', () => {
  let root: HTMLDivElement;

  async function render(search: GlobalState['search']) {
    TeactDOM.render(<Harness search={search} />, root);
    await pause(FRAME_MS);
  }

  async function renderWithTypedQuery(search: GlobalState['search']) {
    await render(search);
    setQuery(QUERY);
    await pause(FRAME_MS);
  }

  function buildSuspendedSearch(): GlobalState['search'] {
    return { isOpen: false, query: QUERY, suspendedAt: Date.now(), resultScreen: 'token' };
  }

  async function unmount() {
    TeactDOM.render(undefined, root);
    await pause(FRAME_MS);
  }

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    mockOpenSearch.mockReset();
    mockCloseSearch.mockReset();
  });

  afterEach(() => {
    root.remove();
  });

  it('hands the open search over to the toolbar of the other layout', async () => {
    await renderWithTypedQuery({ isOpen: true });
    jest.mocked(getIsPortrait).mockReturnValue(false);
    await unmount();

    expect(mockOpenSearch).toHaveBeenCalledWith({ query: QUERY });
    expect(mockCloseSearch).not.toHaveBeenCalled();
  });

  it('empties the field under an opened result and gives the query back when the search resumes', async () => {
    await renderWithTypedQuery({ isOpen: true });
    await render(buildSuspendedSearch());

    expect(query).toBe('');

    renderedQueries = [];
    await render({ isOpen: true, query: QUERY });

    // An empty query in between would clear the results that the resumed search still shows
    expect(new Set(renderedQueries)).toEqual(new Set([QUERY]));
  });

  it('keeps what was typed before the store opened the search', async () => {
    await renderWithTypedQuery(undefined);
    await render({ isOpen: true });

    expect(query).toBe(QUERY);
  });

  it('starts empty when a new search opens under an opened result', async () => {
    await renderWithTypedQuery({ isOpen: true });
    await render(buildSuspendedSearch());
    await render({ isOpen: true });

    expect(query).toBe('');
  });

  it('leaves a suspended search to the toolbar of the other layout as it is', async () => {
    await renderWithTypedQuery(buildSuspendedSearch());
    jest.mocked(getIsPortrait).mockReturnValue(false);
    await unmount();

    expect(mockOpenSearch).not.toHaveBeenCalled();
    expect(mockCloseSearch).not.toHaveBeenCalled();
  });

  it('closes the search when the toolbar leaves with its screen in the same layout', async () => {
    await renderWithTypedQuery({ isOpen: true });
    jest.mocked(getIsPortrait).mockReturnValue(true);
    await unmount();

    expect(mockCloseSearch).toHaveBeenCalledTimes(1);
    expect(mockOpenSearch).not.toHaveBeenCalled();
  });
});
