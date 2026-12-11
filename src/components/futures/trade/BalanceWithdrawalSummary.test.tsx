import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import type { ApiPerpsBalanceWithdrawalQuote } from '../../../api/types';
import type { PerpsCurrency } from '../../../global/types';

import BalanceWithdrawalSummary from './BalanceWithdrawalSummary';

const WITHDRAWAL = {
  id: 'quote',
  accountId: '0-mainnet',
  destination: '0x1',
  expiresAt: 0,
  amount: '1234.33',
  receiveAmount: '1233.33',
  bridgeFee: '1',
} as ApiPerpsBalanceWithdrawalQuote;

const EUR: PerpsCurrency = { code: 'EUR', rate: '0.5' };

describe('Futures Balance withdrawal summary', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it('shows the amount the wallet receives in the base currency, as Futures Home shows the balance', () => {
    TeactDOM.render(<BalanceWithdrawalSummary withdrawal={WITHDRAWAL} currency={EUR} />, root);

    const amount = root.querySelector('.rounded-font')!.textContent!.replace(/\s/g, ' ');
    expect(amount).toBe('€617');
  });
});
