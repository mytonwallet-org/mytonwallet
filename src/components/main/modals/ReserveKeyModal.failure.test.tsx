import '../../../../tests/initFakeTimers';
import '../../../global/actions/api/reserveKey';

import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';
import { getGlobal, setGlobal } from '../../../global';

import { ApiTransactionDraftError } from '../../../api/types';
import { ReserveKeyPublicationState } from '../../../global/types';

import { INITIAL_STATE } from '../../../global/initialState';

import ReserveKeyModal from './ReserveKeyModal';

jest.mock('../../../api', () => ({ callApi: jest.fn(), onApiReady: jest.fn() }));
jest.mock('./QuantumOrb', () => () => undefined);
jest.mock('../../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en', isRtl: false }),
}));

test('an unsupported record offers only Close even if the wallet cannot pay a fee', async () => {
  const accountId = '0-mainnet';
  const portals = document.createElement('div');
  portals.id = 'portals';
  const root = document.createElement('div');
  document.body.append(portals, root);
  try {
    setGlobal({
      ...INITIAL_STATE,
      currentAccountId: accountId,
      currentReserveKeyPublication: {
        accountId,
        state: ReserveKeyPublicationState.Initial,
        error: '$qp_unsupported_version',
        estimate: { error: ApiTransactionDraftError.InsufficientBalance },
      },
    });
    TeactDOM.render(<ReserveKeyModal />, root);
    await jest.advanceTimersByTimeAsync(600);

    const dialog = portals.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('$qp_unsupported_version');
    expect(dialog.textContent).not.toContain('$qp_failed_text');
    expect(dialog.textContent).not.toContain('Network Fee');
    expect(dialog.textContent).not.toContain('Try Again');
    const close = Array.from(dialog.querySelectorAll('button')).find((button) => button.textContent === 'Close');
    expect(close).toBeDefined();
    close!.click();
    await jest.advanceTimersByTimeAsync(600);
    expect(getGlobal().currentReserveKeyPublication).toBeUndefined();
  } finally {
    TeactDOM.render(undefined, root);
    setGlobal(INITIAL_STATE);
    await jest.advanceTimersByTimeAsync(600);
    portals.remove();
    root.remove();
  }
});
