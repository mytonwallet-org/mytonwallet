// Imports schedule layout work, so they must share the test clock
import '../../../tests/initFakeTimers';

import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';
import { setGlobal } from '../../global';

import type { ApiCardsInfo } from '../../api/types';

import { INITIAL_STATE } from '../../global/initialState';

import MintCardButton from './MintCardButton';

const ACCOUNT_ID = '0-mainnet';
const SUBMITTED_AT = Date.UTC(2027, 0, 15, 8);
const DAY = 24 * 60 * 60 * 1000;
const FRAME = 100;

describe('MintCardButton', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    jest.setSystemTime(SUBMITTED_AT);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.runAllTimersAsync();
    root.remove();
  });

  function isWandLoading() {
    return Boolean(root.querySelector('.icon-magic-wand-loading'));
  }

  it('stops the minting wand 24 hours after the payment, with no state change', async () => {
    setGlobal({
      ...INITIAL_STATE,
      currentAccountId: ACCOUNT_ID,
      byAccountId: {
        [ACCOUNT_ID]: { config: { cardsInfo: {} as ApiCardsInfo }, cardMintSubmittedAt: SUBMITTED_AT },
      },
    });
    TeactDOM.render(<MintCardButton accountId={ACCOUNT_ID} />, root);
    await jest.advanceTimersByTimeAsync(FRAME);

    expect(isWandLoading()).toBe(true);

    await jest.advanceTimersByTimeAsync(DAY - 1 - FRAME);
    expect(isWandLoading()).toBe(true);

    // A render lands in the next frame
    await jest.advanceTimersByTimeAsync(1 + FRAME);
    expect(isWandLoading()).toBe(false);
    expect(root.querySelector('.icon-magic-wand')).not.toBeNull();
  });
});
