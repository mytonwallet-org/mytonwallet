import React, { useRef } from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import type { GlobalState, OpenableSection, SearchResultScreen } from '../../../global/types';

import { SECOND } from '../../../util/dateFormat';
import { pause } from '../../../util/schedulers';
import useSearchSuspension from './useSearchSuspension';

import useHideHomeToolbar from '../../../hooks/useHideHomeToolbar';
import useHistoryBack from '../../../hooks/useHistoryBack';

const mockCloseSearch = jest.fn();
const mockResumeSearch = jest.fn();
jest.mock('../../../global', () => ({
  ...jest.requireActual('../../../global'),
  getActions: () => ({ closeSearch: mockCloseSearch, resumeSearch: mockResumeSearch }),
}));

const mockOnResultBack = jest.fn();
const mockOnSectionListBack = jest.fn();

// Teact renders a change on the next frame, the history moves in the frame after it
const RENDER_DELAY_MS = 100;

const OPEN_SEARCH = { isOpen: true, query: 'ton' };

interface HarnessProps {
  search?: GlobalState['search'];
  isResultScreenOpen?: boolean;
  otherResultScreenCount?: number;
  activeSection?: OpenableSection;
  isToolbarHidden?: boolean;
  hasResultRecord?: boolean;
  isSectionListShown?: boolean;
}

function Harness({
  search,
  isResultScreenOpen = false,
  otherResultScreenCount = 0,
  activeSection,
  isToolbarHidden = false,
  hasResultRecord = false,
  isSectionListShown = false,
}: HarnessProps) {
  const inputRef = useRef<HTMLInputElement>();

  useSearchSuspension(isResultScreenOpen, otherResultScreenCount, inputRef, search, activeSection);
  useHideHomeToolbar(isToolbarHidden);
  // The screen of a result with a history record of its own, as a modal has
  useHistoryBack({ isActive: hasResultRecord, onBack: mockOnResultBack });
  // The list of a section with a record of its own, as the list of Settings has
  useHistoryBack({ isActive: isSectionListShown, onBack: mockOnSectionListBack });

  return <input ref={inputRef} />;
}

function buildSuspendedSearch(resultScreen: SearchResultScreen = 'token'): GlobalState['search'] {
  return { isOpen: false, query: 'ton', suspendedAt: Date.now(), resultScreen };
}

function getHistoryIndex() {
  return (window.history.state as { index: number } | undefined)?.index;
}

describe('useSearchSuspension', () => {
  let root: HTMLDivElement;

  async function render(props: HarnessProps) {
    TeactDOM.render(<Harness {...props} />, root);
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
  }

  // The test setup renders the global state with real timers, and a frame it requested holds back the next ones
  beforeAll(() => pause(RENDER_DELAY_MS));

  beforeEach(() => {
    jest.useFakeTimers();
    root = document.createElement('div');
    document.body.append(root);
    mockCloseSearch.mockReset();
    mockResumeSearch.mockReset();
    mockOnResultBack.mockReset();
    mockOnSectionListBack.mockReset();
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    root.remove();
    jest.useRealTimers();
  });

  it('shows the search again when the screen of the result closes', async () => {
    await render({ search: OPEN_SEARCH });
    const suspended = buildSuspendedSearch();
    await render({ search: suspended, isResultScreenOpen: true });

    await jest.advanceTimersByTimeAsync(5 * SECOND);
    expect(mockResumeSearch).not.toHaveBeenCalled();

    await render({ search: suspended });
    expect(mockResumeSearch).toHaveBeenCalledTimes(1);
  });

  it('shows the search again without waiting for the closing screen to finish its animation', async () => {
    await render({ search: OPEN_SEARCH });
    const suspended = buildSuspendedSearch();
    await render({ search: suspended, isResultScreenOpen: true });
    await render({ search: suspended });

    expect(mockResumeSearch).toHaveBeenCalledWith(undefined, { forceOnHeavyAnimation: true });
  });

  it('waits for the screen of a result that opens later', async () => {
    await render({ search: OPEN_SEARCH });
    const suspended = buildSuspendedSearch();
    await render({ search: suspended });

    await jest.advanceTimersByTimeAsync(SECOND);
    expect(mockResumeSearch).not.toHaveBeenCalled();

    await render({ search: suspended, isResultScreenOpen: true });
    await render({ search: suspended });
    expect(mockResumeSearch).toHaveBeenCalledTimes(1);
  });

  it('keeps waiting while a screen that the result opened takes its place', async () => {
    await render({ search: OPEN_SEARCH });
    const suspended = buildSuspendedSearch('nft');
    await render({ search: suspended, isResultScreenOpen: true });

    // The NFT opens its collection in its own place
    await render({ search: suspended, otherResultScreenCount: 1 });
    expect(mockResumeSearch).not.toHaveBeenCalled();

    await render({ search: suspended });
    expect(mockResumeSearch).toHaveBeenCalledTimes(1);
  });

  it('shows the search again when the result closes over a screen shown before it', async () => {
    await render({ search: OPEN_SEARCH });
    const suspended = buildSuspendedSearch('nft');
    // A token stays shown under the NFT, as in landscape
    await render({ search: suspended, isResultScreenOpen: true, otherResultScreenCount: 1 });

    await render({ search: suspended, otherResultScreenCount: 1 });
    expect(mockResumeSearch).toHaveBeenCalledTimes(1);
  });

  it('takes the closing of a chat from the toolbar it hid', async () => {
    await render({ search: OPEN_SEARCH });
    const suspended = buildSuspendedSearch('agentChat');
    // The Agent is open, its list does not hide the toolbar
    await render({ search: suspended, isResultScreenOpen: true });
    await render({ search: suspended, isResultScreenOpen: true, isToolbarHidden: true });
    expect(mockResumeSearch).not.toHaveBeenCalled();

    await render({ search: suspended, isResultScreenOpen: true });
    expect(mockResumeSearch).toHaveBeenCalledTimes(1);
  });

  it('closes the search at once when another section opens over the result', async () => {
    await render({ search: OPEN_SEARCH });
    const suspended = buildSuspendedSearch();
    // A token shown over the wallet
    await render({ search: suspended, isResultScreenOpen: true });

    await jest.advanceTimersByTimeAsync(SECOND);
    expect(mockCloseSearch).not.toHaveBeenCalled();

    // Explore opens through the bottom bar, and the token stays selected under it
    await render({ search: suspended, isResultScreenOpen: true, activeSection: 'explore' });
    expect(mockCloseSearch).toHaveBeenCalledTimes(1);
    expect(mockResumeSearch).not.toHaveBeenCalled();
  });

  it('closes a search of the addon once the addon is left', async () => {
    const search = { ...OPEN_SEARCH, isAddonSearch: true };
    await render({ search, activeSection: 'addon' });
    expect(mockCloseSearch).not.toHaveBeenCalled();

    // The browser's Back may lead from the addon while the search is open over it, and the backend may turn it off
    await render({ search });
    expect(mockCloseSearch).toHaveBeenCalledTimes(1);
  });

  it('keeps the search when the result switches the section to show its screen', async () => {
    await render({ search: OPEN_SEARCH, activeSection: 'explore' });
    const suspended = buildSuspendedSearch();
    await render({ search: suspended, activeSection: 'explore' });
    // The token shows over the wallet, which the route switched to
    await render({ search: suspended, isResultScreenOpen: true });

    await jest.advanceTimersByTimeAsync(SECOND);
    expect(mockCloseSearch).not.toHaveBeenCalled();

    await render({ search: suspended });
    expect(mockResumeSearch).toHaveBeenCalledTimes(1);
  });

  it('closes the search with the first Back after a return from a setting to the section of the search', async () => {
    await render({});
    const rootIndex = getHistoryIndex()!;

    await render({ search: OPEN_SEARCH });
    // A setting opens its own screen in Settings
    const suspended = buildSuspendedSearch('settings');
    await render({
      search: suspended, isResultScreenOpen: true, activeSection: 'settings', hasResultRecord: true,
    });
    expect(getHistoryIndex()).toBe(rootIndex + 2);

    window.history.back();
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    expect(mockOnResultBack).toHaveBeenCalledTimes(1);

    // The list of Settings shows and pushes its record above the search's record
    await render({ search: suspended, activeSection: 'settings', isSectionListShown: true });
    expect(getHistoryIndex()).toBe(rootIndex + 2);
    expect(mockResumeSearch).toHaveBeenCalledTimes(1);

    // The resumed search switches to the wallet, where it was opened, and Settings closes with its list
    await render({ search: OPEN_SEARCH });

    window.history.back();
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    expect(mockCloseSearch).toHaveBeenCalledTimes(1);
    expect(mockOnSectionListBack).not.toHaveBeenCalled();

    await render({});
    expect(getHistoryIndex()).toBe(rootIndex);
  });

  it('closes the search with the first Back after a return to the list it was opened over', async () => {
    await render({});
    const rootIndex = getHistoryIndex()!;

    await render({ activeSection: 'settings', isSectionListShown: true });
    await render({ search: OPEN_SEARCH, activeSection: 'settings', isSectionListShown: true });
    // A setting opens its own screen in place of the list of Settings, which closes its record under the search
    const suspended = buildSuspendedSearch('settings');
    await render({
      search: suspended, isResultScreenOpen: true, activeSection: 'settings', hasResultRecord: true,
    });
    expect(getHistoryIndex()).toBe(rootIndex + 3);

    window.history.back();
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    expect(mockOnResultBack).toHaveBeenCalledTimes(1);

    // The list shows again and pushes its record above the search's record
    await render({ search: suspended, activeSection: 'settings', isSectionListShown: true });
    expect(mockResumeSearch).toHaveBeenCalledTimes(1);

    await render({ search: OPEN_SEARCH, activeSection: 'settings', isSectionListShown: true });

    window.history.back();
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    expect(mockCloseSearch).toHaveBeenCalledTimes(1);
    expect(mockOnSectionListBack).not.toHaveBeenCalled();

    // The list stays with its record
    await render({ activeSection: 'settings', isSectionListShown: true });
    expect(getHistoryIndex()).toBe(rootIndex + 3);

    window.history.back();
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    expect(mockOnSectionListBack).toHaveBeenCalledTimes(1);

    await render({ activeSection: 'settings' });
    expect(getHistoryIndex()).toBe(rootIndex);
  });

  it('pushes one history record for a search opened after a resumed one closed', async () => {
    await render({});
    const rootIndex = getHistoryIndex()!;

    await render({ search: OPEN_SEARCH });
    await render({ search: buildSuspendedSearch(), isResultScreenOpen: true });
    await render({ search: OPEN_SEARCH });
    await render({});
    expect(getHistoryIndex()).toBe(rootIndex);

    await render({ search: OPEN_SEARCH });
    expect(getHistoryIndex()).toBe(rootIndex + 1);
  });

  it('shows the search again after Back from a view wallet opened from another section', async () => {
    await render({ search: OPEN_SEARCH, activeSection: 'explore' });
    // The route switches to the wallet first, and the view wallet shows over it once it loads
    const suspended = buildSuspendedSearch('viewWallet');
    await render({ search: suspended });
    await render({ search: suspended, isResultScreenOpen: true });

    await jest.advanceTimersByTimeAsync(5 * SECOND);
    await render({ search: suspended });
    expect(mockResumeSearch).toHaveBeenCalledTimes(1);
    expect(mockCloseSearch).not.toHaveBeenCalled();
  });

  it('gives the focus back to the field of a resumed search that had it', async () => {
    await render({ search: { ...OPEN_SEARCH, shouldRestoreFocus: true } });

    expect(document.activeElement).toBe(root.querySelector('input'));
  });

  it('leaves the focus alone for a search that did not have it', async () => {
    await render({ search: OPEN_SEARCH });

    expect(document.activeElement).not.toBe(root.querySelector('input'));
  });

  it('keeps the history record under the screen of the result and drops it there on expiry', async () => {
    await render({});
    const rootIndex = getHistoryIndex()!;

    await render({ search: OPEN_SEARCH });
    expect(getHistoryIndex()).toBe(rootIndex + 1);

    const suspended = buildSuspendedSearch();
    await render({ search: suspended, isResultScreenOpen: true, hasResultRecord: true });
    expect(getHistoryIndex()).toBe(rootIndex + 2);

    // The expiry closes the search under the result, which stays where it is
    await render({ isResultScreenOpen: true, hasResultRecord: true });
    expect(getHistoryIndex()).toBe(rootIndex + 2);
    expect(mockOnResultBack).not.toHaveBeenCalled();

    // The result closes, and both records leave the history together
    await render({});
    expect(getHistoryIndex()).toBe(rootIndex);
  });
});
