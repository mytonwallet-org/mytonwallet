import React from '../../../../lib/teact/teact';
import TeactDOM from '../../../../lib/teact/teact-dom';

import type {
  ApiCurrencyRates,
  ApiTokenWithPrice,
  ApiTransactionActivity,
  ApiTransactionType,
} from '../../../../api/types';

import { TONCOIN } from '../../../../config';
import { pause } from '../../../../util/schedulers';
import { makeMockTransactionActivity } from '../../../../../tests/mocks';

import TransactionInfo from './TransactionInfo';

jest.mock('../../../../lib/tlottie/TLottie.async', () => ({
  ensureTLottie: jest.fn(() => new Promise(() => undefined)),
  getTLottie: jest.fn(() => undefined),
}));

const CURRENCY_RATES: ApiCurrencyRates = {
  USD: '1',
  EUR: '1',
  RUB: '1',
  CNY: '1',
  BTC: '1',
  TON: '1',
};
const TONCOIN_TOKEN: ApiTokenWithPrice = {
  ...TONCOIN,
  priceUsd: 1,
  percentChange24h: 0,
};

describe('Transaction modal Repeat button', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  async function renderOutgoingTransaction(partial: Partial<ApiTransactionActivity> = {}) {
    const transaction = makeMockTransactionActivity({
      isIncoming: false,
      amount: -1_000_000_000n,
      fee: 1_000_000n,
      tokenId: TONCOIN_TOKEN.tokenId,
      ...partial,
    });

    TeactDOM.render(
      <TransactionInfo
        transaction={transaction}
        tokensByTokenId={{ [TONCOIN_TOKEN.tokenId]: TONCOIN_TOKEN }}
        currentAccountId="0-mainnet"
        baseCurrency="USD"
        currencyRates={CURRENCY_RATES}
        theme="light"
        onSendClick={jest.fn()}
      />,
      root,
    );
    await pause(20);
  }

  function getButtonLabels() {
    return Array.from(root.querySelectorAll('button'), (button) => button.textContent);
  }

  it('offers Repeat for an outgoing transfer', async () => {
    await renderOutgoingTransaction();

    expect(getButtonLabels()).toContain('Repeat');
  });

  it.each<ApiTransactionType>(['perps_deposit', 'perps_withdraw'])(
    'does not offer Repeat for a Futures transfer of type %s',
    async (type) => {
      await renderOutgoingTransaction({ type });

      expect(getButtonLabels()).not.toContain('Repeat');
    },
  );

  it.each<ApiTransactionActivity['status']>(['pending', 'pendingTrusted'])(
    'does not offer Repeat while the transfer is %s',
    async (status) => {
      await renderOutgoingTransaction({ status });

      expect(getButtonLabels()).not.toContain('Repeat');
    },
  );
});
