import type { ElementRef } from '../../../../lib/teact/teact';
import React from '../../../../lib/teact/teact';
import TeactDOM from '../../../../lib/teact/teact-dom';
import { addActionHandler, getGlobal, setGlobal } from '../../../../global';

import type { GlobalState } from '../../../../global/types';

import * as config from '../../../../config';
import { INITIAL_STATE } from '../../../../global/initialState';
import { cloneDeep } from '../../../../util/iteratees';
import { animateCapsuleEdges, animateCapsuleWidth, animateShift } from '../../../../util/layoutChangeAnimation';
import { pause } from '../../../../util/schedulers';

import useHomeToolbarLook from '../../../../hooks/useHomeToolbarLook';

import { SEARCH_TRANSITION_DURATION_MS } from '../../../search/SearchPanelAsync';
import HomeToolbar from './HomeToolbar';

let mockIsPortrait = false;

// A copy whose `IS_EXPLORER` a test can replace
jest.mock('../../../../config', () => ({ __esModule: true, ...jest.requireActual('../../../../config') }));

jest.mock('../../../../util/layoutChangeAnimation', () => ({
  animateCapsuleWidth: jest.fn(),
  animateCapsuleEdges: jest.fn(),
  animateShift: jest.fn(),
}));
jest.mock('../../../../hooks/useDeviceScreen', () => ({
  useDeviceScreen: () => ({ isPortrait: mockIsPortrait }),
  getIsPortrait: () => mockIsPortrait,
}));
jest.mock('../../../../hooks/useLang', () => {
  const lang = Object.assign((key: string) => key, { code: 'en', isRtl: false });

  return { __esModule: true, default: () => lang };
});
// The start group shows its QR scanner capsule
jest.mock('../../../../hooks/useQrScannerSupport', () => ({ __esModule: true, default: () => true }));
jest.mock('../../../search/SearchPanelAsync', () => ({
  ...jest.requireActual('../../../search/SearchPanelAsync'),
  __esModule: true,
  default: ({ ref, isAddonSearch, query, className }: {
    ref?: ElementRef<HTMLDivElement>;
    isAddonSearch?: boolean;
    query: string;
    className?: string;
  }) => (
    <div ref={ref} className={className} data-search-panel={isAddonSearch ? 'addon' : 'app'} data-query={query} />
  ),
}));
// Class names are their own keys, so that the test finds the parts of the toolbar by them. Jest maps the images to
// the same mocked module, so the mock also turns into the text of an image source.
jest.mock('./HomeToolbar.module.scss', () => new Proxy({}, {
  get: (target, key) => {
    if (key === '__esModule') return false;
    if (key === Symbol.toPrimitive) return () => 'image.svg';
    return key;
  },
}));

// Teact renders a change on the next frame
const RENDER_DELAY_MS = 100;
const ROW_GAP = '8px';
// The capsule with the QR scanner, the lock and the avatar, and the close button
const WIDTHS_BY_CLASS_NAME: Record<string, number> = { toggledAtStart: 44, group: 124, pill: 44 };
const ACCOUNT_ID = '0-mainnet';

const openSearch = jest.fn();
addActionHandler('openSearch', () => {
  openSearch();
});
const closeSearch = jest.fn();
addActionHandler('closeSearch', () => {
  closeSearch();
});

type RequestedLook = Parameters<typeof useHomeToolbarLook>[0];

function LookRequest({ look }: { look: RequestedLook }) {
  useHomeToolbarLook(look);

  return undefined;
}

describe('HomeToolbar search transition', () => {
  let root: HTMLDivElement;
  let requestRoot: HTMLDivElement;

  async function renderToolbar(isPortrait: boolean) {
    mockIsPortrait = isPortrait;
    TeactDOM.render(<HomeToolbar />, root);
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
  }

  function setCurrentAccount() {
    setGlobal({
      ...getGlobal(),
      currentAccountId: ACCOUNT_ID,
      accounts: {
        byId: { [ACCOUNT_ID]: { type: 'mnemonic', title: 'Wallet', byChain: { ton: { address: 'address' } } } },
      },
    } as GlobalState);
  }

  async function requestLooks(...looks: RequestedLook[]) {
    TeactDOM.render(<>{looks.map((look, index) => <LookRequest key={index} look={look} />)}</>, requestRoot);
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
  }

  async function setSearchOpen(isOpen: boolean) {
    setGlobal({ ...getGlobal(), search: { isOpen } });
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
  }

  function getToolbar() {
    return root.firstElementChild as HTMLElement;
  }

  function query(selector: string) {
    return root.querySelector<HTMLElement>(selector);
  }

  // jsdom has no `PointerEvent`
  function point(target: EventTarget, type: string, pointerType: 'mouse' | 'touch' = 'mouse') {
    target.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerType }));
  }

  // The test setup renders the global state with real timers, and a frame it requested holds back the next ones
  beforeAll(() => pause(RENDER_DELAY_MS));

  beforeEach(() => {
    jest.useFakeTimers();
    setGlobal(cloneDeep(INITIAL_STATE));
    root = document.createElement('div');
    requestRoot = document.createElement('div');
    document.body.append(root, requestRoot);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    TeactDOM.render(undefined, requestRoot);
    requestRoot.remove();
    TeactDOM.render(undefined, root);
    await jest.advanceTimersByTimeAsync(SEARCH_TRANSITION_DURATION_MS);
    root.remove();
    jest.useRealTimers();
  });

  it('opens the search as its field takes the focus', async () => {
    await renderToolbar(true);
    openSearch.mockClear();

    query('input')!.focus();
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);

    expect(openSearch).toHaveBeenCalledTimes(1);
  });

  it('closes the open search on a press beside it', async () => {
    await renderToolbar(false);
    await setSearchOpen(true);
    closeSearch.mockClear();

    point(requestRoot, 'pointerdown');
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);

    expect(closeSearch).toHaveBeenCalledTimes(1);
  });

  it('closes the open search on a tap beside it, but not on a touch there that turns into a scroll', async () => {
    await renderToolbar(false);
    await setSearchOpen(true);
    closeSearch.mockClear();

    point(requestRoot, 'pointerdown', 'touch');
    point(requestRoot, 'pointercancel', 'touch');
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    expect(closeSearch).not.toHaveBeenCalled();

    point(requestRoot, 'pointerdown', 'touch');
    point(requestRoot, 'pointerup', 'touch');
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    expect(closeSearch).toHaveBeenCalledTimes(1);
  });

  it('keeps the search open on a press in its results or in a modal opened from them', async () => {
    const portals = document.createElement('div');
    portals.id = 'portals';
    const modal = document.createElement('div');
    portals.append(modal);
    document.body.append(portals);
    await renderToolbar(false);
    await setSearchOpen(true);
    closeSearch.mockClear();

    point(query('[data-search-panel]')!, 'pointerdown');
    point(modal, 'pointerdown');
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    portals.remove();

    expect(closeSearch).not.toHaveBeenCalled();
  });

  it('keeps the search open on a press on the lock screen over it', async () => {
    await renderToolbar(false);
    await setSearchOpen(true);
    setGlobal({ ...getGlobal(), isAppLockActive: true });
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    closeSearch.mockClear();

    point(requestRoot, 'pointerdown');
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);

    expect(closeSearch).not.toHaveBeenCalled();
  });

  it('plays out the field taking the places of the capsules around it', async () => {
    jest.spyOn(window, 'getComputedStyle').mockReturnValue({ columnGap: ROW_GAP } as CSSStyleDeclaration);
    jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function getWidth(this: HTMLElement) {
      const className = Object.keys(WIDTHS_BY_CLASS_NAME).find((key) => this.classList.contains(key));
      return className ? WIDTHS_BY_CLASS_NAME[className] : 0;
    });
    setCurrentAccount();
    await renderToolbar(true);
    await setSearchOpen(true);

    const startContent = query('.startContent')!;
    expect(animateCapsuleWidth).toHaveBeenCalledWith(
      startContent.parentElement, 52, 80, SEARCH_TRANSITION_DURATION_MS, false,
    );
    expect(animateShift).toHaveBeenCalledWith(startContent, 52, 0, SEARCH_TRANSITION_DURATION_MS);
    expect(animateShift).toHaveBeenCalledWith(query('.clearArea'), -80, 0, SEARCH_TRANSITION_DURATION_MS);
  });

  it('keeps the capsules around the field at their places until they fade out', async () => {
    setCurrentAccount();
    await renderToolbar(true);
    await setSearchOpen(true);

    expect(query('.group.toggledAtStart')!.classList.contains('closing')).toBe(true);
    expect(query('.group.toggledAtEnd')!.classList.contains('closing')).toBe(true);
    expect(query('.pill.toggledAtEnd')!.classList.contains('closing')).toBe(false);

    await jest.advanceTimersByTimeAsync(SEARCH_TRANSITION_DURATION_MS);

    expect(query('.group.toggledAtStart')).toBeNull();
    expect(query('.group.toggledAtEnd')).toBeNull();
  });

  it('keeps the close button and the results until they fade out', async () => {
    setCurrentAccount();
    await renderToolbar(true);
    await setSearchOpen(true);
    await setSearchOpen(false);

    expect(query('.pill.toggledAtEnd')!.classList.contains('closing')).toBe(true);
    expect(query('[data-search-panel]')!.classList.contains('closing')).toBe(true);
    expect(query('.group.toggledAtStart')!.classList.contains('closing')).toBe(false);

    await jest.advanceTimersByTimeAsync(SEARCH_TRANSITION_DURATION_MS - RENDER_DELAY_MS - 1);

    expect(query('.pill.toggledAtEnd')).not.toBeNull();
    expect(query('[data-search-panel]')).not.toBeNull();

    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);

    expect(query('.pill.toggledAtEnd')).toBeNull();
    expect(query('[data-search-panel]')).toBeNull();
  });

  it('shows the results of a search resumed in landscape at once, without fading them in', async () => {
    await renderToolbar(false);
    const classNames: string[] = [];
    const observer = new MutationObserver((records) => {
      records.forEach(({ target, oldValue }) => {
        if ((target as HTMLElement).hasAttribute('data-search-panel')) classNames.push(oldValue ?? '');
      });
    });
    observer.observe(root, { subtree: true, attributeFilter: ['class'], attributeOldValue: true });

    setGlobal({ ...getGlobal(), search: { isOpen: true, isResumed: true } });
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    observer.disconnect();

    const panel = query('[data-search-panel]')!;
    classNames.push(panel.className);
    expect(panel.classList.contains('open')).toBe(true);
    expect(classNames.some((className) => className.split(' ').includes('not-open'))).toBe(false);
  });

  it('holds the search field alone in landscape, where the header above the card has the buttons', async () => {
    setCurrentAccount();
    await renderToolbar(false);

    const row = query('.row')!;
    expect(row.children).toHaveLength(1);
    expect(row.querySelector('input')).not.toBeNull();
  });

  it('folds the landscape field into a circle while a screen asks, and unfolds it for the open search', async () => {
    await renderToolbar(false);
    await requestLooks('circle');

    const row = query('.row')!;
    expect(row.classList.contains('rowCircle')).toBe(true);
    expect(row.classList.contains('rowHidden')).toBe(false);

    await setSearchOpen(true);

    expect(row.classList.contains('rowCircle')).toBe(false);
  });

  it('takes away the close button at once as the search closes into the circle', async () => {
    await renderToolbar(false);
    await requestLooks('circle');
    await setSearchOpen(true);

    expect(query('.pill.toggledAtEnd')!.classList.contains('closeButtonGone')).toBe(false);

    await setSearchOpen(false);

    expect(query('.pill.toggledAtEnd')!.classList.contains('closeButtonGone')).toBe(true);
  });

  it('moves the landscape field edges on from where an unfinished move left them', async () => {
    // The row has no width here, so the open search only takes the gap before the close button off the field's end
    const edgesLeftBehind = { insetInlineStart: '30px', insetInlineEnd: '-50px' };
    jest.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudoElement) => (
      (pseudoElement === '::before' ? edgesLeftBehind : {
        columnGap: ROW_GAP, maxWidth: '604px', paddingInlineStart: '0px', paddingInlineEnd: '0px',
      }) as CSSStyleDeclaration
    ));
    await renderToolbar(false);
    await setSearchOpen(true);

    expect(animateCapsuleEdges).toHaveBeenCalledWith(
      query('.startContent')!.parentElement, 30, -58, SEARCH_TRANSITION_DURATION_MS,
    );
  });

  it('raises the open landscape field to the Agent\'s field and lowers it as the search closes', async () => {
    await renderToolbar(false);

    expect(query('.row')!.classList.contains('rowRaised')).toBe(false);

    await setSearchOpen(true);

    expect(query('.row')!.classList.contains('rowRaised')).toBe(true);

    await setSearchOpen(false);

    expect(query('.row')!.classList.contains('rowRaised')).toBe(false);
  });

  it('shows the circle that one screen asks for over the request of another to leave', async () => {
    await renderToolbar(false);
    await requestLooks('hidden');

    expect(query('.row')!.classList.contains('rowHidden')).toBe(true);

    await requestLooks('hidden', 'circle');

    expect(query('.row')!.classList.contains('rowHidden')).toBe(false);
    expect(query('.row')!.classList.contains('rowCircle')).toBe(true);
  });

  it('keeps the portrait field whatever the screens ask for', async () => {
    await renderToolbar(true);
    await requestLooks('circle');

    expect(query('.row')!.classList.contains('rowCircle')).toBe(false);
  });

  it('covers the portrait screen until the results fade out', async () => {
    await renderToolbar(true);
    await setSearchOpen(true);

    expect(getToolbar().classList.contains('portraitSearchLayout')).toBe(true);
    expect(getToolbar().classList.contains('portraitSearchOpen')).toBe(true);

    await setSearchOpen(false);

    expect(getToolbar().classList.contains('portraitSearchLayout')).toBe(true);
    expect(getToolbar().classList.contains('portraitSearchOpen')).toBe(false);

    await jest.advanceTimersByTimeAsync(SEARCH_TRANSITION_DURATION_MS);

    expect(getToolbar().classList.contains('portraitSearchLayout')).toBe(false);
  });

  it.each([
    [true, true],
    [false, false],
  ])('in the Explorer, opens the app from a button above the row in portrait (%s)', async (isPortrait, isShown) => {
    jest.replaceProperty(config, 'IS_EXPLORER', true);
    await renderToolbar(isPortrait);

    expect(Boolean(query('a.openApp'))).toBe(isShown);
  });

  it.each([
    [false, true],
    [true, false],
  ])('offers to leave a temporary wallet outside the Explorer only (Explorer: %s)', async (isExplorer, isShown) => {
    jest.replaceProperty(config, 'IS_EXPLORER', isExplorer);
    setGlobal({ ...getGlobal(), currentTemporaryViewAccountId: 'temporary' });
    await renderToolbar(true);

    expect(Boolean(query('[aria-label="Back"]'))).toBe(isShown);
    expect(Boolean(query('a.openApp'))).toBe(isExplorer);
  });
});
