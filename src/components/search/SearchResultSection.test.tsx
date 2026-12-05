import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import type { SearchEmptySectionMode } from '../../global/types';
import type { SearchSection } from './types';

import { SECOND } from '../../util/dateFormat';
import { animateHeightReveal, animateShift } from '../../util/layoutChangeAnimation';
import { pause } from '../../util/schedulers';

import SearchResultSection from './SearchResultSection';

jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en' }),
}));
jest.mock('../../util/layoutChangeAnimation', () => ({
  animateHeightReveal: jest.fn(),
  animateShift: jest.fn(),
}));

// Teact renders a change on the next frame
const RENDER_DELAY_MS = 100;
// The cross-fade of the lists in `SearchResultSection.module.scss`
const MODE_SWITCH_DURATION_MS = 250;
const SECTION_WIDTH = 320;
const SWAP_SUGGESTIONS: SearchSection['suggestions'] = {
  starterHints: { catalogVersion: 'agent-starter-hints-v2', items: [{ id: 'action.swap', group: 'action' }] },
  hints: [{ id: 'action.swap', langCode: 'en', title: 'Swap tokens', subtitle: '', prompt: 'Swap tokens' }],
};

type ResizeCallback = (entries: Array<{ borderBoxSize: Array<{ inlineSize: number; blockSize: number }> }>) => void;

const resizeCallbacks = new Map<Element, ResizeCallback>();

class ResizeObserverMock {
  constructor(private callback: ResizeCallback) {}

  observe(element: Element) {
    resizeCallbacks.set(element, this.callback);
  }

  disconnect() {}
}

// Without a mode the section shows the results of a typed query
function Harness({ mode, isModeSwitchAnimated }: { mode?: SearchEmptySectionMode; isModeSwitchAnimated?: boolean }) {
  const section: SearchSection = {
    key: 'tokens',
    results: [],
    emptyMode: mode && { section: 'tokens', mode, modes: ['recent', 'suggested'] },
  };

  return (
    <div>
      <SearchResultSection
        section={section}
        firstIndex={0}
        activeIndex={-1}
        resultIdPrefix="result-"
        isModeSwitchAnimated={isModeSwitchAnimated}
        baseCurrency="USD"
        perpsCurrency={{ code: 'USD', rate: '1' }}
        onOpen={jest.fn()}
        onSupportClick={jest.fn()}
      />
      <div className="below" />
    </div>
  );
}

describe('SearchResultSection', () => {
  let root: HTMLDivElement;
  let originalResizeObserver: typeof ResizeObserver;

  async function render(mode?: SearchEmptySectionMode, isModeSwitchAnimated?: boolean) {
    TeactDOM.render(<Harness mode={mode} isModeSwitchAnimated={isModeSwitchAnimated} />, root);
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
  }

  function getSection() {
    return root.firstElementChild!.firstElementChild as HTMLElement;
  }

  function resizeSection(height: number) {
    resizeCallbacks.get(getSection())!([{ borderBoxSize: [{ inlineSize: SECTION_WIDTH, blockSize: height }] }]);
  }

  // The test setup renders the global state with real timers, and a frame it requested holds back the next ones
  beforeAll(() => pause(RENDER_DELAY_MS));

  beforeEach(async () => {
    originalResizeObserver = window.ResizeObserver;
    window.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver;
    jest.useFakeTimers();
    root = document.createElement('div');
    document.body.append(root);
    jest.mocked(animateHeightReveal).mockClear();
    jest.mocked(animateShift).mockClear();

    await render('recent');
    resizeSection(100);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    root.remove();
    resizeCallbacks.clear();
    jest.useRealTimers();
    window.ResizeObserver = originalResizeObserver;
  });

  it('reveals the growth of a switched section and moves the sections below from their old places', async () => {
    await render('suggested', true);
    resizeSection(260);

    expect(animateHeightReveal).toHaveBeenCalledWith(getSection(), 100, 260, MODE_SWITCH_DURATION_MS);
    expect(animateShift).toHaveBeenCalledWith(root.querySelector('.below'), 0, -160, MODE_SWITCH_DURATION_MS);
  });

  it('cuts a switched section that shrinks down to its new height and moves the sections below up', async () => {
    await render('suggested', true);
    resizeSection(40);

    expect(animateHeightReveal).toHaveBeenCalledWith(getSection(), 100, 40, MODE_SWITCH_DURATION_MS);
    expect(animateShift).toHaveBeenCalledWith(root.querySelector('.below'), 0, 60, MODE_SWITCH_DURATION_MS);
  });

  it('shows the new list at once when the switch does not play out', async () => {
    await render('suggested');
    resizeSection(260);
    await jest.advanceTimersByTimeAsync(SECOND);

    expect(animateHeightReveal).not.toHaveBeenCalled();
    expect(animateShift).not.toHaveBeenCalled();
    expect(root.querySelector('.Transition-fade')).toBeNull();
  });

  it('leaves alone a height change outside the switch of its lists', async () => {
    resizeSection(260);

    await render('suggested', true);
    // The cross-fade ends within a second
    await jest.advanceTimersByTimeAsync(SECOND);
    resizeSection(100);

    expect(animateHeightReveal).not.toHaveBeenCalled();
    expect(animateShift).not.toHaveBeenCalled();
  });

  it('asks a tapped suggestion with the entry point the Agent gives its hint', async () => {
    const onOpen = jest.fn();
    const section: SearchSection = { key: 'chats', results: [], suggestions: SWAP_SUGGESTIONS };
    TeactDOM.render(
      <SearchResultSection
        section={section}
        firstIndex={0}
        activeIndex={-1}
        resultIdPrefix="result-"
        baseCurrency="USD"
        perpsCurrency={{ code: 'USD', rate: '1' }}
        onOpen={onOpen}
        onSupportClick={jest.fn()}
      />,
      root,
    );
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);

    root.querySelector('button')!.click();

    expect(onOpen).toHaveBeenCalledWith({
      kind: 'askAgent',
      query: 'Swap tokens',
      hintEntryPoint: {
        kind: 'emptyState', surface: 'agentTab', hintId: 'action.swap', catalogVersion: 'agent-starter-hints-v2',
      },
    });
  });

  it('leaves alone the next lists after a query typed during the switch', async () => {
    await render('suggested', true);
    await render();
    // The query is cleared before the removed cross-fade would have ended, and the section comes back without a switch
    await render('suggested', true);
    resizeSection(260);

    expect(animateHeightReveal).not.toHaveBeenCalled();
    expect(animateShift).not.toHaveBeenCalled();
  });
});
