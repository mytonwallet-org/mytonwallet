import React from '../../../../lib/teact/teact';
import TeactDOM from '../../../../lib/teact/teact-dom';

import type { ApiCurrencyRates, ApiTokenWithPrice, ApiTransactionActivity } from '../../../../api/types';

import { LITECOIN, TONCOIN, TRC20_USDT_MAINNET } from '../../../../config';
import { pause } from '../../../../util/schedulers';
import { makeMockTransactionActivity } from '../../../../../tests/mocks';

import Transaction from './Transaction';

jest.mock('../../../../lib/tlottie/TLottie.async', () => {
  const animation = {
    changeData: jest.fn(),
    goToFirstFrame: jest.fn(),
    isPlaying: jest.fn(() => false),
    pause: jest.fn(),
    play: jest.fn(),
    playSegment: jest.fn(),
    removeView: jest.fn(),
    setColor: jest.fn(),
    setNoLoop: jest.fn(),
    setSharedCanvasCoords: jest.fn(),
    setSpeed: jest.fn(),
  };

  return {
    ensureTLottie: jest.fn(() => Promise.resolve({ init: jest.fn(() => animation) })),
    getTLottie: jest.fn(() => ({ init: jest.fn(() => animation) })),
  };
});

const MAX_UINT256 = 2n ** 256n - 1n;
const CURRENCY_RATES: ApiCurrencyRates = {
  USD: '1',
  EUR: '1',
  RUB: '1',
  CNY: '1',
  BTC: '1',
  TON: '1',
};
const TOKEN: ApiTokenWithPrice = {
  ...TRC20_USDT_MAINNET,
  priceUsd: 1,
  percentChange24h: 0,
};

describe('Transaction approval display', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it('renders an unlimited approval without transfer signs or fiat value', async () => {
    const transaction = makeMockTransactionActivity({
      id: 'approval-tx',
      type: 'approval',
      amount: MAX_UINT256,
      isApprovalUnlimited: true,
      isIncoming: true,
      fromAddress: 'TKk2k4trTUSksCiA3k8Aq5WAsUo3b8FCKj',
      toAddress: 'TPwezUWpEGmFBENNWJHwXHRG1D2NCEEt5s',
      tokenId: TOKEN.tokenId,
    });

    TeactDOM.render(
      <Transaction
        tokensByTokenId={{ [TOKEN.tokenId]: TOKEN }}
        transaction={transaction}
        annualYield={undefined}
        yieldType={undefined}
        appTheme="light"
        savedAddresses={undefined}
        accounts={undefined}
        currentAccountId="tron-mainnet-0"
        baseCurrency="USD"
        currencyRates={CURRENCY_RATES}
      />,
      root,
    );
    await pause(20);

    expect(root.textContent).toContain('Token Approval');
    expect(root.textContent).toContain('∞ USDT');
    expect(root.textContent).not.toContain('Unlimited');
    expect(root.textContent).not.toContain(MAX_UINT256.toString());
    expect(root.textContent).not.toContain('$');
    expect(root.textContent).not.toContain('+');
  });

  describe('of a Futures deposit paid through NEAR Intents, confirmed by the chain', () => {
    async function renderDeposit(status: 'pending' | 'completed' | 'refunded') {
      const transaction = makeMockTransactionActivity({
        id: 'deposit-tx',
        type: 'perps_deposit',
        amount: -1_000_000n,
        isIncoming: false,
        tokenId: TOKEN.tokenId,
        status: status === 'refunded' ? 'failed' : 'completed',
        extra: {
          perpsDeposit: {
            backendSwapId: '4242', swapId: 'a16d2003', depositAddress: 'TDepositAddress', status,
          },
        },
      });

      TeactDOM.render(
        <Transaction
          tokensByTokenId={{ [TOKEN.tokenId]: TOKEN }}
          transaction={transaction}
          annualYield={undefined}
          yieldType={undefined}
          appTheme="light"
          isFuturesEnabled
          savedAddresses={undefined}
          accounts={undefined}
          currentAccountId="tron-mainnet-0"
          baseCurrency="USD"
          currencyRates={CURRENCY_RATES}
        />,
        root,
      );
      await pause(20);
    }

    /** The status marks sit inside the activity's icon: a clock in a block of its own, or the error glyph */
    function getStatusMarks() {
      const icon = root.querySelector('.icon-can-in')!;

      return { clock: icon.querySelector('div'), error: icon.querySelector('.icon-close-filled') };
    }

    it('stays pending until the exchange credits the Futures balance', async () => {
      await renderDeposit('pending');

      expect(root.textContent).toContain('Futures Deposit');
      expect(getStatusMarks().clock).not.toBeNull();
      expect(getStatusMarks().error).toBeNull();
    });

    it('is no longer pending once the exchange has credited it', async () => {
      await renderDeposit('completed');

      expect(root.textContent).toContain('Futures Deposit');
      expect(getStatusMarks().clock).toBeNull();
      expect(getStatusMarks().error).toBeNull();
    });

    it('is marked as failed once the exchange has refunded it', async () => {
      await renderDeposit('refunded');

      expect(getStatusMarks().clock).toBeNull();
      expect(getStatusMarks().error).not.toBeNull();
    });
  });

  describe('of the reserve keys record', () => {
    const toncoinToken: ApiTokenWithPrice = { ...TONCOIN, priceUsd: 1, percentChange24h: 0 };

    async function renderRecord(status: ApiTransactionActivity['status'], isFuture = false) {
      const transaction = makeMockTransactionActivity({
        id: 'record-tx',
        amount: 0n,
        isIncoming: false,
        tokenId: toncoinToken.tokenId,
        status,
        reserveKeyRegistration: {
          networkGlobalId: -239,
          wallet: 'UQwallet',
          mlHash: 'ml',
          slhHash: 'slh',
        },
      });

      TeactDOM.render(
        <Transaction
          tokensByTokenId={{ [toncoinToken.tokenId]: toncoinToken }}
          transaction={transaction}
          annualYield={undefined}
          yieldType={undefined}
          appTheme="light"
          isFuture={isFuture}
          savedAddresses={undefined}
          accounts={undefined}
          currentAccountId="0-mainnet"
          baseCurrency="USD"
          currencyRates={CURRENCY_RATES}
        />,
        root,
      );
      await pause(20);
    }

    it.each<ApiTransactionActivity['status']>(['confirmed', 'completed'])(
      'says the record is added once it is %s',
      async (status) => {
        await renderRecord(status);

        expect(root.textContent).toContain('Added');
        expect(root.textContent).not.toContain('Waiting for TON');
      },
    );

    it('says it waits for TON while the record is pending', async () => {
      await renderRecord('pending');

      expect(root.textContent).toContain('Waiting for TON');
      expect(root.textContent).not.toContain('Added');
    });

    it('claims no outcome in the preview of a record not sent yet', async () => {
      await renderRecord('completed', true);

      expect(root.textContent).toContain('Quantum Readiness');
      expect(root.textContent).not.toContain('Added');
    });
  });

  it('keeps UTXO confirmation progress out of the transaction row', async () => {
    const litecoinToken: ApiTokenWithPrice = {
      ...LITECOIN,
      priceUsd: 1,
      percentChange24h: 0,
    };
    const transaction = makeMockTransactionActivity({
      id: 'ltc-tx',
      amount: 100000n,
      confirmations: 1,
      maxConfirmations: 2,
      etaSeconds: 600,
      status: 'pending',
      isIncoming: true,
      fromAddress: 'ltc1qsender0000000000000000000000000000000',
      toAddress: 'ltc1qvmw9dmensxtuxu5vw7mxtxqurad2u99m9cqgtp',
      tokenId: litecoinToken.tokenId,
    });

    TeactDOM.render(
      <Transaction
        tokensByTokenId={{ [litecoinToken.tokenId]: litecoinToken }}
        transaction={transaction}
        annualYield={undefined}
        yieldType={undefined}
        appTheme="light"
        savedAddresses={undefined}
        accounts={undefined}
        currentAccountId="0-mainnet"
        baseCurrency="USD"
        currencyRates={CURRENCY_RATES}
      />,
      root,
    );
    await pause(20);

    expect(root.textContent).not.toContain('1/2');
    expect(root.textContent).not.toContain('~10m');
    expect(root.textContent).not.toContain('2/2');
  });
});
