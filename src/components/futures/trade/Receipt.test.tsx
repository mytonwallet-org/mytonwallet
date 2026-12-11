import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';
import { setGlobal } from '../../../global';

import type { ApiPerpsOperation } from '../../../api/types';
import type { PerpsCurrency } from '../../../global/types';

import { INITIAL_STATE } from '../../../global/initialState';
import { buildBalanceWithdrawalReceipt } from '../helpers/perpsReceipt';

import Receipt from './Receipt';

const WITHDRAWAL = {
  id: 'op-1',
  accountId: 'account',
  assetId: 'hyperliquid:hl:USDC',
  kind: 'withdraw',
  state: 'completed',
  stage: 'finished',
  createdAt: 1,
  balanceWithdrawal: {
    id: 'w-1', accountId: 'account', balance: '20', amount: '19', bridgeFee: '0.2', receiveAmount: '18.8',
    destination: '0xabc', expiresAt: 3,
  },
} as ApiPerpsOperation;

const EUR: PerpsCurrency = { code: 'EUR', rate: '0.5' };

describe('Futures Balance withdrawal receipt', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
    setGlobal(INITIAL_STATE);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it('shows the amount in the base currency at the top and the USDC the wallet receives in the details', () => {
    TeactDOM.render(
      <Receipt data={buildBalanceWithdrawalReceipt(WITHDRAWAL)!} currency={EUR} onClose={jest.fn()} />,
      root,
    );

    expect(root.querySelector('.rounded-font')!.textContent).toBe('€9');
    expect(root.textContent).toContain('You Receive');
    expect(root.textContent!.replace(/\s/g, ' ')).toContain('18.8 USDC');
  });
});
