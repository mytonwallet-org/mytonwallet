import '../../../../tests/initFakeTimers';
import '../../../global/actions/ui/misc';

import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';
import { getGlobal, setGlobal } from '../../../global';

import { INITIAL_STATE } from '../../../global/initialState';

import PositionListSummary from './PositionListSummary';

jest.mock('../../../api', () => ({ callApi: jest.fn(), callApiWithThrow: jest.fn() }));

describe('Futures totals while the balance is hidden', () => {
  let root: HTMLDivElement;

  beforeAll(() => {
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } });
  });

  afterAll(() => {
    Reflect.deleteProperty(document, 'fonts');
  });

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    setGlobal({
      ...INITIAL_STATE,
      settings: { ...INITIAL_STATE.settings, animationLevel: 0, isSensitiveDataHidden: true },
    });
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.advanceTimersByTimeAsync(1000);
    root.remove();
  });

  it('shows the total alone for a few seconds after a tap and keeps the balance hidden', async () => {
    TeactDOM.render(<PositionListSummary totalEquity="1500" totalPnl="25" totalReturnOnEquity="0.02" />, root);
    await flushUi();
    expect(getTotal(root).getAttribute('aria-hidden')).toBe('true');

    getTotal(root).click();
    await flushUi();
    expect(getTotal(root).getAttribute('aria-hidden')).toBe('false');
    expect(getGlobal().settings.isSensitiveDataHidden).toBe(true);

    await jest.advanceTimersByTimeAsync(5000);
    expect(getTotal(root).getAttribute('aria-hidden')).toBe('true');
  });
});

function getTotal(container: HTMLElement) {
  return container.querySelector<HTMLElement>('.rounded-font')!.parentElement!;
}

async function flushUi() {
  await jest.advanceTimersByTimeAsync(100);
}
