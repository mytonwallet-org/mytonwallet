import React from '../../../../lib/teact/teact';
import TeactDOM from '../../../../lib/teact/teact-dom';

import type { ApiActivityPerpsDeposit, ApiCurrencyRates, ApiTokenWithPrice } from '../../../../api/types';

import { TONCOIN } from '../../../../config';
import { openUrl } from '../../../../util/openUrl';
import { pause } from '../../../../util/schedulers';
import { makeMockTransactionActivity } from '../../../../../tests/mocks';

import TransactionInfo from './TransactionInfo';

jest.mock('../../../../lib/tlottie/TLottie.async', () => ({
  ensureTLottie: jest.fn(() => new Promise(() => undefined)),
  getTLottie: jest.fn(() => undefined),
}));
jest.mock('../../../../util/openUrl', () => ({ openUrl: jest.fn() }));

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
const SWAP_ID_LABEL = 'Swap ID for NEAR Intents';
const DEPOSIT: ApiActivityPerpsDeposit = {
  backendSwapId: '4242', swapId: 'swap-1', depositAddress: 'UQDeposit', status: 'pending',
};

describe('Transaction modal of a Futures deposit paid through NEAR Intents', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    jest.mocked(openUrl).mockClear();
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  async function renderDeposit(perpsDeposit?: ApiActivityPerpsDeposit) {
    const transaction = makeMockTransactionActivity({
      type: 'perps_deposit',
      isIncoming: false,
      amount: -1_000_000_000n,
      fee: 1_000_000n,
      tokenId: TONCOIN_TOKEN.tokenId,
      extra: perpsDeposit && { perpsDeposit },
    });

    TeactDOM.render(
      <TransactionInfo
        transaction={transaction}
        tokensByTokenId={{ [TONCOIN_TOKEN.tokenId]: TONCOIN_TOKEN }}
        currentAccountId="0-mainnet"
        baseCurrency="USD"
        currencyRates={CURRENCY_RATES}
        theme="light"
      />,
      root,
    );
    await pause(20);
  }

  function getSwapIdField() {
    const label = Array.from(root.querySelectorAll('span')).find((span) => span.textContent === SWAP_ID_LABEL);

    return label?.parentElement ?? undefined;
  }

  it('shows the swap ID with a link to the NEAR Intents explorer', async () => {
    await renderDeposit({ ...DEPOSIT });

    const field = getSwapIdField();
    expect(field?.textContent).toContain('swap-1');

    field!.querySelector<HTMLElement>('[title="View on Explorer"]')!.click();

    expect(openUrl).toHaveBeenCalledWith(
      'https://explorer.near-intents.org/transactions/UQDeposit',
      expect.anything(),
    );
  });

  it('shows the swap ID without a link when the deposit was sent with a memo', async () => {
    await renderDeposit({ ...DEPOSIT, depositMemo: 'memo-1' });

    const field = getSwapIdField();
    expect(field?.textContent).toContain('swap-1');
    expect(field!.querySelector('[title="View on Explorer"]')).toBeNull();
  });

  it('shows no swap ID for a deposit without a NEAR Intents swap', async () => {
    await renderDeposit();

    expect(getSwapIdField()).toBeUndefined();
  });
});
