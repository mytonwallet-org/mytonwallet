import React from '../lib/teact/teact';
import TeactDOM from '../lib/teact/teact-dom';

import { setUpdateStartedAt } from '../global/helpers/updatingStatus';
import useUpdateIndicator from './useUpdateIndicator';

// Under fake timers, intervals never run once the selectors are loaded. The probe passes its account, so the hook does
// not need them.
jest.mock('../global/selectors', () => ({ selectCurrentAccountId: () => undefined }));

const ACCOUNT_ID = '0-ton-mainnet';
// A state change renders on the next animation frame
const RENDER_DELAY = 50;

function Probe() {
  const isUpdating = useUpdateIndicator('balance', ACCOUNT_ID);

  return <div data-updating={String(isUpdating)} />;
}

describe('useUpdateIndicator', () => {
  let root: HTMLDivElement;

  const getIsShown = () => root.querySelector('div')?.dataset.updating === 'true';

  beforeEach(async () => {
    jest.useFakeTimers();
    root = document.createElement('div');
    document.body.append(root);
    TeactDOM.render(<Probe />, root);
    await jest.advanceTimersByTimeAsync(0);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.advanceTimersByTimeAsync(0);
    root.remove();
    setUpdateStartedAt(ACCOUNT_ID, 'balance', undefined);
    jest.useRealTimers();
  });

  it('shows an update that lasts over 2 seconds until it ends', async () => {
    setUpdateStartedAt(ACCOUNT_ID, 'balance', Date.now());

    // The hook checks once a second, so the indicator appears between 2 and 3 seconds into the update
    await jest.advanceTimersByTimeAsync(1_900);
    expect(getIsShown()).toBe(false);

    await jest.advanceTimersByTimeAsync(1_100 + RENDER_DELAY);
    expect(getIsShown()).toBe(true);

    setUpdateStartedAt(ACCOUNT_ID, 'balance', undefined);
    await jest.advanceTimersByTimeAsync(1_000);
    expect(getIsShown()).toBe(false);
  });

  it('ignores the updates of other kinds and accounts', async () => {
    setUpdateStartedAt(ACCOUNT_ID, 'activities', Date.now());
    setUpdateStartedAt('1-ton-mainnet', 'balance', Date.now());

    await jest.advanceTimersByTimeAsync(5_000);
    expect(getIsShown()).toBe(false);

    setUpdateStartedAt(ACCOUNT_ID, 'activities', undefined);
    setUpdateStartedAt('1-ton-mainnet', 'balance', undefined);
  });
});
