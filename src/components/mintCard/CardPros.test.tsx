// Imports schedule layout work, so they must share the test clock
import '../../../tests/initFakeTimers';

import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import type { ApiCardInfo, ApiTokenWithPrice } from '../../api/types';

import { getTokenInfo } from '../../util/chain';
import { HOUR, SECOND } from '../../util/dateFormat';

import CardPros from './CardPros';

const mockActions: Record<string, jest.Mock> = {};

jest.mock('../../global', () => {
  function getActions() {
    return new Proxy(mockActions, {
      get: (actions, name: string) => (actions[name] ??= jest.fn()),
    });
  }

  return { ...jest.requireActual('../../global'), getActions };
});
// Translates a key to itself; like the real one, puts elements given for placeholders in place
jest.mock('../../hooks/useLang', () => {
  const { processTemplateJsx } = jest.requireActual('../../util/langProvider');

  return {
    __esModule: true,
    default: () => Object.assign((key: string, values?: Record<string, unknown>) => (
      values && Object.values(values).some((value) => typeof value === 'object')
        ? processTemplateJsx(key, values)
        : key.replace(/%(\w+)%/g, (placeholder, name: string) => (values?.[name] as string | undefined) ?? placeholder)
    ), { code: 'en', isRtl: false }),
  };
});

const USDT_TOKEN_ID = 'ton:EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
const USDT = getTokenInfo()[USDT_TOKEN_ID];
const ONE_TON = 1_000_000_000n;
// Covers a USD₮ transfer, 0.033 TON with the network fee
const TON_FOR_USDT = 40_000_000n;
const TON_SHORT_OF_USDT = 10_000_000n;
const DISCOUNT = { percent: 50, isApplied: true };
const DISCOUNT_TEXT = 'Congrats! Your first Gold Card comes at 50% off.';
// The notice counts its percent up within a second of appearing
const COUNT_UP_TIME = 1_100;

describe('CardPros', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    Object.keys(mockActions).forEach((name) => delete mockActions[name]);
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.runAllTimersAsync();
    root.remove();
  });

  it('names the price in USD₮', async () => {
    await renderCardPros({ paymentToken: USDT, paymentAmount: 12_500_000n, price: 12.5 });
    expect(getButton().textContent).toBe('Upgrade for 12.5 USD₮');
    expect(getButton().disabled).toBe(false);
  });

  it('starts minting when the token and TON balances cover the price and the fee', async () => {
    await renderCardPros({
      paymentToken: USDT,
      paymentAmount: 19_990_000n,
      price: 19.99,
      paymentTokenBalance: 19_990_000n,
      toncoinBalance: TON_FOR_USDT,
    });

    getButton().click();

    expect(mockActions.startCardMinting).toHaveBeenCalledWith({
      type: 'gold', tokenId: USDT_TOKEN_ID, amount: 19_990_000n,
    });
    expect(mockActions.startSwap).not.toHaveBeenCalled();
    expect(mockActions.showDialog).not.toHaveBeenCalled();
  });

  it('waits for a sent top-up swap instead of opening another one', async () => {
    await renderCardPros({
      paymentToken: USDT,
      paymentAmount: 10_000_000n,
      price: 10,
      paymentTokenBalance: 4_000_000n,
      toncoinBalance: ONE_TON,
      awaitedSwapUntil: Date.now() + 60_000,
    });

    getButton().click();

    expect(mockActions.startSwap).not.toHaveBeenCalled();
    expect(mockActions.closeMintCardModal).not.toHaveBeenCalled();
  });

  it('offers to buy the missing USD₮ with a 5% reserve', async () => {
    await renderCardPros({
      paymentToken: USDT,
      paymentAmount: 10_000_000n,
      price: 10,
      paymentTokenBalance: 4_000_000n,
      toncoinBalance: ONE_TON,
    });

    getButton().click();

    expect(mockActions.closeMintCardModal).toHaveBeenCalledTimes(1);
    expect(mockActions.startSwap).toHaveBeenCalledWith({
      tokenInId: 'ton:native',
      tokenOutId: USDT_TOKEN_ID,
      mintCardType: 'gold',
      mintCardTokenId: USDT_TOKEN_ID,
    });
    expect(mockActions.setSwapAmountOut).toHaveBeenCalledWith({ amount: '6.3' });
    expect(mockActions.startCardMinting).not.toHaveBeenCalled();
  });

  it('asks for TON when the token balance is enough but the fee is not', async () => {
    await renderCardPros({
      paymentToken: USDT,
      paymentAmount: 19_990_000n,
      price: 19.99,
      paymentTokenBalance: 19_990_000n,
      toncoinBalance: TON_SHORT_OF_USDT,
    });

    getButton().click();

    expect(mockActions.showDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'Insufficient Fee' }));
    expect(mockActions.startCardMinting).not.toHaveBeenCalled();
  });

  it('pays the fee in USD₮ when the TON is short and the account config allows gasless', async () => {
    await renderCardPros({
      paymentToken: USDT,
      paymentAmount: 19_990_000n,
      price: 19.99,
      paymentTokenBalance: 19_990_000n,
      toncoinBalance: TON_SHORT_OF_USDT,
      isMintGaslessEnabled: true,
    });

    getButton().click();

    expect(mockActions.startGaslessCardMinting).toHaveBeenCalledWith({
      type: 'gold', tokenId: USDT_TOKEN_ID, amount: 19_990_000n,
    });
    expect(mockActions.startCardMinting).not.toHaveBeenCalled();
    expect(mockActions.showDialog).not.toHaveBeenCalled();
  });

  it('starts nothing while the mint is being prepared', async () => {
    await renderCardPros({
      paymentToken: USDT,
      paymentAmount: 19_990_000n,
      price: 19.99,
      paymentTokenBalance: 19_990_000n,
      toncoinBalance: TON_SHORT_OF_USDT,
      isMintGaslessEnabled: true,
      isMinting: true,
    });

    getButton().click();

    expect(mockActions.startGaslessCardMinting).not.toHaveBeenCalled();
    expect(mockActions.showDialog).not.toHaveBeenCalled();
  });

  it('keeps a tier that cannot be paid for unavailable', async () => {
    await renderCardPros({
      paymentToken: undefined,
      paymentAmount: undefined,
      price: 19.99,
      paymentTokenBalance: 19_990_000n,
      toncoinBalance: ONE_TON,
    });

    expect(getButton().textContent).toBe('Unavailable');
    expect(getButton().disabled).toBe(true);

    getButton().click();

    expect(mockActions.startCardMinting).not.toHaveBeenCalled();
    expect(mockActions.startSwap).not.toHaveBeenCalled();
  });

  it('makes the button unavailable once the started tier has no cards left', async () => {
    await renderCardPros({ isAvailable: false });

    expect(getButton().textContent).toBe('Unavailable');
    expect(getButton().disabled).toBe(true);
    expect(root.textContent).not.toContain('Upgrade for');
    expect(root.textContent).not.toContain('sold out');
  });

  it('keeps the sold-out button unavailable even without a price or a payable token', async () => {
    await renderCardPros({ isAvailable: false, price: undefined });
    expect(getButton().textContent).toBe('Unavailable');

    await renderCardPros({ isAvailable: false, paymentToken: undefined, paymentAmount: undefined });
    expect(getButton().textContent).toBe('Unavailable');
  });

  it('keeps the countdown and the "Coming soon" button of a tier that has not started', async () => {
    await renderCardPros({ isAvailable: false, mintStartsAt: Date.now() + HOUR });
    expect(getButton().textContent).toBe('Mint starts in 01:00:00');

    // At the start time the tier waits for the next config, which may still bring cards
    await renderCardPros({ isAvailable: false, mintStartsAt: Date.now() - SECOND });
    expect(getButton().textContent).toBe('Coming soon');

    // "Coming soon" is the state without cardsInfo, so there is no price either
    await renderCardPros({ isAvailable: false, isComingSoon: true, price: undefined });
    expect(getButton().textContent).toBe('Coming soon');
  });

  it('turns the countdown into the "Upgrade" button at the start with no effects around it', async () => {
    await renderCardPros({ isAvailable: false, mintStartsAt: Date.now() + 3 * SECOND });
    const countdownLayerCount = getLayersOutsideButton().length;

    await jest.advanceTimersByTimeAsync(3 * SECOND);
    await renderCardPros({});
    expect(getButton().textContent).toBe('Upgrade for 50 USD₮');
    expect(getButton().querySelector('[aria-hidden]')).toBeNull();
    expect(getLayersOutsideButton()).toHaveLength(countdownLayerCount);
  });

  it('counts the discount up from zero to its percent', async () => {
    await renderCardPros({ discount: DISCOUNT });
    expect(getText()).toContain('comes at 0% off.');

    await jest.advanceTimersByTimeAsync(COUNT_UP_TIME);
    expect(getText()).toContain(DISCOUNT_TEXT);
  });

  it('hides the discount only once the tier is sold out', async () => {
    await renderCardPros({ discount: DISCOUNT });
    await jest.advanceTimersByTimeAsync(COUNT_UP_TIME);
    expect(getText()).toContain(DISCOUNT_TEXT);

    await renderCardPros({ isAvailable: false, mintStartsAt: Date.now() + HOUR, discount: DISCOUNT });
    await jest.advanceTimersByTimeAsync(COUNT_UP_TIME);
    expect(getText()).toContain(DISCOUNT_TEXT);

    await renderCardPros({ isAvailable: false, discount: DISCOUNT });
    await jest.advanceTimersByTimeAsync(COUNT_UP_TIME);
    expect(getText()).not.toContain('comes at');
  });

  async function renderCardPros(props: {
    isAvailable?: boolean;
    isComingSoon?: boolean;
    mintStartsAt?: number;
    paymentToken?: ApiTokenWithPrice;
    paymentAmount?: bigint;
    price?: number;
    paymentTokenBalance?: bigint;
    toncoinBalance?: bigint;
    discount?: ApiCardInfo['discount'];
    awaitedSwapUntil?: number;
    isMintGaslessEnabled?: boolean;
    isMinting?: boolean;
  }) {
    TeactDOM.render(
      <CardPros
        type="gold"
        cardName="Gold Card"
        isAvailable
        paymentToken={USDT}
        paymentAmount={50_000_000n}
        price={50}
        {...props}
      />,
      root,
    );
    // The countdown keeps rescheduling itself, so only the first frames are run
    await jest.advanceTimersByTimeAsync(100);
  }

  // Translations keep a word after a placeholder's element on its line with a no-break space
  function getText() {
    return root.textContent!.replace(/\u00A0/g, ' ');
  }

  function getButton() {
    return root.querySelector('button')!;
  }

  function getLayersOutsideButton() {
    return Array.from(root.querySelectorAll('[aria-hidden]')).filter((element) => !getButton().contains(element));
  }
});
