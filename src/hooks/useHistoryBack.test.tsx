import React from '../lib/teact/teact';
import TeactDOM from '../lib/teact/teact-dom';

import { pause } from '../util/schedulers';
import useHistoryBack from './useHistoryBack';

// Enough for a render, the history operations it defers to the next frame, and the `popstate` of two traversals
const SETTLE_MS = 400;
const TWO_FRAMES_MS = 34;
// A browser gets to the entry it was asked for a few frames later, whatever is pushed meanwhile, while jsdom does at once
const TRAVERSAL_MS = 100;

const onSearchBack = jest.fn();
const onSectionBack = jest.fn();
const onPageBack = jest.fn();

interface OwnProps {
  isSectionOpen?: boolean;
  isPageOpen?: boolean;
  isSearchResumed?: boolean;
}

/** A search result opened as a page of a section, whose closing resumes the search, which adds a record of its own */
function Harness({ isSectionOpen, isPageOpen, isSearchResumed }: OwnProps) {
  useHistoryBack({ isActive: true, onBack: onSearchBack });
  useHistoryBack({ isActive: isSectionOpen, onBack: onSectionBack });
  useHistoryBack({ isActive: isPageOpen, onBack: onPageBack });
  useHistoryBack({ isActive: isSearchResumed, onBack: onSearchBack });

  return undefined;
}

describe('useHistoryBack', () => {
  let root: HTMLDivElement;
  let states: unknown[];
  let position: number;
  let targetPosition: number | undefined;

  function goBack(delta: number) {
    const target = (targetPosition ?? position) + delta;
    targetPosition = target;
    setTimeout(() => {
      position = target;
      if (targetPosition === target) targetPosition = undefined;
      window.dispatchEvent(new PopStateEvent('popstate', { state: states[position] }));
    }, TRAVERSAL_MS);
  }

  beforeAll(() => {
    states = [window.history.state];
    position = 0;
    jest.spyOn(window.history, 'go').mockImplementation((delta) => goBack(delta!));
    jest.spyOn(window.history, 'pushState').mockImplementation((state) => {
      states = [...states.slice(0, ++position), state];
    });
  });

  beforeEach(async () => {
    root = document.createElement('div');
    document.body.append(root);
    TeactDOM.render(<Harness isSectionOpen isPageOpen />, root);
    await pause(SETTLE_MS);
    jest.clearAllMocks();
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await pause(SETTLE_MS);
    root.remove();
  });

  // The history then goes back twice, and tells of each time as it does of the browser's Back
  it('keeps the search that resumes as the two records over it close one frame after another', async () => {
    TeactDOM.render(<Harness isSectionOpen />, root);
    await pause(TWO_FRAMES_MS);
    TeactDOM.render(<Harness />, root);
    await pause(TWO_FRAMES_MS);
    TeactDOM.render(<Harness isSearchResumed />, root);
    await pause(SETTLE_MS);

    expect(jest.mocked(window.history.go).mock.calls).toEqual([[-1], [-1]]);
    expect(onSearchBack).not.toHaveBeenCalled();
  });

  it('goes back from the search that resumed right after a record over it closed', async () => {
    TeactDOM.render(<Harness isSectionOpen />, root);
    await pause(TWO_FRAMES_MS);
    TeactDOM.render(<Harness isSectionOpen isSearchResumed />, root);
    await pause(SETTLE_MS);

    goBack(-1);
    await pause(SETTLE_MS);

    expect(onSearchBack).toHaveBeenCalledTimes(1);
    expect(onSectionBack).not.toHaveBeenCalled();
  });

  it('leaves no record behind a page that opens and closes again', async () => {
    const openPosition = position;
    for (let i = 0; i < 3; i++) {
      TeactDOM.render(<Harness isSectionOpen />, root);
      await pause(SETTLE_MS);
      expect(position).toBe(openPosition - 1);

      TeactDOM.render(<Harness isSectionOpen isPageOpen />, root);
      await pause(SETTLE_MS);
      expect(position).toBe(openPosition);
    }
  });

  it('closes one record with each Back of the browser', async () => {
    goBack(-1);
    await pause(SETTLE_MS);

    expect(onPageBack).toHaveBeenCalledTimes(1);
    expect(onSectionBack).not.toHaveBeenCalled();
  });
});
