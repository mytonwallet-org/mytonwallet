import React from '../../../../lib/teact/teact';
import TeactDOM from '../../../../lib/teact/teact-dom';
import { addActionHandler, setGlobal } from '../../../../global';

import type { GlobalState } from '../../../../global/types';

import * as config from '../../../../config';
import { INITIAL_STATE } from '../../../../global/initialState';
import { cloneDeep } from '../../../../util/iteratees';
import { pause } from '../../../../util/schedulers';

import Header from './Header';

// A copy whose `IS_EXPLORER` a test can replace
jest.mock('../../../../config', () => ({ __esModule: true, ...jest.requireActual('../../../../config') }));
jest.mock('../../../../hooks/useLang', () => {
  const lang = Object.assign((key: string) => key, { code: 'en', isRtl: false });

  return { __esModule: true, default: () => lang };
});

const RENDER_DELAY_MS = 100;
const ACCOUNT_ID = '0-mainnet';
const SWITCH_ACCOUNT_SELECTOR = 'button[title="Switch Account"]';
const HIDE_BALANCE_SELECTOR = 'button[aria-label="Hide Sensitive Data"]';

const openAccountSelector = jest.fn();
addActionHandler('openAccountSelector', () => {
  openAccountSelector();
});

describe('Header', () => {
  let root: HTMLDivElement;

  async function renderHeader() {
    TeactDOM.render(<Header />, root);
    await pause(RENDER_DELAY_MS);
  }

  beforeEach(() => {
    setGlobal({
      ...cloneDeep(INITIAL_STATE),
      currentAccountId: ACCOUNT_ID,
      accounts: {
        byId: { [ACCOUNT_ID]: { type: 'mnemonic', title: 'Wallet 3', byChain: { ton: { address: 'address' } } } },
      },
    } as GlobalState);
    openAccountSelector.mockClear();
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it('opens the wallet switcher from the name of the current wallet', async () => {
    await renderHeader();

    const title = root.querySelector<HTMLButtonElement>(SWITCH_ACCOUNT_SELECTOR)!;
    expect(title.textContent).toBe('Wallet 3');

    title.click();
    await pause(RENDER_DELAY_MS);

    expect(openAccountSelector).toHaveBeenCalledTimes(1);
  });

  it('offers to hide the balance', async () => {
    await renderHeader();

    expect(root.querySelector(HIDE_BALANCE_SELECTOR)).not.toBeNull();
  });

  it('names the wallet of the Explorer without offering to switch it or hide the balance', async () => {
    jest.replaceProperty(config, 'IS_EXPLORER', true);
    await renderHeader();

    expect(root.querySelector(SWITCH_ACCOUNT_SELECTOR)).toBeNull();
    expect(root.querySelector(HIDE_BALANCE_SELECTOR)).toBeNull();
    expect(root.textContent).toContain('Wallet 3');
  });
});
