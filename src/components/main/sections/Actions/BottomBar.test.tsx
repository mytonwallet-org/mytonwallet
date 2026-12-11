import React from '../../../../lib/teact/teact';
import TeactDOM from '../../../../lib/teact/teact-dom';
import { addActionHandler, setGlobal } from '../../../../global';

import { INITIAL_STATE } from '../../../../global/initialState';
import { cloneDeep } from '../../../../util/iteratees';
import { pause } from '../../../../util/schedulers';

import useHideBottomBar from '../../../../hooks/useHideBottomBar';

import BottomBar from './BottomBar';

jest.mock('../../../ui/AnimatedIconWithPreview', () => ({ __esModule: true, default: () => undefined }));

// Long enough for Teact to run the effects of a render and render the change they make
const RENDER_DELAY_MS = 100;

const openedActions: string[] = [];
addActionHandler('closeSearch', () => {
  openedActions.push('closeSearch');
});
addActionHandler('switchToWallet', () => {
  openedActions.push('switchToWallet');
});

function Harness({ isHidden }: { isHidden: boolean }) {
  useHideBottomBar(isHidden);

  return <BottomBar onTabReselect={jest.fn()} />;
}

describe('BottomBar', () => {
  let root: HTMLDivElement;

  async function render(isHidden: boolean) {
    TeactDOM.render(<Harness isHidden={isHidden} />, root);
    await pause(RENDER_DELAY_MS);
  }

  beforeEach(() => {
    setGlobal(cloneDeep(INITIAL_STATE));
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await pause(RENDER_DELAY_MS);
    root.remove();
  });

  it('keeps its tabs out of the focus order while a screen hides it', async () => {
    await render(true);
    const bar = root.firstElementChild as HTMLElement;
    expect(bar.inert).toBe(true);

    await render(false);
    expect(bar.inert).toBe(false);
  });

  // The tab closes the page of a search result, and the search left under it would take that for a return to it
  it('closes the search left under a result before a tab leads home', async () => {
    await render(false);
    [...root.querySelectorAll('button')].find(({ textContent }) => textContent === 'Wallet')!.click();
    await pause(RENDER_DELAY_MS);

    expect(openedActions).toEqual(['closeSearch', 'switchToWallet']);
  });
});
