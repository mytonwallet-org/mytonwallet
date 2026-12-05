import '../../../tests/initFakeTimers';

import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import { ROBINHOOD, TONCOIN } from '../../config';

import FeeDetailsModal from './FeeDetailsModal';

const mockLang = jest.fn((key: string) => key);

jest.mock('../../hooks/useLang', () => ({ __esModule: true, default: () => mockLang }));
jest.mock('../ui/Button', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../ui/Fee', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../ui/Modal', () => ({
  __esModule: true,
  default: ({ isOpen, children }: { isOpen: boolean; children: unknown }) => (isOpen ? children : undefined),
}));

describe('FeeDetailsModal', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    jest.clearAllMocks();
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.runAllTimersAsync();
    root.remove();
  });

  async function renderExplanation(token: typeof TONCOIN | typeof ROBINHOOD) {
    TeactDOM.render(
      <FeeDetailsModal
        isOpen
        onClose={jest.fn()}
        fullFee={{ native: 51_600_000_000_000n }}
        realFee={{ native: 7_200_000_000_000n }}
        realFeePrecision="approximate"
        excessFee={44_400_000_000_000n}
        excessFeePrecision="approximate"
        token={token}
      />,
      root,
    );
    await jest.runAllTimersAsync();

    return mockLang.mock.calls.map(([key]) => key).filter((key) => key.startsWith('$fee_details'));
  }

  it('says the fee is held, not debited and returned, on an EVM chain', async () => {
    expect(await renderExplanation(ROBINHOOD)).toEqual(['$fee_details_reserve']);
  });

  it('keeps the excess explanation on TON', async () => {
    expect(await renderExplanation(TONCOIN)).toEqual(['$fee_details']);
  });
});
