import React from '../../../../lib/teact/teact';
import TeactDOM from '../../../../lib/teact/teact-dom';

import type { ApiCurrencyRates, ApiTokenWithPrice, ApiTransactionActivity } from '../../../../api/types';

import { TONCOIN } from '../../../../config';
import { copyTextToClipboard } from '../../../../util/clipboard';
import { pause } from '../../../../util/schedulers';
import { makeMockTransactionActivity } from '../../../../../tests/mocks';

import TransactionInfo from './TransactionInfo';

jest.mock('../../../../lib/tlottie/TLottie.async', () => ({
  ensureTLottie: jest.fn(() => new Promise(() => undefined)),
  getTLottie: jest.fn(() => undefined),
}));

jest.mock('../../../../util/clipboard', () => ({
  copyTextToClipboard: jest.fn(() => Promise.resolve()),
}));

jest.mock('../../../../global', () => {
  const actual = jest.requireActual('../../../../global');
  const actions = { showToast: jest.fn() };
  return { ...actual, getActions: () => actions };
});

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
const ML_HASH = '0123456789abcdef'.repeat(8);
const SLH_HASH = 'fedcba9876543210'.repeat(8);

describe('Transaction modal of the reserve keys record', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
    jest.clearAllMocks();
  });

  async function renderRecord(partial: Partial<ApiTransactionActivity> = {}) {
    const transaction = makeMockTransactionActivity({
      isIncoming: false,
      amount: -1_000_000n,
      fee: 1_000_000n,
      tokenId: TONCOIN_TOKEN.tokenId,
      status: 'completed',
      reserveKeyRegistration: {
        networkGlobalId: -239,
        wallet: 'UQwallet',
        mlHash: ML_HASH,
        slhHash: SLH_HASH,
      },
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
        isGramDiamondEnabled
        onSendClick={jest.fn()}
      />,
      root,
    );
    await pause(20);
  }

  it('says what the record did in place of an amount', async () => {
    await renderRecord();

    expect(root.textContent).toContain('Record Added');
    expect(root.textContent).toContain('Wallet address stays the same');
    expect(root.querySelector('[data-testid="transaction_amount"]')).toBeNull();
  });

  it('says the record is added once a shardblock holds it, before the masterchain does', async () => {
    await renderRecord({ status: 'confirmed' });

    expect(root.textContent).toContain('Record Added');
    expect(root.textContent).not.toContain('Waiting for TON');
  });

  it('says it waits while the record is pending', async () => {
    await renderRecord({ status: 'pending' });

    expect(root.textContent).toContain('Waiting for TON');
    expect(root.textContent).not.toContain('Record Added');
  });

  it('offers no Repeat for the record', async () => {
    await renderRecord();

    const buttonLabels = Array.from(root.querySelectorAll('button'), (button) => button.textContent);
    expect(buttonLabels).not.toContain('Repeat');
  });

  it('says the record was not added, with no claim about the funds, when the transfer failed', async () => {
    await renderRecord({ status: 'failed' });

    expect(root.textContent).toContain('Record Not Added');
    expect(root.textContent).not.toContain('Wallet address stays the same');
  });

  it('lists both hashes shortened and copies them in full', async () => {
    await renderRecord();

    expect(root.textContent).toContain('ML-DSA hash');
    expect(root.textContent).toContain('SLH-DSA hash');
    expect(root.textContent).not.toContain(ML_HASH);

    const mlHashField = Array.from(root.querySelectorAll<HTMLElement>('[role="button"]'))
      .find((element) => element.textContent?.includes('012345···abcdef'));
    mlHashField!.click();

    expect(copyTextToClipboard).toHaveBeenCalledWith(ML_HASH);
  });

  it('links to the article', async () => {
    await renderRecord();

    const link = root.querySelector('a');
    expect(link?.textContent).toBe('How it works');
    expect(link?.getAttribute('href')).toMatch(/\/en\/blog\/quantum-protection-backup-keys-for-ton-wallets\/$/);
  });
});
